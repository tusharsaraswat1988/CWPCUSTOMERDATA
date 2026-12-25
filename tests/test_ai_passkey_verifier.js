'use strict';
const assert=require('node:assert/strict');
const {newChallenge}=require('../services/aiApprovalPolicy');
const {relyingParty,authenticationOptions,verifyOwnerAssertion}=require('../services/aiPasskeyVerifier');
(async()=>{
 const origin='https://admin.example.com';
 assert.equal(relyingParty(origin).rpID,'admin.example.com');
 for(const invalid of ['http://admin.example.com','https://admin.example.com/path','https://user@admin.example.com']) assert.throws(()=>relyingParty(invalid));
 const c=newChallenge();
 const options=await authenticationOptions({origin,credentialIds:['YWJj'],challenge:c.challenge});
 assert.equal(options.challenge,c.challenge);
 assert.equal(options.userVerification,'required');
 assert.equal(options.rpId,'admin.example.com');
 await assert.rejects(authenticationOptions({origin,credentialIds:[],challenge:c.challenge}));
 await assert.rejects(verifyOwnerAssertion({origin,challenge:c.challenge,storedChallengeHash:newChallenge().hash}),/Challenge mismatch/);
 await assert.rejects(verifyOwnerAssertion({origin,challenge:c.challenge,storedChallengeHash:c.hash,credential:{revoked_at:new Date()}}),/Credential unavailable/);
 console.log('PASS passkey options and rejection guards');
})().catch(e=>{console.error(e);process.exitCode=1});
