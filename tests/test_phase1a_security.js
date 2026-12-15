'use strict';

/**
 * Isolated Phase 1A Security Foundation Test Suite
 *
 * Strictly isolated from production/staging databases:
 * - Forces DATABASE_URL='' and NODE_ENV='test'
 * - Asserts startupSafety.classifyDatabaseTarget(...).isProductionDb === false
 * - Runs against temporary local JSON DATA_FILE + isolated mocked repositories/Cloudinary
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';
process.env.PORT = '0';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Phase1ATestAdmin!99';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1a-'));
const tmpDataFile = path.join(tmpDir, 'local_data.json');
process.env.DATA_FILE = tmpDataFile;

const startupSafety = require('../lib/startupSafety');
const dbTarget = startupSafety.classifyDatabaseTarget(process.env.DATABASE_URL || '');
assert.strictEqual(dbTarget.isProductionDb, false, 'PRECONDITION FAILED: Must never run against production DB');

const securityPolicyService = require('../services/securityPolicyService');
const mediaSecurityService = require('../services/mediaSecurityService');
const staffCapabilityService = require('../services/staffCapabilityService');

// Valid tiny binary fixtures matching strict magic bytes
const VALID_PNG_BASE64 = 'data:image/png;base64,' + Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde
]).toString('base64');

const VALID_JPEG_BASE64 = 'data:image/jpeg;base64,' + Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0xff, 0xd9
]).toString('base64');

const VALID_PDF_BASE64 = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n%fake-minimal\n%%EOF').toString('base64');
const FAKE_HTML_AS_JPEG = 'data:image/jpeg;base64,' + Buffer.from('<html><script>alert(1)</script></html>').toString('base64');

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

fs.writeFileSync(tmpDataFile, JSON.stringify({
  staffList: [
    {
      id: 'STF01',
      staff_code: 'STF01',
      name: 'Ramesh Cleaner',
      phone: '9876543210',
      pin: hashPin('112233'),
      active: true,
      status: 'Active',
      can_dcc: true,
      can_car_wash: true,
      aadharNumber: '123456789012',
      panNumber: 'ABCDE1234F',
      drivingLicenseNumber: 'UP1620200012345'
    },
    {
      id: 'STF02',
      staff_code: 'STF02',
      name: 'Suresh Helper',
      phone: '9876543211',
      pin: hashPin('445566'),
      active: true,
      status: 'Active',
      can_dcc: false,
      can_car_wash: true
    }
  ],
  customers: [
    { id: 'CUST01', name: 'Anita Sharma', phone: '9811112222', isLead: false },
    { id: 'LEAD01', name: 'Vikram Lead', phone: '9811113333', isLead: true, tag: 'lead' }
  ],
  staffSequences: []
}));

function requestRaw(port, method, reqPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({
          status: res.statusCode,
          headers: res.headers,
          setCookies: res.headers['set-cookie'] || [],
          text,
          json,
          buffer: Buffer.concat(chunks)
        });
      });
    });
    req.on('error', reject);
    if (body !== null && body !== undefined) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

function extractCookiesMap(setCookies) {
  const out = {};
  for (const raw of setCookies || []) {
    const first = String(raw).split(';')[0];
    const idx = first.indexOf('=');
    if (idx > 0) {
      out[first.slice(0, idx).trim()] = first.slice(idx + 1).trim();
    }
  }
  return out;
}

function serializeCookieHeader(map) {
  return Object.entries(map).map(([k, v]) => `${k}=${v}`).join('; ');
}

function assertHeaderHasAttr(setCookies, cookieName, regex) {
  const line = (setCookies || []).find(c => String(c).startsWith(cookieName + '='));
  assert(line, `Missing Set-Cookie for ${cookieName}`);
  assert(regex.test(line), `Cookie ${cookieName} missing expected attribute ${regex}: ${line}`);
}

async function runTests() {
  const results = [];
  let serverInstance = null;

  async function test(name, fn) {
    try {
      await fn();
      results.push({ name, passed: true });
      console.log(`  PASS: ${name}`);
    } catch (err) {
      results.push({ name, passed: false, error: err });
      console.error(`  FAIL: ${name}\n   -> ${err.stack || err.message}`);
    }
  }

  try {
    // Unit module tests BEFORE launching HTTP server
    await test('Dispatcher 100% policy coverage (0 missing, 0 extra)', async () => {
      const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
      const discovered = new Set();
      for (const m of src.matchAll(/payload\.action\s*===\s*'([^']+)'/g)) {
        discovered.add(m[1]);
      }
      const missing = [...discovered].filter(a => !securityPolicyService.getActionPolicy(a));
      const extra = Object.keys(securityPolicyService.ACTION_POLICY).filter(a => !discovered.has(a));
      assert.deepStrictEqual(missing, [], `Missing dispatcher policies: ${missing.join(', ')}`);
      assert.deepStrictEqual(extra, [], `Extra policy keys: ${extra.join(', ')}`);
      assert.strictEqual(discovered.size, 174);
    });

    await test('staffCapabilityService conjunctive active guard blocks is_active=true + status=Inactive', async () => {
      assert.strictEqual(staffCapabilityService.isStaffActiveRecord({ is_active: true, status: 'Inactive' }), false);
      assert.strictEqual(staffCapabilityService.isStaffActiveRecord({ is_active: false, status: 'Active' }), false);
      assert.strictEqual(staffCapabilityService.isStaffActiveRecord({ is_active: true, status: 'Active', deleted_at: new Date().toISOString() }), false);
      assert.strictEqual(staffCapabilityService.isStaffActiveRecord({ active: 'Yes', status: 'Inactive' }), false);
      assert.strictEqual(staffCapabilityService.isStaffActiveRecord({ is_active: true, status: 'Active' }), true);
    });

    await test('authService.loginAdmin never auto-provisions unknown admin username on env password match', async () => {
      const repos = require('../db/repositories/index');
      const origCount = repos.adminUsers.countAdmins;
      const origFind = repos.adminUsers.findByUsername;
      const origCreate = repos.adminUsers.createAdmin;
      let createCalled = false;
      repos.adminUsers.countAdmins = async () => 1;
      repos.adminUsers.findByUsername = async () => null;
      repos.adminUsers.createAdmin = async () => { createCalled = true; return null; };
      try {
        const authService = require('../services/authService');
        const res = await authService.loginAdmin({
          username: 'rogue_admin',
          password: process.env.ADMIN_PASSWORD
        });
        assert.strictEqual(res.success, false);
        assert.strictEqual(createCalled, false);
      } finally {
        repos.adminUsers.countAdmins = origCount;
        repos.adminUsers.findByUsername = origFind;
        repos.adminUsers.createAdmin = origCreate;
      }
    });

    await test('paymentsRepo.checkAdminBusinessUnitAccess closes non-UUID env/null adminId bypass', async () => {
      const paymentsRepo = require('../db/repositories/paymentsRepo');
      assert.strictEqual(await paymentsRepo.checkAdminBusinessUnitAccess({ role: 'superadmin' }, 'all'), false);
      assert.strictEqual(await paymentsRepo.checkAdminBusinessUnitAccess({ id: 'env_admin', role: 'superadmin' }, '00000000-0000-0000-0000-000000000001'), false);
    });

    await test('offlineSyncService enforces active guard, capability, and DCC route ownership', async () => {
      const repos = require('../db/repositories/index');
      const offlineSyncService = require('../services/offlineSyncService');
      const backups = {
        staffByCode: repos.staff.findByStaffCode,
        vehById: repos.vehicles.findById,
        stopByVeh: repos.routes.findActiveStopByVehicleId,
        dailyByDateVeh: repos.dccDailyJobs.findByDateAndVehicle,
        covers: repos.routes.findActiveTempAssignments,
        jobById: repos.serviceJobs.findById
      };
      try {
        // 1. Inactive staff (mixed active/status) blocked
        repos.staff.findByStaffCode = async () => ({ id: 'stf-uuid-1', staff_code: 'STF01', is_active: true, status: 'Inactive', can_dcc: true });
        await assert.rejects(
          () => offlineSyncService.processCompletionBatch({ staffCodeOrId: 'STF01', completions: [{ vehicleId: 'veh-1' }] }),
          /inactive/i
        );

        // 2. Non-DCC active staff blocked on DCC vehicle sync
        repos.staff.findByStaffCode = async () => ({ id: 'stf-uuid-2', staff_code: 'STF02', is_active: true, status: 'Active', can_dcc: false, can_car_wash: true });
        repos.dccDailyJobs.findByClientMutationId = async () => null;
        const resNonDcc = await offlineSyncService.processCompletionBatch({
          staffCodeOrId: 'STF02',
          completions: [{ vehicleId: 'veh-1', clientMutationId: 'mut-1' }]
        });
        assert.strictEqual(resNonDcc.results[0].status, 'error');
        assert(/not eligible for Daily Car Cleaning/i.test(resNonDcc.results[0].error));

        // 3. Unassigned / other staff vehicle blocked on DCC sync
        repos.staff.findByStaffCode = async () => ({ id: 'stf-uuid-1', staff_code: 'STF01', is_active: true, status: 'Active', can_dcc: true });
        repos.vehicles.findById = async () => ({ id: 'veh-99', customer_id: 'cust-99', location_id: 'loc-99' });
        repos.routes.findActiveStopByVehicleId = async () => ({ route_id: 'r-other', staff_id: 'stf-uuid-other' });
        repos.dccDailyJobs.findByDateAndVehicle = async () => null;
        repos.routes.findActiveTempAssignments = async () => [];
        const resIdor = await offlineSyncService.processCompletionBatch({
          staffCodeOrId: 'STF01',
          completions: [{ vehicleId: 'veh-99', clientMutationId: 'mut-2' }]
        });
        assert.strictEqual(resIdor.results[0].status, 'error');
        assert(/not assigned/i.test(resIdor.results[0].error));

        // 4. Lacking job capability blocked even if assigned
        repos.serviceJobs.findById = async () => ({ id: 'job-1', assigned_staff_id: 'stf-uuid-1', service_category: 'solar_cleaning', status: 'in_progress' });
        const resCap = await offlineSyncService.processCompletionBatch({
          staffCodeOrId: 'STF01',
          completions: [{ jobId: 'job-1', clientMutationId: 'mut-3' }]
        });
        assert.strictEqual(resCap.results[0].status, 'error');
        assert(/Forbidden/i.test(resCap.results[0].error));
      } finally {
        repos.staff.findByStaffCode = backups.staffByCode;
        repos.vehicles.findById = backups.vehById;
        repos.routes.findActiveStopByVehicleId = backups.stopByVeh;
        repos.dccDailyJobs.findByDateAndVehicle = backups.dailyByDateVeh;
        repos.routes.findActiveTempAssignments = backups.covers;
        repos.serviceJobs.findById = backups.jobById;
      }
    });

    await test('staffAuthRepo.setPin never writes display_pin SQL parameter and sets display_pin = NULL', async () => {
      const db = require('../db/index');
      const staffAuthRepo = require('../db/repositories/staffAuthRepo');
      let capturedSql = '';
      let capturedParams = [];
      const mockClient = {
        query: async (sql, params) => {
          capturedSql = sql;
          capturedParams = params;
          return { rows: [{ staff_id: params[0], pin_hash: params[1] }] };
        }
      };
      await staffAuthRepo.setPin('stf-1', 'scrypt:abc:def', 'abc', mockClient, 6);
      assert(/display_pin\s*=\s*NULL/i.test(capturedSql));
      assert(!capturedParams.includes('123456') && !capturedParams.includes('112233'));
      assert(db);
    });

    await test('staffTrackingRepo.fulfillLocationPing enforces ping.staff_id ownership', async () => {
      const staffTrackingRepo = require('../db/repositories/staffTrackingRepo');
      const mockClient = {
        query: async () => ({ rows: [{ id: 'ping-1', staff_id: 'staff-B' }] })
      };
      const blocked = await staffTrackingRepo.fulfillLocationPing(
        'ping-1',
        { expectedStaffId: 'staff-A', latitude: 28.5, longitude: 77.2 },
        mockClient
      );
      assert.strictEqual(blocked.success, false);
      assert.strictEqual(blocked.forbidden, true);
    });

    await test('mediaSecurityService magic-byte validation & private KYC metadata masking', async () => {
      assert.strictEqual(mediaSecurityService.validateUploadPayload(FAKE_HTML_AS_JPEG).valid, false);
      assert.strictEqual(
        mediaSecurityService.validateUploadPayload({ base64: VALID_PNG_BASE64.split(',')[1], mimeType: 'image/jpeg' }).valid,
        false
      );
      assert.strictEqual(
        mediaSecurityService.validateUploadPayload('data:image/jpeg;base64,' + Buffer.alloc(mediaSecurityService.MAX_DECODED_UPLOAD_BYTES + 10, 0xff).toString('base64')).valid,
        false
      );
      assert.strictEqual(mediaSecurityService.validateUploadPayload(VALID_PNG_BASE64).valid, true);
      assert.strictEqual(mediaSecurityService.validateUploadPayload(VALID_PDF_BASE64, { allowPdf: true }).valid, true);
      assert.strictEqual(mediaSecurityService.validateUploadPayload(VALID_PDF_BASE64, { allowPdf: false }).valid, false);

      const summary = mediaSecurityService.buildMaskedKycSummary({
        aadharNumber: '123456789012',
        panNumber: 'abcde1234f',
        documents: { files: { aadhaarFront: { publicId: 'cwp_kyc/secret', mimeType: 'image/png', byteSize: 100 } } }
      });
      assert.strictEqual(summary.aadharMasked, 'XXXXXXXX9012');
      assert.strictEqual(summary.panMasked, 'XXXXXX234F');
      assert.strictEqual(summary.kycFiles.aadhaarFront.uploaded, true);
      assert.strictEqual(summary.kycFiles.aadhaarFront.publicId, undefined);
    });

    await test('Admin V2 v2-staff.js & index.html remove Reveal PIN and bump cache buster', async () => {
      const v2StaffSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-v2', 'js', 'v2-staff.js'), 'utf8');
      const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-v2', 'index.html'), 'utf8');
      assert(!/function revealStaffPin|v2StaffBtnRevealPin|Reveal PIN/.test(v2StaffSrc));
      assert(/v2-staff\.js\?v=2\.5\.0/.test(indexHtml));
    });

    // Launch real HTTP server instance from server.js
    const srvMod = require('../server');
    serverInstance = srvMod.server;
    await new Promise((resolve) => {
      if (serverInstance.listening) return resolve();
      serverInstance.listen(0, '127.0.0.1', resolve);
    });
    const port = serverInstance.address().port;

    let adminCookies = {};
    let adminBearer = '';
    let staffCookies = {};
    let staffBearer = '';

    await test('HTTP: Strict Content-Type (415) and Default-Deny unknown action (403)', async () => {
      const badCt = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'getAdminCaptcha' })
      });
      assert.strictEqual(badCt.status, 415);

      const unknownAct = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json' },
        body: { action: 'nonExistentEvilAction' }
      });
      assert.strictEqual(unknownAct.status, 403);
    });

    await test('HTTP: Fail-closed ALLOWED_ORIGINS CORS policy rejects missing, wildcard, and lookalike origins', async () => {
      delete process.env.ALLOWED_ORIGINS;
      const optUnset = await requestRaw(port, 'OPTIONS', '/api', {
        headers: { Origin: 'https://evil-railway.app' }
      });
      assert.strictEqual(optUnset.status, 403);
      assert.strictEqual(optUnset.headers['access-control-allow-origin'], undefined);

      process.env.ALLOWED_ORIGINS = '*';
      const optWildcard = await requestRaw(port, 'OPTIONS', '/api', {
        headers: { Origin: 'https://anything.example' }
      });
      assert.strictEqual(optWildcard.status, 403);

      process.env.ALLOWED_ORIGINS = 'https://admin.cwp.in, https://staff.cwp.in';
      const optSub = await requestRaw(port, 'OPTIONS', '/api', {
        headers: { Origin: 'https://admin.cwp.in.evil.com' }
      });
      assert.strictEqual(optSub.status, 403);
      assert.strictEqual(optSub.headers['access-control-allow-origin'], undefined);

      const optGood = await requestRaw(port, 'OPTIONS', '/api', {
        headers: { Origin: 'https://admin.cwp.in' }
      });
      assert.strictEqual(optGood.status, 204);
      assert.strictEqual(optGood.headers['access-control-allow-origin'], 'https://admin.cwp.in');
      assert.strictEqual(optGood.headers['access-control-allow-credentials'], 'true');
      delete process.env.ALLOWED_ORIGINS;
    });

    await test('HTTP: Admin login sets HttpOnly session + CSRF cookies; Staff login sets cwp_stf_sess + cwp_stf_csrf + Bearer', async () => {
      const admRes = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json' },
        body: { action: 'verifyAdminPassword', username: 'admin', password: process.env.ADMIN_PASSWORD }
      });
      assert.strictEqual(admRes.status, 200);
      assert.strictEqual(admRes.json.success, true);
      adminBearer = admRes.json.token;
      adminCookies = extractCookiesMap(admRes.setCookies);
      assert(adminCookies.cwp_adm_sess && adminCookies.cwp_csrf);
      assertHeaderHasAttr(admRes.setCookies, 'cwp_adm_sess', /HttpOnly/i);

      const stfRes = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json' },
        body: { action: 'verifyStaffPin', staffId: 'STF01', pin: '112233', deviceId: 'dev-ph1a-1' }
      });
      assert.strictEqual(stfRes.status, 200);
      assert.strictEqual(stfRes.json.success, true);
      assert(stfRes.json.token && stfRes.json.csrfToken);
      staffBearer = stfRes.json.token;
      staffCookies = extractCookiesMap(stfRes.setCookies);
      assert(staffCookies.cwp_stf_sess && staffCookies.cwp_stf_csrf);
      assertHeaderHasAttr(stfRes.setCookies, 'cwp_stf_sess', /HttpOnly/i);
    });

    await test('HTTP: Bearer-over-Cookie precedence & Actor/CSRF Isolation', async () => {
      // 1. Staff Bearer + Admin cookie on Staff mutation succeeds WITHOUT CSRF (cached staff-portal.js safe)
      const staffWithAdminCookie = await requestRaw(port, 'POST', '/api', {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${staffBearer}`,
          'Cookie': serializeCookieHeader({ cwp_adm_sess: adminCookies.cwp_adm_sess, cwp_csrf: adminCookies.cwp_csrf })
        },
        body: { action: 'recordStaffHeartbeat', latitude: 28.5, longitude: 77.2 }
      });
      assert.strictEqual(staffWithAdminCookie.status, 200);

      // 2. Staff Bearer + Admin cookie MUST NOT grant Admin privilege on Admin action
      const escAttempt = await requestRaw(port, 'POST', '/api', {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${staffBearer}`,
          'Cookie': serializeCookieHeader({ cwp_adm_sess: adminCookies.cwp_adm_sess, cwp_csrf: adminCookies.cwp_csrf })
        },
        body: { action: 'getAllCustomers' }
      });
      assert.strictEqual(escAttempt.status, 403);

      // 3. Invalid Bearer + valid Admin cookie MUST fail 401 (no cookie fallback!)
      const badBearer = await requestRaw(port, 'POST', '/api', {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer bad_invalid_token_xyz',
          'Cookie': serializeCookieHeader({ cwp_adm_sess: adminCookies.cwp_adm_sess, cwp_csrf: adminCookies.cwp_csrf })
        },
        body: { action: 'getAllCustomers' }
      });
      assert.strictEqual(badBearer.status, 401);

      // 4. Staff cookie mutation WITHOUT X-CSRF-Token -> 403; WITH cross-paired Admin CSRF -> 403; WITH cwp_stf_csrf -> 200
      const noCsrf = await requestRaw(port, 'POST', '/api', {
        headers: {
          'Content-Type': 'application/json',
          'Cookie': serializeCookieHeader({ cwp_stf_sess: staffCookies.cwp_stf_sess, cwp_stf_csrf: staffCookies.cwp_stf_csrf })
        },
        body: { action: 'recordStaffHeartbeat', latitude: 28.5, longitude: 77.2 }
      });
      assert.strictEqual(noCsrf.status, 403);

      const crossCsrf = await requestRaw(port, 'POST', '/api', {
        headers: {
          'Content-Type': 'application/json',
          'Cookie': serializeCookieHeader({
            cwp_adm_sess: adminCookies.cwp_adm_sess,
            cwp_csrf: adminCookies.cwp_csrf,
            cwp_stf_sess: staffCookies.cwp_stf_sess,
            cwp_stf_csrf: staffCookies.cwp_stf_csrf
          }),
          'X-CSRF-Token': adminCookies.cwp_csrf
        },
        body: { action: 'recordStaffHeartbeat', latitude: 28.5, longitude: 77.2 }
      });
      assert.strictEqual(crossCsrf.status, 403);

      const validStfCookieMut = await requestRaw(port, 'POST', '/api', {
        headers: {
          'Content-Type': 'application/json',
          'Cookie': serializeCookieHeader({ cwp_stf_sess: staffCookies.cwp_stf_sess, cwp_stf_csrf: staffCookies.cwp_stf_csrf }),
          'X-CSRF-Token': staffCookies.cwp_stf_csrf
        },
        body: { action: 'recordStaffHeartbeat', latitude: 28.5, longitude: 77.2 }
      });
      assert.strictEqual(validStfCookieMut.status, 200);
    });

    await test('HTTP: Admin SSE blocks query ?token= (401); Staff SSE allows cookie & ?token= and blocks cross-staff', async () => {
      const admQuerySse = await requestRaw(port, 'GET', `/api/admin-realtime-stream?token=${encodeURIComponent(adminBearer)}`);
      assert.strictEqual(admQuerySse.status, 401);

      const stfCrossSse = await requestRaw(port, 'GET', `/api/staff-ping-stream?token=${encodeURIComponent(staffBearer)}&staffId=STF02`);
      assert.strictEqual(stfCrossSse.status, 403);
    });

    await test('HTTP: GET /api/customers, /api/leads, /api/admin/job-applications, /api/indic & getMapsConfig gated strictly', async () => {
      assert.strictEqual((await requestRaw(port, 'GET', '/api/customers')).status, 401);
      assert.strictEqual((await requestRaw(port, 'GET', '/api/customers', {
        headers: { Authorization: `Bearer ${staffBearer}` }
      })).status, 403);
      assert.strictEqual((await requestRaw(port, 'GET', '/api/customers', {
        headers: { Authorization: `Bearer ${adminBearer}` }
      })).status, 200);

      assert.strictEqual((await requestRaw(port, 'GET', '/api/leads')).status, 401);
      assert.strictEqual((await requestRaw(port, 'GET', '/api/admin/job-applications')).status, 401);

      assert.strictEqual((await requestRaw(port, 'POST', '/api/indic/transliterate', {
        headers: { 'Content-Type': 'application/json' },
        body: { text: 'hello' }
      })).status, 401);

      assert.strictEqual((await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffBearer}` },
        body: { action: 'getMapsConfig' }
      })).status, 403);
    });

    await test('HTTP: Plaintext PIN reveal disabled (410) & zero default/plaintext PINs in roster or reset', async () => {
      const rev = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
        body: { action: 'revealStaffPin', staffId: 'STF01' }
      });
      assert.strictEqual(rev.status, 410);

      const admList = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
        body: { action: 'getStaffList' }
      });
      assert.strictEqual(admList.status, 200);
      const stf01 = admList.json.staffList.find(s => s.id === 'STF01');
      assert(stf01);
      assert.strictEqual(stf01.pin, undefined);
      assert.strictEqual(stf01.displayPin, undefined);
      assert.strictEqual(stf01.hasPin, true);
      assert.strictEqual(stf01.aadharNumber, undefined);
      assert.strictEqual(stf01.aadharMasked, 'XXXXXXXX9012');

      const pubList = await requestRaw(port, 'GET', '/api/staff');
      assert.strictEqual(pubList.status, 200);
      assert(Array.isArray(pubList.json));
      assert.strictEqual(pubList.json[0].phone, undefined);
      assert.strictEqual(pubList.json[0].pin, undefined);

      const resetRes = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
        body: { action: 'resetStaffPin', staffId: 'STF02', newPin: '778899' }
      });
      assert.strictEqual(resetRes.status, 200);
      assert.strictEqual(resetRes.json.pin, undefined);
    });

    await test('HTTP: Staff deactivation & logoutStaff immediately revoke session and clear Staff cookies', async () => {
      // Logout revokes token + clears cookies
      const outRes = await requestRaw(port, 'POST', '/api', {
        headers: {
          'Content-Type': 'application/json',
          'Cookie': serializeCookieHeader({ cwp_stf_sess: staffCookies.cwp_stf_sess, cwp_stf_csrf: staffCookies.cwp_stf_csrf }),
          'X-CSRF-Token': staffCookies.cwp_stf_csrf
        },
        body: { action: 'logoutStaff' }
      });
      assert.strictEqual(outRes.status, 200);
      assertHeaderHasAttr(outRes.setCookies, 'cwp_stf_sess', /Max-Age=0/i);

      // Revoked Bearer fails 401
      const afterOut = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffBearer}` },
        body: { action: 'getStaffData' }
      });
      assert.strictEqual(afterOut.status, 401);

      // Re-login then deactivate STF01
      const reLogin = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json' },
        body: { action: 'verifyStaffPin', staffId: 'STF01', pin: '112233', deviceId: 'dev-ph1a-2' }
      });
      assert.strictEqual(reLogin.status, 200);
      const tok2 = reLogin.json.token;

      const deact = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
        body: { action: 'toggleStaffActive', staffId: 'STF01', active: false }
      });
      assert.strictEqual(deact.status, 200);

      const postDeact = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok2}` },
        body: { action: 'getStaffData' }
      });
      assert(postDeact.status === 401 || postDeact.status === 403);
    });

    await test('HTTP: Uploads reject HTML/polyglot & oversized payloads; /uploads/* gated & blocks KYC', async () => {
      const badJobPhoto = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
        body: {
          action: 'recordDailyCleanWithPhoto',
          staffId: 'STF02',
          vehicleId: 'VEH1',
          photoData: { base64: FAKE_HTML_AS_JPEG, mimeType: 'image/jpeg' }
        }
      });
      assert.strictEqual(badJobPhoto.status, 400);

      // KYC fails closed (503) when Cloudinary not configured (no /uploads fallback)
      const noCloudKyc = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
        body: {
          action: 'saveStaffMember',
          staffData: { id: 'STF02', name: 'Suresh Helper', phone: '9876543211' },
          aadharFrontObj: { base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' }
        }
      });
      assert.strictEqual(noCloudKyc.status, 503);

      // Unauthenticated /uploads/* rejected; KYC path blocked even with Admin auth
      assert.strictEqual((await requestRaw(port, 'GET', '/uploads/sample.jpg')).status, 401);
      assert.strictEqual((await requestRaw(port, 'GET', '/uploads/aadhar_secret.jpg', {
        headers: { Authorization: `Bearer ${adminBearer}` }
      })).status, 403);
    });

    await test('Mocked Cloudinary Private KYC upload & Admin-only backend byte streaming', async () => {
      const cloudinary = require('cloudinary').v2;
      const origUpload = cloudinary.uploader.upload;
      const origDestroy = cloudinary.uploader.destroy;
      const origPrivUrl = cloudinary.utils.private_download_url;
      const origFetch = global.fetch;

      let uploadedType = '';
      cloudinary.uploader.upload = async (_uri, opts) => {
        uploadedType = opts.type;
        return { public_id: opts.public_id, resource_type: opts.resource_type, format: 'png', bytes: 33 };
      };
      cloudinary.uploader.destroy = async () => ({ result: 'ok' });
      cloudinary.utils.private_download_url = (pubId) => `https://api.cloudinary.com/v1_1/mock/image/download?public_id=${encodeURIComponent(pubId)}`;
      global.fetch = async () => ({
        ok: true,
        headers: { get: () => 'image/png' },
        arrayBuffer: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      });

      process.env.CLOUDINARY_CLOUD_NAME = 'mockcloud';
      process.env.CLOUDINARY_API_KEY = 'mockkey';
      process.env.CLOUDINARY_API_SECRET = 'mocksecret';

      try {
        // Upload via saveStaffMember
        const upRes = await requestRaw(port, 'POST', '/api', {
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
          body: {
            action: 'saveStaffMember',
            staffData: { id: 'STF02', name: 'Suresh Helper', phone: '9876543211' },
            aadharFrontObj: { base64: VALID_PNG_BASE64, mimeType: 'image/png' }
          }
        });
        assert.strictEqual(upRes.status, 200);
        assert.strictEqual(uploadedType, 'authenticated');
        assert.strictEqual(upRes.json.staff.kycFiles.aadhaarFront.uploaded, true);
        assert.strictEqual(upRes.json.staff.kycFiles.aadhaarFront.publicId, undefined);

        // Staff Bearer blocked from Admin KYC route (403)
        const stf2Res = await requestRaw(port, 'POST', '/api', {
          headers: { 'Content-Type': 'application/json' },
          body: { action: 'verifyStaffPin', staffId: 'STF02', pin: '778899', deviceId: 'dev-ph1a-3' }
        });
        assert.strictEqual(stf2Res.status, 200);
        assert.strictEqual((await requestRaw(port, 'GET', '/api/admin/staff-kyc/STF02/aadhaarFront', {
          headers: { Authorization: `Bearer ${stf2Res.json.token}` }
        })).status, 403);

        // Admin streams private KYC bytes cleanly with nosniff + no-store + no-referrer
        const streamRes = await requestRaw(port, 'GET', '/api/admin/staff-kyc/STF02/aadhaarFront', {
          headers: { Authorization: `Bearer ${adminBearer}` }
        });
        assert.strictEqual(streamRes.status, 200);
        assert.strictEqual(streamRes.headers['cache-control'], 'no-store, private');
        assert.strictEqual(streamRes.headers['x-content-type-options'], 'nosniff');
        assert.strictEqual(streamRes.headers['referrer-policy'], 'no-referrer');
        assert.strictEqual(streamRes.buffer.slice(0, 4).toString('hex'), '89504e47');
      } finally {
        delete process.env.CLOUDINARY_CLOUD_NAME;
        delete process.env.CLOUDINARY_API_KEY;
        delete process.env.CLOUDINARY_API_SECRET;
        cloudinary.uploader.upload = origUpload;
        cloudinary.uploader.destroy = origDestroy;
        cloudinary.utils.private_download_url = origPrivUrl;
        global.fetch = origFetch;
      }
    });

    await test('Remediation 1: offlineSyncService completes valid in_progress jobId and rejects invalid state/ownership', async () => {
      const repos = require('../db/repositories/index');
      const offlineSyncService = require('../services/offlineSyncService');
      const origFindStaff = repos.staff.findByStaffCode;
      const origFindJob = repos.serviceJobs.findById;
      const origCompleteJob = repos.serviceJobs.completeJob;
      try {
        repos.staff.findByStaffCode = async () => ({
          id: 'stf-uuid-2',
          staff_code: 'STF02',
          is_active: true,
          status: 'Active',
          can_dcc: false,
          can_car_wash: true
        });
        repos.serviceJobs.findById = async (id) => {
          if (id === 'job-ok') return { id: 'job-ok', assigned_staff_id: 'stf-uuid-2', service_category: 'car_wash', status: 'in_progress' };
          if (id === 'job-assigned') return { id: 'job-assigned', assigned_staff_id: 'stf-uuid-2', service_category: 'car_wash', status: 'assigned' };
          if (id === 'job-other') return { id: 'job-other', assigned_staff_id: 'stf-uuid-other', service_category: 'car_wash', status: 'in_progress' };
          return null;
        };
        repos.serviceJobs.completeJob = async (id, opts) => ({
          id,
          status: 'completed',
          after_photos: opts.afterPhotos,
          notes: opts.notes
        });

        const okRes = await offlineSyncService.processCompletionBatch({
          staffCodeOrId: 'STF02',
          completions: [{ jobId: 'job-ok', clientMutationId: 'mut-ok-1', photoUrl: 'https://cdn.example/p.jpg', notes: 'Done' }]
        });
        assert.strictEqual(okRes.syncedCount, 1);
        assert.strictEqual(okRes.results[0].status, 'synced');
        assert.strictEqual(okRes.results[0].job.status, 'completed');
        assert.strictEqual(okRes.results[0].logId, 'job-ok');

        const badStateRes = await offlineSyncService.processCompletionBatch({
          staffCodeOrId: 'STF02',
          completions: [{ jobId: 'job-assigned', clientMutationId: 'mut-bad-state' }]
        });
        assert.strictEqual(badStateRes.results[0].status, 'error');
        assert(/in_progress/i.test(badStateRes.results[0].error));

        const badOwnerRes = await offlineSyncService.processCompletionBatch({
          staffCodeOrId: 'STF02',
          completions: [{ jobId: 'job-other', clientMutationId: 'mut-bad-owner' }]
        });
        assert.strictEqual(badOwnerRes.results[0].status, 'error');
        assert(/not assigned/i.test(badOwnerRes.results[0].error));
      } finally {
        repos.staff.findByStaffCode = origFindStaff;
        repos.serviceJobs.findById = origFindJob;
        repos.serviceJobs.completeJob = origCompleteJob;
      }
    });

    await test('Remediation 2: HTTP Staff recordPayment allowed (pending_verification); Staff finance admin blocked (403)', async () => {
      const paymentService = require('../services/paymentService');
      const origRecordPayment = paymentService.recordPayment;
      let capturedOpts = null;
      paymentService.recordPayment = async (_payload, _actor, opts) => {
        capturedOpts = opts;
        return { success: true, payment: { id: 'pay-1', verification_status: 'pending_verification' } };
      };
      try {
        const stfLogin = await requestRaw(port, 'POST', '/api', {
          headers: { 'Content-Type': 'application/json' },
          body: { action: 'verifyStaffPin', staffId: 'STF02', pin: '778899', deviceId: 'dev-ph1a-3' }
        });
        assert.strictEqual(stfLogin.status, 200);
        const stfTok = stfLogin.json.token;

        const recRes = await requestRaw(port, 'POST', '/api', {
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stfTok}` },
          body: { action: 'recordPayment', amount: 500, paymentMode: 'cash' }
        });
        assert.strictEqual(recRes.status, 200);
        assert.strictEqual(recRes.json.success, true);
        assert.strictEqual(capturedOpts.isStaffCollection, true);

        for (const forbiddenAct of ['allocatePayment', 'verifyStaffPayment', 'reversePaymentAllocation', 'correctOrReversePayment', 'saveBusinessUnit', 'saveReceivingAccount']) {
          const r = await requestRaw(port, 'POST', '/api', {
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stfTok}` },
            body: { action: forbiddenAct }
          });
          assert.strictEqual(r.status, 403, `Staff must be forbidden from ${forbiddenAct}`);
        }
      } finally {
        paymentService.recordPayment = origRecordPayment;
      }
    });

    await test('Remediation 3 & 11A/B: Legacy REST routes centralized, cookie-only /api/staff-data, invalid Bearer no-fallback, homepage CSRF', async () => {
      const stfLogin = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json' },
        body: { action: 'verifyStaffPin', staffId: 'STF02', pin: '778899', deviceId: 'dev-ph1a-3' }
      });
      assert.strictEqual(stfLogin.status, 200);
      const stfCookies2 = extractCookiesMap(stfLogin.setCookies);

      // Cookie-only Staff GET /api/staff-data succeeds for self & blocks cross-staff
      const selfData = await requestRaw(port, 'GET', '/api/staff-data?staffId=STF02', {
        headers: { Cookie: serializeCookieHeader({ cwp_stf_sess: stfCookies2.cwp_stf_sess }) }
      });
      assert.strictEqual(selfData.status, 200);

      const crossData = await requestRaw(port, 'GET', '/api/staff-data?staffId=STF01', {
        headers: { Cookie: serializeCookieHeader({ cwp_stf_sess: stfCookies2.cwp_stf_sess }) }
      });
      assert.strictEqual(crossData.status, 403);

      // Admin preview via POST /api getStaffData & GET /api/staff-sequence with Admin cookie
      const admPreview = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Cookie: serializeCookieHeader({ cwp_adm_sess: adminCookies.cwp_adm_sess }) },
        body: { action: 'getStaffData', staffId: 'STF02' }
      });
      assert.strictEqual(admPreview.status, 200);

      const admSeq = await requestRaw(port, 'GET', '/api/staff-sequence?staffId=STF02', {
        headers: { Cookie: serializeCookieHeader({ cwp_adm_sess: adminCookies.cwp_adm_sess }) }
      });
      assert.strictEqual(admSeq.status, 200);

      // Invalid & lowercase/malformed Bearer MUST fail closed (401) with zero cookie fallback
      for (const badAuth of ['Bearer invalid_tok_123', 'bearer invalid_tok_123', 'Bearer ']) {
        assert.strictEqual((await requestRaw(port, 'GET', '/api/staff-data?staffId=STF02', {
          headers: { Authorization: badAuth, Cookie: serializeCookieHeader({ cwp_stf_sess: stfCookies2.cwp_stf_sess }) }
        })).status, 401);
        assert.strictEqual((await requestRaw(port, 'GET', '/api/staff-sequence?staffId=STF02', {
          headers: { Authorization: badAuth, Cookie: serializeCookieHeader({ cwp_adm_sess: adminCookies.cwp_adm_sess }) }
        })).status, 401);
        assert.strictEqual((await requestRaw(port, 'POST', '/api/admin/homepage-config', {
          headers: { 'Content-Type': 'application/json', Authorization: badAuth, Cookie: serializeCookieHeader({ cwp_adm_sess: adminCookies.cwp_adm_sess, cwp_csrf: adminCookies.cwp_csrf }), 'X-CSRF-Token': adminCookies.cwp_csrf },
          body: {}
        })).status, 401);
      }

      // Optional-admin /api/staff & getStaffList: anonymous 200 redacted, invalid Bearer 401
      assert.strictEqual((await requestRaw(port, 'GET', '/api/staff')).status, 200);
      assert.strictEqual((await requestRaw(port, 'GET', '/api/staff', { headers: { Authorization: 'Bearer bad_tok' } })).status, 401);
      assert.strictEqual((await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer bad_tok' },
        body: { action: 'getStaffList' }
      })).status, 401);

      // Homepage config: 415 non-JSON, 403 missing/bad CSRF, 403 Staff Bearer
      assert.strictEqual((await requestRaw(port, 'POST', '/api/admin/homepage-config', {
        headers: { 'Content-Type': 'text/plain', Cookie: serializeCookieHeader({ cwp_adm_sess: adminCookies.cwp_adm_sess }) },
        body: '{}'
      })).status, 415);
      assert.strictEqual((await requestRaw(port, 'POST', '/api/admin/homepage-config', {
        headers: { 'Content-Type': 'application/json', Cookie: serializeCookieHeader({ cwp_adm_sess: adminCookies.cwp_adm_sess, cwp_csrf: adminCookies.cwp_csrf }) },
        body: {}
      })).status, 403);
      assert.strictEqual((await requestRaw(port, 'POST', '/api/admin/homepage-config', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stfLogin.json.token}` },
        body: {}
      })).status, 403);
    });

    await test('Remediation 4: adminService.saveStaffMember revokes Neon DB sessions on PIN/phone change (not on name-only edit)', async () => {
      const db = require('../db/index');
      const repos = require('../db/repositories/index');
      const adminService = require('../services/adminService');
      const origTx = db.withTransaction;
      const origFindId = repos.staff.findById;
      const origFindCode = repos.staff.findByStaffCode;
      const origFindPhone = repos.staff.findByPhone;
      const origUpd = repos.staff.updateStaff;
      const origSetPin = repos.staffAuth.setPin;
      const origRevokeAll = repos.authSessions.revokeAllForStaff;
      const origLog = repos.auditLogs.logChange;

      const revocations = [];
      const existing = { id: '11111111-1111-4111-8111-111111111111', staff_code: 'STF09', name: 'Raju', phone: '9876500001', status: 'Active', is_active: true };
      try {
        db.withTransaction = async (fn) => fn({});
        repos.staff.findById = async () => existing;
        repos.staff.findByStaffCode = async () => existing;
        repos.staff.findByPhone = async () => null;
        repos.staff.updateStaff = async (_id, data) => ({ ...existing, ...data });
        repos.staffAuth.setPin = async () => ({});
        repos.authSessions.revokeAllForStaff = async (id, reason) => { revocations.push({ id, reason }); return 1; };
        repos.auditLogs.logChange = async () => {};

        // 1. Name-only update: must NOT revoke sessions
        const nameRes = await adminService.saveStaffMember({ id: existing.id, name: 'Raju Updated', phone: '9876500001' }, 'admin1');
        assert.strictEqual(nameRes.sessionsRevoked, false);
        assert.strictEqual(revocations.length, 0);

        // 2. PIN update: MUST revoke DB sessions
        const pinRes = await adminService.saveStaffMember({ id: existing.id, name: 'Raju Updated', phone: '9876500001', pin: '654321' }, 'admin1');
        assert.strictEqual(pinRes.sessionsRevoked, true);
        assert.strictEqual(revocations.length, 1);
        assert(/pin_updated/i.test(revocations[0].reason));

        // 3. Phone update: MUST revoke DB sessions
        const phoneRes = await adminService.saveStaffMember({ id: existing.id, name: 'Raju Updated', phone: '9876500002' }, 'admin1');
        assert.strictEqual(phoneRes.sessionsRevoked, true);
        assert.strictEqual(revocations.length, 2);
        assert(/phone_updated/i.test(revocations[1].reason));
      } finally {
        db.withTransaction = origTx;
        repos.staff.findById = origFindId;
        repos.staff.findByStaffCode = origFindCode;
        repos.staff.findByPhone = origFindPhone;
        repos.staff.updateStaff = origUpd;
        repos.staffAuth.setPin = origSetPin;
        repos.authSessions.revokeAllForStaff = origRevokeAll;
        repos.auditLogs.logChange = origLog;
      }
    });

    await test('Remediation 5, 6, 7 & 11E: DL masking, Staff 30d TTL consistency, endTempRouteAssignment args, staffPortalService PII masking', async () => {
      const authService = require('../services/authService');
      const staffPortalService = require('../services/staffPortalService');
      const repos = require('../db/repositories/index');
      const db = require('../db/index');

      // DL masking for both drivingLicenseNumber and driving_license_number
      const m1 = mediaSecurityService.buildMaskedKycSummary({ drivingLicenseNumber: 'UP1620200012345' });
      const m2 = mediaSecurityService.buildMaskedKycSummary({ driving_license_number: 'DL0420110098765' });
      assert.strictEqual(m1.drivingLicenseMasked, 'XXXXXXXXXXX2345');
      assert.strictEqual(m2.drivingLicenseMasked, 'XXXXXXXXXXX8765');

      const admList = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
        body: { action: 'getStaffList' }
      });
      const stf01 = admList.json.staffList.find(s => s.id === 'STF01');
      assert.strictEqual(stf01.drivingLicenseMasked, 'XXXXXXXXXXX2345');
      assert.strictEqual(stf01.drivingLicenseNumber, undefined);

      // TTL consistency: 30d everywhere
      assert.strictEqual(securityPolicyService.STAFF_SESSION_TTL_SECONDS, 30 * 24 * 60 * 60);
      assert.strictEqual(securityPolicyService.STAFF_SESSION_TTL_SECONDS * 1000, authService.STAFF_SESSION_TTL_MS);
      const stfLogin = await requestRaw(port, 'POST', '/api', {
        headers: { 'Content-Type': 'application/json' },
        body: { action: 'verifyStaffPin', staffId: 'STF02', pin: '778899', deviceId: 'dev-ph1a-3' }
      });
      assertHeaderHasAttr(stfLogin.setCookies, 'cwp_stf_sess', /Max-Age=2592000/i);
      assertHeaderHasAttr(stfLogin.setCookies, 'cwp_stf_csrf', /Max-Age=2592000/i);

      // endTempRouteAssignment passes { routeId } object
      const origDbCfg = db.isConfigured;
      const origFindCovers = repos.routes.findActiveTempAssignments;
      const origEndCover = repos.routes.endTempAssignment;
      const origFindRoute = repos.routes.findById;
      let capturedArg = null;
      try {
        db.isConfigured = () => true;
        repos.routes.findActiveTempAssignments = async (arg) => { capturedArg = arg; return [{ id: 'cov-1' }]; };
        repos.routes.endTempAssignment = async (id) => ({ id, route_id: 'route-1' });
        repos.routes.findById = async () => null;
        const endRes = await requestRaw(port, 'POST', '/api', {
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
          body: { action: 'endTempRouteAssignment', routeId: 'route-1' }
        });
        assert.strictEqual(endRes.status, 200);
        assert.deepStrictEqual(capturedArg, { routeId: 'route-1' });
      } finally {
        db.isConfigured = origDbCfg;
        repos.routes.findActiveTempAssignments = origFindCovers;
        repos.routes.endTempAssignment = origEndCover;
        repos.routes.findById = origFindRoute;
      }

      // staffPortalService masks any Aadhaar/PAN/DL present on staff row
      const origFindCode = repos.staff.findByStaffCode;
      const origDbQuery = db.query;
      const origFindDispatched = repos.serviceJobs.findDispatchedForStaff;
      try {
        repos.staff.findByStaffCode = async () => ({
          id: 'stf-uuid-1', staff_code: 'STF01', name: 'Ramesh', phone: '9876543210',
          is_active: true, status: 'Active', can_dcc: true,
          aadhar_number: '123456789012', pan_number: 'ABCDE1234F', driving_license_number: 'UP1620200012345'
        });
        db.query = async () => ({ rows: [] });
        repos.serviceJobs.findDispatchedForStaff = async () => [];
        const sData = await staffPortalService.getStaffData('STF01');
        assert.strictEqual(sData.aadharNumber, 'XXXXXXXX9012');
        assert.strictEqual(sData.panNumber, 'XXXXXX234F');
        assert.strictEqual(sData.drivingLicenseNumber, 'XXXXXXXXXXX2345');
      } finally {
        repos.staff.findByStaffCode = origFindCode;
        db.query = origDbQuery;
        repos.serviceJobs.findDispatchedForStaff = origFindDispatched;
      }
    });

    await test('Issue 11D: KYC replacement cleanup, failed upload & failed DB orphan cleanup, and metadata preservation', async () => {
      const cloudinary = require('cloudinary').v2;
      const origUpload = cloudinary.uploader.upload;
      const origDestroy = cloudinary.uploader.destroy;
      const destroyed = [];
      let uploadCount = 0;

      process.env.CLOUDINARY_CLOUD_NAME = 'mockcloud';
      process.env.CLOUDINARY_API_KEY = 'mockkey';
      process.env.CLOUDINARY_API_SECRET = 'mocksecret';
      cloudinary.uploader.destroy = async (pubId) => { destroyed.push(pubId); return { result: 'ok' }; };

      try {
        // 1. Upload initial PAN card alongside existing aadhaarFront on STF02
        cloudinary.uploader.upload = async (_uri, opts) => {
          uploadCount++;
          return { public_id: opts.public_id, resource_type: opts.resource_type, format: 'png', bytes: 33 };
        };
        const initPan = await requestRaw(port, 'POST', '/api', {
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
          body: {
            action: 'saveStaffMember',
            staffData: { id: 'STF02', name: 'Suresh Helper', phone: '9876543211' },
            panCardObj: { base64: VALID_PNG_BASE64, mimeType: 'image/png' }
          }
        });
        assert.strictEqual(initPan.status, 200);
        assert.strictEqual(initPan.json.staff.kycFiles.aadhaarFront.uploaded, true);
        assert.strictEqual(initPan.json.staff.kycFiles.panCard.uploaded, true);

        // 2. Replace PAN card -> old PAN asset destroyed, aadhaarFront preserved
        destroyed.length = 0;
        const repPan = await requestRaw(port, 'POST', '/api', {
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
          body: {
            action: 'saveStaffMember',
            staffData: { id: 'STF02', name: 'Suresh Helper', phone: '9876543211' },
            panCardObj: { base64: VALID_PNG_BASE64, mimeType: 'image/png' }
          }
        });
        assert.strictEqual(repPan.status, 200);
        assert.strictEqual(destroyed.length, 1);
        assert(/panCard/.test(destroyed[0]));
        assert.strictEqual(repPan.json.staff.kycFiles.aadhaarFront.uploaded, true);

        // 3. Failed second upload -> first newly uploaded orphan destroyed
        destroyed.length = 0;
        uploadCount = 0;
        cloudinary.uploader.upload = async (_uri, opts) => {
          uploadCount++;
          if (uploadCount === 2) throw new Error('Cloudinary simulated failure');
          return { public_id: opts.public_id, resource_type: opts.resource_type, format: 'png', bytes: 33 };
        };
        const failUp = await requestRaw(port, 'POST', '/api', {
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
          body: {
            action: 'saveStaffMember',
            staffData: { id: 'STF02', name: 'Suresh Helper', phone: '9876543211' },
            aadharFrontObj: { base64: VALID_PNG_BASE64, mimeType: 'image/png' },
            aadharBackObj: { base64: VALID_PNG_BASE64, mimeType: 'image/png' }
          }
        });
        assert.strictEqual(failUp.status, 502);
        assert.strictEqual(destroyed.length, 1);

        // 4. Failed DB save (Neon mode) -> newly uploaded orphan destroyed
        destroyed.length = 0;
        cloudinary.uploader.upload = async (_uri, opts) => ({
          public_id: opts.public_id, resource_type: opts.resource_type, format: 'png', bytes: 33
        });
        const db = require('../db/index');
        const adminService = require('../services/adminService');
        const origEnv = process.env.NODE_ENV;
        const origForceNeon = process.env.FORCE_NEON_IN_TEST;
        const origDbCfg = db.isConfigured;
        const origSaveStaff = adminService.saveStaffMember;
        process.env.FORCE_NEON_IN_TEST = '1';
        db.isConfigured = () => true;
        adminService.saveStaffMember = async () => ({ success: false, statusCode: 500, error: 'Simulated DB failure' });
        try {
          const failDb = await requestRaw(port, 'POST', '/api', {
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBearer}` },
            body: {
              action: 'saveStaffMember',
              staffData: { id: 'STF02', name: 'Suresh Helper', phone: '9876543211' },
              drivingLicenseObj: { base64: VALID_PNG_BASE64, mimeType: 'image/png' }
            }
          });
          assert.strictEqual(failDb.status, 500);
          assert.strictEqual(destroyed.length, 1);
          assert(/drivingLicense/.test(destroyed[0]));
        } finally {
          process.env.NODE_ENV = origEnv;
          if (origForceNeon === undefined) delete process.env.FORCE_NEON_IN_TEST;
          else process.env.FORCE_NEON_IN_TEST = origForceNeon;
          db.isConfigured = origDbCfg;
          adminService.saveStaffMember = origSaveStaff;
        }
      } finally {
        delete process.env.CLOUDINARY_CLOUD_NAME;
        delete process.env.CLOUDINARY_API_KEY;
        delete process.env.CLOUDINARY_API_SECRET;
        cloudinary.uploader.upload = origUpload;
        cloudinary.uploader.destroy = origDestroy;
      }
    });
  } finally {
    if (serverInstance && serverInstance.listening) {
      await new Promise(resolve => serverInstance.close(resolve));
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  const failed = results.filter(r => !r.passed);
  console.log(`\nPhase 1A Security Suite Summary: ${results.length - failed.length} passed, ${failed.length} failed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
  process.exit(0);
}

runTests().catch(err => {
  console.error('Fatal suite error:', err);
  process.exit(1);
});
