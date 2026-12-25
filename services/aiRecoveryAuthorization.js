'use strict';
const {challengeHash,equalDigest}=require('./aiApprovalPolicy');
// Separate purpose-specific proof, provisioned outside the admin session.
function recoveryConfig(env=process.env){
 const c={ownerId:env.AI_RECOVERY_OWNER_ID,proofHash:env.AI_RECOVERY_PROOF_HASH,expiresAt:env.AI_RECOVERY_EXPIRES_AT};
 return c.ownerId && /^[a-f0-9]{64}$/.test(c.proofHash||'') && Date.parse(c.expiresAt)>Date.now()?c:null;
}
async function authorizeRecovery(client,ownerId,proof,config=recoveryConfig()){
 if(!config || ownerId!==config.ownerId || !(Date.parse(config.expiresAt)>Date.now()) || !equalDigest(challengeHash(proof),config.proofHash))throw new Error('Independent recovery authorization required');
 const r=await client.query('INSERT INTO public.ai_owner_enrollment_proofs(proof_hash,owner_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING proof_hash',[config.proofHash,ownerId]);
 if(r.rows.length!==1)throw new Error('Recovery authorization already used');
}
module.exports={recoveryConfig,authorizeRecovery};
