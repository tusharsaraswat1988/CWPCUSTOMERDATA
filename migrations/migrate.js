/**
 * =========================================================================
 * CWP DATA APP - MIGRATION RUNNER (Hardened Phase 1C)
 * Sequential Database Schema Provisioning with Checksum Drift & Advisory Lock
 * =========================================================================
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

// Auto-load .env for standalone script execution if present
try {
  const envPath = path.resolve(__dirname, '../.env');
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    for (const line of envContent.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx > 0) {
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  }
} catch (_) {}

const { resolveDatabaseConfig } = require('../db/connectionResolver');
const startupSafety = require('../lib/startupSafety');

const MIGRATION_FILENAME_RE = /^(\d{3,})_[a-z0-9_]+\.sql$/i;
const ADVISORY_LOCK_KEY_1 = 742190;
const ADVISORY_LOCK_KEY_2 = 1001;

function computeChecksums(sqlContent) {
  const rawChecksum = crypto.createHash('sha256').update(sqlContent, 'utf8').digest('hex');
  const normalizedSql = sqlContent.replace(/\r\n/g, '\n');
  const normalizedChecksum = crypto.createHash('sha256').update(normalizedSql, 'utf8').digest('hex');
  return { rawChecksum, normalizedChecksum };
}

function discoverMigrations(migrationsDir = __dirname) {
  const entries = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
  const seenVersions = new Map();
  const seenNumericVersions = new Map();
  const migrations = [];

  for (const file of entries) {
    const match = file.match(MIGRATION_FILENAME_RE);
    if (!match) {
      throw new Error(`[Migration] Invalid migration filename '${file}'. Expected <NNN>_<description>.sql (at least 3 digits).`);
    }
    const version = match[1];
    const numericVersion = parseInt(version, 10);

    if (seenVersions.has(version)) {
      throw new Error(`[Migration] Duplicate version '${version}': ${seenVersions.get(version)} and ${file}`);
    }
    if (seenNumericVersions.has(numericVersion)) {
      throw new Error(`[Migration] Duplicate numeric version ${numericVersion}: ${seenNumericVersions.get(numericVersion)} and ${file}`);
    }

    seenVersions.set(version, file);
    seenNumericVersions.set(numericVersion, file);

    const filePath = path.join(migrationsDir, file);
    const sqlContent = fs.readFileSync(filePath, 'utf8');
    const { rawChecksum, normalizedChecksum } = computeChecksums(sqlContent);

    migrations.push({
      version,
      numericVersion,
      file,
      filePath,
      sqlContent,
      rawChecksum,
      normalizedChecksum
    });
  }

  migrations.sort((a, b) => (a.numericVersion - b.numericVersion) || a.file.localeCompare(b.file));
  return migrations;
}

function verifyAppliedMigrationChecksum(migration, appliedRow, { allowHistoricalDrift = false } = {}) {
  const recorded = String(appliedRow && appliedRow.checksum || '').trim();
  if (recorded === migration.rawChecksum) {
    return { status: 'exact_match', warning: null };
  }
  if (recorded === migration.normalizedChecksum) {
    const warning = `[Migration Drift Warning] ${migration.file} (${migration.version}) has CRLF/LF line-ending difference only; normalized SHA-256 matches recorded checksum (${recorded.slice(0, 12)}). Historical checksum preserved.`;
    return { status: 'normalized_match', warning };
  }
  const msg = `[Migration Drift] Checksum mismatch for already-applied migration ${migration.file} (${migration.version}): recorded=${recorded}, local_raw=${migration.rawChecksum}, local_norm=${migration.normalizedChecksum}. Refusing to overwrite or ignore historical drift.`;
  if (!allowHistoricalDrift) {
    const err = new Error(msg);
    err.code = 'MIGRATION_CHECKSUM_MISMATCH';
    throw err;
  }
  return { status: 'drift_allowed', warning: `${msg} (Continued due to explicit allowHistoricalDrift=true)` };
}

async function acquireAdvisoryLock(client, {
  lockKey1 = ADVISORY_LOCK_KEY_1,
  lockKey2 = ADVISORY_LOCK_KEY_2,
  timeoutMs = 10000,
  pollIntervalMs = 250
} = {}) {
  const start = Date.now();
  while (true) {
    const res = await client.query('SELECT pg_try_advisory_lock($1, $2) AS acquired', [lockKey1, lockKey2]);
    if (res && res.rows && res.rows[0] && res.rows[0].acquired === true) {
      return true;
    }
    const elapsed = Date.now() - start;
    if (elapsed >= timeoutMs) {
      const err = new Error(`[Migration Lock] Could not acquire PostgreSQL advisory lock (${lockKey1}, ${lockKey2}) within ${timeoutMs}ms; another migration process is active.`);
      err.code = 'MIGRATION_LOCK_TIMEOUT';
      throw err;
    }
    const waitMs = Math.min(pollIntervalMs, Math.max(10, timeoutMs - elapsed));
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}

async function releaseAdvisoryLock(client, {
  lockKey1 = ADVISORY_LOCK_KEY_1,
  lockKey2 = ADVISORY_LOCK_KEY_2
} = {}) {
  try {
    const res = await client.query('SELECT pg_advisory_unlock($1, $2) AS released', [lockKey1, lockKey2]);
    return Boolean(res && res.rows && res.rows[0] && res.rows[0].released);
  } catch (err) {
    console.warn('[Migration Lock] Warning while releasing advisory lock:', err.message);
    return false;
  }
}

async function runMigration(options = {}) {
  const env = options.env || process.env;
  const source = options.source || (require.main === module ? 'cli_migrate' : 'server_startup');
  const migrationsDir = options.migrationsDir || __dirname;
  const allowHistoricalDrift = Boolean(options.allowHistoricalDrift);
  const lockTimeoutMs = options.lockTimeoutMs !== undefined ? Number(options.lockTimeoutMs) : 10000;
  const pollIntervalMs = options.pollIntervalMs !== undefined ? Number(options.pollIntervalMs) : 250;

  console.log('================================================================');
  console.log('CWP DATA APP - DATABASE SCHEMA PROVISIONING');
  console.log('================================================================');

  // 1. Discover & validate migrations deterministically before connecting
  const migrations = discoverMigrations(migrationsDir);

  // 2. Resolve & evaluate environment policy
  const dbConfig = options.dbConfig || resolveDatabaseConfig(env.DATABASE_URL, env.DATABASE_URL_UNPOOLED);
  if (!dbConfig.isConfigured) {
    throw new Error(`[Migration] Configuration Error: ${dbConfig.error}`);
  }

  const policy = startupSafety.evaluateMigrationPolicy({
    env,
    dbConfig,
    source
  });

  console.log(JSON.stringify({
    event: 'migration_policy_evaluated',
    source,
    runtimeEnv: policy.runtimeEnv,
    hostingEnv: policy.hostingEnv,
    dbClassification: policy.dbTarget?.classification,
    sanitizedHost: policy.dbTarget?.sanitizedHost,
    mode: policy.mode,
    allowed: policy.allowed
  }));

  if (!policy.allowed) {
    console.warn(`[Migration Safety]: ${policy.reason}`);
    return {
      executed: false,
      skipped: true,
      mode: policy.mode,
      reason: policy.reason,
      appliedCount: 0,
      verifiedCount: 0,
      driftWarnings: [],
      sequencesSynced: false,
      lockAcquired: false
    };
  }

  if (policy.warn) {
    console.warn(`[Migration Safety]: ${policy.warn}`);
  }

  const injectedClient = options.client || null;
  const client = injectedClient || new Client({
    connectionString: dbConfig.directUrl,
    ssl: { rejectUnauthorized: env.ALLOW_INSECURE_DB_SSL === 'true' ? false : true },
    connectionTimeoutMillis: 15000
  });

  if (!injectedClient) {
    await client.connect();
  }

  let lockAcquired = false;
  try {
    await acquireAdvisoryLock(client, { timeoutMs: lockTimeoutMs, pollIntervalMs });
    lockAcquired = true;
    console.log(`[Migration Lock] Advisory lock (${ADVISORY_LOCK_KEY_1}, ${ADVISORY_LOCK_KEY_2}) acquired.`);

    const dbIdentity = await client.query('SELECT current_database(), current_user, version()');
    const activeDb = dbIdentity.rows[0]?.current_database || dbConfig.databaseName;
    console.log(`[Connected Database]: ${activeDb}`);

    await client.query('CREATE SCHEMA IF NOT EXISTS meta;');
    await client.query(`
      CREATE TABLE IF NOT EXISTS meta.schema_migrations (
        version VARCHAR(50) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        checksum VARCHAR(64) NOT NULL,
        applied_by VARCHAR(100) NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    let appliedCount = 0;
    let verifiedCount = 0;
    const driftWarnings = [];

    for (const mig of migrations) {
      const existing = await client.query('SELECT * FROM meta.schema_migrations WHERE version = $1', [mig.version]);
      if (existing.rows.length > 0) {
        const check = verifyAppliedMigrationChecksum(mig, existing.rows[0], { allowHistoricalDrift });
        verifiedCount += 1;
        if (check.warning) {
          console.warn(check.warning);
          driftWarnings.push({ version: mig.version, file: mig.file, status: check.status, message: check.warning });
        } else {
          console.log(`[Status]: Migration ${mig.file} (${mig.version}) verified (${mig.rawChecksum.slice(0, 12)}).`);
        }
        continue;
      }

      console.log(JSON.stringify({
        event: 'migration_executing',
        version: mig.version,
        file: mig.file,
        checksum: mig.rawChecksum.slice(0, 12)
      }));
      const startTime = Date.now();
      await client.query('BEGIN');
      try {
        await client.query(mig.sqlContent);
        await client.query(
          `INSERT INTO meta.schema_migrations (version, name, checksum, applied_by)
           VALUES ($1, $2, $3, $4)`,
          [mig.version, mig.file, mig.rawChecksum, 'Automated Provisioner']
        );
        await client.query('COMMIT');
        appliedCount += 1;
        const durationMs = Date.now() - startTime;
        console.log(JSON.stringify({
          event: 'migration_applied',
          version: mig.version,
          file: mig.file,
          checksum: mig.rawChecksum.slice(0, 12),
          durationMs
        }));
      } catch (e) {
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          console.error('[Migration] Rollback error:', rbErr.message);
        }
        throw e;
      }
    }

    let sequencesSynced = false;
    if (appliedCount > 0 || env.FORCE_SYNC_SEQUENCES === 'true') {
      await syncSequences(client);
      sequencesSynced = true;
    } else {
      console.log('[Sequences]: Skipped sequence synchronization (no new migrations applied).');
    }

    console.log('\n================================================================');
    console.log('ALL MIGRATIONS COMPLETED SUCCESSFULLY');
    console.log('================================================================');
    return {
      executed: true,
      skipped: false,
      mode: policy.mode,
      appliedCount,
      verifiedCount,
      driftWarnings,
      sequencesSynced,
      lockAcquired
    };
  } catch (err) {
    console.error('\n[MIGRATION FAILED]:', err.message);
    throw err;
  } finally {
    if (lockAcquired) {
      await releaseAdvisoryLock(client);
    }
    if (!injectedClient) {
      await client.end();
    }
  }
}

async function syncSequences(client) {
  try {
    await client.query(`
      DO $$
      DECLARE
          rec RECORD;
          v_max BIGINT;
          v_sql TEXT;
      BEGIN
          FOR rec IN
              SELECT
                  t.relname AS table_name,
                  a.attname AS col_name,
                  s.relname AS seq_name
              FROM pg_class s
              JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass
              JOIN pg_class t ON t.oid = d.refobjid
              JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
              WHERE s.relkind = 'S' AND t.relnamespace = 'public'::regnamespace
          LOOP
              v_sql := format('SELECT COALESCE(MAX(%I), 1) FROM public.%I', rec.col_name, rec.table_name);
              EXECUTE v_sql INTO v_max;
              PERFORM setval(format('public.%I', rec.seq_name), GREATEST(v_max, 1), true);
          END LOOP;
      END $$;
    `);
    console.log('[Sequences]: All public database sequences synchronized successfully.');
  } catch (err) {
    console.warn('[Sequences]: Warning during sequence synchronization:', err.message);
  }
}

module.exports = {
  MIGRATION_FILENAME_RE,
  ADVISORY_LOCK_KEY_1,
  ADVISORY_LOCK_KEY_2,
  computeChecksums,
  discoverMigrations,
  verifyAppliedMigrationChecksum,
  acquireAdvisoryLock,
  releaseAdvisoryLock,
  runMigration,
  syncSequences
};

if (require.main === module) {
  runMigration().catch((err) => {
    console.error('Fatal Migration Error:', err);
    process.exit(1);
  });
}
