'use strict';
const assert=require('node:assert/strict');
const {handleMcp}=require('../routes/v1/aiMcpGateway');
const {grantedScopes}=require('../services/aiConnectionSetup');
const {receiptStatus}=require('../services/aiCrmActions');
const id='80000000-0000-4000-8000-000000000003',token='A'.repeat(43);
const env={AI_READ_GATEWAY_ENABLED:'true',AI_CRM_PROPOSALS_ENABLED:'true',AI_DETAILED_READ_ENABLED:'true'};
let preparations=0,receipts=0;
async function call(method,params={},e=env){
 const req={method:'POST',headers:{authorization:'Bearer '+token},body:{jsonrpc:'2.0',id:1,method,params}};
 const res={setHeader(){},writeHead(s){this.status=s},end(b){this.body=b&&JSON.parse(b)}};
 await handleMcp(req,res,{},e,async()=>{throw Error('Unexpected read')},async(db,args)=>{preparations++;assert.equal(args.requestId,id);assert.equal(args.kind,'crm.customers.create');return {operationId:id,status:'pending_approval'};},async(db,args)=>{receipts++;assert.equal(args.operationId,id);return {operationId:id,status:'completed',receipt:{customerCode:'QA-1'}};},async()=>({scopes:['crm.customers.create'],profile:{id:'qa'}}));
 return res.body;
}
(async()=>{
 assert.equal(grantedScopes({},{}).length,8);
 assert.equal(grantedScopes(env,{}).length,8);
 assert.equal(grantedScopes({}, {confirmDetailed:true,confirmProposals:true}).length,8);
 assert.equal(grantedScopes(env,{confirmDetailed:true,confirmProposals:true}).length,14);
 console.log('PASS independent scope opt-in and feature flag combinations');
 const tools=(await call('tools/list')).result.tools;assert.equal(tools.length,16);
 const base={AI_READ_GATEWAY_ENABLED:'true'};assert.equal((await call('tools/list',{},base)).result.tools.length,9);
 const params={name:'prepare_customer_creation',arguments:{requestId:id,name:'Synthetic QA',phone:'9876543210'}};
 assert.equal((await call('tools/call',params,base)).error.code,-32602);
 assert.equal((await call('tools/call',{...params,arguments:{...params.arguments,businessUnitId:id}})).error.code,-32602);
 assert.equal((await call('tools/call',params)).result.isError,false);assert.equal(preparations,1);
 assert.equal((await call('tools/call',{name:'crm_action_status',arguments:{operationId:id}})).result.isError,false);assert.equal(receipts,1);
 assert.equal((await call('tools/call',{name:'execute_customer_creation',arguments:{operationId:id}})).error.code,-32602);
 console.log('PASS MCP proposal and receipt routing, flag denial and no external execution tool');
 let captured;const db={withTransaction:fn=>fn({query:async(sql,args)=>{if(sql.startsWith('SELECT locked'))return {rows:[{locked:false,security_epoch:1}]};captured={sql,args};return {rows:[{id,status:'completed',capability_key:'crm.customers.create',change_summary:{customerCode:'QA-1'}}]};}})};
 const status=await receiptStatus(db,{token,operationId:id},env);
 assert.equal(status.receipt.customerCode,'QA-1');assert.match(captured.sql,/t.business_unit_id=o.business_unit_id/);assert.match(captured.sql,/t.owner_id=p.owner_id/);assert.match(captured.sql,/a.permission_scopes/);assert.notEqual(captured.args[1],token);
 const denied={withTransaction:fn=>fn({query:async sql=>({rows:sql.startsWith('SELECT locked')?[{locked:false,security_epoch:1}]:[]})})};
 await assert.rejects(receiptStatus(denied,{token,operationId:id},env));
 console.log('PASS scoped receipt lookup and denied receipt isolation');
})().catch(e=>{console.error(e);process.exitCode=1});

