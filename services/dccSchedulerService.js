/**
 * Canonical DCC Scheduler & Background Sweep Service
 *
 * Single authoritative execution owner for recurring background jobs:
 * - Daily DCC renewal & job generation cycle (with PostgreSQL session advisory lock)
 * - Nightly DCC missed-job sweep (with PostgreSQL session advisory lock)
 * - Hourly expired service job auto-verification (with PostgreSQL session advisory lock)
 *
 * Uses short-lived dedicated unpooled/direct pg.Client connections for advisory
 * locks whenever the runtime pool is pooled (Neon PgBouncer safety), while
 * preserving injected deps.db.query for unit tests.
 */
'use strict';

const crypto = require('crypto');
const os = require('os');
const { Client } = require('pg');
const defaultDb = require('../db/index');
const { normalizePgSslConnectionString } = require('../db/connectionResolver');
const defaultRepos = require('../db/repositories/index');
const defaultJobRunnerService = require('./jobRunnerService');
const defaultBookingService = require('./bookingService');
const { createDccEntitlementService } = require('./dccEntitlementService');
const { createDccRenewalService } = require('./dccRenewalService');
const logger = require('../lib/logger');

const SCHEDULER_LOCK_KEYS = Object.freeze({
  DCC_RENEWAL_CYCLE: 'cwp_dcc_renewal_scheduler',
  DCC_MISSED_SWEEP: 'cwp_dcc_missed_sweep',
  AUTO_VERIFY_EXPIRED_JOBS: 'cwp_auto_verify_expired_jobs',
});

const INSTANCE_OWNER_ID = `${os.hostname()}:${process.pid}:${crypto.randomUUID().slice(0, 8)}`;

const schedulerState = {
  started: false,
  stopping: false,
  timeouts: new Set(),
  intervals: new Set(),
  inFlight: new Set()
};

function parseSchedulerBool(val, defaultVal) {
  if (val === undefined || val === null || String(val).trim() === '') {
    return defaultVal;
  }
  const s = String(val).trim().toLowerCase();
  if (s === 'false' || s === '0' || s === 'no') return false;
  if (s === 'true' || s === '1' || s === 'yes') return true;
  return defaultVal;
}

function getSchedulerConfig(env = process.env) {
  const isTest = String(env.NODE_ENV || '').trim().toLowerCase() === 'test';
  const uiDevMode = parseSchedulerBool(env.UI_DEV_MODE, false) ||
    parseSchedulerBool(env.DISABLE_BACKGROUND_MUTATIONS, false);
  const defaultEnabled = !isTest && !uiDevMode;
  const schedulerEnabled = parseSchedulerBool(env.DCC_SCHEDULER_ENABLED, defaultEnabled);
  const startupCatchupEnabled = schedulerEnabled && parseSchedulerBool(env.DCC_STARTUP_CATCHUP_ENABLED, defaultEnabled);
  const autoVerifyEnabled = schedulerEnabled && parseSchedulerBool(env.AUTO_VERIFY_JOBS_ENABLED, defaultEnabled);
  return {
    isTest,
    uiDevMode,
    schedulerEnabled,
    startupCatchupEnabled,
    autoVerifyEnabled
  };
}

function trackTimer(handle, isInterval = false) {
  if (!handle) return handle;
  if (isInterval) {
    schedulerState.intervals.add(handle);
  } else {
    schedulerState.timeouts.add(handle);
  }
  return handle;
}

function untrackTimer(handle, isInterval = false) {
  if (!handle) return;
  if (isInterval) {
    schedulerState.intervals.delete(handle);
  } else {
    schedulerState.timeouts.delete(handle);
  }
}

function trackJobPromise(promise) {
  if (!promise || typeof promise.then !== 'function') return promise;
  schedulerState.inFlight.add(promise);
  const cleanup = () => schedulerState.inFlight.delete(promise);
  promise.then(cleanup, cleanup);
  return promise;
}

function getSchedulerState() {
  return {
    started: schedulerState.started,
    stopping: schedulerState.stopping,
    activeTimeouts: schedulerState.timeouts.size,
    activeIntervals: schedulerState.intervals.size,
    inFlightCount: schedulerState.inFlight.size
  };
}

async function stopSchedulers({ timeoutMs = 5000 } = {}) {
  schedulerState.stopping = true;
  for (const t of schedulerState.timeouts) {
    clearTimeout(t);
  }
  schedulerState.timeouts.clear();
  for (const iv of schedulerState.intervals) {
    clearInterval(iv);
  }
  schedulerState.intervals.clear();

  if (schedulerState.inFlight.size > 0) {
    const pending = Promise.allSettled(Array.from(schedulerState.inFlight));
    const safeTimeout = Math.max(50, Number(timeoutMs) || 5000);
    await Promise.race([
      pending,
      new Promise((resolve) => setTimeout(resolve, safeTimeout))
    ]);
  }
  schedulerState.started = false;
  return {
    stopped: true,
    remainingInFlight: schedulerState.inFlight.size
  };
}

async function acquireLockClient(db, deps = {}) {
  // Preserve deps.db.query injection for unit tests unless deps.db explicitly provides createDirectClient
  if (deps.db) {
    if (typeof deps.db.createDirectClient === 'function') {
      const client = deps.db.createDirectClient();
      if (client && typeof client.on === 'function') {
        client.on('error', (err) => {
          logger.warn('scheduler_lock_client_error', { error: err && err.message });
        });
      }
      if (client && typeof client.connect === 'function') {
        await client.connect();
      }
      return { client, isDedicated: true };
    }
    return { client: deps.db, isDedicated: false };
  }

  // Real runtime DB: use dedicated unpooled/direct pg.Client whenever runtime pool is pooled
  if (typeof db.createDirectClient === 'function') {
    const client = db.createDirectClient();
    client.on('error', (err) => {
      logger.warn('scheduler_lock_client_error', { error: err && err.message });
    });
    await client.connect();
    return { client, isDedicated: true };
  }

  if (typeof db.getValidatedConfig === 'function') {
    const cfg = db.getValidatedConfig();
    if (cfg && cfg.isPooled && cfg.directUrl) {
      const normalized = normalizePgSslConnectionString(cfg.directUrl, process.env);
      const client = new Client({
        connectionString: normalized,
        ssl: { rejectUnauthorized: process.env.ALLOW_INSECURE_DB_SSL === 'true' ? false : true },
        connectionTimeoutMillis: 15000
      });
      client.on('error', (err) => {
        logger.warn('scheduler_lock_client_error', { error: err && err.message });
      });
      await client.connect();
      return { client, isDedicated: true };
    }
  }

  return { client: db, isDedicated: false };
}

async function withAdvisoryLock(lockKey, jobLabel, fn, deps = {}) {
  const db = deps.db || defaultDb;
  let lockClient = null;
  let isDedicated = false;
  let advisoryAcquired = false;
  let lockLost = false;
  let releasing = false;

  const markLockLost = (reason) => {
    if (!advisoryAcquired || releasing || lockLost) return;
    lockLost = true;
    logger.warn('scheduler_lock_lost', { lockKey, jobLabel, ownerId: INSTANCE_OWNER_ID, reason });
  };

  try {
    const acquired = await acquireLockClient(db, deps);
    lockClient = acquired.client;
    isDedicated = acquired.isDedicated;

    if (isDedicated && lockClient && typeof lockClient.on === 'function') {
      lockClient.on('error', (err) => markLockLost(err && err.message ? err.message : 'client_error'));
      lockClient.on('end', () => markLockLost('client_end'));
    }

    const lockRes = await lockClient.query(
      `SELECT pg_try_advisory_lock(hashtext($1)) AS locked`,
      [lockKey]
    );
    advisoryAcquired = Boolean(lockRes && lockRes.rows && lockRes.rows[0] && lockRes.rows[0].locked);
    if (!advisoryAcquired) {
      console.log(`[Scheduler] ${jobLabel} skipped (advisory lock held by another worker).`);
      return { skippedLock: true, lockLost: false, result: null };
    }

    const result = await fn({ lockKey, ownerId: INSTANCE_OWNER_ID, isLockLost: () => lockLost });
    return { skippedLock: false, lockLost, result };
  } finally {
    releasing = true;
    if (advisoryAcquired && !lockLost && lockClient && typeof lockClient.query === 'function') {
      await lockClient.query(`SELECT pg_advisory_unlock(hashtext($1))`, [lockKey]).catch(() => {});
    }
    if (isDedicated && lockClient && typeof lockClient.end === 'function') {
      await lockClient.end().catch(() => {});
    }
  }
}

async function runDailyDccRenewalAndJobCycle(jobName = 'DCC daily cycle', deps = {}) {
  const db = deps.db || defaultDb;
  const repos = deps.repos || defaultRepos;
  const bookingService = deps.bookingService || defaultBookingService;
  const dccEntitlementService = deps.dccEntitlementService || createDccEntitlementService({ db });
  const renewalSvc = deps.dccRenewalService || createDccRenewalService({ db });

  const lockOutcome = await withAdvisoryLock(SCHEDULER_LOCK_KEYS.DCC_RENEWAL_CYCLE, jobName, async ({ isLockLost } = {}) => {
    const assertLockHeld = (stage) => {
      if (typeof isLockLost === 'function' && isLockLost()) {
        const err = new Error(`Advisory lock lost before stage '${stage}'; aborting ${jobName}.`);
        err.code = 'SCHEDULER_LOCK_LOST';
        throw err;
      }
    };
    const todayIst = repos.routes.getTodayIstDate();
    // Canonical order ensures missed Stage A runs recover and activate atomically
    // in a SINGLE scheduler pass BEFORE expiring stopped contracts or generating jobs.
    assertLockHeld('generateDueRenewals');
    const stageA = await renewalSvc.generateDueRenewals({ asOfIst: todayIst, actor: 'system_scheduler' });
    assertLockHeld('activateDueRenewalContracts');
    const stageB = await renewalSvc.activateDueRenewalContracts({ asOfIst: todayIst, actor: 'system_scheduler' });
    assertLockHeld('expireEndedBookings');
    const expired = await repos.bookings.expireEndedBookings(todayIst);
    assertLockHeld('expireElapsedDccEntitlements');
    const entExpiry = await dccEntitlementService.expireElapsedDccEntitlements({
      asOfIst: todayIst,
      actor: 'system_scheduler',
    });
    assertLockHeld('expireStoppedContracts');
    const expiredContracts = await renewalSvc.expireStoppedContracts({ asOfIst: todayIst, actor: 'system_scheduler' });
    assertLockHeld('reconcileInactiveDccOperationalState');
    const reconciled = await bookingService.reconcileInactiveDccOperationalState();
    assertLockHeld('generateForDate');
    const generated = await repos.dccDailyJobs.generateForDate(todayIst);
    console.log(
      `[Scheduler] ${jobName} (expired=${expired.length}, entExpired=${entExpiry.expiredAccounts.length}, ` +
      `stageB=${stageB.activated.length}/${stageB.failed.length}fail, expContracts=${expiredContracts.expiredContracts.length}, ` +
      `stageA=${stageA.generated.length}/${stageA.failed.length}fail, reconciledStops=${reconciled.removedStops}, ` +
      `generated=${generated.length})`
    );
    return {
      recordsProcessed: generated.length + stageA.generated.length + stageB.activated.length,
      expiredCount: expired.length,
      entitlementsExpiredCount: entExpiry.expiredAccounts.length,
      renewalsActivatedCount: stageB.activated.length,
      renewalsActivationFailedCount: stageB.failed.length,
      expiredContractsCount: expiredContracts.expiredContracts.length,
      renewalsGeneratedCount: stageA.generated.length,
      renewalsFailedCount: stageA.failed.length,
      reconciledStopsCount: reconciled.removedStops,
      jobsGeneratedCount: generated.length,
    };
  }, deps);

  if (lockOutcome.skippedLock) {
    return { recordsProcessed: 0, skippedLock: true };
  }
  return lockOutcome.result;
}

async function runDccMissedSweep(istDate = null, deps = {}) {
  const repos = deps.repos || defaultRepos;
  const jobRunnerService = deps.jobRunnerService || defaultJobRunnerService;
  const outcome = await jobRunnerService.runTrackedJob('dcc_missed_sweep', async () => {
    const lockOutcome = await withAdvisoryLock(SCHEDULER_LOCK_KEYS.DCC_MISSED_SWEEP, 'DCC missed sweep', async () => {
      const targetDate = istDate || repos.dccDailyJobs.getTodayIstDate();
      const swept = await repos.dccDailyJobs.sweepMissedForDate(targetDate);
      if (Array.isArray(swept) && swept.length > 0) {
        console.log(`[Scheduler] DCC missed jobs marked for ${targetDate}: ${swept.length}`);
      }
      return swept || [];
    }, deps);
    if (lockOutcome.skippedLock) {
      return { recordsProcessed: 0, skippedLock: true };
    }
    return lockOutcome.result;
  }, { metadata: { ownerId: INSTANCE_OWNER_ID, lockKey: SCHEDULER_LOCK_KEYS.DCC_MISSED_SWEEP } });
  return outcome.result;
}

async function runAutoVerifyExpiredJobs(deps = {}) {
  const repos = deps.repos || defaultRepos;
  const jobRunnerService = deps.jobRunnerService || defaultJobRunnerService;
  const outcome = await jobRunnerService.runTrackedJob('auto_verify_expired_jobs', async () => {
    const lockOutcome = await withAdvisoryLock(SCHEDULER_LOCK_KEYS.AUTO_VERIFY_EXPIRED_JOBS, 'Auto-verify expired jobs', async () => {
      if (repos.serviceJobs && typeof repos.serviceJobs.autoVerifyExpiredJobs === 'function') {
        const verified = await repos.serviceJobs.autoVerifyExpiredJobs();
        const count = Array.isArray(verified) ? verified.length : Number(verified || 0);
        if (count > 0) console.log('[Scheduler] Auto-verified ' + count + ' service job(s)');
        return verified || [];
      }
      return [];
    }, deps);
    if (lockOutcome.skippedLock) {
      return { recordsProcessed: 0, skippedLock: true };
    }
    return lockOutcome.result;
  }, { metadata: { ownerId: INSTANCE_OWNER_ID, lockKey: SCHEDULER_LOCK_KEYS.AUTO_VERIFY_EXPIRED_JOBS } });
  return outcome.result;
}

function msUntilISTTime(hh, mm, nowDate = new Date()) {
  // IST is permanently UTC+05:30 (330 minutes), zero DST — pure UTC arithmetic is locale-safe.
  const IST_OFFSET_MS = 330 * 60 * 1000;
  const nowUtcMs = nowDate instanceof Date ? nowDate.getTime() : Date.now();
  const istNow = new Date(nowUtcMs + IST_OFFSET_MS);
  const targetUtcMs = Date.UTC(
    istNow.getUTCFullYear(),
    istNow.getUTCMonth(),
    istNow.getUTCDate(),
    hh,
    mm,
    0,
    0
  ) - IST_OFFSET_MS;
  const nextRunMs = targetUtcMs <= nowUtcMs ? targetUtcMs + 86400000 : targetUtcMs;
  return nextRunMs - nowUtcMs;
}

function startSchedulers({ env = process.env, jobRunnerService = defaultJobRunnerService, deps = {} } = {}) {
  const cfg = getSchedulerConfig(env);
  if (!cfg.schedulerEnabled) {
    return { started: false, cfg, nextGenerationMinutes: null, nextMissedMinutes: null };
  }
  schedulerState.stopping = false;
  schedulerState.started = true;

  let nextGenerationMinutes = null;
  let nextMissedMinutes = null;

  const scheduleDCCGeneration = () => {
    if (schedulerState.stopping) return;
    const ms = msUntilISTTime(5, 0);
    nextGenerationMinutes = Math.round(ms / 60000);
    const timer = trackTimer(setTimeout(async () => {
      untrackTimer(timer, false);
      if (schedulerState.stopping) return;
      try {
        await trackJobPromise(
          jobRunnerService.runTrackedJob('dcc_daily_generation', () =>
            runDailyDccRenewalAndJobCycle('DCC 05:00 IST', deps),
            { metadata: { ownerId: INSTANCE_OWNER_ID, lockKey: SCHEDULER_LOCK_KEYS.DCC_RENEWAL_CYCLE } }
          )
        );
      } catch (e) {
        console.error('[Scheduler] DCC generation error:', e.message);
      }
      scheduleDCCGeneration();
    }, ms), false);
    if (typeof timer.unref === 'function') timer.unref();
  };

  const scheduleDCCMissed = () => {
    if (schedulerState.stopping) return;
    const ms = msUntilISTTime(23, 55);
    nextMissedMinutes = Math.round(ms / 60000);
    const timer = trackTimer(setTimeout(async () => {
      untrackTimer(timer, false);
      if (schedulerState.stopping) return;
      try {
        await trackJobPromise(runDccMissedSweep(null, deps));
      } catch (e) {
        console.error('[Scheduler] DCC missed error:', e.message);
      }
      scheduleDCCMissed();
    }, ms), false);
    if (typeof timer.unref === 'function') timer.unref();
  };

  scheduleDCCGeneration();
  scheduleDCCMissed();

  if (cfg.startupCatchupEnabled) {
    trackJobPromise(
      jobRunnerService.runTrackedJob('dcc_startup_catchup', () =>
        runDailyDccRenewalAndJobCycle('DCC startup catch-up', deps),
        { metadata: { ownerId: INSTANCE_OWNER_ID, lockKey: SCHEDULER_LOCK_KEYS.DCC_RENEWAL_CYCLE } }
      )
    ).catch((e) => {
      console.error('[Scheduler] DCC startup catch-up failed:', e.message);
    });
  }

  if (cfg.autoVerifyEnabled) {
    const runAutoVerify = () => {
      if (schedulerState.stopping) return;
      trackJobPromise(runAutoVerifyExpiredJobs(deps)).catch((e) => {
        console.error('[Scheduler] Auto-verify error:', e.message);
      });
    };
    const interval = trackTimer(setInterval(runAutoVerify, 60 * 60 * 1000), true);
    if (typeof interval.unref === 'function') interval.unref();
    runAutoVerify();
  }

  return {
    started: true,
    cfg,
    nextGenerationMinutes,
    nextMissedMinutes
  };
}

module.exports = {
  SCHEDULER_LOCK_KEYS,
  INSTANCE_OWNER_ID,
  runDailyDccRenewalAndJobCycle,
  runDccMissedSweep,
  runAutoVerifyExpiredJobs,
  msUntilISTTime,
  withAdvisoryLock,
  getSchedulerConfig,
  getSchedulerState,
  trackTimer,
  untrackTimer,
  trackJobPromise,
  startSchedulers,
  stopSchedulers,
  schedulerState
};
