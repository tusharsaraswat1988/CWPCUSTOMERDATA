'use strict';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function createAiCredentialInventory(db){
 return {
  async list(ownerId){
   if(typeof ownerId!=='string'||!UUID.test(ownerId)) throw new TypeError('Verified owner ID required');
   const result=await db.query('SELECT credential_id, created_at, revoked_at FROM public.ai_owner_credentials WHERE owner_id = $1 ORDER BY created_at DESC LIMIT 100',[ownerId]);
   return {credentials:result.rows.map(r=>({reference:require('./aiSingleCredentialRevocation').reference(r.credential_id),registeredAt:r.created_at,revokedAt:r.revoked_at,status:r.revoked_at?'revoked':'active'})),enrollmentEnabled:false,revocationEnabled:false};
  }
 };
}
module.exports={createAiCredentialInventory};
