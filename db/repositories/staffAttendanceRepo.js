/**
 * Repository for Staff Attendance (Check-In / Check-Out) & Geofence Locations.
 */
'use strict';

const db = require('../index');
const staffTrackingRepo = require('./staffTrackingRepo');

/**
 * Evaluates a GPS coordinate against a list of admin-defined locations.
 * Returns nearest matching location, distance in meters, and geofence status.
 */
function evaluateGeofence(lat, lng, locations = [], mode = 'checkout') {
  const nLat = Number(lat);
  const nLng = Number(lng);
  const validCoords = staffTrackingRepo.isValidCoordinate(nLat, nLng);

  const applicable = (locations || []).filter((loc) => {
    if (!loc || loc.is_active === false) return false;
    return mode === 'checkin' ? Boolean(loc.applies_to_checkin) : Boolean(loc.applies_to_checkout);
  });

  if (applicable.length === 0) {
    return {
      status: 'not_configured',
      locationId: null,
      locationName: null,
      distanceMeters: null,
      radiusMeters: null
    };
  }

  if (!validCoords) {
    return {
      status: 'outside',
      locationId: applicable[0].id || null,
      locationName: applicable[0].name || null,
      distanceMeters: null,
      radiusMeters: Number(applicable[0].radius_meters || 50)
    };
  }

  let nearest = null;
  let minDistance = Infinity;
  let insideMatch = null;

  for (const loc of applicable) {
    const dist = staffTrackingRepo.calculateHaversineDistanceMeters(
      nLat,
      nLng,
      Number(loc.latitude),
      Number(loc.longitude)
    );
    const radius = Number(loc.radius_meters || 50);
    if (dist < minDistance) {
      minDistance = dist;
      nearest = loc;
    }
    if (dist <= radius && (!insideMatch || dist < insideMatch.distanceMeters)) {
      insideMatch = {
        status: 'inside',
        locationId: loc.id,
        locationName: loc.name,
        distanceMeters: dist,
        radiusMeters: radius
      };
    }
  }

  if (insideMatch) return insideMatch;

  return {
    status: 'outside',
    locationId: nearest ? nearest.id : null,
    locationName: nearest ? nearest.name : null,
    distanceMeters: Number.isFinite(minDistance) ? minDistance : null,
    radiusMeters: nearest ? Number(nearest.radius_meters || 50) : 50
  };
}

async function listLocations({ activeOnly = false, client = null } = {}) {
  const runner = client || db;
  const sql = activeOnly
    ? 'SELECT * FROM public.staff_attendance_locations WHERE is_active = TRUE ORDER BY id ASC'
    : 'SELECT * FROM public.staff_attendance_locations ORDER BY is_active DESC, id ASC';
  const res = await runner.query(sql);
  return res.rows;
}

async function upsertLocation({
  id = null,
  name,
  addressText = null,
  latitude,
  longitude,
  radiusMeters = 50,
  appliesToCheckin = false,
  appliesToCheckout = true,
  isActive = true,
  createdBy = null
}, client = null) {
  const execute = async (runner) => {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Location name is required.');
    const nLat = Number(latitude);
    const nLng = Number(longitude);
    if (!staffTrackingRepo.isValidCoordinate(nLat, nLng)) {
      throw new Error('Valid latitude and longitude are required.');
    }
    const radius = Math.max(10, Math.min(10000, parseInt(radiusMeters, 10) || 50));
    const forCheckin = Boolean(appliesToCheckin);
    const forCheckout = Boolean(appliesToCheckout);
    const active = Boolean(isActive);

    if (id) {
      // Enforce minimum 1 active Check-Out location if deactivating or removing checkout flag
      if (!active || !forCheckout) {
        const otherCheckout = await runner.query(
          'SELECT COUNT(*)::int AS cnt FROM public.staff_attendance_locations WHERE id <> $1 AND is_active = TRUE AND applies_to_checkout = TRUE',
          [id]
        );
        const wasCheckout = await runner.query(
          'SELECT is_active, applies_to_checkout FROM public.staff_attendance_locations WHERE id = $1',
          [id]
        );
        if (wasCheckout.rows[0] && wasCheckout.rows[0].is_active && wasCheckout.rows[0].applies_to_checkout && otherCheckout.rows[0].cnt === 0) {
          throw new Error('At least 1 active Check-Out location is required.');
        }
      }

      const res = await runner.query(
        `UPDATE public.staff_attendance_locations
         SET name = $2,
             address_text = $3,
             latitude = $4,
             longitude = $5,
             radius_meters = $6,
             applies_to_checkin = $7,
             applies_to_checkout = $8,
             is_active = $9,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [id, cleanName, addressText ? String(addressText).trim() : null, nLat, nLng, radius, forCheckin, forCheckout, active]
      );
      return res.rows[0] || null;
    }

    const res = await runner.query(
      `INSERT INTO public.staff_attendance_locations
         (name, address_text, latitude, longitude, radius_meters, applies_to_checkin, applies_to_checkout, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [cleanName, addressText ? String(addressText).trim() : null, nLat, nLng, radius, forCheckin, forCheckout, active, createdBy]
    );
    return res.rows[0];
  };

  return client ? execute(client) : db.withTransaction(execute);
}

async function deleteLocation(id, client = null) {
  const execute = async (runner) => {
    const cur = await runner.query('SELECT * FROM public.staff_attendance_locations WHERE id = $1', [id]);
    if (!cur.rows[0]) return false;
    if (cur.rows[0].is_active && cur.rows[0].applies_to_checkout) {
      const otherCheckout = await runner.query(
        'SELECT COUNT(*)::int AS cnt FROM public.staff_attendance_locations WHERE id <> $1 AND is_active = TRUE AND applies_to_checkout = TRUE',
        [id]
      );
      if (otherCheckout.rows[0].cnt === 0) {
        throw new Error('Cannot delete the last active Check-Out location. At least 1 Check-Out location is required.');
      }
    }
    await runner.query('DELETE FROM public.staff_attendance_locations WHERE id = $1', [id]);
    return true;
  };
  return client ? execute(client) : db.withTransaction(execute);
}

async function resolveStaffRow(staffIdOrCode, client = null) {
  const runner = client || db;
  const clean = String(staffIdOrCode || '').trim();
  if (!clean) return null;
  const res = await runner.query(
    'SELECT id, staff_code, name, primary_device_id FROM public.staff WHERE id::text = $1 OR UPPER(staff_code) = UPPER($1) LIMIT 1',
    [clean]
  );
  return res.rows[0] || null;
}

async function getTodayStatus(staffIdOrCode, istDate = null, client = null) {
  const runner = client || db;
  const staffRow = await resolveStaffRow(staffIdOrCode, runner);
  if (!staffRow) return null;
  const dateStr = istDate || staffTrackingRepo.getTodayIstDate();
  const res = await runner.query(
    'SELECT * FROM public.staff_attendance_logs WHERE staff_id = $1 AND attendance_date = $2 LIMIT 1',
    [staffRow.id, dateStr]
  );
  return res.rows[0] || null;
}

async function recordCheckIn({
  staffId,
  attendanceDate,
  photoUrl,
  latitude,
  longitude,
  accuracyMeters = null,
  deviceId = null,
  geofence = null
}, client = null) {
  const execute = async (runner) => {
    const staffRow = await resolveStaffRow(staffId, runner);
    if (!staffRow) throw new Error(`Staff ${staffId} not found.`);

    let deviceMismatch = false;
    const cleanDeviceId = deviceId ? String(deviceId).trim() : null;
    if (cleanDeviceId) {
      if (!staffRow.primary_device_id) {
        await runner.query('UPDATE public.staff SET primary_device_id = $2 WHERE id = $1', [staffRow.id, cleanDeviceId]);
      } else if (staffRow.primary_device_id !== cleanDeviceId) {
        deviceMismatch = true;
      }
    }

    const gf = geofence || { status: 'not_configured', locationId: null, locationName: null, distanceMeters: null, geofenceId: null, geofenceVersion: null, outcome: 'NOT_CONFIGURED' };
    const res = await runner.query(
      `INSERT INTO public.staff_attendance_logs (
         staff_id, attendance_date, status,
         checkin_at, checkin_photo_url, checkin_lat, checkin_lng, checkin_accuracy_m,
         checkin_device_id, checkin_device_mismatch,
         checkin_location_id, checkin_location_name, checkin_distance_m, checkin_geofence_status,
         checkin_geofence_id, checkin_geofence_version, checkin_geofence_outcome, checkin_geofence_evaluated_at
       ) VALUES (
         $1, $2, 'present',
         CURRENT_TIMESTAMP, $3, $4, $5, $6,
         $7, $8,
         $9, $10, $11, $12,
         $13::uuid, $14, $15, CURRENT_TIMESTAMP
       )
       ON CONFLICT (staff_id, attendance_date) DO UPDATE SET
         status = CASE WHEN public.staff_attendance_logs.status IN ('absent', 'on_leave') THEN 'present' ELSE public.staff_attendance_logs.status END,
         checkin_at = COALESCE(public.staff_attendance_logs.checkin_at, CURRENT_TIMESTAMP),
         checkin_photo_url = COALESCE(public.staff_attendance_logs.checkin_photo_url, EXCLUDED.checkin_photo_url),
         checkin_lat = COALESCE(public.staff_attendance_logs.checkin_lat, EXCLUDED.checkin_lat),
         checkin_lng = COALESCE(public.staff_attendance_logs.checkin_lng, EXCLUDED.checkin_lng),
         checkin_accuracy_m = COALESCE(public.staff_attendance_logs.checkin_accuracy_m, EXCLUDED.checkin_accuracy_m),
         checkin_device_id = COALESCE(public.staff_attendance_logs.checkin_device_id, EXCLUDED.checkin_device_id),
         checkin_device_mismatch = public.staff_attendance_logs.checkin_device_mismatch OR EXCLUDED.checkin_device_mismatch,
         checkin_location_id = COALESCE(public.staff_attendance_logs.checkin_location_id, EXCLUDED.checkin_location_id),
         checkin_location_name = COALESCE(public.staff_attendance_logs.checkin_location_name, EXCLUDED.checkin_location_name),
         checkin_distance_m = COALESCE(public.staff_attendance_logs.checkin_distance_m, EXCLUDED.checkin_distance_m),
         checkin_geofence_status = CASE WHEN public.staff_attendance_logs.checkin_at IS NULL THEN EXCLUDED.checkin_geofence_status ELSE public.staff_attendance_logs.checkin_geofence_status END,
         checkin_geofence_id = COALESCE(public.staff_attendance_logs.checkin_geofence_id, EXCLUDED.checkin_geofence_id),
         checkin_geofence_version = COALESCE(public.staff_attendance_logs.checkin_geofence_version, EXCLUDED.checkin_geofence_version),
         checkin_geofence_outcome = COALESCE(public.staff_attendance_logs.checkin_geofence_outcome, EXCLUDED.checkin_geofence_outcome),
         checkin_geofence_evaluated_at = COALESCE(public.staff_attendance_logs.checkin_geofence_evaluated_at, EXCLUDED.checkin_geofence_evaluated_at),
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        staffRow.id,
        attendanceDate,
        photoUrl || null,
        latitude !== null && latitude !== undefined ? Number(latitude) : null,
        longitude !== null && longitude !== undefined ? Number(longitude) : null,
        accuracyMeters !== null && accuracyMeters !== undefined ? Number(accuracyMeters) : null,
        cleanDeviceId,
        deviceMismatch,
        gf.locationId || null,
        gf.locationName || null,
        gf.distanceMeters !== null && gf.distanceMeters !== undefined ? Number(gf.distanceMeters) : null,
        gf.status || 'not_configured',
        gf.geofenceId || null,
        gf.geofenceVersion || null,
        gf.outcome || 'NOT_CONFIGURED'
      ]
    );
    return res.rows[0];
  };

  return client ? execute(client) : db.withTransaction(execute);
}

async function recordCheckOut({
  staffId,
  attendanceDate,
  photoUrl,
  latitude,
  longitude,
  accuracyMeters = null,
  deviceId = null,
  geofence = null,
  outsideConfirmed = false
}, client = null) {
  const execute = async (runner) => {
    const staffRow = await resolveStaffRow(staffId, runner);
    if (!staffRow) throw new Error(`Staff ${staffId} not found.`);

    const cleanDeviceId = deviceId ? String(deviceId).trim() : null;
    const deviceMismatch = Boolean(cleanDeviceId && staffRow.primary_device_id && staffRow.primary_device_id !== cleanDeviceId);
    const gf = geofence || { status: 'not_configured', locationId: null, locationName: null, distanceMeters: null, geofenceId: null, geofenceVersion: null, outcome: 'NOT_CONFIGURED' };

    const res = await runner.query(
      `INSERT INTO public.staff_attendance_logs (
         staff_id, attendance_date, status,
         checkout_at, checkout_photo_url, checkout_lat, checkout_lng, checkout_accuracy_m,
         checkout_device_id, checkout_device_mismatch,
         checkout_location_id, checkout_location_name, checkout_distance_m, checkout_geofence_status,
         checkout_geofence_id, checkout_geofence_version, checkout_geofence_outcome, checkout_geofence_evaluated_at,
         checkout_outside_confirmed
       ) VALUES (
         $1, $2, 'present',
         CURRENT_TIMESTAMP, $3, $4, $5, $6,
         $7, $8,
         $9, $10, $11, $12,
         $13::uuid, $14, $15, CURRENT_TIMESTAMP,
         $16
       )
       ON CONFLICT (staff_id, attendance_date) DO UPDATE SET
         checkout_at = CURRENT_TIMESTAMP,
         checkout_photo_url = EXCLUDED.checkout_photo_url,
         checkout_lat = EXCLUDED.checkout_lat,
         checkout_lng = EXCLUDED.checkout_lng,
         checkout_accuracy_m = EXCLUDED.checkout_accuracy_m,
         checkout_device_id = EXCLUDED.checkout_device_id,
         checkout_device_mismatch = EXCLUDED.checkout_device_mismatch,
         checkout_location_id = EXCLUDED.checkout_location_id,
         checkout_location_name = EXCLUDED.checkout_location_name,
         checkout_distance_m = EXCLUDED.checkout_distance_m,
         checkout_geofence_status = EXCLUDED.checkout_geofence_status,
         checkout_geofence_id = EXCLUDED.checkout_geofence_id,
         checkout_geofence_version = EXCLUDED.checkout_geofence_version,
         checkout_geofence_outcome = EXCLUDED.checkout_geofence_outcome,
         checkout_geofence_evaluated_at = EXCLUDED.checkout_geofence_evaluated_at,
         checkout_outside_confirmed = EXCLUDED.checkout_outside_confirmed,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        staffRow.id,
        attendanceDate,
        photoUrl || null,
        latitude !== null && latitude !== undefined ? Number(latitude) : null,
        longitude !== null && longitude !== undefined ? Number(longitude) : null,
        accuracyMeters !== null && accuracyMeters !== undefined ? Number(accuracyMeters) : null,
        cleanDeviceId,
        deviceMismatch,
        gf.locationId || null,
        gf.locationName || null,
        gf.distanceMeters !== null && gf.distanceMeters !== undefined ? Number(gf.distanceMeters) : null,
        gf.status || 'not_configured',
        gf.geofenceId || null,
        gf.geofenceVersion || null,
        gf.outcome || 'NOT_CONFIGURED',
        Boolean(outsideConfirmed)
      ]
    );
    return res.rows[0];
  };

  return client ? execute(client) : db.withTransaction(execute);
}

async function queryAttendanceLogs({
  startDate,
  endDate,
  staffId = null,
  geofenceFilter = 'all',
  client = null
} = {}) {
  const runner = client || db;
  const params = [startDate, endDate];
  const where = ['l.attendance_date BETWEEN $1 AND $2'];

  if (staffId && staffId !== 'all') {
    params.push(staffId);
    where.push(`(s.id::text = $${params.length} OR UPPER(s.staff_code) = UPPER($${params.length}))`);
  }
  if (geofenceFilter === 'outside') {
    where.push(`(l.checkout_geofence_status = 'outside' OR l.checkin_geofence_status = 'outside')`);
  } else if (geofenceFilter === 'device_mismatch') {
    where.push(`(l.checkin_device_mismatch = TRUE OR l.checkout_device_mismatch = TRUE)`);
  }

  const sql = `
    SELECT
      l.*,
      s.staff_code AS staff_code,
      s.name AS staff_name,
      s.phone AS staff_phone,
      s.designation_id AS staff_designation_id,
      s.primary_device_id AS staff_primary_device_id,
      s.status AS staff_active
    FROM public.staff_attendance_logs l
    JOIN public.staff s ON s.id = l.staff_id
    WHERE ${where.join(' AND ')}
    ORDER BY l.attendance_date DESC, s.name ASC
  `;
  const res = await runner.query(sql, params);
  return res.rows;
}

async function updateAttendanceStatus({
  staffId,
  attendanceDate,
  status,
  adminNote = null,
  updatedBy = null
}, client = null) {
  const runner = client || db;
  const staffRow = await resolveStaffRow(staffId, runner);
  if (!staffRow) throw new Error(`Staff ${staffId} not found.`);
  const allowed = ['present', 'half_day', 'absent', 'on_leave', 'weekly_off'];
  if (!allowed.includes(status)) {
    throw new Error(`Invalid attendance status: ${status}`);
  }
  const res = await runner.query(
    `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, status, admin_note, updated_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (staff_id, attendance_date) DO UPDATE SET
       status = EXCLUDED.status,
       admin_note = COALESCE(EXCLUDED.admin_note, public.staff_attendance_logs.admin_note),
       updated_by = EXCLUDED.updated_by,
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [staffRow.id, attendanceDate, status, adminNote ? String(adminNote).trim() : null, updatedBy]
  );
  return res.rows[0];
}

module.exports = {
  evaluateGeofence,
  listLocations,
  upsertLocation,
  deleteLocation,
  getTodayStatus,
  recordCheckIn,
  recordCheckOut,
  queryAttendanceLogs,
  updateAttendanceStatus
};
