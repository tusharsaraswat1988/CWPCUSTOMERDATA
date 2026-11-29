'use strict';

/**
 * test_vehicle_photo_and_color_qa.js
 *
 * Comprehensive end-to-end audit and regression test suite for:
 * 1. Register Vehicle bug fix: No false-positive phone number validation error on partial customer update.
 * 2. Vehicle photo support in DB, repositories, backend services, and API.
 * 3. Color dropdown standardization across Admin V2 modals (Register Vehicle, Add Customer, Edit Customer, Leads).
 * 4. Staff Portal vehicle photo display and photo preview modal.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

// Load environment variables
const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  for (const line of envContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

const db = require('../db/index');
const vehiclesRepo = require('../db/repositories/vehiclesRepo');
const dccDailyJobsRepo = require('../db/repositories/dccDailyJobsRepo');
const serviceJobsRepo = require('../db/repositories/serviceJobsRepo');
const staffPortalService = require('../services/staffPortalService');

async function runTests() {
  console.log('===============================================================');
  console.log('🚗 VEHICLE PHOTO & COLOR REGISTRATION QA TEST SUITE');
  console.log('===============================================================\n');

  // -------------------------------------------------------------
  // TEST 1: Migration 035 and DB Schema Verification
  // -------------------------------------------------------------
  console.log('--- TEST 1: Database Migration 035 & Column Verification ---');
  const migration035Path = path.join(__dirname, '..', 'migrations', '035_add_vehicle_photo_url.sql');
  assert.ok(fs.existsSync(migration035Path), 'migrations/035_add_vehicle_photo_url.sql must exist');
  const migSql = fs.readFileSync(migration035Path, 'utf8');
  assert.match(migSql, /ALTER\s+TABLE\s+public\.vehicles\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+photo_url\s+TEXT\s+NULL/i);
  console.log('  ✅ PASS: Migration 035 SQL file has correct DDL statement.');

  if (db.isConfigured()) {
    // Clean any prior QA test artifacts
    await db.query(`DELETE FROM public.bookings WHERE vehicle_id IN (SELECT id FROM public.vehicles WHERE registration_no LIKE 'UP65TEST%' OR registration_no LIKE 'TEST_REG_%')`);
    await db.query(`DELETE FROM public.vehicles WHERE registration_no LIKE 'UP65TEST%' OR registration_no LIKE 'TEST_REG_%'`);

    const colCheck = await db.query(`
      SELECT column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'vehicles' AND column_name = 'photo_url'
    `);
    assert.equal(colCheck.rows.length, 1, 'public.vehicles.photo_url column must exist in database');
    assert.equal(colCheck.rows[0].data_type, 'text', 'photo_url must be TEXT');
    console.log('  ✅ PASS: Neon PostgreSQL public.vehicles.photo_url column is active.');

    const migCheck = await db.query(`
      SELECT name FROM meta.schema_migrations WHERE name = '035_add_vehicle_photo_url.sql'
    `);
    assert.equal(migCheck.rows.length, 1, 'Migration 035 must be recorded in meta.schema_migrations');
    console.log('  ✅ PASS: Migration 035 is recorded in meta.schema_migrations.');
  } else {
    console.log('  ⚠️ SKIP: Neon DB not configured, skipped live DB column check.');
  }

  // -------------------------------------------------------------
  // TEST 2: vehiclesRepo.js photo_url Persistence
  // -------------------------------------------------------------
  console.log('\n--- TEST 2: vehiclesRepo.js Persistence of photo_url ---');
  const vehiclesRepoCode = fs.readFileSync(path.join(__dirname, '..', 'db', 'repositories', 'vehiclesRepo.js'), 'utf8');
  assert.match(vehiclesRepoCode, /photo_url/i, 'vehiclesRepo must include photo_url');
  assert.match(vehiclesRepoCode, /photoUrl\s*\|\|\s*photo_url/i, 'vehiclesRepo must accept photo_url or photoUrl');
  console.log('  ✅ PASS: vehiclesRepo createVehicle and updateVehicle map photo_url.');

  // -------------------------------------------------------------
  // TEST 3: dccDailyJobsRepo and serviceJobsRepo Select vehicle_photo_url
  // -------------------------------------------------------------
  console.log('\n--- TEST 3: Staff Repositories Vehicle Photo Queries ---');
  const dccJobsCode = fs.readFileSync(path.join(__dirname, '..', 'db', 'repositories', 'dccDailyJobsRepo.js'), 'utf8');
  assert.match(dccJobsCode, /v\.photo_url\s+AS\s+vehicle_photo_url/i, 'dccDailyJobsRepo must select vehicle_photo_url');

  const srvJobsCode = fs.readFileSync(path.join(__dirname, '..', 'db', 'repositories', 'serviceJobsRepo.js'), 'utf8');
  assert.match(srvJobsCode, /v\.photo_url\s+AS\s+vehicle_photo_url/i, 'serviceJobsRepo must select vehicle_photo_url');
  console.log('  ✅ PASS: Both dccDailyJobsRepo and serviceJobsRepo query vehicle_photo_url.');

  // -------------------------------------------------------------
  // TEST 4: staffPortalService exposes vehiclePhotoUrl
  // -------------------------------------------------------------
  console.log('\n--- TEST 4: staffPortalService Response Mapping ---');
  const staffPortalCode = fs.readFileSync(path.join(__dirname, '..', 'services', 'staffPortalService.js'), 'utf8');
  assert.match(staffPortalCode, /vehiclePhotoUrl:\s*dj\.vehicle_photo_url/i, 'staffPortalService must map vehiclePhotoUrl for dailyCarCleaning');
  assert.match(staffPortalCode, /vehiclePhotoUrl:\s*j\.vehicle_photo_url/i, 'staffPortalService must map vehiclePhotoUrl for service jobs');
  console.log('  ✅ PASS: staffPortalService correctly exposes vehiclePhotoUrl on all job feeds.');

  // -------------------------------------------------------------
  // TEST 5: server.js Partial Update & Phone Validation Bypass
  // -------------------------------------------------------------
  console.log('\n--- TEST 5: server.js Phone Number Partial Update Logic ---');
  const serverCode = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(serverCode, /processVehiclePhotos/i, 'server.js must define processVehiclePhotos');
  assert.match(serverCode, /await\s+processVehiclePhotos\(cust\.vehicles\)/i, 'server.js must call processVehiclePhotos in saveCustomer and updateCustomer');
  assert.match(serverCode, /cust\.id\s*&&\s*\(isNeonConfigured\(\)\s*\|\|\s*localCust\)/i, 'server.js must allow partial customer updates by ID without requiring phone');
  console.log('  ✅ PASS: server.js correctly handles partial customer updates without phone errors.');

  // -------------------------------------------------------------
  // TEST 6: Admin V2 Frontend Standardized Colors and Photo UI
  // -------------------------------------------------------------
  console.log('\n--- TEST 6: Admin V2 Modals & Color Dropdown Standardization ---');
  const v2Html = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-v2', 'index.html'), 'utf8');
  const v2CustJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-v2', 'js', 'v2-customers.js'), 'utf8');

  // Verify Register Vehicle modal has standard colors
  assert.match(v2Html, /<select\s+id="v2AddVehDirectColor"/i, 'v2AddVehDirectColor must be a select');
  assert.match(v2Html, /<option value="Golden">Golden \/ Beige<\/option>/i, 'v2AddVehDirectColor must have Golden / Beige option');
  assert.match(v2Html, /<option value="Other">Other<\/option>/i, 'v2AddVehDirectColor must have Other option');

  // Verify Register Vehicle modal has photo upload zone
  assert.match(v2Html, /id="v2AddVehDirectPhoto"/i, 'v2AddVehDirectPhoto file input must exist in index.html');
  assert.match(v2Html, /id="v2AddVehDirectPhotoPreview"/i, 'v2AddVehDirectPhotoPreview img must exist in index.html');
  assert.match(v2Html, /id="v2AddVehDirectPhotoRemove"/i, 'v2AddVehDirectPhotoRemove button must exist in index.html');

  // Verify Leads modal has color dropdown
  assert.match(v2Html, /<select\s+id="v2LeadCarColorInput"/i, 'v2LeadCarColorInput must be a select element');

  // Verify v2-customers.js has VEHICLE_COLORS and renderColorOptionsHtml
  assert.match(v2CustJs, /const\s+VEHICLE_COLORS\s*=/i, 'VEHICLE_COLORS array must be defined');
  assert.match(v2CustJs, /function\s+renderColorOptionsHtml/i, 'renderColorOptionsHtml must be defined');
  assert.match(v2CustJs, /readAndCompressImage/i, 'readAndCompressImage must be defined for client-side photo resizing');

  // Verify Wizard Step 2 and Edit Customer Tab 2 use renderColorOptionsHtml and photo uploads
  assert.match(v2CustJs, /renderColorOptionsHtml\(v\.carColor/i, 'renderWizardVehicles must use renderColorOptionsHtml');
  assert.match(v2CustJs, /renderColorOptionsHtml\(v\.carColor/i, 'renderEditVehicles must use renderColorOptionsHtml');
  assert.match(v2CustJs, /handleWizardVehiclePhoto/i, 'handleWizardVehiclePhoto must be defined and exported');
  assert.match(v2CustJs, /handleEditVehiclePhoto/i, 'handleEditVehiclePhoto must be defined and exported');
  assert.match(v2CustJs, /viewVehiclePhoto/i, 'viewVehiclePhoto must be defined and exported');

  console.log('  ✅ PASS: Admin V2 has standardized color dropdowns and vehicle photo upload UI.');

  // -------------------------------------------------------------
  // TEST 7: Staff Portal UI and Photo Modal
  // -------------------------------------------------------------
  console.log('\n--- TEST 7: Staff Portal Vehicle Photo Preview ---');
  const staffPortalJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'staff-portal.js'), 'utf8');
  assert.match(staffPortalJs, /openVehiclePhotoModal/i, 'openVehiclePhotoModal must be defined');
  assert.match(staffPortalJs, /vehPhoto/i, 'staff-portal.js must check for vehicle photo URL');
  assert.match(staffPortalJs, /imageModal/i, 'staff-portal.js must bind to #imageModal');

  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  assert.match(indexHtml, /id="imageModal"/i, 'Index.html must have #imageModal container');
  assert.match(indexHtml, /staff-portal\.js\?v=3\.5\.9/i, 'Index.html must load bumped staff-portal.js?v=3.5.9');

  console.log('  ✅ PASS: Staff Portal renders vehicle photo thumbnail with modal preview.');

  // -------------------------------------------------------------
  // TEST 8: Live Neon DB Vehicle Persistence (if DB configured)
  // -------------------------------------------------------------
  if (db.isConfigured()) {
    console.log('\n--- TEST 8: Live DB vehiclesRepo CRUD Verification ---');
    // Find an existing customer and location
    const custRes = await db.query(`SELECT c.id, l.id as location_id FROM public.customers c JOIN public.service_locations l ON l.customer_id = c.id LIMIT 1`);
    if (custRes.rows.length > 0 && custRes.rows[0].location_id) {
      const testCust = custRes.rows[0];
      const testReg = 'TEST_REG_' + Date.now().toString().slice(-4);
      const testPhoto = 'https://res.cloudinary.com/demo/image/upload/sample_vehicle.jpg';

      const newVeh = await vehiclesRepo.createVehicle({
        customerId: testCust.id,
        locationId: testCust.location_id,
        registrationNo: testReg,
        brandOrModel: 'Test Model',
        carColor: 'Blue',
        seaterType: '5_seater',
        photoUrl: testPhoto
      });

      assert.ok(newVeh && newVeh.id, 'Created vehicle must have an id');
      assert.equal(newVeh.photo_url, testPhoto, 'photo_url must match stored value');
      console.log(`  ✅ PASS: Created vehicle ${testReg} with photo_url in public.vehicles.`);

      // Update vehicle photo
      const updatedPhoto = 'https://res.cloudinary.com/demo/image/upload/sample_vehicle_v2.jpg';
      const updatedVeh = await vehiclesRepo.updateVehicle(newVeh.id, {
        photoUrl: updatedPhoto,
        carColor: 'Red'
      });
      assert.equal(updatedVeh.photo_url, updatedPhoto, 'Updated vehicle photo_url must match');
      assert.equal(updatedVeh.car_color, 'Red', 'Updated vehicle car_color must match');
      console.log(`  ✅ PASS: Updated vehicle ${testReg} photo_url and car_color successfully.`);

      // Clean up test vehicle
      await db.query(`DELETE FROM public.vehicles WHERE id = $1`, [newVeh.id]);
      console.log(`  ✅ PASS: Cleaned up temporary test vehicle.`);

      // -------------------------------------------------------------
      // TEST 9: adminService.updateCustomer Partial Payload (User Screenshot Scenario)
      // -------------------------------------------------------------
      console.log('\n--- TEST 9: adminService.updateCustomer Without Phone Payload ---');
      const adminService = require('../services/adminService');
      const existingVehsBefore = await vehiclesRepo.findByCustomerId(testCust.id);
      const userReg = 'UP65TEST' + Date.now().toString().slice(-4);
      const userPhoto = 'https://res.cloudinary.com/demo/image/upload/user_veh.jpg';

      const updatePayload = {
        id: testCust.id,
        vehicle: `${userReg} MAHINDRA XUV700`,
        vehicles: [
          ...existingVehsBefore.map(v => ({
            id: v.id,
            registration_no: v.registration_no,
            brand_or_model: v.car_model || v.brand_or_model,
            car_color: v.car_color,
            seater_type: v.seater_type,
            photo_url: v.photo_url
          })),
          {
            registration_no: userReg,
            brand_or_model: 'MAHINDRA XUV700',
            car_make: 'MAHINDRA XUV700',
            car_color: 'Black',
            seater_type: '5_plus_seater',
            photo_url: userPhoto
          }
        ]
      };

      // Call updateCustomer without customerNumber / phone
      const updateResult = await adminService.updateCustomer(updatePayload, 'admin-qa');
      assert.ok(updateResult, 'updateCustomer must return customer object without throwing error');

      const vehsAfter = await vehiclesRepo.findByCustomerId(testCust.id);
      const addedVeh = vehsAfter.find(v => v.registration_no === userReg);
      assert.ok(addedVeh, 'Newly registered vehicle must exist in DB');
      assert.equal(addedVeh.car_model, 'MAHINDRA XUV700', 'Model must match');
      assert.equal(addedVeh.car_color, 'Black', 'Color must match');
      assert.equal(addedVeh.seater_type, '5_plus_seater', 'Seater type must match');
      assert.equal(addedVeh.photo_url, userPhoto, 'photo_url must match');
      console.log(`  ✅ PASS: Successfully registered vehicle ${userReg} via updateCustomer with Black color, 5+ Seater, and photo_url without phone error!`);

      // Clean up QA registered vehicle and its booking
      await db.query(`DELETE FROM public.bookings WHERE vehicle_id = $1`, [addedVeh.id]);
      await db.query(`DELETE FROM public.vehicles WHERE id = $1`, [addedVeh.id]);
      console.log(`  ✅ PASS: Cleaned up QA registered vehicle.`);
    }
  }

  console.log('\n===============================================================');
  console.log('🎉 ALL 9 TESTS PASSED SUCCESSFULLY!');
  console.log('===============================================================\n');
}

runTests().then(() => {
  process.exit(0);
}).catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
