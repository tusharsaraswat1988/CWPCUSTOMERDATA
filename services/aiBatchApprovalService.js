'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { actionDigest, equalDigest, newChallenge, challengeHash } = require('./aiApprovalPolicy');
const { authenticationOptions, verifyOwnerAssertion } = require('./aiPasskeyVerifier');
const { classifyAction, classifyBatch, POLICY_VERSION } = require('./aiRiskClassifier');
const { assertExecutionAuthorized } = require('./aiExecutionAuthGuard');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BATCH_SIZE = 10;
const STALE_CLAIM_MINUTES = 5;

function fail(message, code = 'AI_BATCH_DENIED', statusCode = 403) {
  throw Object.assign(new Error(message), { code, statusCode });
}

function isEnabled(env = process.env) {
  return env.AI_BATCH_APPROVAL_ENABLED === 'true';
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

function computeBatchManifest({ ownerId, agentId, businessUnitId, executionMode, items }) {
  const manifest = {
    kind: 'ai_action_batch_v1',
    ownerId,
    agentId,
    businessUnitId,
    executionMode,
    policyVersion: POLICY_VERSION,
    items: items.map((item, idx) => ({
      seq: idx + 1,
      operationId: item.operationId,
      capability: item.capabilityKey,
      actionDigest: item.actionDigest,
      riskTier: item.riskTier,
    })),
  };
  return { manifest, digest: actionDigest(manifest) };
}

/**
 * Shared validation & execution helper for one batch item inside an active DB transaction.
 * Calls the canonical assertExecutionAuthorized guard AND canonical action builder/verifier.
 */
async function executeAuthorizedItem(c, item, batch, { ownerId, claimToken, securityEpoch }, env, deps) {
  const mutations = require('./aiCrmMutations');
  const { buildAction } = require('./aiCrmActions');
  const save = deps.saveCustomer || ((...args) => require('./adminService').saveCustomer(...args));

  // Verify batch is still executing, owned by this claim token, not expired, and epoch valid
  const batchCheck = await c.query(
    `SELECT status, security_epoch, expires_at, claim_token, approval_credential_id
     FROM public.ai_action_batches
     WHERE id = $1 AND owner_id = $2
     FOR UPDATE`,
    [batch.id, ownerId]
  );
  const bc = batchCheck.rows[0];
  if (!bc || bc.status !== 'executing' || String(bc.claim_token || '') !== String(claimToken)) {
    fail('Batch execution claim is no longer valid', 'BATCH_CLAIM_INVALID', 409);
  }
  if (new Date(bc.expires_at).getTime() <= Date.now() || String(bc.security_epoch) !== String(securityEpoch)) {
    fail('Batch has expired or been invalidated by a security change', 'BATCH_EXPIRED', 409);
  }

  // Canonical full authorization revalidation (owner, agent, scope, capability, flags, credential, risk, epoch)
  const { row, risk } = await assertExecutionAuthorized(
    c,
    {
      operationId: item.operation_id,
      ownerId,
      expectedBusinessUnitId: batch.business_unit_id,
      expectedAgentId: batch.agent_id,
      requireBatchEligible: true,
      approvalCredentialId: bc.approval_credential_id,
      expectedEpoch: securityEpoch,
      requirePending: true,
    },
    env
  );

  // Confirm immutable item membership matches current proposal exactly
  if (row.capability_key !== item.capability_key || !equalDigest(row.action_digest, item.action_digest)) {
    fail('Batch item does not match the current proposal record', 'ITEM_TAMPERED', 403);
  }
  if (risk.tier !== item.risk_tier) {
    fail('Operation risk classification changed since batch creation', 'RISK_DRIFT', 403);
  }

  const payload = row.action_payload;
  if (!equalDigest(actionDigest(payload), item.action_digest)) {
    fail('Item action digest mismatch', 'DIGEST_MISMATCH', 403);
  }

  let receipt;
  if (Object.hasOwn(mutations.KINDS, row.capability_key)) {
    mutations.verify(payload, row.capability_key, batch.business_unit_id, item.action_digest);
    receipt = { operationId: item.operation_id, status: 'completed', ...(await mutations.apply(c, payload, ownerId, deps)) };
  } else if (['crm.customers.create', 'crm.leads.create'].includes(row.capability_key)) {
    // Re-run canonical action builder and digest verification before creating CRM record
    const rebuilt = buildAction(
      row.capability_key,
      batch.business_unit_id,
      Object.fromEntries(Object.entries(payload.customer || {}).filter(([k]) => k !== 'isLead'))
    );
    if (!equalDigest(actionDigest(rebuilt), item.action_digest)) {
      fail('CRM creation payload failed canonical validation', 'INVALID_ACTION', 403);
    }
    if (rebuilt.customer.phone) {
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['cwp:crm-phone:' + rebuilt.customer.phone]);
    }
    const res = await save({ ...rebuilt.customer, businessUnitId: rebuilt.businessUnitId }, 'AI owner ' + ownerId, { client: c });
    if (!res?.success || !res.customerId || !res.customerCode) {
      fail(res?.error || 'CRM record could not be created', res?.duplicateType ? 'DUPLICATE_CUSTOMER_PHONE' : 'CRM_SAVE_FAILED', 409);
    }
    receipt = { operationId: item.operation_id, status: 'completed', customerId: res.customerId, customerCode: res.customerCode, isLead: rebuilt.customer.isLead };
  } else {
    fail('Unsupported capability inside batch', 'UNSUPPORTED_BATCH_CAPABILITY', 403);
  }

  // Write event, operation completion, AND batch item receipt inside the SAME DB transaction!
  await c.query(
    `INSERT INTO public.ai_operation_events(operation_id, event_kind, business_description, affected_entity_type, affected_entity_id, change_summary)
     VALUES($1, 'crm_executed', 'Approved batch CRM action completed', 'customer', $2, $3::jsonb)`,
    [item.operation_id, receipt.customerId, JSON.stringify(receipt)]
  );
  await c.query(
    `UPDATE public.ai_operation_requests
     SET status = 'completed', authorization_mode = 'batch_approval', finished_at = clock_timestamp()
     WHERE id = $1`,
    [item.operation_id]
  );
  await c.query(
    `UPDATE public.ai_action_batch_items
     SET item_status = 'completed', receipt = $2::jsonb, error_message = NULL, executed_at = clock_timestamp()
     WHERE id = $1`,
    [item.item_id, JSON.stringify(receipt)]
  );
  return receipt;
}

/**
 * Creates an immutable batch proposal from existing pending_approval operations.
 * Rejects R4 prohibited actions, cross-owner/agent/BU mixing, duplicates, and oversized batches.
 */
async function createBatchWithClient(c, { ownerId, operationIds, executionMode = 'atomic', parentBatchId = null }, env = process.env) {
  if (!isEnabled(env)) fail('Batch approval is disabled by server policy.', 'BATCH_DISABLED', 403);
  if (!UUID.test(ownerId || '')) fail('Valid owner required', 'OWNER_REQUIRED', 400);
  if (!['atomic', 'per_item'].includes(executionMode)) fail('Invalid execution mode', 'INVALID_BATCH', 400);
  if (!Array.isArray(operationIds) || operationIds.length < 1 || operationIds.length > MAX_BATCH_SIZE) {
    fail(`Batch must contain between 1 and ${MAX_BATCH_SIZE} operations`, 'INVALID_BATCH_SIZE', 400);
  }
  const uniqueIds = [...new Set(operationIds)];
  if (uniqueIds.length !== operationIds.length || uniqueIds.some((id) => !UUID.test(id || ''))) {
    fail('Batch contains duplicate or invalid operation IDs', 'INVALID_BATCH', 400);
  }

  const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
  if (p.rows.length !== 1 || p.rows[0].locked !== false) fail('AI gateway locked', 'AI_GATEWAY_LOCKED', 403);

  const ops = await c.query(
    `SELECT o.id AS operation_id, o.agent_id, o.business_unit_id, o.capability_key, o.status,
            o.business_summary, p.action_payload, p.action_digest, p.owner_id
     FROM public.ai_operation_requests o
     JOIN public.ai_action_proposals p ON p.operation_id = o.id
     WHERE o.id = ANY($1::uuid[]) AND p.owner_id = $2
     FOR UPDATE OF o`,
    [uniqueIds, ownerId]
  );
  if (ops.rows.length !== uniqueIds.length) {
    fail('One or more operations are unavailable or belong to another owner', 'INVALID_BATCH', 403);
  }

  const byId = new Map(ops.rows.map((r) => [r.operation_id, r]));
  const ordered = uniqueIds.map((id) => byId.get(id));

  const agentId = ordered[0].agent_id;
  const businessUnitId = ordered[0].business_unit_id;
  const classifiedItems = [];

  for (const op of ordered) {
    if (op.status !== 'pending_approval') fail(`Operation ${op.operation_id} is not pending approval`, 'INVALID_BATCH_STATE', 409);
    if (op.agent_id !== agentId || op.business_unit_id !== businessUnitId) {
      fail('All operations in a batch must share the same AI agent and business unit', 'CROSS_SCOPE_BATCH_DENIED', 403);
    }
    if (!equalDigest(actionDigest(op.action_payload), op.action_digest)) {
      fail('Proposal integrity check failed', 'DIGEST_MISMATCH', 403);
    }
    const cls = classifyAction({ capability: op.capability_key, action: op.action_payload });
    classifiedItems.push({
      operationId: op.operation_id,
      capabilityKey: op.capability_key,
      actionDigest: op.action_digest,
      riskTier: cls.tier,
      classification: cls,
      summary: op.business_summary,
    });
  }

  const batchRisk = classifyBatch(classifiedItems.map((it) => ({ capability: it.capabilityKey, classification: it.classification })));
  if (!batchRisk.batchAllowed) {
    fail(batchRisk.reason, 'BATCH_POLICY_DENIED', 403);
  }

  const { digest } = computeBatchManifest({ ownerId, agentId, businessUnitId, executionMode, items: classifiedItems });

  const batchRes = await c.query(
    `WITH ts AS (SELECT clock_timestamp() AS now_ts)
     INSERT INTO public.ai_action_batches(
       owner_id, agent_id, business_unit_id, parent_batch_id, execution_mode,
       effective_risk_tier, policy_version, batch_digest, item_count, status,
       security_epoch, created_at, expires_at
     )
     SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending_approval', $10, ts.now_ts, ts.now_ts + interval '10 minutes'
     FROM ts
     RETURNING id, status, effective_risk_tier, batch_digest, item_count, execution_mode, expires_at, created_at`,
    [
      ownerId,
      agentId,
      businessUnitId,
      parentBatchId || null,
      executionMode,
      batchRisk.tier,
      POLICY_VERSION,
      digest,
      classifiedItems.length,
      p.rows[0].security_epoch,
    ]
  );

  const batch = batchRes.rows[0];
  for (let i = 0; i < classifiedItems.length; i++) {
    const it = classifiedItems[i];
    await c.query(
      `INSERT INTO public.ai_action_batch_items(batch_id, sequence_number, operation_id, capability_key, action_digest, risk_tier)
       VALUES($1, $2, $3, $4, $5, $6)`,
      [batch.id, i + 1, it.operationId, it.capabilityKey, it.actionDigest, it.riskTier]
    );
  }

  await c.query(
    `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
     VALUES($1, 'batch_proposal_created', $2)`,
    [ownerId, `Created batch proposal (${classifiedItems.length} item(s), effective risk ${batchRisk.tier}, mode ${executionMode})`]
  );

  return {
    batchId: batch.id,
    status: batch.status,
    effectiveRiskTier: batch.effective_risk_tier,
    executionMode: batch.execution_mode,
    itemCount: batch.item_count,
    batchDigest: batch.batch_digest,
    expiresAt: batch.expires_at,
    items: classifiedItems.map((it, idx) => ({
      seq: idx + 1,
      operationId: it.operationId,
      capabilityKey: it.capabilityKey,
      riskTier: it.riskTier,
      summary: it.summary,
    })),
  };
}

async function createBatch(db, params, env = process.env) {
  return db.withTransaction((c) => createBatchWithClient(c, params, env));
}

/**
 * Atomically excludes items by cancelling the old batch and creating a replacement
 * manifest inside ONE database transaction (zero orphan cancelled state if creation fails!).
 */
async function excludeItems(db, ownerId, batchId, excludeOperationIds = [], env = process.env) {
  if (!UUID.test(batchId || '') || !Array.isArray(excludeOperationIds) || excludeOperationIds.length === 0) {
    fail('Provide batchId and operations to exclude', 'INVALID_BATCH', 400);
  }
  return db.withTransaction(async (c) => {
    const existing = await c.query(
      `SELECT b.id, b.status, b.execution_mode, array_agg(i.operation_id ORDER BY i.sequence_number) AS op_ids
       FROM public.ai_action_batches b
       JOIN public.ai_action_batch_items i ON i.batch_id = b.id
       WHERE b.id = $1 AND b.owner_id = $2
       GROUP BY b.id`,
      [batchId, ownerId]
    );
    const row = existing.rows[0];
    if (!row || row.status !== 'pending_approval') {
      fail('Only pending batch proposals can be modified via re-manifest', 'INVALID_BATCH_STATE', 409);
    }
    const excludeSet = new Set(excludeOperationIds);
    const remaining = (row.op_ids || []).filter((id) => !excludeSet.has(id));
    if (remaining.length === 0) {
      await c.query(
        `UPDATE public.ai_action_batches SET status = 'cancelled', finished_at = clock_timestamp(), receipt = jsonb_build_object('cancelledReason', 'all_items_excluded')
         WHERE id = $1 AND owner_id = $2`,
        [batchId, ownerId]
      );
      return { cancelled: true, batchId, remainingCount: 0 };
    }
    const replaced = await createBatchWithClient(c, { ownerId, operationIds: remaining, executionMode: row.execution_mode, parentBatchId: batchId }, env);
    await c.query(
      `UPDATE public.ai_action_batches SET status = 'cancelled', finished_at = clock_timestamp(), receipt = jsonb_build_object('cancelledReason', 'superseded_by_filtered_batch', 'replacementBatchId', $3::text)
       WHERE id = $1 AND owner_id = $2`,
      [batchId, ownerId, replaced.batchId]
    );
    return replaced;
  });
}

async function cancelBatch(db, ownerId, batchId, reason = 'owner_cancelled') {
  if (!UUID.test(ownerId || '') || !UUID.test(batchId || '')) fail('Invalid ID', 'INVALID_ID', 400);
  return db.withTransaction(async (c) => {
    const r = await c.query(
      `UPDATE public.ai_action_batches
       SET status = 'cancelled', finished_at = clock_timestamp(), claim_token = NULL,
           receipt = jsonb_build_object('cancelledReason', $3::text)
       WHERE id = $1 AND owner_id = $2 AND status IN ('pending_approval', 'approved')
       RETURNING id`,
      [batchId, ownerId, String(reason || 'owner_cancelled').slice(0, 120)]
    );
    if (r.rows.length !== 1) fail('Batch unavailable or already finalized', 'BATCH_NOT_FOUND', 404);
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'batch_cancelled', $2)`,
      [ownerId, `Cancelled batch proposal (${String(reason).slice(0, 80)})`]
    );
    return { cancelled: true, batchId };
  });
}

async function listBatches(db, ownerId) {
  if (!UUID.test(ownerId || '')) fail('Valid owner required', 'OWNER_REQUIRED', 400);
  const res = await db.query(
    `SELECT b.id, b.agent_id, b.business_unit_id, b.parent_batch_id, b.execution_mode,
            b.effective_risk_tier, b.batch_digest, b.item_count, b.status,
            b.security_epoch, b.approved_at, b.expires_at, b.finished_at, b.receipt, b.created_at, b.recovery_needed,
            a.display_name AS agent_name, bu.name AS business_unit_name,
            COALESCE(jsonb_agg(
              jsonb_build_object(
                'seq', i.sequence_number,
                'operationId', i.operation_id,
                'capabilityKey', i.capability_key,
                'riskTier', i.risk_tier,
                'itemStatus', i.item_status,
                'errorMessage', i.error_message,
                'receipt', i.receipt,
                'summary', o.business_summary,
                'review', p.action_payload->'review'
              ) ORDER BY i.sequence_number
            ) FILTER (WHERE i.id IS NOT NULL), '[]'::jsonb) AS items
     FROM public.ai_action_batches b
     JOIN public.ai_agent_connections a ON a.id = b.agent_id
     JOIN public.business_units bu ON bu.id = b.business_unit_id
     LEFT JOIN public.ai_action_batch_items i ON i.batch_id = b.id
     LEFT JOIN public.ai_operation_requests o ON o.id = i.operation_id
     LEFT JOIN public.ai_action_proposals p ON p.operation_id = i.operation_id
     WHERE b.owner_id = $1
     GROUP BY b.id, a.display_name, bu.name
     ORDER BY b.created_at DESC
     LIMIT 50`,
    [ownerId]
  );
  const { presentBatch } = require('./aiBusinessReviewPresenter');
  const batches = res.rows.map((b) => ({
    ...b,
    businessPresentation: presentBatch(b),
  }));
  return { batches, maxBatchSize: MAX_BATCH_SIZE };
}

/**
 * Safe recovery sweep for interrupted 'executing' batches (e.g., process crash mid-batch).
 * Derives ground-truth completed/pending state from persisted item rows inside the DB.
 */
async function recoverInterruptedBatches(db) {
  const res = await db.query(
    `SELECT id, execution_mode FROM public.ai_action_batches
     WHERE status = 'executing'
       AND claimed_at IS NOT NULL
       AND claimed_at <= clock_timestamp() - make_interval(mins => $1)`,
    [STALE_CLAIM_MINUTES]
  );
  let recovered = 0;
  for (const row of res.rows) {
    await db.withTransaction(async (c) => {
      const items = await c.query(
        'SELECT item_status, operation_id, receipt, error_message FROM public.ai_action_batch_items WHERE batch_id = $1 ORDER BY sequence_number',
        [row.id]
      );
      const completed = items.rows.filter((x) => x.item_status === 'completed').length;
      const failed = items.rows.filter((x) => x.item_status === 'failed').length;
      const pending = items.rows.filter((x) => x.item_status === 'pending').length;
      const nextStatus = pending === 0 ? (failed === 0 ? 'completed' : completed === 0 ? 'failed' : 'partial') : (completed > 0 ? 'partial' : 'failed');
      await c.query(
        `UPDATE public.ai_action_batches
         SET status = $2, recovery_needed = TRUE, claim_token = NULL, finished_at = clock_timestamp(),
             receipt = $3::jsonb
         WHERE id = $1 AND status = 'executing'`,
        [row.id, nextStatus, JSON.stringify({ status: nextStatus, recovered: true, completedCount: completed, failedCount: failed, unexecutedCount: pending })]
      );
      recovered += 1;
    });
  }
  return { recovered };
}

async function beginBatchApproval(db, auth, batchId, env = process.env, deps = {}) {
  if (!isEnabled(env)) fail('Batch approval is disabled by server policy.', 'BATCH_DISABLED', 403);
  if (env.AI_CRM_EXECUTION_ENABLED !== 'true') fail('CRM execution disabled', 'EXECUTION_DISABLED', 403);
  const who = ownerIdentity(auth);
  return db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) fail('AI gateway locked', 'AI_GATEWAY_LOCKED', 403);
    const bRes = await c.query(
      `SELECT id, batch_digest, security_epoch, status, expires_at
       FROM public.ai_action_batches
       WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [batchId, who.ownerId]
    );
    const batch = bRes.rows[0];
    if (!batch || batch.status !== 'pending_approval') fail('Batch unavailable for approval', 'INVALID_BATCH_STATE', 409);
    if (new Date(batch.expires_at).getTime() <= Date.now() || String(batch.security_epoch) !== String(p.rows[0].security_epoch)) {
      fail('Batch has expired or been invalidated by a security policy change', 'BATCH_EXPIRED', 409);
    }
    const keys = await c.query('SELECT credential_id FROM public.ai_owner_credentials WHERE owner_id = $1 AND revoked_at IS NULL', [who.ownerId]);
    if (keys.rows.length === 0) fail('No active owner passkey registered', 'NO_ACTIVE_PASSKEY', 403);

    const ch = newChallenge();
    const options = await (deps.authenticationOptions || authenticationOptions)({
      origin: env.AI_OWNER_ORIGIN,
      credentialIds: keys.rows.map((k) => k.credential_id),
      challenge: ch.challenge,
    });
    const action = { kind: 'batch_approve', batchId, batchDigest: batch.batch_digest };
    await c.query(
      `INSERT INTO public.ai_owner_setup_challenges(challenge_hash, owner_id, session_hash, action_payload, action_digest, security_epoch, expires_at)
       VALUES($1, $2, $3, $4::jsonb, $5, $6, clock_timestamp() + interval '2 minutes')`,
      [ch.hash, who.ownerId, who.sessionHash, JSON.stringify(action), actionDigest(action), p.rows[0].security_epoch]
    );
    return { challenge: ch.challenge, options, batchDigest: batch.batch_digest };
  });
}

/**
 * Verifies fresh owner passkey assertion AND executes the exact batch manifest.
 * - Atomic mode: passkey verification + claim + ALL item executions + ALL receipts + terminal
 *   batch status happen inside ONE single PostgreSQL transaction (ZERO gap / ZERO race window!).
 * - Per-item mode: passkey verification claims the batch with a unique claim_token; each item
 *   revalidates full authorization AND commits its mutation + item receipt atomically together;
 *   stops immediately if security state becomes invalid (lockdown, revocation, flag disabled).
 */
async function verifyAndExecuteBatch(db, auth, { batchId, challenge, response }, env = process.env, deps = {}) {
  if (!isEnabled(env)) fail('Batch approval is disabled by server policy.', 'BATCH_DISABLED', 403);
  if (env.AI_CRM_EXECUTION_ENABLED !== 'true') fail('CRM execution disabled', 'EXECUTION_DISABLED', 403);
  const who = ownerIdentity(auth);
  const claimToken = randomUUID();
  const workerId = String(deps.workerId || `pid-${process.pid}`).slice(0, 120);

  async function verifyAndClaim(c) {
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) fail('AI gateway locked', 'AI_GATEWAY_LOCKED', 403);

    const bRes = await c.query(
      `SELECT id, agent_id, business_unit_id, execution_mode, batch_digest, security_epoch, status, expires_at, item_count
       FROM public.ai_action_batches
       WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [batchId, who.ownerId]
    );
    const batch = bRes.rows[0];
    if (!batch || batch.status !== 'pending_approval') fail('Batch unavailable or already claimed/processed', 'INVALID_BATCH_STATE', 409);
    if (new Date(batch.expires_at).getTime() <= Date.now() || String(batch.security_epoch) !== String(p.rows[0].security_epoch)) {
      fail('Batch has expired or been invalidated', 'BATCH_EXPIRED', 409);
    }

    const action = { kind: 'batch_approve', batchId, batchDigest: batch.batch_digest };
    const ch = await c.query(
      `UPDATE public.ai_owner_setup_challenges
       SET consumed_at = clock_timestamp()
       WHERE challenge_hash = $1 AND owner_id = $2 AND session_hash = $3
         AND action_digest = $4 AND security_epoch = $5
         AND consumed_at IS NULL AND expires_at > clock_timestamp()
       RETURNING challenge_hash`,
      [challengeHash(challenge), who.ownerId, who.sessionHash, actionDigest(action), p.rows[0].security_epoch]
    );
    if (ch.rows.length !== 1) fail('Batch approval challenge invalid or expired', 'CHALLENGE_INVALID', 403);

    const k = await c.query(
      'SELECT credential_id, public_key, signature_counter, revoked_at FROM public.ai_owner_credentials WHERE credential_id = $1 AND owner_id = $2 AND revoked_at IS NULL FOR UPDATE',
      [response?.id, who.ownerId]
    );
    const verified = await (deps.verifyOwnerAssertion || verifyOwnerAssertion)({
      origin: env.AI_OWNER_ORIGIN,
      response,
      challenge,
      storedChallengeHash: ch.rows[0].challenge_hash,
      credential: k.rows[0],
    });
    await c.query('UPDATE public.ai_owner_credentials SET signature_counter = $1 WHERE credential_id = $2', [
      verified.newCounter,
      response.id,
    ]);

    const itemsRes = await c.query(
      `SELECT i.id AS item_id, i.sequence_number, i.operation_id, i.capability_key, i.action_digest, i.risk_tier
       FROM public.ai_action_batch_items i
       WHERE i.batch_id = $1
       ORDER BY i.sequence_number ASC`,
      [batchId]
    );
    if (itemsRes.rows.length !== Number(batch.item_count)) {
      fail('Batch item count mismatch; execution blocked', 'BATCH_DIGEST_MISMATCH', 403);
    }

    // Recompute canonical batch manifest digest to prove zero insertion/removal/reordering
    const { digest: recomputed } = computeBatchManifest({
      ownerId: who.ownerId,
      agentId: batch.agent_id,
      businessUnitId: batch.business_unit_id,
      executionMode: batch.execution_mode,
      items: itemsRes.rows.map((it) => ({
        operationId: it.operation_id,
        capabilityKey: it.capability_key,
        actionDigest: it.action_digest,
        riskTier: it.risk_tier,
      })),
    });
    if (!equalDigest(recomputed, batch.batch_digest)) {
      fail('Batch manifest integrity check failed; execution blocked', 'BATCH_DIGEST_MISMATCH', 403);
    }

    const claim = await c.query(
      `UPDATE public.ai_action_batches
       SET status = 'executing',
           approval_challenge_hash = $2,
           approval_credential_id = $3,
           approved_at = clock_timestamp(),
           claim_token = $4,
           claimed_at = clock_timestamp(),
           claimed_by = $5
       WHERE id = $1 AND status = 'pending_approval'
       RETURNING id`,
      [batchId, ch.rows[0].challenge_hash, response.id, claimToken, workerId]
    );
    if (claim.rows.length !== 1) fail('Batch already claimed by another worker', 'BATCH_CLAIM_CONFLICT', 409);

    return { batch, items: itemsRes.rows, securityEpoch: p.rows[0].security_epoch };
  }

  // Peek mode without mutating state
  const modeRes = await db.query('SELECT execution_mode FROM public.ai_action_batches WHERE id = $1 AND owner_id = $2', [batchId, who.ownerId]);
  const executionMode = modeRes.rows[0]?.execution_mode;
  if (!executionMode) fail('Batch not found', 'BATCH_NOT_FOUND', 404);

  // ATOMIC MODE: Single DB transaction for verification + claim + ALL mutations + ALL receipts + terminal status!
  if (executionMode === 'atomic') {
    try {
      return await db.withTransaction(async (c) => {
        const claimed = await verifyAndClaim(c);
        const itemReceipts = [];
        for (const it of claimed.items) {
          const r = await executeAuthorizedItem(c, it, claimed.batch, { ownerId: who.ownerId, claimToken, securityEpoch: claimed.securityEpoch }, env, deps);
          itemReceipts.push({ operationId: it.operation_id, status: 'completed', receipt: r });
        }
        const summary = { status: 'completed', executionMode: 'atomic', completedCount: itemReceipts.length, failedCount: 0, items: itemReceipts };
        await c.query(
          `UPDATE public.ai_action_batches
           SET status = 'completed', claim_token = NULL, receipt = $2::jsonb, finished_at = clock_timestamp()
           WHERE id = $1`,
          [batchId, JSON.stringify(summary)]
        );
        return summary;
      });
    } catch (err) {
      // If transaction rolled back, record failure only if batch is still pending_approval
      await db.query(
        `UPDATE public.ai_action_batches
         SET receipt = jsonb_build_object('lastAttemptFailed', TRUE, 'error', $2::text)
         WHERE id = $1 AND status = 'pending_approval'`,
        [batchId, String(err?.message || 'Atomic batch rolled back').slice(0, 300)]
      ).catch(() => {});
      throw err;
    }
  }

  // PER-ITEM MODE: Claim once with durable claim_token; each item validates full auth + commits mutation & receipt atomically!
  const claimed = await db.withTransaction((c) => verifyAndClaim(c));
  const itemReceipts = [];
  let completedCount = 0;
  let failedCount = 0;
  let haltedReason = null;

  const FATAL_AUTH_CODES = new Set([
    'AI_GATEWAY_LOCKED', 'EPOCH_INVALIDATED', 'CREDENTIAL_REVOKED',
    'OWNER_UNAUTHORIZED', 'OWNER_MISMATCH', 'AGENT_REVOKED',
    'AGENT_SCOPE_REVOKED', 'CAPABILITY_DISABLED', 'EXECUTION_DISABLED',
    'CRM_MUTATIONS_DISABLED', 'BATCH_EXPIRED', 'BATCH_CLAIM_INVALID',
  ]);

  for (const it of claimed.items) {
    if (haltedReason || !isEnabled(env)) {
      const msg = haltedReason || 'Batch approval disabled during execution';
      await db.query(
        `UPDATE public.ai_action_batch_items SET item_status = 'skipped', error_message = $2 WHERE id = $1 AND item_status = 'pending'`,
        [it.item_id, msg]
      );
      itemReceipts.push({ operationId: it.operation_id, status: 'skipped', error: msg });
      failedCount += 1;
      continue;
    }

    try {
      const r = await db.withTransaction((c) =>
        executeAuthorizedItem(c, it, claimed.batch, { ownerId: who.ownerId, claimToken, securityEpoch: claimed.securityEpoch }, env, deps)
      );
      itemReceipts.push({ operationId: it.operation_id, status: 'completed', receipt: r });
      completedCount += 1;
    } catch (err) {
      const msg = String(err?.message || 'Item execution failed').slice(0, 300);
      await db.query(
        `UPDATE public.ai_action_batch_items SET item_status = 'failed', error_message = $2, executed_at = clock_timestamp()
         WHERE id = $1 AND item_status = 'pending'`,
        [it.item_id, msg]
      ).catch(() => {});
      itemReceipts.push({ operationId: it.operation_id, status: 'failed', error: msg });
      failedCount += 1;
      if (FATAL_AUTH_CODES.has(err?.code)) {
        haltedReason = msg;
      }
    }
  }

  const finalStatus = failedCount === 0 ? 'completed' : completedCount === 0 ? 'failed' : 'partial';
  const summary = {
    status: finalStatus,
    executionMode: 'per_item',
    completedCount,
    failedCount,
    ...(haltedReason ? { haltedReason } : {}),
    items: itemReceipts,
  };
  await db.query(
    `UPDATE public.ai_action_batches
     SET status = $2, claim_token = NULL, receipt = $3::jsonb, finished_at = clock_timestamp()
     WHERE id = $1`,
    [batchId, finalStatus, JSON.stringify(summary)]
  );
  return summary;
}

module.exports = {
  MAX_BATCH_SIZE,
  isEnabled,
  computeBatchManifest,
  createBatch,
  excludeItems,
  cancelBatch,
  listBatches,
  recoverInterruptedBatches,
  beginBatchApproval,
  verifyAndExecuteBatch,
};
