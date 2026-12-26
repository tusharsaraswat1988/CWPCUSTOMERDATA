'use strict';

/**
 * Milestone M3 Verification Suite:
 * - jobRunnerService monotonic processingDurationMs vs setupDurationMs & zero-record success
 * - jobExecutionLogsRepo.recoverStaleRunningJobs()
 * - dccSchedulerService dedicated direct-client advisory locks, env toggles, & stopSchedulers()
 * - mediaUploadService status classification & fail-closed 503 in prod/require-persistent-media
 * - server.js /health/live, /health/ready, /health, /ready, /api/v1/branding/public, /api/v1/branding,
 *   domain isolation, startup banner truthfulness, JSON mode, & graceful SIGTERM shutdown
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

process.env.NODE_ENV = 'test';

const ROOT = path.resolve(__dirname, '..');
const jobRunnerService = require('../services/jobRunnerService');
const jobExecutionLogsRepo = require('../db/repositories/jobExecutionLogsRepo');
const dccSchedulerService = require('../services/dccSchedulerService');
const mediaUploadService = require('../services/mediaUploadService');
const seoConfig = require('../services/seoConfig');

// Valid 1x1 PNG bytes for media upload tests
const TINY_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function httpGetJson(port, urlPath) {
  return httpRequestJson(port, { method: 'GET', urlPath });
}

function httpRequestJson(port, { method = 'GET', urlPath, headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const reqHeaders = { ...headers };
    let payload = null;
    if (body !== null && body !== undefined) {
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      if (!reqHeaders['Content-Type']) reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: reqHeaders
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(raw); } catch (_) {}
          resolve({ statusCode: res.statusCode, headers: res.headers, body: raw, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function run() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`PASS: ${name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL: ${name}\n  -> ${err.stack || err.message}`);
    }
  }

  // -------------------------------------------------------------------------
  // 1. jobRunnerService timing separation & zero-record success
  // -------------------------------------------------------------------------
  await test('jobRunnerService separates setupDurationMs from processingDurationMs and handles zero-record runs', async () => {
    const events = [];
    const mockLogger = {
      info: (ev, details) => events.push({ level: 'info', ev, details }),
      warn: (ev, details) => events.push({ level: 'warn', ev, details }),
      error: (ev, details) => events.push({ level: 'error', ev, details })
    };

    const repoCalls = [];
    const mockRepo = {
      async isJobExecutionLogsTableReady() {
        await new Promise((r) => setTimeout(r, 30));
        return true;
      },
      async startJobRun(payload) {
        await new Promise((r) => setTimeout(r, 30));
        repoCalls.push({ op: 'start', payload });
        return { id: 'run-timing-1', ...payload };
      },
      async finishJobRun(id, payload) {
        repoCalls.push({ op: 'finish', id, payload });
        return { id, ...payload };
      }
    };

    const tracked = await jobRunnerService.runTrackedJob(
      'dcc_timing_test',
      async () => {
        // Verify job_started was already logged AFTER startJobRun finished
        assert.strictEqual(repoCalls.length, 1, 'startJobRun must finish before fn() executes');
        assert.strictEqual(events[0].ev, 'job_started', 'job_started must fire after startJobRun');
        await new Promise((r) => setTimeout(r, 20));
        return [];
      },
      { jobLogsRepo: mockRepo, log: mockLogger }
    );

    assert.strictEqual(tracked.success, true);
    assert.strictEqual(tracked.recordsProcessed, 0);
    assert.ok(tracked.setupDurationMs >= 45, `Expected setupDurationMs >= 45ms, got ${tracked.setupDurationMs}`);
    assert.ok(tracked.processingDurationMs >= 15 && tracked.processingDurationMs < tracked.setupDurationMs + 30,
      `Expected processingDurationMs (~20ms) separate from setupDurationMs (${tracked.setupDurationMs}ms), got ${tracked.processingDurationMs}`);
    assert.strictEqual(tracked.durationMs, tracked.processingDurationMs);
    assert.ok(tracked.totalDurationMs >= tracked.setupDurationMs + tracked.processingDurationMs - 2);

    const finishCall = repoCalls.find((c) => c.op === 'finish');
    assert.ok(finishCall);
    assert.strictEqual(finishCall.payload.status, 'succeeded');
    assert.strictEqual(finishCall.payload.recordsProcessed, 0);
    assert.strictEqual(finishCall.payload.durationMs, tracked.processingDurationMs);

    const succeededLog = events.find((e) => e.ev === 'job_succeeded');
    assert.ok(succeededLog);
    assert.strictEqual(succeededLog.details.durationMs, tracked.processingDurationMs);
    assert.strictEqual(succeededLog.details.setupDurationMs, tracked.setupDurationMs);
    assert.strictEqual(succeededLog.details.processingDurationMs, tracked.processingDurationMs);
  });

  // -------------------------------------------------------------------------
  // 2. jobExecutionLogsRepo.recoverStaleRunningJobs
  // -------------------------------------------------------------------------
  await test('jobExecutionLogsRepo.recoverStaleRunningJobs marks stale running rows as failed cleanly', async () => {
    const mockClientNotReady = {
      query: async () => ({ rows: [{ exists: false }] })
    };
    const resNotReady = await jobExecutionLogsRepo.recoverStaleRunningJobs({ maxAgeMinutes: 30 }, mockClientNotReady);
    assert.strictEqual(resNotReady.recoveredCount, 0);

    const queries = [];
    const mockClientReady = {
      query: async (sql, params) => {
        queries.push({ sql, params });
        if (/to_regclass/i.test(sql)) {
          return { rows: [{ exists: true }] };
        }
        return {
          rows: [
            { id: 'stale-1', job_name: 'dcc_startup_catchup', status: 'failed', error_summary: 'abandoned_stale_run_recovered' }
          ]
        };
      }
    };
    const resRecovered = await jobExecutionLogsRepo.recoverStaleRunningJobs({ maxAgeMinutes: 45 }, mockClientReady);
    assert.strictEqual(resRecovered.recoveredCount, 1);
    const sel = queries[1];
    assert.ok(/FROM\s+public\.job_execution_logs/i.test(sel.sql));
    assert.deepStrictEqual(sel.params, [45, null]);
    const upd = queries[2];
    assert.ok(/SET\s+status\s*=\s*'failed'/i.test(upd.sql));
    assert.ok(/error_summary\s*=\s*'abandoned_stale_run_recovered'/i.test(upd.sql));
    assert.ok(/stale_running_recovered/.test(upd.sql));
    assert.deepStrictEqual(upd.params, [['stale-1']]);
  });

  // -------------------------------------------------------------------------
  // 3. dccSchedulerService dedicated direct-client advisory locks, toggles & shutdown
  // -------------------------------------------------------------------------
  await test('dccSchedulerService uses dedicated direct client for advisory locks and unlocks/closes on completion or error', async () => {
    const lockEvents = [];
    let endedCount = 0;
    const mockDirectClient = {
      on: () => {},
      connect: async () => { lockEvents.push('connect'); },
      query: async (sql, params) => {
        lockEvents.push({ sql, params });
        if (/pg_try_advisory_lock/i.test(sql)) return { rows: [{ locked: true }] };
        if (/pg_advisory_unlock/i.test(sql)) return { rows: [{ unlocked: true }] };
        return { rows: [] };
      },
      end: async () => {
        endedCount++;
        lockEvents.push('end');
      }
    };
    const mockDb = {
      createDirectClient: () => mockDirectClient,
      query: async () => { throw new Error('Pool query must NOT be used for advisory lock when createDirectClient exists'); }
    };

    const out = await dccSchedulerService.withAdvisoryLock(
      'cwp_test_lock',
      'Test Lock',
      async () => 'done',
      { db: mockDb }
    );
    assert.strictEqual(out.skippedLock, false);
    assert.strictEqual(out.result, 'done');
    assert.strictEqual(endedCount, 1);
    assert.strictEqual(lockEvents[0], 'connect');
    assert.ok(/pg_try_advisory_lock/.test(lockEvents[1].sql));
    assert.ok(/pg_advisory_unlock/.test(lockEvents[2].sql));
    assert.strictEqual(lockEvents[3], 'end');

    // Contended lock: skips fn(), does not call unlock, still ends client
    lockEvents.length = 0;
    endedCount = 0;
    const contendedClient = {
      ...mockDirectClient,
      query: async (sql) => {
        lockEvents.push(sql);
        return { rows: [{ locked: false }] };
      }
    };
    const skipped = await dccSchedulerService.withAdvisoryLock(
      'cwp_test_lock',
      'Contended Lock',
      async () => { throw new Error('Should not run when lock is held'); },
      { db: { createDirectClient: () => contendedClient } }
    );
    assert.strictEqual(skipped.skippedLock, true);
    assert.strictEqual(endedCount, 1);
    assert.ok(!lockEvents.some((s) => typeof s === 'string' && /pg_advisory_unlock/.test(s)));
  });

  await test('dccSchedulerService env toggles & stopSchedulers graceful cleanup', async () => {
    const testCfg = dccSchedulerService.getSchedulerConfig({ NODE_ENV: 'test' });
    assert.strictEqual(testCfg.schedulerEnabled, false);
    assert.strictEqual(testCfg.startupCatchupEnabled, false);
    assert.strictEqual(testCfg.autoVerifyEnabled, false);

    const devCfg = dccSchedulerService.getSchedulerConfig({ NODE_ENV: 'development' });
    assert.strictEqual(devCfg.schedulerEnabled, true);
    assert.strictEqual(devCfg.startupCatchupEnabled, true);
    assert.strictEqual(devCfg.autoVerifyEnabled, true);

    const disabledCatchup = dccSchedulerService.getSchedulerConfig({
      NODE_ENV: 'production',
      DCC_STARTUP_CATCHUP_ENABLED: 'false',
      AUTO_VERIFY_JOBS_ENABLED: 'false'
    });
    assert.strictEqual(disabledCatchup.schedulerEnabled, true);
    assert.strictEqual(disabledCatchup.startupCatchupEnabled, false);
    assert.strictEqual(disabledCatchup.autoVerifyEnabled, false);

    let inFlightFinished = false;
    const t = setTimeout(() => {}, 60000);
    dccSchedulerService.trackTimer(t, false);
    dccSchedulerService.trackJobPromise(
      new Promise((resolve) => setTimeout(() => { inFlightFinished = true; resolve(); }, 40))
    );
    const stopRes = await dccSchedulerService.stopSchedulers({ timeoutMs: 1000 });
    assert.strictEqual(stopRes.stopped, true);
    assert.strictEqual(inFlightFinished, true);
    assert.strictEqual(dccSchedulerService.getSchedulerState().activeTimeouts, 0);
    assert.strictEqual(dccSchedulerService.getSchedulerState().inFlightCount, 0);
  });

  // -------------------------------------------------------------------------
  // 4. mediaUploadService classification & fail-closed behavior
  // -------------------------------------------------------------------------
  await test('mediaUploadService classifies status accurately and fails closed (503) in production/strict mode', async () => {
    const devUnconf = mediaUploadService.getMediaStorageStatus({ NODE_ENV: 'development' });
    assert.strictEqual(devUnconf.state, 'optional_not_configured');
    assert.strictEqual(devUnconf.configured, false);
    assert.strictEqual(devUnconf.fallbackMode, 'local_uploads');

    const prodUnconf = mediaUploadService.getMediaStorageStatus({ NODE_ENV: 'production' });
    assert.strictEqual(prodUnconf.state, 'missing_required');
    assert.strictEqual(prodUnconf.configured, false);
    assert.strictEqual(prodUnconf.fallbackMode, 'fail_closed');

    const strictUnconf = mediaUploadService.getMediaStorageStatus({ NODE_ENV: 'development', REQUIRE_PERSISTENT_MEDIA: 'true' });
    assert.strictEqual(strictUnconf.state, 'missing_required');
    assert.strictEqual(strictUnconf.requirePersistent, true);

    const conf = mediaUploadService.getMediaStorageStatus({
      NODE_ENV: 'production',
      CLOUDINARY_URL: 'cloudinary://123:abc@demo'
    });
    assert.strictEqual(conf.state, 'configured');
    assert.strictEqual(conf.configured, true);
    assert.strictEqual(conf.fallbackMode, null);

    const origEnv = { ...process.env };
    const origUpload = mediaUploadService.cloudinary.uploader.upload;
    try {
      delete process.env.CLOUDINARY_URL;
      delete process.env.CLOUDINARY_CLOUD_NAME;
      delete process.env.CLOUDINARY_API_KEY;
      delete process.env.CLOUDINARY_API_SECRET;
      delete process.env.CLOUD_NAME;
      delete process.env.API_KEY;
      delete process.env.API_SECRET;

      // 4a. Production unconfigured -> 503 PERSISTENT_MEDIA_UNAVAILABLE
      process.env.NODE_ENV = 'production';
      await assert.rejects(
        () => mediaUploadService.uploadToCloudinary({ base64: TINY_PNG_BASE64, mimeType: 'image/png' }),
        (err) => err.statusCode === 503 && err.code === 'PERSISTENT_MEDIA_UNAVAILABLE'
      );

      // 4b. Production configured, upload fails twice -> 503 PERSISTENT_MEDIA_UNAVAILABLE (no local fallback!)
      process.env.CLOUDINARY_URL = 'cloudinary://123:abc@demo';
      let uploadAttempts = 0;
      mediaUploadService.cloudinary.uploader.upload = async () => {
        uploadAttempts++;
        throw new Error('simulated cloudinary outage');
      };
      await assert.rejects(
        () => mediaUploadService.uploadToCloudinary({ base64: TINY_PNG_BASE64, mimeType: 'image/png' }),
        (err) => err.statusCode === 503 && err.code === 'PERSISTENT_MEDIA_UNAVAILABLE'
      );
      assert.strictEqual(uploadAttempts, 2, 'Primary + retry upload should both be attempted before fail-closed 503');

      // 4c. REQUIRE_PERSISTENT_MEDIA=true in development also fails closed
      process.env.NODE_ENV = 'development';
      process.env.REQUIRE_PERSISTENT_MEDIA = 'true';
      delete process.env.CLOUDINARY_URL;
      await assert.rejects(
        () => mediaUploadService.uploadToCloudinary({ base64: TINY_PNG_BASE64, mimeType: 'image/png' }),
        (err) => err.statusCode === 503 && err.code === 'PERSISTENT_MEDIA_UNAVAILABLE'
      );

      // 4d. Local dev unconfigured falls back to uploads/ and test cleans up file
      delete process.env.REQUIRE_PERSISTENT_MEDIA;
      const localUrl = await mediaUploadService.uploadToCloudinary({ base64: TINY_PNG_BASE64, mimeType: 'image/png' });
      assert.ok(localUrl.startsWith('/uploads/'));
      const savedPath = path.join(mediaUploadService.UPLOADS_DIR, path.basename(localUrl));
      assert.ok(fs.existsSync(savedPath), 'Local fallback file should exist before cleanup');
      fs.unlinkSync(savedPath);
    } finally {
      mediaUploadService.cloudinary.uploader.upload = origUpload;
      process.env = origEnv;
    }
  });

  // -------------------------------------------------------------------------
  // 5. seoConfig domain compatibility
  // -------------------------------------------------------------------------
  await test('seoConfig.getDomain preserves cwpdetailers.in default for SEO/sitemap compatibility', async () => {
    const origCustom = process.env.CUSTOM_DOMAIN;
    const origRailway = process.env.RAILWAY_PUBLIC_DOMAIN;
    const origPub = process.env.PUBLIC_BASE_URL;
    try {
      delete process.env.CUSTOM_DOMAIN;
      delete process.env.RAILWAY_PUBLIC_DOMAIN;
      delete process.env.PUBLIC_BASE_URL;
      assert.strictEqual(seoConfig.getDomain(), 'cwpdetailers.in');
      assert.strictEqual(seoConfig.getBaseUrl(), 'https://cwpdetailers.in');
    } finally {
      if (origCustom !== undefined) process.env.CUSTOM_DOMAIN = origCustom; else delete process.env.CUSTOM_DOMAIN;
      if (origRailway !== undefined) process.env.RAILWAY_PUBLIC_DOMAIN = origRailway; else delete process.env.RAILWAY_PUBLIC_DOMAIN;
      if (origPub !== undefined) process.env.PUBLIC_BASE_URL = origPub; else delete process.env.PUBLIC_BASE_URL;
    }
  });

  // -------------------------------------------------------------------------
  // 6. Live HTTP /health/live, /health/ready (503 when DB unconfigured), /api/v1/branding/public & banner
  // -------------------------------------------------------------------------
  await test('Live server (unconfigured DB) exposes /health/live (200), /health/ready (503), /api/v1/branding/public (200), & sanitized banner', async () => {
    const port = 5991;
    const logs = [];
    const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        NODE_ENV: 'test',
        LOG_FORMAT: 'pretty',
        DATABASE_URL: '',
        DATABASE_URL_UNPOOLED: '',
        DB_DEV_DATABASE_URL: '',
        DB_DEV_DATABASE_URL_UNPOOLED: '',
        CLOUDINARY_URL: '',
        CLOUDINARY_CLOUD_NAME: '',
        CLOUDINARY_API_KEY: '',
        CLOUDINARY_API_SECRET: '',
        ADMIN_PASSWORD: 'TestAdminSecretValue!1',
        DCC_SCHEDULER_ENABLED: 'false'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', (d) => logs.push(d.toString()));
    child.stderr.on('data', (d) => logs.push(d.toString()));

    try {
      let live = null;
      for (let i = 0; i < 40; i++) {
        try {
          live = await httpGetJson(port, '/health/live');
          break;
        } catch (_) {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      assert.ok(live, 'Server did not respond on /health/live');
      assert.strictEqual(live.statusCode, 200);
      assert.strictEqual(live.json.status, 'ok');
      assert.strictEqual(live.json.liveness, 'alive');
      assert.ok(!live.body.includes('cwpdetailers.in'), '/health/live must not leak cwpdetailers.in');
      assert.ok(!live.body.includes('neon.tech'), '/health/live must not expose DB hostnames');

      const ready = await httpGetJson(port, '/health/ready');
      assert.strictEqual(ready.statusCode, 503);
      assert.strictEqual(ready.json.status, 'not_ready');
      assert.strictEqual(ready.json.schemaReady, false);
      assert.strictEqual(ready.json.checks.schema, 'not_verified');
      assert.ok(!ready.body.includes('cwpdetailers.in'));

      const health = await httpGetJson(port, '/health');
      assert.strictEqual(health.statusCode, 200);
      assert.strictEqual(health.json.liveness, 'alive');
      assert.strictEqual(health.json.readiness, 'not_ready');
      assert.strictEqual(health.json.endpoint, `http://localhost:${port}`);
      assert.ok(!health.body.includes('cwpdetailers.in'), 'Local dev /health must not expose cwpdetailers.in');
      assert.ok(!health.body.includes('TestAdminSecretValue'), 'Health must never expose secrets');

      // Pre-login public branding -> 200 unauthenticated
      const pubBrand = await httpGetJson(port, '/api/v1/branding/public');
      assert.strictEqual(pubBrand.statusCode, 200);
      assert.strictEqual(pubBrand.json.success, true);
      assert.strictEqual(pubBrand.json.data.appIcon, '/cwp-logo.png');

      // Admin branding -> 401 unauthenticated
      const admBrand = await httpGetJson(port, '/api/v1/branding');
      assert.strictEqual(admBrand.statusCode, 401);

      // Auth session probe -> 401 unauthenticated
      const sessProbe = await httpGetJson(port, '/api/v1/auth/session');
      assert.strictEqual(sessProbe.statusCode, 401);

      // Verify banner honesty & zero secret leakage
      const output = logs.join('');
      assert.ok(!output.includes('[OK] Cloudinary Status: Pending Environment Variables'), 'False [OK] Cloudinary line must be gone');
      assert.ok(output.includes('[INFO] Media Storage'), 'Banner must show truthful [INFO] Media Storage');
      assert.ok(!output.includes('https://cwpdetailers.in'), 'Local dev banner must not show https://cwpdetailers.in');
      assert.ok(!output.includes('TestAdminSecretValue'), 'Banner must never print ADMIN_PASSWORD');
    } finally {
      const termResult = await new Promise((resolve) => {
        child.once('exit', (code, signal) => resolve({ code, signal }));
        child.kill('SIGTERM');
        setTimeout(() => resolve({ code: 'timeout', signal: null }), 4000);
      });
      assert.ok(
        termResult.code === 0 || (process.platform === 'win32' && termResult.signal === 'SIGTERM'),
        `Expected clean SIGTERM exit, got code=${termResult.code} signal=${termResult.signal}`
      );
    }
  });

  // -------------------------------------------------------------------------
  // 7. Live server with DB-DEV (.env) + --trace-warnings + LOG_FORMAT=json
  // -------------------------------------------------------------------------
  await test('Live server in development with DB-DEV emits 0 SSL warnings, passes /health/ready (200), and supports LOG_FORMAT=json', async () => {
    const envPath = path.join(ROOT, '.env');
    if (!fs.existsSync(envPath)) {
      console.log('  INFO: Skipping live DB-DEV server test (.env not present)');
      return;
    }
    const envContent = fs.readFileSync(envPath, 'utf8');
    const dbLine = envContent.split(/\r?\n/).find((l) => l.trim().startsWith('DATABASE_URL='));
    if (!dbLine) {
      console.log('  INFO: Skipping live DB-DEV server test (DATABASE_URL not in .env)');
      return;
    }
    const rawDbVal = dbLine.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
    const dbHost = new URL(rawDbVal).hostname;
    assert.ok(dbHost.includes('ep-weathered-frost-bi6gwflo'), `Refusing non-DB-DEV host: ${dbHost}`);

    const port = 5995;
    const logs = [];
    const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        NODE_ENV: 'development',
        LOG_FORMAT: 'json',
        NODE_OPTIONS: '--trace-warnings',
        DCC_SCHEDULER_ENABLED: 'false'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', (d) => logs.push(d.toString()));
    child.stderr.on('data', (d) => logs.push(d.toString()));

    try {
      let ready = null;
      for (let i = 0; i < 60; i++) {
        try {
          ready = await httpGetJson(port, '/health/ready');
          break;
        } catch (_) {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      assert.ok(ready, 'Live DB-DEV server did not respond on /health/ready');
      assert.strictEqual(ready.statusCode, 200);
      assert.strictEqual(ready.json.schemaReady, true);
      assert.strictEqual(ready.json.schemaState, 'compatible');
      assert.strictEqual(ready.json.checks.schema, 'ready');
      assert.ok(!ready.body.includes('ep-weathered-frost'), '/health/ready must not expose DB hostname');
      assert.ok(!ready.body.includes('cwpdetailers.in'), 'Local dev /health/ready must not expose cwpdetailers.in');

      const pubBrand = await httpGetJson(port, '/api/v1/branding/public');
      assert.strictEqual(pubBrand.statusCode, 200);

      const combined = logs.join('');
      assert.ok(!/SECURITY WARNING:\s*The SSL modes/i.test(combined), `SSL warning emitted:\n${combined}`);
      assert.ok(!/cwpdetailers\.in/.test(combined), 'JSON startup log in local dev must not leak cwpdetailers.in');
      const jsonLine = combined.split(/\r?\n/).find((l) => l.includes('"event":"server_started"'));
      assert.ok(jsonLine, 'Expected structured JSON server_started log entry');
      const parsedLog = JSON.parse(jsonLine);
      assert.strictEqual(parsedLog.event, 'server_started');
      assert.strictEqual(parsedLog.database.schemaReady, true);
      assert.ok(parsedLog.timings && typeof parsedLog.timings.totalStartupMs === 'number');
    } finally {
      child.kill('SIGTERM');
    }
  });

  // -------------------------------------------------------------------------
  // 8. Transient DB error in resolveAdminSession / resolveStaffSession -> 503
  // -------------------------------------------------------------------------
  await test('resolveAdminSession & resolveStaffSession bubble transient DB error as 503 via securityPolicyService', async () => {
    const authService = require('../services/authService');
    const securityPolicyService = require('../services/securityPolicyService');
    const serverMod = require('../server');
    const origValidate = authService.validateSession;
    const origDbUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://u:p@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
    authService.validateSession = async () => {
      throw new Error('ECONNRESET simulated DB outage');
    };
    try {
      const mockReq = { headers: { cookie: 'cwp_adm_sess=adm_not_in_mem_tok' }, socket: {} };
      const authRes = await securityPolicyService.authenticateRequest(
        mockReq,
        { actor: 'admin', readOnly: true },
        null,
        {
          resolveAdminSession: serverMod.resolveAdminSession,
          resolveStaffSession: serverMod.resolveStaffSession
        }
      );
      assert.strictEqual(authRes.ok, false);
      assert.strictEqual(authRes.status, 503);
      assert.strictEqual(authRes.code, 'SERVICE_UNAVAILABLE');
    } finally {
      authService.validateSession = origValidate;
      if (origDbUrl !== undefined) process.env.DATABASE_URL = origDbUrl;
      else delete process.env.DATABASE_URL;
    }
  });

  // -------------------------------------------------------------------------
  // 9. isStaffSelfRoute auth fallback preserves 503/403 & only falls back on 401
  // -------------------------------------------------------------------------
  await test('isStaffSelfRoute (/api/v1/workforce/me/attendance) preserves 503 & 403 (inactive/CSRF) and falls back to admin only on 401 without Bearer', async () => {
    const authService = require('../services/authService');
    const repos = require('../db/repositories');
    const orgScopeService = require('../services/orgScopeService');
    const serverMod = require('../server');

    const origValidate = authService.validateSession;
    const origResolveScope = repos.orgAccess && repos.orgAccess.resolveActorScopeFromDb;
    const origDbUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://u:p@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';

    if (repos.orgAccess) {
      repos.orgAccess.resolveActorScopeFromDb = async (actor) => orgScopeService.buildActorScope(actor);
    }

    const adminTok = serverMod.createAdminSession();
    const staffTok = serverMod.createStaffSession('STF99', 'Test Cleaner', '9999999999');

    await new Promise((resolve) => serverMod.server.listen(0, '127.0.0.1', resolve));
    const port = serverMod.server.address().port;

    try {
      // 9a. Transient DB outage on cwp_stf_sess -> 503 SERVICE_UNAVAILABLE (must NOT fall back to admin, even if cwp_adm_sess is also present)
      let validateCalls = 0;
      authService.validateSession = async () => {
        validateCalls++;
        throw new Error('ECONNRESET simulated DB outage');
      };
      const res503 = await httpRequestJson(port, {
        method: 'GET',
        urlPath: '/api/v1/workforce/me/attendance',
        headers: { Cookie: `cwp_stf_sess=stf_transient_tok; cwp_adm_sess=${adminTok}` }
      });
      assert.strictEqual(res503.statusCode, 503, `Expected 503 on transient staff session error, got ${res503.statusCode}: ${res503.body}`);
      assert.strictEqual(res503.json.error.code, 'SERVICE_UNAVAILABLE');
      assert.strictEqual(validateCalls, 1, 'Must NOT fall back to admin after 503 staff auth failure');

      // 9b. Inactive staff user on cwp_stf_sess -> 403 FORBIDDEN with details.inactive=true (must NOT fall back to admin)
      validateCalls = 0;
      authService.validateSession = async () => {
        validateCalls++;
        return { valid: false, error: 'Staff account has been deactivated', inactive: true };
      };
      const resInactive = await httpRequestJson(port, {
        method: 'GET',
        urlPath: '/api/v1/workforce/me/attendance',
        headers: { Cookie: `cwp_stf_sess=stf_inactive_tok; cwp_adm_sess=${adminTok}` }
      });
      assert.strictEqual(resInactive.statusCode, 403, `Expected 403 on inactive staff, got ${resInactive.statusCode}: ${resInactive.body}`);
      assert.strictEqual(resInactive.json.error.code, 'FORBIDDEN');
      assert.strictEqual(resInactive.json.error.details && resInactive.json.error.details.inactive, true);
      assert.strictEqual(validateCalls, 1, 'Must NOT fall back to admin after 403 inactive staff failure');

      // 9c. Failed staff CSRF on mutation -> 403 FORBIDDEN (must NOT fall back to admin)
      const resCsrf = await httpRequestJson(port, {
        method: 'POST',
        urlPath: '/api/v1/workforce/me/attendance/checkin',
        headers: { Cookie: `cwp_stf_sess=${staffTok}; cwp_adm_sess=${adminTok}` },
        body: { attendanceDate: '2026-12-26' }
      });
      assert.strictEqual(resCsrf.statusCode, 403, `Expected 403 on missing staff CSRF, got ${resCsrf.statusCode}: ${resCsrf.body}`);
      assert.strictEqual(resCsrf.json.error.code, 'FORBIDDEN');

      // 9d. No cookies -> 401 UNAUTHORIZED
      authService.validateSession = async () => ({ valid: false, error: 'Session expired or invalid' });
      const resUnauth = await httpRequestJson(port, {
        method: 'GET',
        urlPath: '/api/v1/workforce/me/attendance'
      });
      assert.strictEqual(resUnauth.statusCode, 401);
      assert.strictEqual(resUnauth.json.error.code, 'UNAUTHORIZED');

      // 9e. No staff cookie + valid admin cookie -> falls back to admin cleanly (reaches workforceRouter -> 403 ROLE_PERMISSION_DENIED for superadmin, not 401)
      const resAdminFallback = await httpRequestJson(port, {
        method: 'GET',
        urlPath: '/api/v1/workforce/me/attendance',
        headers: { Cookie: `cwp_adm_sess=${adminTok}` }
      });
      assert.strictEqual(resAdminFallback.statusCode, 403, `Expected 403 ROLE_PERMISSION_DENIED after admin fallback, got ${resAdminFallback.statusCode}: ${resAdminFallback.body}`);
      assert.strictEqual(resAdminFallback.json.error.code, 'ROLE_PERMISSION_DENIED');

      // 9f. Invalid/expired staff cookie (401) + valid admin cookie -> falls back to admin cleanly
      const resStaleStaffAdminFallback = await httpRequestJson(port, {
        method: 'GET',
        urlPath: '/api/v1/workforce/me/attendance',
        headers: { Cookie: `cwp_stf_sess=stf_expired_tok; cwp_adm_sess=${adminTok}` }
      });
      assert.strictEqual(resStaleStaffAdminFallback.statusCode, 403);
      assert.strictEqual(resStaleStaffAdminFallback.json.error.code, 'ROLE_PERMISSION_DENIED');

      // 9g. Invalid Bearer token + valid admin cookie -> must NOT fall back to admin cookie (returns 401)
      const resBearerNoFallback = await httpRequestJson(port, {
        method: 'GET',
        urlPath: '/api/v1/workforce/me/attendance',
        headers: {
          Authorization: 'Bearer stf_invalid_bearer_tok',
          Cookie: `cwp_adm_sess=${adminTok}`
        }
      });
      assert.strictEqual(resBearerNoFallback.statusCode, 401);
      assert.strictEqual(resBearerNoFallback.json.error.code, 'UNAUTHORIZED');
    } finally {
      serverMod.revokeAdminSession(adminTok);
      serverMod.revokeStaffSession(staffTok);
      await new Promise((resolve) => serverMod.server.close(resolve));
      authService.validateSession = origValidate;
      if (repos.orgAccess && origResolveScope) {
        repos.orgAccess.resolveActorScopeFromDb = origResolveScope;
      }
      if (origDbUrl !== undefined) process.env.DATABASE_URL = origDbUrl;
      else delete process.env.DATABASE_URL;
    }
  });

  console.log(`\nM3 Scheduler, Health & Media Suite Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
