'use strict';
// Internal emergency recovery primitive. Requires independent owner authorization
// at the future calling boundary. Never exposed directly to an admin session.
async function revokeAllOwnerCredentials(db,ownerId,authorize){
 if(typeof authorize!=='function')throw new Error('Independent recovery authorization required');
 if(typeof ownerId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ownerId))throw new TypeError('Owner required');
 return db.withTransaction(async client=>{
  const policy=await client.query('UPDATE public.ai_owner_security_policy SET locked=TRUE,security_epoch=security_epoch+1,updated_at=clock_timestamp() WHERE singleton=TRUE RETURNING security_epoch');
  if(policy.rows.length!==1)throw new Error('Security policy unavailable');
  const owner=await client.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active=TRUE AND role='superadmin' FOR UPDATE",[ownerId]);
  if(owner.rows.length!==1)throw new Error('Owner unavailable');
  await authorize(client,ownerId);
  const revoked=await client.query('UPDATE public.ai_owner_credentials SET revoked_at=clock_timestamp() WHERE owner_id=$1 AND revoked_at IS NULL',[ownerId]);
  await client.query("INSERT INTO public.ai_owner_security_events(owner_id,event_kind,business_description) VALUES($1,'credentials_revoked',$2)",[ownerId,'Emergency AI lockdown and revocation of '+revoked.rowCount+' active owner passkeys. Prior approvals and enrollment grants invalidated.']);
  return {locked:true,revokedCount:revoked.rowCount,executionEnabled:false};
 });
}
module.exports={revokeAllOwnerCredentials};
