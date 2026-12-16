/**
 * Track B2B-1A — Module 4: Read-Only Transaction & SQL Allowlist Guard
 * Enforces:
 *   - BEGIN TRANSACTION READ ONLY
 *   - SET LOCAL statement_timeout
 *   - Strict SQL allowlist (SELECT / WITH ... SELECT only; zero DDL/DML/COMMIT)
 *   - Guaranteed ROLLBACK in finally block (success or failure)
 */
'use strict';

const FORBIDDEN_SQL_RE = /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|MERGE|CALL|DO|COPY|VACUUM|ANALYZE|LOCK|COMMIT)\b/i;

function assertAllowedReadOnlySql(sql) {
  const trimmed = String(sql || '').trim();
  if (!trimmed) {
    throw new Error('Empty SQL rejected by read-only guard');
  }
  // Reject multi-statement smuggling (semicolon followed by non-whitespace)
  if (/;\s*\S/.test(trimmed)) {
    const err = new Error('Multi-statement SQL is forbidden in read-only preflight');
    err.code = 'MULTI_STATEMENT_FORBIDDEN';
    throw err;
  }
  if (FORBIDDEN_SQL_RE.test(trimmed)) {
    const err = new Error(`Forbidden SQL keyword detected in read-only preflight: ${trimmed.slice(0, 80)}`);
    err.code = 'FORBIDDEN_SQL_KEYWORD';
    throw err;
  }
  if (!/^(SELECT|WITH)\b/i.test(trimmed)) {
    const err = new Error(`Only SELECT/WITH queries are allowed in read-only preflight: ${trimmed.slice(0, 80)}`);
    err.code = 'SQL_NOT_ALLOWLISTED';
    throw err;
  }
  return trimmed;
}

async function runInReadOnlyTransaction(client, { timeoutMs = 10000 } = {}, fn) {
  const safeTimeout = Math.max(1000, Math.min(30000, Number(timeoutMs) || 10000));
  await client.query('BEGIN TRANSACTION READ ONLY');
  try {
    await client.query(`SET LOCAL statement_timeout = '${safeTimeout}'`);
    const guard = {
      async query(sql, params = []) {
        const safeSql = assertAllowedReadOnlySql(sql);
        return client.query(safeSql, params);
      },
    };
    return await fn(guard);
  } finally {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors on already-closed connections
    }
  }
}

module.exports = {
  assertAllowedReadOnlySql,
  runInReadOnlyTransaction,
};
