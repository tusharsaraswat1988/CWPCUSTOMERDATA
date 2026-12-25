'use strict';
const {createHash}=require('node:crypto');
const {issueEnrollmentGrant}=require('./aiEnrollmentGrantIssuer');
const {completeEnrollment}=require('./aiEnrollmentPersistence');
function enrollmentStatus(auth,env=process.env){
 const config={ownerId:env.AI_ENROLLMENT_OWNER_ID?.trim().toLowerCase(),origin:env.AI_OWNER_ORIGIN?.trim(),proofHash:env.AI_ENROLLMENT_PROOF_HASH?.trim().toLowerCase(),expiresAt:env.AI_ENROLLMENT_EXPIRES_AT?.trim()};
 const issues=[];
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(config.ownerId||''))issues.push('Owner ID is missing or invalid. Check AI_ENROLLMENT_OWNER_ID.');
 else if(auth && auth.actor?.adminId?.toLowerCase()!==config.ownerId)issues.push('Configured owner ID does not match your signed-in account.');
 try{require('./aiPasskeyVerifier').relyingParty(config.origin);}catch{issues.push('Trusted HTTPS origin is missing or invalid. Check AI_OWNER_ORIGIN.');}
 if(!/^[a-f0-9]{64}$/.test(config.proofHash||''))issues.push('Authorization hash must contain 64 hexadecimal characters. Check AI_ENROLLMENT_PROOF_HASH.');
 if(!Number.isFinite(Date.parse(config.expiresAt)))issues.push('Authorization expiry is missing or invalid. Check AI_ENROLLMENT_EXPIRES_AT.');
 else if(Date.parse(config.expiresAt)<=Date.now())issues.push('Authorization expired. Generate a new setup code, hash and expiry.');
 if(auth && !auth.token)issues.push('Owner session unavailable. Sign out and sign in again.');
 return {config:issues.length?null:config,issues};
}
function enrollmentConfig(env=process.env){return enrollmentStatus(null,env).config;}
async function enrollmentReadiness(db,auth,env=process.env){
 const {config,issues}=enrollmentStatus(auth,env);
 if(config){
  const used=await db.query('SELECT EXISTS(SELECT 1 FROM public.ai_owner_enrollment_proofs WHERE proof_hash=$1) AS used',[config.proofHash]);
  if(used.rows[0]?.used)issues.push('This authorization was already used. Generate a new setup code.');
 }
 return {enabled:issues.length===0,issues,expiresAt:config?.expiresAt||null};
}
async function enrollmentAction(db,auth,body,stage,config=enrollmentConfig()){
 if(!config || !auth.token || auth.actor.adminId!==config.ownerId) throw new Error('Enrollment unavailable');
 const sessionHash=createHash('sha256').update(auth.token).digest('hex');
 const ownerId=auth.actor.adminId;
 if(stage==='start') return issueEnrollmentGrant(db,{ownerId,proof:body.proof,sessionHash},config);
 return completeEnrollment(db,{ownerId,grant:body.grant,challenge:body.challenge,response:body.response,sessionHash},config.origin);
}
module.exports={enrollmentConfig,enrollmentAction,enrollmentStatus,enrollmentReadiness};
