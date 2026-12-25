'use strict';
const assert=require('node:assert/strict');
const {consumeApproval}=require('../services/aiApprovalConsumption');
const {actionDigest}=require('../services/aiApprovalPolicy');
(async()=>{
 const args={approvalId:'approval',ownerId:'owner',operationId:'operation',action:{amount:500}};
 let queries=0;
 await assert.rejects(consumeApproval({query:async()=>{queries++;return {rows:[{locked:true}]}}},args),/locked/);
 assert.equal(queries,1);
 let used=false;
 const client={query:async(sql,params)=>{
 if(sql.startsWith('SELECT'))return {rows:[{locked:false,security_epoch:'7'}]};
 for(const condition of ['a.consumed_at IS NULL','a.expires_at>clock_timestamp()','k.revoked_at IS NULL','c.action_digest=$4','c.security_epoch=$5','u.is_active=TRUE','o.approval_reference=a.id::text'])assert.ok(sql.includes(condition));
 assert.deepEqual(params.slice(0,3),['approval','owner','operation']);
 if(used||params[3]!==actionDigest(args.action))return {rows:[]};
 used=true;return {rows:[{id:'approval'}]};
 }};
 await assert.rejects(consumeApproval(client,{...args,action:{amount:501}}),/invalid/);
 assert.deepEqual(await consumeApproval(client,args),{approvalId:'approval'});
 await assert.rejects(consumeApproval(client,args),/invalid/);
 console.log('PASS approval consumption contract (mock database)');
})().catch(e=>{console.error(e);process.exitCode=1});
