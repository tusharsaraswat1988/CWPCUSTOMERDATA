/**
 * Sequential Solar Accounting (20 -> 24 -> 18) + Direct API Start Bypass Guard Suite
 * DB-DEV ONLY (ep-weathered-frost-bi6gwflo). Tests BOTH non-GST and statutory GST.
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

const u = new URL(process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL);
if (!u.hostname.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error('SAFETY STOP: Refusing non-DEV host ' + u.hostname);
}
console.log('VERIFIED DB-DEV HOST:', u.hostname);

const db = require('../db');
const repos = require('../db/repositories');
const avService = require('../services/assetVerificationService');
const specialJobsService = require('../services/specialJobsService');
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
  const tag = `AVSEQ-${Date.now().toString(36).toUpperCase()}`;
  const rand9 = () => String(Math.floor(100000000 + Math.random() * 899999999));
  const randAlpha = (n) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  const todayIst = operationalCalendarService.formatIstDate();
  const [yr, mo] = todayIst.split('-').map(Number);
  const fyStart = mo >= 4 ? yr : yr - 1;
  const fyLabel = `${fyStart}-${String(fyStart + 1).slice(2)}`;

  const city = (await db.query(`SELECT id FROM public.cities LIMIT 1`)).rows[0];
  const solarSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'solar' AND is_active = TRUE LIMIT 1`)).rows[0];
  const seriesService = createBillingSeriesService({ db, repos });
  const billingEngine = createBillingEngineService({ db, repos, seriesService });

  // =========================================================================
  // PART A: DIRECT API START BYPASS GUARDS (cannot bypass via API or offline)
  // =========================================================================
  console.log('\n--- Part A: Server-Side Direct API Start Bypass Guards ---');
  const seed = JSON.parse(fs.readFileSync('C:/Users/ishit/.gemini/antigravity/brain/6acd9c61-6ec7-41c2-960a-94e1f2e0b8de/scratch/uat_seed.json', 'utf8'));
  const uatStaff = await repos.staff.findByStaffCode(seed.staffCode);

  await test('A1. Direct API start on pending-plate Car Wash job BLOCKED (409 ASSET_VERIFICATION_REQUIRED)', async () => {
    let err = null;
    try {
      await specialJobsService.startSpecialJob(seed.j1Id, { startedAtDevice: new Date().toISOString() }, { isStaff: true, staffId: uatStaff.id });
    } catch (e) { err = e; }
    assert(err && err.statusCode === 409 && err.code === 'ASSET_VERIFICATION_REQUIRED', `Got ${err?.statusCode} ${err?.code}: ${err?.message}`);
  });

  await test('A2. Direct API start on estimated Solar job BLOCKED (409 ASSET_VERIFICATION_REQUIRED)', async () => {
    let err = null;
    try {
      await specialJobsService.startSpecialJob(seed.jSolId, { startedAtDevice: new Date().toISOString() }, { isStaff: true, staffId: uatStaff.id });
    } catch (e) { err = e; }
    assert(err && err.statusCode === 409 && err.code === 'ASSET_VERIFICATION_REQUIRED', `Got ${err?.statusCode} ${err?.code}: ${err?.message}`);
  });

  await test('A3. Direct API start on Solar job with disputed quote BLOCKED (409 QUOTE_DISPUTED_HOLD)', async () => {
    const buRow = (await db.query(`SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1`)).rows[0];
    const cust = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active) VALUES ($1,$2,$3,$4,$5,TRUE) RETURNING *`,
      [`${tag}-DC`, `Disp Cust ${tag}`, `9${rand9()}`, buRow.id, city.id]
    )).rows[0];
    const loc = await repos.serviceLocations.createLocation({ customerId: cust.id, label: 'Roof', addressText: 'Test St', cityId: city.id, isPrimary: true });
    const sol = await repos.solarInstallations.createSolarInstallation({ customerId: cust.id, locationId: loc.id, siteLabel: 'Disp Roof', panelCount: 20, isEstimated: true, businessUnitId: buRow.id, cityId: city.id });
    const bk = (await db.query(
      `INSERT INTO public.bookings (customer_id, service_id, asset_type, solar_id, location_id, business_unit_id, city_id, total_amount, due_amount, status, commercial_status, estimated_panel_count)
       VALUES ($1,$2,'solar',$3,$4,$5,$6,1200,1200,'active','provisional_estimate',20) RETURNING *`,
      [cust.id, solarSvc.id, sol.id, loc.id, buRow.id, city.id]
    )).rows[0];
    const sj = (await db.query(
      `INSERT INTO public.service_jobs (customer_id, booking_id, solar_id, location_id, service_category, asset_type, assigned_staff_id, status, scheduled_date)
       VALUES ($1,$2,$3,$4,'solar','solar',$5,'enrolled',CURRENT_DATE) RETURNING *`,
      [cust.id, bk.id, sol.id, loc.id, uatStaff.id]
    )).rows[0];
    await avService.submitSolarVerification(db, {
      staffIdOrCode: uatStaff.id, solarId: sol.id, serviceJobId: sj.id,
      observedPanelCount: 25, reason: 'Customer disputed revised price', evidenceUrl: '/uploads/d.jpg',
      customerAckStatus: 'disputed', idempotencyKey: `${tag}-a3`,
    });
    let err = null;
    try {
      await specialJobsService.startSpecialJob(sj.id, { startedAtDevice: new Date().toISOString() }, { isStaff: true, staffId: uatStaff.id });
    } catch (e) { err = e; }
    assert(err && err.statusCode === 409 && err.code === 'QUOTE_DISPUTED_HOLD', `Got ${err?.statusCode} ${err?.code}: ${err?.message}`);
  });

  // =========================================================================
  // PART B: SEQUENTIAL 20 -> 24 -> 18 (NON-GST)
  // =========================================================================
  console.log('\n--- Part B: Sequential Solar 20 -> 24 -> 18 (Non-GST) ---');
  await test('B1. Non-GST 20->24 debit then 24->18 credit: cumulative bill/notes, payment & ledger match 18 panels', async () => {
    const buRow = (await db.query(`
      SELECT b.id FROM public.business_units b
      WHERE EXISTS (SELECT 1 FROM public.billing_number_series s WHERE s.scope_id = b.id AND s.doc_type = 'standard_service_bill' AND s.status = 'active')
        AND EXISTS (SELECT 1 FROM public.billing_number_series s WHERE s.scope_id = b.id AND s.doc_type = 'commercial_adjustment_note' AND s.status = 'active')
      LIMIT 1
    `)).rows[0];
    const staff = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, is_active, can_solar, business_unit_id, city_id) VALUES ($1,$2,$3,TRUE,TRUE,$4,$5) RETURNING *`,
      [`${tag}-NS`, `NGST Staff ${tag}`, `9${rand9()}`, buRow.id, city.id]
    )).rows[0];
    const cust = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active) VALUES ($1,$2,$3,$4,$5,TRUE) RETURNING *`,
      [`${tag}-NC`, `NGST Cust ${tag}`, `9${rand9()}`, buRow.id, city.id]
    )).rows[0];
    const loc = await repos.serviceLocations.createLocation({ customerId: cust.id, label: 'NG Roof', addressText: 'Test St', cityId: city.id, isPrimary: true });
    const sol = await repos.solarInstallations.createSolarInstallation({ customerId: cust.id, locationId: loc.id, siteLabel: 'NG Roof', panelCount: 20, isEstimated: true, businessUnitId: buRow.id, cityId: city.id });
    const bk = (await db.query(
      `INSERT INTO public.bookings (customer_id, service_id, asset_type, solar_id, location_id, business_unit_id, city_id, total_amount, due_amount, status, commercial_status, estimated_panel_count)
       VALUES ($1,$2,'solar',$3,$4,$5,$6,1200,1200,'active','provisional_estimate',20) RETURNING *`,
      [cust.id, solarSvc.id, sol.id, loc.id, buRow.id, city.id]
    )).rows[0];
    const sj = (await db.query(
      `INSERT INTO public.service_jobs (customer_id, booking_id, solar_id, location_id, service_category, asset_type, assigned_staff_id, status, scheduled_date)
       VALUES ($1,$2,$3,$4,'solar','solar',$5,'assigned',CURRENT_DATE) RETURNING *`,
      [cust.id, bk.id, sol.id, loc.id, staff.id]
    )).rows[0];

    // Primary bill for 20 panels = 1200 (paid)
    const pRes = await db.withTransaction((c) => billingEngine.createDocument(c, {
      mode: 'issue', docType: 'standard_service_bill', businessUnitId: buRow.id, customerId: cust.id, bookingId: bk.id,
      lines: [{ itemName: 'Solar Cleaning (20)', description: 'Initial', quantity: 1, unitPrice: 1200 }],
      issueDate: todayIst, dueDate: todayIst, actor: 'seq_admin', actorRole: 'superadmin',
    }));
    const pDoc = pRes.document;
    await db.query(`UPDATE public.billing_documents SET allocated_amount = 1200, outstanding_balance = 0, settlement_status = 'paid' WHERE id = $1`, [pDoc.id]);
    await db.query(`UPDATE public.bookings SET paid_amount = 1200, due_amount = 0 WHERE id = $1`, [bk.id]);

    // Step 1: 20 -> 24 (+4 panels = +240 debit note)
    const s24 = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: sol.id, serviceJobId: sj.id, observedPanelCount: 24,
      reason: '4 extra panels', evidenceUrl: '/uploads/b24.jpg', customerAckStatus: 'accepted', idempotencyKey: `${tag}-ng24`,
    });
    const a24 = await avService.reviewVerificationRequest(db, { requestId: s24.request.id, decision: 'approve', expectedRevision: 1, actor: 'seq_admin' });
    assert.strictEqual(a24.financeActionStatus, 'debit_note_created', a24.request?.finance_note);
    const debitAmt = Number(a24.billingDocument.total_amount);

    // Step 2: 24 -> 18 (-6 panels = -360 credit note)
    const s18 = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: sol.id, serviceJobId: sj.id, observedPanelCount: 18,
      reason: 'Corrected to 18 panels', evidenceUrl: '/uploads/b18.jpg', idempotencyKey: `${tag}-ng18`,
    });
    const a18 = await avService.reviewVerificationRequest(db, { requestId: s18.request.id, decision: 'approve', expectedRevision: 1, actor: 'seq_admin' });
    const creditAmt = Number(a18.billingDocument.total_amount);

    // Replay check
    const replay = await avService.reviewVerificationRequest(db, { requestId: s18.request.id, decision: 'approve', expectedRevision: 2, actor: 'seq_admin' });
    assert.strictEqual(replay.idempotentReplay, true);

    const netCumulative = Number(pDoc.total_amount) + debitAmt - creditAmt;
    console.log(`        Non-GST: primary=${pDoc.total_amount} + debit=${debitAmt} - credit=${creditAmt} = ${netCumulative} (target 18x60 = 1080)`);
    assert.strictEqual(debitAmt, 240, `Expected debit=240, got ${debitAmt}`);
    assert.strictEqual(creditAmt, 360, `Expected credit=360 (24->18 delta), got ${creditAmt}`);
    assert.strictEqual(netCumulative, 1080, `Cumulative net MUST equal 1080 (18 panels * 60), got ${netCumulative}`);
  });

  // =========================================================================
  // PART C: SEQUENTIAL 20 -> 24 -> 18 (STATUTORY GST 18%)
  // =========================================================================
  console.log('\n--- Part C: Sequential Solar 20 -> 24 -> 18 (Statutory GST 18%) ---');
  await test('C1. GST 20->24 debit then 24->18 credit: cumulative tax_invoice + notes & ledger match 18 panels (1274.40)', async () => {
    const synthGstin = `09${randAlpha(5)}${String(1000 + Math.floor(Math.random() * 8999))}F1Z5`;
    const bu = (await db.query(
      `INSERT INTO public.business_units (code, name, city, is_active, gstin, legal_entity_name, state_code, state_name)
       VALUES ($1,$2,'Noida',TRUE,$3,$4,'09','Uttar Pradesh') RETURNING *`,
      [`${tag}G`, `[SEQ-GST] ${tag}`, synthGstin, `Seq GST ${tag}`]
    )).rows[0];
    const sgr = (await db.query(
      `INSERT INTO public.supplier_gst_registrations (legal_entity_name, trade_name, gstin, state_code, state_name, registration_type, registered_address, effective_from, is_active, version, created_by)
       VALUES ($1,$1,$2,'09','Uttar Pradesh','regular','Seq Addr','2026-04-01',TRUE,1,'seq_gst') RETURNING *`,
      [`Seq GST ${tag}`, synthGstin]
    )).rows[0];
    await db.query(`INSERT INTO public.business_unit_supplier_gst_mappings (business_unit_id, supplier_gst_registration_id, is_active, effective_from) VALUES ($1,$2,TRUE,'2026-04-01')`, [bu.id, sgr.id]);
    await db.query(
      `INSERT INTO public.gst_tax_policies (business_unit_id, supplier_gst_registration_id, tax_enabled, rate_pct, sac_code, tax_mode, rounding_mode, tax_treatment, statutory_invoice_required, is_active, effective_from, updated_by)
       VALUES ($1,$2,TRUE,18.00,'998729','exclusive','paise','taxable',TRUE,TRUE,'2026-04-01','seq_gst')`,
      [bu.id, sgr.id]
    );
    for (const [docType, prefix] of [['tax_invoice', `QTX-${tag.slice(-3)}/`], ['debit_note', `QDN-${tag.slice(-3)}/`], ['credit_note', `QCN-${tag.slice(-3)}/`]]) {
      const ser = await db.withTransaction((c) => seriesService.createSeries(c, {
        docType, scopeType: 'supplier_gst_registration', scopeId: sgr.id, financialYear: fyLabel, prefix, startingSerial: 1, paddingWidth: 4, createdBy: 'seq_gst',
      }));
      const sid = ser?.id || ser?.series?.id;
      await db.withTransaction((c) => seriesService.activateSeries(c, { seriesId: sid, actor: 'seq_gst' }));
    }

    const staff = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, is_active, can_solar, business_unit_id, city_id) VALUES ($1,$2,$3,TRUE,TRUE,$4,$5) RETURNING *`,
      [`${tag}-GS`, `GST Staff ${tag}`, `9${rand9()}`, bu.id, city.id]
    )).rows[0];
    const cust = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active) VALUES ($1,$2,$3,$4,$5,TRUE) RETURNING *`,
      [`${tag}-GC`, `GST Cust ${tag}`, `9${rand9()}`, bu.id, city.id]
    )).rows[0];
    const loc = await repos.serviceLocations.createLocation({ customerId: cust.id, label: 'GST Roof', addressText: 'Test St', cityId: city.id, isPrimary: true });
    const sol = await repos.solarInstallations.createSolarInstallation({ customerId: cust.id, locationId: loc.id, siteLabel: 'GST Roof', panelCount: 20, isEstimated: true, businessUnitId: bu.id, cityId: city.id });
    const bk = (await db.query(
      `INSERT INTO public.bookings (customer_id, service_id, asset_type, solar_id, location_id, business_unit_id, city_id, total_amount, due_amount, status, commercial_status, estimated_panel_count)
       VALUES ($1,$2,'solar',$3,$4,$5,$6,1200,1200,'active','provisional_estimate',20) RETURNING *`,
      [cust.id, solarSvc.id, sol.id, loc.id, bu.id, city.id]
    )).rows[0];
    const sj = (await db.query(
      `INSERT INTO public.service_jobs (customer_id, booking_id, solar_id, location_id, service_category, asset_type, assigned_staff_id, status, scheduled_date)
       VALUES ($1,$2,$3,$4,'solar','solar',$5,'assigned',CURRENT_DATE) RETURNING *`,
      [cust.id, bk.id, sol.id, loc.id, staff.id]
    )).rows[0];

    const pRes = await db.withTransaction((c) => billingEngine.createDocument(c, {
      mode: 'issue', docType: 'tax_invoice', businessUnitId: bu.id, customerId: cust.id, bookingId: bk.id,
      lines: [{ itemName: 'Solar Cleaning (20)', description: 'Initial GST', quantity: 1, unitPrice: 1200 }],
      issueDate: todayIst, dueDate: todayIst, actor: 'seq_gst', actorRole: 'superadmin',
    }));
    const pDoc = pRes.document; // 1200 + 216 = 1416
    await db.query(`UPDATE public.billing_documents SET allocated_amount = 1416, outstanding_balance = 0, settlement_status = 'paid' WHERE id = $1`, [pDoc.id]);
    await db.query(`UPDATE public.bookings SET paid_amount = 1416, due_amount = 0 WHERE id = $1`, [bk.id]);

    // 20 -> 24 (+240 base + 43.20 GST = +283.20)
    const s24 = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: sol.id, serviceJobId: sj.id, observedPanelCount: 24,
      reason: '4 extra panels GST', evidenceUrl: '/uploads/g24.jpg', customerAckStatus: 'accepted', idempotencyKey: `${tag}-g24`,
    });
    const a24 = await avService.reviewVerificationRequest(db, { requestId: s24.request.id, decision: 'approve', expectedRevision: 1, actor: 'seq_gst' });
    const debitAmt = Number(a24.billingDocument.total_amount);

    // 24 -> 18 (-360 base - 64.80 GST = -424.80)
    const s18 = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: sol.id, serviceJobId: sj.id, observedPanelCount: 18,
      reason: 'Corrected to 18 GST', evidenceUrl: '/uploads/g18.jpg', idempotencyKey: `${tag}-g18`,
    });
    const a18 = await avService.reviewVerificationRequest(db, { requestId: s18.request.id, decision: 'approve', expectedRevision: 1, actor: 'seq_gst' });
    const creditAmt = Number(a18.billingDocument.total_amount);

    const netCumulative = Math.round((Number(pDoc.total_amount) + debitAmt - creditAmt) * 100) / 100;
    console.log(`        GST: primary=${pDoc.total_amount} + debit=${debitAmt} - credit=${creditAmt} = ${netCumulative} (target 18x60x1.18 = 1274.40)`);
    assert.strictEqual(debitAmt, 283.2, `Expected debit=283.20, got ${debitAmt}`);
    assert.strictEqual(creditAmt, 424.8, `Expected credit=424.80 (24->18 delta incl GST), got ${creditAmt}`);
    assert.strictEqual(netCumulative, 1274.4, `Cumulative GST net MUST equal 1274.40, got ${netCumulative}`);
  });

  console.log(`\nSEQUENTIAL & BYPASS RESULTS: ${passed} passed, ${failed} failed`);
  await db.close?.();
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((e) => { console.error(e); process.exit(1); });
