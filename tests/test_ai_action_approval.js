'use strict';
const assert=require('node:assert/strict');
const {beginApproval,finishApproval}=require('../services/aiActionApproval');
(async()=>{
 const input={ownerId:'owner',operationId:'operation',sessionHash:'a'.repeat(64)};
 let calls=0;
 const db={withTransaction:async fn=>fn({query:async()=>{calls++;return {rows:[{locked:true,security_epoch:1}]};}})};
 await assert.rejects(beginApproval(db,input,'https://admin.example.com'),/gateway locked/);
 await assert.rejects(finishApproval(db,input,'https://admin.example.com'),/gateway locked/);
 assert.equal(calls,2);
 await assert.rejects(beginApproval(db,{...input,sessionHash:''},'https://admin.example.com'),/Session required/);
 assert.equal(calls,2);
 console.log('PASS action approval locked gateway and session guards');
})().catch(e=>{console.error(e);process.exitCode=1});
