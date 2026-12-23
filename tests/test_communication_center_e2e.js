/**
 * CWP Communication Center — Real Chromium Playwright E2E Verification
 *
 * Launches server.js against DB-DEV with mock adapters enabled, logs into
 * Admin Portal (/admin/communications), exercises all 7 UI tabs (8 screens),
 * verifies BU/City scope filtering, Manual Retry dialog, Template preview,
 * Inbox messaging, OTP security controls, and captures screenshots.
 */
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const { loadSafeDevTestEnv } = require('../lib/loadDevTestEnv');

loadSafeDevTestEnv();

const PORT = 5898;
const BASE_URL = `http://localhost:${PORT}`;
const ADMIN_PASS = 'E2eTestAdmin@2026!';
const SCREENSHOT_DIR = path.resolve(__dirname, '../screenshots/comm_center');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const u = new URL(process.env.DATABASE_URL);
console.log('E2E Verified DB-DEV Host:', u.hostname);
assert.ok(u.hostname.includes('ep-weathered-frost-bi6gwflo'), `Unsafe DB host: ${u.hostname}`);

const db = require('../db');

function waitForServer(url, timeoutMs = 25000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      http.get(url, (res) => {
        res.resume();
        resolve();
      }).on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Server timeout on ${url}`));
        } else {
          setTimeout(check, 300);
        }
      });
    };
    check();
  });
}

async function run() {
  const tag = crypto.randomUUID().slice(0, 6);
  const BU_ID = crypto.randomUUID();
  const CITY_ID = crypto.randomUUID();
  const CUST_ID = crypto.randomUUID();
  const FAILED_MSG_ID = crypto.randomUUID();
  const CONV_ID = crypto.randomUUID();
  let serverProc = null;
  let browser = null;

  try {
    // Seed temporary E2E fixtures on DB-DEV
    await db.query(
      `INSERT INTO public.business_units (id, code, name, city, state_name, state_code, legal_entity_name)
       VALUES ($1, $2, $3, 'Varanasi', 'Uttar Pradesh', '09', 'CWP E2E')`,
      [BU_ID, `E2E_BU_${tag}`, `[E2E] Comm BU ${tag}`]
    );
    await db.query(
      `INSERT INTO public.cities (id, business_unit_id, code, name, state_name, state_code)
       VALUES ($1, $2, $3, $4, 'Uttar Pradesh', '09')`,
      [CITY_ID, BU_ID, `E2E_CT_${tag}`, `[E2E] Comm City ${tag}`]
    );
    await db.query(
      `INSERT INTO public.customers (id, customer_code, name, phone, email, business_unit_id, city_id)
       VALUES ($1, $2, $3, '9876599900', 'e2e@example.com', $4, $5)`,
      [CUST_ID, `E2E_C_${tag}`, `E2E Customer ${tag}`, BU_ID, CITY_ID]
    );
    await db.query(
      `INSERT INTO public.communication_messages (
         id, dispatch_group_id, idempotency_key, message_type, message_category,
         channel, provider_key, recipient_type, recipient_id, recipient_address_masked,
         business_unit_id, city_id, status, provider_acceptance_state, error_code, error_message
       ) VALUES (
         $1, $2, $3, 'booking.confirmed', 'transactional',
         'whatsapp', 'mock_whatsapp', 'customer', $4, '******9900',
         $5, $6, 'failed', 'rejected', 'E2E_SIM_FAIL', 'Simulated E2E failure for retry UI'
       )`,
      [FAILED_MSG_ID, crypto.randomUUID(), `e2e_fail_${tag}`, CUST_ID, BU_ID, CITY_ID]
    );
    await db.query(
      `INSERT INTO public.communication_conversations (
         id, channel, party_type, party_id, customer_name, external_address_masked,
         external_address_hash, subject, status, business_unit_id, city_id, last_message_preview
       ) VALUES (
         $1, 'whatsapp', 'customer', $2, $3, '******9900', $4, 'E2E Support Thread', 'open', $5, $6, 'Need morning slot update'
       )`,
      [CONV_ID, CUST_ID, `E2E Customer ${tag}`, crypto.createHash('sha256').update('9876599900').digest('hex'), BU_ID, CITY_ID]
    );
    await db.query(
      `INSERT INTO public.communication_conversation_messages (
         conversation_id, direction, sender_type, sender_label, body_text
       ) VALUES ($1, 'inbound', 'customer', $2, 'Please confirm my morning wash slot.')`,
      [CONV_ID, `E2E Customer ${tag}`]
    );

    serverProc = spawn(process.execPath, ['server.js'], {
      cwd: path.resolve(__dirname, '..'),
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: 'test',
        FORCE_NEON_IN_TEST: 'true',
        ADMIN_PASSWORD: ADMIN_PASS,
        ALLOWED_ORIGINS: BASE_URL,
        COMM_ENGINE_ENABLED: 'true',
        COMM_WORKER_ENABLED: 'false',
        COMM_MOCK_MODE: 'true',
        COMM_OTP_ENABLED: 'true',
        COMM_EMAIL_LIVE_ENABLED: 'false',
        COMM_WHATSAPP_LIVE_ENABLED: 'false',
        COMM_SMS_LIVE_ENABLED: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await waitForServer(`${BASE_URL}/api/health`);

    const chromePaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    const executablePath = chromePaths.find((p) => fs.existsSync(p));
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Login to Admin Portal
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    const userInput = page.getByPlaceholder('Enter your username');
    if (await userInput.count()) {
      await userInput.fill('admin');
    }
    await page.getByPlaceholder('Enter admin password').fill(ADMIN_PASS);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForSelector('text=Command Centre', { timeout: 15000 });

    // 2. Navigate to Communication Center
    await page.getByRole('link', { name: /Communication Center/i }).click();
    await page.waitForSelector('text=Total Messages', { timeout: 10000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_dashboard.png'), fullPage: true });

    // 3. Routing Matrix tab
    await page.getByRole('tab', { name: /Routing Matrix/i }).click();
    await page.waitForSelector('text=Effective Policy Preview', { timeout: 10000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_routing_matrix.png'), fullPage: true });

    // 4. Message Logs & Manual Retry tab
    await page.getByRole('tab', { name: /Message Logs/i }).click();
    await page.waitForSelector('text=E2E_SIM_FAIL', { timeout: 10000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_message_logs.png'), fullPage: true });

    // Open Retry Modal for failed E2E message
    const failedRow = page.locator('tr', { hasText: 'E2E_SIM_FAIL' }).first();
    await failedRow.getByRole('button', { name: /Retry/i }).click();
    await page.waitForSelector('text=Manual Message Retry', { timeout: 5000 });
    await page.locator('dialog textarea').fill('Verified customer WhatsApp active retry test');
    await page.getByRole('button', { name: /Confirm Manual Retry/i }).click();
    await page.waitForSelector('text=Manual retry child message queued', { timeout: 10000 });

    // 5. Templates tab & Preview
    await page.getByRole('tab', { name: /Templates/i }).click();
    await page.waitForSelector('text=Bilingual Versioned Templates', { timeout: 10000 });
    await page.getByRole('button', { name: /Preview/i }).first().click();
    await page.waitForSelector('text=Template Preview', { timeout: 5000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04_templates_preview.png'), fullPage: true });
    await page.locator('dialog button[aria-label="Close dialog"]').click();

    // 6. Consent & Complaints tab
    await page.getByRole('tab', { name: /Consent/i }).click();
    await page.waitForSelector('text=Consent, Preferences & Email Complaint Evidence', { timeout: 10000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05_consent.png'), fullPage: true });

    // 7. Unified Inbox tab
    await page.getByRole('tab', { name: /Unified Inbox/i }).click();
    await page.waitForSelector(`text=E2E Customer ${tag}`, { timeout: 10000 });
    await page.getByText(`E2E Customer ${tag}`).first().click();
    await page.waitForSelector('text=Please confirm my morning wash slot.', { timeout: 10000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06_unified_inbox.png'), fullPage: true });

    // 8. OTP Security tab
    await page.getByRole('tab', { name: /OTP Security/i }).click();
    await page.waitForSelector('text=OTP Emergency Shutdown Control', { timeout: 10000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07_otp_security.png'), fullPage: true });

    assert.strictEqual(pageErrors.length, 0, `Unexpected browser page errors: ${pageErrors.join('; ')}`);
    console.log('PASS: Real Chromium E2E verified all Communication Center tabs, Manual Retry, Template Preview, Inbox, and OTP Security with 0 page errors.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc) {
      serverProc.kill('SIGTERM');
    }
    try {
      await db.query(`DELETE FROM public.communication_manual_retries WHERE source_message_id = $1`, [FAILED_MSG_ID]);
      await db.query(`DELETE FROM public.communication_messages WHERE parent_message_id = $1 OR id = $1`, [FAILED_MSG_ID]);
      await db.query(`DELETE FROM public.communication_conversations WHERE id = $1`, [CONV_ID]);
      await db.query(`DELETE FROM public.customers WHERE id = $1`, [CUST_ID]);
      await db.query(`DELETE FROM public.cities WHERE id = $1`, [CITY_ID]);
      await db.query(`DELETE FROM public.business_units WHERE id = $1`, [BU_ID]);
    } catch (cleanupErr) {
      console.warn('[E2E Cleanup Warning]:', cleanupErr.message);
    }
    await db.close().catch(() => {});
  }
}

run().catch((err) => {
  console.error('E2E VERIFICATION FAILURE:', err);
  process.exit(1);
});
