'use strict';

/**
 * CWP DATA APP — Verified DB-DEV Disposable Reset & Canonical Schema Rebuild
 *
 * 1. Verifies target DB is exclusively DB-DEV (ep-weathered-frost-bi6gwflo / neondb)
 *    via lib/testDbGuard.js and DB_DEV_DATABASE_URL_UNPOOLED.
 * 2. Drops and recreates public & meta schemas on DB-DEV.
 * 3. Runs migrations/migrate.js (000_baseline + 067..073+) from a blank database.
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

// Load .env (never .env.prod*)
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

const { assertSafeTestDatabaseUrl } = require('../lib/testDbGuard');
const { runMigration } = require('../migrations/migrate');

async function resetAndRebuildDevDb() {
  const unpooledUrl = String(process.env.DB_DEV_DATABASE_URL_UNPOOLED || '').trim();
  if (!unpooledUrl) {
    throw new Error('BLOCKED: DB_DEV_DATABASE_URL_UNPOOLED is missing in .env');
  }

  const verified = assertSafeTestDatabaseUrl(unpooledUrl, { unpooledUrl });
  console.log(`[Reset DB-DEV] Verified target host: ${verified.host} (db: ${verified.databaseName})`);

  if (!verified.host.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`BLOCKED: Host '${verified.host}' is not verified DB-DEV (ep-weathered-frost-bi6gwflo).`);
  }

  const client = new Client({
    connectionString: unpooledUrl,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,
  });

  await client.connect();
  try {
    const idRes = await client.query('SELECT current_database() AS db, current_user AS usr');
    console.log(`[Reset DB-DEV] Connected to db=${idRes.rows[0].db}, user=${idRes.rows[0].usr}`);
    if (idRes.rows[0].db !== 'neondb') {
      throw new Error(`BLOCKED: Expected database 'neondb', got '${idRes.rows[0].db}'`);
    }

    console.log('[Reset DB-DEV] Dropping public and meta schemas...');
    await client.query('DROP SCHEMA IF EXISTS public CASCADE;');
    await client.query('DROP SCHEMA IF EXISTS meta CASCADE;');
    await client.query('CREATE SCHEMA public;');
    await client.query('GRANT ALL ON SCHEMA public TO public;');
    console.log('[Reset DB-DEV] Blank public schema recreated.');
  } finally {
    await client.end();
  }

  console.log('[Reset DB-DEV] Running canonical migrations/migrate.js...');
  const result = await runMigration({
    source: 'cli_reset_dev_db',
    dbConfig: {
      isConfigured: true,
      isNeon: true,
      isPooled: false,
      host: verified.host,
      databaseName: verified.databaseName,
      directUrl: unpooledUrl,
      pooledUrl: process.env.DB_DEV_DATABASE_URL || unpooledUrl,
    },
  });

  console.log('[Reset DB-DEV] Migration result:', JSON.stringify(result));
  return result;
}

if (require.main === module) {
  resetAndRebuildDevDb()
    .then(() => {
      console.log('[Reset DB-DEV] Completed successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[Reset DB-DEV] FAILED:', err.message);
      process.exit(1);
    });
}

module.exports = { resetAndRebuildDevDb };
