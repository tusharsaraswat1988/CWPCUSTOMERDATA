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
  const setupPath=subPath.match(/^\/(connections\/chatgpt\/passkey|security\/restore)\/(start|finish)$/);
  if(method==='POST'&&setupPath){
    try{const service=require('../../services/aiPasskeySetup');return sendSuccess(res,await service[setupPath[2]==='start'?'begin':'finish'](deps.db||defaultDb,authContext,setupPath[1]==='security/restore'?'restore':'connect',await readJsonBody(req,32768)));}
    catch{return sendError(res,'Owner verification denied or unavailable',403,'AI_OWNER_SETUP_DENIED');}
  }
  if(method==='GET'&&subPath==='/readiness'){
    try{return sendSuccess(res,await require('../../services/aiOperationalReadiness').readiness(deps.db||defaultDb,authContext.actor.adminId));}
    catch{return sendError(res,'Readiness unavailable',503,'AI_READINESS_UNAVAILABLE');}
  }
  if(method==='POST'&&subPath==='/connections/chatgpt/test'){
    try{if(!authContext.token)throw Error('Owner session required');const body=await readJsonBody(req,4096);return sendSuccess(res,await require('../../services/aiOperationalReadiness').testConnection(deps.db||defaultDb,authContext.actor.adminId,body.token));}
    catch{return sendError(res,'Connection test failed',403,'AI_CONNECTION_TEST_FAILED');}
  }
  if(subPath==='/connections/chatgpt/setup'&&['GET','POST'].includes(method)){
    try{
      if(!authContext.token)throw Error('Owner session required');
      const setup=require('../../services/aiConnectionSetup');
      return sendSuccess(res,method==='GET'?await setup.readiness(deps.db||defaultDb,authContext.actor.adminId):await setup.activate(deps.db||defaultDb,authContext.actor.adminId,await readJsonBody(req,4096)));
    }catch{return sendError(res,'Connection setup denied or unavailable',403,'CONNECTION_SETUP_DENIED');}
  }
  if(method==='POST'&&subPath==='/requirements/record'){
    try{
      if(!authContext.token)throw Error('Owner session required');
      const body=await readJsonBody(req,2048);
      return sendSuccess(res,await require('../../services/aiGapCapture').recordOwnerGap(deps.db||defaultDb,{ownerId:authContext.actor.adminId,businessUnitId:body.businessUnitId,capability:body.capability,description:body.description}));
    }catch{return sendError(res,'Feature request could not be recorded',403,'GAP_RECORD_DENIED');}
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
  if(method==='POST' && subPath==='/security/recovery/revoke-one'){
    try{
      const body=await readJsonBody(req,4096);
      if(!authContext.token||body.confirm!==true)throw new Error('Confirmation required');
      const {authorizeRecovery}=require('../../services/aiRecoveryAuthorization');
      return sendSuccess(res,await require('../../services/aiSingleCredentialRevocation').revokeCredential(deps.db||defaultDb,authContext.actor.adminId,body.reference,(c,id)=>authorizeRecovery(c,id,body.proof)));
    }catch{return sendError(res,'Revocation denied, unavailable, or last active passkey',403,'REVOCATION_DENIED');}
  }
  if(method==='POST' && subPath==='/security/recovery/revoke-all'){
    try {
      const {authorizeRecovery}=require('../../services/aiRecoveryAuthorization');
      const {revokeAllOwnerCredentials}=require('../../services/aiCredentialRevocation');
      const body=await readJsonBody(req,4096);
      if(!authContext.token || body.confirm!==true) throw new Error('Confirmation required');
      return sendSuccess(res,await revokeAllOwnerCredentials(deps.db||defaultDb,authContext.actor.adminId,(client,ownerId)=>authorizeRecovery(client,ownerId,body.proof)));
    } catch {return sendError(res,'Recovery authorization denied or unavailable',403,'RECOVERY_DENIED');}
  }
  const revoke=subPath.match(/^\/agents\/([^/]+)\/revoke$/);
  if(method==='POST'&&revoke&&UUID.test(revoke[1])){
    try{
      if(!authContext.token||(await readJsonBody(req,4096)).confirm!==true)throw new Error('Confirmation required');
      return sendSuccess(res,await require('../../services/aiReadGateway').revokeAgent(deps.db||defaultDb,revoke[1],authContext.actor.adminId));
    }catch{return sendError(res,'Connection revocation unavailable',403,'REVOCATION_DENIED');}
  }
  const lifecycle=subPath.match(/^\/approvals\/([^/]+)\/(reject|retry)$/);
  if(method==='POST'&&lifecycle&&UUID.test(lifecycle[1])){
    try{
      if(!authContext.token)throw new Error('Owner session required');
      const body=await readJsonBody(req,4096);
      if(body.confirm!==true)throw new Error('Confirmation required');
      const {rejectProposal,expireApproval}=require('../../services/aiApprovalLifecycle');
      return sendSuccess(res,await (lifecycle[2]==='reject'?rejectProposal:expireApproval)(deps.db||defaultDb,authContext.actor.adminId,lifecycle[1]));
    }catch{return sendError(res,'Approval request unavailable',403,'APPROVAL_UNAVAILABLE');}
  }
  const approvalPath=subPath.match(/^\/approvals\/([^/]+)\/(review|start|finish)$/);
  if(approvalPath && UUID.test(approvalPath[1]) && ((method==='GET'&&approvalPath[2]==='review')||(method==='POST'&&approvalPath[2]!=='review'))){
    try{
      const {reviewProposal,approvalAction}=require('../../services/aiApprovalEndpoint');
      const db=deps.db||defaultDb;
      return sendSuccess(res,method==='GET'?await reviewProposal(db,authContext,approvalPath[1]):await approvalAction(db,authContext,approvalPath[1],approvalPath[2],await readJsonBody(req,32768)));
    }catch{return sendError(res,'Validated approval is unavailable or authorization failed',403,'APPROVAL_UNAVAILABLE');}
  }
  const executePath=subPath.match(/^\/approvals\/([^/]+)\/execute$/);
  if(method==='POST'&&executePath&&UUID.test(executePath[1])){
    try{
      if(!authContext.token||(await readJsonBody(req,4096)).confirm!==true)throw Error('Confirmation required');
      const receipt=await require('../../services/aiCrmActions').execute(deps.db||defaultDb,{ownerId:authContext.actor.adminId,operationId:executePath[1]});
      deps.invalidateLiveCustomersCache?.();
      return sendSuccess(res,receipt);
    }catch{return sendError(res,'CRM execution denied or unavailable',403,'AI_CRM_EXECUTION_DENIED');}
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
      const readiness=await require('../../services/aiEnrollmentEndpoint').enrollmentReadiness(deps.db||defaultDb,authContext);
      const recovery=require('../../services/aiRecoveryAuthorization').recoveryConfig();
      return sendSuccess(res,{...inventory,enrollmentEnabled:readiness.enabled,enrollmentIssues:readiness.issues,enrollmentExpiresAt:readiness.expiresAt,revocationEnabled:!!(recovery && recovery.ownerId===ownerId && authContext.token)});
    }
    if (subPath === '/approvals') return sendSuccess(res, await svc.pendingApprovals(query?.get('limit')));
    if (subPath === '/business-preview/customer-records') return sendSuccess(res,await require('../../services/aiBusinessRead').customerRecordSummary(deps.db||defaultDb));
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
