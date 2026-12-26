'use strict';

/**
 * Environment & Database Safety Guard for PostgreSQL Integration & Migration Runs.
 *
 * Canonical shared DB-DEV / Testing / Trial Neon replica:
 *   - ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech / neondb
 *
 * Strictly forbids execution against:
 *   - Active Production (ep-still-block-bifdmum1): CWP MINOR APP NEW PROD / production (NO-TOUCH)
 *   - Prod Backup (ep-quiet-fire-bitwk7kr): backup-pre-mig090-20261224 (NO-TOUCH)
 *   - Legacy Production DB-B (ep-round-glitter-bias6ik4): CWP MINOR APP PROD DB / production (NO-TOUCH)
 *   - Legacy Prod Backup (ep-rough-king-bijvp846): backup-pre-dcc-backfill-20261221 (NO-TOUCH)
 *   - DB-A (ep-gentle-flower-aoym4u09): Archived CWP DATA PRODUCTION (NO-TOUCH)
 *   - DB-C (ep-wild-wave-b3b9l7xf): Stale local dev branch (NO-TOUCH)
 *   - Retired legacy dev branches: ep-mute-breeze-bi93y919, ep-royal-moon-bipdfo5t
 */

const VERIFIED_DB_DEV_HOST_PREFIX = 'ep-weathered-frost-bi6gwflo';
const VERIFIED_DB_DEV_CANONICAL_HOST = 'ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech';
const VERIFIED_DB_DEV_DATABASE = 'neondb';

const FORBIDDEN_HOST_PREFIXES = Object.freeze([
  { prefix: 'ep-still-block-bifdmum1', label: 'Active Production (CWP MINOR APP NEW PROD — NO-TOUCH)' },
  { prefix: 'ep-quiet-fire-bitwk7kr', label: 'Production Backup (backup-pre-mig090-20261224 — NO-TOUCH)' },
  { prefix: 'ep-round-glitter-bias6ik4', label: 'Legacy Production DB-B (CWP MINOR APP PROD DB — NO-TOUCH)' },
  { prefix: 'ep-rough-king-bijvp846', label: 'Legacy Production Backup (backup-pre-dcc-backfill-20261221 — NO-TOUCH)' },
  { prefix: 'ep-gentle-flower-aoym4u09', label: 'DB-A (Archived CWP DATA PRODUCTION — NO-TOUCH)' },
  { prefix: 'ep-wild-wave-b3b9l7xf', label: 'DB-C (Stale Local Branch — NO-TOUCH)' },
  { prefix: 'ep-mute-breeze-bi93y919', label: 'Retired Legacy Dev Host (use ep-weathered-frost-bi6gwflo)' },
  { prefix: 'ep-royal-moon-bipdfo5t', label: 'Retired Legacy Dev Host (use ep-weathered-frost-bi6gwflo)' },
]);

function extractNeonBranchKey(hostname) {
  return String(hostname || '').trim().toLowerCase().replace(/-pooler\./, '.');
}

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
  const cleanHost = extractNeonBranchKey(hostname);
  for (const entry of FORBIDDEN_HOST_PREFIXES) {
    if (cleanHost === entry.prefix || cleanHost.startsWith(`${entry.prefix}.`)) {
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

  if (extractNeonBranchKey(parsed.host) !== VERIFIED_DB_DEV_CANONICAL_HOST || parsed.databaseName !== VERIFIED_DB_DEV_DATABASE || (unpooledUrl.trim() && (extractNeonBranchKey(parseSafeHost(unpooledUrl).host) !== VERIFIED_DB_DEV_CANONICAL_HOST || parseSafeHost(unpooledUrl).databaseName !== VERIFIED_DB_DEV_DATABASE))) {
    const err = new Error('BLOCKED: Only the verified development database is allowed.');
    err.code = 'DB_GUARD_UNVERIFIED_TARGET'; err.isBlocked = true; throw err;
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
      'Set TEST_DATABASE_URL to the verified DB-DEV branch (ep-weathered-frost-bi6gwflo / neondb).'
    );
    err.code = 'DB_DEV_NOT_CONFIGURED';
    err.isBlocked = true;
    throw err;
  }

  if (
    String(env.RAILWAY_ENVIRONMENT_NAME || '').toLowerCase() === 'production' ||
    String(env.RAILWAY_ENVIRONMENT || '').toLowerCase() === 'production'
  ) {
    const err = new Error('BLOCKED: Refusing to run destructive/integration tests inside Railway production environment.');
    err.code = 'DB_GUARD_PRODUCTION_ENV';
    err.isBlocked = true;
    throw err;
  }

  const parsed = assertSafeTestDatabaseUrl(testUrl, { unpooledUrl: unpooledUrl || ' ' });
  const expectedHostPrefix = String(options.expectedHostPrefix || VERIFIED_DB_DEV_HOST_PREFIX).toLowerCase();
  const expectedCanonicalHost = String(options.expectedCanonicalHost || VERIFIED_DB_DEV_CANONICAL_HOST).toLowerCase();
  const expectedDbName = String(options.expectedDbName || VERIFIED_DB_DEV_DATABASE);

  const canonicalHost = extractNeonBranchKey(parsed.host);
  const hostMatches = options.expectedHostPrefix
    ? canonicalHost.startsWith(`${expectedHostPrefix}.`)
    : canonicalHost === expectedCanonicalHost;

  if (!hostMatches) {
    const err = new Error(
      `BLOCKED: Unverified Neon host '${parsed.host}'. Only verified DB-DEV (${expectedCanonicalHost}) is permitted.`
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
    if (
      !parsedUnpooled.configured ||
      !parsedUnpooled.host.includes(expectedHostPrefix) ||
      (expectedDbName && parsedUnpooled.databaseName !== expectedDbName) ||
      extractNeonBranchKey(parsedUnpooled.host) !== extractNeonBranchKey(parsed.host)
    ) {
      const err = new Error(
        `BLOCKED: TEST_DATABASE_URL_UNPOOLED target '${parsedUnpooled.host || 'invalid'}' does not match verified DB-DEV (${expectedHostPrefix}/${expectedDbName}) or pooled branch parity.`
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
 * Strictly resolves and validates DB_DEV_DATABASE_URL_UNPOOLED for migrations.
 * Rejects pooled URLs, missing env vars, and any forbidden/unverified host.
 */
function resolveVerifiedMigrationDatabaseUrl(env = process.env, options = {}) {
  const unpooledUrl = typeof env.DB_DEV_DATABASE_URL_UNPOOLED === 'string' ? env.DB_DEV_DATABASE_URL_UNPOOLED.trim() : '';
  const pooledUrl = typeof env.DB_DEV_DATABASE_URL === 'string' ? env.DB_DEV_DATABASE_URL.trim() : '';

  if (!unpooledUrl) {
    const err = new Error(
      'BLOCKED: DB_DEV_DATABASE_URL_UNPOOLED is required for migrations (never falls back to pooled DATABASE_URL).'
    );
    err.code = 'DB_DEV_MIGRATION_NOT_CONFIGURED';
    err.isBlocked = true;
    throw err;
  }

  if (
    String(env.RAILWAY_ENVIRONMENT_NAME || '').toLowerCase() === 'production' ||
    String(env.RAILWAY_ENVIRONMENT || '').toLowerCase() === 'production'
  ) {
    const err = new Error('BLOCKED: Refusing to run DB-DEV migrations inside Railway production environment.');
    err.code = 'DB_GUARD_PRODUCTION_ENV';
    err.isBlocked = true;
    throw err;
  }

  const parsed = assertSafeTestDatabaseUrl(unpooledUrl, { unpooledUrl: ' ' });
  const expectedHostPrefix = String(options.expectedHostPrefix || VERIFIED_DB_DEV_HOST_PREFIX).toLowerCase();
  const expectedCanonicalHost = String(options.expectedCanonicalHost || VERIFIED_DB_DEV_CANONICAL_HOST).toLowerCase();
  const expectedDbName = String(options.expectedDbName || VERIFIED_DB_DEV_DATABASE);

  if (parsed.host.includes('-pooler.')) {
    const err = new Error(`BLOCKED: DB_DEV_DATABASE_URL_UNPOOLED must be an unpooled direct Neon host, got '${parsed.host}'.`);
    err.code = 'DB_GUARD_POOLED_MIGRATION';
    err.isBlocked = true;
    throw err;
  }

  const canonicalUnpooledHost = extractNeonBranchKey(parsed.host);
  const unpooledHostMatches = options.expectedHostPrefix
    ? canonicalUnpooledHost.startsWith(`${expectedHostPrefix}.`)
    : canonicalUnpooledHost === expectedCanonicalHost;

  if (!unpooledHostMatches || (expectedDbName && parsed.databaseName !== expectedDbName)) {
    const err = new Error(
      `BLOCKED: Migration URL '${parsed.host}/${parsed.databaseName}' does not match verified DB-DEV (${expectedCanonicalHost}/${expectedDbName}).`
    );
    err.code = 'DB_GUARD_UNVERIFIED_TARGET';
    err.isBlocked = true;
    throw err;
  }

  if (pooledUrl) {
    const parsedPooled = assertSafeTestDatabaseUrl(pooledUrl, { unpooledUrl: ' ' });
    if (
      extractNeonBranchKey(parsedPooled.host) !== extractNeonBranchKey(parsed.host) ||
      parsedPooled.databaseName !== parsed.databaseName
    ) {
      const err = new Error(
        `BLOCKED: DB_DEV_DATABASE_URL (${parsedPooled.host}/${parsedPooled.databaseName}) does not match DB_DEV_DATABASE_URL_UNPOOLED (${parsed.host}/${parsed.databaseName}).`
      );
      err.code = 'DB_GUARD_UNVERIFIED_TARGET';
      err.isBlocked = true;
      throw err;
    }
  }

  return {
    url: unpooledUrl,
    pooledUrl,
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
  if (extractNeonBranchKey(parsed.host) !== VERIFIED_DB_DEV_CANONICAL_HOST || parsed.databaseName !== VERIFIED_DB_DEV_DATABASE) {
    const err = new Error(
      `BLOCKED: Server environment DATABASE_URL '${parsed.host}/${parsed.databaseName}' is not verified DB-DEV.`
    );
    err.code = 'DB_GUARD_UNVERIFIED_TARGET';
    err.isBlocked = true;
    throw err;
  }
  return parsed;
}

/**
 * Classifies whether TEST_DATABASE_URL points to a shared DB-DEV replica,
 * a dedicated non-production disposable test database, an unconfigured target,
 * or a forbidden/production endpoint. Never returns credentials.
 */
function describeDatabaseIsolation(env = process.env) {
  const testParsed = parseSafeHost(env.TEST_DATABASE_URL || '');
  const devParsed = parseSafeHost(env.DB_DEV_DATABASE_URL || env.DATABASE_URL || '');
  if (!testParsed.configured) {
    return { mode: 'unconfigured', isolated: false, testTarget: null, devTarget: devParsed.configured ? `${devParsed.host}/${devParsed.databaseName}` : null };
  }
  const forbidden = classifyProtectedHost(testParsed.host);
  if (forbidden) {
    return {
      mode: 'forbidden',
      isolated: false,
      testTarget: `${testParsed.host}/${testParsed.databaseName}`,
      forbiddenLabel: forbidden.label,
      devTarget: devParsed.configured ? `${devParsed.host}/${devParsed.databaseName}` : null
    };
  }
  const testKey = `${extractNeonBranchKey(testParsed.host)}/${testParsed.databaseName}`;
  const devKey = devParsed.configured ? `${extractNeonBranchKey(devParsed.host)}/${devParsed.databaseName}` : '';
  const sharesDevDb = Boolean(devKey && testKey === devKey);
  return {
    mode: sharesDevDb ? 'shared_db_dev' : 'dedicated_test_db',
    isolated: !sharesDevDb,
    testTarget: `${testParsed.host}/${testParsed.databaseName}`,
    devTarget: devParsed.configured ? `${devParsed.host}/${devParsed.databaseName}` : null,
    warning: sharesDevDb
      ? 'TEST_DATABASE_URL shares the canonical DB-DEV branch (owner-approved shared replica). Tests must use unique keys and rollback/cleanup without mutating historical records.'
      : null
  };
}

/**
 * Guard for destructive schema/truncate tests: refuses to run against shared DB-DEV
 * unless allowSharedDbDev is explicitly true.
 */
function assertIsolatedOrRollbackSafe(env = process.env, { allowSharedDbDev = false } = {}) {
  const info = describeDatabaseIsolation(env);
  if (info.mode === 'forbidden') {
    const err = new Error(`BLOCKED: Test database target is forbidden [${info.forbiddenLabel}].`);
    err.code = 'DB_GUARD_FORBIDDEN_TARGET';
    err.isBlocked = true;
    throw err;
  }
  if (info.mode === 'unconfigured') {
    const err = new Error('BLOCKED: TEST_DATABASE_URL is not configured.');
    err.code = 'DB_DEV_NOT_CONFIGURED';
    err.isBlocked = true;
    throw err;
  }
  if (info.mode === 'shared_db_dev' && !allowSharedDbDev) {
    const err = new Error(
      'BLOCKED: Refusing destructive test against shared DB-DEV branch. ' +
      'Point TEST_DATABASE_URL to a dedicated disposable Neon branch (non-production) or use rolled-back transaction fixtures.'
    );
    err.code = 'DB_GUARD_SHARED_DEV_DESTRUCTIVE';
    err.isBlocked = true;
    throw err;
  }
  return info;
}

module.exports = {
  VERIFIED_DB_DEV_HOST_PREFIX,
  VERIFIED_DB_DEV_CANONICAL_HOST,
  VERIFIED_DB_DEV_DATABASE,
  FORBIDDEN_HOST_PREFIXES,
  extractNeonBranchKey,
  parseSafeHost,
  classifyProtectedHost,
  assertSafeTestDatabaseUrl,
  verifyDbDevBaseline,
  resolveVerifiedTestDatabaseUrl,
  resolveVerifiedMigrationDatabaseUrl,
  assertSafeTestServerEnv,
  describeDatabaseIsolation,
  assertIsolatedOrRollbackSafe,
};
