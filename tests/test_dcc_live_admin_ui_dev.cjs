'use strict';
/**
 * Diagnostic + Full Live Admin UI E2E against REAL server.js + REAL Neon DB-DEV.
 * Zero API mocking. Prints exact HTTP status/error for every mutation.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const net = require('net');
const { spawn } = require('child_process');

const repoRoot = path.join(__dirname, '..');
const { chromium } = require(path.join(repoRoot, 'node_modules', 'playwright'));
const outDir = 'C:\\Users\\ishit\\.gemini\\antigravity\\brain\\be76195d-d343-48ad-9329-ab2c5346b79d';

const envMap = {};
for (const line of fs.readFileSync(path.join(repoRoot, '.env'), 'utf8').split(/\r?\n/)) {
  const idx = line.indexOf('=');
  if (idx > 0 && !line.trim().startsWith('#')) {
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    envMap[k] = v;
    if (!process.env[k]) process.env[k] = v;
  }
}

const devUrl = envMap.DB_DEV_DATABASE_URL || envMap.DATABASE_URL;
const devHost = new URL(devUrl).hostname;
console.log('LIVE E2E DB HOST:', devHost);
if (!devHost.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`REFUSING NON-DEV HOST: ${devHost}`);
}
process.env.DATABASE_URL = devUrl;
process.env.DB_PROVIDER = 'neon_postgresql';

const db = require('../db/index');
const { hashPasswordScrypt } = require('../services/authService');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForServer(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/api/v1/auth/session`);
      if (r.status === 200 || r.status === 401) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server did not become ready at ${url} within ${timeoutMs}ms`);
}

async function submitAndAwaitApi(page, btnNameRegex, endpointSubstring) {
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes(endpointSubstring), { timeout: 30000 }),
    page.getByRole('button', { name: btnNameRegex }).click(),
  ]);
  const text = await resp.text().catch(() => '');
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: resp.status(), json, text };
}

const TAG = `LIVE_${Date.now().toString(36)}`;

async function main() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const ephemeralPass = `DevQa!${crypto.randomBytes(6).toString('hex')}`;
  const passHash = hashPasswordScrypt(ephemeralPass);

  const buId = crypto.randomUUID();
  const cityId = crypto.randomUUID();
  const staffId = crypto.randomUUID();
  const routeId = crypto.randomUUID();
  const svcId = crypto.randomUUID();
  const pkgId = crypto.randomUUID();

  const superUser = { id: crypto.randomUUID(), username: `qa_sa_${TAG}`.toLowerCase(), role: 'superadmin' };
  const finUser = { id: crypto.randomUUID(), username: `qa_fin_${TAG}`.toLowerCase(), role: 'finance_admin' };
  const cmUser = { id: crypto.randomUUID(), username: `qa_cm_${TAG}`.toLowerCase(), role: 'city_manager' };
  const tempAdminIds = [superUser.id, finUser.id, cmUser.id];

  await db.withTransaction(async (c) => {
    await c.query(`INSERT INTO public.business_units (id, code, name, city, state_name, state_code, legal_entity_name, is_active) VALUES ($1,$2,$3,'Noida','Uttar Pradesh','09',$3,TRUE)`, [buId, `BUL_${TAG}`.slice(0, 20), `Live E2E BU ${TAG}`]);
    await c.query(`INSERT INTO public.cities (id, business_unit_id, code, name, is_active) VALUES ($1,$2,$3,$4,TRUE)`, [cityId, buId, `CL_${TAG}`.slice(0, 20), `LiveCity_${TAG}`]);
    await c.query(
      `INSERT INTO public.billing_number_series (doc_type, scope_type, scope_id, financial_year, prefix, starting_serial, padding_width, status, activated_by, activated_at, created_by)
       VALUES
         ('standard_service_bill', 'business_unit', $1, '2026-27', $2, 1, 4, 'active', 'qa', now(), 'qa'),
         ('commercial_adjustment_note', 'business_unit', $1, '2026-27', $3, 1, 4, 'active', 'qa', now(), 'qa')`,
      [buId, `LSB${TAG.slice(-3)}/`, `LCN${TAG.slice(-3)}/`]
    );
    await c.query(`INSERT INTO public.staff (id, staff_code, name, phone, can_dcc, is_active, business_unit_id, city_id) VALUES ($1,$2,'Live QA Cleaner',$3,TRUE,TRUE,$4,$5)`, [staffId, `LS_${TAG}`.slice(0, 20), `94${String(Date.now()).slice(-8)}`, buId, cityId]);
    await c.query(`INSERT INTO public.routes (id, name, route_name, staff_id, assigned_staff_id, is_active, business_unit_id, city_id) VALUES ($1,$2,$2,$3,$3,TRUE,$4,$5)`, [routeId, `LiveRoute ${TAG}`, staffId, buId, cityId]);
    await c.query(`INSERT INTO public.services (id, service_code, name, category, is_active, price_5_seater) VALUES ($1,$2,'DCC Live QA','dcc',TRUE,1300)`, [svcId, `LDCC_${TAG}`.slice(0, 30)]);
    await c.query(`INSERT INTO public.packages (id, name, validity_days, price_5_seater, is_active) VALUES ($1,$2,31,1300,TRUE)`, [pkgId, `DCC Monthly ${TAG}`]);
    await c.query(`INSERT INTO public.package_items (id, package_id, service_id, quantity) VALUES (gen_random_uuid(),$1,$2,26)`, [pkgId, svcId]);

    for (const u of [superUser, finUser, cmUser]) {
      await c.query(`INSERT INTO public.admin_users (id, username, password_hash, role, is_active) VALUES ($1,$2,$3,$4,TRUE)`, [u.id, u.username, passHash, u.role]);
      if (u.role !== 'superadmin') {
        await c.query(`INSERT INTO public.user_business_unit_access (admin_user_id, business_unit_id, role_scope, is_active) VALUES ($1,$2,$3,TRUE)`, [u.id, buId, u.role === 'finance_admin' ? 'finance_admin' : 'city_manager']);
      }
      if (u.role === 'city_manager') {
        await c.query(`INSERT INTO public.user_city_access (admin_user_id, city_id, is_active, granted_by) VALUES ($1,$2,TRUE,'qa')`, [u.id, cityId]);
      }
    }
  });

  let seq = 1;
  async function seedCase({ label, regNo, docType = 'advance_receipt', amount = 1300, usedQty = 0, paid = 0, alreadyCancelled = false, standaloneLegacy = false }) {
    const s = seq++;
    const custId = crypto.randomUUID();
    const locId = crypto.randomUUID();
    const vId = crypto.randomUUID();
    const contractId = standaloneLegacy ? null : crypto.randomUUID();
    const bookingId = crypto.randomUUID();
    const snapId = standaloneLegacy ? null : crypto.randomUUID();
    const accId = standaloneLegacy ? null : crypto.randomUUID();
    const docId = standaloneLegacy ? null : crypto.randomUUID();
    const stopId = crypto.randomUUID();
    const futJobId = crypto.randomUUID();
    const pastJobId = usedQty > 0 ? crypto.randomUUID() : null;
    const docNum = `ADV-${TAG.slice(-3)}-${s}`;
    const cntNum = `CNT-${TAG.slice(-3)}-${s}`;

    await db.withTransaction(async (c) => {
      await c.query(`INSERT INTO public.customers (id, customer_code, name, phone, business_unit_id, city_id, is_active, is_lead) VALUES ($1,$2,$3,$4,$5,$6,TRUE,FALSE)`, [custId, `LC_${s}_${TAG.slice(-4)}`, label, `93${String(Math.floor(10000000 + Math.random() * 89999999))}`, buId, cityId]);
      await c.query(`INSERT INTO public.service_locations (id, customer_id, label, address_text, city_id, is_primary, is_active) VALUES ($1,$2,'Home','Live Addr',$3,TRUE,TRUE)`, [locId, custId, cityId]);
      await c.query(`INSERT INTO public.vehicles (id, customer_id, location_id, registration_no, seater_type, is_active) VALUES ($1,$2,$3,$4,'5_seater',TRUE)`, [vId, custId, locId, regNo]);
      if (contractId) {
        await c.query(`INSERT INTO public.contracts (id, contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, package_id, start_date, end_date, anniversary_day, cycle_number, auto_renew, commercial_snapshot) VALUES ($1,$2,'dcc',$3,$4,$5,'vehicle',$6,$7,$8,'2027-01-01','2027-01-31',1,2,$9,$10::jsonb)`, [contractId, cntNum, alreadyCancelled ? 'cancelled' : 'active', custId, vId, buId, cityId, pkgId, !alreadyCancelled, JSON.stringify({ totalAmount: amount })]);
      }
      await c.query(`INSERT INTO public.bookings (id, customer_id, vehicle_id, location_id, package_id, contract_id, business_unit_id, asset_type, frequency, start_date, end_date, total_amount, paid_amount, due_amount, total_count, remaining_count, status) VALUES ($1,$2,$3,$4,$5,$6,$7,'vehicle','daily','2027-01-01','2027-01-31',$8,$9,$10,26,$11,$12)`, [bookingId, custId, vId, locId, pkgId, contractId, buId, amount, paid, Math.max(0, amount - paid), 26 - usedQty, alreadyCancelled ? 'cancelled' : 'active']);
      if (contractId && snapId && accId) {
        await c.query(`INSERT INTO public.purchase_snapshots (id, customer_id, business_unit_id, package_id, sale_reference, pricing_snapshot) VALUES ($1,$2,$3,$4,$5,'{}'::jsonb)`, [snapId, custId, buId, pkgId, `BOOKING:${bookingId}`]);
        await c.query(`INSERT INTO public.entitlement_accounts (id, purchase_snapshot_id, contract_id, customer_id, vehicle_id, asset_id, business_unit_id, city_id, service_id, entitlement_kind, valid_from, valid_to, status, purchased_qty, consumed_qty, adjusted_qty, remaining_qty) VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,'dcc_daily','2027-01-01T00:00:00+05:30','2027-01-31T23:59:59+05:30',$9,26,$10,$11,$12)`, [accId, snapId, contractId, custId, vId, buId, cityId, svcId, alreadyCancelled ? 'cancelled' : 'active', usedQty, alreadyCancelled ? -(26 - usedQty) : 0, alreadyCancelled ? 0 : 26 - usedQty]);
      }
      if (!alreadyCancelled) {
        await c.query(`INSERT INTO public.route_stops (id, route_id, vehicle_id, booking_id, sequence_order, is_active) VALUES ($1,$2,$3,$4,$5,TRUE)`, [stopId, routeId, vId, bookingId, 300 + s]);
        await c.query(`INSERT INTO public.dcc_daily_jobs (id, customer_id, vehicle_id, location_id, contract_id, entitlement_account_id, booking_id, assigned_staff_id, job_date, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'2027-01-02','auto_generated')`, [futJobId, custId, vId, locId, contractId, accId, bookingId, staffId]);
      }
      if (pastJobId) {
        await c.query(`INSERT INTO public.dcc_daily_jobs (id, customer_id, vehicle_id, location_id, contract_id, entitlement_account_id, booking_id, assigned_staff_id, actual_staff_id, job_date, status, photo_url, completed_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,'2027-01-01','completed','https://example.test/live-proof.jpg','2027-01-01T03:00:00Z')`, [pastJobId, custId, vId, locId, contractId, accId, bookingId, staffId]);
      }
      if (docId) {
        const setSt = docType === 'advance_receipt' ? 'not_applicable' : (paid >= amount ? 'paid' : (paid > 0 ? 'partially_paid' : 'unpaid'));
        await c.query(`INSERT INTO public.billing_documents (id, document_number, financial_year, doc_type, billing_trigger, document_status, settlement_status, numbering_scope_id, business_unit_id, city_id, customer_id, contract_id, subtotal, taxable_value, total_amount, allocated_amount, outstanding_balance, issue_date, due_date, cycle_number, billing_cycle_start, billing_cycle_end, template_key, created_by, issued_by, issued_at) VALUES ($1,$2,'2026-27',$3,'advance','issued',$4,$5,$5,$6,$7,$8,$9,$9,$9,$10,$11,'2027-01-01','2027-01-01',2,'2027-01-01','2027-01-31',$3,'qa','qa',now())`, [docId, docNum, docType, setSt, buId, cityId, custId, contractId, amount, paid, Math.max(0, amount - paid)]);
        await c.query(`INSERT INTO public.financial_ledger_entries (transaction_ref, business_unit_id, city_id, customer_id, source_document_type, source_document_id, entry_type, direction, amount, effective_date, actor, audit_ref, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,'contract_charge','debit',$7,'2027-01-01','qa',$8,$9)`, [`LCHG-${docId.slice(0, 8)}`, buId, cityId, custId, docType === 'advance_receipt' ? 'invoice' : docType, docId, amount, docNum, `lchg:${docId}`]);
      }
    });
    return { custId, vId, contractId, cntNum, bookingId, accId, docId, docNum, stopId, futJobId, pastJobId, regNo, label };
  }

  const shubham = await seedCase({ label: `Live Shubham ${TAG}`, regNo: `UP16S${String(Math.floor(1000 + Math.random() * 8999))}`, amount: 1900, usedQty: 0 });
  const bharti = await seedCase({ label: `Live Bharti ${TAG}`, regNo: `UP16B${String(Math.floor(1000 + Math.random() * 8999))}`, amount: 1300, usedQty: 1 });
  const customCase = await seedCase({ label: `Live Custom ${TAG}`, regNo: `UP16C${String(Math.floor(1000 + Math.random() * 8999))}`, amount: 1300, usedQty: 1 });
  const keepCase = await seedCase({ label: `Live Keep ${TAG}`, regNo: `UP16K${String(Math.floor(1000 + Math.random() * 8999))}`, amount: 1300, usedQty: 1 });
  const cmCase = await seedCase({ label: `Live CMDefer ${TAG}`, regNo: `UP16M${String(Math.floor(1000 + Math.random() * 8999))}`, amount: 1300, usedQty: 1 });
  const repairCase = await seedCase({ label: `Live Repair ${TAG}`, regNo: `UP16R${String(Math.floor(1000 + Math.random() * 8999))}`, amount: 1300, usedQty: 1, alreadyCancelled: true });
  const paidStd = await seedCase({ label: `Live PaidStd ${TAG}`, regNo: `UP16P${String(Math.floor(1000 + Math.random() * 8999))}`, docType: 'standard_service_bill', amount: 1300, usedQty: 1, paid: 1300 });
  const paidAdv = await seedCase({ label: `Live PaidAdv ${TAG}`, regNo: `UP16A${String(Math.floor(1000 + Math.random() * 8999))}`, docType: 'advance_receipt', amount: 1300, usedQty: 1, paid: 1300 });
  const staleCase = await seedCase({ label: `Live Stale ${TAG}`, regNo: `UP16X${String(Math.floor(1000 + Math.random() * 8999))}`, amount: 1300, usedQty: 0 });
  const legacyCase = await seedCase({ label: `Live Legacy ${TAG}`, regNo: `UP16L${String(Math.floor(1000 + Math.random() * 8999))}`, amount: 1300, usedQty: 1, standaloneLegacy: true });

  const serverProc = spawn('node', ['server.js'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      NODE_ENV: 'development',
      DB_PROVIDER: 'neon_postgresql',
      DATABASE_URL: devUrl,
      ALLOW_DEV_NO_CSRF_CHECK: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverStderr = '';
  serverProc.stderr.on('data', (d) => { serverStderr += d.toString(); });

  let browser;
  const results = [];
  const check = async (name, fn) => {
    try {
      await fn();
      results.push({ name, pass: true });
      console.log(`  PASS  ${name}`);
    } catch (err) {
      results.push({ name, pass: false, error: err.message });
      console.error(`  FAIL  ${name}\n        ${err.message}`);
    }
  };

  async function loginAs(page, user) {
    await page.goto(`${baseUrl}/admin/contracts`, { waitUntil: 'domcontentloaded' });
    const resp = await page.evaluate(async ({ username, password }) => {
      const r = await fetch('/api/v1/auth/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    }, { username: user.username, password: ephemeralPass });
    assert.strictEqual(resp.status, 200, `Login failed for ${user.role}: ${JSON.stringify(resp.body)}`);
  }

  async function openContractModal(page, item, { includeHistorical = false, repairLabel = false } = {}) {
    await page.goto(`${baseUrl}/admin/contracts?tab=lifecycle&search=${encodeURIComponent(item.regNo)}`, { waitUntil: 'domcontentloaded' });
    if (includeHistorical) {
      await page.getByText(/Historical/i).click().catch(() => {});
    }
    await page.waitForSelector(`text=${item.label}`, { timeout: 20000 });
    const row = page.locator('tr', { hasText: item.regNo }).first();
    await row.getByRole('button', { name: /More actions/i }).click();
    const menuItem = repairLabel
      ? page.getByRole('menuitem', { name: /Review \/ settle remaining bill/i })
      : page.getByRole('menuitem', { name: /Cancel contract/i });
    await menuItem.click();
    await page.waitForSelector('text=What should we charge the customer for this package?', { timeout: 15000 });
  }

  try {
    await waitForServer(baseUrl, 30000);
    browser = await chromium.launch({ headless: true });

    const saCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await saCtx.newPage();
    await loginAs(page, superUser);

    await check('1. Live Shubham ₹1,900 unused advance -> full waiver -> ₹0 due, ledger credit, stop notice & reload persistence', async () => {
      await openContractModal(page, shubham);
      await page.locator('input[type="radio"][value="cancel_full"]').check();
      await page.getByPlaceholder(/Why is this service being cancelled/i).fill('Live QA Shubham unused ₹1,900');
      const r = await submitAndAwaitApi(page, /Cancel service & apply billing change/i, `/contracts/${shubham.contractId}/cancel`);
      assert.strictEqual(r.status, 200, `POST /cancel failed: ${r.status} ${r.text}`);
      const doc = (await db.query('SELECT document_status, cancelled_amount, outstanding_balance FROM billing_documents WHERE id=$1', [shubham.docId])).rows[0];
      assert.strictEqual(doc.document_status, 'cancelled');
      assert.strictEqual(Number(doc.cancelled_amount), 1900);
      assert.strictEqual(Number(doc.outstanding_balance), 0);
      const rev = (await db.query("SELECT source_document_type, amount FROM financial_ledger_entries WHERE source_document_id=$1 AND direction='credit'", [shubham.docId])).rows;
      assert.strictEqual(rev.length, 1);
      assert.strictEqual(rev[0].source_document_type, 'invoice');
      assert.strictEqual(Number(rev[0].amount), 1900);
      assert.strictEqual((await db.query('SELECT is_active FROM route_stops WHERE id=$1', [shubham.stopId])).rows[0].is_active, false);
      assert.strictEqual((await db.query('SELECT count(*)::int n FROM dcc_stop_notices WHERE source_id=$1', [shubham.contractId])).rows[0].n, 1);
      await page.goto(`${baseUrl}/admin/contracts?tab=lifecycle&search=${encodeURIComponent(shubham.regNo)}`, { waitUntil: 'domcontentloaded' });
      await page.getByText(/Historical/i).click();
      await page.waitForSelector(`text=${shubham.label}`, { timeout: 15000 });
    });

    await check('2. Live Bharti ₹1,300 (1/26 used) -> ₹50 partial charge -> replacement bill, net ₹50 ledger, history saved', async () => {
      await openContractModal(page, bharti);
      await page.locator('input[type="radio"][value="charge_used"]').check();
      await page.getByPlaceholder(/Why is this service being cancelled/i).fill('Live QA Bharti 1/26 used');
      const r = await submitAndAwaitApi(page, /Cancel service & apply billing change/i, `/contracts/${bharti.contractId}/cancel`);
      assert.strictEqual(r.status, 200, `POST /cancel failed: ${r.status} ${r.text}`);
      const orig = (await db.query('SELECT document_status, outstanding_balance FROM billing_documents WHERE id=$1', [bharti.docId])).rows[0];
      assert.strictEqual(orig.document_status, 'cancelled');
      assert.strictEqual(Number(orig.outstanding_balance), 0);
      const rep = (await db.query("SELECT doc_type, total_amount, outstanding_balance FROM billing_documents WHERE parent_document_id=$1 AND billing_trigger='cancellation_charge'", [bharti.docId])).rows[0];
      assert.ok(rep && rep.doc_type === 'standard_service_bill' && Number(rep.total_amount) === 50 && Number(rep.outstanding_balance) === 50);
      const net = (await db.query("SELECT COALESCE(SUM(CASE WHEN direction='debit' THEN amount ELSE -amount END),0)::numeric net FROM financial_ledger_entries WHERE customer_id=$1", [bharti.custId])).rows[0].net;
      assert.strictEqual(Number(net), 50);
      const past = (await db.query('SELECT status, photo_url FROM dcc_daily_jobs WHERE id=$1', [bharti.pastJobId])).rows[0];
      assert.strictEqual(past.status, 'completed');
      assert.strictEqual(past.photo_url, 'https://example.test/live-proof.jpg');
    });

    await check('3. Live custom amount ₹250 -> replacement standard bill ₹250', async () => {
      await openContractModal(page, customCase);
      await page.locator('input[type="radio"][value="custom_amount"]').check();
      await page.locator('input[type="number"]').first().fill('250');
      await page.getByPlaceholder(/Why is this service being cancelled/i).fill('Live QA agreed ₹250');
      const r = await submitAndAwaitApi(page, /Cancel service & apply billing change/i, `/contracts/${customCase.contractId}/cancel`);
      assert.strictEqual(r.status, 200, `POST /cancel failed: ${r.status} ${r.text}`);
      const rep = (await db.query("SELECT total_amount FROM billing_documents WHERE parent_document_id=$1 AND billing_trigger='cancellation_charge'", [customCase.docId])).rows[0];
      assert.strictEqual(Number(rep.total_amount), 250);
    });

    await check('4. Live keep bill -> contract cancelled, original ₹1,300 stays issued', async () => {
      await openContractModal(page, keepCase);
      await page.locator('input[type="radio"][value="keep_bill"]').check();
      await page.getByPlaceholder(/Why is this service being cancelled/i).fill('Live QA keep full bill');
      const r = await submitAndAwaitApi(page, /Cancel service & apply billing change/i, `/contracts/${keepCase.contractId}/cancel`);
      assert.strictEqual(r.status, 200, `POST /cancel failed: ${r.status} ${r.text}`);
      assert.strictEqual((await db.query('SELECT status FROM contracts WHERE id=$1', [keepCase.contractId])).rows[0].status, 'cancelled');
      assert.strictEqual((await db.query('SELECT document_status FROM billing_documents WHERE id=$1', [keepCase.docId])).rows[0].document_status, 'issued');
    });

    await check('5. Live paid standard_service_bill -> ₹1,250 excess credit pool warning & creation (no auto-refund)', async () => {
      await openContractModal(page, paidStd);
      await page.locator('input[type="radio"][value="charge_used"]').check();
      assert.ok(await page.getByText(/₹1,250\.00 excess payment/i).isVisible());
      await page.getByPlaceholder(/Why is this service being cancelled/i).fill('Live QA paid excess');
      const r = await submitAndAwaitApi(page, /Cancel service & apply billing change/i, `/contracts/${paidStd.contractId}/cancel`);
      assert.strictEqual(r.status, 200, `POST /cancel failed: ${r.status} ${r.text}`);
      const pool = (await db.query('SELECT remaining_unapplied_credit FROM customer_credit_balances WHERE parent_document_id=$1', [paidStd.docId])).rows[0];
      assert.strictEqual(Number(pool.remaining_unapplied_credit), 1250);
      const refunds = (await db.query('SELECT count(*)::int n FROM refund_requests WHERE customer_id=$1', [paidStd.custId])).rows[0].n;
      assert.strictEqual(refunds, 0);
    });

    await check('6. Live paid advance_receipt -> A/B/C disabled, explicit defer succeeds', async () => {
      await openContractModal(page, paidAdv);
      assert.strictEqual(await page.locator('input[type="radio"][value="cancel_full"]').isDisabled(), true);
      await page.locator('input[type="radio"][value="defer_review"]').check();
      await page.getByPlaceholder(/Why is this service being cancelled/i).fill('Live QA paid advance defer');
      const r = await submitAndAwaitApi(page, /Cancel service & review billing later/i, `/contracts/${paidAdv.contractId}/cancel`);
      assert.strictEqual(r.status, 200, `POST /cancel failed: ${r.status} ${r.text}`);
      assert.strictEqual((await db.query('SELECT status FROM contracts WHERE id=$1', [paidAdv.contractId])).rows[0].status, 'cancelled');
      assert.strictEqual((await db.query('SELECT document_status FROM billing_documents WHERE id=$1', [paidAdv.docId])).rows[0].document_status, 'issued');
    });

    await check('7. Live stale preview conflict (409 CANCELLATION_PREVIEW_STALE) shows warning banner & scrolls to top', async () => {
      await openContractModal(page, staleCase);
      await page.locator('input[type="radio"][value="cancel_full"]').check();
      await page.getByPlaceholder(/Why is this service being cancelled/i).fill('Live QA stale test');
      await db.query('UPDATE public.entitlement_accounts SET consumed_qty=1, remaining_qty=25 WHERE id=$1', [staleCase.accId]);
      const r = await submitAndAwaitApi(page, /Cancel service & apply billing change/i, `/contracts/${staleCase.contractId}/cancel`);
      assert.strictEqual(r.status, 409, `Expected 409 stale, got ${r.status} ${r.text}`);
      await page.waitForSelector('text=Summary updated', { timeout: 10000 });
      await page.waitForSelector('text=1 / 26 cleanings done', { timeout: 10000 });
      await page.waitForSelector('text=₹50.00', { timeout: 10000 });
      assert.strictEqual(await page.locator('input[type="radio"][value="cancel_full"]').isChecked(), false, 'stale full waiver choice must be cleared');
      assert.strictEqual(await page.getByRole('button', { name: /Cancel service & apply billing change/i }).isDisabled(), true, 'must explicitly choose again');
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(outDir, 'live_dev_stale_conflict.png') });
      assert.strictEqual((await db.query('SELECT status FROM contracts WHERE id=$1', [staleCase.contractId])).rows[0].status, 'active');
    });

    await check('8. Live legacy standalone DCC booking on /admin/bookings uses DccCancellationModal & charges ₹50', async () => {
      await page.goto(`${baseUrl}/admin/bookings?tab=plans&search=${encodeURIComponent(legacyCase.regNo)}`, { waitUntil: 'domcontentloaded' });
      const row = page.locator('tr', { hasText: legacyCase.regNo }).first();
      await row.waitFor({ state: 'visible', timeout: 20000 });
      await row.click();
      await page.getByRole('button', { name: /Cancel & Settle/i }).click();
      await page.waitForSelector('text=What should we charge the customer for this package?', { timeout: 15000 });
      await page.locator('input[type="radio"][value="charge_used"]').check();
      await page.getByPlaceholder(/Why is this service being cancelled/i).fill('Live QA legacy DCC 1/26');
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(outDir, 'live_dev_legacy_booking.png') });
      const r = await submitAndAwaitApi(page, /Cancel service & apply billing change/i, `/bookings/${legacyCase.bookingId}/cancel-and-settle`);
      assert.strictEqual(r.status, 200, `POST /cancel-and-settle failed: ${r.status} ${r.text}`);
      const b = (await db.query('SELECT status, total_amount, due_amount FROM public.bookings WHERE id=$1', [legacyCase.bookingId])).rows[0];
      assert.strictEqual(b.status, 'cancelled');
      assert.strictEqual(Number(b.total_amount), 50);
      assert.strictEqual(Number(b.due_amount), 50);
      assert.strictEqual((await db.query('SELECT is_active FROM route_stops WHERE id=$1', [legacyCase.stopId])).rows[0].is_active, false);
    });

    await check('8b. Live Finance read-back API matches Shubham (₹0), Bharti (₹50), and PaidStd (₹1,250 credit pool)', async () => {
      const readSummary = async (custId) => page.evaluate(async (id) => {
        const res = await fetch(`/api/v1/finance/customers/${encodeURIComponent(id)}/summary`);
        return { status: res.status, json: await res.json().catch(() => ({})) };
      }, custId);
      const sSum = await readSummary(shubham.custId);
      const bSum = await readSummary(bharti.custId);
      const pSum = await readSummary(paidStd.custId);
      if (sSum.status === 200) {
        const sd = sSum.json?.data || sSum.json;
        assert.strictEqual(Number(sd.invoiceOutstandingTotal || 0), 0);
        assert.strictEqual(Number(sd.advanceRenewalPendingTotal || 0), 0);
      } else {
        throw new Error(`Shubham finance summary returned ${sSum.status}: ${JSON.stringify(sSum.json)}`);
      }
      if (bSum.status === 200) {
        const bd = bSum.json?.data || bSum.json;
        assert.strictEqual(Number(bd.invoiceOutstandingTotal || 0), 50);
        assert.strictEqual(Number(bd.advanceRenewalPendingTotal || 0), 0);
      } else {
        throw new Error(`Bharti finance summary returned ${bSum.status}: ${JSON.stringify(bSum.json)}`);
      }
      if (pSum.status === 200) {
        const pd = pSum.json?.data || pSum.json;
        assert.strictEqual(Number(pd.invoiceOutstandingTotal || 0), 0);
      } else {
        throw new Error(`PaidStd finance summary returned ${pSum.status}: ${JSON.stringify(pSum.json)}`);
      }
    });
    await saCtx.close();

    const cmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const cmPage = await cmCtx.newPage();
    await loginAs(cmPage, cmUser);
    await check('9. Live city_manager RBAC: A/B/C disabled, explicit defer succeeds', async () => {
      await openContractModal(cmPage, cmCase);
      assert.strictEqual(await cmPage.locator('input[type="radio"][value="cancel_full"]').isDisabled(), true);
      assert.strictEqual(await cmPage.locator('input[type="radio"][value="custom_amount"]').isDisabled(), true);
      await cmPage.locator('input[type="radio"][value="defer_review"]').check();
      await cmPage.getByPlaceholder(/Why is this service being cancelled/i).fill('CM deferring to Finance');
      const r = await submitAndAwaitApi(cmPage, /Cancel service & review billing later/i, `/contracts/${cmCase.contractId}/cancel`);
      assert.strictEqual(r.status, 200, `POST /cancel (CM defer) failed: ${r.status} ${r.text}`);
      assert.strictEqual((await db.query('SELECT status FROM contracts WHERE id=$1', [cmCase.contractId])).rows[0].status, 'cancelled');
    });
    await cmCtx.close();

    const finCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const finPage = await finCtx.newPage();
    await loginAs(finPage, finUser);
    await check('10. Live finance_admin repairs already-cancelled contract (zero duplicate events/notices)', async () => {
      await openContractModal(finPage, repairCase, { includeHistorical: true, repairLabel: true });
      await finPage.locator('input[type="radio"][value="charge_used"]').check();
      await finPage.getByPlaceholder(/Why is this billing decision being applied/i).fill('Finance live repair to ₹50');
      const r = await submitAndAwaitApi(finPage, /Review \/ settle remaining bill/i, `/contracts/${repairCase.contractId}/settle-billing`);
      assert.strictEqual(r.status, 200, `POST /settle-billing failed: ${r.status} ${r.text}`);
      const rep = (await db.query("SELECT total_amount FROM billing_documents WHERE parent_document_id=$1 AND billing_trigger='cancellation_charge'", [repairCase.docId])).rows[0];
      assert.ok(rep && Number(rep.total_amount) === 50);
      assert.strictEqual((await db.query("SELECT count(*)::int n FROM contract_events WHERE contract_id=$1 AND event_type='cancelled'", [repairCase.contractId])).rows[0].n, 0);
      assert.strictEqual((await db.query("SELECT count(*)::int n FROM dcc_stop_notices WHERE source_id=$1", [repairCase.contractId])).rows[0].n, 0);
    });
    await finCtx.close();
  } finally {
    if (browser) await browser.close();
    serverProc.kill('SIGTERM');
    await db.query(`DELETE FROM public.auth_sessions WHERE actor_id = ANY($1::text[])`, [tempAdminIds]).catch(() => {});
    await db.query(`DELETE FROM public.user_city_access WHERE admin_user_id = ANY($1::uuid[])`, [tempAdminIds]).catch(() => {});
    await db.query(`DELETE FROM public.user_business_unit_access WHERE admin_user_id = ANY($1::uuid[])`, [tempAdminIds]).catch(() => {});
    await db.query(`DELETE FROM public.admin_users WHERE id = ANY($1::uuid[])`, [tempAdminIds]).catch(() => {});
    await db.closePool?.().catch(() => {});
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  if (failed > 0 && serverStderr) console.log('SERVER STDERR (tail):', serverStderr.slice(-800));
  console.log(`\n=== Live Admin UI + Real server.js + DB-DEV Summary: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FATAL:', err); process.exit(1); });
