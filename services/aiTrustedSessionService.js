'use strict';

/**
 * Trusted Session Service (P1 + Security Closure Task 3)
 *
 * Security contract:
 * - Requires an active, non-revoked, non-expired, epoch-matching OAuth grant & active OAuth client.
 * - Never activates with a NULL/absent/revoked/expired/mismatched grant (INNER JOIN only).
 * - Never trusts client-supplied session IDs at execution time.
 * - Uses a single clock_timestamp() CTE for exact TTL precision (expires_at = activated_at + 10 min).
 * - Logout semantics: Because activation requires a fresh independent WebAuthn passkey assertion
 *   bound to a specific OAuth MCP grant (not merely the browser session), ordinary Admin Portal
 *   logout does NOT revoke an already-authorized 10-min/5-op window. The owner can terminate it
 *   immediately via "End Trusted Session", revoking the OAuth grant/client/agent/credential, or
 *   activating Emergency Lockdown.
 */

const { createHash } = require('node:crypto');
const { newChallenge, challengeHash, actionDigest } = require('./aiApprovalPolicy');
const { authenticationOptions, verifyOwnerAssertion } = require('./aiPasskeyVerifier');
const {
  eligible,
  resolveDelegationProfile,
  ALLOWED_CAPABILITIES,
  ALLOWED_DELEGATED_ACTIONS,
  MAX_BATCH_SIZE,
  STATUS_CODES,
  MCP_STATUS_CODES,
} = require('./aiTrustedSessionPolicy');
const { POLICY_VERSION } = require('./aiRiskClassifier');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(message, code = 'AI_TRUSTED_SESSION_DENIED', statusCode = 403) {
  throw Object.assign(new Error(message), { code, statusCode });
}

function isEnabled(env = process.env) {
  return env.AI_TRUSTED_SESSIONS_ENABLED === 'true';
}

function ownerIdentity(auth) {
  if (!auth?.token || !UUID.test(auth.actor?.adminId || '')) {
    fail('Authenticated owner session required', 'OWNER_SESSION_REQUIRED', 401);
  }
  return {
    ownerId: auth.actor.adminId,
    sessionHash: createHash('sha256').update(auth.token).digest('hex'),
  };
}

function buildActivationAction({ ownerId, agentId, businessUnitId, oauthGrantId, profile = null }) {
  const resolvedProfile = profile || resolveDelegationProfile();
  if (!UUID.test(ownerId || '') || !UUID.test(agentId || '') || !UUID.test(businessUnitId || '')) {
    fail('Valid owner, agent, and business unit are required', 'INVALID_TRUSTED_SESSION_SCOPE', 400);
  }
  if (oauthGrantId !== null && oauthGrantId !== undefined && !UUID.test(oauthGrantId)) {
    fail('Invalid OAuth grant identifier', 'INVALID_TRUSTED_SESSION_SCOPE', 400);
  }
  return {
    kind: 'trusted_session_activate',
    profile: resolvedProfile.id,
    ownerId,
    agentId,
    businessUnitId,
    oauthGrantId: oauthGrantId || null,
    allowedScopes: [...ALLOWED_CAPABILITIES],
    ttlMinutes: resolvedProfile.ttlMinutes,
    maxOperations: resolvedProfile.maxOperations,
    maxBatchSize: resolvedProfile.maxBatchSize,
    policyVersion: POLICY_VERSION,
  };
}

/**
 * STRICT OAuth grant requirement: INNER JOIN ai_oauth_grants AND ai_oauth_clients.
 * Never returns a connection row without a live, valid, non-revoked OAuth grant!
 * Never falls back to NULL if oauthGrantId was requested and does not match.
 */
async function resolveActiveConnection(c, ownerId, agentId, businessUnitId, requestedGrantId, securityEpoch) {
  const res = await c.query(
    `SELECT a.id AS agent_id, a.display_name, a.provider_code, a.status, a.read_enabled, a.verified_owner_auth,
            b.name AS unit_name,
            g.id AS active_grant_id,
            g.client_id AS oauth_client_id
     FROM public.ai_agent_connections a
     JOIN public.business_units b ON b.id = $3 AND b.is_active = TRUE
     JOIN public.ai_oauth_grants g
       ON g.agent_id = a.id
      AND g.owner_id = $1
      AND g.business_unit_id = $3
      AND g.security_epoch = $4
      AND g.revoked_at IS NULL
      AND g.expires_at > clock_timestamp()
      AND ($5::uuid IS NULL OR g.id = $5)
     JOIN public.ai_oauth_clients oc
       ON oc.client_id = g.client_id
      AND oc.revoked_at IS NULL
     WHERE a.id = $2
       AND a.status = 'active'
       AND a.read_enabled = TRUE
       AND a.verified_owner_auth = TRUE
     ORDER BY g.created_at DESC
     LIMIT 1
     FOR UPDATE OF a, g`,
    [ownerId, agentId, businessUnitId, securityEpoch, requestedGrantId || null]
  );
  if (res.rows.length !== 1 || !res.rows[0].active_grant_id) {
    fail(
      'An active, non-revoked OAuth 2.1 grant is required for trusted-session activation. Temporary bearer tokens cannot activate trusted sessions.',
      'OAUTH_GRANT_REQUIRED',
      403
    );
  }
  return res.rows[0];
}

async function beginActivation(db, auth, body = {}, env = process.env, deps = {}) {
  if (!isEnabled(env)) {
    fail('Trusted sessions are currently disabled by server policy.', STATUS_CODES.DISABLED, 403);
  }
  if (body.confirm !== true) {
    fail('Explicit activation confirmation is required', 'CONFIRMATION_REQUIRED', 400);
  }
  const who = ownerIdentity(auth);
  if (env.AI_CONNECTION_OWNER_ID && who.ownerId !== env.AI_CONNECTION_OWNER_ID) {
    fail('Only the configured business owner may activate a trusted session', 'OWNER_MISMATCH', 403);
  }
  const unitId = body.businessUnitId || env.AI_CONNECTION_UNIT_ID;
  if (env.AI_CONNECTION_UNIT_ID && String(unitId) !== String(env.AI_CONNECTION_UNIT_ID)) {
    fail('Business unit is outside configured AI scope', 'CROSS_SCOPE_DENIED', 403);
  }
  const profile = resolveDelegationProfile(env);
  const action = buildActivationAction({
    ownerId: who.ownerId,
    agentId: body.agentId,
    businessUnitId: unitId,
    oauthGrantId: body.oauthGrantId || null,
    profile,
  });

  return db.withTransaction(async (c) => {
    const shieldRes = await c.query(
      `SELECT lockdown_active FROM public.platform_security_state WHERE singleton = TRUE LIMIT 1`
    ).catch((err) => (err && err.code === '42P01' ? { rows: [] } : Promise.reject(err)));
    if (shieldRes.rows.length > 0 && shieldRes.rows[0].lockdown_active === true) {
      fail('Platform is in emergency security lockdown; cannot start a trusted session', 'PLATFORM_LOCKDOWN_ACTIVE', 423);
    }
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) {
      fail('Emergency lockdown is active; cannot start a trusted session', 'AI_GATEWAY_LOCKED', 403);
    }
    const owner = await c.query(
      "SELECT id FROM public.admin_users WHERE id = $1 AND is_active = TRUE AND role = 'superadmin' FOR UPDATE",
      [who.ownerId]
    );
    if (owner.rows.length !== 1) fail('Active superadmin owner required', 'OWNER_UNAVAILABLE', 403);

    const conn = await resolveActiveConnection(c, who.ownerId, action.agentId, action.businessUnitId, action.oauthGrantId, p.rows[0].security_epoch);
    const keys = await c.query('SELECT credential_id FROM public.ai_owner_credentials WHERE owner_id = $1 AND revoked_at IS NULL', [who.ownerId]);
    if (keys.rows.length === 0) fail('An active owner passkey is required to activate a trusted session', 'NO_ACTIVE_PASSKEY', 403);

    // ALWAYS bind challenge to the resolved non-null OAuth grant ID
    const boundAction = { ...action, oauthGrantId: conn.active_grant_id };
    const challenge = newChallenge();
    const options = await (deps.authenticationOptions || authenticationOptions)({
      origin: env.AI_OWNER_ORIGIN,
      credentialIds: keys.rows.map((k) => k.credential_id),
      challenge: challenge.challenge,
    });

    await c.query(
      `INSERT INTO public.ai_owner_setup_challenges(challenge_hash, owner_id, session_hash, action_payload, action_digest, security_epoch, expires_at)
       VALUES($1, $2, $3, $4::jsonb, $5, $6, clock_timestamp() + interval '2 minutes')`,
      [challenge.hash, who.ownerId, who.sessionHash, JSON.stringify(boundAction), actionDigest(boundAction), p.rows[0].security_epoch]
    );

    return {
      challenge: challenge.challenge,
      options,
      scope: {
        profile: profile.id,
        profileLabel: profile.label,
        agentId: boundAction.agentId,
        agentName: conn.display_name,
        businessUnitId: boundAction.businessUnitId,
        businessUnitName: conn.unit_name,
        oauthGrantId: boundAction.oauthGrantId,
        allowedScopes: boundAction.allowedScopes,
        allowedActionCategories: ALLOWED_DELEGATED_ACTIONS,
        ttlMinutes: profile.ttlMinutes,
        ttlSeconds: profile.ttlSeconds,
        maxOperations: profile.maxOperations,
        maxBatchSize: profile.maxBatchSize,
      },
    };
  });
}

async function finishActivation(db, auth, body = {}, env = process.env, deps = {}) {
  if (!isEnabled(env)) {
    fail('Trusted sessions are currently disabled by server policy.', STATUS_CODES.DISABLED, 403);
  }
  if (body.confirm !== true) {
    fail('Explicit activation confirmation is required', 'CONFIRMATION_REQUIRED', 400);
  }
  const who = ownerIdentity(auth);
  if (env.AI_CONNECTION_OWNER_ID && who.ownerId !== env.AI_CONNECTION_OWNER_ID) {
    fail('Only the configured business owner may activate a trusted session', 'OWNER_MISMATCH', 403);
  }
  const unitId = body.businessUnitId || env.AI_CONNECTION_UNIT_ID;
  if (env.AI_CONNECTION_UNIT_ID && String(unitId) !== String(env.AI_CONNECTION_UNIT_ID)) {
    fail('Business unit is outside configured AI scope', 'CROSS_SCOPE_DENIED', 403);
  }
  if (!UUID.test(body.oauthGrantId || '')) {
    fail('OAuth grant identifier from activation start is required', 'OAUTH_GRANT_REQUIRED', 400);
  }
  const profile = resolveDelegationProfile(env);
  const action = buildActivationAction({
    ownerId: who.ownerId,
    agentId: body.agentId,
    businessUnitId: unitId,
    oauthGrantId: body.oauthGrantId,
    profile,
  });

  return db.withTransaction(async (c) => {
    const shieldRes = await c.query(
      `SELECT lockdown_active FROM public.platform_security_state WHERE singleton = TRUE LIMIT 1`
    ).catch((err) => (err && err.code === '42P01' ? { rows: [] } : Promise.reject(err)));
    if (shieldRes.rows.length > 0 && shieldRes.rows[0].lockdown_active === true) {
      fail('Platform is in emergency security lockdown; cannot activate a trusted session', 'PLATFORM_LOCKDOWN_ACTIVE', 423);
    }
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) {
      fail('Emergency lockdown is active; cannot activate a trusted session', 'AI_GATEWAY_LOCKED', 403);
    }
    const owner = await c.query(
      "SELECT id FROM public.admin_users WHERE id = $1 AND is_active = TRUE AND role = 'superadmin' FOR UPDATE",
      [who.ownerId]
    );
    if (owner.rows.length !== 1) fail('Active superadmin owner required', 'OWNER_UNAVAILABLE', 403);

    const conn = await resolveActiveConnection(c, who.ownerId, action.agentId, action.businessUnitId, action.oauthGrantId, p.rows[0].security_epoch);
    const boundAction = { ...action, oauthGrantId: conn.active_grant_id };

    const ch = await c.query(
      `UPDATE public.ai_owner_setup_challenges
       SET consumed_at = clock_timestamp()
       WHERE challenge_hash = $1 AND owner_id = $2 AND session_hash = $3
         AND action_digest = $4 AND security_epoch = $5
         AND consumed_at IS NULL AND expires_at > clock_timestamp()
       RETURNING challenge_hash`,
      [challengeHash(body.challenge), who.ownerId, who.sessionHash, actionDigest(boundAction), p.rows[0].security_epoch]
    );
    if (ch.rows.length !== 1) {
      fail('Trusted session activation challenge is invalid or expired', 'CHALLENGE_INVALID', 403);
    }

    const k = await c.query(
      'SELECT credential_id, public_key, signature_counter, revoked_at FROM public.ai_owner_credentials WHERE credential_id = $1 AND owner_id = $2 AND revoked_at IS NULL FOR UPDATE',
      [body.response?.id, who.ownerId]
    );
    const verified = await (deps.verifyOwnerAssertion || verifyOwnerAssertion)({
      origin: env.AI_OWNER_ORIGIN,
      response: body.response,
      challenge: body.challenge,
      storedChallengeHash: ch.rows[0].challenge_hash,
      credential: k.rows[0],
    });
    await c.query('UPDATE public.ai_owner_credentials SET signature_counter = $1 WHERE credential_id = $2', [
      verified.newCounter,
      body.response.id,
    ]);

    // Revoke any previous active trusted sessions for this owner & agent (no rollover/stacking)
    await c.query(
      `UPDATE public.ai_trusted_sessions
       SET revoked_at = clock_timestamp(), revoked_reason = 'superseded_by_new_session'
       WHERE owner_id = $1 AND agent_id = $2 AND revoked_at IS NULL`,
      [who.ownerId, boundAction.agentId]
    );

    // Single clock_timestamp() CTE guarantees exact profile TTL interval with ZERO precision drift
    const inserted = await c.query(
      `WITH ts AS (SELECT clock_timestamp() AS now_ts)
       INSERT INTO public.ai_trusted_sessions(
         owner_id, agent_id, oauth_grant_id, business_unit_id, credential_id,
         activation_challenge_hash, activation_session_hash, security_epoch, policy_version,
         profile, allowed_scopes, activated_at, expires_at, max_operations, consumed_operations
       )
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9,
              $12, $10::jsonb, ts.now_ts, ts.now_ts + make_interval(mins => $13), $11, 0
       FROM ts
       RETURNING id, profile, activated_at, expires_at, max_operations, consumed_operations, allowed_scopes, security_epoch, oauth_grant_id`,
      [
        who.ownerId,
        boundAction.agentId,
        boundAction.oauthGrantId,
        boundAction.businessUnitId,
        body.response.id,
        ch.rows[0].challenge_hash,
        who.sessionHash,
        p.rows[0].security_epoch,
        POLICY_VERSION,
        JSON.stringify(boundAction.allowedScopes),
        profile.maxOperations,
        profile.id,
        profile.ttlMinutes,
      ]
    );

    const session = inserted.rows[0];
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'trusted_session_activated', $2)`,
      [
        who.ownerId,
        `${profile.label} AI delegation activated for ${conn.display_name} (${conn.unit_name}) — max ${profile.maxOperations} low-risk operations / ${profile.ttlMinutes} minutes`,
      ]
    );

    return {
      sessionId: session.id,
      profile: session.profile,
      profileLabel: profile.label,
      agentId: boundAction.agentId,
      agentName: conn.display_name,
      businessUnitId: boundAction.businessUnitId,
      businessUnitName: conn.unit_name,
      oauthGrantId: session.oauth_grant_id,
      activatedAt: session.activated_at,
      expiresAt: session.expires_at,
      maxOperations: session.max_operations,
      consumedOperations: session.consumed_operations,
      remainingOperations: session.max_operations - session.consumed_operations,
      maxBatchSize: MAX_BATCH_SIZE,
      allowedScopes: session.allowed_scopes,
      allowedActionCategories: ALLOWED_DELEGATED_ACTIONS,
      ttlMinutes: profile.ttlMinutes,
      ttlSeconds: profile.ttlSeconds,
      status: 'active',
    };
  });
}

async function getStatus(db, ownerId, env = process.env) {
  if (!UUID.test(ownerId || '')) fail('Valid owner required', 'OWNER_REQUIRED', 400);
  const policyRes = await db.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  const policy = policyRes.rows[0] || { locked: true, security_epoch: 0 };

  // Strictly validate FULL current authorization chain (grant, OAuth client, agent, credential, owner, epoch)
  const activeRes = await db.query(
    `SELECT s.id, s.profile, s.agent_id, s.oauth_grant_id, s.business_unit_id, s.allowed_scopes,
            s.activated_at, s.expires_at, s.max_operations, s.consumed_operations,
            s.security_epoch, s.policy_version, s.revoked_at, s.revoked_reason,
            GREATEST(0, EXTRACT(EPOCH FROM (s.expires_at - clock_timestamp()))::int) AS remaining_seconds,
            a.display_name AS agent_name, a.provider_code,
            b.name AS business_unit_name
     FROM public.ai_trusted_sessions s
     JOIN public.ai_agent_connections a ON a.id = s.agent_id
     JOIN public.business_units b ON b.id = s.business_unit_id AND b.is_active = TRUE
     JOIN public.ai_owner_credentials k ON k.credential_id = s.credential_id
     JOIN public.admin_users u ON u.id = s.owner_id
     JOIN public.ai_oauth_grants g ON g.id = s.oauth_grant_id
     JOIN public.ai_oauth_clients oc ON oc.client_id = g.client_id
     WHERE s.owner_id = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > clock_timestamp()
       AND s.security_epoch = $2
       AND k.revoked_at IS NULL
       AND u.is_active = TRUE AND u.role = 'superadmin'
       AND a.status = 'active' AND a.read_enabled = TRUE AND a.verified_owner_auth = TRUE
       AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp() AND g.security_epoch = $2
       AND g.owner_id = s.owner_id AND g.agent_id = s.agent_id AND g.business_unit_id = s.business_unit_id
       AND oc.revoked_at IS NULL
     ORDER BY s.activated_at DESC
     LIMIT 1`,
    [ownerId, policy.security_epoch]
  );

  let active = null;
  let recentUsage = [];
  if (isEnabled(env) && activeRes.rows[0] && policy.locked === false) {
    const s = activeRes.rows[0];
    const remainingOps = Math.max(0, s.max_operations - s.consumed_operations);
    active = {
      sessionId: s.id,
      profile: s.profile || 'strict',
      profileLabel: (s.profile || 'strict') === 'balanced' ? 'Balanced' : 'Strict',
      agentId: s.agent_id,
      agentName: s.agent_name,
      providerCode: s.provider_code,
      businessUnitId: s.business_unit_id,
      businessUnitName: s.business_unit_name,
      oauthGrantId: s.oauth_grant_id,
      allowedScopes: s.allowed_scopes,
      activatedAt: s.activated_at,
      expiresAt: s.expires_at,
      remainingSeconds: s.remaining_seconds,
      maxOperations: s.max_operations,
      consumedOperations: s.consumed_operations,
      remainingOperations: remainingOps,
      status: remainingOps === 0 ? 'limit_reached' : 'active',
    };

    const usageRes = await db.query(
      `SELECT u.operation_id, u.capability_key, u.sequence_number, u.consumed_at,
              o.business_summary
       FROM public.ai_trusted_session_usage u
       JOIN public.ai_operation_requests o ON o.id = u.operation_id
       WHERE u.trusted_session_id = $1
       ORDER BY u.sequence_number DESC
       LIMIT 10`,
      [s.id]
    );
    recentUsage = usageRes.rows;
  }

  const configuredProfile = resolveDelegationProfile(env);
  return {
    enabled: isEnabled(env),
    locked: policy.locked !== false,
    profile: configuredProfile.id,
    profileLabel: configuredProfile.label,
    ttlMinutes: configuredProfile.ttlMinutes,
    ttlSeconds: configuredProfile.ttlSeconds,
    maxOperations: configuredProfile.maxOperations,
    maxBatchSize: configuredProfile.maxBatchSize,
    allowedScopes: [...ALLOWED_CAPABILITIES],
    allowedActionCategories: ALLOWED_DELEGATED_ACTIONS,
    activeSession: active,
    recentUsage,
  };
}

async function revokeSession(db, ownerId, sessionId, reason = 'owner_revoked') {
  if (!UUID.test(ownerId || '') || !UUID.test(sessionId || '')) {
    fail('Invalid owner or session ID', 'INVALID_ID', 400);
  }
  return db.withTransaction(async (c) => {
    const r = await c.query(
      `UPDATE public.ai_trusted_sessions
       SET revoked_at = clock_timestamp(), revoked_reason = $3
       WHERE id = $1 AND owner_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [sessionId, ownerId, String(reason || 'owner_revoked').slice(0, 160)]
    );
    if (r.rows.length !== 1) fail('Trusted session not found or already ended', 'SESSION_NOT_FOUND', 404);
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'trusted_session_revoked', $2)`,
      [ownerId, `Owner ended trusted session (${String(reason || 'owner_revoked').slice(0, 80)})`]
    );
    return { revoked: true, sessionId };
  });
}

async function revokeAllForOwner(db, ownerId, reason = 'owner_revoked_all') {
  if (!UUID.test(ownerId || '')) fail('Invalid owner ID', 'INVALID_ID', 400);
  const r = await db.query(
    `UPDATE public.ai_trusted_sessions
     SET revoked_at = clock_timestamp(), revoked_reason = $2
     WHERE owner_id = $1 AND revoked_at IS NULL`,
    [ownerId, String(reason || 'owner_revoked_all').slice(0, 160)]
  );
  return { revokedCount: r.rowCount || 0 };
}

/**
 * Atomic transaction primitive used during MCP mutation execution.
 * FAIL-CLOSED:
 * - Requires non-null valid oauthGrantId matching the exact trusted session oauth_grant_id.
 * - Temporary bearer connections (oauthGrantId == null) NEVER inherit trusted-session privileges.
 * - Revalidates current OAuth grant status, OAuth client status, agent status/scopes, credential,
 *   owner active/superadmin, policy unlocked/epoch, and policy_version inside the same transaction.
 */
async function tryConsumeInTransaction(client, {
  ownerId,
  agentId,
  businessUnitId,
  oauthGrantId = null,
  operationId,
  capability,
  action,
  digest,
  securityEpoch,
}, env = process.env) {
  if (!isEnabled(env)) {
    return { consumed: false, statusCode: STATUS_CODES.APPROVAL_REQUIRED, reason: 'Trusted sessions are disabled.' };
  }
  if (!eligible(action)) {
    return {
      consumed: false,
      statusCode: STATUS_CODES.ACTION_NOT_PERMITTED,
      mcpStatus: MCP_STATUS_CODES.APPROVAL_REQUIRED,
      reason: 'Action is outside the Balanced AI delegation allowlist (append-only notes, minor display-name spelling fixes, and approved routine lead updates only).',
    };
  }
  // Check platform-wide emergency lockdown (Security Shield v1.0)
  const shieldRes = await client.query(
    `SELECT lockdown_active FROM public.platform_security_state WHERE singleton = TRUE LIMIT 1`
  ).catch((err) => (err && err.code === '42P01' ? { rows: [] } : Promise.reject(err)));
  if (shieldRes.rows.length > 0 && shieldRes.rows[0].lockdown_active === true) {
    return {
      consumed: false,
      statusCode: STATUS_CODES.REVOKED,
      mcpStatus: MCP_STATUS_CODES.AUTHORIZATION_REVOKED,
      reason: 'Platform is in emergency security lockdown; delegated AI execution is suspended.',
    };
  }

  // Idempotent retry check: if this logical operation already consumed a quota slot,
  // do NOT consume an additional slot or duplicate the mutation.
  if (operationId && UUID.test(operationId)) {
    const existingUsage = await client.query(
      `SELECT u.trusted_session_id, u.sequence_number, u.action_digest,
              s.max_operations, s.consumed_operations, s.expires_at
       FROM public.ai_trusted_session_usage u
       JOIN public.ai_trusted_sessions s ON s.id = u.trusted_session_id
       WHERE u.operation_id = $1`,
      [operationId]
    );
    if (existingUsage.rows[0]) {
      const eu = existingUsage.rows[0];
      if (digest && String(eu.action_digest) !== String(digest)) {
        return {
          consumed: false,
          statusCode: STATUS_CODES.ACTION_NOT_PERMITTED,
          mcpStatus: MCP_STATUS_CODES.REJECTED,
          reason: 'Operation ID already used for a different action digest.',
        };
      }
      return {
        consumed: true,
        idempotentReplay: true,
        sessionId: eu.trusted_session_id,
        sequenceNumber: eu.sequence_number,
        maxOperations: eu.max_operations,
        remainingOperations: Math.max(0, eu.max_operations - eu.consumed_operations),
        expiresAt: eu.expires_at,
        mcpStatus: MCP_STATUS_CODES.COMPLETED,
      };
    }
  }

  // Temporary bearer tokens or missing grant IDs MUST NOT use trusted sessions
  if (!oauthGrantId || !UUID.test(oauthGrantId)) {
    return {
      consumed: false,
      statusCode: STATUS_CODES.REVOKED,
      reason: 'Valid OAuth grant binding is required for trusted-session execution.',
    };
  }

  const findRes = await client.query(
    `SELECT s.id, s.oauth_grant_id, s.security_epoch, s.policy_version, s.allowed_scopes,
            s.expires_at, s.max_operations, s.consumed_operations,
            s.revoked_at,
            (s.expires_at <= clock_timestamp()) AS is_expired,
            k.revoked_at AS credential_revoked_at,
            g.revoked_at AS grant_revoked_at,
            (g.expires_at <= clock_timestamp()) AS grant_expired,
            g.security_epoch AS grant_epoch,
            oc.revoked_at AS client_revoked_at,
            a.status AS agent_status,
            a.verified_owner_auth AS agent_verified,
            a.permission_scopes AS agent_scopes,
            u.is_active AS owner_active,
            u.role AS owner_role
     FROM public.ai_trusted_sessions s
     JOIN public.ai_owner_credentials k ON k.credential_id = s.credential_id
     JOIN public.ai_agent_connections a ON a.id = s.agent_id
     JOIN public.admin_users u ON u.id = s.owner_id
     LEFT JOIN public.ai_oauth_grants g ON g.id = s.oauth_grant_id
     LEFT JOIN public.ai_oauth_clients oc ON oc.client_id = g.client_id
     WHERE s.owner_id = $1
       AND s.agent_id = $2
       AND s.business_unit_id = $3
     ORDER BY s.activated_at DESC
     LIMIT 1
     FOR UPDATE OF s`,
    [ownerId, agentId, businessUnitId]
  );

  const s = findRes.rows[0];
  if (!s) {
    return { consumed: false, statusCode: STATUS_CODES.APPROVAL_REQUIRED, reason: 'No active trusted session.' };
  }
  // Exact non-null grant equality
  if (!s.oauth_grant_id || String(s.oauth_grant_id) !== String(oauthGrantId)) {
    return { consumed: false, statusCode: STATUS_CODES.REVOKED, reason: 'Trusted session is bound to a different or absent OAuth grant.' };
  }
  if (
    s.revoked_at !== null ||
    s.credential_revoked_at !== null ||
    s.grant_revoked_at !== null ||
    s.grant_expired !== false ||
    s.client_revoked_at !== null ||
    String(s.security_epoch) !== String(securityEpoch) ||
    String(s.grant_epoch) !== String(securityEpoch) ||
    s.policy_version !== POLICY_VERSION ||
    s.agent_status !== 'active' ||
    s.agent_verified !== true ||
    !s.owner_active ||
    s.owner_role !== 'superadmin'
  ) {
    return { consumed: false, statusCode: STATUS_CODES.REVOKED, reason: 'Trusted session or bound authorization has been revoked or invalidated.' };
  }
  if (s.is_expired) {
    return { consumed: false, statusCode: STATUS_CODES.EXPIRED, mcpStatus: MCP_STATUS_CODES.DELEGATION_EXPIRED, reason: 'Balanced AI delegation has expired.' };
  }
  const allowed = Array.isArray(s.allowed_scopes) ? s.allowed_scopes : [];
  const agentScopes = Array.isArray(s.agent_scopes) ? s.agent_scopes : [];
  if (!allowed.includes(capability) || !agentScopes.includes(capability)) {
    return { consumed: false, statusCode: STATUS_CODES.ACTION_NOT_PERMITTED, mcpStatus: MCP_STATUS_CODES.APPROVAL_REQUIRED, reason: 'Capability not permitted in this delegation.' };
  }
  if (Number(s.consumed_operations) >= Number(s.max_operations)) {
    return { consumed: false, statusCode: STATUS_CODES.LIMIT_REACHED, mcpStatus: MCP_STATUS_CODES.DELEGATION_LIMIT_REACHED, reason: 'Delegation operation limit reached.' };
  }

  // Atomic increment guarded by WHERE condition so concurrent requests can NEVER exceed max_operations
  const upd = await client.query(
    `UPDATE public.ai_trusted_sessions
     SET consumed_operations = consumed_operations + 1
     WHERE id = $1
       AND oauth_grant_id = $3
       AND revoked_at IS NULL
       AND expires_at > clock_timestamp()
       AND security_epoch = $2
       AND consumed_operations < max_operations
     RETURNING id, consumed_operations, max_operations, expires_at`,
    [s.id, securityEpoch, oauthGrantId]
  );
  if (upd.rows.length !== 1) {
    return { consumed: false, statusCode: STATUS_CODES.LIMIT_REACHED, reason: 'Trusted session unavailable or limit reached.' };
  }

  const row = upd.rows[0];
  await client.query(
    `INSERT INTO public.ai_trusted_session_usage(
       trusted_session_id, operation_id, capability_key, action_digest, business_unit_id, sequence_number
     ) VALUES($1, $2, $3, $4, $5, $6)`,
    [row.id, operationId, capability, digest, businessUnitId, row.consumed_operations]
  );
  await client.query(
    `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
     VALUES($1, 'trusted_session_used', $2)`,
    [ownerId, `Trusted session executed ${capability} (${row.consumed_operations}/${row.max_operations})`]
  );

  return {
    consumed: true,
    sessionId: row.id,
    sequenceNumber: row.consumed_operations,
    maxOperations: row.max_operations,
    remainingOperations: row.max_operations - row.consumed_operations,
    expiresAt: row.expires_at,
    mcpStatus: MCP_STATUS_CODES.COMPLETED,
  };
}

module.exports = {
  isEnabled,
  beginActivation,
  finishActivation,
  getStatus,
  revokeSession,
  revokeAllForOwner,
  tryConsumeInTransaction,
  buildActivationAction,
  STATUS_CODES,
  MCP_STATUS_CODES,
};
