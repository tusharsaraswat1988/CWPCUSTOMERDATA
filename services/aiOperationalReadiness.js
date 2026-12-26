'use strict';
const {createHash}=require('node:crypto');
const {DEFINITIONS}=require('./aiReadGateway');
async function readiness(db,ownerId,env=process.env){
 const [policy,keys,registry,connections,unit,lastRead]=await Promise.all([
 db.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE'),
 db.query('SELECT COUNT(*)::integer AS count FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL',[ownerId]),
 db.query('SELECT capability_key,lifecycle,execution_enabled FROM public.ai_capabilities'),
 db.query("SELECT a.id,a.status,a.read_enabled,a.verified_owner_auth,a.permission_scopes,EXISTS(SELECT 1 FROM public.ai_agent_read_tokens t JOIN public.ai_owner_security_policy s ON s.singleton=TRUE WHERE t.agent_id=a.id AND t.owner_id=$1 AND t.independently_authorized AND t.security_epoch=s.security_epoch AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()) AS valid_token FROM public.ai_agent_connections a WHERE a.provider_code='openai_chatgpt'",[ownerId]),
 db.query('SELECT name FROM public.business_units WHERE id::text=$1',[env.AI_CONNECTION_UNIT_ID||'']),
 db.query("SELECT MAX(o.finished_at) AS checked_at FROM public.ai_operation_requests o JOIN public.ai_agent_connections a ON a.id=o.agent_id JOIN public.ai_operation_events e ON e.operation_id=o.id AND e.event_kind='read_completed' WHERE o.actor_admin_id=$1 AND a.provider_code='openai_chatgpt' AND o.status='completed' AND o.capability_key='crm.records.count'",[ownerId])
 ]);
 const p=policy.rows[0],a=connections.rows[0],scopes=Array.isArray(a?.permission_scopes)?a.permission_scopes:[];
 const configured=env.AI_READ_GATEWAY_ENABLED==='true';
 const authorized=configured&&a?.status==='active'&&a?.valid_token===true&&a?.read_enabled===true&&a?.verified_owner_auth===true;
 const registered=registry.rows.filter(x=>Object.hasOwn(DEFINITIONS,x.capability_key));
 const available=registered.filter(x=>x.lifecycle==='available'&&x.execution_enabled);
 return {gatewayConfigured:configured,locked:p?.locked!==false,activePasskeys:keys.rows[0]?.count||0,connectionAuthorized:!!authorized,implementedReadTools:Object.keys(DEFINITIONS).length,registeredReadTools:registered.length,availableReadTools:available.length,authorizedReadTools:authorized?available.filter(x=>scopes.includes(x.capability_key)).length:0,passkeySetupAvailable:configured&&env.AI_PASSKEY_CONNECTION_ENABLED==='true'&&ownerId===env.AI_CONNECTION_OWNER_ID&&!!unit.rows[0]&&!!env.AI_OWNER_ORIGIN,restoreAvailable:env.AI_OWNER_RESTORE_ENABLED==='true'&&ownerId===env.AI_CONNECTION_OWNER_ID&&!!env.AI_OWNER_ORIGIN,configuredUnitId:ownerId===env.AI_CONNECTION_OWNER_ID?env.AI_CONNECTION_UNIT_ID||null:null,configuredUnitName:ownerId===env.AI_CONNECTION_OWNER_ID?unit.rows[0]?.name||null:null,lastSuccessfulReadAt:lastRead.rows[0]?.checked_at||null,detailedAvailable:env.AI_DETAILED_READ_ENABLED==='true',proposalsAvailable:env.AI_CRM_PROPOSALS_ENABLED==='true',mutationsAvailable:env.AI_CRM_PROPOSALS_ENABLED==='true'&&env.AI_CRM_MUTATIONS_ENABLED==='true',connectionMode:'temporary_bearer',oauthSupported:false};
}
async function testConnection(db,ownerId,token,env=process.env){
 if(env.AI_READ_GATEWAY_ENABLED!=='true'||typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('Connection unavailable');
 const hash=createHash('sha256').update(token).digest('hex');
 const r=await db.query("SELECT t.business_unit_id FROM public.ai_agent_read_tokens t JOIN public.ai_owner_security_policy s ON s.singleton=TRUE JOIN public.ai_agent_connections a ON a.id=t.agent_id JOIN public.admin_users u ON u.id=t.owner_id WHERE t.token_hash=$1 AND t.owner_id=$2 AND t.independently_authorized AND t.security_epoch=s.security_epoch AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp() AND a.provider_code='openai_chatgpt' AND a.status='active' AND a.read_enabled AND a.verified_owner_auth AND u.is_active AND u.role='superadmin'",[hash,ownerId]);
 if(r.rows.length!==1)throw Error('Connection unavailable');
 const result=await require('./aiReadGateway').executeRead(db,{token,requestId:require('node:crypto').randomUUID(),capability:'crm.records.count'},env);
 return {success:true,checkedAt:new Date().toISOString(),operationId:result.operationId,recordCount:result.recordCount};
}
module.exports={readiness,testConnection};
