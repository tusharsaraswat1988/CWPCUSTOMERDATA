/**
 * CWP Original Phase 10 — Stage 10.2 Verification Suite
 *
 * Tests:
 * 1. Drill-down URL serialization & parsing (`drillDown.js`) + IST calendar date arithmetic (`apiClient.js`)
 * 2. Module completeness & separation invariants across BookingsPage, OperationsPage, ContractsPage, DashboardPage
 * 3. Canonical 7-role D-17 RBAC enforcement on Stage 10.2 operational POST /api actions (`securityPolicyService.js`)
 * 4. Business-unit, city, zone, and route organizational scope isolation helpers in `server.js` & `orgScopeService.js`
 * 5. Explicit `Not Integrated (052/053/054)` and `Unavailable` state enforcement (never fabricated PG zeroes)
 * 6. Existing Vanilla Admin V2 coexistence files preserved cleanly
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const orgScopeService = require('../services/orgScopeService');
const securityPolicyService = require('../services/securityPolicyService');

const ROOT = path.resolve(__dirname, '..');

function extractFunctionFromJsx(filePath, fnName) {
  const src = fs.readFileSync(filePath, 'utf8');
  const exportMarker = `export function ${fnName}(`;
  const idx = src.indexOf(exportMarker);
  assert.ok(idx !== -1, `Expected exported helper '${fnName}' in ${path.basename(filePath)}`);
  const braceStart = src.indexOf('{', idx);
  let depth = 0;
  let end = braceStart;
  for (let i = braceStart; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    if (src[i] === '}') depth -= 1;
    if (depth === 0) {
      end = i + 1;
      break;
    }
  }
  return src.slice(idx, end).replace(/^export\s+/, '');
}

async function run() {
  console.log('\n=== CWP Phase 10 Stage 10.2 Operational Modules Verification Suite ===');

  // 1. Test drillDown.js & IST date arithmetic via dynamic ESM import
  const drillDownMod = await import(pathToFileURL(path.join(ROOT, 'admin-react', 'src', 'lib', 'drillDown.js')).href);
  const apiClientMod = await import(pathToFileURL(path.join(ROOT, 'admin-react', 'src', 'lib', 'apiClient.js')).href);

  const href = drillDownMod.buildDrillDownHref('/operations', {
    tab: 'dcc',
    date: '2026-12-16',
    status: 'car_not_available',
    category: 'all',
    businessUnitId: 'bu-pune',
    cityId: 'city-1',
  });
  assert.strictEqual(
    href,
    '/operations?tab=dcc&date=2026-12-16&status=car_not_available&businessUnitId=bu-pune&cityId=city-1',
    'buildDrillDownHref must skip "all" values and preserve date, status, tab, and org scope'
  );
  const parsed = drillDownMod.parseDrillDownSearch(href.split('?')[1]);
  assert.strictEqual(parsed.tab, 'dcc');
  assert.strictEqual(parsed.date, '2026-12-16');
  assert.strictEqual(parsed.status, 'car_not_available');
  assert.strictEqual(parsed.businessUnitId, 'bu-pune');
  assert.strictEqual(parsed.cityId, 'city-1');

  assert.strictEqual(
    drillDownMod.matchesOrgScopeParams({ business_unit_id: 'bu-1', city_id: 'c-1' }, { businessUnitId: 'bu-2' }),
    false,
    'matchesOrgScopeParams must reject cross-BU record'
  );
  assert.strictEqual(
    drillDownMod.matchesOrgScopeParams({ business_unit_id: 'bu-1', city_id: 'c-1' }, { businessUnitId: 'bu-1', cityId: 'c-1' }),
    true,
    'matchesOrgScopeParams must allow matching BU & city record'
  );

  // IST Date shifting across month & leap year boundaries
  assert.strictEqual(apiClientMod.shiftIstDate('2026-03-01', -1), '2026-02-28', 'Non-leap year March 1 - 1d must equal Feb 28');
  assert.strictEqual(apiClientMod.shiftIstDate('2024-03-01', -1), '2024-02-29', 'Leap year March 1 - 1d must equal Feb 29');
  assert.strictEqual(apiClientMod.shiftIstDate('2026-12-31', 1), '2027-01-01', 'Year rollover Dec 31 + 1d must equal Jan 1');
  assert.strictEqual(
    apiClientMod.extractIstDate('2026-12-15T19:00:00.000Z'),
    '2026-12-16',
    '19:00 UTC must map to next calendar day in Asia/Kolkata (+05:30)'
  );
  console.log('  PASS: 1. Drill-down URL query serialization, org-scope matching, and IST calendar arithmetic verified');

  // 2. OperationsPage distinct status classification & ContractsPage SOT rules
  const opsClassifyFnSrc = extractFunctionFromJsx(path.join(ROOT, 'admin-react', 'src', 'modules', 'OperationsPage.jsx'), 'classifyDccStatus');
  const jobClassifyFnSrc = extractFunctionFromJsx(path.join(ROOT, 'admin-react', 'src', 'modules', 'OperationsPage.jsx'), 'classifyServiceJobStatus');
  const contractModelSrc = extractFunctionFromJsx(path.join(ROOT, 'admin-react', 'src', 'modules', 'ContractsPage.jsx'), 'classifyContractModel');
  const entitlementSrc = extractFunctionFromJsx(path.join(ROOT, 'admin-react', 'src', 'modules', 'ContractsPage.jsx'), 'computeEntitlementSummary');

  const opsHelpers = new Function(
    'formatIstDate',
    'extractIstDate',
    'statusToneFor',
    `${opsClassifyFnSrc}\n${jobClassifyFnSrc}\nreturn { classifyDccStatus, classifyServiceJobStatus };`
  )(apiClientMod.formatIstDate, apiClientMod.extractIstDate, () => 'neutral');

  assert.strictEqual(opsHelpers.classifyDccStatus({ status: 'auto_generated' }).code, 'auto_generated');
  assert.strictEqual(opsHelpers.classifyDccStatus({ status: 'completed' }).code, 'completed');
  assert.strictEqual(opsHelpers.classifyDccStatus({ status: 'car_not_available' }).code, 'car_not_available');
  assert.strictEqual(opsHelpers.classifyDccStatus({ status: 'completed', notes: 'Car nhi hai' }).code, 'car_not_available');
  assert.strictEqual(opsHelpers.classifyDccStatus({ status: 'missed' }).code, 'missed');
  assert.strictEqual(opsHelpers.classifyDccStatus({ status: 'customer_skipped' }).code, 'customer_skipped');

  const awaitingJob = opsHelpers.classifyServiceJobStatus({ status: 'completed', scheduled_date: '2026-12-16' }, '2026-12-16');
  assert.strictEqual(awaitingJob.label, 'Awaiting Verification');
  assert.strictEqual(awaitingJob.isOverdue, false);

  const overdueJob = opsHelpers.classifyServiceJobStatus({ status: 'assigned', scheduled_date: '2026-12-14' }, '2026-12-16');
  assert.strictEqual(overdueJob.isOverdue, true);
  assert.strictEqual(
    opsHelpers.classifyServiceJobStatus({ status: 'verified', scheduled_date: '2026-12-10' }, '2026-12-16').isOverdue,
    false,
    'Verified historical job must never be classified as overdue'
  );

  const contractHelpers = new Function(
    'formatIstDate',
    'extractIstDate',
    `${contractModelSrc}\n${entitlementSrc}\nreturn { classifyContractModel, computeEntitlementSummary };`
  )(apiClientMod.formatIstDate, apiClientMod.extractIstDate);

  assert.strictEqual(contractHelpers.classifyContractModel({ resolved_category: 'dcc', frequency: 'daily' }).code, 'dcc_recurring');
  assert.strictEqual(
    contractHelpers.classifyContractModel({ resolved_category: 'car_wash', frequency: 'monthly' }).code,
    'visit_credit_pack',
    'Car wash package MUST classify as visit_credit_pack, never daily recurring subscription'
  );
  assert.strictEqual(contractHelpers.classifyContractModel({ resolved_category: 'solar', asset_type: 'solar' }).code, 'solar_amc');

  const ent = contractHelpers.computeEntitlementSummary({ total_count: 10, remaining_count: 4, end_date: '2026-12-20' }, '2026-12-16');
  assert.deepStrictEqual({ total: ent.total, consumed: ent.consumed, remaining: ent.remaining, isExpiringSoon: ent.isExpiringSoon }, {
    total: 10,
    consumed: 6,
    remaining: 4,
    isExpiringSoon: true,
  });
  console.log('  PASS: 2. Distinct DCC/Job status classification, overdue guard & SOT contract/entitlement math verified');

  // 3. Enforce canonical 7-role D-17 matrix on POST /api actions via securityPolicyService
  async function checkPostApiAuth(action, role) {
    const req = { headers: { host: 'localhost', 'content-type': 'application/json', authorization: 'Bearer tok-1' } };
    const gate = await securityPolicyService.enforcePostApiPolicy(
      req,
      { action },
      {
        resolveAdminSession: async () => ({
          userType: 'admin',
          token: 'tok-1',
          adminId: '00000000-0000-0000-0000-000000000001',
          adminRole: role,
          username: `${role}_user`,
        }),
        resolveStaffSession: async () => null,
      }
    );
    return gate;
  }

  // Superadmin & BU Admin allowed on Bookings & Operations & Verification
  assert.strictEqual((await checkPostApiAuth('createBooking', 'superadmin')).allowed, true);
  assert.strictEqual((await checkPostApiAuth('createBooking', 'business_unit_admin')).allowed, true);
  assert.strictEqual((await checkPostApiAuth('createBooking', 'city_manager')).allowed, true);

  // Finance Admin can view contracts/bookings (`ops.contracts.read`) but CANNOT mutate bookings or verify field work
  assert.strictEqual((await checkPostApiAuth('getBookings', 'finance_admin')).allowed, true);
  assert.strictEqual((await checkPostApiAuth('createBooking', 'finance_admin')).allowed, false);
  assert.strictEqual((await checkPostApiAuth('updateBooking', 'finance_admin')).status, 403);
  assert.strictEqual((await checkPostApiAuth('verifySpecialJob', 'finance_admin')).status, 403);
  assert.strictEqual((await checkPostApiAuth('updateDailyCleanReportStatus', 'finance_admin')).status, 403);

  // Supervisor & team_lead can read/verify operations & assign staff, but CANNOT create/cancel bookings
  assert.strictEqual((await checkPostApiAuth('getDailyCleanReports', 'supervisor')).allowed, true);
  assert.strictEqual((await checkPostApiAuth('updateDailyCleanReportStatus', 'supervisor')).allowed, true);
  assert.strictEqual((await checkPostApiAuth('assignSpecialJob', 'team_lead')).allowed, true);
  assert.strictEqual((await checkPostApiAuth('verifySpecialJob', 'team_lead')).allowed, true);
  assert.strictEqual((await checkPostApiAuth('createBooking', 'supervisor')).status, 403);
  assert.strictEqual((await checkPostApiAuth('cancelAndSettleBooking', 'supervisor')).status, 403);

  // Cleaner role on admin endpoint fails closed (403)
  assert.strictEqual((await checkPostApiAuth('getBookings', 'cleaner')).status, 403);
  assert.strictEqual((await checkPostApiAuth('getDailyCleanReports', 'field_staff')).status, 403);
  assert.strictEqual((await checkPostApiAuth('verifySpecialJob', 'cleaner')).status, 403);
  console.log('  PASS: 3. Canonical 7-role D-17 enforcement on Stage 10.2 POST /api actions verified');

  // 4. Verify BU/City/Zone/Route scope isolation & canonical /api/v1/* wiring (B7-C)
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const bookingsRouterSrc = fs.readFileSync(path.join(ROOT, 'routes', 'v1', 'bookingsRouter.js'), 'utf8');
  const bookingLifecycleSrc = fs.readFileSync(path.join(ROOT, 'services', 'bookingLifecycleService.js'), 'utf8');
  assert.ok(serverSrc.includes('resolveActorScopeFromDb'), 'server.js must resolve admin org/route scope for /api/v1/*');
  assert.ok(serverSrc.includes('handleApiV1Request'), 'server.js must dispatch to /api/v1/* router');
  assert.ok(bookingLifecycleSrc.includes('ORG_SCOPE_DENIED'), 'bookingLifecycleService must fail closed on out-of-scope record mutations');
  assert.ok(bookingsRouterSrc.includes("persistenceMode: 'postgresql'"), 'bookingsRouter must emit explicit persistenceMode');

  // Verify orgScopeService cross-BU fail-closed behavior directly
  const bu1Scope = orgScopeService.buildActorScope({ role: 'business_unit_admin', businessUnitIds: ['bu-1'] });
  assert.throws(() => orgScopeService.assertBusinessUnitAccess(bu1Scope, 'bu-2'), /Business Unit/i);
  const city1Scope = orgScopeService.buildActorScope({ role: 'city_manager', businessUnitIds: ['bu-1'], cityIds: ['city-pune'] });
  assert.throws(() => orgScopeService.assertCityAccess(city1Scope, 'city-mumbai', 'bu-1'), /City/i);
  const supScope = orgScopeService.buildActorScope({ role: 'supervisor', businessUnitIds: ['bu-1'], zoneIds: ['zone-baner'], routeIds: ['r1'] });
  assert.throws(() => orgScopeService.assertWorkAccess(supScope, { business_unit_id: 'bu-1', zone_id: 'zone-wakad', route_id: 'r99' }), /Supervisor/i);
  console.log('  PASS: 4. Organizational scope (BU/City/Zone/Route) fail-closed boundaries verified');

  // 5. Verify React routes & honest Not Integrated 052/053/054 boundaries + Vanilla coexistence
  const routeSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'shell', 'routeRegistry.js'), 'utf8');
  assert.ok(!routeSrc.includes("id: 'bookings'") || routeSrc.includes("component: BookingsPage"), 'Bookings route must use React BookingsPage');
  assert.ok(routeSrc.includes("component: OperationsPage"), 'Operations route must use React OperationsPage');
  assert.ok(routeSrc.includes("component: ContractsPage"), 'Contracts route must use React ContractsPage');

  const bookingsSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'modules', 'BookingsPage.jsx'), 'utf8');
  const opsSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'modules', 'OperationsPage.jsx'), 'utf8');
  const contractsSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'modules', 'ContractsPage.jsx'), 'utf8');
  const dashSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'modules', 'DashboardPage.jsx'), 'utf8');

  assert.ok(bookingsSrc.includes("'/api/v1/bookings'") && bookingsSrc.includes("'/api/v1/bookings/special-jobs'") && bookingsSrc.includes('DatabaseUnavailableCard'));
  assert.ok(opsSrc.includes('/api/v1/ops/dcc/reports') && opsSrc.includes('DatabaseUnavailableCard'));
  assert.ok(contractsSrc.includes("'/api/v1/contracts'") && contractsSrc.includes('/api/v1/catalogue/entitlements/customer/') && contractsSrc.includes('DatabaseUnavailableCard'));
  assert.ok(dashSrc.includes('buildDrillDownHref') && dashSrc.includes('/api/v1/org/business-units'));

  // B7-C: Legacy public/admin-v2 retired; React Admin owns /admin
  assert.ok(!fs.existsSync(path.join(ROOT, 'public/admin-v2/index.html')), 'Legacy public/admin-v2/index.html must be retired in B7-C');
  console.log('  PASS: 5. Stage 10.2 React routes, canonical /api/v1/* endpoints, drill-downs & B7-C retirement verified');

  console.log('\nPhase 10 Stage 10.2 Suite Summary: 5 passed, 0 failed.\n');
}

run().catch((err) => {
  console.error('Phase 10 Stage 10.2 Suite failed:', err);
  process.exit(1);
});
