'use strict';
const assert=require('node:assert/strict');
const {issueEnrollmentGrant}=require('../services/aiEnrollmentGrantIssuer');
const {newChallenge}=require('../services/aiApprovalPolicy');
(async()=>{
 const ownerId='12345678-1234-4234-8234-123456789abc',proof=newChallenge();
 const config={ownerId,origin:'https://admin.example.com',proofHash:proof.hash,expiresAt:new Date(Date.now()+60000).toISOString()};
 let calls=0;
 const db={withTransaction:async fn=>fn({query:async(sql)=>{calls++;if(sql.includes('security_epoch'))return {rows:[{security_epoch:0}]};if(sql.includes('admin_users'))return {rows:[{id:ownerId}]};return {rows:[]};}})};
 await assert.rejects(issueEnrollmentGrant(db,{ownerId,proof:newChallenge().challenge,sessionHash:'a'.repeat(64)},config),/authorization required/);
 assert.equal(calls,0);
 await assert.rejects(issueEnrollmentGrant(db,{ownerId,proof:proof.challenge,sessionHash:'a'.repeat(64)},config),/already used/);
 assert.equal(calls,3);
 console.log('AI enrollment grant rejection tests passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
