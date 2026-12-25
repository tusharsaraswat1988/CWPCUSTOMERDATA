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
 const db={withTransaction:async fn=>fn(c)};
 const owner=(await c.query("SELECT id FROM public.admin_users WHERE is_active AND role='superadmin' LIMIT 1")).rows[0];
 const unit=(await c.query('SELECT id FROM public.business_units LIMIT 1')).rows[0];
 assert.ok(owner&&unit,'Development owner and unit required');
 const token=randomBytes(32).toString('base64url'),hash=createHash('sha256').update(token).digest('hex');
 const agent=(await c.query("INSERT INTO public.ai_agent_connections(provider_code,display_name,status,read_enabled,verified_owner_auth,permission_scopes) VALUES($1,'Rollback-only QA','active',true,true,'[\"crm.records.count\"]') RETURNING id",['qa_'+randomUUID()])).rows[0];
 const epoch=(await c.query('UPDATE public.ai_owner_security_policy SET locked=false WHERE singleton=true RETURNING security_epoch')).rows[0].security_epoch;
 await c.query("UPDATE public.ai_capabilities SET lifecycle='available',execution_enabled=true,last_verified_at=now() WHERE capability_key='crm.records.count'");
 await c.query("INSERT INTO public.ai_agent_read_tokens(token_hash,agent_id,owner_id,business_unit_id,security_epoch,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')",[hash,agent.id,owner.id,unit.id,epoch]);
 const input={token,requestId:randomUUID(),capability:'crm.records.count'},env={AI_READ_GATEWAY_ENABLED:'true'};
 await assert.rejects(executeRead(db,input,{}));
 const result=await executeRead(db,input,env);
 assert.ok(Number.isInteger(result.recordCount));
 await assert.rejects(executeRead(db,input,env),/Duplicate/);
 await assert.rejects(executeRead(db,{...input,token:randomBytes(32).toString('base64url')},env));
 await revokeAgent(db,agent.id,owner.id);
 await assert.rejects(executeRead(db,{...input,requestId:randomUUID()},env));
 console.log('PASS real development PostgreSQL: scoped read, default deny, duplicate, invalid token, revocation');
 }finally{await c.query('ROLLBACK');await c.end();console.log('All test fixtures rolled back');}
})().catch(e=>{console.error(e.message);process.exitCode=1});
