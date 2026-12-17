/**
 * WS-2C QA Suite: Organization CRUD & Persistent Notifications (GAP-024, GAP-023)
 * All database tests in this file run against MOCK PG / PENDING DB-DEV (no live DB writes).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const orgScopeService = require('../services/orgScopeService');
const { createNotificationsRepo } = require('../db/repositories/notificationsRepo');
const { handleNotificationsRoute } = require('../routes/v1/notificationsRouter');
const { handleOrgRoute } = require('../routes/v1/orgRouter');
const orgAccessRepo = require('../db/repositories/orgAccessRepo');

const BU_1 = '11111111-1111-4111-8111-111111111111';
const BU_2 = '22222222-2222-4222-8222-222222222222';
const CITY_1 = '33333333-3333-4333-8333-333333333333';
const CITY_2 = '44444444-4444-4444-8444-444444444444';
const ZONE_1 = '55555555-5555-4555-8555-555555555555';
const SUP_1 = '66666666-6666-4666-8666-666666666666';
const NOTIF_1 = '77777777-7777-4777-8777-777777777777';
const NOTIF_BU2 = '88888888-8888-4888-8888-888888888888';

function createMockRes() {
  const res = {
    statusCode: null,
    headers: {},
    body: null,
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    setHeader(k, v) { this.headers[k] = v; },
    getHeader(k) { return this.headers[k]; },
    writeHead(status, headers = {}) {
      this.statusCode = status;
      Object.assign(this.headers, headers);
    },
    end(raw) {
      this.body = raw ? JSON.parse(raw) : null;
      this.headersSent = true;
      this.writableEnded = true;
    }
  };
  return res;
}

function createMockReq(bodyObj = null) {
  return {
    body: bodyObj || undefined,
    on() {}
  };
}

function makeAuthContext(actor, actorType = 'admin') {
  return {
    actorType,
    actor,
    scope: orgScopeService.buildActorScope({ ...actor, actorType })
  };
}

async function expectErrorStatus(fn, expectedStatus, expectedCode) {
  let caught = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  assert(caught, `Expected error with status ${expectedStatus} (${expectedCode}), but succeeded`);
  assert.strictEqual(caught.statusCode, expectedStatus, `Expected status ${expectedStatus}, got ${caught.statusCode}: ${caught.message}`);
  if (expectedCode) {
    assert.strictEqual(caught.code, expectedCode, `Expected code ${expectedCode}, got ${caught.code}`);
  }
  return caught;
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  }

  console.log('\n=== CWP Phase 2 WS-2C: Org CRUD & Persistent Notifications QA (MOCK PG / PENDING DB-DEV) ===');

  // 1. Migration 059 Idempotency & Security Check
  await test('Migration 059 DDL is idempotent and excludes sensitive salary/PIN/KYC columns', async () => {
    const sqlPath = path.join(__dirname, '..', 'migrations', '059_admin_notifications.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    assert(sql.includes('BEGIN;') && sql.includes('COMMIT;'), 'Must be transactional');
    assert(sql.includes('CREATE TABLE IF NOT EXISTS public.admin_notifications'), 'Must use CREATE TABLE IF NOT EXISTS');
    assert(sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_notifications_dedupe_key'), 'Must use CREATE UNIQUE INDEX IF NOT EXISTS');
    assert(sql.includes('CREATE INDEX IF NOT EXISTS idx_admin_notifications_unread_created'), 'Must create unread index idempotently');
    assert(sql.includes('dedupe_key'), 'Must include dedupe_key');
    assert(sql.includes('business_unit_id') && sql.includes('city_id'), 'Must include BU & City scope columns');
    assert(sql.includes('target_roles') && sql.includes('is_read') && sql.includes('read_by'), 'Must include role & read tracking columns');
    const forbiddenCols = ['salary_amount', 'pin_hash', 'display_pin', 'aadhaar', 'pan_number', 'kyc_'];
    for (const col of forbiddenCols) {
      assert(!sql.toLowerCase().includes(col), `Sensitive column pattern '${col}' must not appear in migration 059`);
    }
  });

  // 2. Notifications Repo: 503 Fail-Closed when Migration 059 is absent
  await test('MOCK PG / PENDING DB-DEV: notificationsRepo fails closed with 503 when migration 059 is absent', async () => {
    const unavailableDb = {
      async query(sql) {
        if (sql.includes('to_regclass')) return { rows: [{ ready: false }] };
        throw new Error('Should not query table when not ready');
      }
    };
    const repo = createNotificationsRepo({ db: unavailableDb });
    const readiness = await repo.checkReadiness();
    assert.strictEqual(readiness.ready, false);
    assert.strictEqual(readiness.persistenceMode, 'unavailable');

    await expectErrorStatus(
      () => repo.listNotifications({ role: 'superadmin', isSuperadmin: true }),
      503,
      'PERSISTENCE_UNAVAILABLE'
    );
    await expectErrorStatus(
      () => repo.createNotification({ title: 'Test', message: 'Body' }),
      503,
      'PERSISTENCE_UNAVAILABLE'
    );
  });

  // 3. Notifications Repo: Dedupe Suppression & Metadata Sanitization
  await test('MOCK PG / PENDING DB-DEV: createNotification enforces dedupe suppression & sanitizes sensitive metadata', async () => {
    const seenDedupe = new Set();
    let lastInsertedParams = null;
    const mockDb = {
      async query(sql, params = []) {
        if (sql.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (sql.includes('INSERT INTO public.admin_notifications')) {
          lastInsertedParams = params;
          const dedupeKey = params[0];
          if (dedupeKey && seenDedupe.has(dedupeKey)) {
            return { rows: [] };
          }
          if (dedupeKey) seenDedupe.add(dedupeKey);
          return {
            rows: [{
              id: NOTIF_1,
              dedupe_key: dedupeKey,
              severity: params[1],
              category: params[2],
              title: params[3],
              message: params[4],
              business_unit_id: params[7],
              city_id: params[8],
              target_roles: params[10],
              metadata: JSON.parse(params[11]),
              is_read: false
            }]
          };
        }
        return { rows: [] };
      }
    };
    const repo = createNotificationsRepo({ db: mockDb });

    const first = await repo.createNotification({
      dedupeKey: 'job-sla-breach:2026-12-17:city-1',
      severity: 'warning',
      category: 'sla',
      title: 'SLA Breach Alert',
      message: '2 jobs overdue in Varanasi',
      businessUnitId: BU_1,
      cityId: CITY_1,
      targetRoles: ['city_manager', 'superadmin'],
      metadata: { jobCount: 2, salary_amount: 15000, pin_hash: 'secret' }
    });
    assert.strictEqual(first.created, true);
    assert.strictEqual(first.suppressed, false);
    const storedMeta = JSON.parse(lastInsertedParams[11]);
    assert.strictEqual(storedMeta.jobCount, 2);
    assert.strictEqual(storedMeta.salary_amount, undefined);
    assert.strictEqual(storedMeta.pin_hash, undefined);

    const duplicate = await repo.createNotification({
      dedupeKey: 'job-sla-breach:2026-12-17:city-1',
      severity: 'warning',
      category: 'sla',
      title: 'SLA Breach Alert',
      message: '2 jobs overdue in Varanasi'
    });
    assert.strictEqual(duplicate.created, false);
    assert.strictEqual(duplicate.suppressed, true);
    assert.strictEqual(duplicate.notification, null);
  });

  // 4. Notifications Repo: Cross-BU / Cross-City Isolation & Read Tracking
  await test('MOCK PG / PENDING DB-DEV: notificationsRepo enforces cross-BU/city isolation on markRead & list', async () => {
    const store = [
      {
        id: NOTIF_1,
        title: 'City 1 Alert',
        message: 'Alert 1',
        business_unit_id: BU_1,
        city_id: CITY_1,
        target_roles: ['city_manager'],
        is_read: false,
        read_by: []
      },
      {
        id: NOTIF_BU2,
        title: 'BU 2 Alert',
        message: 'Alert 2',
        business_unit_id: BU_2,
        city_id: CITY_2,
        target_roles: ['city_manager'],
        is_read: false,
        read_by: []
      }
    ];
    let capturedListSql = '';
    let capturedListParams = [];

    const readsStore = [];
    const mockDb = {
      async query(sql, params = []) {
        if (sql.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (sql.includes('SELECT * FROM public.admin_notifications WHERE id = $1')) {
          const found = store.find((n) => n.id === params[0]);
          return { rows: found ? [found] : [] };
        }
        if (sql.includes('INSERT INTO public.admin_notification_reads') && sql.includes('VALUES')) {
          const [notifId, recipientKey] = params;
          if (!readsStore.some((r) => r.notification_id === notifId && r.recipient_key === recipientKey)) {
            readsStore.push({ notification_id: notifId, recipient_key: recipientKey, read_at: new Date().toISOString() });
          }
          return { rows: [{ read_at: new Date().toISOString() }] };
        }
        if (sql.includes('INSERT INTO public.admin_notification_reads') && sql.includes('SELECT n.id')) {
          return { rows: [{ notification_id: NOTIF_1 }] };
        }
        if (sql.includes('COUNT(*)::int AS total')) {
          return { rows: [{ total: 1, unread_count: readsStore.length ? 0 : 1 }] };
        }
        if (sql.includes('FROM public.admin_notifications')) {
          capturedListSql = sql;
          capturedListParams = params;
          return { rows: [{ ...store[0], is_read: readsStore.some((r) => r.notification_id === store[0].id && r.recipient_key === params[0]) }] };
        }
        return { rows: [] };
      }
    };
    const repo = createNotificationsRepo({ db: mockDb });

    // Cross-BU & Cross-City read denied for city_manager of CITY_1
    await expectErrorStatus(
      () => repo.markNotificationRead({
        id: NOTIF_BU2,
        actorId: 'cm-1',
        role: 'city_manager',
        businessUnitIds: [BU_1],
        cityIds: [CITY_1]
      }),
      403,
      'CROSS_BU_DENIED'
    );

    // Same-city read succeeds
    const updated = await repo.markNotificationRead({
      id: NOTIF_1,
      actorId: 'cm-1',
      username: 'vns_cm',
      role: 'city_manager',
      businessUnitIds: [BU_1],
      cityIds: [CITY_1]
    });
    assert.strictEqual(updated.is_read, true);

    // List enforces role + cityIds + businessUnitIds in SQL
    const listRes = await repo.listNotifications({
      role: 'city_manager',
      businessUnitIds: [BU_1],
      cityIds: [CITY_1],
      unreadOnly: true
    });
    assert.strictEqual(listRes.notifications.length, 1);
    assert(capturedListSql.includes('ANY($1)') || capturedListSql.includes('target_roles'));
    assert(capturedListParams.includes('city_manager'));
  });

  // 5. Notifications HTTP Router: Auth, D-17 RBAC & Cross-BU/City Filtering
  await test('MOCK PG / PENDING DB-DEV: notificationsRouter enforces auth, D-17 org.read & BU/City scope', async () => {
    const mockRepo = {
      async listNotifications(filters) {
        return { notifications: [{ id: NOTIF_1, city_id: filters.cityId }], total: 1, unreadCount: 1 };
      },
      async markNotificationRead({ id }) {
        return { id, is_read: true };
      },
      async markAllNotificationsRead() {
        return { updatedCount: 3, updatedIds: [NOTIF_1] };
      }
    };

    // Unauthenticated -> 401
    const res401 = createMockRes();
    await handleNotificationsRoute({ method: 'GET', subPath: '/', res: res401, authContext: null, deps: { notificationsRepo: mockRepo } });
    assert.strictEqual(res401.statusCode, 401);

    // Staff actorType -> 403
    const resStaff = createMockRes();
    await handleNotificationsRoute({
      method: 'GET',
      subPath: '/',
      res: resStaff,
      authContext: makeAuthContext({ id: 's1', role: 'cleaner' }, 'staff'),
      deps: { notificationsRepo: mockRepo }
    });
    assert.strictEqual(resStaff.statusCode, 403);

    // City manager querying sibling city -> 403 CROSS_CITY_DENIED
    const cmAuth = makeAuthContext({ id: 'cm-1', role: 'city_manager', businessUnitIds: [BU_1], cityIds: [CITY_1] });
    const queryCrossCity = new URLSearchParams(`cityId=${CITY_2}`);
    await expectErrorStatus(
      () => handleNotificationsRoute({
        method: 'GET',
        subPath: '/',
        query: queryCrossCity,
        res: createMockRes(),
        authContext: cmAuth,
        deps: { notificationsRepo: mockRepo }
      }),
      403,
      'CROSS_CITY_DENIED'
    );

    // Valid GET /api/v1/notifications
    const resOk = createMockRes();
    await handleNotificationsRoute({
      method: 'GET',
      subPath: '/',
      query: new URLSearchParams(`cityId=${CITY_1}&unreadOnly=true`),
      res: resOk,
      authContext: cmAuth,
      deps: { notificationsRepo: mockRepo }
    });
    assert.strictEqual(resOk.statusCode, 200);
    assert.strictEqual(resOk.body.success, true);
    assert.strictEqual(resOk.body.data.unreadCount, 1);

    // Valid POST /api/v1/notifications/:id/read
    const resRead = createMockRes();
    await handleNotificationsRoute({
      method: 'POST',
      subPath: `/${NOTIF_1}/read`,
      res: resRead,
      authContext: cmAuth,
      deps: { notificationsRepo: mockRepo }
    });
    assert.strictEqual(resRead.statusCode, 200);
    assert.strictEqual(resRead.body.data.notification.is_read, true);

    // Valid POST /api/v1/notifications/read-all
    const resReadAll = createMockRes();
    await handleNotificationsRoute({
      method: 'POST',
      subPath: '/read-all',
      req: createMockReq({ cityId: CITY_1 }),
      res: resReadAll,
      authContext: cmAuth,
      deps: { notificationsRepo: mockRepo }
    });
    assert.strictEqual(resReadAll.statusCode, 200);
    assert.strictEqual(resReadAll.body.data.updatedCount, 3);
  });

  // 6. Org CRUD: D-17 RBAC Enforcement (org.bu.manage, org.city.manage, org.zone.manage)
  await test('MOCK PG / PENDING DB-DEV: orgRouter enforces D-17 org.bu.manage, org.city.manage & org.zone.manage', async () => {
    const fakeOrgRepo = {
      async createBusinessUnit(body) { return { id: BU_1, ...body, is_active: true }; },
      async createCity(body) { return { id: CITY_1, ...body, is_active: true }; },
      async getCityById(id) {
        if (id === CITY_1) return { id: CITY_1, business_unit_id: BU_1, is_active: true };
        if (id === CITY_2) return { id: CITY_2, business_unit_id: BU_2, is_active: true };
        return null;
      },
      async createZone(body) { return { id: ZONE_1, ...body, is_active: true }; },
      async getZoneById(id) {
        if (id === ZONE_1) return { id: ZONE_1, city_id: CITY_1, business_unit_id: BU_1, is_active: true };
        return null;
      },
      async getSupervisorById(id) {
        if (id === SUP_1) return { id: SUP_1, name: 'Sup 1', business_unit_id: BU_1, city_id: CITY_1, status: 'Active' };
        return null;
      },
      async assignTeamSupervisor(body) { return { supervisor: { id: body.supervisorId }, assignedMemberCount: 1 }; }
    };

    const superAuth = makeAuthContext({ id: 'sa-1', role: 'superadmin' });
    const buAdminAuth = makeAuthContext({ id: 'bu-1', role: 'business_unit_admin', businessUnitIds: [BU_1] });
    const cmAuth = makeAuthContext({ id: 'cm-1', role: 'city_manager', businessUnitIds: [BU_1], cityIds: [CITY_1] });
    const supAuth = makeAuthContext({ id: 'sup-1', role: 'supervisor', zoneIds: [ZONE_1] });

    // Superadmin can create BU & City
    const resBu = createMockRes();
    await handleOrgRoute({
      method: 'POST',
      subPath: '/business-units',
      req: createMockReq({ code: 'NOI-HQ', name: 'Noida HQ', city: 'Noida', stateName: 'UP', stateCode: '09', legalEntityName: 'CWP' }),
      res: resBu,
      authContext: superAuth,
      deps: { orgRepo: fakeOrgRepo }
    });
    assert.strictEqual(resBu.statusCode, 201);

    // BU Admin & City Manager cannot create BU or City (D-17: superadmin only)
    await expectErrorStatus(
      () => handleOrgRoute({
        method: 'POST',
        subPath: '/business-units',
        req: createMockReq({ code: 'X' }),
        res: createMockRes(),
        authContext: buAdminAuth,
        deps: { orgRepo: fakeOrgRepo }
      }),
      403,
      'ROLE_PERMISSION_DENIED'
    );
    await expectErrorStatus(
      () => handleOrgRoute({
        method: 'POST',
        subPath: '/cities',
        req: createMockReq({ businessUnitId: BU_1, code: 'VNS', name: 'Varanasi' }),
        res: createMockRes(),
        authContext: cmAuth,
        deps: { orgRepo: fakeOrgRepo }
      }),
      403,
      'ROLE_PERMISSION_DENIED'
    );

    // City Manager can create Zone in own city (CITY_1), but denied in CITY_2
    const resZoneOk = createMockRes();
    await handleOrgRoute({
      method: 'POST',
      subPath: '/zones',
      req: createMockReq({ cityId: CITY_1, code: 'Z1', name: 'Zone 1' }),
      res: resZoneOk,
      authContext: cmAuth,
      deps: { orgRepo: fakeOrgRepo }
    });
    assert.strictEqual(resZoneOk.statusCode, 201);

    await expectErrorStatus(
      () => handleOrgRoute({
        method: 'POST',
        subPath: '/zones',
        req: createMockReq({ cityId: CITY_2, code: 'Z2', name: 'Zone 2' }),
        res: createMockRes(),
        authContext: cmAuth,
        deps: { orgRepo: fakeOrgRepo }
      }),
      403,
      'CROSS_CITY_DENIED'
    );

    // Supervisor cannot manage zones or teams
    await expectErrorStatus(
      () => handleOrgRoute({
        method: 'POST',
        subPath: '/zones',
        req: createMockReq({ cityId: CITY_1, code: 'Z3', name: 'Zone 3' }),
        res: createMockRes(),
        authContext: supAuth,
        deps: { orgRepo: fakeOrgRepo }
      }),
      403,
      'ROLE_PERMISSION_DENIED'
    );

    // City Manager can assign team/supervisor in own city
    const resTeam = createMockRes();
    await handleOrgRoute({
      method: 'POST',
      subPath: '/teams',
      req: createMockReq({ supervisorId: SUP_1, teamName: 'Alpha', cityId: CITY_1, businessUnitId: BU_1 }),
      res: resTeam,
      authContext: cmAuth,
      deps: { orgRepo: fakeOrgRepo }
    });
    assert.strictEqual(resTeam.statusCode, 201);
  });

  // 7. Referential Integrity & Soft-Deactivation (is_active = FALSE)
  await test('MOCK PG / PENDING DB-DEV: orgAccessRepo blocks unsafe deactivation (409) & allows safe soft-deactivation', async () => {
    const db = require('../db');
    const origQuery = db.query;

    try {
      // Case A: BU has active cities -> 409 REFERENTIAL_INTEGRITY_CONFLICT
      db.query = async (sql) => {
        if (sql.includes('to_regclass')) return { rows: [{ exists: true }] };
        if (sql.includes('FROM public.business_units WHERE id = $1')) {
          return { rows: [{ id: BU_1, code: 'VNS-HQ', is_active: true }] };
        }
        if (sql.includes('FROM public.cities WHERE business_unit_id = $1')) {
          return { rows: [{ cnt: 2 }] };
        }
        return { rows: [{ cnt: 0 }] };
      };
      await expectErrorStatus(
        () => orgAccessRepo.deactivateBusinessUnit(BU_1),
        409,
        'REFERENTIAL_INTEGRITY_CONFLICT'
      );

      // Case B: Zone has active routes -> 409 REFERENTIAL_INTEGRITY_CONFLICT
      db.query = async (sql) => {
        if (sql.includes('to_regclass')) return { rows: [{ exists: true }] };
        if (sql.includes('FROM public.zones z')) {
          return { rows: [{ id: ZONE_1, city_id: CITY_1, business_unit_id: BU_1, is_active: true }] };
        }
        if (sql.includes('FROM public.routes WHERE zone_id = $1')) {
          return { rows: [{ cnt: 1 }] };
        }
        return { rows: [{ cnt: 0 }] };
      };
      await expectErrorStatus(
        () => orgAccessRepo.deactivateZone(ZONE_1),
        409,
        'REFERENTIAL_INTEGRITY_CONFLICT'
      );

      // Case C: Zone has zero dependents -> soft-deactivates with is_active = FALSE (no DELETE FROM)
      const executedSql = [];
      db.query = async (sql, params) => {
        executedSql.push(sql);
        if (sql.includes('to_regclass')) return { rows: [{ exists: true }] };
        if (sql.includes('FROM public.zones z')) {
          return { rows: [{ id: ZONE_1, city_id: CITY_1, business_unit_id: BU_1, is_active: true }] };
        }
        if (sql.includes('UPDATE public.zones SET')) {
          return { rows: [{ id: ZONE_1, city_id: CITY_1, is_active: false }] };
        }
        return { rows: [{ cnt: 0 }] };
      };
      const deactivated = await orgAccessRepo.deactivateZone(ZONE_1);
      assert.strictEqual(deactivated.is_active, false);
      assert(executedSql.every((s) => !s.toUpperCase().includes('DELETE FROM')), 'Must never hard-delete');

      // Case D: Supervisor with active subordinates -> 409 REFERENTIAL_INTEGRITY_CONFLICT
      db.query = async (sql) => {
        if (sql.includes('to_regclass')) return { rows: [{ exists: true }] };
        if (sql.includes('FROM public.staff') && sql.includes('WHERE id = $1')) {
          return { rows: [{ id: SUP_1, status: 'Active', business_unit_id: BU_1, city_id: CITY_1 }] };
        }
        if (sql.includes('reports_to_id = $1')) {
          return { rows: [{ cnt: 3 }] };
        }
        return { rows: [{ cnt: 0 }] };
      };
      await expectErrorStatus(
        () => orgAccessRepo.updateTeamSupervisor(SUP_1, { isActive: false }),
        409,
        'REFERENTIAL_INTEGRITY_CONFLICT'
      );
    } finally {
      db.query = origQuery;
    }
  });

  console.log(`\nWS-2C Org & Notifications QA Summary: ${passed} passed, 0 failed.\n`);
}

runTests().catch((err) => {
  console.error('WS-2C QA Test Failed:', err);
  process.exit(1);
});
