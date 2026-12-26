'use strict';
const { createHash, randomUUID } = require('node:crypto');
const { DEFINITIONS } = require('./aiReadGateway');
const aiOAuthDiscovery = require('./aiOAuthDiscovery');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function readiness(db, ownerId, env = process.env) {
  const [policy, keys, registry, connections, unit, lastRead] = await Promise.all([
    db.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE'),
    db.query('SELECT COUNT(*)::integer AS count FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL', [ownerId]),
    db.query('SELECT capability_key,lifecycle,execution_enabled FROM public.ai_capabilities'),
    db.query(
      `SELECT a.id,a.status,a.read_enabled,a.verified_owner_auth,COALESCE((SELECT jsonb_agg(DISTINCT scope.key) FROM public.ai_oauth_grants g CROSS JOIN LATERAL jsonb_array_elements_text(g.scopes) AS scope(key) JOIN public.ai_owner_security_policy sp ON sp.singleton=TRUE WHERE g.agent_id=a.id AND g.owner_id=$1 AND g.security_epoch=sp.security_epoch AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND EXISTS (SELECT 1 FROM public.ai_oauth_clients oc WHERE oc.client_id=g.client_id AND oc.revoked_at IS NULL) AND a.permission_scopes ? scope.key), CASE WHEN EXISTS(SELECT 1 FROM public.ai_agent_read_tokens t JOIN public.ai_owner_security_policy sp ON sp.singleton=TRUE WHERE t.agent_id=a.id AND t.owner_id=$1 AND t.security_epoch=sp.security_epoch AND t.independently_authorized AND t.auth_mode='temporary_bearer' AND t.oauth_grant_id IS NULL AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()) THEN a.permission_scopes ELSE '[]'::jsonb END) AS permission_scopes,a.last_used_at,a.updated_at,
              a.last_tested_at,a.last_test_status,a.last_test_mode,a.last_test_business_unit_id,
              tb.name AS last_test_business_unit_name,a.last_test_message,
              EXISTS(SELECT 1 FROM public.ai_agent_read_tokens t JOIN public.ai_owner_security_policy s ON s.singleton=TRUE
                     WHERE t.agent_id=a.id AND t.owner_id=$1 AND t.independently_authorized AND t.security_epoch=s.security_epoch
                       AND t.auth_mode='temporary_bearer' AND t.oauth_grant_id IS NULL AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()) AS valid_token,
              (SELECT MAX(t.expires_at) FROM public.ai_agent_read_tokens t JOIN public.ai_owner_security_policy s ON s.singleton=TRUE
               WHERE t.agent_id=a.id AND t.owner_id=$1 AND t.independently_authorized AND t.security_epoch=s.security_epoch
                 AND t.auth_mode='temporary_bearer' AND t.oauth_grant_id IS NULL AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()) AS token_expires_at,
              EXISTS(SELECT 1 FROM public.ai_oauth_grants g JOIN public.ai_owner_security_policy s ON s.singleton=TRUE
                     WHERE g.agent_id=a.id AND g.owner_id=$1 AND g.security_epoch=s.security_epoch
                       AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND EXISTS (SELECT 1 FROM public.ai_oauth_clients oc WHERE oc.client_id=g.client_id AND oc.revoked_at IS NULL)) AS valid_oauth_grant,
              (SELECT MAX(g.expires_at) FROM public.ai_oauth_grants g JOIN public.ai_owner_security_policy s ON s.singleton=TRUE
               WHERE g.agent_id=a.id AND g.owner_id=$1 AND g.security_epoch=s.security_epoch
                 AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND EXISTS (SELECT 1 FROM public.ai_oauth_clients oc WHERE oc.client_id=g.client_id AND oc.revoked_at IS NULL)) AS oauth_grant_expires_at,
              (SELECT MAX(g.created_at) FROM public.ai_oauth_grants g JOIN public.ai_owner_security_policy s ON s.singleton=TRUE
               WHERE g.agent_id=a.id AND g.owner_id=$1 AND g.security_epoch=s.security_epoch
                 AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND EXISTS (SELECT 1 FROM public.ai_oauth_clients oc WHERE oc.client_id=g.client_id AND oc.revoked_at IS NULL)) AS oauth_grant_created_at,
              EXISTS(SELECT 1 FROM public.ai_agent_read_tokens t WHERE t.agent_id=a.id AND t.owner_id=$1) AS has_prior_token,
              EXISTS(SELECT 1 FROM public.ai_oauth_grants g WHERE g.agent_id=a.id AND g.owner_id=$1) AS has_prior_oauth_grant,
              (SELECT b.name FROM public.ai_agent_read_tokens t JOIN public.business_units b ON b.id=t.business_unit_id
               WHERE t.agent_id=a.id AND t.owner_id=$1 AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()
               ORDER BY t.created_at DESC LIMIT 1) AS active_token_unit_name,
              (SELECT b.name FROM public.ai_oauth_grants g JOIN public.business_units b ON b.id=g.business_unit_id
               WHERE g.agent_id=a.id AND g.owner_id=$1 AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
               ORDER BY g.created_at DESC LIMIT 1) AS active_oauth_unit_name
       FROM public.ai_agent_connections a
       LEFT JOIN public.business_units tb ON tb.id=a.last_test_business_unit_id
       WHERE a.provider_code='openai_chatgpt'`,
      [ownerId]
    ),
    db.query('SELECT name FROM public.business_units WHERE id::text=$1', [env.AI_CONNECTION_UNIT_ID || '']),
    db.query(
      "SELECT MAX(o.finished_at) AS checked_at FROM public.ai_operation_requests o JOIN public.ai_agent_connections a ON a.id=o.agent_id JOIN public.ai_operation_events e ON e.operation_id=o.id AND e.event_kind='read_completed' WHERE o.actor_admin_id=$1 AND a.provider_code='openai_chatgpt' AND o.status='completed' AND o.capability_key='crm.records.count'",
      [ownerId]
    )
  ]);

  const p = policy.rows[0];
  const a = connections.rows[0];
  const scopes = Array.isArray(a?.permission_scopes) ? a.permission_scopes : [];
  const configured = env.AI_READ_GATEWAY_ENABLED === 'true';
  const locked = p?.locked !== false;
  const activePasskeys = keys.rows[0]?.count || 0;
  const validToken = a?.valid_token === true;
  const validOAuthGrant = a?.valid_oauth_grant === true;
  const authorized = Boolean(
    configured &&
    !locked &&
    a?.status === 'active' &&
    a?.read_enabled === true &&
    a?.verified_owner_auth === true &&
    (validToken || validOAuthGrant)
  );

  const oauthCfg = aiOAuthDiscovery.configuration(env);
  const oauthSupported = Boolean(oauthCfg);

  let readinessState = 'authorization_required';
  if (!configured) readinessState = 'gateway_not_configured';
  else if (locked) readinessState = 'emergency_locked';
  else if (activePasskeys === 0) readinessState = 'owner_passkey_unavailable';
  else if (a?.status === 'revoked' && !validToken && !validOAuthGrant) readinessState = 'connection_revoked';
  else if (authorized && validOAuthGrant) readinessState = 'oauth_authorization_active';
  else if (authorized && validToken) readinessState = 'temporary_authorization_active';
  else if (a?.has_prior_token === true || a?.has_prior_oauth_grant === true || a?.status === 'active') readinessState = 'authorization_expired';

  let oauthState = 'persistent_oauth_unavailable';
  if (oauthSupported) {
    if (locked) oauthState = 'oauth_locked';
    else if (a?.status === 'revoked' && !validOAuthGrant) oauthState = 'oauth_revoked';
    else if (authorized && validOAuthGrant) oauthState = 'oauth_connected';
    else if (a?.has_prior_oauth_grant === true) oauthState = 'oauth_expired';
    else oauthState = 'oauth_ready';
  }

  const connectionMode = authorized && validOAuthGrant
    ? 'oauth_2_1'
    : authorized && validToken
      ? 'temporary_bearer'
      : 'none';

  const externalConnectionEstablished = Boolean(
    authorized &&
    validOAuthGrant &&
    a?.last_used_at &&
    a?.oauth_grant_created_at &&
    new Date(a.oauth_grant_created_at).getTime() <= new Date(a.last_used_at).getTime()
  );

  const lastTestStatus = a?.last_test_status === 'passed' || a?.last_test_status === 'failed'
    ? a.last_test_status
    : 'not_tested';

  const registered = registry.rows.filter((x) => Object.hasOwn(DEFINITIONS, x.capability_key));
  const available = registered.filter((x) => x.lifecycle === 'available' && x.execution_enabled);

  return {
    gatewayConfigured: configured,
    locked,
    activePasskeys,
    connectionAuthorized: authorized,
    readinessState,
    oauthState,
    connectionMode,
    oauthSupported,
    externalConnectionEstablished,
    agentId: a?.id || null,
    agentStatus: a?.status || 'disabled',
    revokedAt: a?.status === 'revoked' ? (a?.updated_at || null) : null,
    tokenExpiresAt: a?.token_expires_at || null,
    grantExpiresAt: a?.oauth_grant_expires_at || null,
    activeUnitName: a?.active_oauth_unit_name || a?.active_token_unit_name || null,
    lastUsedAt: a?.last_used_at || null,
    permissionScopes: scopes,
    oauthResourceUrl: oauthCfg?.resource || null,
    oauthDiscoveryUrl: oauthCfg?.metadata || null,
    lastTest: {
      status: lastTestStatus,
      mode: a?.last_test_mode || null,
      businessUnitId: a?.last_test_business_unit_id || null,
      businessUnitName: a?.last_test_business_unit_name || null,
      testedAt: a?.last_tested_at || null,
      message: a?.last_test_message || null
    },
    implementedReadTools: Object.keys(DEFINITIONS).length,
    registeredReadTools: registered.length,
    availableReadTools: available.length,
    authorizedReadTools: authorized ? available.filter((x) => scopes.includes(x.capability_key)).length : 0,
    passkeySetupAvailable: configured && env.AI_PASSKEY_CONNECTION_ENABLED === 'true' && ownerId === env.AI_CONNECTION_OWNER_ID && !!unit.rows[0] && !!env.AI_OWNER_ORIGIN,
    restoreAvailable: env.AI_OWNER_RESTORE_ENABLED === 'true' && ownerId === env.AI_CONNECTION_OWNER_ID && !!env.AI_OWNER_ORIGIN,
    configuredUnitId: ownerId === env.AI_CONNECTION_OWNER_ID ? env.AI_CONNECTION_UNIT_ID || null : null,
    configuredUnitName: ownerId === env.AI_CONNECTION_OWNER_ID ? unit.rows[0]?.name || null : null,
    lastSuccessfulReadAt: lastRead.rows[0]?.checked_at || null,
    detailedAvailable: env.AI_DETAILED_READ_ENABLED === 'true',
    proposalsAvailable: env.AI_CRM_PROPOSALS_ENABLED === 'true',
    mutationsAvailable: env.AI_CRM_PROPOSALS_ENABLED === 'true' && env.AI_CRM_MUTATIONS_ENABLED === 'true'
  };
}

async function persistTestOutcome(db, { status, mode, businessUnitId, message }) {
  if (typeof db?.query !== 'function') return;
  try {
    await db.query(
      `UPDATE public.ai_agent_connections
       SET last_tested_at = clock_timestamp(),
           last_test_status = $1,
           last_test_mode = $2,
           last_test_business_unit_id = $3,
           last_test_message = $4,
           updated_at = clock_timestamp()
       WHERE provider_code = 'openai_chatgpt'`,
      [status, mode, UUID.test(businessUnitId || '') ? businessUnitId : null, String(message || '').slice(0, 300)]
    );
  } catch {
    // Best-effort outside rolled-back transactions
  }
}

function testError(code, message, recoveryGuidance) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = 403;
  err.details = { recoveryGuidance };
  return err;
}

async function testConnection(db, ownerId, tokenOrOptions, env = process.env) {
  const opts = typeof tokenOrOptions === 'string'
    ? { token: tokenOrOptions }
    : (tokenOrOptions && typeof tokenOrOptions === 'object' ? tokenOrOptions : {});
  const explicitToken = typeof opts.token === 'string' && opts.token.trim() ? opts.token.trim() : null;
  const testMode = 'cwp_gateway_read';

  if (env.AI_READ_GATEWAY_ENABLED !== 'true') {
    const msg = 'AI read gateway is not enabled in server configuration.';
    await persistTestOutcome(db, { status: 'failed', mode: testMode, message: msg });
    throw testError('GATEWAY_NOT_CONFIGURED', msg, 'Enable AI_READ_GATEWAY_ENABLED=true on the server and retest.');
  }

  if (explicitToken) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(explicitToken)) {
      const msg = 'Provided bearer token format is invalid.';
      await persistTestOutcome(db, { status: 'failed', mode: testMode, message: msg });
      throw testError('INVALID_TOKEN_FORMAT', msg, 'Authorize a fresh ChatGPT OAuth connection or generate a new temporary token.');
    }
    const hash = createHash('sha256').update(explicitToken).digest('hex');
    const r = await db.query(
      `SELECT t.business_unit_id, b.name AS unit_name, s.locked
       FROM public.ai_agent_read_tokens t
       JOIN public.ai_owner_security_policy s ON s.singleton = TRUE
       JOIN public.ai_agent_connections a ON a.id = t.agent_id
       JOIN public.admin_users u ON u.id = t.owner_id
       JOIN public.business_units b ON b.id = t.business_unit_id
       WHERE t.token_hash = $1 AND t.owner_id = $2 AND t.independently_authorized
         AND t.security_epoch = s.security_epoch AND t.revoked_at IS NULL
         AND t.expires_at > clock_timestamp()
         AND a.provider_code = 'openai_chatgpt' AND a.status = 'active'
         AND a.read_enabled AND a.verified_owner_auth
         AND u.is_active AND u.role = 'superadmin'`,
      [hash, ownerId]
    );
    if (r.rows.length !== 1) {
      const msg = 'Token is expired, revoked, or invalidated by a security epoch change.';
      await persistTestOutcome(db, { status: 'failed', mode: testMode, message: msg });
      throw testError('CONNECTION_UNAUTHORIZED', msg, 'Reconnect ChatGPT via OAuth or issue a fresh developer token.');
    }
    if (r.rows[0].locked !== false) {
      const msg = 'Emergency lockdown is active. Restore security before testing.';
      await persistTestOutcome(db, { status: 'failed', mode: testMode, businessUnitId: r.rows[0].business_unit_id, message: msg });
      throw testError('EMERGENCY_LOCKED', msg, 'Restore protected execution in Owner Security using your passkey, then reconnect.');
    }
    try {
      const result = await require('./aiReadGateway').executeRead(db, { token: explicitToken, requestId: randomUUID(), capability: 'crm.records.count' }, env);
      const msg = `CWP scoped gateway test passed (${result.recordCount} CRM records in ${r.rows[0].unit_name}).`;
      await persistTestOutcome(db, { status: 'passed', mode: testMode, businessUnitId: r.rows[0].business_unit_id, message: msg });
      return {
        success: true,
        testMode,
        checkedAt: new Date().toISOString(),
        operationId: result.operationId,
        recordCount: result.recordCount,
        businessUnitId: r.rows[0].business_unit_id,
        businessUnitName: r.rows[0].unit_name,
        message: msg
      };
    } catch (err) {
      const msg = err?.message || 'Scoped read capability crm.records.count failed.';
      await persistTestOutcome(db, { status: 'failed', mode: testMode, businessUnitId: r.rows[0].business_unit_id, message: msg });
      throw testError('SCOPED_READ_FAILED', msg, 'Verify crm.records.count is available and included in ChatGPT scopes.');
    }
  }

  // Post-refresh / OAuth server-side connection test using active PostgreSQL authorization (never reads/returns raw token to UI)
  const policyRes = await db.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  const policy = policyRes.rows[0];
  if (!policy || policy.locked !== false) {
    const msg = 'Emergency lockdown is active; all AI gateway access is blocked.';
    await persistTestOutcome(db, { status: 'failed', mode: testMode, message: msg });
    throw testError('EMERGENCY_LOCKED', msg, 'Restore protected execution in Owner Security using your passkey, then authorize ChatGPT.');
  }

  const activeRes = await db.query(
    `SELECT a.id AS agent_id, a.status, a.read_enabled, a.verified_owner_auth, CASE WHEN g.id IS NOT NULL THEN (SELECT COALESCE(jsonb_agg(scope.key),'[]'::jsonb) FROM jsonb_array_elements_text(g.scopes) AS scope(key) WHERE a.permission_scopes ? scope.key) ELSE a.permission_scopes END AS permission_scopes, a.last_used_at,
            g.id AS oauth_grant_id, g.business_unit_id AS oauth_unit_id, gb.name AS oauth_unit_name, g.created_at AS oauth_created_at,
            t.business_unit_id AS token_unit_id, tb.name AS token_unit_name
     FROM public.ai_agent_connections a
     LEFT JOIN LATERAL (
       SELECT g1.id, g1.business_unit_id, g1.created_at, g1.scopes
       FROM public.ai_oauth_grants g1
       WHERE g1.agent_id = a.id AND g1.owner_id = $1 AND g1.security_epoch = $2
         AND g1.revoked_at IS NULL AND g1.expires_at > clock_timestamp() AND EXISTS(SELECT 1 FROM public.ai_oauth_clients oc WHERE oc.client_id=g1.client_id AND oc.revoked_at IS NULL)
       ORDER BY g1.created_at DESC LIMIT 1
     ) g ON TRUE
     LEFT JOIN public.business_units gb ON gb.id = g.business_unit_id
     LEFT JOIN LATERAL (
       SELECT t1.business_unit_id
       FROM public.ai_agent_read_tokens t1
       WHERE t1.agent_id = a.id AND t1.owner_id = $1 AND t1.independently_authorized
         AND t1.security_epoch = $2 AND t1.auth_mode='temporary_bearer' AND t1.oauth_grant_id IS NULL AND t1.revoked_at IS NULL AND t1.expires_at > clock_timestamp()
       ORDER BY t1.created_at DESC LIMIT 1
     ) t ON TRUE
     LEFT JOIN public.business_units tb ON tb.id = t.business_unit_id
     WHERE a.provider_code = 'openai_chatgpt'`,
    [ownerId, policy.security_epoch]
  );
  const conn = activeRes.rows[0];
  if (!conn || conn.status !== 'active' || !conn.read_enabled || !conn.verified_owner_auth) {
    const msg = conn?.status === 'revoked'
      ? 'ChatGPT connection was revoked by the owner.'
      : 'ChatGPT connection is not currently authorized.';
    await persistTestOutcome(db, { status: 'failed', mode: testMode, message: msg });
    throw testError('CONNECTION_NOT_AUTHORIZED', msg, 'Connect ChatGPT via OAuth 2.1 or authorize a scoped token.');
  }

  const unitId = conn.oauth_unit_id || conn.token_unit_id;
  const unitName = conn.oauth_unit_name || conn.token_unit_name;
  const connectionMode = conn.oauth_grant_id ? 'oauth_2_1' : (conn.token_unit_id ? 'temporary_bearer' : null);

  if (!unitId || !connectionMode) {
    const msg = 'Previous authorization expired or was invalidated by a security change.';
    await persistTestOutcome(db, { status: 'failed', mode: testMode, message: msg });
    throw testError('AUTHORIZATION_EXPIRED', msg, 'Reconnect ChatGPT to obtain a fresh active grant or temporary token.');
  }

  const scopes = Array.isArray(conn.permission_scopes) ? conn.permission_scopes : [];
  if (!scopes.includes('crm.records.count')) {
    const msg = 'Base capability crm.records.count is not granted on this connection.';
    await persistTestOutcome(db, { status: 'failed', mode: testMode, businessUnitId: unitId, message: msg });
    throw testError('SCOPE_MISSING', msg, 'Manage permissions and ensure crm.records.count is selected.');
  }

  try {
    const readResult = await db.withTransaction(async (c) => {
      const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
      if (p.rows.length !== 1 || p.rows[0].locked !== false || String(p.rows[0].security_epoch) !== String(policy.security_epoch)) {
        throw new Error('Security state changed during test');
      }
      const cap = await c.query("SELECT capability_key FROM public.ai_capabilities WHERE capability_key='crm.records.count' AND lifecycle='available' AND execution_enabled=TRUE");
      if (cap.rows.length !== 1) {
        throw new Error('Capability crm.records.count is not available in ai_capabilities');
      }
      const op = await c.query(
        "INSERT INTO public.ai_operation_requests(agent_id, external_request_id, business_unit_id, actor_admin_id, capability_key, business_summary, risk_level, status) VALUES($1,$2,$3,$4,'crm.records.count','CWP gateway test: Read CRM customer and lead records','low','running') RETURNING id",
        [conn.agent_id, randomUUID(), unitId, ownerId]
      );
      const opId = op.rows[0].id;
      const countRes = await c.query(DEFINITIONS['crm.records.count'].query, [unitId]);
      await c.query(
        "INSERT INTO public.ai_operation_events(operation_id, event_kind, business_description) VALUES($1,'read_completed','CWP scoped gateway test completed; no business records modified')",
        [opId]
      );
      await c.query("UPDATE public.ai_operation_requests SET status='completed', finished_at=clock_timestamp() WHERE id=$1", [opId]);
      return { operationId: opId, recordCount: countRes.rows[0].record_count };
    });

    const externalConnectionEstablished = Boolean(
      conn.oauth_grant_id &&
      conn.last_used_at &&
      conn.oauth_created_at &&
      new Date(conn.oauth_created_at).getTime() <= new Date(conn.last_used_at).getTime()
    );
    const msg = `CWP gateway business-read test passed (${readResult.recordCount} CRM records in ${unitName}).`;
    await persistTestOutcome(db, { status: 'passed', mode: testMode, businessUnitId: unitId, message: msg });

    return {
      success: true,
      testMode,
      connectionMode,
      checkedAt: new Date().toISOString(),
      operationId: readResult.operationId,
      recordCount: readResult.recordCount,
      businessUnitId: unitId,
      businessUnitName: unitName,
      externalConnectionEstablished,
      message: msg,
      distinctionNote: externalConnectionEstablished
        ? 'Verified both CWP scoped gateway read and live external ChatGPT MCP traffic.'
        : 'CWP scoped gateway read verified. External ChatGPT MCP traffic will be confirmed once ChatGPT executes a request against CWP.'
    };
  } catch (err) {
    const msg = err?.message || 'CWP gateway business-read test failed.';
    await persistTestOutcome(db, { status: 'failed', mode: testMode, businessUnitId: unitId, message: msg });
    throw testError('CONNECTION_TEST_FAILED', msg, 'Check capability status and reconnect ChatGPT if needed.');
  }
}

module.exports = { readiness, testConnection };
