'use strict';
const assert=require('node:assert/strict');
const {newChallenge}=require('../services/aiApprovalPolicy');
const {completeEnrollment}=require('../services/aiEnrollmentPersistence');
(async()=>{
 const grant=newChallenge(),challenge=newChallenge(),ownerId='80000000-0000-4000-8000-000000000001';
 let calls=0;
 const db={withTransaction:async fn=>fn({query:async(sql,params)=>{
 calls++;
 if(sql.startsWith('SELECT'))return {rows:[{security_epoch:3}]};
 assert.match(sql,/g.consumed_at IS NULL/);
 assert.match(sql,/g.expires_at>clock_timestamp/);
 assert.deepEqual(params,[grant.hash,ownerId,challenge.hash,'https://admin.example.com',3,undefined]);
 return {rows:[]};
 }})};
 await assert.rejects(completeEnrollment(db,{ownerId,grant:grant.challenge,challenge:challenge.challenge},'https://admin.example.com'),/grant unavailable/);
 assert.equal(calls,2);
 console.log('PASS unavailable enrollment grant fails closed (mock database)');
})().catch(e=>{console.error(e);process.exitCode=1});
