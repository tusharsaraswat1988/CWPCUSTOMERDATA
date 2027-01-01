'use strict';
const { createHash } = require('node:crypto');
const { beginApproval, finishApproval } = require('./aiActionApproval');
const { actionDigest, equalDigest } = require('./aiApprovalPolicy');
const { relyingParty } = require('./aiPasskeyVerifier');
const { classifyAction } = require('./aiRiskClassifier');

function identity(auth) {
  if (!auth?.token || !auth.actor?.adminId) throw new Error('Owner session required');
  return { ownerId: auth.actor.adminId, sessionHash: createHash('sha256').update(auth.token).digest('hex') };
}

async function reviewProposal(db, auth, operationId) {
  const { ownerId } = identity(auth);
  const r = await db.query(
    `SELECT p.action_payload, p.action_digest, o.business_summary, o.risk_level, o.status, o.capability_key,
            o.occurred_at, o.finished_at, o.business_unit_id, s.locked,
            b.name AS business_unit_name, a.display_name AS agent_name,
            EXISTS(SELECT 1 FROM public.ai_owner_credentials k WHERE k.owner_id=p.owner_id AND k.revoked_at IS NULL) AS has_key,
            CASE WHEN o.status='approved' THEN EXISTS(
              SELECT 1 FROM public.ai_owner_approvals ap
              JOIN public.ai_owner_challenges h ON h.challenge_hash=ap.challenge_hash
              JOIN public.ai_owner_security_policy sp ON sp.singleton=TRUE
              WHERE ap.id::text=o.approval_reference AND h.operation_id=o.id AND h.security_epoch=sp.security_epoch
                AND ap.consumed_at IS NULL AND ap.expires_at>clock_timestamp()
            ) ELSE NULL END AS approval_valid,
            CASE WHEN o.status='approved' THEN (
              SELECT ap.expires_at FROM public.ai_owner_approvals ap
              WHERE ap.id::text=o.approval_reference LIMIT 1
            ) ELSE NULL END AS approval_expires_at,
            (SELECT e.change_summary FROM public.ai_operation_events e WHERE e.operation_id=o.id AND e.event_kind IN ('crm_executed','communication_queued') ORDER BY e.id DESC LIMIT 1) AS receipt
     FROM public.ai_action_proposals p
     JOIN public.ai_operation_requests o ON o.id=p.operation_id
     JOIN public.admin_users u ON u.id=p.owner_id
     LEFT JOIN public.business_units b ON b.id=o.business_unit_id
     LEFT JOIN public.ai_agent_connections a ON a.id=o.agent_id
     CROSS JOIN public.ai_owner_security_policy s
     WHERE p.operation_id=$1 AND p.owner_id=$2
       AND o.status IN ('pending_approval','approved','completed','blocked','failed')
       AND u.is_active=TRUE AND u.role='superadmin' AND s.singleton=TRUE`,
    [operationId, ownerId]
  );
  const p = r.rows[0];
  if (!p || !equalDigest(actionDigest(p.action_payload), p.action_digest)) throw new Error('Proposal unavailable');
  // Only a separately validated display snapshot may be exposed, never raw action parameters.
  const review = p.action_payload.review;
  if (!review || typeof review.summary !== 'string' || !Array.isArray(review.changes) || review.changes.length > 30 || review.changes.some((x) => !x || typeof x.label !== 'string' || typeof x.value !== 'string')) {
    throw new Error('Review unavailable');
  }
  let configured = false;
  try {
    relyingParty(process.env.AI_OWNER_ORIGIN);
    configured = true;
  } catch {}
  const risk = classifyAction({ capability: p.capability_key, action: p.action_payload });
  const approvalValid = p.status === 'approved' ? p.approval_valid === true : null;
  const approvalExpired = p.status === 'approved' && p.approval_valid === false;
  const capabilityPermitted =
    (p.capability_key === 'comm.whatsapp.dispatch' &&
      process.env.AI_COMMUNICATION_PROPOSALS_ENABLED === 'true' &&
      process.env.AI_COMMUNICATION_EXECUTION_ENABLED === 'true') ||
    ['crm.customers.create', 'crm.leads.create'].includes(p.capability_key) ||
    (process.env.AI_CRM_MUTATIONS_ENABLED === 'true' && Object.hasOwn(require('./aiCrmMutations').KINDS, p.capability_key));
  const isTerminal = p.status === 'completed' || p.status === 'blocked' || p.status === 'failed';

  return {
    operationId,
    summary: review.summary,
    changes: review.changes.map((x) => ({ label: x.label, value: x.value })),
    risk: p.risk_level,
    riskTier: risk.tier,
    policyVersion: risk.policyVersion,
    reversible: risk.reversible,
    materialSideEffects: risk.materialSideEffects,
    trustedSessionEligible: risk.trustedSessionEligible,
    businessUnitId: p.business_unit_id || null,
    businessUnitName: p.business_unit_name || null,
    agentName: p.agent_name || 'AI Assistant',
    occurredAt: p.occurred_at || null,
    expiresAt: p.approval_expires_at || null,
    status: p.status,
    capabilityKey: p.capability_key || null,
    finishedAt: p.finished_at || null,
    approvalValid,
    approvalExpired,
    receipt: p.status === 'completed' ? (p.receipt || null) : null,
    canExecuteAfterApproval:
      p.status === 'pending_approval' &&
      !risk.prohibited &&
      p.locked === false &&
      process.env.AI_CRM_EXECUTION_ENABLED === 'true' &&
      capabilityPermitted,
    executionEnabled:
      p.status === 'approved' &&
      approvalValid === true &&
      !risk.prohibited &&
      p.locked === false &&
      process.env.AI_CRM_EXECUTION_ENABLED === 'true' &&
      capabilityPermitted,
    approvalEnabled:
      !isTerminal &&
      !risk.prohibited &&
      p.status !== 'approved' &&
      configured &&
      p.has_key &&
      p.locked === false &&
      process.env.AI_APPROVAL_UI_ENABLED === 'true',
  };
}

async function approvalAction(db, auth, operationId, stage, body) {
  if (stage !== 'start' && stage !== 'finish') throw new Error('Invalid approval stage');
  if (process.env.AI_APPROVAL_UI_ENABLED !== 'true') throw new Error('Approval disabled');
  const who = identity(auth);
  const origin = relyingParty(process.env.AI_OWNER_ORIGIN).origin;
  const review = await reviewProposal(db, auth, operationId);
  if (!review.approvalEnabled) throw new Error('Approval unavailable');
  if (stage === 'start') return beginApproval(db, { ...who, operationId }, origin);
  return finishApproval(db, { ...who, operationId, challenge: body.challenge, response: body.response }, origin);
}

/**
 * Single backend-orchestrated Verify & Execute workflow (P2.5).
 * Step 1: Verifies fresh action-bound WebAuthn passkey assertion (persists approval).
 * Step 2: Immediately consumes approval with mandatory sessionHash and executes canonical CRM tx.
 * If execution fails after approval verification, the approval remains short-lived (2 min) and
 * explicit intermediate state `approvedOnly: true` with `executionError` is returned cleanly.
 */
async function verifyAndExecute(db, auth, operationId, body, env = process.env, deps = {}) {
  if (env.AI_APPROVAL_UI_ENABLED !== 'true') throw new Error('Approval disabled');
  const who = identity(auth);
  const origin = relyingParty(env.AI_OWNER_ORIGIN).origin;
  const review = await reviewProposal(db, auth, operationId);
  if (!review.approvalEnabled) throw new Error('Approval unavailable');

  const approvalResult = await finishApproval(
    db,
    { ...who, operationId, challenge: body.challenge, response: body.response },
    origin
  );

  if (!review.canExecuteAfterApproval || env.AI_CRM_EXECUTION_ENABLED !== 'true') {
    return {
      operationId,
      status: 'approved',
      approvalId: approvalResult.approvalId,
      approvedOnly: true,
      executionEnabled: false,
    };
  }

  try {
    const receipt = await require('./aiCrmActions').execute(
      db,
      { ownerId: who.ownerId, operationId, sessionHash: who.sessionHash },
      env,
      deps
    );
    return {
      ...receipt,
      approvalId: approvalResult.approvalId,
      approvedOnly: false,
    };
  } catch (err) {
    return {
      operationId,
      status: 'approved',
      approvalId: approvalResult.approvalId,
      approvedOnly: true,
      executionError: err?.message || 'Execution failed after owner verification; approval window remains time-limited.',
      executionCode: err?.code || 'AI_CRM_EXECUTION_DENIED',
    };
  }
}

module.exports = { reviewProposal, approvalAction, verifyAndExecute };
