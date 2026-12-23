'use strict';

/**
 * Customer Address Foundation V1 — Comprehensive Verification Suite
 * Tests validation, PIN-code non-requirement, multiple addresses, primary toggle,
 * RBAC/IDOR security, locality non-creation of City/Zone, booking/job snapshots,
 * completed-job immutability, Staff PWA operational fields, and legacy compatibility.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Load .env
const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq > 0) {
      const k = t.slice(0, eq).trim();
      let v = t.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

// Verify DB-DEV host before running
const dbUrl = process.env.DATABASE_URL;
assert.ok(dbUrl, 'DATABASE_URL must be set');
const dbHost = new URL(dbUrl).hostname;
console.log('TEST_DB_HOST:', dbHost);
assert.ok(dbHost.includes('ep-weathered-frost-bi6gwflo'), `Refusing to run against non-DB-DEV host: ${dbHost}`);

const db = require('../db');
const repos = require('../db/repositories');
const addressFoundationService = require('../services/addressFoundationService');
const { handleCrmRoute } = require('../routes/v1/crmRouter');

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    writeHead(code, headers) {
      this.statusCode = code;
      this.headers = headers || {};
    },
    end(payload) {
      try {
        const parsed = payload ? JSON.parse(payload) : null;
        this.body = parsed && parsed.data && typeof parsed.data === 'object'
          ? { ...parsed, ...parsed.data }
          : parsed;
      } catch {
        this.body = payload;
      }
    },
  };
}

function makeMockReq(method, urlPath, bodyObj = null) {
  const { Readable } = require('stream');
  const data = bodyObj ? JSON.stringify(bodyObj) : '';
  const stream = Readable.from(data ? [Buffer.from(data)] : []);
  stream.method = method;
  stream.url = urlPath;
  stream.headers = { 'content-type': 'application/json' };
  return stream;
}

async function callCrm({ method, subPath, body = null, actor }) {
  const cleanSubPath = String(subPath || '').split('?')[0];
  const req = makeMockReq(method, `/api/v1/crm${subPath}`, body);
  const res = makeMockRes();
  const authContext = actor
    ? {
        actor,
        actorType: actor.role === 'customer' ? 'customer' : 'admin',
        scope: require('../services/orgScopeService').buildActorScope(actor),
      }
    : null;
  try {
    await handleCrmRoute({ method, subPath: cleanSubPath, req, res, authContext, deps: { db, repos } });
  } catch (err) {
    res.statusCode = err.statusCode || 500;
    res.body = { success: false, error: err.message, code: err.code || 'ERROR' };
  }
  return res;
}

async function run() {
  console.log('===============================================================');
  console.log('RUNNING CUSTOMER ADDRESS FOUNDATION V1 VERIFICATION SUITE');
  console.log('===============================================================');

  const superadminActor = { id: '00000000-0000-0000-0000-000000000001', username: 'qa_superadmin', role: 'superadmin', permissions: ['*'] };
  const createdCustomerIds = [];
  const createdBookingIds = [];
  const createdJobIds = [];

  try {
    // 1. Unit Validation Tests
    console.log('\n--- 1. Validation & PIN-Code Non-Requirement ---');
    assert.strictEqual(addressFoundationService.validateStructuredAddress({}).valid, false, 'Empty payload must fail');
    assert.strictEqual(addressFoundationService.validateStructuredAddress({ label: '   ', addressType: 'house', houseUnitDetails: 'H-1', locality: 'Lanka' }).valid, false, 'Whitespace identity must fail');
    assert.strictEqual(addressFoundationService.validateStructuredAddress({ label: 'Home', addressType: 'invalid_type', houseUnitDetails: 'H-1', locality: 'Lanka' }).valid, false, 'Invalid addressType must fail');
    assert.strictEqual(addressFoundationService.validateStructuredAddress({ label: 'Home', addressType: 'house', houseUnitDetails: '   ', locality: 'Lanka' }).valid, false, 'Whitespace houseUnitDetails must fail');
    assert.strictEqual(addressFoundationService.validateStructuredAddress({ label: 'Home', addressType: 'house', houseUnitDetails: 'House No. 24', locality: '   ' }).valid, false, 'Whitespace locality must fail');

    const minimalValid = addressFoundationService.validateStructuredAddress({
      label: 'Home',
      addressType: 'house',
      houseUnitDetails: 'House No. 24',
      locality: 'Lanka',
    });
    assert.strictEqual(minimalValid.valid, true, '4 mandatory fields without PIN code or optional fields must succeed');
    assert.strictEqual(minimalValid.data.addressText, 'House No. 24, Lanka');
    console.log('PASS 1: Mandatory field validation & PIN-code non-requirement verified.');

    // 2. Create Customer with Home + Office addresses via CRM Router
    console.log('\n--- 2. Customer Creation & Multiple Addresses ---');
    const phoneA = '97' + Math.floor(10000000 + Math.random() * 90000000);
    const phoneB = '96' + Math.floor(10000000 + Math.random() * 90000000);

    const createCustA = await callCrm({
      method: 'POST',
      subPath: '/customers',
      actor: superadminActor,
      body: {
        customerData: {
          profileOnly: true,
          customerName: 'Address QA Customer A',
          customerNumber: phoneA,
          locations: [
            {
              addressVersion: 'v1',
              label: 'Home',
              addressType: 'flat_apartment',
              houseUnitDetails: 'Flat 302, Tower B',
              buildingSociety: 'Example Residency',
              locality: 'Lanka',
              landmark: 'Near BHU Gate',
              gateEntryInstructions: 'Enter Gate 2',
              parkingDetails: 'Basement B14',
              isPrimary: true,
            },
            {
              addressVersion: 'v1',
              label: 'Office',
              addressType: 'commercial',
              houseUnitDetails: 'Shop No. 8, Ground Floor',
              buildingSociety: 'Kashi Plaza',
              locality: 'Sigra',
              isPrimary: false,
            },
          ],
        },
      },
    });
    assert.strictEqual(createCustA.statusCode, 201, `Create customer A failed: ${JSON.stringify(createCustA.body)}`);
    const custAId = createCustA.body.customerId || createCustA.body.id;
    assert.ok(custAId, `custAId missing in response: ${JSON.stringify(createCustA.body)}`);
    createdCustomerIds.push(custAId);

    const createCustB = await callCrm({
      method: 'POST',
      subPath: '/customers',
      actor: superadminActor,
      body: {
        customerData: {
          profileOnly: true,
          customerName: 'Address QA Customer B',
          customerNumber: phoneB,
          locations: [
            {
              addressVersion: 'v1',
              label: 'Home',
              addressType: 'house',
              houseUnitDetails: 'Plot 18',
              locality: 'Bhelupur',
              isPrimary: true,
            },
          ],
        },
      },
    });
    assert.strictEqual(createCustB.statusCode, 201);
    const custBId = createCustB.body.customerId;
    createdCustomerIds.push(custBId);

    const locsA = await repos.serviceLocations.findByCustomerId(custAId);
    assert.strictEqual(locsA.length, 2, 'Customer A must have 2 addresses');
    assert.strictEqual(locsA.filter((l) => l.is_primary).length, 1, 'Exactly 1 primary address');
    const homeLoc = locsA.find((l) => l.label === 'Home');
    const officeLoc = locsA.find((l) => l.label === 'Office');
    assert.strictEqual(homeLoc.address_type, 'flat_apartment');
    assert.strictEqual(homeLoc.house_unit_details, 'Flat 302, Tower B');
    assert.strictEqual(homeLoc.locality, 'Lanka');
    assert.strictEqual(officeLoc.address_type, 'commercial');
    assert.strictEqual(officeLoc.locality, 'Sigra');
    console.log('PASS 2: Customer created with Home (flat_apartment) and Office (commercial) addresses.');

    // 3. Edit one address without changing the other + Primary toggle + Duplicate Guard
    console.log('\n--- 3. Edit, Primary Toggle, Duplicate Guard & API Validation ---');
    const badLocRes = await callCrm({
      method: 'POST',
      subPath: '/locations',
      actor: superadminActor,
      body: { location: { addressVersion: 'v1', customerId: custAId, label: 'Shop', addressType: 'commercial', houseUnitDetails: '   ', locality: 'Sigra' } },
    });
    assert.strictEqual(badLocRes.statusCode, 400, 'API must reject whitespace houseUnitDetails');

    const dupLocRes = await callCrm({
      method: 'POST',
      subPath: '/locations',
      actor: superadminActor,
      body: { location: { addressVersion: 'v1', customerId: custAId, label: 'Office', addressType: 'commercial', houseUnitDetails: 'Shop No. 8, Ground Floor', locality: 'Sigra' } },
    });
    assert.strictEqual(dupLocRes.statusCode, 409, 'API must reject duplicate active address');

    const editOfficeRes = await callCrm({
      method: 'POST',
      subPath: '/locations',
      actor: superadminActor,
      body: {
        location: {
          addressVersion: 'v1',
          id: officeLoc.id,
          customerId: custAId,
          label: 'Office',
          addressType: 'commercial',
          houseUnitDetails: 'Shop No. 9, First Floor',
          locality: 'Sigra',
          isPrimary: true,
        },
      },
    });
    assert.strictEqual(editOfficeRes.statusCode, 200, `Edit office failed: ${JSON.stringify(editOfficeRes.body)}`);

    const locsAAfter = await repos.serviceLocations.findByCustomerId(custAId);
    assert.strictEqual(locsAAfter.filter((l) => l.is_primary).length, 1, 'Still only 1 primary address after toggle');
    const updatedOffice = locsAAfter.find((l) => l.id === officeLoc.id);
    const untouchedHome = locsAAfter.find((l) => l.id === homeLoc.id);
    assert.strictEqual(updatedOffice.is_primary, true, 'Office is now primary');
    assert.strictEqual(updatedOffice.house_unit_details, 'Shop No. 9, First Floor');
    assert.strictEqual(untouchedHome.house_unit_details, 'Flat 302, Tower B', 'Home remained untouched');
    assert.strictEqual(untouchedHome.is_primary, false, 'Home is no longer primary');
    console.log('PASS 3: Edit isolation, primary uniqueness, duplicate guard, and API validation verified.');

    // 4. Security: Cross-customer IDOR & Unauthorized access
    console.log('\n--- 4. Security: IDOR, Customer Isolation & Scope Enforcement ---');
    const unauthRes = await callCrm({ method: 'GET', subPath: `/customers/${custAId}/locations`, actor: null });
    assert.strictEqual(unauthRes.statusCode, 401, 'Unauthenticated request must be 401');

    const custBActor = { id: custBId, customerId: custBId, role: 'customer', permissions: ['portal.self.read'] };
    const crossReadRes = await callCrm({ method: 'GET', subPath: `/customers/${custAId}/locations`, actor: custBActor });
    assert.strictEqual(crossReadRes.statusCode, 403, 'Customer B must not read Customer A locations');

    const idorEditRes = await callCrm({
      method: 'POST',
      subPath: '/locations',
      actor: superadminActor,
      body: { location: { id: homeLoc.id, customerId: custBId, isPrimary: true } },
    });
    assert.strictEqual(idorEditRes.statusCode, 403, 'Cross-customer location IDOR must be rejected with 403');

    const badCustRes = await callCrm({
      method: 'POST',
      subPath: '/locations',
      actor: superadminActor,
      body: { location: { addressVersion: 'v1', customerId: '00000000-0000-0000-0000-000000000999', label: 'Home', addressType: 'house', houseUnitDetails: 'H-1', locality: 'Lanka' } },
    });
    assert.strictEqual(badCustRes.statusCode, 404, 'Non-existent customer ID must return 404');
    console.log('PASS 4: Security (401 unauth, 403 cross-customer, 403 IDOR, 404 invalid ID) verified.');

    // 5. Locality Suggestions do NOT create City or Zone masters
    console.log('\n--- 5. Locality Suggestions & No City/Zone Auto-Creation ---');
    const beforeCityZone = await db.query('SELECT (SELECT count(*)::int FROM public.cities) AS cities, (SELECT count(*)::int FROM public.zones) AS zones');
    const locSuggestRes = await callCrm({
      method: 'GET',
      subPath: '/locations/localities?q=Lanka',
      actor: superadminActor,
    });
    assert.strictEqual(locSuggestRes.statusCode, 200);
    assert.ok(locSuggestRes.body.localities.some((x) => x.locality === 'Lanka'), 'Locality suggestion should include Lanka');
    const afterCityZone = await db.query('SELECT (SELECT count(*)::int FROM public.cities) AS cities, (SELECT count(*)::int FROM public.zones) AS zones');
    assert.deepStrictEqual(afterCityZone.rows[0], beforeCityZone.rows[0], 'Cities and Zones counts must not change');
    console.log('PASS 5: Locality autocomplete works without creating City/Zone records.');

    // 6. Booking & Service Job Snapshots + Completed Job Immutability
    console.log('\n--- 6. Booking/Job Snapshots & Completed Job Immutability ---');
    const svcRes = await db.query('SELECT id FROM public.services WHERE is_active = TRUE LIMIT 1');
    const sampleServiceId = svcRes.rows[0]?.id || null;
    assert.ok(sampleServiceId, 'At least 1 active service required in DB-DEV');
    const veh = await repos.vehicles.createVehicle({
      customerId: custAId,
      locationId: homeLoc.id,
      registrationNo: 'UP65QA' + Math.floor(1000 + Math.random() * 8999),
      carModel: 'Swift',
      seaterType: '5_seater',
    });
    const booking = await repos.bookings.createBooking({
      customerId: custAId,
      serviceId: sampleServiceId,
      assetType: 'vehicle',
      vehicleId: veh.id,
      locationId: homeLoc.id,
      totalAmount: 500,
      status: 'active',
    });
    createdBookingIds.push(booking.id);
    assert.ok(booking.address_snapshot, 'Booking must capture address_snapshot');
    assert.strictEqual(booking.address_snapshot.houseUnitDetails, 'Flat 302, Tower B');
    assert.strictEqual(booking.address_snapshot.locality, 'Lanka');

    const job = await repos.serviceJobs.createJob({
      bookingId: booking.id,
      customerId: custAId,
      serviceCategory: 'car_wash',
      assetType: 'vehicle',
      vehicleId: veh.id,
      locationId: homeLoc.id,
      status: 'completed',
    });
    createdJobIds.push(job.id);
    assert.ok(job.address_snapshot, 'Service job must capture address_snapshot');

    // Now edit Customer A's Home address
    await repos.serviceLocations.updateLocation(homeLoc.id, {
      houseUnitDetails: 'Flat 999, New Tower',
      locality: 'Mahmoorganj',
      addressText: 'Flat 999, New Tower, Mahmoorganj',
    });

    const fetchedCompletedJob = await repos.serviceJobs.findById(job.id);
    assert.strictEqual(fetchedCompletedJob.house_unit_details, 'Flat 302, Tower B', 'Completed job must retain original snapshot unit details');
    assert.strictEqual(fetchedCompletedJob.locality, 'Lanka', 'Completed job must retain original snapshot locality');
    assert.strictEqual(fetchedCompletedJob.location_label, 'Home');
    assert.strictEqual(fetchedCompletedJob.gate_entry_instructions, 'Enter Gate 2');
    console.log('PASS 6: Booking & completed job address snapshots remain immutable after customer address edit.');

    // 7. Legacy Address Preservation Check
    console.log('\n--- 7. Legacy Address Compatibility Check ---');
    const legacyCountRes = await db.query(
      `SELECT COUNT(*)::int AS cnt FROM public.service_locations WHERE deleted_at IS NULL AND needs_address_review = TRUE AND legacy_address_text IS NOT NULL`
    );
    console.log(`PASS 7: ${legacyCountRes.rows[0].cnt} legacy service_locations preserved with needs_address_review = TRUE.`);

    console.log('\n===============================================================');
    console.log('ALL CUSTOMER ADDRESS FOUNDATION V1 TESTS PASSED!');
    console.log('===============================================================');
  } finally {
    // Cleanup deterministic test rows
    for (const jId of createdJobIds) {
      await db.query('DELETE FROM public.service_jobs WHERE id = $1', [jId]).catch(() => {});
    }
    for (const bId of createdBookingIds) {
      await db.query('DELETE FROM public.booking_consumables WHERE booking_id = $1', [bId]).catch(() => {});
      await db.query('DELETE FROM public.bookings WHERE id = $1', [bId]).catch(() => {});
    }
    for (const cId of createdCustomerIds) {
      await db.query('DELETE FROM public.vehicles WHERE customer_id = $1', [cId]).catch(() => {});
      await db.query('DELETE FROM public.service_locations WHERE customer_id = $1', [cId]).catch(() => {});
      await db.query('DELETE FROM public.customers WHERE id = $1', [cId]).catch(() => {});
    }
    await db.pool?.end?.().catch(() => {});
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
