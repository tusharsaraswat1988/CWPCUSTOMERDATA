'use strict';

const { classifyAction } = require('./aiRiskClassifier');
const mutations = require('./aiCrmMutations');
const communications = require('./aiCommunicationActions');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function deny(message, code = 'AI_CRM_DENIED', statusCode = 403) {
  throw Object.assign(new Error(message), { code, statusCode });
}

/**
 * Centralized canonical server-side execution authorization guard.
 * Shared by individual CRM execution (aiCrmActions.js) AND batch execution
 * (aiBatchApprovalService.js) so both paths enforce identical policy checks
 * inside the active PostgreSQL transaction.
 */
async function assertExecutionAuthorized(client, {
  operationId,
  ownerId,
  expectedBusinessUnitId = null,
  expectedAgentId = null,
  requireBatchEligible = false,
  approvalCredentialId = null,
  expectedEpoch = null,
  requirePending = false,
  allowApproved = false,
}, env = process.env) {
  if (!UUID.test(operationId || '') || !UUID.test(ownerId || '')) {
    deny('Invalid execution identity', 'INVALID_IDENTITY', 400);
  }
  if (env.AI_CRM_EXECUTION_ENABLED !== 'true') {
    deny('CRM execution disabled by server policy', 'EXECUTION_DISABLED', 403);
  }

  // 1. Lock & validate owner security policy (singleton)
  const policyRes = await client.query(
    'SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE'
  );
  if (policyRes.rows.length !== 1 || policyRes.rows[0].locked !== false) {
    deny('AI gateway is locked', 'AI_GATEWAY_LOCKED', 403);
  }
  const currentEpoch = String(policyRes.rows[0].security_epoch);
  if (expectedEpoch !== null && currentEpoch !== String(expectedEpoch)) {
    deny('Security epoch changed; authorization invalidated', 'EPOCH_INVALIDATED', 403);
  }

  // 1b. Enforce platform-wide emergency lockdown (Security Shield v1.0)
  const shieldRes = await client.query(
    `SELECT lockdown_active FROM public.platform_security_state WHERE singleton = TRUE LIMIT 1`
  ).catch((err) => {
    if (err && err.code === '42P01') return { rows: [] };
    throw err;
  });
  if (shieldRes.rows.length > 0 && shieldRes.rows[0].lockdown_active === true) {
    deny('Platform is in emergency security lockdown; AI write execution is suspended.', 'PLATFORM_LOCKDOWN_ACTIVE', 423);
  }

  // 2. If tied to a specific passkey credential, verify it is still unrevoked and owned by ownerId
  if (approvalCredentialId !== null && approvalCredentialId !== undefined) {
    const credRes = await client.query(
      'SELECT credential_id FROM public.ai_owner_credentials WHERE credential_id = $1 AND owner_id = $2 AND revoked_at IS NULL FOR UPDATE',
      [approvalCredentialId, ownerId]
    );
    if (credRes.rows.length !== 1) {
      deny('Approval credential has been revoked or is unavailable', 'CREDENTIAL_REVOKED', 403);
    }
  }

  // 3. Lock & validate operation, proposal, active superadmin owner, active agent + scope, and enabled capability
  const opRes = await client.query(
    `SELECT p.action_payload,
            p.action_digest,
            p.owner_id,
            o.id AS operation_id,
            o.agent_id,
            o.business_unit_id,
            o.capability_key,
            o.status,
            o.approval_reference,
            u.is_active AS owner_active,
            u.role AS owner_role,
            a.status AS agent_status,
            a.verified_owner_auth AS agent_verified,
            a.permission_scopes AS agent_scopes,
            k.execution_enabled AS cap_enabled,
            k.lifecycle AS cap_lifecycle
     FROM public.ai_action_proposals p
     JOIN public.ai_operation_requests o ON o.id = p.operation_id
     JOIN public.admin_users u ON u.id = p.owner_id
     JOIN public.ai_agent_connections a ON a.id = o.agent_id
     JOIN public.ai_capabilities k ON k.capability_key = o.capability_key
     WHERE p.operation_id = $1 AND p.owner_id = $2
     FOR UPDATE OF o, a, u, k`,
    [operationId, ownerId]
  );

  const row = opRes.rows[0];
  if (!row) deny('Proposal unavailable or belongs to another owner', 'PROPOSAL_UNAVAILABLE', 403);
  if (!row.owner_active || row.owner_role !== 'superadmin') {
    deny('Owner account is inactive or unauthorized', 'OWNER_UNAUTHORIZED', 403);
  }
  if (expectedBusinessUnitId && String(row.business_unit_id) !== String(expectedBusinessUnitId)) {
    deny('Operation business unit mismatch', 'CROSS_SCOPE_DENIED', 403);
  }
  if (expectedAgentId && String(row.agent_id) !== String(expectedAgentId)) {
    deny('Operation agent mismatch', 'AGENT_MISMATCH', 403);
  }
  if (env.AI_CONNECTION_OWNER_ID && String(ownerId) !== String(env.AI_CONNECTION_OWNER_ID)) {
    deny('Owner is not authorized for AI execution', 'OWNER_MISMATCH', 403);
  }
  if (env.AI_CONNECTION_UNIT_ID && String(row.business_unit_id) !== String(env.AI_CONNECTION_UNIT_ID)) {
    deny('Business unit is outside configured AI scope', 'CROSS_SCOPE_DENIED', 403);
  }
  if (row.agent_status !== 'active' || row.agent_verified !== true) {
    deny('AI agent connection is inactive or unverified', 'AGENT_REVOKED', 403);
  }
  const scopes = Array.isArray(row.agent_scopes) ? row.agent_scopes : [];
  if (!scopes.includes(row.capability_key)) {
    deny('AI agent permission scope has been revoked', 'AGENT_SCOPE_REVOKED', 403);
  }
  if (row.cap_enabled !== true || row.cap_lifecycle !== 'available') {
    deny('Capability is currently disabled or unavailable', 'CAPABILITY_DISABLED', 403);
  }

  // 4. Operation lifecycle status guard
  if (requirePending && row.status !== 'pending_approval') {
    deny(`Operation is not pending approval (status: ${row.status})`, 'INVALID_OPERATION_STATE', 409);
  }
  if (!requirePending && allowApproved && row.status !== 'approved' && row.status !== 'completed') {
    deny(`Operation requires approval (status: ${row.status})`, 'OWNER_APPROVAL_REQUIRED', 403);
  }

  // 5. Server-side risk classification & feature flag enforcement
  const risk = classifyAction({ capability: row.capability_key, action: row.action_payload });
  if (risk.prohibited) {
    deny(risk.reason, 'PROHIBITED_ACTION', 403);
  }
  if (requireBatchEligible && !risk.batchEligible) {
    deny(`Capability ${row.capability_key} is not eligible for batch execution`, 'BATCH_POLICY_DENIED', 403);
  }

  const isMutation = Object.hasOwn(mutations.KINDS, row.capability_key);
  const isComm = row.capability_key === communications.KIND;
  if (isComm && (env.AI_COMMUNICATION_EXECUTION_ENABLED !== 'true' || env.AI_COMMUNICATION_PROPOSALS_ENABLED !== 'true')) {
    deny('Communication execution disabled', 'COMM_EXECUTION_DISABLED', 403);
  }
  if (isMutation && env.AI_CRM_MUTATIONS_ENABLED !== 'true') {
    deny('CRM mutations disabled by server policy', 'CRM_MUTATIONS_DISABLED', 403);
  }

  return { row, risk, securityEpoch: currentEpoch };
}

module.exports = { assertExecutionAuthorized };
