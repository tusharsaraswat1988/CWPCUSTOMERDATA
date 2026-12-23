/**
 * CWP Phase 2 — D-17 Approved RBAC, Multi-City Isolation & Concurrency Tests
 *
 * Tests positive & negative access cases for all 7 D-17 roles, revoked/unassigned
 * access, role escalation attempts, Varanasi vs Noida isolation, and concurrency.
 * Uses isolated in-memory/mocked persistence fixtures (zero production DB calls).
 */
const assert = require('assert');
const http = require('http');

const orgScopeService = require('../services/orgScopeService');
const orgAccessRepo = require('../db/repositories/orgAccessRepo');
const crmService = require('../services/crmService');
const idempotencyService = require('../services/idempotencyService');
const requestContext = require('../lib/requestContext');
const { handleApiV1Request } = require('../routes/v1/router');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}\n   -> ${err.stack || err.message}`);
    failed++;
  }
}

async function runTests() {
  console.log('\n=== CWP Phase 2 D-17 RBAC & Multi-City Isolation Suite ===');

  assert.strictEqual(orgScopeService.D17_POLICY_STATUS, 'OWNER_APPROVED');

  const BU_UP = 'bu-up-north';
  const BU_WEST = 'bu-west';
  const CITY_VNS = 'city-vns';
  const CITY_NOI = 'city-noi';
  const ZONE_VNS = 'zone-vns-1';
  const ZONE_NOI = 'zone-noi-1';

  await test('D-17 Role 1 (superadmin): global access across all BUs, cities, zones & central policy', async () => {
    const scope = orgScopeService.buildActorScope({ id: 'u-super', role: 'owner' });
    assert.strictEqual(scope.role, 'superadmin');
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'org.bu.manage').allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'finance.gst.policy.manage').allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'workforce.payroll.settled.edit').allowed, true);
    assert.strictEqual(orgScopeService.assertCityAccess(scope, CITY_NOI, BU_UP), true);
    assert.strictEqual(orgScopeService.assertCityAccess(scope, CITY_VNS, BU_WEST), true);
  });

  await test('D-17 Role 2 (business_unit_admin): cross-city within assigned BU allowed; cross-BU & central policy denied', async () => {
    const scope = orgScopeService.buildActorScope({
      id: 'u-bua',
      role: 'business_unit_admin',
      businessUnitIds: [BU_UP]
    });
    assert.strictEqual(orgScopeService.assertCityAccess(scope, CITY_VNS, BU_UP), true);
    assert.strictEqual(orgScopeService.assertCityAccess(scope, CITY_NOI, BU_UP), true);
    assert.throws(() => orgScopeService.assertBusinessUnitAccess(scope, BU_WEST), (e) => e.code === 'CROSS_BU_DENIED');
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'org.bu.manage').allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'finance.gst.policy.manage').allowed, false);
  });

  await test('D-17 Role 3 (city_manager): explicit city allowed, sibling city in same BU denied (no inheritance)', async () => {
    const scope = orgScopeService.buildActorScope({
      id: 'u-cm-vns',
      role: 'city_manager',
      businessUnitIds: [BU_UP],
      cityIds: [CITY_VNS]
    });
    assert.strictEqual(orgScopeService.assertCityAccess(scope, CITY_VNS, BU_UP), true);
    assert.throws(() => orgScopeService.assertCityAccess(scope, CITY_NOI, BU_UP), (e) => e.code === 'CROSS_CITY_DENIED');
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'org.bu.manage').allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'finance.gst.policy.manage').allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'workforce.payroll.settled.edit').allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'finance.refund.approve', { refundAmount: 100 }).allowed, false);
  });

  await test('D-17 Role 4 (finance_admin): finance in assigned BU allowed; refund fails closed without threshold; ops denied', async () => {
    const scope = orgScopeService.buildActorScope({
      id: 'u-fin',
      role: 'finance_admin',
      businessUnitIds: [BU_UP]
    });
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'finance.payment.record', { businessUnitId: BU_UP }).allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'finance.allocation.reverse', { businessUnitId: BU_UP }).allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'finance.payment.record', { businessUnitId: BU_WEST }).allowed, false);

    // Refund fails closed until threshold explicitly configured
    const unconfigured = orgScopeService.evaluatePermission(scope, 'finance.refund.approve', { businessUnitId: BU_UP, refundAmount: 500 });
    assert.strictEqual(unconfigured.allowed, false);
    assert.strictEqual(unconfigured.code, 'REFUND_THRESHOLD_NOT_CONFIGURED');

    const withinLimit = orgScopeService.evaluatePermission(scope, 'finance.refund.approve', {
      businessUnitId: BU_UP,
      refundThresholdConfigured: true,
      maxRefundThreshold: 1000,
      refundAmount: 500
    });
    assert.strictEqual(withinLimit.allowed, true);

    const overLimit = orgScopeService.evaluatePermission(scope, 'finance.refund.approve', {
      businessUnitId: BU_UP,
      refundThresholdConfigured: true,
      maxRefundThreshold: 1000,
      refundAmount: 1500
    });
    assert.strictEqual(overLimit.allowed, false);

    // Operational controls denied
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'ops.attendance.manage').allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'ops.bookings.manage').allowed, false);
    assert.throws(() => orgScopeService.assertWorkAccess(scope, { id: 'w-1', business_unit_id: BU_UP }), (e) => e.code === 'ROLE_PERMISSION_DENIED');
  });

  await test('D-17 Role 5 (supervisor / zone_lead): assigned zone/team/route allowed; payroll, customer-wide PII & PIN reset denied', async () => {
    const scope = orgScopeService.buildActorScope({
      id: 'u-sup',
      role: 'zone_lead',
      businessUnitIds: [BU_UP],
      zoneIds: [ZONE_NOI],
      routeIds: ['route-noi-1']
    });
    assert.strictEqual(scope.role, 'supervisor');
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'ops.work.verify', { zoneId: ZONE_NOI }).allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'ops.work.verify', { zoneId: ZONE_VNS }).allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'workforce.payroll.manage').allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'crm.customers.read').allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'staff.pin.reset').allowed, false);
  });

  await test('D-17 Role 6 (cleaner / field_staff): own work allowed; unassigned work, customer-wide data & financials denied', async () => {
    const scope = orgScopeService.buildActorScope({
      actorType: 'staff',
      id: 'stf-1',
      role: 'field_staff',
      businessUnitIds: [BU_UP],
      cityIds: [CITY_NOI],
      assignedWorkIds: ['job-own']
    });
    assert.strictEqual(scope.role, 'cleaner');
    assert.strictEqual(orgScopeService.assertWorkAccess(scope, { id: 'job-own', assigned_staff_id: 'stf-1', business_unit_id: BU_UP, city_id: CITY_NOI }), true);
    assert.throws(() => orgScopeService.assertWorkAccess(scope, { id: 'job-other', assigned_staff_id: 'stf-2', business_unit_id: BU_UP, city_id: CITY_NOI }), (e) => e.code === 'UNASSIGNED_WORK_DENIED');
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'crm.customers.read').allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'finance.ar.view').allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'workforce.payroll.manage').allowed, false);
  });

  await test('D-17 Role 7 (customer): reserved Phase 10 self-scope only', async () => {
    const scope = orgScopeService.buildActorScope({ id: 'c-1', role: 'customer', customerId: 'cust-100' });
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'portal.self.read', { customerId: 'cust-100' }).allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'portal.self.read', { customerId: 'cust-200' }).allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(scope, 'crm.leads.read').allowed, false);
  });

  await test('Unassigned & revoked access fails closed via orgAccessRepo.resolveActorScopeFromDb', async () => {
    const mockClient = {
      async query(sql) {
        if (sql.includes('to_regclass')) return { rows: [{ exists: true }] };
        return { rows: [] }; // 0 active assignments (or revoked)
      }
    };
    const scope = await orgAccessRepo.resolveActorScopeFromDb({
      id: '11111111-1111-4111-8111-111111111111',
      role: 'city_manager'
    }, mockClient);
    assert.strictEqual(scope.cityIds.size, 0);
    const decision = orgScopeService.evaluatePermission(scope, 'crm.leads.convert');
    assert.strictEqual(decision.allowed, false);
    assert.strictEqual(decision.code, 'CITY_SCOPE_REQUIRED');
  });

  await test('Role escalation via client-supplied fields is stripped & ignored on /api/v1/*', async () => {
    const cleaned = orgScopeService.stripEscalationFields({
      role: 'superadmin',
      adminRole: 'superadmin',
      isSuperadmin: true,
      authorizedCityIds: [CITY_VNS],
      addressText: 'Sec 62 Noida'
    });
    assert.strictEqual(cleaned.role, undefined);
    assert.strictEqual(cleaned.isSuperadmin, undefined);
    assert.strictEqual(cleaned.addressText, 'Sec 62 Noida');

    // HTTP test: cleaner attempting to hit /api/v1/org/cities with spoofed role header/query -> 403
    const server = http.createServer((req, res) => {
      const reqId = requestContext.resolveRequestId(req);
      requestContext.runWithContext({ requestId: reqId }, async () => {
        await handleApiV1Request(req, res, new URL(req.url, 'http://localhost'), {
          resolveAuthContext: async () => ({
            actorType: 'admin',
            actor: { id: 'u-fin', username: 'fin', role: 'finance_admin', businessUnitIds: [BU_UP] },
            usedCookieAuth: false
          }),
          deps: {
            orgRepo: { listBusinessUnits: async () => [], listCities: async () => [], listZones: async () => [] }
          }
        });
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    try {
      const mergeRes = await fetch(`http://127.0.0.1:${port}/api/v1/crm/customers/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'superadmin', sourceCustomerId: 'a', targetCustomerId: 'b' })
      });
      assert.strictEqual(mergeRes.status, 404);

      const res = await fetch(`http://127.0.0.1:${port}/api/v1/crm/customers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'finance_admin', customerName: 'Test', phone: '9876543210' })
      });
      assert.strictEqual(res.status, 403);
      const body = await res.json();
      assert.strictEqual(body.error.code, 'ROLE_PERMISSION_DENIED');
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  await test('Concurrent authorization-sensitive operations: parallel convertLead retries remain idempotent', async () => {
    let convertCount = 0;
    const lead = {
      id: 'lead-conc-1',
      name: 'Concurrent Lead',
      phone: '9876500000',
      is_lead: true,
      lead_stage: 'qualified',
      business_unit_id: BU_UP,
      city_id: CITY_NOI
    };
    const mockDb = { async withTransaction(fn) { return fn({}); } };
    const mockRepos = {
      customers: {
        async findById() { return { ...lead }; },
        async convertLeadToCustomer(id) {
          convertCount++;
          lead.is_lead = false;
          lead.lead_stage = 'converted';
          lead.converted_at = new Date().toISOString();
          return { ...lead };
        },
        async updateCustomer() { return { ...lead }; }
      },
      serviceLocations: {
        async findByCustomerId() { return [{ id: 'loc-1', customer_id: lead.id }]; }
      },
      vehicles: { async findByCustomerId() { return []; } },
      solarInstallations: { async findByCustomerId() { return []; } },
      auditLogs: { async logChange() {} }
    };
    const store = idempotencyService.createInMemoryIdempotencyStore();
    const scope = orgScopeService.buildActorScope({ id: 'u-noi', role: 'city_manager', businessUnitIds: [BU_UP], cityIds: [CITY_NOI] });

    const [r1, r2, r3] = await Promise.all([
      crmService.convertLead('lead-conc-1', { addressText: 'Noida' }, { actor: 'u-noi', scope, idempotencyKey: 'conc-k1', idempotencyStore: store, deps: { db: mockDb, repos: mockRepos } }),
      crmService.convertLead('lead-conc-1', { addressText: 'Noida' }, { actor: 'u-noi', scope, idempotencyKey: 'conc-k1', idempotencyStore: store, deps: { db: mockDb, repos: mockRepos } }),
      crmService.convertLead('lead-conc-1', { addressText: 'Noida' }, { actor: 'u-noi', scope, idempotencyKey: 'conc-k1', idempotencyStore: store, deps: { db: mockDb, repos: mockRepos } })
    ]);
    assert.strictEqual(r1.success, true);
    assert.strictEqual(r2.success, true);
    assert.strictEqual(r3.success, true);
    assert.strictEqual(convertCount, 1);
  });

  console.log(`\nPhase 2 D-17 RBAC Suite Summary: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
