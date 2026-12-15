'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// 1. Package editor must NOT default non-DCC package items to 'daily'
const seePkgs = read('public/admin-v2/js/v2-see-packages.js');
assert(
  !/frequencyId:\s*'daily'/.test(seePkgs),
  'v2-see-packages.js must not hardcode frequencyId: "daily" for new/empty benefit rows'
);
assert(
  !/it\.frequency\s*\|\|\s*'daily'/.test(seePkgs),
  'v2-see-packages.js must not default missing frequency to "daily" on package activate'
);

// 2. Booking workstation must NOT classify explicit non-DCC categories as DCC solely from frequency
const v2Bookings = read('public/admin-v2/js/v2-bookings.js');
assert(
  v2Bookings.includes("(!resolvedCat && (b.frequency === 'daily' || b.frequency === 'alternate'))"),
  'v2-bookings.js adaptCentralBooking must guard frequency fallback with !resolvedCat'
);
assert(
  v2Bookings.includes("(!resolved && (b.frequency === 'daily' || b.frequency === 'alternate'))"),
  'v2-bookings.js inferBookingCategory must guard frequency fallback with !resolved'
);
assert(
  v2Bookings.includes("(!pkg.includes_dcc && (rawItemFreq === 'daily' || rawItemFreq === 'alternate')) ? 'one_time'"),
  'v2-bookings.js syncEditBookingModeUi must sanitize daily/alternate on non-DCC packages'
);

// 3. Backend repositories must NOT misclassify non-DCC services/packages as DCC
const bookingsRepo = read('db/repositories/bookingsRepo.js');
assert(
  bookingsRepo.includes("b.service_id IS NULL") && bookingsRepo.includes("b.package_id IS NULL"),
  'bookingsRepo.js SQL predicates must only use frequency fallback when service_id and package_id are NULL'
);

const bookingConsumablesRepo = read('db/repositories/bookingConsumablesRepo.js');
assert(
  bookingConsumablesRepo.includes("const freq = (rawFreq === 'daily' || rawFreq === 'alternate') ? 'one_time' : rawFreq;"),
  'bookingConsumablesRepo.js resolveCadence must sanitize daily/alternate for non-DCC categories'
);

const catalogRepo = read('db/repositories/catalogRepo.js');
assert(
  catalogRepo.includes("svcCatRes.rows[0].category !== 'dcc'"),
  'catalogRepo.js savePackage must sanitize daily/alternate on non-DCC service items'
);

// 4. Backend services & server booking creation must guard frequency fallback with hasDcc / booking_category
const adminService = read('services/adminService.js');
assert(
  adminService.includes("if (s.booking_category && s.booking_category !== 'dcc') return false;"),
  'adminService.js isDccCentralBooking must never misclassify explicit non-DCC booking_category'
);
assert(
  adminService.includes("(!hasDcc && (rawFreq === 'daily' || rawFreq === 'alternate')) ? 'one_time' : rawFreq"),
  'adminService.js createConversionBooking must sanitize daily/alternate when !hasDcc'
);

const serverJs = read('server.js');
assert(
  serverJs.includes("(!hasDcc && (rawFreq === 'daily' || rawFreq === 'alternate')) ? 'one_time' : rawFreq"),
  'server.js createBooking must sanitize daily/alternate when !hasDcc'
);

// 5. Migration 048 exists and repairs all 3 tables idempotently
const mig048 = read('migrations/048_fix_non_dcc_package_frequency.sql');
assert(mig048.includes('UPDATE public.package_items'), 'Migration 048 must repair package_items');
assert(mig048.includes('UPDATE public.bookings'), 'Migration 048 must repair bookings');
assert(mig048.includes('UPDATE public.booking_consumables'), 'Migration 048 must repair booking_consumables');

// 6. Cache-busting query params bumped in public/admin-v2/index.html
const indexHtml = read('public/admin-v2/index.html');
assert(indexHtml.includes('v2-bookings.js?v=2.3.32'), 'index.html must bump v2-bookings.js version');
assert(indexHtml.includes('v2-see-packages.js?v=2.3.5'), 'index.html must bump v2-see-packages.js version');

// 7. Behavioral check on resolveCadence via indirect module check
const { _resolveCadence } = require('../db/repositories/bookingConsumablesRepo');
if (typeof _resolveCadence === 'function') {
  const res = _resolveCadence('car_wash', 'daily', 4, '2026-12-15', '2027-06-13');
  assert.strictEqual(res.cadenceMode, 'credit_pack');
  assert.strictEqual(res.frequency, 'one_time');
  assert.strictEqual(res.intervalDays, 45);
}

console.log('ALL NON-DCC PACKAGE FREQUENCY QA CHECKS PASSED');
