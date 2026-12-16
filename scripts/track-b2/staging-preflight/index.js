/**
 * Track B2B-1A — Read-Only Staging Preflight Harness Entrypoint
 * Fails closed unless all required staging env vars and independent branch identity pass.
 * Never connects to production DATABASE_URL and never executes DDL/DML/migrations.
 */
'use strict';

const { Client } = require('pg');
const { validatePreflightEnv, redactSecrets } = require('./envValidator');
const { verifyNeonBranchIdentity } = require('./branchIdentityVerifier');
const { verifyDatabaseIdentity } = require('./dbIdentityVerifier');
const { runInReadOnlyTransaction } = require('./readOnlyGuard');
const { inspectMigrationHistory } = require('./migrationHistoryInspector');
const { inspectDormant052Tables } = require('./dormant052Inspector');
const { inspectAdapterCompatibility } = require('./adapterCompatibilityInspector');
const { generatePreflightReport } = require('./reportGenerator');

async function runStagingPreflight({
  env = process.env,
  clientFactory = (connectionString) => new Client({ connectionString, ssl: { rejectUnauthorized: false } }),
  fetchImpl = globalThis.fetch,
} = {}) {
  const config = validatePreflightEnv(env);
  const branchIdentity = await verifyNeonBranchIdentity(config, { fetchImpl });

  const client = clientFactory(config.stagingDatabaseUrl);
  await client.connect();
  try {
    return await runInReadOnlyTransaction(client, { timeoutMs: config.statementTimeoutMs }, async (guard) => {
      const dbIdentity = await verifyDatabaseIdentity(guard);
      const migrationHistory = await inspectMigrationHistory(guard);
      const dormant052 = await inspectDormant052Tables(guard);
      const adapterCompatibility = await inspectAdapterCompatibility(guard);

      const reportJson = generatePreflightReport({
        timestampIst: new Date().toISOString(),
        branchIdentity,
        dbIdentity,
        migrationHistory,
        dormant052,
        adapterCompatibility,
        secretsToRedact: [config.stagingDatabaseUrl, config.neonApiKey],
      });

      return { ok: true, reportJson };
    });
  } finally {
    try {
      await client.end();
    } catch {
      // ignore close errors
    }
  }
}

if (require.main === module) {
  runStagingPreflight()
    .then(({ reportJson }) => {
      console.log(reportJson);
    })
    .catch((err) => {
      console.error(redactSecrets(err.message || String(err), [process.env.CWP_STAGING_DATABASE_URL, process.env.NEON_API_KEY]));
      process.exit(1);
    });
}

module.exports = {
  runStagingPreflight,
};
