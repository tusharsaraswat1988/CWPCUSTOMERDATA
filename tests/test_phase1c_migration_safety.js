'use strict';

/**
 * Isolated Phase 1C Migration Runner & Schema Compatibility Test Suite
 *
 * Strictly isolated from production/staging databases:
 * - Forces DATABASE_URL='' and NODE_ENV='test' at startup
 * - Asserts startupSafety.classifyDatabaseTarget(...).isProductionDb === false
 * - Uses temporary migration directories and mocked pg clients
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';

const startupSafety = require('../lib/startupSafety');
const { resolveDatabaseConfig } = require('../db/connectionResolver');
const migrate = require('../migrations/migrate');
const schemaPreflight = require('../lib/schemaPreflight');

const emptyDbTarget = startupSafety.classifyDatabaseTarget(resolveDatabaseConfig(''));
assert.strictEqual(emptyDbTarget.isProductionDb, false, 'PRECONDITION FAILED: Must never run against production DB');

async function run() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  PASS: ${name}`);
    } catch (err) {
      failed++;
      console.error(`  FAIL: ${name}\n   -> ${err.stack || err.message}`);
    }
  }

  // -------------------------------------------------------------------------
  // TEST 1: Deterministic migration ordering & invalid filename rejection
  // -------------------------------------------------------------------------
  await test('discoverMigrations orders deterministically by numeric version and rejects invalid filenames', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1c-order-'));
    try {
      fs.writeFileSync(path.join(dir, '010_tenth.sql'), 'SELECT 10;');
      fs.writeFileSync(path.join(dir, '002_second.sql'), 'SELECT 2;');
      fs.writeFileSync(path.join(dir, '100_hundredth.sql'), 'SELECT 100;');
      fs.writeFileSync(path.join(dir, '001_first.sql'), 'SELECT 1;');

      const list = migrate.discoverMigrations(dir);
      assert.deepStrictEqual(list.map(m => m.version), ['001', '002', '010', '100']);

      fs.writeFileSync(path.join(dir, 'bad_name.sql'), 'SELECT 0;');
      assert.throws(() => migrate.discoverMigrations(dir), /Invalid migration filename/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // TEST 2: Duplicate version detection (exact and numeric)
  // -------------------------------------------------------------------------
  await test('discoverMigrations rejects duplicate exact and numeric versions', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1c-dup-'));
    try {
      fs.writeFileSync(path.join(dir, '001_init.sql'), 'SELECT 1;');
      fs.writeFileSync(path.join(dir, '001_duplicate.sql'), 'SELECT 2;');
      assert.throws(() => migrate.discoverMigrations(dir), /Duplicate version/i);

      fs.unlinkSync(path.join(dir, '001_duplicate.sql'));
      fs.writeFileSync(path.join(dir, '0001_numeric_dup.sql'), 'SELECT 3;');
      assert.throws(() => migrate.discoverMigrations(dir), /Duplicate numeric version/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // TEST 3: Checksum exact match, CRLF/LF normalized warning, and historical drift failure
  // -------------------------------------------------------------------------
  await test('Checksum verification: exact match, CRLF/LF normalized warning, and mismatch rejection', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1c-chk-'));
    try {
      const lfSql = 'CREATE TABLE public.t1 (id INT);\n';
      const crlfSql = 'CREATE TABLE public.t1 (id INT);\r\n';
      fs.writeFileSync(path.join(dir, '001_init.sql'), crlfSql);
      const [mig] = migrate.discoverMigrations(dir);

      const lfHash = migrate.computeChecksums(lfSql).rawChecksum;
      const crlfHash = migrate.computeChecksums(crlfSql).rawChecksum;
      assert.strictEqual(migrate.verifyAppliedMigrationChecksum(mig, { checksum: mig.rawChecksum }).status, 'exact_match');
      const normRes = migrate.verifyAppliedMigrationChecksum(mig, { checksum: lfHash });
      assert.strictEqual(normRes.status, 'normalized_match');
      assert.ok(normRes.warning && /CRLF\/LF/i.test(normRes.warning));

      // Also verify reverse: LF file on Linux container matching CRLF checksum recorded on Windows
      fs.writeFileSync(path.join(dir, '049_lf.sql'), lfSql);
      const lfMig = migrate.discoverMigrations(dir).find(m => m.version === '049');
      const revNormRes = migrate.verifyAppliedMigrationChecksum(lfMig, { checksum: crlfHash });
      assert.strictEqual(revNormRes.status, 'normalized_match');

      assert.throws(
        () => migrate.verifyAppliedMigrationChecksum(mig, { checksum: 'deadbeef'.repeat(8) }),
        (err) => err.code === 'MIGRATION_CHECKSUM_MISMATCH'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // TEST 4: Historical migration drift stops runMigration without overwriting checksum
  // -------------------------------------------------------------------------
  await test('runMigration halts on historical drift and never overwrites meta.schema_migrations', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1c-drift-'));
    try {
      fs.writeFileSync(path.join(dir, '001_init.sql'), 'SELECT 1;');
      const queries = [];
      let unlocked = false;
      const mockClient = {
        query: async (sql) => {
          queries.push(sql);
          if (/pg_try_advisory_lock/.test(sql)) return { rows: [{ acquired: true }] };
          if (/pg_advisory_unlock/.test(sql)) { unlocked = true; return { rows: [{ released: true }] }; }
          if (/SELECT current_database/.test(sql)) return { rows: [{ current_database: 'cwp_test_db' }] };
          if (/SELECT \* FROM meta\.schema_migrations/.test(sql)) {
            return { rows: [{ version: '001', checksum: '0'.repeat(64) }] };
          }
          return { rows: [] };
        }
      };

      await assert.rejects(
        () => migrate.runMigration({
          source: 'cli_migrate',
          env: { NODE_ENV: 'development' },
          dbConfig: resolveDatabaseConfig('postgresql://u:p@localhost:5432/cwp_test_db'),
          migrationsDir: dir,
          client: mockClient
        }),
        /MIGRATION_CHECKSUM_MISMATCH|Checksum mismatch/i
      );
      assert.strictEqual(unlocked, true, 'Advisory lock must be released even when drift error occurs');
      assert.ok(!queries.some(q => /ON CONFLICT.*DO UPDATE/i.test(q)), 'Must never overwrite historical checksum');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // TEST 5: Concurrent migration protection — bounded lock timeout
  // -------------------------------------------------------------------------
  await test('acquireAdvisoryLock times out cleanly when another process holds lock', async () => {
    const mockBusyClient = {
      query: async (sql) => {
        if (/pg_try_advisory_lock/.test(sql)) return { rows: [{ acquired: false }] };
        return { rows: [] };
      }
    };

    await assert.rejects(
      () => migrate.acquireAdvisoryLock(mockBusyClient, { timeoutMs: 60, pollIntervalMs: 20 }),
      (err) => err.code === 'MIGRATION_LOCK_TIMEOUT'
    );
  });

  // -------------------------------------------------------------------------
  // TEST 6: Partial migration failure — M1 commits, M2 rolls back, advisory lock released
  // -------------------------------------------------------------------------
  await test('Partial migration failure rolls back M2, does not record M2, and releases advisory lock', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1c-partial-'));
    try {
      fs.writeFileSync(path.join(dir, '001_first.sql'), 'CREATE TABLE public.a (id INT);');
      fs.writeFileSync(path.join(dir, '002_second.sql'), 'INVALID SQL SYNTAX;');

      const recorded = new Map();
      let txOps = [];
      let unlocked = false;

      const mockClient = {
        query: async (sql, params) => {
          if (/pg_try_advisory_lock/.test(sql)) return { rows: [{ acquired: true }] };
          if (/pg_advisory_unlock/.test(sql)) { unlocked = true; return { rows: [{ released: true }] }; }
          if (/SELECT current_database/.test(sql)) return { rows: [{ current_database: 'cwp_test_db' }] };
          if (/SELECT \* FROM meta\.schema_migrations/.test(sql)) {
            const ver = params && params[0];
            return { rows: recorded.has(ver) ? [recorded.get(ver)] : [] };
          }
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
            txOps.push(sql);
            return { rows: [] };
          }
          if (/INVALID SQL SYNTAX/.test(sql)) {
            throw new Error('syntax error at or near "INVALID"');
          }
          if (/INSERT INTO meta\.schema_migrations/.test(sql)) {
            recorded.set(params[0], { version: params[0], name: params[1], checksum: params[2] });
            return { rows: [] };
          }
          return { rows: [] };
        }
      };

      await assert.rejects(
        () => migrate.runMigration({
          source: 'cli_migrate',
          env: { NODE_ENV: 'development' },
          dbConfig: resolveDatabaseConfig('postgresql://u:p@localhost:5432/cwp_test_db'),
          migrationsDir: dir,
          client: mockClient
        }),
        /syntax error/i
      );

      assert.strictEqual(recorded.has('001'), true, 'Migration 001 should be recorded');
      assert.strictEqual(recorded.has('002'), false, 'Failed migration 002 must NOT be recorded');
      assert.deepStrictEqual(txOps, ['BEGIN', 'COMMIT', 'BEGIN', 'ROLLBACK']);
      assert.strictEqual(unlocked, true, 'Advisory lock must be released after failure');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // TEST 7: Environment misclassification & production startup safety
  // -------------------------------------------------------------------------
  await test('startupSafety prevents weak-name prod misclassification and disables prod startup auto-migrate by default', async () => {
    const prodCustomDb = resolveDatabaseConfig('postgresql://u:p@ep-abc.ap-southeast-1.aws.neon.tech/cwp_customer_db');
    const clsInProd = startupSafety.classifyDatabaseTarget(prodCustomDb, { NODE_ENV: 'production', RAILWAY_ENVIRONMENT: 'production' });
    assert.notStrictEqual(clsInProd.classification, 'DEVELOPMENT', 'cwp_customer_db must NOT be classified DEVELOPMENT in production');

    // Missing/ambiguous NODE_ENV fails safely
    const devDb = resolveDatabaseConfig('postgresql://u:p@localhost:5432/cwp_dev_db');
    const pAmbiguous = startupSafety.evaluateMigrationPolicy({ env: {}, dbConfig: devDb, source: 'server_startup' });
    assert.strictEqual(pAmbiguous.allowed, false);
    assert.strictEqual(pAmbiguous.mode, 'BLOCKED_AMBIGUOUS_RUNTIME');

    // Production server_startup is disabled by default unless AUTO_MIGRATE=true
    const prodDb = resolveDatabaseConfig('postgresql://u:p@ep-gen.aws.neon.tech/neondb');
    const pProdDefault = startupSafety.evaluateMigrationPolicy({
      env: { NODE_ENV: 'production', RAILWAY_ENVIRONMENT: 'production' },
      dbConfig: prodDb,
      source: 'server_startup'
    });
    assert.strictEqual(pProdDefault.allowed, false);
    assert.strictEqual(pProdDefault.mode, 'DISABLED_BY_DEFAULT');

    const pProdOptIn = startupSafety.evaluateMigrationPolicy({
      env: { NODE_ENV: 'production', RAILWAY_ENVIRONMENT: 'production', AUTO_MIGRATE: 'true' },
      dbConfig: prodDb,
      source: 'server_startup'
    });
    assert.strictEqual(pProdOptIn.allowed, true);
    assert.strictEqual(pProdOptIn.mode, 'PRODUCTION_STARTUP');
  });

  // -------------------------------------------------------------------------
  // TEST 8: Schema preflight mismatch reporting (static & snapshot)
  // -------------------------------------------------------------------------
  await test('schemaPreflight reports repo-vs-migration gaps and snapshot table/column/checksum mismatches', async () => {
    const staticReport = await schemaPreflight.runSchemaPreflight();
    assert.strictEqual(staticReport.status, 'DRIFT_OR_MISMATCH_DETECTED');
    assert.ok(staticReport.repoReferencedTablesMissingInMigrations.includes('subscriptions'));
    assert.ok(staticReport.repoReferencedTablesMissingInMigrations.includes('subscription_vehicles'));

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1c-pre-'));
    try {
      fs.writeFileSync(path.join(dir, '001_init.sql'), 'CREATE TABLE public.items (id UUID PRIMARY KEY, name TEXT);\n');
      fs.writeFileSync(path.join(dir, '002_extra.sql'), 'ALTER TABLE public.items ADD COLUMN price NUMERIC;\n');

      const snapReport = await schemaPreflight.runSchemaPreflight({
        migrationsDir: dir,
        reposDir: path.join(dir, 'no_repos'),
        snapshot: {
          appliedMigrations: [
            { version: '001', name: '001_init.sql', checksum: 'bad_checksum' },
            { version: '999', name: '999_prod_only.sql', checksum: 'abc' }
          ],
          tables: {
            items: ['id'], // missing name & price
            legacy_tbl: ['id']
          }
        }
      });

      assert.strictEqual(snapReport.ok, false);
      assert.strictEqual(snapReport.checksumMismatches.length, 1);
      assert.strictEqual(snapReport.unappliedRepoMigrations.length, 1);
      assert.strictEqual(snapReport.missingInRepoMigrations.length, 1);
      assert.ok(snapReport.missingColumns.some(c => c.table === 'items' && c.column === 'price'));
      assert.ok(snapReport.unexpectedTables.includes('legacy_tbl'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // TEST 9: Regression for REFERENCES false-positive & multi-column ALTER TABLE
  // -------------------------------------------------------------------------
  await test('extractExpectedSchemaFromMigrations ignores REFERENCES lines and parses multi-column ALTER TABLE', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1c-parse-'));
    try {
      fs.writeFileSync(path.join(dir, '001_fk.sql'), [
        'CREATE TABLE public.orders (',
        '  id UUID PRIMARY KEY,',
        '  customer_id UUID NOT NULL,',
        '  FOREIGN KEY (customer_id)',
        '    REFERENCES public.customers(id) ON DELETE RESTRICT',
        ');',
        'ALTER TABLE public.orders',
        '  ADD COLUMN IF NOT EXISTS paid_amount NUMERIC DEFAULT 0,',
        '  ADD COLUMN IF NOT EXISTS due_amount NUMERIC DEFAULT 0;'
      ].join('\n'));

      const { tables } = schemaPreflight.extractExpectedSchemaFromMigrations(dir);
      const cols = tables.get('orders');
      assert.ok(cols.has('id'));
      assert.ok(cols.has('customer_id'));
      assert.ok(!cols.has('references'), 'Must not treat standalone REFERENCES line as a column');
      assert.ok(cols.has('paid_amount'), 'Must parse first ADD COLUMN in multi-column ALTER TABLE');
      assert.ok(cols.has('due_amount'), 'Must parse subsequent ADD COLUMN in multi-column ALTER TABLE');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }

    // Verify against actual repo migrations
    const repoExtracted = schemaPreflight.extractExpectedSchemaFromMigrations();
    for (const t of ['vehicles', 'solar_installations', 'bookings', 'service_jobs']) {
      assert.ok(!repoExtracted.tables.get(t).has('references'), `${t} must not have fake 'references' column`);
    }
    assert.ok(repoExtracted.tables.get('bookings').has('paid_amount'));
    assert.ok(repoExtracted.tables.get('bookings').has('due_amount'));
    assert.ok(repoExtracted.tables.get('service_jobs').has('is_billable'));
  });

  // -------------------------------------------------------------------------
  // TEST 10: Controlled historical checksum allowlist (001/033) & >= 049 fail-closed
  // -------------------------------------------------------------------------
  await test('Known historical checksum exceptions (001/033) pass while unknown drift and >= 049 fail closed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1c-hist-'));
    try {
      fs.writeFileSync(path.join(dir, '001_brd_schema.sql'), 'SELECT 1;');
      fs.writeFileSync(path.join(dir, '049_reconcile.sql'), 'SELECT 49;');
      const migs = migrate.discoverMigrations(dir);
      const m001 = migs.find(m => m.version === '001');
      const m049 = migs.find(m => m.version === '049');

      const known001Hash = migrate.KNOWN_HISTORICAL_CHECKSUM_EXCEPTIONS['001'].expectedRecordedChecksums[0];
      const ok001 = migrate.verifyAppliedMigrationChecksum(m001, { checksum: known001Hash });
      assert.strictEqual(ok001.status, 'known_historical_exception');

      assert.throws(
        () => migrate.verifyAppliedMigrationChecksum(m001, { checksum: 'deadbeef'.repeat(8) }),
        (err) => err.code === 'MIGRATION_CHECKSUM_MISMATCH'
      );

      assert.throws(
        () => migrate.verifyAppliedMigrationChecksum(m049, { checksum: known001Hash }, { allowHistoricalDrift: true }),
        (err) => err.code === 'MIGRATION_CHECKSUM_MISMATCH',
        'Migrations >= 049 must NEVER accept historical drift even with allowHistoricalDrift=true'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // TEST 11: Database identity guard (EXPECTED_DB_NAME / EXPECTED_DB_HOST)
  // -------------------------------------------------------------------------
  await test('runMigration rejects unintended database identity when EXPECTED_DB_NAME or EXPECTED_DB_HOST mismatches', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1c-ident-'));
    try {
      fs.writeFileSync(path.join(dir, '001_init.sql'), 'SELECT 1;');
      let unlocked = false;
      const mockClient = {
        query: async (sql) => {
          if (/pg_try_advisory_lock/.test(sql)) return { rows: [{ acquired: true }] };
          if (/pg_advisory_unlock/.test(sql)) { unlocked = true; return { rows: [{ released: true }] }; }
          if (/SELECT current_database/.test(sql)) return { rows: [{ current_database: 'wrong_db', current_user: 'tester' }] };
          return { rows: [] };
        }
      };

      await assert.rejects(
        () => migrate.runMigration({
          source: 'cli_migrate',
          env: { NODE_ENV: 'development', EXPECTED_DB_NAME: 'cwp_test_db' },
          dbConfig: resolveDatabaseConfig('postgresql://u:p@localhost:5432/wrong_db'),
          migrationsDir: dir,
          client: mockClient
        }),
        (err) => err.code === 'MIGRATION_DB_IDENTITY_MISMATCH'
      );
      assert.strictEqual(unlocked, true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  console.log(`\nPhase 1C Migration Safety Suite Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
