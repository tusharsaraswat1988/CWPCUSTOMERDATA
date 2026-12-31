'use strict';

const assert = require('node:assert/strict');
const {
  BI_SCOPES,
  BI_TOOL_SCOPES,
  scopesForEnv,
  checkRegistryDrift
} = require('../services/aiScopeRegistry');
const {
  istDate,
  istTimestampBounds,
  resolvePeriod,
  buildReportEnvelope,
  withReadOnlyTx
} = require('../services/biDateUtils');
const { ENTITIES, discoverBusinessData, getEntityDef } = require('../services/biSemanticRegistry');
const { executeUniversalQuery } = require('../services/biDataQueryEngine');
const { handleMcp, allTools } = require('../routes/v1/aiMcpGateway');
const { handleDiscovery } = require('../services/aiOAuthDiscovery');

const OWNER_BU = '80000000-0000-4000-8000-000000000002';
const TOKEN = 'A'.repeat(43);

async function runUnitAndSecurityTests() {
  // 1. Registry & drift check (no drift in code)
  const biEnv = { AI_READ_GATEWAY_ENABLED: 'true', AI_BI_GATEWAY_ENABLED: 'true', AI_OAUTH_ENABLED: 'true', AI_OWNER_ORIGIN: 'https://cwpdetailers.in', AI_OAUTH_ISSUER: 'https://cwpdetailers.in' };
  const drift = checkRegistryDrift({ env: biEnv });
  assert.equal(drift.consistent, true, 'BI registry should have zero code errors');
  assert.equal(drift.biScopeCount, 10);
  assert.equal(drift.biToolCount, 19);
  const discScopes = scopesForEnv(biEnv);
  for (const s of BI_SCOPES) assert.ok(discScopes.includes(s), `OAuth discovery must advertise ${s}`);
  const discRes = { setHeader() {}, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
  handleDiscovery({ method: 'GET' }, discRes, biEnv);
  assert.equal(discRes.status, 200);
  for (const s of BI_SCOPES) assert.ok(discRes.body.scopes_supported.includes(s));
  console.log('PASS 1: Canonical scope registry, OAuth discovery, and zero drift');

  // 2. IST date & period resolution
  // 2026-12-30T20:00:00Z === 2026-12-31T01:30:00+05:30 (IST midnight boundary!)
  const istBoundary = new Date('2026-12-30T20:00:00.000Z');
  assert.equal(istDate(istBoundary), '2026-12-31', 'Must use Asia/Kolkata date, not UTC');
  assert.deepEqual(resolvePeriod({ period: 'yesterday' }, istBoundary).from, '2026-12-30');
  assert.equal(resolvePeriod({ period: 'last_3_days' }, istBoundary).dayCount, 3);
  assert.equal(resolvePeriod({ period: 'this_month' }, istBoundary).from, '2026-12-01');
  assert.equal(resolvePeriod({ period: 'previous_month' }, istBoundary).from, '2026-11-01');
  assert.equal(resolvePeriod({ period: 'previous_month' }, istBoundary).to, '2026-11-30');
  assert.deepEqual(istTimestampBounds('2026-12-31', '2026-12-31'), {
    startAt: '2026-12-31T00:00:00+05:30',
    endExclusiveAt: '2027-01-01T00:00:00+05:30'
  });
  assert.throws(() => resolvePeriod({ from: '2026-12-31', to: '2026-12-01' }), RangeError);
  console.log('PASS 2: Asia/Kolkata timezone boundaries & period resolution');

  // 3. Semantic catalogue security & restricted-field exclusions
  const forbiddenEntities = [
    'admin_users', 'auth_sessions', 'otp_challenges', 'staff_auth', 'staff_devices',
    'ai_agent_read_tokens', 'ai_oauth_clients', 'ai_oauth_authorization_codes',
    'ai_oauth_refresh_tokens', 'ai_owner_credentials', 'ai_owner_challenges'
  ];
  for (const bad of forbiddenEntities) {
    assert.equal(getEntityDef(bad), null, `Security table ${bad} must NEVER be exposed`);
  }
  const forbiddenFields = {
    staff: ['aadhar_number', 'pan_number', 'driving_license_number', 'salary', 'salary_amount', 'bank_passbook_url', 'primary_device_id'],
    staff_attendance_logs: ['checkin_device_id', 'checkout_device_id', 'checkin_photo_url', 'checkout_photo_url'],
    dcc_daily_jobs: ['photo_url'],
    refund_requests: ['payout_account_details'],
    communication_messages: ['rendered_content_enc', 'recipient_address_hash'],
    public_enquiry_submissions: ['client_ip_hash', 'user_agent_hash'],
    service_evidence_records: ['storage_ref']
  };
  for (const [ent, fields] of Object.entries(forbiddenFields)) {
    const def = getEntityDef(ent);
    assert.ok(def, `Entity ${ent} must exist`);
    for (const fld of fields) {
      assert.equal(Object.hasOwn(def.fields, fld), false, `Restricted field ${ent}.${fld} must NEVER be selectable`);
    }
  }
  const catPartial = discoverBusinessData({ scopes: ['bi.dcc.read'] });
  assert.ok(catPartial.totalEntities >= 25);
  assert.equal(catPartial.entities.find(e => e.entity === 'dcc_daily_jobs').authorized, true);
  assert.equal(catPartial.entities.find(e => e.entity === 'payments').authorized, false);
  console.log(`PASS 3: Semantic catalogue (${catPartial.totalEntities} entities) excludes secrets, KYC, and internal tables`);

  // 4. Universal query engine security & validation (no SQL injection, no scope bypass)
  const stubClient = { query: async (sql, params) => ({ rows: sql.startsWith('SELECT COUNT') ? [{ total: 0 }] : [] }) };
  await assert.rejects(
    executeUniversalQuery(stubClient, { businessUnitId: OWNER_BU, scopes: ['bi.data.query', 'bi.workforce.read'], query: { entity: 'staff', operation: 'list', fields: ['salary'] } }),
    (e) => e.code === 'RESTRICTED_FIELD'
  );
  await assert.rejects(
    executeUniversalQuery(stubClient, { businessUnitId: OWNER_BU, scopes: ['bi.data.query', 'bi.workforce.read'], query: { entity: 'staff', operation: 'list', fields: ['aadhar_number'] } }),
    (e) => e.code === 'RESTRICTED_FIELD'
  );
  await assert.rejects(
    executeUniversalQuery(stubClient, { businessUnitId: OWNER_BU, scopes: ['bi.data.query', 'bi.dcc.read'], query: { entity: 'payments', operation: 'list' } }),
    (e) => e.code === 'INSUFFICIENT_SCOPE'
  );
  await assert.rejects(
    executeUniversalQuery(stubClient, { businessUnitId: OWNER_BU, scopes: ['bi.data.query', 'bi.dcc.read'], query: { entity: 'dcc_daily_jobs', operation: 'list', include: ['assigned_staff'] } }),
    (e) => e.code === 'INSUFFICIENT_SCOPE'
  );
  await assert.rejects(
    executeUniversalQuery(stubClient, { businessUnitId: OWNER_BU, scopes: ['bi.data.query', 'bi.dcc.read'], query: { entity: 'dcc_daily_jobs; DROP TABLE customers;--', operation: 'list' } }),
    (e) => e.code === 'UNKNOWN_ENTITY'
  );
  await assert.rejects(
    executeUniversalQuery(stubClient, { businessUnitId: OWNER_BU, scopes: ['bi.data.query', 'bi.dcc.read'], query: { entity: 'dcc_daily_jobs', operation: 'list', filters: [{ field: 'status = 1 OR 1=1--', operator: 'eq', value: 'x' }] } }),
    (e) => e.code === 'INVALID_QUERY'
  );
  await assert.rejects(
    executeUniversalQuery(stubClient, { businessUnitId: OWNER_BU, scopes: ['bi.data.query', 'bi.dcc.read'], query: { entity: 'dcc_daily_jobs', operation: 'delete' } }),
    (e) => e.code === 'INVALID_QUERY'
  );
  console.log('PASS 4: Universal query engine blocks restricted fields, scope escalation, SQLi, and mutations');

  // 5. Dotted relation JOIN inclusion in GROUP BY SQL
  let capturedAggSql = '';
  const captureClient = {
    query: async (sql) => {
      capturedAggSql = sql;
      return { rows: [{ 'route.route_name': 'R1', count: 1 }] };
    }
  };
  await executeUniversalQuery(captureClient, {
    businessUnitId: OWNER_BU,
    scopes: ['bi.data.query', 'bi.dcc.read'],
    query: { entity: 'dcc_daily_jobs', operation: 'group', groupBy: ['route.route_name'], aggregations: [{ fn: 'count', as: 'count' }] }
  });
  assert.match(capturedAggSql, /LEFT JOIN public\.routes rr ON rr\.id = dj\.route_id/, 'GROUP BY dotted relation must include LEFT JOIN');
  console.log('PASS 5: Relation JOINs properly emitted for GROUP BY dotted fields');

  // 6. MCP gateway tool discovery, annotations, versioning, and scope gating
  const tools = allTools(biEnv);
  assert.equal(tools.length, 8 + 19 + 1, '8 base + 19 BI + 1 profile = 28 tools');
  for (const name of Object.keys(BI_TOOL_SCOPES)) {
    const t = tools.find((x) => x.name === name);
    assert.ok(t, `Missing MCP tool ${name}`);
    assert.equal(t.annotations.readOnlyHint, true);
    assert.equal(t.annotations.destructiveHint, false);
    assert.deepEqual(t.securitySchemes[0].scopes, [...BI_TOOL_SCOPES[name]]);
  }
  assert.match(tools.find(t => t.name === 'cwp_dcc_report').description, /dcc_daily_jobs/);
  assert.match(tools.find(t => t.name === 'cwp_service_jobs_report').description, /excludes Daily Car Cleaning/i);

  const callMcp = async (method, params = {}, scopes = [...BI_SCOPES], biRunner = async () => buildReportEnvelope({ reportType: 'dcc_report', summary: { completedCycles: 4 } })) => {
    const req = { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN }, body: { jsonrpc: '2.0', id: 1, method, params } };
    const headers = {};
    const res = {
      headers,
      setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
      writeHead(s) { this.status = s; },
      end(b) { this.body = b && JSON.parse(b); }
    };
    await handleMcp(req, res, {}, biEnv, undefined, undefined, undefined, async () => ({ scopes, profile: { id: 'cwp_test' } }), biRunner);
    return res;
  };
  const initRes = await callMcp('initialize', { protocolVersion: '2025-11-25' });
  assert.equal(initRes.body.result.serverInfo.version, '2.0.0');
  const dccCall = await callMcp('tools/call', { name: 'cwp_dcc_report', arguments: { period: 'today' } });
  assert.equal(dccCall.status, 200);
  assert.equal(dccCall.body.result.isError, false);
  assert.equal(dccCall.body.result.structuredContent.reportType, 'dcc_report');
  const deniedFin = await callMcp('tools/call', { name: 'cwp_financial_summary', arguments: {} }, ['bi.read']);
  assert.equal(deniedFin.status, 403);
  assert.match(deniedFin.headers['www-authenticate'] || '', /insufficient_scope/);
  console.log('PASS 6: MCP gateway exposes all 19 read-only BI tools with OAuth scopes & structuredContent');

  // 7. Envelope contract guarantees
  const envFail = buildReportEnvelope({ reportType: 'test', dataQuality: { unavailableDomains: [{ domain: 'finance', reason: 'missing scope' }] } });
  assert.equal(envFail.dataQuality.complete, false);
  assert.equal(envFail.timezone, 'Asia/Kolkata');
  assert.equal(envFail.currency, 'INR');
  assert.equal(envFail.schemaVersion, '1.0');
  assert.ok(envFail.traceId);
  console.log('PASS 7: Standardized reporting envelope contract verified');
}

async function runLiveDbDevTests() {
  const { loadSafeDevTestEnv } = require('../lib/loadDevTestEnv');
  const loaded = loadSafeDevTestEnv();
  if (!loaded.host || !loaded.host.includes('ep-weathered-frost-bi6gwflo')) {
    console.log('SKIP live DB-DEV tests: verified DB-DEV host not configured');
    return;
  }
  const db = require('../db');
  const reports = require('../services/biReportingService');
  console.log(`RUNNING live DB-DEV read-only verification on host: ${loaded.host}`);

  // Pick a real business unit with data (customers + dcc/payments/contracts)
  const buRes = await db.query(`
    SELECT c.business_unit_id, COUNT(*)::int AS customers
    FROM public.customers c
    WHERE c.business_unit_id IS NOT NULL
    GROUP BY 1
    ORDER BY
      (SELECT COUNT(*) FROM public.dcc_daily_jobs dj JOIN public.customers dc ON dc.id=dj.customer_id WHERE dc.business_unit_id=c.business_unit_id) DESC,
      COUNT(*) DESC
    LIMIT 1
  `);
  const buId = buRes.rows[0]?.business_unit_id;
  assert.ok(buId, 'Expected at least one business unit with data in DB-DEV');

  // Verify transaction_read_only actually blocks writes!
  let writeBlocked = false;
  try {
    await withReadOnlyTx(db, async (client) => {
      const ro = await client.query("SELECT current_setting('transaction_read_only') AS ro");
      assert.equal(ro.rows[0].ro, 'on');
      await client.query("DELETE FROM public.customers WHERE FALSE");
    });
  } catch (err) {
    // PostgreSQL 25006 = read_only_sql_transaction
    if (err.code === '25006') writeBlocked = true;
    else throw err;
  }
  assert.equal(writeBlocked, true, 'PostgreSQL READ ONLY transaction MUST reject DML with SQLSTATE 25006');
  console.log('PASS DB-DEV 1: Read-only PostgreSQL transaction actively rejects DML (SQLSTATE 25006)');

  // Execute EVERY reporting domain inside a real READ-ONLY transaction on DB-DEV
  const allScopes = [...BI_SCOPES];
  const results = await withReadOnlyTx(db, async (client) => {
    const ctx = { businessUnitId: buId, scopes: allScopes, args: { period: 'all_time' } };
    return {
      daily: await reports.dailyBusinessSummary(client, { businessUnitId: buId, scopes: allScopes, args: { period: 'today' } }),
      dcc: await reports.dccReport(client, ctx),
      jobs: await reports.serviceJobsReport(client, ctx),
      missed: await reports.missedServicesReport(client, ctx),
      att: await reports.staffAttendanceReport(client, ctx),
      perf: await reports.staffPerformanceReport(client, ctx),
      exc: await reports.operationalExceptionsReport(client, ctx),
      fin: await reports.financialSummaryReport(client, ctx),
      dues: await reports.outstandingPaymentsReport(client, { businessUnitId: buId, args: {} }),
      crm: await reports.crmReport(client, ctx),
      caps: await reports.reportCapabilities(client, { scopes: allScopes }),
      health: await reports.reportHealth(client, { env: { AI_BI_GATEWAY_ENABLED: 'true' } }),
      qDcc: await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: 'dcc_daily_jobs', operation: 'list', include: ['customer', 'vehicle', 'assigned_staff'], pagination: { limit: 10 } } }),
      qPayGroup: await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: 'payments', operation: 'group', groupBy: ['payment_mode', 'verification_status'], aggregations: [{ fn: 'count', as: 'count' }, { fn: 'sum', field: 'amount', as: 'total_amount' }] } }),
      qStaff: await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: 'staff', operation: 'list', pagination: { limit: 10 } } }),
      qContracts: await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: 'contracts', operation: 'group', groupBy: ['contract_type', 'status'], aggregations: [{ fn: 'count', as: 'count' }] } }),
      qCompare: await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: 'payments', operation: 'compare', period: 'this_month' } }),
      // Unanticipated flexible query: filter vehicles by active + relate customer
      qVehicles: await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: 'vehicles', operation: 'list', include: ['customer'], filters: [{ field: 'is_active', operator: 'eq', value: true }], pagination: { limit: 5 } } }),
      // Query ALL entities smoke test (count operation) — ensures zero broken table/column names!
      entitySmoke: await (async () => {
        const out = [];
        for (const ent of Object.keys(ENTITIES)) {
          const r = await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: ent, operation: 'count' } });
          out.push({ entity: ent, count: r.summary.count });
        }
        return out;
      })()
    };
  });

  // Reconcile DCC counts against raw SQL
  const rawDcc = await db.query('SELECT COUNT(*)::int AS n FROM public.dcc_daily_jobs dj JOIN public.customers c ON c.id=dj.customer_id WHERE c.business_unit_id=$1', [buId]);
  assert.equal(results.dcc.summary.totalScheduledCycles, rawDcc.rows[0].n, 'DCC report count must match canonical table');
  assert.equal(results.qDcc.summary.totalMatchingRecords, rawDcc.rows[0].n, 'Universal query DCC count must match canonical table');
  assert.equal(results.health.summary.readOnlyTransactionEnforced, true);
  assert.equal(results.daily.dataQuality.complete, true);
  assert.equal(results.caps.summary.consistent, true);
  console.log(`PASS DB-DEV 2: All 12 reporting domains + 6 flexible queries + ${results.entitySmoke.length}/${Object.keys(ENTITIES).length} entity SQL smoke counts succeeded & reconciled`);
  console.log('DB-DEV SUMMARY:', JSON.stringify({
    dccTotalCycles: results.dcc.summary.totalScheduledCycles,
    dccCompleted: results.dcc.summary.completedCycles,
    dccUniqueVehiclesCleaned: results.dcc.summary.uniqueVehiclesCleaned,
    openInvoices: results.dues.summary.openInvoicesCount,
    totalOutstanding: results.dues.summary.totalOutstanding,
    awaitingVerificationCount: results.dues.summary.awaitingVerificationCount,
    activeStaff: results.att.summary.activeStaff,
    healthStatus: results.health.summary.status
  }));

  // Also test Customer 360 if any customer exists in this BU
  const cRes = await db.query('SELECT id FROM public.customers WHERE business_unit_id=$1 AND deleted_at IS NULL LIMIT 1', [buId]);
  if (cRes.rows[0]) {
    const c360 = await withReadOnlyTx(db, (client) => reports.customer360Report(client, { businessUnitId: buId, args: { customerId: cRes.rows[0].id } }));
    assert.equal(c360.summary.found, true);
    console.log('PASS DB-DEV 3: Customer 360 verified end-to-end');
  }

  await db.end?.();
}

(async () => {
  await runUnitAndSecurityTests();
  if (process.argv.includes('--db-dev')) {
    await runLiveDbDevTests();
  }
  console.log('ALL AI BI GATEWAY TESTS PASSED');
  process.exit(0);
})().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
