/**
 * Background Job Runner with Observability (Package F — OBS-01..04)
 * Wraps cron/background jobs with correlationId, structured JSON logs,
 * and job_execution_logs persistence when available.
 */
const crypto = require('crypto');
const logger = require('../lib/logger');
const requestContext = require('../lib/requestContext');
const defaultJobLogsRepo = require('../db/repositories/jobExecutionLogsRepo');

async function runTrackedJob(jobName, fn, { jobLogsRepo = defaultJobLogsRepo, log = logger, metadata = null, persistToDb = true } = {}) {
  const correlationId = crypto.randomUUID();
  const startedAt = Date.now();
  let dbRun = null;

  return requestContext.runWithContext({ requestId: correlationId, actor: 'system_cron', action: jobName }, async () => {
    if (persistToDb && jobLogsRepo && typeof jobLogsRepo.isJobExecutionLogsTableReady === 'function') {
      try {
        const ready = await jobLogsRepo.isJobExecutionLogsTableReady();
        if (ready) {
          dbRun = await jobLogsRepo.startJobRun({ jobName, correlationId, metadata });
        }
      } catch (err) {
        log.warn('job_execution_log_start_skipped', { jobName, error: err.message });
      }
    }

    log.info('job_started', { jobName, correlationId });

    try {
      const result = await fn({ correlationId });
      const durationMs = Date.now() - startedAt;
      const recordsProcessed = Array.isArray(result)
        ? result.length
        : Number((result && (result.recordsProcessed ?? result.count ?? result.updated ?? result.generatedCount)) || 0);

      if (dbRun && jobLogsRepo && typeof jobLogsRepo.finishJobRun === 'function') {
        await jobLogsRepo.finishJobRun(dbRun.id, {
          status: 'succeeded',
          durationMs,
          recordsProcessed
        }).catch((err) => {
          log.warn('job_execution_log_finish_failed', { jobName, error: err.message });
        });
      }

      log.info('job_succeeded', { jobName, correlationId, durationMs, recordsProcessed });
      return { success: true, correlationId, durationMs, recordsProcessed, result };
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      if (dbRun && jobLogsRepo && typeof jobLogsRepo.finishJobRun === 'function') {
        await jobLogsRepo.finishJobRun(dbRun.id, {
          status: 'failed',
          durationMs,
          recordsProcessed: 0,
          errorSummary: err.message
        }).catch(() => null);
      }

      log.error('job_failed', { jobName, correlationId, durationMs, error: err.message });
      throw err;
    }
  });
}

module.exports = {
  runTrackedJob
};
