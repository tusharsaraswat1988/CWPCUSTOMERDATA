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

async function touchJobHeartbeat(id, { metadata = null } = {}, client = null) {
  if (!id) return null;
  const runner = client || db;
  const extra = metadata && typeof metadata === 'object' ? metadata : {};
  const res = await runner.query(
    `UPDATE public.job_execution_logs
     SET metadata = COALESCE(metadata, '{}'::jsonb)
       || $2::jsonb
       || jsonb_build_object('lastHeartbeatAt', to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
     WHERE id = $1
       AND status = 'running'
     RETURNING id, metadata`,
    [id, JSON.stringify(extra)]
  );
  return res.rows[0] || null;
}

async function recoverStaleRunningJobs({
  maxAgeMinutes = 30,
  heartbeatGraceMinutes = 10,
  checkAdvisoryLocks = true,
  jobNames = null
} = {}, client = null) {
  const runner = client || db;
  const ready = await isJobExecutionLogsTableReady(runner);
  if (!ready) {
    return { recoveredCount: 0, recoveredJobs: [], skippedActiveLockCount: 0, skippedFreshHeartbeatCount: 0 };
  }
  const safeMaxAge = Math.min(Math.max(Math.trunc(Number(maxAgeMinutes) || 30), 1), 1440);
  const safeHeartbeatGrace = Math.min(Math.max(Math.trunc(Number(heartbeatGraceMinutes) || 10), 1), 240);
  const filterNames = Array.isArray(jobNames) && jobNames.length > 0 ? jobNames.map(String) : null;

  // Inspect candidate stale running rows first so we never kill an active job holding a PG advisory lock
  // or emitting a fresh heartbeat (safe for multi-instance deployments and >30 min long-running jobs).
  const candidatesRes = await runner.query(
    `SELECT id, job_name, correlation_id, started_at, metadata
     FROM public.job_execution_logs
     WHERE status = 'running'
       AND started_at < NOW() - make_interval(mins => $1)
       AND ($2::varchar[] IS NULL OR job_name = ANY($2::varchar[]))
     ORDER BY started_at ASC`,
    [safeMaxAge, filterNames]
  );

  const candidates = candidatesRes.rows || [];
  if (candidates.length === 0) {
    return { recoveredCount: 0, recoveredJobs: [], skippedActiveLockCount: 0, skippedFreshHeartbeatCount: 0 };
  }

  const nowMs = Date.now();
  const heartbeatCutoffMs = nowMs - safeHeartbeatGrace * 60 * 1000;
  const lockKeysToCheck = new Set();
  const toRecoverIds = [];
  let skippedFreshHeartbeatCount = 0;
  let skippedActiveLockCount = 0;

  const afterHeartbeatFilter = [];
  for (const row of candidates) {
    const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    const hbRaw = meta.lastHeartbeatAt;
    if (hbRaw) {
      const hbMs = Date.parse(String(hbRaw));
      if (Number.isFinite(hbMs) && hbMs >= heartbeatCutoffMs) {
        skippedFreshHeartbeatCount++;
        continue;
      }
    }
    if (checkAdvisoryLocks && typeof meta.lockKey === 'string' && meta.lockKey.trim()) {
      lockKeysToCheck.add(meta.lockKey.trim());
    }
    afterHeartbeatFilter.push(row);
  }

  const activeLockKeys = new Set();
  if (checkAdvisoryLocks && lockKeysToCheck.size > 0) {
    try {
      const lockArr = Array.from(lockKeysToCheck);
      const lockRes = await runner.query(
        `SELECT k.lock_key
         FROM unnest($1::text[]) AS k(lock_key)
         WHERE EXISTS (
           SELECT 1 FROM pg_locks l
           WHERE l.locktype = 'advisory'
             AND l.granted = true
             AND ((l.classid::bigint << 32) | (l.objid::bigint & 4294967295)) = hashtext(k.lock_key)::bigint
         )`,
        [lockArr]
      );
      for (const r of (lockRes.rows || [])) {
        if (r && r.lock_key) activeLockKeys.add(r.lock_key);
      }
    } catch {
      // If pg_locks inspection is unavailable, fall back strictly to age + heartbeat check
    }
  }

  for (const row of afterHeartbeatFilter) {
    const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    const lk = typeof meta.lockKey === 'string' ? meta.lockKey.trim() : '';
    if (lk && activeLockKeys.has(lk)) {
      skippedActiveLockCount++;
      continue;
    }
    toRecoverIds.push(row.id);
  }

  if (toRecoverIds.length === 0) {
    return { recoveredCount: 0, recoveredJobs: [], skippedActiveLockCount, skippedFreshHeartbeatCount };
  }

  const res = await runner.query(
    `UPDATE public.job_execution_logs
     SET status = 'failed',
         finished_at = CURRENT_TIMESTAMP,
         error_summary = 'abandoned_stale_run_recovered',
         metadata = COALESCE(metadata, '{}'::jsonb) || '{"recoveryReason":"stale_running_recovered"}'::jsonb
     WHERE id = ANY($1::uuid[])
       AND status = 'running'
     RETURNING id, job_name, correlation_id, started_at, finished_at, status, error_summary`,
    [toRecoverIds]
  );
  return {
    recoveredCount: res.rows.length,
    recoveredJobs: res.rows,
    skippedActiveLockCount,
    skippedFreshHeartbeatCount
  };
}

module.exports = {
  isJobExecutionLogsTableReady,
  startJobRun,
  finishJobRun,
  touchJobHeartbeat,
  listRecentRuns,
  recoverStaleRunningJobs
};
