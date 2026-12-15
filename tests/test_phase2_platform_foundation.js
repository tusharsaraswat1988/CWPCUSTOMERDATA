/**
 * CWP Phase 2 — Isolated Platform Foundation, Multi-City RBAC & CRM Tests
 *
 * Exercises real service/router/middleware logic with isolated in-memory/mocked
 * persistence fixtures (clearly labeled where mocked; zero production DB calls).
 */
const assert = require('assert');
const http = require('http');

const requestContext = require('../lib/requestContext');
const loggerModule = require('../lib/logger');
const orgScopeService = require('../services/orgScopeService');
const crmService = require('../services/crmService');
const idempotencyService = require('../services/idempotencyService');
const outboxService = require('../services/outboxService');
const jobRunnerService = require('../services/jobRunnerService');
const adminSecurityService = require('../services/adminSecurityService');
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

function makeMockFixtures() {
  const buVns = { id: 'bu-vns-hq', code: 'VNS-HQ', name: 'CWP Varanasi HQ', city: 'Varanasi' };
  const buNoi = { id: 'bu-noi-hq', code: 'NOI-HQ', name: 'CWP Noida HQ', city: 'Noida' };

  const cityVns = { id: 'city-vns', business_unit_id: buVns.id, code: 'VNS', name: 'Varanasi' };
  const cityNoi = { id: 'city-noi', business_unit_id: buNoi.id, code: 'NOI', name: 'Noida' };

  const zoneVns1 = { id: 'zone-vns-lanka', city_id: cityVns.id, code: 'VNS-LANKA', name: 'Lanka' };
  const zoneNoi1 = { id: 'zone-noi-sec62', city_id: cityNoi.id, code: 'NOI-S62', name: 'Sector 62' };

  const vnsManagerScope = orgScopeService.buildActorScope({
    actorType: 'admin',
    id: 'adm-vns-1',
    username: 'vns_manager',
    role: 'city_manager',
    businessUnitIds: [buVns.id],
    cityIds: [cityVns.id],
    zoneIds: [zoneVns1.id]
  });

  const noiManagerScope = orgScopeService.buildActorScope({
    actorType: 'admin',
    id: 'adm-noi-1',
    username: 'noi_manager',
    role: 'city_manager',
    businessUnitIds: [buNoi.id],
    cityIds: [cityNoi.id],
    zoneIds: [zoneNoi1.id]
  });

  const superadminScope = orgScopeService.buildActorScope({
    actorType: 'admin',
    id: 'adm-super',
    username: 'owner',
    role: 'superadmin'
  });

  return { buVns, buNoi, cityVns, cityNoi, zoneVns1, zoneNoi1, vnsManagerScope, noiManagerScope, superadminScope };
}

function createInMemoryCrmHarness() {
  const customers = new Map();
  const locations = new Map();
  const vehicles = new Map();
  const solars = new Map();
  const bookings = new Map();
  const routeStops = [];
  const dailyJobs = [];
  const serviceJobs = [];
  const payments = [];
  const auditLogs = [];
  let seq = 1;

  const client = {
    async query(sql, params = []) {
      const s = sql.replace(/\s+/g, ' ').trim();
      if (s.startsWith('UPDATE public.service_locations SET customer_id =')) {
        const [src, tgt] = params;
        for (const loc of locations.values()) {
          if (loc.customer_id === src && !loc.deleted_at) {
            loc.customer_id = tgt;
            loc.is_primary = false;
          }
        }
        return { rows: [], rowCount: 1 };
      }
      if (s.startsWith('UPDATE public.vehicles SET customer_id =')) {
        const [src, tgt] = params;
        for (const v of vehicles.values()) {
          if (v.customer_id === src && !v.deleted_at) v.customer_id = tgt;
        }
        return { rows: [], rowCount: 1 };
      }
      if (s.startsWith('UPDATE public.solar_installations SET customer_id =')) {
        const [src, tgt] = params;
        for (const sol of solars.values()) {
          if (sol.customer_id === src && !sol.deleted_at) sol.customer_id = tgt;
        }
        return { rows: [], rowCount: 1 };
      }
      if (s.startsWith('UPDATE public.bookings SET customer_id =')) {
        const [src, tgt] = params;
        for (const b of bookings.values()) {
          if (b.customer_id === src) b.customer_id = tgt;
        }
        return { rows: [], rowCount: 1 };
      }
      if (s.startsWith('UPDATE public.service_jobs SET customer_id =')) {
        const [src, tgt] = params;
        for (const j of serviceJobs) {
          if (j.customer_id === src) j.customer_id = tgt;
        }
        return { rows: [], rowCount: 1 };
      }
      if (s.includes('FROM public.bookings WHERE vehicle_id = $1')) {
        const [vid] = params;
        const active_bookings = Array.from(bookings.values()).filter((b) => b.vehicle_id === vid && b.status !== 'cancelled').length;
        const active_route_stops = routeStops.filter((r) => r.vehicle_id === vid && r.is_active).length;
        const daily_jobs = dailyJobs.filter((d) => d.vehicle_id === vid).length;
        const service_jobs = serviceJobs.filter((j) => j.vehicle_id === vid && !j.deleted_at).length;
        const linked_payments = payments.filter((p) => {
          const b = bookings.get(p.booking_id);
          return b && b.vehicle_id === vid;
        }).length;
        return { rows: [{ active_bookings, active_route_stops, daily_jobs, service_jobs, linked_payments }] };
      }
      if (s.includes('FROM public.bookings WHERE solar_installation_id = $1')) {
        const [sid] = params;
        const active_bookings = Array.from(bookings.values()).filter((b) => b.solar_installation_id === sid && b.status !== 'cancelled').length;
        const service_jobs = serviceJobs.filter((j) => j.solar_installation_id === sid && !j.deleted_at).length;
        const linked_payments = payments.filter((p) => {
          const b = bookings.get(p.booking_id);
          return b && b.solar_installation_id === sid;
        }).length;
        return { rows: [{ active_bookings, service_jobs, linked_payments }] };
      }
      return { rows: [], rowCount: 0 };
    }
  };

  const db = {
    async withTransaction(fn) {
      return fn(client);
    }
  };

  const repos = {
    customers: {
      async findById(id) {
        const c = customers.get(id);
        return c && !c.deleted_at ? { ...c } : null;
      },
      async findByCode(code) {
        for (const c of customers.values()) {
          if (!c.deleted_at && c.customer_code === code) return { ...c };
        }
        return null;
      },
      async findByPhone(phone) {
        return Array.from(customers.values()).filter((c) => !c.deleted_at && c.phone === phone);
      },
      async convertLeadToCustomer(id, { phone }) {
        const c = customers.get(id);
        c.is_lead = false;
        c.phone = phone || c.phone;
        c.converted_at = new Date().toISOString();
        return { ...c };
      },
      async updateCustomer(id, data) {
        const c = customers.get(id);
        if (!c) return null;
        if (data.lead_stage || data.leadStage) c.lead_stage = data.lead_stage || data.leadStage;
        if (data.notes !== undefined) c.notes = data.notes;
        return { ...c };
      },
      async softDelete(id, { deletedBy, deletionReason }) {
        const c = customers.get(id);
        if (!c) return null;
        c.deleted_at = new Date().toISOString();
        c.deleted_by = deletedBy;
        c.deletion_reason = deletionReason;
        return { ...c };
      }
    },
    serviceLocations: {
      async findByCustomerId(customerId) {
        return Array.from(locations.values()).filter((l) => l.customer_id === customerId && !l.deleted_at);
      },
      async createLocation(data) {
        const id = `loc-${seq++}`;
        const loc = {
          id,
          customer_id: data.customerId,
          label: data.label || 'Home',
          address_text: data.addressText,
          city_id: data.cityId || null,
          zone_id: data.zoneId || null,
          is_primary: !!data.isPrimary,
          deleted_at: null
        };
        locations.set(id, loc);
        return { ...loc };
      }
    },
    vehicles: {
      async findById(id) {
        const v = vehicles.get(id);
        return v && !v.deleted_at ? { ...v } : null;
      },
      async findByCustomerId(customerId) {
        return Array.from(vehicles.values()).filter((v) => v.customer_id === customerId && !v.deleted_at);
      },
      async softDelete(id) {
        const v = vehicles.get(id);
        if (!v || v.deleted_at) return null;
        v.deleted_at = new Date().toISOString();
        v.is_active = false;
        return { ...v };
      }
    },
    solarInstallations: {
      async findById(id) {
        const s = solars.get(id);
        return s && !s.deleted_at ? { ...s } : null;
      },
      async findByCustomerId(customerId) {
        return Array.from(solars.values()).filter((s) => s.customer_id === customerId && !s.deleted_at);
      },
      async softDelete(id) {
        const s = solars.get(id);
        if (!s || s.deleted_at) return null;
        s.deleted_at = new Date().toISOString();
        s.is_active = false;
        return { ...s };
      }
    },
    bookings: {
      async findAll({ customerId }) {
        return Array.from(bookings.values()).filter((b) => b.customer_id === customerId);
      }
    },
    auditLogs: {
      async logChange(entry) {
        auditLogs.push(entry);
      }
    }
  };

  return {
    db,
    repos,
    state: { customers, locations, vehicles, solars, bookings, routeStops, dailyJobs, serviceJobs, payments, auditLogs }
  };
}

async function runTests() {
  console.log('\n=== CWP Phase 2 Platform Foundation Test Suite ===');

  await test('Org Scope: 6-tier containment chain rejects mismatched city/zone/route', async () => {
    const f = makeMockFixtures();
    assert.strictEqual(
      orgScopeService.assertContainmentChain({ businessUnit: f.buVns, city: f.cityVns, zone: f.zoneVns1 }),
      true
    );
    assert.throws(
      () => orgScopeService.assertContainmentChain({ businessUnit: f.buVns, city: f.cityNoi }),
      (e) => e.statusCode === 403 && e.code === 'HIERARCHY_CONTAINMENT_VIOLATION'
    );
    assert.throws(
      () => orgScopeService.assertContainmentChain({ city: f.cityVns, zone: f.zoneNoi1 }),
      (e) => e.statusCode === 403 && e.code === 'HIERARCHY_CONTAINMENT_VIOLATION'
    );
  });

  await test('Org Scope: Cross-city, cross-BU, unauthorized zone & staff work isolation (Noida vs Varanasi)', async () => {
    const f = makeMockFixtures();
    assert.strictEqual(orgScopeService.assertCityAccess(f.vnsManagerScope, f.cityVns.id), true);
    assert.throws(() => orgScopeService.assertCityAccess(f.vnsManagerScope, f.cityNoi.id), (e) => e.code === 'CROSS_CITY_DENIED');
    assert.throws(() => orgScopeService.assertBusinessUnitAccess(f.vnsManagerScope, f.buNoi.id), (e) => e.code === 'CROSS_BU_DENIED');
    const supScope = orgScopeService.buildActorScope({ id: 'sup-vns', role: 'supervisor', businessUnitIds: [f.buVns.id], zoneIds: [f.zoneVns1.id] });
    assert.throws(() => orgScopeService.assertZoneAccess(supScope, f.zoneNoi1.id), (e) => e.code === 'UNAUTHORIZED_ZONE_DENIED');

    const staffScope = orgScopeService.buildActorScope({
      actorType: 'staff',
      id: 'stf-noi-1',
      role: 'cleaner',
      businessUnitIds: [f.buNoi.id],
      cityIds: [f.cityNoi.id],
      assignedWorkIds: ['job-1']
    });
    assert.strictEqual(orgScopeService.assertWorkAccess(staffScope, { id: 'job-1', assigned_staff_id: 'stf-noi-1', business_unit_id: f.buNoi.id, city_id: f.cityNoi.id }), true);
    assert.throws(
      () => orgScopeService.assertWorkAccess(staffScope, { id: 'job-2', assigned_staff_id: 'stf-noi-2', business_unit_id: f.buNoi.id, city_id: f.cityNoi.id }),
      (e) => e.code === 'UNASSIGNED_WORK_DENIED'
    );
  });

  await test('D-17 Policy Active: OWNER_APPROVED enforces role boundaries & superadmin global access', async () => {
    assert.strictEqual(orgScopeService.D17_POLICY_STATUS, 'OWNER_APPROVED');
    const denied = orgScopeService.evaluateD17Permission('city_manager', 'finance.refund.approve');
    assert.strictEqual(denied.allowed, false);
    assert.strictEqual(denied.code, 'ROLE_PERMISSION_DENIED');
    const superRes = orgScopeService.evaluateD17Permission('superadmin', 'finance.refund.approve');
    assert.strictEqual(superRes.allowed, true);
  });

  await test('CRM: Lead-stage state machine enforces valid transitions and blocks post-conversion regression', async () => {
    const h = createInMemoryCrmHarness();
    h.state.customers.set('lead-1', { id: 'lead-1', name: 'Noida Prospect', is_lead: true, lead_stage: 'new', business_unit_id: 'bu-noi-hq', city_id: 'city-noi' });

    const r1 = await crmService.transitionLeadStage('lead-1', 'qualified', { actor: 'noi_manager', deps: { db: h.db, repos: h.repos } });
    assert.strictEqual(r1.stage, 'qualified');

    await assert.rejects(
      () => crmService.transitionLeadStage('lead-1', 'new', { actor: 'noi_manager', deps: { db: h.db, repos: h.repos } }),
      (e) => e.statusCode === 409 && e.code === 'INVALID_LEAD_STAGE_TRANSITION'
    );
  });

  await test('CRM: Idempotent convertLead prevents duplicate customers/locations on retry and blocks cross-city conversion', async () => {
    const f = makeMockFixtures();
    const h = createInMemoryCrmHarness();
    const store = idempotencyService.createInMemoryIdempotencyStore();
    h.state.customers.set('lead-noi-1', {
      id: 'lead-noi-1',
      customer_code: 'LEAD-NOI-1',
      name: 'Noida Lead',
      phone: '9876543210',
      is_lead: true,
      lead_stage: 'qualified',
      business_unit_id: f.buNoi.id,
      city_id: f.cityNoi.id
    });

    // Cross-city manager denied
    await assert.rejects(
      () => crmService.convertLead('lead-noi-1', { addressText: 'Sec 62 Noida' }, {
        actor: 'vns_manager',
        scope: f.vnsManagerScope,
        idempotencyKey: 'conv-1',
        idempotencyStore: store,
        deps: { db: h.db, repos: h.repos }
      }),
      (e) => e.statusCode === 403 && e.code === 'CROSS_BU_DENIED'
    );

    // Valid Noida manager conversion
    const first = await crmService.convertLead('lead-noi-1', { addressText: 'Sec 62 Noida' }, {
      actor: 'noi_manager',
      scope: f.noiManagerScope,
      idempotencyKey: 'conv-noi-1',
      idempotencyStore: store,
      deps: { db: h.db, repos: h.repos }
    });
    assert.strictEqual(first.idempotentReplay, false);
    assert.strictEqual(first.locations.length, 1);

    // Retry with same idempotencyKey -> idempotent replay, zero duplicate locations
    const retry = await crmService.convertLead('lead-noi-1', { addressText: 'Sec 62 Noida' }, {
      actor: 'noi_manager',
      scope: f.noiManagerScope,
      idempotencyKey: 'conv-noi-1',
      idempotencyStore: store,
      deps: { db: h.db, repos: h.repos }
    });
    assert.strictEqual(retry.idempotentReplay, true);
    assert.strictEqual(h.state.locations.size, 1);
  });

  await test('CRM: Multi-asset ownership & deletion guards block referenced assets and allow unreferenced ones', async () => {
    const h = createInMemoryCrmHarness();
    h.state.customers.set('cust-1', { id: 'cust-1', name: 'Multi Asset Customer', business_unit_id: 'bu-noi-hq', city_id: 'city-noi' });
    h.state.vehicles.set('veh-1', { id: 'veh-1', customer_id: 'cust-1', registration_no: 'UP16AA1111' });
    h.state.vehicles.set('veh-2', { id: 'veh-2', customer_id: 'cust-1', registration_no: 'UP16AA2222' });
    h.state.solars.set('sol-1', { id: 'sol-1', customer_id: 'cust-1', panel_count: 12 });
    h.state.solars.set('sol-2', { id: 'sol-2', customer_id: 'cust-1', panel_count: 8 });
    h.state.bookings.set('bkg-1', { id: 'bkg-1', customer_id: 'cust-1', vehicle_id: 'veh-1', status: 'active' });
    h.state.serviceJobs.push({ id: 'sj-1', customer_id: 'cust-1', solar_installation_id: 'sol-1', deleted_at: null });

    await assert.rejects(
      () => crmService.deleteVehicleGuarded('veh-1', { deps: { db: h.db, repos: h.repos } }),
      (e) => e.statusCode === 409 && e.code === 'ASSET_HAS_DEPENDENCIES'
    );
    await assert.rejects(
      () => crmService.deleteSolarInstallationGuarded('sol-1', { deps: { db: h.db, repos: h.repos } }),
      (e) => e.statusCode === 409 && e.code === 'ASSET_HAS_DEPENDENCIES'
    );

    // Ownership spoofing blocked
    await assert.rejects(
      () => crmService.deleteVehicleGuarded('veh-2', { customerId: 'other-cust', deps: { db: h.db, repos: h.repos } }),
      (e) => e.statusCode === 403 && e.code === 'ASSET_OWNERSHIP_MISMATCH'
    );

    const delVeh2 = await crmService.deleteVehicleGuarded('veh-2', { customerId: 'cust-1', deps: { db: h.db, repos: h.repos } });
    assert.strictEqual(delVeh2.success, true);
    const delSol2 = await crmService.deleteSolarInstallationGuarded('sol-2', { customerId: 'cust-1', deps: { db: h.db, repos: h.repos } });
    assert.strictEqual(delSol2.success, true);
  });

  await test('CRM: Customer merge enforces same-city/BU, dry-run preview, and transactional asset reassignment', async () => {
    const h = createInMemoryCrmHarness();
    h.state.customers.set('c-src', { id: 'c-src', customer_code: 'C1', name: 'Src', business_unit_id: 'bu-noi-hq', city_id: 'city-noi' });
    h.state.customers.set('c-tgt', { id: 'c-tgt', customer_code: 'C2', name: 'Tgt', business_unit_id: 'bu-noi-hq', city_id: 'city-noi' });
    h.state.customers.set('c-vns', { id: 'c-vns', customer_code: 'C3', name: 'Vns', business_unit_id: 'bu-vns-hq', city_id: 'city-vns' });
    h.state.vehicles.set('v-src', { id: 'v-src', customer_id: 'c-src', registration_no: 'UP16BB0001' });

    await assert.rejects(
      () => crmService.mergeCustomers({ sourceCustomerId: 'c-src', targetCustomerId: 'c-vns' }, { db: h.db, repos: h.repos }),
      (e) => e.statusCode === 403 && e.code === 'CROSS_BU_MERGE_DENIED'
    );

    const dry = await crmService.mergeCustomers({ sourceCustomerId: 'c-src', targetCustomerId: 'c-tgt', dryRun: true }, { db: h.db, repos: h.repos });
    assert.strictEqual(dry.dryRun, true);
    assert.strictEqual(dry.summary.reassignedVehicles, 1);
    assert.strictEqual(h.state.vehicles.get('v-src').customer_id, 'c-src');

    const merged = await crmService.mergeCustomers({ sourceCustomerId: 'c-src', targetCustomerId: 'c-tgt', actor: 'owner' }, { db: h.db, repos: h.repos });
    assert.strictEqual(merged.success, true);
    assert.strictEqual(h.state.vehicles.get('v-src').customer_id, 'c-tgt');
    assert.ok(h.state.customers.get('c-src').deleted_at);
    assert.strictEqual(h.state.auditLogs.some((a) => a.action === 'merge' && a.entityId === 'c-tgt'), true);
  });

  await test('Security (S-13): Persistent rate limit survives simulated replica restart & fails closed on DB error', async () => {
    const mockDbRows = new Map();
    const mockRepo = {
      async getBucket(key) { return mockDbRows.get(key) || null; },
      async upsertBucket(b) {
        const row = {
          bucket_key: b.bucketKey,
          bucket_type: b.bucketType,
          attempt_count: b.attemptCount,
          first_fail_at: b.firstFailAt,
          window_start: b.windowStart,
          locked_until: b.lockedUntil,
          recently_locked: b.recentlyLocked,
          expires_at: b.expiresAt,
          metadata: b.metadata
        };
        mockDbRows.set(b.bucketKey, row);
        return row;
      },
      async deleteBucket(key) { mockDbRows.delete(key); }
    };

    const instanceA = adminSecurityService.createPersistentRateLimitStore(mockRepo);
    for (let i = 0; i < 5; i++) {
      await instanceA.recordAdminLoginFailurePersistent({ clientIp: '10.10.1.5', username: 'admin' });
    }

    // New replica instanceB reading same persistent store
    const instanceB = adminSecurityService.createPersistentRateLimitStore(mockRepo);
    const check = await instanceB.checkAdminLoginRateLimitPersistent({ clientIp: '10.10.1.5', username: 'admin' });
    assert.strictEqual(check.allowed, false);
    assert.strictEqual(check.reason, 'ip_account_lockout');

    // CAPTCHA generation & single-use verification across replicas
    const cap = await instanceA.generateCaptchaChallengePersistent({ clientIp: '10.10.1.5', username: 'admin' });
    const match = cap.prompt.match(/What is (\d+) \+ (\d+)\?/);
    const ans = Number(match[1]) + Number(match[2]);
    const ver1 = await instanceB.verifyCaptchaChallengePersistent({ challengeId: cap.challengeId, answer: ans, clientIp: '10.10.1.5', username: 'admin' });
    assert.strictEqual(ver1.valid, true);
    const ver2 = await instanceB.verifyCaptchaChallengePersistent({ challengeId: cap.challengeId, answer: ans, clientIp: '10.10.1.5', username: 'admin' });
    assert.strictEqual(ver2.valid, false);

    // Fail closed if DB throws
    const brokenStore = adminSecurityService.createPersistentRateLimitStore({
      async getBucket() { throw new Error('ECONNREFUSED'); },
      async upsertBucket() { throw new Error('ECONNREFUSED'); }
    });
    const brokenCheck = await brokenStore.checkAdminLoginRateLimitPersistent({ clientIp: '10.10.1.5', username: 'admin' });
    assert.strictEqual(brokenCheck.allowed, false);
    assert.strictEqual(brokenCheck.reason, 'rate_limit_store_unavailable');
  });

  await test('Observability: X-Request-Id propagation, structured JSON log redaction & jobRunnerService tracking', async () => {
    const entries = [];
    const customLogger = loggerModule.createLogger((e) => entries.push(e));
    await requestContext.runWithContext({ requestId: 'req-trace-123456', actor: 'noi_manager' }, async () => {
      customLogger.info('test_event', {
        phone: '9876543210',
        pin: '123456',
        password: 'Secret!',
        token: 'tok-abc',
        kyc_url: 'https://res.cloudinary.com/cwp/kyc/aadhaar.jpg',
        authorization: 'Bearer secret-jwt',
        city: 'Noida'
      });
    });

    assert.strictEqual(entries.length, 1);
    const log = entries[0];
    assert.strictEqual(log.requestId, 'req-trace-123456');
    assert.strictEqual(log.phone, '******3210');
    assert.strictEqual(log.pin, '[REDACTED]');
    assert.strictEqual(log.password, '[REDACTED]');
    assert.strictEqual(log.token, '[REDACTED]');
    assert.strictEqual(log.kyc_url, '[REDACTED]');
    assert.strictEqual(log.authorization, '[REDACTED]');
    assert.strictEqual(log.city, 'Noida');

    // Job runner tracking (mocked job_execution_logs repo)
    const jobRuns = [];
    const tracked = await jobRunnerService.runTrackedJob('dcc_missed_sweep', async () => ({ count: 3 }), {
      log: customLogger,
      jobLogsRepo: {
        async isJobExecutionLogsTableReady() { return true; },
        async startJobRun(d) { const r = { id: 'run-1', ...d }; jobRuns.push(r); return r; },
        async finishJobRun(id, d) { jobRuns.push({ id, ...d }); return d; }
      }
    });
    assert.strictEqual(tracked.success, true);
    assert.strictEqual(tracked.recordsProcessed, 3);
    assert.strictEqual(jobRuns.length, 2);
  });

  await test('Outbox Foundation: builds canonical envelope & evaluates retry/dead-letter lifecycle', async () => {
    const env = outboxService.buildOutboxEnvelope({
      aggregateType: 'lead',
      aggregateId: 'lead-1',
      eventType: 'crm.lead.converted',
      businessUnitId: 'bu-noi-hq',
      cityId: 'city-noi',
      payload: { customerId: 'lead-1' }
    });
    assert.strictEqual(env.status, 'pending');
    let next = env;
    for (let i = 0; i < outboxService.MAX_OUTBOX_RETRIES; i++) {
      next = outboxService.evaluateFailureTransition(next, 'timeout');
    }
    assert.strictEqual(next.status, 'dead_letter');
    assert.strictEqual(next.retryCount, outboxService.MAX_OUTBOX_RETRIES);
  });

  await test('HTTP /api/v1/* Vertical Slice: Noida vs Varanasi org isolation, CRM endpoints & X-Request-Id', async () => {
    const f = makeMockFixtures();
    const h = createInMemoryCrmHarness();
    h.state.customers.set('lead-vns-1', {
      id: 'lead-vns-1',
      name: 'Varanasi Lead',
      phone: '9999999999',
      is_lead: true,
      lead_stage: 'new',
      business_unit_id: f.buVns.id,
      city_id: f.cityVns.id
    });

    const orgRepo = {
      async listBusinessUnits() { return [f.buVns, f.buNoi]; },
      async listCities({ businessUnitId }) {
        const all = [f.cityVns, f.cityNoi];
        return businessUnitId ? all.filter((c) => c.business_unit_id === businessUnitId) : all;
      },
      async listZones({ cityId }) {
        const all = [f.zoneVns1, f.zoneNoi1];
        return cityId ? all.filter((z) => z.city_id === cityId) : all;
      }
    };

    const testServer = http.createServer((req, res) => {
      const reqId = requestContext.resolveRequestId(req);
      res.setHeader('X-Request-Id', reqId);
      requestContext.runWithContext({ requestId: reqId }, async () => {
        const parsedUrl = new URL(req.url, 'http://localhost');
        await handleApiV1Request(req, res, parsedUrl, {
          resolveAuthContext: async (r) => {
            const roleHeader = r.headers['x-test-actor'];
            if (roleHeader === 'noi_manager') {
              return { actorType: 'admin', actor: { id: 'adm-noi-1', username: 'noi_manager', role: 'city_manager', businessUnitIds: [f.buNoi.id], cityIds: [f.cityNoi.id], zoneIds: [f.zoneNoi1.id] }, usedCookieAuth: false };
            }
            if (roleHeader === 'vns_manager') {
              return { actorType: 'admin', actor: { id: 'adm-vns-1', username: 'vns_manager', role: 'city_manager', businessUnitIds: [f.buVns.id], cityIds: [f.cityVns.id], zoneIds: [f.zoneVns1.id] }, usedCookieAuth: false };
            }
            return null;
          },
          deps: { orgRepo, crmDeps: { db: h.db, repos: h.repos } }
        });
      });
    });

    await new Promise((resolve) => testServer.listen(0, '127.0.0.1', resolve));
    const port = testServer.address().port;

    try {
      // 1. Noida manager reads /api/v1/org/cities -> sees ONLY Noida
      const resCities = await fetch(`http://127.0.0.1:${port}/api/v1/org/cities`, {
        headers: { 'x-test-actor': 'noi_manager', 'x-request-id': 'req-noida-001' }
      });
      assert.strictEqual(resCities.status, 200);
      assert.strictEqual(resCities.headers.get('x-request-id'), 'req-noida-001');
      const citiesBody = await resCities.json();
      assert.strictEqual(citiesBody.success, true);
      assert.strictEqual(citiesBody.data.cities.length, 1);
      assert.strictEqual(citiesBody.data.cities[0].id, f.cityNoi.id);

      // 2. Noida manager tries to read Varanasi zones -> 403 CROSS_CITY_DENIED
      const resCrossZones = await fetch(`http://127.0.0.1:${port}/api/v1/org/zones?cityId=${f.cityVns.id}`, {
        headers: { 'x-test-actor': 'noi_manager' }
      });
      assert.strictEqual(resCrossZones.status, 403);
      const crossBody = await resCrossZones.json();
      assert.strictEqual(crossBody.error.code, 'CROSS_CITY_DENIED');

      // 3. Noida manager tries to convert Varanasi lead -> 403
      const resCrossConvert = await fetch(`http://127.0.0.1:${port}/api/v1/crm/leads/lead-vns-1/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-actor': 'noi_manager' },
        body: JSON.stringify({ addressText: 'Attempted cross-city' })
      });
      assert.strictEqual(resCrossConvert.status, 403);

      // 4. Varanasi manager converts Varanasi lead -> 200
      const resVnsConvert = await fetch(`http://127.0.0.1:${port}/api/v1/crm/leads/lead-vns-1/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-actor': 'vns_manager', 'idempotency-key': 'k-vns-1' },
        body: JSON.stringify({ addressText: 'Lanka Varanasi' })
      });
      assert.strictEqual(resVnsConvert.status, 200);
      const convBody = await resVnsConvert.json();
      assert.strictEqual(convBody.success, true);
      assert.strictEqual(convBody.data.customer.is_lead, false);
    } finally {
      await new Promise((resolve) => testServer.close(resolve));
    }
  });

  await test('Remaining Scope: mergeCustomers preserves payments/outbox, atomic rate-limit & job array count', async () => {
    const h = createInMemoryCrmHarness();
    const outboxEvents = [];
    const mockOutboxRepo = {
      async isOutboxTableReady() { return true; },
      async enqueueEvent(env) { outboxEvents.push(env); return env; }
    };
    h.state.customers.set('c-src-p', { id: 'c-src-p', customer_code: 'CP1', name: 'SrcP', business_unit_id: 'bu-noi-hq', city_id: 'city-noi' });
    h.state.customers.set('c-tgt-p', { id: 'c-tgt-p', customer_code: 'CP2', name: 'TgtP', business_unit_id: 'bu-noi-hq', city_id: 'city-noi' });

    const queriedSql = [];
    const origQuery = h.db.withTransaction;
    const wrappedDb = {
      async withTransaction(fn) {
        return origQuery(async (client) => {
          const proxyClient = {
            async query(sql, params) {
              queriedSql.push(sql);
              if (sql.includes("to_regclass('public.subscriptions')")) return { rows: [{ exists: true }] };
              return client.query(sql, params);
            }
          };
          return fn(proxyClient);
        });
      }
    };

    const merged = await crmService.mergeCustomers(
      { sourceCustomerId: 'c-src-p', targetCustomerId: 'c-tgt-p', actor: 'owner' },
      { db: wrappedDb, repos: h.repos, outboxRepo: mockOutboxRepo }
    );
    assert.strictEqual(merged.success, true);
    assert.strictEqual(queriedSql.some((s) => s.includes('UPDATE public.payments SET customer_id')), true);
    assert.strictEqual(queriedSql.some((s) => s.includes('UPDATE public.subscriptions SET customer_id')), true);
    assert.strictEqual(outboxEvents.some((e) => e.eventType === 'crm.customer.merged' && e.aggregateId === 'c-tgt-p'), true);

    // Atomic rate-limit bump + expired lockout triggers CAPTCHA
    const atomicBuckets = new Map();
    const atomicStore = adminSecurityService.createPersistentRateLimitStore({
      async getBucket(k) { return atomicBuckets.get(k) || null; },
      async upsertBucket(b) { atomicBuckets.set(b.bucketKey, { ...b, attempt_count: b.attemptCount }); return b; },
      async incrementBucketAttempt({ bucketKey, maxFails, cooldownMs }) {
        const cur = atomicBuckets.get(bucketKey) || { attempt_count: 0 };
        cur.attempt_count += 1;
        if (cur.attempt_count >= maxFails) {
          cur.locked_until = new Date(Date.now() + cooldownMs).toISOString();
          cur.recently_locked = true;
        }
        atomicBuckets.set(bucketKey, cur);
        return cur;
      },
      async deleteBucket(k) { atomicBuckets.delete(k); }
    });
    await Promise.all([
      atomicStore.recordAdminLoginFailurePersistent({ clientIp: '10.0.0.9', username: 'admin' }),
      atomicStore.recordAdminLoginFailurePersistent({ clientIp: '10.0.0.9', username: 'admin' })
    ]);
    const postCheck = await atomicStore.checkAdminLoginRateLimitPersistent({ clientIp: '10.0.0.9', username: 'admin' });
    assert.strictEqual(postCheck.captchaRequired, true);

    // Array return count in jobRunnerService
    const trackedArr = await jobRunnerService.runTrackedJob('array_job', async () => ['a', 'b', 'c'], { persistToDb: false });
    assert.strictEqual(trackedArr.recordsProcessed, 3);
  });

  console.log(`\nPhase 2 Platform Foundation Summary: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
