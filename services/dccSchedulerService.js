/**
 * Canonical DCC Scheduler & Background Sweep Service
 *
 * Single authoritative execution owner for recurring background jobs:
 * - Daily DCC renewal & job generation cycle (with PostgreSQL advisory lock)
 * - Nightly DCC missed-job sweep
 * - Hourly expired service job auto-verification
 *
 * Extracted from server.js so server.js remains a clean HTTP bootstrap layer.
 */
'use strict';

const defaultDb = require('../db/index');
const defaultRepos = require('../db/repositories/index');
const defaultJobRunnerService = require('./jobRunnerService');
const defaultBookingService = require('./bookingService');
const { createDccEntitlementService } = require('./dccEntitlementService');
const { createDccRenewalService } = require('./dccRenewalService');

async function runDailyDccRenewalAndJobCycle(jobName = 'DCC daily cycle', deps = {}) {
  const db = deps.db || defaultDb;
  const repos = deps.repos || defaultRepos;
  const bookingService = deps.bookingService || defaultBookingService;
  const dccEntitlementService = deps.dccEntitlementService || createDccEntitlementService({ db });
  const renewalSvc = deps.dccRenewalService || createDccRenewalService({ db });

  let advisoryAcquired = false;
  try {
    const lockRes = await db.query(`SELECT pg_try_advisory_lock(hashtext('cwp_dcc_renewal_scheduler')) AS locked`);
    advisoryAcquired = Boolean(lockRes.rows[0]?.locked);
    if (!advisoryAcquired) {
      console.log(`[Scheduler] ${jobName} skipped (advisory lock held by another worker).`);
      return { recordsProcessed: 0, skippedLock: true };
    }
    const todayIst = repos.routes.getTodayIstDate();
    const expired = await repos.bookings.expireEndedBookings(todayIst);
    const entExpiry = await dccEntitlementService.expireElapsedDccEntitlements({
      asOfIst: todayIst,
      actor: 'system_scheduler',
    });
    const stageB = await renewalSvc.activateDueRenewalContracts({ asOfIst: todayIst, actor: 'system_scheduler' });
    const expiredContracts = await renewalSvc.expireStoppedContracts({ asOfIst: todayIst, actor: 'system_scheduler' });
    const stageA = await renewalSvc.generateDueRenewals({ asOfIst: todayIst, actor: 'system_scheduler' });
    const reconciled = await bookingService.reconcileInactiveDccOperationalState();
    const generated = await repos.dccDailyJobs.generateForDate(todayIst);
    console.log(
      `[Scheduler] ${jobName} (expired=${expired.length}, entExpired=${entExpiry.expiredAccounts.length}, ` +
      `stageB=${stageB.activated.length}, expContracts=${expiredContracts.expiredContracts.length}, ` +
      `stageA=${stageA.generated.length}/${stageA.failed.length}fail, reconciledStops=${reconciled.removedStops}, ` +
      `generated=${generated.length})`
    );
    return {
      recordsProcessed: generated.length + stageA.generated.length + stageB.activated.length,
      expiredCount: expired.length,
      entitlementsExpiredCount: entExpiry.expiredAccounts.length,
      renewalsActivatedCount: stageB.activated.length,
      expiredContractsCount: expiredContracts.expiredContracts.length,
      renewalsGeneratedCount: stageA.generated.length,
      renewalsFailedCount: stageA.failed.length,
      reconciledStopsCount: reconciled.removedStops,
      jobsGeneratedCount: generated.length,
    };
  } finally {
    if (advisoryAcquired) {
      await db.query(`SELECT pg_advisory_unlock(hashtext('cwp_dcc_renewal_scheduler'))`).catch(() => {});
    }
  }
}

async function runDccMissedSweep(istDate = null, deps = {}) {
  const repos = deps.repos || defaultRepos;
  const jobRunnerService = deps.jobRunnerService || defaultJobRunnerService;
  const outcome = await jobRunnerService.runTrackedJob('dcc_missed_sweep', async () => {
    const targetDate = istDate || repos.dccDailyJobs.getTodayIstDate();
    const swept = await repos.dccDailyJobs.sweepMissedForDate(targetDate);
    if (Array.isArray(swept) && swept.length > 0) {
      console.log(`[Scheduler] DCC missed jobs marked for ${targetDate}: ${swept.length}`);
    }
    return swept || [];
  });
  return outcome.result;
}

async function runAutoVerifyExpiredJobs(deps = {}) {
  const repos = deps.repos || defaultRepos;
  const jobRunnerService = deps.jobRunnerService || defaultJobRunnerService;
  const outcome = await jobRunnerService.runTrackedJob('auto_verify_expired_jobs', async () => {
    if (repos.serviceJobs && typeof repos.serviceJobs.autoVerifyExpiredJobs === 'function') {
      const verified = await repos.serviceJobs.autoVerifyExpiredJobs();
      const count = Array.isArray(verified) ? verified.length : Number(verified || 0);
      if (count > 0) console.log('[Scheduler] Auto-verified ' + count + ' service job(s)');
      return verified || [];
    }
    return [];
  });
  return outcome.result;
}

module.exports = {
  runDailyDccRenewalAndJobCycle,
  runDccMissedSweep,
  runAutoVerifyExpiredJobs,
};
