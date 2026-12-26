'use strict';
const fs = require('node:fs');
const { parseEnv } = require('node:util');
const { Pool } = require('pg');
const { assertSafeTestDatabaseUrl } = require('../../lib/testDbGuard');

function validatedBatch03Url() {
  const env = parseEnv(fs.readFileSync('.env', 'utf8'));
  const url = env.DB_DEV_DATABASE_URL_UNPOOLED;
  if (!url) throw new Error('DB_DEV_DATABASE_URL_UNPOOLED is required');
  const parsed = new URL(url);
  console.log('DB host: ' + parsed.hostname);
  if (!parsed.hostname.startsWith('ep-weathered-frost-bi6gwflo')) throw new Error('Unexpected DB host');
  assertSafeTestDatabaseUrl(url, { unpooledUrl: url });
  return url;
}
function configureBatch03Environment() {
  const parsed = new URL(validatedBatch03Url());
  parsed.searchParams.set('sslmode', 'verify-full');
  const url = parsed.toString();
  process.env.NODE_ENV = 'development';
  process.env.DATABASE_URL = url;
  process.env.DATABASE_URL_UNPOOLED = url;
}
function createBatch03Pool() {
  const url = validatedBatch03Url();
  const parsed = new URL(url);
  // Use full certificate verification for the test connection.
  parsed.searchParams.set('sslmode', 'verify-full');
  return new Pool({ connectionString: parsed.toString(), ssl: { rejectUnauthorized: true }, max: 5, connectionTimeoutMillis: 15000 });
}
module.exports = { createBatch03Pool, configureBatch03Environment };
