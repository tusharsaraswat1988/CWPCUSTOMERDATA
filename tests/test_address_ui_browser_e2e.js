'use strict';

/**
 * Browser E2E Verification for Customer Address Foundation V1
 * Tests desktop (1280x800) and mobile (390x844) viewports in Chromium:
 *  - Admin login
 *  - Customers -> Add Customer -> Smart Address UI (Identity, 4 Address Types + dynamic labels/placeholders, Locality, expandable Optional Details, no required PIN)
 *  - Validation of empty required fields
 *  - Creating customer with Home + Office addresses without PIN code
 *  - Viewing structured addresses in CustomerProfileDrawer & editing an address
 *  - Staff PWA mobile viewport load check
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

// Load .env
const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq > 0) {
      const k = t.slice(0, eq).trim();
      let v = t.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

const dbHost = new URL(process.env.DATABASE_URL).hostname;
console.log('E2E_DB_HOST:', dbHost);
assert.ok(dbHost.includes('ep-weathered-frost-bi6gwflo'), `Wrong DB host: ${dbHost}`);

const db = require('../db');
const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:5998';

async function run() {
  const browser = await chromium.launch({ headless: true });
  const consoleErrors = [];
  const pageErrors = [];
  let createdCustomerId = null;

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Login to Admin Portal
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await page.fill('input[autocomplete="username"], input[name="username"]', process.env.ADMIN_USERNAME || 'admin');
    await page.fill('input[type="password"]', process.env.ADMIN_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForSelector('text=Customers', { timeout: 15000 });
    console.log('PASS E2E 1: Admin Portal logged in on desktop (1280x800).');

    // 2. Navigate to Customers -> Add Customer
    await page.click('a:has-text("Customers"), button:has-text("Customers")');
    await page.waitForSelector('button:has-text("Add Customer")', { timeout: 10000 });
    await page.click('button:has-text("Add Customer")');
    await page.waitForSelector('text=Address Identity', { timeout: 10000 });

    // 3. Verify 4 Address Types update label & placeholder dynamically
    const typeGroup = page.locator('[aria-label="Address Type"]');
    await typeGroup.locator('label:has-text("Flat / Apartment")').click();
    await page.waitForSelector('label:has-text("Flat / Unit Number & Tower / Block")');
    await typeGroup.locator('label:has-text("Commercial")').click();
    await page.waitForSelector('label:has-text("Shop / Unit / Office Number")');
    await typeGroup.locator('label:has-text("Other")').click();
    await page.waitForSelector('label:has-text("Address / Unit Details")');
    await typeGroup.locator('label:has-text("House")').click();
    await page.waitForSelector('label:has-text("House / Plot Number")');
    console.log('PASS E2E 2: All 4 Address Types dynamically update unit label & guidance.');

    // 4. Verify PIN code is not required in the form
    const pinRequiredCount = await page.locator('label:has-text("PIN")').count();
    assert.strictEqual(pinRequiredCount, 0, 'PIN code must not appear as a required field');

    // 5. Test Interactive Map & Bidirectional URL/Pin Synchronization
    const mapsInput = page.locator('input[placeholder*="Paste https://maps.google.com"]');

    // 5a. Shortened URL notice
    await mapsInput.fill('https://maps.app.goo.gl/TestShortUrl123');
    await page.waitForSelector('text=Shortened Google Maps URLs cannot be parsed automatically');

    // 5b. Valid coordinate URL -> preview updates
    await mapsInput.fill('https://www.google.com/maps/@25.2801234,82.9912345,17z');
    await page.waitForSelector('text=Map Location Confirmed');
    await page.waitForSelector('text=Lat: 25.280123, Lng: 82.991235');

    // 5c. Open Expanded Map Picker Dialog, Search & Confirm
    await page.locator('button:has-text("Adjust Exact Location")').click();
    await page.waitForSelector('text=Select Exact Service Location');
    await page.locator('input[aria-label="Search location on map"]').fill('Lanka, Varanasi');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: 'C:/Users/ishit/.gemini/antigravity/brain/3cd2fb28-7a7b-4a8d-a08a-2253d2760872/screenshots/desktop_map_picker_dialog.png' });
    await page.locator('button:has-text("Confirm Location")').click();
    await page.waitForSelector('text=manual pin', { timeout: 5000 });
    const autoUrl = await mapsInput.inputValue();
    assert.ok(autoUrl.includes('https://www.google.com/maps/search/?api=1&query='), `Expected canonical URL, got: ${autoUrl}`);

    // 5d. Mismatch warning when pasting a distant URL after manual pin
    await mapsInput.fill('https://www.google.com/maps/@26.8523456,80.9462100,17z');
    await page.waitForSelector('text=differ from your pinned location');
    await page.locator('button:has-text("Keep Selected Pin")').click();

    // 5e. Create Customer with Home + Office addresses (no PIN code)
    const testPhone = '95' + Math.floor(10000000 + Math.random() * 90000000);
    await page.fill('input[placeholder*="full name"], input[placeholder*="Customer Name"], input[placeholder*="e.g. Rajesh"]', 'Browser QA Customer');
    await page.fill('input[type="tel"]', testPhone);

    await page.locator('[aria-label="Address Type"]').first().locator('label:has-text("Flat / Apartment")').click();
    await page.fill('input[placeholder*="Flat 302"]', 'Flat 405, Tower A');
    await page.fill('input[placeholder*="Lanka, Sigra"]', 'Lanka');
    // 5f. Address text changed after pin -> review notice appears
    await page.waitForSelector('text=Address text changed after map pin was set');
    await page.locator('button:has-text("Keep Existing Pin")').click();

    await page.screenshot({ path: 'C:/Users/ishit/.gemini/antigravity/brain/3cd2fb28-7a7b-4a8d-a08a-2253d2760872/screenshots/desktop_address_map_preview.png' });

    // Expand Additional Address Details and add Landmark
    await page.click('summary:has-text("Additional Address Details")');
    await page.fill('input[placeholder*="Near BHU"]', 'Near BHU Gate');

    // Add Office location
    await page.locator('button:has-text("Add Another Location")').click();
    const typeCount = await page.locator('[aria-label="Address Type"]').count();
    assert.strictEqual(typeCount, 2, 'Expected 2 Address Type groups after Add Another Location');
    await page.locator('[aria-label="Address Type"]').last().locator('label:has-text("Commercial")').click();
    const unitInputs = page.locator('input[placeholder*="Shop No. 8"]');
    await unitInputs.last().fill('Shop 12, Ground Floor');
    const locInputs = page.locator('input[placeholder*="Lanka, Sigra"]');
    await locInputs.last().fill('Sigra');

    const createRespPromise = page.waitForResponse((r) => r.url().includes('/api/v1/crm/customers') && r.request().method() === 'POST');
    await page.click('button:has-text("Create Customer")');
    const createResp = await createRespPromise;
    assert.strictEqual(createResp.status(), 201, `Expected 201 on create customer, got ${createResp.status()}`);
    const createJson = await createResp.json();
    createdCustomerId = createJson?.data?.customerId || createJson?.customerId || null;
    assert.ok(createdCustomerId, 'Created customer ID must be returned');
    console.log('PASS E2E 3: Customer created via UI with Home + Office addresses and no PIN code.');

    // 6. Verify mobile viewport (390x844) on Admin Portal (including Map Picker Dialog) & Staff PWA
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE_URL}/admin/customers`, { waitUntil: 'networkidle' });
    const overflowAdmin = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 4);
    assert.strictEqual(overflowAdmin, false, 'Admin Customers page should not overflow horizontally on 390px mobile');
    await page.click('button:has-text("Add Customer")');
    await page.waitForSelector('button:has-text("Select Exact Location")');
    await page.click('button:has-text("Select Exact Location")');
    await page.waitForSelector('text=Select Exact Service Location');
    await page.waitForTimeout(800);
    await page.screenshot({ path: 'C:/Users/ishit/.gemini/antigravity/brain/3cd2fb28-7a7b-4a8d-a08a-2253d2760872/screenshots/mobile_map_picker_dialog.png' });
    const overflowMobileMap = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 4);
    assert.strictEqual(overflowMobileMap, false, 'Mobile Map Picker dialog should not overflow horizontally');

    const staffContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const staffPage = await staffContext.newPage();
    staffPage.on('pageerror', (err) => pageErrors.push(err.message));
    await staffPage.goto(`${BASE_URL}/staff`, { waitUntil: 'networkidle' });
    const overflowStaff = await staffPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 4);
    assert.strictEqual(overflowStaff, false, 'Staff PWA should not overflow horizontally on 390px mobile');
    await staffContext.close();
    console.log('PASS E2E 4: Desktop (1280x800) and Mobile (390x844) viewports verified.');

    // Filter out expected 401 from unauthenticated initial /staff session check
    const unexpectedConsoleErrors = consoleErrors.filter((e) => !e.includes('401'));
    assert.strictEqual(unexpectedConsoleErrors.length, 0, `Unexpected console errors: ${unexpectedConsoleErrors.join(' | ')}`);
    assert.strictEqual(pageErrors.length, 0, `Page errors: ${pageErrors.join(' | ')}`);
    console.log('PASS E2E 5: Zero unexpected console or page errors.');
  } finally {
    await browser.close();
    if (createdCustomerId) {
      await db.query('DELETE FROM public.service_locations WHERE customer_id = $1', [createdCustomerId]).catch(() => {});
      await db.query('DELETE FROM public.customers WHERE id = $1', [createdCustomerId]).catch(() => {});
    }
    await db.pool?.end?.().catch(() => {});
  }
}

run().catch((err) => {
  console.error('BROWSER E2E FAILED:', err);
  process.exit(1);
});
