'use strict';
// Rejection is fail-safe: never grants execution. Serialize with approval/consumption.
async function rejectProposal(db,ownerId,operationId){
 return db.withTransaction(async c=>{
  await c.query('SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
  const r=await c.query("UPDATE public.ai_operation_requests o SET status='blocked',finished_at=clock_timestamp() FROM public.ai_action_proposals p,public.admin_users u WHERE o.id=$1 AND p.operation_id=o.id AND p.owner_id=$2 AND u.id=$2 AND u.is_active=TRUE AND u.role='superadmin' AND o.status='pending_approval' RETURNING o.id",[operationId,ownerId]);
  if(r.rows.length!==1)throw new Error('Proposal unavailable');
  await c.query("INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description) VALUES($1,'owner_rejected','Owner rejected the proposed action; no business change executed')",[operationId]);
  return {rejected:true};
 });
}
async function expireApproval(db,ownerId,operationId){
 return db.withTransaction(async c=>{
  const policy=await c.query('SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
  if(policy.rows.length!==1)throw new Error('Security policy unavailable');
  const r=await c.query("UPDATE public.ai_operation_requests o SET status='blocked',finished_at=clock_timestamp(),approval_reference=NULL FROM public.ai_action_proposals p,public.ai_owner_approvals a,public.ai_owner_challenges h,public.admin_users u WHERE o.id=$1 AND p.operation_id=o.id AND p.owner_id=$2 AND u.id=$2 AND u.is_active=TRUE AND u.role='superadmin' AND o.status='approved' AND a.id::text=o.approval_reference AND h.challenge_hash=a.challenge_hash AND h.operation_id=o.id AND a.consumed_at IS NULL AND (a.expires_at<=clock_timestamp() OR h.security_epoch<>$3) RETURNING o.id",[operationId,ownerId,policy.rows[0].security_epoch]);
  if(r.rows.length!==1)throw new Error('Expired approval unavailable');
  await c.query("INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description) VALUES($1,'approval_expired','Previous approval expired; a newly validated proposal is required')",[operationId]);
  return {blocked:true,newProposalRequired:true};
 });
}
module.exports={rejectProposal,expireApproval};
