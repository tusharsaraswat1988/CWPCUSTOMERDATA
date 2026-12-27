'use strict';
const assert=require('node:assert/strict');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const {resolveVerifiedTestDatabaseUrl}=require('../lib/testDbGuard');
const {Client}=require('pg');
const {executeRead,revokeAgent}=require('../services/aiReadGateway');
(async()=>{
 const target=resolveVerifiedTestDatabaseUrl();
 const c=new Client({connectionString:target.unpooledUrl||target.url});
 await c.connect();
 try{
 await c.query('BEGIN');
 const db={withTransaction:async fn=>fn(c),query:(sql,args)=>c.query(sql,args)};
 const owner=(await c.query("SELECT id FROM public.admin_users WHERE is_active AND role='superadmin' LIMIT 1")).rows[0];
 const unit=(await c.query('SELECT id FROM public.business_units WHERE is_active LIMIT 1')).rows[0];
 assert.ok(owner&&unit,'Development owner and unit required');
 const token=randomBytes(32).toString('base64url'),hash=createHash('sha256').update(token).digest('hex');
 const agent=(await c.query("INSERT INTO public.ai_agent_connections(provider_code,display_name,status,read_enabled,verified_owner_auth,permission_scopes) VALUES($1,'Rollback-only QA','active',true,true,'[\"crm.records.count\"]') RETURNING id",['qa_'+randomUUID()])).rows[0];
 const epoch=(await c.query('UPDATE public.ai_owner_security_policy SET locked=false WHERE singleton=true RETURNING security_epoch')).rows[0].security_epoch;
 await c.query("UPDATE public.ai_capabilities SET lifecycle='available',execution_enabled=true,last_verified_at=now() WHERE capability_key='crm.records.count'");
 await c.query("INSERT INTO public.ai_agent_read_tokens(token_hash,agent_id,owner_id,business_unit_id,security_epoch,expires_at,independently_authorized) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes',TRUE)",[hash,agent.id,owner.id,unit.id,epoch]);
 const input={token,requestId:randomUUID(),capability:'crm.records.count'},env={AI_READ_GATEWAY_ENABLED:'true',AI_CONNECTION_OWNER_ID:owner.id,AI_CONNECTION_UNIT_ID:unit.id};
 await assert.rejects(executeRead(db,input,{}));
 const http=require('node:http');
 const {handleMcp}=require('../routes/v1/aiMcpGateway');
 const server=http.createServer((req,res)=>handleMcp(req,res,db,env));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const url='http://127.0.0.1:'+server.address().port;
  const rpc=async(method,params={},bearer=token,status=200)=>{const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});assert.equal(response.status,status);const body=await response.json();return status===200?body.result:body;};
  assert.equal((await rpc('initialize',{protocolVersion:'2025-06-18'})).protocolVersion,'2025-06-18');
  assert.equal((await rpc('tools/list')).tools[0].name,'customer_record_count');
  const actual=await rpc('tools/call',{name:'customer_record_count',arguments:{}});
  assert.equal(actual?.isError,false,'Customer tool error: '+JSON.stringify(actual));
  const expected=(await c.query('SELECT count(*)::integer AS n FROM public.customers WHERE business_unit_id=$1',[unit.id])).rows[0].n;
  assert.equal(JSON.parse(actual.content[0].text).recordCount,expected);
  assert.equal((await rpc('tools/call',{name:'customer_record_count',arguments:{}},randomBytes(32).toString('base64url'),401)).error,'invalid_token');
  for(const [toolName,sql] of [
   ['lead_count','SELECT COUNT(*)::integer AS n FROM public.customers WHERE business_unit_id=$1 AND is_lead AND deleted_at IS NULL'],
   ['booking_count','SELECT COUNT(*)::integer AS n FROM public.bookings WHERE business_unit_id=$1'],
   ['cleaning_job_count','SELECT COUNT(*)::integer AS n FROM public.service_jobs j JOIN public.customers c ON c.id=j.customer_id WHERE c.business_unit_id=$1 AND j.deleted_at IS NULL'],
   ['staff_count','SELECT COUNT(*)::integer AS n FROM public.staff WHERE business_unit_id=$1 AND deleted_at IS NULL AND is_active']
  ]){
   const key=require('../services/aiReadGateway').capabilityForTool(toolName);
   await c.query('UPDATE public.ai_agent_connections SET permission_scopes=permission_scopes || to_jsonb($1::text) WHERE id=$2',[key,agent.id]);
   const response=await rpc('tools/call',{name:toolName,arguments:{}});
   assert.equal(response?.isError,false,toolName+' failed: '+JSON.stringify(response));
   assert.equal(JSON.parse(response.content[0].text).recordCount,(await c.query(sql,[unit.id])).rows[0].n);
  }
  console.log('PASS actual HTTP MCP to development PostgreSQL, five independently verified scoped aggregate tools, invalid token denial');
 }finally{await new Promise(resolve=>server.close(resolve));}
 const result=await executeRead(db,input,env);
 assert.ok(Number.isInteger(result.recordCount));
 await assert.rejects(executeRead(db,input,env),/Duplicate/);
 await assert.rejects(executeRead(db,{...input,token:randomBytes(32).toString('base64url')},env));
 await revokeAgent(db,agent.id,owner.id);
 await assert.rejects(executeRead(db,{...input,requestId:randomUUID()},env));
 console.log('PASS real development PostgreSQL: scoped read, default deny, duplicate, invalid token, revocation');
 }finally{await c.query('ROLLBACK');await c.end();console.log('All test fixtures rolled back');}
})().catch(e=>{console.error(e.message);process.exitCode=1});

