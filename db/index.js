/**
 * =========================================================================
 * CWP DATA APP - NEON POSTGRESQL DATABASE ACCESS LAYER
 * Target Database: cwp_customer_db (PostgreSQL 18.7)
 * Architecture Spec: docs/architecture/CWP_DATA_APP_DATABASE_ARCHITECTURE_v2.1.1.md
 * =========================================================================
 */

const { Pool, Client } = require('pg');
const { resolveDatabaseConfig } = require('./connectionResolver');
const schemaPreflight = require('../lib/schemaPreflight');

let pool = null;

function getValidatedConfig() {
  if (['test','development'].includes(String(process.env.NODE_ENV||'').toLowerCase()) || process.env.CWP_TEST_MODE==='true') {
    require('../lib/testDbGuard').assertSafeTestServerEnv(process.env);
  }
  const config = resolveDatabaseConfig(process.env.DATABASE_URL, process.env.DATABASE_URL_UNPOOLED);
  if (!config.isConfigured) {
    throw new Error(`[Database] CRITICAL: ${config.error}`);
  }

  // If USE_UNPOOLED is explicitly requested, allow overriding pooled connection
  const effectivePooledUrl = (process.env.USE_UNPOOLED === 'true' && config.directUrl) ? config.directUrl : config.pooledUrl;

  return {
    pooledUrl: effectivePooledUrl,
    directUrl: config.directUrl,
    databaseName: config.databaseName,
    isNeon: config.isNeon,
    isPooled: config.isPooled,
    host: config.host
  };
}

function resolveSslOption(urlStr, host) {
  const cleanHost = String(host || '').toLowerCase();
  const isLocal = cleanHost === 'localhost' || cleanHost === '127.0.0.1' || cleanHost === '::1';
  const hasSslDisable = typeof urlStr === 'string' && /[?&]sslmode=disable(?:&|$)/i.test(urlStr);
  if (isLocal || hasSslDisable) {
    return false;
  }
  return { rejectUnauthorized: process.env.ALLOW_INSECURE_DB_SSL === 'true' ? false : true };
}

function getPool() {
  if (!pool) {
    const config = getValidatedConfig();
    const envMax = Number(process.env.PG_POOL_MAX);
    const poolMax = Number.isInteger(envMax) && envMax >= 5 && envMax <= 100 ? envMax : 25;
    pool = new Pool({
      connectionString: config.pooledUrl,
      ssl: resolveSslOption(config.pooledUrl, config.host),
      max: poolMax,
      connectionTimeoutMillis: 30000,
      idleTimeoutMillis: 30000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000
    });

    pool.on('error', (err) => {
      console.error('[Database Pool Error]:', err.message);
    });
  }
  return pool;
}

const TRANSIENT_PG_RE = /ECONNRESET|Connection terminated|timeout exceeded|ETIMEDOUT|EPIPE/i;

/**
 * Execute a parameterized query against the connection pool
 * with a single retry on transient socket/idle-connection drops.
 */
async function query(text, params = []) {
  const p = getPool();
  try {
    return await p.query(text, params);
  } catch (err) {
    if (TRANSIENT_PG_RE.test(err && (err.message || err.code || ''))) {
      console.warn('[Database Transient Retry]:', err.message || err.code);
      return await p.query(text, params);
    }
    throw err;
  }
}

/**
 * Acquire a dedicated client from the pool
 */
async function getClient() {
  const p = getPool();
  return p.connect();
}

/**
 * Execute a series of operations in a single database transaction
 */
async function withTransaction(callback) {
  const client = await getClient();
  let clientError = null;
  const onClientError = (err) => {
    clientError = err;
    console.error('[Database Client Error]:', err.message);
  };
  client.on('error', onClientError);
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      if (!clientError) await client.query('ROLLBACK');
    } catch (rbErr) {
      console.error('[Database] Rollback error:', rbErr.message);
    }
    throw err;
  } finally {
    client.removeListener('error', onClientError);
    client.release(Boolean(clientError));
  }
}

/**
 * Comprehensive health check for application runtime
 */
async function healthCheck() {
  try {
    const res = await query(`
      SELECT 
        1 AS alive,
        current_database() AS db_name,
        current_user AS db_user,
        version() AS pg_version,
        NOW() AT TIME ZONE 'Asia/Kolkata' AS ist_time;
    `);
    const row = res.rows[0];
    return {
      healthy: true,
      database: row.db_name,
      user: row.db_user,
      version: row.pg_version.split(' on ')[0],
      istTime: row.ist_time
    };
  } catch (err) {
    return {
      healthy: false,
      error: err.message
    };
  }
}

async function readinessCheck() {
  const hc = await healthCheck();
  if (!hc.healthy) {
    return {
      healthy: false,
      schemaReady: false,
      appliedMigrationCount: 0,
      expectedMigrationCount: 0,
      pendingMigrationCount: 0,
      checksumErrorCount: 0,
      missingTableCount: 0,
      missingColumnCount: 0
    };
  }
  try {
    const snapshot = await schemaPreflight.readSnapshotFromClient({ query });
    const preflight = await schemaPreflight.runSchemaPreflight({ snapshot });
    const pendingMigrationCount = preflight.unappliedRepoMigrations.length;
    const checksumErrorCount = preflight.checksumMismatches.length;
    const missingTableCount = preflight.missingTables.length;
    const missingColumnCount = preflight.missingColumns.length;
    const schemaReady = Boolean(
      preflight.ok &&
      pendingMigrationCount === 0 &&
      checksumErrorCount === 0 &&
      missingTableCount === 0 &&
      missingColumnCount === 0
    );
    return {
      healthy: true,
      schemaReady,
      appliedMigrationCount: snapshot.appliedMigrations.length,
      expectedMigrationCount: preflight.migrationCount,
      pendingMigrationCount,
      checksumErrorCount,
      missingTableCount,
      missingColumnCount,
      database: hc.database,
      version: hc.version,
      istTime: hc.istTime
    };
  } catch (err) {
    return {
      healthy: true,
      schemaReady: false,
      appliedMigrationCount: 0,
      expectedMigrationCount: 0,
      pendingMigrationCount: 0,
      checksumErrorCount: 0,
      missingTableCount: 0,
      missingColumnCount: 0,
      database: hc.database,
      version: hc.version,
      istTime: hc.istTime
    };
  }
}

async function close() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = {
  getValidatedConfig,
  resolveDatabaseConfig,
  isConfigured: () => resolveDatabaseConfig().isConfigured,
  getPool,
  query,
  getClient,
  withTransaction,
  healthCheck,
  readinessCheck,
  close
};
