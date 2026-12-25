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
  // Owner-only emergency write lock: never grants access or enables an agent.
  if (subPath === '/security' && method === 'GET' || subPath === '/security/lockdown' && method === 'POST') {
    const { createAiOwnerSecurityService } = require('../../services/aiOwnerSecurityService');
    const security = createAiOwnerSecurityService(deps.db || defaultDb);
    try {
      return sendSuccess(res, method === 'POST' ? await security.lockdown() : await security.status());
    } catch (err) {
      return sendError(res, 'AI security state is unavailable; gateway remains locked', 503, 'AI_SECURITY_UNAVAILABLE');
    }
  }
  if(method==='POST' && ['/security/enrollment/start','/security/enrollment/finish'].includes(subPath)) {
    try {
      const {enrollmentAction}=require('../../services/aiEnrollmentEndpoint');
      return sendSuccess(res,await enrollmentAction(deps.db||defaultDb,authContext,await readJsonBody(req,32768),subPath.endsWith('/start')?'start':'finish'));
    } catch { return sendError(res,'Passkey setup could not be authorized. Request a new independent authorization if needed.',403,'ENROLLMENT_DENIED'); }
  }
  // No other mutations permitted; no external agent token admission.
  if (method !== 'GET') return sendError(res, 'AI write access is disabled until independent owner verification is live', 405, 'AI_WRITES_LOCKED');
  const svc = deps.aiGovernanceService || createAiGovernanceService(deps.db || defaultDb);
  try {
    if (subPath === '/security/history') {
      const ownerId = authContext.actor.adminId;
      if (typeof ownerId !== 'string' || !UUID.test(ownerId)) return sendError(res, 'Verified owner identity required', 403, 'OWNER_ID_REQUIRED');
      const { securityHistory } = require('../../services/aiSecurityHistory');
      return sendSuccess(res, await securityHistory(deps.db || defaultDb, ownerId, query?.get('limit')));
    }
    if (subPath === '/security/credentials') {
      const ownerId = authContext.actor.adminId;
      if (typeof ownerId !== 'string' || !UUID.test(ownerId)) return sendError(res, 'Verified owner identity required', 403, 'OWNER_ID_REQUIRED');
      const { createAiCredentialInventory } = require('../../services/aiCredentialInventory');
      const inventory=await createAiCredentialInventory(deps.db || defaultDb).list(ownerId);
      const config=require('../../services/aiEnrollmentEndpoint').enrollmentConfig();
      return sendSuccess(res,{...inventory,enrollmentEnabled:!!(config && config.ownerId===ownerId && authContext.token)});
    }
    if (subPath === '/approvals') return sendSuccess(res, await svc.pendingApprovals(query?.get('limit')));
    if (subPath === '/overview') return sendSuccess(res, await svc.overview());
    if (subPath === '/agents') return sendSuccess(res, await svc.agents());
    if (subPath === '/capabilities') return sendSuccess(res, await svc.capabilities());
    if (subPath === '/activity') return sendSuccess(res, await svc.activity(query?.get('limit')));
    if (subPath === '/requirements') return sendSuccess(res, await svc.requirements(query?.get('limit')));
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
