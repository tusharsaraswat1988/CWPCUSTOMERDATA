/**
 * Background Job Runner with Observability (Package F — OBS-01..04)
 * Wraps cron/background jobs with correlationId, monotonic timing separation
 * (setupDurationMs vs processingDurationMs vs totalDurationMs), structured JSON logs,
 * and job_execution_logs persistence when available.
 */
const crypto = require('crypto');
const logger = require('../lib/logger');
const requestContext = require('../lib/requestContext');
const defaultJobLogsRepo = require('../db/repositories/jobExecutionLogsRepo');

function elapsedMs(startNs, endNs) {
  const diffNs = endNs - startNs;
  return diffNs > 0n ? Number(diffNs / 1000000n) : 0;
}

async function runTrackedJob(jobName, fn, {
  jobLogsRepo = defaultJobLogsRepo,
  log = logger,
  metadata = null,
  persistToDb = true,
  heartbeatIntervalMs = 60_000
} = {}) {
  const correlationId = crypto.randomUUID();
  const wrapperStartNs = process.hrtime.bigint();
  let dbRun = null;
  let heartbeatTimer = null;

  return requestContext.runWithContext({ requestId: correlationId, actor: 'system_cron', action: jobName }, async () => {
    if (persistToDb && jobLogsRepo && typeof jobLogsRepo.isJobExecutionLogsTableReady === 'function') {
      try {
        const ready = await jobLogsRepo.isJobExecutionLogsTableReady();
        if (ready) {
          dbRun = await jobLogsRepo.startJobRun({ jobName, correlationId, metadata });
          const hbMs = Number(heartbeatIntervalMs) || 0;
          if (dbRun && dbRun.id && hbMs > 0 && typeof jobLogsRepo.touchJobHeartbeat === 'function') {
            heartbeatTimer = setInterval(() => {
              jobLogsRepo.touchJobHeartbeat(dbRun.id).catch(() => {});
            }, hbMs);
            if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
          }
        }
      } catch (err) {
        log.warn('job_execution_log_start_skipped', { jobName, error: err.message });
      }
    }

    const execStartNs = process.hrtime.bigint();
    const setupDurationMs = elapsedMs(wrapperStartNs, execStartNs);
    log.info('job_started', { jobName, correlationId, setupDurationMs });

    try {
      const result = await fn({ correlationId, jobRunId: dbRun ? dbRun.id : null });
      const execEndNs = process.hrtime.bigint();
      const processingDurationMs = elapsedMs(execStartNs, execEndNs);
      const totalDurationMs = elapsedMs(wrapperStartNs, execEndNs);
      const skippedLock = Boolean(result && typeof result === 'object' && result.skippedLock === true);
      const recordsProcessed = Array.isArray(result)
        ? result.length
        : Number((result && (result.recordsProcessed ?? result.count ?? result.updated ?? result.generatedCount)) || 0);

      if (dbRun && jobLogsRepo && typeof jobLogsRepo.finishJobRun === 'function') {
        const timingMetadata = {
          ...(metadata && typeof metadata === 'object' ? metadata : {}),
          setupDurationMs,
          processingDurationMs,
          totalDurationMs,
          ...(skippedLock ? { skippedLock: true } : {})
        };
        await jobLogsRepo.finishJobRun(dbRun.id, {
          status: 'succeeded',
          durationMs: processingDurationMs,
          recordsProcessed,
          metadata: timingMetadata
        }).catch((err) => {
          log.warn('job_execution_log_finish_failed', { jobName, error: err.message });
        });
      }

      log.info('job_succeeded', {
        jobName,
        correlationId,
        setupDurationMs,
        processingDurationMs,
        durationMs: processingDurationMs,
        totalDurationMs,
        recordsProcessed,
        ...(skippedLock ? { skippedLock: true } : {})
      });
      return {
        success: true,
        correlationId,
        durationMs: processingDurationMs,
        processingDurationMs,
        setupDurationMs,
        totalDurationMs,
        recordsProcessed,
        skippedLock,
        result
      };
    } catch (err) {
      const execEndNs = process.hrtime.bigint();
      const processingDurationMs = elapsedMs(execStartNs, execEndNs);
      const totalDurationMs = elapsedMs(wrapperStartNs, execEndNs);
      if (dbRun && jobLogsRepo && typeof jobLogsRepo.finishJobRun === 'function') {
        const timingMetadata = {
          ...(metadata && typeof metadata === 'object' ? metadata : {}),
          setupDurationMs,
          processingDurationMs,
          totalDurationMs
        };
        await jobLogsRepo.finishJobRun(dbRun.id, {
          status: 'failed',
          durationMs: processingDurationMs,
          recordsProcessed: 0,
          errorSummary: err.message,
          metadata: timingMetadata
        }).catch(() => null);
      }

      log.error('job_failed', {
        jobName,
        correlationId,
        setupDurationMs,
        processingDurationMs,
        durationMs: processingDurationMs,
        totalDurationMs,
        error: err.message
      });
      throw err;
    } finally {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    }
  });
}

module.exports = {
  runTrackedJob
};
