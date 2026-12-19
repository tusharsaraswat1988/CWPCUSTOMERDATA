/**
 * Unified Date & Time System — Browser UI & Visual Verification Suite
 * Serves the actual built production bundles (public/admin-react & public/staff-react)
 * with mocked /api/* responses (zero database connection) in Headless Chromium.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SCREENSHOT_DIR = path.join(__dirname, 'e2e', 'screenshots', 'unified-date-time');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function startStaticTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let filePath = null;

      if (urlPath === '/admin' || urlPath.startsWith('/admin/')) {
        filePath = path.join(PUBLIC_DIR, 'admin-react', 'index.html');
      } else if (urlPath === '/staff' || urlPath.startsWith('/staff/')) {
        filePath = path.join(PUBLIC_DIR, 'staff-react', 'index.html');
      } else {
        const candidate = path.join(PUBLIC_DIR, urlPath.replace(/^\/+/, ''));
        if (candidate.startsWith(PUBLIC_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          filePath = candidate;
        }
      }

      if (!filePath || !fs.existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function setupApiMocks(page) {
  await page.route(/\/api(\/|$|\?)/, async (route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (url.includes('/api/v1/auth/session')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            authenticated: true,
            role: 'superadmin',
            isSuperadmin: true,
            permissions: ['*'],
            scope: null,
          },
        }),
      });
    }

    if (url.includes('/api/admin-realtime-stream') || url.includes('/api/staff-ping-stream')) {
      return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': ok\n\n' });
    }

    if (method === 'POST' && url.endsWith('/api')) {
      let body = {};
      try {
        body = JSON.parse(route.request().postData() || '{}');
      } catch (_) {}
      const action = body.action;

      if (action === 'verifyAdminSession') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            valid: true,
            csrfToken: 'test-csrf-token',
            user: { id: 'adm-1', username: 'admin', role: 'superadmin' },
          }),
        });
      }

      if (action === 'getStaffAttendanceStatus') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            todayDate: '2026-12-19',
            record: { checkin_at: '2026-12-19T02:45:12.000Z', checkout_at: null },
          }),
        });
      }

      if (action === 'getStaffData') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            staffId: 'stf-1',
            staffName: 'Ramesh Kumar',
            staffPhone: '9876543210',
            workType: 'field',
            designationName: 'Senior Detailer',
            isDccEligible: true,
            serviceCapabilities: ['car_wash', 'solar', 'detailing'],
            weeklyOff: 'Sunday',
            todayDate: '2026-12-19',
            attendance: { checkin_at: '2026-12-19T02:45:12.000Z', checkout_at: null },
            dccJobs: [
              {
                id: 'dcc-1',
                customerName: 'Aarav Sharma',
                vehicle: 'UP65 AB 1234',
                status: 'assigned',
                scheduledDate: '2026-12-19',
              },
            ],
            specialJobs: [],
          }),
        });
      }

      if (action === 'getStaffServiceHistory') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            history: [
              {
                id: 'h-1',
                customerName: 'Priya Verma',
                registrationNo: 'UP65 CD 5678',
                serviceName: 'Daily Car Clean',
                serviceCategory: 'car_wash',
                serviceDate: '2026-12-18',
                completedAt: '2026-12-18T04:15:30.000Z',
                status: 'completed',
              },
            ],
          }),
        });
      }

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          bookings: [],
          jobs: [],
          staff: [],
          records: [],
          payments: [],
          customers: [],
          routes: [],
        }),
      });
    }

    if (url.includes('/api/v1/staff/me/attendance')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            todayDate: '2026-12-19',
            record: { checkin_at: '2026-12-19T02:45:12.000Z', checkout_at: null },
          },
        }),
      });
    }

    if (url.includes('/api/v1/staff/me/today')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            profile: { zoneId: 'VNS-01' },
            attendance: { checkin_at: '2026-12-19T02:45:12.000Z' },
          },
        }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          items: [],
          rows: [],
          runs: [],
          alerts: [],
          zones: [],
          businessUnits: [],
          summary: {},
          persistenceMode: 'postgresql',
        },
      }),
    });
  });
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const { server, baseUrl } = await startStaticTestServer();
  let browser = null;

  try {
    console.log('=== Unified Date & Time Browser Verification on', baseUrl, '===');
    browser = await chromium.launch({ headless: true });

    // ------------------------------------------------------------------
    // 1. Admin V2 Desktop (1280x800)
    // ------------------------------------------------------------------
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await adminCtx.newPage();
    await setupApiMocks(page);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`${baseUrl}/admin`, { waitUntil: 'networkidle' });

    // Verify Dashboard DatePicker
    try {
      await page.waitForSelector('button[aria-label="Operational Date (IST)"]', { timeout: 5000 });
    } catch (e) {
      console.error('DEBUG URL:', page.url());
      console.error('DEBUG BODY:', await page.locator('body').innerText().catch(() => ''));
      throw e;
    }
    const dashTriggerText = (await page.locator('button[aria-label="Operational Date (IST)"]').innerText()).replace(/\s+/g, ' ').trim();
    console.log('✅ Admin Dashboard DatePicker text:', dashTriggerText);
    assert.ok(!dashTriggerText.includes('Invalid Date'), 'Dashboard DatePicker must not show Invalid Date');

    // Open Dashboard DatePicker, verify no clipping, navigate month, click Today
    await page.locator('button[aria-label="Operational Date (IST)"]').click();
    await page.waitForSelector('div[role="dialog"][aria-label="Choose date"]', { state: 'visible' });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'admin-dashboard-datepicker.png') });
    await page.locator('div[role="dialog"][aria-label="Choose date"] button[aria-label="Previous month"]').click();
    await page.locator('div[role="dialog"][aria-label="Choose date"] button:has-text("Today")').click();
    await page.waitForSelector('div[role="dialog"][aria-label="Choose date"]', { state: 'hidden' });
    console.log('✅ Admin Dashboard DatePicker open, month nav, Today selection & close verified');

    // Navigate to Bookings, Operations, Staff, Finance, Payroll
    for (const [label, slug] of [
      ['Bookings', '/admin/bookings'],
      ['Operations', '/admin/operations'],
      ['Staff', '/admin/staff'],
      ['Finance', '/admin/finance'],
      ['Payroll', '/admin/payroll'],
    ]) {
      await page.goto(`${baseUrl}${slug}`, { waitUntil: 'networkidle' });
      const bodyText = await page.locator('body').innerText();
      assert.ok(!bodyText.includes('Invalid Date'), `${label} must not contain Invalid Date`);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `admin-${label.toLowerCase()}-desktop.png`) });
      console.log(`✅ Admin ${label} desktop verified (zero Invalid Date)`);
    }

    // Verify DateRangePicker on Operations
    await page.goto(`${baseUrl}/admin/operations`, { waitUntil: 'networkidle' });
    const rangeBtn = page.locator('button[aria-haspopup="dialog"]').first();
    await rangeBtn.click();
    await page.waitForSelector('div[role="dialog"][aria-label="Choose date range"]', { state: 'visible' });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'admin-operations-daterangepicker.png') });
    await page.locator('div[role="dialog"][aria-label="Choose date range"] button:has-text("Last 7 days")').click();
    await page.waitForSelector('div[role="dialog"][aria-label="Choose date range"]', { state: 'hidden' });
    console.log('✅ Admin Operations DateRangePicker preset ("Last 7 days") verified');

    // ------------------------------------------------------------------
    // 2. Admin V2 Mobile (390x844)
    // ------------------------------------------------------------------
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/admin/operations`, { waitUntil: 'networkidle' });
    const adminMobOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(adminMobOverflow, false, 'Admin Operations mobile should not horizontally overflow');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'admin-operations-mobile.png') });
    console.log('✅ Admin Mobile (390x844) layout verified without horizontal overflow');

    // ------------------------------------------------------------------
    // 3. Staff PWA Mobile (390x844)
    // ------------------------------------------------------------------
    const staffCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const staffPage = await staffCtx.newPage();
    await setupApiMocks(staffPage);
    staffPage.on('pageerror', (err) => pageErrors.push(err.message));

    for (const [label, slug] of [
      ['Today', '/staff/today'],
      ['Jobs', '/staff/jobs'],
      ['Attendance', '/staff/attendance'],
      ['Profile', '/staff/profile'],
    ]) {
      await staffPage.goto(`${baseUrl}${slug}`, { waitUntil: 'networkidle' });
      const staffBody = await staffPage.locator('body').innerText();
      assert.ok(!staffBody.includes('Invalid Date'), `Staff ${label} must not contain Invalid Date`);
      const staffOverflow = await staffPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      assert.equal(staffOverflow, false, `Staff ${label} mobile should not horizontally overflow`);
      await staffPage.screenshot({ path: path.join(SCREENSHOT_DIR, `staff-${label.toLowerCase()}-mobile.png`) });
      console.log(`✅ Staff ${label} Mobile (390x844) verified`);
    }

    assert.equal(pageErrors.length, 0, `Unexpected browser page errors: ${pageErrors.join('; ')}`);
    console.log('\n🎉 ALL UNIFIED DATE & TIME BROWSER VERIFICATION CHECKS PASSED!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
}

run().catch((err) => {
  console.error('❌ Browser verification failed:', err);
  process.exit(1);
});
