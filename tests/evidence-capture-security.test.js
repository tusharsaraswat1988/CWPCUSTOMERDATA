'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const evidenceSecurityService = require('../services/evidenceSecurityService');
const imageIntegrityService = require('../services/imageIntegrityService');

function makeMinimalPng(width, height, extraBytes = 256) {
  const buf = Buffer.alloc(33 + extraBytes);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 2; // color type RGB
  for (let i = 33; i < buf.length; i++) buf[i] = (i * 37) & 0xff;
  return buf;
}

function makeMinimalJpeg(width, height, app1Payload = null) {
  const parts = [Buffer.from([0xff, 0xd8])];
  if (app1Payload) {
    const app1Body = Buffer.from(app1Payload, 'utf8');
    const hdr = Buffer.alloc(4);
    hdr[0] = 0xff;
    hdr[1] = 0xe1;
    hdr.writeUInt16BE(app1Body.length + 2, 2);
    parts.push(hdr, app1Body);
  }
  const sof = Buffer.alloc(11);
  sof[0] = 0xff;
  sof[1] = 0xc0; // SOF0
  sof.writeUInt16BE(9, 2);
  sof[4] = 8; // precision
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 1; // components
  sof[10] = 0x11;
  parts.push(sof);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
  const scan = Buffer.alloc(200, 0x5a);
  parts.push(sos, scan, Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

test('evidence policy exposes non-empty safe default thresholds', () => {
  const policy = evidenceSecurityService.getEvidencePolicy();
  assert.equal(policy.captureSessionTtlSeconds >= 30, true);
  assert.equal(policy.preferredGpsAccuracyMeters > 0, true);
  assert.equal(policy.maxLocationAgeSeconds > 0, true);
  assert.equal(policy.geofenceRadiusMeters > 0, true);
  assert.equal(policy.requireCaptureSession, true);
});

test('perceptual hash normalization and Hamming distance work accurately', () => {
  const a = evidenceSecurityService.normalizePerceptualHash('0123456789ABCDEF');
  const b = evidenceSecurityService.normalizePerceptualHash('0123456789abcdee');
  assert.equal(a, '0123456789abcdef');
  assert.equal(evidenceSecurityService.computeHammingDistance(a, a), 0);
  assert.equal(evidenceSecurityService.computeHammingDistance(a, b), 1);
  assert.equal(evidenceSecurityService.normalizePerceptualHash('xyz'), null);
});

test('hasArbitraryExternalUrl blocks http/https and /uploads/ URLs', () => {
  assert.equal(evidenceSecurityService.hasArbitraryExternalUrl(['https://evil.example/photo.jpg']), true);
  assert.equal(evidenceSecurityService.hasArbitraryExternalUrl(['http://example.com/a.png']), true);
  assert.equal(evidenceSecurityService.hasArbitraryExternalUrl(['/uploads/old_photo.jpg']), true);
  assert.equal(evidenceSecurityService.hasArbitraryExternalUrl(['', null, undefined]), false);
  assert.equal(evidenceSecurityService.hasArbitraryExternalUrl([]), false);
});

test('computeVerificationStatus returns accurate honest classifications', () => {
  assert.equal(
    evidenceSecurityService.computeVerificationStatus({
      evidenceSource: 'live_camera_pwa',
      gpsEvaluation: { geofenceResult: 'within_geofence', gpsVerified: true },
    }),
    'checks_passed'
  );
  assert.equal(
    evidenceSecurityService.computeVerificationStatus({
      evidenceSource: 'live_camera_pwa',
      gpsEvaluation: { geofenceResult: 'missing_gps', gpsVerified: false },
    }),
    'location_unverified'
  );
  assert.equal(
    evidenceSecurityService.computeVerificationStatus({
      evidenceSource: 'live_camera_pwa',
      isExactDuplicate: true,
    }),
    'rejected_evidence'
  );
  assert.equal(
    evidenceSecurityService.computeVerificationStatus({
      evidenceSource: 'live_camera_pwa',
      isNearDuplicate: true,
    }),
    'suspicious_evidence'
  );
  assert.equal(
    evidenceSecurityService.computeVerificationStatus({
      evidenceSource: 'offline_live_camera',
    }),
    'offline_evidence'
  );
  assert.equal(
    evidenceSecurityService.computeVerificationStatus({
      evidenceSource: 'admin_exception',
    }),
    'admin_exception'
  );
  assert.equal(
    evidenceSecurityService.computeVerificationStatus({
      evidenceSource: 'legacy_migrated',
    }),
    'legacy_evidence'
  );
});

test('validateCaptureSession rejects missing token immediately', async () => {
  await assert.rejects(
    () => evidenceSecurityService.validateCaptureSession({
      captureSessionToken: '',
      staffId: 'staff-1',
      targetType: 'dcc_job',
      targetId: 'veh-1',
    }),
    (err) => err && err.code === 'CAPTURE_SESSION_REQUIRED' && err.statusCode === 403
  );
});

test('validateCaptureSession rejects expired, replayed, and cross-staff/target tokens', async () => {
  const makeClient = (row) => ({
    query: async () => ({ rows: row ? [row] : [] }),
  });

  const baseSession = {
    id: 'sess-1',
    staff_id: 'staff-A',
    target_type: 'dcc_job',
    target_id: 'veh-1',
    evidence_type: 'dcc_after',
    status: 'issued',
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };

  await assert.rejects(
    () => evidenceSecurityService.validateCaptureSession({
      captureSessionToken: 'cap_valid_looking_token_123456',
      staffId: 'staff-A',
      targetType: 'dcc_job',
      targetId: 'veh-1',
      client: makeClient({ ...baseSession, status: 'consumed' }),
    }),
    (err) => err.code === 'CAPTURE_SESSION_REPLAYED'
  );

  await assert.rejects(
    () => evidenceSecurityService.validateCaptureSession({
      captureSessionToken: 'cap_valid_looking_token_123456',
      staffId: 'staff-A',
      targetType: 'dcc_job',
      targetId: 'veh-1',
      client: makeClient({ ...baseSession, expires_at: new Date(Date.now() - 10_000).toISOString() }),
    }),
    (err) => err.code === 'CAPTURE_SESSION_EXPIRED'
  );

  await assert.rejects(
    () => evidenceSecurityService.validateCaptureSession({
      captureSessionToken: 'cap_valid_looking_token_123456',
      staffId: 'staff-B',
      targetType: 'dcc_job',
      targetId: 'veh-1',
      client: makeClient(baseSession),
    }),
    (err) => err.code === 'CAPTURE_SESSION_STAFF_MISMATCH'
  );

  await assert.rejects(
    () => evidenceSecurityService.validateCaptureSession({
      captureSessionToken: 'cap_valid_looking_token_123456',
      staffId: 'staff-A',
      targetType: 'dcc_job',
      targetId: 'veh-OTHER',
      client: makeClient(baseSession),
    }),
    (err) => err.code === 'CAPTURE_SESSION_TARGET_MISMATCH'
  );

  // Valid token passes
  const ok = await evidenceSecurityService.validateCaptureSession({
    captureSessionToken: 'cap_valid_looking_token_123456',
    staffId: 'staff-A',
    targetType: 'dcc_job',
    targetId: 'veh-1',
    evidenceType: 'dcc_after',
    client: makeClient(baseSession),
  });
  assert.equal(ok.id, 'sess-1');
});

test('frontend PhotoCaptureField and LiveCameraCaptureDialog contain no file input or gallery picker', () => {
  const uiSrc = fs.readFileSync(path.resolve(__dirname, '../staff-react/src/components/ui.jsx'), 'utf8');
  const camSrc = fs.readFileSync(path.resolve(__dirname, '../staff-react/src/components/LiveCameraCaptureDialog.jsx'), 'utf8');
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const uiCode = stripComments(uiSrc);
  const camCode = stripComments(camSrc);
  assert.equal(/<input[^>]*type=["']file["']/i.test(uiCode), false);
  assert.equal(uiCode.includes('photo_library'), false);
  assert.equal(/<input[^>]*type=["']file["']/i.test(camCode), false);
  assert.equal(camCode.includes('photo_library'), false);
  assert.equal(camCode.includes('getUserMedia'), true);
});

test('server-side imageIntegrityService rejects decompression bombs and tiny images', () => {
  const bomb = makeMinimalPng(8000, 8000);
  const bombRes = imageIntegrityService.inspectValidatedImage(bomb, 'image/png');
  assert.equal(bombRes.valid, false);
  assert.equal(bombRes.code, 'IMAGE_DIMENSIONS_EXCEEDED');

  const tiny = makeMinimalPng(50, 50);
  const tinyRes = imageIntegrityService.inspectValidatedImage(tiny, 'image/png');
  assert.equal(tinyRes.valid, false);
  assert.equal(tinyRes.code, 'IMAGE_TOO_SMALL');

  const ok = makeMinimalPng(640, 480);
  const okRes = imageIntegrityService.inspectValidatedImage(ok, 'image/png');
  assert.equal(okRes.valid, true);
  assert.equal(okRes.width, 640);
  assert.equal(okRes.height, 480);
  assert.equal(typeof okRes.serverPerceptualHash, 'string');
  assert.equal(okRes.serverPerceptualHash.length, 16);
});

test('EXIF/APP1 metadata modifications do not bypass strippedSha256 duplicate detection', () => {
  const jpegA = makeMinimalJpeg(640, 480, 'EXIF_FAKE_TIMESTAMP_1');
  const jpegB = makeMinimalJpeg(640, 480, 'EXIF_FAKE_TIMESTAMP_2');
  const resA = imageIntegrityService.inspectValidatedImage(jpegA, 'image/jpeg');
  const resB = imageIntegrityService.inspectValidatedImage(jpegB, 'image/jpeg');
  assert.equal(resA.valid, true);
  assert.equal(resB.valid, true);
  assert.notEqual(resA.sha256, resB.sha256);
  assert.equal(resA.strippedSha256, resB.strippedSha256);
  assert.equal(resA.serverPerceptualHash, resB.serverPerceptualHash);
});

test('evaluateGpsEvidence rejects future, stale, invalid, and missing GPS timestamps/coords', async () => {
  const futureRes = await evidenceSecurityService.evaluateGpsEvidence({
    latitude: 28.6139,
    longitude: 77.2090,
    accuracyMeters: 10,
    gpsCapturedAt: new Date(Date.now() + 300_000).toISOString(),
  });
  assert.equal(futureRes.gpsVerified, false);
  assert.equal(futureRes.flags.includes('future_gps_timestamp'), true);

  const staleRes = await evidenceSecurityService.evaluateGpsEvidence({
    latitude: 28.6139,
    longitude: 77.2090,
    accuracyMeters: 10,
    gpsCapturedAt: new Date(Date.now() - 120_000).toISOString(),
  });
  assert.equal(staleRes.gpsVerified, false);
  assert.equal(staleRes.flags.includes('stale_gps'), true);

  const invalidCoordRes = await evidenceSecurityService.evaluateGpsEvidence({
    latitude: 999,
    longitude: 77.2090,
  });
  assert.equal(invalidCoordRes.gpsVerified, false);
  assert.equal(invalidCoordRes.geofenceResult, 'missing_gps');

  const nullIslandRes = await evidenceSecurityService.evaluateGpsEvidence({
    latitude: 0,
    longitude: 0,
  });
  assert.equal(nullIslandRes.gpsVerified, false);
  assert.equal(nullIslandRes.geofenceResult, 'missing_gps');
});

test('sharp pixel-based dHash detects resized and recompressed copies with low Hamming distance', async () => {
  assert.equal(imageIntegrityService.isSharpAvailable, true);
  const sharp = require('sharp');
  const w = 480;
  const h = 360;
  const rawPixels = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      rawPixels[i] = Math.round((x / w) * 255);
      rawPixels[i + 1] = Math.round((y / h) * 255);
      rawPixels[i + 2] = Math.round((((x + y) % 120) / 120) * 255);
    }
  }
  const origJpeg = await sharp(rawPixels, { raw: { width: w, height: h, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();
  const resizedLowQ = await sharp(origJpeg)
    .resize(240, 180)
    .jpeg({ quality: 55 })
    .toBuffer();

  const a = await imageIntegrityService.inspectValidatedImageAsync(origJpeg, 'image/jpeg');
  const b = await imageIntegrityService.inspectValidatedImageAsync(resizedLowQ, 'image/jpeg');
  assert.equal(a.valid, true);
  assert.equal(b.valid, true);
  assert.equal(a.perceptualHashMethod, 'sharp_pixel_dhash_64');
  assert.equal(b.perceptualHashMethod, 'sharp_pixel_dhash_64');
  assert.notEqual(a.sha256, b.sha256);
  const dist = evidenceSecurityService.computeHammingDistance(a.serverPerceptualHash, b.serverPerceptualHash);
  assert.equal(dist !== null && dist <= 4, true, `Expected near-duplicate Hamming distance <= 4, got ${dist}`);
});

test('workflow files contain no gallery pickers or file inputs in service evidence paths', () => {
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const rel of [
    '../staff-react/src/modules/JobsPage.jsx',
    '../staff-react/src/modules/StaffSolarVisitsPanel.jsx',
  ]) {
    const src = stripComments(fs.readFileSync(path.resolve(__dirname, rel), 'utf8'));
    assert.equal(/<input[^>]*type=["']file["']/i.test(src), false, `${rel} must not contain file input`);
    assert.equal(src.includes('photo_library'), false, `${rel} must not contain gallery icon`);
  }
});
