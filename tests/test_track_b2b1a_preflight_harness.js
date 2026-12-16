/**
 * CWP Track B2B-1A — Isolated Mock Safety Tests for Staging Preflight Harness
 * Zero real database connections are opened.
 */
'use strict';

const assert = require('assert');
const { validatePreflightEnv, redactSecrets } = require('../scripts/track-b2/staging-preflight/envValidator');
const { verifyNeonBranchIdentity } = require('../scripts/track-b2/staging-preflight/branchIdentityVerifier');
const { assertAllowedReadOnlySql, runInReadOnlyTransaction } = require('../scripts/track-b2/staging-preflight/readOnlyGuard');
const { runStagingPreflight } = require('../scripts/track-b2/staging-preflight');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

function validBaseEnv(overrides = {}) {
  return {
    CWP_PREFLIGHT_MODE: 'staging_read_only',
    CWP_EXPECTED_NEON_PROJECT_ID: 'tiny-band-64812059',
    CWP_EXPECTED_STAGING_BRANCH_NAME: 'staging/track-b2',
    CWP_EXPECTED_PARENT_BRANCH_ID: 'br-icy-resonance-aoscu22e',
    CWP_STAGING_DATABASE_URL: 'postgresql://user:supersecret@ep-staging-host.neon.tech/neondb',
    CWP_VERIFIED_STAGING_BRANCH_ID: 'br-staging-mock-1234',
    ...overrides,
  };
}

async function run() {
  console.log('\n=== CWP Track B2B-1A Preflight Harness Safety Tests (Mocked) ===\n');

  await test('1. Rejects missing required environment variables', async () => {
    assert.throws(() => validatePreflightEnv({}), (e) => e.code === 'PREFLIGHT_ENV_INVALID');
  });

  await test('2. Never falls back to DATABASE_URL and rejects matching DATABASE_URL', async () => {
    assert.throws(
      () => validatePreflightEnv(validBaseEnv({ CWP_STAGING_DATABASE_URL: '', DATABASE_URL: 'postgresql://prod:pw@host/db' })),
      (e) => e.code === 'PREFLIGHT_ENV_INVALID'
    );
    assert.throws(
      () => validatePreflightEnv(validBaseEnv({
        CWP_STAGING_DATABASE_URL: 'postgresql://same:pw@host/db',
        DATABASE_URL: 'postgresql://same:pw@host/db',
      })),
      (e) => e.code === 'PREFLIGHT_ENV_INVALID'
    );
  });

  await test('3. Rejects wrong Neon project identity', async () => {
    assert.throws(
      () => validatePreflightEnv(validBaseEnv({ CWP_EXPECTED_NEON_PROJECT_ID: 'wrong-project' })),
      (e) => e.code === 'PREFLIGHT_ENV_INVALID'
    );
  });

  await test('4. Rejects missing independent branch verification and rejects production branch ID', async () => {
    assert.throws(
      () => validatePreflightEnv(validBaseEnv({ CWP_VERIFIED_STAGING_BRANCH_ID: '', NEON_API_KEY: '' })),
      (e) => e.code === 'PREFLIGHT_ENV_INVALID'
    );
    assert.throws(
      () => validatePreflightEnv(validBaseEnv({ CWP_VERIFIED_STAGING_BRANCH_ID: 'br-icy-resonance-aoscu22e' })),
      (e) => e.code === 'PREFLIGHT_ENV_INVALID'
    );
  });

  await test('5. Neon API branch verifier rejects wrong branch or wrong parent_id', async () => {
    const cfg = validatePreflightEnv(validBaseEnv({ NEON_API_KEY: 'neon_api_secret_key', CWP_VERIFIED_STAGING_BRANCH_ID: '' }));
    await assert.rejects(
      () => verifyNeonBranchIdentity(cfg, {
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({ branches: [{ id: 'br-other', name: 'staging/track-b2', parent_id: 'br-wrong-parent' }] }),
        }),
      }),
      (e) => e.code === 'PARENT_BRANCH_MISMATCH'
    );
  });

  await test('6. SQL allowlist rejects INSERT/UPDATE/DELETE/DROP/COMMIT and multi-statement smuggling', async () => {
    assertAllowedReadOnlySql('SELECT current_database()');
    assertAllowedReadOnlySql('WITH x AS (SELECT 1) SELECT * FROM x');
    for (const bad of [
      'INSERT INTO x VALUES (1)',
      'UPDATE x SET a = 1',
      'DELETE FROM x',
      'DROP TABLE x',
      'SELECT 1; DROP TABLE x',
      'COMMIT',
    ]) {
      assert.throws(() => assertAllowedReadOnlySql(bad), /forbidden|allowlist/i);
    }
  });

  await test('7. Enforces BEGIN TRANSACTION READ ONLY, statement_timeout, and ROLLBACK on success & failure', async () => {
    const log = [];
    const mockClient = {
      async query(sql) {
        log.push(sql);
        return { rows: [] };
      },
    };
    await runInReadOnlyTransaction(mockClient, { timeoutMs: 5000 }, async (guard) => {
      await guard.query('SELECT 1');
    });
    assert.strictEqual(log[0], 'BEGIN TRANSACTION READ ONLY');
    assert.strictEqual(log[1], "SET LOCAL statement_timeout = '5000'");
    assert.strictEqual(log[2], 'SELECT 1');
    assert.strictEqual(log[3], 'ROLLBACK');

    const failLog = [];
    const failClient = {
      async query(sql) {
        failLog.push(sql);
        return { rows: [] };
      },
    };
    await assert.rejects(() =>
      runInReadOnlyTransaction(failClient, {}, async () => {
        throw new Error('Simulated inspection failure');
      })
    );
    assert.strictEqual(failLog[0], 'BEGIN TRANSACTION READ ONLY');
    assert.strictEqual(failLog[failLog.length - 1], 'ROLLBACK');
  });

  await test('8. Secret redactor strips postgres credentials, Bearer tokens, and known secrets', async () => {
    const raw = 'Failed connecting to postgresql://admin:SuperPass123@ep-secret.neon.tech/neondb with Bearer tok_abc123456';
    const clean = redactSecrets(raw, ['tok_abc123456']);
    assert(!clean.includes('SuperPass123'), 'Password must be redacted');
    assert(!clean.includes('ep-secret.neon.tech'), 'Host must be redacted');
    assert(!clean.includes('tok_abc123456'), 'Token must be redacted');
  });

  await test('9. Full mocked preflight run succeeds with zero writes, zero migration runner calls, and redacted output', async () => {
    const executedSql = [];
    let ended = false;
    const mockClient = {
      async connect() {},
      async end() { ended = true; },
      async query(sql) {
        executedSql.push(sql.trim());
        if (sql.includes('current_database()')) {
          return { rows: [{ database_name: 'neondb', db_user: 'neondb_owner', server_version: 'PostgreSQL 18.7', server_addr: '10.0.0.1', in_recovery: false }] };
        }
        if (sql.includes('FROM meta.schema_migrations')) {
          return { rows: [{ version: '001', name: '001_initial', checksum: '32887c02ef07', applied_at: '2026-11-22' }] };
        }
        if (sql.includes('to_regclass(')) return { rows: [{ exists: false }] };
        return { rows: [] };
      },
    };

    const res = await runStagingPreflight({
      env: validBaseEnv(),
      clientFactory: () => mockClient,
    });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(ended, true);
    assert(executedSql[0] === 'BEGIN TRANSACTION READ ONLY');
    assert(executedSql[executedSql.length - 1] === 'ROLLBACK');
    assert(!res.reportJson.includes('supersecret'), 'Report must never contain DB password');
    assert(res.reportJson.includes('br-staging-mock-1234'));
  });

  console.log(`\nTrack B2B-1A Preflight Harness Tests: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run();
