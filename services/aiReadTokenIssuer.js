'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {consumeApproval}=require('./aiApprovalConsumption');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Internal only. Requires a fresh approval for the exact typed token grant.
async function issueReadToken(db,{ownerId,operationId,approvalId,agentId,businessUnitId,sessionHash}){
 if(![ownerId,operationId,approvalId,agentId,businessUnitId].every(v=>typeof v==='string'&&UUID.test(v))||typeof sessionHash!=='string'||!/^[a-f0-9]{64}$/.test(sessionHash))throw new Error('Invalid grant');
 const action={kind:'ai.read_token.issue',agentId,businessUnitId,capability:'crm.records.count',ttlMinutes:15};
 const token=randomBytes(32).toString('base64url');
 return db.withTransaction(async c=>{
  await consumeApproval(c,{approvalId,ownerId,operationId,action,sessionHash});
  const r=await c.query("INSERT INTO public.ai_agent_read_tokens(token_hash,agent_id,owner_id,business_unit_id,security_epoch,expires_at) SELECT $1,a.id,$2,b.id,p.security_epoch,clock_timestamp()+interval '15 minutes' FROM public.ai_agent_connections a CROSS JOIN public.business_units b CROSS JOIN public.ai_owner_security_policy p WHERE a.id=$3 AND b.id=$4 AND p.singleton AND NOT p.locked AND a.status='active' AND a.read_enabled AND a.verified_owner_auth AND a.permission_scopes ? 'crm.records.count' RETURNING expires_at",[createHash('sha256').update(token).digest('hex'),ownerId,agentId,businessUnitId]);
  if(r.rows.length!==1)throw new Error('Connection unavailable');
  await c.query("UPDATE public.ai_operation_requests SET status='completed',finished_at=clock_timestamp() WHERE id=$1",[operationId]);
  await c.query("INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description) VALUES($1,'token_issued','Owner authorized a short-lived scoped read token')",[operationId]);
  return {token,expiresAt:r.rows[0].expires_at};
 });
}
module.exports={issueReadToken};
