'use strict';
const assert=require('node:assert/strict');
const {revokeAllOwnerCredentials}=require('../services/aiCredentialRevocation');
(async()=>{
 const owner='80000000-0000-4000-8000-000000000001';
 let calls=[];
 const db={withTransaction:async fn=>fn({query:async(sql,params)=>{calls.push({sql,params});if(sql.startsWith('UPDATE public.ai_owner_security_policy'))return {rows:[{security_epoch:8}]};if(sql.startsWith('SELECT'))return {rows:[{id:owner}]};if(sql.startsWith('UPDATE public.ai_owner_credentials'))return {rowCount:2};return {rowCount:1};}})};
 await assert.rejects(revokeAllOwnerCredentials(db,'invalid'));
 assert.equal(calls.length,0);
 assert.deepEqual(await revokeAllOwnerCredentials(db,owner,async()=>{}),{locked:true,revokedCount:2,executionEnabled:false});
 assert.match(calls[0].sql,/security_epoch=security_epoch\+1/);
 assert.deepEqual(calls[2].params,[owner]);
 assert.match(calls[2].sql,/revoked_at IS NULL/);
 assert.match(calls[3].params[1],/2 active owner passkeys/);
 console.log('PASS emergency revocation transaction contract (mock database)');
})().catch(e=>{console.error(e);process.exitCode=1});
