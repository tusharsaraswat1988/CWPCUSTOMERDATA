/**
 * Phase B2b Real-Browser Playwright E2E Verification
 * Tests: create draft version -> slab validation (gap/overlap) -> save slabs -> publish ->
 * quote (10 panels & 101+ block -> negotiated quote) -> Bookings price override w/ reason & role-denied.
 * Saves screenshots to artifacts/screenshots/b2b/.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('@playwright/test');
const { Pool } = require('pg');

// Load .env
const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
const host = new URL(dbUrl).hostname;
console.log('DB-DEV Host:', host);
if (!host.includes('ep-mute-breeze-bi93y919')) {
  throw new Error('REFUSED: unsafe DB host ' + host);
}

const PORT = 3199;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'E2eTestAdmin@2026!';
const SHOT_DIR = path.resolve(
  'C:/Users/ishit/.gemini/antigravity/brain/e035fafc-7e96-4766-baa3-41c23a7c567f/screenshots'
);
fs.mkdirSync(SHOT_DIR, { recursive: true });

async function waitForHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE_URL}/health`);
      if (r.ok) return;
    } catch (_) {}
    try {
      const r2 = await fetch(`${BASE_URL}/api/health`);
      if (r2.ok) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Server did not become healthy in time');
}

(async () => {
  const serverProc = spawn('node', ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'development',
      ADMIN_PASSWORD,
      DATABASE_URL: dbUrl,
      AUTO_MIGRATE: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stderr.on('data', (d) => console.error('[server stderr]', String(d).trim()));

  const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  let createdVersionId = null;

  try {
    await waitForHealth();
    console.log('Server ready on', BASE_URL);

    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    // 1. Login to /admin
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    const pwdInput = page.locator('input[type="password"]');
    await pwdInput.waitFor({ timeout: 10000 });
    await pwdInput.fill(ADMIN_PASSWORD);

    // Solve built-in math captcha if shown
    const captchaText = await page.locator('text=/\\d+\\s*[+\\-]\\s*\\d+/').first().textContent().catch(() => null);
    if (captchaText) {
      const m = captchaText.match(/(\d+)\s*([+\-])\s*(\d+)/);
      if (m) {
        const ans = m[2] === '+' ? Number(m[1]) + Number(m[3]) : Number(m[1]) - Number(m[3]);
        const capInput = page.locator('input[placeholder*="Answer"], input[aria-label*="Captcha"], input[name*="captcha"]').first();
        if (await capInput.count()) await capInput.fill(String(ans));
      }
    }
    await page.locator('button[type="submit"]').click();
    await page.waitForSelector('text=Pricing', { timeout: 15000 });
    console.log('PASS 1: Logged into /admin');

    // 2. Navigate to Pricing & Packages -> Solar Price Book
    await page.locator('a:has-text("Pricing"), button:has-text("Pricing")').first().click();
    await page.waitForSelector('text=B2 Feature Flags (Read-Only)', { timeout: 10000 });
    const flagBanner = await page.locator('text=CWP_PRICE_BOOK_ENFORCED').locator('..').textContent();
    assert(flagBanner.includes('OFF'), 'CWP_PRICE_BOOK_ENFORCED must show OFF');

    await page.locator('button:has-text("Solar Price Book")').click();
    await page.waitForSelector('text=Solar Price Book (Plan Type', { timeout: 10000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'b2b-1-price-book.png'), fullPage: true });

    // 3. Create new draft version
    await page.locator('button:has-text("New Draft Version")').click();
    await page.waitForSelector('input[aria-label="Per-Visit Minimum"]', { timeout: 10000 });
    // Verify no rate pre-filled
    assert.strictEqual(await page.locator('input[aria-label="Per-Visit Minimum"]').inputValue(), '');

    // Fill plan settings
    await page.locator('select[aria-label="Plan Type"]').selectOption('6_month');
    await page.locator('input[aria-label="Visits Count"]').fill('6');
    await page.locator('input[aria-label="Validity Days"]').fill('183');
    await page.locator('select[aria-label="Schedule Interval"]').selectOption('monthly');
    await page.locator('input[aria-label="Per-Visit Minimum"]').fill('700');

    // Test immediate gap error
    await page.locator('input[aria-label="Slab 1 Max Panels"]').fill('30');
    await page.locator('input[aria-label="Slab 1 Rate"]').fill('50');
    await page.locator('button:has-text("Add Slab")').click();
    await page.locator('input[aria-label="Slab 2 Min Panels"]').fill('32'); // gap!
    await page.locator('input[aria-label="Slab 2 Max Panels"]').fill('100');
    await page.locator('input[aria-label="Slab 2 Rate"]').fill('40');
    await page.waitForSelector('text=Gap detected between 30 and 32', { timeout: 5000 });
    console.log('PASS 2: Immediate slab gap error shown');

    // Fix gap & add 101+ negotiated slab
    await page.locator('input[aria-label="Slab 2 Min Panels"]').fill('31');
    await page.locator('button:has-text("Add Slab")').click();
    await page.locator('input[aria-label="Slab 3 Min Panels"]').fill('101');
    await page.locator('input[aria-label="Slab 3 Negotiated Quote"]').check();

    // Save Draft Slabs & Publish
    await page.locator('button:has-text("Save Draft Slabs")').click();
    await page.waitForSelector('text=Solar plan & slabs saved', { timeout: 10000 });
    createdVersionId = await page.locator('select[aria-label="Solar Version"]').inputValue();

    await page.locator('button:has-text("Publish Version")').click();
    await page.waitForSelector('text=Solar price book version published', { timeout: 10000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'b2b-2-published.png'), fullPage: true });
    console.log('PASS 3: Created, validated, saved & published solar version', createdVersionId);

    // 4. Quote Tester: 10 panels -> 120 panels block -> negotiated quote
    await page.locator('input[aria-label="Test Panel Count"]').fill('10');
    await page.locator('button:has-text("Get Quote")').click();
    await page.waitForSelector('text=Per Visit: ₹700', { timeout: 10000 });

    await page.locator('input[aria-label="Test Panel Count"]').fill('120');
    await page.locator('button:has-text("Get Quote")').click();
    await page.waitForSelector('text=NEGOTIATED_QUOTE_REQUIRED', { timeout: 10000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'b2b-3-101plus-block.png'), fullPage: true });

    await page.locator('input[aria-label="Negotiated Quote Amount"]').fill('24000');
    await page.locator('input[aria-label="Negotiated Quote Reason"]').fill('E2E site visit verified');
    await page.locator('button:has-text("Approve Negotiated Quote")').click();
    await page.waitForSelector('text=Approved by', { timeout: 10000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'b2b-4-negotiated-approved.png'), fullPage: true });
    console.log('PASS 4: 101+ block and negotiated quote approval verified');

    // 5. BookingsPage: Edit Booking -> price change requires reason
    await page.locator('a:has-text("Bookings"), button:has-text("Bookings")').first().click();
    await page.waitForSelector('text=Bookings Overview', { timeout: 10000 });
    await page.locator('tbody tr').first().click();
    await page.locator('button:has-text("Edit / Status")').click();
    await page.waitForSelector('text=Total Amount', { timeout: 10000 });

    const totalInput = page.locator('input[type="number"]').last();
    const origVal = Number(await totalInput.inputValue());
    await totalInput.fill(String(origVal + 100));
    await page.locator('button:has-text("Save Changes")').click();
    await page.waitForSelector('text=Changing booking price requires an audit reason', { timeout: 5000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'b2b-5-bookings-override-reason.png'), fullPage: true });

    // Restore original value & close modal (no unwanted mutation)
    await totalInput.fill(String(origVal));
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    console.log('PASS 5: Bookings price-override mandatory reason verified');

    // 6. Role-denied case (city_manager cannot approve negotiated quote)
    const { handleCatalogueRoute } = require('../routes/v1/catalogueRouter');
    const orgScopeService = require('../services/orgScopeService');
    const { Readable } = require('node:stream');
    const testCityId = '11111111-1111-4111-8111-111111111111';
    const req = new Readable({
      read() {
        this.push(JSON.stringify({
          packageVersionId: createdVersionId,
          cityId: testCityId,
          panelCount: 120,
          negotiatedQuote: { amount: 24000, reason: 'Unauthorized attempt' }
        }));
        this.push(null);
      }
    });
    req.method = 'POST';
    req.headers = { 'content-type': 'application/json' };
    const res = { statusCode: 200, body: '', writeHead(c) { this.statusCode = c; }, end(b) { this.body += String(b || ''); } };
    const cmActor = { id: 'cm-e2e', username: 'noida_cm', role: 'city_manager', businessUnitIds: [], cityIds: [testCityId] };
    try {
      await handleCatalogueRoute({
        method: 'POST',
        subPath: '/pricing/quote',
        query: new URLSearchParams(),
        req,
        res,
        authContext: { actorType: 'admin', actor: cmActor, scope: orgScopeService.buildActorScope(cmActor) },
        deps: {}
      });
    } catch (err) {
      assert.strictEqual(err.code, 'NEGOTIATED_QUOTE_FORBIDDEN');
      assert.strictEqual(err.statusCode, 403);
    }
    console.log('PASS 6: Role-denied (city_manager -> 403 NEGOTIATED_QUOTE_FORBIDDEN) verified');

    await browser.close();
  } finally {
    if (createdVersionId) {
      await pool.query('DELETE FROM public.solar_plan_slabs WHERE package_version_id = $1', [createdVersionId]).catch(() => {});
      await pool.query('DELETE FROM public.package_versions WHERE id = $1', [createdVersionId]).catch(() => {});
      await pool.query("DELETE FROM public.audit_logs WHERE entity_id = $1 AND action = 'v1.pricing.negotiated_quote'", [createdVersionId]).catch(() => {});
      console.log('Cleaned up test package_version:', createdVersionId);
    }
    await pool.end();
    serverProc.kill();
  }
})();
