/**
 * Focused unit tests for Startup Environment Transparency & Migration Safety.
 * Uses strictly mocked DB config and mocked pg.Client (zero real DB connections).
 */
'use strict';

const assert = require('assert');
const path = require('path');
const pg = require('pg');
const startupSafety = require('../lib/startupSafety');
const { resolveDatabaseConfig } = require('../db/connectionResolver');

function run() {
  // 1. Environment classification
  {
    const devEnv = { NODE_ENV: 'development' };
    assert.strictEqual(startupSafety.classifyRuntimeEnvironment(devEnv), 'LOCAL DEVELOPMENT');
    assert.strictEqual(startupSafety.classifyHostingEnvironment(devEnv), 'LOCAL MACHINE');

    const prodRailwayEnv = { NODE_ENV: 'production', RAILWAY_ENVIRONMENT: 'production', RAILWAY_PUBLIC_DOMAIN: 'cwpdata.up.railway.app' };
    assert.strictEqual(startupSafety.classifyRuntimeEnvironment(prodRailwayEnv), 'PRODUCTION');
    assert.strictEqual(startupSafety.classifyHostingEnvironment(prodRailwayEnv), 'RAILWAY');

    const prodNoRailwayEnv = { NODE_ENV: 'production' };
    assert.strictEqual(startupSafety.classifyRuntimeEnvironment(prodNoRailwayEnv), 'PRODUCTION');
    assert.strictEqual(startupSafety.classifyHostingEnvironment(prodNoRailwayEnv), 'UNKNOWN');

    const missingEnv = {};
    assert.strictEqual(startupSafety.classifyRuntimeEnvironment(missingEnv), 'UNKNOWN');
    assert.strictEqual(startupSafety.classifyHostingEnvironment(missingEnv), 'LOCAL MACHINE');

    const testEnv = { NODE_ENV: 'test' };
    assert.strictEqual(startupSafety.classifyRuntimeEnvironment(testEnv), 'TEST');
    console.log('PASS: Environment & hosting classification');
  }

  // 2. Startup banner summary & host sanitization (no secret leaks)
  {
    const devDbCfg = resolveDatabaseConfig('postgresql://user:supersecret@ep-wild-example-123.c-4.ap-southeast-1.aws.neon.tech/cwp_customer_db?sslmode=require');
    const summary = startupSafety.getStartupSummary({
      port: 3000,
      domain: 'cwpdetailers.in',
      env: { NODE_ENV: 'development' },
      dbConfig: devDbCfg
    });

    assert.strictEqual(summary.runtimeEnv, 'LOCAL DEVELOPMENT');
    assert.strictEqual(summary.hostingEnv, 'LOCAL MACHINE');
    assert.strictEqual(summary.domainLabel, 'Configured Fallback Domain');
    assert.strictEqual(summary.domainUrl, 'https://cwpdetailers.in');
    assert.strictEqual(summary.dbTarget.databaseName, 'cwp_customer_db');
    assert.strictEqual(summary.dbTarget.classification, 'DEVELOPMENT');
    assert.strictEqual(summary.dbTarget.sanitizedHost, 'ep-wil***.c-4.ap-southeast-1.aws.neon.tech');
    assert.strictEqual(summary.migrationStatusLabel, 'DISABLED BY DEFAULT');
    assert.ok(!JSON.stringify(summary).includes('supersecret'), 'Must never leak DB credentials');

    const prodDbCfg = resolveDatabaseConfig('postgresql://user:prodsecret@ep-round-glitter-bias6ik4-pooler.c-2.ap-southeast-1.aws.neon.tech/neondb?sslmode=require');
    const prodSummary = startupSafety.getStartupSummary({
      port: 8080,
      domain: 'cwpdata.up.railway.app',
      env: { NODE_ENV: 'production', RAILWAY_ENVIRONMENT: 'production', RAILWAY_PUBLIC_DOMAIN: 'cwpdata.up.railway.app' },
      dbConfig: prodDbCfg
    });
    assert.strictEqual(prodSummary.runtimeEnv, 'PRODUCTION');
    assert.strictEqual(prodSummary.hostingEnv, 'RAILWAY');
    assert.strictEqual(prodSummary.domainLabel, 'Railway Public Domain');
    assert.strictEqual(prodSummary.dbTarget.classification, 'PRODUCTION');
    assert.strictEqual(prodSummary.dbTarget.isProductionDb, true);
    assert.ok(!JSON.stringify(prodSummary).includes('prodsecret'), 'Must never leak production credentials');
    console.log('PASS: Startup summary & host sanitization');
  }

  // 3. Migration safety policy matrix
  {
    const devDbCfg = resolveDatabaseConfig('postgresql://u:p@ep-wild-1.c-4.ap-southeast-1.aws.neon.tech/cwp_customer_db');
    const prodDbCfg = resolveDatabaseConfig('postgresql://u:p@ep-round-glitter-bias6ik4.c-2.ap-southeast-1.aws.neon.tech/neondb');

    const pUnset = startupSafety.evaluateMigrationPolicy({ env: { NODE_ENV: 'development' }, dbConfig: devDbCfg, source: 'server_startup' });
    assert.strictEqual(pUnset.allowed, false);
    assert.strictEqual(pUnset.mode, 'DISABLED_BY_DEFAULT');

    const pFalse = startupSafety.evaluateMigrationPolicy({ env: { NODE_ENV: 'development', AUTO_MIGRATE: 'false' }, dbConfig: devDbCfg, source: 'server_startup' });
    assert.strictEqual(pFalse.allowed, false);
    assert.strictEqual(pFalse.mode, 'DISABLED_BY_ENV');

    const pTrue = startupSafety.evaluateMigrationPolicy({ env: { NODE_ENV: 'development', AUTO_MIGRATE: 'true' }, dbConfig: devDbCfg, source: 'server_startup' });
    assert.strictEqual(pTrue.allowed, true);
    assert.strictEqual(pTrue.mode, 'EXPLICIT_LOCAL_OPT_IN');
    assert.ok(pTrue.warn && pTrue.warn.includes('AUTO_MIGRATE=true'));

    // Hard block against production DB from local even with AUTO_MIGRATE=true
    const pBlocked = startupSafety.evaluateMigrationPolicy({ env: { NODE_ENV: 'development', AUTO_MIGRATE: 'true' }, dbConfig: prodDbCfg, source: 'server_startup' });
    assert.strictEqual(pBlocked.allowed, false);
    assert.strictEqual(pBlocked.mode, 'BLOCKED_PRODUCTION_TARGET');

    const pBlockedCli = startupSafety.evaluateMigrationPolicy({ env: { NODE_ENV: 'development' }, dbConfig: prodDbCfg, source: 'cli_migrate' });
    assert.strictEqual(pBlockedCli.allowed, false);
    assert.strictEqual(pBlockedCli.mode, 'BLOCKED_PRODUCTION_TARGET');

    // Railway production workflow preserved
    const prodEnv = { NODE_ENV: 'production', RAILWAY_ENVIRONMENT: 'production' };
    const pProdCli = startupSafety.evaluateMigrationPolicy({ env: prodEnv, dbConfig: prodDbCfg, source: 'cli_migrate' });
    assert.strictEqual(pProdCli.allowed, true);
    assert.strictEqual(pProdCli.mode, 'PRODUCTION_CLI');

    const pProdStartupDefault = startupSafety.evaluateMigrationPolicy({ env: prodEnv, dbConfig: prodDbCfg, source: 'server_startup' });
    assert.strictEqual(pProdStartupDefault.allowed, false);
    assert.strictEqual(pProdStartupDefault.mode, 'DISABLED_BY_DEFAULT');

    const pProdStartupExplicit = startupSafety.evaluateMigrationPolicy({ env: { ...prodEnv, AUTO_MIGRATE: 'true' }, dbConfig: prodDbCfg, source: 'server_startup' });
    assert.strictEqual(pProdStartupExplicit.allowed, true);
    assert.strictEqual(pProdStartupExplicit.mode, 'PRODUCTION_STARTUP');

    // UNKNOWN DB target must be hard-blocked locally (both server_startup and cli_migrate)
    const unknownDbCfg = resolveDatabaseConfig('postgresql://u:p@ep-cool-rain-123.c-4.ap-southeast-1.aws.neon.tech/appdb');
    const pUnknownUnset = startupSafety.evaluateMigrationPolicy({ env: { NODE_ENV: 'development' }, dbConfig: unknownDbCfg, source: 'server_startup' });
    assert.strictEqual(pUnknownUnset.allowed, false);
    assert.strictEqual(pUnknownUnset.mode, 'BLOCKED_UNKNOWN_DATABASE_TARGET');

    const pUnknownTrue = startupSafety.evaluateMigrationPolicy({ env: { NODE_ENV: 'development', AUTO_MIGRATE: 'true' }, dbConfig: unknownDbCfg, source: 'server_startup' });
    assert.strictEqual(pUnknownTrue.allowed, false);
    assert.strictEqual(pUnknownTrue.mode, 'BLOCKED_UNKNOWN_DATABASE_TARGET');

    const pUnknownCli = startupSafety.evaluateMigrationPolicy({ env: { NODE_ENV: 'development' }, dbConfig: unknownDbCfg, source: 'cli_migrate' });
    assert.strictEqual(pUnknownCli.allowed, false);
    assert.strictEqual(pUnknownCli.mode, 'BLOCKED_UNKNOWN_DATABASE_TARGET');

    // Production detection takes precedence over DB_ENVIRONMENT=development/local
    const neondbOverrideTarget = startupSafety.classifyDatabaseTarget(prodDbCfg, { DB_ENVIRONMENT: 'development' });
    assert.strictEqual(neondbOverrideTarget.classification, 'PRODUCTION');
    assert.strictEqual(neondbOverrideTarget.isProductionDb, true);

    const unapprovedProdNameDb = resolveDatabaseConfig('postgresql://u:p@db-prod-01.internal.net/prod');
    const unapprovedProdNameCls = startupSafety.classifyDatabaseTarget(unapprovedProdNameDb, { DB_ENVIRONMENT: 'production' });
    assert.strictEqual(unapprovedProdNameCls.classification, 'UNKNOWN', 'Naming token "prod" without PROD_DB_HOSTS must remain UNKNOWN');
    assert.strictEqual(unapprovedProdNameCls.isProductionDb, false);

    const authorizedProdNameCls = startupSafety.classifyDatabaseTarget(unapprovedProdNameDb, {
      PROD_DB_HOSTS: 'db-prod-01.internal.net',
      DB_ENVIRONMENT: 'development'
    });
    assert.strictEqual(authorizedProdNameCls.classification, 'PRODUCTION');
    assert.strictEqual(authorizedProdNameCls.isProductionDb, true);

    const pProdOverrideLocal = startupSafety.evaluateMigrationPolicy({
      env: { NODE_ENV: 'development', AUTO_MIGRATE: 'true', DB_ENVIRONMENT: 'local' },
      dbConfig: prodDbCfg,
      source: 'server_startup'
    });
    assert.strictEqual(pProdOverrideLocal.allowed, false);
    assert.strictEqual(pProdOverrideLocal.mode, 'BLOCKED_PRODUCTION_TARGET');

    // Valid DB_ENVIRONMENT=development override works for genuinely non-production DB target
    const validOverrideTarget = startupSafety.classifyDatabaseTarget(unknownDbCfg, { DB_ENVIRONMENT: 'development' });
    assert.strictEqual(validOverrideTarget.classification, 'DEVELOPMENT');
    assert.strictEqual(validOverrideTarget.isProductionDb, false);
    const pValidOverride = startupSafety.evaluateMigrationPolicy({
      env: { NODE_ENV: 'development', AUTO_MIGRATE: 'true', DB_ENVIRONMENT: 'development' },
      dbConfig: unknownDbCfg,
      source: 'server_startup'
    });
    assert.strictEqual(pValidOverride.allowed, true);
    assert.strictEqual(pValidOverride.mode, 'EXPLICIT_LOCAL_OPT_IN');

    console.log('PASS: Migration safety policy matrix (including UNKNOWN & override precedence)');
  }

  // 4. Mocked migrations/migrate.js execution & syncSequences gating
  return (async () => {
    const origEnv = { ...process.env };
    const origClient = pg.Client;
    let clientCreated = 0;
    let executedSql = [];

    pg.Client = function MockClient() {
      clientCreated++;
      return {
        connect: async () => {},
        end: async () => {},
        query: async (sql, params) => {
          executedSql.push(sql);
          if (/pg_try_advisory_lock/.test(sql)) {
            return { rows: [{ acquired: true }] };
          }
          if (/pg_advisory_unlock/.test(sql)) {
            return { rows: [{ released: true }] };
          }
          if (/SELECT current_database/.test(sql)) {
            return { rows: [{ current_database: 'neondb', current_user: 'mock', version: 'PostgreSQL 18' }] };
          }
          if (/SELECT COUNT\(\*\)::int AS cnt FROM meta\.schema_migrations/.test(sql)) {
            return { rows: [{ cnt: 66 }] };
          }
          if (/SELECT \* FROM meta\.schema_migrations/.test(sql)) {
            const ver = params && params[0];
            const mig = require('../migrations/migrate').discoverMigrations().find(m => m.version === ver);
            return { rows: [{ version: ver || 'existing', checksum: mig ? mig.rawChecksum : 'unknown' }] };
          }
          return { rows: [] };
        }
      };
    };

    try {
      const migratePath = path.resolve(__dirname, '../migrations/migrate.js');
      delete require.cache[migratePath];
      const migrate = require('../migrations/migrate');

      // 4a. Local startup with AUTO_MIGRATE unset -> skipped before connecting
      process.env.NODE_ENV = 'development';
      delete process.env.AUTO_MIGRATE;
      delete process.env.DB_ENVIRONMENT;
      delete process.env.PROD_DB_HOSTS;
      delete process.env.DEV_DB_HOSTS;
      process.env.DATABASE_URL = 'postgresql://u:p@ep-wild-1.c-4.ap-southeast-1.aws.neon.tech/cwp_customer_db';
      delete process.env.RAILWAY_ENVIRONMENT;
      const r1 = await migrate.runMigration({ source: 'server_startup' });
      assert.strictEqual(r1.skipped, true);
      assert.strictEqual(clientCreated, 0, 'Mock pg.Client must not be created when skipped');

      // 4b. Local CLI against production DB -> hard blocked before connecting
      process.env.DATABASE_URL = 'postgresql://u:p@ep-round-glitter-bias6ik4.c-2.ap-southeast-1.aws.neon.tech/neondb';
      const r2 = await migrate.runMigration({ source: 'cli_migrate' });
      assert.strictEqual(r2.skipped, true);
      assert.strictEqual(r2.mode, 'BLOCKED_PRODUCTION_TARGET');
      assert.strictEqual(clientCreated, 0, 'Mock pg.Client must not be created when blocked');

      // 4b-2. Local CLI and AUTO_MIGRATE=true against UNKNOWN DB -> hard blocked before connecting
      process.env.DATABASE_URL = 'postgresql://u:p@ep-cool-rain-123.c-4.ap-southeast-1.aws.neon.tech/appdb';
      process.env.AUTO_MIGRATE = 'true';
      const rUnknownStartup = await migrate.runMigration({ source: 'server_startup' });
      assert.strictEqual(rUnknownStartup.skipped, true);
      assert.strictEqual(rUnknownStartup.mode, 'BLOCKED_UNKNOWN_DATABASE_TARGET');
      const rUnknownCli = await migrate.runMigration({ source: 'cli_migrate' });
      assert.strictEqual(rUnknownCli.skipped, true);
      assert.strictEqual(rUnknownCli.mode, 'BLOCKED_UNKNOWN_DATABASE_TARGET');
      assert.strictEqual(clientCreated, 0, 'Mock pg.Client must not be created for UNKNOWN DB target');
      delete process.env.AUTO_MIGRATE;

      // 4c. Production CLI with 0 new migrations -> connects, skips setval()
      process.env.DATABASE_URL = 'postgresql://u:p@ep-round-glitter-bias6ik4.c-2.ap-southeast-1.aws.neon.tech/neondb';
      process.env.NODE_ENV = 'production';
      process.env.RAILWAY_ENVIRONMENT = 'production';
      const r3 = await migrate.runMigration({ source: 'cli_migrate' });
      assert.strictEqual(r3.executed, true);
      assert.strictEqual(r3.appliedCount, 0);
      assert.strictEqual(r3.sequencesSynced, false);
      assert.ok(!executedSql.some(s => /setval/i.test(s)), 'setval() must NOT run when 0 migrations applied');
      console.log('PASS: migrate.js gating & syncSequences skipped when 0 new migrations applied');
    } finally {
      pg.Client = origClient;
      process.env = origEnv;
    }
  })();

  // 4. B1.5(a): Explicit host allowlist (PROD_DB_HOSTS) & dev neondb recognition
  {
    const devNeondb = resolveDatabaseConfig('postgresql://u:p@ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech/neondb');
    const devCls = startupSafety.classifyDatabaseTarget(devNeondb, { NODE_ENV: 'development' });
    assert.strictEqual(devCls.classification, 'DEVELOPMENT');
    assert.strictEqual(devCls.isProductionDb, false);

    const customHost = resolveDatabaseConfig('postgresql://u:p@ep-custom-cluster-1.aws.neon.tech/neondb');
    const unknownCls = startupSafety.classifyDatabaseTarget(customHost, { NODE_ENV: 'development' });
    assert.strictEqual(unknownCls.classification, 'UNKNOWN');
    assert.strictEqual(unknownCls.isProductionDb, false);

    const allowlistedCls = startupSafety.classifyDatabaseTarget(customHost, {
      NODE_ENV: 'development',
      PROD_DB_HOSTS: 'ep-custom-cluster-1.aws.neon.tech'
    });
    assert.strictEqual(allowlistedCls.classification, 'PRODUCTION');
    assert.strictEqual(allowlistedCls.isProductionDb, true);
    console.log('PASS: B1.5(a) PROD_DB_HOSTS allowlist & dev neondb classification');
  }

  // 5. Canonical host normalization, strict equality, conflict rejection, and DB_ENVIRONMENT hardening
  {
    assert.strictEqual(
      startupSafety.normalizeCanonicalDbHost('ep-sti-demo-pooler.c-5.ap-southeast-1.aws.neon.tech'),
      'ep-sti-demo.c-5.ap-southeast-1.aws.neon.tech'
    );
    assert.strictEqual(startupSafety.isValidAllowlistHostname('ep-gentle-'), false, 'Partial prefix must be rejected');
    assert.strictEqual(startupSafety.isValidAllowlistHostname('*.neon.tech'), false, 'Wildcard must be rejected');
    assert.strictEqual(startupSafety.isValidAllowlistHostname('neon.tech'), false, 'Bare suffix must be rejected');
    assert.strictEqual(
      startupSafety.isValidAllowlistHostname('ep-sti-demo.c-5.ap-southeast-1.aws.neon.tech'),
      true
    );

    // Pooled DATABASE_URL authorized by exact unpooled PROD_DB_HOSTS (and vice versa)
    const pooledNewProd = resolveDatabaseConfig('postgresql://u:p@ep-sti-demo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb');
    const unpooledAuthorized = startupSafety.evaluateMigrationPolicy({
      env: {
        NODE_ENV: 'production',
        RAILWAY_ENVIRONMENT: 'production',
        PROD_DB_HOSTS: 'ep-sti-demo.c-5.ap-southeast-1.aws.neon.tech'
      },
      dbConfig: pooledNewProd,
      source: 'cli_migrate'
    });
    assert.strictEqual(unpooledAuthorized.allowed, true);
    assert.strictEqual(unpooledAuthorized.mode, 'PRODUCTION_CLI');
    assert.strictEqual(unpooledAuthorized.dbTarget.classification, 'PRODUCTION');

    // Partial hostname in PROD_DB_HOSTS is rejected -> target remains UNKNOWN
    const partialBlocked = startupSafety.evaluateMigrationPolicy({
      env: {
        NODE_ENV: 'production',
        RAILWAY_ENVIRONMENT: 'production',
        PROD_DB_HOSTS: 'ep-sti-'
      },
      dbConfig: pooledNewProd,
      source: 'cli_migrate'
    });
    assert.strictEqual(partialBlocked.allowed, false);
    assert.strictEqual(partialBlocked.mode, 'BLOCKED_UNKNOWN_DATABASE_TARGET');

    // Different Neon endpoint is NOT matched
    const otherEndpoint = resolveDatabaseConfig('postgresql://u:p@ep-other-host-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb');
    const otherBlocked = startupSafety.evaluateMigrationPolicy({
      env: {
        NODE_ENV: 'production',
        RAILWAY_ENVIRONMENT: 'production',
        PROD_DB_HOSTS: 'ep-sti-demo.c-5.ap-southeast-1.aws.neon.tech'
      },
      dbConfig: otherEndpoint,
      source: 'cli_migrate'
    });
    assert.strictEqual(otherBlocked.allowed, false);
    assert.strictEqual(otherBlocked.mode, 'BLOCKED_UNKNOWN_DATABASE_TARGET');

    // DB_ENVIRONMENT=production cannot bypass UNKNOWN host identity
    const dbEnvBypassAttempt = startupSafety.evaluateMigrationPolicy({
      env: {
        NODE_ENV: 'production',
        RAILWAY_ENVIRONMENT: 'production',
        DB_ENVIRONMENT: 'production'
      },
      dbConfig: pooledNewProd,
      source: 'cli_migrate'
    });
    assert.strictEqual(dbEnvBypassAttempt.allowed, false);
    assert.strictEqual(dbEnvBypassAttempt.mode, 'BLOCKED_UNKNOWN_DATABASE_TARGET');

    // Conflicting DB-DEV and PROD_DB_HOSTS identity is hard-blocked
    const devTarget = resolveDatabaseConfig('postgresql://u:p@ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb');
    const conflictPolicy = startupSafety.evaluateMigrationPolicy({
      env: {
        NODE_ENV: 'production',
        RAILWAY_ENVIRONMENT: 'production',
        PROD_DB_HOSTS: 'ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech'
      },
      dbConfig: devTarget,
      source: 'cli_migrate'
    });
    assert.strictEqual(conflictPolicy.allowed, false);
    assert.strictEqual(conflictPolicy.mode, 'BLOCKED_CONFLICTING_DATABASE_IDENTITY');

    // validateStartupConfig rejects malformed allowlist entries
    const badCfg = startupSafety.validateStartupConfig({
      NODE_ENV: 'production',
      ADMIN_PASSWORD: 'secret',
      ALLOWED_ORIGINS: 'https://cwpdetailers.in',
      PROD_DB_HOSTS: 'ep-partial-'
    });
    assert.strictEqual(badCfg.ok, false);
    assert.ok(badCfg.errors.some((e) => /Invalid PROD_DB_HOSTS/i.test(e)));

    // Misleading Production naming tokens (e.g. dbName='prod' or host='ep-unapproved-prod...') must NOT authorize PRODUCTION
    const misleadingHost = resolveDatabaseConfig('postgresql://u:p@ep-unapproved-prod-1.c-5.ap-southeast-1.aws.neon.tech/production');
    const misleadingPolicy = startupSafety.evaluateMigrationPolicy({
      env: {
        NODE_ENV: 'production',
        RAILWAY_ENVIRONMENT: 'production',
        DB_ENVIRONMENT: 'production'
      },
      dbConfig: misleadingHost,
      source: 'cli_migrate'
    });
    assert.strictEqual(misleadingPolicy.allowed, false);
    assert.strictEqual(misleadingPolicy.mode, 'BLOCKED_UNKNOWN_DATABASE_TARGET');
    assert.strictEqual(misleadingPolicy.dbTarget.classification, 'UNKNOWN');

    console.log('PASS: Canonical host normalization, strict equality, conflict, naming-token & DB_ENVIRONMENT hardening');

    // Active Production (ep-still-block-bifdmum1) & Backup endpoints:
    // Preserved on Railway production runtime, hard-blocked in local/dev runtime
    for (const host of [
      'ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech',
      'ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech',
      'ep-quiet-fire-bitwk7kr.c-5.ap-southeast-1.aws.neon.tech',
      'ep-rough-king-bijvp846.c-5.ap-southeast-1.aws.neon.tech'
    ]) {
      const cfg = resolveDatabaseConfig(`postgresql://u:p@${host}/neondb?sslmode=require`);
      const localPolicy = startupSafety.evaluateMigrationPolicy({
        env: { NODE_ENV: 'development', AUTO_MIGRATE: 'true' },
        dbConfig: cfg,
        source: 'cli_migrate'
      });
      assert.strictEqual(localPolicy.allowed, false, `Local CLI must block ${host}`);
      assert.strictEqual(localPolicy.mode, 'BLOCKED_PRODUCTION_TARGET');

      const prodCliPolicy = startupSafety.evaluateMigrationPolicy({
        env: { NODE_ENV: 'production', RAILWAY_ENVIRONMENT: 'production' },
        dbConfig: cfg,
        source: 'cli_migrate'
      });
      assert.strictEqual(prodCliPolicy.allowed, true, `Railway prod CLI must preserve ${host}`);
      assert.strictEqual(prodCliPolicy.mode, 'PRODUCTION_CLI');
    }
    console.log('PASS: Active Production (ep-still-block-bifdmum1) & backup hosts protected locally and preserved on Railway');
  }
}

Promise.resolve(run()).catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
