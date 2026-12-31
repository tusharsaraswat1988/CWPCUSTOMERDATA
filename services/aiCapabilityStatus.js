'use strict';
const { DEFINITIONS } = require('./aiReadGateway');
const { KINDS } = require('./aiCrmMutations');
const { BI_SCOPES, BI_SCOPE_METADATA, EXTENDED_READ_SCOPES } = require('./aiScopeRegistry');

const CREATION = new Set(['crm.customers.create', 'crm.leads.create']);
const DETAIL_SCOPES = new Set(EXTENDED_READ_SCOPES);
const BI_SCOPE_SET = new Set(BI_SCOPES);

function permissionExplanation(state, key, row) {
  const perm = row?.permission_key || key;
  switch (state) {
    case 'read_ready':
      return `Active read-only access granted under ${perm}.`;
    case 'approval_required':
      return `AI can prepare a proposal; owner passkey verification and explicit execution are required (${perm}).`;
    case 'proposal_only':
      return `AI can prepare proposals for review, but live execution is disabled in server configuration (${perm}).`;
    case 'emergency_locked':
      return 'Blocked by Emergency Lockdown. Restore security with an owner passkey before use.';
    case 'authorization_required':
      return `Implemented and configured, but not yet granted to the active ChatGPT connection (${perm}).`;
    case 'configuration_required':
      return 'Feature flag is disabled on the server for this capability.';
    case 'registry_disabled':
      return 'Disabled in the AI capability registry (ai_capabilities).';
    case 'migration_required':
      return 'Database capability registration is pending migration.';
    default:
      return 'No verified adapter exists yet. Submit a Feature Request if your business needs this.';
  }
}

function classify(key, row, context, env) {
  const isBi = BI_SCOPE_SET.has(key);
  const read = Object.hasOwn(DEFINITIONS, key) || isBi;
  const detail = DETAIL_SCOPES.has(key);
  const mutation = Object.hasOwn(KINDS, key);
  const communication = key === 'comm.whatsapp.dispatch';
  const proposal = CREATION.has(key) || mutation || communication;
  const implemented = read || proposal;
  const registered = !!row;
  const registryEnabled = registered && row.lifecycle === 'available' && row.execution_enabled === true;
  const configured = env.AI_READ_GATEWAY_ENABLED === 'true' && (
    (isBi && env.AI_BI_GATEWAY_ENABLED === 'true') ||
    (!isBi && read && (!detail || env.AI_DETAILED_READ_ENABLED === 'true')) ||
    (communication && env.AI_COMMUNICATION_PROPOSALS_ENABLED === 'true') ||
    (proposal && !communication && env.AI_CRM_PROPOSALS_ENABLED === 'true' && (!mutation || env.AI_CRM_MUTATIONS_ENABLED === 'true'))
  );
  const authorized = !!(context.connectionAuthorized && context.scopes.includes(key));
  const canUse = implemented && registryEnabled && configured && authorized && !context.locked;
  const canExecute = proposal && canUse && (!communication || env.AI_COMMUNICATION_EXECUTION_ENABLED === 'true') && env.AI_CRM_EXECUTION_ENABLED === 'true' && env.AI_APPROVAL_UI_ENABLED === 'true' && context.hasPasskey;
  const state = !implemented
    ? 'not_implemented'
    : !registered
      ? 'migration_required'
      : !registryEnabled
        ? 'registry_disabled'
        : !configured
          ? 'configuration_required'
          : context.locked
            ? 'emergency_locked'
            : !authorized
              ? 'authorization_required'
              : read
                ? 'read_ready'
                : canExecute
                  ? 'approval_required'
                  : 'proposal_only';

  return {
    implemented,
    registered,
    registryEnabled,
    configured,
    authorized,
    canUse,
    canExecute,
    kind: read ? 'read' : proposal ? 'proposal' : 'unimplemented',
    state,
    permissionExplanation: permissionExplanation(state, key, row),
    authorizationRoute: 'connections'
  };
}

function fallbackDepartment(key) {
  if (key.startsWith('crm.')) return 'CRM';
  if (key.startsWith('ops.')) return 'Operations';
  if (key.startsWith('finance.')) return 'Finance';
  return 'General';
}

async function capabilityStatus(db, ownerId, env = process.env) {
  const [registry, connection, policy, success, keys] = await Promise.all([
    db.query('SELECT capability_key,business_title,business_description,department,permission_key,lifecycle,risk_level,execution_enabled,last_verified_at FROM public.ai_capabilities ORDER BY department,business_title LIMIT 250'),
    db.query(
      `SELECT COALESCE((SELECT jsonb_agg(DISTINCT scope.key) FROM public.ai_oauth_grants g CROSS JOIN LATERAL jsonb_array_elements_text(g.scopes) AS scope(key) JOIN public.ai_owner_security_policy sp ON sp.singleton=TRUE WHERE g.agent_id=a.id AND g.owner_id=$1 AND g.security_epoch=sp.security_epoch AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND EXISTS (SELECT 1 FROM public.ai_oauth_clients oc WHERE oc.client_id=g.client_id AND oc.revoked_at IS NULL) AND a.permission_scopes ? scope.key), CASE WHEN EXISTS(SELECT 1 FROM public.ai_agent_read_tokens t JOIN public.ai_owner_security_policy sp ON sp.singleton=TRUE WHERE t.agent_id=a.id AND t.owner_id=$1 AND t.security_epoch=sp.security_epoch AND t.independently_authorized AND t.auth_mode='temporary_bearer' AND t.oauth_grant_id IS NULL AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()) THEN a.permission_scopes ELSE '[]'::jsonb END) AS permission_scopes,
              (
                EXISTS(
                  SELECT 1 FROM public.ai_agent_read_tokens t
                  JOIN public.ai_owner_security_policy s ON s.singleton=TRUE
                  WHERE t.agent_id=a.id AND t.owner_id=$1 AND t.security_epoch=s.security_epoch
                    AND t.independently_authorized AND t.auth_mode='temporary_bearer' AND t.oauth_grant_id IS NULL AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()
                )
                OR EXISTS(
                  SELECT 1 FROM public.ai_oauth_grants g
                  JOIN public.ai_owner_security_policy s ON s.singleton=TRUE
                  WHERE g.agent_id=a.id AND g.owner_id=$1 AND g.security_epoch=s.security_epoch
                    AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND EXISTS (SELECT 1 FROM public.ai_oauth_clients oc WHERE oc.client_id=g.client_id AND oc.revoked_at IS NULL)
                )
              ) AS valid_token
       FROM public.ai_agent_connections a
       WHERE a.provider_code='openai_chatgpt' AND a.status='active' AND a.read_enabled AND a.verified_owner_auth`,
      [ownerId]
    ),
    db.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton=TRUE'),
    db.query(
      "SELECT o.capability_key,MAX(o.finished_at) AS last_success_at,COUNT(DISTINCT o.id)::integer AS success_count FROM public.ai_operation_requests o JOIN public.ai_agent_connections a ON a.id=o.agent_id JOIN public.ai_operation_events e ON e.operation_id=o.id AND e.event_kind IN ('read_completed','crm_executed','communication_queued') WHERE o.actor_admin_id=$1 AND a.provider_code='openai_chatgpt' AND o.status='completed' GROUP BY o.capability_key",
      [ownerId]
    ),
    db.query('SELECT EXISTS(SELECT 1 FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL) AS active', [ownerId])
  ]);

  const conn = connection.rows[0];
  const ctx = {
    connectionAuthorized: conn?.valid_token === true,
    scopes: Array.isArray(conn?.permission_scopes) ? conn.permission_scopes : [],
    locked: policy.rows[0]?.locked !== false,
    hasPasskey: keys.rows[0]?.active === true
  };
  const entries = new Map(registry.rows.map((r) => [r.capability_key, r]));
  const successes = new Map(success.rows.map((r) => [r.capability_key, r]));
  const allKeys = new Set([...entries.keys(), ...Object.keys(DEFINITIONS), ...BI_SCOPES, ...CREATION, ...Object.keys(KINDS), 'comm.whatsapp.dispatch']);

  return {
    capabilities: [...allKeys].map((key) => {
      const row = entries.get(key);
      const history = successes.get(key);
      const classified = classify(key, row, ctx, env);
      const biMeta = BI_SCOPE_METADATA[key];
      return {
        ...(row || {
          capability_key: key,
          business_title: biMeta?.title || DEFINITIONS[key]?.label || key,
          business_description: biMeta?.description || DEFINITIONS[key]?.description || '',
          department: biMeta?.department || fallbackDepartment(key),
          permission_key: key,
          risk_level: classified.kind === 'read' ? 'low' : 'medium',
          lifecycle: 'not_registered'
        }),
        permission_key: row?.permission_key || key,
        risk_level: row?.risk_level || (classified.kind === 'read' ? 'low' : 'medium'),
        department: row?.department || biMeta?.department || fallbackDepartment(key),
        ...classified,
        last_success_at: history?.last_success_at || null,
        success_count: history?.success_count || 0
      };
    })
  };
}

module.exports = { capabilityStatus, classify, DETAIL_SCOPES };
