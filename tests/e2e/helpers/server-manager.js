/**
 * CWP Admin V2 - Test Server Manager
 * ==================================
 * Starts and stops the CWP server in isolated test mode.
 *
 * Safety:
 * - NODE_ENV=test (skips .env loading, prevents Neon auto-connection)
 * - DATA_FILE points to a temp file (never touches local_data.json)
 * - ADMIN_PASSWORD set explicitly from environment
 * - TEST_PORT configurable (default 5999)
 */

'use strict';

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const SERVER_SCRIPT = path.join(__dirname, '..', '..', '..', 'server.js');
const DEFAULT_PORT = 5999;

// Test customer fixtures seeded into local DATA_FILE (never production data)
const TEST_CUSTOMERS = [
  {
    id: 'e2e_cust_001',
    customer_code: 'E2E_CUST_001',
    name: 'E2E Test Customer One',
    name_hi: 'ई२ई टेस्ट ग्राहक एक',
    phone: '9999900001',
    altPhone: '',
    email: 'e2e.test.one@example.com',
    address: 'E2E Test Address 1, Test Colony',
    address_hi: 'ई२ई टेस्ट पता 1',
    serviceCategory: 'Daily Car Cleaning',
    interestedService: 'Daily Car Cleaning',
    activePackageName: 'DCC ONLY',
    packageName: 'DCC ONLY',
    packageType: 'DCC ONLY',
    status: 'active',
    notes: 'E2E test customer - do not delete manually',
    vehicles: [],
    isLead: false,
    tag: '',
    deleted_at: null,
    is_active: true,
  },
  {
    id: 'e2e_cust_002',
    customer_code: 'E2E_CUST_002',
    name: 'E2E Test Customer Two',
    name_hi: 'ई२ई टेस्ट ग्राहक दो',
    phone: '9999900002',
    altPhone: '',
    email: 'e2e.test.two@example.com',
    address: 'E2E Test Address 2, Test Colony',
    address_hi: 'ई२ई टेस्ट पता 2',
    serviceCategory: 'Car Washing',
    interestedService: 'Car Washing',
    activePackageName: 'Daily Clean',
    packageName: 'Daily Clean',
    packageType: 'Daily Clean',
    status: 'active',
    notes: 'E2E test customer - do not delete manually',
    vehicles: [],
    isLead: false,
    tag: '',
    deleted_at: null,
    is_active: true,
  },
  {
    id: 'e2e_cust_003',
    customer_code: 'E2E_CUST_003',
    name: 'E2E Test Customer Inactive',
    name_hi: 'ई२ई टेस्ट ग्राहक निष्क्रिय',
    phone: '9999900003',
    altPhone: '',
    email: 'e2e.test.inactive@example.com',
    address: 'E2E Test Address 3, Test Colony',
    address_hi: 'ई२ई टेस्ट पता 3',
    serviceCategory: 'Solar Panel Cleaning',
    interestedService: 'Solar Panel Cleaning',
    activePackageName: 'No Active Plan',
    packageName: 'No Active Plan',
    packageType: 'No Active Plan',
    status: 'inactive',
    notes: 'E2E inactive test customer',
    vehicles: [],
    isLead: false,
    tag: '',
    deleted_at: null,
    is_active: false,
  },
];

/**
 * Creates a temporary data file for isolated test data.
 * Seeds test customers so customer search/edit tests have data to work with.
 * @returns {string} path to temp data file
 */
function createTempDataFile() {
  const tempFile = path.join(os.tmpdir(), `cwp-test-data-${process.pid}-${Date.now()}.json`);
  const initialData = {
    adminUsers: [],
    adminSessions: {},
    customers: TEST_CUSTOMERS,
  };
  fs.writeFileSync(tempFile, JSON.stringify(initialData, null, 2));
  return tempFile;
}

/**
 * Starts the CWP server in isolated test mode.
 * @param {Object} options
 * @param {number} [options.port=5999]
 * @param {string} [options.adminPassword]
 * @param {string} [options.dataFile] - optional custom data file path
 * @returns {Object} { port, dataFile, stop: Function, process: ChildProcess }
 */
function startTestServer(options = {}) {
  const port = options.port || DEFAULT_PORT;
  const adminPassword = options.adminPassword;

  if (!adminPassword) {
    throw new Error('[SERVER-MANAGER] ADMIN_PASSWORD is required for test server.');
  }

  const dataFile = options.dataFile || createTempDataFile();

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(port),
    ADMIN_PASSWORD: adminPassword,
    DATA_FILE: dataFile,
    // Explicitly disable Neon in test mode unless forced
    FORCE_NEON_IN_TEST: 'false',
    // Disable external integrations
    DISABLE_LIVE_SHEETS: 'true',
    CLOUDINARY_CLOUD_NAME: '',
    CLOUDINARY_API_KEY: '',
    CLOUDINARY_API_SECRET: '',
    GOOGLE_MAPS_API_KEY: '',
  };

  // Remove production DATABASE_URL from test environment to prevent accidental use.
  delete env.DATABASE_URL;
  delete env.DATABASE_URL_UNPOOLED;

  const serverProcess = spawn('node', [SERVER_SCRIPT], {
    env,
    cwd: path.join(__dirname, '..', '..'),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdoutBuffer = '';
  let stderrBuffer = '';

  serverProcess.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString();
  });

  serverProcess.stderr.on('data', (chunk) => {
    stderrBuffer += chunk.toString();
  });

  serverProcess.on('error', (err) => {
    throw new Error(`[SERVER-MANAGER] Failed to start test server: ${err.message}`);
  });

  return {
    port,
    dataFile,
    process: serverProcess,
    getStdout: () => stdoutBuffer,
    getStderr: () => stderrBuffer,
    /**
     * Stops the test server and cleans up the temp data file.
     */
    stop: () => {
      return new Promise((resolve) => {
        if (serverProcess && !serverProcess.killed) {
          serverProcess.kill('SIGTERM');
        }
        try {
          if (dataFile && fs.existsSync(dataFile)) {
            fs.unlinkSync(dataFile);
          }
        } catch (_) {}
        resolve();
      });
    },
  };
}

module.exports = {
  startTestServer,
  createTempDataFile,
  DEFAULT_PORT,
};
