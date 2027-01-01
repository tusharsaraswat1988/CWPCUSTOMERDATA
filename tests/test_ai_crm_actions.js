'use strict';
const assert=require('node:assert/strict');
const {buildAction,propose,execute}=require('../services/aiCrmActions');
const {actionDigest}=require('../services/aiApprovalPolicy');
const owner='80000000-0000-4000-8000-000000000001',unit='80000000-0000-4000-8000-000000000002',op='80000000-0000-4000-8000-000000000003',approval='80000000-0000-4000-8000-000000000004',agent='80000000-0000-4000-8000-000000000005';
const env={AI_CRM_EXECUTION_ENABLED:'true',AI_CRM_PROPOSALS_ENABLED:'true',AI_READ_GATEWAY_ENABLED:'true'};
const action=buildAction('crm.customers.create',unit,{name:'Synthetic QA',phone:'+91 98765 43210'});
function fixture({locked=false,status='approved',digest=actionDigest(action),deny=false,saveFails=false}={}){
 const calls=[];let saved=0;const receipt={operationId:op,status:'completed',customerId:'qa-customer',customerCode:'QA-1',isLead:false};
 const client={query:async(sql,args)=>{calls.push([sql,args]);if(sql.startsWith('SELECT locked'))return {rows:[{locked,security_epoch:1}]};
 if(sql.startsWith('SELECT p.action_payload'))return {rows:[{action_payload:action,action_digest:digest,status,approval_reference:approval,business_unit_id:unit,capability_key:action.kind}]};
 if(sql.startsWith('UPDATE public.ai_owner_approvals'))return {rows:deny?[]:[{id:approval}]};
 if(sql.startsWith('SELECT change_summary'))return {rows:[{change_summary:receipt}]};
 if(sql.startsWith('SELECT pg_advisory')||sql.startsWith('INSERT INTO public.ai_operation_events')||sql.startsWith('UPDATE public.ai_operation_requests'))return {rows:[]};
 throw Error('Unexpected SQL');}};
 return {calls,get saved(){return saved},db:{withTransaction:async fn=>fn(client)},deps:{saveCustomer:async(data,actor,opts)=>{saved++;assert.equal(opts.client,client);assert.equal(data.businessUnitId,unit);assert.equal(data.phone,'9876543210');return saveFails?{success:false}:{success:true,customerId:'qa-customer',customerCode:'QA-1'};}}};
}
(async()=>{
const session='c'.repeat(64);
 assert.equal(action.customer.phone,'9876543210');
 assert.equal(buildAction('crm.leads.create',unit,{name:'Lead'}).customer.isLead,true);
 assert.throws(()=>buildAction('crm.customers.create',unit,{name:'Missing phone'}));
 assert.throws(()=>buildAction('crm.customers.create',unit,{name:'Wrong',phone:'1234567890'}));
 assert.throws(()=>buildAction('crm.leads.create',unit,{name:'Wrong',businessUnitId:unit}));
 console.log('PASS typed action validation and normalization');
 let x=fixture();await assert.rejects(execute(x.db,{ownerId:owner,operationId:op,sessionHash:session},{},x.deps));assert.equal(x.calls.length,0);
 x=fixture();await assert.rejects(execute(x.db,{ownerId:owner,operationId:op},env,x.deps),/session/i);assert.equal(x.saved,0);
 for(const options of [{locked:true},{status:'pending_approval'},{digest:'a'.repeat(64)},{deny:true}]){
  x=fixture(options);await assert.rejects(execute(x.db,{ownerId:owner,operationId:op,sessionHash:session},env,x.deps));assert.equal(x.saved,0);
 }
 console.log('PASS default deny, fail-closed session, lockdown, approval and immutable action checks');
 x=fixture();let result=await execute(x.db,{ownerId:owner,operationId:op,sessionHash:session},env,x.deps);assert.equal(result.customerCode,'QA-1');assert.equal(x.saved,1);assert.ok(x.calls.find(([s])=>s.includes("'crm_executed'")));console.log('PASS approved creation shares transaction and records receipt');
 x=fixture({status:'completed'});result=await execute(x.db,{ownerId:owner,operationId:op,sessionHash:session},env,x.deps);assert.equal(result.idempotentReplay,true);assert.equal(x.saved,0);console.log('PASS completed operation replay does not create duplicate');
 x=fixture({saveFails:true});await assert.rejects(execute(x.db,{ownerId:owner,operationId:op,sessionHash:session},env,x.deps));assert.ok(!x.calls.find(([s])=>s.includes("'crm_executed'")));console.log('PASS failed creation does not produce completion receipt');
 const calls=[];const db={withTransaction:fn=>fn({query:async(sql,args)=>{calls.push([sql,args]);if(sql.startsWith('SELECT locked'))return {rows:[{locked:false,security_epoch:1}]};if(sql.startsWith('SELECT t.agent_id'))return {rows:[{agent_id:agent,owner_id:owner,business_unit_id:unit}]};if(sql.startsWith('SELECT o.id'))return {rows:[]};if(sql.startsWith('INSERT INTO public.ai_operation_requests'))return {rows:[{id:op}]};if(sql.startsWith('INSERT INTO public.ai_action_proposals')||sql.startsWith('INSERT INTO public.ai_operation_events'))return {rows:[]};throw Error('Unexpected query');}})};
 result=await propose(db,{token:'A'.repeat(43),requestId:op,kind:action.kind,input:{name:'Synthetic QA',phone:'9876543210'}},env);assert.equal(result.status,'pending_approval');assert.equal(result.operationId,op);console.log('PASS scoped proposal persists exact action without business mutation');
})().catch(e=>{console.error(e);process.exitCode=1});
