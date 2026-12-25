'use strict';
const assert=require('node:assert/strict');
const {reference,revokeCredential}=require('../services/aiSingleCredentialRevocation');
(async()=>{
 let keys=['one'],writes=0,authorized=0;
 const db={withTransaction:fn=>fn({query:async(sql)=>{if(sql.startsWith('SELECT security'))return {rows:[{security_epoch:0}]};if(sql.startsWith('SELECT id'))return {rows:[{id:'owner'}]};if(sql.startsWith('SELECT credential'))return {rows:keys.map(credential_id=>({credential_id}))};writes++;return {rowCount:1};}})};
 const auth=async()=>{authorized++};
 await assert.rejects(revokeCredential(db,'owner',reference('one'),auth),/last active/);
 keys.push('two');await assert.rejects(revokeCredential(db,'owner',reference('other'),auth),/unavailable/);
 await assert.rejects(revokeCredential(db,'owner',reference('one'),async()=>{throw Error('denied')}),/denied/);
 assert.equal(writes,0);assert.equal(authorized,0);
 assert.deepEqual(await revokeCredential(db,'owner',reference('one'),auth),{revoked:true,locked:true});assert.equal(writes,3);assert.equal(authorized,1);
 console.log('PASS single passkey revocation authorization, scope, last-key guard and lockdown');
})().catch(e=>{console.error(e);process.exitCode=1});
