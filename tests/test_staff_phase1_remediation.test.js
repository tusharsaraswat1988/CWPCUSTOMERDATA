'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('F-01: trackingEngine binds heartbeats and ping polling strictly to active attendance (isOnDuty)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'staff-react/src/lib/trackingEngine.jsx'), 'utf8');
  assert.match(src, /queryKey:\s*\['staff-attendance',\s*staffId\]/, 'Must share staff-attendance query cache');
  assert.match(src, /const isOnDuty = Boolean\(/, 'Must derive explicit isOnDuty flag');
  assert.match(src, /attRecord\?\.checkin_at &&[\s\r\n]*!attRecord\?\.checkout_at/, 'Must require check-in without check-out');
  assert.match(src, /setStatus\('off_duty'\)/, 'Must transition to off_duty when not checked in or checked out');
  assert.match(src, /if \(!isOnDutyRef\.current\)/, 'Must guard in-flight ping/heartbeat responses against checkout');
});

test('F-02 & F-03: trackingEngine uses IndexedDB locationQueue with atomic per-event removal (no full clear)', () => {
  const trackingSrc = fs.readFileSync(path.join(ROOT, 'staff-react/src/lib/trackingEngine.jsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(ROOT, 'staff-react/src/lib/offlineStore.js'), 'utf8');

  assert.doesNotMatch(trackingSrc, /writeLocationQueue\(staffId,\s*\[\]\)/, 'Must never wipe whole queue after batch POST');
  assert.match(trackingSrc, /removeLocationPointsByIds\(staffId,\s*ackedIds\)/, 'Must delete only server-acked clientEventIds');
  assert.match(trackingSrc, /enqueueLocationPoint\(/, 'Must enqueue points into durable IndexedDB store');
  assert.match(storeSrc, /const DB_VERSION = 2;/, 'IndexedDB version must be bumped to create locationQueue store');
  assert.match(storeSrc, /const STORE_LOC_QUEUE = 'locationQueue';/, 'Must define locationQueue store');
  assert.match(storeSrc, /MAX_OFFLINE_LOCATION_POINTS = 1000/, 'Must support at least 1000 offline GPS points');
});

test('F-04: staffAuthContext enforces 24h TTL from lastServerAuthAt (not cachedAt) and re-validates on reconnect', () => {
  const src = fs.readFileSync(path.join(ROOT, 'staff-react/src/lib/staffAuthContext.jsx'), 'utf8');
  assert.match(src, /STAFF_AUTH_AT_KEY\s*=\s*'cwp_react_staff_auth_at'/, 'Must store separate server auth timestamp');
  assert.match(src, /OFFLINE_AUTH_MAX_AGE_MS\s*=\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/, 'Must define 24h offline TTL');
  assert.match(src, /isOfflineServerAuthFresh\(\)/, 'Must check lastServerAuthAt freshness before restoring offline session');
  assert.match(src, /clearServerAuthTimestamp\(\)/, 'Must clear server auth timestamp on logout/revocation/expiry');
  assert.match(src, /window\.addEventListener\('online',\s*onOnline\)/, 'Must re-validate session when returning online');
});

test('F-01b: trackingEngine stops on offline checkout, date rollover, and guards in-flight GPS requests', () => {
  const src = fs.readFileSync(path.join(ROOT, 'staff-react/src/lib/trackingEngine.jsx'), 'utf8');
  assert.match(src, /hasPendingOfflineCheckout/, 'Must stop tracking when an offline checkout is queued');
  assert.match(src, /activeIstDate/, 'Must stop tracking on IST operational-date rollover');
  assert.match(src, /dutyGenerationRef/, 'Must guard in-flight GPS requests with a duty generation token');
  assert.match(src, /droppedCount/, 'Must surface GPS queue overflow droppedCount');
  assert.match(src, /statusLabelKey:\s*`track\.status\.\$\{status\}`/, 'Must expose localized tracking status key');
});

test('F-05b: trackingRouter enforces duty authorization on heartbeat, pending pings, and ping responses', () => {
  const routerSrc = fs.readFileSync(path.join(ROOT, 'routes/v1/trackingRouter.js'), 'utf8');
  assert.match(routerSrc, /payload\.triggerType === 'heartbeat'/, 'Must guard live heartbeat ingestion');
  assert.match(routerSrc, /pings:\s*\[\],\s*onDuty:\s*false/, 'GET /me/pings/pending must return empty when off-duty');
  assert.match(routerSrc, /Cannot respond to location ping while off duty/, 'POST /me/pings/:id/respond must block off-duty response');
});

test('F-10b: EN and HI translations exist for all tracking statuses and overflow warning', () => {
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'staff-react/src/lib/i18n.jsx'), 'utf8');
  for (const k of ['track.status.idle', 'track.status.off_duty', 'track.status.tracking', 'track.status.outside_hours', 'track.status.permission_denied', 'track.status.offline', 'track.status.unavailable', 'track.overflowWarning']) {
    const matches = i18nSrc.match(new RegExp(`"${k.replace(/\./g, '\\.')}"`, 'g')) || [];
    assert.ok(matches.length >= 2, `Expected both EN and HI entries for ${k}, found ${matches.length}`);
  }
});

test('F-02b: offlineStore locationQueue supports partial ack deletion without losing concurrent points', async () => {
  const mod = await import('file://' + path.join(ROOT, 'staff-react/src/lib/offlineStore.js').replace(/\\/g, '/'));
  const sid = 'TST-QUEUE-CONC';
  await mod.enqueueLocationPoint(sid, { clientEventId: 'ev-1', capturedAt: '2026-12-30T08:00:00.000Z', latitude: 25.3, longitude: 82.9 });
  await mod.enqueueLocationPoint(sid, { clientEventId: 'ev-2', capturedAt: '2026-12-30T08:01:00.000Z', latitude: 25.31, longitude: 82.91 });
  // Simulate concurrent append while ev-1 is being acked (ev-2 failed/partial)
  await mod.enqueueLocationPoint(sid, { clientEventId: 'ev-3', capturedAt: '2026-12-30T08:02:00.000Z', latitude: 25.32, longitude: 82.92 });
  await mod.removeLocationPointsByIds(sid, ['ev-1']);
  const remaining = await mod.getLocationQueue(sid);
  const ids = remaining.map((r) => r.clientEventId);
  assert.deepEqual(ids, ['ev-2', 'ev-3'], 'Only acked ev-1 should be removed; concurrent ev-3 and unacked ev-2 must remain');
  await mod.removeLocationPointsByIds(sid, ['ev-2', 'ev-3']);
});

test('F-05: backend trackingRouter and staffTrackingRepo enforce duty-window guard on admin location pings', () => {
  const routerSrc = fs.readFileSync(path.join(ROOT, 'routes/v1/trackingRouter.js'), 'utf8');
  const repoSrc = fs.readFileSync(path.join(ROOT, 'db/repositories/staffTrackingRepo.js'), 'utf8');
  assert.match(repoSrc, /async function isStaffOnDutyToday\(/, 'Repo must expose isStaffOnDutyToday helper');
  assert.match(repoSrc, /STAFF_OFF_DUTY/, 'createLocationPing must reject off-duty staff with STAFF_OFF_DUTY');
  assert.match(routerSrc, /requireOnDuty:\s*true/, 'POST /staff/:id/ping must pass requireOnDuty: true');
  assert.match(routerSrc, /err\.code === 'STAFF_OFF_DUTY'/, 'Router must return HTTP 409 STAFF_OFF_DUTY');
});

test('F-07: root package.json includes comprehensive test:staff regression gate', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts && pkg.scripts['test:staff'], 'package.json must define test:staff');
  assert.match(pkg.scripts['test:staff'], /evidence-capture-security\.test\.js/);
  assert.match(pkg.scripts['test:staff'], /test_staff_tracking_api\.js/);
  assert.match(pkg.scripts['test:staff'], /test_wp02_staff_me_today_auth\.js/);
  assert.match(pkg.scripts['test:staff'], /test_staff_phase1_remediation\.test\.js/);
});

test('F-09: syncEngine has no duplicate query invalidations and includes recordLastSynced dep', () => {
  const src = fs.readFileSync(path.join(ROOT, 'staff-react/src/lib/syncEngine.jsx'), 'utf8');
  const todayMatches = src.match(/invalidateQueries\(\{\s*queryKey:\s*\['staff-today-v1'\]\s*\}\)/g) || [];
  const solarMatches = src.match(/invalidateQueries\(\{\s*queryKey:\s*\['staffSolarVisits'\]\s*\}\)/g) || [];
  assert.equal(todayMatches.length, 1, 'Expected exactly one staff-today-v1 invalidation');
  assert.equal(solarMatches.length, 1, 'Expected exactly one staffSolarVisits invalidation');
  assert.match(src, /\[staffId,\s*isOnline,\s*refreshQueue,\s*recordLastSynced\]/, 'executeOrQueue deps must include recordLastSynced');
});
