'use strict';
const assert=require('node:assert/strict');
const {newChallenge}=require('../services/aiApprovalPolicy');
const {registrationOptions,verifyEnrollment}=require('../services/aiPasskeyEnrollment');
(async()=>{
 const c=newChallenge(), origin='https://admin.example.com', ownerId='80000000-0000-4000-8000-000000000001';
 const options=await registrationOptions({origin,ownerId,challenge:c.challenge,existingIds:['YWJj']});
 assert.equal(options.challenge,c.challenge);
 assert.equal(options.rp.id,'admin.example.com');
 assert.equal(options.authenticatorSelection.userVerification,'required');
 assert.equal(options.excludeCredentials[0].id,'YWJj');
 await assert.rejects(registrationOptions({origin,ownerId:'bad',challenge:c.challenge}));
 await assert.rejects(verifyEnrollment({origin,challenge:c.challenge,storedChallengeHash:newChallenge().hash}),/mismatch/);
 console.log('PASS enrollment options and challenge rejection');
})().catch(e=>{console.error(e);process.exitCode=1});
