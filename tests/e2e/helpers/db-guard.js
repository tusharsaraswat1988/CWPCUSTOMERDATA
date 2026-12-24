/**
 * CWP Admin V2 - Database Isolation Guard
 * =========================================
 * Ensures the E2E test environment NEVER connects to the production database.
 *
 * Rules enforced:
 * 1. TEST_DATABASE_URL must be explicitly configured.
 * 2. Production database URLs are rejected.
 * 3. Production Neon hostname/project identifiers are rejected.
 * 4. Never falls back to .env, .env.prod.env or production credentials.
 * 5. Never silently inherits production DATABASE_URL.
 * 6. Fails immediately if isolation cannot be guaranteed.
 */

'use strict';

const { URL } = require('url');

// Production & protected identifiers that must NEVER be used in tests.
const VERIFIED_DB_DEV_CANONICAL_HOST = 'ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech';

const PRODUCTION_HOSTNAMES = [
  'ep-still-block-bifdmum1',   // Active Production Neon hostname (CWP MINOR APP NEW PROD — NO-TOUCH)
  'ep-quiet-fire-bitwk7kr',    // Production Backup Neon hostname (NO-TOUCH)
  'ep-round-glitter-bias6ik4', // Legacy Production DB-B Neon hostname (NO-TOUCH)
  'ep-rough-king-bijvp846',    // Legacy Production Backup Neon hostname (NO-TOUCH)
  'ep-gentle-flower-aoym4u09', // Archived DB-A Neon hostname (NO-TOUCH)
  'ep-wild-wave-b3b9l7xf',     // Stale DB-C Neon hostname (NO-TOUCH)
  'ep-mute-breeze-bi93y919',   // Retired Legacy Dev hostname
  'ep-royal-moon-bipdfo5t',    // Retired Legacy Dev hostname
  'cwpdetailers.in',           // Production domain
  'cwpdata.up.railway.app',    // Production Railway domain
];

const PRODUCTION_DATABASE_NAMES = [
  'cwp_customer_db',          // Production database name
  'neondb',                   // Default Neon production database
];

function normalizeNeonHost(hostname) {
  return String(hostname || '').trim().toLowerCase().replace(/-pooler\./, '.');
}

/**
 * Checks whether a database URL points to production infrastructure.
 * @param {string} databaseUrl
 * @returns {boolean} true if the URL is production
 */
function isProductionDatabaseUrl(databaseUrl) {
  if (!databaseUrl || typeof databaseUrl !== 'string') {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch (_) {
    // If we can't parse it, treat it as unsafe (fail closed).
    return true;
  }

  const rawHostname = (parsed.hostname || '').toLowerCase();
  const hostname = normalizeNeonHost(rawHostname);
  const pathname = parsed.pathname || '';
  const databaseName = pathname.replace(/^\//, '').toLowerCase();

  // Check hostnames (exact, Neon subdomain prefix, or domain suffix)
  for (const prodHost of PRODUCTION_HOSTNAMES) {
    if (
      hostname === prodHost ||
      hostname.startsWith(prodHost + '.') ||
      hostname.endsWith('.' + prodHost)
    ) {
      return true;
    }
  }

  // Verified DB-DEV uses database name 'neondb'; only flag 'neondb' as production
  // if the host is NOT verified DB-DEV.
  if (hostname === VERIFIED_DB_DEV_CANONICAL_HOST && databaseName === 'neondb') {
    return false;
  }

  // Check database names
  for (const prodDb of PRODUCTION_DATABASE_NAMES) {
    if (databaseName === prodDb) {
      return true;
    }
  }

  return false;
}

/**
 * Validates that the test environment is isolated from production.
 *
 * Supports two modes:
 * 1. LOCAL MODE: NODE_ENV=test with no DATABASE_URL. Uses temp DATA_FILE.
 *    TEST_DATABASE_URL is NOT required because no database is involved.
 * 2. DATABASE MODE: TEST_DATABASE_URL is set to a separate test database.
 *    Must not point to production.
 *
 * Throws immediately if isolation cannot be guaranteed.
 * @returns {Object} { mode: 'local'|'database', databaseUrl: string|null }
 */
function validateTestDatabaseIsolation() {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  const prodDbUrl = process.env.DATABASE_URL;

  // Detect local mode: NODE_ENV=test and no DATABASE_URL configured.
  const isLocalMode =
    process.env.NODE_ENV === 'test' &&
    (!prodDbUrl || !prodDbUrl.trim());

  // LOCAL MODE: No database involved, uses temp DATA_FILE only.
  // TEST_DATABASE_URL is not required.
  if (isLocalMode) {
    if (testDbUrl && testDbUrl.trim()) {
      // If TEST_DATABASE_URL is explicitly set in local mode, validate it's not production.
      if (isProductionDatabaseUrl(testDbUrl)) {
        throw new Error(
          '[DB-GUARD] TEST_DATABASE_URL points to a production database. ' +
          'Production database connections are prohibited in E2E tests. ' +
          'Use a separate disposable test database.'
        );
      }
      if (prodDbUrl && prodDbUrl.trim() && prodDbUrl === testDbUrl.trim()) {
        throw new Error(
          '[DB-GUARD] TEST_DATABASE_URL must not equal DATABASE_URL (production). ' +
          'Use a separate test database.'
        );
      }
    }
    return { mode: 'local', databaseUrl: null };
  }

  // DATABASE MODE: TEST_DATABASE_URL must be explicitly configured.
  if (!testDbUrl || !testDbUrl.trim()) {
    throw new Error(
      '[DB-GUARD] TEST_DATABASE_URL is not set. ' +
      'A separate test database is required for E2E tests. ' +
      'Set TEST_DATABASE_URL to a disposable PostgreSQL/Neon test database. ' +
      'Do not use the production DATABASE_URL.'
    );
  }

  // Rule: Reject production database URLs.
  if (isProductionDatabaseUrl(testDbUrl)) {
    throw new Error(
      '[DB-GUARD] TEST_DATABASE_URL points to a production database. ' +
      'Production database connections are prohibited in E2E tests. ' +
      'Use a separate disposable test database.'
    );
  }

  // Rule: Never silently inherit production DATABASE_URL.
  if (prodDbUrl && prodDbUrl.trim() && prodDbUrl === testDbUrl.trim()) {
    throw new Error(
      '[DB-GUARD] TEST_DATABASE_URL must not equal DATABASE_URL (production). ' +
      'Use a separate test database.'
    );
  }

  // Rule: Fail closed on unknown Neon endpoints (must be verified DB-DEV or local Postgres).
  try {
    const parsedTest = new URL(testDbUrl.trim());
    const normalizedHost = normalizeNeonHost(parsedTest.hostname);
    if (normalizedHost.endsWith('.neon.tech') && normalizedHost !== VERIFIED_DB_DEV_CANONICAL_HOST) {
      throw new Error(
        `[DB-GUARD] TEST_DATABASE_URL points to unverified Neon host '${parsedTest.hostname}'. ` +
        `Only verified DB-DEV (${VERIFIED_DB_DEV_CANONICAL_HOST}) is permitted.`
      );
    }
  } catch (err) {
    if (err.message.startsWith('[DB-GUARD]')) throw err;
    throw new Error(`[DB-GUARD] TEST_DATABASE_URL is malformed: ${err.message}`);
  }

  return {
    mode: 'database',
    databaseUrl: testDbUrl.trim(),
  };
}

module.exports = {
  validateTestDatabaseIsolation,
  isProductionDatabaseUrl,
  normalizeNeonHost,
};
