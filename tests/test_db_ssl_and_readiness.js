'use strict';

/**
 * Milestone M1 Verification Suite:
 * - normalizePgSslConnectionString() SSL normalization & bypass rules
 * - resolveDatabaseConfig() backward compatibility
 * - schemaPreflight caching & runtime-optional table classification
 * - db.readinessCheck() 6-state schema classification & non-masked error handling
 * - db.close() idempotency
 * - migrations/migrate.js CLI DB_DEV_DATABASE_URL_UNPOOLED enforcement
 * - Live DB-DEV pooled + direct connection check under NODE_OPTIONS="--trace-warnings" (zero SSL warnings)
 */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { resolveDatabaseConfig, normalizePgSslConnectionString } = require('../db/connectionResolver');
const schemaPreflight = require('../lib/schemaPreflight');
const { discoverMigrations } = require('../migrations/migrate');

const ROOT = path.resolve(__dirname, '..');

function loadDotEnvIfPresent() {
  const envPath = path.join(ROOT, '.env');
  const loaded = {};
  if (!fs.existsSync(envPath)) return loaded;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    loaded[key] = val;
  }
  return loaded;
}

async function run() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`PASS: ${name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL: ${name}\n  -> ${err.stack || err.message}`);
    }
  }

  // -------------------------------------------------------------------------
  // 1. normalizePgSslConnectionString & resolveDatabaseConfig backward compat
  // -------------------------------------------------------------------------
  await test('normalizePgSslConnectionString upgrades prefer/require/verify-ca to verify-full and respects bypass rules', async () => {
    const base = 'postgresql://user:secret@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb';

    assert.strictEqual(
      normalizePgSslConnectionString(`${base}?sslmode=require`, {}),
      `${base}?sslmode=verify-full`
    );
    assert.strictEqual(
      normalizePgSslConnectionString(`${base}?sslmode=prefer&connect_timeout=10`, {}),
      `${base}?connect_timeout=10&sslmode=verify-full`
    );
    assert.strictEqual(
      normalizePgSslConnectionString(`${base}?sslmode=verify-ca`, {}),
      `${base}?sslmode=verify-full`
    );
    assert.strictEqual(
      normalizePgSslConnectionString(`${base}?sslmode=verify-full`, {}),
      `${base}?sslmode=verify-full`
    );

    // Bypass rules
    assert.strictEqual(
      normalizePgSslConnectionString(`${base}?sslmode=disable`, {}),
      `${base}?sslmode=disable`
    );
    assert.strictEqual(
      normalizePgSslConnectionString(`${base}?uselibpqcompat=true&sslmode=require`, {}),
      `${base}?uselibpqcompat=true&sslmode=require`
    );
    assert.strictEqual(
      normalizePgSslConnectionString(`${base}?sslmode=require`, { ALLOW_INSECURE_DB_SSL: 'true' }),
      `${base}?sslmode=require`
    );
    assert.strictEqual(
      normalizePgSslConnectionString('postgresql://u:p@localhost:5432/cwp?sslmode=require', {}),
      'postgresql://u:p@localhost:5432/cwp?sslmode=require'
    );
    assert.strictEqual(
      normalizePgSslConnectionString('postgresql://u:p@127.0.0.1:5432/cwp?sslmode=require', {}),
      'postgresql://u:p@127.0.0.1:5432/cwp?sslmode=require'
    );
    assert.strictEqual(
      normalizePgSslConnectionString('postgresql://u:p@[::1]:5432/cwp?sslmode=require', {}),
      'postgresql://u:p@[::1]:5432/cwp?sslmode=require'
    );
    assert.strictEqual(
      normalizePgSslConnectionString('postgresql://u:p@::1:5432/cwp?sslmode=require', {}),
      'postgresql://u:p@::1:5432/cwp?sslmode=require'
    );
    assert.strictEqual(normalizePgSslConnectionString('', {}), '');
    assert.strictEqual(normalizePgSslConnectionString(null, {}), null);

    // resolveDatabaseConfig backward compatibility: preserves sslmode=require
    const cfg = resolveDatabaseConfig(`${base}?sslmode=require`);
    assert.strictEqual(cfg.pooledUrl, `${base}?sslmode=require`);
    assert.strictEqual(
      cfg.directUrl,
      'postgresql://user:secret@ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require'
    );
  });

  // -------------------------------------------------------------------------
  // 2. schemaPreflight static cache & runtime optional table classification
  // -------------------------------------------------------------------------
  await test('schemaPreflight caches static extraction by directory signature and classifies runtime optional tables', async () => {
    const first = schemaPreflight.extractExpectedSchemaFromMigrations();
    const second = schemaPreflight.extractExpectedSchemaFromMigrations();
    assert.strictEqual(first, second, 'Repeated calls should return cached expected schema object');
    for (const optTable of ['staff_push_subscriptions', 'attendance_reminders', 'attendance_reminder_audit_events']) {
      assert.ok(first.tables.has(optTable), `091 optional table ${optTable} should be present in expected tables`);
    }

    const r1 = schemaPreflight.extractRepoTableReferences();
    const r2 = schemaPreflight.extractRepoTableReferences();
    assert.strictEqual(r1, r2, 'Repeated repo table ref calls should return cached Set');

    // Verify cache invalidates when directory contents change
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-cache-'));
    try {
      fs.writeFileSync(path.join(tempDir, '001_a.sql'), 'CREATE TABLE public.alpha (id INT);');
      const c1 = schemaPreflight.extractExpectedSchemaFromMigrations(tempDir);
      assert.ok(c1.tables.has('alpha'));
      assert.ok(!c1.tables.has('beta'));

      fs.writeFileSync(path.join(tempDir, '002_b.sql'), 'CREATE TABLE public.beta (id INT);');
      const c2 = schemaPreflight.extractExpectedSchemaFromMigrations(tempDir);
      assert.notStrictEqual(c1, c2, 'Cache must invalidate when migration files change');
      assert.ok(c2.tables.has('beta'));
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // 3. db.readinessCheck() 6-state classification & idempotent close()
  // -------------------------------------------------------------------------
  await test('db.readinessCheck() classifies all 6 schemaStates and db.close() is idempotent', async () => {
    const pg = require('pg');
    const origPool = pg.Pool;
    const origEnv = { ...process.env };

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgresql://synthetic:synthetic@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
    delete process.env.DATABASE_URL_UNPOOLED;

    const allMigrations = discoverMigrations();
    const expectedSchema = schemaPreflight.extractExpectedSchemaFromMigrations();
    const allSchemaColumns = [];
    for (const [tbl, cols] of expectedSchema.tables.entries()) {
      for (const col of cols) {
        allSchemaColumns.push({ table_name: tbl, column_name: col });
      }
    }

    let mode = 'ready';
    let poolEndCalls = 0;

    pg.Pool = function MockPool(poolOpts) {
      assert.ok(
        String(poolOpts.connectionString || '').includes('sslmode=verify-full'),
        'db.getPool() must normalize sslmode=require -> sslmode=verify-full before creating pg.Pool'
      );
      assert.ok(poolOpts.statement_timeout >= 5000 && poolOpts.statement_timeout <= 120000);
      assert.strictEqual(poolOpts.query_timeout, poolOpts.statement_timeout);

      return {
        on: () => {},
        end: async () => {
          poolEndCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
        },
        query: async (sql) => {
          if (mode === 'db_unavailable') {
            throw new Error('simulated ECONNREFUSED');
          }
          if (/SELECT\s+1\s+AS\s+alive/i.test(sql)) {
            return { rows: [{ alive: 1, db_name: 'neondb', db_user: 'mock', pg_version: 'PostgreSQL 18.7 on x86_64', ist_time: '2026-12-26' }] };
          }
          if (/FROM\s+meta\.schema_migrations/i.test(sql)) {
            if (mode === 'missing_migrations_table') {
              const err = new Error('relation "meta.schema_migrations" does not exist');
              err.code = '42P01';
              throw err;
            }
            if (mode === 'unknown_status') {
              throw new Error('permission denied for schema meta');
            }
            if (mode === 'pending_optional_migrations') {
              return {
                rows: allMigrations
                  .filter((m) => m.version !== '091')
                  .map((m) => ({ version: m.version, name: m.file, checksum: m.rawChecksum }))
              };
            }
            if (mode === 'pending_required_migrations') {
              return {
                rows: allMigrations
                  .filter((m) => m.version !== '110')
                  .map((m) => ({ version: m.version, name: m.file, checksum: m.rawChecksum }))
              };
            }
            if (mode === 'checksum_mismatch') {
              return {
                rows: allMigrations.map((m, idx) => ({
                  version: m.version,
                  name: m.file,
                  checksum: idx === allMigrations.length - 1 ? 'deadbeef'.repeat(8) : m.rawChecksum
                }))
              };
            }
            return {
              rows: allMigrations.map((m) => ({ version: m.version, name: m.file, checksum: m.rawChecksum }))
            };
          }
          if (/FROM\s+information_schema\.columns/i.test(sql)) {
            if (mode === 'pending_optional_migrations') {
              return {
                rows: allSchemaColumns.filter(
                  (r) => !schemaPreflight.RUNTIME_OPTIONAL_TABLES.has(r.table_name)
                )
              };
            }
            if (mode === 'pending_required_migrations') {
              return {
                rows: allSchemaColumns.filter(
                  (r) => !(r.table_name === 'payments' && r.column_name === 'requested_allocations')
                )
              };
            }
            if (mode === 'incompatible_missing_table') {
              return {
                rows: allSchemaColumns.filter((r) => r.table_name !== 'fuel_claims')
              };
            }
            return { rows: allSchemaColumns };
          }
          return { rows: [] };
        }
      };
    };

    const dbPath = path.resolve(ROOT, 'db/index.js');
    try {
      delete require.cache[dbPath];
      const mockedDb = require('../db/index');

      mode = 'db_unavailable';
      const rDown = await mockedDb.readinessCheck();
      assert.strictEqual(rDown.healthy, false);
      assert.strictEqual(rDown.schemaReady, false);
      assert.strictEqual(rDown.schemaState, 'db_unavailable');

      mode = 'compatible';
      const rReady = await mockedDb.readinessCheck();
      assert.strictEqual(rReady.healthy, true);
      assert.strictEqual(rReady.schemaReady, true);
      assert.strictEqual(rReady.schemaState, 'compatible');
      assert.strictEqual(rReady.appliedMigrationCount, allMigrations.length);
      assert.strictEqual(rReady.expectedMigrationCount, allMigrations.length);

      mode = 'pending_optional_migrations';
      const rOpt = await mockedDb.readinessCheck();
      assert.strictEqual(rOpt.healthy, true);
      assert.strictEqual(rOpt.schemaReady, true);
      assert.strictEqual(rOpt.schemaState, 'pending_optional_migrations');
      assert.strictEqual(rOpt.pendingOptionalCount, 1);
      assert.strictEqual(rOpt.pendingRequiredCount, 0);
      assert.strictEqual(rOpt.missingTableCount, 0);

      mode = 'pending_required_migrations';
      const rReq = await mockedDb.readinessCheck();
      assert.strictEqual(rReq.healthy, true);
      assert.strictEqual(rReq.schemaReady, false);
      assert.strictEqual(rReq.schemaState, 'pending_required_migrations');
      assert.strictEqual(rReq.pendingRequiredCount, 1);

      mode = 'missing_migrations_table';
      const rNoMig = await mockedDb.readinessCheck();
      assert.strictEqual(rNoMig.healthy, true);
      assert.strictEqual(rNoMig.schemaReady, false);
      assert.strictEqual(rNoMig.schemaState, 'incompatible_schema');
      assert.strictEqual(rNoMig.expectedMigrationCount, allMigrations.length);
      assert.strictEqual(rNoMig.pendingMigrationCount, allMigrations.length);
      assert.ok(rNoMig.missingTableCount > 0, 'Missing migrations table must not mask counts as 0');

      mode = 'incompatible_missing_table';
      const rMissTbl = await mockedDb.readinessCheck();
      assert.strictEqual(rMissTbl.healthy, true);
      assert.strictEqual(rMissTbl.schemaReady, false);
      assert.strictEqual(rMissTbl.schemaState, 'incompatible_schema');
      assert.ok(rMissTbl.missingTableCount >= 1);

      mode = 'checksum_mismatch';
      const rChk = await mockedDb.readinessCheck();
      assert.strictEqual(rChk.healthy, true);
      assert.strictEqual(rChk.schemaReady, false);
      assert.strictEqual(rChk.schemaState, 'incompatible_schema');
      assert.strictEqual(rChk.checksumErrorCount, 1);

      mode = 'unknown_status';
      const rUnknown = await mockedDb.readinessCheck();
      assert.strictEqual(rUnknown.healthy, true);
      assert.strictEqual(rUnknown.schemaReady, false);
      assert.strictEqual(rUnknown.schemaState, 'unknown_status');
      assert.strictEqual(rUnknown.expectedMigrationCount, allMigrations.length);

      // Idempotent concurrent & repeated close()
      await Promise.all([mockedDb.close(), mockedDb.close()]);
      await mockedDb.close();
      assert.strictEqual(poolEndCalls, 1, 'pool.end() must execute only once even on concurrent/repeated close()');
    } finally {
      pg.Pool = origPool;
      delete require.cache[dbPath];
      process.env = origEnv;
    }
  });

  // -------------------------------------------------------------------------
  // 4. migrations/migrate.js CLI dev guard (never falls back to DATABASE_URL)
  // -------------------------------------------------------------------------
  await test('migrations/migrate.js CLI in non-production enforces DB_DEV_DATABASE_URL_UNPOOLED', async () => {
    const cleanEnv = { ...process.env };
    cleanEnv.NODE_ENV = 'development';
    cleanEnv.DATABASE_URL = 'postgresql://u:p@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
    cleanEnv.DB_DEV_DATABASE_URL_UNPOOLED = '';
    cleanEnv.DB_DEV_DATABASE_URL = '';

    const missingRes = spawnSync(process.execPath, [path.join(ROOT, 'migrations/migrate.js')], {
      cwd: ROOT,
      env: cleanEnv,
      encoding: 'utf8'
    });
    assert.notStrictEqual(missingRes.status, 0, 'CLI migrate must exit non-zero when DB_DEV_DATABASE_URL_UNPOOLED is missing');
    assert.match(`${missingRes.stdout}\n${missingRes.stderr}`, /DB_DEV_DATABASE_URL_UNPOOLED is required/i);

    cleanEnv.DB_DEV_DATABASE_URL_UNPOOLED = cleanEnv.DATABASE_URL;
    const pooledRes = spawnSync(process.execPath, [path.join(ROOT, 'migrations/migrate.js')], {
      cwd: ROOT,
      env: cleanEnv,
      encoding: 'utf8'
    });
    assert.notStrictEqual(pooledRes.status, 0, 'CLI migrate must reject pooled URL in DB_DEV_DATABASE_URL_UNPOOLED');
    assert.match(`${pooledRes.stdout}\n${pooledRes.stderr}`, /unpooled direct Neon host/i);
  });

  // -------------------------------------------------------------------------
  // 5. Live DB-DEV integration check under NODE_OPTIONS="--trace-warnings"
  // -------------------------------------------------------------------------
  await test('Live DB-DEV pooled + direct connections emit zero SSL deprecation warnings under --trace-warnings', async () => {
    const dotEnv = loadDotEnvIfPresent();
    const effectiveDbUrl = process.env.DATABASE_URL || dotEnv.DATABASE_URL || '';
    const effectiveUnpooledUrl = process.env.DB_DEV_DATABASE_URL_UNPOOLED || dotEnv.DB_DEV_DATABASE_URL_UNPOOLED || '';

    if (!effectiveDbUrl) {
      console.log('  INFO: Skipping live DB-DEV SSL warning probe (DATABASE_URL not present)');
      return;
    }

    const host = new URL(effectiveDbUrl).hostname;
    console.log(`  Verified DB-DEV pooled host: ${host}`);
    assert.ok(host.includes('ep-weathered-frost-bi6gwflo'), `Refusing non-DB-DEV host: ${host}`);

    const childEnv = {
      ...process.env,
      NODE_ENV: 'development',
      DATABASE_URL: effectiveDbUrl,
      DATABASE_URL_UNPOOLED: effectiveUnpooledUrl || '',
      ALLOW_INSECURE_DB_SSL: 'false',
      NODE_OPTIONS: '--trace-warnings'
    };

    const probeScript = [
      "const assert = require('assert');",
      "const db = require('./db/index');",
      "(async () => {",
      "  const q = await db.query('SELECT 1 AS ok');",
      "  assert.strictEqual(q.rows[0].ok, 1);",
      "  const r = await db.readinessCheck();",
      "  assert.strictEqual(r.healthy, true);",
      "  assert.strictEqual(r.schemaReady, true);",
      "  assert.strictEqual(r.schemaState, 'compatible');",
      "  assert.strictEqual(r.pendingMigrationCount, 0);",
      "  assert.strictEqual(r.checksumErrorCount, 0);",
      "  assert.strictEqual(r.missingTableCount, 0);",
      "  assert.strictEqual(r.missingColumnCount, 0);",
      "  const dc = db.createDirectClient();",
      "  await dc.connect();",
      "  const dq = await dc.query('SELECT 1 AS ok');",
      "  assert.strictEqual(dq.rows[0].ok, 1);",
      "  await dc.end();",
      "  await db.close();",
      "  await db.close();",
      "  console.log('LIVE_DB_DEV_OK', JSON.stringify({ schemaState: r.schemaState, applied: r.appliedMigrationCount, expected: r.expectedMigrationCount }));",
      "})().catch((e) => { console.error(e); process.exit(1); });"
    ].join(' ');

    const res = spawnSync(process.execPath, ['-e', probeScript], {
      cwd: ROOT,
      env: childEnv,
      encoding: 'utf8'
    });

    assert.strictEqual(res.status, 0, `Live DB-DEV probe failed:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
    assert.ok(res.stdout.includes('LIVE_DB_DEV_OK'), `Missing LIVE_DB_DEV_OK marker: ${res.stdout}`);
    const combined = `${res.stdout}\n${res.stderr}`;
    assert.ok(!/SECURITY WARNING:\s*The SSL modes/i.test(combined), `SSL deprecation warning still emitted:\n${combined}`);
    assert.ok(!/pg-connection-string/i.test(combined), `pg-connection-string warning trace emitted:\n${combined}`);
    console.log(`  ${res.stdout.trim()}`);
  });

  console.log(`\nM1 DB SSL & Readiness Suite Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
