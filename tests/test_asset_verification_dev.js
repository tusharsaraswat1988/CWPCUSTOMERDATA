/**
 * Real DB-DEV Integration Test Suite: Unified On-Site Asset Verification (Vehicle + Solar)
 * Runs ONLY against verified DB-DEV (ep-weathered-frost-bi6gwflo).
 * Uses synthetic test records and cleans them up on exit.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');

// Load .env
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, 'utf8').split(/\r?\n/).forEach((line) => {
    const idx = line.indexOf('=');
    if (idx > 0 && !line.trim().startsWith('#')) {
      const k = line.slice(0, idx).trim();
      if (!process.env[k]) process.env[k] = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  });
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
const u = new URL(dbUrl);
if (!u.hostname.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`SAFETY STOP: Refusing to run against non-DEV host: ${u.hostname}`);
}
console.log('VERIFIED DB-DEV HOST:', u.hostname);

const db = require('../db');
const repos = require('../db/repositories');
const avService = require('../services/assetVerificationService');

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
  const tag = `AVTEST-${Date.now().toString(36).toUpperCase()}`;
  const created = {
    custIds: [],
    locIds: [],
    vehIds: [],
    solarIds: [],
    jobIds: [],
    bookingIds: [],
    contractIds: [],
    reqIds: [],
    docIds: [],
    creditIds: [],
    staffIds: [],
  };

  try {
    // Seed synthetic BU/City/Staff/Customer/Locations
    const buRow = (await db.query(`SELECT id FROM public.business_units LIMIT 1`)).rows[0];
    const cityRow = (await db.query(`SELECT id FROM public.cities LIMIT 1`)).rows[0];
    const solarSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'solar' AND is_active = TRUE LIMIT 1`)).rows[0];
    assert(buRow && cityRow, 'DB-DEV needs at least one BU and City');

    const randDigits = () => String(Math.floor(100000000 + Math.random() * 899999999));
    const staff1 = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, is_active, can_dcc, can_car_wash, can_solar, business_unit_id, city_id)
       VALUES ($1, $2, $5, TRUE, TRUE, TRUE, TRUE, $3, $4) RETURNING *`,
      [`${tag}-S1`, `Test Staff One ${tag}`, buRow.id, cityRow.id, `9${randDigits()}`]
    )).rows[0];
    const staff2 = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, is_active, can_dcc, can_car_wash, can_solar, business_unit_id, city_id)
       VALUES ($1, $2, $5, TRUE, TRUE, TRUE, TRUE, $3, $4) RETURNING *`,
      [`${tag}-S2`, `Unrelated Staff ${tag}`, buRow.id, cityRow.id, `9${randDigits()}`]
    )).rows[0];
    created.staffIds.push(staff1.id, staff2.id);

    const custA = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $5, $3, $4, TRUE) RETURNING *`,
      [`${tag}-CA`, `Synth Customer A ${tag}`, buRow.id, cityRow.id, `9${randDigits()}`]
    )).rows[0];
    const custB = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $5, $3, $4, TRUE) RETURNING *`,
      [`${tag}-CB`, `Synth Customer B ${tag}`, buRow.id, cityRow.id, `9${randDigits()}`]
    )).rows[0];
    created.custIds.push(custA.id, custB.id);

    const locA = await repos.serviceLocations.createLocation({ customerId: custA.id, label: 'Home A', addressText: 'Test Addr A', cityId: cityRow.id, isPrimary: true });
    const locB = await repos.serviceLocations.createLocation({ customerId: custB.id, label: 'Home B', addressText: 'Test Addr B', cityId: cityRow.id, isPrimary: true });
    created.locIds.push(locA.id, locB.id);

    console.log('\n--- Running Asset Verification DB-DEV Tests ---');

    // 1. Validation unit + placeholder checks
    await test('1. Registration validation (Indian std, BH series, rejects placeholders)', async () => {
      assert.strictEqual(avService.validateRegistrationInput('up 32 ab 1234').formatType, 'indian_standard');
      assert.strictEqual(avService.validateRegistrationInput('22BH1234AA').formatType, 'bh_series');
      assert.strictEqual(avService.validateRegistrationInput('PENDING-1').valid, false);
      assert.strictEqual(avService.validateRegistrationInput('PLATE-PENDING').valid, false);
      assert.strictEqual(avService.validateRegistrationInput('0000').valid, false);
      const unc = avService.validateRegistrationInput('UP65TEMP9');
      assert.strictEqual(unc.valid, true);
      assert.strictEqual(unc.needsFormatReview, true);
    });

    // 2. Two distinct pending vehicles on same customer (NULL registration_no, distinct IDs)
    let veh1, veh2, vehB;
    await test('2. Create two distinct pending-registration vehicles with NULL reg', async () => {
      veh1 = await repos.vehicles.createVehicle({
        customerId: custA.id, locationId: locA.id, platePending: true, registrationNo: null,
        seaterType: '5_seater', carModel: 'Hyundai Creta', carColor: 'White'
      });
      veh2 = await repos.vehicles.createVehicle({
        customerId: custA.id, locationId: locA.id, platePending: true, registrationNo: null,
        seaterType: '5_plus_seater', carModel: 'Toyota Innova', carColor: 'Silver'
      });
      assert.notStrictEqual(veh1.id, veh2.id);
      assert.strictEqual(veh1.registration_no, null);
      assert.strictEqual(veh2.registration_no, null);
      assert.strictEqual(veh1.verification_status, 'pending_registration');
      assert.strictEqual(veh2.verification_status, 'pending_registration');
      created.vehIds.push(veh1.id, veh2.id);
    });

    // Create a known-reg vehicle on Customer B for cross-customer conflict test
    const uniquePlate = `UP32AV${String(Math.floor(1000 + Math.random() * 8999))}`;
    const conflictPlate = `UP65AV${String(Math.floor(1000 + Math.random() * 8999))}`;
    vehB = await repos.vehicles.createVehicle({
      customerId: custB.id, locationId: locB.id, registrationNo: conflictPlate,
      seaterType: '5_seater', carModel: 'Maruti Swift', carColor: 'Red'
    });
    created.vehIds.push(vehB.id);

    // Create assigned service jobs for veh1 and veh2
    const job1 = (await db.query(
      `INSERT INTO public.service_jobs (customer_id, vehicle_id, location_id, service_category, asset_type, assigned_staff_id, status, scheduled_date)
       VALUES ($1, $2, $3, 'car_wash', 'vehicle', $4, 'assigned', CURRENT_DATE) RETURNING *`,
      [custA.id, veh1.id, locA.id, staff1.id]
    )).rows[0];
    const job2 = (await db.query(
      `INSERT INTO public.service_jobs (customer_id, vehicle_id, location_id, service_category, asset_type, assigned_staff_id, status, scheduled_date)
       VALUES ($1, $2, $3, 'car_wash', 'vehicle', $4, 'assigned', CURRENT_DATE) RETURNING *`,
      [custA.id, veh2.id, locA.id, staff1.id]
    )).rows[0];
    created.jobIds.push(job1.id, job2.id);

    // 3. Unrelated staff denied (IDOR check)
    await test('3. Unrelated staff cannot submit verification for unassigned job (403)', async () => {
      let errCaught = null;
      try {
        await avService.submitVehicleVerification(db, {
          staffIdOrCode: staff2.id, vehicleId: veh1.id, serviceJobId: job1.id,
          registrationNo: uniquePlate, evidenceUrl: '/uploads/test-plate.jpg',
        });
      } catch (e) { errCaught = e; }
      assert(errCaught && errCaught.statusCode === 403 && errCaught.code === 'STAFF_IDOR_FORBIDDEN', `Expected 403, got ${errCaught?.statusCode} ${errCaught?.code}`);
    });

    // 4. Assigned staff captures missing plate -> auto-verifies SAME vehicle.id, idempotent replay
    await test('4. Assigned staff captures pending plate -> auto-verifies same asset & idempotent', async () => {
      const idem = `idem-veh1-${tag}`;
      const r1 = await avService.submitVehicleVerification(db, {
        staffIdOrCode: staff1.id, vehicleId: veh1.id, serviceJobId: job1.id,
        registrationNo: uniquePlate, evidenceUrl: '/uploads/test-plate1.jpg', idempotencyKey: idem,
      });
      assert.strictEqual(r1.autoVerified, true);
      assert.strictEqual(r1.vehicle.id, veh1.id);
      assert.strictEqual(r1.vehicle.verification_status, 'verified');
      created.reqIds.push(r1.request.id);

      const r2 = await avService.submitVehicleVerification(db, {
        staffIdOrCode: staff1.id, vehicleId: veh1.id, serviceJobId: job1.id,
        registrationNo: uniquePlate, evidenceUrl: '/uploads/test-plate1.jpg', idempotencyKey: idem,
      });
      assert.strictEqual(r2.idempotentReplay, true);
      assert.strictEqual(r2.request.id, r1.request.id);

      // Verify veh2 stays independently pending!
      const checkV2 = await repos.vehicles.findById(veh2.id);
      assert.strictEqual(checkV2.registration_no, null);
      assert.strictEqual(checkV2.verification_status, 'pending_registration');
    });

    // 5. Same-customer duplicate returns duplicateSameCustomer=true & persists conflict_review
    await test('5. Same-customer duplicate registration persists conflict_review row', async () => {
      const res = await avService.submitVehicleVerification(db, {
        staffIdOrCode: staff1.id, vehicleId: veh2.id, serviceJobId: job2.id,
        registrationNo: uniquePlate, evidenceUrl: '/uploads/test-dup.jpg',
      });
      assert.strictEqual(res.duplicateSameCustomer, true);
      assert.strictEqual(res.conflictFlaggedForReview, true);
      assert.strictEqual(res.request.status, 'conflict_review');
      assert.strictEqual(res.request.conflict_scope, 'same_customer');
      created.reqIds.push(res.request.id);
    });

    // 6. Cross-customer duplicate flagged without exposing other customer info
    await test('6. Cross-customer duplicate queued in conflict_review without leaking private info', async () => {
      const res = await avService.submitVehicleVerification(db, {
        staffIdOrCode: staff1.id, vehicleId: veh2.id, serviceJobId: job2.id,
        registrationNo: conflictPlate, evidenceUrl: '/uploads/test-xdup.jpg',
      });
      assert.strictEqual(res.conflictFlaggedForReview, true);
      assert.strictEqual(res.request.conflict_scope, 'other_customer');
      assert.strictEqual(res.request.conflict_customer_name, undefined, 'Must NEVER leak other customer name to staff!');
      created.reqIds.push(res.request.id);
    });

    // 7. Verified vehicle correction requires Admin approval & optimistic revision lock
    await test('7. Verified vehicle correction queued + stale revision blocked + Admin approves', async () => {
      const corrPlate = `UP32CR${String(Math.floor(1000 + Math.random() * 8999))}`;
      const sub = await avService.submitVehicleVerification(db, {
        staffIdOrCode: staff1.id, vehicleId: veh1.id, serviceJobId: job1.id,
        registrationNo: corrPlate, reason: 'Typo corrected from RC', evidenceUrl: '/uploads/test-corr.jpg',
      });
      assert.strictEqual(sub.autoVerified, false);
      assert.strictEqual(sub.pendingAdminApproval, true);
      created.reqIds.push(sub.request.id);

      // Verify master unchanged before approval
      const before = await repos.vehicles.findById(veh1.id);
      assert.strictEqual(before.registration_normalized, avService.normalizeReg(uniquePlate));

      // Stale revision rejected
      let staleErr = null;
      try {
        await avService.reviewVerificationRequest(db, {
          requestId: sub.request.id, decision: 'approve', expectedRevision: 99, actor: 'test_admin',
        });
      } catch (e) { staleErr = e; }
      assert(staleErr && staleErr.code === 'STALE_REVISION');

      // Correct approval updates master
      const app = await avService.reviewVerificationRequest(db, {
        requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'test_admin',
      });
      assert.strictEqual(app.request.status, 'approved');
      assert.strictEqual(app.vehicle.registration_normalized, avService.normalizeReg(corrPlate));

      // Repeated approval is idempotent
      const replay = await avService.reviewVerificationRequest(db, {
        requestId: sub.request.id, decision: 'approve', actor: 'test_admin',
      });
      assert.strictEqual(replay.idempotentReplay, true);
    });

    // 8. Plate unavailable exception routes to Admin without inventing registration
    await test('8. Unavailable plate exception keeps registration NULL & routes to Admin', async () => {
      const exc = await avService.submitVehicleVerification(db, {
        staffIdOrCode: staff1.id, vehicleId: veh2.id, serviceJobId: job2.id,
        exceptionCode: 'plate_unreadable', reason: 'Plate painted over', evidenceUrl: '/uploads/test-exc.jpg',
      });
      assert.strictEqual(exc.autoVerified, false);
      assert.strictEqual(exc.request.request_kind, 'plate_unavailable_exception');
      created.reqIds.push(exc.request.id);
      const after = await repos.vehicles.findById(veh2.id);
      assert.strictEqual(after.registration_no, null);
      assert.strictEqual(after.verification_status, 'exception_pending');
    });

    // 9. Solar 20 -> 20 confirm unchanged
    let solar1, solBooking1, solJob1;
    await test('9. Solar 20->20 confirms unchanged cleanly without billing changes', async () => {
      solar1 = await repos.solarInstallations.createSolarInstallation({
        customerId: custA.id, locationId: locA.id, siteLabel: 'Roof 1', panelCount: 20, isEstimated: true,
        businessUnitId: buRow.id, cityId: cityRow.id,
      });
      created.solarIds.push(solar1.id);
      solBooking1 = (await db.query(
        `INSERT INTO public.bookings (customer_id, service_id, asset_type, solar_id, location_id, business_unit_id, city_id, total_amount, due_amount, status, commercial_status, estimated_panel_count)
         VALUES ($1, $2, 'solar', $3, $4, $5, $6, 1000, 1000, 'active', 'provisional_estimate', 20) RETURNING *`,
        [custA.id, solarSvc?.id || null, solar1.id, locA.id, buRow.id, cityRow.id]
      )).rows[0];
      created.bookingIds.push(solBooking1.id);
      solJob1 = (await db.query(
        `INSERT INTO public.service_jobs (customer_id, booking_id, solar_id, location_id, service_category, asset_type, assigned_staff_id, status, scheduled_date)
         VALUES ($1, $2, $3, $4, 'solar', 'solar', $5, 'assigned', CURRENT_DATE) RETURNING *`,
        [custA.id, solBooking1.id, solar1.id, locA.id, staff1.id]
      )).rows[0];
      created.jobIds.push(solJob1.id);

      const res = await avService.submitSolarVerification(db, {
        staffIdOrCode: staff1.id, solarId: solar1.id, serviceJobId: solJob1.id, observedPanelCount: 20,
      });
      assert.strictEqual(res.autoVerified, true);
      created.reqIds.push(res.request.id);
      const sAfter = await repos.solarInstallations.findById(solar1.id);
      assert.strictEqual(sAfter.verification_status, 'verified');
      assert.strictEqual(sAfter.is_estimated, false);
      assert.strictEqual(Number(sAfter.panel_count), 20);
    });

    // 10. Solar 20 -> 24 (no bill yet) -> Admin approves -> finalized standard_service_bill issued once
    await test('10. Solar 20->24 (no bill) creates finalized bill exactly once on approval', async () => {
      const sub = await avService.submitSolarVerification(db, {
        staffIdOrCode: staff1.id, solarId: solar1.id, serviceJobId: solJob1.id,
        observedPanelCount: 24, reason: '4 extra panels on north wing', evidenceUrl: '/uploads/sol24.jpg',
        customerAckStatus: 'accepted', customerAckNotes: 'Customer agreed verbally',
      });
      assert.strictEqual(sub.autoVerified, false);
      assert.strictEqual(sub.pendingAdminApproval, true);
      created.reqIds.push(sub.request.id);

      // Master must still be 20 until Admin approval!
      const mid = await repos.solarInstallations.findById(solar1.id);
      assert.strictEqual(Number(mid.panel_count), 20);

      const app = await avService.reviewVerificationRequest(db, {
        requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'test_admin',
      });
      assert.strictEqual(app.request.status, 'approved');
      assert.strictEqual(app.financeActionStatus, 'bill_created');
      assert(app.billingDocument?.id, 'Expected billingDocument to be issued');
      created.docIds.push(app.billingDocument.id);

      const sAfter = await repos.solarInstallations.findById(solar1.id);
      assert.strictEqual(Number(sAfter.panel_count), 24);
      const replay = await avService.reviewVerificationRequest(db, {
        requestId: sub.request.id, decision: 'approve', actor: 'test_admin',
      });
      assert.strictEqual(replay.idempotentReplay, true);
    });

    // 11. Solar 24 -> 18 on ISSUED PAID bill -> Credit Note + Customer Credit (no auto-refund!)
    await test('11. Solar decrease on paid bill issues credit note & holds excess as customer credit', async () => {
      // Simulate paid original bill
      const origDoc = (await db.query(`SELECT * FROM public.billing_documents WHERE id = $1`, [created.docIds[0]])).rows[0];
      await db.query(
        `UPDATE public.billing_documents SET allocated_amount = total_amount, outstanding_balance = 0, settlement_status = 'paid' WHERE id = $1`,
        [origDoc.id]
      );
      await db.query(`UPDATE public.bookings SET paid_amount = $2, due_amount = 0 WHERE id = $1`, [solBooking1.id, origDoc.total_amount]);

      const sub = await avService.submitSolarVerification(db, {
        staffIdOrCode: staff1.id, solarId: solar1.id, serviceJobId: solJob1.id,
        observedPanelCount: 18, reason: 'Recounted: 6 panels were actually water heaters', evidenceUrl: '/uploads/sol18.jpg',
      });
      created.reqIds.push(sub.request.id);
      const app = await avService.reviewVerificationRequest(db, {
        requestId: sub.request.id, decision: 'approve', expectedRevision: 1, actor: 'test_admin',
      });
      assert.strictEqual(app.financeActionStatus, 'customer_credit_created');
      assert(app.billingDocument?.id, 'Expected credit adjustment note');
      assert.strictEqual(app.billingDocument.adjustment_direction, 'credit');
      assert.strictEqual(app.billingDocument.parent_document_id, origDoc.id);
      created.docIds.push(app.billingDocument.id);
      if (app.customerCredit?.id) created.creditIds.push(app.customerCredit.id);

      // Original bill preserved untouched!
      const origAfter = (await db.query(`SELECT total_amount, allocated_amount, document_status FROM public.billing_documents WHERE id = $1`, [origDoc.id])).rows[0];
      assert.strictEqual(Number(origAfter.total_amount), Number(origDoc.total_amount));
      assert.strictEqual(Number(origAfter.allocated_amount), Number(origDoc.total_amount));
    });

    // 12. Legacy vehicle reconciliation report works cleanly
    await test('12. Legacy vehicle reconciliation report returns structured summary', async () => {
      const rep = await avService.getLegacyVehicleReconciliationReport(db, { scope: { isSuperadmin: true } });
      assert(rep.summary && Number.isInteger(rep.summary.total));
      assert(Array.isArray(rep.candidates));
    });

  } finally {
    // Cleanup synthetic records cleanly (respecting FK order)
    if (created.creditIds.length) await db.query(`DELETE FROM public.customer_credit_balances WHERE id = ANY($1::uuid[])`, [created.creditIds]).catch(() => {});
    if (created.reqIds.length) await db.query(`DELETE FROM public.asset_verification_requests WHERE id = ANY($1::uuid[])`, [created.reqIds]).catch(() => {});
    if (created.docIds.length) await db.query(`DELETE FROM public.billing_documents WHERE id = ANY($1::uuid[])`, [created.docIds]).catch(() => {});
    if (created.jobIds.length) await db.query(`DELETE FROM public.service_jobs WHERE id = ANY($1::uuid[])`, [created.jobIds]).catch(() => {});
    if (created.bookingIds.length) await db.query(`DELETE FROM public.bookings WHERE id = ANY($1::uuid[])`, [created.bookingIds]).catch(() => {});
    if (created.solarIds.length) {
      await db.query(`DELETE FROM public.solar_panel_count_history WHERE solar_installation_id = ANY($1::uuid[])`, [created.solarIds]).catch(() => {});
      await db.query(`DELETE FROM public.solar_installations WHERE id = ANY($1::uuid[])`, [created.solarIds]).catch(() => {});
    }
    if (created.vehIds.length) await db.query(`DELETE FROM public.vehicles WHERE id = ANY($1::uuid[])`, [created.vehIds]).catch(() => {});
    if (created.locIds.length) await db.query(`DELETE FROM public.service_locations WHERE id = ANY($1::uuid[])`, [created.locIds]).catch(() => {});
    if (created.custIds.length) await db.query(`DELETE FROM public.customers WHERE id = ANY($1::uuid[])`, [created.custIds]).catch(() => {});
    if (created.staffIds.length) await db.query(`DELETE FROM public.staff WHERE id = ANY($1::uuid[])`, [created.staffIds]).catch(() => {});
    await db.pool?.end?.().catch(() => {});
  }

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => { console.error(err); process.exit(1); });
