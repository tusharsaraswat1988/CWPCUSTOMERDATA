'use strict';
const {createHash}=require('node:crypto');
const reference=id=>createHash('sha256').update(id).digest('hex');
async function revokeCredential(db,ownerId,ref,authorize){
 if(!/^[a-f0-9]{64}$/.test(ref||'')||typeof authorize!=='function')throw new Error('Independent authorization required');
 return db.withTransaction(async c=>{
  const policy=await c.query('SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
  if(policy.rows.length!==1)throw new Error('Security policy unavailable');
  const owner=await c.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active=TRUE AND role='superadmin' FOR UPDATE",[ownerId]);
  if(owner.rows.length!==1)throw new Error('Owner unavailable');
  const keys=await c.query('SELECT credential_id FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL FOR UPDATE',[ownerId]);
  const key=keys.rows.find(k=>reference(k.credential_id)===ref);
  if(!key||keys.rows.length<2)throw new Error('Credential unavailable or last active passkey');
  await authorize(c,ownerId);
  await c.query('UPDATE public.ai_owner_credentials SET revoked_at=clock_timestamp() WHERE credential_id=$1 AND owner_id=$2 AND revoked_at IS NULL',[key.credential_id,ownerId]);
  await c.query('UPDATE public.ai_owner_security_policy SET locked=TRUE,security_epoch=security_epoch+1,updated_at=clock_timestamp() WHERE singleton=TRUE');
  await c.query("INSERT INTO public.ai_owner_security_events(owner_id,event_kind,business_description) VALUES($1,'credential_revoked','One owner passkey revoked; AI locked and prior authorizations invalidated')",[ownerId]);
  return {revoked:true,locked:true};
 });
}
module.exports={reference,revokeCredential};
