'use strict';

const assert = require('node:assert');
const { Readable } = require('node:stream');

process.env.NODE_ENV = 'test';

const logger = require('../lib/logger');
const { handleApiV1Request } = require('../routes/v1/router');
const appBrandingService = require('../services/appBrandingService');
const securityPolicyService = require('../services/securityPolicyService');
const adminSecurityService = require('../services/adminSecurityService');
const orgScopeService = require('../services/orgScopeService');

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: '',
    headersSent: false,
    writableEnded: false,
    setHeader(k, v) {
      headers[String(k).toLowerCase()] = v;
    },
    getHeader(k) {
      return headers[String(k).toLowerCase()];
    },
    writeHead(status, hdrs = {}) {
      this.statusCode = status;
      for (const [k, v] of Object.entries(hdrs)) {
        headers[String(k).toLowerCase()] = v;
      }
      this.headersSent = true;
    },
    end(chunk) {
      if (chunk) this.body += chunk.toString();
      this.writableEnded = true;
    }
  };
}

function createMockReq(method, urlPath, { headers = {}, body = null, encrypted = false } = {}) {
  const raw = body !== null ? JSON.stringify(body) : '';
  const stream = Readable.from(raw ? [Buffer.from(raw, 'utf8')] : []);
  stream.method = method;
  stream.url = urlPath;
  stream.headers = { 'content-type': 'application/json', ...headers };
  stream.socket = { encrypted, remoteAddress: '127.0.0.1' };
  return stream;
}

async function callV1(method, urlPath, { headers = {}, body = null, authContext = null, resolveAuthContext = null, deps = {} } = {}) {
  const req = createMockReq(method, urlPath, { headers, body });
  const res = createMockRes();
  const parsedUrl = new URL(urlPath, 'http://localhost');
  const handled = await handleApiV1Request(req, res, parsedUrl, {
    resolveAuthContext: resolveAuthContext || (async () => authContext),
    verifyCsrf: () => true,
    deps
  });
  let json = null;
  if (res.body) {
    try {
      json = JSON.parse(res.body);
    } catch (_) {}
  }
  return { handled, status: res.statusCode, headers: res.headers, body: res.body, json };
}

const superadminCtx = {
  actorType: 'admin',
  actor: { id: 'adm-1', username: 'admin', role: 'superadmin' },
  scope: orgScopeService.buildActorScope({ id: 'adm-1', username: 'admin', role: 'superadmin' }),
  usedCookieAuth: false
};

const cityMgrCtx = {
  actorType: 'admin',
  actor: { id: 'adm-2', username: 'cm_vns', role: 'city_manager', cityId: 'city-vns' },
  scope: orgScopeService.buildActorScope({ id: 'adm-2', username: 'cm_vns', role: 'city_manager', cityId: 'city-vns' }),
  usedCookieAuth: false
};

const staffCtx = {
  actorType: 'staff',
  actor: { id: 'stf-1', staffId: 'stf-1', staffCode: 'STF01', role: 'cleaner' },
  scope: orgScopeService.buildActorScope({ id: 'stf-1', staffId: 'stf-1', staffCode: 'STF01', role: 'cleaner' }),
  usedCookieAuth: false
};

async function run() {
  console.log('\n=== M2 Logging, Error Severity, Auth & Branding Contracts Suite ===');

  // 1. Logger level gating, output format & secret redaction
  {
    const prevLevel = process.env.LOG_LEVEL;
    try {
      delete process.env.LOG_LEVEL;
      const entriesInfo = [];
      const lInfo = logger.createLogger((e) => entriesInfo.push(e));
      lInfo.debug('should_be_suppressed', { a: 1 });
      lInfo.info('should_emit', { a: 2 });
      assert.strictEqual(entriesInfo.length, 1);
      assert.strictEqual(entriesInfo[0].event, 'should_emit');

      process.env.LOG_LEVEL = 'debug';
      const entriesDebug = [];
      const lDebug = logger.createLogger((e) => entriesDebug.push(e));
      lDebug.debug('debug_visible', {
        pgUrl: 'postgresql://dbuser:SuperSecretPass99@ep-weathered-frost-bi6gwflo.neon.tech/neondb?sslmode=require',
        legacyPg: 'postgres://u2:p2@host:5432/db',
        cloudUrl: 'cloudinary://123456:ApiSecretXYZ@mycloud',
        queryStr: 'https://example.com/cb?token=tok123&api_secret=sec456&password=pw789&safe=ok',
        cookieStr: 'cwp_adm_sess=adm_secret_tok; other=1',
        bearerStr: 'Authorization failed for Bearer eyJhbGciOiJIUzI1NiJ9.abc.def',
        errObj: new Error('Query failed on postgresql://u3:p3@ep-host/neondb?password=abc')
      });

      assert.strictEqual(entriesDebug.length, 1);
      const d = entriesDebug[0];
      assert.strictEqual(d.level, 'debug');
      assert.strictEqual(d.pgUrl, 'postgresql://[REDACTED]@ep-weathered-frost-bi6gwflo.neon.tech/neondb?sslmode=require');
      assert.strictEqual(d.legacyPg, 'postgresql://[REDACTED]@host:5432/db');
      assert.strictEqual(d.cloudUrl, 'cloudinary://[REDACTED]@mycloud');
      assert.ok(!d.queryStr.includes('tok123') && !d.queryStr.includes('sec456') && !d.queryStr.includes('pw789'));
      assert.ok(d.queryStr.includes('safe=ok'));
      assert.ok(!d.cookieStr.includes('adm_secret_tok'));
      assert.ok(!d.bearerStr.includes('eyJhbGciOiJIUzI1NiJ9'));
      assert.ok(!d.errObj.message.includes('u3:p3') && !d.errObj.message.includes('password=abc'));

      assert.strictEqual(logger.resolveLogFormat({ LOG_FORMAT: 'json' }), 'json');
      assert.strictEqual(logger.resolveLogFormat({ RAILWAY_ENVIRONMENT: 'production' }), 'json');
      assert.strictEqual(logger.resolveLogFormat({ NODE_ENV: 'development' }), 'pretty');
      const pretty = logger.formatPrettyEntry({ timestamp: '2026-12-26T00:00:00Z', level: 'info', event: 'boot_ok', requestId: 'req-1' });
      assert.ok(pretty.includes('INFO') && pretty.includes('boot_ok') && pretty.includes('req=req-1'));
    } finally {
      if (prevLevel === undefined) delete process.env.LOG_LEVEL;
      else process.env.LOG_LEVEL = prevLevel;
    }
    console.log('  PASS: 1. logger debug gating, formats & PG/Cloudinary/query/cookie/Bearer redaction');
  }

  // 2. Public branding endpoint: allowlist, ETag 304, DB fallback, SVG & URL tightening
  {
    const mockSettingsRepo = {
      async getAppSetting() {
        return {
          version: 4,
          actor: 'superadmin_secret_user',
          updatedAt: '2026-12-26T00:00:00Z',
          history: [{ version: 3 }],
          appIcon: 'https://res.cloudinary.com/cwp/image/upload/v1/app.png',
          headerLogo: 'https://res.cloudinary.com/cwp/image/upload/v1/header.png',
          loginLogo: 'https://res.cloudinary.com/cwp/image/upload/v1/bad.svg?x=1',
          darkLogo: 'https://evil.example.com/phish.png',
          compactMark: 'https://res.cloudinary.com/cwp/raw/upload/v1/raw.png'
        };
      }
    };

    const res200 = await callV1('GET', '/api/v1/branding/public', {
      authContext: null,
      deps: { settingsRepo: mockSettingsRepo }
    });
    assert.strictEqual(res200.status, 200);
    assert.strictEqual(res200.headers['cache-control'], 'no-cache');
    assert.strictEqual(res200.headers['etag'], '"branding-v4"');
    const data = res200.json.data;
    assert.deepStrictEqual(
      Object.keys(data).sort(),
      ['appIcon', 'compactMark', 'customSlots', 'darkLogo', 'headerLogo', 'loginLogo', 'version']
    );
    assert.strictEqual(data.version, 4);
    assert.strictEqual(data.appIcon, 'https://res.cloudinary.com/cwp/image/upload/v1/app.png');
    assert.strictEqual(data.headerLogo, 'https://res.cloudinary.com/cwp/image/upload/v1/header.png');
    // Invalid SVG, evil domain, and /raw/upload/ must fall back cleanly
    assert.strictEqual(data.loginLogo, data.headerLogo);
    assert.strictEqual(data.darkLogo, data.headerLogo);
    assert.strictEqual(data.compactMark, data.appIcon);
    assert.deepStrictEqual(data.customSlots, ['appIcon', 'headerLogo']);

    // ETag conditional 304
    const res304 = await callV1('GET', '/api/v1/branding/public', {
      authContext: null,
      headers: { 'if-none-match': '"branding-v4"' },
      deps: { settingsRepo: mockSettingsRepo }
    });
    assert.strictEqual(res304.status, 304);
    assert.strictEqual(res304.headers['etag'], '"branding-v4"');
    assert.strictEqual(res304.headers['cache-control'], 'no-cache');
    assert.strictEqual(res304.body, '');

    // DB unavailable fallback
    const brokenRepo = {
      async getAppSetting() {
        throw new Error('ECONNREFUSED postgresql://user:pass@ep-host/neondb');
      }
    };
    const resFallback = await callV1('GET', '/api/v1/branding/public', {
      authContext: null,
      deps: { settingsRepo: brokenRepo }
    });
    assert.strictEqual(resFallback.status, 200);
    assert.strictEqual(resFallback.json.data.version, 0);
    assert.strictEqual(resFallback.json.data.appIcon, '/cwp-logo.png');
    assert.deepStrictEqual(resFallback.json.data.customSlots, []);

    // SVG upload rejection in appBrandingService.update & transform/subpath URL rejection in safe()
    assert.strictEqual(appBrandingService.safe('https://res.cloudinary.com/cwp/image/upload/f_svg/v1/logo.png'), null);
    assert.strictEqual(appBrandingService.safe('https://res.cloudinary.com/cwp/image/upload/w_256,f_svg,q_auto/v1/logo.png'), null);
    assert.strictEqual(appBrandingService.safe('https://res.cloudinary.com/cwp/image/upload/v1/logo.svg/subpath'), null);
    assert.strictEqual(appBrandingService.safe('https://res.cloudinary.com/cwp/image/upload/image/svg+xml/logo'), null);

    const svgBase64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    await assert.rejects(
      () => appBrandingService.update(
        { slot: 'headerLogo', image: `data:image/svg+xml;base64,${svgBase64}`, expectedVersion: 0, actor: 'admin' },
        { async getAppSetting() { return { version: 0 }; } },
        { isCloudinaryConfigured: () => true }
      ),
      (err) => err.statusCode === 400
    );

    console.log('  PASS: 2. /api/v1/branding/public (allowlist, ETag 304, DB fallback, SVG & URL tightening)');
  }

  // 3. Authenticated /api/v1/branding & /history RBAC
  {
    const mockSettingsRepo = { async getAppSetting() { return { version: 1, history: [] }; } };
    const logs = [];
    const spyLogger = logger.createLogger((e) => logs.push(e), { level: 'debug' });

    const unauth = await callV1('GET', '/api/v1/branding', {
      authContext: null,
      deps: { settingsRepo: mockSettingsRepo, logger: spyLogger }
    });
    assert.strictEqual(unauth.status, 401);

    const staffDenied = await callV1('GET', '/api/v1/branding', {
      authContext: staffCtx,
      deps: { settingsRepo: mockSettingsRepo, logger: spyLogger }
    });
    assert.strictEqual(staffDenied.status, 403);
    assert.ok(logs.some((e) => e.level === 'audit' && e.event === 'authorization_denied'));

    const adminOk = await callV1('GET', '/api/v1/branding', {
      authContext: cityMgrCtx,
      deps: { settingsRepo: mockSettingsRepo, logger: spyLogger }
    });
    assert.strictEqual(adminOk.status, 200);

    const cmHistoryDenied = await callV1('GET', '/api/v1/branding/history', {
      authContext: cityMgrCtx,
      deps: { settingsRepo: mockSettingsRepo, logger: spyLogger }
    });
    assert.strictEqual(cmHistoryDenied.status, 403);

    const superHistoryOk = await callV1('GET', '/api/v1/branding/history', {
      authContext: superadminCtx,
      deps: { settingsRepo: mockSettingsRepo, logger: spyLogger }
    });
    assert.strictEqual(superHistoryOk.status, 200);

    console.log('  PASS: 3. /api/v1/branding enforces 401 unauth, 403 staff, 200 admin, superadmin on /history');
  }

  // 4. Error severity classification & 500 error sanitization in router.js
  {
    const logs = [];
    const spyLogger = logger.createLogger((e) => logs.push(e), { level: 'debug' });

    // 4a. Unauthenticated /api/v1/auth/session returning null -> debug, NOT error
    const probeNull = await callV1('GET', '/api/v1/auth/session', {
      authContext: null,
      deps: { logger: spyLogger }
    });
    assert.strictEqual(probeNull.status, 401);
    assert.strictEqual(logs[logs.length - 1].level, 'debug');
    assert.strictEqual(logs[logs.length - 1].event, 'auth_session_probe_unauthenticated');

    // 4b. Unauthenticated /api/v1/workforce/me/today throwing 401 without Bearer -> debug, NOT error
    const probeThrow = await callV1('GET', '/api/v1/workforce/me/today', {
      resolveAuthContext: async () => {
        throw Object.assign(new Error('Unauthorized'), { statusCode: 401, code: 'UNAUTHORIZED' });
      },
      deps: { logger: spyLogger }
    });
    assert.strictEqual(probeThrow.status, 401);
    assert.strictEqual(logs[logs.length - 1].level, 'debug');
    assert.strictEqual(logs[logs.length - 1].event, 'auth_session_probe_unauthenticated');

    // 4c. Invalid Bearer token on /api/v1/auth/session -> warn
    const badBearer = await callV1('GET', '/api/v1/auth/session', {
      headers: { authorization: 'Bearer invalid-tok-123' },
      resolveAuthContext: async () => {
        throw Object.assign(new Error('Invalid Bearer token'), { statusCode: 401, code: 'UNAUTHORIZED' });
      },
      deps: { logger: spyLogger }
    });
    assert.strictEqual(badBearer.status, 401);
    assert.strictEqual(logs[logs.length - 1].level, 'warn');
    assert.strictEqual(logs[logs.length - 1].event, 'api_v1_auth_rejected');

    // 4d. Non-probe unauthenticated route -> warn
    const nonProbe401 = await callV1('GET', '/api/v1/crm/customers', {
      resolveAuthContext: async () => {
        throw Object.assign(new Error('Unauthorized'), { statusCode: 401, code: 'UNAUTHORIZED' });
      },
      deps: { logger: spyLogger }
    });
    assert.strictEqual(nonProbe401.status, 401);
    assert.strictEqual(logs[logs.length - 1].level, 'warn');

    // 4e. 403 -> audit
    const err403 = await callV1('GET', '/api/v1/crm/customers', {
      resolveAuthContext: async () => {
        throw Object.assign(new Error('Forbidden'), { statusCode: 403, code: 'FORBIDDEN' });
      },
      deps: { logger: spyLogger }
    });
    assert.strictEqual(err403.status, 403);
    assert.strictEqual(logs[logs.length - 1].level, 'audit');
    assert.strictEqual(logs[logs.length - 1].event, 'authorization_denied');

    // 4f. 400 -> info, 429 -> warn
    await callV1('GET', '/api/v1/crm/customers', {
      resolveAuthContext: async () => {
        throw Object.assign(new Error('Bad filter'), { statusCode: 400, code: 'BAD_REQUEST' });
      },
      deps: { logger: spyLogger }
    });
    assert.strictEqual(logs[logs.length - 1].level, 'info');
    assert.strictEqual(logs[logs.length - 1].event, 'api_v1_client_error');

    await callV1('GET', '/api/v1/crm/customers', {
      resolveAuthContext: async () => {
        throw Object.assign(new Error('Too many requests'), { statusCode: 429, code: 'RATE_LIMITED' });
      },
      deps: { logger: spyLogger }
    });
    assert.strictEqual(logs[logs.length - 1].level, 'warn');
    assert.strictEqual(logs[logs.length - 1].event, 'api_v1_rate_limited');

    // 4g. 500 -> error + sanitized HTTP JSON response + requestId propagation
    const err500 = await callV1('GET', '/api/v1/crm/customers', {
      headers: { 'x-request-id': 'req-sanitize-check-01' },
      resolveAuthContext: async () => {
        throw Object.assign(
          new Error('SELECT password_hash FROM admin_users failed on postgresql://u:p@ep-host/neondb'),
          { statusCode: 500, code: '42P01', details: { sql: 'SELECT * FROM secrets' } }
        );
      },
      deps: { logger: spyLogger }
    });
    assert.strictEqual(err500.status, 500);
    assert.strictEqual(err500.headers['x-request-id'], 'req-sanitize-check-01');
    assert.strictEqual(err500.json.success, false);
    assert.strictEqual(err500.json.meta.requestId, 'req-sanitize-check-01');
    assert.ok(err500.json.meta.timestamp);
    assert.strictEqual(err500.json.error.code, 'INTERNAL_ERROR');
    assert.strictEqual(err500.json.error.details, undefined);
    assert.ok(!err500.body.includes('SELECT'));
    assert.ok(!err500.body.includes('postgresql://'));
    assert.strictEqual(logs[logs.length - 1].level, 'error');
    assert.strictEqual(logs[logs.length - 1].event, 'api_v1_request_error');
    assert.ok(!logs[logs.length - 1].error.message.includes('u:p@'));

    console.log('  PASS: 4. Router error classification (debug/info/warn/audit/error) & 500 sanitization');
  }

  // 5. Transient DB session error -> 503 SERVICE_UNAVAILABLE + cookie proxy checks
  {
    const reqCookie = createMockReq('GET', '/api/v1/auth/session', {
      headers: { cookie: `${adminSecurityService.COOKIE_SESSION}=adm_tok_123` }
    });
    const authRes = await securityPolicyService.authenticateRequest(
      reqCookie,
      { actor: 'admin_or_staff', readOnly: true },
      null,
      {
        resolveAdminSession: async () => {
          const err = new Error('Session store temporarily unavailable');
          err.isTransientSessionError = true;
          throw err;
        },
        resolveStaffSession: async () => null
      }
    );
    assert.strictEqual(authRes.ok, false);
    assert.strictEqual(authRes.status, 503);
    assert.strictEqual(authRes.code, 'SERVICE_UNAVAILABLE');

    // End-to-end through handleApiV1Request simulating server.js propagating authRes.status/code
    const logs = [];
    const spyLogger = logger.createLogger((e) => logs.push(e), { level: 'debug' });
    const http503 = await callV1('GET', '/api/v1/auth/session', {
      headers: { cookie: `${adminSecurityService.COOKIE_SESSION}=adm_tok_123` },
      resolveAuthContext: async (r) => {
        const a = await securityPolicyService.authenticateRequest(
          r,
          { actor: 'admin_or_staff', readOnly: true },
          null,
          {
            resolveAdminSession: async () => {
              const e = new Error('ECONNREFUSED');
              e.isTransientSessionError = true;
              throw e;
            },
            resolveStaffSession: async () => null
          }
        );
        if (!a.ok) {
          const err = new Error(a.error);
          err.statusCode = a.status;
          err.code = a.code;
          throw err;
        }
        return a;
      },
      deps: { logger: spyLogger }
    });
    assert.strictEqual(http503.status, 503);
    assert.strictEqual(http503.json.error.code, 'SERVICE_UNAVAILABLE');
    assert.strictEqual(logs[logs.length - 1].level, 'error');

    // Proxy HTTPS & cookie attribute isolation checks
    assert.strictEqual(adminSecurityService.isHttpsRequest({ headers: { 'x-forwarded-proto': 'https, http' }, socket: {} }), true);
    assert.strictEqual(adminSecurityService.isHttpsRequest({ headers: { 'x-forwarded-proto': 'http' }, socket: {} }), false);
    const admCookie = adminSecurityService.buildCookieHeader(adminSecurityService.COOKIE_SESSION, 'tok1', {
      httpOnly: true,
      sameSite: 'Lax',
      secure: false
    });
    assert.ok(admCookie.includes('HttpOnly') && admCookie.includes('Path=/') && admCookie.includes('SameSite=Lax') && !admCookie.includes('Secure'));
    assert.notStrictEqual(adminSecurityService.COOKIE_SESSION, securityPolicyService.STAFF_COOKIE_SESSION);
    assert.notStrictEqual(adminSecurityService.COOKIE_CSRF, securityPolicyService.STAFF_COOKIE_CSRF);

    console.log('  PASS: 5. 503 on transient DB session error & cookie/proxy isolation verified');
  }

  console.log('\nM2 Logging & Branding Contracts Suite Summary: 5 passed, 0 failed.\n');
}

run().catch((err) => {
  console.error('M2 test failed:', err);
  process.exit(1);
});
