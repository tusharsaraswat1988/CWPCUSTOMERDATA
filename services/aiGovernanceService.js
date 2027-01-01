'use strict';
// CWP AI Governance: owner-only registry, activity, approvals, and feature requests.
const defaultDb = require('../db');
const LIMIT_DEFAULT = 30;
const LIMIT_MAX = 100;

function boundedLimit(raw) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 ? Math.min(n, LIMIT_MAX) : LIMIT_DEFAULT;
}

function boundedPage(raw) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 ? n : 1;
}

function hasFilterOrPageOptions(opts) {
  if (!opts || typeof opts !== 'object') return false;
  return Boolean(
    opts.page !== undefined && opts.page !== null && opts.page !== '' ||
    opts.status ||
    opts.department ||
    opts.providerCode ||
    opts.businessUnitId ||
    opts.fromDate ||
    opts.toDate ||
    opts.search
  );
}

function createAiGovernanceService(db = defaultDb) {
  return {
    async overview(env = process.env) {
      const gatewayEnabled = env.AI_READ_GATEWAY_ENABLED === 'true';
      const crmExecutionFlag = env.AI_CRM_EXECUTION_ENABLED === 'true' && env.AI_APPROVAL_UI_ENABLED === 'true';
      const [agents, caps, ops, gaps, policy] = await Promise.all([
        db.query('SELECT status, COUNT(*)::integer AS count FROM public.ai_agent_connections GROUP BY status'),
        db.query('SELECT lifecycle, COUNT(*)::integer AS count FROM public.ai_capabilities GROUP BY lifecycle'),
        db.query('SELECT status, COUNT(*)::integer AS count FROM public.ai_operation_requests GROUP BY status'),
        db.query('SELECT status, COUNT(*)::integer AS count FROM public.business_capability_gaps GROUP BY status'),
        gatewayEnabled
          ? db.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE')
          : Promise.resolve({ rows: [{ locked: true }] })
      ]);
      const isLocked = policy.rows[0]?.locked !== false;
      const gatewayMode = !gatewayEnabled
        ? 'locked_read_only'
        : isLocked
          ? 'locked_read_only'
          : crmExecutionFlag
            ? 'read_and_approved_crm'
            : 'scoped_read_only';
      return {
        gatewayMode,
        externalAgentExecutionEnabled: false,
        ownerExecutionEnabled: Boolean(gatewayEnabled && !isLocked && crmExecutionFlag),
        securityNote: 'External AI providers cannot mutate records directly; approved CRM mutations require owner passkey verification.',
        agentCounts: agents.rows,
        capabilityCounts: caps.rows,
        operationCounts: ops.rows,
        requirementCounts: gaps.rows
      };
    },
    async agents(env = process.env) {
      const result = await db.query(
        `SELECT a.id, a.provider_code, a.display_name, a.status, a.read_enabled,
                a.write_enabled, a.verified_owner_auth, a.permission_scopes, a.last_used_at,
                a.last_tested_at, a.last_test_status, a.last_test_mode, a.last_test_business_unit_id,
                tb.name AS last_test_business_unit_name, a.last_test_message,
                a.created_at, a.updated_at
         FROM public.ai_agent_connections a
         LEFT JOIN public.business_units tb ON tb.id = a.last_test_business_unit_id
         ORDER BY a.display_name ASC LIMIT 100`
      );
      return {
        agents: result.rows,
        defaultPolicy: 'deny',
        providerProvisioningEnabled: env.AI_OAUTH_ENABLED === 'true' || env.AI_PASSKEY_CONNECTION_ENABLED === 'true'
      };
    },
    async capabilities() {
      const result = await db.query(
        `SELECT capability_key, business_title, business_description,
                department, permission_key, lifecycle, risk_level, execution_enabled, registry_version,
                last_verified_at, updated_at
         FROM public.ai_capabilities ORDER BY department, business_title LIMIT 250`
      );
      return { capabilities: result.rows, defaultPolicy: 'disabled_until_verified' };
    },
    async activity(limitOrOptions) {
      const isObj = limitOrOptions && typeof limitOrOptions === 'object';
      const rawLimit = isObj ? (limitOrOptions.pageSize ?? limitOrOptions.limit) : limitOrOptions;
      const limit = boundedLimit(rawLimit);

      // Fast-path: preserve exact single-query [boundedLimit] signature when no filters/pagination are requested
      if (!isObj || !hasFilterOrPageOptions(limitOrOptions)) {
        const result = await db.query(
          `SELECT o.id, o.capability_key, o.business_summary, o.risk_level, o.status,
                  o.occurred_at, o.finished_at, o.reversal_of, o.business_unit_id,
                  a.provider_code, a.display_name AS provider_name,
                  u.username AS authorized_user, b.name AS business_unit,
                  COALESCE(cap.department, CASE WHEN o.capability_key LIKE 'crm.%' THEN 'CRM' WHEN o.capability_key LIKE 'ops.%' THEN 'Operations' ELSE 'General' END) AS department,
                  (SELECT e.affected_entity_type FROM public.ai_operation_events e WHERE e.operation_id = o.id AND e.affected_entity_id IS NOT NULL ORDER BY e.id DESC LIMIT 1) AS affected_entity_type,
                  (SELECT e.affected_entity_id FROM public.ai_operation_events e WHERE e.operation_id = o.id AND e.affected_entity_id IS NOT NULL ORDER BY e.id DESC LIMIT 1) AS affected_entity_id,
                  (SELECT e.change_summary->>'customerCode' FROM public.ai_operation_events e WHERE e.operation_id = o.id AND e.change_summary ? 'customerCode' ORDER BY e.id DESC LIMIT 1) AS affected_customer_code,
                  (SELECT e.business_description FROM public.ai_operation_events e WHERE e.operation_id = o.id ORDER BY e.id DESC LIMIT 1) AS latest_event_summary
           FROM public.ai_operation_requests o
           LEFT JOIN public.ai_agent_connections a ON a.id = o.agent_id
           LEFT JOIN public.admin_users u ON u.id = o.actor_admin_id
           LEFT JOIN public.business_units b ON b.id = o.business_unit_id
           LEFT JOIN public.ai_capabilities cap ON cap.capability_key = o.capability_key
           ORDER BY o.occurred_at DESC, o.id DESC LIMIT $1`,
          [limit]
        );
        return { activities: result.rows, limit };
      }

      const opts = limitOrOptions;
      const page = boundedPage(opts.page);
      const offset = (page - 1) * limit;
      const where = [];
      const params = [];
      const addParam = (val) => {
        params.push(val);
        return `$${params.length}`;
      };

      if (opts.status) {
        where.push(`o.status = ${addParam(String(opts.status).trim())}`);
      }
      if (opts.department) {
        where.push(`COALESCE(cap.department, CASE WHEN o.capability_key LIKE 'crm.%' THEN 'CRM' WHEN o.capability_key LIKE 'ops.%' THEN 'Operations' ELSE 'General' END) = ${addParam(String(opts.department).trim())}`);
      }
      if (opts.providerCode) {
        where.push(`a.provider_code = ${addParam(String(opts.providerCode).trim())}`);
      }
      if (opts.businessUnitId) {
        where.push(`o.business_unit_id::text = ${addParam(String(opts.businessUnitId).trim())}`);
      }
      if (opts.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.fromDate).trim())) {
        where.push(`(o.occurred_at AT TIME ZONE 'Asia/Kolkata')::date >= ${addParam(String(opts.fromDate).trim())}::date`);
      }
      if (opts.toDate && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.toDate).trim())) {
        where.push(`(o.occurred_at AT TIME ZONE 'Asia/Kolkata')::date <= ${addParam(String(opts.toDate).trim())}::date`);
      }
      if (opts.search) {
        const q = `%${String(opts.search).trim().toLowerCase()}%`;
        const pRef = addParam(q);
        where.push(`(LOWER(o.business_summary) LIKE ${pRef} OR LOWER(COALESCE(a.display_name, '')) LIKE ${pRef} OR LOWER(COALESCE(o.capability_key, '')) LIKE ${pRef} OR EXISTS(SELECT 1 FROM public.ai_operation_events e2 WHERE e2.operation_id = o.id AND LOWER(COALESCE(e2.change_summary->>'customerCode', '')) LIKE ${pRef}))`);
      }

      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const fromJoinSql = `
        FROM public.ai_operation_requests o
        LEFT JOIN public.ai_agent_connections a ON a.id = o.agent_id
        LEFT JOIN public.admin_users u ON u.id = o.actor_admin_id
        LEFT JOIN public.business_units b ON b.id = o.business_unit_id
        LEFT JOIN public.ai_capabilities cap ON cap.capability_key = o.capability_key
      `;

      const [countRes, providersRes, unitsRes] = await Promise.all([
        db.query(`SELECT COUNT(*)::integer AS total ${fromJoinSql} ${whereSql}`, params),
        db.query('SELECT provider_code, display_name FROM public.ai_agent_connections ORDER BY display_name ASC'),
        db.query('SELECT id, name FROM public.business_units WHERE is_active = TRUE ORDER BY name ASC')
      ]);

      const queryParams = [...params, limit, offset];
      const rowsRes = await db.query(
        `SELECT o.id, o.capability_key, o.business_summary, o.risk_level, o.status,
                o.occurred_at, o.finished_at, o.reversal_of, o.business_unit_id,
                a.provider_code, a.display_name AS provider_name,
                u.username AS authorized_user, b.name AS business_unit,
                COALESCE(cap.department, CASE WHEN o.capability_key LIKE 'crm.%' THEN 'CRM' WHEN o.capability_key LIKE 'ops.%' THEN 'Operations' ELSE 'General' END) AS department,
                (SELECT e.affected_entity_type FROM public.ai_operation_events e WHERE e.operation_id = o.id AND e.affected_entity_id IS NOT NULL ORDER BY e.id DESC LIMIT 1) AS affected_entity_type,
                (SELECT e.affected_entity_id FROM public.ai_operation_events e WHERE e.operation_id = o.id AND e.affected_entity_id IS NOT NULL ORDER BY e.id DESC LIMIT 1) AS affected_entity_id,
                (SELECT e.change_summary->>'customerCode' FROM public.ai_operation_events e WHERE e.operation_id = o.id AND e.change_summary ? 'customerCode' ORDER BY e.id DESC LIMIT 1) AS affected_customer_code,
                (SELECT e.business_description FROM public.ai_operation_events e WHERE e.operation_id = o.id ORDER BY e.id DESC LIMIT 1) AS latest_event_summary
         ${fromJoinSql}
         ${whereSql}
         ORDER BY o.occurred_at DESC, o.id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        queryParams
      );

      return {
        activities: rowsRes.rows,
        totalCount: countRes.rows[0]?.total || 0,
        page,
        pageSize: limit,
        limit,
        filterOptions: {
          providers: providersRes.rows,
          businessUnits: unitsRes.rows,
          departments: ['CRM', 'Operations', 'Finance', 'General'],
          statuses: ['received', 'blocked', 'pending_approval', 'approved', 'running', 'completed', 'failed', 'reversed']
        }
      };
    },
    async pendingApprovals(limitOrOptions, ownerId) {
      const {
        deriveSpecificTitle,
        deriveShortChangePreview,
        deriveEntityFromPayload,
        presentReceipt,
        STATUS_LABELS,
      } = require('./aiBusinessReviewPresenter');
      const { MAX_REMINDERS_PER_OPERATION, REMINDER_COOLDOWN_SECONDS, PROPOSAL_MAX_AGE_MINUTES } = require('./aiOwnerPushService');

      const isObj = limitOrOptions && typeof limitOrOptions === 'object';
      const limit = boundedLimit(isObj ? limitOrOptions.limit : limitOrOptions);
      const statusFilter = isObj && limitOrOptions.status ? String(limitOrOptions.status).trim() : null;

      let rows = [];
      try {
        const result = await db.query(
          `SELECT o.id, o.capability_key, o.business_summary, o.risk_level, o.status, o.occurred_at, o.finished_at, o.business_unit_id,
                  a.display_name AS provider_name, b.name AS business_unit,
                  p.action_payload,
                  (o.occurred_at + make_interval(mins => $3)) AS proposal_expires_at,
                  (o.status = 'pending_approval' AND o.occurred_at + make_interval(mins => $3) <= clock_timestamp()) AS proposal_expired,
                  CASE WHEN o.status='approved' THEN EXISTS(
                    SELECT 1 FROM public.ai_owner_approvals ap
                    JOIN public.ai_owner_challenges h ON h.challenge_hash=ap.challenge_hash
                    JOIN public.ai_owner_security_policy s ON s.singleton=TRUE
                    WHERE ap.id::text=o.approval_reference AND h.operation_id=o.id
                      AND h.security_epoch=s.security_epoch AND ap.consumed_at IS NULL AND ap.expires_at>clock_timestamp()
                  ) ELSE NULL END AS approval_valid,
                  (SELECT e.event_kind FROM public.ai_operation_events e WHERE e.operation_id=o.id ORDER BY e.id DESC LIMIT 1) AS latest_event_kind,
                  (SELECT e.business_description FROM public.ai_operation_events e WHERE e.operation_id=o.id ORDER BY e.id DESC LIMIT 1) AS latest_event_description,
                  (SELECT e.change_summary FROM public.ai_operation_events e WHERE e.operation_id=o.id AND e.event_kind IN ('crm_executed','communication_queued') ORDER BY e.id DESC LIMIT 1) AS receipt,
                  (SELECT COALESCE(MAX(r.reminder_number), 0)::int FROM public.ai_owner_push_reminders r WHERE r.operation_id=o.id AND r.owner_id=$2) AS reminder_count,
                  (SELECT MAX(r.created_at) FROM public.ai_owner_push_reminders r WHERE r.operation_id=o.id AND r.owner_id=$2) AS last_reminded_at,
                  (SELECT bi.batch_id FROM public.ai_action_batch_items bi JOIN public.ai_action_batches ab ON ab.id=bi.batch_id WHERE bi.operation_id=o.id AND ab.status='pending_approval' AND ab.expires_at > clock_timestamp() LIMIT 1) AS active_batch_id
           FROM public.ai_operation_requests o
           JOIN public.ai_action_proposals p ON p.operation_id=o.id
           LEFT JOIN public.ai_agent_connections a ON a.id=o.agent_id
           LEFT JOIN public.business_units b ON b.id=o.business_unit_id
           WHERE p.owner_id=$2 AND o.status IN ('pending_approval','approved','completed','blocked','failed')
           ORDER BY CASE WHEN o.status IN ('pending_approval','approved') THEN 0 ELSE 1 END, o.occurred_at DESC, o.id DESC
           LIMIT $1`,
          [limit, ownerId, PROPOSAL_MAX_AGE_MINUTES]
        );
        rows = result.rows || [];
      } catch (err) {
        // Fallback when migration 125 or optional tables are absent (e.g. unit test mocks / pre-mig env)
        if (err?.code !== '42P01' && err?.code !== '42703') throw err;
        const result = await db.query(
          `SELECT o.id, o.capability_key, o.business_summary, o.risk_level, o.status, o.occurred_at, o.finished_at, o.business_unit_id,
                  a.display_name AS provider_name, b.name AS business_unit,
                  CASE WHEN o.status='approved' THEN EXISTS(
                    SELECT 1 FROM public.ai_owner_approvals ap
                    JOIN public.ai_owner_challenges h ON h.challenge_hash=ap.challenge_hash
                    JOIN public.ai_owner_security_policy s ON s.singleton=TRUE
                    WHERE ap.id::text=o.approval_reference AND h.operation_id=o.id
                      AND h.security_epoch=s.security_epoch AND ap.consumed_at IS NULL AND ap.expires_at>clock_timestamp()
                  ) ELSE NULL END AS approval_valid,
                  (SELECT e.event_kind FROM public.ai_operation_events e WHERE e.operation_id=o.id ORDER BY e.id DESC LIMIT 1) AS latest_event_kind,
                  (SELECT e.business_description FROM public.ai_operation_events e WHERE e.operation_id=o.id ORDER BY e.id DESC LIMIT 1) AS latest_event_description,
                  (SELECT e.change_summary FROM public.ai_operation_events e WHERE e.operation_id=o.id AND e.event_kind='crm_executed' ORDER BY e.id DESC LIMIT 1) AS receipt
           FROM public.ai_operation_requests o
           JOIN public.ai_action_proposals p ON p.operation_id=o.id
           LEFT JOIN public.ai_agent_connections a ON a.id=o.agent_id
           LEFT JOIN public.business_units b ON b.id=o.business_unit_id
           WHERE p.owner_id=$2 AND o.status IN ('pending_approval','approved','completed','blocked','failed')
           ORDER BY CASE WHEN o.status IN ('pending_approval','approved') THEN 0 ELSE 1 END, o.occurred_at DESC, o.id DESC
           LIMIT $1`,
          [limit, ownerId]
        );
        rows = result.rows || [];
      }

      const nowMs = Date.now();
      rows = rows.map((r) => {
        const action = r.action_payload && typeof r.action_payload === 'object' ? r.action_payload : null;
        const occurredMs = r.occurred_at ? new Date(r.occurred_at).getTime() : null;
        const fallbackExpiry = occurredMs && Number.isFinite(occurredMs)
          ? new Date(occurredMs + PROPOSAL_MAX_AGE_MINUTES * 60 * 1000).toISOString()
          : null;
        const expiresAt = r.proposal_expires_at || fallbackExpiry;
        const isProposalExpired = r.proposal_expired === true || (r.status === 'pending_approval' && Boolean(expiresAt && Date.parse(expiresAt) <= nowMs));
        const isApprovalExpired = (r.status === 'approved' && r.approval_valid === false) || (r.status === 'blocked' && r.latest_event_kind === 'approval_expired');
        const effectiveStatus = (isProposalExpired || isApprovalExpired)
          ? 'expired'
          : (r.status === 'blocked' && r.latest_event_kind === 'owner_rejected')
            ? 'rejected'
            : r.status;
        const reminderCount = Number(r.reminder_count || 0);
        const lastRemindedMs = r.last_reminded_at ? new Date(r.last_reminded_at).getTime() : 0;
        const cooldownUntilMs = lastRemindedMs ? lastRemindedMs + REMINDER_COOLDOWN_SECONDS * 1000 : 0;
        const entity = action ? deriveEntityFromPayload(action) : null;
        const businessTitle = deriveSpecificTitle(r.capability_key, action || {});
        const changePreview = deriveShortChangePreview(r.capability_key, action || {}, r.business_summary);
        const businessReceipt = (r.status === 'completed' || r.status === 'failed' || r.status === 'blocked')
          ? presentReceipt({
              status: effectiveStatus,
              capabilityKey: r.capability_key,
              action: action || {},
              rawReceipt: r.receipt,
              businessUnitName: r.business_unit,
              agentName: r.provider_name,
              finishedAt: r.finished_at,
              eventDescription: r.latest_event_description,
            })
          : null;

        // Do NOT ship raw action_payload in inbox listing responses!
        const { action_payload, ...safeRow } = r;
        return {
          ...safeRow,
          business_title: businessTitle,
          entity_name: entity?.name || null,
          entity_code: entity?.code || r.receipt?.customerCode || null,
          entity_type: entity?.type || null,
          change_preview: changePreview,
          effective_status: effectiveStatus,
          status_label: STATUS_LABELS[effectiveStatus] || effectiveStatus,
          expires_at: expiresAt,
          proposal_expired: isProposalExpired,
          reminder_count: reminderCount,
          max_reminders: MAX_REMINDERS_PER_OPERATION,
          last_reminded_at: r.last_reminded_at || null,
          reminder_cooldown_until: cooldownUntilMs > nowMs ? new Date(cooldownUntilMs).toISOString() : null,
          can_remind: r.status === 'pending_approval' && !isProposalExpired && reminderCount < MAX_REMINDERS_PER_OPERATION && cooldownUntilMs <= nowMs,
          active_batch_id: r.active_batch_id || null,
          business_receipt: businessReceipt,
        };
      });

      if (statusFilter) {
        if (statusFilter === 'awaiting_approval' || statusFilter === 'pending_approval') {
          rows = rows.filter((r) => r.effective_status === 'pending_approval');
        } else if (statusFilter === 'approved') {
          rows = rows.filter((r) => r.effective_status === 'approved');
        } else if (statusFilter === 'expired') {
          rows = rows.filter((r) => r.effective_status === 'expired');
        } else if (statusFilter === 'completed') {
          rows = rows.filter((r) => r.effective_status === 'completed');
        } else if (statusFilter === 'rejected') {
          rows = rows.filter((r) => r.effective_status === 'rejected');
        } else if (statusFilter === 'failed') {
          rows = rows.filter((r) => r.effective_status === 'failed' || r.effective_status === 'blocked');
        }
      }

      return { approvals: rows, limit };
    },
    /**
     * Authoritative global pending approval count for the Admin header indicator.
     * Business rule (no double counting):
     *   - Pending single operations = non-expired pending_approval operations NOT currently
     *     inside an active pending batch + still-valid approved operations.
     *   - Pending batches = non-expired pending_approval batches (each batch counts as 1).
     *   - Excludes completed, rejected, expired, failed, blocked, cancelled, and locked state.
     */
    async pendingApprovalCount(ownerId) {
      const { PROPOSAL_MAX_AGE_MINUTES } = require('./aiOwnerPushService');
      const pol = await db.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE').catch(() => ({ rows: [{ locked: true }] }));
      const locked = pol.rows[0]?.locked !== false;
      if (locked) {
        return {
          pendingCount: 0,
          pendingSingleCount: 0,
          pendingBatchCount: 0,
          locked: true,
          countingRule: 'One batch counts as 1 pending approval; expired, rejected, completed, and locked-out items are excluded.',
          updatedAt: new Date().toISOString(),
        };
      }

      let singleCount = 0;
      let batchCount = 0;
      try {
        const sRes = await db.query(
          `SELECT COUNT(*)::int AS cnt
           FROM public.ai_operation_requests o
           JOIN public.ai_action_proposals p ON p.operation_id = o.id
           WHERE p.owner_id = $1
             AND (
               (o.status = 'pending_approval'
                 AND o.batch_source_id IS NULL
                 AND o.occurred_at + make_interval(mins => $2) > clock_timestamp()
                 AND NOT EXISTS (
                   SELECT 1 FROM public.ai_action_batch_items bi
                   JOIN public.ai_action_batches ab ON ab.id = bi.batch_id
                   WHERE bi.operation_id = o.id AND ab.status = 'pending_approval' AND ab.expires_at > clock_timestamp()
                 ))
               OR (o.status = 'approved' AND EXISTS (
                 SELECT 1 FROM public.ai_owner_approvals ap
                 JOIN public.ai_owner_challenges h ON h.challenge_hash = ap.challenge_hash
                 JOIN public.ai_owner_security_policy sp ON sp.singleton = TRUE
                 WHERE ap.id::text = o.approval_reference
                   AND h.operation_id = o.id
                   AND h.security_epoch = sp.security_epoch
                   AND ap.consumed_at IS NULL
                   AND ap.expires_at > clock_timestamp()
               ))
             )`,
          [ownerId, PROPOSAL_MAX_AGE_MINUTES]
        );
        singleCount = Number(sRes.rows[0]?.cnt || 0);
      } catch (err) {
        if (err?.code === '42P01' || err?.code === '42703') {
          const fallback = await db.query(
            `SELECT COUNT(*)::int AS cnt
             FROM public.ai_operation_requests o
             JOIN public.ai_action_proposals p ON p.operation_id = o.id
             WHERE p.owner_id = $1
               AND o.status = 'pending_approval'
               AND o.occurred_at + make_interval(mins => $2) > clock_timestamp()`,
            [ownerId, PROPOSAL_MAX_AGE_MINUTES]
          );
          singleCount = Number(fallback.rows[0]?.cnt || 0);
        } else {
          throw err;
        }
      }

      try {
        const bRes = await db.query(
          `SELECT COUNT(*)::int AS cnt
           FROM public.ai_action_batches
           WHERE owner_id = $1
             AND status = 'pending_approval'
             AND expires_at > clock_timestamp()`,
          [ownerId]
        );
        batchCount = Number(bRes.rows[0]?.cnt || 0);
      } catch (err) {
        if (err?.code !== '42P01') throw err;
      }

      return {
        pendingCount: singleCount + batchCount,
        pendingSingleCount: singleCount,
        pendingBatchCount: batchCount,
        locked: false,
        countingRule: 'One batch counts as 1 pending approval; expired, rejected, completed, and locked-out items are excluded.',
        updatedAt: new Date().toISOString(),
      };
    },
    async requirements(limit) {
      const result = await db.query(
        `SELECT g.id, g.business_title, g.department, g.business_objective,
                g.current_limitation, g.expected_outcome, g.example_scenario, g.business_impact,
                g.temporary_workaround, g.priority, g.status, g.occurrence_count,
                g.business_unit_id, g.created_at, g.updated_at, b.name AS business_unit
         FROM public.business_capability_gaps g
         LEFT JOIN public.business_units b ON b.id = g.business_unit_id
         ORDER BY g.updated_at DESC, g.id DESC LIMIT $1`,
        [boundedLimit(limit)]
      );
      return { requirements: result.rows, limit: boundedLimit(limit) };
    },
    async events(operationId) {
      const result = await db.query(
        `SELECT e.id, e.event_kind, e.business_description,
                e.affected_entity_type, e.affected_entity_id, e.change_summary, e.recorded_at
         FROM public.ai_operation_events e WHERE e.operation_id = $1
         ORDER BY e.id ASC LIMIT 100`,
        [operationId]
      );
      return { events: result.rows };
    }
  };
}

module.exports = { createAiGovernanceService, boundedLimit };
