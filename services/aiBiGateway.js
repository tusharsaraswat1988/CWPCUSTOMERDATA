'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { withReadOnlyTx, buildReportEnvelope } = require('./biDateUtils');
const { BI_SCOPES, BI_TOOL_SCOPES, BI_TOOL_CAPABILITY_KEY, scopesForEnv } = require('./aiScopeRegistry');
const { discoverBusinessData } = require('./biSemanticRegistry');
const { executeUniversalQuery } = require('./biDataQueryEngine');
const reports = require('./biReportingService');

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const PERIOD_ENUM = [
  'today', 'yesterday', 'tomorrow', 'last_3_days', 'last_7_days',
  'last_14_days', 'last_30_days', 'last_90_days', 'this_week',
  'previous_week', 'this_month', 'previous_month', 'all_time'
];

const periodProps = {
  period: { type: 'string', enum: PERIOD_ENUM, description: 'IST calendar window (default depends on report).' },
  from: { type: 'string', format: 'date', description: 'Inclusive start date YYYY-MM-DD (Asia/Kolkata).' },
  to: { type: 'string', format: 'date', description: 'Inclusive end date YYYY-MM-DD (Asia/Kolkata).' }
};
const pagingProps = {
  limit: { type: 'integer', minimum: 1, maximum: 200 },
  offset: { type: 'integer', minimum: 0, maximum: 100000 }
};
const READ_ONLY_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
});

/**
 * Full MCP tool definitions for the Unified Read-Only BI & Business-Data Query Gateway.
 * Exposed when AI_BI_GATEWAY_ENABLED === 'true'.
 */
function biToolDefinitions() {
  return [
    {
      name: 'cwp_discover_business_data',
      description: 'Discover all authorized CWP business entities, fields, types, relationships, filter operators, aggregations, and security restrictions. Call this before constructing flexible queries with cwp_business_data_query. Never exposes secrets, credentials, or KYC fields.',
      inputSchema: {
        type: 'object',
        properties: {
          entity: { type: 'string', maxLength: 60, description: 'Optional entity name to inspect in full detail.' },
          module: { type: 'string', maxLength: 40, description: 'Optional module filter (CRM, Assets, Solar, DCC, Bookings, Operations, Contracts, Entitlements, Catalogue, Workforce, Evidence, Exceptions, Finance, Communications, Organization).' }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_business_data_query',
      description: 'Universal flexible READ-ONLY business-data query gateway across all authorized CWP entities (customers, leads, vehicles, dcc_daily_jobs, routes, service_jobs, bookings, contracts, work_occurrences, entitlements, staff, staff_attendance_logs, leave_requests, fuel_claims, service_evidence_records, staff_tracking_events, payments, billing_documents, refunds, credits, write_offs, enquiries, etc.). Supports count, list, search, get, detail, filter, sort, group, aggregate, history, compare, relate, analyze, drill_down, evidence, and export. Strictly parameterized and read-only; rejects arbitrary SQL and restricted fields. Enforces both bi.data.query and the target entity domain scope.',
      inputSchema: {
        type: 'object',
        properties: {
          entity: { type: 'string', minLength: 1, maxLength: 60 },
          operation: {
            type: 'string',
            enum: ['count', 'list', 'search', 'get', 'detail', 'filter', 'sort', 'group', 'aggregate', 'history', 'compare', 'relate', 'analyze', 'drill_down', 'evidence', 'export']
          },
          id: { type: 'string', maxLength: 80, description: 'Record ID for get/detail operations.' },
          fields: { type: 'array', items: { type: 'string', maxLength: 80 }, maxItems: 60 },
          include: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 5, description: 'Allowlisted related entities to join (scope-checked).' },
          search: { type: 'string', maxLength: 120 },
          ...periodProps,
          filters: {
            type: 'array',
            maxItems: 15,
            items: {
              type: 'object',
              properties: {
                field: { type: 'string', maxLength: 80 },
                operator: { type: 'string', enum: ['eq', 'neq', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between', 'within', 'contains', 'starts_with', 'is_null', 'is_not_null'] },
                value: {}
              },
              required: ['field', 'operator'],
              additionalProperties: false
            }
          },
          groupBy: { type: 'array', items: { type: 'string', maxLength: 80 }, maxItems: 4 },
          aggregations: {
            type: 'array',
            maxItems: 8,
            items: {
              type: 'object',
              properties: {
                fn: { type: 'string', enum: ['count', 'count_distinct', 'sum', 'avg', 'min', 'max'] },
                field: { type: 'string', maxLength: 80 },
                as: { type: 'string', maxLength: 60 }
              },
              required: ['fn'],
              additionalProperties: false
            }
          },
          sort: {
            type: 'array',
            maxItems: 4,
            items: {
              type: 'object',
              properties: {
                field: { type: 'string', maxLength: 80 },
                direction: { type: 'string', enum: ['asc', 'desc'] }
              },
              required: ['field'],
              additionalProperties: false
            }
          },
          pagination: {
            type: 'object',
            properties: {
              limit: { type: 'integer', minimum: 1, maximum: 500 },
              offset: { type: 'integer', minimum: 0, maximum: 100000 }
            },
            additionalProperties: false
          }
        },
        required: ['entity'],
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_business_intelligence',
      description: 'Universal structured CWP reporting gateway dispatching to any supported domain report (daily_business_summary, dcc_report, service_jobs_report, missed_services_report, staff_attendance_report, staff_performance_report, operational_exceptions, financial_summary, outstanding_payments, customer_search, customer_360, crm_report, capabilities, health). Enforces target domain scope server-side.',
      inputSchema: {
        type: 'object',
        properties: {
          domain: { type: 'string', minLength: 1, maxLength: 60 },
          ...periodProps,
          customerId: { type: 'string', format: 'uuid' },
          vehicleId: { type: 'string', format: 'uuid' },
          vehicleRegistration: { type: 'string', maxLength: 40 },
          staffId: { type: 'string', format: 'uuid' },
          serviceCategory: { type: 'string', maxLength: 40 },
          status: { type: 'string', maxLength: 40 },
          severity: { type: 'string', maxLength: 30 },
          query: { type: 'string', maxLength: 120 },
          filter: { type: 'string', maxLength: 40 },
          gapDays: { type: 'integer', minimum: 1, maximum: 90 },
          consecutiveCycles: { type: 'integer', minimum: 1, maximum: 30 },
          renewalDays: { type: 'integer', minimum: 1, maximum: 365 },
          detailLevel: { type: 'string', enum: ['summary', 'full'] },
          ...pagingProps
        },
        required: ['domain'],
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_daily_business_summary',
      description: 'Single-call executive daily summary of CWP ("What happened in CWP today?"). Consolidates Daily Car Cleaning (DCC), non-DCC service jobs, solar visits, staff attendance & exceptions, GPS/evidence alerts, verified vs pending payments, overdue invoices, CRM leads/customers, and prioritized owner attention items in Asia/Kolkata (INR).',
      inputSchema: { type: 'object', properties: { ...periodProps }, additionalProperties: false },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_dcc_report',
      description: 'Dedicated Daily Car Cleaning (DCC) intelligence from public.dcc_daily_jobs — DISTINCT from generic non-DCC service_jobs. Reports scheduled/completed/pending/missed/car_not_available/cancelled cycles, unique vehicles cleaned vs vehicles not cleaned, staff & route performance, GPS verification, photo proof status, and full record-level drill-down.',
      inputSchema: {
        type: 'object',
        properties: {
          ...periodProps,
          customerId: { type: 'string', format: 'uuid' },
          vehicleId: { type: 'string', format: 'uuid' },
          vehicleRegistration: { type: 'string', maxLength: 40 },
          staffId: { type: 'string', format: 'uuid' },
          status: { type: 'string', maxLength: 40 },
          detailLevel: { type: 'string', enum: ['summary', 'full'] },
          ...pagingProps
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_service_jobs_report',
      description: 'Non-DCC service jobs (one-time car wash, interior/exterior, detailing, solar jobs) plus Solar AMC scheduled work occurrences. Strictly excludes Daily Car Cleaning (DCC) to prevent double counting.',
      inputSchema: {
        type: 'object',
        properties: {
          ...periodProps,
          customerId: { type: 'string', format: 'uuid' },
          staffId: { type: 'string', format: 'uuid' },
          serviceCategory: { type: 'string', maxLength: 40 },
          status: { type: 'string', maxLength: 40 },
          detailLevel: { type: 'string', enum: ['summary', 'full'] },
          ...pagingProps
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_missed_services_report',
      description: 'Missed cleaning and service analysis. Strictly distinguishes (a) active DCC vehicles with >= N calendar days since last clean from (b) active DCC vehicles with >= N consecutive missed scheduled cleaning cycles (excluding cancelled/holiday/closure days), plus missed non-DCC jobs and solar visits.',
      inputSchema: {
        type: 'object',
        properties: {
          ...periodProps,
          gapDays: { type: 'integer', minimum: 1, maximum: 90, description: 'Calendar days without completed clean (default 3).' },
          consecutiveCycles: { type: 'integer', minimum: 1, maximum: 30, description: 'Consecutive missed scheduled cycles (default 3).' }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_staff_attendance_report',
      description: 'Staff attendance, shift adherence, and exceptions (IST). Correctly excludes approved leaves and weekly offs from absences. Reports present, absent, on leave, weekly off, late check-ins, missing checkouts (flagged as incomplete working duration), incomplete records, and geofence/device flags.',
      inputSchema: {
        type: 'object',
        properties: {
          ...periodProps,
          staffId: { type: 'string', format: 'uuid' }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_staff_performance_report',
      description: 'Staff productivity across DCC, non-DCC service jobs, and solar visits combined with attendance metrics (present days, late days, missing checkouts) and GPS violations.',
      inputSchema: {
        type: 'object',
        properties: {
          ...periodProps,
          staffId: { type: 'string', format: 'uuid' }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_operational_exceptions',
      description: 'GPS, geofence, duplicate/near-duplicate photo hash (dHash/SHA-256), offline live-camera submissions, missing evidence, device mismatch, and tracking anomalies using configurable evidence policies. Classifies confirmed_policy_violation, suspicious_activity, insufficient_evidence, legitimate_operational_exception, and verified_override without accusing fraud.',
      inputSchema: {
        type: 'object',
        properties: {
          ...periodProps,
          severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_financial_summary',
      description: 'Canonical financial and collection reporting (INR, IST) using v_payments_effective and billing_documents. Clearly distinguishes invoiced, verified collected (confirmed), pending verification (manual), rejected/reversed, allocated, unallocated advance, credit notes, refunds, discounts, and open/overdue invoice balances.',
      inputSchema: {
        type: 'object',
        properties: {
          ...periodProps,
          customerId: { type: 'string', format: 'uuid' }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_outstanding_payments',
      description: 'Pending, overdue, due-today, and upcoming invoice balances plus manually recorded payments awaiting independent verification.',
      inputSchema: {
        type: 'object',
        properties: {
          filter: { type: 'string', enum: ['all', 'overdue', 'due_today', 'upcoming', 'unverified'] },
          ...pagingProps
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_customer_search',
      description: 'Safe customer lookup and disambiguation by name, customer code, mobile number, vehicle registration number, booking ID, or customer ID.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', maxLength: 120 },
          name: { type: 'string', maxLength: 120 },
          phone: { type: 'string', maxLength: 32 },
          customerCode: { type: 'string', maxLength: 40 },
          vehicleRegistration: { type: 'string', maxLength: 40 },
          bookingId: { type: 'string', format: 'uuid' },
          customerId: { type: 'string', format: 'uuid' },
          includeLeads: { type: 'boolean' }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_customer_360',
      description: 'Complete Customer 360 intelligence in one call: profile, addresses, vehicles, solar sites, active/expired contracts & subscriptions, bookings, package entitlements, DCC cleaning history, non-DCC service history, payments, invoices, outstanding balance, credits, refunds, and operational exceptions.',
      inputSchema: {
        type: 'object',
        properties: {
          customerId: { type: 'string', format: 'uuid' },
          query: { type: 'string', maxLength: 120 },
          phone: { type: 'string', maxLength: 32 },
          customerCode: { type: 'string', maxLength: 40 },
          vehicleRegistration: { type: 'string', maxLength: 40 },
          bookingId: { type: 'string', format: 'uuid' }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_crm_report',
      description: 'CRM, leads, customer acquisition, lead stage/source pipeline, quoted value, public enquiries, and upcoming contract renewals/expiries.',
      inputSchema: {
        type: 'object',
        properties: {
          ...periodProps,
          renewalDays: { type: 'integer', minimum: 1, maximum: 365 }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_evidence_access',
      description: 'Retrieve short-lived (10-minute), expiring, signed read-only access URLs and verification metadata for actual supporting evidence: DCC photos, service job before/after photos, attendance check-in/out photos, immutable service evidence records, and rendered invoices/payment receipts. Never exposes permanent public bucket URLs or storage credentials.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['dcc_photo', 'service_job_before', 'service_job_after', 'attendance_checkin', 'attendance_checkout', 'evidence_record', 'billing_document'] },
          recordId: { type: 'string', minLength: 1, maxLength: 80 }
        },
        required: ['kind', 'recordId'],
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_payroll_report',
      description: 'Owner-only confidential payroll, staff advances, recovery schedules, and active compensation rules (requires bi.payroll.read). Strictly excludes Aadhaar, PAN, KYC documents, bank account numbers, and passbooks.',
      inputSchema: {
        type: 'object',
        properties: {
          ...periodProps,
          staffId: { type: 'string', format: 'uuid' }
        },
        additionalProperties: false
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_report_capabilities',
      description: 'Inspect the canonical CWP BI reporting capabilities, MCP tools, authorized scopes, semantic entities, and registry/DB drift status.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: READ_ONLY_ANNOTATIONS
    },
    {
      name: 'cwp_report_health',
      description: 'Safe read-only BI & MCP gateway diagnostics (read-only transaction enforcement, IST business date, schema version, registry fingerprint). Never exposes secrets.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: READ_ONLY_ANNOTATIONS
    }
  ];
}

function isBiTool(name) {
  return Object.hasOwn(BI_TOOL_SCOPES, name);
}

/**
 * Executes any BI / Universal Business-Data MCP tool with full defense in depth:
 *   1. Re-verifies opaque bearer token, active owner/BU, unlocked policy, security_epoch,
 *      active agent, active OAuth grant/client, and exact required capability scope.
 *   2. Executes the business query inside a strictly READ-ONLY PostgreSQL transaction
 *      with bounded statement_timeout (zero possibility of business mutation).
 *   3. Records an audit row in ai_operation_requests + ai_operation_events
 *      (never logging tokens, secrets, or sensitive customer rows).
 */
async function executeBiTool(db, { token, requestId = null, toolName, args = {} }, env = process.env) {
  if (env.AI_READ_GATEWAY_ENABLED !== 'true' || env.AI_BI_GATEWAY_ENABLED !== 'true') {
    const err = new Error('BI gateway unavailable');
    err.code = 'BI_GATEWAY_DISABLED';
    err.statusCode = 503;
    throw err;
  }
  if (!isBiTool(toolName)) {
    const err = new Error(`Unknown BI tool '${toolName}'`);
    err.code = 'UNKNOWN_TOOL';
    err.statusCode = 400;
    throw err;
  }
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) {
    const err = new Error('Invalid bearer token');
    err.code = 'INVALID_TOKEN';
    err.statusCode = 401;
    throw err;
  }

  const requiredScopes = BI_TOOL_SCOPES[toolName];
  const primaryCap = BI_TOOL_CAPABILITY_KEY[toolName];
  const traceId = requestId || randomUUID();
  const startedAt = Date.now();
  const hash = createHash('sha256').update(token).digest('hex');

  // Step 1: Verify authorization & open audit operation row
  const authRow = await db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR SHARE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) {
      const err = new Error('Gateway locked');
      err.code = 'GATEWAY_LOCKED';
      err.statusCode = 403;
      throw err;
    }
    const r = await c.query(
      `SELECT t.agent_id, t.owner_id, t.business_unit_id, t.auth_mode,
              a.permission_scopes AS agent_scopes, g.scopes AS grant_scopes
       FROM public.ai_agent_read_tokens t
       JOIN public.ai_agent_connections a ON a.id = t.agent_id
       JOIN public.admin_users u ON u.id = t.owner_id
       LEFT JOIN public.ai_oauth_grants g ON g.id = t.oauth_grant_id
       LEFT JOIN public.ai_oauth_clients oc ON oc.client_id = g.client_id
       WHERE t.token_hash = $1
         AND t.independently_authorized
         AND t.security_epoch = $2
         AND t.revoked_at IS NULL
         AND t.expires_at > clock_timestamp()
         AND a.status = 'active' AND a.read_enabled AND a.verified_owner_auth
         AND u.is_active AND u.role = 'superadmin'
         AND (
           (t.auth_mode = 'temporary_bearer' AND t.oauth_grant_id IS NULL)
           OR (t.auth_mode = 'oauth_access' AND g.id IS NOT NULL
               AND g.agent_id = t.agent_id AND g.owner_id = t.owner_id
               AND g.business_unit_id = t.business_unit_id
               AND g.security_epoch = t.security_epoch
               AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
               AND oc.client_id IS NOT NULL AND oc.revoked_at IS NULL)
         )`,
      [hash, p.rows[0].security_epoch]
    );
    const row = r.rows[0];
    if (!row) {
      const err = new Error('Unauthorized');
      err.code = 'UNAUTHORIZED';
      err.statusCode = 401;
      throw err;
    }
    const agentScopes = new Set(Array.isArray(row.agent_scopes) ? row.agent_scopes : []);
    const grantScopes = new Set(row.auth_mode === 'oauth_access'
      ? (Array.isArray(row.grant_scopes) ? row.grant_scopes : [])
      : agentScopes);
    const effectiveScopes = scopesForEnv(env).filter((s) => agentScopes.has(s) && grantScopes.has(s));
    const missing = requiredScopes.filter((s) => !effectiveScopes.includes(s));
    if (missing.length > 0) {
      const err = new Error(`Insufficient scope: ${missing.join(', ')}`);
      err.code = 'INSUFFICIENT_SCOPE';
      err.statusCode = 403;
      err.requiredScopes = requiredScopes;
      throw err;
    }

    // Check capability row is active in DB if present
    const capRes = await c.query(
      'SELECT lifecycle, execution_enabled FROM public.ai_capabilities WHERE capability_key = $1',
      [primaryCap]
    );
    if (capRes.rows.length === 1 && (capRes.rows[0].lifecycle !== 'available' || capRes.rows[0].execution_enabled !== true)) {
      const err = new Error(`Capability '${primaryCap}' is disabled in registry`);
      err.code = 'CAPABILITY_DISABLED';
      err.statusCode = 403;
      throw err;
    }

    const op = await c.query(
      `INSERT INTO public.ai_operation_requests(
         agent_id, external_request_id, business_unit_id, actor_admin_id,
         capability_key, business_summary, risk_level, status
       ) VALUES($1, $2, $3, $4, $5, $6, 'low', 'running')
       ON CONFLICT(agent_id, external_request_id) DO NOTHING
       RETURNING id`,
      [row.agent_id, traceId, row.business_unit_id, row.owner_id, primaryCap, `BI read: ${toolName}`]
    );
    if (op.rows.length !== 1) {
      const err = new Error('Duplicate request ID');
      err.code = 'DUPLICATE_REQUEST';
      err.statusCode = 409;
      throw err;
    }
    return {
      operationId: op.rows[0].id,
      agentId: row.agent_id,
      ownerId: row.owner_id,
      businessUnitId: row.business_unit_id,
      effectiveScopes
    };
  });

  // Step 2: Execute strictly READ-ONLY query transaction (never mutates business tables!)
  let payload;
  let queryErr = null;
  try {
    payload = await withReadOnlyTx(db, async (roClient) => {
      const ctx = {
        businessUnitId: authRow.businessUnitId,
        scopes: authRow.effectiveScopes,
        args: args || {},
        env,
        now: new Date(),
        traceId
      };
      switch (toolName) {
        case 'cwp_discover_business_data': {
          const cat = discoverBusinessData({
            entity: args?.entity || null,
            module: args?.module || null,
            scopes: authRow.effectiveScopes
          });
          return buildReportEnvelope({
            reportType: 'discover_business_data',
            summary: {
              catalogueVersion: cat.catalogueVersion,
              totalEntities: cat.totalEntities,
              authorizedEntities: cat.authorizedEntities,
              securityPolicy: cat.securityPolicy
            },
            breakdowns: {
              supportedFilterOperators: cat.supportedFilterOperators,
              supportedAggregations: cat.supportedAggregations,
              supportedPeriodTokens: cat.supportedPeriodTokens
            },
            records: cat.entities,
            traceId
          });
        }
        case 'cwp_business_data_query':
          return executeUniversalQuery(roClient, {
            businessUnitId: authRow.businessUnitId,
            scopes: authRow.effectiveScopes,
            query: args,
            now: ctx.now,
            traceId
          });
        case 'cwp_business_intelligence':
          return reports.dispatchBusinessIntelligence(roClient, { ...ctx, domain: args?.domain });
        case 'cwp_daily_business_summary':
          return reports.dailyBusinessSummary(roClient, ctx);
        case 'cwp_dcc_report':
          return reports.dccReport(roClient, ctx);
        case 'cwp_service_jobs_report':
          return reports.serviceJobsReport(roClient, ctx);
        case 'cwp_missed_services_report':
          return reports.missedServicesReport(roClient, ctx);
        case 'cwp_staff_attendance_report':
          return reports.staffAttendanceReport(roClient, ctx);
        case 'cwp_staff_performance_report':
          return reports.staffPerformanceReport(roClient, ctx);
        case 'cwp_operational_exceptions':
          return reports.operationalExceptionsReport(roClient, ctx);
        case 'cwp_financial_summary':
          return reports.financialSummaryReport(roClient, ctx);
        case 'cwp_outstanding_payments':
          return reports.outstandingPaymentsReport(roClient, ctx);
        case 'cwp_customer_search':
          return reports.customerSearchReport(roClient, ctx);
        case 'cwp_customer_360':
          return reports.customer360Report(roClient, ctx);
        case 'cwp_crm_report':
          return reports.crmReport(roClient, ctx);
        case 'cwp_evidence_access':
          return reports.evidenceAccessReport(roClient, ctx);
        case 'cwp_payroll_report':
          return reports.payrollReport(roClient, ctx);
        case 'cwp_report_capabilities':
          return reports.reportCapabilities(roClient, ctx);
        case 'cwp_report_health':
          return reports.reportHealth(roClient, ctx);
        default:
          throw new Error(`Unhandled BI tool ${toolName}`);
      }
    });
  } catch (err) {
    queryErr = err;
  }

  // Step 3: Record audit completion/failure (separate from read-only business tx)
  const durationMs = Date.now() - startedAt;
  const recordCount = Array.isArray(payload?.records) ? payload.records.length : 0;
  try {
    if (queryErr) {
      await db.query(
        `INSERT INTO public.ai_operation_events(operation_id, event_kind, business_description) VALUES($1, 'read_failed', $2)`,
        [authRow.operationId, `${toolName} failed (${queryErr.code || 'ERROR'}) in ${durationMs}ms`]
      );
      await db.query(
        `UPDATE public.ai_operation_requests SET status='failed', finished_at=clock_timestamp() WHERE id=$1`,
        [authRow.operationId]
      );
    } else {
      await db.query(
        `INSERT INTO public.ai_operation_events(operation_id, event_kind, business_description) VALUES($1, 'read_completed', $2)`,
        [authRow.operationId, `Read ${toolName} (${recordCount} rows) in ${durationMs}ms; read-only transaction enforced`]
      );
      await db.query(
        `UPDATE public.ai_operation_requests SET status='completed', finished_at=clock_timestamp() WHERE id=$1`,
        [authRow.operationId]
      );
      await db.query(
        `UPDATE public.ai_agent_connections SET last_used_at=clock_timestamp(), updated_at=clock_timestamp() WHERE id=$1`,
        [authRow.agentId]
      );
    }
  } catch {
    // Best-effort audit finalize must not swallow the primary error
  }

  if (queryErr) throw queryErr;
  return payload;
}

module.exports = { biToolDefinitions, isBiTool, executeBiTool, BI_SCOPES, BI_TOOL_SCOPES };
