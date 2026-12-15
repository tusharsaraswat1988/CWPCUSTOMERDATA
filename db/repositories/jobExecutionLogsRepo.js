/**
 * Repository Interface for job_execution_logs (Package F — OBS-01..04)
 * DDL-independent: checks table existence before querying so pre-050a environments
 * can still run background jobs with structured JSON logging.
 */
const db = require('../index');

async function isJobExecutionLogsTableReady(client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT to_regclass('public.job_execution_logs') IS NOT NULL AS exists`
  );
  return !!(res.rows[0] && res.rows[0].exists);
}

async function startJobRun({ jobName, correlationId = null, metadata = null }, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.job_execution_logs (
       job_name, correlation_id, status, started_at, metadata
     ) VALUES ($1, $2, 'running', CURRENT_TIMESTAMP, $3::jsonb)
     RETURNING *`,
    [jobName, correlationId, metadata ? JSON.stringify(metadata) : null]
  );
  return res.rows[0] || null;
}

async function finishJobRun(id, { status, durationMs = null, recordsProcessed = 0, errorSummary = null, metadata = null }, client = null) {
  if (!id) return null;
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.job_execution_logs
     SET status = $2,
         finished_at = CURRENT_TIMESTAMP,
         duration_ms = $3,
         records_processed = $4,
         error_summary = $5,
         metadata = COALESCE($6::jsonb, metadata)
     WHERE id = $1
     RETURNING *`,
    [id, status, durationMs, recordsProcessed, errorSummary, metadata ? JSON.stringify(metadata) : null]
  );
  return res.rows[0] || null;
}

async function listRecentRuns(jobName = null, limit = 25, client = null) {
  const runner = client || db;
  const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 200);
  const res = await runner.query(
    `SELECT * FROM public.job_execution_logs
     WHERE ($1::varchar IS NULL OR job_name = $1)
     ORDER BY started_at DESC
     LIMIT $2`,
    [jobName, safeLimit]
  );
  return res.rows;
}

module.exports = {
  isJobExecutionLogsTableReady,
  startJobRun,
  finishJobRun,
  listRecentRuns
};
