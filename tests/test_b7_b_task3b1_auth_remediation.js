'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const authService = require('../services/authService');
const { handleWorkforceRoute } = require('../routes/v1/workforceRouter');

function createMockReq(bodyObj) {
  const req = new EventEmitter();
  req.method = 'POST';
  req.headers = { 'content-type': 'application/json' };
  req.body = bodyObj;
  return req;
}

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    setHeader(k, v) { this.headers[k] = v; },
    getHeader(k) { return this.headers[k]; },
    writeHead(status, headers) {
      this.statusCode = status;
      Object.assign(this.headers, headers || {});
    },
    end(chunk) {
      this.writableEnded = true;
      try { this.body = JSON.parse(chunk); } catch (_) { this.body = chunk; }
    }
  };
  return res;
}

function makeAuthContext(role = 'superadmin', username = 'test_superadmin') {
  return {
    actorType: 'admin',
    actor: { id: 'admin-1', username, role, isSuperadmin: role === 'superadmin' }
  };
}

async function runTests() {
  console.log('--- Task 3B.1 Auth Remediation Unit & Contract Tests ---');

  // 1. Seeded Admin Password Hash Compatibility
  const seedSrc = fs.readFileSync(path.resolve(__dirname, '../scripts/seed_dev_db.js'), 'utf8');
  assert(!seedSrc.includes('scryptSync(pw, salt, 64)'), 'seed_dev_db.js must not use 64-byte scrypt keylen');
  assert(seedSrc.includes('scryptSync(pw.toString().trim(), salt, 32, { N: 16384, r: 8, p: 1 })'), 'seed_dev_db.js must match authService 32-byte scrypt parameters');

  const salt = 'cwp_test_salt_2026';
  const derived = crypto.scryptSync('TestAdmin@2026!', salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  const seededHash = `scrypt:${salt}:${derived}`;
  assert.strictEqual(authService.verifyPasswordScrypt('TestAdmin@2026!', seededHash), true, 'verifyPasswordScrypt must accept seeded hash');
  assert.strictEqual(authService.verifyPasswordScrypt('WrongPassword!', seededHash), false, 'verifyPasswordScrypt must reject wrong password');
  console.log('PASS: 1. hashTestPassword matches verifyPasswordScrypt (32-byte scrypt)');

  // 2. resetStaffPin & unlockStaff route-to-service contract + authService persistence/audit
  const repos = require('../db/repositories/index');
  const origStaff = repos.staff;
  const origStaffAuth = repos.staffAuth;
  const origAuthSessions = repos.authSessions;
  const origAuditLogs = repos.auditLogs;

  const auditCalls = [];
  const pinSetCalls = [];
  const staffRecord = { id: '11111111-1111-4111-a111-111111111111', staff_code: 'TST-CLN-01', name: '[TEST] Cleaner Ramesh', phone: '9100000002' };

  repos.staff = {
    findById: async (id) => (id === staffRecord.id ? staffRecord : null),
    findByStaffCode: async (code) => (code === staffRecord.staff_code ? staffRecord : null)
  };
  repos.staffAuth = {
    setPin: async (id, hash, s, _u, len) => { pinSetCalls.push({ id, hash, s, len }); },
    resetLockout: async () => {}
  };
  repos.authSessions = {
    revokeAllForStaff: async () => {}
  };
  repos.auditLogs = {
    logChange: async (entry) => { auditCalls.push(entry); }
  };

  try {
    // 2a. Authorized Admin PIN reset
    const resOk = createMockRes();
    await handleWorkforceRoute({
      method: 'POST',
      subPath: `/staff/${staffRecord.id}/reset-pin`,
      req: createMockReq({ newPin: '482915' }),
      res: resOk,
      authContext: makeAuthContext('superadmin', 'admin'),
      deps: {}
    });
    assert.strictEqual(resOk.statusCode, 200);
    assert.strictEqual(resOk.body.success, true);
    assert.strictEqual(pinSetCalls.length, 1);
    assert.strictEqual(pinSetCalls[0].id, staffRecord.id);
    assert.strictEqual(pinSetCalls[0].len, 6);
    assert(authService.verifyPin('482915', pinSetCalls[0].hash), 'Persisted staff_auth hash must verify');
    assert.strictEqual(auditCalls.length, 1);
    assert.strictEqual(auditCalls[0].action, 'pin_reset');
    console.log('PASS: 2a. Authorized Admin PIN reset + staff_auth persistence + audit_logs');

    // 2b. Unauthorized Admin (finance role lacks staff.pin.reset)
    const resUnauth = createMockRes();
    let forbiddenErr = null;
    try {
      await handleWorkforceRoute({
        method: 'POST',
        subPath: `/staff/${staffRecord.id}/reset-pin`,
        req: createMockReq({ newPin: '482915' }),
        res: resUnauth,
        authContext: makeAuthContext('finance', 'test_finance'),
        deps: {}
      });
    } catch (e) {
      forbiddenErr = e;
    }
    assert(forbiddenErr && (forbiddenErr.statusCode === 403 || /permission/i.test(forbiddenErr.message)), 'Finance role must be rejected by orgScopeService');
    console.log('PASS: 2b. Unauthorized Admin (finance) rejected');

    // 2c. Invalid PIN
    const resBadPin = createMockRes();
    await handleWorkforceRoute({
      method: 'POST',
      subPath: `/staff/${staffRecord.id}/reset-pin`,
      req: createMockReq({ newPin: '12' }),
      res: resBadPin,
      authContext: makeAuthContext('superadmin', 'admin'),
      deps: {}
    });
    assert.strictEqual(resBadPin.statusCode, 400);
    assert.strictEqual(resBadPin.body.error.code, 'PIN_RESET_FAILED');
    console.log('PASS: 2c. Invalid PIN rejected (400 PIN_RESET_FAILED)');

    // 2d. Missing staff record (UUID not found)
    const resMissing = createMockRes();
    await handleWorkforceRoute({
      method: 'POST',
      subPath: '/staff/99999999-9999-4999-a999-999999999999/reset-pin',
      req: createMockReq({ newPin: '482915' }),
      res: resMissing,
      authContext: makeAuthContext('superadmin', 'admin'),
      deps: {}
    });
    assert.strictEqual(resMissing.statusCode, 400);
    assert.strictEqual(resMissing.body.error.code, 'PIN_RESET_FAILED');
    console.log('PASS: 2d. Missing staff UUID rejected (400 PIN_RESET_FAILED)');

    // 2e. Invalid staff identifier
    const resInvalidCode = createMockRes();
    await handleWorkforceRoute({
      method: 'POST',
      subPath: '/staff/UNKNOWN-CODE/reset-pin',
      req: createMockReq({ newPin: '482915' }),
      res: resInvalidCode,
      authContext: makeAuthContext('superadmin', 'admin'),
      deps: {}
    });
    assert.strictEqual(resInvalidCode.statusCode, 400);
    assert.strictEqual(resInvalidCode.body.error.code, 'PIN_RESET_FAILED');
    console.log('PASS: 2e. Invalid staff identifier rejected (400 PIN_RESET_FAILED)');

    // 3a. Authorized Admin unlockStaff
    const resUnlock = createMockRes();
    await handleWorkforceRoute({
      method: 'POST',
      subPath: `/staff/${staffRecord.id}/unlock`,
      req: createMockReq({}),
      res: resUnlock,
      authContext: makeAuthContext('superadmin', 'admin'),
      deps: {}
    });
    assert.strictEqual(resUnlock.statusCode, 200);
    assert.strictEqual(resUnlock.body.success, true);
    assert.strictEqual(auditCalls.length, 2);
    assert.strictEqual(auditCalls[1].action, 'unlock_account');
    console.log('PASS: 3a. Authorized Admin unlockStaff + audit_logs');

    // 3b. Missing staff unlockStaff
    const resUnlockMiss = createMockRes();
    await handleWorkforceRoute({
      method: 'POST',
      subPath: '/staff/99999999-9999-4999-a999-999999999999/unlock',
      req: createMockReq({}),
      res: resUnlockMiss,
      authContext: makeAuthContext('superadmin', 'admin'),
      deps: {}
    });
    assert.strictEqual(resUnlockMiss.statusCode, 400);
    assert.strictEqual(resUnlockMiss.body.error.code, 'UNLOCK_FAILED');
    console.log('PASS: 3b. Missing staff unlockStaff rejected (400 UNLOCK_FAILED)');

    console.log('ALL TASK 3B.1 AUTH REMEDIATION TESTS PASSED');
  } finally {
    repos.staff = origStaff;
    repos.staffAuth = origStaffAuth;
    repos.authSessions = origAuthSessions;
    repos.auditLogs = origAuditLogs;
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
