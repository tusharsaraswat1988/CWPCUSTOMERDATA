// @ts-check
const { defineConfig, devices } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

const dbGuard = require('./tests/e2e/helpers/db-guard');

// ============================================================================
// DATABASE ISOLATION ENFORCEMENT
// ============================================================================
// Before any test runs, validate that the test database is isolated from
// production. This will throw immediately if production protection fails.
let testDbConfig;
try {
  testDbConfig = dbGuard.validateTestDatabaseIsolation();
  console.log('[PLAYWRIGHT] Test database isolation validated:', testDbConfig.databaseUrl ? 'configured' : 'not configured');
} catch (err) {
  // Fail closed - do not proceed without isolation
  console.error(err.message);
  process.exit(1);
}

// ============================================================================
// BROWSER CONFIGURATION
// ============================================================================
// Prefer Playwright's bundled Chromium; fall back to system Chrome if available.
let browserChannel = 'chromium';
let executablePath = null;

const systemChromePaths = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];
for (const p of systemChromePaths) {
  if (fs.existsSync(p)) {
    browserChannel = 'chrome';
    executablePath = p;
    break;
  }
}

// ============================================================================
// PLAYWRIGHT CONFIGURATION
// ============================================================================
const TEST_PORT = process.env.TEST_PORT || '5999';
const BASE_URL = `http://localhost:${TEST_PORT}`;

module.exports = defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false, // Tests share a server instance; run serially
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: process.env.CI ? 'list' : 'html',

  // Timeout settings
  timeout: 30000,
  expect: {
    timeout: 10000,
  },

  use: {
    baseURL: BASE_URL,
    headless: !process.env.PLAYWRIGHT_HEADLESS || process.env.PLAYWRIGHT_HEADLESS === 'true',
    viewport: { width: 1280, height: 720 },
    ignoreHTTPSErrors: true,
    // Capture traces and screenshots on failure only
    // Video disabled: ffmpeg binary not available in this environment
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    ...(browserChannel === 'chrome' ? { channel: 'chrome', executablePath } : {}),
  },

  // Global setup and teardown
  globalSetup: './tests/e2e/helpers/global-setup.js',
  globalTeardown: './tests/e2e/helpers/global-teardown.js',

  // Projects
  projects: [
    {
      name: 'chromium',
      use: devices['Desktop Chrome'],
    },
  ],
});
