'use strict';
// CWP AI Governance Phase 1: read-only, owner-only registry and activity views.
// The provider adapters and operational write execution are intentionally NOT connected.
const defaultDb = require('../db');
const LIMIT_DEFAULT = 30;
const LIMIT_MAX = 100;
function boundedLimit(raw) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 ? Math.min(n, LIMIT_MAX) : LIMIT_DEFAULT;
}
function createAiGovernanceService(db = defaultDb) {
  return {
    async overview() {
      const [agents, caps, ops, gaps] = await Promise.all([
        db.query('SELECT status, COUNT(*)::integer AS count FROM public.ai_agent_connections GROUP BY status'),
        db.query('SELECT lifecycle, COUNT(*)::integer AS count FROM public.ai_capabilities GROUP BY lifecycle'),
        db.query('SELECT status, COUNT(*)::integer AS count FROM public.ai_operation_requests GROUP BY status'),
        db.query('SELECT status, COUNT(*)::integer AS count FROM public.business_capability_gaps GROUP BY status')
      ]);
      return {
        gatewayMode: 'locked_read_only',
        externalAgentExecutionEnabled: false,
        securityNote: 'No AI provider can perform business writes through this foundation.',
        agentCounts: agents.rows,
        capabilityCounts: caps.rows,
        operationCounts: ops.rows,
        requirementCounts: gaps.rows
      };
    },
    async agents() {
      const result = await db.query(`SELECT id, provider_code, display_name, status, read_enabled,
        write_enabled, verified_owner_auth, permission_scopes, last_used_at, created_at, updated_at
        FROM public.ai_agent_connections ORDER BY display_name ASC LIMIT 100`);
      return { agents: result.rows, defaultPolicy: 'deny', providerProvisioningEnabled: false };
    },
    async capabilities() {
      const result = await db.query(`SELECT capability_key, business_title, business_description,
        department, permission_key, lifecycle, risk_level, execution_enabled, registry_version,
        last_verified_at, updated_at FROM public.ai_capabilities ORDER BY department, business_title LIMIT 250`);
      return { capabilities: result.rows, defaultPolicy: 'disabled_until_verified' };
    },
    async activity(limit) {
      const result = await db.query(`SELECT o.id, o.business_summary, o.risk_level, o.status,
        o.occurred_at, o.finished_at, o.reversal_of, a.provider_code, a.display_name AS provider_name,
        u.username AS authorized_user, b.name AS business_unit
        FROM public.ai_operation_requests o
        LEFT JOIN public.ai_agent_connections a ON a.id = o.agent_id
        LEFT JOIN public.admin_users u ON u.id = o.actor_admin_id
        LEFT JOIN public.business_units b ON b.id = o.business_unit_id
        ORDER BY o.occurred_at DESC, o.id DESC LIMIT $1`, [boundedLimit(limit)]);
      return { activities: result.rows, limit: boundedLimit(limit) };
    },
    async pendingApprovals(limit) {
      const result = await db.query(`SELECT o.id, o.business_summary, o.risk_level, o.status, o.occurred_at,
        a.display_name AS provider_name, b.name AS business_unit
        FROM public.ai_operation_requests o
        LEFT JOIN public.ai_agent_connections a ON a.id = o.agent_id
        LEFT JOIN public.business_units b ON b.id = o.business_unit_id
        WHERE o.status IN ('pending_approval','approved')
        ORDER BY o.occurred_at DESC, o.id DESC LIMIT $1`, [boundedLimit(limit)]);
      return { approvals: result.rows, approvalEnabled: false, limit: boundedLimit(limit) };
    },
    async requirements(limit) {
      const result = await db.query(`SELECT g.id, g.business_title, g.department, g.business_objective,
        g.current_limitation, g.expected_outcome, g.example_scenario, g.business_impact,
        g.temporary_workaround, g.priority, g.status, g.occurrence_count,
        g.created_at, g.updated_at, b.name AS business_unit
        FROM public.business_capability_gaps g
        LEFT JOIN public.business_units b ON b.id = g.business_unit_id
        ORDER BY g.updated_at DESC, g.id DESC LIMIT $1`, [boundedLimit(limit)]);
      return { requirements: result.rows, limit: boundedLimit(limit) };
    },
    async events(operationId) {
      const result = await db.query(`SELECT e.id, e.event_kind, e.business_description,
        e.affected_entity_type, e.affected_entity_id, e.change_summary, e.recorded_at
        FROM public.ai_operation_events e WHERE e.operation_id = $1
        ORDER BY e.id ASC LIMIT 100`, [operationId]);
      return { events: result.rows };
    }
  };
}
module.exports = { createAiGovernanceService, boundedLimit };
