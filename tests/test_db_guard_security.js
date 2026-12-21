/**
 * Stage 4 — Test Harness & DB Guard Security Verification (Zero Network / Zero DB Writes)
 */
'use strict';

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const {
  resolveVerifiedTestDatabaseUrl,
  resolveVerifiedMigrationDatabaseUrl,
  assertSafeTestServerEnv,
} = require('../lib/testDbGuard');

const DB_DEV_URL = 'postgresql://user:redacted@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const DB_DEV_UNPOOLED_URL = 'postgresql://user:redacted@ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const DB_C_URL = 'postgresql://user:redacted@ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech/cwp_customer_db?sslmode=require';
const DB_A_URL = 'postgresql://user:redacted@ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const DB_B_URL = 'postgresql://user:redacted@ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const RETIRED_MUTE_BREEZE_URL = 'postgresql://user:redacted@ep-mute-breeze-bi93y919-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const RETIRED_ROYAL_MOON_URL = 'postgresql://user:redacted@ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const UNKNOWN_NEON_URL = 'postgresql://user:redacted@ep-unknown-branch-999999.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const WRONG_DB_NAME_URL = 'postgresql://user:redacted@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/cwp_customer_db?sslmode=require';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

console.log('\n=== DB GUARD & TEST HARNESS SECURITY TESTS (MOCKED, ZERO DB WRITES) ===\n');

check('1. DB-DEV explicit TEST_DATABASE_URL -> Allowed', () => {
  const res = resolveVerifiedTestDatabaseUrl({
    TEST_DATABASE_URL: DB_DEV_URL,
    TEST_DATABASE_URL_UNPOOLED: DB_DEV_UNPOOLED_URL,
  });
  assert.strictEqual(res.host, 'ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech');
  assert.strictEqual(res.databaseName, 'neondb');
});

check('2. DB-C endpoint -> Rejected', () => {
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: DB_C_URL }),
    (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
  );
});

check('3. DB-A endpoint -> Rejected', () => {
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: DB_A_URL }),
    (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
  );
});

check('4. DB-B endpoint -> Rejected', () => {
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: DB_B_URL }),
    (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
  );
});

check('5. TEST_DATABASE_URL missing (even if DATABASE_URL is set) -> Rejected', () => {
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ DATABASE_URL: DB_DEV_URL }),
    (e) => e.code === 'DB_DEV_NOT_CONFIGURED' && e.isBlocked === true
  );
});

check('6. DATABASE_URL=DB-C, TEST_DATABASE_URL=DB-DEV -> Only DB-DEV used', () => {
  const res = resolveVerifiedTestDatabaseUrl({
    DATABASE_URL: DB_C_URL,
    DATABASE_URL_UNPOOLED: DB_C_URL,
    TEST_DATABASE_URL: DB_DEV_URL,
  });
  assert.strictEqual(res.host, 'ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech');
  assert.strictEqual(res.databaseName, 'neondb');
});

check('7. TEST_DATABASE_URL=DB-C, DATABASE_URL=DB-DEV -> Rejected', () => {
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({
      TEST_DATABASE_URL: DB_C_URL,
      DATABASE_URL: DB_DEV_URL,
    }),
    (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
  );
});

check('8. Browser server inherits unsafe DATABASE_URL -> Rejected', () => {
  assert.throws(
    () => assertSafeTestServerEnv({ DATABASE_URL: DB_C_URL }),
    (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
  );
  assert.throws(
    () => assertSafeTestServerEnv({ DATABASE_URL: UNKNOWN_NEON_URL }),
    (e) => e.code === 'DB_GUARD_UNVERIFIED_TARGET' && e.isBlocked === true
  );
});

check('9. Invalid or unverified Neon identity / wrong DB name -> Rejected', () => {
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: UNKNOWN_NEON_URL }),
    (e) => e.code === 'DB_GUARD_UNVERIFIED_TARGET' && e.isBlocked === true
  );
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: WRONG_DB_NAME_URL }),
    (e) => e.code === 'DB_GUARD_UNVERIFIED_TARGET' && e.isBlocked === true
  );
});

check('10. Malformed connection string -> Rejected', () => {
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: 'not-a-valid-url' }),
    (e) => e.code === 'DB_DEV_NOT_CONFIGURED' && e.isBlocked === true
  );
});

check('11. WS-04 QA & Browser E2E fail closed (exit 2) when TEST_DATABASE_URL is unset', () => {
  const root = path.resolve(__dirname, '..');
  const cleanEnv = { ...process.env };
  delete cleanEnv.TEST_DATABASE_URL;
  delete cleanEnv.TEST_DATABASE_URL_UNPOOLED;

  const qa = spawnSync('node', ['tests/test_service_consumption_history_qa.js'], {
    cwd: root,
    env: cleanEnv,
    encoding: 'utf8',
  });
  assert.strictEqual(qa.status, 2, `Expected QA exit 2, got ${qa.status}: ${qa.stderr}`);

  const e2e = spawnSync('node', ['tests/test_ws04_history_browser_e2e.js'], {
    cwd: root,
    env: cleanEnv,
    encoding: 'utf8',
  });
  assert.strictEqual(e2e.status, 2, `Expected E2E exit 2, got ${e2e.status}: ${e2e.stderr}`);
});

check('12. Retired legacy dev hosts (ep-mute-breeze, ep-royal-moon) -> Rejected', () => {
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: RETIRED_MUTE_BREEZE_URL }),
    (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
  );
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: RETIRED_ROYAL_MOON_URL }),
    (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
  );
});

check('13. Migration guard rejects pooled URLs & missing DB_DEV_DATABASE_URL_UNPOOLED, accepts verified unpooled', () => {
  assert.throws(
    () => resolveVerifiedMigrationDatabaseUrl({ DB_DEV_DATABASE_URL: DB_DEV_URL }),
    (e) => e.code === 'DB_DEV_MIGRATION_NOT_CONFIGURED' && e.isBlocked === true
  );
  assert.throws(
    () => resolveVerifiedMigrationDatabaseUrl({ DB_DEV_DATABASE_URL_UNPOOLED: DB_DEV_URL }),
    (e) => e.code === 'DB_GUARD_POOLED_MIGRATION' && e.isBlocked === true
  );
  assert.throws(
    () => resolveVerifiedMigrationDatabaseUrl({ DB_DEV_DATABASE_URL_UNPOOLED: DB_B_URL.replace('-pooler.', '.') }),
    (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
  );
  const ok = resolveVerifiedMigrationDatabaseUrl({
    DB_DEV_DATABASE_URL: DB_DEV_URL,
    DB_DEV_DATABASE_URL_UNPOOLED: DB_DEV_UNPOOLED_URL,
  });
  assert.strictEqual(ok.host, 'ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech');
  assert.strictEqual(ok.databaseName, 'neondb');
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
