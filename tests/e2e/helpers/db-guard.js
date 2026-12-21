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

// Production identifiers that must NEVER be used in tests.
const PRODUCTION_HOSTNAMES = [
  'ep-round-glitter-bias6ik4', // Live Production Neon hostname (NO-TOUCH)
  'ep-round-glitter-bias6ik4-pooler',
  'ep-gentle-flower-aoym4u09', // Frozen DB-A Neon hostname
  'ep-gentle-flower-aoym4u09-pooler',
  'ep-wild-wave-b3b9l7xf',    // Stale DB-C Neon hostname
  'ep-wild-wave-b3b9l7xf-pooler',
  'cwpdata.up.railway.app',    // Production Railway domain
];

const PRODUCTION_DATABASE_NAMES = [
  'cwp_customer_db',          // Production database name
  'neondb',                   // Default Neon production database
];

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

  const hostname = (parsed.hostname || '').toLowerCase();
  const pathname = parsed.pathname || '';
  const databaseName = pathname.replace(/^\//, '').toLowerCase();

  // Check hostnames
  for (const prodHost of PRODUCTION_HOSTNAMES) {
    if (hostname === prodHost || hostname.endsWith('.' + prodHost)) {
      return true;
    }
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

  return {
    mode: 'database',
    databaseUrl: testDbUrl.trim(),
  };
}

module.exports = {
  validateTestDatabaseIsolation,
  isProductionDatabaseUrl,
};
