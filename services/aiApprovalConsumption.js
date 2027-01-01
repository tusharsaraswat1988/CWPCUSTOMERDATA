'use strict';
const { actionDigest } = require('./aiApprovalPolicy');

// Internal transaction primitive, deliberately not exposed to routes.
// Caller must use the same transaction for the validated business mutation.
// FAIL-CLOSED: sessionHash is MANDATORY and must be a 64-character lowercase hex SHA-256 digest.
async function consumeApproval(client, { approvalId, ownerId, operationId, action, sessionHash }) {
  if (typeof sessionHash !== 'string' || !/^[a-f0-9]{64}$/.test(sessionHash)) {
    throw new Error('Invalid owner session');
  }
  if (!approvalId || !ownerId || !operationId) {
    throw new Error('Approval unavailable or invalid');
  }
  const digest = actionDigest(action);
  const policy = await client.query(
    'SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE'
  );
  if (policy.rows.length !== 1 || policy.rows[0].locked !== false) {
    throw new Error('AI gateway locked');
  }
  const result = await client.query(
    `UPDATE public.ai_owner_approvals a SET consumed_at = clock_timestamp()
     FROM public.ai_owner_challenges c,
          public.ai_owner_credentials k,
          public.ai_operation_requests o,
          public.admin_users u
     WHERE a.id = $1
       AND c.challenge_hash = a.challenge_hash
       AND k.credential_id = a.credential_id
       AND c.owner_id = $2
       AND k.owner_id = $2
       AND u.id = $2
       AND u.is_active = TRUE
       AND u.role = 'superadmin'
       AND c.operation_id = $3
       AND o.id = $3
       AND o.status = 'approved'
       AND o.approval_reference = a.id::text
       AND c.action_digest = $4
       AND c.security_epoch = $5
       AND c.session_hash = $6
       AND c.consumed_at IS NOT NULL
       AND k.revoked_at IS NULL
       AND a.consumed_at IS NULL
       AND a.expires_at > clock_timestamp()
     RETURNING a.id`,
    [approvalId, ownerId, operationId, digest, policy.rows[0].security_epoch, sessionHash]
  );
  if (result.rows.length !== 1) {
    throw new Error('Approval unavailable or invalid');
  }
  return { approvalId: result.rows[0].id };
}

module.exports = { consumeApproval };
