/**
 * CWP Phase 2 — Defect Remediation Verification Suite (P2-DEF-001 .. P2-DEF-005)
 *
 * LABEL: MOCK PG / PENDING DB-DEV (No live PostgreSQL writes; DB-DEV not yet provisioned).
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const orgScopeService = require('../services/orgScopeService');
const { createWorkforcePgRepo } = require('../db/repositories/workforcePgRepo');
const { handleWorkforceRoute } = require('../routes/v1/workforceRouter');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const { handleOrgRoute } = require('../routes/v1/orgRouter');
const { createNotificationsRepo } = require('../db/repositories/notificationsRepo');
const { createBookingCalendarPgRepo } = require('../db/repositories/bookingCalendarPgRepo');
const { handleBookingsRoute } = require('../routes/v1/bookingsRouter');

const BU_1 = '11111111-1111-4111-8111-111111111111';
const BU_2 = '22222222-2222-4222-8222-222222222222';
const CITY_1 = '33333333-3333-4333-8333-333333333333';
const CITY_2 = '44444444-4444-4444-8444-444444444444';
const ZONE_1 = '55555555-5555-4555-8555-555555555555';
const ZONE_2 = '66666666-6666-4666-8666-666666666666';

function createMockRes() {
  const res = {
    statusCode: null,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    getHeader(k) { return this.headers[k]; },
    writeHead(status, headers = {}) {
      this.statusCode = status;
      Object.assign(this.headers, headers);
    },
    end(raw) {
      this.body = raw ? JSON.parse(raw) : null;
    }
  };
  return res;
}

function makeAuthContext(actor, actorType = 'admin') {
  return {
    actorType,
    actor,
    scope: orgScopeService.buildActorScope({ ...actor, actorType })
  };
}

async function expectHttpError(fn, expectedStatus, expectedCode) {
  let caught = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  assert(caught, `Expected error (${expectedStatus} ${expectedCode}), but succeeded`);
  assert.strictEqual(caught.statusCode, expectedStatus, `Expected ${expectedStatus}, got ${caught.statusCode}: ${caught.message}`);
  if (expectedCode) assert.strictEqual(caught.code, expectedCode);
}

(async () => {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  }

  console.log('\n=== CWP Phase 2 Defect Remediation QA (MOCK PG / PENDING DB-DEV) ===');

  // 1. P2-DEF-001: formatIstDate handles strings, Dates, null, invalid dates without day-shift
  await test('P2-DEF-001: formatIstDate safely handles YYYY-MM-DD strings, ISO strings, null & invalid dates', async () => {
    const { formatIstDateKey, getCurrentIstDate } = await import('../admin-react/src/lib/dateTime.js');
    const apiClientSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'lib', 'apiClient.js'), 'utf8');
    const fnMatch = apiClientSrc.match(/export function formatIstDate[\s\S]*?\n\}/);
    assert(fnMatch, 'formatIstDate function must exist in admin-react/src/lib/apiClient.js');
    const fnBody = fnMatch[0].replace('export function formatIstDate', 'function formatIstDate') + '\nreturn formatIstDate;';
    const formatIstDate = new Function('formatIstDateKey', 'getCurrentIstDate', fnBody)(formatIstDateKey, getCurrentIstDate);

    assert.strictEqual(formatIstDate('2026-12-17'), '2026-12-17');
    assert.strictEqual(formatIstDate('2026-12-17T20:00:00Z'), '2026-12-18'); // +05:30 IST
    assert.strictEqual(formatIstDate(new Date('2026-12-17T04:00:00Z')), '2026-12-17');
    assert.match(formatIstDate(null), /^\d{4}-\d{2}-\d{2}$/);
    assert.strictEqual(formatIstDate('not-a-date'), '');
  });

  // 2. P2-DEF-002: GET /api/v1/workforce/leave-requests + StaffPage no silent 404 swallow
  await test('P2-DEF-002: GET /api/v1/workforce/leave-requests enforces D-17 scope & returns leaveRequests', async () => {
    const mockDb = {
      async query(sql, params = []) {
        if (sql.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (sql.includes('FROM public.leave_requests lr')) {
          return {
            rows: [{
              id: 'lr-1',
              staff_id: 'st-1',
              staff_name: 'Ramesh',
              staff_code: 'STF-001',
              business_unit_id: BU_1,
              city_id: CITY_1,
              zone_id: ZONE_1,
              leave_type_code: 'casual',
              start_date: '2026-12-20',
              end_date: '2026-12-21',
              days_count: 2,
              reason: 'Family event',
              status: 'pending',
              created_at: '2026-12-17T04:00:00Z'
            }]
          };
        }
        return { rows: [] };
      }
    };
    const wfPg = createWorkforcePgRepo({ db: mockDb });
    const bu1Admin = makeAuthContext({ id: 'adm-1', username: 'bu1_admin', role: 'business_unit_admin', businessUnitIds: [BU_1] });

    const res = createMockRes();
    await handleWorkforceRoute({
      method: 'GET',
      subPath: '/leave-requests',
      query: new URLSearchParams(),
      req: { body: {} },
      res,
      authContext: bu1Admin,
      deps: { db: { isConfigured: () => true, query: mockDb.query }, workforcePgRepo: wfPg }
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.data.leaveRequests.length, 1);
    assert.strictEqual(res.body.data.leaveRequests[0].staffName, 'Ramesh');

    await expectHttpError(
      () => handleWorkforceRoute({
        method: 'GET',
        subPath: '/leave-requests',
        query: new URLSearchParams({ businessUnitId: BU_2 }),
        req: { body: {} },
        res: createMockRes(),
        authContext: bu1Admin,
        deps: { db: { isConfigured: () => true, query: mockDb.query }, workforcePgRepo: wfPg }
      }),
      403,
      'CROSS_BU_DENIED'
    );

    const staffPageSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'StaffPage.jsx'), 'utf8');
    assert(!staffPageSrc.includes('endpointFallbackUnavailable'), 'StaffPage must not silently swallow 404 into empty array');
  });

  // 3. P2-DEF-003: syncEngine.jsx maps special_start -> /api/v1/bookings/special-jobs/:id/start before batchItems
  await test('P2-DEF-003: syncEngine maps special_start to canonical special-jobs endpoint & specialJobsService supports idempotent replay', async () => {
    const syncSrc = fs.readFileSync(path.join(__dirname, '..', 'staff-react', 'src', 'lib', 'syncEngine.jsx'), 'utf8');
    assert(syncSrc.includes('/api/v1/bookings/special-jobs/') && syncSrc.includes('special_start:'), 'syncEngine actionMap must map special_start');
    assert(syncSrc.indexOf('const otherItems') < syncSrc.indexOf('const batchItems'), 'special_start must flush before batch completions');
    assert(syncSrc.includes('Unsupported offline action'), 'Unsupported offline kinds must surface sync_failed instead of silent skip');

    const specialSvcSrc = fs.readFileSync(path.join(__dirname, '..', 'services', 'specialJobsService.js'), 'utf8');
    assert(specialSvcSrc.includes('clientMutationId'), 'specialJobsService must handle idempotent replay via clientMutationId');
  });

  // 4. P2-DEF-004: Cross-BU IDOR blocked on 5 finance mutations, /reconcile SQL, and /org/zones
  await test('P2-DEF-004: Finance mutations, /reconcile SQL & /org/zones enforce strict BU isolation', async () => {
    const bu1Finance = makeAuthContext({ id: 'fin-1', username: 'fin_bu1', role: 'finance_admin', businessUnitIds: [BU_1] });
    const bu2InvoiceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const bu2RefundId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const bu2ContractId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

    const mockFinanceDb = {
      isConfigured: () => true,
      async query(sql, params = []) {
        if (sql.includes('FROM public.billing_documents WHERE id = $1')) return { rows: [{ id: bu2InvoiceId, business_unit_id: BU_2 }] };
        if (sql.includes('FROM public.refund_requests WHERE id = $1')) return { rows: [{ id: bu2RefundId, business_unit_id: BU_2 }] };
        if (sql.includes('FROM public.contracts WHERE id = $1')) return { rows: [{ id: bu2ContractId, business_unit_id: BU_2, city_id: CITY_2 }] };
        if (sql.includes('FROM public.bookings') || sql.includes('FROM public.billing_documents') || sql.includes('FROM public.payments') || sql.includes('FROM public.financial_ledger_entries')) {
          assert(sql.includes('business_unit_id'), `Reconcile query must filter by business_unit_id: ${sql}`);
          return { rows: [{ count: 1, total_amount: 1000, paid_amount: 500, due_amount: 500, outstanding_balance: 500 }] };
        }
        return { rows: [] };
      }
    };
    const stubFinancePg = {
      issueCreditNotePg: async () => { throw new Error('Should not reach PG mutation across BU'); },
      writeOffInvoicePg: async () => { throw new Error('Should not reach PG mutation across BU'); },
      processRefundPg: async () => { throw new Error('Should not reach PG mutation across BU'); },
      billContractPg: async () => { throw new Error('Should not reach PG mutation across BU'); }
    };

    for (const [subPath, body] of [
      [`/invoices/${bu2InvoiceId}/credit-note`, { amount: 100, reason: 'Cross BU test' }],
      [`/invoices/${bu2InvoiceId}/write-off`, { reason: 'Cross BU test' }],
      [`/refunds/${bu2RefundId}/process`, { status: 'completed' }],
      ['/billing/contract', { contractId: bu2ContractId }]
    ]) {
      await expectHttpError(
        () => handleFinanceRoute({
          method: 'POST',
          subPath,
          query: new URLSearchParams(),
          req: { body, headers: {} },
          res: createMockRes(),
          authContext: bu1Finance,
          deps: { db: mockFinanceDb, financePg: stubFinancePg, usePg: true }
        }),
        403,
        'CROSS_BU_DENIED'
      );
    }

    const recRes = createMockRes();
    await handleFinanceRoute({
      method: 'GET',
      subPath: '/reconcile',
      query: new URLSearchParams(),
      req: { body: {} },
      res: recRes,
      authContext: bu1Finance,
      deps: { db: mockFinanceDb, usePg: true }
    });
    assert.strictEqual(recRes.statusCode, 200);

    // Org Zones BU isolation
    const bu1Admin = makeAuthContext({ id: 'adm-1', username: 'bu1_admin', role: 'business_unit_admin', businessUnitIds: [BU_1] });
    const mockOrgRepo = {
      async getCityById(id) { return id === CITY_2 ? { id: CITY_2, business_unit_id: BU_2 } : { id: CITY_1, business_unit_id: BU_1 }; },
      async listZones() {
        return [
          { id: ZONE_1, city_id: CITY_1, business_unit_id: BU_1, name: 'VNS Zone' },
          { id: ZONE_2, city_id: CITY_2, business_unit_id: BU_2, name: 'NOI Zone' }
        ];
      }
    };
    const zoneRes = createMockRes();
    await handleOrgRoute({
      method: 'GET',
      subPath: '/zones',
      query: new URLSearchParams(),
      req: { body: {} },
      res: zoneRes,
      authContext: bu1Admin,
      deps: { orgRepo: mockOrgRepo }
    });
    assert.strictEqual(zoneRes.body.data.zones.length, 1);
    assert.strictEqual(zoneRes.body.data.zones[0].id, ZONE_1);

    await expectHttpError(
      () => handleOrgRoute({
        method: 'GET',
        subPath: '/zones',
        query: new URLSearchParams({ cityId: CITY_2 }),
        req: { body: {} },
        res: createMockRes(),
        authContext: bu1Admin,
        deps: { orgRepo: mockOrgRepo }
      }),
      403,
      'CROSS_BU_DENIED'
    );
  });

  // 5. P2-DEF-005: Recipient-specific notification read state & BU-scoped booking slots
  await test('P2-DEF-005: Notification read state is per-recipient & booking slots are BU/City/Zone scoped', async () => {
    const reads = new Set();
    const notifDb = {
      async query(sql, params = []) {
        if (sql.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (sql.includes('SELECT * FROM public.admin_notifications WHERE id = $1')) {
          return { rows: [{ id: 'n-1', title: 'Alert', message: 'Body', business_unit_id: BU_1, city_id: CITY_1, target_roles: [] }] };
        }
        if (sql.includes('INSERT INTO public.admin_notification_reads')) {
          reads.add(`${params[0]}::${params[1]}`);
          return { rows: [{ read_at: new Date().toISOString() }] };
        }
        if (sql.includes('COUNT(*)::int AS total')) {
          const isRead = reads.has(`n-1::${params[0]}`);
          return { rows: [{ total: 1, unread_count: isRead ? 0 : 1 }] };
        }
        if (sql.includes('FROM public.admin_notifications n')) {
          const isRead = reads.has(`n-1::${params[0]}`);
          return { rows: [{ id: 'n-1', title: 'Alert', is_read: isRead }] };
        }
        return { rows: [] };
      }
    };
    const notifRepo = createNotificationsRepo({ db: notifDb });
    await notifRepo.markNotificationRead({ id: 'n-1', actorId: 'a1', username: 'admin_a', role: 'superadmin', isSuperadmin: true });

    const listA = await notifRepo.listNotifications({ actorId: 'a1', username: 'admin_a', role: 'superadmin', isSuperadmin: true });
    const listB = await notifRepo.listNotifications({ actorId: 'a2', username: 'admin_b', role: 'superadmin', isSuperadmin: true });
    assert.strictEqual(listA.notifications[0].is_read, true);
    assert.strictEqual(listA.unreadCount, 0);
    assert.strictEqual(listB.notifications[0].is_read, false);
    assert.strictEqual(listB.unreadCount, 1);

    // Booking slots BU/City/Zone scope
    let capturedSlotQuery = '';
    const slotDb = {
      isConfigured: () => true,
      async query(sql) {
        if (sql.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (sql.includes('FROM public.slot_reservations')) {
          capturedSlotQuery = sql;
          return { rows: [] };
        }
        return { rows: [] };
      }
    };
    const bookingPg = createBookingCalendarPgRepo({ db: slotDb });
    const superCtx = makeAuthContext({ id: 'sa', username: 'super', role: 'superadmin' });
    const slotRes = createMockRes();
    await handleBookingsRoute({
      method: 'GET',
      subPath: '/slots',
      query: new URLSearchParams({ date: '2026-12-17', businessUnitId: BU_1, cityId: CITY_1, zoneId: ZONE_1 }),
      req: { body: {} },
      res: slotRes,
      authContext: superCtx,
      deps: { db: slotDb, bookingPg, usePg: true }
    });
    assert.strictEqual(slotRes.statusCode, 200);
    assert(capturedSlotQuery.includes('business_unit_id') && capturedSlotQuery.includes('city_id') && capturedSlotQuery.includes('zone_id'));
  });

  console.log(`\nPhase 2 Defect Remediation QA Summary: ${passed} passed, 0 failed.\n`);
})();
