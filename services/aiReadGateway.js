'use strict';
const crypto = require('node:crypto');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DETAIL_SCOPES = new Set(['crm.customers.search', 'crm.customers.detail', 'crm.leads.pipeline', 'ops.jobs.today.summary']);
const DEFINITIONS = Object.freeze({
  'crm.records.count': { name: 'customer_record_count', description: 'Count all CRM customer-table records including leads in the authorized business unit.', query: 'SELECT COUNT(*)::integer AS record_count FROM public.customers WHERE business_unit_id=$1', label: 'CRM customer and lead records' },
  'crm.leads.count': { name: 'lead_count', description: 'Count active lead records in the authorized business unit.', query: 'SELECT COUNT(*)::integer AS record_count FROM public.customers WHERE business_unit_id=$1 AND is_lead=TRUE AND deleted_at IS NULL', label: 'Non-archived lead records' },
  'ops.bookings.count': { name: 'booking_count', description: 'Count booking records in the authorized business unit.', query: 'SELECT COUNT(*)::integer AS record_count FROM public.bookings WHERE business_unit_id=$1', label: 'Bookings (all statuses)' },
  'ops.jobs.count': { name: 'cleaning_job_count', description: 'Count non-archived service jobs belonging to customers in the authorized business unit.', query: 'SELECT COUNT(*)::integer AS record_count FROM public.service_jobs j JOIN public.customers c ON c.id=j.customer_id WHERE c.business_unit_id=$1 AND j.deleted_at IS NULL', label: 'Non-archived service jobs' },
  'crm.customers.active.count': { name: 'active_customer_count', description: 'Count active non-lead CRM customers in the authorized business unit.', query: 'SELECT COUNT(*)::integer AS record_count FROM public.customers WHERE business_unit_id=$1 AND is_active=TRUE AND is_lead=FALSE AND deleted_at IS NULL', label: 'Active customer records' },
  'ops.bookings.active.count': { name: 'active_booking_count', description: 'Count active bookings in the authorized business unit.', query: "SELECT COUNT(*)::integer AS record_count FROM public.bookings WHERE business_unit_id=$1 AND status='active'", label: 'Active bookings' },
  'ops.jobs.today.count': { name: 'today_job_count', description: 'Count non-archived service jobs scheduled today in India for the authorized business unit.', query: "SELECT COUNT(*)::integer AS record_count FROM public.service_jobs j JOIN public.customers c ON c.id=j.customer_id WHERE c.business_unit_id=$1 AND j.deleted_at IS NULL AND j.scheduled_date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date", label: 'Service jobs scheduled today (IST)' },
  'ops.staff.count': { name: 'staff_count', description: 'Count non-archived active staff in the authorized business unit.', query: 'SELECT COUNT(*)::integer AS record_count FROM public.staff WHERE business_unit_id=$1 AND deleted_at IS NULL AND is_active=TRUE', label: 'Active non-archived staff' },
  'crm.customers.search': { name: 'customer_search', description: 'Search non-archived CRM records by name or customer code (maximum 20).', label: 'Customer search', schema: { type: 'object', properties: { search: { type: 'string', minLength: 2, maxLength: 80 } }, required: ['search'], additionalProperties: false }, query: 'SELECT id,customer_code,name,is_lead,is_active,lead_stage FROM public.customers WHERE business_unit_id=$1 AND deleted_at IS NULL AND (strpos(lower(name),lower($2))>0 OR strpos(lower(customer_code),lower($2))>0) ORDER BY name,id LIMIT 20', rows: true },
  'crm.customers.detail': { name: 'customer_detail', description: 'Retrieve one scoped CRM record with up to 20 recent bookings.', label: 'Customer detail', schema: { type: 'object', properties: { customerId: { type: 'string', format: 'uuid' } }, required: ['customerId'], additionalProperties: false }, query: "SELECT c.id,c.customer_code,c.name,c.is_lead,c.is_active,c.lead_stage,COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM (SELECT id,status,start_date,end_date,total_amount,payment_status FROM public.bookings WHERE customer_id=c.id AND business_unit_id=$1 ORDER BY created_at DESC,id LIMIT 20) b),'[]'::jsonb) AS bookings FROM public.customers c WHERE c.business_unit_id=$1 AND c.id=$2 AND c.deleted_at IS NULL", rows: true },
  'crm.leads.pipeline': { name: 'lead_pipeline_summary', description: 'Summarize non-archived leads by stage.', label: 'Lead pipeline', query: "SELECT COALESCE(lead_stage,'unspecified') AS stage,COUNT(*)::integer AS record_count FROM public.customers WHERE business_unit_id=$1 AND is_lead=TRUE AND deleted_at IS NULL GROUP BY 1 ORDER BY 1", rows: true },
  'ops.jobs.today.summary': { name: 'today_job_status_summary', description: "Summarize today's jobs by status (IST).", label: 'Today job status summary', query: "SELECT j.status,COUNT(*)::integer AS record_count FROM public.service_jobs j JOIN public.customers c ON c.id=j.customer_id WHERE c.business_unit_id=$1 AND j.deleted_at IS NULL AND j.scheduled_date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date GROUP BY j.status ORDER BY j.status", rows: true }
});
const byName = Object.fromEntries(Object.entries(DEFINITIONS).map(([key, value]) => [value.name, key]));

function toolDefinitions(env = process.env) {
  const hideDetailed = env && env.AI_DETAILED_READ_ENABLED === 'false';
  return Object.entries(DEFINITIONS)
    .filter(([key]) => !hideDetailed || !DETAIL_SCOPES.has(key))
    .map(([, d]) => ({
      name: d.name,
      description: d.description,
      inputSchema: d.schema || { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    }));
}

function capabilityForTool(name) {
  return byName[name] || null;
}

function validateArguments(capability, args = {}) {
  const d = DEFINITIONS[capability];
  if (!d || !args || Object.getPrototypeOf(args) !== Object.prototype) throw Error('Invalid tool arguments');
  if (capability === 'crm.customers.search') {
    if (Object.keys(args).length !== 1 || typeof args.search !== 'string' || args.search.trim().length < 2 || args.search.length > 80) throw Error('Invalid search');
    return [args.search.trim()];
  }
  if (capability === 'crm.customers.detail') {
    if (Object.keys(args).length !== 1 || !UUID.test(args.customerId || '')) throw Error('Invalid customer');
    return [args.customerId];
  }
  if (Object.keys(args).length) throw Error('Unexpected arguments');
  return [];
}

async function executeRead(db, { token, requestId, capability, args = {} }, env = process.env) {
  const d = DEFINITIONS[capability];
  if (env.AI_READ_GATEWAY_ENABLED !== 'true' || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) || !UUID.test(requestId || '') || !d) {
    throw new Error('Gateway unavailable');
  }
  if (DETAIL_SCOPES.has(capability) && env.AI_DETAILED_READ_ENABLED !== 'true') {
    throw new Error('Detailed read unavailable');
  }
  const parameters = validateArguments(capability, args);
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  return db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) throw new Error('Gateway locked');
    const r = await c.query(
      "SELECT t.agent_id,t.owner_id,t.business_unit_id FROM public.ai_agent_read_tokens t JOIN public.ai_agent_connections a ON a.id=t.agent_id JOIN public.admin_users u ON u.id=t.owner_id JOIN public.ai_capabilities k ON k.capability_key=$3 WHERE t.token_hash=$1 AND t.independently_authorized AND t.security_epoch=$2 AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp() AND a.status='active' AND a.read_enabled AND a.verified_owner_auth AND a.permission_scopes ? $3 AND ((t.auth_mode='temporary_bearer' AND t.oauth_grant_id IS NULL) OR (t.auth_mode='oauth_access' AND EXISTS(SELECT 1 FROM public.ai_oauth_grants g JOIN public.ai_oauth_clients oc ON oc.client_id=g.client_id WHERE g.id=t.oauth_grant_id AND g.agent_id=t.agent_id AND g.owner_id=t.owner_id AND g.business_unit_id=t.business_unit_id AND g.security_epoch=t.security_epoch AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND oc.revoked_at IS NULL AND g.scopes ? $3))) AND u.is_active AND u.role='superadmin' AND k.execution_enabled AND k.lifecycle='available' FOR UPDATE OF t,a,u,k",
      [hash, p.rows[0].security_epoch, capability]
    );
    const a = r.rows[0];
    if (!a) throw new Error('Gateway unavailable');
    const op = await c.query(
      "INSERT INTO public.ai_operation_requests(agent_id,external_request_id,business_unit_id,actor_admin_id,capability_key,business_summary,risk_level,status) VALUES($1,$2,$3,$4,$5,$6,'low','running') ON CONFLICT(agent_id,external_request_id) DO NOTHING RETURNING id",
      [a.agent_id, requestId, a.business_unit_id, a.owner_id, capability, 'Read ' + d.label]
    );
    if (op.rows.length !== 1) throw new Error('Duplicate request');
    const count = await c.query(d.query, [a.business_unit_id, ...parameters]);
    await c.query(
      "INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description) VALUES($1,'read_completed',$2)",
      [op.rows[0].id, 'Read ' + d.label + ' aggregate; no business records modified']
    );
    await c.query("UPDATE public.ai_operation_requests SET status='completed',finished_at=clock_timestamp() WHERE id=$1", [op.rows[0].id]);
    await c.query('UPDATE public.ai_agent_connections SET last_used_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1', [a.agent_id]);
    return { operationId: op.rows[0].id, ...(d.rows ? { rows: count.rows } : { recordCount: count.rows[0].record_count }), definition: d.label, capability, asOf: new Date().toISOString() };
  });
}

async function revokeAgent(db, agentId, ownerId) {
  if (!UUID.test(agentId || '') || !UUID.test(ownerId || '')) throw new Error('Invalid identity');
  return db.withTransaction(async (c) => {
    await c.query('SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
    const r = await c.query(
      "UPDATE public.ai_agent_connections SET status='revoked',read_enabled=false,write_enabled=false,updated_at=clock_timestamp() WHERE id=$1 AND EXISTS(SELECT 1 FROM public.admin_users WHERE id=$2 AND is_active AND role='superadmin') RETURNING id",
      [agentId, ownerId]
    );
    if (r.rows.length !== 1) throw new Error('Connection unavailable');
    await c.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE agent_id=$1 AND revoked_at IS NULL', [agentId]);
    await c.query("UPDATE public.ai_oauth_grants SET revoked_at=clock_timestamp(),revoked_reason='agent_revoked',updated_at=clock_timestamp() WHERE agent_id=$1 AND revoked_at IS NULL", [agentId]);
    await c.query("UPDATE public.ai_oauth_refresh_tokens rt SET revoked_at=clock_timestamp() FROM public.ai_oauth_grants g WHERE rt.grant_id=g.id AND g.agent_id=$1 AND rt.revoked_at IS NULL", [agentId]);
    await c.query("INSERT INTO public.ai_owner_security_events(owner_id,event_kind,business_description) VALUES($1,'agent_revoked','Owner revoked an AI connection and its access tokens')",[ownerId]);
    return { revoked: true };
  });
}

module.exports = { executeRead, revokeAgent, toolDefinitions, capabilityForTool, validateArguments, DEFINITIONS, DETAIL_SCOPES };
