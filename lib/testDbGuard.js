'use strict';

/**
 * Environment & Database Safety Guard for Phase 1 PostgreSQL Integration Tests.
 *
 * Strictly forbids execution against:
 *   - DB-A (ep-gentle-flower-aoym4u09): Frozen original source (048)
 *   - DB-B (ep-round-glitter-bias6ik4): Live Railway production (058)
 *   - DB-C (ep-wild-wave-b3b9l7xf): Stale local dev branch (046)
 *
 * Requires an isolated DB-DEV Neon branch cloned from DB-B at schema baseline >= 058.
 */

const VERIFIED_DB_DEV_HOST_PREFIX = 'ep-royal-moon-bipdfo5t';
const VERIFIED_DB_DEV_DATABASE = 'neondb';

const FORBIDDEN_HOST_PREFIXES = Object.freeze([
  { prefix: 'ep-gentle-flower-aoym4u09', label: 'DB-A (Frozen Original Source, schema 048)' },
  { prefix: 'ep-round-glitter-bias6ik4', label: 'DB-B (Live Production Database, schema 058)' },
  { prefix: 'ep-wild-wave-b3b9l7xf', label: 'DB-C (Stale Local Branch, schema 046)' },
]);

function parseSafeHost(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { configured: false, host: '', databaseName: '', error: 'Database URL is empty or not configured' };
  }
  const normalized = rawUrl.trim().replace(/^postgresql:\/\//i, 'http://').replace(/^postgres:\/\//i, 'http://');
  try {
    const u = new URL(normalized);
    return {
      configured: true,
      host: String(u.hostname || '').toLowerCase(),
      port: u.port || '5432',
      databaseName: String(u.pathname || '').replace(/^\//, ''),
      error: null,
    };
  } catch (err) {
    return { configured: false, host: '', databaseName: '', error: `Invalid database URL format: ${err.message}` };
  }
}

function classifyProtectedHost(hostname) {
  const cleanHost = String(hostname || '').toLowerCase();
  for (const entry of FORBIDDEN_HOST_PREFIXES) {
    if (cleanHost.includes(entry.prefix)) {
      return entry;
    }
  }
  return null;
}

function assertSafeTestDatabaseUrl(rawUrl, options = {}) {
  const unpooledUrl = options.unpooledUrl || process.env.TEST_DATABASE_URL_UNPOOLED || process.env.DATABASE_URL_UNPOOLED || '';
  const parsed = parseSafeHost(rawUrl);
  if (!parsed.configured) {
    const err = new Error(`BLOCKED: ${parsed.error}. Provision an isolated DB-DEV Neon branch from DB-B (schema 058) and set TEST_DATABASE_URL or DATABASE_URL.`);
    err.code = 'DB_DEV_NOT_CONFIGURED';
    err.isBlocked = true;
    throw err;
  }

  const forbidden = classifyProtectedHost(parsed.host);
  if (forbidden) {
    const err = new Error(
      `BLOCKED: Refusing to run tests against protected/forbidden endpoint '${parsed.host}' [${forbidden.label}]. ` +
      'Provision an isolated DB-DEV Neon branch cloned from DB-B at schema 058.'
    );
    err.code = 'DB_GUARD_FORBIDDEN_TARGET';
    err.host = parsed.host;
    err.targetLabel = forbidden.label;
    err.isBlocked = true;
    throw err;
  }

  if (unpooledUrl) {
    const parsedUnpooled = parseSafeHost(unpooledUrl);
    const forbiddenUnpooled = classifyProtectedHost(parsedUnpooled.host);
    if (forbiddenUnpooled) {
      const err = new Error(
        `BLOCKED: Unpooled URL points to protected/forbidden endpoint '${parsedUnpooled.host}' [${forbiddenUnpooled.label}].`
      );
      err.code = 'DB_GUARD_FORBIDDEN_TARGET';
      err.host = parsedUnpooled.host;
      err.isBlocked = true;
      throw err;
    }
  }

  if (String(process.env.RAILWAY_ENVIRONMENT_NAME || '').toLowerCase() === 'production') {
    const err = new Error('BLOCKED: Refusing to run destructive/integration tests inside Railway production environment.');
    err.code = 'DB_GUARD_PRODUCTION_ENV';
    err.isBlocked = true;
    throw err;
  }

  return parsed;
}

async function verifyDbDevBaseline(runner, options = {}) {
  const minMigration = String(options.minMigration || '058');
  let migRes;
  try {
    migRes = await runner.query(
      `SELECT MAX(version) AS max_version, COUNT(*)::int AS migration_count
       FROM meta.schema_migrations`
    );
  } catch (err) {
    const out = new Error(`BLOCKED: Unable to inspect meta.schema_migrations on target DB (${err.message}). Ensure DB-DEV was cloned from DB-B.`);
    out.code = 'DB_DEV_MIGRATION_TABLE_MISSING';
    out.isBlocked = true;
    throw out;
  }

  const maxVersion = String(migRes.rows[0]?.max_version || '');
  const migrationCount = Number(migRes.rows[0]?.migration_count || 0);
  if (!maxVersion || maxVersion.localeCompare(minMigration) < 0) {
    const out = new Error(
      `BLOCKED: Target database schema baseline is '${maxVersion || 'none'}' (< required '${minMigration}'). ` +
      'Refusing to run against stale/un-migrated schema. Provision a fresh DB-DEV clone from DB-B (058).'
    );
    out.code = 'DB_DEV_SCHEMA_MISMATCH';
    out.maxVersion = maxVersion;
    out.isBlocked = true;
    throw out;
  }

  return {
    ok: true,
    maxVersion,
    migrationCount,
  };
}

/**
 * Strictly resolves and validates an explicit TEST_DATABASE_URL for DB-DEV-writing tests.
 * Never falls back to DATABASE_URL or .env. Rejects DB-A, DB-B, DB-C, malformed URLs,
 * and any unverified Neon host or database name.
 */
function resolveVerifiedTestDatabaseUrl(env = process.env, options = {}) {
  const testUrl = typeof env.TEST_DATABASE_URL === 'string' ? env.TEST_DATABASE_URL.trim() : '';
  const unpooledUrl = typeof env.TEST_DATABASE_URL_UNPOOLED === 'string' ? env.TEST_DATABASE_URL_UNPOOLED.trim() : '';

  if (!testUrl) {
    const err = new Error(
      'BLOCKED: TEST_DATABASE_URL is required for DB-writing tests (never falls back to DATABASE_URL or .env). ' +
      'Set TEST_DATABASE_URL to the verified DB-DEV branch (ep-royal-moon-bipdfo5t / neondb).'
    );
    err.code = 'DB_DEV_NOT_CONFIGURED';
    err.isBlocked = true;
    throw err;
  }

  if (String(env.RAILWAY_ENVIRONMENT_NAME || '').toLowerCase() === 'production') {
    const err = new Error('BLOCKED: Refusing to run destructive/integration tests inside Railway production environment.');
    err.code = 'DB_GUARD_PRODUCTION_ENV';
    err.isBlocked = true;
    throw err;
  }

  const parsed = assertSafeTestDatabaseUrl(testUrl, { unpooledUrl: unpooledUrl || ' ' });
  const expectedHostPrefix = String(options.expectedHostPrefix || VERIFIED_DB_DEV_HOST_PREFIX).toLowerCase();
  const expectedDbName = String(options.expectedDbName || VERIFIED_DB_DEV_DATABASE);

  if (!parsed.host.includes(expectedHostPrefix)) {
    const err = new Error(
      `BLOCKED: Unverified Neon host '${parsed.host}'. Only verified DB-DEV (${expectedHostPrefix}) is permitted.`
    );
    err.code = 'DB_GUARD_UNVERIFIED_TARGET';
    err.host = parsed.host;
    err.isBlocked = true;
    throw err;
  }

  if (expectedDbName && parsed.databaseName !== expectedDbName) {
    const err = new Error(
      `BLOCKED: Unexpected database name '${parsed.databaseName}' on '${parsed.host}'. Expected '${expectedDbName}'.`
    );
    err.code = 'DB_GUARD_UNVERIFIED_TARGET';
    err.host = parsed.host;
    err.isBlocked = true;
    throw err;
  }

  if (unpooledUrl) {
    const parsedUnpooled = parseSafeHost(unpooledUrl);
    if (!parsedUnpooled.configured || !parsedUnpooled.host.includes(expectedHostPrefix) || (expectedDbName && parsedUnpooled.databaseName !== expectedDbName)) {
      const err = new Error(
        `BLOCKED: TEST_DATABASE_URL_UNPOOLED target '${parsedUnpooled.host || 'invalid'}' does not match verified DB-DEV (${expectedHostPrefix}/${expectedDbName}).`
      );
      err.code = 'DB_GUARD_UNVERIFIED_TARGET';
      err.isBlocked = true;
      throw err;
    }
  }

  return {
    url: testUrl,
    unpooledUrl,
    host: parsed.host,
    databaseName: parsed.databaseName,
    sanitizedHost: `${parsed.host}/${parsed.databaseName}`,
  };
}

/**
 * Validates that a spawned browser-E2E server environment explicitly uses verified DB-DEV
 * and does not inherit an unsafe DATABASE_URL.
 */
function assertSafeTestServerEnv(serverEnv = {}) {
  const rawDbUrl = typeof serverEnv.DATABASE_URL === 'string' ? serverEnv.DATABASE_URL.trim() : '';
  const parsed = assertSafeTestDatabaseUrl(rawDbUrl, { unpooledUrl: serverEnv.DATABASE_URL_UNPOOLED || ' ' });
  if (!parsed.host.includes(VERIFIED_DB_DEV_HOST_PREFIX) || parsed.databaseName !== VERIFIED_DB_DEV_DATABASE) {
    const err = new Error(
      `BLOCKED: Server environment DATABASE_URL '${parsed.host}/${parsed.databaseName}' is not verified DB-DEV.`
    );
    err.code = 'DB_GUARD_UNVERIFIED_TARGET';
    err.isBlocked = true;
    throw err;
  }
  return parsed;
}

module.exports = {
  VERIFIED_DB_DEV_HOST_PREFIX,
  VERIFIED_DB_DEV_DATABASE,
  FORBIDDEN_HOST_PREFIXES,
  parseSafeHost,
  classifyProtectedHost,
  assertSafeTestDatabaseUrl,
  verifyDbDevBaseline,
  resolveVerifiedTestDatabaseUrl,
  assertSafeTestServerEnv,
};
