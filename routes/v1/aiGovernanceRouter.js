'use strict';
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const defaultDb = require('../../db');
const { createAiGovernanceService } = require('../../services/aiGovernanceService');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function handleAiGovernanceRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  res.setHeader('Cache-Control', 'no-store');
  if (!authContext || !authContext.actor) return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  if (authContext.actorType !== 'admin' || !scope.isSuperadmin) {
    return sendError(res, 'Only the authorized business owner can access AI governance', 403, 'FORBIDDEN');
  }

  const db = deps.db || defaultDb;

  const setupPath = subPath.match(/^\/(connections\/chatgpt\/passkey|security\/restore)\/(start|finish)$/);
  if (method === 'POST' && setupPath) {
    try {
      const service = require('../../services/aiPasskeySetup');
      return sendSuccess(res, await service[setupPath[2] === 'start' ? 'begin' : 'finish'](db, authContext, setupPath[1] === 'security/restore' ? 'restore' : 'connect', await readJsonBody(req, 32768)));
    } catch (err) {
      return sendError(res, err?.message || 'Owner verification denied or unavailable', 403, 'AI_OWNER_SETUP_DENIED');
    }
  }

  if (method === 'GET' && subPath === '/capability-status') {
    try {
      return sendSuccess(res, await require('../../services/aiCapabilityStatus').capabilityStatus(db, authContext.actor.adminId));
    } catch {
      return sendError(res, 'Capability status unavailable', 503, 'AI_CAPABILITY_STATUS_UNAVAILABLE');
    }
  }

  if (method === 'GET' && subPath === '/readiness') {
    try {
      return sendSuccess(res, await require('../../services/aiOperationalReadiness').readiness(db, authContext.actor.adminId));
    } catch {
      return sendError(res, 'Readiness unavailable', 503, 'AI_READINESS_UNAVAILABLE');
    }
  }

  if (method === 'GET' && subPath === '/bi-health') {
    try {
      const { checkRegistryDrift, BI_SCOPES, BI_SCOPE_METADATA, BI_TOOL_SCOPES } = require('../../services/aiScopeRegistry');
      const { ENTITIES } = require('../../services/biSemanticRegistry');
      let dbCaps = null;
      try {
        const capRes = await db.query('SELECT capability_key, lifecycle, execution_enabled FROM public.ai_capabilities');
        dbCaps = capRes.rows;
      } catch { dbCaps = null; }
      const drift = checkRegistryDrift({ dbCapabilities: dbCaps, env: process.env });
      const modules = [...new Set(Object.values(ENTITIES).map((e) => e.module))].sort();
      return sendSuccess(res, {
        ...drift,
        endpoint: '/api/v1/ai-gateway/mcp',
        readOnlyEnforced: true,
        arbitrarySqlAllowed: false,
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        entityCount: Object.keys(ENTITIES).length,
        modules,
        domains: BI_SCOPES.map((s) => ({ scope: s, ...BI_SCOPE_METADATA[s] })),
        tools: Object.keys(BI_TOOL_SCOPES)
      });
    } catch {
      return sendError(res, 'BI health diagnostics unavailable', 503, 'AI_BI_HEALTH_UNAVAILABLE');
    }
  }

  if (method === 'POST' && subPath === '/connections/chatgpt/test') {
    try {
      if (!authContext.token) throw Error('Owner session required');
      const body = await readJsonBody(req, 4096);
      return sendSuccess(res, await require('../../services/aiOperationalReadiness').testConnection(db, authContext.actor.adminId, { token: body.token, mode: body.mode }));
    } catch (err) {
      return sendError(res, err?.message || 'Connection test failed', err?.statusCode || 403, err?.code || 'AI_CONNECTION_TEST_FAILED', err?.details || null);
    }
  }

  if (subPath === '/connections/chatgpt/setup' && ['GET', 'POST'].includes(method)) {
    try {
      if (!authContext.token) throw Error('Owner session required');
      const setup = require('../../services/aiConnectionSetup');
      return sendSuccess(res, method === 'GET' ? await setup.readiness(db, authContext.actor.adminId) : await setup.activate(db, authContext.actor.adminId, await readJsonBody(req, 4096)));
    } catch (err) {
      return sendError(res, err?.message || 'Connection setup denied or unavailable', 403, 'CONNECTION_SETUP_DENIED');
    }
  }

  // OAuth 2.1 Owner Consent Endpoints (authenticated CWP Admin Portal)
  if (method === 'GET' && subPath === '/oauth/consent-context') {
    try {
      const q = query ? Object.fromEntries(query.entries()) : {};
      return sendSuccess(res, await require('../../services/aiOAuthService').getConsentContext(db, authContext.actor.adminId, q));
    } catch (err) {
      return sendError(res, err?.message || 'OAuth consent context unavailable', err?.statusCode || 503, 'OAUTH_CONTEXT_UNAVAILABLE');
    }
  }
  if (method === 'POST' && subPath === '/oauth/authorize/start') {
    try {
      return sendSuccess(res, await require('../../services/aiOAuthService').beginConsentPasskey(db, authContext, await readJsonBody(req, 16384)));
    } catch (err) {
      return sendError(res, err?.message || 'OAuth passkey challenge unavailable', err?.statusCode || 403, err?.oauthError || 'OAUTH_AUTHORIZE_DENIED');
    }
  }
  if (method === 'POST' && subPath === '/oauth/authorize') {
    try {
      return sendSuccess(res, await require('../../services/aiOAuthService').issueAuthorizationCode(db, authContext, await readJsonBody(req, 32768)));
    } catch (err) {
      return sendError(res, err?.message || 'OAuth authorization failed', err?.statusCode || 403, err?.oauthError || 'OAUTH_AUTHORIZE_DENIED');
    }
  }

  // Feature Requests
  if (method === 'POST' && subPath === '/requirements/record') {
    try {
      if (!authContext.token) throw Error('Owner session required');
      const body = await readJsonBody(req, 4096);
      return sendSuccess(res, await require('../../services/aiGapCapture').recordOwnerGap(db, {
        ownerId: authContext.actor.adminId,
        businessUnitId: body.businessUnitId,
        capability: body.capability,
        description: body.description,
        businessObjective: body.businessObjective,
        priority: body.priority
      }));
    } catch (err) {
      return sendError(res, err?.message || 'Feature request could not be recorded', 403, 'GAP_RECORD_DENIED');
    }
  }

  const reqPatch = subPath.match(/^\/requirements\/([^/]+)$/);
  if (method === 'PATCH' && reqPatch && UUID.test(reqPatch[1])) {
    try {
      if (!authContext.token) throw Error('Owner session required');
      const body = await readJsonBody(req, 2048);
      return sendSuccess(res, await require('../../services/aiGapCapture').updateGapStatus(db, {
        ownerId: authContext.actor.adminId,
        requirementId: reqPatch[1],
        status: body.status,
        priority: body.priority
      }));
    } catch (err) {
      return sendError(res, err?.message || 'Feature request update denied', 403, 'GAP_UPDATE_DENIED');
    }
  }

  // Owner-only emergency write lock: never grants access or enables an agent.
  if ((subPath === '/security' && method === 'GET') || (subPath === '/security/lockdown' && method === 'POST')) {
    const { createAiOwnerSecurityService } = require('../../services/aiOwnerSecurityService');
    const security = createAiOwnerSecurityService(db);
    try {
      return sendSuccess(res, method === 'POST' ? await security.lockdown(authContext.actor.adminId) : await security.status());
    } catch {
      return sendError(res, 'AI security state is unavailable; gateway remains locked', 503, 'AI_SECURITY_UNAVAILABLE');
    }
  }

  if (method === 'POST' && ['/security/enrollment/start', '/security/enrollment/finish'].includes(subPath)) {
    try {
      const { enrollmentAction } = require('../../services/aiEnrollmentEndpoint');
      return sendSuccess(res, await enrollmentAction(db, authContext, await readJsonBody(req, 32768), subPath.endsWith('/start') ? 'start' : 'finish'));
    } catch {
      return sendError(res, 'Passkey setup could not be authorized. Request a new independent authorization if needed.', 403, 'ENROLLMENT_DENIED');
    }
  }

  if (method === 'POST' && subPath === '/security/recovery/revoke-one') {
    try {
      const body = await readJsonBody(req, 4096);
      if (!authContext.token || body.confirm !== true) throw new Error('Confirmation required');
      const { authorizeRecovery } = require('../../services/aiRecoveryAuthorization');
      return sendSuccess(res, await require('../../services/aiSingleCredentialRevocation').revokeCredential(db, authContext.actor.adminId, body.reference, (c, id) => authorizeRecovery(c, id, body.proof)));
    } catch {
      return sendError(res, 'Revocation denied, unavailable, or last active passkey', 403, 'REVOCATION_DENIED');
    }
  }

  if (method === 'POST' && subPath === '/security/recovery/revoke-all') {
    try {
      const { authorizeRecovery } = require('../../services/aiRecoveryAuthorization');
      const { revokeAllOwnerCredentials } = require('../../services/aiCredentialRevocation');
      const body = await readJsonBody(req, 4096);
      if (!authContext.token || body.confirm !== true) throw new Error('Confirmation required');
      return sendSuccess(res, await revokeAllOwnerCredentials(db, authContext.actor.adminId, (client, ownerId) => authorizeRecovery(client, ownerId, body.proof)));
    } catch {
      return sendError(res, 'Recovery authorization denied or unavailable', 403, 'RECOVERY_DENIED');
    }
  }

  const revoke = subPath.match(/^\/agents\/([^/]+)\/revoke$/);
  if (method === 'POST' && revoke && UUID.test(revoke[1])) {
    try {
      if (!authContext.token || (await readJsonBody(req, 4096)).confirm !== true) throw new Error('Confirmation required');
      return sendSuccess(res, await require('../../services/aiReadGateway').revokeAgent(db, revoke[1], authContext.actor.adminId));
    } catch {
      return sendError(res, 'Connection revocation unavailable', 403, 'REVOCATION_DENIED');
    }
  }

  // U6 — Secure Notification Reminder for an existing pending approval
  const remindPath = subPath.match(/^\/approvals\/([^/]+)\/remind$/);
  if (method === 'POST' && remindPath && UUID.test(remindPath[1])) {
    try {
      if (!authContext.token) throw new Error('Owner session required');
      const body = await readJsonBody(req, 2048);
      const pushSvc = require('../../services/aiOwnerPushService');
      const queued = await pushSvc.queueReminderNotification(db, authContext.actor.adminId, remindPath[1], {
        idempotencyKey: body?.idempotencyKey || null,
      });
      if (queued.status === 'queued' && queued.queued > 0) {
        const dispatch = await pushSvc
          .dispatchPendingReminders(db, { operationId: remindPath[1], reminderNumber: queued.reminderNumber })
          .catch((err) => ({ accepted: 0, failed: 1, expired: 0, error: err?.message || 'dispatch_error' }));
        const finalStatus =
          dispatch.accepted > 0
            ? 'provider_accepted'
            : dispatch.expired > 0
              ? 'subscription_expired'
              : dispatch.failed > 0
                ? 'delivery_failed'
                : 'queued';
        const finalMessage =
          finalStatus === 'provider_accepted'
            ? 'Reminder notification accepted by push provider. Physical delivery depends on your device connection.'
            : finalStatus === 'subscription_expired'
              ? 'Your device notification subscription has expired. Open Owner Security to repair this device.'
              : finalStatus === 'delivery_failed'
                ? 'Reminder could not be delivered right now. You can review the request directly here.'
                : queued.message;
        return sendSuccess(res, { ...queued, deliveryStatus: finalStatus, message: finalMessage, dispatch });
      }
      return sendSuccess(res, { ...queued, deliveryStatus: queued.status, dispatch: null });
    } catch (err) {
      const status = err?.statusCode || 403;
      const code = err?.code || 'REMINDER_DENIED';
      const { translateErrorMessage } = require('../../services/aiBusinessReviewPresenter');
      return sendError(res, translateErrorMessage(code, err?.message), status, code, err?.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : null);
    }
  }

  // U5 — Authoritative Global Pending Approval Indicator Count (one batch counts as 1)
  if (method === 'GET' && subPath === '/approvals/pending-count') {
    try {
      const svc = deps.aiGovernanceService || createAiGovernanceService(db);
      return sendSuccess(res, await svc.pendingApprovalCount(authContext.actor.adminId));
    } catch (err) {
      if (err?.code === '42P01') {
        return sendSuccess(res, { pendingCount: 0, pendingSingleCount: 0, pendingBatchCount: 0, locked: true, migrationPending: true });
      }
      return sendError(res, 'Pending approval count unavailable', 503, 'PENDING_COUNT_UNAVAILABLE');
    }
  }

  const lifecycle = subPath.match(/^\/approvals\/([^/]+)\/(reject|retry)$/);
  if (method === 'POST' && lifecycle && UUID.test(lifecycle[1])) {
    try {
      if (!authContext.token) throw new Error('Owner session required');
      const body = await readJsonBody(req, 4096);
      if (body.confirm !== true) throw new Error('Confirmation required');
      const { rejectProposal, expireApproval } = require('../../services/aiApprovalLifecycle');
      return sendSuccess(res, await (lifecycle[2] === 'reject' ? rejectProposal : expireApproval)(db, authContext.actor.adminId, lifecycle[1]));
    } catch {
      return sendError(res, 'Approval request unavailable', 403, 'APPROVAL_UNAVAILABLE');
    }
  }

  const approvalPath = subPath.match(/^\/approvals\/([^/]+)\/(review|start|finish)$/);
  if (approvalPath && UUID.test(approvalPath[1]) && ((method === 'GET' && approvalPath[2] === 'review') || (method === 'POST' && approvalPath[2] !== 'review'))) {
    try {
      const { reviewProposal, approvalAction } = require('../../services/aiApprovalEndpoint');
      return sendSuccess(res, method === 'GET' ? await reviewProposal(db, authContext, approvalPath[1]) : await approvalAction(db, authContext, approvalPath[1], approvalPath[2], await readJsonBody(req, 32768)));
    } catch {
      return sendError(res, 'Validated approval is unavailable or authorization failed', 403, 'APPROVAL_UNAVAILABLE');
    }
  }

  const executePath = subPath.match(/^\/approvals\/([^/]+)\/execute$/);
  if (method === 'POST' && executePath && UUID.test(executePath[1])) {
    try {
      if (!authContext.token || (await readJsonBody(req, 4096)).confirm !== true) throw Error('Confirmation required');
      const receipt = await require('../../services/aiCrmActions').execute(db, { ownerId: authContext.actor.adminId, operationId: executePath[1], sessionHash: require('node:crypto').createHash('sha256').update(authContext.token).digest('hex') });
      deps.invalidateLiveCustomersCache?.();
      return sendSuccess(res, receipt);
    } catch (err) {
      const safeDomainCodes = new Set(['CRM_SAVE_FAILED', 'DUPLICATE_CUSTOMER_PHONE', 'AI_CRM_MUTATION_DENIED', 'AI_CRM_DENIED', 'INVALID_ACTION', 'PROHIBITED_ACTION', 'OWNER_SESSION_REQUIRED']);
      const msg = safeDomainCodes.has(err?.code) && err?.message ? err.message : 'CRM execution denied or unavailable';
      return sendError(res, msg, 403, err?.code || 'AI_CRM_EXECUTION_DENIED');
    }
  }

  // P2.5 — Single orchestrated Verify & Execute endpoint
  const verifyExecPath = subPath.match(/^\/approvals\/([^/]+)\/verify-and-execute$/);
  if (method === 'POST' && verifyExecPath && UUID.test(verifyExecPath[1])) {
    try {
      const body = await readJsonBody(req, 32768);
      const outcome = await require('../../services/aiApprovalEndpoint').verifyAndExecute(db, authContext, verifyExecPath[1], body);
      if (!outcome.approvedOnly) deps.invalidateLiveCustomersCache?.();
      return sendSuccess(res, outcome);
    } catch (err) {
      return sendError(res, err?.message || 'Verification or execution failed', 403, err?.code || 'APPROVAL_UNAVAILABLE');
    }
  }

  // P1 — Trusted Sessions (10 min / 5 ops max, append-only notes only, feature-flagged)
  if (method === 'GET' && subPath === '/trusted-session') {
    try {
      return sendSuccess(res, await require('../../services/aiTrustedSessionService').getStatus(db, authContext.actor.adminId));
    } catch (err) {
      if (err?.code === '42P01') {
        const pol = require('../../services/aiTrustedSessionPolicy');
        const prof = pol.resolveDelegationProfile(process.env);
        return sendSuccess(res, {
          enabled: false,
          locked: true,
          profile: prof.id,
          profileLabel: prof.label,
          ttlMinutes: prof.ttlMinutes,
          ttlSeconds: prof.ttlSeconds,
          maxOperations: prof.maxOperations,
          maxBatchSize: prof.maxBatchSize,
          allowedScopes: [...pol.ALLOWED_CAPABILITIES],
          allowedActionCategories: pol.ALLOWED_DELEGATED_ACTIONS,
          activeSession: null,
          recentUsage: [],
          migrationPending: true,
        });
      }
      return sendError(res, 'Trusted session status unavailable', 503, 'TRUSTED_SESSION_UNAVAILABLE');
    }
  }
  if (method === 'POST' && ['/trusted-session/activate/start', '/trusted-session/activate/finish'].includes(subPath)) {
    try {
      const ts = require('../../services/aiTrustedSessionService');
      const body = await readJsonBody(req, 32768);
      return sendSuccess(res, subPath.endsWith('/start') ? await ts.beginActivation(db, authContext, body) : await ts.finishActivation(db, authContext, body));
    } catch (err) {
      return sendError(res, err?.message || 'Trusted session activation denied', err?.statusCode || 403, err?.code || 'AI_TRUSTED_SESSION_DENIED');
    }
  }
  const tsRevoke = subPath.match(/^\/trusted-session\/([^/]+)\/revoke$/);
  if (method === 'POST' && tsRevoke && UUID.test(tsRevoke[1])) {
    try {
      const body = await readJsonBody(req, 2048);
      if (!authContext.token || body.confirm !== true) throw Error('Confirmation required');
      return sendSuccess(res, await require('../../services/aiTrustedSessionService').revokeSession(db, authContext.actor.adminId, tsRevoke[1], 'owner_revoked'));
    } catch (err) {
      return sendError(res, err?.message || 'Unable to end trusted session', err?.statusCode || 403, err?.code || 'TRUSTED_SESSION_REVOKE_DENIED');
    }
  }

  // P2 — Owner-Specific Push Approval Devices (bound to immutable owner UUID)
  if (method === 'GET' && subPath === '/devices/vapid-config') {
    try {
      const adminPush = require('../../services/adminPushService');
      const status = await adminPush.getVapidStatus();
      return sendSuccess(res, status);
    } catch (err) {
      return sendError(res, err?.message || 'VAPID public key configuration unavailable', 503, 'VAPID_CONFIG_UNAVAILABLE');
    }
  }
  if (method === 'GET' && subPath === '/devices') {
    try {
      const pushSvc = require('../../services/aiOwnerPushService');
      const result = await pushSvc.listDevices(db, authContext.actor.adminId);
      return sendSuccess(res, { ...result, enabled: pushSvc.isEnabled() });
    } catch (err) {
      if (err?.code === '42P01') return sendSuccess(res, { enabled: false, devices: [], vapid: { configured: false }, migrationPending: true });
      return sendError(res, 'Owner devices unavailable', 503, 'OWNER_DEVICES_UNAVAILABLE');
    }
  }
  if (method === 'POST' && subPath === '/devices/enroll') {
    return sendError(res, 'Fresh owner passkey verification is required to enroll an approval device (/devices/enroll/start and /finish).', 403, 'PASSKEY_REQUIRED');
  }
  if (method === 'POST' && ['/devices/enroll/start', '/devices/enroll/finish'].includes(subPath)) {
    try {
      const pushSvc = require('../../services/aiOwnerPushService');
      const body = await readJsonBody(req, 8192);
      const enriched = { ...body, userAgent: req.headers['user-agent'] || '' };
      if (subPath.endsWith('/start')) {
        return sendSuccess(res, await pushSvc.beginDeviceEnrollment(db, authContext, enriched));
      }
      const result = await pushSvc.finishDeviceEnrollment(db, authContext, enriched);
      if (result.redispatchedPendingApprovals > 0 && pushSvc.isEnabled()) {
        pushSvc.dispatchPending(db, {}).catch(() => {});
      }
      return sendSuccess(res, result);
    } catch (err) {
      return sendError(res, err?.message || 'Device enrollment denied', err?.statusCode || 403, err?.code || 'DEVICE_ENROLL_DENIED');
    }
  }
  if (method === 'POST' && subPath === '/devices/revoke-all') {
    try {
      const body = await readJsonBody(req, 2048);
      if (!authContext.token || body.confirm !== true) throw Error('Confirmation required');
      return sendSuccess(res, await require('../../services/aiOwnerPushService').revokeAllDevices(db, authContext.actor.adminId));
    } catch (err) {
      return sendError(res, err?.message || 'Unable to revoke devices', err?.statusCode || 403, err?.code || 'DEVICE_REVOKE_DENIED');
    }
  }
  const deviceTest = subPath.match(/^\/devices\/([^/]+)\/test$/);
  if (method === 'POST' && deviceTest && UUID.test(deviceTest[1])) {
    try {
      const body = await readJsonBody(req, 2048);
      if (!authContext.token || body.confirm !== true) throw Error('Confirmation required');
      const pushSvc = require('../../services/aiOwnerPushService');
      const queued = await pushSvc.queueTestNotification(db, authContext.actor.adminId, deviceTest[1]);
      // Trigger immediate best-effort dispatch; status endpoint & worker track durable completion
      const dispatch = await pushSvc.dispatchPendingTests(db, { testId: queued.test.id }).catch((err) => ({
        accepted: 0,
        failed: 1,
        error: err?.message || 'dispatch_error',
      }));
      const latest = await pushSvc.getTestStatus(db, authContext.actor.adminId, queued.test.id).catch(() => queued);
      return sendSuccess(res, { ...latest, dispatch });
    } catch (err) {
      return sendError(res, err?.message || 'Unable to send test notification', err?.statusCode || 403, err?.code || 'DEVICE_TEST_DENIED');
    }
  }
  const testStatusMatch = subPath.match(/^\/devices\/tests\/([^/]+)$/);
  if (method === 'GET' && testStatusMatch && UUID.test(testStatusMatch[1])) {
    try {
      return sendSuccess(res, await require('../../services/aiOwnerPushService').getTestStatus(db, authContext.actor.adminId, testStatusMatch[1]));
    } catch (err) {
      return sendError(res, err?.message || 'Notification test not found', err?.statusCode || 404, err?.code || 'TEST_NOT_FOUND');
    }
  }
  const testAckMatch = subPath.match(/^\/devices\/tests\/([^/]+)\/ack$/);
  if (method === 'POST' && testAckMatch && UUID.test(testAckMatch[1])) {
    try {
      const body = await readJsonBody(req, 2048);
      if (!authContext.token) throw Error('Owner session required');
      const methodHint = body.method === 'notification_open' ? 'notification_open' : 'owner_confirmed';
      return sendSuccess(res, await require('../../services/aiOwnerPushService').acknowledgeTestNotification(db, authContext.actor.adminId, testAckMatch[1], methodHint));
    } catch (err) {
      return sendError(res, err?.message || 'Unable to acknowledge notification test', err?.statusCode || 403, err?.code || 'TEST_ACK_DENIED');
    }
  }
  const deviceRevoke = subPath.match(/^\/devices\/([^/]+)\/revoke$/);
  if (method === 'POST' && deviceRevoke && UUID.test(deviceRevoke[1])) {
    try {
      const body = await readJsonBody(req, 2048);
      if (!authContext.token || body.confirm !== true) throw Error('Confirmation required');
      return sendSuccess(res, await require('../../services/aiOwnerPushService').revokeDevice(db, authContext.actor.adminId, deviceRevoke[1]));
    } catch (err) {
      return sendError(res, err?.message || 'Unable to revoke device', err?.statusCode || 403, err?.code || 'DEVICE_REVOKE_DENIED');
    }
  }

  // P3 — Batch Approval & Immutable Manifest Operations
  if (method === 'GET' && subPath === '/batches') {
    try {
      const batchSvc = require('../../services/aiBatchApprovalService');
      const result = await batchSvc.listBatches(db, authContext.actor.adminId);
      return sendSuccess(res, { ...result, enabled: batchSvc.isEnabled() });
    } catch (err) {
      if (err?.code === '42P01') return sendSuccess(res, { enabled: false, batches: [], maxBatchSize: 10, migrationPending: true });
      return sendError(res, 'Batch approvals unavailable', 503, 'BATCH_UNAVAILABLE');
    }
  }
  if (method === 'POST' && subPath === '/batches') {
    try {
      const body = await readJsonBody(req, 8192);
      return sendSuccess(res, await require('../../services/aiBatchApprovalService').createBatch(db, { ownerId: authContext.actor.adminId, operationIds: body.operationIds, executionMode: body.executionMode || 'atomic' }));
    } catch (err) {
      return sendError(res, err?.message || 'Unable to create batch proposal', err?.statusCode || 403, err?.code || 'AI_BATCH_DENIED');
    }
  }
  const batchReviewMatch = subPath.match(/^\/batches\/([^/]+)\/review$/);
  if (method === 'GET' && batchReviewMatch && UUID.test(batchReviewMatch[1])) {
    try {
      const batchSvc = require('../../services/aiBatchApprovalService');
      return sendSuccess(res, await batchSvc.getBatchReview(db, authContext, batchReviewMatch[1]));
    } catch (err) {
      return sendError(res, err?.message || 'Batch review unavailable', err?.statusCode || 404, err?.code || 'BATCH_NOT_FOUND');
    }
  }
  const batchOp = subPath.match(/^\/batches\/([^/]+)\/(exclude|cancel|reject|remind|approve\/start|verify-and-execute)$/);
  if (method === 'POST' && batchOp && UUID.test(batchOp[1])) {
    try {
      const batchSvc = require('../../services/aiBatchApprovalService');
      const body = await readJsonBody(req, 32768);
      if (batchOp[2] === 'exclude') return sendSuccess(res, await batchSvc.excludeItems(db, authContext.actor.adminId, batchOp[1], body.excludeOperationIds));
      if (batchOp[2] === 'cancel') {
        if (!authContext.token || body.confirm !== true) throw Error('Confirmation required');
        return sendSuccess(res, await batchSvc.cancelBatch(db, authContext.actor.adminId, batchOp[1]));
      }
      if (batchOp[2] === 'reject') {
        if (!authContext.token || body.confirm !== true) throw Error('Confirmation required');
        return sendSuccess(res, await batchSvc.rejectBatch(db, authContext.actor.adminId, batchOp[1], body.reason || 'owner_rejected'));
      }
      if (batchOp[2] === 'remind') {
        if (!authContext.token) throw Error('Owner session required');
        const pushSvc = require('../../services/aiOwnerPushService');
        const queued = await pushSvc.queueBatchReminderNotification(db, authContext.actor.adminId, batchOp[1], {
          idempotencyKey: body?.idempotencyKey || null,
        });
        if (queued.status === 'queued' && queued.queued > 0) {
          const dispatch = await pushSvc
            .dispatchPendingBatchReminders(db, { batchId: batchOp[1], reminderNumber: queued.reminderNumber })
            .catch((err) => ({ accepted: 0, failed: 1, expired: 0, error: err?.message || 'dispatch_error' }));
          const finalStatus =
            dispatch.accepted > 0
              ? 'provider_accepted'
              : dispatch.expired > 0
                ? 'subscription_expired'
                : dispatch.failed > 0
                  ? 'delivery_failed'
                  : 'queued';
          const finalMessage =
            finalStatus === 'provider_accepted'
              ? 'Batch reminder notification accepted by push provider. Physical delivery depends on your device connection.'
              : finalStatus === 'subscription_expired'
                ? 'Your device notification subscription has expired. Open Owner Security to repair this device.'
                : finalStatus === 'delivery_failed'
                  ? 'Reminder could not be delivered right now. You can review the batch directly here.'
                  : queued.message;
          return sendSuccess(res, { ...queued, deliveryStatus: finalStatus, message: finalMessage, dispatch });
        }
        return sendSuccess(res, { ...queued, deliveryStatus: queued.status, dispatch: null });
      }
      if (batchOp[2] === 'approve/start') return sendSuccess(res, await batchSvc.beginBatchApproval(db, authContext, batchOp[1]));
      const out = await batchSvc.verifyAndExecuteBatch(db, authContext, { batchId: batchOp[1], challenge: body.challenge, response: body.response });
      deps.invalidateLiveCustomersCache?.();
      return sendSuccess(res, out);
    } catch (err) {
      const details = err?.rollbackReceipt ? { rollbackReceipt: err.rollbackReceipt } : null;
      if (err?.retryAfterSeconds) {
        return sendError(res, err.message, err.statusCode || 429, err.code || 'REMINDER_COOLDOWN_ACTIVE', { retryAfterSeconds: err.retryAfterSeconds });
      }
      return sendError(res, err?.message || 'Batch action denied', err?.statusCode || 403, err?.code || 'AI_BATCH_DENIED', details);
    }
  }

  // P4 — Unified Owner Security Command Centre summary
  if (method === 'GET' && subPath === '/security/command-centre') {
    try {
      const ownerId = authContext.actor.adminId;
      const { createAiOwnerSecurityService } = require('../../services/aiOwnerSecurityService');
      const security = await createAiOwnerSecurityService(db).status();
      const [trustedRes, devicesRes, batchesRes, pendingCountRes, credsRes, agentsRes] = await Promise.all([
        require('../../services/aiTrustedSessionService').getStatus(db, ownerId).catch(() => ({ enabled: false, activeSession: null, recentUsage: [] })),
        require('../../services/aiOwnerPushService').listDevices(db, ownerId).catch(() => ({ devices: [] })),
        require('../../services/aiBatchApprovalService').listBatches(db, ownerId).catch(() => ({ batches: [] })),
        (deps.aiGovernanceService || createAiGovernanceService(db)).pendingApprovalCount(ownerId).catch(() => ({ pendingCount: 0, pendingSingleCount: 0, pendingBatchCount: 0 })),
        db.query('SELECT COUNT(*)::int AS active FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL', [ownerId]).catch(() => ({ rows: [{ active: 0 }] })),
        db.query("SELECT id, display_name, provider_code, status, last_used_at FROM public.ai_agent_connections ORDER BY display_name ASC LIMIT 20").catch(() => ({ rows: [] })),
      ]);
      const activeDevices = (devicesRes.devices || []).filter((d) => !d.revoked_at).length;
      const pendingBatches = pendingCountRes.pendingBatchCount ?? (batchesRes.batches || []).filter((b) => b.status === 'pending_approval').length;
      return sendSuccess(res, {
        security,
        activePasskeys: credsRes.rows[0]?.active || 0,
        activeApprovalDevices: activeDevices,
        pendingApprovals: pendingCountRes.pendingCount ?? 0,
        pendingSingleApprovals: pendingCountRes.pendingSingleCount ?? 0,
        pendingBatches,
        trustedSession: trustedRes,
        agents: agentsRes.rows,
        featureFlags: {
          AI_TRUSTED_SESSIONS_ENABLED: process.env.AI_TRUSTED_SESSIONS_ENABLED === 'true',
          AI_OWNER_PUSH_APPROVAL_ENABLED: process.env.AI_OWNER_PUSH_APPROVAL_ENABLED === 'true',
          AI_BATCH_APPROVAL_ENABLED: process.env.AI_BATCH_APPROVAL_ENABLED === 'true',
          AI_CRM_EXECUTION_ENABLED: process.env.AI_CRM_EXECUTION_ENABLED === 'true',
          AI_APPROVAL_UI_ENABLED: process.env.AI_APPROVAL_UI_ENABLED === 'true',
        },
      });
    } catch {
      return sendError(res, 'Security command centre unavailable', 503, 'SECURITY_COMMAND_CENTRE_UNAVAILABLE');
    }
  }

  // No other mutations permitted; no external agent token admission.
  if (method !== 'GET') return sendError(res, 'AI write access is disabled until independent owner verification is live', 405, 'AI_WRITES_LOCKED');

  const svc = deps.aiGovernanceService || createAiGovernanceService(db);
  try {
    if (subPath === '/security/history') {
      const ownerId = authContext.actor.adminId;
      if (typeof ownerId !== 'string' || !UUID.test(ownerId)) return sendError(res, 'Verified owner identity required', 403, 'OWNER_ID_REQUIRED');
      const { securityHistory } = require('../../services/aiSecurityHistory');
      return sendSuccess(res, await securityHistory(db, ownerId, query?.get('limit')));
    }
    if (subPath === '/security/credentials') {
      const ownerId = authContext.actor.adminId;
      if (typeof ownerId !== 'string' || !UUID.test(ownerId)) return sendError(res, 'Verified owner identity required', 403, 'OWNER_ID_REQUIRED');
      const { createAiCredentialInventory } = require('../../services/aiCredentialInventory');
      const inventory = await createAiCredentialInventory(db).list(ownerId);
      const readiness = await require('../../services/aiEnrollmentEndpoint').enrollmentReadiness(db, authContext);
      const recovery = require('../../services/aiRecoveryAuthorization').recoveryConfig();
      return sendSuccess(res, {
        ...inventory,
        enrollmentEnabled: readiness.enabled,
        enrollmentIssues: readiness.issues,
        enrollmentExpiresAt: readiness.expiresAt,
        revocationEnabled: !!(recovery && recovery.ownerId === ownerId && authContext.token)
      });
    }
    if (subPath === '/approvals') {
      const status = query?.get('status');
      const arg = status ? { limit: query?.get('limit'), status } : query?.get('limit');
      return sendSuccess(res, await svc.pendingApprovals(arg, authContext.actor.adminId));
    }
    if (subPath === '/business-preview/customer-records') {
      return sendSuccess(res, await require('../../services/aiBusinessRead').customerRecordSummary(db));
    }
    if (subPath === '/overview') return sendSuccess(res, await svc.overview());
    if (subPath === '/agents') return sendSuccess(res, await svc.agents());
    if (subPath === '/capabilities') return sendSuccess(res, await svc.capabilities());
    if (subPath === '/activity') {
      const hasFilters = Boolean(
        query?.get('page') ||
        query?.get('pageSize') ||
        query?.get('status') ||
        query?.get('department') ||
        query?.get('providerCode') ||
        query?.get('businessUnitId') ||
        query?.get('fromDate') ||
        query?.get('toDate') ||
        query?.get('search')
      );
      if (!hasFilters) {
        return sendSuccess(res, await svc.activity(query?.get('limit')));
      }
      return sendSuccess(res, await svc.activity({
        limit: query?.get('limit'),
        pageSize: query?.get('pageSize'),
        page: query?.get('page'),
        status: query?.get('status'),
        department: query?.get('department'),
        providerCode: query?.get('providerCode'),
        businessUnitId: query?.get('businessUnitId'),
        fromDate: query?.get('fromDate'),
        toDate: query?.get('toDate'),
        search: query?.get('search')
      }));
    }
    if (subPath === '/requirements') return sendSuccess(res, await svc.requirements(query?.get('limit')));
    const reqIncidents = subPath.match(/^\/requirements\/([^/]+)\/incidents$/);
    if (reqIncidents) {
      if (!UUID.test(reqIncidents[1])) return sendError(res, 'Invalid requirement ID', 400, 'INVALID_REQUIREMENT_ID');
      return sendSuccess(res, await require('../../services/aiGapCapture').listGapIncidents(db, reqIncidents[1]));
    }
    const m = subPath.match(/^\/activity\/([^/]+)\/events$/);
    if (m) {
      if (!UUID.test(m[1])) return sendError(res, 'Invalid activity ID', 400, 'INVALID_ACTIVITY_ID');
      return sendSuccess(res, await svc.events(m[1]));
    }
    return false;
  } catch (err) {
    // Schema has not been deployed yet, or the database is temporarily unavailable.
    // Never silently fall back to fictitious in-memory activity records.
    if (err && err.code === '42P01') {
      return sendError(res, 'AI governance schema has not been migrated', 503, 'AI_SCHEMA_PENDING');
    }
    console.error('[AI Governance] Read failed:', err && err.code ? err.code : 'UNKNOWN');
    return sendError(res, 'AI governance data is temporarily unavailable', 503, 'AI_GOVERNANCE_UNAVAILABLE');
  }
}

module.exports = { handleAiGovernanceRoute };
