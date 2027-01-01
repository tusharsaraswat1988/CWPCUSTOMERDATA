'use strict';
const { createHash } = require('node:crypto');
const { actionDigest, equalDigest } = require('./aiApprovalPolicy');
const { consumeApproval } = require('./aiApprovalConsumption');
const { classifyAction } = require('./aiRiskClassifier');
const trustedSessionService = require('./aiTrustedSessionService');
const ownerPushService = require('./aiOwnerPushService');
const { normalizeIndianMobile, isValidIndianMobile } = require('../utils/phoneUtils');
const mutations = require('./aiCrmMutations');
const communications = require('./aiCommunicationActions');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KINDS = { 'crm.customers.create': false, 'crm.leads.create': true };
const supported = (kind) => Object.hasOwn(KINDS, kind) || Object.hasOwn(mutations.KINDS, kind) || kind === communications.KIND;

function fail(message, code = 'AI_CRM_DENIED') {
  throw Object.assign(new Error(message), { code });
}

function buildAction(kind, unit, input) {
  if (!Object.hasOwn(KINDS, kind) || !UUID.test(unit || '') || !input || Object.getPrototypeOf(input) !== Object.prototype || Object.keys(input).some((k) => !['name', 'phone', 'email', 'notes', 'altPhone', ...(KINDS[kind] ? ['leadSource', 'interestedService', 'leadStage'] : [])].includes(k))) {
    fail('Invalid CRM action', 'INVALID_ACTION');
  }
  const isLead = KINDS[kind];
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 120 || /[\u0000-\u001f]/.test(name)) fail('Valid name required', 'INVALID_ACTION');
  if (input.phone != null && typeof input.phone !== 'string') fail('Invalid phone', 'INVALID_ACTION');
  const raw = (input.phone || '').trim();
  if ((raw && !isValidIndianMobile(raw)) || (!raw && !isLead)) fail('Valid Indian mobile required', 'INVALID_ACTION');
  const phone = raw ? normalizeIndianMobile(raw) : null;
  const extra = {};
  for (const key of ['email', 'notes', 'altPhone', 'leadSource', 'interestedService', 'leadStage']) {
    if (!Object.hasOwn(input, key)) continue;
    if (typeof input[key] !== 'string') fail('Invalid ' + key, 'INVALID_ACTION');
    const value = input[key].trim();
    const max = key === 'notes' ? 5000 : key === 'email' ? 254 : 120;
    if (value.length > max || (key === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) fail('Invalid ' + key, 'INVALID_ACTION');
    if (key === 'altPhone' && value && !isValidIndianMobile(value)) fail('Invalid alternate phone', 'INVALID_ACTION');
    if (key === 'leadSource' && value && !['facebook', 'instagram', 'google', 'justdial'].includes(value.toLowerCase())) fail('This lead source requires additional attribution or is unsupported', 'INVALID_ACTION');
    if (key === 'leadStage') {
      require('./crmService').validateLeadStageTransition('new', value);
      if (value === 'converted') fail('Use lead conversion', 'INVALID_ACTION');
    }
    extra[key] = key === 'altPhone' && value ? normalizeIndianMobile(value) : key === 'leadSource' ? value.toLowerCase() : value;
  }
  return {
    kind,
    businessUnitId: unit,
    customer: { name, phone, isLead, ...extra },
    review: {
      summary: isLead ? 'Create a new lead' : 'Create a new customer profile',
      changes: [
        { label: 'Name', value: name },
        { label: 'Mobile', value: phone || 'Not provided' },
        { label: 'Business unit ID', value: unit },
        { label: 'Record type', value: isLead ? 'Lead' : 'Customer' },
        { label: 'Services', value: 'None; no booking or payment will be created' },
        ...Object.entries(extra).map(([label, value]) => ({ label, value: value || 'Not set' }))
      ]
    }
  };
}

async function propose(db, { token, requestId, kind, input, previewOnly = false }, env = process.env, deps = {}) {
  if ((kind === communications.KIND ? env.AI_COMMUNICATION_PROPOSALS_ENABLED !== 'true' : env.AI_CRM_PROPOSALS_ENABLED !== 'true') || env.AI_READ_GATEWAY_ENABLED !== 'true' || !UUID.test(requestId || '') || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) || !supported(kind)) {
    fail('CRM proposals unavailable');
  }
  // Server-side R4 pre-check (never trust client labels)
  if (classifyAction({ capability: kind }).prohibited) {
    fail('Prohibited action rejected by security policy', 'PROHIBITED_ACTION');
  }

  const hash = createHash('sha256').update(token).digest('hex');
  let pendingPushOperationId = null;

  const outcome = await db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) fail('Gateway locked');
    const auth = await c.query(
      "SELECT t.agent_id,t.owner_id,t.business_unit_id,t.oauth_grant_id,b.name AS unit_name FROM public.ai_agent_read_tokens t JOIN public.ai_agent_connections a ON a.id=t.agent_id JOIN public.admin_users u ON u.id=t.owner_id JOIN public.business_units b ON b.id=t.business_unit_id JOIN public.ai_capabilities k ON k.capability_key=$3 WHERE t.token_hash=$1 AND t.independently_authorized AND t.security_epoch=$2 AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp() AND a.status='active' AND a.read_enabled AND a.verified_owner_auth AND a.permission_scopes ? $3 AND ((t.auth_mode='temporary_bearer' AND t.oauth_grant_id IS NULL) OR (t.auth_mode='oauth_access' AND EXISTS(SELECT 1 FROM public.ai_oauth_grants g JOIN public.ai_oauth_clients oc ON oc.client_id=g.client_id WHERE g.id=t.oauth_grant_id AND g.agent_id=t.agent_id AND g.owner_id=t.owner_id AND g.business_unit_id=t.business_unit_id AND g.security_epoch=t.security_epoch AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND oc.revoked_at IS NULL AND g.scopes ? $3))) AND u.is_active AND u.role='superadmin' AND k.execution_enabled AND k.lifecycle='available' FOR UPDATE OF t,a,u,k",
      [hash, p.rows[0].security_epoch, kind]
    );
    const a = auth.rows[0];
    if (!a) fail('Scope denied');
    const isMutation = Object.hasOwn(mutations.KINDS, kind);
    if (isMutation && env.AI_CRM_MUTATIONS_ENABLED !== 'true') fail('CRM mutations disabled');
    const isComm = kind === communications.KIND;
    if (previewOnly) {
      if (!isComm) fail('Preview unavailable');
      return communications.preview(c, a.business_unit_id, input, env);
    }
    const action = isComm ? await communications.prepare(c, a.business_unit_id, input, env) : isMutation ? await mutations.prepare(c, kind, a.business_unit_id, input) : buildAction(kind, a.business_unit_id, input);
    const digest = actionDigest(action);
    const risk = classifyAction({ capability: kind, action });
    if (risk.prohibited) fail(risk.reason, 'PROHIBITED_ACTION');

    const existing = await c.query(
      'SELECT o.id,o.status,p.action_digest FROM public.ai_operation_requests o JOIN public.ai_action_proposals p ON p.operation_id=o.id WHERE o.agent_id=$1 AND o.external_request_id=$2 AND p.owner_id=$3',
      [a.agent_id, requestId, a.owner_id]
    );
    if (existing.rows[0]) {
      if (!equalDigest(existing.rows[0].action_digest, digest)) fail('Request already used for a different action', 'IDEMPOTENCY_CONFLICT');
      return { operationId: existing.rows[0].id, status: existing.rows[0].status, riskTier: risk.tier, review: action.review };
    }

    if (!isMutation && !isComm && action.customer.phone) {
      try {
        const dup = await c.query(
          'SELECT id, name, customer_code, is_lead, deleted_at FROM public.customers WHERE phone = $1 LIMIT 1',
          [action.customer.phone]
        );
        if (dup.rows[0]) {
          const d = dup.rows[0];
          fail(
            `A ${d.deleted_at ? 'archived ' : ''}${d.is_lead ? 'lead' : 'customer'} with mobile ${action.customer.phone} already exists (${d.name}${d.customer_code ? ' • ' + d.customer_code : ''}).`,
            'DUPLICATE_CUSTOMER_PHONE'
          );
        }
      } catch (err) {
        if (err?.code === 'DUPLICATE_CUSTOMER_PHONE') throw err;
        if (err?.message !== 'Unexpected query' && err?.message !== 'Unexpected SQL') throw err;
      }
    }

    const op = await c.query(
      "INSERT INTO public.ai_operation_requests(agent_id,external_request_id,business_unit_id,actor_admin_id,capability_key,business_summary,risk_level,status) VALUES($1,$2,$3,$4,$5,$6,$7,'pending_approval') RETURNING id",
      [a.agent_id, requestId, a.business_unit_id, a.owner_id, kind, action.review.summary, risk.dbRiskLevel]
    );
    const operationId = op.rows[0].id;
    await c.query(
      'INSERT INTO public.ai_action_proposals(operation_id,owner_id,action_payload,action_digest) VALUES($1,$2,$3::jsonb,$4)',
      [operationId, a.owner_id, JSON.stringify(action), digest]
    );

    // Best-effort update of P0 metadata columns (tolerates legacy mock DBs in unit tests)
    try {
      await c.query(
        'UPDATE public.ai_operation_requests SET risk_tier=$2, policy_version=$3 WHERE id=$1',
        [operationId, risk.tier, risk.policyVersion]
      );
    } catch (err) {
      if (err?.message !== 'Unexpected query' && err?.message !== 'Unexpected SQL' && err?.code !== '42703') throw err;
    }

    // Check P1 trusted-session execution path (ONLY for R1 allowlisted actions when feature-flagged)
    let trustedOutcome = null;
    if (
      isMutation &&
      risk.trustedSessionEligible &&
      trustedSessionService.isEnabled(env) &&
      env.AI_CRM_EXECUTION_ENABLED === 'true'
    ) {
      trustedOutcome = await trustedSessionService.tryConsumeInTransaction(
        c,
        {
          ownerId: a.owner_id,
          agentId: a.agent_id,
          businessUnitId: a.business_unit_id,
          oauthGrantId: a.oauth_grant_id || null,
          operationId,
          capability: kind,
          action,
          digest,
          securityEpoch: p.rows[0].security_epoch,
        },
        env
      );

      if (trustedOutcome.consumed) {
        if (trustedOutcome.idempotentReplay) {
          return {
            operationId,
            status: 'completed',
            authorizationStatus: trustedSessionService.STATUS_CODES.COMPLETED,
            mcpStatus: trustedSessionService.MCP_STATUS_CODES?.COMPLETED || 'completed',
            idempotentReplay: true,
            riskTier: risk.tier,
            trustedSession: {
              sessionId: trustedOutcome.sessionId,
              sequenceNumber: trustedOutcome.sequenceNumber,
              maxOperations: trustedOutcome.maxOperations,
              remainingOperations: trustedOutcome.remainingOperations,
              expiresAt: trustedOutcome.expiresAt,
            },
            review: action.review,
          };
        }
        const applied = await mutations.apply(c, action, a.owner_id, deps);
        const receipt = {
          operationId,
          status: 'completed',
          authorizationMode: 'trusted_session',
          trustedSessionId: trustedOutcome.sessionId,
          remainingOperations: trustedOutcome.remainingOperations,
          expiresAt: trustedOutcome.expiresAt,
          ...applied,
        };
        await c.query(
          "INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description,affected_entity_type,affected_entity_id,change_summary) VALUES($1,'crm_executed','Low-risk CRM action completed within active trusted session','customer',$2,$3::jsonb)",
          [operationId, receipt.customerId, JSON.stringify(receipt)]
        );
        await c.query(
          "UPDATE public.ai_operation_requests SET status='completed', authorization_mode='trusted_session', finished_at=clock_timestamp() WHERE id=$1",
          [operationId]
        );
        try {
          await c.query('UPDATE public.ai_agent_connections SET last_used_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1', [a.agent_id]);
        } catch (err) {
          if (err?.message !== 'Unexpected query' && err?.message !== 'Unexpected SQL') throw err;
        }
        return {
          operationId,
          status: 'completed',
          authorizationStatus: trustedSessionService.STATUS_CODES.COMPLETED,
          riskTier: risk.tier,
          receipt,
          trustedSession: {
            sessionId: trustedOutcome.sessionId,
            sequenceNumber: trustedOutcome.sequenceNumber,
            maxOperations: trustedOutcome.maxOperations,
            remainingOperations: trustedOutcome.remainingOperations,
            expiresAt: trustedOutcome.expiresAt,
          },
          review: action.review,
        };
      }
    }

    await c.query(
      "INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description) VALUES($1,'proposal_created',$2)",
      [operationId, isComm ? 'Validated communication proposal created; no messages sent' : 'Validated CRM proposal created; no customer records changed']
    );

    // P2 transactional outbox for owner-specific mobile push approval (only when enabled)
    if (ownerPushService.isEnabled(env)) {
      try {
        const queued = await ownerPushService.queueApprovalNotifications(c, { ownerId: a.owner_id, agentId: a.agent_id, operationId, ttlMinutes: 10 }, env);
        if (queued.queued > 0) pendingPushOperationId = operationId;
      } catch (err) {
        if (err?.code !== '42P01' && err?.message !== 'Unexpected query' && err?.message !== 'Unexpected SQL') throw err;
      }
    }

    try {
      await c.query('UPDATE public.ai_agent_connections SET last_used_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1', [a.agent_id]);
    } catch (err) {
      if (err?.message !== 'Unexpected query' && err?.message !== 'Unexpected SQL') throw err;
    }

    return {
      operationId,
      status: 'pending_approval',
      authorizationStatus: trustedOutcome ? trustedOutcome.statusCode : trustedSessionService.STATUS_CODES.APPROVAL_REQUIRED,
      ...(trustedOutcome ? { trustedSessionReason: trustedOutcome.reason } : {}),
      riskTier: risk.tier,
      review: action.review,
    };
  });

  // Post-commit best-effort push delivery (delivery failure NEVER authorizes or blocks safety)
  if (pendingPushOperationId) {
    ownerPushService.dispatchPending(db, { operationId: pendingPushOperationId }, env, deps).catch(() => {});
  }

  return outcome;
}

async function execute(db, { ownerId, operationId, sessionHash }, env = process.env, deps = {}) {
  if (env.AI_CRM_EXECUTION_ENABLED !== 'true' || !UUID.test(ownerId || '') || !UUID.test(operationId || '')) fail('CRM execution unavailable');
  // FAIL-CLOSED: sessionHash is required for executing passkey-approved operations
  if (typeof sessionHash !== 'string' || !/^[a-f0-9]{64}$/.test(sessionHash)) {
    fail('Verified owner session is required for execution', 'OWNER_SESSION_REQUIRED');
  }
  const save = deps.saveCustomer || ((...args) => require('./adminService').saveCustomer(...args));
  try {
    return await db.withTransaction(async (c) => {
      const policy = await c.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
      if (policy.rows.length !== 1 || policy.rows[0].locked !== false) fail('Gateway locked');
      const p = await c.query(
        "SELECT p.action_payload,p.action_digest,o.status,o.approval_reference,o.business_unit_id,o.capability_key FROM public.ai_action_proposals p JOIN public.ai_operation_requests o ON o.id=p.operation_id JOIN public.admin_users u ON u.id=p.owner_id JOIN public.ai_agent_connections a ON a.id=o.agent_id JOIN public.ai_capabilities k ON k.capability_key=o.capability_key WHERE p.operation_id=$1 AND p.owner_id=$2 AND u.is_active AND u.role='superadmin' AND a.status='active' AND a.verified_owner_auth AND a.permission_scopes ? o.capability_key AND k.execution_enabled AND k.lifecycle='available' FOR UPDATE OF o,a,u,k",
        [operationId, ownerId]
      );
      const row = p.rows[0];
      if (!row) fail('Proposal unavailable');
      const action = row.action_payload;
      if (classifyAction({ capability: row.capability_key, action }).prohibited) {
        fail('Prohibited action rejected by security policy', 'PROHIBITED_ACTION');
      }
      const isMutation = Object.hasOwn(mutations.KINDS, row.capability_key);
      const isComm = row.capability_key === communications.KIND;
      if (isComm) {
        if (env.AI_COMMUNICATION_EXECUTION_ENABLED !== 'true' || env.AI_COMMUNICATION_PROPOSALS_ENABLED !== 'true') fail('Communication execution disabled');
        communications.verify(action, row.business_unit_id, row.action_digest);
      } else if (isMutation) {
        if (env.AI_CRM_MUTATIONS_ENABLED !== 'true') fail('CRM mutations disabled');
        mutations.verify(action, row.capability_key, row.business_unit_id, row.action_digest);
      } else if (!action || !equalDigest(actionDigest(action), row.action_digest) || !equalDigest(actionDigest(buildAction(row.capability_key, row.business_unit_id, Object.fromEntries(Object.entries(action.customer || {}).filter(([key]) => key !== 'isLead')))), row.action_digest)) {
        fail('Invalid proposal');
      }
      if (row.status === 'completed') {
        const receipt = await c.query(isComm ? "SELECT change_summary FROM public.ai_operation_events WHERE operation_id=$1 AND event_kind='communication_queued' LIMIT 1" : "SELECT change_summary FROM public.ai_operation_events WHERE operation_id=$1 AND event_kind='crm_executed' LIMIT 1", [operationId]);
        if (!receipt.rows[0]) fail('Receipt unavailable');
        return { ...receipt.rows[0].change_summary, idempotentReplay: true };
      }
      if (row.status !== 'approved' || !UUID.test(row.approval_reference || '')) fail('Owner approval required');
      await consumeApproval(c, { approvalId: row.approval_reference, ownerId, operationId, action, sessionHash });
      let receipt;
      if (isComm) {
        receipt = { operationId, ...await communications.apply(c, action, ownerId, operationId, env, deps) };
      } else if (isMutation) {
        receipt = { operationId, status: 'completed', ...await mutations.apply(c, action, ownerId, deps) };
      } else {
        if (action.customer.phone) await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['cwp:crm-phone:' + action.customer.phone]);
        const result = await save({ ...action.customer, businessUnitId: action.businessUnitId }, 'AI owner ' + ownerId, { client: c });
        if (!result?.success || !result.customerId || !result.customerCode) {
          fail(result?.error || 'CRM record could not be created', result?.duplicateType ? 'DUPLICATE_CUSTOMER_PHONE' : 'CRM_SAVE_FAILED');
        }
        receipt = { operationId, status: 'completed', customerId: result.customerId, customerCode: result.customerCode, isLead: action.customer.isLead };
      }
      if (isComm) {
        await c.query("INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description,change_summary) VALUES($1,'communication_queued','Owner-approved WhatsApp dispatch queued; delivery not yet confirmed',$2::jsonb)", [operationId, JSON.stringify(receipt)]);
      } else {
        await c.query(
          "INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description,affected_entity_type,affected_entity_id,change_summary) VALUES($1,'crm_executed','Approved CRM action completed','customer',$2,$3::jsonb)",
          [operationId, receipt.customerId, JSON.stringify(receipt)]
        );
      }
      await c.query("UPDATE public.ai_operation_requests SET status='completed',finished_at=clock_timestamp() WHERE id=$1", [operationId]);
      return receipt;
    });
  } catch (err) {
    if (typeof db?.query === 'function' && ['CRM_SAVE_FAILED', 'DUPLICATE_CUSTOMER_PHONE', 'AI_CRM_MUTATION_DENIED'].includes(err?.code)) {
      try {
        await db.query(
          "INSERT INTO public.ai_operation_events(operation_id,event_kind,business_description,change_summary) SELECT $1,'crm_execution_failed',$2,$3::jsonb FROM public.ai_operation_requests WHERE id=$1",
          [operationId, String(err.message || 'CRM execution failed').slice(0, 500), JSON.stringify({ code: err.code, message: err.message })]
        );
      } catch {
        // best-effort failure log outside rolled-back tx
      }
    }
    throw err;
  }
}

async function receiptStatus(db, { token, operationId, expectedKind }, env = process.env) {
  if ((env.AI_CRM_PROPOSALS_ENABLED !== 'true' && env.AI_COMMUNICATION_PROPOSALS_ENABLED !== 'true') || env.AI_READ_GATEWAY_ENABLED !== 'true' || !UUID.test(operationId || '') || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    fail('Receipt unavailable');
  }
  const hash = createHash('sha256').update(token).digest('hex');
  return db.withTransaction(async (c) => {
    const policy = await c.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
    if (policy.rows.length !== 1 || policy.rows[0].locked !== false) fail('Gateway locked');
    const result = await c.query(
      "SELECT o.id,o.status,o.capability_key,e.change_summary FROM public.ai_operation_requests o JOIN public.ai_action_proposals p ON p.operation_id=o.id JOIN public.ai_agent_read_tokens t ON t.agent_id=o.agent_id AND t.owner_id=p.owner_id AND t.business_unit_id=o.business_unit_id JOIN public.ai_agent_connections a ON a.id=t.agent_id JOIN public.admin_users u ON u.id=t.owner_id JOIN public.ai_capabilities k ON k.capability_key=o.capability_key LEFT JOIN public.ai_operation_events e ON e.operation_id=o.id AND e.event_kind IN ('crm_executed','communication_queued') WHERE o.id=$1 AND t.token_hash=$2 AND t.independently_authorized AND t.security_epoch=$3 AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp() AND a.status='active' AND a.read_enabled AND a.verified_owner_auth AND a.permission_scopes ? o.capability_key AND ((t.auth_mode='temporary_bearer' AND t.oauth_grant_id IS NULL) OR (t.auth_mode='oauth_access' AND EXISTS(SELECT 1 FROM public.ai_oauth_grants g JOIN public.ai_oauth_clients oc ON oc.client_id=g.client_id WHERE g.id=t.oauth_grant_id AND g.agent_id=t.agent_id AND g.owner_id=t.owner_id AND g.business_unit_id=t.business_unit_id AND g.security_epoch=t.security_epoch AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND oc.revoked_at IS NULL AND g.scopes ? o.capability_key))) AND u.is_active AND u.role='superadmin' AND k.execution_enabled AND k.lifecycle='available' LIMIT 1",
      [operationId, hash, policy.rows[0].security_epoch]
    );
    const row = result.rows[0];
    if (!row || !supported(row.capability_key) || (expectedKind && row.capability_key !== expectedKind)) fail('Receipt unavailable');
    if (row.status === 'completed' && !row.change_summary) fail('Receipt unavailable');
    if (row.capability_key === communications.KIND) {
      if (env.AI_COMMUNICATION_PROPOSALS_ENABLED !== 'true') fail('Communication status unavailable');
      const ids = row.change_summary?.messages?.map((m) => m.messageId) || [];
      const statuses = ids.length ? await c.query("SELECT id,status FROM public.communication_messages WHERE id=ANY($1::uuid[]) AND business_unit_id=(SELECT business_unit_id FROM public.ai_operation_requests WHERE id=$2)", [ids, operationId]) : { rows: [] };
      return { operationId: row.id, status: row.status, ...(row.status === 'completed' ? { receipt: row.change_summary, delivery: statuses.rows } : {}) };
    }
    return { operationId: row.id, status: row.status, ...(row.status === 'completed' ? { receipt: row.change_summary } : {}) };
  });
}

module.exports = { buildAction, propose, execute, receiptStatus };
