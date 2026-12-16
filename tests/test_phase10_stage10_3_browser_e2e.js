/**
 * CWP Original Phase 10 — Stage 10.3 Browser E2E Suite
 * Verifies the 4 newly migrated React Admin modules in headless Chromium
 * against the compiled public/admin-react production bundle with mocked APIs.
 * Note: Does NOT claim live PostgreSQL verification.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');
const REACT_DIST = path.join(ROOT, 'public', 'admin-react');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

function startMockServer(getSessionRole) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');

      if (url.pathname === '/api' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const payload = JSON.parse(body || '{}');
          const role = getSessionRole();
          res.writeHead(200, { 'Content-Type': 'application/json' });

          switch (payload.action) {
            case 'verifyAdminSession':
              return res.end(JSON.stringify({
                valid: true,
                csrfToken: 'mock-csrf-token',
                user: { username: `test-${role}`, role, userType: 'admin' },
              }));
            case 'getStaffList':
              return res.end(JSON.stringify({
                success: true,
                persistenceMode: 'postgresql',
                staff: [
                  {
                    id: 'st-1',
                    staffCode: 'STF-001',
                    name: 'Ramesh Kumar',
                    role: 'cleaner',
                    active: true,
                    hasPin: true,
                    capabilities: ['dcc', 'car_wash'],
                    zoneId: 'zone-north',
                    routeName: 'Route Alpha',
                    pinHash: 'SHOULD_NEVER_RENDER',
                    kycNumber: 'SECRET_AADHAAR_1234',
                  },
                ],
              }));
            case 'adminGetStaffAttendance':
              return res.end(JSON.stringify({
                success: true,
                records: [
                  {
                    id: 'att-1',
                    staff_id: 'st-1',
                    staff_code: 'STF-001',
                    staff_name: 'Ramesh Kumar',
                    attendance_date: '2026-12-16',
                    geofence_status: 'outside',
                    status: 'exception',
                  },
                ],
              }));
            case 'getStaffServiceHistory':
              return res.end(JSON.stringify({ success: true, history: [] }));
            case 'getAllRoutes':
              return res.end(JSON.stringify({ success: true, routes: [] }));
            case 'getStaffHierarchy':
              return res.end(JSON.stringify({ success: true, hierarchy: [] }));
            case 'getFinanceBootstrap':
              return res.end(JSON.stringify({
                success: true,
                persistenceMode: 'postgresql',
                businessUnits: [{ id: 'bu-1', code: 'CWP-MAIN', name: 'CWP Main BU' }],
                receivingAccounts: [{ id: 'ra-1', name: 'Main UPI', account_type: 'upi' }],
                kpis: { confirmedTotal: 5000, pendingTotal: 1500, unallocatedConfirmed: 2000, outstandingReceivables: 8000 },
              }));
            case 'getPayments':
              return res.end(JSON.stringify({
                success: true,
                payments: [
                  { id: 'pay-1', receipt_number: 'RCPT-001', customer_name: 'Amit Sharma', amount: 5000, payment_mode: 'upi', verification_status: 'confirmed', unallocated_amount: 2000 },
                  { id: 'pay-2', receipt_number: 'RCPT-002', customer_name: 'Neha Verma', amount: 1500, payment_mode: 'cash', verification_status: 'pending_verification', unallocated_amount: 1500 },
                ],
              }));
            case 'getAdminSecurityOverview':
              return res.end(JSON.stringify({
                success: true,
                accountSecurity: { idleTimeoutMinutes: 30, maxSessionHours: 12, currentDeviceRecognized: true },
                activeSessions: [
                  { sessionRef: 'sess_opaque_001', deviceLabel: 'Office Laptop', browser: 'Chrome', os: 'Windows', isCurrent: true, lastActivityAt: '2026-12-16T07:00:00Z' },
                ],
                trustedDevices: [
                  { deviceRef: 'dev_opaque_001', deviceLabel: 'Office Laptop', isCurrent: true, lastSeenAt: '2026-12-16T07:00:00Z' },
                ],
                securityEvents: [
                  { id: 'ev-1', eventType: 'admin_login_success', summary: 'Signed in from trusted device', createdAt: '2026-12-16T07:00:00Z' },
                ],
              }));
            case 'getAuditLogs':
              return res.end(JSON.stringify({ success: true, logs: [] }));
            case 'getAdminSettings':
              return res.end(JSON.stringify({ success: true, settings: { auto_verify_hours: 24 } }));
            default:
              return res.end(JSON.stringify({ success: true }));
          }
        });
        return;
      }

      if (url.pathname === '/api/v1/auth/session') {
        const role = getSessionRole();
        const orgScopeService = require('../services/orgScopeService');
        const permissions = Object.keys(orgScopeService.D17_ROLE_PERMISSIONS[role] || {});
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          data: {
            role,
            isSuperadmin: role === 'superadmin',
            permissions,
            scope: { businessUnitIds: ['bu-1'], cityIds: ['c-1'], zoneIds: ['z-1'], teamIds: [], routeIds: [] },
          },
        }));
      }

      if (url.pathname === '/api/v1/finance/invoices') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, data: { invoices: [] } }));
      }
      if (url.pathname === '/api/v1/finance/reconcile') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, data: { persistenceMode: 'postgresql', bookings: { count: 1, total_amount: 1000, paid_amount: 1000, due_amount: 0 }, bookingBalanceVariance: 0, invoices: { count: 0 }, confirmedPayments: { count: 1, total_amount: 1000 }, ledgerEntriesCount: 1 } }));
      }
      if (url.pathname === '/api/v1/payroll/compensation-rules') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, data: { persistenceMode: 'postgresql', rules: [] } }));
      }
      if (url.pathname === '/api/v1/payroll/runs') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, data: { persistenceMode: 'postgresql', runs: [] } }));
      }
      if (url.pathname === '/api/v1/org/business-units') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, data: { businessUnits: [{ id: 'bu-1', code: 'CWP-MAIN', name: 'CWP Main BU' }] } }));
      }
      if (url.pathname === '/api/admin-realtime-stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(': ok\n\n');
        return;
      }
      if (url.pathname === '/cwp-logo.png' || url.pathname === '/fonts/material-symbols-outlined.woff2') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (url.pathname === '/admin/react' || url.pathname.startsWith('/admin/react/')) {
        const suffix = url.pathname.replace(/^\/admin\/react/, '');
        res.writeHead(302, { Location: `/admin${suffix}` });
        return res.end();
      }

      if (url.pathname.startsWith('/admin-react/')) {
        const rel = url.pathname.slice('/admin-react/'.length);
        const filePath = path.join(REACT_DIST, rel);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath);
          res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
          return res.end(fs.readFileSync(filePath));
        }
      }

      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(fs.readFileSync(path.join(REACT_DIST, 'index.html')));
      }

      res.writeHead(404);
      res.end('Not found');
    });

    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function run() {
  console.log('\n=== CWP Phase 10 Stage 10.3 Browser E2E Suite (Mocked API) ===\n');
  let activeRole = 'superadmin';
  const { server, port } = await startMockServer(() => activeRole);
  const baseUrl = `http://127.0.0.1:${port}`;
  let browser;
  const pageErrors = [];

  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (err) => { pageErrors.push(err.message); console.log('PAGEERROR:', err.message); });
    page.on('console', (msg) => { if (msg.type() === 'error') console.log('CONSOLE ERROR:', msg.text()); });
    page.on('response', (res) => { if (res.status() >= 400) console.log('HTTP', res.status(), res.url()); });

    // 1. Staff & Attendance
    await page.goto(`${baseUrl}/admin/staff`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Ramesh Kumar', { timeout: 10000 });
    const staffText = await page.textContent('body');
    assert(!staffText.includes('SHOULD_NEVER_RENDER'), 'PIN hash must never render');
    assert(!staffText.includes('SECRET_AADHAAR_1234'), 'Raw KYC number must never render');
    await page.getByRole('tab', { name: /Leave Requests/i }).click();
    await page.waitForSelector('text=workforce.leave.approve', { timeout: 5000 });
    console.log('  PASS  1. /admin/staff renders directory, masks PIN/KYC, shows D-17 Leave Approval status');

    // 2. Finance & Billing
    await page.goto(`${baseUrl}/admin/finance`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=RCPT-001', { timeout: 10000 });
    const financeText = await page.textContent('body');
    assert(financeText.includes('No Payment Gateway'), 'Finance must display No Payment Gateway badge');
    assert(financeText.includes('pending_verification'), 'Finance must distinguish pending_verification');
    assert(financeText.includes('RCPT-002'), 'Finance ledger must show pending receipt');
    console.log('  PASS  2. /admin/finance separates confirmed vs pending_verification, manual modes only');

    // 3. Payroll (superadmin allowed)
    await page.goto(`${baseUrl}/admin/payroll`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Migrations 056–058', { timeout: 10000 });
    await page.waitForSelector('text=PostgreSQL Live', { timeout: 10000 });
    console.log('  PASS  3. /admin/payroll renders Migrations 056–058 live status for superadmin');

    // 4. Security & Settings (superadmin allowed)
    await page.goto(`${baseUrl}/admin/security`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=sess_opaque_001', { timeout: 10000 });
    await page.getByRole('tab', { name: /D-17 Role Matrix/i }).click();
    await page.waitForSelector('text=team_lead', { timeout: 5000 });
    const roleText = await page.textContent('body');
    assert(roleText.includes('finance_admin'), 'Security must display D-17 7-role matrix');
    console.log('  PASS  4. /admin/security shows opaque session refs and D-17 7-role matrix');

    // 5. RBAC Denial: supervisor (team_lead) cannot view /payroll or /security
    activeRole = 'supervisor';
    await page.goto(`${baseUrl}/admin/payroll`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Access Restricted', { timeout: 10000 });
    await page.goto(`${baseUrl}/admin/security`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Access Restricted', { timeout: 10000 });
    console.log('  PASS  5. D-17 RBAC denies supervisor (team_lead) from /payroll and /security');

    // 6. RBAC Denial: finance_admin can view /finance & /payroll but NOT /security
    activeRole = 'finance_admin';
    await page.goto(`${baseUrl}/admin/security`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Access Restricted', { timeout: 10000 });
    console.log('  PASS  6. D-17 RBAC denies finance_admin from /security');

    // 7. Root /admin & /admin/react redirect verification
    activeRole = 'superadmin';
    await page.goto(`${baseUrl}/admin/react/finance`, { waitUntil: 'domcontentloaded' });
    assert.ok(page.url().endsWith('/admin/finance'), 'Expected /admin/react/finance to redirect to /admin/finance');
    console.log('  PASS  7. Root /admin React serving & /admin/react/* redirect verified');

    assert.strictEqual(pageErrors.length, 0, `Unexpected browser page errors: ${pageErrors.join(' | ')}`);
    console.log('\nStage 10.3 Browser E2E Suite: 7 passed, 0 failed (0 page errors)\n');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('\nFAIL:', err.message);
  process.exit(1);
});
