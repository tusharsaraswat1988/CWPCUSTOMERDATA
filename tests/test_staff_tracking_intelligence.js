/**
 * Comprehensive Automated Tests for Staff Tracking & Intelligence Module
 * Run: node tests/test_staff_tracking_intelligence.js
 */
'use strict';

const assert = require('assert');
const { Readable } = require('stream');
const staffTrackingRepo = require('../db/repositories/staffTrackingRepo');
const { handleTrackingRoute, detectGpsGaps, validateTimestamp, sanitizeTrackingPayload } = require('../routes/v1/trackingRouter');
const orgScopeService = require('../services/orgScopeService');

function makeReq(body = null, headers = {}) {
  const raw = body ? JSON.stringify(body) : '';
  const stream = Readable.from(raw ? [Buffer.from(raw, 'utf8')] : []);
  stream.headers = { 'content-type': 'application/json', ...headers };
  return stream;
}

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = { ...this.headers, ...hdrs };
    },
    end(payload) {
      try {
        this.body = payload ? JSON.parse(payload) : null;
      } catch {
        this.body = payload;
      }
    },
  };
  return res;
}

function createMockDb(handlers = {}) {
  return {
    isConfigured: () => true,
    async query(sql, params = []) {
      for (const [pattern, fn] of Object.entries(handlers)) {
        if (sql.includes(pattern)) {
          return fn(sql, params);
        }
      }
      return { rows: [] };
    },
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  PASS: ${name}`);
  passed += 1;
}

async function run() {
  console.log('Running Staff Tracking & Intelligence tests...');

  // 1. Coordinate & Timestamp Validation
  await test('validates coordinates accurately', async () => {
    assert.strictEqual(staffTrackingRepo.isValidCoordinate(25.3176, 82.9739), true);
    assert.strictEqual(staffTrackingRepo.isValidCoordinate(0, 0), false);
    assert.strictEqual(staffTrackingRepo.isValidCoordinate(95, 82), false);
    assert.strictEqual(staffTrackingRepo.isValidCoordinate(null, 82), false);
    assert.strictEqual(staffTrackingRepo.isValidCoordinate('', ''), false);
  });

  await test('validates timestamps and rejects future/invalid/too-old dates', async () => {
    const nowIso = new Date().toISOString();
    assert.ok(validateTimestamp(nowIso));
    assert.throws(() => validateTimestamp('not-a-date'), /Invalid capturedAt/);
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    assert.throws(() => validateTimestamp(future), /future/);
    const old = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
    assert.throws(() => validateTimestamp(old), /too old/);
  });

  await test('normalizes source platforms for PWA, Android, iOS', async () => {
    assert.strictEqual(staffTrackingRepo.normalizeSourcePlatform('pwa'), 'pwa');
    assert.strictEqual(staffTrackingRepo.normalizeSourcePlatform('ANDROID'), 'android');
    assert.strictEqual(staffTrackingRepo.normalizeSourcePlatform('iOS'), 'ios');
    assert.strictEqual(staffTrackingRepo.normalizeSourcePlatform('unknown_os'), 'pwa');
  });

  await test('standardizes display status and NEVER labels stale as live', async () => {
    assert.strictEqual(staffTrackingRepo.resolveDisplayStatus({ hasCoords: true, freshnessTier: 'live', accuracyTier: 'good', currentStatus: 'moving' }), 'live');
    assert.strictEqual(staffTrackingRepo.resolveDisplayStatus({ hasCoords: true, freshnessTier: 'live', accuracyTier: 'good', currentStatus: 'stopped' }), 'stopped');
    assert.strictEqual(staffTrackingRepo.resolveDisplayStatus({ hasCoords: true, freshnessTier: 'recent', accuracyTier: 'good' }), 'recent');
    assert.strictEqual(staffTrackingRepo.resolveDisplayStatus({ hasCoords: true, freshnessTier: 'stale', accuracyTier: 'good' }), 'stale');
    assert.strictEqual(staffTrackingRepo.resolveDisplayStatus({ hasCoords: true, freshnessTier: 'very_stale', accuracyTier: 'good' }), 'stale');
    assert.strictEqual(staffTrackingRepo.resolveDisplayStatus({ hasCoords: true, freshnessTier: 'live', accuracyTier: 'poor' }), 'poor_accuracy');
    assert.strictEqual(staffTrackingRepo.resolveDisplayStatus({ hasCoords: false, permissionStatus: 'denied' }), 'permission_denied');
    assert.strictEqual(staffTrackingRepo.resolveDisplayStatus({ hasCoords: true, connectivityStatus: 'offline' }), 'offline');
    assert.strictEqual(staffTrackingRepo.resolveDisplayStatus({ hasCoords: false, freshnessTier: 'unavailable' }), 'unavailable');
  });

  await test('jitter & glitch filter ignores <15m drift and rejects >150km/h teleports', async () => {
    const baseTime = new Date('2026-12-24T04:00:00Z').toISOString();
    const t2 = new Date('2026-12-24T04:01:00Z').toISOString();
    const drift = staffTrackingRepo.filterJitterAndGlitch(
      { latitude: 25.3176, longitude: 82.9739, capturedAt: baseTime },
      { latitude: 25.31762, longitude: 82.97392, capturedAt: t2 }
    );
    assert.strictEqual(drift.isStationary, true);
    assert.strictEqual(drift.distanceIncrementMeters, 0);

    const glitch = staffTrackingRepo.filterJitterAndGlitch(
      { latitude: 25.3176, longitude: 82.9739, capturedAt: baseTime },
      { latitude: 26.3176, longitude: 83.9739, capturedAt: t2 }
    );
    assert.strictEqual(glitch.isGlitch, true);
    assert.strictEqual(glitch.isValid, false);
  });

  await test('detectGpsGaps identifies missing windows without fabricating points', async () => {
    const crumbs = [
      { lat: 25.31, lng: 82.97, time: '2026-12-24T04:00:00Z' },
      { lat: 25.32, lng: 82.98, time: '2026-12-24T04:05:00Z' },
      { lat: 25.35, lng: 82.99, time: '2026-12-24T05:10:00Z' }, // 65 min gap
    ];
    const gaps = detectGpsGaps(crumbs, 45);
    assert.strictEqual(gaps.length, 1);
    assert.strictEqual(gaps[0].durationMinutes, 65);
  });

  await test('sanitizeTrackingPayload extracts unified native/PWA contract fields', async () => {
    const p = sanitizeTrackingPayload({
      latitude: 25.3176,
      longitude: 82.9739,
      accuracyMeters: 12.5,
      sourcePlatform: 'android',
      permissionStatus: 'granted',
      deviceId: 'dev-123',
      appVersion: '1.0.0',
      clientEventId: 'evt-abc',
      capturedAt: new Date().toISOString(),
    });
    assert.strictEqual(p.sourcePlatform, 'android');
    assert.strictEqual(p.accuracy, 12.5);
    assert.strictEqual(p.deviceId, 'dev-123');
    assert.strictEqual(p.clientEventId, 'evt-abc');
  });

  // 2. RBAC, Auth, Self-Scope, BU Isolation & IDOR Tests
  const staffActor = { actorType: 'staff', userType: 'staff', staffId: '11111111-1111-1111-1111-111111111111', staffCode: 'STF01', role: 'cleaner' };
  const staffAuth = { actor: staffActor, scope: orgScopeService.buildActorScope(staffActor) };

  const superActor = { actorType: 'admin', id: 'admin-1', username: 'owner', role: 'superadmin' };
  const superAuth = { actor: superActor, scope: orgScopeService.buildActorScope(superActor) };

  const buAdminActor = { actorType: 'admin', id: 'bu-1', username: 'buadmin', role: 'business_unit_admin', businessUnitIds: ['bu-A'] };
  const buAdminAuth = { actor: buAdminActor, scope: orgScopeService.buildActorScope(buAdminActor) };

  const custActor = { actorType: 'customer', id: 'cust-1', role: 'customer', customerId: 'cust-A' };
  const custAuth = { actor: custActor, scope: orgScopeService.buildActorScope(custActor) };

  await test('rejects unauthenticated requests with 401', async () => {
    const res = makeRes();
    await handleTrackingRoute({ method: 'GET', subPath: '/live', query: new URLSearchParams(), req: makeReq(), res, authContext: null });
    assert.strictEqual(res.statusCode, 401);
  });

  await test('rejects cleaner calling admin /live endpoint with 403', async () => {
    const res = makeRes();
    let threw = null;
    try {
      await handleTrackingRoute({ method: 'GET', subPath: '/live', query: new URLSearchParams(), req: makeReq(), res, authContext: staffAuth, deps: { db: createMockDb() } });
    } catch (e) {
      threw = e;
    }
    assert.ok(threw && threw.statusCode === 403);
  });

  await test('rejects non-superadmin modifying /config with 403', async () => {
    const res = makeRes();
    await handleTrackingRoute({ method: 'PUT', subPath: '/config', query: new URLSearchParams(), req: makeReq({ heartbeatIntervalSec: 30 }), res, authContext: buAdminAuth, deps: { db: createMockDb() } });
    assert.strictEqual(res.statusCode, 403);
  });

  await test('allows superadmin to save tracking config into app_settings', async () => {
    let saved = false;
    const mockDb = createMockDb({
      'INSERT INTO public.app_settings': () => { saved = true; return { rows: [] }; },
    });
    const res = makeRes();
    await handleTrackingRoute({
      method: 'PUT',
      subPath: '/config',
      query: new URLSearchParams(),
      req: makeReq({ config: { heartbeatIntervalSec: 45, stoppageThresholdMinutes: 8 } }),
      res,
      authContext: superAuth,
      deps: { db: mockDb },
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(saved, true);
    assert.strictEqual(res.body.data.config.heartbeatIntervalSec, 45);
  });

  await test('enforces staff IDOR protection when responding to another staff ping', async () => {
    const mockDb = createMockDb({
      'SELECT * FROM public.staff_location_pings': () => ({
        rows: [{ id: 'ping-1', staff_id: '22222222-2222-2222-2222-222222222222', status: 'pending' }],
      }),
    });
    const res = makeRes();
    await handleTrackingRoute({
      method: 'POST',
      subPath: '/me/pings/ping-1/respond',
      query: new URLSearchParams(),
      req: makeReq({ latitude: 25.3176, longitude: 82.9739, accuracyMeters: 10 }),
      res,
      authContext: staffAuth,
      deps: { db: mockDb },
    });
    assert.strictEqual(res.statusCode, 403);
  });

  await test('records permission_denied honestly without fabricating coordinates', async () => {
    let insertedEvent = false;
    const mockDb = createMockDb({
      'INSERT INTO public.staff_tracking_events': () => { insertedEvent = true; return { rows: [] }; },
    });
    const res = makeRes();
    await handleTrackingRoute({
      method: 'POST',
      subPath: '/me/location',
      query: new URLSearchParams(),
      req: makeReq({ permissionStatus: 'denied', sourcePlatform: 'pwa', deviceId: 'dev-1' }),
      res,
      authContext: staffAuth,
      deps: { db: mockDb },
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.data.recorded, false);
    assert.strictEqual(res.body.data.permissionStatus, 'denied');
    assert.strictEqual(insertedEvent, true);
  });

  await test('enforces customer isolation on /customer/:id/jobs', async () => {
    const res = makeRes();
    await handleTrackingRoute({
      method: 'GET',
      subPath: '/customer/cust-B/jobs',
      query: new URLSearchParams(),
      req: makeReq(),
      res,
      authContext: custAuth,
      deps: { db: createMockDb() },
    });
    assert.strictEqual(res.statusCode, 403);
  });

  await test('enforces BU isolation on /customer/:id/jobs for BU admin', async () => {
    const mockDb = createMockDb({
      'FROM public.customers WHERE id = $1': () => ({
        rows: [{ id: 'cust-B', business_unit_id: 'bu-B', city_id: 'city-1' }],
      }),
    });
    const res = makeRes();
    let threw = null;
    try {
      await handleTrackingRoute({
        method: 'GET',
        subPath: '/customer/cust-B/jobs',
        query: new URLSearchParams(),
        req: makeReq(),
        res,
        authContext: buAdminAuth,
        deps: { db: mockDb },
      });
    } catch (e) {
      threw = e;
    }
    assert.ok(threw && threw.statusCode === 403);
  });

  await test('returns authorized customer job tracking without leaking other BU data', async () => {
    const mockDb = createMockDb({
      'FROM public.customers WHERE id = $1': () => ({
        rows: [{ id: 'cust-A', business_unit_id: 'bu-A', city_id: 'city-1' }],
      }),
      'FROM public.service_jobs j': () => ({
        rows: [{
          job_id: 'job-1',
          service_category: 'car_wash',
          status: 'in_progress',
          scheduled_date: '2026-12-24',
          started_at: '2026-12-24T04:00:00Z',
          completed_at: null,
          punch_location_status: 'verified',
          start_gps_verified: true,
          complete_gps_verified: null,
          staff_id: '11111111-1111-1111-1111-111111111111',
          staff_code: 'STF01',
          staff_name: 'Ravi Kumar',
          last_latitude: 25.3176,
          last_longitude: 82.9739,
          last_accuracy: 12,
          last_seen_at: new Date().toISOString(),
          current_status: 'moving',
          permission_status: 'granted',
          connectivity_status: 'online',
          accuracy_tier: 'good',
          job_lat: 25.3177,
          job_lng: 82.9740,
          address_text: 'Sigra, Varanasi',
        }],
      }),
    });
    const res = makeRes();
    await handleTrackingRoute({
      method: 'GET',
      subPath: '/customer/cust-A/jobs',
      query: new URLSearchParams(),
      req: makeReq(),
      res,
      authContext: buAdminAuth,
      deps: { db: mockDb },
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.data.jobs.length, 1);
    assert.strictEqual(res.body.data.jobs[0].assignedStaff.displayStatus, 'live');
    assert.ok(res.body.data.jobs[0].assignedStaff.distanceFromJobMeters <= 30);
  });

  // 3. Frontend UI Prop Contract Regression Tests
  const fs = require('fs');
  const path = require('path');

  await test('StaffTrackingPage passes valid Tabs prop contract (tabs, activeId, onChange) with all 5 tabs', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'StaffTrackingPage.jsx'), 'utf8');
    const tabsMatch = src.match(/<Tabs\s+([\s\S]*?)\/>/);
    assert.ok(tabsMatch, 'Tabs invocation not found in StaffTrackingPage.jsx');
    const propsBlock = tabsMatch[1];
    assert.ok(/\btabs=/.test(propsBlock), 'Tabs must receive tabs prop');
    assert.ok(/\bactiveId=/.test(propsBlock), 'Tabs must receive activeId prop');
    assert.ok(/\bonChange=/.test(propsBlock), 'Tabs must receive onChange prop');
    assert.ok(!/\bitems=/.test(propsBlock), 'Tabs must NOT receive invalid items prop');
    assert.ok(!/\bvalue=/.test(propsBlock), 'Tabs must NOT receive invalid value prop');

    for (const [id, label] of [
      ['live', 'Live Tracking'],
      ['history', 'Movement History'],
      ['timeline', 'Activity Timeline'],
      ['alerts', 'Alerts & Exceptions'],
      ['config', 'Configuration'],
    ]) {
      assert.ok(src.includes(`id: '${id}'`), `Missing tab id '${id}'`);
      assert.ok(src.includes(`label: '${label}'`), `Missing tab label '${label}'`);
    }
    assert.ok(src.includes('badge: kpis.activeAlertCount > 0 ? kpis.activeAlertCount : undefined'), 'Missing alert badge wiring');
  });

  await test('StaffTrackingPage and TrackingMap use only valid KpiCard tones and mapped AppIcon names', async () => {
    const pageSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'StaffTrackingPage.jsx'), 'utf8');
    const mapSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'components', 'TrackingMap.jsx'), 'utf8');
    const iconSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'components', 'ui', 'AppIcon.jsx'), 'utf8');
    const iconMapBlock = iconSrc.slice(iconSrc.indexOf('const ICON_MAP = {'), iconSrc.indexOf('};', iconSrc.indexOf('const ICON_MAP = {')));

    const validTones = new Set(['blue', 'emerald', 'amber', 'rose', 'cyan']);
    for (const m of pageSrc.matchAll(/<KpiCard[\s\S]*?\/>/g)) {
      const toneMatch = m[0].match(/tone="([^"]+)"/);
      if (toneMatch) {
        assert.ok(validTones.has(toneMatch[1]), `Invalid KpiCard tone '${toneMatch[1]}'`);
      }
    }

    for (const [fileLabel, src] of [['StaffTrackingPage.jsx', pageSrc], ['TrackingMap.jsx', mapSrc]]) {
      for (const m of src.matchAll(/\bicon[:=]\s*['"]([a-z0-9_]+)['"]/g)) {
        assert.ok(iconMapBlock.includes(`${m[1]}:`), `Unmapped icon '${m[1]}' in ${fileLabel}`);
      }
      for (const m of src.matchAll(/<AppIcon\s+name=['"]([a-z0-9_]+)['"]/g)) {
        assert.ok(iconMapBlock.includes(`${m[1]}:`), `Unmapped AppIcon '${m[1]}' in ${fileLabel}`);
      }
    }
  });

  await test('StaffTrackingPage handles API errors and null/undefined fields defensively', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'StaffTrackingPage.jsx'), 'utf8');
    for (const errFlag of ['liveQuery.isError', 'historyQuery.isError', 'timelineQuery.isError', 'alertsQuery.isError', 'configQuery.isError', 'pingsQuery.isError']) {
      assert.ok(src.includes(errFlag), `Missing error handling for ${errFlag}`);
    }
    assert.ok(src.includes('function formatCoordPair('), 'Missing safe coordinate formatter');
    assert.ok(src.includes('function asArray('), 'Missing safe array guard');
    assert.ok(!src.includes('selectedPoint.lat.toFixed('), 'Unsafe unguarded selectedPoint.lat.toFixed call found');
    assert.ok(!src.includes('ev.actualLocation.lat.toFixed('), 'Unsafe unguarded ev.actualLocation.lat.toFixed call found');
  });

  console.log(`\nALL ${passed} STAFF TRACKING & INTELLIGENCE TESTS PASSED.`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
