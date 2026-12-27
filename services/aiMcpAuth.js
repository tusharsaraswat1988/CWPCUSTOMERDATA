'use strict';

const { createHash } = require('node:crypto');
const { scopesForEnv } = require('./aiOAuthDiscovery');

// Transport-level authentication, independent from action-level authorization.
// Domain services still perform their own transaction-bound capability checks.
async function authenticateMcp(db, token, env = process.env) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const hash = createHash('sha256').update(token).digest('hex');
  const { rows } = await db.query(`
    SELECT t.owner_id, t.business_unit_id, t.auth_mode,
           a.permission_scopes AS agent_scopes, g.scopes AS grant_scopes,
           b.name AS unit_name
      FROM public.ai_agent_read_tokens t
      JOIN public.ai_owner_security_policy p ON p.singleton = TRUE
      JOIN public.ai_agent_connections a ON a.id = t.agent_id
      JOIN public.admin_users u ON u.id = t.owner_id
      JOIN public.business_units b ON b.id = t.business_unit_id
      LEFT JOIN public.ai_oauth_grants g ON g.id = t.oauth_grant_id
      LEFT JOIN public.ai_oauth_clients oc ON oc.client_id = g.client_id
     WHERE t.token_hash = $1
       AND t.independently_authorized AND t.revoked_at IS NULL
       AND t.expires_at > clock_timestamp()
       AND p.locked = FALSE AND p.security_epoch = t.security_epoch
       AND a.status = 'active' AND a.read_enabled AND a.verified_owner_auth
       AND u.is_active AND u.role = 'superadmin' AND b.is_active
       AND t.owner_id = $2 AND t.business_unit_id = $3
       AND (
         (t.auth_mode = 'temporary_bearer' AND t.oauth_grant_id IS NULL)
         OR (t.auth_mode = 'oauth_access' AND g.id IS NOT NULL
             AND g.agent_id = t.agent_id AND g.owner_id = t.owner_id
             AND g.business_unit_id = t.business_unit_id
             AND g.security_epoch = t.security_epoch
             AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
             AND oc.client_id IS NOT NULL AND oc.revoked_at IS NULL)
       )
  `, [hash, env.AI_CONNECTION_OWNER_ID || null, env.AI_CONNECTION_UNIT_ID || null]);
  if (rows.length !== 1) return null;
  const row = rows[0];
  const agentScopes = new Set(Array.isArray(row.agent_scopes) ? row.agent_scopes : []);
  const grantScopes = new Set(row.auth_mode === 'oauth_access'
    ? (Array.isArray(row.grant_scopes) ? row.grant_scopes : [])
    : agentScopes);
  return {
    scopes: scopesForEnv(env).filter(s => agentScopes.has(s) && grantScopes.has(s)),
    // The existing immutable owner and business-unit UUID pair defines this profile.
    // Never derive identity from a rotating token, display name or model argument.
    profile: {
      id: 'cwp_' + createHash('sha256').update('cwp-mcp-profile:v1:' + row.owner_id + ':' + row.business_unit_id).digest('base64url'),
      name: 'CWP Business Intelligence',
      ...(typeof row.unit_name === 'string' ? { nickname: row.unit_name } : {})
    }
  };
}

module.exports = { authenticateMcp };
