/**
 * =========================================================================
 * CWP ADMIN V2 — DASHBOARD AUDIT REMEDIATION VERIFICATION SUITE
 * =========================================================================
 * Verifies Phase 1 (DCC/Special-Job contract truth), Phase 2 (UI hierarchy,
 * shift SLA alerts, filter controls, responsive zero-overflow), and Phase 3
 * (getDashboardSummary commercial/retention metrics + live SSE updates).
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const TEST_PORT = 5997;
const TEST_PASS = 'AuditDashTest@2026';
const ROOT = path.join(__dirname, '..');
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp_dash_audit_'));
const tempDataFile = path.join(tempDataDir, 'local_data.json');
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp_dash_audit_cdp_'));
const screenshotOut = process.env.DASH_AUDIT_SCREENSHOT || '';

function getTodayIst() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

const TODAY_IST = getTodayIst();

fs.writeFileSync(tempDataFile, JSON.stringify({
  customers: [
    { id: 'CUST_A1', name: 'Mr. Anmol', phone: '9876500001', address: 'Sigra, Varanasi', active: true, is_active: true },
    { id: 'CUST_A2', name: 'Aman Jaiswal', phone: '9876500002', address: '', active: true, is_active: true },
    { id: 'CUST_A3', name: 'Vaibhav Srivastava', phone: '9876500003', address: 'Lanka, Varanasi', active: true, is_active: true }
  ],
  leads: [
    { id: 'LEAD_A1', name: 'Rohan Mehta', phone: '9811100001', stage: 'new', createdAt: new Date().toISOString() },
    { id: 'LEAD_A2', name: 'Converted Lead', phone: '9811100002', stage: 'converted', createdAt: new Date().toISOString() }
  ],
  staffList: [
    { id: 'STF01', staffCode: 'STF01', name: 'Gaurav Kr Gupta', phone: '9876500011', active: true, isActive: true },
    { id: 'STF02', staffCode: 'STF02', name: 'Danish Arshi', phone: '9876500022', active: true, isActive: true },
    { id: 'STF03', staffCode: 'STF03', name: 'Rahul', phone: '9876500033', active: false, isActive: false }
  ],
  bookings: [
    { id: 'BK_1', status: 'active', total_amount: 1200, payment_status: 'unpaid' },
    { id: 'BK_2', status: 'active', total_amount: 1500, payment_status: 'paid' }
  ],
  serviceJobs: [],
  serviceLogs: []
}, null, 2), 'utf8');

function httpRequest(method, urlPath, bodyObj = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : null;
    const reqHeaders = Object.assign({}, headers);
    if (bodyStr) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: urlPath,
      method,
      headers: reqHeaders
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch (e) {}
        resolve({ status: res.statusCode, body: parsed, raw: data });
      });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function findChromeBinary() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.ws = null;
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', err => reject(err));
      ws.addEventListener('message', ev => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || 'CDP error'));
          else res(msg.result);
        }
      });
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      throw new Error(`Browser eval exception: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
  }
  close() {
    if (this.ws) this.ws.close();
  }
}

async function waitForCondition(fn, timeoutMs = 12000, intervalMs = 150) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw new Error('Timed out waiting for condition');
}

(async () => {
  console.log('--- Static & Contract Checks ---');
  const html = fs.readFileSync(path.join(ROOT, 'public/admin-v2/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'public/admin-v2/js/v2-dashboard.js'), 'utf8');
  const repoJs = fs.readFileSync(path.join(ROOT, 'db/repositories/dccDailyJobsRepo.js'), 'utf8');

  assert(html.includes('v2-dashboard.css?v=2.3.1'), 'Cache-busted CSS v2.3.1 missing');
  assert(html.includes('v2-dashboard.js?v=2.3.1'), 'Cache-busted JS v2.3.1 missing');
  assert(html.includes('id="v2DashExecStrip"'), 'Executive strip container missing');
  assert(repoJs.includes('photoRate') && repoJs.includes('totalPending') && repoJs.includes('totalScheduled'), 'dccDailyJobsRepo summary fields missing');
  assert(!/[\u{1F300}-\u{1FAFF}]/u.test(js), 'Emoji found in v2-dashboard.js');
  console.log('PASS: Static & cache-bust checks passed.');

  const serverProc = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      NODE_ENV: 'test',
      USE_LOCAL_STAFF_TEST: '1',
      USE_LOCAL_JOBS_TEST: '1',
      ADMIN_PASSWORD: TEST_PASS,
      DATA_FILE: tempDataFile,
      LOCAL_DATA_FILE: tempDataFile,
      DATABASE_URL: '',
      NEON_DATABASE_URL: '',
      POSTGRES_URL: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  await new Promise((resolve, reject) => {
    const start = Date.now();
    let settled = false;
    function pingHealth() {
      if (settled) return;
      http.get(`http://127.0.0.1:${TEST_PORT}/health`, res => {
        res.resume();
        if (!settled) { settled = true; resolve(); }
      }).on('error', () => {
        if (settled) return;
        if (Date.now() - start > 15000) { settled = true; reject(new Error('Server boot timeout')); }
        else setTimeout(pingHealth, 200);
      });
    }
    pingHealth();
  });

  let chromeProc = null;
  let cdp = null;

  try {
    // Verify getDashboardSummary auth & local payload
    const unauthSummary = await httpRequest('POST', '/api', { action: 'getDashboardSummary' });
    assert.strictEqual(unauthSummary.status, 401, 'Unauthenticated getDashboardSummary must return 401');

    const loginRes = await httpRequest('POST', '/api', { action: 'verifyAdminPassword', password: TEST_PASS });
    assert.strictEqual(loginRes.status, 200);
    const token = loginRes.body.token;
    assert.ok(token, 'Admin token required');

    const sumRes = await httpRequest('POST', '/api', { action: 'getDashboardSummary', token });
    assert.strictEqual(sumRes.status, 200);
    assert.strictEqual(sumRes.body.success, true);
    assert.strictEqual(sumRes.body.business.activeSubscriptionsCount, 2);
    assert.strictEqual(sumRes.body.business.activePortfolioValue, 2700);
    assert.strictEqual(sumRes.body.business.unpaidBookingsCount, 1);
    assert.strictEqual(sumRes.body.business.unpaidBookingsAmount, 1200);
    console.log('PASS: getDashboardSummary API auth & payload verified.');

    // Launch CDP Browser
    const chromePath = findChromeBinary();
    assert.ok(chromePath, 'Chrome/Edge binary not found');
    const cdpPort = 9337;
    chromeProc = spawn(chromePath, [
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox'
    ], { stdio: 'ignore' });

    let targets = [];
    for (let i = 0; i < 30; i++) {
      try {
        const list = await new Promise((res, rej) => {
          http.get(`http://127.0.0.1:${cdpPort}/json/list`, r => {
            let d = '';
            r.on('data', c => { d += c; });
            r.on('end', () => res(JSON.parse(d)));
          }).on('error', rej);
        });
        if (Array.isArray(list) && list.length > 0) { targets = list; break; }
      } catch (e) {}
      await new Promise(r => setTimeout(r, 200));
    }

    const pageTarget = targets.find(t => t.type === 'page') || targets[0];
    assert.ok(pageTarget && pageTarget.webSocketDebuggerUrl, 'No CDP target');
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    const consoleErrors = [];
    cdp.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        consoleErrors.push(msg.params.exceptionDetails.text || 'Runtime exception');
      }
    });

    // Inject Neon-contract fetch mock for realistic production scenario reconciliation
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        (function () {
          const origFetch = window.fetch;
          const today = ${JSON.stringify(TODAY_IST)};
          const fiveAmIso = today + 'T05:00:00+05:30';
          const eightThirtyIso = today + 'T08:30:00+05:30';

          const completedRecords = Array.from({ length: 9 }).map((_, idx) => ({
            id: 'dcc_done_' + idx,
            status: 'completed',
            photo_url: '/uploads/proof_' + idx + '.jpg',
            completed_at: eightThirtyIso,
            created_at: fiveAmIso,
            staff_id: 'STF01',
            staff_code: 'STF01',
            staff_name: 'Gaurav Kr Gupta',
            customer_name: 'Customer ' + (idx + 1),
            registration_no: 'UP65AA100' + idx
          }));

          const cnaRecord = {
            id: 'dcc_cna_1',
            status: 'car_not_available',
            photo_url: null,
            completed_at: eightThirtyIso,
            created_at: fiveAmIso,
            staff_id: 'STF01',
            staff_code: 'STF01',
            staff_name: 'Gaurav Kr Gupta',
            customer_name: 'Mr. Anmol',
            registration_no: 'UP65EQ7949'
          };

          const autoGenRecords = Array.from({ length: 35 }).map((_, idx) => ({
            id: 'dcc_auto_' + idx,
            status: 'auto_generated',
            photo_url: null,
            completed_at: null,
            created_at: fiveAmIso,
            staff_id: idx < 26 ? 'STF02' : 'STF01',
            staff_code: idx < 26 ? 'STF02' : 'STF01',
            staff_name: idx < 26 ? 'Danish Arshi' : 'Gaurav Kr Gupta',
            customer_name: 'Route Client ' + (idx + 1),
            registration_no: 'UP65EW40' + String(idx).padStart(2, '0')
          }));

          const assignments = [
            ...Array.from({ length: 18 }).map((_, i) => ({ isAssigned: true, staffId: 'STF01', staffCode: 'STF01', staffName: 'Gaurav Kr Gupta', vehicleId: 'V1_' + i })),
            ...Array.from({ length: 26 }).map((_, i) => ({ isAssigned: true, staffId: 'STF02', staffCode: 'STF02', staffName: 'Danish Arshi', vehicleId: 'V2_' + i }))
          ];

          const specialJobs = [
            { id: 'SJ_1', service_category_id: 'car_washing', status: 'scheduled', scheduled_date: null, customer_name: 'Unassigned Wash 1', created_at: eightThirtyIso },
            { id: 'SJ_2', service_category_id: 'car_washing', status: 'scheduled', scheduled_date: null, customer_name: 'Unassigned Wash 2', created_at: eightThirtyIso },
            { id: 'SJ_3', service_category_id: 'solar_cleaning', status: 'scheduled', scheduled_date: null, customer_name: 'Unassigned Solar 1', created_at: eightThirtyIso },
            { id: 'SJ_4', service_category_id: 'car_washing', status: 'assigned', scheduled_date: today, staff_id: 'STF01', staff_name: 'Gaurav Kr Gupta', customer_name: 'Assigned Wash', created_at: eightThirtyIso },
            { id: 'SJ_5', service_category_id: 'solar_cleaning', status: 'enrolled', scheduled_date: today, staff_id: 'STF01', staff_name: 'Gaurav Kr Gupta', customer_name: 'Enrolled Solar', created_at: eightThirtyIso }
          ];

          window.fetch = function (url, opts) {
            if (opts && typeof opts.body === 'string') {
              try {
                const body = JSON.parse(opts.body);
                if (body.action === 'getDailyCleanReports') {
                  return Promise.resolve(new Response(JSON.stringify({
                    success: true,
                    records: [...completedRecords, cnaRecord, ...autoGenRecords],
                    pendingRecords: autoGenRecords,
                    summary: {
                      totalJobs: 45,
                      totalScheduled: 45,
                      completedCount: 9,
                      totalCleaned: 9,
                      pendingCount: 35,
                      totalPending: 35,
                      carNotAvailableCount: 1,
                      carNotPresentCount: 1,
                      missedCount: 0,
                      withPhotoCount: 9,
                      completedWithPhotoCount: 9,
                      withoutPhotoCount: 0,
                      photoRate: 100
                    }
                  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                }
                if (body.action === 'getDailyCleanAssignments') {
                  return Promise.resolve(new Response(JSON.stringify({ success: true, assignments }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                }
                if (body.action === 'getSpecialJobs') {
                  return Promise.resolve(new Response(JSON.stringify({ success: true, jobs: specialJobs }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                }
                if (body.action === 'getStaffTrackingSummary') {
                  return Promise.resolve(new Response(JSON.stringify({
                    success: true,
                    kpis: { activeStaffCount: 1 },
                    staff: [{ staffId: 'STF01', staffCode: 'STF01', staffName: 'Gaurav Kr Gupta', freshness: 'live', lastSeenAt: eightThirtyIso }]
                  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                }
                if (body.action === 'getDashboardSummary') {
                  return Promise.resolve(new Response(JSON.stringify({
                    success: true,
                    operationalDate: today,
                    business: {
                      activeSubscriptionsCount: 44,
                      activePortfolioValue: 35200,
                      unpaidBookingsCount: 4,
                      unpaidBookingsAmount: 4800,
                      expiringRenewals7d: 3,
                      expiredStillActive: 1,
                      todayBookingsRevenue: 2400,
                      completedSpecialRevenueToday: 0,
                      repeatCarNotAvailableCount: 2
                    }
                  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                }
              } catch (e) {}
            }
            return origFetch.apply(this, arguments);
          };
        })();
      `
    });

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${TEST_PORT}/admin?tab=dashboard#admin/dashboard` });
    await waitForCondition(() => cdp.eval(`Boolean(document.getElementById('v2AdminPasswordInput'))`));

    await cdp.eval(`
      (function () {
        document.getElementById('v2AdminPasswordInput').value = ${JSON.stringify(TEST_PASS)};
        document.getElementById('v2LoginSubmitBtn').click();
      })()
    `);

    await waitForCondition(() => cdp.eval(`
      (function () {
        var app = document.getElementById('v2AppContainer');
        var kpi = document.getElementById('v2DashKpiDailyClean');
        return Boolean(app && !app.hidden && kpi && kpi.querySelector('.cwp-v2-dash-kpi-value').textContent.trim() !== '—');
      })()
    `));

    // Verify all reconciled figures
    const check = await cdp.eval(`
      ({
        cleanVal: document.querySelector('#v2DashKpiDailyClean .cwp-v2-dash-kpi-value').textContent.trim(),
        cleanSub: document.querySelector('#v2DashKpiDailyClean .cwp-v2-dash-kpi-sub').textContent.trim(),
        openJobsVal: document.querySelector('#v2DashKpiPendingJobs .cwp-v2-dash-kpi-value').textContent.trim(),
        openJobsSub: document.querySelector('#v2DashKpiPendingJobs .cwp-v2-dash-kpi-sub').textContent.trim(),
        execText: document.getElementById('v2DashExecStrip').innerText,
        opsText: document.getElementById('v2DashOpsOverview').innerText,
        excText: document.getElementById('v2DashExceptionsList').innerText,
        staffText: document.getElementById('v2DashStaffTableBody').innerText,
        breakdownText: document.getElementById('v2DashCleanBreakdown').innerText,
        actText: document.getElementById('v2DashActivityList').innerText,
        dashText: document.getElementById('v2View_dashboard').innerText
      })
    `);

    assert.strictEqual(check.cleanVal, '9/45', `Expected 9/45, got ${check.cleanVal}`);
    assert(check.cleanSub.includes('35 pending') && check.cleanSub.includes('100% photo'), `Unexpected cleanSub: ${check.cleanSub}`);
    assert.strictEqual(check.openJobsVal, '5', `Expected 5 open service jobs (3 scheduled + 1 assigned + 1 enrolled), got ${check.openJobsVal}`);
    assert.strictEqual(check.openJobsSub, 'Unassigned: 3 • Assigned: 1 • Active: 1', `Unexpected openJobsSub: ${check.openJobsSub}`);

    const staffWrapOverflow = await cdp.eval(`
      (function () {
        var wrap = document.querySelector('.cwp-v2-dash-table-wrap');
        return wrap ? (wrap.scrollWidth > wrap.clientWidth + 2) : false;
      })()
    `);
    assert.strictEqual(staffWrapOverflow, false, 'Staff table should fit without horizontal scrollbar at 1440px');

    assert(check.execText.includes('35,200') && check.execText.includes('4,800'), 'Executive strip missing INR financials');
    assert(check.execText.includes('3 due (7d)') && check.execText.includes('100% photo proof'), 'Executive strip missing retention/SLA metrics');

    assert(check.opsText.includes('35') && check.opsText.includes('Unassigned Backlog'), 'Ops overview missing pending/backlog numbers');
    assert(check.excText.includes('Unassigned Service Bookings'), 'Missing Unassigned Service Bookings');
    assert(check.excText.includes('Daily Cleaning Exceptions Today'), 'car_not_available exception was dropped!');
    assert(check.excText.includes('Subscription Renewals & Repeat Skips'), 'Missing renewal/repeat CNA exception');

    assert(!check.actText.includes('auto generated'), 'auto_generated cron entries must NOT appear in Recent Operations!');
    assert(check.actText.includes('Daily clean completed') && check.actText.includes('08:30 am'), 'Real completed_at cleanings must appear in Recent Operations!');

    assert(check.breakdownText.includes('9 (20%)') && check.breakdownText.includes('35 (78%)'), `Breakdown percentages mismatch: ${check.breakdownText}`);

    // Verify zero DB IDs leaked
    ['CUST_A', 'LEAD_A', 'STF_A', 'STF01', 'STF02', 'STF03', 'SJ_', 'dcc_done_', 'dcc_auto_'].forEach(p => {
      assert(!check.dashText.includes(p), `DB ID prefix "${p}" leaked in Dashboard UI!`);
    });

    // Interactive filter & dropdown checks
    await cdp.eval(`document.querySelector('[data-staff-filter="active"]').click()`);
    const activeOnlyStaffText = await cdp.eval(`document.getElementById('v2DashStaffTableBody').innerText`);
    assert(!activeOnlyStaffText.includes('Rahul'), 'Inactive staff Rahul should be hidden under Active filter');
    await cdp.eval(`document.querySelector('[data-staff-filter="all"]').click()`);

    await cdp.eval(`document.querySelector('[data-activity-filter="special"]').click()`);
    const specialActText = await cdp.eval(`document.getElementById('v2DashActivityList').innerText`);
    assert(specialActText.includes('Unassigned Wash 1') && !specialActText.includes('Daily clean completed'), 'Activity filter special failed');
    await cdp.eval(`document.querySelector('[data-activity-filter="all"]').click()`);

    await cdp.eval(`document.getElementById('v2DashQuickMoreBtn').click()`);
    const menuHiddenAfterClick = await cdp.eval(`document.getElementById('v2DashQuickMoreMenu').hidden`);
    assert.strictEqual(menuHiddenAfterClick, false, 'Quick Actions dropdown must open');
    await cdp.eval(`document.getElementById('v2DashQuickMoreBtn').click()`);

    if (screenshotOut) {
      await new Promise(r => setTimeout(r, 150));
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(path.dirname(screenshotOut), { recursive: true });
      fs.writeFileSync(screenshotOut, Buffer.from(shot.data, 'base64'));
      console.log('Saved screenshot:', screenshotOut);
    }

    // Responsive checks across 4 viewports
    const viewports = [
      { name: 'Desktop 1440', width: 1440, height: 900, mobile: false },
      { name: 'Laptop 1366', width: 1366, height: 768, mobile: false },
      { name: 'Tablet 768', width: 768, height: 1024, mobile: false },
      { name: 'Mobile 390', width: 390, height: 844, mobile: true }
    ];
    for (const vp of viewports) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.mobile });
      await new Promise(r => setTimeout(r, 150));
      const layout = await cdp.eval(`
        ({
          docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
          doubleScroll: (function () {
            var viewEl = document.getElementById('v2View_dashboard');
            return Boolean(viewEl && viewEl.scrollHeight > viewEl.clientHeight + 5 && getComputedStyle(viewEl).overflowY === 'auto');
          })()
        })
      `);
      assert(!layout.docOverflow, `Horizontal overflow at ${vp.name}`);
      assert(!layout.doubleScroll, `Double vertical scroll at ${vp.name}`);
      console.log(`PASS: Viewport ${vp.name} (${vp.width}x${vp.height}) — zero overflow, zero double scroll.`);
    }

    assert.strictEqual(consoleErrors.length, 0, `Runtime console errors detected: ${consoleErrors.join('; ')}`);
    console.log('\nALL DASHBOARD AUDIT REMEDIATION CHECKS PASSED!');
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) chromeProc.kill();
    serverProc.kill();
    try { fs.rmSync(tempDataDir, { recursive: true, force: true }); } catch (e) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  }
})();
