'use strict';
const assert=require('node:assert/strict');
const {issueReadToken}=require('../services/aiReadTokenIssuer');
const {randomUUID}=require('node:crypto');
(async()=>{
 const input={...Object.fromEntries(['ownerId','operationId','approvalId','agentId','businessUnitId'].map(k=>[k,randomUUID()])),sessionHash:'a'.repeat(64)};
 await assert.rejects(issueReadToken({},{}),/Invalid/);
 await assert.rejects(issueReadToken({},{...input,sessionHash:undefined}),/Invalid/);
 await assert.rejects(issueReadToken({withTransaction:fn=>fn({query:async()=>({rows:[{locked:true}]})})},input),/locked/);
 console.log('PASS token issuance rejects invalid identity, missing session and locked policy');
})().catch(e=>{console.error(e);process.exitCode=1});
