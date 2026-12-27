/**
 * /api/v1/communications Domain Router
 *
 * Enforces:
 * - Authentication, D-17 RBAC & BU/City scope isolation
 * - COMM-D21: Universal Parallel Delivery & live Routing Matrix recheck
 * - COMM-D22: Superadmin-only Routing Matrix writes; BU Admin & City Manager read-only
 * - COMM-D23 & COMM-D27: Superadmin / BU Admin (own BU) Manual Retry with atomic limits
 * - COMM-D24, COMM-D25, COMM-D26: Webhooks, open tracking off, complaints, receipt monitor
 * - OTP-RETRY-01: OTP request, verify, resend & emergency shutdown
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const commEnvConfig = require('../../lib/commEnvConfig');
const commCrypto = require('../../services/communications/commCrypto');
const templateRenderService = require('../../services/communications/templateRenderService');

function readRawBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    if (req.rawBody !== undefined) return resolve(Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.from(String(req.rawBody)));
    if (req.body && typeof req.body === 'object') return resolve(Buffer.from(JSON.stringify(req.body)));
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Webhook payload too large');
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function getClientIp(req) {
  if (!req) return 'unknown';
  const xff = req.headers && req.headers['x-forwarded-for'];
  if (xff && typeof xff === 'string') return xff.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function assertScopeFilters(scope, { businessUnitId = null, cityId = null } = {}) {
  if (!scope || scope.isSuperadmin) return;
  if (businessUnitId) {
    orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
  }
  if (cityId && (scope.role === 'city_manager' || scope.role === 'supervisor')) {
    orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);
  }
}

async function resolveAndValidateTargetScope({ orgRepo, businessUnitId = null, cityId = null, scope }) {
  if (cityId) {
    const city = await orgRepo.getCityById(cityId);
    if (!city) {
      const err = new Error('Target City not found');
      err.statusCode = 404;
      err.code = 'CITY_NOT_FOUND';
      throw err;
    }
    if (businessUnitId && String(city.business_unit_id) !== String(businessUnitId)) {
      const err = new Error('Target City does not belong to the specified Business Unit');
      err.statusCode = 400;
      err.code = 'CITY_BU_MISMATCH';
      throw err;
    }
    assertScopeFilters(scope, { businessUnitId: city.business_unit_id, cityId: city.id });
    return { businessUnitId: city.business_unit_id, cityId: city.id };
  }
  if (businessUnitId) {
    assertScopeFilters(scope, { businessUnitId });
  }
  return { businessUnitId: businessUnitId || null, cityId: null };
}

function requireAdminScope(authContext, res) {
  if (!authContext || !authContext.actor) {
    sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
    return null;
  }
  if (authContext.actorType !== 'admin') {
    sendError(res, 'Admin session required', 403, 'FORBIDDEN');
    return null;
  }
  return authContext.scope || orgScopeService.buildActorScope(authContext.actor);
}

async function handleCommunicationsRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  const commRepo = deps.commRepo || require('../../db/repositories/communicationRepo');
  const orgRepo = deps.orgRepo || require('../../db/repositories/orgAccessRepo');
  const auditLogsRepo = deps.auditLogsRepo || require('../../db/repositories/auditLogsRepo');
  const commEngine = deps.commEngine || require('../../services/communications/communicationEngineService');
  const commWorker = deps.commWorker || require('../../services/communications/communicationWorkerService');
  const otpService = deps.otpService || require('../../services/communications/otpService');
  const clientIp = getClientIp(req);

  // =========================================================================
  // 1. Public Signed Provider Webhooks (No admin session; HMAC-verified)
  // =========================================================================
  if (method === 'GET' && subPath === '/webhooks/whatsapp') {
    const challenge = require('../../services/communications/adapters/whatsappBspAdapter').verifyMetaChallenge(query);
    if (challenge === null) return sendError(res, 'Invalid webhook verification', 403, 'WEBHOOK_VERIFICATION_FAILED');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(challenge);
  }
  const webhookMatch = method === 'POST' && subPath.match(/^\/webhooks\/([^/]+)$/);
  if (webhookMatch) {
    const channelParam = decodeURIComponent(webhookMatch[1]).toLowerCase();
    const channel = channelParam === 'resend' ? 'email' : channelParam;
    const providerHint = channelParam === 'resend' ? 'resend' : (query && query.get('provider')) || null;
    const rawBuf = req ? await readRawBody(req) : Buffer.from('{}');
    let parsedPayload = {};
    try {
      const txt = rawBuf.toString('utf8').trim();
      parsedPayload = txt ? JSON.parse(txt) : {};
    } catch {
      return sendError(res, 'Invalid JSON webhook payload', 400, 'INVALID_JSON');
    }

    const result = await commWorker.processWebhook({
      channel,
      providerHint,
      req: req || { headers: {} },
      rawBody: rawBuf,
      payload: parsedPayload,
    });
    return sendSuccess(res, result);
  }

  // =========================================================================
  // 2. OTP Engine Public / Customer / Admin Endpoints
  // =========================================================================
  if (method === 'POST' && subPath === '/otp/request') {
    const body = req ? await readJsonBody(req) : {};
    const result = await otpService.requestOtp({
      mobile: body.mobile || body.phone,
      purpose: body.purpose || 'otp.verification',
      businessUnitId: body.businessUnitId || null,
      cityId: body.cityId || null,
      recipientType: body.recipientType || 'customer',
      recipientId: body.recipientId || null,
      email: body.email || null,
      language: body.language || 'en',
      clientIp,
      forceEngineForTest: Boolean(body.forceEngineForTest),
    });
    return sendSuccess(res, result, 201);
  }

  if (method === 'POST' && subPath === '/otp/resend') {
    const body = req ? await readJsonBody(req) : {};
    const result = await otpService.resendOtp({
      mobile: body.mobile || body.phone,
      purpose: body.purpose || 'otp.verification',
      parentChallengeId: body.challengeId || null,
      businessUnitId: body.businessUnitId || null,
      cityId: body.cityId || null,
      recipientType: body.recipientType || 'customer',
      recipientId: body.recipientId || null,
      email: body.email || null,
      language: body.language || 'en',
      clientIp,
      forceEngineForTest: Boolean(body.forceEngineForTest),
    });
    return sendSuccess(res, result, 201);
  }

  if (method === 'POST' && subPath === '/otp/verify') {
    const body = req ? await readJsonBody(req) : {};
    const result = await otpService.verifyOtp({
      mobile: body.mobile || body.phone || null,
      purpose: body.purpose || 'otp.verification',
      challengeId: body.challengeId || null,
      otpCode: body.otpCode || body.otp,
      clientIp,
    });
    return sendSuccess(res, result);
  }

  // =========================================================================
  // All remaining endpoints require authenticated Admin session + D-17 scope
  // =========================================================================
  const scope = requireAdminScope(authContext, res);
  if (!scope) return true;
  const actorName = scope.username || scope.actorId || 'admin';

  // --- A. Dashboard & Registry ---
  if (method === 'GET' && subPath === '/dashboard') {
    const buId = query && query.get('businessUnitId') || null;
    const cityId = query && query.get('cityId') || null;
    orgScopeService.assertPermission(scope, 'comm.dashboard.read', { businessUnitId: buId, cityId });
    assertScopeFilters(scope, { businessUnitId: buId, cityId });

    const [stats, securityState] = await Promise.all([
      commRepo.getDashboardStats({ scope, businessUnitId: buId, cityId }),
      commRepo.getSecurityState('global_otp'),
    ]);

    return sendSuccess(res, {
      stats,
      securityState,
      environment: commEnvConfig.getSanitizedCommConfigSummary(),
    });
  }

  if (method === 'GET' && subPath === '/message-types') {
    orgScopeService.assertPermission(scope, 'comm.routing.read');
    const messageTypes = await commRepo.listMessageTypes({ activeOnly: true });
    return sendSuccess(res, { messageTypes });
  }

  // --- B. Routing Matrix (COMM-D21, COMM-D22) ---
  if (method === 'GET' && subPath === '/routing/rules') {
    const messageType = query && query.get('messageType') || null;
    const scopeLevel = query && query.get('scopeLevel') || null;
    const buId = query && query.get('businessUnitId') || null;
    const cityId = query && query.get('cityId') || null;
    const includeInactive = Boolean(query && query.get('includeInactive') === 'true');
    orgScopeService.assertPermission(scope, 'comm.routing.read', { businessUnitId: buId, cityId });
    assertScopeFilters(scope, { businessUnitId: buId, cityId });

    const rules = await commRepo.listRoutingRules({
      messageType,
      scopeLevel,
      businessUnitId: buId,
      cityId,
      includeInactive,
      scope,
    });
    return sendSuccess(res, {
      rules,
      canEdit: scope.isSuperadmin,
    });
  }

  if (method === 'GET' && subPath === '/routing/effective') {
    const messageType = query && query.get('messageType') || '';
    if (!messageType) {
      return sendError(res, 'messageType query parameter is required', 400, 'VALIDATION_ERROR');
    }
    const buId = query && query.get('businessUnitId') || null;
    const cityId = query && query.get('cityId') || null;
    orgScopeService.assertPermission(scope, 'comm.routing.read', { businessUnitId: buId, cityId });
    const validated = await resolveAndValidateTargetScope({ orgRepo, businessUnitId: buId, cityId, scope });

    const effective = await commRepo.resolveEffectiveRouting({
      messageType,
      businessUnitId: validated.businessUnitId,
      cityId: validated.cityId,
    });
    return sendSuccess(res, { effective });
  }

  if (method === 'GET' && subPath === '/routing/audit') {
    orgScopeService.assertPermission(scope, 'comm.routing.read');
    const limit = Math.min(Math.max(Number(query && query.get('limit') || 50), 1), 200);
    const logs = await auditLogsRepo.queryLogs({ entityType: 'comm_routing_rule', limit, offset: 0 });
    return sendSuccess(res, { auditLogs: logs });
  }

  if (method === 'PUT' && subPath === '/routing/rules') {
    orgScopeService.assertPermission(scope, 'comm.routing.write');
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
    const scopeLevel = String(body.scopeLevel || 'global').trim();
    const validated = scopeLevel === 'global'
      ? { businessUnitId: null, cityId: null }
      : await resolveAndValidateTargetScope({
          orgRepo,
          businessUnitId: body.businessUnitId || null,
          cityId: body.cityId || null,
          scope,
        });

    const rule = await commRepo.upsertRoutingRule({
      messageType: body.messageType,
      scopeLevel,
      businessUnitId: validated.businessUnitId,
      cityId: validated.cityId,
      smsEnabled: Boolean(body.smsEnabled),
      whatsappEnabled: Boolean(body.whatsappEnabled),
      emailEnabled: Boolean(body.emailEnabled),
      globalMandatoryDeny: scopeLevel === 'global' ? Boolean(body.globalMandatoryDeny) : false,
      reason: body.reason || null,
      actor: actorName,
      ipAddress: commCrypto.maskIp(clientIp),
    });
    return sendSuccess(res, { rule });
  }

  const deactivateRoutingMatch = method === 'POST' && subPath.match(/^\/routing\/rules\/([^/]+)\/deactivate$/);
  if (deactivateRoutingMatch) {
    orgScopeService.assertPermission(scope, 'comm.routing.write');
    const id = decodeURIComponent(deactivateRoutingMatch[1]);
    const body = req ? await readJsonBody(req) : {};
    const rule = await commRepo.deactivateRoutingRule({
      id,
      actor: actorName,
      reason: body.reason || 'Deactivated by Superadmin',
      ipAddress: commCrypto.maskIp(clientIp),
    });
    return sendSuccess(res, { rule });
  }

  if (method === 'POST' && subPath === '/routing/global-mandatory-deny') {
    orgScopeService.assertPermission(scope, 'comm.routing.write');
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
    if (!body.messageType) {
      return sendError(res, 'messageType is required', 400, 'VALIDATION_ERROR');
    }
    const existing = await commRepo.resolveEffectiveRouting({ messageType: body.messageType });
    if (!existing.found) {
      return sendError(res, `Unknown messageType '${body.messageType}'`, 404, 'UNKNOWN_MESSAGE_TYPE');
    }
    const globalRule = existing.rules.global;
    const rule = await commRepo.upsertRoutingRule({
      messageType: body.messageType,
      scopeLevel: 'global',
      businessUnitId: null,
      cityId: null,
      smsEnabled: Boolean(globalRule?.sms_enabled),
      whatsappEnabled: Boolean(globalRule?.whatsapp_enabled),
      emailEnabled: Boolean(globalRule?.email_enabled),
      globalMandatoryDeny: Boolean(body.deny),
      reason: body.reason || (body.deny ? 'Global Mandatory Deny activated' : 'Global Mandatory Deny lifted'),
      actor: actorName,
      ipAddress: commCrypto.maskIp(clientIp),
    });
    return sendSuccess(res, { rule });
  }

  // --- C. Message Logs, Sibling Dispatch Groups & Manual Retry (COMM-D23, COMM-D27) ---
  if (method === 'GET' && subPath === '/messages') {
    const buId = query && query.get('businessUnitId') || null;
    const cityId = query && query.get('cityId') || null;
    orgScopeService.assertPermission(scope, 'comm.logs.read', { businessUnitId: buId, cityId });
    assertScopeFilters(scope, { businessUnitId: buId, cityId });

    const data = await commRepo.listMessages({
      scope,
      businessUnitId: buId,
      cityId,
      channel: query && query.get('channel') || null,
      status: query && query.get('status') || null,
      messageType: query && query.get('messageType') || null,
      dispatchGroupId: query && query.get('dispatchGroupId') || null,
      search: query && query.get('search') || null,
      limit: query && query.get('limit') ? Number(query.get('limit')) : 50,
      offset: query && query.get('offset') ? Number(query.get('offset')) : 0,
    });
    return sendSuccess(res, data);
  }

  const msgEventsMatch = method === 'GET' && subPath.match(/^\/messages\/([^/]+)\/events$/);
  if (msgEventsMatch) {
    orgScopeService.assertPermission(scope, 'comm.logs.read');
    const id = decodeURIComponent(msgEventsMatch[1]);
    const message = await commRepo.getMessageById(id, { scope });
    if (!message) return sendError(res, 'Message not found or outside scope', 404, 'NOT_FOUND');
    const events = await commRepo.listMessageEvents(id);
    return sendSuccess(res, { events });
  }

  const msgDetailMatch = method === 'GET' && subPath.match(/^\/messages\/([^/]+)$/);
  if (msgDetailMatch) {
    orgScopeService.assertPermission(scope, 'comm.logs.read');
    const id = decodeURIComponent(msgDetailMatch[1]);
    const message = await commRepo.getMessageById(id, { scope });
    if (!message) return sendError(res, 'Message not found or outside scope', 404, 'NOT_FOUND');
    const [events, siblings] = await Promise.all([
      commRepo.listMessageEvents(id),
      commRepo.listDispatchGroupMessages(message.dispatch_group_id, { scope }),
    ]);
    return sendSuccess(res, { message, events, siblings });
  }

  const dispatchGroupMatch = method === 'GET' && subPath.match(/^\/dispatch-groups\/([^/]+)$/);
  if (dispatchGroupMatch) {
    orgScopeService.assertPermission(scope, 'comm.logs.read');
    const groupId = decodeURIComponent(dispatchGroupMatch[1]);
    const messages = await commRepo.listDispatchGroupMessages(groupId, { scope });
    return sendSuccess(res, { dispatchGroupId: groupId, messages });
  }

  if (method === 'POST' && subPath === '/messages/dispatch') {
    orgScopeService.assertPermission(scope, 'comm.worker.manage');
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
    const validated = await resolveAndValidateTargetScope({
      orgRepo,
      businessUnitId: body.businessUnitId || null,
      cityId: body.cityId || null,
      scope,
    });
    const dispatched = await commEngine.enqueueDispatch({
      messageType: body.messageType,
      recipient: body.recipient || {},
      variables: body.variables || {},
      language: body.language || null,
      businessUnitId: validated.businessUnitId,
      cityId: validated.cityId,
      linkedEntityType: body.linkedEntityType || null,
      linkedEntityId: body.linkedEntityId || null,
      idempotencyKey: body.idempotencyKey || null,
      metadata: body.metadata || {},
      actor: actorName,
    });
    return sendSuccess(res, dispatched, 201);
  }

  const retryMatch = method === 'POST' && subPath.match(/^\/messages\/([^/]+)\/retry$/);
  if (retryMatch) {
    orgScopeService.assertPermission(scope, 'comm.retry.execute');
    const sourceMessageId = decodeURIComponent(retryMatch[1]);
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});

    const result = await commRepo.executeAtomicManualRetry({
      sourceMessageId,
      scope,
      actorKey: scope.username || scope.actorId || 'admin',
      actorRole: scope.role,
      reason: body.reason,
      duplicateRiskAcknowledged: Boolean(body.duplicateRiskAcknowledged),
      reconcileFn: commWorker.reconcileUncertainMessage,
      ipAddress: commCrypto.maskIp(clientIp),
    });
    return sendSuccess(res, result, 201);
  }

  // --- D. Templates ---
  if (method === 'GET' && subPath === '/templates') {
    orgScopeService.assertPermission(scope, 'comm.templates.read');
    const templates = await commRepo.listTemplates({
      messageType: query && query.get('messageType') || null,
      channel: query && query.get('channel') || null,
      language: query && query.get('language') || null,
      approvalStatus: query && query.get('approvalStatus') || null,
    });
    return sendSuccess(res, { templates, canEdit: scope.isSuperadmin });
  }

  if (method === 'POST' && subPath === '/templates') {
    orgScopeService.assertPermission(scope, 'comm.templates.write');
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
    const template = await commRepo.createTemplateVersion({
      templateKey: body.templateKey,
      messageType: body.messageType,
      channel: body.channel,
      language: body.language || 'en',
      subjectTemplate: body.subjectTemplate || null,
      bodyTemplate: body.bodyTemplate,
      variablesSchema: body.variablesSchema || [],
      providerTemplateId: body.providerTemplateId || null,
      dltTemplateId: body.dltTemplateId || null,
      approvalStatus: body.approvalStatus || 'draft',
      actor: actorName,
      ipAddress: commCrypto.maskIp(clientIp),
    });
    return sendSuccess(res, { template }, 201);
  }

  const tplVersionMatch = method === 'POST' && subPath.match(/^\/templates\/([^/]+)\/version$/);
  if (tplVersionMatch) {
    orgScopeService.assertPermission(scope, 'comm.templates.write');
    const baseId = decodeURIComponent(tplVersionMatch[1]);
    const existing = await commRepo.getTemplateById(baseId);
    if (!existing) return sendError(res, 'Base template not found', 404, 'NOT_FOUND');
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
    const template = await commRepo.createTemplateVersion({
      templateKey: existing.template_key,
      messageType: existing.message_type,
      channel: existing.channel,
      language: existing.language,
      subjectTemplate: body.subjectTemplate !== undefined ? body.subjectTemplate : existing.subject_template,
      bodyTemplate: body.bodyTemplate || existing.body_template,
      variablesSchema: body.variablesSchema || existing.variables_schema,
      providerTemplateId: body.providerTemplateId !== undefined ? body.providerTemplateId : existing.provider_template_id,
      dltTemplateId: body.dltTemplateId !== undefined ? body.dltTemplateId : existing.dlt_template_id,
      approvalStatus: body.approvalStatus || 'draft',
      actor: actorName,
      ipAddress: commCrypto.maskIp(clientIp),
    });
    return sendSuccess(res, { template }, 201);
  }

  const tplApprovalMatch = method === 'PATCH' && subPath.match(/^\/templates\/([^/]+)\/approval$/);
  if (tplApprovalMatch) {
    orgScopeService.assertPermission(scope, 'comm.templates.write');
    const id = decodeURIComponent(tplApprovalMatch[1]);
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
    const template = await commRepo.updateTemplateApproval({
      id,
      approvalStatus: body.approvalStatus,
      actor: actorName,
      ipAddress: commCrypto.maskIp(clientIp),
    });
    return sendSuccess(res, { template });
  }

  if (method === 'POST' && subPath === '/templates/preview') {
    orgScopeService.assertPermission(scope, 'comm.templates.read');
    const body = req ? await readJsonBody(req) : {};
    let subjectTemplate = body.subjectTemplate || null;
    let bodyTemplate = body.bodyTemplate || '';
    if (body.templateId) {
      const tpl = await commRepo.getTemplateById(body.templateId);
      if (!tpl) return sendError(res, 'Template not found', 404, 'NOT_FOUND');
      subjectTemplate = tpl.subject_template;
      bodyTemplate = tpl.body_template;
    }
    const rendered = templateRenderService.renderTemplate({
      subjectTemplate,
      bodyTemplate,
      variables: body.variables || {},
    });
    return sendSuccess(res, { preview: rendered });
  }

  // --- E. Consent & Preferences (COMM-D26) ---
  if (method === 'GET' && subPath === '/consent/audit') {
    orgScopeService.assertPermission(scope, 'comm.consent.read');
    const limit = Math.min(Math.max(Number(query && query.get('limit') || 50), 1), 200);
    const logs = await auditLogsRepo.queryLogs({ entityType: 'comm_preference', limit, offset: 0 });
    return sendSuccess(res, { auditLogs: logs });
  }

  if (method === 'GET' && subPath === '/consent') {
    const buId = query && query.get('businessUnitId') || null;
    const cityId = query && query.get('cityId') || null;
    orgScopeService.assertPermission(scope, 'comm.consent.read', { businessUnitId: buId, cityId });
    assertScopeFilters(scope, { businessUnitId: buId, cityId });

    const preferences = await commRepo.listPreferences({
      scope,
      businessUnitId: buId,
      cityId,
      partyType: query && query.get('partyType') || null,
      limit: query && query.get('limit') ? Number(query.get('limit')) : 50,
      offset: query && query.get('offset') ? Number(query.get('offset')) : 0,
    });
    return sendSuccess(res, { preferences });
  }

  const consentPartyMatch = subPath.match(/^\/consent\/([^/]+)\/([^/]+)$/);
  if (consentPartyMatch) {
    const partyType = decodeURIComponent(consentPartyMatch[1]);
    const partyId = decodeURIComponent(consentPartyMatch[2]);
    if (!['customer', 'staff', 'lead'].includes(partyType)) {
      return sendError(res, 'Invalid partyType', 400, 'VALIDATION_ERROR');
    }

    if (method === 'GET') {
      orgScopeService.assertPermission(scope, 'comm.consent.read');
      const pref = await commRepo.getPreference({ partyType, partyId });
      if (pref && !scope.isSuperadmin) {
        assertScopeFilters(scope, { businessUnitId: pref.business_unit_id, cityId: pref.city_id });
      }
      return sendSuccess(res, { preference: pref });
    }

    if (method === 'PUT') {
      orgScopeService.assertPermission(scope, 'comm.consent.write');
      const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
      const existing = await commRepo.getPreference({ partyType, partyId });
      if (existing && !scope.isSuperadmin) {
        assertScopeFilters(scope, { businessUnitId: existing.business_unit_id, cityId: existing.city_id });
      }
      const validated = await resolveAndValidateTargetScope({
        orgRepo,
        businessUnitId: body.businessUnitId || existing?.business_unit_id || null,
        cityId: body.cityId || existing?.city_id || null,
        scope,
      });

      const preference = await commRepo.upsertPreference({
        partyType,
        partyId,
        businessUnitId: validated.businessUnitId,
        cityId: validated.cityId,
        preferredLanguage: body.preferredLanguage || 'en',
        smsOptIn: body.smsOptIn !== undefined ? Boolean(body.smsOptIn) : true,
        whatsappOptIn: body.whatsappOptIn !== undefined ? Boolean(body.whatsappOptIn) : true,
        emailOptIn: body.emailOptIn !== undefined ? Boolean(body.emailOptIn) : true,
        marketingOptIn: Boolean(body.marketingOptIn),
        marketingOptOut: Boolean(body.marketingOptOut),
        marketingOptOutReason: body.marketingOptOutReason || null,
        consentSource: body.consentSource || 'admin_portal',
        actor: actorName,
        ipAddress: commCrypto.maskIp(clientIp),
      });
      return sendSuccess(res, { preference });
    }
  }

  // --- F. Unified Inbox ---
  if (method === 'GET' && subPath === '/inbox/conversations') {
    const buId = query && query.get('businessUnitId') || null;
    const cityId = query && query.get('cityId') || null;
    orgScopeService.assertPermission(scope, 'comm.inbox.read', { businessUnitId: buId, cityId });
    assertScopeFilters(scope, { businessUnitId: buId, cityId });

    const conversations = await commRepo.listConversations({
      scope,
      businessUnitId: buId,
      cityId,
      channel: query && query.get('channel') || null,
      status: query && query.get('status') || null,
      limit: query && query.get('limit') ? Number(query.get('limit')) : 50,
      offset: query && query.get('offset') ? Number(query.get('offset')) : 0,
    });
    return sendSuccess(res, { conversations });
  }

  if (method === 'POST' && subPath === '/inbox/conversations') {
    orgScopeService.assertPermission(scope, 'comm.inbox.write');
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
    const validated = await resolveAndValidateTargetScope({
      orgRepo,
      businessUnitId: body.businessUnitId || null,
      cityId: body.cityId || null,
      scope,
    });
    const addr = String(body.externalAddress || '').trim();
    if (!addr || !body.bodyText) {
      return sendError(res, 'externalAddress and bodyText are required', 400, 'VALIDATION_ERROR');
    }
    const ch = body.channel || 'whatsapp';
    const created = await commRepo.createOrAppendConversation({
      channel: ch,
      partyType: body.partyType || 'customer',
      partyId: body.partyId || null,
      customerName: body.customerName || null,
      externalAddressMasked: commCrypto.maskAddress(ch, addr),
      externalAddressHash: commCrypto.hashIdentifier(addr),
      subject: body.subject || null,
      businessUnitId: validated.businessUnitId,
      cityId: validated.cityId,
      direction: body.direction || 'inbound',
      senderType: body.senderType || 'customer',
      senderLabel: body.senderLabel || body.customerName || 'Customer',
      bodyText: body.bodyText,
    });
    return sendSuccess(res, created, 201);
  }

  const convMsgMatch = method === 'POST' && subPath.match(/^\/inbox\/conversations\/([^/]+)\/messages$/);
  if (convMsgMatch) {
    orgScopeService.assertPermission(scope, 'comm.inbox.write');
    const convId = decodeURIComponent(convMsgMatch[1]);
    const detail = await commRepo.getConversationDetail(convId, { scope });
    if (!detail) return sendError(res, 'Conversation not found or outside scope', 404, 'NOT_FOUND');
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
    if (!body.bodyText || !String(body.bodyText).trim()) {
      return sendError(res, 'bodyText is required', 400, 'VALIDATION_ERROR');
    }
    const appended = await commRepo.createOrAppendConversation({
      conversationId: convId,
      channel: detail.conversation.channel,
      externalAddressMasked: detail.conversation.external_address_masked,
      externalAddressHash: detail.conversation.external_address_hash,
      direction: body.direction || 'outbound',
      senderType: body.direction === 'internal_note' ? 'admin' : (body.senderType || 'admin'),
      senderLabel: actorName,
      bodyText: String(body.bodyText).trim(),
    });
    return sendSuccess(res, appended, 201);
  }

  const convDetailMatch = subPath.match(/^\/inbox\/conversations\/([^/]+)$/);
  if (convDetailMatch) {
    const convId = decodeURIComponent(convDetailMatch[1]);
    if (method === 'GET') {
      orgScopeService.assertPermission(scope, 'comm.inbox.read');
      const detail = await commRepo.getConversationDetail(convId, { scope });
      if (!detail) return sendError(res, 'Conversation not found or outside scope', 404, 'NOT_FOUND');
      return sendSuccess(res, detail);
    }
    if (method === 'PATCH') {
      orgScopeService.assertPermission(scope, 'comm.inbox.write');
      const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
      const conversation = await commRepo.updateConversation({
        id: convId,
        scope,
        assignedToUserId: body.assignedToUserId,
        assignedToUsername: body.assignedToUsername,
        status: body.status,
        actor: actorName,
        ipAddress: commCrypto.maskIp(clientIp),
      });
      return sendSuccess(res, { conversation });
    }
  }

  // --- G. OTP Security & Emergency Shutdown ---
  if (method === 'GET' && subPath === '/otp/security') {
    orgScopeService.assertPermission(scope, 'comm.otp.security.read');
    const [securityState, auditLogs] = await Promise.all([
      commRepo.getSecurityState('global_otp'),
      auditLogsRepo.queryLogs({ entityType: 'comm_security_state', limit: 50, offset: 0 }),
    ]);
    return sendSuccess(res, {
      securityState,
      canManage: scope.isSuperadmin,
      auditLogs,
    });
  }

  if (method === 'POST' && subPath === '/otp/security/shutdown') {
    orgScopeService.assertPermission(scope, 'comm.otp.security.manage');
    const body = orgScopeService.stripEscalationFields(req ? await readJsonBody(req) : {});
    const securityState = await commRepo.updateOtpEmergencyShutdown({
      scopeKey: 'global_otp',
      shutdown: Boolean(body.shutdown),
      reason: body.reason,
      actor: actorName,
      ipAddress: commCrypto.maskIp(clientIp),
    });
    return sendSuccess(res, { securityState });
  }

  // --- H. Worker / Reconciliation Manual Trigger (Superadmin only) ---
  if (method === 'POST' && subPath === '/worker/run-once') {
    orgScopeService.assertPermission(scope, 'comm.worker.manage');
    const [workerResult, receiptResult] = await Promise.all([
      commWorker.runWorkerCycle({ workerId: `admin-manual:${actorName}` }),
      commWorker.runReceiptWaitSweep(),
    ]);
    return sendSuccess(res, { workerResult, receiptResult });
  }

  return false;
}

module.exports = {
  handleCommunicationsRoute,
};
