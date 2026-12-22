'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Pool } = require('pg');

const pricingService = require('../services/pricingService');
const gstInvoiceService = require('../services/gstInvoiceService');
const receivablesService = require('../services/receivablesService');
const financialLedgerService = require('../services/financialLedgerService');
const orgScopeService = require('../services/orgScopeService');

const PORT = 5990;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_PASS = 'TestAdmin@2026!';

async function waitForServer() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server failed to start');
}

async function loginAdmin(username) {
  const r = await fetch(`${BASE}/api/v1/auth/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: TEST_PASS }),
  });
  const body = await r.json();
  assert.strictEqual(r.status, 200, `Login failed for ${username}`);
  const cookies = (r.headers.getSetCookie ? r.headers.getSetCookie() : [])
    .map((c) => c.split(';')[0])
    .join('; ');
  return { cookies, csrfToken: body.csrfToken };
}

async function main() {
  // 1. Fail-closed unit checks for D-12, D-13, D-01/D-02/D-19/D-20
  const ledger = financialLedgerService.createFinancialLedgerEngine();
  const invEngine = gstInvoiceService.createGstInvoiceEngine({ ledgerEngine: ledger });
  assert.throws(
    () => invEngine.issueInvoice({
      businessUnitId: 'bu-1',
      customerId: 'cust-1',
      lines: [{ description: 'Wash', quantity: 1, unitPrice: 500 }],
      gstPolicy: { taxEnabled: true, ratePct: 18, sacCode: null, sellerGstin: null, sellerStateCode: null },
      scope: orgScopeService.buildActorScope({ role: 'superadmin', isSuperadmin: true }),
    }),
    (err) => err.code === 'TAX_POLICY_INCOMPLETE' && err.statusCode === 409,
    'D-12: incomplete tax policy must fail closed with TAX_POLICY_INCOMPLETE'
  );

  const recEngine = receivablesService.createReceivablesEngine({ ledgerEngine: ledger, invoiceEngine: invEngine });
  const recAcc = recEngine.registerReceivingAccount({ businessUnitId: 'bu-1', name: 'Cash', accountType: 'cash', accountIdentifier: 'CASH-1' });
  const pay = recEngine.recordManualPayment({
    businessUnitId: 'bu-1',
    customerId: 'cust-1',
    receivingAccountId: recAcc.id,
    paymentMode: 'cash',
    amount: 1000,
    scope: orgScopeService.buildActorScope({ role: 'superadmin', isSuperadmin: true }),
  }).payment;
  recEngine.verifyManualPayment(pay.id, { action: 'confirm', scope: orgScopeService.buildActorScope({ role: 'superadmin', isSuperadmin: true }) });
  const refReq = recEngine.requestRefund({ paymentId: pay.id, amount: 500, reason: 'Test' }).refund;
  assert.throws(
    () => recEngine.approveRefund(refReq.id, {
      scope: orgScopeService.buildActorScope({ role: 'finance_admin', businessUnitIds: ['bu-1'] }),
    }),
    (err) => err.statusCode === 403,
    'D-13: delegated finance_admin refund approval must fail closed when refund threshold is unconfigured'
  );

  assert.throws(
    () => pricingService.calculateSolarPrice({ panelCount: 10, tiers: [] }),
    (err) => err.code === 'SOLAR_TIERS_MISSING' && err.statusCode === 400,
    'D-01/D-19/D-20: missing solar tiers must fail closed with SOLAR_TIERS_MISSING'
  );
  console.log('PASS: 1. Fail-closed unit guards verified for D-12 (GST), D-13 (Refunds), and D-01/D-19/D-20 (Solar)');

  // 2. D-08 & D-18 static contract verification
  const solarTabSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'SolarContractsVisitsTab.jsx'), 'utf8');
  assert(solarTabSrc.includes('issueAdvanceInvoice: true'), 'D-08: SolarContractsVisitsTab must request advance invoice on activation');
  const staffProfileSrc = fs.readFileSync(path.join(__dirname, '..', 'staff-react', 'src', 'modules', 'ProfilePage.jsx'), 'utf8');
  assert(!/\/api\/v1\/payroll\/(runs|compensation|settlement|advances)|gross_pay|net_pay|base_salary/i.test(staffProfileSrc), 'D-18: Staff ProfilePage must not expose salary or payroll');
  console.log('PASS: 2. D-08 Advance Invoice UI & D-18 Staff Payroll Isolation verified');

  // 3. DB-DEV read-only solar_pricing_tiers = 0 check
  const url = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
  assert(new URL(url).hostname.includes('ep-weathered-frost-bi6gwflo'), 'Must run against DB-DEV');
  const pool = new Pool({ connectionString: url, ssl: { rejectUnauthorized: false } });
  const tierCnt = (await pool.query('SELECT COUNT(*)::int AS cnt FROM public.solar_pricing_tiers')).rows[0].cnt;
  assert.strictEqual(tierCnt, 0, 'DB-DEV solar_pricing_tiers must remain 0 until D-19/D-20 owner rates are supplied');
  await pool.end();

  // 4. Live HTTP D-17/D-18 & D-10 fail-closed checks
  const srv = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test' },
    stdio: 'ignore',
  });
  try {
    await waitForServer();
    const sup = await loginAdmin('test_superadmin');
    await fetch(`${BASE}/api/v1/workforce/staff/TST-CLN-01/reset-pin`, {
      method: 'POST',
      headers: { Cookie: sup.cookies, 'X-CSRF-Token': sup.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPin: '482915' }),
    });
    const stfLogin = await fetch(`${BASE}/api/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9100000002', pin: '482915', deviceId: 'b92-test' }),
    });
    const stfBody = await stfLogin.json();
    const stfCookie = (stfLogin.headers.getSetCookie ? stfLogin.headers.getSetCookie() : [])
      .map((c) => c.split(';')[0])
      .join('; ');

    // D-18: Staff denied payroll & admin endpoints
    for (const ep of ['/api/v1/payroll/runs', '/api/v1/payroll/compensation-rules', '/api/v1/workforce/staff', '/api/v1/finance/invoices']) {
      const r = await fetch(`${BASE}${ep}`, { headers: { Cookie: stfCookie } });
      assert.strictEqual(r.status, 403, `D-18/D-17: Staff must receive 403 on ${ep}`);
    }

    // D-10: Fuel claim fails closed without D-10 rate
    const buRes = await fetch(`${BASE}/api/v1/org/business-units`, { headers: { Cookie: sup.cookies } });
    const buNorth = ((await buRes.json()).data?.businessUnits || []).find((b) => b.code === 'TEST-BU-NORTH');
    const fcRes = await fetch(`${BASE}/api/v1/payroll/fuel-claims`, {
      method: 'POST',
      headers: { Cookie: stfCookie, 'X-CSRF-Token': stfBody.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessUnitId: buNorth.id, claimDate: '2026-12-22', distanceKm: 12 }),
    });
    assert.strictEqual(fcRes.status, 409, 'D-10: Fuel claim must fail closed with 409');
    console.log('PASS: 3. Live HTTP D-17/D-18 isolation & D-10 fail-closed verified');
    console.log('=== ALL WS-B9.2 APPROVED & FAIL-CLOSED VERIFICATION TESTS PASSED ===');
  } finally {
    srv.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
