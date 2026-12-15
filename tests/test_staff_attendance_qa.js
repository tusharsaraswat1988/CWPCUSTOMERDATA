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
assert.strictEqual(typeof staffAttendanceService.resolveMapsUrl, 'function');

// 5. Google Maps URL coordinate extraction across all common formats
const c1 = staffAttendanceService.extractCoordsFromMapsUrl('https://www.google.com/maps/place/Sigra/@25.32007,82.98719,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d25.3200712!4d82.9871945');
assert.deepStrictEqual(c1, { latitude: 25.3200712, longitude: 82.9871945 }, 'Should prefer !3d!4d pin coords');

const c2 = staffAttendanceService.extractCoordsFromMapsUrl('https://maps.google.com/?q=25.29375,82.99800');
assert.deepStrictEqual(c2, { latitude: 25.29375, longitude: 82.998 }, 'Should parse ?q=lat,lng');

const c3 = staffAttendanceService.extractCoordsFromMapsUrl('https://www.google.com/maps/search/25.3176,+82.9739');
assert.deepStrictEqual(c3, { latitude: 25.3176, longitude: 82.9739 }, 'Should parse /search/lat,+lng');

const c4 = staffAttendanceService.extractCoordsFromMapsUrl('https://www.google.com/maps/search/?api=1&query=25.3176%2C82.9739');
assert.deepStrictEqual(c4, { latitude: 25.3176, longitude: 82.9739 }, 'Should parse URL-encoded query=lat%2Clng');

const c5 = staffAttendanceService.extractCoordsFromMapsUrl('25.32007, 82.98719');
assert.deepStrictEqual(c5, { latitude: 25.32007, longitude: 82.98719 }, 'Should parse raw lat, lng');

console.log('ALL STAFF ATTENDANCE QA TESTS PASSED!');
