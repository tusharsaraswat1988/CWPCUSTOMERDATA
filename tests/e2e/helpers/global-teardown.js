/**
 * CWP Admin V2 - Playwright Global Teardown
 * ===========================================
 * Stops the isolated test server after all E2E tests complete.
 */

'use strict';

module.exports = async () => {
  const { serverState } = require('./global-setup');

  if (serverState && serverState.handle) {
    console.log('[GLOBAL-TEARDOWN] Stopping isolated CWP test server...');
    try {
      await serverState.handle.stop();
      console.log('[GLOBAL-TEARDOWN] Test server stopped.');
    } catch (err) {
      console.error('[GLOBAL-TEARDOWN] Error stopping test server:', err.message);
    }
  }
};
