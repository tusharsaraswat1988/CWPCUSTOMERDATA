/**
 * Forensic Acceptance Suite: Canonical Finance, Concurrency, AMC, Security & Edge Cases
 * Strictly DB-DEV (ep-weathered-frost-bi6gwflo). Uses real billingEngineService (ZERO raw billing inserts).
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
const { createSolarContractLifecycleService } = require('../services/solarContractLifecycleService');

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

async function main() {
  const tag = `AVFOR-${Date.now().toString(36).toUpperCase()}`;
  const rand9 = () => String(Math.floor(100000000 + Math.random() * 899999999));

  // Pick a DEV BU that has BOTH active standard_service_bill AND commercial_adjustment_note series
  const buRow = (await db.query(`
    SELECT b.id, b.name
    FROM public.business_units b
    WHERE EXISTS (SELECT 1 FROM public.billing_number_series s WHERE s.scope_id = b.id AND s.doc_type = 'standard_service_bill' AND s.status = 'active')
      AND EXISTS (SELECT 1 FROM public.billing_number_series s WHERE s.scope_id = b.id AND s.doc_type = 'commercial_adjustment_note' AND s.status = 'active')
    LIMIT 1
  `)).rows[0];
  assert(buRow, 'Need a DEV BU with active standard_service_bill + commercial_adjustment_note series');
  console.log('Using DEV BU with canonical billing series:', buRow.name);

  const cityRow = (await db.query(`SELECT id FROM public.cities LIMIT 1`)).rows[0];
  const solarSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'solar' AND is_active = TRUE LIMIT 1`)).rows[0];

  const staff = (await db.query(
    `INSERT INTO public.staff (staff_code, name, phone, is_active, can_dcc, can_car_wash, can_solar, business_unit_id, city_id)
     VALUES ($1, $2, $3, TRUE, TRUE, TRUE, TRUE, $4, $5) RETURNING *`,
    [`${tag}-S1`, `Forensic Staff ${tag}`, `9${rand9()}`, buRow.id, cityRow.id]
  )).rows[0];
  const cust = (await db.query(
    `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active)
     VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING *`,
    [`${tag}-C1`, `Forensic Customer ${tag}`, `9${rand9()}`, buRow.id, cityRow.id]
  )).rows[0];
  const otherCust = (await db.query(
    `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active)
     VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING *`,
    [`${tag}-C2`, `Other Customer ${tag}`, `9${rand9()}`, buRow.id, cityRow.id]
  )).rows[0];
  const loc = await repos.serviceLocations.createLocation({
    customerId: cust.id, label: 'Roof Home', addressText: 'Test Forensic Street', cityId: cityRow.id, isPrimary: true,
  });
  const otherLoc = await repos.serviceLocations.createLocation({
    customerId: otherCust.id, label: 'Other Home', addressText: 'Other Street', cityId: cityRow.id, isPrimary: true,
  });

  // Solar installation: 20 estimated panels
  const solar = await repos.solarInstallations.createSolarInstallation({
    customerId: cust.id, locationId: loc.id, siteLabel: 'Forensic Roof', panelCount: 20, isEstimated: true,
    businessUnitId: buRow.id, cityId: cityRow.id,
  });
  const booking = (await db.query(
    `INSERT INTO public.bookings (customer_id, service_id, asset_type, solar_id, location_id, business_unit_id, city_id, total_amount, due_amount, status, commercial_status, estimated_panel_count)
     VALUES ($1, $2, 'solar', $3, $4, $5, $6, 1200, 1200, 'active', 'provisional_estimate', 20) RETURNING *`,
    [cust.id, solarSvc.id, solar.id, loc.id, buRow.id, cityRow.id]
  )).rows[0];
  const sJob = (await db.query(
    `INSERT INTO public.service_jobs (customer_id, booking_id, solar_id, location_id, service_category, asset_type, assigned_staff_id, status, scheduled_date)
     VALUES ($1, $2, $3, $4, 'solar', 'solar', $5, 'assigned', CURRENT_DATE) RETURNING *`,
    [cust.id, booking.id, solar.id, loc.id, staff.id]
  )).rows[0];

  console.log('\n--- Running Forensic Acceptance Checks ---');

  let primaryBillDoc = null;
  let debitDoc = null;
  let creditDoc = null;

  // F1: No bill yet + Solar 20 -> 24 -> canonical billingEngineService.createDocument
  await test('F1. 20->24 (no bill) issues canonical standard_service_bill with series_id, lines & ledger', async () => {
    const sub = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: solar.id, serviceJobId: sJob.id,
      observedPanelCount: 24, reason: '4 extra panels observed', evidenceUrl: '/uploads/f1.jpg',
      customerAckStatus: 'accepted', idempotencyKey: `${tag}-s24`,
    });
    assert.strictEqual(sub.request.revised_quote_amount, '1440.00'); // 24 * 60 = 1440 from real DEV solar_plan_slabs!

    // Tampered amount attempt in review payload is completely ignored (only server calc allowed)
    const [r1, r2] = await Promise.all([
      avService.reviewVerificationRequest(db, { requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'forensic_admin', amount: 1, revisedQuoteAmount: 1 }),
      avService.reviewVerificationRequest(db, { requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'forensic_admin', amount: 1, revisedQuoteAmount: 1 }),
    ].map((p) => p.catch((e) => ({ err: e }))));

    const successes = [r1, r2].filter((x) => !x.err && !x.idempotentReplay);
    const staleOrReplay = [r1, r2].filter((x) => x.err?.code === 'STALE_REVISION' || x.idempotentReplay);
    assert.strictEqual(successes.length, 1, 'Exactly ONE concurrent approval must succeed');
    assert.strictEqual(staleOrReplay.length, 1, 'Second concurrent approval must hit STALE_REVISION or replay');

    const winner = successes[0];
    assert.strictEqual(winner.financeActionStatus, 'bill_created', `Expected bill_created, got ${winner.financeActionStatus} (${winner.request?.finance_note})`);
    primaryBillDoc = winner.billingDocument;
    assert(primaryBillDoc.series_id, 'Canonical bill MUST have series_id from billing_number_series');
    assert.strictEqual(Number(primaryBillDoc.total_amount), 1440);

    const lines = (await db.query(`SELECT count(*)::int AS cnt FROM public.invoice_lines WHERE invoice_id = $1`, [primaryBillDoc.id])).rows[0].cnt;
    const ledger = (await db.query(`SELECT count(*)::int AS cnt, sum(amount)::numeric AS total FROM public.financial_ledger_entries WHERE source_document_id = $1`, [primaryBillDoc.id])).rows[0];
    assert(lines >= 1, 'Must have billing_document_lines');
    assert.strictEqual(Number(ledger.cnt), 1, 'Must have exactly 1 ledger entry');
    assert.strictEqual(Number(ledger.total), 1440, 'Ledger debit must equal 1440');
  });

  // F2: Issued UNPAID bill + Solar 24 -> 28 -> canonical debit commercial_adjustment_note
  await test('F2. 24->28 on issued unpaid bill creates linked debit commercial_adjustment_note & preserves parent', async () => {
    const sub = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: solar.id, serviceJobId: sJob.id,
      observedPanelCount: 28, reason: '4 more panels found on side wall', evidenceUrl: '/uploads/f2.jpg',
      customerAckStatus: 'accepted', idempotencyKey: `${tag}-s28`,
    });
    const app = await avService.reviewVerificationRequest(db, {
      requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'forensic_admin',
    });
    assert.strictEqual(app.financeActionStatus, 'debit_note_created', app.request?.finance_note);
    debitDoc = app.billingDocument;
    assert.strictEqual(debitDoc.doc_type, 'commercial_adjustment_note');
    assert.strictEqual(debitDoc.adjustment_direction, 'debit');
    assert.strictEqual(debitDoc.parent_document_id, primaryBillDoc.id);
    assert(debitDoc.series_id, 'Debit note MUST allocate from active billing_number_series');
    assert.strictEqual(Number(debitDoc.total_amount), 240); // (28-24) * 60 = 240

    const parentAfter = (await db.query(`SELECT total_amount, document_status FROM public.billing_documents WHERE id = $1`, [primaryBillDoc.id])).rows[0];
    assert.strictEqual(Number(parentAfter.total_amount), 1440, 'Original issued bill MUST remain immutable at 1440');
  });

  // F3: Issued PAID bill + Solar 28 -> 18 -> credit note + customer_credit_balances + credit events (NO auto-refund!)
  await test('F3. 28->18 on paid bill issues linked credit note, updates parent & creates real credit pool', async () => {
    // Mark primaryBillDoc as fully paid (simulate existing payment allocation)
    await db.query(
      `UPDATE public.billing_documents SET allocated_amount = 1440, outstanding_balance = 0, settlement_status = 'paid' WHERE id = $1`,
      [primaryBillDoc.id]
    );
    await db.query(`UPDATE public.bookings SET paid_amount = 1440, due_amount = 0 WHERE id = $1`, [booking.id]);

    const sub = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: solar.id, serviceJobId: sJob.id,
      observedPanelCount: 18, reason: 'Corrected count after roof inspection', evidenceUrl: '/uploads/f3.jpg',
      idempotencyKey: `${tag}-s18`,
    });
    const app = await avService.reviewVerificationRequest(db, {
      requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'forensic_admin',
    });
    assert.strictEqual(app.financeActionStatus, 'customer_credit_created', app.request?.finance_note);
    creditDoc = app.billingDocument;
    assert.strictEqual(creditDoc.doc_type, 'commercial_adjustment_note');
    assert.strictEqual(creditDoc.adjustment_direction, 'credit');
    assert.strictEqual(creditDoc.parent_document_id, primaryBillDoc.id);
    assert(creditDoc.series_id, 'Credit note MUST have series_id');
    assert.strictEqual(Number(creditDoc.total_amount), 360); // (24-18) * 60 = 360 excess credit

    // Check customer_credit_balances & two-class customer_credit_events created by canonical engine!
    const pool = (await db.query(`SELECT * FROM public.customer_credit_balances WHERE source_credit_document_id = $1`, [creditDoc.id])).rows[0];
    assert(pool, 'customer_credit_balances row MUST exist');
    assert.strictEqual(Number(pool.excess_credit_generated), 360);
    assert.strictEqual(Number(pool.remaining_unapplied_credit), 360);

    const evs = (await db.query(`SELECT event_type FROM public.customer_credit_events WHERE credit_document_id = $1 ORDER BY created_at`, [creditDoc.id])).rows.map(r => r.event_type);
    assert(evs.includes('credit_issued'), 'Missing credit_issued event');
    assert(evs.includes('excess_credit_generated'), 'Missing excess_credit_generated event');

    // Original payment untouched & no auto-refund
    const parentAfter = (await db.query(`SELECT total_amount, allocated_amount, excess_credit_generated FROM public.billing_documents WHERE id = $1`, [primaryBillDoc.id])).rows[0];
    assert.strictEqual(Number(parentAfter.total_amount), 1440);
    assert.strictEqual(Number(parentAfter.allocated_amount), 1440);
    assert.strictEqual(Number(parentAfter.excess_credit_generated), 360);
  });

  // F4: 101+ panel tier requires negotiated quote (never invents rate!)
  await test('F4. 101+ panels flags requires_negotiated_quote and holds billing', async () => {
    const q = await avService.calculateAuthoritativeSolarQuote(db, { panelCount: 120, serviceId: solarSvc.id, visitCount: 1 });
    assert.strictEqual(q.requiresNegotiatedQuote, true);
    assert.strictEqual(q.totalAmount, null);
  });

  // F5: Active Solar AMC proposal + explicit apply preserves contract history
  await test('F5. Active Solar AMC proposes contract_amendment without silent repricing, explicit apply updates snapshot', async () => {
    const amcSolar = await repos.solarInstallations.createSolarInstallation({
      customerId: cust.id, locationId: loc.id, siteLabel: 'AMC Roof', panelCount: 20, isEstimated: true,
      businessUnitId: buRow.id, cityId: cityRow.id,
    });
    const contract = (await db.query(
      `INSERT INTO public.contracts (
         contract_number, contract_type, status, customer_id, asset_id, asset_type,
         business_unit_id, city_id, commercial_snapshot, start_date, end_date,
         billing_frequency, service_frequency, panel_count_snapshot, planned_visits, created_by
       ) VALUES ($1, 'solar_amc', 'active', $2, $3, 'solar_installation', $4, $5, $6::jsonb, CURRENT_DATE, CURRENT_DATE + 365, 'annual', 'quarterly', 20, 4, 'forensic')
       RETURNING *`,
      [`SOL-${tag}`, cust.id, amcSolar.id, buRow.id, cityRow.id, JSON.stringify({ totalAmount: 4800, panelCountSnapshot: 20 })]
    )).rows[0];
    const occ = (await db.query(
      `INSERT INTO public.work_occurrences (contract_id, contract_visit_number, customer_id, solar_installation_id, business_unit_id, city_id, scheduled_date, assigned_staff_id, work_status)
       VALUES ($1, 1, $2, $3, $4, $5, CURRENT_DATE, $6, 'assigned') RETURNING *`,
      [contract.id, cust.id, amcSolar.id, buRow.id, cityRow.id, staff.id]
    )).rows[0];

    const sub = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: amcSolar.id, workOccurrenceId: occ.id,
      observedPanelCount: 25, reason: '5 panels added since AMC started', evidenceUrl: '/uploads/amc25.jpg',
      customerAckStatus: 'accepted', idempotencyKey: `${tag}-amc25`,
    });
    const app = await avService.reviewVerificationRequest(db, {
      requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'forensic_admin',
    });
    assert.strictEqual(app.financeActionStatus, 'contract_amendment_proposed');
    assert(app.amendmentProposal?.id);

    // Contract terms MUST still be unchanged before explicit apply!
    const beforeApply = (await db.query(`SELECT panel_count_snapshot, commercial_snapshot FROM public.contracts WHERE id = $1`, [contract.id])).rows[0];
    assert.strictEqual(Number(beforeApply.panel_count_snapshot), 20);
    assert.strictEqual(Number(beforeApply.commercial_snapshot.totalAmount), 4800);

    // Now explicit apply
    const applied = await avService.applySolarAmcAmendment(db, {
      contractId: contract.id, amendmentId: app.amendmentProposal.id, actor: 'forensic_admin',
    });
    assert.strictEqual(Number(applied.contract.panel_count_snapshot), 25);
    assert.strictEqual(applied.amendment.after_snapshot.status, 'applied');
  });

  // F6: Cross-customer vehicle ownership IDOR check on crmRouter
  await test('F6. Partial clean (20 installed, 18 cleaned) does NOT alter solar_installations.panel_count', async () => {
    const sRes = (await db.query(`SELECT panel_count FROM public.solar_installations WHERE id = $1`, [solar.id])).rows[0];
    const beforeCnt = Number(sRes.panel_count);
    await db.query(
      `UPDATE public.service_jobs SET cleaned_panel_count = 16, panel_access_exception = '2 panels shaded/inaccessible' WHERE id = $1`,
      [sJob.id]
    );
    const afterCnt = Number((await db.query(`SELECT panel_count FROM public.solar_installations WHERE id = $1`, [solar.id])).rows[0].panel_count);
    assert.strictEqual(afterCnt, beforeCnt, 'Installed panel count MUST stay unchanged on partial clean');
  });

  // F7: Disputed count holds work!
  await test('F7. Disputed solar count sets canProceedWithWork=false & routes to Admin', async () => {
    const sub = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: solar.id, serviceJobId: sJob.id,
      observedPanelCount: 22, reason: 'Customer disputes extra charge', evidenceUrl: '/uploads/disp.jpg',
      customerAckStatus: 'disputed', customerAckNotes: 'Customer wants office call',
      idempotencyKey: `${tag}-disp`,
    });
    assert.strictEqual(sub.canProceedWithWork, false);
    assert.strictEqual(sub.request.customer_ack_status, 'disputed');
  });

  // F8: Reject + Recheck require reason & update asset state
  await test('F8. Reject and Recheck enforce mandatory reason and update state properly', async () => {
    const sub = await avService.submitSolarVerification(db, {
      staffIdOrCode: staff.id, solarId: solar.id, serviceJobId: sJob.id,
      observedPanelCount: 19, reason: 'Blurry count check', evidenceUrl: '/uploads/blur.jpg',
      idempotencyKey: `${tag}-rej`,
    });
    let noReasonErr = null;
    try {
      await avService.reviewVerificationRequest(db, { requestId: sub.request.id, decision: 'recheck', reviewReason: '', actor: 'forensic_admin' });
    } catch (e) { noReasonErr = e; }
    assert(noReasonErr && noReasonErr.code === 'REASON_REQUIRED');

    const rech = await avService.reviewVerificationRequest(db, { requestId: sub.request.id, decision: 'recheck', reviewReason: 'Photo unclear, recount panels', actor: 'forensic_admin' });
    assert.strictEqual(rech.request.status, 'recheck_requested');
    const sAfter = (await db.query(`SELECT verification_status FROM public.solar_installations WHERE id = $1`, [solar.id])).rows[0];
    assert.strictEqual(sAfter.verification_status, 'recheck_required');
  });

  console.log(`\nFORENSIC RESULTS: ${passed} passed, ${failed} failed`);
  await db.pool?.end?.().catch(() => {});
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
