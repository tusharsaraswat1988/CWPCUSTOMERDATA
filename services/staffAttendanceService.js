/**
 * Staff Attendance Service
 * Handles daily Check-In / Check-Out, live photo upload, Haversine geofence evaluation,
 * device ID mismatch tracking, and Admin V2 attendance & location management.
 */
'use strict';

const repos = require('../db/repositories');
const staffTrackingRepo = require('../db/repositories/staffTrackingRepo');
const { createGeofencePgRepo } = require('../db/repositories/geofencePgRepo');
const geofenceService = require('./geofenceService');
const defaultDb = require('../db');
const { createPgIdempotencyStore, executeIdempotent } = require('./idempotencyService');
const { createWorkforcePgRepo } = require('../db/repositories/workforcePgRepo');

function resolveAttendanceIdempotencyStore(idempotencyStore = null, db = defaultDb) {
  if (idempotencyStore) return idempotencyStore;
  if (db && typeof db.isConfigured === 'function' && db.isConfigured()) {
    return createPgIdempotencyStore({ db });
  }
  return null;
}

function getTodayIstDate() {
  return staffTrackingRepo.getTodayIstDate();
}

async function getStaffAttendanceStatus(staffId) {
  const todayDate = getTodayIstDate();
  const geofenceRepo = createGeofencePgRepo();
  const [record, locations, geofenceStatus] = await Promise.all([
    repos.staffAttendance.getTodayStatus(staffId, todayDate),
    repos.staffAttendance.listLocations({ activeOnly: true }),
    geofenceRepo.getStaffGeofenceReadiness(staffId, todayDate).catch(() => ({
      configured: false,
      status: 'not_configured',
      message: geofenceService.buildStaffStatusMessage(geofenceService.GEOFENCE_OUTCOMES.NOT_CONFIGURED, { configured: false }),
      checkinConfigured: false,
      checkoutConfigured: false
    }))
  ]);

  const checkinLocations = locations.filter((l) => l.applies_to_checkin);
  const checkoutLocations = locations.filter((l) => l.applies_to_checkout);

  return {
    success: true,
    todayDate,
    record,
    geofenceStatus,
    checkinLocations,
    checkoutLocations
  };
}

async function submitStaffCheckIn({
  staffId,
  photoBase64,
  mimeType = 'image/jpeg',
  latitude = null,
  longitude = null,
  accuracyMeters = null,
  deviceId = null,
  outsideConfirmed = false,
  clientMutationId = null,
  idempotencyStore = null,
  uploadPhotoFn = null,
  deps = {}
}) {
  if (!staffId) throw new Error('staffId is required.');
  if (!photoBase64 || typeof photoBase64 !== 'string') {
    throw new Error('Live camera photo is required for Check-In.');
  }

  const todayDate = getTodayIstDate();
  const store = resolveAttendanceIdempotencyStore(idempotencyStore, deps.db || defaultDb);

  const runCheckIn = async () => {
    if (typeof repos.staffAttendance.getTodayStatus === 'function') {
      const existing = await repos.staffAttendance.getTodayStatus(staffId, todayDate).catch(() => null);
      if (existing && existing.checkin_at) {
        const err = new Error(`Check-in already recorded for ${todayDate}.`);
        err.statusCode = 409;
        err.code = 'DUPLICATE_ATTENDANCE';
        throw err;
      }
    }

    const geofenceRepo = deps.geofenceRepo || createGeofencePgRepo();
    const geofence = await geofenceRepo.evaluateStaffAttendance({
      staffId,
      attendanceDate: todayDate,
      latitude,
      longitude,
      accuracyMeters,
      mode: 'checkin'
    });

    if (geofence.outcome === geofenceService.GEOFENCE_OUTCOMES.OUTSIDE_GEOFENCE) {
      if (!outsideConfirmed) {
        throw geofenceService.createGeofenceError(
          geofence.message,
          422,
          geofenceService.GEOFENCE_OUTCOMES.OUTSIDE_GEOFENCE,
          { geofence, requiresConfirmation: true }
        );
      }
    } else if (geofence.shouldReject) {
      throw geofenceService.createGeofenceError(geofence.message, geofence.httpStatus || 422, geofence.outcome, { geofence });
    }

    let photoUrl = '';
    if (typeof uploadPhotoFn === 'function') {
      photoUrl = await uploadPhotoFn({ base64: photoBase64, mimeType });
    }
    if (!photoUrl) {
      throw new Error('Failed to store Check-In photo.');
    }

    const activeDb = deps.db || defaultDb;
    const useWorkforcePg = deps.useWorkforcePgRepo !== false && activeDb && typeof activeDb.isConfigured === 'function' && activeDb.isConfigured();
    let record;
    if (useWorkforcePg) {
      const wfPg = deps.workforcePgRepo || createWorkforcePgRepo({ db: activeDb });
      const res = await wfPg.checkIn({
        staffId,
        attendanceDate: todayDate,
        lat: latitude,
        lng: longitude,
        accuracyMeters,
        deviceId,
        photoUrl,
        outsideConfirmed: Boolean(outsideConfirmed),
        preEvaluatedGeofence: geofence,
        actor: String(staffId),
        scope: deps.scope || null,
      });
      record = res.rawRow || res;
    } else {
      record = await repos.staffAttendance.recordCheckIn({
        staffId,
        attendanceDate: todayDate,
        photoUrl,
        latitude,
        longitude,
        accuracyMeters,
        deviceId,
        geofence
      });
    }

    if (typeof staffTrackingRepo.recordActionLocationSafe === 'function') {
      await staffTrackingRepo.recordActionLocationSafe(staffId, {
        latitude,
        longitude,
        accuracyMeters,
        deviceId,
      }, {
        triggerType: 'check_in',
        clientEventId: clientMutationId || `${todayDate}:checkin`,
      });
    }

    return {
      success: true,
      todayDate,
      record,
      geofence,
      idempotentReplay: false
    };
  };

  if (clientMutationId && store) {
    const out = await executeIdempotent({
      scope: `staff_att_in:${String(staffId)}`,
      key: String(clientMutationId),
      payload: { staffId: String(staffId), attendanceDate: todayDate, mode: 'checkin', deviceId: deviceId || null },
      store,
      handler: runCheckIn
    });
    return out.replayed ? { ...(out.data || {}), idempotentReplay: true } : out.data;
  }

  return runCheckIn();
}

async function submitStaffCheckOut({
  staffId,
  photoBase64,
  mimeType = 'image/jpeg',
  latitude = null,
  longitude = null,
  accuracyMeters = null,
  deviceId = null,
  outsideConfirmed = false,
  clientMutationId = null,
  idempotencyStore = null,
  uploadPhotoFn = null,
  deps = {}
}) {
  if (!staffId) throw new Error('staffId is required.');
  if (!photoBase64 || typeof photoBase64 !== 'string') {
    throw new Error('Live camera photo is required for Check-Out.');
  }

  const todayDate = getTodayIstDate();
  const store = resolveAttendanceIdempotencyStore(idempotencyStore, deps.db || defaultDb);

  const runCheckOut = async () => {
    if (typeof repos.staffAttendance.getTodayStatus === 'function') {
      const existing = await repos.staffAttendance.getTodayStatus(staffId, todayDate).catch(() => null);
      if (!existing || !existing.checkin_at) {
        const err = new Error(`Check-in is required before checking out for ${todayDate}.`);
        err.statusCode = 409;
        err.code = 'CHECKIN_REQUIRED';
        throw err;
      }
      if (existing.checkout_at) {
        const err = new Error(`Check-out already recorded for ${todayDate}.`);
        err.statusCode = 409;
        err.code = 'DUPLICATE_CHECKOUT';
        throw err;
      }
    }

    const geofenceRepo = deps.geofenceRepo || createGeofencePgRepo();
    const geofence = await geofenceRepo.evaluateStaffAttendance({
      staffId,
      attendanceDate: todayDate,
      latitude,
      longitude,
      accuracyMeters,
      mode: 'checkout'
    });

    if (geofence.outcome === geofenceService.GEOFENCE_OUTCOMES.OUTSIDE_GEOFENCE) {
      if (!outsideConfirmed) {
        throw geofenceService.createGeofenceError(
          geofence.message,
          422,
          geofenceService.GEOFENCE_OUTCOMES.OUTSIDE_GEOFENCE,
          { geofence, requiresConfirmation: true }
        );
      }
    } else if (geofence.shouldReject) {
      throw geofenceService.createGeofenceError(geofence.message, geofence.httpStatus || 422, geofence.outcome, { geofence });
    }

    let photoUrl = '';
    if (typeof uploadPhotoFn === 'function') {
      photoUrl = await uploadPhotoFn({ base64: photoBase64, mimeType });
    }
    if (!photoUrl) {
      throw new Error('Failed to store Check-Out photo.');
    }

    const activeDb = deps.db || defaultDb;
    const useWorkforcePg = deps.useWorkforcePgRepo !== false && activeDb && typeof activeDb.isConfigured === 'function' && activeDb.isConfigured();
    let record;
    if (useWorkforcePg) {
      const wfPg = deps.workforcePgRepo || createWorkforcePgRepo({ db: activeDb });
      const res = await wfPg.checkOut({
        staffId,
        attendanceDate: todayDate,
        lat: latitude,
        lng: longitude,
        accuracyMeters,
        deviceId,
        photoUrl,
        outsideConfirmed: Boolean(outsideConfirmed),
        preEvaluatedGeofence: geofence,
        actor: String(staffId),
        scope: deps.scope || null,
      });
      record = res.rawRow || res;
    } else {
      record = await repos.staffAttendance.recordCheckOut({
        staffId,
        attendanceDate: todayDate,
        photoUrl,
        latitude,
        longitude,
        accuracyMeters,
        deviceId,
        geofence,
        outsideConfirmed: Boolean(outsideConfirmed)
      });
    }

    if (typeof staffTrackingRepo.recordActionLocationSafe === 'function') {
      await staffTrackingRepo.recordActionLocationSafe(staffId, {
        latitude,
        longitude,
        accuracyMeters,
        deviceId,
      }, {
        triggerType: 'check_out',
        clientEventId: clientMutationId || `${todayDate}:checkout`,
      });
    }

    return {
      success: true,
      todayDate,
      record,
      geofence,
      idempotentReplay: false
    };
  };

  if (clientMutationId && store) {
    const out = await executeIdempotent({
      scope: `staff_att_out:${String(staffId)}`,
      key: String(clientMutationId),
      payload: { staffId: String(staffId), attendanceDate: todayDate, mode: 'checkout', deviceId: deviceId || null },
      store,
      handler: runCheckOut
    });
    return out.replayed ? { ...(out.data || {}), idempotentReplay: true } : out.data;
  }

  return runCheckOut();
}

async function adminGetAttendanceLocations() {
  const locations = await repos.staffAttendance.listLocations({ activeOnly: false });
  return { success: true, locations };
}

async function adminSaveAttendanceLocation(payload, adminUsername = 'admin') {
  const location = await repos.staffAttendance.upsertLocation({
    id: payload.id ? parseInt(payload.id, 10) : null,
    name: payload.name,
    addressText: payload.addressText || payload.address_text || null,
    latitude: payload.latitude,
    longitude: payload.longitude,
    radiusMeters: payload.radiusMeters || payload.radius_meters || 50,
    appliesToCheckin: payload.appliesToCheckin !== undefined ? payload.appliesToCheckin : payload.applies_to_checkin,
    appliesToCheckout: payload.appliesToCheckout !== undefined ? payload.appliesToCheckout : payload.applies_to_checkout,
    isActive: payload.isActive !== undefined ? payload.isActive : (payload.is_active !== undefined ? payload.is_active : true),
    createdBy: adminUsername
  });
  const locations = await repos.staffAttendance.listLocations({ activeOnly: false });
  return { success: true, location, locations };
}

async function adminDeleteAttendanceLocation(id) {
  const deleted = await repos.staffAttendance.deleteLocation(parseInt(id, 10));
  const locations = await repos.staffAttendance.listLocations({ activeOnly: false });
  return { success: true, deleted, locations };
}

function formatStaffDesignation(designationId) {
  const raw = String(designationId || 'cleaner').trim().toLowerCase();
  if (!raw) return 'Cleaner';
  return raw
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

async function adminGetStaffAttendance({
  startDate = null,
  endDate = null,
  staffId = 'all',
  geofenceFilter = 'all'
} = {}) {
  const today = getTodayIstDate();
  const sDate = startDate || today;
  const eDate = endDate || today;

  const [rawLogs, locations] = await Promise.all([
    repos.staffAttendance.queryAttendanceLogs({
      startDate: sDate,
      endDate: eDate,
      staffId,
      geofenceFilter
    }),
    repos.staffAttendance.listLocations({ activeOnly: true })
  ]);

  const logs = rawLogs.map((row) => ({
    ...row,
    staff_designation: row.staff_designation || formatStaffDesignation(row.staff_designation_id)
  }));

  const summary = {
    totalRecords: logs.length,
    checkedInCount: logs.filter((r) => Boolean(r.checkin_at)).length,
    checkedOutCount: logs.filter((r) => Boolean(r.checkout_at)).length,
    outsideAlertCount: logs.filter((r) => r.checkout_geofence_status === 'outside' || r.checkin_geofence_status === 'outside').length,
    deviceMismatchCount: logs.filter((r) => r.checkin_device_mismatch || r.checkout_device_mismatch).length,
    leaveOrAbsentCount: logs.filter((r) => r.status === 'on_leave' || r.status === 'absent').length
  };

  return {
    success: true,
    startDate: sDate,
    endDate: eDate,
    logs,
    locations,
    summary
  };
}

async function adminUpdateAttendanceStatus({
  staffId,
  attendanceDate,
  status,
  adminNote = null,
  updatedBy = 'admin'
}) {
  if (!staffId || !attendanceDate || !status) {
    throw new Error('staffId, attendanceDate, and status are required.');
  }
  const record = await repos.staffAttendance.updateAttendanceStatus({
    staffId,
    attendanceDate,
    status,
    adminNote,
    updatedBy
  });
  return { success: true, record };
}

function extractCoordsFromMapsUrl(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return null;
  let text = rawInput.trim();
  if (!text) return null;
  try { text = decodeURIComponent(text); } catch (_) {}

  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),\s*\+?(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|ll|center|query|destination|saddr|daddr)=\s*(-?\d+(?:\.\d+)?)[,\s]+\+?(-?\d+(?:\.\d+)?)/i,
    /(?:place|search)\/(-?\d+(?:\.\d+)?)[,\s]+\+?(-?\d+(?:\.\d+)?)/i,
    /^\s*(-?\d{1,2}\.\d+)\s*[,\s]\s*\+?(-?\d{1,3}\.\d+)\s*$/
  ];

  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return { latitude: lat, longitude: lng };
      }
    }
  }
  return null;
}

async function resolveMapsUrl(rawUrl) {
  const direct = extractCoordsFromMapsUrl(rawUrl);
  if (direct) return { success: true, ...direct, resolvedUrl: rawUrl };

  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (_) {
    throw new Error('Invalid Google Maps URL.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP/HTTPS Google Maps links are supported.');
  }
  const allowedHosts = ['maps.app.goo.gl', 'goo.gl', 'maps.google.com', 'www.google.com', 'google.com'];
  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.includes(host)) {
    throw new Error('Only Google Maps URLs are allowed for short-link resolution.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CWP-Admin/1.0)' }
    });
    const finalUrl = resp.url || parsed.toString();
    const fromFinal = extractCoordsFromMapsUrl(finalUrl);
    if (fromFinal) {
      return { success: true, ...fromFinal, resolvedUrl: finalUrl };
    }
    const html = await resp.text();
    const fromHtml = extractCoordsFromMapsUrl(html) ||
      (() => {
        const metaMatch = html.match(/center=(-?\d+\.\d+)(?:%2C|,)(-?\d+\.\d+)/i);
        if (metaMatch) {
          return { latitude: Number(metaMatch[1]), longitude: Number(metaMatch[2]) };
        }
        return null;
      })();
    if (fromHtml) {
      return { success: true, ...fromHtml, resolvedUrl: finalUrl };
    }
    throw new Error('Could not find latitude/longitude in this Google Maps link. Please paste the full link or coordinates.');
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  getTodayIstDate,
  extractCoordsFromMapsUrl,
  resolveMapsUrl,
  getStaffAttendanceStatus,
  submitStaffCheckIn,
  submitStaffCheckOut,
  adminGetAttendanceLocations,
  adminSaveAttendanceLocation,
  adminDeleteAttendanceLocation,
  adminGetStaffAttendance,
  adminUpdateAttendanceStatus
};
