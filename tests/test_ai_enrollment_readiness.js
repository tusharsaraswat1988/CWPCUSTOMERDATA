'use strict';
const assert=require('node:assert/strict');
const {enrollmentReadiness}=require('../services/aiEnrollmentEndpoint');
const ownerId='12345678-1234-4234-8234-123456789abc';
const auth={actor:{adminId:ownerId},token:'session'};
const env={AI_ENROLLMENT_OWNER_ID:ownerId,AI_OWNER_ORIGIN:'https://cwpdetailers.in',AI_ENROLLMENT_PROOF_HASH:'a'.repeat(64),AI_ENROLLMENT_EXPIRES_AT:new Date(Date.now()+60000).toISOString()};
const db={query:async()=>({rows:[{used:false}]})};
(async()=>{
 assert.equal((await enrollmentReadiness(db,auth,env)).enabled,true);
 assert.equal((await enrollmentReadiness(db,auth,{...env,AI_ENROLLMENT_PROOF_HASH:' '+ 'A'.repeat(64)+' '})).enabled,true);
 for(const [key,value] of [['AI_ENROLLMENT_OWNER_ID','admin'],['AI_OWNER_ORIGIN','https://cwpdetailers.in/admin'],['AI_ENROLLMENT_PROOF_HASH','bad'],['AI_ENROLLMENT_EXPIRES_AT','2020-01-01T00:00:00Z']]){
 const r=await enrollmentReadiness(db,auth,{...env,[key]:value});assert.equal(r.enabled,false);assert.ok(r.issues.length);
 }
 assert.equal((await enrollmentReadiness(db,{...auth,token:''},env)).enabled,false);
 assert.equal((await enrollmentReadiness(db,{...auth,actor:{adminId:'different'}},env)).enabled,false);
 assert.equal((await enrollmentReadiness({query:async()=>({rows:[{used:true}]})},auth,env)).enabled,false);
 console.log('PASS enrollment readiness: valid, normalized, invalid owner/origin/hash, expired, missing session, mismatch, used proof');
})().catch(e=>{console.error(e);process.exitCode=1});
