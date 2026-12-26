'use strict';
const assert=require('node:assert/strict');
const m=require('../services/aiCrmMutations');
const {actionDigest}=require('../services/aiApprovalPolicy');
const {grantedScopes}=require('../services/aiConnectionSetup');
const id='80000000-0000-4000-8000-000000000001',unit='80000000-0000-4000-8000-000000000002',owner='80000000-0000-4000-8000-000000000003';
const row={id,customer_code:'C-1',name:'QA',phone:'9876543210',email:null,is_lead:false,lead_stage:null,updated_at:new Date('2026-01-01T00:00:00Z')};
function fixture(initial=row,{missing=false,duplicate=false}={}){
 let writes=0,audits=0;
 const c={query:async(sql,args)=>{if(sql.startsWith('SELECT id')){assert.deepEqual(args,[id,unit]);assert.match(sql,/FOR UPDATE/);return {rows:missing?[]:[initial]};}if(sql.startsWith('SELECT pg_advisory'))return {rows:[]};throw Error('Unexpected SQL');}};
 const repos={customers:{findByPhone:async()=>duplicate?[{id:'other'}]:[],updateCustomer:async(i,p,client)=>{assert.equal(i,id);assert.equal(client,c);writes++;return {...initial,...p};},convertLeadToCustomer:async(i,p,client)=>{assert.equal(client,c);writes++;return {...initial,is_lead:false,customer_code:'C-2',phone:p.phone,lead_stage:'converted'};}},auditLogs:{logChange:async(data,client)=>{assert.equal(client,c);audits++;}}};
 return {c,repos,get writes(){return writes},get audits(){return audits}};
}
(async()=>{
 const kind='crm.customers.update',input={customerId:id,name:'New QA',phone:'+91 98765 43210'};
 assert.throws(()=>m.normalizeInput(kind,{customerId:id,businessUnitId:unit}));assert.throws(()=>m.normalizeInput(kind,{customerId:id}));assert.throws(()=>m.normalizeInput(kind,{customerId:id,email:'invalid'}));
 let f=fixture();const a=await m.prepare(f.c,kind,unit,input);m.verify(a,kind,unit,actionDigest(a));assert.throws(()=>m.verify({...a,target:{...a.target,name:'Altered'}},kind,unit,actionDigest(a)));const receipt=await m.apply(f.c,a,owner,{repos:f.repos});assert.equal(receipt.customerCode,'C-1');assert.equal(f.writes,1);assert.equal(f.audits,1);console.log('PASS scoped update and immutable approved action');
 f=fixture({...row,name:'Changed'});await assert.rejects(m.apply(f.c,a,owner,{repos:f.repos}));assert.equal(f.writes,0);
 f=fixture(row,{duplicate:true});await assert.rejects(m.apply(f.c,a,owner,{repos:f.repos}));assert.equal(f.writes,0);
 f=fixture(row,{missing:true});await assert.rejects(m.prepare(f.c,kind,unit,input));console.log('PASS stale record, duplicate phone and unauthorized target denial');
 const lead={...row,is_lead:true,customer_code:'LEAD-1',lead_stage:'qualified'};
 f=fixture(lead);const conversion=await m.prepare(f.c,'crm.leads.convert',unit,{customerId:id});const converted=await m.apply(f.c,conversion,owner,{repos:f.repos});assert.equal(converted.customerCode,'C-2');assert.equal(converted.customerId,id);assert.equal(converted.isLead,false);assert.equal(f.audits,1);
 f=fixture({...lead,lead_stage:'archived'});await assert.rejects(m.prepare(f.c,'crm.leads.convert',unit,{customerId:id}));console.log('PASS conversion and terminal-stage guard');
 const env={AI_CRM_PROPOSALS_ENABLED:'true',AI_CRM_MUTATIONS_ENABLED:'true'};
 assert.equal(grantedScopes(env,{confirmProposals:true}).length,10);assert.equal(grantedScopes(env,{confirmProposals:true,confirmMutations:true}).length,13);console.log('PASS explicit mutation scope opt-in');
})().catch(e=>{console.error(e);process.exitCode=1});
