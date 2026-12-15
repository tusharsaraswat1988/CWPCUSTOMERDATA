'use strict';

const assert = require('assert');
const staffAttendanceRepo = require('../db/repositories/staffAttendanceRepo');
const staffAttendanceService = require('../services/staffAttendanceService');

console.log('Running Staff Attendance & Geofence QA Tests...');

// 1. Check-In with 0 configured locations -> not_configured
const checkinNoLoc = staffAttendanceRepo.evaluateGeofence(
  28.6139,
  77.2090,
  [{ id: 1, name: 'HQ', latitude: 28.6139, longitude: 77.2090, radius_meters: 50, applies_to_checkin: false, applies_to_checkout: true, is_active: true }],
  'checkin'
);
assert.strictEqual(checkinNoLoc.status, 'not_configured', 'Check-in with 0 checkin locations should return not_configured');

// 2. Check-Out within 50m -> inside
const checkoutInside = staffAttendanceRepo.evaluateGeofence(
  28.6140,
  77.2091,
  [{ id: 1, name: 'HQ', latitude: 28.6139, longitude: 77.2090, radius_meters: 50, applies_to_checkin: false, applies_to_checkout: true, is_active: true }],
  'checkout'
);
assert.strictEqual(checkoutInside.status, 'inside', 'Point ~15m away should be inside 50m radius');
assert.ok(checkoutInside.distanceMeters <= 50, 'Distance should be <= 50m');

// 3. Check-Out beyond 50m -> outside with exact distance
const checkoutOutside = staffAttendanceRepo.evaluateGeofence(
  28.6180,
  77.2090,
  [{ id: 1, name: 'HQ', latitude: 28.6139, longitude: 77.2090, radius_meters: 50, applies_to_checkin: false, applies_to_checkout: true, is_active: true }],
  'checkout'
);
assert.strictEqual(checkoutOutside.status, 'outside', 'Point ~455m away should be outside 50m radius');
assert.ok(checkoutOutside.distanceMeters > 400, 'Distance should be > 400m');
assert.strictEqual(checkoutOutside.locationName, 'HQ');

// 4. Service validation checks
assert.strictEqual(typeof staffAttendanceService.getStaffAttendanceStatus, 'function');
assert.strictEqual(typeof staffAttendanceService.submitStaffCheckIn, 'function');
assert.strictEqual(typeof staffAttendanceService.submitStaffCheckOut, 'function');
assert.strictEqual(typeof staffAttendanceService.adminSaveAttendanceLocation, 'function');
assert.strictEqual(typeof staffAttendanceService.adminDeleteAttendanceLocation, 'function');
assert.strictEqual(typeof staffAttendanceService.adminGetStaffAttendance, 'function');
assert.strictEqual(typeof staffAttendanceService.adminUpdateAttendanceStatus, 'function');

console.log('ALL STAFF ATTENDANCE QA TESTS PASSED!');
