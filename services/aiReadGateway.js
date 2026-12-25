'use strict';
const {createHash}=require('node:crypto');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function executeRead(db,{token,requestId,capability},env=process.env){
 if(env.AI_READ_GATEWAY_ENABLED!=='true'||typeof token!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(token)||!UUID.test(requestId||'')||capability!=='crm.records.count')throw new Error('Gateway unavailable');
 const hash=createHash('sha256').update(token).digest('hex');
 return db.withTransaction(async c=>{
  const p=await c.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
  if(p.rows.length!==1)throw new Error('Gateway unavailable');
  const r=await c.query("SELECT t.agent_id,t.owner_id,t.business_unit_id FROM public.ai_agent_read_tokens t JOIN public.ai_agent_connections a ON a.id=t.agent_id JOIN public.admin_users u ON u.id=t.owner_id JOIN public.ai_capabilities k ON k.capability_key=$3 WHERE t.token_hash=$1 AND (NOT $4::boolean OR t.independently_authorized) AND t.security_epoch=$2 AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp() AND a.status='active' AND a.read_enabled AND a.verified_owner_auth AND a.permission_scopes ? $3 AND u.is_active AND u.role='superadmin' AND k.execution_enabled AND k.lifecycle='available' FOR UPDATE OF t,a,u,k",[hash,p.rows[0].security_epoch,capability,p.rows[0].locked]);
  const a=r.rows[0];if(!a)throw new Error('Gateway unavailable');
  const op=await c.query("INSERT INTO public.ai_operation_requests(agent_id,external_request_id,business_unit_id,actor_admin_id,capability_key,business_summary,risk_level,status) VALUES($1,$2,$3,$4,$5,'Read customer and lead record count','low','running') ON CONFLICT(agent_id,external_request_id) DO NOTHING RETURNING id",[a.agent_id,requestId,a.business_unit_id,a.owner_id,capability]);
  if(op.rows.length!==1)throw new Error('Duplicate request');
  const count=await c.query('SELECT COUNT(*)::integer AS record_count FROM public.customers WHERE business_unit_id=$1',[a.business_unit_id]);
  await c.query("INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description) VALUES($1,'read_completed','Read aggregate CRM record count; no business records modified')",[op.rows[0].id]);
  await c.query("UPDATE public.ai_operation_requests SET status='completed',finished_at=clock_timestamp() WHERE id=$1",[op.rows[0].id]);
  return {operationId:op.rows[0].id,recordCount:count.rows[0].record_count,definition:'All CRM customer-table records, including leads, for the authorized business unit.'};
 });
}
async function revokeAgent(db,agentId,ownerId){
 if(!UUID.test(agentId||'')||!UUID.test(ownerId||''))throw new Error('Invalid identity');
 return db.withTransaction(async c=>{
  await c.query('SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
  const r=await c.query("UPDATE public.ai_agent_connections SET status='revoked',read_enabled=false,write_enabled=false,updated_at=clock_timestamp() WHERE id=$1 AND EXISTS(SELECT 1 FROM public.admin_users WHERE id=$2 AND is_active AND role='superadmin') RETURNING id",[agentId,ownerId]);
  if(r.rows.length!==1)throw new Error('Connection unavailable');
  await c.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE agent_id=$1 AND revoked_at IS NULL',[agentId]);
  await c.query("INSERT INTO public.ai_owner_security_events(owner_id,event_kind,business_description) VALUES($1,'agent_revoked','Owner revoked an AI connection and its access tokens')",[ownerId]);
  return {revoked:true};
 });
}
module.exports={executeRead,revokeAgent};
