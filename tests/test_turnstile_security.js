/**
 * =========================================================================
 * CWP TURNSTILE STRICT VALIDATION, ADAPTIVE MODE & SECURITY TEST SUITE
 * =========================================================================
 * Verifies every requirement from Section 10 of the Turnstile Reuse,
 * Strict Validation, Adaptive Bot Protection & Production Closure spec.
 *
 * Safety invariant: asserts DB host contains `ep-weathered-frost-bi6gwflo`.
 * Cleans up all synthetic test rows in `finally`.
 * =========================================================================
 */
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Load .env cleanly (never touch .env.prod*)
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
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
const turnstileService = require('../services/turnstileService');
const publicEnquirySecurity = require('../services/publicEnquirySecurity');
const authSessionService = require('../services/authSessionService');
const persistentRateLimitService = require('../services/persistentRateLimitService');
const authRateLimitsRepo = require('../db/repositories/authRateLimitsRepo');

function withEnv(overrides, fn) {
  const saved = {};
  for (const k of Object.keys(overrides)) {
    saved[k] = process.env[k];
    if (overrides[k] === undefined) delete process.env[k];
    else process.env[k] = String(overrides[k]);
  }
  const restore = () => {
    for (const k of Object.keys(overrides)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
  return Promise.resolve().then(fn).finally(restore);
}

function makeMockRes() {
  const headers = {};
  let statusCode = 200;
  let body = '';
  return {
    getHeader: (k) => headers[String(k).toLowerCase()],
    setHeader: (k, v) => { headers[String(k).toLowerCase()] = v; },
    writeHead: (code, hdrs = {}) => {
      statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) headers[String(k).toLowerCase()] = v;
    },
    end: (chunk) => { body += String(chunk || ''); },
    result: () => ({
      statusCode,
      headers,
      json: (() => { try { return JSON.parse(body); } catch { return null; } })(),
    }),
  };
}

function makeMockReq({ ip = '198.51.100.10', headers = {} } = {}) {
  return {
    socket: { remoteAddress: ip, encrypted: true },
    headers: { 'user-agent': 'TurnstileSecurityTest/1.0', ...headers },
  };
}

function mockFetchReturning(payload, { ok = true, status = 200, throwErr = null } = {}) {
  return async () => {
    if (throwErr) throw throwErr;
    return {
      ok,
      status,
      json: async () => payload,
    };
  };
}

// Synthetic realistic-looking non-dummy keys for unit/mock tests (NOT real Cloudflare credentials)
const FAKE_PROD_SITE_KEY = '0x4AAAAAAATestValidSiteKey12345';
const FAKE_PROD_SECRET_KEY = '0x4AAAAAAATestValidSecretKey1234567890';
const PROD_BASE_ENV = {
  NODE_ENV: 'production',
  TURNSTILE_SITE_KEY: FAKE_PROD_SITE_KEY,
  TURNSTILE_SECRET_KEY: FAKE_PROD_SECRET_KEY,
  TURNSTILE_ALLOWED_HOSTNAMES: 'cwpdetailers.in,www.cwpdetailers.in',
  ADMIN_TURNSTILE_MODE: 'adaptive',
};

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
  console.log('\n=== CWP Turnstile Strict Validation & Adaptive Mode Security Tests ===\n');

  const testPrefix = `ts_sec_${crypto.randomBytes(4).toString('hex')}`;
  const tok = (label) => `${testPrefix}_${label}_${crypto.randomBytes(8).toString('hex')}`;
  const cleanupUsers = [];

  try {
    // 1. Hostname normalization
    await test('normalizeHostname rejects wildcards, schemes, ports, paths, substrings & empty', async () => {
      assert.equal(turnstileService.normalizeHostname('cwpdetailers.in'), 'cwpdetailers.in');
      assert.equal(turnstileService.normalizeHostname('  CWPDetailers.IN  '), 'cwpdetailers.in');
      assert.equal(turnstileService.normalizeHostname('*.cwpdetailers.in'), '');
      assert.equal(turnstileService.normalizeHostname('https://cwpdetailers.in'), '');
      assert.equal(turnstileService.normalizeHostname('cwpdetailers.in/admin'), '');
      assert.equal(turnstileService.normalizeHostname('cwpdetailers.in:443'), '');
      assert.equal(turnstileService.normalizeHostname('.cwpdetailers.in'), '');
      assert.equal(turnstileService.normalizeHostname('cwpdetailers.in.'), '');
      assert.equal(turnstileService.normalizeHostname(''), '');
      assert.equal(turnstileService.normalizeHostname('detailers'), '');
    });

    // 2. Valid admin action and approved hostname
    await test('valid admin_login action and approved hostname accepted', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('valid_admin'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, action: 'admin_login', hostname: 'cwpdetailers.in' }),
        });
        assert.equal(res.ok, true);
        assert.equal(res.action, 'admin_login');
        assert.equal(res.hostname, 'cwpdetailers.in');
      });
    });

    // 3. Missing action rejected
    await test('missing action field in Cloudflare response is rejected (fail-closed)', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('missing_action'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, hostname: 'cwpdetailers.in' }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'CAPTCHA_INVALID');
      });
    });

    // 4. Empty action rejected
    await test('empty action string in Cloudflare response is rejected (fail-closed)', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('empty_action'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, action: '   ', hostname: 'cwpdetailers.in' }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'CAPTCHA_INVALID');
      });
    });

    // 5. Incorrect action rejected
    await test('incorrect action in Cloudflare response is rejected', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('wrong_action'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, action: 'something_else', hostname: 'cwpdetailers.in' }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'CAPTCHA_INVALID');
      });
    });

    // 6. Missing hostname rejected
    await test('missing hostname field in Cloudflare response is rejected (fail-closed)', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('missing_host'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, action: 'admin_login' }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'CAPTCHA_INVALID');
      });
    });

    // 7. Unauthorized hostname & suffix spoofing rejected
    await test('unauthorized hostname and suffix spoofing rejected', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        for (const badHost of ['evil.example.com', 'evil-cwpdetailers.in', 'cwpdetailers.in.evil.com', 'sub.cwpdetailers.in']) {
          const res = await turnstileService.verifyTurnstileToken({
            token: tok('bad_host'),
            remoteIp: '198.51.100.1',
            expectedAction: 'admin_login',
            noncePrefix: 'adm_ts_nonce',
            fetchImpl: mockFetchReturning({ success: true, action: 'admin_login', hostname: badHost }),
          });
          assert.equal(res.ok, false, `Expected ${badHost} to be rejected`);
          assert.equal(res.code, 'CAPTCHA_INVALID');
        }
      });
    });

    // 8. Empty production hostname policy rejected safely
    await test('empty production hostname policy fails closed (503 CAPTCHA_NOT_CONFIGURED)', async () => {
      await withEnv({
        ...PROD_BASE_ENV,
        TURNSTILE_ALLOWED_HOSTNAMES: '',
        CUSTOM_DOMAIN: '',
        RAILWAY_PUBLIC_DOMAIN: '',
      }, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('no_host_policy'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, action: 'admin_login', hostname: 'cwpdetailers.in' }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.statusCode, 503);
        assert.equal(res.code, 'CAPTCHA_NOT_CONFIGURED');
      });
    });

    // 9. Public enquiry token submitted to admin login rejected
    await test('public_service_enquiry token submitted to admin_login is rejected', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('cross_pub_to_adm'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, action: 'public_service_enquiry', hostname: 'cwpdetailers.in' }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'CAPTCHA_INVALID');
      });
    });

    // 10. Admin token submitted to public enquiry rejected
    await test('admin_login token submitted to public enquiry verifyChallengeToken is rejected', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await publicEnquirySecurity.verifyChallengeToken(tok('cross_adm_to_pub'), '198.51.100.1', {
          fetchImpl: mockFetchReturning({ success: true, action: 'admin_login', hostname: 'cwpdetailers.in' }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'CAPTCHA_INVALID');
      });
    });

    // 11. Missing token when challenge required rejected
    await test('missing token rejected with CAPTCHA_REQUIRED', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: '',
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, action: 'admin_login', hostname: 'cwpdetailers.in' }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'CAPTCHA_REQUIRED');
      });
    });

    // 12. Expired token rejected
    await test('expired token rejected by Cloudflare error-codes', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('expired'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: false, 'error-codes': ['timeout-or-duplicate'] }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'CAPTCHA_INVALID');
      });
    });

    // 13. Replayed token rejected (PostgreSQL atomic nonce)
    await test('replayed token rejected via DB-DEV atomic nonce reservation', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const sharedToken = tok('replay');
        const first = await turnstileService.verifyTurnstileToken({
          token: sharedToken,
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, action: 'admin_login', hostname: 'cwpdetailers.in' }),
        });
        const second = await turnstileService.verifyTurnstileToken({
          token: sharedToken,
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({ success: true, action: 'admin_login', hostname: 'cwpdetailers.in' }),
        });
        assert.equal(first.ok, true);
        assert.equal(second.ok, false);
        assert.equal(second.code, 'CAPTCHA_REPLAY');
      });
    });

    // 14. Concurrent token reuse: at most one accepted
    await test('concurrent token reuse accepts strictly 1 request (DB-DEV atomic)', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const raceToken = tok('race');
        const results = await Promise.all([1, 2, 3, 4, 5].map(() =>
          turnstileService.verifyTurnstileToken({
            token: raceToken,
            remoteIp: '198.51.100.1',
            expectedAction: 'admin_login',
            noncePrefix: 'adm_ts_nonce',
            fetchImpl: mockFetchReturning({ success: true, action: 'admin_login', hostname: 'cwpdetailers.in' }),
          })
        ));
        assert.equal(results.filter((r) => r.ok).length, 1);
        assert.equal(results.filter((r) => !r.ok && r.code === 'CAPTCHA_REPLAY').length, 4);
      });
    });

    // 15. Cloudflare HTTP failure fails closed (503)
    await test('Cloudflare HTTP 500 failure fails closed with 503 CAPTCHA_UNAVAILABLE', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('cf_500'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning({}, { ok: false, status: 500 }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.statusCode, 503);
        assert.equal(res.code, 'CAPTCHA_UNAVAILABLE');
      });
    });

    // 16. Cloudflare timeout returns safe retryable 503
    await test('Cloudflare timeout returns safe retryable 503 CAPTCHA_UNAVAILABLE', async () => {
      await withEnv(PROD_BASE_ENV, async () => {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        const res = await turnstileService.verifyTurnstileToken({
          token: tok('cf_timeout'),
          remoteIp: '198.51.100.1',
          expectedAction: 'admin_login',
          noncePrefix: 'adm_ts_nonce',
          fetchImpl: mockFetchReturning(null, { throwErr: abortErr }),
        });
        assert.equal(res.ok, false);
        assert.equal(res.statusCode, 503);
        assert.equal(res.code, 'CAPTCHA_UNAVAILABLE');
      });
    });

    // 17. Dummy/test keys rejected in production
    await test('production dummy/test keys are rejected and status reports config_invalid', async () => {
      await withEnv({
        ...PROD_BASE_ENV,
        TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
        TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      }, async () => {
        const st = turnstileService.getTurnstileStatus({ modeEnvKey: 'ADMIN_TURNSTILE_MODE' });
        assert.equal(st.configured, false);
        assert.equal(st.configurationState, 'invalid');
        assert.equal(st.status, 'config_invalid');
        assert.equal(st.testKeyRejectedInProd, true);
      });
    });

    // 18. Security Center status accuracy across all states (no secrets exposed)
    await test('getTurnstileStatus accurately distinguishes off, adaptive, always, unconfigured & invalid', async () => {
      await withEnv({
        ...PROD_BASE_ENV,
        TURNSTILE_SITE_KEY: '',
        TURNSTILE_SECRET_KEY: '',
        ADMIN_TURNSTILE_MODE: 'off',
      }, async () => {
        const st = turnstileService.getTurnstileStatus({ modeEnvKey: 'ADMIN_TURNSTILE_MODE' });
        assert.equal(st.status, 'not_configured');
        assert.equal(st.configurationState, 'not_configured');
        assert.equal('secretKey' in st, false);
      });

      await withEnv({ ...PROD_BASE_ENV, ADMIN_TURNSTILE_MODE: 'off' }, async () => {
        const st = turnstileService.getTurnstileStatus({ modeEnvKey: 'ADMIN_TURNSTILE_MODE' });
        assert.equal(st.provider, 'turnstile');
        assert.equal(st.providerLabel, 'Cloudflare Turnstile');
        assert.equal(st.mode, 'off');
        assert.equal(st.configurationState, 'configured');
        assert.equal(st.status, 'disabled');
      });

      await withEnv({ ...PROD_BASE_ENV, ADMIN_TURNSTILE_MODE: 'adaptive' }, async () => {
        const st = turnstileService.getTurnstileStatus({ modeEnvKey: 'ADMIN_TURNSTILE_MODE' });
        assert.equal(st.mode, 'adaptive');
        assert.equal(st.modeLabel, 'Adaptive');
        assert.equal(st.status, 'adaptive_enabled');
        assert.equal(st.statusLabel, 'Enabled (Adaptive)');
      });

      await withEnv({ ...PROD_BASE_ENV, ADMIN_TURNSTILE_MODE: 'always' }, async () => {
        const st = turnstileService.getTurnstileStatus({ modeEnvKey: 'ADMIN_TURNSTILE_MODE' });
        assert.equal(st.mode, 'always');
        assert.equal(st.status, 'always_enabled');
      });

      await withEnv({ ...PROD_BASE_ENV, ADMIN_TURNSTILE_MODE: 'bogus_mode' }, async () => {
        const st = turnstileService.getTurnstileStatus({ modeEnvKey: 'ADMIN_TURNSTILE_MODE' });
        assert.equal(st.configurationState, 'invalid');
        assert.equal(st.status, 'config_invalid');
      });
    });

    // 19. OFF mode semantics via authSessionService.getAdminCaptcha & loginAdmin
    await test('OFF mode disables admin Turnstile even when keys exist (rate limiting still active)', async () => {
      const userOff = `${testPrefix}_off`;
      const ipOff = '198.51.100.41';
      cleanupUsers.push({ ip: ipOff, username: userOff });

      await withEnv({ ...PROD_BASE_ENV, ADMIN_TURNSTILE_MODE: 'off' }, async () => {
        // getAdminCaptcha does NOT advertise Turnstile in OFF mode
        const capRes = makeMockRes();
        await authSessionService.getAdminCaptcha({ req: makeMockReq({ ip: ipOff }), res: capRes, payload: { username: userOff } });
        assert.equal(capRes.result().statusCode, 200);
        assert.equal(capRes.result().json.mode, 'off');
        assert.equal(capRes.result().json.challengeRequired, false);
        assert.equal(capRes.result().json.siteKey, null);

        // Record 2 failures so adaptive CAPTCHA threshold is crossed
        await persistentRateLimitService.recordAdminLoginFailure({ clientIp: ipOff, username: userOff });
        await persistentRateLimitService.recordAdminLoginFailure({ clientIp: ipOff, username: userOff });

        // Login should proceed to credential check (401 INVALID_CREDENTIALS), NOT 403 CAPTCHA_REQUIRED
        const loginRes = makeMockRes();
        await authSessionService.loginAdmin({
          req: makeMockReq({ ip: ipOff }),
          res: loginRes,
          payload: { username: userOff, password: 'WrongPassword12345!' },
          deps: {
            authService: { verifyAdminCredentials: async () => ({ valid: false }) },
          },
        });
        assert.equal(loginRes.result().statusCode, 401);
        assert.equal(loginRes.result().json.code, 'INVALID_CREDENTIALS');
        assert.equal(loginRes.result().json.captchaRequired, false);
      });
    });

    // 20. ADAPTIVE mode: normal login skips Turnstile; suspicious login requires Turnstile
    await test('ADAPTIVE mode: routine login skips Turnstile; suspicious login requires valid admin_login token', async () => {
      const userAdapt = `${testPrefix}_adapt`;
      const ipAdapt = '198.51.100.42';
      cleanupUsers.push({ ip: ipAdapt, username: userAdapt });

      await withEnv({ ...PROD_BASE_ENV, ADMIN_TURNSTILE_MODE: 'adaptive' }, async () => {
        // First normal login attempt -> no CAPTCHA required (returns 401 invalid creds, not 403 CAPTCHA_REQUIRED)
        const r1 = makeMockRes();
        await authSessionService.loginAdmin({
          req: makeMockReq({ ip: ipAdapt }),
          res: r1,
          payload: { username: userAdapt, password: 'WrongPassword12345!' },
          deps: { authService: { verifyAdminCredentials: async () => ({ valid: false }) } },
        });
        assert.equal(r1.result().statusCode, 401);

        // Second failure crosses adaptive threshold
        const r2 = makeMockRes();
        await authSessionService.loginAdmin({
          req: makeMockReq({ ip: ipAdapt }),
          res: r2,
          payload: { username: userAdapt, password: 'WrongPassword12345!' },
          deps: { authService: { verifyAdminCredentials: async () => ({ valid: false }) } },
        });
        assert.equal(r2.result().statusCode, 401);
        assert.equal(r2.result().json.captchaRequired, true);
        assert.equal(r2.result().json.provider, 'turnstile');

        // Third attempt WITHOUT token -> rejected 403 CAPTCHA_REQUIRED
        const r3 = makeMockRes();
        await authSessionService.loginAdmin({
          req: makeMockReq({ ip: ipAdapt }),
          res: r3,
          payload: { username: userAdapt, password: 'WrongPassword12345!' },
          deps: { authService: { verifyAdminCredentials: async () => ({ valid: false }) } },
        });
        assert.equal(r3.result().statusCode, 403);
        assert.equal(r3.result().json.code, 'CAPTCHA_REQUIRED');
        assert.equal(r3.result().json.action, 'admin_login');

        // Fourth attempt WITH Cloudflare 503 outage -> fails closed 503 without advancing password lockout
        const rOutage = makeMockRes();
        await authSessionService.loginAdmin({
          req: makeMockReq({ ip: ipAdapt }),
          res: rOutage,
          payload: { username: userAdapt, password: 'WrongPassword12345!', turnstileToken: tok('adapt_outage') },
          deps: {
            authService: { verifyAdminCredentials: async () => ({ valid: false }) },
            fetchImpl: mockFetchReturning({}, { ok: false, status: 503 }),
          },
        });
        assert.equal(rOutage.result().statusCode, 503);
        assert.equal(rOutage.result().json.code, 'CAPTCHA_UNAVAILABLE');
      });
    });

    // 21. ALWAYS mode requires Turnstile on very first attempt
    await test('ALWAYS mode requires valid Turnstile token on first login attempt', async () => {
      const userAlways = `${testPrefix}_always`;
      const ipAlways = '198.51.100.43';
      cleanupUsers.push({ ip: ipAlways, username: userAlways });

      await withEnv({ ...PROD_BASE_ENV, ADMIN_TURNSTILE_MODE: 'always' }, async () => {
        const capRes = makeMockRes();
        await authSessionService.getAdminCaptcha({ req: makeMockReq({ ip: ipAlways }), res: capRes, payload: { username: userAlways } });
        assert.equal(capRes.result().json.challengeRequired, true);
        assert.equal(capRes.result().json.provider, 'turnstile');
        assert.equal(capRes.result().json.action, 'admin_login');

        const r1 = makeMockRes();
        await authSessionService.loginAdmin({
          req: makeMockReq({ ip: ipAlways }),
          res: r1,
          payload: { username: userAlways, password: 'WrongPassword12345!' },
          deps: { authService: { verifyAdminCredentials: async () => ({ valid: false }) } },
        });
        assert.equal(r1.result().statusCode, 403);
        assert.equal(r1.result().json.code, 'CAPTCHA_REQUIRED');
      });
    });

    // 22. Production adaptive mode without valid keys fails closed (503, no silent bypass/dev downgrade)
    await test('production adaptive mode with missing keys fails closed (503, no dev_challenge downgrade)', async () => {
      const userUnconf = `${testPrefix}_unconf`;
      const ipUnconf = '198.51.100.44';
      cleanupUsers.push({ ip: ipUnconf, username: userUnconf });

      await withEnv({
        NODE_ENV: 'production',
        TURNSTILE_SITE_KEY: '',
        TURNSTILE_SECRET_KEY: '',
        ADMIN_TURNSTILE_MODE: 'adaptive',
      }, async () => {
        await persistentRateLimitService.recordAdminLoginFailure({ clientIp: ipUnconf, username: userUnconf });
        await persistentRateLimitService.recordAdminLoginFailure({ clientIp: ipUnconf, username: userUnconf });

        const r1 = makeMockRes();
        await authSessionService.loginAdmin({
          req: makeMockReq({ ip: ipUnconf }),
          res: r1,
          payload: { username: userUnconf, password: 'WrongPassword12345!' },
          deps: { authService: { verifyAdminCredentials: async () => ({ valid: false }) } },
        });
        assert.equal(r1.result().statusCode, 503);
        assert.equal(r1.result().json.code, 'CAPTCHA_NOT_CONFIGURED');
        assert.equal(r1.result().json.provider, 'unconfigured_prod');
      });
    });
  } finally {
    // Cleanup ONLY synthetic test nonces & rate-limit buckets
    await db.query(`DELETE FROM public.auth_rate_limits WHERE bucket_key LIKE 'adm_ts_nonce:%' OR bucket_key LIKE 'enq_nonce:%'`);
    for (const u of cleanupUsers) {
      const keys = persistentRateLimitService.buildBucketKeys({ clientIp: u.ip, username: u.username });
      await authRateLimitsRepo.deleteBucket(keys.admVol);
      await authRateLimitsRepo.deleteBucket(keys.admIpAcct);
      await authRateLimitsRepo.deleteBucket(keys.admIp);
      await authRateLimitsRepo.deleteBucket(keys.admAcct);
    }
    if (db.pool && typeof db.pool.end === 'function') await db.pool.end();
  }

  console.log(`\nTurnstile Security Suite: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
