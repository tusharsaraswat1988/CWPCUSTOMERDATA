/**
 * CWP Phase 8 — React Admin V2 Browser E2E Suite (Mocked API + Vite Preview)
 * Tests LoginGate, AdminShell, D-17 RBAC, Lazy Routes, Customer Validation/CRUD,
 * Coexistence Bridge, and Responsive Mobile Drawer in real Chromium.
 */
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const PORT = 4174;
const BASE_URL = `http://localhost:${PORT}/admin`;
const DIST_DIR = path.resolve(__dirname, '..', 'public', 'admin-react');

function startStaticServer() {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
  };
  const server = http.createServer((req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    if (pathname === '/admin/react' || pathname.startsWith('/admin/react/')) {
      const suffix = pathname.replace(/^\/admin\/react/, '');
      res.writeHead(302, { Location: `/admin${suffix}` });
      return res.end();
    }
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(path.join(DIST_DIR, 'index.html')).pipe(res);
    }
    if (pathname.startsWith('/admin-react/')) {
      const rel = pathname.slice('/admin-react/'.length);
      const file = path.join(DIST_DIR, rel);
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        const ext = path.extname(file);
        res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
        return fs.createReadStream(file).pipe(res);
      }
    }
    res.writeHead(404);
    res.end('Not found');
  });
  return new Promise((resolve) => server.listen(PORT, () => resolve(server)));
}

async function run() {
  console.log('\n=== CWP Phase 8 Browser E2E Suite (Chromium + Mocked API) ===');
  const serverProc = await startStaticServer();
  let browser;
  try {
    const chromePaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    const executablePath = chromePaths.find((p) => fs.existsSync(p));
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    let loggedIn = false;
    let role = 'superadmin';
    let permissions = [];
    const customers = [
      { id: 'c1', name: 'Aarav Sharma', phone: '9876543210', address: 'Baner, Pune', serviceCategory: 'dcc', status: 'active', agreedPrice: 1200, vehicleNo: 'MH12AB1234' },
    ];

    const commandCentreOverview = {
      operationalDate: '2026-12-16',
      timezone: 'Asia/Kolkata',
      generatedAt: '2026-12-16T03:30:00.000Z',
      actor: { role: 'superadmin', isSuperadmin: true },
      scopeApplied: { businessUnitIds: [], cityIds: [], zoneIds: [], routeIds: [] },
      readiness: {
        overallStatus: 'foundation_partial',
        productionReady: false,
        pgConfigured: true,
        totalWidgets: 12,
        availableWidgets: 0,
        partialWidgets: 10,
        unavailableWidgets: 2,
        restrictedWidgets: 0,
        pendingMigrations: ['050', '052', '053', '054', '055', '056'],
      },
      widgets: [
        {
          number: 1,
          key: 'todays_dcc_expected_work',
          title: "Today's DCC Expected Work",
          description: 'Expected daily car cleaning occurrences for today (Asia/Kolkata)',
          canonicalSource: 'dccRecurrenceService / work_occurrences (053/054)',
          actualSource: 'postgresql:public.dcc_daily_jobs',
          visibility: 'visible',
          status: 'partial',
          unavailableReason: 'Counts reflect live dcc_daily_jobs in PostgreSQL.',
          missingDependencies: ['053_phase4_booking_calendar_slots.sql'],
          drillDown: { label: 'Open Daily Cleaning Status', route: '/operations', vanillaTab: 'cleanReports' },
          metrics: { totalJobs: 20, pending: 6, completed: 14, carNotAvailable: 0, missed: 0 },
        },
        {
          number: 8,
          key: 'closures_and_schedule_conflicts',
          title: 'Closures & Schedule Conflicts',
          description: 'Operational closures (exclude vs reschedule) and 15-min slot capacity contention',
          canonicalSource: 'operationalCalendarService + slotCapacityService (053)',
          actualSource: null,
          visibility: 'visible',
          status: 'unavailable',
          unavailableReason: 'Operational closures and slot capacity tables (053) are not yet migrated/wired to PostgreSQL.',
          missingDependencies: ['053_phase4_booking_calendar_slots.sql'],
          drillDown: { label: 'Open Bookings & Calendar', route: '/bookings', vanillaTab: 'serviceAssign' },
          metrics: null,
        },
      ],
    };

    const commandCentreAlerts = {
      operationalDate: '2026-12-16',
      timezone: 'Asia/Kolkata',
      alerts: [
        {
          id: 'alert-pending-payments',
          widgetKey: 'unpaid_and_overdue_invoices',
          severity: 'critical',
          title: '2 manual/staff payment(s) pending verification',
          count: 2,
          amount: 2400,
          actionLabel: 'Verify Payments',
          targetRoute: '/finance',
          source: 'postgresql:public.v_payments_effective',
        },
      ],
      unavailableAlertSources: [
        { widgetKey: 'closures_and_schedule_conflicts', title: 'Closures & Schedule Conflicts' },
      ],
    };

    await page.route('**/api/v1/command-centre/overview*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: commandCentreOverview }),
      });
    });

    await page.route('**/api/v1/command-centre/alerts*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: commandCentreAlerts }),
      });
    });

    await page.route('**/api/v1/auth/session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            actorType: 'admin',
            username: 'admin',
            role,
            isSuperadmin: role === 'superadmin',
            permissions,
            scope: { businessUnitIds: [], cityIds: [], zoneIds: [], teamIds: [], routeIds: [] },
          },
        }),
      });
    });

    await page.route('**/api', async (route) => {
      const postData = route.request().postDataJSON() || {};
      const action = postData.action;
      if (action === 'verifyAdminSession') {
        return route.fulfill({
          status: loggedIn ? 200 : 401,
          contentType: 'application/json',
          body: JSON.stringify(loggedIn ? { success: true, valid: true, csrfToken: 'test-csrf', user: { username: 'admin', role } } : { success: false, valid: false, unauthorized: true }),
        });
      }
      if (action === 'verifyAdminPassword') {
        if (postData.password === 'Secret@123') {
          loggedIn = true;
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, csrfToken: 'test-csrf', user: { username: 'admin', role } }) });
        }
        return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Invalid password' }) });
      }
      if (action === 'getDashboardSummary') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, summary: { completedToday: 14, revenueToday: 9500 } }) });
      }
      if (action === 'getAllCustomers') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, customers }) });
      }
      if (action === 'saveCustomer') {
        const created = { id: `c${customers.length + 1}`, ...postData.customerData };
        customers.push(created);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, customer: created }) });
      }
      if (action === 'getLeads') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, leads: [{ id: 'l1', name: 'Neha Verma', phone: '9988776655', stage: 'new', serviceCategory: 'solar_cleaning' }] }) });
      }
      if (action === 'getServices') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, services: [{ id: 's1', name: 'Foam Wash', service_code: 'FW-01', service_category_id: 'car_washing', base_price: 499, status: 'active' }] }) });
      }
      if (action === 'getAddons') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, addons: [{ id: 'a1', name: 'Interior Vacuum', code: 'ADD-VAC', price: 199, status: 'active' }] }) });
      }
      if (action === 'getPackages' || action === 'getPackageCatalog') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, packages: [{ id: 'p1', name: 'Monthly DCC Gold', category: 'dcc', price: 1200, status: 'active' }] }) });
      }
      if (action === 'getBookings' || action === 'getAllBookings') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            persistenceMode: 'postgresql',
            bookings: [
              {
                id: 'b1',
                customer_id: 'c1',
                customer_name: 'Aarav Sharma',
                customer_phone: '9876543210',
                asset_type: 'vehicle',
                registration_no: 'MH12AB1234',
                package_name: 'Monthly DCC Gold',
                resolved_category: 'dcc',
                frequency: 'daily',
                status: 'active',
                payment_status: 'unpaid',
                total_amount: 1200,
                paid_amount: 0,
                total_count: 30,
                remaining_count: 30,
                start_date: '2026-12-01',
                end_date: '2026-12-20',
                addons: [],
              },
              {
                id: 'b2',
                customer_id: 'c1',
                customer_name: 'Aarav Sharma',
                customer_phone: '9876543210',
                asset_type: 'solar',
                panel_count: 16,
                kw_load: 8,
                package_name: 'Solar Visit 4-Pack',
                resolved_category: 'solar',
                frequency: 'quarterly',
                status: 'active',
                payment_status: 'paid',
                total_amount: 3200,
                paid_amount: 3200,
                total_count: 4,
                remaining_count: 3,
                start_date: '2026-12-01',
                end_date: '2027-11-30',
                addons: [{ id: 'ba1', addon_name: 'Bird Net Check', quantity: 1, unit_price: 250 }],
              },
            ],
          }),
        });
      }
      if (action === 'getSpecialJobs') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            persistenceMode: 'postgresql',
            jobs: [
              {
                id: 'j1',
                booking_id: 'b2',
                customer_id: 'c1',
                customer_name: 'Aarav Sharma',
                service_category: 'solar',
                service_name: 'Solar Panel Cleaning',
                status: 'scheduled',
                scheduled_date: '2026-12-16',
                assigned_staff_id: null,
              },
              {
                id: 'j2',
                customer_id: 'c1',
                customer_name: 'Aarav Sharma',
                service_category: 'car_wash',
                service_name: 'Foam Wash',
                status: 'completed',
                scheduled_date: '2026-12-15',
                assigned_staff_id: 'st1',
                assigned_staff_name: 'Ramesh',
              },
            ],
          }),
        });
      }
      if (action === 'getDailyCleanReports' || action === 'getDccDailyJobs') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            persistenceMode: 'postgresql',
            records: [
              {
                id: 'd1',
                job_date: '2026-12-16',
                registration_no: 'MH12AB1234',
                customer_name: 'Aarav Sharma',
                route_name: 'Baner Route 1',
                staff_name: 'Suresh',
                status: 'completed',
              },
              {
                id: 'd2',
                job_date: '2026-12-16',
                registration_no: 'MH12CD5678',
                customer_name: 'Priya Joshi',
                route_name: 'Baner Route 1',
                staff_name: 'Suresh',
                status: 'car_not_available',
                notes: 'Gate locked',
              },
              {
                id: 'd3',
                job_date: '2026-12-16',
                registration_no: 'MH12EF9999',
                customer_name: 'Vikram Rao',
                route_name: 'Baner Route 1',
                staff_name: 'Suresh',
                status: 'missed',
              },
            ],
          }),
        });
      }
      if (action === 'getUnassignedDccVehicles') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, persistenceMode: 'postgresql', vehicles: [] }) });
      }
      if (action === 'getAllRoutes' || action === 'getRoutes') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, persistenceMode: 'postgresql', routes: [{ id: 'r1', name: 'Baner Route 1', area: 'Baner', staff_name: 'Suresh', staff_code: 'S01', is_active: true }] }) });
      }
      if (action === 'getTempRouteAssignments') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, persistenceMode: 'postgresql', assignments: [] }) });
      }
      if (action === 'getConsumablesWatchlist') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, persistenceMode: 'postgresql', summary: { expiringRenewals: 1 }, items: [{ id: 'b1', customer_name: 'Aarav Sharma', plan_name: 'Monthly DCC Gold', end_date: '2026-12-20', remaining_count: 30, total_count: 30, alertType: 'EXPIRING_RENEWAL' }] }) });
      }
      if (action === 'getDueConsumables') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, persistenceMode: 'postgresql', items: [] }) });
      }
      if (action === 'getStaffList') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, staff: [{ id: 'st1', name: 'Ramesh', staff_code: 'S02', is_active: true, can_dcc: true, can_wash: true, can_solar: true }] }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: [] }) });
    });

    // 1. LoginGate renders & handles invalid/valid login
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=CWP Admin Portal');
    await page.fill('input[type="password"]', 'wrong');
    await page.click('button[type="submit"]');
    await page.waitForSelector('text=Invalid password');

    await page.fill('input[type="password"]', 'Secret@123');
    await page.click('button[type="submit"]');
    await page.waitForSelector('h1:has-text("Command Centre")');
    await page.waitForSelector("text=Today's DCC Expected Work");
    await page.waitForSelector('text=Data Source Not Yet Integrated');
    await page.waitForSelector('text=2 manual/staff payment(s) pending verification');
    console.log('  PASS: 1. LoginGate authentication & Command Centre states verified in browser');

    // 2. Navigate to Customers & test form validation + creation
    await page.click('a:has-text("Customers & Assets")');
    await page.waitForSelector('text=Aarav Sharma');
    await page.click('button:has-text("Add Customer")');
    await page.fill('input[type="tel"]', '123');
    await page.click('button:has-text("Create Customer")');
    await page.waitForSelector('text=Customer name is required.');
    await page.locator('#customer-form input').nth(0).fill('Rohan Kulkarni');
    await page.locator('#customer-form input[type="tel"]').fill('9123456789');
    await page.locator('#customer-form input').nth(2).fill('Kothrud, Pune');
    await page.click('button:has-text("Create Customer")');
    await page.waitForSelector('text=Rohan Kulkarni');
    const closeDrawerBtn = page.locator('button[aria-label="Close drawer"]');
    await closeDrawerBtn.waitFor({ state: 'visible', timeout: 2000 }).catch(() => null);
    if (await closeDrawerBtn.isVisible()) {
      await closeDrawerBtn.click();
    }
    console.log('  PASS: 2. Customers module validation & CRUD verified in browser');

    // 3. Navigate to Leads, Catalogue, Pricing, and Vanilla Bridge
    await page.click('a:has-text("Leads & Pipeline")');
    await page.waitForSelector('text=Neha Verma');

    await page.click('a:has-text("Services & Add-ons")');
    await page.waitForSelector('text=Foam Wash');

    await page.click('a:has-text("Pricing & Packages")');
    await page.waitForSelector('text=Monthly DCC Gold');

    await page.click('a:has-text("Finance & Billing")');
    await page.waitForSelector('text=Manual Payment Modes Only');
    assert.strictEqual(await page.locator('a:has-text("Classic Admin V2")').count(), 0, 'Legacy Classic Admin V2 link must be removed');
    console.log('  PASS: 3. Lazy-loaded Leads, Catalogue, Pricing, Finance & Legacy Link Removal verified');

    // 4. Responsive mobile viewport drawer
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('button[aria-label="Open navigation menu"]');
    await page.waitForSelector('button[aria-label="Close navigation menu"]');
    console.log('  PASS: 4. Responsive mobile navigation drawer verified at 390x844');

    // 5. D-17 non-superadmin role nav visibility & route guard in browser
    await page.setViewportSize({ width: 1280, height: 800 });
    role = 'supervisor';
    permissions = [
      'org.read', 'crm.leads.read', 'ops.contracts.read', 'ops.staff.progress.view',
      'ops.work.verify', 'ops.exceptions.review', 'workforce.leave.approve',
      'workforce.fuel.approve', 'workforce.staff.read', 'workforce.attendance.verify',
      'workforce.operations.assign', 'workforce.operations.substitute',
    ];
    await page.goto(`${BASE_URL}/finance`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Access Restricted');
    const navFinanceCount = await page.locator('nav a:has-text("Finance & Billing")').count();
    const navSecurityCount = await page.locator('nav a:has-text("Security & Settings")').count();
    const navOpsCount = await page.locator('nav a:has-text("Operations & Execution")').count();
    assert.strictEqual(navFinanceCount, 0, 'Supervisor must not see Finance & Billing in nav');
    assert.strictEqual(navSecurityCount, 0, 'Supervisor must not see Security & Settings in nav');
    assert.strictEqual(navOpsCount, 1, 'Supervisor must see Operations & Execution in nav');
    await page.goto(`${BASE_URL}/bookings`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Access Restricted');
    console.log('  PASS: 5. D-17 non-superadmin nav visibility & route guard verified in browser');

    // 6. Stage 10.2 Operational Modules (Bookings, Operations distinct statuses, Contracts, Drill-Downs & Not Integrated 052/053/054)
    role = 'superadmin';
    permissions = [];
    await page.goto(`${BASE_URL}/dashboard`, { waitUntil: 'networkidle' });
    await page.waitForSelector("text=Today's DCC Expected Work");
    await page.click('a:has-text("Open Daily Cleaning Status")');
    await page.waitForSelector('h1:has-text("Operations & Execution")');
    await page.waitForSelector('table >> text=Work Completed');
    await page.waitForSelector('table >> text=Customer Unavailable');
    await page.waitForSelector('table >> text=Company Missed Work');
    await page.click('button:has-text("Exceptions & Overdue")');
    await page.waitForSelector('text=Migration 054 Pending');

    await page.goto(`${BASE_URL}/bookings?tab=slots`, { waitUntil: 'networkidle' });
    await page.waitForSelector('h1:has-text("Bookings & Calendar")');
    await page.waitForSelector('text=Migration 053 Pending');
    await page.click('button:has-text("Bookings List")');
    await page.waitForSelector('text=Monthly DCC Gold');

    await page.goto(`${BASE_URL}/contracts?tab=not_integrated`, { waitUntil: 'networkidle' });
    await page.waitForSelector('h1:has-text("Contracts & Entitlements")');
    await page.waitForSelector('text=Migration 052 Pending');
    await page.waitForSelector('text=Migration 054 Pending');
    await page.click('button:has-text("Contracts & Balances")');
    await page.waitForSelector('text=Solar Visit 4-Pack');

    // Compatibility redirect & explicit 404 check
    await page.goto(`http://localhost:${PORT}/admin/react/customers`, { waitUntil: 'networkidle' });
    assert.ok(page.url().endsWith('/admin/customers'), `Expected /admin/react/customers redirect to /admin/customers, got ${page.url()}`);
    await page.goto(`${BASE_URL}/non-existent-route`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=404 — Admin Page Not Found');
    console.log('  PASS: 6. Bookings, Operations, Contracts, Drill-Downs, /admin/react redirect & 404 verified in browser');

    console.log('\nPhase 8 Browser E2E Suite Summary: 6 passed, 0 failed.\n');
  } finally {
    if (browser) await browser.close();
    try {
      serverProc.close();
    } catch {
      // ignore
    }
  }
}

run().catch((err) => {
  console.error('Phase 8 Browser E2E failed:', err);
  process.exit(1);
});
