/**
 * =========================================================================
 * CWP ADVANCED ADMIN SECURITY SHIELD v1.0 — AUTOMATED TEST SUITE
 * =========================================================================
 * Exercises Phases 1–10 directly against real services & DB-DEV.
 * Safety invariant: asserts DB host contains `ep-weathered-frost-bi6gwflo`.
 * Cleans up all synthetic test rows in `finally`.
 * =========================================================================
 */
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Load .env cleanly if DATABASE_URL isn't already set
if (!process.env.DATABASE_URL && fs.existsSync(path.join(__dirname, '..', '.env'))) {
  const lines = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL || '';
const hostMatch = dbUrl.match(/@([^/:?]+)/);
const dbHost = hostMatch ? hostMatch[1] : '';
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  console.error(`[SAFETY STOP] Refusing to run test suite against non-DB-DEV host: ${dbHost || 'empty'}`);
  process.exit(1);
}
console.log(`[DB-DEV Verified] Host: ${dbHost}`);

const db = require('../db');
const proxyTrustService = require('../services/proxyTrustService');
const persistentRateLimitService = require('../services/persistentRateLimitService');
const passwordPolicyService = require('../services/passwordPolicyService');
const turnstileService = require('../services/turnstileService');
const adminMfaService = require('../services/adminMfaService');
const adminStepUpService = require('../services/adminStepUpService');
const adminLockdownService = require('../services/adminLockdownService');
const sensitiveActionRegistry = require('../services/sensitiveActionRegistry');
const securityPolicyService = require('../services/securityPolicyService');
const securityNotificationService = require('../services/securityNotificationService');
const adminSecurityService = require('../services/adminSecurityService');
const authService = require('../services/authService');
const adminPasskeyService = require('../services/adminPasskeyService');
const repos = require('../db/repositories');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}: ${err.message}`);
  }
}

async function run() {
  console.log('\n=== CWP Advanced Admin Security Shield v1.0 — Automated Tests ===\n');

  // --- Phase 1: Proxy Trust ---
  await test('proxyTrust: untrusted peer cannot spoof X-Forwarded-For or X-Forwarded-Proto', async () => {
    const req = {
      socket: { remoteAddress: '203.0.113.50', encrypted: false },
      headers: {
        'x-forwarded-for': '1.2.3.4',
        'cf-connecting-ip': '5.6.7.8',
        'x-forwarded-proto': 'https',
      },
    };
    const env = { TRUSTED_PROXY_MODE: 'railway' };
    assert.equal(proxyTrustService.getClientIp(req, { env }), '203.0.113.50');
    assert.equal(proxyTrustService.isHttpsRequest(req, { env }), false);
  });

  await test('proxyTrust: IPv4-mapped IPv6 canonicalizes to IPv4 and masks cleanly', async () => {
    assert.equal(proxyTrustService.normalizeIp('::ffff:198.51.100.42'), '198.51.100.42');
    assert.equal(proxyTrustService.maskIp('198.51.100.42'), '198.51.*.*');
    assert.equal(proxyTrustService.maskIp('127.0.0.1'), 'Localhost');
  });

  await test('proxyTrust: trusted railway proxy resolves rightmost untrusted XFF hop', async () => {
    const req = {
      socket: { remoteAddress: '10.0.0.5', encrypted: false },
      headers: {
        'x-forwarded-for': '9.9.9.9, 198.51.100.77, 10.0.0.2',
        'x-forwarded-proto': 'https',
      },
    };
    const env = { TRUSTED_PROXY_MODE: 'railway' };
    assert.equal(proxyTrustService.getClientIp(req, { env }), '198.51.100.77');
    assert.equal(proxyTrustService.isHttpsRequest(req, { env }), true);
  });

  // --- Phase 2: Password Policy & Argon2id ---
  await test('passwordPolicy: enforces 15+ char minimum and rejects common passwords', async () => {
    const shortRes = await passwordPolicyService.validatePasswordPolicy('Short123!@', { checkHibp: false });
    assert.equal(shortRes.valid, false);
    assert.equal(shortRes.code, 'PASSWORD_TOO_SHORT');

    const breached = await passwordPolicyService.validatePasswordPolicy('password12345678', { checkHibp: false });
    assert.equal(breached.valid, false);
    assert.equal(breached.code, 'COMPROMISED_PASSWORD');

    const strong = await passwordPolicyService.validatePasswordPolicy('Cwp!Detailing#Vault2027 ', { checkHibp: false });
    assert.equal(strong.valid, true);
  });

  await test('passwordPolicy: defaults to portable scrypt32768, supports opt-in Argon2id verbatim without trimming', async () => {
    const raw = '  Spaced!Passphrase#2027  ';
    const defHash = passwordPolicyService.hashPassword(raw);
    assert.equal(defHash.algo, 'scrypt');
    assert.ok(defHash.hash.startsWith('scrypt32768:'));
    assert.equal(passwordPolicyService.verifyPassword(raw, defHash.hash), true);
    assert.equal(passwordPolicyService.verifyPassword(raw.trim(), defHash.hash), false);

    if (passwordPolicyService.isArgon2Supported()) {
      const prev = process.env.PASSWORD_HASH_ALGO;
      process.env.PASSWORD_HASH_ALGO = 'argon2id';
      try {
        const a2 = passwordPolicyService.hashPassword(raw);
        assert.equal(a2.algo, 'argon2id');
        assert.equal(passwordPolicyService.verifyPassword(raw, a2.hash), true);
        assert.equal(passwordPolicyService.verifyPassword(raw.trim(), a2.hash), false);
      } finally {
        if (prev === undefined) delete process.env.PASSWORD_HASH_ALGO; else process.env.PASSWORD_HASH_ALGO = prev;
      }
    }

    const legacy = authService.hashPasswordScrypt('LegacyPass1234567!');
    assert.equal(passwordPolicyService.verifyPassword('LegacyPass1234567!', legacy), true);
    assert.equal(passwordPolicyService.needsPasswordRehash(legacy), true);
  });

  // --- Phase 6: Turnstile Safety ---
  await test('turnstile: blocks Cloudflare dummy test keys in production mode', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSite = process.env.TURNSTILE_SITE_KEY;
    const prevSec = process.env.TURNSTILE_SECRET_KEY;
    try {
      process.env.NODE_ENV = 'production';
      process.env.TURNSTILE_SITE_KEY = '1x00000000000000000000AA';
      process.env.TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA';
      const cfg = turnstileService.getTurnstileConfig();
      assert.equal(cfg.testKeyRejectedInProd, true);
      assert.equal(cfg.configured, false);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevSite === undefined) delete process.env.TURNSTILE_SITE_KEY; else process.env.TURNSTILE_SITE_KEY = prevSite;
      if (prevSec === undefined) delete process.env.TURNSTILE_SECRET_KEY; else process.env.TURNSTILE_SECRET_KEY = prevSec;
    }
  });

  // --- Phase 1.3: Fail-closed RBAC ---
  await test('RBAC: missing admin role fails closed (ROLE_MISSING), never defaults to superadmin', async () => {
    const res = await securityPolicyService.enforcePostApiPolicy(
      { headers: { authorization: 'Bearer tok_test' } },
      { action: 'saveAdminSettings' },
      {
        resolveAdminSession: async () => ({ userType: 'admin', adminId: '00000000-0000-4000-8000-000000000001' }),
        resolveStaffSession: async () => null,
      }
    );
    assert.equal(res.allowed, false);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ROLE_MISSING');
  });

  await test('RBAC: staff token cannot access admin-only actions', async () => {
    const res = await securityPolicyService.enforcePostApiPolicy(
      { headers: { authorization: 'Bearer stf_fake' } },
      { action: 'getAdminSecurityOverview' },
      {
        resolveAdminSession: async () => null,
        resolveStaffSession: async () => ({ userType: 'staff', staffId: 'stf-1', inactive: false }),
      }
    );
    assert.equal(res.allowed, false);
    assert.equal(res.status, 403);
  });

  // --- Phase 1.1: Persistent Rate Limiting (Real DB-DEV) ---
  const testUser = `shield_test_${crypto.randomBytes(4).toString('hex')}`;
  const testIp = `198.51.100.${crypto.randomInt(2, 250)}`;
  let testAdminId = null;

  try {
    await test('rateLimit: PostgreSQL counters persist, throttle after 5 failures, and protect other IPs', async () => {
      for (let i = 1; i <= 5; i++) {
        await persistentRateLimitService.recordAdminLoginFailure({ clientIp: testIp, username: testUser });
      }
      const blocked = await persistentRateLimitService.checkAdminLoginRateLimit({ clientIp: testIp, username: testUser });
      assert.equal(blocked.allowed, false);
      assert.equal(blocked.statusCode, 429);
      assert.ok(blocked.retryAfterSec > 0);

      // Different IP is NOT permanently locked out (only escalated to adaptive CAPTCHA)
      const otherIp = await persistentRateLimitService.checkAdminLoginRateLimit({ clientIp: '203.0.113.99', username: testUser });
      assert.equal(otherIp.allowed, true);
      assert.equal(otherIp.captchaRequired, true);
    });

    await test('captcha: single-use atomic consumption prevents replay', async () => {
      const cap = await persistentRateLimitService.generateCaptchaChallenge({ clientIp: '203.0.113.77', username: testUser });
      assert.equal(cap.success, true);
      assert.ok(cap.challengeId && cap.prompt);
      // First wrong attempt consumes it immediately
      const attempt1 = await persistentRateLimitService.verifyCaptchaChallenge({
        challengeId: cap.challengeId, answer: '999999', clientIp: '203.0.113.77', username: testUser,
      });
      assert.equal(attempt1.valid, false);
      // Second attempt sees invalid_or_replayed
      const attempt2 = await persistentRateLimitService.verifyCaptchaChallenge({
        challengeId: cap.challengeId, answer: '999999', clientIp: '203.0.113.77', username: testUser,
      });
      assert.equal(attempt2.valid, false);
      assert.equal(attempt2.reason, 'invalid_or_replayed');
    });

    // --- Seed temporary admin on DB-DEV for MFA, Step-Up, Passkey, Session & Lockdown tests ---
    const pw = passwordPolicyService.hashPassword('ShieldTest!Passphrase#2027');
    const createdAdmin = await repos.adminUsers.createAdmin({
      username: testUser,
      passwordHash: pw.hash,
      passwordAlgo: pw.algo,
      passwordChangedAt: new Date().toISOString(),
      role: 'superadmin',
      mfaEnforced: true,
    });
    testAdminId = createdAdmin.id;

    // --- Phase 2: TOTP & Recovery Codes ---
    await test('TOTP: enrolls AES-256-GCM secret, accepts valid code, rejects same-step replay', async () => {
      const setup = await adminMfaService.beginTotpEnrollment({ adminId: testAdminId });
      assert.ok(setup.factorId && setup.secretManualEntry && setup.otpauthUri.startsWith('otpauth://totp/'));

      const currentStep = Math.floor(Date.now() / 1000 / 30);
      const validCode = adminMfaService.generateTotpCodeForStep(setup.secretManualEntry, currentStep);
      const confirmed = await adminMfaService.confirmTotpEnrollment({
        adminId: testAdminId, factorId: setup.factorId, code: validCode, username: testUser,
      });
      assert.equal(confirmed.enrolled, true);

      // Replaying the exact same step code MUST be rejected
      const replay = await adminMfaService.verifyTotpCode({ adminId: testAdminId, code: validCode, username: testUser });
      assert.equal(replay.valid, false);
      assert.equal(replay.code, 'TOTP_CODE_REPLAYED');

      // Ensure raw secret is NOT stored in DB plaintext
      const rawRow = await db.query('SELECT secret_ciphertext FROM public.admin_totp_factors WHERE id = $1', [setup.factorId]);
      assert.ok(!rawRow.rows[0].secret_ciphertext.includes(setup.secretManualEntry));
    });

    await test('recoveryCodes: single-use atomic consumption blocks concurrent double-spend & regeneration invalidates old', async () => {
      const batch1 = await adminMfaService.generateRecoveryCodes({ adminId: testAdminId, count: 6 });
      assert.equal(batch1.codes.length, 6);

      // Concurrent consume of same code: exactly 1 succeeds
      const [c1, c2] = await Promise.all([
        adminMfaService.consumeRecoveryCode({ adminId: testAdminId, code: batch1.codes[0], username: testUser }),
        adminMfaService.consumeRecoveryCode({ adminId: testAdminId, code: batch1.codes[0], username: testUser }),
      ]);
      assert.equal([c1.valid, c2.valid].filter(Boolean).length, 1);

      // Regenerate invalidates remaining batch1 codes
      const batch2 = await adminMfaService.generateRecoveryCodes({ adminId: testAdminId, count: 6 });
      const oldUse = await adminMfaService.consumeRecoveryCode({ adminId: testAdminId, code: batch1.codes[1], username: testUser });
      assert.equal(oldUse.valid, false);
      assert.ok(batch2.codes.length === 6);
    });

    // --- Phase 2: WebAuthn Passkey RP / Origin Validation ---
    await test('passkey: rejects unlisted origin in production mode', async () => {
      const fakeReq = { headers: { origin: 'https://evil.example.com' } };
      assert.throws(() => {
        adminPasskeyService.getRpConfig(fakeReq, { NODE_ENV: 'production', ADMIN_WEBAUTHN_ORIGINS: 'https://cwpdetailers.in' });
      }, (err) => err.code === 'PASSKEY_ORIGIN_NOT_ALLOWED');
    });

    // --- Phase 3: Session Lifecycle, Idle skipIdleTouch & 3-Session Limit ---
    await test('sessions: enforces 3-active-session limit, skipIdleTouch, and security_epoch invalidation', async () => {
      const s1 = await authService.issueAdminSession(createdAdmin, '127.0.0.1', 'UA1', { authMethod: 'passkey', mfaVerified: true });
      const s2 = await authService.issueAdminSession(createdAdmin, '127.0.0.1', 'UA2', { authMethod: 'passkey', mfaVerified: true });
      const s3 = await authService.issueAdminSession(createdAdmin, '127.0.0.1', 'UA3', { authMethod: 'passkey', mfaVerified: true });
      assert.equal(s1.success && s2.success && s3.success, true);

      const s4 = await authService.issueAdminSession(createdAdmin, '127.0.0.1', 'UA4', { authMethod: 'passkey', mfaVerified: true });
      assert.equal(s4.success, false);
      assert.equal(s4.sessionLimitReached, true);
      assert.equal(s4.maxSessions, 3);

      // Set last_activity_at 5 minutes ago, call validateSession with skipIdleTouch: true
      await db.query(
        `UPDATE public.auth_sessions SET last_activity_at = NOW() - INTERVAL '5 minutes' WHERE token_hash = $1`,
        [s1.tokenHash]
      );
      const beforeRow = await db.query('SELECT last_activity_at FROM public.auth_sessions WHERE token_hash = $1', [s1.tokenHash]);
      await authService.validateSession(s1.token, { skipIdleTouch: true });
      const afterRow = await db.query('SELECT last_activity_at FROM public.auth_sessions WHERE token_hash = $1', [s1.tokenHash]);
      assert.equal(
        new Date(beforeRow.rows[0].last_activity_at).getTime(),
        new Date(afterRow.rows[0].last_activity_at).getTime()
      );

      // Session rotation revokes old token
      const rot = await authService.rotateAdminSession(s2.token, { authMethod: 'passkey', mfaVerified: true });
      assert.equal(rot.success, true);
      const oldCheck = await authService.validateSession(s2.token);
      assert.equal(oldCheck.valid, false);

      // Security epoch bump invalidates remaining sessions immediately
      await repos.adminUsers.incrementSecurityEpoch(testAdminId, 'test');
      const epochCheck = await authService.validateSession(s3.token);
      assert.equal(epochCheck.valid, false);
      assert.equal(epochCheck.expiredReason, 'security_epoch');
    });

    // --- Phase 5: Action-Bound Step-Up Authorization ---
    await test('stepUp: binds to exact session + resource + payload digest & enforces single-use', async () => {
      const sessHashA = crypto.randomBytes(32).toString('hex');
      const sessHashB = crypto.randomBytes(32).toString('hex');
      const issued = await adminStepUpService.issueStepUpToken({
        adminId: testAdminId,
        sessionHash: sessHashA,
        actionKey: 'finance.payment.reverse',
        targetResourceId: 'pay_123',
        payload: { amount: 5000, reason: 'duplicate' },
        verificationMethod: 'passkey',
      });

      // Wrong session rejected
      const wrongSess = await adminStepUpService.verifyAndConsumeStepUp({
        rawToken: issued.stepUpToken,
        adminId: testAdminId,
        sessionHash: sessHashB,
        actionKey: 'finance.payment.reverse',
        targetResourceId: 'pay_123',
        payload: { amount: 5000, reason: 'duplicate' },
      });
      assert.equal(wrongSess.ok, false);

      // Tampered amount rejected
      const tampered = await adminStepUpService.verifyAndConsumeStepUp({
        rawToken: issued.stepUpToken,
        adminId: testAdminId,
        sessionHash: sessHashA,
        actionKey: 'finance.payment.reverse',
        targetResourceId: 'pay_123',
        payload: { amount: 50000, reason: 'duplicate' },
      });
      assert.equal(tampered.ok, false);

      // Exact match consumes once
      const ok = await adminStepUpService.verifyAndConsumeStepUp({
        rawToken: issued.stepUpToken,
        adminId: testAdminId,
        sessionHash: sessHashA,
        actionKey: 'finance.payment.reverse',
        targetResourceId: 'pay_123',
        payload: { amount: 5000, reason: 'duplicate' },
      });
      assert.equal(ok.ok, true);

      // Replay rejected
      const replay = await adminStepUpService.verifyAndConsumeStepUp({
        rawToken: issued.stepUpToken,
        adminId: testAdminId,
        sessionHash: sessHashA,
        actionKey: 'finance.payment.reverse',
        targetResourceId: 'pay_123',
        payload: { amount: 5000, reason: 'duplicate' },
      });
      assert.equal(replay.ok, false);
    });

    // --- Phase 10: Emergency Lockdown & Independent Recovery ---
    await test('lockdown: persists in DB, revokes admin sessions, rejects wrong nonce, recovers with valid nonce', async () => {
      const priorLock = await adminLockdownService.getLockdownStatus();
      assert.equal(priorLock.lockdownActive, false);

      const freshSess = await authService.issueAdminSession(
        await repos.adminUsers.findById(testAdminId),
        '127.0.0.1',
        'LockTest',
        { authMethod: 'passkey', mfaVerified: true, enforceSessionLimit: false }
      );
      assert.equal(freshSess.success, true);

      const activated = await adminLockdownService.activateLockdown({
        adminId: testAdminId,
        reason: 'Automated security shield test',
      });
      assert.equal(activated.lockdownActive, true);
      assert.ok(activated.recoveryNonce && activated.recoveryNonce.startsWith('rec_'));

      // Admin session revoked immediately
      const checkSess = await authService.validateSession(freshSess.token);
      assert.equal(checkSess.valid, false);

      // Wrong recovery nonce rejected
      await assert.rejects(
        () => adminLockdownService.recoverFromLockdown({ recoveryNonce: 'rec_wrong_nonce_value', recoveredByAdminId: testAdminId }),
        (err) => err.code === 'RECOVERY_NONCE_INVALID'
      );

      // Exact recovery nonce lifts lockdown
      const recovered = await adminLockdownService.recoverFromLockdown({
        recoveryNonce: activated.recoveryNonce,
        recoveredByAdminId: testAdminId,
        reason: 'Automated test recovery',
      });
      assert.equal(recovered.lockdownActive, false);
    });

    // --- Phase 9: Security Notifications Sanitization & Dedupe ---
    await test('notifications: redacts secrets/tokens/phones and deduplicates within window', async () => {
      const clean = securityNotificationService.sanitizeSummary('Login with adm_1234567890abcdef and Bearer secret.jwt.tok phone 9876543210');
      assert.ok(!clean.includes('adm_1234567890abcdef'));
      assert.ok(!clean.includes('secret.jwt.tok'));
      assert.ok(!clean.includes('9876543210'));

      const dk = `test_dedupe_${crypto.randomBytes(4).toString('hex')}`;
      const r1 = await securityNotificationService.emitSecurityNotification({
        eventType: 'new_device_login',
        adminId: testAdminId,
        summary: 'Synthetic test notification',
        dedupeKey: dk,
      });
      const r2 = await securityNotificationService.emitSecurityNotification({
        eventType: 'new_device_login',
        adminId: testAdminId,
        summary: 'Synthetic test notification duplicate',
        dedupeKey: dk,
      });
      assert.equal(Boolean(r2.deduped), true);
      assert.ok(r1);
    });

    // --- Audit log sanitization ---
    await test('auditLog: strips sensitive metadata keys & redacts opaque tokens', async () => {
      const evt = await adminSecurityService.logSecurityEvent({
        eventType: 'security_shield_test',
        severity: 'info',
        actor: testUser,
        actorAdminId: testAdminId,
        ipAddress: '198.51.100.5',
        summary: 'Test adm_abcdef0123456789 event',
        metadata: { ok: true, password: 'LEAK', totpSecret: 'LEAK', step: 1 },
        isNeon: true,
      });
      assert.ok(!evt.summary.includes('adm_abcdef0123456789'));
      assert.equal(evt.metadata.password, undefined);
      assert.equal(evt.metadata.totpSecret, undefined);
      assert.equal(evt.metadata.ok, true);
    });
  } finally {
    // Cleanup synthetic DB-DEV records cleanly (always restore lockdown_active = FALSE)
    try {
      await db.query(`UPDATE public.platform_security_state SET lockdown_active = FALSE, recovery_nonce_hash = NULL WHERE singleton = TRUE`);
      await db.query(`DELETE FROM public.auth_rate_limits WHERE bucket_key LIKE '%' || $1 || '%' OR bucket_type IN ('adm_vol','adm_ip_acct','adm_ip','adm_acct','adm_mfa','adm_rec','adm_cap','adm_cap_chal') AND updated_at > NOW() - INTERVAL '5 minutes'`, [testUser]);
      await db.query(`DELETE FROM public.admin_security_notifications_log WHERE dedupe_key LIKE 'test_dedupe_%' OR admin_id = $1`, [testAdminId]);
      await db.query(`DELETE FROM public.admin_security_events WHERE actor = $1 OR event_type = 'security_shield_test'`, [testUser]);
      if (testAdminId) {
        await db.query(`DELETE FROM public.admin_users WHERE id = $1`, [testAdminId]);
      }
    } catch (cleanErr) {
      console.warn('[Cleanup Warning]', cleanErr.message);
    }
    await db.pool?.end?.().catch(() => {});
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
