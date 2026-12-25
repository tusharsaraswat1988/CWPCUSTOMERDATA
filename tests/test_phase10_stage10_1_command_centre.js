/**
 * CWP Original Phase 10 — Stage 10.1 Verification Suite
 *
 * Tests:
 * 1. React routeRegistry.js D-17 permission alignment (zero invented permissions)
 * 2. All 7 approved roles + team_lead + field_staff visibility across routes & IA groups
 * 3. Removal of ui-lab from React production nav without deleting Vanilla ui-lab
 * 4. Command Centre service/API contract (all 12 widgets, PG vs unavailable, zero fake zeros)
 * 5. Command Centre D-17 role & BU/City/Zone/Route scope enforcement via /api/v1/command-centre/*
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const orgScopeService = require('../services/orgScopeService');
const commandCentreService = require('../services/commandCentreService');
const { handleApiV1Request } = require('../routes/v1/router');

const ROOT = path.resolve(__dirname, '..');

function parseRouteRegistryFromSource() {
  const src = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'shell', 'routeRegistry.js'), 'utf8');
  const startIdx = src.indexOf('export const ROUTE_REGISTRY =');
  const navIdx = src.indexOf('export const NAV_GROUPS =');
  assert.ok(startIdx !== -1 && navIdx !== -1, 'routeRegistry.js must export ROUTE_REGISTRY and NAV_GROUPS');

  const sanitized = src
    .slice(startIdx, navIdx)
    .replace('export const ROUTE_REGISTRY =', 'const ROUTE_REGISTRY =')
    .replace(/component:\s*[A-Za-z0-9_]+,?/g, '');
  const navSrc = src.slice(navIdx).replace('export const NAV_GROUPS =', 'const NAV_GROUPS =');
  const fn = new Function(`${sanitized}\n${navSrc}\nreturn { ROUTE_REGISTRY, NAV_GROUPS };`);
  return fn();
}

function hasRoutePerm(role, requiredPerm) {
  if (!requiredPerm) return true;
  const canonicalRole = orgScopeService.normalizeRole(role);
  const roleMap = orgScopeService.D17_ROLE_PERMISSIONS[canonicalRole] || {};
  if (Array.isArray(requiredPerm)) {
    return requiredPerm.some((p) => Boolean(roleMap[p]));
  }
  return Boolean(roleMap[requiredPerm]);
}

async function callV1({ method, reqPath, actor = null, actorType = 'admin', deps = {} }) {
  const req = Readable.from([]);
  req.method = method;
  req.url = reqPath;
  req.headers = { host: 'localhost' };

  let statusCode = 200;
  let raw = '';
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      this.statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) this.headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) raw += chunk.toString();
    }
  };

  await handleApiV1Request(req, res, new URL(reqPath, 'http://localhost'), {
    resolveAuthContext: async () => actor ? {
      actorType,
      actor,
      scope: orgScopeService.buildActorScope({ ...actor, actorType }),
      usedCookieAuth: false
    } : null,
    deps
  });

  return { statusCode, json: raw ? JSON.parse(raw) : null };
}

function makeMockPgDeps({ include050Columns = false } = {}) {
  const columns = {
    bookings: new Set(include050Columns ? ['business_unit_id', 'city_id', 'zone_id'] : ['business_unit_id']),
    routes: new Set(include050Columns ? ['business_unit_id', 'city_id', 'zone_id'] : []),
    staff: new Set(include050Columns ? ['business_unit_id', 'city_id', 'zone_id'] : []),
    payments: new Set(['business_unit_id']),
    service_jobs: new Set()
  };

  const tables = {
    dcc_daily_jobs: true,
    service_jobs: true,
    bookings: true,
    routes: true,
    route_stops: true,
    staff: true,
    staff_attendance_logs: true,
    payments: true,
    v_payments_effective: true,
    cities: include050Columns,
    zones: include050Columns,
    operational_closures: false,
    slot_capacity_policies: false,
    work_occurrences: false,
    contracts: false,
    contract_visits: false,
    dcc_carry_forwards: false,
    entitlement_accounts: false,
    invoices: false,
    staff_leave_requests: false
  };

  const queries = [];
  const mockDb = {
    isConfigured: () => true,
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('FROM public.dcc_daily_jobs') && sql.includes('GROUP BY dj.vehicle_id')) {
        return { rows: [{ repeat_cna_vehicles: 2 }] };
      }
      if (sql.includes('FROM public.dcc_daily_jobs') && sql.includes('cna_7d')) {
        return { rows: [{ cna_today: 1, cna_7d: 4 }] };
      }
      if (sql.includes('FROM public.dcc_daily_jobs') && sql.includes('dcc_completed')) {
        return { rows: [{ dcc_completed: 14 }] };
      }
      if (sql.includes('FROM public.dcc_daily_jobs')) {
        return { rows: [{ total_jobs: 20, pending_count: 4, completed_count: 14, car_not_available_count: 1, missed_count: 1 }] };
      }
      if (sql.includes('FROM public.service_jobs') && sql.includes('unassigned_special_jobs')) {
        return { rows: [{ unassigned_special_jobs: 3 }] };
      }
      if (sql.includes('FROM public.service_jobs') && sql.includes('overdue_special_jobs')) {
        return { rows: [{ overdue_special_jobs: 2 }] };
      }
      if (sql.includes('FROM public.service_jobs') && sql.includes('awaiting_verification')) {
        return { rows: [{ in_progress: 1, awaiting_verification: 2, verified: 5 }] };
      }
      if (sql.includes('FROM public.service_jobs')) {
        return { rows: [{ total_jobs: 8, car_wash_count: 4, solar_count: 2, detailing_count: 2, pending_count: 2, in_progress_count: 1, done_count: 5 }] };
      }
      if (sql.includes('unrouted_dcc_vehicles')) {
        return { rows: [{ unrouted_dcc_vehicles: 1 }] };
      }
      if (sql.includes('FROM public.staff s')) {
        return { rows: [{ active_staff_total: 10, checked_in_count: 8, checked_out_count: 2, on_leave_count: 1, weekly_off_count: 0, absent_count: 1, open_punch_count: 6, outside_geofence_count: 1, unlogged_count: 1 }] };
      }
      if (sql.includes('FROM public.bookings b') && sql.includes('expiring_7d')) {
        return { rows: [{ active_bookings: 45, expiring_7d: 5, expired_still_active: 2 }] };
      }
      return { rows: [] };
    }
  };

  const mockPaymentsRepo = {
    async getFinanceKpis() {
      return {
        confirmed_collections: '24000.00',
        confirmed_count: 12,
        pending_verification_amount: '3500.00',
        pending_verification_count: 3,
        unallocated_credit_amount: '1200.00',
        active_dues_amount: '9800.00',
        active_dues_count: 6,
        legacy_unverified_amount: '600.00',
        legacy_unverified_count: 1
      };
    }
  };

  return {
    queries,
    deps: {
      db: mockDb,
      paymentsRepo: mockPaymentsRepo,
      schemaCapabilities: { pgConfigured: true, tables, columns }
    }
  };
}

async function runTests() {
  console.log('\n=== CWP Phase 10 Stage 10.1 Command Centre & Permission Alignment Suite ===');
  let passed = 0;

  const run = async (name, fn) => {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  };

  const BU_VNS = '11111111-1111-4111-8111-000000000001';
  const BU_NOI = '11111111-1111-4111-8111-000000000002';
  const CITY_VNS = '22222222-2222-4222-8222-000000000001';
  const CITY_NOI = '22222222-2222-4222-8222-000000000002';
  const ZONE_VNS = '33333333-3333-4333-8333-000000000001';
  const ZONE_NOI = '33333333-3333-4333-8333-000000000002';
  const ROUTE_VNS = '44444444-4444-4444-8444-000000000001';

  await run('1. React routeRegistry permissions are canonical D17_ROLE_PERMISSIONS keys & IA has 7 groups without ui-lab', () => {
    const { ROUTE_REGISTRY, NAV_GROUPS } = parseRouteRegistryFromSource();
    assert.deepStrictEqual(NAV_GROUPS, [
      'Command Centre',
      'Customers & Engagement',
      'Bookings & Operations',
      'Workforce',
      'Services & Contracts',
      'Finance & Reporting',
      'System Administration'
    ]);

    const canonicalAll = new Set(
      Object.values(orgScopeService.D17_ROLE_PERMISSIONS || {}).flatMap((m) => Object.keys(m || {}))
    );
    const seenIds = new Set();
    const seenPaths = new Set();

    for (const r of ROUTE_REGISTRY) {
      assert.ok(!seenIds.has(r.id), `Duplicate route id: ${r.id}`);
      assert.ok(!seenPaths.has(r.path), `Duplicate route path: ${r.path}`);
      seenIds.add(r.id);
      seenPaths.add(r.path);
      assert.ok(NAV_GROUPS.includes(r.group), `Route ${r.id} group '${r.group}' must be in NAV_GROUPS`);
      assert.ok(r.permission !== null && r.permission !== undefined, `Route ${r.id} must declare explicit D-17 permission`);
      const perms = Array.isArray(r.permission) ? r.permission : [r.permission];
      for (const p of perms) {
        assert.ok(canonicalAll.has(p), `Route ${r.id} uses non-canonical permission '${p}'`);
      }
      assert.notStrictEqual(r.vanillaTab, 'ui-lab');
      for (const ql of (r.quickLinks || [])) {
        assert.notStrictEqual(ql.tab, 'ui-lab');
      }
    }

    // B7-C: Vanilla public/admin-v2 has been retired; React Admin serves /admin
    assert.ok(!fs.existsSync(path.join(ROOT, 'public', 'admin-v2', 'index.html')), 'Legacy public/admin-v2/index.html must be retired in B7-C');

    // Confirm AdminShell & App share the exact same ROUTE_REGISTRY permission checks
    const shellSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'shell', 'AdminShell.jsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'App.jsx'), 'utf8');
    assert.ok(shellSrc.includes('hasPermission(r.permission)'), 'AdminShell nav must enforce r.permission');
    assert.ok(appSrc.includes('hasPermission(route.permission)'), 'App route guard must enforce route.permission');
  });

  await run('2. All 7 D-17 roles + team_lead + field_staff resolve expected React Admin route visibility', () => {
    const { ROUTE_REGISTRY } = parseRouteRegistryFromSource();
    const visibleFor = (role) => ROUTE_REGISTRY.filter((r) => hasRoutePerm(role, r.permission)).map((r) => r.id);

    // Route Registry includes 20 canonical routes (including owner-only /ai-intelligence).
    assert.deepStrictEqual(visibleFor('superadmin'), [
      'dashboard', 'customers', 'communications', 'leads', 'bookings', 'operations', 'routes', 'staff', 'tracking',
      'contracts', 'solar', 'catalogue', 'pricing', 'record-payment', 'finance', 'payroll', 'reports', 'ai-intelligence', 'settings', 'security'
    ]);
    assert.deepStrictEqual(visibleFor('business_unit_admin'), [
      'dashboard', 'customers', 'communications', 'leads', 'bookings', 'operations', 'routes', 'staff', 'tracking',
      'contracts', 'solar', 'catalogue', 'pricing', 'payroll', 'reports', 'settings'
    ]);
    assert.deepStrictEqual(visibleFor('city_manager'), [
      'dashboard', 'customers', 'communications', 'leads', 'bookings', 'operations', 'routes', 'staff', 'tracking',
      'contracts', 'solar', 'catalogue', 'pricing', 'payroll', 'reports', 'settings'
    ]);
    assert.deepStrictEqual(visibleFor('finance_admin'), [
      'dashboard', 'customers', 'contracts', 'record-payment', 'finance', 'payroll', 'reports', 'settings'
    ]);
    assert.deepStrictEqual(visibleFor('supervisor'), [
      'dashboard', 'leads', 'operations', 'routes', 'staff', 'tracking', 'contracts', 'reports'
    ]);
    assert.deepStrictEqual(visibleFor('team_lead'), [
      'dashboard', 'leads', 'operations', 'routes', 'staff', 'tracking', 'contracts', 'reports'
    ]);
    assert.deepStrictEqual(visibleFor('cleaner'), []);
    assert.deepStrictEqual(visibleFor('field_staff'), []);
    assert.deepStrictEqual(visibleFor('customer'), []);
  });

  await run('3. Command Centre returns explicit unavailable state (never fake zeros) when PostgreSQL is unconfigured', async () => {
    const scope = orgScopeService.buildActorScope({ id: 'u-super', role: 'superadmin' });
    const overview = await commandCentreService.getOverview({
      date: '2026-12-16',
      scope,
      deps: { db: { isConfigured: () => false } }
    });
    assert.strictEqual(overview.readiness.pgConfigured, false);
    assert.strictEqual(overview.readiness.productionReady, false);
    assert.strictEqual(overview.widgets.length, 12);
    for (const w of overview.widgets) {
      assert.strictEqual(w.status, 'unavailable', `Widget ${w.key} must be unavailable when DB unconfigured`);
      assert.strictEqual(w.metrics, null, `Widget ${w.key} must have null metrics when unavailable`);
    }
  });

  await run('4. Command Centre returns real PG metrics for baseline tables and unavailable for 053/054 pending widgets', async () => {
    const scope = orgScopeService.buildActorScope({ id: 'u-super', role: 'superadmin' });
    const { deps } = makeMockPgDeps({ include050Columns: false });
    const overview = await commandCentreService.getOverview({
      date: '2026-12-16',
      scope,
      deps
    });

    assert.strictEqual(overview.readiness.pgConfigured, true);
    assert.strictEqual(overview.readiness.productionReady, false);
    assert.strictEqual(overview.widgets.length, 12);

    const byKey = new Map(overview.widgets.map((w) => [w.key, w]));
    assert.strictEqual(byKey.get('todays_dcc_expected_work').status, 'partial');
    assert.strictEqual(byKey.get('todays_dcc_expected_work').metrics.totalJobs, 20);
    assert.strictEqual(byKey.get('todays_dcc_expected_work').metrics.completed, 14);
    assert.strictEqual(byKey.get('unassigned_work_queue').metrics.totalUnassigned, 4);
    assert.strictEqual(byKey.get('overdue_and_carry_forward').metrics.overdueSpecialJobs, 2);
    assert.strictEqual(byKey.get('overdue_and_carry_forward').metrics.carryForwardPending, null);
    assert.strictEqual(byKey.get('overdue_and_carry_forward').metrics.carryForwardStatus, 'unavailable');
    assert.strictEqual(byKey.get('closures_and_schedule_conflicts').status, 'unavailable');
    assert.strictEqual(byKey.get('closures_and_schedule_conflicts').metrics, null);
    assert.strictEqual(byKey.get('upcoming_solar_amc_visits').status, 'unavailable');
    assert.strictEqual(byKey.get('upcoming_solar_amc_visits').metrics, null);
    assert.strictEqual(byKey.get('unpaid_and_overdue_invoices').metrics.pendingVerificationCount, 3);
    assert.strictEqual(byKey.get('unpaid_and_overdue_invoices').metrics.pendingVerificationAmount, 3500);
    assert.strictEqual(byKey.get('unpaid_and_overdue_invoices').metrics.overdueInvoicesCount, null);

    const alerts = await commandCentreService.getAlerts({ date: '2026-12-16', scope, deps });
    assert.ok(alerts.alerts.some((a) => a.id === 'alert-pending-payments' && a.count === 3));
    assert.ok(alerts.alerts.some((a) => a.id === 'alert-unassigned-work' && a.count === 4));
    assert.strictEqual(alerts.unavailableAlertSources.length, 2);
  });

  await run('5. Command Centre HTTP contract enforces D-17 roles & BU/City/Zone/Route boundaries', async () => {
    const { deps, queries } = makeMockPgDeps({ include050Columns: true });
    const routeDeps = { commandCentreDeps: deps };

    // Unauthenticated -> 401
    const unauth = await callV1({ method: 'GET', reqPath: '/api/v1/command-centre/overview', deps: routeDeps });
    assert.strictEqual(unauth.statusCode, 401);

    // Cleaner / field_staff / customer -> 403
    const cleanerRes = await callV1({
      method: 'GET',
      reqPath: '/api/v1/command-centre/overview',
      actorType: 'staff',
      actor: { id: 'stf-1', role: 'field_staff', businessUnitIds: [BU_VNS], cityIds: [CITY_VNS] },
      deps: routeDeps
    });
    assert.strictEqual(cleanerRes.statusCode, 403);

    const custRes = await callV1({
      method: 'GET',
      reqPath: '/api/v1/command-centre/alerts',
      actorType: 'admin',
      actor: { id: 'cust-1', role: 'customer', customerId: 'cust-1' },
      deps: routeDeps
    });
    assert.strictEqual(custRes.statusCode, 403);

    // Finance admin: sees Widget 10, 11, 12 only; operational 1-9 restricted; cross-BU -> 403
    const finActor = { id: 'u-fin', role: 'finance_admin', businessUnitIds: [BU_VNS] };
    const finCrossBu = await callV1({
      method: 'GET',
      reqPath: `/api/v1/command-centre/overview?businessUnitId=${BU_NOI}`,
      actor: finActor,
      deps: routeDeps
    });
    assert.strictEqual(finCrossBu.statusCode, 403);

    const finOk = await callV1({
      method: 'GET',
      reqPath: `/api/v1/command-centre/overview?date=2026-12-16&businessUnitId=${BU_VNS}`,
      actor: finActor,
      deps: routeDeps
    });
    assert.strictEqual(finOk.statusCode, 200);
    const finByNum = new Map(finOk.json.data.widgets.map((w) => [w.number, w]));
    assert.strictEqual(finByNum.get(1).status, 'restricted');
    assert.strictEqual(finByNum.get(7).status, 'restricted');
    assert.strictEqual(finByNum.get(11).visibility, 'visible');
    assert.strictEqual(finByNum.get(11).metrics.pendingVerificationCount, 3);

    // City manager: Widget 11 restricted, cross-city -> 403, own city -> 200 with city_id filter
    const cmActor = { id: 'u-cm', role: 'city_manager', businessUnitIds: [BU_VNS], cityIds: [CITY_VNS] };
    const cmCrossCity = await callV1({
      method: 'GET',
      reqPath: `/api/v1/command-centre/overview?cityId=${CITY_NOI}`,
      actor: cmActor,
      deps: routeDeps
    });
    assert.strictEqual(cmCrossCity.statusCode, 403);

    const cmOk = await callV1({
      method: 'GET',
      reqPath: `/api/v1/command-centre/overview?date=2026-12-16&cityId=${CITY_VNS}`,
      actor: cmActor,
      deps: routeDeps
    });
    assert.strictEqual(cmOk.statusCode, 200);
    const cmByNum = new Map(cmOk.json.data.widgets.map((w) => [w.number, w]));
    assert.strictEqual(cmByNum.get(11).status, 'restricted');
    assert.strictEqual(cmByNum.get(1).status, 'partial');
    assert.ok(queries.some((q) => q.sql.includes('city_id = ANY(')), 'City manager query must enforce city_id filter');

    // Team lead (alias -> supervisor): Widgets 8-11 restricted, cross-zone -> 403
    const tlActor = { id: 'u-tl', role: 'team_lead', businessUnitIds: [BU_VNS], zoneIds: [ZONE_VNS], routeIds: [ROUTE_VNS] };
    const tlCrossZone = await callV1({
      method: 'GET',
      reqPath: `/api/v1/command-centre/overview?zoneId=${ZONE_NOI}`,
      actor: tlActor,
      deps: routeDeps
    });
    assert.strictEqual(tlCrossZone.statusCode, 403);

    const tlOk = await callV1({
      method: 'GET',
      reqPath: '/api/v1/command-centre/overview?date=2026-12-16',
      actor: tlActor,
      deps: routeDeps
    });
    assert.strictEqual(tlOk.statusCode, 200);
    assert.strictEqual(tlOk.json.data.actor.role, 'supervisor');
    const tlByNum = new Map(tlOk.json.data.widgets.map((w) => [w.number, w]));
    for (const num of [8, 9, 10, 11]) {
      assert.strictEqual(tlByNum.get(num).status, 'restricted', `Widget ${num} must be restricted for team_lead/supervisor`);
    }
    assert.strictEqual(tlByNum.get(1).visibility, 'visible');
  });

  await run('6. City Manager fails closed as unavailable (no cross-city leak) when 050 city_id columns are absent', async () => {
    const { deps } = makeMockPgDeps({ include050Columns: false });
    const cmScope = orgScopeService.buildActorScope({
      id: 'u-cm',
      role: 'city_manager',
      businessUnitIds: [BU_VNS],
      cityIds: [CITY_VNS]
    });
    const overview = await commandCentreService.getOverview({ date: '2026-12-16', scope: cmScope, deps });
    const w1 = overview.widgets.find((w) => w.number === 1);
    const w10 = overview.widgets.find((w) => w.number === 10);
    assert.strictEqual(w1.status, 'unavailable');
    assert.strictEqual(w1.metrics, null);
    assert.strictEqual(w10.status, 'unavailable');
    assert.strictEqual(w10.metrics, null);
  });

  console.log(`\nPhase 10 Stage 10.1 Suite Summary: ${passed} passed, 0 failed.\n`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
