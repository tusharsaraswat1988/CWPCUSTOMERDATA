'use strict';
const {actionDigest,newChallenge,challengeHash,equalDigest}=require('./aiApprovalPolicy');
const {authenticationOptions,verifyOwnerAssertion}=require('./aiPasskeyVerifier');
// Internal only: proposals must originate from a typed, validated business adapter.
async function context(client,ownerId,operationId){
 const policy=await client.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
 if(policy.rows.length!==1||policy.rows[0].locked!==false)throw new Error('AI gateway locked');
 const result=await client.query("SELECT p.action_payload,p.action_digest FROM public.ai_action_proposals p JOIN public.ai_operation_requests o ON o.id=p.operation_id JOIN public.admin_users u ON u.id=p.owner_id WHERE p.operation_id=$1 AND p.owner_id=$2 AND o.status='pending_approval' AND u.is_active=TRUE AND u.role='superadmin' FOR UPDATE OF o,u",[operationId,ownerId]);
 const p=result.rows[0];
 if(!p||!equalDigest(actionDigest(p.action_payload),p.action_digest))throw new Error('Validated proposal unavailable');
 return {epoch:policy.rows[0].security_epoch,digest:p.action_digest};
}
async function beginApproval(db,{ownerId,operationId,sessionHash},origin){
 if(!/^[a-f0-9]{64}$/.test(sessionHash||''))throw new Error('Session required');
 return db.withTransaction(async client=>{
  const p=await context(client,ownerId,operationId);
  const keys=await client.query('SELECT credential_id FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL',[ownerId]);
  const c=newChallenge();
  const options=await authenticationOptions({origin,credentialIds:keys.rows.map(k=>k.credential_id),challenge:c.challenge});
  await client.query("INSERT INTO public.ai_owner_challenges(challenge_hash,owner_id,operation_id,action_digest,security_epoch,expires_at,session_hash) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '2 minutes',$6)",[c.hash,ownerId,operationId,p.digest,p.epoch,sessionHash]);
  return {challenge:c.challenge,options};
 });
}
async function finishApproval(db,{ownerId,operationId,sessionHash,challenge,response},origin){
 if(!/^[a-f0-9]{64}$/.test(sessionHash||''))throw new Error('Session required');
 return db.withTransaction(async client=>{
  const p=await context(client,ownerId,operationId);
  const c=await client.query("UPDATE public.ai_owner_challenges SET consumed_at=clock_timestamp() WHERE challenge_hash=$1 AND owner_id=$2 AND operation_id=$3 AND action_digest=$4 AND security_epoch=$5 AND session_hash=$6 AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING challenge_hash",[challengeHash(challenge),ownerId,operationId,p.digest,p.epoch,sessionHash]);
  if(c.rows.length!==1)throw new Error('Approval challenge unavailable');
  const k=await client.query('SELECT credential_id,public_key,signature_counter,revoked_at FROM public.ai_owner_credentials WHERE credential_id=$1 AND owner_id=$2 AND revoked_at IS NULL FOR UPDATE',[response?.id,ownerId]);
  const verified=await verifyOwnerAssertion({origin,response,challenge,storedChallengeHash:c.rows[0].challenge_hash,credential:k.rows[0]});
  await client.query('UPDATE public.ai_owner_credentials SET signature_counter=$1 WHERE credential_id=$2',[verified.newCounter,response.id]);
  const a=await client.query("INSERT INTO public.ai_owner_approvals(challenge_hash,credential_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '2 minutes') RETURNING id",[c.rows[0].challenge_hash,response.id]);
  await client.query("UPDATE public.ai_operation_requests SET status='approved',approval_reference=$2 WHERE id=$1",[operationId,a.rows[0].id]);
  await client.query("INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description) VALUES($1,'owner_approved','Owner verified the exact proposed business action')",[operationId]);
  return {approvalId:a.rows[0].id,executionEnabled:false};
 });
}
module.exports={beginApproval,finishApproval};
