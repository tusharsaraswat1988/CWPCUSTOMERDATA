'use strict';

const crypto = require('node:crypto');

/**
 * Single Canonical AI & MCP Scope, Capability & Tool Registry.
 *
 * Imported by:
 *   - services/aiOAuthDiscovery.js
 *   - services/aiMcpAuth.js
 *   - services/aiCapabilityStatus.js
 *   - routes/v1/aiMcpGateway.js
 *   - services/aiBiGateway.js
 *   - services/biReportingService.js
 *
 * Zero duplicated scope lists across modules.
 */

const BASE_SCOPES = Object.freeze([
  'crm.records.count',
  'crm.leads.count',
  'ops.bookings.count',
  'ops.jobs.count',
  'ops.staff.count',
  'crm.customers.active.count',
  'ops.bookings.active.count',
  'ops.jobs.today.count'
]);

const EXTENDED_READ_SCOPES = Object.freeze([
  'crm.customers.search',
  'crm.customers.detail',
  'crm.leads.pipeline',
  'ops.jobs.today.summary'
]);

const BI_SCOPES = Object.freeze([
  'bi.read',
  'bi.data.query',
  'bi.dcc.read',
  'bi.ops.read',
  'bi.workforce.read',
  'bi.exceptions.read',
  'bi.finance.read',
  'bi.crm.read',
  'bi.evidence.read',
  'bi.payroll.read'
]);

const PROPOSAL_SCOPES = Object.freeze(['crm.customers.create', 'crm.leads.create']);
const MUTATION_SCOPES = Object.freeze(['crm.customers.update', 'crm.leads.update', 'crm.leads.convert']);
const COMMUNICATION_SCOPES = Object.freeze(['comm.whatsapp.dispatch']);

const BI_SCOPE_METADATA = Object.freeze({
  'bi.read': {
    title: 'Executive BI summaries & discovery',
    description: 'Consolidated daily business summaries, universal reporting gateway, capability discovery, semantic catalogue, and read-only health diagnostics.',
    department: 'Business Intelligence'
  },
  'bi.data.query': {
    title: 'Universal read-only business data query',
    description: 'Flexible parameterized read-only queries across authorized business entities (requires the target entity domain scope as well).',
    department: 'Business Intelligence'
  },
  'bi.dcc.read': {
    title: 'Daily Car Cleaning (DCC) intelligence',
    description: 'Read-only access to DCC daily cycles, unique vehicles cleaned, missed cycles, routes, stops, covers, staff/location/contract performance, and cleaning gaps.',
    department: 'DCC Operations'
  },
  'bi.ops.read': {
    title: 'Service jobs & solar operations intelligence',
    description: 'Read-only access to non-DCC car wash, detailing, solar AMC visits, bookings, packages, and entitlements.',
    department: 'Operations'
  },
  'bi.workforce.read': {
    title: 'Staff attendance & productivity intelligence',
    description: 'Read-only access to staff roster (KYC/credentials excluded), shifts, weekly offs, leaves, attendance, late/missing checkouts, and operational productivity.',
    department: 'Workforce'
  },
  'bi.exceptions.read': {
    title: 'GPS, evidence & operational exceptions',
    description: 'Read-only access to geofence violations, stale/missing GPS, duplicate/near-duplicate photo hashes, short durations, overlaps, and offline sync delays.',
    department: 'Operations & Security'
  },
  'bi.finance.read': {
    title: 'Financial & payment intelligence',
    description: 'Read-only access to effective payments, verification status, invoices, allocations, outstanding balances, overdue dues, credits, refunds, write-offs, and cash custody.',
    department: 'Finance'
  },
  'bi.crm.read': {
    title: 'Customer 360 & CRM intelligence',
    description: 'Read-only access to customer search, Customer 360, vehicles, addresses, solar sites, leads, sources, aging, renewals, and public enquiries.',
    department: 'CRM'
  },
  'bi.evidence.read': {
    title: 'Authorized evidence metadata & signed retrieval',
    description: 'Read-only access to service evidence metadata, hashes, GPS captures, verification status, and short-lived expiring signed retrieval links for photos, attendance images, and billing documents (no permanent public URLs or storage secrets).',
    department: 'Operations & Security'
  },
  'bi.payroll.read': {
    title: 'Owner-only payroll, advances & compensation intelligence',
    description: 'Confidential owner-only read access to payroll runs, payroll items, work attributions, staff advances, recoveries, compensation configs, and salary settlements (KYC numbers, bank account numbers, and passbooks strictly excluded).',
    department: 'Payroll & Compensation'
  }
});

/**
 * Tool-to-required-scopes map for all Unified BI & Business-Data MCP tools.
 * Note: cwp_business_data_query and cwp_business_intelligence also enforce
 * target-entity / target-domain scopes server-side so no privilege escalation
 * is possible via parameters.
 */
const BI_TOOL_SCOPES = Object.freeze({
  cwp_discover_business_data: Object.freeze(['bi.read']),
  cwp_business_data_query: Object.freeze(['bi.data.query']),
  cwp_business_intelligence: Object.freeze(['bi.read']),
  cwp_daily_business_summary: Object.freeze(['bi.read']),
  cwp_dcc_report: Object.freeze(['bi.dcc.read']),
  cwp_service_jobs_report: Object.freeze(['bi.ops.read']),
  cwp_missed_services_report: Object.freeze(['bi.dcc.read']),
  cwp_staff_attendance_report: Object.freeze(['bi.workforce.read']),
  cwp_staff_performance_report: Object.freeze(['bi.workforce.read']),
  cwp_operational_exceptions: Object.freeze(['bi.exceptions.read']),
  cwp_financial_summary: Object.freeze(['bi.finance.read']),
  cwp_outstanding_payments: Object.freeze(['bi.finance.read']),
  cwp_customer_360: Object.freeze(['bi.crm.read']),
  cwp_customer_search: Object.freeze(['bi.crm.read']),
  cwp_crm_report: Object.freeze(['bi.crm.read']),
  cwp_evidence_access: Object.freeze(['bi.evidence.read']),
  cwp_payroll_report: Object.freeze(['bi.payroll.read']),
  cwp_report_capabilities: Object.freeze(['bi.read']),
  cwp_report_health: Object.freeze(['bi.read'])
});

const BI_TOOL_CAPABILITY_KEY = Object.freeze(
  Object.fromEntries(Object.entries(BI_TOOL_SCOPES).map(([tool, scopes]) => [tool, scopes[0]]))
);

const ALL_KNOWN_SCOPES = Object.freeze([
  ...BASE_SCOPES,
  ...EXTENDED_READ_SCOPES,
  ...BI_SCOPES,
  ...PROPOSAL_SCOPES,
  ...MUTATION_SCOPES,
  ...COMMUNICATION_SCOPES
]);

function scopesForEnv(env = process.env) {
  const scopes = [...BASE_SCOPES];
  if (env.AI_DETAILED_READ_ENABLED === 'true') {
    scopes.push(...EXTENDED_READ_SCOPES);
  }
  if (env.AI_BI_GATEWAY_ENABLED === 'true') {
    scopes.push(...BI_SCOPES);
  }
  if (env.AI_CRM_PROPOSALS_ENABLED === 'true') {
    scopes.push(...PROPOSAL_SCOPES);
    if (env.AI_CRM_MUTATIONS_ENABLED === 'true') {
      scopes.push(...MUTATION_SCOPES);
    }
  }
  if (env.AI_COMMUNICATION_PROPOSALS_ENABLED === 'true') {
    scopes.push(...COMMUNICATION_SCOPES);
  }
  return scopes;
}

function biRegistryFingerprint() {
  const canonical = JSON.stringify({
    version: '2.0.0',
    scopes: BI_SCOPES,
    tools: Object.entries(BI_TOOL_SCOPES).sort(([a], [b]) => a.localeCompare(b))
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

/**
 * Verifies alignment across code registry, declared tool scopes, OAuth scopes,
 * and (optionally) database public.ai_capabilities rows.
 */
function checkRegistryDrift({ dbCapabilities = null, env = process.env } = {}) {
  const issues = [];
  const enabledScopes = new Set(scopesForEnv(env));
  const biEnabled = env.AI_BI_GATEWAY_ENABLED === 'true';

  for (const [tool, scopes] of Object.entries(BI_TOOL_SCOPES)) {
    if (!Array.isArray(scopes) || scopes.length === 0) {
      issues.push({ severity: 'error', code: 'TOOL_MISSING_SCOPE', tool });
      continue;
    }
    for (const s of scopes) {
      if (!BI_SCOPES.includes(s)) {
        issues.push({ severity: 'error', code: 'UNKNOWN_BI_SCOPE', tool, scope: s });
      }
      if (biEnabled && !enabledScopes.has(s)) {
        issues.push({ severity: 'error', code: 'SCOPE_NOT_ADVERTISED_IN_OAUTH', tool, scope: s });
      }
    }
  }

  if (Array.isArray(dbCapabilities)) {
    const dbMap = new Map(dbCapabilities.map(r => [r.capability_key, r]));
    for (const scope of BI_SCOPES) {
      const row = dbMap.get(scope);
      if (!row) {
        issues.push({ severity: 'warning', code: 'DB_CAPABILITY_MISSING', scope });
      } else if (row.lifecycle !== 'available' || row.execution_enabled !== true) {
        issues.push({ severity: 'warning', code: 'DB_CAPABILITY_DISABLED', scope, lifecycle: row.lifecycle, execution_enabled: row.execution_enabled });
      }
    }
  }

  return {
    registryVersion: '2.0.0',
    fingerprint: biRegistryFingerprint(),
    biGatewayEnabled: biEnabled,
    biScopeCount: BI_SCOPES.length,
    biToolCount: Object.keys(BI_TOOL_SCOPES).length,
    consistent: issues.filter(i => i.severity === 'error').length === 0,
    dbAligned: Array.isArray(dbCapabilities) ? issues.length === 0 : null,
    issues
  };
}

module.exports = {
  BASE_SCOPES,
  EXTENDED_READ_SCOPES,
  BI_SCOPES,
  BI_SCOPE_METADATA,
  BI_TOOL_SCOPES,
  BI_TOOL_CAPABILITY_KEY,
  PROPOSAL_SCOPES,
  MUTATION_SCOPES,
  COMMUNICATION_SCOPES,
  ALL_KNOWN_SCOPES,
  scopesForEnv,
  biRegistryFingerprint,
  checkRegistryDrift
};
