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
      const receipt = await require('../../services/aiCrmActions').execute(db, { ownerId: authContext.actor.adminId, operationId: executePath[1] });
      deps.invalidateLiveCustomersCache?.();
      return sendSuccess(res, receipt);
    } catch (err) {
      const safeDomainCodes = new Set(['CRM_SAVE_FAILED', 'DUPLICATE_CUSTOMER_PHONE', 'AI_CRM_MUTATION_DENIED', 'AI_CRM_DENIED', 'INVALID_ACTION']);
      const msg = safeDomainCodes.has(err?.code) && err?.message ? err.message : 'CRM execution denied or unavailable';
      return sendError(res, msg, 403, err?.code || 'AI_CRM_EXECUTION_DENIED');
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
