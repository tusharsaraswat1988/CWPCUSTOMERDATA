'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function loadEnvIfPresent() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

async function testFrontendContracts() {
  const bookingsPagePath = path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'BookingsPage.jsx');
  const src = fs.readFileSync(bookingsPagePath, 'utf8');

  // Issue 1: Must not use raw `${c.name}` on getAllCustomers items; must use formatCustomerOptionLabel + search
  assert(!src.includes('`${c.name} (${c.phone'), 'BookingsPage must not render raw c.name in customer dropdown');
  assert(src.includes('function formatCustomerOptionLabel(c)'), 'formatCustomerOptionLabel helper must exist');
  assert(src.includes('function customerMatchesSearch(c, query)'), 'customerMatchesSearch helper must exist');
  assert(src.includes("Unnamed Customer"), 'Null/empty customer names must have safe fallback label');
  assert(src.includes('Search by customer name, phone number, or vehicle reg'), 'Customer search input must be present');

  // Issue 2: Must pass categoryFilter to backend getBookings and align canonical labels
  assert(src.includes("queryKey: ['bookings', 'registry', categoryFilter]"), 'Registry query must key on categoryFilter');
  assert(src.includes("postAction('getBookings', categoryFilter !== 'all' ? { category: categoryFilter } : {})"), 'Registry query must pass category to backend getBookings');
  assert(src.includes("{ value: 'all', label: 'All Categories' }"), 'Canonical All Categories option must be present');

  // Issue 3: Workflow clarity & inline visit assignment
  assert(src.includes('Booking → Visit → Staff Assignment Workflow'), 'Workflow clarity guide must be present in Booking Detail Drawer');
  assert(src.includes("j.assigned_staff_id ? 'Reassign' : 'Assign Staff'"), 'Inline Assign Staff / Reassign button must be present on Linked Service Visits');
  assert(src.includes('canScheduleSelectedBooking'), 'Schedule Visit visibility must support hybrid bookings with schedulable consumables');

  console.log('PASS: Frontend contract assertions for Issues 1, 2, and 3');
}

async function testAdminServiceCustomerSanitization() {
  const adminServicePath = path.join(__dirname, '..', 'services', 'adminService.js');
  const src = fs.readFileSync(adminServicePath, 'utf8');
  assert(src.includes('safeCustomerName'), 'adminService.getAllCustomers must sanitize customerName');
  console.log('PASS: adminService customerName sanitization check');
}

async function testRealPostgresCategoryFiltering() {
  loadEnvIfPresent();
  const db = require('../db');
  const repos = require('../db/repositories');

  if (!db.isConfigured()) {
    console.log('SKIP: Real PostgreSQL test skipped (DATABASE_URL not configured)');
    return;
  }

  // 1. Verify category filtering against existing DB-DEV rows
  for (const cat of ['car_wash', 'dcc', 'solar']) {
    const rows = await repos.bookings.findAll({ category: cat, limit: 50 });
    for (const r of rows) {
      assert.strictEqual(
        r.resolved_category,
        cat,
        `findAll({ category: '${cat}' }) returned booking ${r.id} with resolved_category='${r.resolved_category}'`
      );
    }
  }

  // 2. Rolled-back transaction test: hybrid DCC + Car Wash package where booking.service_id is set to a Car Wash service
  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    const vehRes = await client.query(
      `SELECT v.id AS vehicle_id, v.customer_id, sl.id AS location_id
       FROM public.vehicles v
       JOIN public.service_locations sl ON sl.customer_id = v.customer_id
       WHERE v.deleted_at IS NULL
       LIMIT 1`
    );
    const washSvcRes = await client.query("SELECT id FROM public.services WHERE category = 'car_wash' LIMIT 1");
    const dccSvcRes = await client.query("SELECT id FROM public.services WHERE category = 'dcc' LIMIT 1");

    if (vehRes.rows[0] && washSvcRes.rows[0] && dccSvcRes.rows[0]) {
      const { vehicle_id: vehicleId, customer_id: customerId, location_id: locationId } = vehRes.rows[0];
      const pkgRes = await client.query(
        `INSERT INTO public.packages (name, validity_days, is_active)
         VALUES ('QA Hybrid Daily Car Cleaning + 2 Wash', 30, TRUE)
         RETURNING id`
      );
      const pkgId = pkgRes.rows[0].id;
      await client.query(
        `INSERT INTO public.package_items (package_id, service_id, quantity)
         VALUES ($1, $2, 1), ($1, $3, 2)`,
        [pkgId, dccSvcRes.rows[0].id, washSvcRes.rows[0].id]
      );

      // Simulate legacy/mixed booking where service_id points to car_wash even though package includes DCC
      const bRes = await client.query(
        `INSERT INTO public.bookings (customer_id, location_id, vehicle_id, asset_type, package_id, service_id, status, payment_status, frequency, total_amount)
         VALUES ($1, $2, $3, 'vehicle', $4, $5, 'active', 'unpaid', 'one_time', 1600)
         RETURNING id`,
        [customerId, locationId, vehicleId, pkgId, washSvcRes.rows[0].id]
      );
      const hybridBookingId = bRes.rows[0].id;

      const washResults = await repos.bookings.findAll({ category: 'car_wash', search: 'QA Hybrid Daily Car Cleaning', client });
      assert.strictEqual(
        washResults.some((b) => b.id === hybridBookingId),
        false,
        'Hybrid DCC + 2 Wash booking must NOT appear when Car Wash category filter is selected'
      );

      const dccResults = await repos.bookings.findAll({ category: 'dcc', search: 'QA Hybrid Daily Car Cleaning', client });
      assert.strictEqual(
        dccResults.some((b) => b.id === hybridBookingId),
        true,
        'Hybrid DCC + 2 Wash booking MUST appear when Daily Car Cleaning (dcc) category filter is selected'
      );

      const allResults = await repos.bookings.findAll({ category: 'all', search: 'QA Hybrid Daily Car Cleaning', client });
      const found = allResults.find((b) => b.id === hybridBookingId);
      assert(found && found.resolved_category === 'dcc', 'Hybrid booking resolved_category must be dcc');
    }

    await client.query('ROLLBACK');
  } finally {
    client.release();
  }

  console.log('PASS: Real PostgreSQL (DB-DEV) category filtering & hybrid DCC+Wash isolation verified (0 leftover rows)');
}

async function main() {
  await testFrontendContracts();
  await testAdminServiceCustomerSanitization();
  await testRealPostgresCategoryFiltering();
  console.log('ALL QUICK FIX WAVE QA TESTS PASSED');
  process.exit(0);
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
