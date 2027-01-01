'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { actionDigest, equalDigest, newChallenge, challengeHash } = require('./aiApprovalPolicy');
const { authenticationOptions, verifyOwnerAssertion } = require('./aiPasskeyVerifier');
const { classifyAction, classifyBatch, isProhibitedRequest, POLICY_VERSION } = require('./aiRiskClassifier');
const { assertExecutionAuthorized } = require('./aiExecutionAuthGuard');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BATCH_SIZE = 10;
const STALE_CLAIM_MINUTES = 5;

const MCP_BATCH_OP_TYPES = Object.freeze({
  create_customer: 'crm.customers.create',
  create_lead: 'crm.leads.create',
  update_customer: 'crm.customers.update',
  update_lead: 'crm.leads.update',
});

const BATCH_ELIGIBLE_SCOPES = Object.freeze([...new Set(Object.values(MCP_BATCH_OP_TYPES))]);

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype);
}

function fail(message, code = 'AI_BATCH_DENIED', statusCode = 403, extra = null) {
  const err = Object.assign(new Error(message), { code, statusCode });
  if (extra && typeof extra === 'object') Object.assign(err, extra);
  throw err;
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
      `UPDATE public.ai_owner_batch_push_dispatches
       SET status = 'cancelled', claim_token = NULL, error_code = 'batch_cancelled', last_error = 'batch_cancelled', updated_at = clock_timestamp()
       WHERE batch_id = $1 AND status IN ('pending', 'failed', 'claimed')`,
      [batchId]
    ).catch(() => {});
    await c.query(
      `UPDATE public.ai_owner_batch_push_reminders
       SET status = 'cancelled', claim_token = NULL, error_code = 'batch_cancelled', error_message = 'batch_cancelled', updated_at = clock_timestamp()
       WHERE batch_id = $1 AND status IN ('queued', 'sending', 'failed')`,
      [batchId]
    ).catch(() => {});
    await c.query(
      `UPDATE public.ai_operation_requests
       SET status = 'blocked', finished_at = clock_timestamp()
       WHERE batch_source_id = $1 AND status = 'pending_approval'`,
      [batchId]
    ).catch(() => {});
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'batch_cancelled', $2)`,
      [ownerId, `Cancelled batch proposal (${String(reason).slice(0, 80)})`]
    );
    return { cancelled: true, batchId };
  });
}

async function rejectBatch(db, ownerId, batchId, reason = 'owner_rejected') {
  if (!UUID.test(ownerId || '') || !UUID.test(batchId || '')) fail('Invalid ID', 'INVALID_ID', 400);
  const safeReason = String(reason || 'owner_rejected').trim().slice(0, 300) || 'owner_rejected';
  return db.withTransaction(async (c) => {
    const r = await c.query(
      `UPDATE public.ai_action_batches
       SET status = 'rejected', finished_at = clock_timestamp(), rejected_at = clock_timestamp(),
           rejection_reason = $3::varchar(300), claim_token = NULL,
           receipt = jsonb_build_object('status', 'rejected', 'rejectedReason', $3::varchar(300))
       WHERE id = $1 AND owner_id = $2 AND status IN ('pending_approval', 'approved')
       RETURNING id, item_count`,
      [batchId, ownerId, safeReason]
    );
    if (r.rows.length !== 1) fail('Batch unavailable or already finalized', 'BATCH_NOT_FOUND', 404);
    await c.query(
      `UPDATE public.ai_owner_batch_push_dispatches
       SET status = 'cancelled', claim_token = NULL, error_code = 'batch_rejected', last_error = 'batch_rejected', updated_at = clock_timestamp()
       WHERE batch_id = $1 AND status IN ('pending', 'failed', 'claimed')`,
      [batchId]
    ).catch(() => {});
    await c.query(
      `UPDATE public.ai_owner_batch_push_reminders
       SET status = 'cancelled', claim_token = NULL, error_code = 'batch_rejected', error_message = 'batch_rejected', updated_at = clock_timestamp()
       WHERE batch_id = $1 AND status IN ('queued', 'sending', 'failed')`,
      [batchId]
    ).catch(() => {});
    const childOps = await c.query(
      `UPDATE public.ai_operation_requests
       SET status = 'blocked', finished_at = clock_timestamp()
       WHERE batch_source_id = $1 AND status = 'pending_approval'
       RETURNING id`,
      [batchId]
    ).catch(() => ({ rows: [] }));
    for (const op of childOps.rows || []) {
      await c.query(
        `INSERT INTO public.ai_operation_events(operation_id, event_kind, business_description)
         VALUES($1, 'owner_rejected', 'Owner rejected the parent batch approval; no business data changed')`,
        [op.id]
      ).catch(() => {});
    }
    await c.query(
      `UPDATE public.ai_action_batch_items
       SET item_status = 'skipped', error_message = 'Batch rejected by owner'
       WHERE batch_id = $1 AND item_status = 'pending'`,
      [batchId]
    ).catch(() => {});
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'batch_rejected', $2)`,
      [ownerId, `Owner rejected batch proposal (${r.rows[0].item_count} item(s)): ${safeReason.slice(0, 120)}`]
    );
    return { rejected: true, status: 'rejected', batchId, rejectionReason: safeReason };
  });
}

async function listBatches(db, ownerId) {
  if (!UUID.test(ownerId || '')) fail('Valid owner required', 'OWNER_REQUIRED', 400);
  const { MAX_REMINDERS_PER_OPERATION, REMINDER_COOLDOWN_SECONDS } = require('./aiOwnerPushService');
  let res;
  try {
    res = await db.query(
      `SELECT b.id, b.agent_id, b.business_unit_id, b.parent_batch_id, b.execution_mode,
              b.effective_risk_tier, b.batch_digest, b.item_count, b.status,
              b.source, b.purpose, b.rejection_reason, b.rejected_at,
              b.security_epoch, b.approved_at, b.expires_at, b.finished_at, b.receipt, b.created_at, b.recovery_needed,
              (b.status = 'pending_approval' AND b.expires_at <= clock_timestamp()) AS batch_expired,
              a.display_name AS agent_name, bu.name AS business_unit_name,
              (SELECT COALESCE(MAX(r.reminder_number), 0)::int FROM public.ai_owner_batch_push_reminders r WHERE r.batch_id = b.id AND r.owner_id = $1) AS reminder_count,
              (SELECT MAX(r.created_at) FROM public.ai_owner_batch_push_reminders r WHERE r.batch_id = b.id AND r.owner_id = $1) AS last_reminded_at,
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
       ORDER BY CASE WHEN b.status = 'pending_approval' AND b.expires_at > clock_timestamp() THEN 0 ELSE 1 END, b.created_at DESC
       LIMIT 50`,
      [ownerId]
    );
  } catch (err) {
    if (err?.code !== '42703' && err?.code !== '42P01') throw err;
    res = await db.query(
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
  }
  const { presentBatch } = require('./aiBusinessReviewPresenter');
  const nowMs = Date.now();
  const batches = res.rows.map((b) => {
    const expired = b.batch_expired === true || (b.status === 'pending_approval' && b.expires_at && new Date(b.expires_at).getTime() <= nowMs);
    const effectiveStatus = expired ? 'expired' : b.status;
    const remCount = Number(b.reminder_count || 0);
    const lastRemMs = b.last_reminded_at ? new Date(b.last_reminded_at).getTime() : 0;
    const cooldownUntilMs = lastRemMs ? lastRemMs + REMINDER_COOLDOWN_SECONDS * 1000 : 0;
    return {
      ...b,
      effective_status: effectiveStatus,
      batch_expired: expired,
      reminder_count: remCount,
      max_reminders: MAX_REMINDERS_PER_OPERATION,
      reminder_cooldown_until: cooldownUntilMs > nowMs ? new Date(cooldownUntilMs).toISOString() : null,
      can_remind: b.status === 'pending_approval' && !expired && remCount < MAX_REMINDERS_PER_OPERATION && cooldownUntilMs <= nowMs,
      businessPresentation: presentBatch({ ...b, status: effectiveStatus }),
    };
  });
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
        await c.query(
          `UPDATE public.ai_owner_batch_push_dispatches SET status = 'cancelled', claim_token = NULL, error_code = 'batch_completed', last_error = 'batch_completed', updated_at = clock_timestamp()
           WHERE batch_id = $1 AND status IN ('pending', 'failed', 'claimed')`,
          [batchId]
        ).catch(() => {});
        await c.query(
          `UPDATE public.ai_owner_batch_push_reminders SET status = 'cancelled', claim_token = NULL, error_code = 'batch_completed', error_message = 'batch_completed', updated_at = clock_timestamp()
           WHERE batch_id = $1 AND status IN ('queued', 'sending', 'failed')`,
          [batchId]
        ).catch(() => {});
        return summary;
      });
    } catch (err) {
      const rollbackReceipt = {
        status: 'rolled_back',
        executionMode: 'atomic',
        rolledBack: true,
        completedCount: 0,
        failedCount: 1,
        error: String(err?.message || 'Atomic batch rolled back; no database records were changed.').slice(0, 300),
        code: err?.code || 'ATOMIC_ROLLBACK',
      };
      // If transaction rolled back, record failure only if batch is still pending_approval
      await db.query(
        `UPDATE public.ai_action_batches
         SET receipt = $2::jsonb
         WHERE id = $1 AND status = 'pending_approval'`,
        [batchId, JSON.stringify({ lastAttemptFailed: true, ...rollbackReceipt })]
      ).catch(() => {});
      if (err && typeof err === 'object') err.rollbackReceipt = rollbackReceipt;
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
      await db.query(
        `UPDATE public.ai_operation_requests SET status = 'blocked', finished_at = clock_timestamp()
         WHERE id = $1 AND batch_source_id = $2 AND status = 'pending_approval'`,
        [it.operation_id, batchId]
      ).catch(() => {});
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
      await db.query(
        `UPDATE public.ai_operation_requests SET status = 'failed', finished_at = clock_timestamp()
         WHERE id = $1 AND batch_source_id = $2 AND status = 'pending_approval'`,
        [it.operation_id, batchId]
      ).catch(() => {});
      await db.query(
        `INSERT INTO public.ai_operation_events(operation_id, event_kind, business_description, change_summary)
         SELECT $1, 'crm_execution_failed', $2, $3::jsonb FROM public.ai_operation_requests WHERE id = $1`,
        [it.operation_id, msg, JSON.stringify({ code: err?.code || 'ITEM_FAILED', message: msg, batchId })]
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
  await db.query(
    `UPDATE public.ai_owner_batch_push_dispatches SET status = 'cancelled', claim_token = NULL, error_code = 'batch_finalized', last_error = 'batch_finalized', updated_at = clock_timestamp()
     WHERE batch_id = $1 AND status IN ('pending', 'failed', 'claimed')`,
    [batchId]
  ).catch(() => {});
  await db.query(
    `UPDATE public.ai_owner_batch_push_reminders SET status = 'cancelled', claim_token = NULL, error_code = 'batch_finalized', error_message = 'batch_finalized', updated_at = clock_timestamp()
     WHERE batch_id = $1 AND status IN ('queued', 'sending', 'failed')`,
    [batchId]
  ).catch(() => {});
  return summary;
}

/**
 * Validates strict discriminated-union input from MCP `prepare_batch_approval`.
 * Rejects arbitrary SQL, URLs, scripts, unknown operation types, R4 prohibited ops,
 * duplicate target customers, and duplicate create phones within the same batch.
 */
function validateMcpBatchInput({ requestId, executionMode = 'atomic', purpose = null, operations }) {
  if (!UUID.test(requestId || '')) {
    fail('A valid UUID requestId is required for idempotent batch preparation.', 'INVALID_BATCH', 400);
  }
  if (!['atomic', 'per_item'].includes(executionMode)) {
    fail('executionMode must be "atomic" or "per_item".', 'INVALID_BATCH', 400);
  }
  let cleanPurpose = null;
  if (purpose !== undefined && purpose !== null) {
    if (typeof purpose !== 'string') fail('purpose must be a string.', 'INVALID_BATCH', 400);
    const trimmed = purpose.trim();
    if (trimmed.length > 200 || /[\u0000-\u001f]/.test(trimmed)) {
      fail('purpose must be at most 200 printable characters.', 'INVALID_BATCH', 400);
    }
    cleanPurpose = trimmed || null;
  }
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > MAX_BATCH_SIZE) {
    fail(`operations must contain between 1 and ${MAX_BATCH_SIZE} items.`, 'INVALID_BATCH_SIZE', 400);
  }

  const mutations = require('./aiCrmMutations');
  const normalizedOps = [];
  const seenTargets = new Set();
  const seenCreatePhones = new Set();

  for (let i = 0; i < operations.length; i++) {
    const raw = operations[i];
    if (!isPlainObject(raw)) fail(`Operation #${i + 1} must be an object.`, 'INVALID_BATCH_OPERATION', 400);
    const opType = typeof raw.type === 'string' ? raw.type.trim() : '';
    if (!opType) fail(`Operation #${i + 1} is missing type.`, 'INVALID_BATCH_OPERATION', 400);

    if (isProhibitedRequest(opType, opType)) {
      fail(`Operation #${i + 1} (${opType}) is strictly prohibited over MCP.`, 'PROHIBITED_ACTION', 403);
    }
    if (!Object.hasOwn(MCP_BATCH_OP_TYPES, opType)) {
      fail(`Operation #${i + 1} type "${opType}" is not supported in batch approval. Allowed types: ${Object.keys(MCP_BATCH_OP_TYPES).join(', ')}.`, 'UNSUPPORTED_BATCH_OPERATION', 400);
    }
    const capabilityKey = MCP_BATCH_OP_TYPES[opType];
    const { type: _dropType, ...fields } = raw;

    if (opType === 'update_customer' || opType === 'update_lead') {
      let cleanInput;
      try {
        cleanInput = mutations.normalizeInput(capabilityKey, fields);
      } catch (err) {
        fail(`Operation #${i + 1} invalid: ${err.message}`, 'INVALID_BATCH_OPERATION', 400);
      }
      if (seenTargets.has(cleanInput.customerId)) {
        fail(`Conflicting batch operations target the same record (${cleanInput.customerId}). Combine changes into one operation.`, 'CONFLICTING_BATCH_TARGETS', 400);
      }
      seenTargets.add(cleanInput.customerId);
      normalizedOps.push({ seq: i + 1, type: opType, capabilityKey, input: cleanInput, isMutation: true });
    } else {
      const isLead = opType === 'create_lead';
      const allowedKeys = new Set(['name', 'phone', 'email', 'notes', 'altPhone', ...(isLead ? ['leadSource', 'interestedService', 'leadStage'] : [])]);
      const extraKeys = Object.keys(fields).filter((k) => !allowedKeys.has(k));
      if (extraKeys.length > 0) {
        fail(`Operation #${i + 1} contains unsupported field(s): ${extraKeys.join(', ')}`, 'INVALID_BATCH_OPERATION', 400);
      }
      if (typeof fields.name !== 'string' || !fields.name.trim() || fields.name.length > 120) {
        fail(`Operation #${i + 1} requires a valid name (1–120 chars).`, 'INVALID_BATCH_OPERATION', 400);
      }
      if (!isLead && (typeof fields.phone !== 'string' || !fields.phone.trim())) {
        fail(`Operation #${i + 1} (create_customer) requires a valid mobile number.`, 'INVALID_BATCH_OPERATION', 400);
      }
      if (fields.phone) {
        const { normalizeIndianMobile, isValidIndianMobile } = require('../utils/phoneUtils');
        if (!isValidIndianMobile(fields.phone)) {
          fail(`Operation #${i + 1} has an invalid mobile number.`, 'INVALID_BATCH_OPERATION', 400);
        }
        const normPhone = normalizeIndianMobile(fields.phone);
        if (seenCreatePhones.has(normPhone)) {
          fail(`Conflicting batch operations attempt to create multiple records with the same mobile number.`, 'CONFLICTING_BATCH_TARGETS', 400);
        }
        seenCreatePhones.add(normPhone);
      }
      normalizedOps.push({ seq: i + 1, type: opType, capabilityKey, input: fields, isMutation: false });
    }
  }

  const requestDigest = actionDigest({
    kind: 'mcp_batch_prepare_v1',
    executionMode,
    purpose: cleanPurpose,
    operations: normalizedOps.map((o) => ({ seq: o.seq, type: o.type, capabilityKey: o.capabilityKey, input: o.input })),
  });

  return { requestId, executionMode, purpose: cleanPurpose, operations: normalizedOps, requestDigest };
}

/**
 * Authenticates an MCP bearer token inside an active transaction and verifies
 * policy unlocked, epoch, owner superadmin, agent active, BU active, and OAuth grant.
 */
async function authenticateMcpTokenInTx(c, token, { requiredCapabilities = [] } = {}) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    fail('Valid bearer token required', 'UNAUTHORIZED', 401);
  }
  const hash = createHash('sha256').update(token).digest('hex');
  const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
  if (p.rows.length !== 1 || p.rows[0].locked !== false) {
    fail('AI gateway locked by emergency security policy', 'AI_GATEWAY_LOCKED', 403);
  }
  const epoch = p.rows[0].security_epoch;
  const authRes = await c.query(
    `SELECT t.agent_id, t.owner_id, t.business_unit_id, t.auth_mode, t.oauth_grant_id,
            b.name AS unit_name, a.display_name AS agent_name,
            a.permission_scopes AS agent_scopes,
            g.scopes AS grant_scopes
     FROM public.ai_agent_read_tokens t
     JOIN public.ai_agent_connections a ON a.id = t.agent_id
     JOIN public.admin_users u ON u.id = t.owner_id
     JOIN public.business_units b ON b.id = t.business_unit_id
     LEFT JOIN public.ai_oauth_grants g ON g.id = t.oauth_grant_id
     LEFT JOIN public.ai_oauth_clients oc ON oc.client_id = g.client_id
     WHERE t.token_hash = $1
       AND t.independently_authorized = TRUE
       AND t.security_epoch = $2
       AND t.revoked_at IS NULL
       AND t.expires_at > clock_timestamp()
       AND a.status = 'active' AND a.read_enabled = TRUE AND a.verified_owner_auth = TRUE
       AND u.is_active = TRUE AND u.role = 'superadmin'
       AND b.is_active = TRUE
       AND (
         (t.auth_mode = 'temporary_bearer' AND t.oauth_grant_id IS NULL)
         OR (t.auth_mode = 'oauth_access' AND g.id IS NOT NULL
             AND g.agent_id = t.agent_id AND g.owner_id = t.owner_id
             AND g.business_unit_id = t.business_unit_id
             AND g.security_epoch = t.security_epoch
             AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
             AND oc.client_id IS NOT NULL AND oc.revoked_at IS NULL)
       )
     FOR UPDATE OF t, a, u`,
    [hash, epoch]
  );
  const a = authRes.rows[0];
  if (!a) fail('Authorization denied or expired', 'UNAUTHORIZED', 401);

  const agentScopes = new Set(Array.isArray(a.agent_scopes) ? a.agent_scopes : []);
  const grantScopes = new Set(a.auth_mode === 'oauth_access'
    ? (Array.isArray(a.grant_scopes) ? a.grant_scopes : [])
    : agentScopes);

  const missingScopes = [];
  for (const cap of requiredCapabilities) {
    if (!agentScopes.has(cap) || !grantScopes.has(cap)) missingScopes.push(cap);
  }
  if (missingScopes.length > 0) {
    fail(`Missing required permission scope(s): ${missingScopes.join(', ')}`, 'INSUFFICIENT_SCOPE', 403, { requiredScopes: missingScopes });
  }

  if (requiredCapabilities.length > 0) {
    const capRes = await c.query(
      `SELECT capability_key, execution_enabled, lifecycle
       FROM public.ai_capabilities
       WHERE capability_key = ANY($1::text[])`,
      [requiredCapabilities]
    );
    const capMap = new Map(capRes.rows.map((r) => [r.capability_key, r]));
    for (const cap of requiredCapabilities) {
      const row = capMap.get(cap);
      if (!row || row.execution_enabled !== true || row.lifecycle !== 'available') {
        fail(`Capability ${cap} is currently disabled or unavailable.`, 'CAPABILITY_DISABLED', 403);
      }
    }
  }

  return { ...a, securityEpoch: epoch, agentScopes, grantScopes };
}

/**
 * Prepares multiple permitted CRM operations as ONE immutable batch awaiting independent owner approval.
 * NEVER auto-approves, NEVER consumes Trusted Sessions, and queues ONE consolidated owner push alert.
 */
async function prepareBatchFromMcp(db, { token, requestId, executionMode = 'atomic', purpose = null, operations }, env = process.env, deps = {}) {
  if (!isEnabled(env)) fail('Batch approval is disabled by server policy.', 'BATCH_DISABLED', 403);
  if (env.AI_READ_GATEWAY_ENABLED !== 'true' || env.AI_CRM_PROPOSALS_ENABLED !== 'true') {
    fail('CRM proposal gateway is disabled by server policy.', 'PROPOSALS_DISABLED', 403);
  }
  const validated = validateMcpBatchInput({ requestId, executionMode, purpose, operations });
  const hasMutation = validated.operations.some((o) => o.isMutation);
  if (hasMutation && env.AI_CRM_MUTATIONS_ENABLED !== 'true') {
    fail('CRM mutations are disabled by server policy.', 'CRM_MUTATIONS_DISABLED', 403);
  }
  const requiredCapabilities = [...new Set(validated.operations.map((o) => o.capabilityKey))];
  const { buildAction } = require('./aiCrmActions');
  const mutations = require('./aiCrmMutations');
  const ownerPushService = require('./aiOwnerPushService');

  let pendingBatchPushId = null;

  const outcome = await db.withTransaction(async (c) => {
    const auth = await authenticateMcpTokenInTx(c, token, { requiredCapabilities });

    // Idempotency check on (agent_id, external_request_id)
    const existingRes = await c.query(
      `SELECT id, status, effective_risk_tier, execution_mode, item_count, expires_at, request_digest, purpose
       FROM public.ai_action_batches
       WHERE agent_id = $1 AND external_request_id = $2`,
      [auth.agent_id, validated.requestId]
    );
    if (existingRes.rows[0]) {
      const ex = existingRes.rows[0];
      if (!ex.request_digest || !equalDigest(ex.request_digest, validated.requestDigest)) {
        fail('requestId was already used for a different batch payload.', 'IDEMPOTENCY_CONFLICT', 409);
      }
      const itemsRes = await c.query(
        `SELECT i.sequence_number, i.operation_id, i.capability_key, i.risk_tier, o.business_summary
         FROM public.ai_action_batch_items i
         JOIN public.ai_operation_requests o ON o.id = i.operation_id
         WHERE i.batch_id = $1 ORDER BY i.sequence_number ASC`,
        [ex.id]
      );
      const isExpired = ex.status === 'pending_approval' && new Date(ex.expires_at).getTime() <= Date.now();
      return {
        batchId: ex.id,
        status: isExpired ? 'expired' : ex.status,
        approvalRequired: ex.status === 'pending_approval' && !isExpired,
        idempotentReplay: true,
        itemCount: ex.item_count,
        effectiveRiskTier: ex.effective_risk_tier,
        executionMode: ex.execution_mode,
        purpose: ex.purpose || null,
        expiresAt: ex.expires_at,
        businessUnitName: auth.unit_name,
        operations: itemsRes.rows.map((r) => ({
          seq: r.sequence_number,
          operationId: r.operation_id,
          capabilityKey: r.capability_key,
          riskTier: r.risk_tier,
          summary: r.business_summary,
        })),
      };
    }

    // Build, validate, duplicate-check & risk-classify every item independently
    const builtItems = [];
    for (const op of validated.operations) {
      const action = op.isMutation
        ? await mutations.prepare(c, op.capabilityKey, auth.business_unit_id, op.input)
        : buildAction(op.capabilityKey, auth.business_unit_id, op.input);

      // Duplicate phone check for create items (matches single-op propose behavior)
      if (!op.isMutation && action.customer?.phone) {
        const dup = await c.query(
          'SELECT id, name, customer_code, is_lead, deleted_at FROM public.customers WHERE phone = $1 LIMIT 1',
          [action.customer.phone]
        );
        if (dup.rows[0]) {
          const d = dup.rows[0];
          fail(
            `Operation #${op.seq}: A ${d.deleted_at ? 'archived ' : ''}${d.is_lead ? 'lead' : 'customer'} with mobile ${action.customer.phone} already exists (${d.name}${d.customer_code ? ' • ' + d.customer_code : ''}).`,
            'DUPLICATE_CUSTOMER_PHONE',
            409
          );
        }
      }

      const digest = actionDigest(action);
      const cls = classifyAction({ capability: op.capabilityKey, action });
      if (cls.prohibited) fail(`Operation #${op.seq}: ${cls.reason}`, 'PROHIBITED_ACTION', 403);
      if (!cls.batchEligible) {
        fail(`Operation #${op.seq} (${op.type}) requires individual action-specific approval and cannot be batched.`, 'BATCH_POLICY_DENIED', 403);
      }

      builtItems.push({
        seq: op.seq,
        type: op.type,
        capabilityKey: op.capabilityKey,
        action,
        digest,
        classification: cls,
        riskTier: cls.tier,
      });
    }

    const batchRisk = classifyBatch(builtItems.map((it) => ({ capability: it.capabilityKey, classification: it.classification })));
    if (!batchRisk.batchAllowed) {
      fail(batchRisk.reason, 'BATCH_POLICY_DENIED', 403);
    }

    // Create child operation requests & proposals (NEVER auto-executes via trusted session!)
    const createdOps = [];
    for (const it of builtItems) {
      const childReqId = randomUUID();
      const opIns = await c.query(
        `INSERT INTO public.ai_operation_requests(
           agent_id, external_request_id, business_unit_id, actor_admin_id,
           capability_key, business_summary, risk_level, risk_tier, policy_version, status
         ) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending_approval')
         RETURNING id`,
        [
          auth.agent_id,
          childReqId,
          auth.business_unit_id,
          auth.owner_id,
          it.capabilityKey,
          it.action.review.summary,
          it.classification.dbRiskLevel,
          it.riskTier,
          it.classification.policyVersion,
        ]
      );
      const operationId = opIns.rows[0].id;
      await c.query(
        `INSERT INTO public.ai_action_proposals(operation_id, owner_id, action_payload, action_digest)
         VALUES($1, $2, $3::jsonb, $4)`,
        [operationId, auth.owner_id, JSON.stringify(it.action), it.digest]
      );
      await c.query(
        `INSERT INTO public.ai_operation_events(operation_id, event_kind, business_description)
         VALUES($1, 'proposal_created', 'Prepared as part of a batch approval; awaiting independent owner verification')`,
        [operationId]
      );
      createdOps.push({ ...it, operationId });
    }

    const { digest: batchDigest } = computeBatchManifest({
      ownerId: auth.owner_id,
      agentId: auth.agent_id,
      businessUnitId: auth.business_unit_id,
      executionMode: validated.executionMode,
      items: createdOps.map((it) => ({
        operationId: it.operationId,
        capabilityKey: it.capabilityKey,
        actionDigest: it.digest,
        riskTier: it.riskTier,
      })),
    });

    const batchRes = await c.query(
      `WITH ts AS (SELECT clock_timestamp() AS now_ts)
       INSERT INTO public.ai_action_batches(
         owner_id, agent_id, business_unit_id, execution_mode,
         effective_risk_tier, policy_version, batch_digest, item_count, status,
         security_epoch, external_request_id, request_digest, source, purpose,
         created_at, expires_at
       )
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, 'pending_approval', $9, $10, $11, 'mcp', $12,
              ts.now_ts, ts.now_ts + interval '10 minutes'
       FROM ts
       RETURNING id, status, effective_risk_tier, execution_mode, item_count, expires_at, created_at`,
      [
        auth.owner_id,
        auth.agent_id,
        auth.business_unit_id,
        validated.executionMode,
        batchRisk.tier,
        POLICY_VERSION,
        batchDigest,
        createdOps.length,
        auth.securityEpoch,
        validated.requestId,
        validated.requestDigest,
        validated.purpose,
      ]
    );
    const batch = batchRes.rows[0];

    for (const it of createdOps) {
      await c.query(
        `INSERT INTO public.ai_action_batch_items(batch_id, sequence_number, operation_id, capability_key, action_digest, risk_tier)
         VALUES($1, $2, $3, $4, $5, $6)`,
        [batch.id, it.seq, it.operationId, it.capabilityKey, it.digest, it.riskTier]
      );
      await c.query(
        'UPDATE public.ai_operation_requests SET batch_source_id = $2 WHERE id = $1',
        [it.operationId, batch.id]
      );
    }

    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'mcp_batch_prepared', $2)`,
      [
        auth.owner_id,
        `MCP prepared batch (${createdOps.length} operation(s), risk ${batchRisk.tier}, mode ${validated.executionMode}) awaiting owner approval`,
      ]
    );
    await c.query(
      'UPDATE public.ai_agent_connections SET last_used_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = $1',
      [auth.agent_id]
    );

    if (ownerPushService.isEnabled(env)) {
      try {
        const queued = await ownerPushService.queueBatchApprovalNotifications(
          c,
          { ownerId: auth.owner_id, agentId: auth.agent_id, batchId: batch.id, ttlMinutes: 10 },
          env
        );
        if (queued.queued > 0) pendingBatchPushId = batch.id;
      } catch (err) {
        if (err?.code !== '42P01' && err?.code !== '42703') throw err;
      }
    }

    const { deriveSpecificTitle } = require('./aiBusinessReviewPresenter');
    return {
      batchId: batch.id,
      status: batch.status,
      approvalRequired: true,
      itemCount: batch.item_count,
      effectiveRiskTier: batch.effective_risk_tier,
      executionMode: batch.execution_mode,
      purpose: validated.purpose,
      expiresAt: batch.expires_at,
      businessUnitName: auth.unit_name,
      operations: createdOps.map((it) => ({
        seq: it.seq,
        operationId: it.operationId,
        type: it.type,
        capabilityKey: it.capabilityKey,
        riskTier: it.riskTier,
        targetName: it.action.before?.name || it.action.customer?.name || null,
        targetCode: it.action.before?.code || null,
        summary: deriveSpecificTitle(it.capabilityKey, it.action),
        changes: (it.action.review?.changes || []).slice(0, 8),
      })),
    };
  });

  if (pendingBatchPushId) {
    ownerPushService.dispatchPendingBatches(db, { batchId: pendingBatchPushId }, env, deps).catch(() => {});
  }

  return outcome;
}

/**
 * Authorized read-only status & per-operation receipt lookup for MCP `batch_approval_status`.
 */
async function getBatchStatusForMcp(db, { token, batchId }, env = process.env) {
  if (!isEnabled(env)) fail('Batch approval is disabled by server policy.', 'BATCH_DISABLED', 403);
  if (!UUID.test(batchId || '')) fail('Valid batchId UUID is required.', 'INVALID_ID', 400);

  return db.withTransaction(async (c) => {
    const auth = await authenticateMcpTokenInTx(c, token);
    const res = await c.query(
      `SELECT b.id, b.status, b.execution_mode, b.effective_risk_tier, b.item_count,
              b.purpose, b.rejection_reason, b.rejected_at, b.approved_at,
              b.expires_at, b.finished_at, b.created_at, b.receipt, b.recovery_needed,
              (b.status = 'pending_approval' AND b.expires_at <= clock_timestamp()) AS is_expired
       FROM public.ai_action_batches b
       WHERE b.id = $1
         AND b.owner_id = $2
         AND b.agent_id = $3
         AND b.business_unit_id = $4
       LIMIT 1`,
      [batchId, auth.owner_id, auth.agent_id, auth.business_unit_id]
    );
    const b = res.rows[0];
    if (!b) fail('Batch not found or not authorized for this connection.', 'BATCH_NOT_FOUND', 404);

    const itemsRes = await c.query(
      `SELECT i.sequence_number, i.operation_id, i.capability_key, i.risk_tier,
              i.item_status, i.error_message, i.receipt, i.executed_at,
              o.business_summary
       FROM public.ai_action_batch_items i
       JOIN public.ai_operation_requests o ON o.id = i.operation_id
       WHERE i.batch_id = $1
       ORDER BY i.sequence_number ASC`,
      [batchId]
    );

    const effectiveStatus = b.is_expired ? 'expired' : b.status;
    const completedCount = itemsRes.rows.filter((x) => x.item_status === 'completed').length;
    const failedCount = itemsRes.rows.filter((x) => x.item_status === 'failed').length;
    const skippedCount = itemsRes.rows.filter((x) => x.item_status === 'skipped').length;

    return {
      batchId: b.id,
      status: effectiveStatus,
      executionMode: b.execution_mode,
      effectiveRiskTier: b.effective_risk_tier,
      itemCount: b.item_count,
      completedCount,
      failedCount,
      skippedCount,
      purpose: b.purpose || null,
      rejectionReason: b.rejection_reason || null,
      expiresAt: b.expires_at,
      approvedAt: b.approved_at,
      finishedAt: b.finished_at,
      createdAt: b.created_at,
      recoveryNeeded: Boolean(b.recovery_needed),
      rollbackReceipt: b.receipt?.rolledBack ? b.receipt : null,
      operations: itemsRes.rows.map((it) => ({
        seq: it.sequence_number,
        operationId: it.operation_id,
        capabilityKey: it.capability_key,
        riskTier: it.risk_tier,
        status: effectiveStatus === 'expired' && it.item_status === 'pending' ? 'expired' : it.item_status,
        summary: it.business_summary,
        receipt: it.receipt || null,
        error: it.error_message || null,
        executedAt: it.executed_at || null,
      })),
    };
  });
}

/**
 * Paginated, strictly scoped, read-only list of pending batches for MCP `list_pending_batch_approvals`.
 */
async function listPendingBatchesForMcp(db, { token, limit = 10, offset = 0 } = {}, env = process.env) {
  if (!isEnabled(env)) fail('Batch approval is disabled by server policy.', 'BATCH_DISABLED', 403);
  const safeLimit = Math.max(1, Math.min(25, Number.isInteger(Number(limit)) ? Number(limit) : 10));
  const safeOffset = Math.max(0, Number.isInteger(Number(offset)) ? Number(offset) : 0);

  return db.withTransaction(async (c) => {
    const auth = await authenticateMcpTokenInTx(c, token);
    const countRes = await c.query(
      `SELECT COUNT(*)::int AS total
       FROM public.ai_action_batches
       WHERE owner_id = $1 AND agent_id = $2 AND business_unit_id = $3
         AND status = 'pending_approval' AND expires_at > clock_timestamp()`,
      [auth.owner_id, auth.agent_id, auth.business_unit_id]
    );
    const res = await c.query(
      `SELECT id, status, execution_mode, effective_risk_tier, item_count, purpose, created_at, expires_at
       FROM public.ai_action_batches
       WHERE owner_id = $1 AND agent_id = $2 AND business_unit_id = $3
         AND status = 'pending_approval' AND expires_at > clock_timestamp()
       ORDER BY created_at DESC
       LIMIT $4 OFFSET $5`,
      [auth.owner_id, auth.agent_id, auth.business_unit_id, safeLimit, safeOffset]
    );
    return {
      totalCount: countRes.rows[0]?.total || 0,
      limit: safeLimit,
      offset: safeOffset,
      batches: res.rows.map((b) => ({
        batchId: b.id,
        status: b.status,
        executionMode: b.execution_mode,
        effectiveRiskTier: b.effective_risk_tier,
        itemCount: b.item_count,
        purpose: b.purpose || null,
        createdAt: b.created_at,
        expiresAt: b.expires_at,
      })),
    };
  });
}

/**
 * Full business-readable review for the owner mobile batch approval screen & Admin Portal.
 * Verifies batch manifest digest integrity and item proposal digests; never mutates payload.
 */
async function getBatchReview(db, auth, batchId, env = process.env) {
  const who = ownerIdentity(auth);
  if (!UUID.test(batchId || '')) fail('Invalid batch ID', 'INVALID_ID', 400);
  const { presentApprovalReview, presentBatch, STATUS_LABELS } = require('./aiBusinessReviewPresenter');
  const { MAX_REMINDERS_PER_OPERATION, REMINDER_COOLDOWN_SECONDS } = require('./aiOwnerPushService');

  const bRes = await db.query(
    `SELECT b.id, b.owner_id, b.agent_id, b.business_unit_id, b.execution_mode,
            b.effective_risk_tier, b.policy_version, b.batch_digest, b.item_count,
            b.status, b.security_epoch, b.approved_at, b.expires_at, b.finished_at,
            b.receipt, b.created_at, b.recovery_needed,
            b.source, b.purpose, b.rejection_reason, b.rejected_at,
            (b.status = 'pending_approval' AND b.expires_at <= clock_timestamp()) AS batch_expired,
            a.display_name AS agent_name, bu.name AS business_unit_name,
            p.locked, p.security_epoch AS current_epoch,
            EXISTS(SELECT 1 FROM public.ai_owner_credentials k WHERE k.owner_id = b.owner_id AND k.revoked_at IS NULL) AS has_key
     FROM public.ai_action_batches b
     JOIN public.ai_agent_connections a ON a.id = b.agent_id
     JOIN public.business_units bu ON bu.id = b.business_unit_id
     CROSS JOIN public.ai_owner_security_policy p
     WHERE b.id = $1 AND b.owner_id = $2 AND p.singleton = TRUE`,
    [batchId, who.ownerId]
  );
  const batch = bRes.rows[0];
  if (!batch) fail('Batch approval request not found for this owner.', 'BATCH_NOT_FOUND', 404);

  const itemsRes = await db.query(
    `SELECT i.id AS item_id, i.sequence_number, i.operation_id, i.capability_key,
            i.action_digest, i.risk_tier, i.item_status, i.error_message, i.receipt, i.executed_at,
            o.business_summary, o.status AS op_status, o.occurred_at,
            pr.action_payload, pr.action_digest AS proposal_digest
     FROM public.ai_action_batch_items i
     JOIN public.ai_operation_requests o ON o.id = i.operation_id
     JOIN public.ai_action_proposals pr ON pr.operation_id = i.operation_id
     WHERE i.batch_id = $1
     ORDER BY i.sequence_number ASC`,
    [batchId]
  );

  // Verify manifest digest integrity
  const { digest: recomputed } = computeBatchManifest({
    ownerId: batch.owner_id,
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
  const digestValid =
    itemsRes.rows.length === Number(batch.item_count) &&
    equalDigest(recomputed, batch.batch_digest) &&
    itemsRes.rows.every((it) => equalDigest(it.action_digest, it.proposal_digest) && equalDigest(actionDigest(it.action_payload), it.action_digest));

  const epochValid = String(batch.security_epoch) === String(batch.current_epoch);
  const expired = batch.batch_expired === true || (batch.status === 'pending_approval' && new Date(batch.expires_at).getTime() <= Date.now());
  const effectiveStatus = expired ? 'expired' : batch.status;

  const reviewedItems = [];
  let hasBlockedOrStale = false;
  for (const it of itemsRes.rows) {
    const cls = classifyAction({ capability: it.capability_key, action: it.action_payload });
    const presented = await presentApprovalReview({
      db,
      operationId: it.operation_id,
      capabilityKey: it.capability_key,
      actionPayload: it.action_payload,
      actionDigestHex: it.action_digest,
      risk: cls,
      status: it.item_status === 'completed' ? 'completed' : it.item_status === 'failed' ? 'failed' : it.item_status === 'skipped' ? 'blocked' : batch.status,
      approvalValid: null,
      approvalExpired: expired,
      businessUnitId: batch.business_unit_id,
      businessUnitName: batch.business_unit_name,
      agentName: batch.agent_name,
      occurredAt: it.occurred_at,
      expiresAt: batch.expires_at,
      finishedAt: it.executed_at,
      rawReceipt: it.receipt,
      latestEvent: it.error_message ? { event_kind: 'crm_execution_failed', business_description: it.error_message } : null,
    });
    if (presented.businessReview.staleSnapshot || presented.businessReview.targetMissing || cls.prohibited || !cls.batchEligible) {
      hasBlockedOrStale = true;
    }
    reviewedItems.push({
      seq: it.sequence_number,
      operationId: it.operation_id,
      itemStatus: it.item_status,
      riskTier: it.risk_tier,
      errorMessage: it.error_message || null,
      receipt: it.receipt || null,
      businessReview: presented.businessReview,
      businessReceipt: presented.businessReceipt,
      technicalDetails: presented.technicalDetails,
    });
  }

  let reminderMeta = {
    reminderCount: 0,
    maxReminders: MAX_REMINDERS_PER_OPERATION,
    cooldownUntil: null,
    canRemind: batch.status === 'pending_approval' && !expired && batch.locked === false,
  };
  if (batch.status === 'pending_approval') {
    try {
      const remRes = await db.query(
        `SELECT COALESCE(MAX(reminder_number), 0)::int AS max_seq, MAX(created_at) AS last_at
         FROM public.ai_owner_batch_push_reminders
         WHERE batch_id = $1 AND owner_id = $2`,
        [batchId, who.ownerId]
      );
      const count = Number(remRes.rows[0]?.max_seq || 0);
      const lastAt = remRes.rows[0]?.last_at ? new Date(remRes.rows[0].last_at) : null;
      const cooldownUntilMs = lastAt ? lastAt.getTime() + REMINDER_COOLDOWN_SECONDS * 1000 : 0;
      reminderMeta = {
        reminderCount: count,
        maxReminders: MAX_REMINDERS_PER_OPERATION,
        cooldownUntil: cooldownUntilMs > Date.now() ? new Date(cooldownUntilMs).toISOString() : null,
        canRemind: !expired && batch.locked === false && count < MAX_REMINDERS_PER_OPERATION && cooldownUntilMs <= Date.now(),
      };
    } catch {}
  }

  const bp = presentBatch({
    ...batch,
    status: effectiveStatus,
    items: itemsRes.rows.map((it) => ({
      seq: it.sequence_number,
      operationId: it.operation_id,
      capabilityKey: it.capability_key,
      riskTier: it.risk_tier,
      itemStatus: it.item_status,
      errorMessage: it.error_message,
      receipt: it.receipt,
      review: it.action_payload?.review,
    })),
  });

  const canApprove =
    isEnabled(env) &&
    env.AI_CRM_EXECUTION_ENABLED === 'true' &&
    batch.status === 'pending_approval' &&
    !expired &&
    epochValid &&
    digestValid &&
    !hasBlockedOrStale &&
    batch.locked === false &&
    batch.has_key === true;

  return {
    batchId: batch.id,
    status: batch.status,
    effectiveStatus,
    statusLabel: STATUS_LABELS[effectiveStatus] || effectiveStatus,
    source: batch.source || 'admin',
    purpose: batch.purpose || null,
    executionMode: batch.execution_mode,
    executionModeShort: bp.executionModeShort,
    executionModeLabel: bp.executionModeLabel,
    effectiveRiskTier: batch.effective_risk_tier,
    riskLabel: bp.riskLabel,
    itemCount: batch.item_count,
    completedCount: bp.completedCount,
    failedCount: bp.failedCount,
    skippedCount: bp.skippedCount,
    businessUnitName: batch.business_unit_name,
    agentName: batch.agent_name,
    createdAt: batch.created_at,
    expiresAt: batch.expires_at,
    finishedAt: batch.finished_at,
    rejectedAt: batch.rejected_at || null,
    rejectionReason: batch.rejection_reason || null,
    receipt: batch.receipt || null,
    recoveryNeeded: Boolean(batch.recovery_needed),
    locked: batch.locked === true,
    digestValid,
    epochValid,
    expired,
    hasBlockedOrStale,
    approvalEnabled: canApprove,
    reminderMeta,
    items: reviewedItems,
    technicalDetails: {
      batchId: batch.id,
      batchDigestPrefix: String(batch.batch_digest || '').slice(0, 12),
      executionMode: batch.execution_mode,
      effectiveRiskTier: batch.effective_risk_tier,
      policyVersion: batch.policy_version,
      securityEpoch: batch.security_epoch,
      digestValid,
      epochValid,
      source: batch.source || 'admin',
    },
  };
}

module.exports = {
  MAX_BATCH_SIZE,
  MCP_BATCH_OP_TYPES,
  BATCH_ELIGIBLE_SCOPES,
  isEnabled,
  computeBatchManifest,
  validateMcpBatchInput,
  createBatch,
  prepareBatchFromMcp,
  getBatchStatusForMcp,
  listPendingBatchesForMcp,
  getBatchReview,
  excludeItems,
  cancelBatch,
  rejectBatch,
  listBatches,
  recoverInterruptedBatches,
  beginBatchApproval,
  verifyAndExecuteBatch,
};
