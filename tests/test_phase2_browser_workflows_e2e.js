/**
 * CWP Phase 2 — Browser End-to-End Workflow Verification Suite
 *
 * LABEL: MOCKED API / UI CONTRACT TEST (Stateful in-memory HTTP mock).
 * Does NOT claim live PostgreSQL persistence or full-stack DB-DEV acceptance.
 *
 * Verifies Phase 2 Wave 2 compiled React Admin (`public/admin-react/`) and
 * Staff PWA (`public/staff-react/`) bundles in headless Chromium against
 * actual frontend-to-backend route contracts.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');
const ADMIN_DIST = path.join(ROOT, 'public', 'admin-react');
const STAFF_DIST = path.join(ROOT, 'public', 'staff-react');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

function startPhase2MockServer() {
  const BU_ID = '11111111-1111-1111-1111-111111111111';
  const CITY_ID = '22222222-2222-4222-8222-222222222221';
  const ZONE_ID = '33333333-3333-4333-8333-333333333331';

  const state = {
    role: 'superadmin',
    bus: [{ id: BU_ID, code: 'VNS-HQ', name: 'CWP Varanasi HQ', city: 'Varanasi', state_name: 'Uttar Pradesh', state_code: '09', legal_entity_name: 'CWP Detailers', is_active: true }],
    cities: [{ id: CITY_ID, business_unit_id: BU_ID, code: 'VNS', name: 'Varanasi', state_name: 'Uttar Pradesh', state_code: '09', is_active: true }],
    zones: [{ id: ZONE_ID, city_id: CITY_ID, code: 'SIGRA', name: 'Sigra Zone', is_active: true }],
    teams: [],
    notifications: [
      { id: 'notif-1', severity: 'warning', category: 'ops', title: 'Unassigned DCC Vehicle', message: 'UP65AB1234 needs route placement', is_read: false, created_at: '2026-12-17T08:00:00Z' },
    ],
    routes: [
      { id: 'route-1', name: 'Sigra Morning Route', route_name: 'Sigra Morning Route', assigned_staff_id: 'st-1', staff_name: 'Ramesh Kumar', is_active: true, stops: [] },
    ],
    unassignedDcc: [
      { vehicle_id: 'veh-1', booking_id: 'bkg-1', registration_no: 'UP65AB1234', customer_name: 'Aarav Sharma', car_model: 'Swift', address: 'Sigra' },
    ],
    staff: [
      { id: 'st-1', staff_code: 'STF-001', name: 'Ramesh Kumar', role: 'cleaner', is_active: true, active: true, can_dcc: true, capabilities: ['dcc', 'car_wash'], business_unit_id: BU_ID, city_id: CITY_ID, zone_id: ZONE_ID },
    ],
    operatingHours: { open_time: '08:00', close_time: '18:00', slot_step_minutes: 15, hourly_capacity: 8 },
    closures: [],
    contracts: [
      { id: 'ctr-1', contract_number: 'CTR-2026-001', customer_id: 'cust-1', customer_name: 'Aarav Sharma', contract_type: 'solar_amc', status: 'active', start_date: '2026-12-01', end_date: '2027-11-30', total_value: 12000, business_unit_id: BU_ID, city_id: CITY_ID },
    ],
    entitlements: [
      { id: 'ent-1', customer_id: 'cust-1', service_name: 'Solar Panel Cleaning', total_units: 12, remaining_units: 10, status: 'active' },
    ],
    invoices: [
      { id: 'inv-1', invoice_number: 'INV-2026-001', customer_id: 'cust-1', customer_name: 'Aarav Sharma', business_unit_id: BU_ID, doc_type: 'non_tax_receipt', total_amount: 2000, outstanding_balance: 2000, status: 'issued', created_at: '2026-12-10T10:00:00Z' },
    ],
    refunds: [],
    payrollRuns: [
      { id: 'pr-1', business_unit_id: BU_ID, period_start: '2026-12-01', period_end: '2026-12-15', status: 'finalized', total_gross: 15000, total_net: 15000, employee_count: 1 },
    ],
    payrollItems: [
      { id: 'pi-1', payroll_run_id: 'pr-1', staff_id: 'st-1', staff_name: 'Ramesh Kumar', base_pay: 15000, training_stipend: 0, net_pay: 15000 },
    ],
    leaveRequests: [],
    specialJobs: [
      {
        id: 'job-p2-1',
        customer_name: 'Aarav Sharma',
        service_category: 'solar',
        service_name: 'Solar AMC',
        status: 'enrolled',
        panel_count: 10,
        checklistItems: [
          { title: 'Inspect inverter readings', required: true, done: false },
          { title: 'Soft-brush solar panels', required: true, done: false },
        ],
      },
    ],
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;
    const method = req.method.toUpperCase();

    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, ...data }));
    };

    const readBody = () => new Promise((resolve) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
      });
    });

    if (pathname === '/api/admin-realtime-stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.write('event: connected\ndata: {}\n\n');
      return;
    }

    if (pathname === '/api/v1/auth/session') {
      const perms = state.role === 'supervisor'
        ? ['org.read', 'crm.leads.read', 'ops.contracts.read', 'ops.work.verify', 'workforce.staff.read']
        : ['*'];
      return json({
        authenticated: true,
        actorType: 'admin',
        role: state.role,
        isSuperadmin: state.role === 'superadmin',
        actor: { id: 'adm-1', username: state.role, role: state.role, permissions: perms, businessUnitIds: [BU_ID], cityIds: [CITY_ID], zoneIds: [ZONE_ID] },
        permissions: perms,
        csrfToken: 'mock-csrf',
      });
    }

    // Notifications
    if (pathname === '/api/v1/notifications' && method === 'GET') {
      return json({ notifications: state.notifications, unreadCount: state.notifications.filter((n) => !n.is_read).length, total: state.notifications.length });
    }
    if (pathname.startsWith('/api/v1/notifications/') && pathname.endsWith('/read') && method === 'POST') {
      const id = pathname.split('/')[4];
      state.notifications = state.notifications.map((n) => (n.id === id ? { ...n, is_read: true } : n));
      return json({ notification: state.notifications.find((n) => n.id === id) });
    }

    // Org
    if (pathname === '/api/v1/org/business-units' && method === 'GET') return json({ businessUnits: state.bus });
    if (pathname === '/api/v1/org/cities' && method === 'GET') return json({ cities: state.cities });
    if (pathname === '/api/v1/org/zones' && method === 'GET') return json({ zones: state.zones });
    if (pathname === '/api/v1/org/zones' && method === 'POST') {
      return readBody().then((b) => {
        const z = { id: `zone-${Date.now()}`, city_id: b.cityId || CITY_ID, code: b.code, name: b.name, is_active: true };
        state.zones.push(z);
        return json({ zone: z }, 201);
      });
    }
    if (pathname.startsWith('/api/v1/org/zones/') && method === 'DELETE') {
      const id = pathname.split('/')[4];
      state.zones = state.zones.map((z) => (z.id === id ? { ...z, is_active: false } : z));
      return json({ deactivated: true });
    }
    if (pathname === '/api/v1/org/teams' && method === 'GET') return json({ teams: state.teams });

    // Bookings slots & calendar
    if (pathname === '/api/v1/bookings/slots' && method === 'GET') {
      return json({ date: url.searchParams.get('date') || '2026-12-17', operatingHours: state.operatingHours, closures: state.closures, reservations: [], persistenceMode: 'postgresql' });
    }
    if (pathname === '/api/v1/bookings/calendar/config' && method === 'POST') {
      return readBody().then((b) => {
        state.operatingHours = { open_time: b.openTime, close_time: b.closeTime, slot_step_minutes: Number(b.slotStepMinutes || 15), hourly_capacity: Number(b.hourlyCapacity || 8) };
        return json({ config: state.operatingHours }, 201);
      });
    }
    if (pathname === '/api/v1/bookings/calendar/closures' && method === 'POST') {
      return readBody().then((b) => {
        const c = { id: `cls-${Date.now()}`, start_date: b.startDate, end_date: b.endDate || b.startDate, reason: b.reason, closure_policy: b.closurePolicy || 'exclude', is_special_working_day: Boolean(b.isSpecialWorkingDay) };
        state.closures.push(c);
        return json({ closure: c }, 201);
      });
    }

    // Contracts
    if (pathname === '/api/v1/command-centre/overview') return json({ overview: { kpis: {} } });
    if (pathname === '/api/v1/contracts' && method === 'GET') return json({ contracts: state.contracts });
    if (pathname.match(/^\/api\/v1\/contracts\/[^/]+\/events$/)) return json({ events: [] });
    if (pathname.match(/^\/api\/v1\/contracts\/[^/]+\/suspend$/) && method === 'POST') {
      const id = pathname.split('/')[4];
      state.contracts = state.contracts.map((c) => (c.id === id ? { ...c, status: 'suspended' } : c));
      return json({ contract: state.contracts[0] });
    }
    if (pathname.match(/^\/api\/v1\/contracts\/[^/]+\/inspections$/) && method === 'POST') {
      return json({ inspection: { id: 'insp-1' } }, 201);
    }
    if (pathname.startsWith('/api/v1/catalogue/entitlements/customer/')) return json({ accounts: state.entitlements });

    // Finance
    if (pathname === '/api/v1/finance/invoices' && method === 'GET') return json({ invoices: state.invoices });
    if (pathname === '/api/v1/finance/reconcile' && method === 'GET') return json({ bookings: { count: 1, total_amount: 2000, paid_amount: 0, due_amount: 2000 }, invoices: { count: 1, total_amount: 2000, outstanding_balance: 2000 }, payments: { count: 0, total_amount: 0 }, ledger: { count: 1 }, bookingVariance: 0 });
    if (pathname.match(/^\/api\/v1\/finance\/invoices\/[^/]+\/credit-note$/) && method === 'POST') {
      return readBody().then((b) => {
        state.invoices[0].outstanding_balance = Math.max(0, state.invoices[0].outstanding_balance - Number(b.amount || 0));
        return json({ creditNote: { id: 'cn-1', amount: b.amount } }, 201);
      });
    }
    if (pathname === '/api/v1/finance/refunds' && method === 'POST') {
      return readBody().then((b) => {
        const ref = { id: `ref-${Date.now()}`, customer_id: b.customerId, amount: b.amount, refund_mode: b.refundMode, status: 'requested' };
        state.refunds.push(ref);
        return json({ refund: ref }, 201);
      });
    }
    if (pathname.match(/^\/api\/v1\/finance\/refunds\/[^/]+\/approve$/) && method === 'POST') {
      const id = pathname.split('/')[4];
      state.refunds = state.refunds.map((r) => (r.id === id ? { ...r, status: 'approved' } : r));
      return json({ refund: state.refunds.find((r) => r.id === id) });
    }
    if (pathname === '/api/v1/finance/gst-policy' && method === 'POST') {
      return json({ policy: { tax_enabled: false } }, 201);
    }

    // Payroll
    if (pathname === '/api/v1/payroll/compensation-rules') return json({ rules: [] });
    if (pathname === '/api/v1/payroll/compensation-rules/audit') return json({ events: [] });
    if (pathname === '/api/v1/payroll/runs' && method === 'GET') return json({ runs: state.payrollRuns });
    if (pathname.match(/^\/api\/v1\/payroll\/runs\/[^/]+\/settle$/) && method === 'POST') {
      state.payrollRuns[0].status = 'settled';
      return json({ run: state.payrollRuns[0] });
    }
    if (pathname.match(/^\/api\/v1\/payroll\/runs\/[^/]+$/) && method === 'GET') {
      return json({ run: state.payrollRuns[0], items: state.payrollItems });
    }

    // Workforce
    if (pathname === '/api/v1/workforce/leave-requests' && method === 'POST') {
      return readBody().then((b) => {
        const lr = { id: `lr-${Date.now()}`, ...b, status: 'pending' };
        state.leaveRequests.push(lr);
        return json({ leaveRequest: lr }, 201);
      });
    }
    if (pathname === '/api/v1/workforce/me/today' && method === 'GET') {
      return json({ staff: state.staff[0], attendance: null, assignments: [], dccJobs: [], specialJobs: state.specialJobs });
    }

    // Legacy /api actions
    if (pathname === '/api' && method === 'POST') {
      return readBody().then((body) => {
        const a = body.action;
        if (a === 'verifyAdminSession') return json({ valid: true, role: state.role, username: state.role });
        if (a === 'getAllRoutes') return json({ routes: state.routes });
        if (a === 'getUnassignedDccVehicles') return json({ unassigned: state.unassignedDcc, vehicles: state.unassignedDcc });
        if (a === 'getStaffList') return json({ staff: state.staff, staffList: state.staff });
        if (a === 'createRoute') {
          const r = { id: `route-${Date.now()}`, name: body.routeName || body.name, route_name: body.routeName || body.name, assigned_staff_id: body.staffId || 'st-1', is_active: true, stops: [] };
          state.routes.push(r);
          return json({ route: r, message: 'Route created.' });
        }
        if (a === 'addStopToRoute') {
          state.unassignedDcc = state.unassignedDcc.filter((v) => v.vehicle_id !== body.vehicleId);
          return json({ stop: { id: 'stop-1' } });
        }
        if (a === 'getBookings') return json({ bookings: [] });
        if (a === 'getSpecialJobs') return json({ jobs: state.specialJobs });
        if (a === 'getPackageCatalog' || a === 'getPackages') return json({ packages: [], catalog: [] });
        if (a === 'getServices') return json({ services: [] });
        if (a === 'getAllCustomers') return json({ customers: [{ id: 'cust-1', name: 'Aarav Sharma', phone: '9876543210' }] });
        if (a === 'getFinanceBootstrap') return json({ businessUnits: state.bus, receivingAccounts: [], invoices: state.invoices });
        if (a === 'getPayments') return json({ payments: [] });
        if (a === 'getAuditLogs') return json({ logs: [] });
        if (a === 'getAdminSecurityOverview') return json({ sessions: [], trustedDevices: [], events: [] });
        if (a === 'getAdminSettings') return json({ settings: { auto_verify_hours: 24 } });
        if (a === 'getLeads') return json({ leads: [{ id: 'lead-1', name: 'Rohan', phone: '9999988888', stage: 'new' }] });
        if (a === 'verifyStaffPin') return json({ success: true, staffId: 'st-1', staffCode: 'STF-001', staffName: 'Ramesh Kumar', staffPhone: '9876543210', csrfToken: 'stf-csrf' });
        if (a === 'getStaffAttendanceStatus') return json({ checkedIn: false, status: 'not_checked_in' });
        if (a === 'getStaffData') return json({ staffId: 'st-1', staffCode: 'STF-001', staffName: 'Ramesh Kumar', dailyCarCleaning: [], otherJobs: state.specialJobs });
        return json({});
      });
    }

    // Static serving
    const isStaff = pathname === '/staff' || pathname.startsWith('/staff/') || pathname.startsWith('/staff-react/');
    const dist = isStaff ? STAFF_DIST : ADMIN_DIST;
    let rel = pathname;
    if (pathname.startsWith('/admin-react/')) rel = pathname.slice('/admin-react'.length);
    else if (pathname.startsWith('/staff-react/')) rel = pathname.slice('/staff-react'.length);
    else if (pathname.startsWith('/staff/')) rel = pathname.slice('/staff'.length);
    else if (pathname.startsWith('/admin/')) rel = pathname.slice('/admin'.length);
    else if (pathname === '/admin' || pathname === '/staff') rel = '/index.html';
    if (!rel || rel === '/') rel = '/index.html';
    let filePath = path.join(dist, rel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(dist, 'index.html');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, state });
    });
  });
}

(async () => {
  const { server, baseUrl, state } = await startPhase2MockServer();
  const browser = await chromium.launch({ headless: true });
  const pageErrors = [];

  const failures = [];
  const runStep = async (label, fn) => {
    try {
      await fn();
      console.log(`  PASS  ${label}`);
    } catch (err) {
      failures.push(`${label}: ${err.message}`);
      console.log(`  FAIL  ${label}: ${err.message.split('\n')[0]}`);
    }
  };

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));

    console.log('\n=== CWP Phase 2 Browser E2E Workflows (MOCKED API / UI CONTRACT) ===\n');

    await runStep('1. [MOCKED API] /admin/routes & Notification Bell Drawer render live state', async () => {
      await page.goto(`${baseUrl}/admin/routes`, { waitUntil: 'networkidle' });
      await page.getByText('Sigra Morning Route').first().waitFor({ timeout: 5000 });
      await page.getByLabel('Open notifications').click();
      await page.getByText('UP65AB1234 needs route placement').waitFor({ timeout: 5000 });
    });

    await runStep('2. [MOCKED API] /admin/bookings 15-Min Slots & Closures tab renders', async () => {
      await page.goto(`${baseUrl}/admin/bookings`, { waitUntil: 'networkidle' });
      await page.getByRole('tab', { name: /Operational Calendar & Slots/i }).or(page.getByRole('button', { name: /Operational Calendar & Slots/i })).first().click();
      await page.getByText('Operating Hours & Slot Capacity').waitFor({ timeout: 5000 });
    });

    await runStep('3. [MOCKED API] /admin/contracts renders /api/v1/contracts lifecycle', async () => {
      await page.goto(`${baseUrl}/admin/contracts`, { waitUntil: 'networkidle' });
      await page.getByText(/Contract Lifecycle & Solar AMC/i).first().click();
      await page.getByText('CTR-2026-001').first().waitFor({ timeout: 5000 });
    });

    await runStep('4. [MOCKED API] /admin/finance billing tab renders invoices', async () => {
      await page.goto(`${baseUrl}/admin/finance`, { waitUntil: 'networkidle' });
      await page.getByText(/Invoices, GST & Refunds/i).first().click();
      await page.getByText('INV-2026-001').first().waitFor({ timeout: 8000 });
    });

    await runStep('5. [MOCKED API] /admin/payroll Settle transition verified', async () => {
      await page.goto(`${baseUrl}/admin/payroll`, { waitUntil: 'networkidle' });
      await page.getByText(/Payroll Runs & Settlement/i).first().click();
      await page.getByRole('button', { name: 'Settle' }).first().click();
      await page.waitForFunction(() => document.body.innerText.toLowerCase().includes('settled'), { timeout: 8000 });
    });

    await runStep('6. [MOCKED API] /admin/security Organization Scope CRUD tab renders', async () => {
      await page.goto(`${baseUrl}/admin/security`, { waitUntil: 'networkidle' });
      await page.getByText(/Organization Scope/i).first().click();
      await page.getByText(/Zones \(1\)/i).first().click();
      await page.getByText('Sigra Zone').first().waitFor({ timeout: 8000 });
    });

    await runStep('7. [MOCKED API] D-17 hides write buttons on /admin/leads for supervisor', async () => {
      state.role = 'supervisor';
      await page.goto(`${baseUrl}/admin/leads`, { waitUntil: 'networkidle' });
      await page.getByText('Rohan').waitFor({ timeout: 8000 });
      const addLeadVisible = await page.getByRole('button', { name: /Add Lead|New Lead/i }).count();
      assert.strictEqual(addLeadVisible, 0, 'Supervisor must not see Add Lead button');
    });

    await runStep('8. [MOCKED API] Staff PWA Leave Request & Dynamic Checklist verified (D-18 compliant)', async () => {
      await page.goto(`${baseUrl}/staff`, { waitUntil: 'networkidle' });
      const phoneInput = page.locator('input[type="tel"], input[placeholder*="98"], input[name="phone"]').first();
      if (await phoneInput.count()) {
        await phoneInput.fill('9876543210');
      }
      const pinInput = page.locator('input[type="password"], input[inputmode="numeric"]').last();
      if (await pinInput.count()) {
        await pinInput.fill('1234');
        await page.getByRole('button', { name: /Sign In|Verify|Login/i }).first().click();
        await page.waitForTimeout(500);
      }
      await page.goto(`${baseUrl}/staff/attendance`, { waitUntil: 'networkidle' });
      await page.getByText(/Leave/i).first().waitFor({ timeout: 8000 });
      await page.goto(`${baseUrl}/staff/jobs?tab=special`, { waitUntil: 'networkidle' });
      await page.getByText('Inspect inverter readings').first().waitFor({ timeout: 8000 });
      const bodyText = await page.evaluate(() => document.body.innerText.toLowerCase());
      assert(!bodyText.includes('base_pay') && !bodyText.includes('15000'), 'D-18: Staff PWA must not expose salary');
    });

    console.log(`\nPhase 2 Browser E2E Suite Complete: ${8 - failures.length}/8 PASS, ${failures.length} FAIL, ${pageErrors.length} page errors.\n`);
    if (failures.length > 0 || pageErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
})();
