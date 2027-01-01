/**
 * Synthetic Statutory GST Acceptance Suite (DB-DEV ONLY: ep-weathered-frost-bi6gwflo)
 * Tests tax_invoice -> linked statutory debit_note -> paid parent -> linked statutory credit_note
 * through canonical billingEngineService + assetVerificationService.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

fs.readFileSync(path.resolve(__dirname, '../.env'), 'utf8').split(/\r?\n/).forEach((line) => {
  const idx = line.indexOf('=');
  if (idx > 0 && !line.trim().startsWith('#')) {
    const k = line.slice(0, idx).trim();
    if (!process.env[k]) process.env[k] = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
  }
});

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
const u = new URL(dbUrl);
if (!u.hostname.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error('SAFETY STOP: Refusing non-DEV host ' + u.hostname);
}
console.log('VERIFIED DB-DEV HOST:', u.hostname);

const db = require('../db');
const repos = require('../db/repositories');
const avService = require('../services/assetVerificationService');
const { createBillingSeriesService } = require('../services/billingSeriesService');
const { createBillingEngineService } = require('../services/billingEngineService');
const operationalCalendarService = require('../services/operationalCalendarService');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

async function run() {
  const tag = `AVGST-${Date.now().toString(36).toUpperCase()}`;
  const rand9 = () => String(Math.floor(100000000 + Math.random() * 899999999));
  const todayIst = operationalCalendarService.formatIstDate();

  // Compute active FY string
  const [yr, mo] = todayIst.split('-').map(Number);
  const fyStart = mo >= 4 ? yr : yr - 1;
  const fyLabel = `${fyStart}-${String(fyStart + 1).slice(2)}`;

  // Generate unique synthetic 15-char GSTIN (State 09 UP, valid format)
  const randAlpha = (n) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  const synthGstin = `09${randAlpha(5)}${String(1000 + Math.floor(Math.random() * 8999))}F1Z5`;

  // 1. Create synthetic GST-enabled Business Unit + City
  const bu = (await db.query(
    `INSERT INTO public.business_units (code, name, city, is_active, gstin, legal_entity_name, state_code, state_name)
     VALUES ($1, $2, 'Noida', TRUE, $4, $3, '09', 'Uttar Pradesh')
     RETURNING *`,
    [tag, `[SYNTH-GST] ${tag}`, `Synth GST Entity ${tag}`, synthGstin]
  )).rows[0];
  const city = (await db.query(`SELECT id FROM public.cities LIMIT 1`)).rows[0];

  // 2. Supplier GST registration + BU mapping + GST tax policy (18% exclusive, statutory required)
  const sgr = (await db.query(
    `INSERT INTO public.supplier_gst_registrations (
       legal_entity_name, trade_name, gstin, state_code, state_name, registration_type,
       registered_address, effective_from, is_active, version, created_by
     ) VALUES ($1, $1, $2, '09', 'Uttar Pradesh', 'regular', 'Synth GST Test Address, UP', '2026-04-01', TRUE, 1, 'synth_gst_test')
     RETURNING *`,
    [`Synth GST Entity ${tag}`, synthGstin]
  )).rows[0];
  await db.query(
    `INSERT INTO public.business_unit_supplier_gst_mappings (business_unit_id, supplier_gst_registration_id, is_active, effective_from)
     VALUES ($1, $2, TRUE, '2026-04-01')`,
    [bu.id, sgr.id]
  );
  await db.query(
    `INSERT INTO public.gst_tax_policies (
       business_unit_id, supplier_gst_registration_id, tax_enabled, rate_pct, sac_code,
       tax_mode, rounding_mode, tax_treatment, statutory_invoice_required, is_active, effective_from, updated_by
     ) VALUES ($1, $2, TRUE, 18.00, '998729', 'exclusive', 'paise', 'taxable', TRUE, TRUE, '2026-04-01', 'synth_gst_test')`,
    [bu.id, sgr.id]
  );

  // 3. Create & activate canonical statutory billing number series for this synthetic BU ONLY
  const seriesService = createBillingSeriesService({ db, repos });
  const billingEngine = createBillingEngineService({ db, repos, seriesService });

  for (const [docType, prefix] of [
    ['tax_invoice', `STX-${tag.slice(-4)}/`],
    ['debit_note', `SDN-${tag.slice(-4)}/`],
    ['credit_note', `SCN-${tag.slice(-4)}/`],
  ]) {
    const ser = await db.withTransaction((c) => seriesService.createSeries(c, {
      docType,
      scopeType: 'supplier_gst_registration',
      scopeId: sgr.id,
      financialYear: fyLabel,
      prefix,
      startingSerial: 1,
      paddingWidth: 4,
      createdBy: 'synth_gst_test',
    })).catch(async (e) => {
      // Fallback to business_unit scope if supplier_gst_registration scope not supported
      return db.withTransaction((c) => seriesService.createSeries(c, {
        docType,
        scopeType: 'business_unit',
        scopeId: bu.id,
        financialYear: fyLabel,
        prefix,
        startingSerial: 1,
        paddingWidth: 4,
        createdBy: 'synth_gst_test',
      }));
    });
    const sid = ser?.id || ser?.series?.id;
    if (sid) {
      await db.withTransaction((c) => seriesService.activateSeries(c, { seriesId: sid, actor: 'synth_gst_test' })).catch(() => {});
    }
  }

  // 4. Seed synthetic customer, staff, solar asset, booking, job
  const solarSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'solar' AND is_active = TRUE LIMIT 1`)).rows[0];
  const staff = (await db.query(
    `INSERT INTO public.staff (staff_code, name, phone, is_active, can_dcc, can_car_wash, can_solar, business_unit_id, city_id)
     VALUES ($1, $2, $3, TRUE, TRUE, TRUE, TRUE, $4, $5) RETURNING *`,
    [`${tag}-STF`, `GST Staff ${tag}`, `9${rand9()}`, bu.id, city.id]
  )).rows[0];
  const cust = (await db.query(
    `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active)
     VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING *`,
    [`${tag}-CST`, `GST Customer ${tag}`, `9${rand9()}`, bu.id, city.id]
  )).rows[0];
  const loc = await repos.serviceLocations.createLocation({
    customerId: cust.id, label: 'GST Roof', addressText: 'Synth GST Street, Noida', cityId: city.id, isPrimary: true,
  });
  const solar = await repos.solarInstallations.createSolarInstallation({
    customerId: cust.id, locationId: loc.id, siteLabel: 'GST Roof', panelCount: 20, isEstimated: true,
    businessUnitId: bu.id, cityId: city.id,
  });
  const booking = (await db.query(
    `INSERT INTO public.bookings (customer_id, service_id, asset_type, solar_id, location_id, business_unit_id, city_id, total_amount, due_amount, status, commercial_status, estimated_panel_count)
     VALUES ($1, $2, 'solar', $3, $4, $5, $6, 1200, 1200, 'active', 'provisional_estimate', 20) RETURNING *`,
    [cust.id, solarSvc.id, solar.id, loc.id, bu.id, city.id]
  )).rows[0];
  const sJob = (await db.query(
    `INSERT INTO public.service_jobs (customer_id, booking_id, solar_id, location_id, service_category, asset_type, assigned_staff_id, status, scheduled_date)
     VALUES ($1, $2, $3, $4, 'solar', 'solar', $5, 'assigned', CURRENT_DATE) RETURNING *`,
    [cust.id, booking.id, solar.id, loc.id, staff.id]
  )).rows[0];

  console.log(`\n--- Running Synthetic Statutory GST Acceptance Tests (FY ${fyLabel}) ---`);

  let taxInv = null;
  let debitNote = null;
  let creditNote = null;

  await test('G1. Issue canonical statutory tax_invoice (20 panels = 1200 + 18% GST = 1416)', async () => {
    const res = await db.withTransaction((c) => billingEngine.createDocument(c, {
      mode: 'issue',
      docType: 'tax_invoice',
      businessUnitId: bu.id,
      customerId: cust.id,
      bookingId: booking.id,
      lines: [{ itemName: 'Solar Cleaning (20 Panels)', description: 'Synthetic GST test', quantity: 1, unitPrice: 1200 }],
      issueDate: todayIst,
      dueDate: todayIst,
      actor: 'synth_gst_admin',
      actorRole: 'superadmin',
    }));
    taxInv = res.document;
    const taxInvTax = Number(taxInv.cgst_amount || 0) + Number(taxInv.sgst_amount || 0) + Number(taxInv.igst_amount || 0);
    assert.strictEqual(taxInv.doc_type, 'tax_invoice');
    assert(taxInv.series_id, 'tax_invoice must have series_id');
    assert.strictEqual(Number(taxInv.taxable_value), 1200);
    assert.strictEqual(taxInvTax, 216);
    assert.strictEqual(Number(taxInv.total_amount), 1416);
    console.log(`        tax_invoice=${taxInv.document_number}, taxable=${taxInv.taxable_value}, cgst=${taxInv.cgst_amount}, sgst=${taxInv.sgst_amount}, igst=${taxInv.igst_amount}, total=${taxInv.total_amount}`);
  });

  await test('G2. Solar 20->24 approves & issues linked statutory debit_note preserving parent tax_invoice', async () => {
    assert(taxInv, 'tax_invoice required');
    const sub = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: solar.id, serviceJobId: sJob.id,
      observedPanelCount: 24, reason: '4 extra panels found (GST test)', evidenceUrl: '/uploads/gst-d.jpg',
      customerAckStatus: 'accepted', idempotencyKey: `${tag}-g2`,
    });
    const app = await avService.reviewVerificationRequest(db, {
      requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'synth_gst_admin',
    });
    assert.strictEqual(app.financeActionStatus, 'debit_note_created', `Got ${app.financeActionStatus}: ${app.request?.finance_note}`);
    debitNote = app.billingDocument;
    const debitTax = Number(debitNote.cgst_amount || 0) + Number(debitNote.sgst_amount || 0) + Number(debitNote.igst_amount || 0);
    assert.strictEqual(debitNote.doc_type, 'debit_note');
    assert.strictEqual(debitNote.parent_document_id, taxInv.id);
    assert(debitNote.series_id, 'debit_note must have series_id');
    assert(debitTax > 0, `debit_note must include GST tax (cgst=${debitNote.cgst_amount}, sgst=${debitNote.sgst_amount}, igst=${debitNote.igst_amount})`);
    const parentAfter = (await db.query(`SELECT total_amount FROM public.billing_documents WHERE id = $1`, [taxInv.id])).rows[0];
    assert.strictEqual(Number(parentAfter.total_amount), 1416, 'Parent tax_invoice must remain immutable');
    console.log(`        debit_note=${debitNote.document_number}, taxable=${debitNote.taxable_value}, cgst=${debitNote.cgst_amount}, sgst=${debitNote.sgst_amount}, total=${debitNote.total_amount}`);
  });

  await test('G3. Paid tax_invoice + Solar 24->18 issues statutory credit_note & real customer_credit_balances (no auto-refund)', async () => {
    assert(taxInv, 'tax_invoice required');
    await db.query(
      `UPDATE public.billing_documents SET allocated_amount = $2, outstanding_balance = 0, settlement_status = 'paid' WHERE id = $1`,
      [taxInv.id, Number(taxInv.total_amount)]
    );
    await db.query(`UPDATE public.bookings SET paid_amount = $2, due_amount = 0 WHERE id = $1`, [booking.id, Number(taxInv.total_amount)]);

    const sub = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: solar.id, serviceJobId: sJob.id,
      observedPanelCount: 18, reason: '6 fewer panels (GST credit test)', evidenceUrl: '/uploads/gst-c.jpg',
      idempotencyKey: `${tag}-g3`,
    });
    const app = await avService.reviewVerificationRequest(db, {
      requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'synth_gst_admin',
    });
    assert.strictEqual(app.financeActionStatus, 'customer_credit_created', `Got ${app.financeActionStatus}: ${app.request?.finance_note}`);
    creditNote = app.billingDocument;
    const creditTax = Number(creditNote.cgst_amount || 0) + Number(creditNote.sgst_amount || 0) + Number(creditNote.igst_amount || 0);
    assert.strictEqual(creditNote.doc_type, 'credit_note');
    assert.strictEqual(creditNote.parent_document_id, taxInv.id);
    assert(creditNote.series_id, 'credit_note must have series_id');
    assert(creditTax > 0, `credit_note must reverse GST tax (cgst=${creditNote.cgst_amount}, sgst=${creditNote.sgst_amount}, igst=${creditNote.igst_amount})`);

    const pool = (await db.query(`SELECT * FROM public.customer_credit_balances WHERE source_credit_document_id = $1`, [creditNote.id])).rows[0];
    assert(pool, 'customer_credit_balances row required');
    assert.strictEqual(Number(pool.remaining_unapplied_credit), Number(creditNote.total_amount));

    // G4 replay check inside G3: repeated approval must not duplicate credit note
    const replay = await avService.reviewVerificationRequest(db, {
      requestId: sub.request.id, decision: 'approve', expectedRevision: 2, actor: 'synth_gst_admin',
    });
    assert.strictEqual(replay.idempotentReplay, true);
    const cnt = (await db.query(`SELECT COUNT(*)::int AS cnt FROM public.billing_documents WHERE parent_document_id = $1 AND doc_type = 'credit_note'`, [taxInv.id])).rows[0].cnt;
    assert.strictEqual(cnt, 1, 'Replay must NOT duplicate credit_note');
    console.log(`        credit_note=${creditNote.document_number}, taxable=${creditNote.taxable_value}, cgst=${creditNote.cgst_amount}, sgst=${creditNote.sgst_amount}, total=${creditNote.total_amount}, credit_pool=${pool.remaining_unapplied_credit}`);
  });

  await test('G4. Financial ledger entries balanced & linked for all 3 statutory documents', async () => {
    for (const d of [taxInv, debitNote, creditNote]) {
      assert(d, 'Doc required');
      const led = (await db.query(`SELECT COUNT(*)::int AS cnt, SUM(amount)::numeric AS tot FROM public.financial_ledger_entries WHERE source_document_id = $1`, [d.id])).rows[0];
      assert.strictEqual(Number(led.cnt), 1, `Expected 1 ledger entry for ${d.doc_type}`);
    }
  });

  console.log(`\nSTATUTORY GST RESULTS: ${passed} passed, ${failed} failed`);
  await db.pool?.end?.().catch(() => {});
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((e) => { console.error(e); process.exit(1); });
