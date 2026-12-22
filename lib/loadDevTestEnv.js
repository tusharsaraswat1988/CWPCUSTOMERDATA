'use strict';

/**
 * Safe DB-DEV Environment Loader for Read-Only Integration Tests.
 *
 * - Reads ONLY local `.env` when `DATABASE_URL` is not already exported.
 * - NEVER reads `.env.prod*`.
 * - NEVER populates `TEST_DATABASE_URL` (DB-writing tests remain strictly gated).
 * - Validates via `testDbGuard` that any loaded host is verified DB-DEV (`ep-weathered-frost-bi6gwflo`).
 */
const fs = require('node:fs');
const path = require('node:path');
const { assertSafeTestDatabaseUrl, VERIFIED_DB_DEV_HOST_PREFIX } = require('./testDbGuard');

function loadSafeDevTestEnv({ rootDir = path.resolve(__dirname, '..') } = {}) {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    const parsed = assertSafeTestDatabaseUrl(process.env.DATABASE_URL, { unpooledUrl: ' ' });
    if (!parsed.host.includes(VERIFIED_DB_DEV_HOST_PREFIX)) {
      throw new Error(`BLOCKED: Shell DATABASE_URL host '${parsed.host}' is not verified DB-DEV (${VERIFIED_DB_DEV_HOST_PREFIX}).`);
    }
    return { loaded: false, source: 'shell', host: parsed.host };
  }

  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) {
    return { loaded: false, source: 'missing', host: null };
  }

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  let dbUrl = '';
  let dbDevUrl = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key === 'DATABASE_URL' && val) dbUrl = val;
    if (key === 'DB_DEV_DATABASE_URL' && val) dbDevUrl = val;
  }

  const chosen = dbUrl || dbDevUrl;
  if (!chosen) {
    return { loaded: false, source: 'empty', host: null };
  }

  const parsed = assertSafeTestDatabaseUrl(chosen, { unpooledUrl: ' ' });
  if (!parsed.host.includes(VERIFIED_DB_DEV_HOST_PREFIX)) {
    throw new Error(`BLOCKED: Local .env host '${parsed.host}' is not verified DB-DEV (${VERIFIED_DB_DEV_HOST_PREFIX}).`);
  }

  process.env.DATABASE_URL = chosen;
  if (dbDevUrl && !process.env.DB_DEV_DATABASE_URL) {
    process.env.DB_DEV_DATABASE_URL = dbDevUrl;
  }
  return { loaded: true, source: '.env', host: parsed.host };
}

module.exports = { loadSafeDevTestEnv };
