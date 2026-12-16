/**
 * CWP Phase 11.4 — Deployment Boot Safety & Environment Contract Regression Suite
 *
 * Verifies:
 * 1. Normal application startup (Procfile & package.json start) does not execute migrations.
 * 2. Explicit migration command (package.json migrate) remains available.
 * 3. Missing optional env vars do not break startup config validation.
 * 4. Missing required production config produces safe, actionable errors.
 * 5. No secret values appear in startup validation messages.
 * 6. Database-unavailable behaviour remains fail-closed.
 * 7. .env.example documents verified source-code env vars.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const startupSafety = require('../lib/startupSafety');

const ROOT = path.resolve(__dirname, '..');

function run() {
  console.log('\n=== CWP Phase 11.4 Boot Safety & Environment Contract Suite ===');

  // 1. Normal startup does not invoke migrations/migrate.js
  const procfile = fs.readFileSync(path.join(ROOT, 'Procfile'), 'utf8').trim();
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.strictEqual(procfile, 'web: node server.js', 'Procfile must start server.js without chaining migrate.js');
  assert.strictEqual(pkg.scripts.start, 'node server.js', 'npm start must start server.js without chaining migrate.js');
  console.log('  PASS: 1. Procfile & npm start start server.js without auto-migrating');

  // 2. Explicit migration command remains available
  assert.strictEqual(pkg.scripts.migrate, 'node migrations/migrate.js', 'npm run migrate must remain available');
  assert.ok(fs.existsSync(path.join(ROOT, 'migrations', 'migrate.js')), 'migrations/migrate.js must exist');
  console.log('  PASS: 2. Explicit migration command (npm run migrate) preserved');

  // 3. Missing optional env vars do not break non-prod startup
  const localVal = startupSafety.validateStartupConfig({ NODE_ENV: 'test' });
  assert.strictEqual(localVal.ok, true, 'Missing optional vars must not fail test/local validation');
  assert.ok(localVal.warnings.length >= 1, 'Missing ADMIN_PASSWORD/DATABASE_URL should emit safe warnings');
  console.log('  PASS: 3. Missing optional environment variables degrade gracefully in test/local mode');

  // 4. Missing required production configuration produces actionable errors
  const prodMissing = startupSafety.validateStartupConfig({ NODE_ENV: 'production' });
  assert.strictEqual(prodMissing.ok, false);
  assert.ok(prodMissing.errors.some((e) => e.includes('ADMIN_PASSWORD')));
  assert.ok(prodMissing.errors.some((e) => e.includes('ALLOWED_ORIGINS')));

  const prodWildcard = startupSafety.validateStartupConfig({
    NODE_ENV: 'production',
    ADMIN_PASSWORD: 'SuperSecretValue!999',
    ALLOWED_ORIGINS: '*',
  });
  assert.strictEqual(prodWildcard.ok, false);
  assert.ok(prodWildcard.errors.some((e) => e.includes('wildcard')));
  console.log('  PASS: 4. Missing or wildcard production configuration produces actionable errors');

  // 5. No secret values appear in startup validation or summary messages
  const prodValid = startupSafety.validateStartupConfig({
    NODE_ENV: 'production',
    ADMIN_PASSWORD: 'SuperSecretValue!999',
    ALLOWED_ORIGINS: 'https://cwpdata.up.railway.app',
  });
  assert.strictEqual(prodValid.ok, true);
  const combinedText = JSON.stringify({ prodMissing, prodWildcard, prodValid });
  assert.ok(!combinedText.includes('SuperSecretValue!999'), 'Secret value must never appear in validation output');
  console.log('  PASS: 5. Zero secret values appear in startup validation output');

  // 6. Database-unavailable behaviour remains fail-closed
  const migPolicy = startupSafety.evaluateMigrationPolicy({
    env: { NODE_ENV: 'production', AUTO_MIGRATE: 'true' },
    dbConfig: { isConfigured: false },
    source: 'server_startup',
  });
  assert.strictEqual(migPolicy.allowed, false);
  assert.strictEqual(migPolicy.mode, 'NO_DATABASE');
  console.log('  PASS: 6. Database-unavailable migration policy remains fail-closed (NO_DATABASE)');

  // 7. .env.example documents verified source-code env vars
  const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  for (const key of [
    'PORT',
    'NODE_ENV',
    'RAILWAY_PUBLIC_DOMAIN',
    'CUSTOM_DOMAIN',
    'ALLOWED_ORIGINS',
    'DATABASE_URL',
    'ADMIN_PASSWORD',
    'ADMIN_SESSION_IDLE_MINUTES',
    'ADMIN_SESSION_MAX_HOURS',
    'VAPID_PUBLIC_KEY',
    'VAPID_PRIVATE_KEY',
    'VAPID_SUBJECT',
  ]) {
    assert.ok(envExample.includes(key), `.env.example must document ${key}`);
  }
  console.log('  PASS: 7. .env.example documents all verified source-code environment variables');

  console.log('\nPhase 11.4 Boot Safety & Environment Contract Suite Summary: 7 passed, 0 failed.\n');
}

run();
