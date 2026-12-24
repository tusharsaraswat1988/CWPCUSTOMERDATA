/**
 * Stage 4 â€” Test Harness & DB Guard Security Verification (Zero Network / Zero DB Writes)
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
const e2eDbGuard = require('./e2e/helpers/db-guard');

const DB_DEV_URL = 'postgresql://synthetic:synthetic@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const DB_DEV_UNPOOLED_URL = 'postgresql://synthetic:synthetic@ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const ACTIVE_PROD_URL = 'postgresql://synthetic:synthetic@ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const ACTIVE_PROD_UNPOOLED_URL = 'postgresql://synthetic:synthetic@ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const PROD_BACKUP_URL = 'postgresql://synthetic:synthetic@ep-quiet-fire-bitwk7kr-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const LEGACY_PROD_BACKUP_URL = 'postgresql://synthetic:synthetic@ep-rough-king-bijvp846-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const SPOOFED_DEV_URL = 'postgresql://synthetic:synthetic@ep-weathered-frost-bi6gwflo.evil.example.com/neondb?sslmode=require';
const DB_C_URL = 'postgresql://synthetic:synthetic@ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech/cwp_customer_db?sslmode=require';
const DB_A_URL = 'postgresql://synthetic:synthetic@ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const DB_B_URL = 'postgresql://synthetic:synthetic@ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const RETIRED_MUTE_BREEZE_URL = 'postgresql://synthetic:synthetic@ep-mute-breeze-bi93y919-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const RETIRED_ROYAL_MOON_URL = 'postgresql://synthetic:synthetic@ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const UNKNOWN_NEON_URL = 'postgresql://synthetic:synthetic@ep-unknown-branch-999999.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const WRONG_DB_NAME_URL = 'postgresql://synthetic:synthetic@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/cwp_customer_db?sslmode=require';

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

check('14. Active Production (ep-still-block-bifdmum1) & Backup hosts (ep-quiet-fire, ep-rough-king) -> Rejected (pooled & unpooled)', () => {
  for (const url of [ACTIVE_PROD_URL, ACTIVE_PROD_UNPOOLED_URL, PROD_BACKUP_URL, LEGACY_PROD_BACKUP_URL]) {
    assert.throws(
      () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: url }),
      (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
    );
    assert.throws(
      () => resolveVerifiedMigrationDatabaseUrl({ DB_DEV_DATABASE_URL_UNPOOLED: url.replace('-pooler.', '.') }),
      (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
    );
    assert.throws(
      () => assertSafeTestServerEnv({ DATABASE_URL: url }),
      (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true
    );
  }
});

check('15. Spoofed DB-DEV prefix domain -> Rejected', () => {
  assert.throws(
    () => resolveVerifiedTestDatabaseUrl({ TEST_DATABASE_URL: SPOOFED_DEV_URL }),
    (e) => e.code === 'DB_GUARD_UNVERIFIED_TARGET' && e.isBlocked === true
  );
  assert.throws(
    () => assertSafeTestServerEnv({ DATABASE_URL: SPOOFED_DEV_URL }),
    (e) => e.code === 'DB_GUARD_UNVERIFIED_TARGET' && e.isBlocked === true
  );
});

check('16. E2E db-guard.js blocks all protected endpoints & unknown Neon hosts, allows DB-DEV', () => {
  for (const url of [
    ACTIVE_PROD_URL,
    ACTIVE_PROD_UNPOOLED_URL,
    PROD_BACKUP_URL,
    LEGACY_PROD_BACKUP_URL,
    DB_A_URL,
    DB_B_URL,
    DB_C_URL,
    RETIRED_MUTE_BREEZE_URL,
    RETIRED_ROYAL_MOON_URL,
  ]) {
    assert.strictEqual(e2eDbGuard.isProductionDatabaseUrl(url), true, `Expected E2E guard to block ${url}`);
  }
  assert.strictEqual(e2eDbGuard.isProductionDatabaseUrl(DB_DEV_URL), false);
  assert.strictEqual(e2eDbGuard.isProductionDatabaseUrl(DB_DEV_UNPOOLED_URL), false);

  const prevTest = process.env.TEST_DATABASE_URL;
  const prevDb = process.env.DATABASE_URL;
  try {
    delete process.env.DATABASE_URL;
    process.env.TEST_DATABASE_URL = UNKNOWN_NEON_URL;
    assert.throws(() => e2eDbGuard.validateTestDatabaseIsolation(), /production database/i);

    process.env.TEST_DATABASE_URL = 'postgresql://synthetic:synthetic@ep-unknown-branch-999999.c-5.ap-southeast-1.aws.neon.tech/custom_test_db?sslmode=require';
    assert.throws(() => e2eDbGuard.validateTestDatabaseIsolation(), /unverified Neon host/i);

    process.env.TEST_DATABASE_URL = ACTIVE_PROD_URL;
    assert.throws(() => e2eDbGuard.validateTestDatabaseIsolation(), /production database/i);

    process.env.TEST_DATABASE_URL = DB_DEV_URL;
    const ok = e2eDbGuard.validateTestDatabaseIsolation();
    assert.strictEqual(ok.mode, 'database');
  } finally {
    if (prevTest === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = prevTest;
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
  }
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
