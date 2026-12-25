'use strict';
const {createHash}=require('node:crypto');
const {issueEnrollmentGrant}=require('./aiEnrollmentGrantIssuer');
const {completeEnrollment}=require('./aiEnrollmentPersistence');
function enrollmentConfig(env=process.env){
 const config={ownerId:env.AI_ENROLLMENT_OWNER_ID,origin:env.AI_OWNER_ORIGIN,proofHash:env.AI_ENROLLMENT_PROOF_HASH,expiresAt:env.AI_ENROLLMENT_EXPIRES_AT};
 return config.ownerId && config.origin && /^[a-f0-9]{64}$/.test(config.proofHash||'') && Date.parse(config.expiresAt)>Date.now()?config:null;
}
async function enrollmentAction(db,auth,body,stage,config=enrollmentConfig()){
 if(!config || !auth.token || auth.actor.adminId!==config.ownerId) throw new Error('Enrollment unavailable');
 const sessionHash=createHash('sha256').update(auth.token).digest('hex');
 const ownerId=auth.actor.adminId;
 if(stage==='start') return issueEnrollmentGrant(db,{ownerId,proof:body.proof,sessionHash},config);
 return completeEnrollment(db,{ownerId,grant:body.grant,challenge:body.challenge,response:body.response,sessionHash},config.origin);
}
module.exports={enrollmentConfig,enrollmentAction};
