/**
 * WS-05 Unit Tests: Geofence Validation, Haversine Math, Scope Precedence & Fail-Closed Outcomes
 */
'use strict';

const assert = require('assert');
const geofenceService = require('../services/geofenceService');
const staffTrackingRepo = require('../db/repositories/staffTrackingRepo');

function run() {
  console.log('=== WS-05 Geofence Unit Tests ===');

  // 1. Valid coordinates & config input
  const valid = geofenceService.validateGeofenceConfigInput({
    name: 'Varanasi HQ',
    businessUnitId: '11111111-1111-1111-1111-111111111111',
    latitude: 25.3176,
    longitude: 82.9739,
    radiusMeters: 150,
    maxAccuracyMeters: 80,
    reason: 'Initial setup'
  });
  assert.strictEqual(valid.name, 'Varanasi HQ');
  assert.strictEqual(valid.radiusMeters, 150);

  // 2. Invalid latitude
  assert.throws(() => geofenceService.validateGeofenceConfigInput({
    name: 'Bad Lat', businessUnitId: '11111111-1111-1111-1111-111111111111',
    latitude: 91, longitude: 82.9, radiusMeters: 100, reason: 'test'
  }), /Latitude must be between -90 and \+90/);
  assert.throws(() => geofenceService.validateGeofenceConfigInput({
    name: 'Bad Lat 2', businessUnitId: '11111111-1111-1111-1111-111111111111',
    latitude: -90.1, longitude: 82.9, radiusMeters: 100, reason: 'test'
  }), /Latitude must be between -90 and \+90/);

  // 3. Invalid longitude
  assert.throws(() => geofenceService.validateGeofenceConfigInput({
    name: 'Bad Lng', businessUnitId: '11111111-1111-1111-1111-111111111111',
    latitude: 25.3, longitude: 181, radiusMeters: 100, reason: 'test'
  }), /Longitude must be between -180 and \+180/);
  assert.throws(() => geofenceService.validateGeofenceConfigInput({
    name: 'Null Island', businessUnitId: '11111111-1111-1111-1111-111111111111',
    latitude: 0, longitude: 0, radiusMeters: 100, reason: 'test'
  }), /Null-island/);

  // 4 & 5. Negative & invalid radius
  assert.throws(() => geofenceService.validateGeofenceConfigInput({
    name: 'Neg Rad', businessUnitId: '11111111-1111-1111-1111-111111111111',
    latitude: 25.3, longitude: 82.9, radiusMeters: -10, reason: 'test'
  }), /Radius must be a positive integer/);
  assert.throws(() => geofenceService.validateGeofenceConfigInput({
    name: 'Zero Rad', businessUnitId: '11111111-1111-1111-1111-111111111111',
    latitude: 25.3, longitude: 82.9, radiusMeters: 0, reason: 'test'
  }), /Radius must be a positive integer/);
  assert.throws(() => geofenceService.validateGeofenceConfigInput({
    name: 'Float Rad', businessUnitId: '11111111-1111-1111-1111-111111111111',
    latitude: 25.3, longitude: 82.9, radiusMeters: 12.5, reason: 'test'
  }), /Radius must be a positive integer/);

  // Invalid effective range
  assert.throws(() => geofenceService.validateGeofenceConfigInput({
    name: 'Bad Range', businessUnitId: '11111111-1111-1111-1111-111111111111',
    latitude: 25.3, longitude: 82.9, radiusMeters: 100,
    effectiveFrom: '2026-12-20T00:00:00Z',
    effectiveUntil: '2026-12-19T00:00:00Z',
    reason: 'test'
  }), /Effective Until must be strictly after Effective From/);

  const buId = 'bu-1';
  const cityId = 'city-1';
  const zoneId = 'zone-1';
  const baseConfig = {
    id: 'gf-bu',
    name: 'BU Office',
    business_unit_id: buId,
    city_id: null,
    zone_id: null,
    latitude: 25.3176,
    longitude: 82.9739,
    radius_meters: 100,
    max_accuracy_meters: 50,
    applies_to_checkin: true,
    applies_to_checkout: true,
    status: 'active',
    effective_from: '2026-01-01T00:00:00Z',
    effective_until: null,
    version: 1
  };
  const staffScope = { businessUnitId: buId, cityId, zoneId };

  // 6. Inside geofence
  const inside = geofenceService.evaluateGeofenceEvidence({
    configs: [baseConfig],
    staffScope,
    latitude: 25.31765,
    longitude: 82.97395,
    accuracyMeters: 20,
    mode: 'checkin'
  });
  assert.strictEqual(inside.outcome, 'GPS_VERIFIED');
  assert.strictEqual(inside.status, 'inside');
  assert.strictEqual(inside.isVerified, true);
  assert.strictEqual(inside.shouldReject, false);

  // 7. Outside geofence
  const outside = geofenceService.evaluateGeofenceEvidence({
    configs: [baseConfig],
    staffScope,
    latitude: 25.3250,
    longitude: 82.9800,
    accuracyMeters: 15,
    mode: 'checkin'
  });
  assert.strictEqual(outside.outcome, 'OUTSIDE_GEOFENCE');
  assert.strictEqual(outside.status, 'outside');
  assert.strictEqual(outside.shouldReject, true);

  // 8. Exactly on radius boundary
  // Calculate a point ~100m north (0.00089932 deg lat ~ 100m)
  const dLat = 100 / 111319.9;
  const distExact = staffTrackingRepo.calculateHaversineDistanceMeters(25.3176, 82.9739, 25.3176 + dLat, 82.9739);
  const boundaryCfg = { ...baseConfig, radius_meters: Math.ceil(distExact) };
  const onBoundary = geofenceService.evaluateGeofenceEvidence({
    configs: [boundaryCfg],
    staffScope,
    latitude: 25.3176 + dLat,
    longitude: 82.9739,
    accuracyMeters: 10,
    mode: 'checkin'
  });
  assert.strictEqual(onBoundary.outcome, 'GPS_VERIFIED');

  // 9. Poor GPS accuracy
  const poorAcc = geofenceService.evaluateGeofenceEvidence({
    configs: [baseConfig],
    staffScope,
    latitude: 25.3176,
    longitude: 82.9739,
    accuracyMeters: 120,
    mode: 'checkin'
  });
  assert.strictEqual(poorAcc.outcome, 'LOCATION_INACCURATE');
  assert.strictEqual(poorAcc.status, 'location_inaccurate');
  assert.strictEqual(poorAcc.shouldReject, true);

  // 10. Missing GPS
  const missingGps = geofenceService.evaluateGeofenceEvidence({
    configs: [baseConfig],
    staffScope,
    latitude: null,
    longitude: null,
    accuracyMeters: null,
    mode: 'checkin'
  });
  assert.strictEqual(missingGps.outcome, 'LOCATION_UNAVAILABLE');
  assert.strictEqual(missingGps.status, 'location_unavailable');
  assert.strictEqual(missingGps.shouldReject, true);

  // 11. Invalid accuracy & invalid coordinates
  const badAcc = geofenceService.evaluateGeofenceEvidence({
    configs: [baseConfig],
    staffScope,
    latitude: 25.3176,
    longitude: 82.9739,
    accuracyMeters: -5,
    mode: 'checkin'
  });
  assert.strictEqual(badAcc.outcome, 'INVALID_LOCATION');
  assert.strictEqual(badAcc.shouldReject, true);

  const badCoords = geofenceService.evaluateGeofenceEvidence({
    configs: [baseConfig],
    staffScope,
    latitude: 95,
    longitude: 82.9739,
    accuracyMeters: 10,
    mode: 'checkin'
  });
  assert.strictEqual(badCoords.outcome, 'INVALID_LOCATION');

  // 12. Haversine calculation accuracy (~111.19 km per degree latitude)
  const hav = staffTrackingRepo.calculateHaversineDistanceMeters(25.0, 82.0, 26.0, 82.0);
  assert(hav > 111000 && hav < 111400, `Expected ~111195m, got ${hav}`);

  // 13. Scope precedence: Zone > City > BU
  const cityConfig = { ...baseConfig, id: 'gf-city', name: 'City Office', city_id: cityId, radius_meters: 200 };
  const zoneConfig = { ...baseConfig, id: 'gf-zone', name: 'Zone Hub', city_id: cityId, zone_id: zoneId, radius_meters: 300 };
  const resolvedZone = geofenceService.resolveApplicableGeofence([baseConfig, cityConfig, zoneConfig], staffScope);
  assert.strictEqual(resolvedZone.resolution, 'matched');
  assert.strictEqual(resolvedZone.scopeLevel, 'zone');
  assert.strictEqual(resolvedZone.config.id, 'gf-zone');

  const resolvedCity = geofenceService.resolveApplicableGeofence([baseConfig, cityConfig], staffScope);
  assert.strictEqual(resolvedCity.resolution, 'matched');
  assert.strictEqual(resolvedCity.scopeLevel, 'city');
  assert.strictEqual(resolvedCity.config.id, 'gf-city');

  // 14. Conflicting configurations at same level -> CONFIG_CONFLICT (no fallback to BU)
  const zoneConfig2 = { ...zoneConfig, id: 'gf-zone-2', name: 'Zone Hub 2' };
  const conflict = geofenceService.evaluateGeofenceEvidence({
    configs: [baseConfig, zoneConfig, zoneConfig2],
    staffScope,
    latitude: 25.3176,
    longitude: 82.9739,
    accuracyMeters: 10
  });
  assert.strictEqual(conflict.outcome, 'CONFIG_CONFLICT');
  assert.strictEqual(conflict.status, 'config_conflict');
  assert.strictEqual(conflict.shouldReject, true);

  // 15. Expired configuration -> NOT_CONFIGURED
  const expiredCfg = { ...baseConfig, effective_until: '2020-01-01T00:00:00Z' };
  const expiredRes = geofenceService.evaluateGeofenceEvidence({
    configs: [expiredCfg],
    staffScope,
    latitude: 25.3176,
    longitude: 82.9739,
    accuracyMeters: 10
  });
  assert.strictEqual(expiredRes.outcome, 'NOT_CONFIGURED');
  assert.strictEqual(expiredRes.isVerified, false);

  // 16. Inactive configuration -> NOT_CONFIGURED
  const inactiveCfg = { ...baseConfig, status: 'inactive' };
  const inactiveRes = geofenceService.evaluateGeofenceEvidence({
    configs: [inactiveCfg],
    staffScope,
    latitude: 25.3176,
    longitude: 82.9739,
    accuracyMeters: 10
  });
  assert.strictEqual(inactiveRes.outcome, 'NOT_CONFIGURED');

  // 17. Missing configuration -> NOT_CONFIGURED
  const missingRes = geofenceService.evaluateGeofenceEvidence({
    configs: [],
    staffScope,
    latitude: 25.3176,
    longitude: 82.9739,
    accuracyMeters: 10
  });
  assert.strictEqual(missingRes.outcome, 'NOT_CONFIGURED');
  assert.strictEqual(missingRes.status, 'not_configured');
  assert.strictEqual(missingRes.isVerified, false);

  console.log('ALL 17 UNIT TEST SCENARIOS PASSED.');
}

run();
