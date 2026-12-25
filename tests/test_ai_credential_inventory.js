'use strict';
const assert=require('node:assert/strict');
const {createAiCredentialInventory}=require('../services/aiCredentialInventory');
(async()=>{
 const owner='80000000-0000-4000-8000-000000000001';
 let calls=0;
 const svc=createAiCredentialInventory({query:async(sql,params)=>{calls++;assert.match(sql,/WHERE owner_id = \$1/);assert.deepEqual(params,[owner]);return {rows:[{created_at:'2026-12-25',revoked_at:null,public_key:'private metadata',credential_id:'hidden'}]};}});
 await assert.rejects(svc.list('invalid'));
 assert.equal(calls,0);
 const result=await svc.list(owner);
 assert.deepEqual(result.credentials,[{reference:require('../services/aiSingleCredentialRevocation').reference('hidden'),registeredAt:'2026-12-25',revokedAt:null,status:'active'}]);
 assert.equal(result.enrollmentEnabled,false);
 assert.equal(result.revocationEnabled,false);
 console.log('PASS scoped credential inventory and metadata redaction');
})().catch(e=>{console.error(e);process.exitCode=1});
