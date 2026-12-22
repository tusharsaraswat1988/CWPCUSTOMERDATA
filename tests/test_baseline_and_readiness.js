/**
 * Automated Verification Suite:
 * 1. Baseline 000_baseline.sql consistency vs cumulative migrations 001-066
 * 2. Railway startup separation (Dockerfile CMD vs migrations/migrate.js)
 * 3. Database readinessCheck() & HTTP /health vs /ready behavior (mocked, zero real DB)
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { extractExpectedSchemaFromMigrations } = require('../lib/schemaPreflight');
const db = require('../db/index');

async function run() {
  // 1. Verify 000_baseline.sql contains 100% of tables, columns, and views from 001-066
  {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-base-'));
    const cumDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-cum-'));
    try {
      const migDir = path.resolve(__dirname, '../migrations');
      fs.copyFileSync(path.join(migDir, '000_baseline.sql'), path.join(baseDir, '000_baseline.sql'));
      for (const f of fs.readdirSync(migDir)) {
        const m = f.match(/^(\d{3})_/);
        if (m && Number(m[1]) >= 1 && Number(m[1]) <= 66) {
          fs.copyFileSync(path.join(migDir, f), path.join(cumDir, f));
        }
      }
      const baseline = extractExpectedSchemaFromMigrations(baseDir);
      const cumulative = extractExpectedSchemaFromMigrations(cumDir);

      assert.ok(baseline.tables.size >= 100, 'Expected >= 100 tables parsed from 000_baseline.sql');
      const missingTables = [...cumulative.tables.keys()].filter((t) => !baseline.tables.has(t));
      assert.deepStrictEqual(missingTables, [], `000_baseline.sql missing tables from 001-066: ${missingTables.join(', ')}`);

      const missingCols = [];
      for (const [tbl, cols] of cumulative.tables.entries()) {
        const bCols = baseline.tables.get(tbl);
        for (const col of cols) {
          if (!bCols || !bCols.has(col)) missingCols.push(`${tbl}.${col}`);
        }
      }
      assert.deepStrictEqual(missingCols, [], `000_baseline.sql missing columns from 001-066: ${missingCols.join(', ')}`);

      for (const v of cumulative.views) {
        assert.ok(baseline.views.has(v), `000_baseline.sql missing view ${v}`);
      }
      console.log(`PASS: 000_baseline.sql verified (${baseline.tables.size} tables, 0 missing tables/columns vs 001-066)`);
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(cumDir, { recursive: true, force: true });
    }
  }

  // 2. Verify Dockerfile startup separation
  {
    const dockerfile = fs.readFileSync(path.resolve(__dirname, '../Dockerfile'), 'utf8');
    assert.ok(dockerfile.includes('CMD ["node", "server.js"]'), 'Dockerfile CMD must run only node server.js');
    assert.ok(!/CMD\s+\[.*migrate\.js/.test(dockerfile), 'Dockerfile CMD must not chain migrations/migrate.js');
    console.log('PASS: Dockerfile startup cleanly separated from migrations/migrate.js');
  }

  // 3. Verify db.readinessCheck() behavior (mocked/unconfigured, zero real DB)
  {
    assert.strictEqual(typeof db.readinessCheck, 'function', 'db.readinessCheck must be exported');
    const origUrl = process.env.DATABASE_URL;
    const origUnpooled = process.env.DATABASE_URL_UNPOOLED;
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_URL_UNPOOLED;
    const unconfigured = await db.readinessCheck();
    assert.strictEqual(unconfigured.healthy, false);
    assert.strictEqual(unconfigured.schemaReady, false);
    if (origUrl !== undefined) process.env.DATABASE_URL = origUrl;
    if (origUnpooled !== undefined) process.env.DATABASE_URL_UNPOOLED = origUnpooled;
    console.log('PASS: db.readinessCheck() fails closed when unconfigured');
  }

  // 4. Verify live HTTP /health (200 liveness) vs /ready (503 when unprovisioned) without DB
  {
    const { spawn } = require('child_process');
    const http = require('http');
    const testPort = 5987;
    const child = spawn(process.execPath, [path.resolve(__dirname, '../server.js')], {
      env: {
        ...process.env,
        PORT: String(testPort),
        NODE_ENV: 'test',
        DATABASE_URL: '',
        DATABASE_URL_UNPOOLED: ''
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const getJson = (urlPath) => new Promise((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${testPort}${urlPath}`, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          try {
            resolve({ statusCode: res.statusCode, json: JSON.parse(body) });
          } catch (e) {
            reject(e);
          }
        });
      });
      req.on('error', reject);
    });

    try {
      let health = null;
      for (let i = 0; i < 30; i++) {
        try {
          health = await getJson('/health');
          break;
        } catch (_) {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      assert.ok(health, 'Server did not respond on /health within timeout');
      assert.strictEqual(health.statusCode, 200);
      assert.strictEqual(health.json.status, 'ok');
      assert.strictEqual(health.json.liveness, 'alive');
      assert.strictEqual(health.json.readiness, 'not_ready');
      assert.strictEqual(health.json.schemaReady, false);

      const ready = await getJson('/ready');
      assert.strictEqual(ready.statusCode, 503);
      assert.strictEqual(ready.json.status, 'not_ready');
      assert.strictEqual(ready.json.checks.schema, 'not_verified');
      console.log('PASS: HTTP /health (200 liveness) and /ready (503 not_ready) verified');
    } finally {
      child.kill('SIGTERM');
    }
  }

  // 5. Verify db.readinessCheck() across connection failure, missing table, pending migrations, checksum mismatch, missing schema, and full recovery (mocked pg.Pool)
  {
    const pg = require('pg');
    const { discoverMigrations } = require('../migrations/migrate');
    const origPool = pg.Pool;
    const origUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://u:p@ep-mock-readiness.c-5.ap-southeast-1.aws.neon.tech/neondb';

    const allMigrations = discoverMigrations();
    const expectedSchema = extractExpectedSchemaFromMigrations();
    const allSchemaColumns = [];
    for (const [tbl, cols] of expectedSchema.tables.entries()) {
      for (const col of cols) {
        allSchemaColumns.push({ table_name: tbl, column_name: col });
      }
    }

    let mockMode = 'conn_error';
    pg.Pool = function MockPool() {
      return {
        on: () => {},
        end: async () => {},
        query: async (sql) => {
          if (mockMode === 'conn_error') {
            throw new Error('simulated connection refused');
          }
          if (/SELECT\s+1\s+AS\s+alive/i.test(sql)) {
            return { rows: [{ alive: 1, db_name: 'neondb', db_user: 'mock', pg_version: 'PostgreSQL 18.7 on x86_64', ist_time: '2026-12-22' }] };
          }
          if (/FROM\s+meta\.schema_migrations/i.test(sql)) {
            if (mockMode === 'missing_migrations_table') {
              throw new Error('relation "meta.schema_migrations" does not exist');
            }
            if (mockMode === 'pending_migrations') {
              return {
                rows: allMigrations.slice(0, -1).map((m) => ({ version: m.version, name: m.file, checksum: m.rawChecksum }))
              };
            }
            if (mockMode === 'checksum_mismatch') {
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
            if (mockMode === 'missing_schema_object') {
              return { rows: allSchemaColumns.filter((r) => r.table_name !== 'fuel_claims') };
            }
            return { rows: allSchemaColumns };
          }
          return { rows: [] };
        }
      };
    };

    try {
      const dbPath = path.resolve(__dirname, '../db/index.js');
      delete require.cache[dbPath];
      const mockedDb = require('../db/index.js');

      mockMode = 'conn_error';
      const rConn = await mockedDb.readinessCheck();
      assert.strictEqual(rConn.healthy, false);
      assert.strictEqual(rConn.schemaReady, false);

      mockMode = 'missing_migrations_table';
      const rNoMig = await mockedDb.readinessCheck();
      assert.strictEqual(rNoMig.healthy, true);
      assert.strictEqual(rNoMig.schemaReady, false);

      mockMode = 'pending_migrations';
      const rPending = await mockedDb.readinessCheck();
      assert.strictEqual(rPending.healthy, true);
      assert.strictEqual(rPending.schemaReady, false);
      assert.strictEqual(rPending.pendingMigrationCount, 1);

      mockMode = 'checksum_mismatch';
      const rChk = await mockedDb.readinessCheck();
      assert.strictEqual(rChk.healthy, true);
      assert.strictEqual(rChk.schemaReady, false);
      assert.strictEqual(rChk.checksumErrorCount, 1);

      mockMode = 'missing_schema_object';
      const rMissTbl = await mockedDb.readinessCheck();
      assert.strictEqual(rMissTbl.healthy, true);
      assert.strictEqual(rMissTbl.schemaReady, false);
      assert.ok(rMissTbl.missingTableCount >= 1);

      mockMode = 'ready';
      const rReady = await mockedDb.readinessCheck();
      assert.strictEqual(rReady.healthy, true);
      assert.strictEqual(rReady.schemaReady, true);
      assert.strictEqual(rReady.pendingMigrationCount, 0);
      assert.strictEqual(rReady.checksumErrorCount, 0);
      assert.strictEqual(rReady.missingTableCount, 0);
      assert.strictEqual(rReady.missingColumnCount, 0);
      assert.strictEqual(rReady.appliedMigrationCount, allMigrations.length);

      console.log('PASS: db.readinessCheck() verified across failure, partial, drift, missing-table, and full-recovery states');
    } finally {
      pg.Pool = origPool;
      delete require.cache[path.resolve(__dirname, '../db/index.js')];
      if (origUrl !== undefined) process.env.DATABASE_URL = origUrl;
      else delete process.env.DATABASE_URL;
    }
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
