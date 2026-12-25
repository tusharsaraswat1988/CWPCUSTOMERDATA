'use strict';
const {challengeHash}=require('./aiApprovalPolicy');
const {verifyEnrollment}=require('./aiPasskeyEnrollment');
// Internal only. No grant issuer or HTTP route is enabled.
async function completeEnrollment(db,{ownerId,grant,challenge,response,sessionHash},origin){
 const grantHash=challengeHash(grant), hash=challengeHash(challenge);
 return db.withTransaction(async client=>{
  const policy=await client.query('SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
  if(policy.rows.length!==1)throw new Error('Security policy unavailable');
  const result=await client.query(`UPDATE public.ai_owner_enrollment_grants g SET consumed_at=clock_timestamp()
   FROM public.admin_users u WHERE g.grant_hash=$1 AND g.owner_id=$2 AND g.challenge_hash=$3
   AND g.origin=$4 AND g.security_epoch=$5 AND g.session_hash=$6 AND g.consumed_at IS NULL AND g.expires_at>clock_timestamp()
   AND u.id=g.owner_id AND u.is_active=TRUE AND u.role='superadmin' RETURNING g.challenge_hash`,
   [grantHash,ownerId,hash,origin,policy.rows[0].security_epoch,sessionHash]);
  if(result.rows.length!==1)throw new Error('Enrollment grant unavailable');
  const verified=await verifyEnrollment({origin,response,challenge,storedChallengeHash:result.rows[0].challenge_hash});
  await client.query('INSERT INTO public.ai_owner_credentials(credential_id,owner_id,public_key,signature_counter) VALUES($1,$2,$3,$4)',[verified.credentialId,ownerId,verified.publicKey,verified.counter]);
  await client.query("INSERT INTO public.ai_owner_security_events(owner_id,event_kind,business_description) VALUES($1,'passkey_registered','Owner passkey registered after independent enrollment authorization')",[ownerId]);
  return {registered:true};
 });
}
module.exports={completeEnrollment};
