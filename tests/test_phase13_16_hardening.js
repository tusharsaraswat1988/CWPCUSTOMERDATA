'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { normalizePgSslConnectionString } = require('../db/connectionResolver');
const {
  describeDatabaseIsolation,
  assertIsolatedOrRollbackSafe,
  VERIFIED_DB_DEV_CANONICAL_HOST,
} = require('../lib/testDbGuard');
const {
  SCHEDULER_LOCK_KEYS,
  getSchedulerConfig,
  withAdvisoryLock,
} = require('../services/dccSchedulerService');
const { runTrackedJob } = require('../services/jobRunnerService');
const jobLogsRepo = require('../db/repositories/jobExecutionLogsRepo');

function loadEnvLocal() {
  const envPath = path.join(__dirname, '..', '.env');
  const out = {};
  if (!fs.existsSync(envPath)) return out;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

async function runTests() {
  let passed = 0;

  // 1. Phase 13 — Frontend contracts (eye icon alignment, pre-login auth probe, query gating, CSRF)
  {
    const inputSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react/src/components/ui/Input.jsx'), 'utf8');
    const loginSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react/src/shell/LoginGate.jsx'), 'utf8');
    assert.ok(inputSrc.includes('trailingAction'), 'Input must support trailingAction slot');
    assert.ok(loginSrc.includes('trailingAction='), 'LoginGate must use trailingAction instead of hardcoded top offset');
    assert.ok(!loginSrc.includes('top-[30px]'), 'LoginGate must not use hardcoded top-[30px] offset');

    const staffAuthSrc = fs.readFileSync(path.join(__dirname, '..', 'staff-react/src/lib/staffAuthContext.jsx'), 'utf8');
    assert.ok(staffAuthSrc.includes('/api/v1/auth/session?actor=staff'), 'Staff auth must probe /api/v1/auth/session?actor=staff');
    assert.ok(!staffAuthSrc.includes("restStaffRequest('/api/v1/workforce/me/attendance'"), 'Staff auth must not probe protected attendance route pre-login');

    const authRouterSrc = fs.readFileSync(path.join(__dirname, '..', 'routes/v1/authRouter.js'), 'utf8');
    assert.ok(authRouterSrc.includes('cwp_stf_csrf'), 'authRouter must return cwp_stf_csrf for staff sessions');

    for (const rel of [
      'staff-react/src/modules/TodayPage.jsx',
      'staff-react/src/modules/AttendancePage.jsx',
      'staff-react/src/modules/JobsPage.jsx',
      'staff-react/src/modules/ProfilePage.jsx',
      'staff-react/src/components/MonthlyAttendanceCalendar.jsx',
      'staff-react/src/modules/StaffSolarVisitsPanel.jsx',
    ]) {
      const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
      assert.ok(src.includes('isAuthenticated &&'), `${rel} must gate protected queries on isAuthenticated`);
    }

    const staffAppSrc = fs.readFileSync(path.join(__dirname, '..', 'staff-react/src/App.jsx'), 'utf8');
    const adminAppSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react/src/App.jsx'), 'utf8');
    assert.ok(staffAppSrc.includes('cancelQueries'), 'Staff App must cancel in-flight queries on logout/account switch');
    assert.ok(adminAppSrc.includes('cancelQueries'), 'Admin App must cancel in-flight queries on logout/account switch');
    passed++;
    console.log('PASS [1] Phase 13 frontend alignment, pre-login auth probe, query gating, CSRF & cache clear');
  }

  // 2. Phase 14 — Database isolation classification & destructive guard
  {
    const shared = describeDatabaseIsolation({
      DB_DEV_DATABASE_URL: `postgresql://u:p@${VERIFIED_DB_DEV_CANONICAL_HOST}/neondb?sslmode=verify-full`,
      TEST_DATABASE_URL: `postgresql://u:p@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=verify-full`,
    });
    assert.strictEqual(shared.mode, 'shared_db_dev');
    assert.strictEqual(shared.isolated, false);
    assert.throws(
      () => assertIsolatedOrRollbackSafe({
        DB_DEV_DATABASE_URL: `postgresql://u:p@${VERIFIED_DB_DEV_CANONICAL_HOST}/neondb?sslmode=verify-full`,
        TEST_DATABASE_URL: `postgresql://u:p@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=verify-full`,
      }),
      /shared DB-DEV/i
    );

    const dedicated = describeDatabaseIsolation({
      DB_DEV_DATABASE_URL: `postgresql://u:p@${VERIFIED_DB_DEV_CANONICAL_HOST}/neondb`,
      TEST_DATABASE_URL: 'postgresql://u:p@ep-disposable-test-branch.c-5.ap-southeast-1.aws.neon.tech/neondb_test',
    });
    assert.strictEqual(dedicated.mode, 'dedicated_test_db');
    assert.strictEqual(dedicated.isolated, true);

    const forbidden = describeDatabaseIsolation({
      TEST_DATABASE_URL: 'postgresql://u:p@ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech/neondb',
    });
    assert.strictEqual(forbidden.mode, 'forbidden');
    assert.throws(() => assertIsolatedOrRollbackSafe({
      TEST_DATABASE_URL: 'postgresql://u:p@ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech/neondb',
    }), /forbidden/i);

    passed++;
    console.log('PASS [2] Phase 14 database isolation classification & destructive guard');
  }

  // 3. Phase 15 — UI_DEV_MODE disables background mutations cleanly
  {
    const uiCfg = getSchedulerConfig({ NODE_ENV: 'development', UI_DEV_MODE: 'true' });
    assert.strictEqual(uiCfg.uiDevMode, true);
    assert.strictEqual(uiCfg.schedulerEnabled, false);
    assert.strictEqual(uiCfg.startupCatchupEnabled, false);
    assert.strictEqual(uiCfg.autoVerifyEnabled, false);

    const defaultDevCfg = getSchedulerConfig({ NODE_ENV: 'development' });
    assert.strictEqual(defaultDevCfg.uiDevMode, false);
    assert.strictEqual(defaultDevCfg.schedulerEnabled, true);
    passed++;
    console.log('PASS [3] Phase 15 UI_DEV_MODE disables background schedulers safely');
  }

  // 4. Phase 15 — runTrackedJob records skippedLock & clears heartbeat timer
  {
    let finishedPayload = null;
    let touched = 0;
    const fakeRepo = {
      isJobExecutionLogsTableReady: async () => true,
      startJobRun: async () => ({ id: '00000000-0000-0000-0000-000000000001' }),
      touchJobHeartbeat: async () => { touched++; return {}; },
      finishJobRun: async (_id, payload) => { finishedPayload = payload; return {}; },
    };
    const fakeLog = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
    const out = await runTrackedJob(
      'dcc_startup_catchup',
      async () => ({ recordsProcessed: 0, skippedLock: true }),
      { jobLogsRepo: fakeRepo, log: fakeLog, metadata: { lockKey: SCHEDULER_LOCK_KEYS.DCC_RENEWAL_CYCLE }, heartbeatIntervalMs: 5000 }
    );
    assert.strictEqual(out.skippedLock, true);
    assert.strictEqual(finishedPayload.metadata.skippedLock, true);
    assert.strictEqual(finishedPayload.metadata.lockKey, SCHEDULER_LOCK_KEYS.DCC_RENEWAL_CYCLE);
    assert.strictEqual(touched, 0);
    passed++;
    console.log('PASS [4] Phase 15 runTrackedJob persists skippedLock & cleans up heartbeat timer');
  }

  // 5. Phase 15 — Lock-aware & heartbeat-aware stale-job recovery (unit mock)
  {
    const updatedIds = [];
    const fakeClient = {
      query: async (sql, params) => {
        if (sql.includes("to_regclass('public.job_execution_logs')")) {
          return { rows: [{ exists: true }] };
        }
        if (sql.includes('FROM public.job_execution_logs')) {
          return {
            rows: [
              // Fresh heartbeat (>30m started_at, 1m ago heartbeat) -> MUST SKIP
              { id: '11111111-1111-1111-1111-111111111111', job_name: 'dcc_startup_catchup', metadata: { lastHeartbeatAt: new Date(Date.now() - 60_000).toISOString(), lockKey: 'k1' } },
              // Stale heartbeat, active PG advisory lock -> MUST SKIP
              { id: '22222222-2222-2222-2222-222222222222', job_name: 'dcc_daily_generation', metadata: { lastHeartbeatAt: new Date(Date.now() - 25 * 60_000).toISOString(), lockKey: 'k_active' } },
              // Stale heartbeat, NO active PG advisory lock -> MUST RECOVER
              { id: '33333333-3333-3333-3333-333333333333', job_name: 'dcc_missed_sweep', metadata: { lastHeartbeatAt: new Date(Date.now() - 25 * 60_000).toISOString(), lockKey: 'k_dead' } },
            ],
          };
        }
        if (sql.includes('FROM pg_locks')) {
          return { rows: [{ lock_key: 'k_active' }] };
        }
        if (sql.includes('UPDATE public.job_execution_logs')) {
          updatedIds.push(...params[0]);
          return { rows: [{ id: '33333333-3333-3333-3333-333333333333', job_name: 'dcc_missed_sweep', status: 'failed' }] };
        }
        throw new Error('Unexpected SQL: ' + sql);
      },
    };
    const res = await jobLogsRepo.recoverStaleRunningJobs(
      { maxAgeMinutes: 30, heartbeatGraceMinutes: 10, checkAdvisoryLocks: true },
      fakeClient
    );
    assert.strictEqual(res.skippedFreshHeartbeatCount, 1);
    assert.strictEqual(res.skippedActiveLockCount, 1);
    assert.strictEqual(res.recoveredCount, 1);
    assert.deepStrictEqual(updatedIds, ['33333333-3333-3333-3333-333333333333']);
    passed++;
    console.log('PASS [5] Phase 15 stale-job recovery protects fresh heartbeat & active advisory lock');
  }

  // 6. Phase 15 — Live DB-DEV verification of pg_locks formula & concurrent advisory lock exclusion
  {
    const env = loadEnvLocal();
    const unpooledUrl = env.DB_DEV_DATABASE_URL_UNPOOLED || process.env.DB_DEV_DATABASE_URL_UNPOOLED;
    assert.ok(unpooledUrl, 'DB_DEV_DATABASE_URL_UNPOOLED must be configured');
    const host = new URL(unpooledUrl.replace(/^postgresql:/i, 'http:')).hostname;
    assert.ok(host.includes('ep-weathered-frost-bi6gwflo'), `Unexpected DB host: ${host}`);
    const normUrl = normalizePgSslConnectionString(unpooledUrl, env);
    const c1 = new Client({ connectionString: normUrl, ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 15000 });
    const c2 = new Client({ connectionString: normUrl, ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 15000 });
    await c1.connect();
    await c2.connect();
    const testKey = `cwp_phase15_test_${Date.now()}`;
    try {
      const r1 = await c1.query('SELECT pg_try_advisory_lock(hashtext($1)) AS locked', [testKey]);
      assert.strictEqual(r1.rows[0].locked, true, 'First worker must acquire lock');

      const check = await c2.query(
        `SELECT EXISTS (
           SELECT 1 FROM pg_locks l
           WHERE l.locktype = 'advisory'
             AND l.granted = true
             AND ((l.classid::bigint << 32) | (l.objid::bigint & 4294967295)) = hashtext($1)::bigint
         ) AS matched`,
        [testKey]
      );
      const checkOther = await c2.query(
        `SELECT EXISTS (
           SELECT 1 FROM pg_locks l
           WHERE l.locktype = 'advisory'
             AND l.granted = true
             AND ((l.classid::bigint << 32) | (l.objid::bigint & 4294967295)) = hashtext($1)::bigint
         ) AS matched`,
        [testKey + '_other']
      );
      assert.strictEqual(check.rows[0].matched, true, 'pg_locks query must match active advisory lock');
      assert.strictEqual(checkOther.rows[0].matched, false, 'pg_locks query must not match unrelated key');

      const skipOutcome = await withAdvisoryLock(
        testKey,
        'Concurrent test',
        async () => ({ shouldNotRun: true }),
        { db: { createDirectClient: () => new Client({ connectionString: normUrl, ssl: { rejectUnauthorized: true } }) } }
      );
      assert.strictEqual(skipOutcome.skippedLock, true, 'Second concurrent worker must skip while first holds lock');
    } finally {
      await c1.query('SELECT pg_advisory_unlock(hashtext($1))', [testKey]).catch(() => {});
      await c1.end().catch(() => {});
      await c2.end().catch(() => {});
    }
    passed++;
    console.log('PASS [6] Phase 15 live DB-DEV advisory lock exclusion & pg_locks formula verified');
  }

  // 7. Phase 16 — specialJobsService preserves 503 PERSISTENT_MEDIA_UNAVAILABLE
  {
    const specialSrc = fs.readFileSync(path.join(__dirname, '..', 'services/specialJobsService.js'), 'utf8');
    const occurrences = (specialSrc.match(/uErr\.statusCode === 503/g) || []).length;
    assert.ok(occurrences >= 4, `Expected HTTP 503 checks in startSpecialJob and completeSpecialJob, got ${occurrences}`);
    assert.ok(specialSrc.includes('uErr.code'), 'Must preserve upstream 503 error code (PERSISTENT_MEDIA_UNAVAILABLE)');
    passed++;
    console.log('PASS [7] Phase 16 specialJobsService preserves 503 PERSISTENT_MEDIA_UNAVAILABLE');
  }

  console.log(`\nALL ${passed}/7 PHASE 13-16 HARDENING CHECKS PASSED.`);
}

runTests().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
