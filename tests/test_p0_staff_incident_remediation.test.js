'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const evidenceSecurityService = require('../services/evidenceSecurityService');
const realtimeEventService = require('../services/realtimeEventService');

test('DEF-P1-02: default online capture session TTL is 600s and offline pathway is strictly controlled', () => {
  const policy = evidenceSecurityService.getEvidencePolicy();
  assert.equal(policy.captureSessionTtlSeconds, 600);
  assert.equal(policy.maxGpsCaptureSkewSeconds, 45);
  assert.equal(policy.maxClientClockSkewSeconds, 120);
  assert.equal(policy.maxOfflineSyncDelayHours, 24);

  const now = Date.now();
  const validOffline = {
    evidenceSource: 'offline_live_camera',
    clientMutationId: 'mut-valid-offline-12345',
    clientCapturedAt: new Date(now - 5 * 60 * 1000).toISOString(),
  };
  assert.equal(evidenceSecurityService.isControlledOfflineSubmission(validOffline, now), true);

  // Reject missing evidenceSource (prevents unconditional bypass)
  assert.equal(
    evidenceSecurityService.isControlledOfflineSubmission({
      clientMutationId: 'mut-valid-offline-12345',
      clientCapturedAt: new Date(now - 60 * 1000).toISOString(),
    }, now),
    false
  );

  // Reject missing/short mutation ID
  assert.equal(
    evidenceSecurityService.isControlledOfflineSubmission({
      evidenceSource: 'offline_live_camera',
      clientMutationId: 'short',
      clientCapturedAt: new Date(now - 60 * 1000).toISOString(),
    }, now),
    false
  );

  // Reject future client timestamp (>120s ahead)
  assert.equal(
    evidenceSecurityService.isControlledOfflineSubmission({
      evidenceSource: 'offline_live_camera',
      clientMutationId: 'mut-future-12345',
      clientCapturedAt: new Date(now + 10 * 60 * 1000).toISOString(),
    }, now),
    false
  );

  // Reject excessive offline delay (>24h)
  assert.equal(
    evidenceSecurityService.isControlledOfflineSubmission({
      evidenceSource: 'offline_live_camera',
      clientMutationId: 'mut-old-12345',
      clientCapturedAt: new Date(now - 30 * 60 * 60 * 1000).toISOString(),
    }, now),
    false
  );
});

test('DEF-P1-03: GPS freshness evaluates gpsCapturedAt vs clientCapturedAt (immune to slow upload)', async () => {
  const now = Date.now();
  // Simulated 22s slow upload where GPS fix happened 3s before shutter
  const slowUploadRes = await evidenceSecurityService.evaluateGpsEvidence({
    latitude: 28.4595,
    longitude: 77.0266,
    accuracyMeters: 18,
    gpsCapturedAt: new Date(now - 25_000).toISOString(),
    clientCapturedAt: new Date(now - 22_000).toISOString(),
  });
  assert.ok(!slowUploadRes.flags.includes('stale_gps'), `Expected no stale_gps flag, got: ${slowUploadRes.flags}`);

  // Stale GPS fix taken 90s before shutter MUST still be flagged
  const staleRes = await evidenceSecurityService.evaluateGpsEvidence({
    latitude: 28.4595,
    longitude: 77.0266,
    accuracyMeters: 18,
    gpsCapturedAt: new Date(now - 100_000).toISOString(),
    clientCapturedAt: new Date(now - 10_000).toISOString(),
  });
  assert.ok(staleRes.flags.includes('stale_gps'));

  // Manipulated future client timestamp MUST be flagged
  const futureRes = await evidenceSecurityService.evaluateGpsEvidence({
    latitude: 28.4595,
    longitude: 77.0266,
    accuracyMeters: 18,
    gpsCapturedAt: new Date(now - 10_000).toISOString(),
    clientCapturedAt: new Date(now + 10 * 60 * 1000).toISOString(),
  });
  assert.ok(futureRes.flags.includes('future_client_timestamp'));
});

test('DEF-P2-02: realtimeEventService.closeAllClients terminates open SSE streams', () => {
  const ended = [];
  const makeMockRes = (id) => ({
    destroyed: false,
    writableEnded: false,
    write: () => {},
    end() {
      this.writableEnded = true;
      ended.push(id);
    },
    destroy() {
      this.destroyed = true;
    },
  });
  const staffRes = makeMockRes('staff-1');
  const adminRes = makeMockRes('admin-1');
  realtimeEventService.registerStaffClient(staffRes, { staffId: 's-1', staffCode: 'SC-1' });
  realtimeEventService.adminRealtimeClients.add(adminRes);

  const count = realtimeEventService.closeAllClients();
  assert.equal(count, 2);
  assert.ok(ended.includes('staff-1'));
  assert.ok(ended.includes('admin-1'));
  assert.equal(realtimeEventService.adminRealtimeClients.size, 0);
  assert.equal(realtimeEventService.staffRealtimeClients.size, 0);
});

test('DEF-P0-01 / DEF-P1-04 / DEF-P0-02 / DEF-P2-03 static safety invariants', () => {
  const camSrc = fs.readFileSync(path.join(__dirname, '../staff-react/src/components/LiveCameraCaptureDialog.jsx'), 'utf8');
  assert.ok(camSrc.includes('cameraActiveForOpenRef'), 'Camera must guard single init per open');
  assert.ok(camSrc.includes('evidenceKey'), 'Evidence session effect must key on primitive identity');
  assert.ok(camSrc.includes('Retry Session'), 'Preview must expose Retry Session control on error');

  const pluginPath = path.join(__dirname, '../android/app/src/main/java/in/cwpdetailers/staff/CwpSecureStorePlugin.java');
  assert.ok(fs.existsSync(pluginPath), 'CwpSecureStorePlugin.java must exist');
  const pluginSrc = fs.readFileSync(pluginPath, 'utf8');
  assert.ok(pluginSrc.includes('AndroidKeyStore') && pluginSrc.includes('AES/GCM/NoPadding'));

  const mainActivity = fs.readFileSync(path.join(__dirname, '../android/app/src/main/java/in/cwpdetailers/staff/MainActivity.java'), 'utf8');
  assert.ok(mainActivity.includes('registerPlugin(CwpSecureStorePlugin.class)'));

  const pwaSrc = fs.readFileSync(path.join(__dirname, '../staff-react/src/lib/pwa.jsx'), 'utf8');
  assert.ok(pwaSrc.includes('userRequestedUpdateRef.current'), 'SW controllerchange must not force-reload mid-session');
});
