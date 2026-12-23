/**
 * Attendance & Shift Management Service (Phase 7 — Objective B)
 *
 * Independent of job completion: a staff member can record attendance with
 * zero jobs completed, and vice versa. Enforces duplicate attendance prevention,
 * configurable shifts, weekly-off rules, city/BU holidays, IST-safe dates,
 * leave management, correction requests, supervisor verification, and
 * admin override with immutable audit history.
 */
'use strict';

const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');

const ATTENDANCE_STATUSES = Object.freeze([
  'present', 'half_day', 'absent', 'on_leave', 'weekly_off', 'holiday', 'late', 'early_departure', 'missing', 'training'
]);

function createAttendanceError(message, statusCode = 400, code = 'ATTENDANCE_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createInMemoryAttendanceStore() {
  return {
    shifts: new Map(), // id -> shift
    weeklyOffSchedules: [], // { id, staffId, shiftId, weeklyOffDays, effectiveFrom, effectiveTo }
    holidays: new Map(), // `${buId}:${cityId || '*'}:${date}` -> { businessUnitId, cityId, date, name }
    attendance: new Map(), // `${staffId}:${date}` -> record
    leaveTypes: new Map([
      ['CL', { code: 'CL', name: 'Casual Leave', isPaid: true, annualQuota: 12 }],
      ['SL', { code: 'SL', name: 'Sick Leave', isPaid: true, annualQuota: 8 }],
      ['LWP', { code: 'LWP', name: 'Leave Without Pay', isPaid: false, annualQuota: null }],
      ['casual', { code: 'CL', name: 'Casual Leave', isPaid: true, annualQuota: 12 }],
      ['sick', { code: 'SL', name: 'Sick Leave', isPaid: true, annualQuota: 8 }],
      ['unpaid', { code: 'LWP', name: 'Leave Without Pay', isPaid: false, annualQuota: null }]
    ]),
    leaveRequests: new Map(),
    correctionRequests: new Map(),
    trainingSessions: new Map(),
    auditEvents: []
  };
}

function toIstMinutes(isoTimestamp) {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function createAttendanceShiftService({ store = createInMemoryAttendanceStore(), workforceMaster = null } = {}) {
  function recordAudit({ attendanceId = null, staffId, attendanceDate, action, beforeState = null, afterState = null, actor = 'system', reason = null }) {
    const evt = {
      id: crypto.randomUUID(),
      attendanceId,
      staffId,
      attendanceDate,
      action,
      beforeState: beforeState ? { ...beforeState } : null,
      afterState: afterState ? { ...afterState } : null,
      actor,
      reason,
      createdAt: new Date().toISOString()
    };
    store.auditEvents.push(evt);
    return evt;
  }

  function getStaffOrThrow(staffId) {
    if (!workforceMaster) return { id: staffId, businessUnitId: null, cityId: null, zoneId: null, status: 'active' };
    const s = workforceMaster.store.staff.get(staffId);
    if (!s) throw createAttendanceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    return s;
  }

  function createShift({
    businessUnitId,
    cityId = null,
    code,
    name,
    startTime = '06:00',
    endTime = '14:00',
    graceLateMinutes = 15,
    earlyDepartureMinutes = 15,
    halfDayHours = 4,
    fullDayHours = 8,
    timezone = operationalCalendarService.DEFAULT_TIMEZONE,
    scope = null
  }) {
    if (scope) {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    }
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) throw createAttendanceError('Shift code is required', 400, 'SHIFT_CODE_REQUIRED');
    const shift = {
      id: crypto.randomUUID(),
      businessUnitId,
      cityId,
      code: cleanCode,
      name: String(name || cleanCode).trim(),
      startTime,
      endTime,
      graceLateMinutes: Number(graceLateMinutes || 0),
      earlyDepartureMinutes: Number(earlyDepartureMinutes || 0),
      halfDayHours: Number(halfDayHours || 4),
      fullDayHours: Number(fullDayHours || 8),
      timezone,
      isActive: true
    };
    store.shifts.set(shift.id, shift);
    return { ...shift };
  }

  function assignShiftAndWeeklyOff({
    staffId,
    shiftId = null,
    weeklyOffDays = [0],
    effectiveFrom = operationalCalendarService.formatIstDate(),
    effectiveTo = null,
    actor = 'admin',
    scope = null
  }) {
    const staff = getStaffOrThrow(staffId);
    if (scope) {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
    }
    if (shiftId && !store.shifts.has(shiftId)) {
      throw createAttendanceError('Shift not found', 404, 'SHIFT_NOT_FOUND');
    }
    const schedule = {
      id: crypto.randomUUID(),
      staffId,
      shiftId,
      weeklyOffDays: Array.isArray(weeklyOffDays) ? weeklyOffDays.map(Number) : [0],
      effectiveFrom,
      effectiveTo,
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.weeklyOffSchedules.push(schedule);
    return { ...schedule };
  }

  function registerHoliday({ businessUnitId, cityId = null, date, name, scope = null }) {
    if (scope) {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    }
    const key = `${businessUnitId}:${cityId || '*'}:${date}`;
    const entry = { businessUnitId, cityId, date, name: String(name || 'Holiday').trim() };
    store.holidays.set(key, entry);
    return { ...entry };
  }

  function resolveEffectiveSchedule(staffId, dateStr) {
    const matches = store.weeklyOffSchedules
      .filter((s) => s.staffId === staffId && s.effectiveFrom <= dateStr && (!s.effectiveTo || s.effectiveTo >= dateStr))
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
    return matches[0] || null;
  }

  function isHolidayForStaff(staff, dateStr) {
    if (!staff.businessUnitId) return false;
    if (staff.cityId && store.holidays.has(`${staff.businessUnitId}:${staff.cityId}:${dateStr}`)) return true;
    return store.holidays.has(`${staff.businessUnitId}:*:${dateStr}`);
  }

  function checkIn({
    staffId,
    attendanceDate = operationalCalendarService.formatIstDate(),
    checkinAt = new Date().toISOString(),
    deviceId = null,
    lat = null,
    lng = null,
    actor = 'staff',
    scope = null
  }) {
    const staff = getStaffOrThrow(staffId);
    if (staff.status === 'terminated' || staff.accessRevoked) {
      throw createAttendanceError('Terminated or revoked staff cannot check in', 403, 'STAFF_ACCESS_REVOKED');
    }
    if (scope) {
      if (scope.role === 'cleaner') {
        orgScopeService.assertPermission(scope, 'ops.attendance.self');
        if (String(scope.staffId || scope.actorId || '') !== String(staffId)) {
          throw createAttendanceError('Cleaners can only check in for themselves', 403, 'SELF_SCOPE_DENIED');
        }
      } else {
        orgScopeService.assertPermission(scope, 'ops.attendance.manage');
        if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
      }
    }

    const key = `${staffId}:${attendanceDate}`;
    const existing = store.attendance.get(key);
    if (existing && existing.checkinAt) {
      throw createAttendanceError(`Duplicate check-in prevented for ${attendanceDate}`, 409, 'DUPLICATE_ATTENDANCE');
    }

    const schedule = resolveEffectiveSchedule(staffId, attendanceDate);
    const shift = schedule && schedule.shiftId ? store.shifts.get(schedule.shiftId) : null;
    const dow = operationalCalendarService.getDayOfWeekIst(attendanceDate);
    const isWeeklyOff = Boolean(schedule && schedule.weeklyOffDays.includes(dow));
    const isHoliday = isHolidayForStaff(staff, attendanceDate);

    let lateMinutes = 0;
    let isLate = false;
    if (shift) {
      const startMins = operationalCalendarService.parseTimeMinutes(shift.startTime);
      const checkinMins = toIstMinutes(checkinAt);
      if (startMins !== null && checkinMins !== null) {
        const diff = checkinMins - startMins;
        if (diff > shift.graceLateMinutes) {
          lateMinutes = diff;
          isLate = true;
        }
      }
    }

    const status = staff.status === 'training'
      ? 'training'
      : isLate
        ? 'late'
        : 'present';

    const record = {
      id: existing ? existing.id : crypto.randomUUID(),
      staffId,
      businessUnitId: staff.businessUnitId,
      cityId: staff.cityId,
      attendanceDate,
      shiftId: shift ? shift.id : null,
      status,
      isWeeklyOffWork: isWeeklyOff,
      isHolidayWork: isHoliday,
      checkinAt,
      checkoutAt: existing ? existing.checkoutAt : null,
      workedHours: 0,
      overtimeMinutes: 0,
      lateMinutes,
      earlyDepartureMinutes: 0,
      isLate,
      isEarlyDeparture: false,
      deviceId,
      lat,
      lng,
      verificationStatus: 'pending',
      verifiedBy: null,
      verifiedAt: null
    };
    store.attendance.set(key, record);
    recordAudit({
      attendanceId: record.id,
      staffId,
      attendanceDate,
      action: 'check_in',
      afterState: { status: record.status, checkinAt: record.checkinAt, lateMinutes },
      actor
    });
    return { ...record };
  }

  function checkOut({
    staffId,
    attendanceDate = operationalCalendarService.formatIstDate(),
    checkoutAt = new Date().toISOString(),
    actor = 'staff',
    scope = null
  }) {
    const staff = getStaffOrThrow(staffId);
    if (scope) {
      if (scope.role === 'cleaner') {
        orgScopeService.assertPermission(scope, 'ops.attendance.self');
        if (String(scope.staffId || scope.actorId || '') !== String(staffId)) {
          throw createAttendanceError('Cleaners can only check out for themselves', 403, 'SELF_SCOPE_DENIED');
        }
      } else {
        orgScopeService.assertPermission(scope, 'ops.attendance.manage');
        if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
      }
    }

    const key = `${staffId}:${attendanceDate}`;
    const record = store.attendance.get(key);
    if (!record || !record.checkinAt) {
      throw createAttendanceError('Cannot check out without a prior check-in', 400, 'CHECKIN_REQUIRED');
    }
    if (record.checkoutAt) {
      throw createAttendanceError(`Duplicate check-out prevented for ${attendanceDate}`, 409, 'DUPLICATE_CHECKOUT');
    }

    const inMs = new Date(record.checkinAt).getTime();
    const outMs = new Date(checkoutAt).getTime();
    if (!Number.isFinite(outMs) || outMs < inMs) {
      throw createAttendanceError('Check-out time must be after check-in time', 400, 'INVALID_CHECKOUT_TIME');
    }

    const before = { ...record };
    const workedHours = Math.round(((outMs - inMs) / (1000 * 60 * 60)) * 100) / 100;
    const shift = record.shiftId ? store.shifts.get(record.shiftId) : null;

    let earlyDepartureMinutes = 0;
    let isEarlyDeparture = false;
    let overtimeMinutes = 0;
    let status = record.status;

    if (shift) {
      const endMins = operationalCalendarService.parseTimeMinutes(shift.endTime);
      const outMins = toIstMinutes(checkoutAt);
      if (endMins !== null && outMins !== null) {
        if (endMins - outMins > shift.earlyDepartureMinutes) {
          earlyDepartureMinutes = endMins - outMins;
          isEarlyDeparture = true;
        }
      }
      if (workedHours > shift.fullDayHours) {
        overtimeMinutes = Math.round((workedHours - shift.fullDayHours) * 60);
      }
      if (status !== 'training') {
        if (workedHours < shift.halfDayHours) {
          status = 'half_day';
        } else if (isEarlyDeparture && !record.isLate) {
          status = 'early_departure';
        }
      }
    }

    record.checkoutAt = checkoutAt;
    record.workedHours = workedHours;
    record.overtimeMinutes = overtimeMinutes;
    record.earlyDepartureMinutes = earlyDepartureMinutes;
    record.isEarlyDeparture = isEarlyDeparture;
    record.status = status;

    recordAudit({
      attendanceId: record.id,
      staffId,
      attendanceDate,
      action: 'check_out',
      beforeState: { status: before.status },
      afterState: { status: record.status, checkoutAt, workedHours, overtimeMinutes },
      actor
    });
    return { ...record };
  }

  function requestLeave({ staffId, leaveTypeCode = 'casual', startDate, endDate, reason, actor = 'staff', scope = null }) {
    const staff = getStaffOrThrow(staffId);
    if (scope) {
      if (scope.role === 'cleaner') {
        orgScopeService.assertPermission(scope, 'workforce.leave.request');
        if (String(scope.staffId || scope.actorId || '') !== String(staffId)) {
          throw createAttendanceError('Cleaners can only request leave for themselves', 403, 'SELF_SCOPE_DENIED');
        }
      } else {
        orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      }
    }
    if (!store.leaveTypes.has(leaveTypeCode)) {
      throw createAttendanceError(`Unknown leaveTypeCode: ${leaveTypeCode}`, 400, 'INVALID_LEAVE_TYPE');
    }
    if (!startDate || !endDate || endDate < startDate) {
      throw createAttendanceError('Valid startDate and endDate are required', 400, 'INVALID_LEAVE_DATES');
    }

    let daysCount = 0;
    let cur = startDate;
    while (cur <= endDate) {
      daysCount += 1;
      cur = operationalCalendarService.addDaysIst(cur, 1);
    }

    const req = {
      id: crypto.randomUUID(),
      staffId,
      businessUnitId: staff.businessUnitId,
      cityId: staff.cityId,
      leaveTypeCode,
      startDate,
      endDate,
      daysCount,
      reason: String(reason || '').trim(),
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.leaveRequests.set(req.id, req);
    return { ...req };
  }

  function reviewLeave({ leaveRequestId, decision, reviewNote = null, actor = 'supervisor', scope = null }) {
    const req = store.leaveRequests.get(leaveRequestId);
    if (!req) throw createAttendanceError('Leave request not found', 404, 'LEAVE_NOT_FOUND');
    const staff = getStaffOrThrow(req.staffId);
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.leave.approve');
      if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
      if (scope.role === 'city_manager' && staff.cityId) orgScopeService.assertCityAccess(scope, staff.cityId, staff.businessUnitId);
      if (scope.role === 'supervisor' && staff.zoneId) orgScopeService.assertZoneAccess(scope, staff.zoneId);
    }
    if (!['approved', 'rejected'].includes(decision)) {
      throw createAttendanceError('Decision must be approved or rejected', 400, 'INVALID_DECISION');
    }
    req.status = decision;
    req.reviewedBy = actor;
    req.reviewedAt = new Date().toISOString();
    req.reviewNote = reviewNote;

    if (decision === 'approved') {
      let cur = req.startDate;
      while (cur <= req.endDate) {
        const key = `${req.staffId}:${cur}`;
        const existing = store.attendance.get(key);
        store.attendance.set(key, {
          id: existing ? existing.id : crypto.randomUUID(),
          staffId: req.staffId,
          businessUnitId: staff.businessUnitId,
          cityId: staff.cityId,
          attendanceDate: cur,
          shiftId: existing ? existing.shiftId : null,
          status: 'on_leave',
          leaveTypeCode: req.leaveTypeCode,
          isPaidLeave: store.leaveTypes.get(req.leaveTypeCode).isPaid,
          checkinAt: null,
          checkoutAt: null,
          workedHours: 0,
          overtimeMinutes: 0,
          lateMinutes: 0,
          earlyDepartureMinutes: 0,
          verificationStatus: 'verified',
          verifiedBy: actor,
          verifiedAt: new Date().toISOString()
        });
        recordAudit({
          staffId: req.staffId,
          attendanceDate: cur,
          action: 'leave_approved',
          afterState: { status: 'on_leave', leaveRequestId: req.id },
          actor,
          reason: reviewNote
        });
        cur = operationalCalendarService.addDaysIst(cur, 1);
      }
    }
    return { ...req };
  }

  function requestCorrection({ staffId, attendanceDate, requestedStatus = null, requestedCheckinAt = null, requestedCheckoutAt = null, reason, scope = null }) {
    getStaffOrThrow(staffId);
    if (scope && scope.role === 'cleaner' && String(scope.staffId || scope.actorId || '') !== String(staffId)) {
      throw createAttendanceError('Cleaners can only request corrections for themselves', 403, 'SELF_SCOPE_DENIED');
    }
    const corr = {
      id: crypto.randomUUID(),
      staffId,
      attendanceDate,
      requestedStatus,
      requestedCheckinAt,
      requestedCheckoutAt,
      reason: String(reason || '').trim(),
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: new Date().toISOString()
    };
    store.correctionRequests.set(corr.id, corr);
    return { ...corr };
  }

  function reviewCorrection({ correctionId, decision, reviewNote = null, actor = 'supervisor', scope = null }) {
    const corr = store.correctionRequests.get(correctionId);
    if (!corr) throw createAttendanceError('Correction request not found', 404, 'CORRECTION_NOT_FOUND');
    const staff = getStaffOrThrow(corr.staffId);
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.attendance.verify');
      if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
      if (scope.role === 'supervisor' && staff.zoneId) orgScopeService.assertZoneAccess(scope, staff.zoneId);
    }
    if (!['approved', 'rejected'].includes(decision)) {
      throw createAttendanceError('Decision must be approved or rejected', 400, 'INVALID_DECISION');
    }
    corr.status = decision;
    corr.reviewedBy = actor;
    corr.reviewedAt = new Date().toISOString();
    corr.reviewNote = reviewNote;

    if (decision === 'approved') {
      const key = `${corr.staffId}:${corr.attendanceDate}`;
      const existing = store.attendance.get(key) || {
        id: crypto.randomUUID(),
        staffId: corr.staffId,
        businessUnitId: staff.businessUnitId,
        cityId: staff.cityId,
        attendanceDate: corr.attendanceDate,
        status: 'present',
        workedHours: 0,
        overtimeMinutes: 0
      };
      const before = { ...existing };
      if (corr.requestedStatus) existing.status = corr.requestedStatus;
      if (corr.requestedCheckinAt) existing.checkinAt = corr.requestedCheckinAt;
      if (corr.requestedCheckoutAt) existing.checkoutAt = corr.requestedCheckoutAt;
      if (existing.checkinAt && existing.checkoutAt) {
        const hrs = (new Date(existing.checkoutAt) - new Date(existing.checkinAt)) / (1000 * 60 * 60);
        existing.workedHours = Math.max(0, Math.round(hrs * 100) / 100);
      }
      existing.verificationStatus = 'verified';
      existing.verifiedBy = actor;
      existing.verifiedAt = new Date().toISOString();
      store.attendance.set(key, existing);

      recordAudit({
        attendanceId: existing.id,
        staffId: corr.staffId,
        attendanceDate: corr.attendanceDate,
        action: 'correction_approved',
        beforeState: before,
        afterState: existing,
        actor,
        reason: reviewNote || corr.reason
      });
    }
    return { ...corr };
  }

  function createTrainingSession({ staffId, plannedDays, startDate, endDate = null, title = 'Field Training', actor = 'admin', scope = null }) {
    const staff = getStaffOrThrow(staffId);
    if (scope) {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
    }
    const days = Number(plannedDays);
    if (!Number.isInteger(days) || days <= 0) {
      throw createAttendanceError('plannedDays must be a positive integer', 400, 'INVALID_PLANNED_DAYS');
    }
    if (!startDate) {
      throw createAttendanceError('startDate is required', 400, 'INVALID_TRAINING_DATES');
    }
    if (endDate && endDate < startDate) {
      throw createAttendanceError('endDate must be >= startDate', 400, 'INVALID_TRAINING_DATES');
    }
    const session = {
      id: crypto.randomUUID(),
      staffId,
      businessUnitId: staff.businessUnitId,
      cityId: staff.cityId,
      title: String(title || 'Field Training').trim(),
      plannedDays: days,
      startDate,
      endDate: endDate || operationalCalendarService.addDaysIst(startDate, days - 1),
      status: 'planned',
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.trainingSessions.set(session.id, session);
    return { ...session };
  }

  function cancelTrainingSession({ sessionId, reason = null, actor = 'admin', scope = null }) {
    const session = store.trainingSessions.get(sessionId);
    if (!session) throw createAttendanceError('Training session not found', 404, 'TRAINING_SESSION_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      if (session.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, session.businessUnitId);
    }
    session.status = 'cancelled';
    session.cancelledBy = actor;
    session.cancelledAt = new Date().toISOString();
    session.cancelReason = reason;
    return { ...session };
  }

  function listTrainingSessions({ staffId = null, businessUnitId = null, scope = null } = {}) {
    return Array.from(store.trainingSessions.values())
      .filter((s) => (!staffId || String(s.staffId) === String(staffId)))
      .filter((s) => (!businessUnitId || String(s.businessUnitId) === String(businessUnitId)))
      .filter((s) => {
        if (!scope || scope.isSuperadmin) return true;
        return !s.businessUnitId || scope.businessUnitIds.has(String(s.businessUnitId));
      })
      .map((s) => ({ ...s }));
  }

  function verifyAttendance({ staffId, attendanceDate, decision = 'verified', reason = null, actor = 'supervisor', scope = null }) {
    const staff = getStaffOrThrow(staffId);
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.attendance.verify');
      if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
      if (scope.role === 'supervisor' && staff.zoneId) orgScopeService.assertZoneAccess(scope, staff.zoneId);
    }
    if (!['verified', 'rejected'].includes(decision)) {
      throw createAttendanceError('Verification decision must be verified or rejected', 400, 'INVALID_VERIFICATION_DECISION');
    }
    const key = `${staffId}:${attendanceDate}`;
    const record = store.attendance.get(key);
    if (!record) throw createAttendanceError('Attendance record not found', 404, 'ATTENDANCE_NOT_FOUND');
    if (record.verificationStatus === decision) {
      return { ...record };
    }
    const before = { ...record };
    record.verificationStatus = decision;
    record.verifiedBy = actor;
    record.verifiedAt = new Date().toISOString();
    record.verificationReason = reason;
    recordAudit({
      attendanceId: record.id,
      staffId,
      attendanceDate,
      action: decision === 'verified' ? 'supervisor_verified' : 'supervisor_rejected',
      beforeState: { verificationStatus: before.verificationStatus },
      afterState: { verificationStatus: decision },
      actor,
      reason
    });
    return { ...record };
  }

  function overrideAttendance({ staffId, attendanceDate, newStatus, workedHours = null, reason, actor = 'admin', scope = null }) {
    const staff = getStaffOrThrow(staffId);
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.attendance.override');
      if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
      if (scope.role === 'city_manager' && staff.cityId) orgScopeService.assertCityAccess(scope, staff.cityId, staff.businessUnitId);
    }
    if (!ATTENDANCE_STATUSES.includes(newStatus)) {
      throw createAttendanceError(`Invalid attendance status: ${newStatus}`, 400, 'INVALID_STATUS');
    }
    if (!reason || !String(reason).trim()) {
      throw createAttendanceError('Reason is required for admin attendance override', 400, 'OVERRIDE_REASON_REQUIRED');
    }
    const key = `${staffId}:${attendanceDate}`;
    const existing = store.attendance.get(key) || {
      id: crypto.randomUUID(),
      staffId,
      businessUnitId: staff.businessUnitId,
      cityId: staff.cityId,
      attendanceDate,
      workedHours: 0,
      overtimeMinutes: 0
    };
    const before = { ...existing };
    existing.status = newStatus;
    if (workedHours !== null && workedHours !== undefined) {
      existing.workedHours = Number(workedHours);
    }
    existing.verificationStatus = 'overridden';
    existing.verifiedBy = actor;
    existing.verifiedAt = new Date().toISOString();
    store.attendance.set(key, existing);

    recordAudit({
      attendanceId: existing.id,
      staffId,
      attendanceDate,
      action: 'admin_override',
      beforeState: before,
      afterState: existing,
      actor,
      reason
    });
    return { ...existing };
  }

  function listAttendance({ staffId = null, businessUnitId = null, startDate = null, endDate = null, scope = null } = {}) {
    if (scope && scope.role === 'cleaner') {
      staffId = scope.staffId || scope.actorId;
    }
    return Array.from(store.attendance.values())
      .filter((r) => (!staffId || String(r.staffId) === String(staffId)))
      .filter((r) => (!businessUnitId || String(r.businessUnitId) === String(businessUnitId)))
      .filter((r) => (!startDate || r.attendanceDate >= startDate))
      .filter((r) => (!endDate || r.attendanceDate <= endDate))
      .filter((r) => {
        if (!scope || scope.isSuperadmin || scope.role === 'cleaner') return true;
        if (r.businessUnitId && !scope.businessUnitIds.has(String(r.businessUnitId))) return false;
        if (scope.role === 'city_manager' && r.cityId && !scope.cityIds.has(String(r.cityId))) return false;
        return true;
      })
      .map((r) => ({ ...r }));
  }

  return {
    store,
    createShift,
    assignShiftAndWeeklyOff,
    registerHoliday,
    checkIn,
    checkOut,
    requestLeave,
    reviewLeave,
    requestCorrection,
    reviewCorrection,
    verifyAttendance,
    overrideAttendance,
    listAttendance,
    createTrainingSession,
    cancelTrainingSession,
    listTrainingSessions
  };
}

module.exports = {
  ATTENDANCE_STATUSES,
  createAttendanceError,
  createInMemoryAttendanceStore,
  createAttendanceShiftService
};
