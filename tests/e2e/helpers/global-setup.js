/**
 * CWP Admin V2 - Playwright Global Setup
 * ========================================
 * Starts the isolated test server before all E2E tests run.
 *
 * Safety:
 * - NODE_ENV=test (skips .env loading)
 * - DATA_FILE points to a temp file
 * - ADMIN_PASSWORD set explicitly
 * - Production DATABASE_URL removed from environment
 */

'use strict';

const { startTestServer } = require('./server-manager');

const TEST_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'E2eTestAdmin@2026!';
const TEST_PORT = process.env.TEST_PORT || '5999';

const serverState = { handle: null };

module.exports = async () => {
  console.log('[GLOBAL-SETUP] Starting isolated CWP test server...');

  // Validate database isolation before starting
  const dbGuard = require('./db-guard');
  try {
    dbGuard.validateTestDatabaseIsolation();
    console.log('[GLOBAL-SETUP] Database isolation validated.');
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  // Start the test server in local mode (no Neon connection)
  serverState.handle = startTestServer({
    port: parseInt(TEST_PORT, 10),
    adminPassword: TEST_ADMIN_PASSWORD,
  });

  // Wait for the server to be ready
  const baseURL = `http://localhost:${TEST_PORT}`;
  const maxWait = 30000;
  const pollInterval = 500;
  let waited = 0;

  while (waited < maxWait) {
    try {
      const res = await fetch(`${baseURL}/admin`, { method: 'GET' });
      if (res.status === 200 || res.status === 401) {
        console.log(`[GLOBAL-SETUP] Test server ready at ${baseURL}`);
        return;
      }
    } catch (_) {
      // Server not ready yet
    }
    await new Promise((r) => setTimeout(r, pollInterval));
    waited += pollInterval;
  }

  console.error(`[GLOBAL-SETUP] Test server did not become ready at ${baseURL} within ${maxWait}ms`);
  console.error('[GLOBAL-SETUP] stdout:', serverState.handle.getStdout ? serverState.handle.getStdout() : 'N/A');
  console.error('[GLOBAL-SETUP] stderr:', serverState.handle.getStderr ? serverState.handle.getStderr() : 'N/A');
  process.exit(1);
};

module.exports.serverState = serverState;
