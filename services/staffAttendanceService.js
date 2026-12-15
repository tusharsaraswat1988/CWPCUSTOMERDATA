/**
 * Staff Attendance Service
 * Handles daily Check-In / Check-Out, live photo upload, Haversine geofence evaluation,
 * device ID mismatch tracking, and Admin V2 attendance & location management.
 */
'use strict';

const repos = require('../db/repositories');
const staffTrackingRepo = require('../db/repositories/staffTrackingRepo');

function getTodayIstDate() {
  return staffTrackingRepo.getTodayIstDate();
}

async function getStaffAttendanceStatus(staffId) {
  const todayDate = getTodayIstDate();
  const [record, locations] = await Promise.all([
    repos.staffAttendance.getTodayStatus(staffId, todayDate),
    repos.staffAttendance.listLocations({ activeOnly: true })
  ]);

  const checkinLocations = locations.filter((l) => l.applies_to_checkin);
  const checkoutLocations = locations.filter((l) => l.applies_to_checkout);

  return {
    success: true,
    todayDate,
    record,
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
  uploadPhotoFn = null
}) {
  if (!staffId) throw new Error('staffId is required.');
  if (!photoBase64 || typeof photoBase64 !== 'string') {
    throw new Error('Live camera photo is required for Check-In.');
  }

  let photoUrl = '';
  if (typeof uploadPhotoFn === 'function') {
    photoUrl = await uploadPhotoFn({ base64: photoBase64, mimeType });
  }
  if (!photoUrl) {
    throw new Error('Failed to store Check-In photo.');
  }

  const locations = await repos.staffAttendance.listLocations({ activeOnly: true });
  const geofence = repos.staffAttendance.evaluateGeofence(latitude, longitude, locations, 'checkin');
  const todayDate = getTodayIstDate();

  const record = await repos.staffAttendance.recordCheckIn({
    staffId,
    attendanceDate: todayDate,
    photoUrl,
    latitude,
    longitude,
    accuracyMeters,
    deviceId,
    geofence
  });

  return {
    success: true,
    todayDate,
    record,
    geofence
  };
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
  uploadPhotoFn = null
}) {
  if (!staffId) throw new Error('staffId is required.');
  if (!photoBase64 || typeof photoBase64 !== 'string') {
    throw new Error('Live camera photo is required for Check-Out.');
  }

  let photoUrl = '';
  if (typeof uploadPhotoFn === 'function') {
    photoUrl = await uploadPhotoFn({ base64: photoBase64, mimeType });
  }
  if (!photoUrl) {
    throw new Error('Failed to store Check-Out photo.');
  }

  const locations = await repos.staffAttendance.listLocations({ activeOnly: true });
  const geofence = repos.staffAttendance.evaluateGeofence(latitude, longitude, locations, 'checkout');
  const todayDate = getTodayIstDate();

  const record = await repos.staffAttendance.recordCheckOut({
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

  return {
    success: true,
    todayDate,
    record,
    geofence
  };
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

async function adminGetStaffAttendance({
  startDate = null,
  endDate = null,
  staffId = 'all',
  geofenceFilter = 'all'
} = {}) {
  const today = getTodayIstDate();
  const sDate = startDate || today;
  const eDate = endDate || today;

  const [logs, locations] = await Promise.all([
    repos.staffAttendance.queryAttendanceLogs({
      startDate: sDate,
      endDate: eDate,
      staffId,
      geofenceFilter
    }),
    repos.staffAttendance.listLocations({ activeOnly: true })
  ]);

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

module.exports = {
  getTodayIstDate,
  getStaffAttendanceStatus,
  submitStaffCheckIn,
  submitStaffCheckOut,
  adminGetAttendanceLocations,
  adminSaveAttendanceLocation,
  adminDeleteAttendanceLocation,
  adminGetStaffAttendance,
  adminUpdateAttendanceStatus
};
