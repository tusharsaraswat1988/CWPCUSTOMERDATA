/**
 * AttendanceReminderEngine
 *
 * Authoritative eligibility evaluator for STAFF-ATTENDANCE-VOICE-01.
 * Reuses operationalCalendarService and existing attendance/shift/leave/closure data.
 *
 * Rules:
 * - Never hardcodes 08:00-18:00.
 * - Never derives attendance status from client localStorage.
 * - Never invents missing shift start/end times.
 * - Never mutates attendance or payroll records.
 * - Supports Asia/Kolkata IST dates, cross-midnight shifts, weekly offs,
 *   weekly-off substitutions, operational closures/holidays, approved leave,
 *   and administrative overrides.
 */
'use strict';

const operationalCalendarService = require('../operationalCalendarService');

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_NAME_TO_DOW = Object.freeze({
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
});

const DEFAULT_MAX_CHECKOUT_OVERDUE_MINUTES = 240; // 4h safety cap to prevent infinite reminder loops (D-VOICE-03)
const REMINDER_INTERVAL_MINUTES = 15;
const SLOT_EXPIRY_MINUTES = 10; // slotExpiryAt = slotStart + 10 min (prevents stale late dispatches)

function toIstDateAndMinutes(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const operationalDate = operationalCalendarService.formatIstDate(d);
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const minutesOfDay = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return { operationalDate, minutesOfDay, timestampMs: d.getTime() };
}

function formatMinutesHHMM(totalMinutes) {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseWeeklyOffDays(schedule = null, staff = null) {
  if (schedule && Array.isArray(schedule.weekly_off_days) && schedule.weekly_off_days.length > 0) {
    return schedule.weekly_off_days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  }
  if (schedule && Array.isArray(schedule.weeklyOffDays) && schedule.weeklyOffDays.length > 0) {
    return schedule.weeklyOffDays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  }
  const raw = (staff && (staff.weekly_off || staff.weeklyOff)) || '';
  if (!raw) return [];
  const days = [];
  for (const part of String(raw).split(',')) {
    const idx = DAY_NAME_TO_DOW[part.trim().toLowerCase()];
    if (idx !== undefined) days.push(idx);
  }
  return days;
}

/**
 * Resolves shift start/end in minutes relative to shift operational date.
 * Handles cross-midnight shifts (e.g. 22:00 -> 06:00 => endMin = 1800).
 * Never invents missing start/end times.
 */
function resolveShiftWindow(schedule = null, staff = null) {
  const rawStart = schedule?.start_time || schedule?.startTime || staff?.shift_start_time || staff?.shiftStartTime || null;
  const rawEnd = schedule?.end_time || schedule?.endTime || staff?.shift_end_time || staff?.shiftEndTime || null;
  if (!rawStart || !rawEnd) {
    return { configured: false, reason: 'shift_unconfigured' };
  }
  const startMin = operationalCalendarService.parseTimeMinutes(String(rawStart).slice(0, 5));
  const rawEndMin = operationalCalendarService.parseTimeMinutes(String(rawEnd).slice(0, 5));
  if (startMin === null || rawEndMin === null) {
    return { configured: false, reason: 'shift_invalid_time' };
  }
  if (rawEndMin === startMin) {
    return { configured: false, reason: 'shift_zero_duration' };
  }
  const crossesMidnight = rawEndMin < startMin;
  const endMin = crossesMidnight ? rawEndMin + 1440 : rawEndMin;
  return {
    configured: true,
    shiftId: schedule?.shift_id || schedule?.shiftId || null,
    startTime: String(rawStart).slice(0, 5),
    endTime: String(rawEnd).slice(0, 5),
    startMin,
    endMin,
    crossesMidnight,
    source: schedule?.source || (schedule?.shift_id || schedule?.shiftId ? 'shift_definition' : 'staff_profile'),
  };
}

function isStaffActive(staff) {
  if (!staff) return false;
  if (staff.is_active === false || staff.isActive === false) return false;
  if (staff.accessRevoked === true) return false;
  const empStatus = String(staff.employment_status || staff.status || 'active').toLowerCase().trim();
  return !['inactive', 'suspended', 'terminated'].includes(empStatus);
}

function evaluateOperationalDay({
  operationalDate,
  staff,
  schedule = null,
  approvedLeave = null,
  closures = [],
  weeklyOffSubstitution = null,
  operatingConfig = null,
}) {
  if (!isStaffActive(staff)) {
    return { isWorkingDay: false, reason: 'staff_inactive' };
  }
  if (approvedLeave) {
    return { isWorkingDay: false, reason: 'approved_leave' };
  }

  // Check operational closures / holidays (migration 062)
  const activeClosures = (Array.isArray(closures) ? closures : []).filter((c) => {
    if (!c || (c.status && c.status !== 'active')) return false;
    const start = String(c.start_date || c.startDate || '').slice(0, 10);
    const end = String(c.end_date || c.endDate || start).slice(0, 10);
    if (!start || operationalDate < start || operationalDate > end) return false;
    if (c.business_unit_id && staff.business_unit_id && String(c.business_unit_id) !== String(staff.business_unit_id)) return false;
    if (c.city_id && staff.city_id && String(c.city_id) !== String(staff.city_id)) return false;
    if (c.zone_id && staff.zone_id && String(c.zone_id) !== String(staff.zone_id)) return false;
    return true;
  });

  const specialWorkingDay = activeClosures.find((c) => c.is_special_working_day || c.isSpecialWorkingDay);
  const fullClosure = activeClosures.find(
    (c) => !(c.is_special_working_day || c.isSpecialWorkingDay) && (c.closure_type || c.closureType || 'full_day') !== 'partial_day'
  );
  if (fullClosure && !specialWorkingDay) {
    return { isWorkingDay: false, reason: 'holiday', detail: fullClosure.reason || fullClosure.closure_name || 'closure' };
  }

  // Respect operatingConfig weekly offs if provided and no special working day overrides it
  if (operatingConfig && !specialWorkingDay) {
    const calRes = operationalCalendarService.resolveDayWindows({
      dateStr: operationalDate,
      config: operatingConfig,
      closures: activeClosures,
    });
    if (!calRes.isOpen && calRes.source === 'full_day_closure') {
      return { isWorkingDay: false, reason: 'holiday', detail: calRes.reason };
    }
  }

  // Staff-specific weekly off & substitutions
  if (weeklyOffSubstitution && weeklyOffSubstitution.isSubstituteOff) {
    return { isWorkingDay: false, reason: 'weekly_off_substituted' };
  }
  const substitutedOut = Boolean(weeklyOffSubstitution && weeklyOffSubstitution.isOriginalOffSubstituted);
  if (!substitutedOut && !specialWorkingDay) {
    const dow = operationalCalendarService.getDayOfWeekIst(operationalDate);
    const offDays = parseWeeklyOffDays(schedule, staff);
    if (offDays.includes(dow)) {
      return { isWorkingDay: false, reason: 'weekly_off' };
    }
  }

  return { isWorkingDay: true, reason: specialWorkingDay ? 'special_working_day' : 'working_day' };
}

function buildMorningMessage(staffName) {
  const safeName = String(staffName || '').trim();
  return `सुप्रभात ${safeName} जी! आज आपके काम का समय शुरू हो गया है। कृपया अपना चेक-इन कर लें।`;
}

function buildCheckoutMessage(staffName, reminderType = 'checkout_due') {
  const safeName = String(staffName || '').trim();
  if (reminderType === 'checkout_pre_15') {
    return `${safeName} जी, आपकी शिफ्ट 15 मिनट में समाप्त होने वाली है। कृपया अपना चेक-आउट समय पर पूरा कर लें।`;
  }
  return `${safeName} जी, आपका चेक-आउट समय हो गया है। कृपया अपना चेक-आउट पूरा कर लें।`;
}

function isAttendanceAdministrativelyClosed(attendance) {
  if (!attendance) return false;
  const ver = String(attendance.verification_status || attendance.verificationStatus || '').toLowerCase();
  const st = String(attendance.status || '').toLowerCase();
  if (ver === 'overridden' && !attendance.checkin_at && !attendance.checkinAt) return true;
  if (ver === 'overridden' && (attendance.checkout_at || attendance.checkoutAt)) return true;
  if (['on_leave', 'weekly_off', 'holiday'].includes(st) && !attendance.checkin_at && !attendance.checkinAt) return true;
  return false;
}

/**
 * Evaluates morning check-in reminder eligibility.
 */
function evaluateMorningReminder({
  staff,
  schedule = null,
  attendance = null,
  approvedLeave = null,
  closures = [],
  weeklyOffSubstitution = null,
  operatingConfig = null,
  now = new Date(),
  operationalDate = null,
}) {
  const ist = toIstDateAndMinutes(now);
  const opDate = operationalDate || ist.operationalDate;

  if (!staff || !staff.name) {
    return { eligible: false, operationalDate: opDate, reason: 'staff_identity_missing' };
  }

  const dayEval = evaluateOperationalDay({
    operationalDate: opDate,
    staff,
    schedule,
    approvedLeave,
    closures,
    weeklyOffSubstitution,
    operatingConfig,
  });
  if (!dayEval.isWorkingDay) {
    return { eligible: false, operationalDate: opDate, reason: dayEval.reason, detail: dayEval.detail || null };
  }

  const shift = resolveShiftWindow(schedule, staff);
  if (!shift.configured) {
    return { eligible: false, operationalDate: opDate, reason: shift.reason };
  }

  if (attendance && (attendance.checkin_at || attendance.checkinAt)) {
    return { eligible: false, operationalDate: opDate, shift, reason: 'already_checked_in' };
  }
  if (attendance && (attendance.checkout_at || attendance.checkoutAt)) {
    return { eligible: false, operationalDate: opDate, shift, reason: 'already_checked_out' };
  }
  if (isAttendanceAdministrativelyClosed(attendance)) {
    return { eligible: false, operationalDate: opDate, shift, reason: 'admin_override' };
  }
  if (attendance && String(attendance.status || '').toLowerCase() === 'on_leave') {
    return { eligible: false, operationalDate: opDate, shift, reason: 'approved_leave' };
  }
  if (attendance && String(attendance.status || '').toLowerCase() === 'weekly_off') {
    return { eligible: false, operationalDate: opDate, shift, reason: 'weekly_off' };
  }

  return {
    eligible: true,
    operationalDate: opDate,
    reminderType: 'morning_checkin',
    slotKey: 'morning',
    shift,
    staffId: staff.id || staff.staffId,
    staffCode: staff.staff_code || staff.staffCode || null,
    staffName: staff.name,
    businessUnitId: staff.business_unit_id || staff.businessUnitId || null,
    cityId: staff.city_id || staff.cityId || null,
    message: buildMorningMessage(staff.name),
    isLateOpen: ist.minutesOfDay > shift.startMin,
  };
}

/**
 * Evaluates which checkout reminder slot (if any) is due right now for a staff member.
 *
 * Schedule for shift end E:
 *   E - 15  -> checkout_pre_15
 *   E       -> checkout_due
 *   E + 15k -> checkout_overdue (k = 1, 2, ... up to maxOverdueMinutes)
 *
 * Supports cross-midnight shifts by computing relative minutes from operationalDate midnight.
 */
function evaluateCheckoutReminder({
  staff,
  schedule = null,
  attendance = null,
  approvedLeave = null,
  closures = [],
  weeklyOffSubstitution = null,
  operatingConfig = null,
  now = new Date(),
  operationalDate = null,
  maxOverdueMinutes = DEFAULT_MAX_CHECKOUT_OVERDUE_MINUTES,
}) {
  const ist = toIstDateAndMinutes(now);
  const opDate = operationalDate || ist.operationalDate;

  if (!staff || !staff.name) {
    return { eligible: false, operationalDate: opDate, reason: 'staff_identity_missing' };
  }
  if (!isStaffActive(staff)) {
    return { eligible: false, operationalDate: opDate, reason: 'staff_inactive' };
  }

  const shift = resolveShiftWindow(schedule, staff);
  if (!shift.configured) {
    return { eligible: false, operationalDate: opDate, reason: shift.reason };
  }

  // Already checked out -> suppress immediately
  if (attendance && (attendance.checkout_at || attendance.checkoutAt)) {
    return { eligible: false, operationalDate: opDate, shift, reason: 'checkout_completed' };
  }

  // Administratively closed/overridden -> suppress
  if (isAttendanceAdministrativelyClosed(attendance)) {
    return { eligible: false, operationalDate: opDate, shift, reason: 'shift_closed' };
  }
  if (attendance && String(attendance.verification_status || attendance.verificationStatus || '').toLowerCase() === 'overridden') {
    return { eligible: false, operationalDate: opDate, shift, reason: 'admin_override' };
  }

  // Must have checked in for checkout reminder (do not remind checkout if never checked in)
  if (!attendance || !(attendance.checkin_at || attendance.checkinAt)) {
    const dayEval = evaluateOperationalDay({
      operationalDate: opDate,
      staff,
      schedule,
      approvedLeave,
      closures,
      weeklyOffSubstitution,
      operatingConfig,
    });
    if (!dayEval.isWorkingDay) {
      return { eligible: false, operationalDate: opDate, shift, reason: dayEval.reason };
    }
    return { eligible: false, operationalDate: opDate, shift, reason: 'not_checked_in' };
  }

  // Compute current minutes relative to opDate 00:00 IST (handles cross-midnight)
  const opStartUtcMs = Date.parse(`${opDate}T00:00:00+05:30`);
  const relMinutes = Math.floor((ist.timestampMs - opStartUtcMs) / 60000);
  const firstReminderMin = shift.endMin - REMINDER_INTERVAL_MINUTES;

  if (relMinutes < firstReminderMin) {
    return {
      eligible: false,
      operationalDate: opDate,
      shift,
      reason: 'before_reminder_window',
      nextSlotMinutes: firstReminderMin,
      nextSlotTime: formatMinutesHHMM(firstReminderMin),
    };
  }

  const maxMinutes = shift.endMin + Math.max(0, Number(maxOverdueMinutes));
  if (relMinutes > maxMinutes) {
    return {
      eligible: false,
      operationalDate: opDate,
      shift,
      reason: 'max_reminder_window_exceeded',
    };
  }

  const offsetFromFirst = relMinutes - firstReminderMin;
  const slotIndex = Math.floor(offsetFromFirst / REMINDER_INTERVAL_MINUTES);
  const slotMinutes = firstReminderMin + slotIndex * REMINDER_INTERVAL_MINUTES;
  const slotStartUtcMs = opStartUtcMs + slotMinutes * 60000;
  const slotExpiryUtcMs = slotStartUtcMs + SLOT_EXPIRY_MINUTES * 60000;
  const slotKey = `${slotMinutes >= 1440 ? '+1d_' : ''}${formatMinutesHHMM(slotMinutes)}`;

  // Slot expiry guard (prevents missed-tick backlog storms and stale late alerts)
  if (ist.timestampMs > slotExpiryUtcMs) {
    return {
      eligible: false,
      operationalDate: opDate,
      shift,
      slotKey,
      slotStartAt: new Date(slotStartUtcMs).toISOString(),
      slotExpiresAt: new Date(slotExpiryUtcMs).toISOString(),
      reason: 'slot_expired',
    };
  }

  let reminderType = 'checkout_overdue';
  if (slotMinutes === firstReminderMin) {
    reminderType = 'checkout_pre_15';
  } else if (slotMinutes === shift.endMin) {
    reminderType = 'checkout_due';
  }

  return {
    eligible: true,
    operationalDate: opDate,
    reminderType,
    slotKey,
    slotMinutes,
    slotTime: formatMinutesHHMM(slotMinutes),
    slotStartAt: new Date(slotStartUtcMs).toISOString(),
    slotExpiresAt: new Date(slotExpiryUtcMs).toISOString(),
    shift,
    staffId: staff.id || staff.staffId,
    staffCode: staff.staff_code || staff.staffCode || null,
    staffName: staff.name,
    businessUnitId: staff.business_unit_id || staff.businessUnitId || null,
    cityId: staff.city_id || staff.cityId || null,
    message: buildCheckoutMessage(staff.name, reminderType),
  };
}

/**
 * Generates the planned checkout reminder schedule slots for a given shift end.
 */
function buildCheckoutScheduleSlots({ shift, maxOverdueMinutes = DEFAULT_MAX_CHECKOUT_OVERDUE_MINUTES } = {}) {
  if (!shift || !shift.configured) return [];
  const slots = [];
  const start = shift.endMin - REMINDER_INTERVAL_MINUTES;
  const end = shift.endMin + Math.max(0, Number(maxOverdueMinutes));
  for (let min = start; min <= end; min += REMINDER_INTERVAL_MINUTES) {
    let reminderType = 'checkout_overdue';
    if (min === start) reminderType = 'checkout_pre_15';
    else if (min === shift.endMin) reminderType = 'checkout_due';
    slots.push({
      slotMinutes: min,
      slotTime: formatMinutesHHMM(min),
      slotKey: `${min >= 1440 ? '+1d_' : ''}${formatMinutesHHMM(min)}`,
      reminderType,
      dayOffset: min >= 1440 ? 1 : 0,
    });
  }
  return slots;
}

module.exports = {
  REMINDER_INTERVAL_MINUTES,
  SLOT_EXPIRY_MINUTES,
  DEFAULT_MAX_CHECKOUT_OVERDUE_MINUTES,
  toIstDateAndMinutes,
  formatMinutesHHMM,
  parseWeeklyOffDays,
  resolveShiftWindow,
  isStaffActive,
  evaluateOperationalDay,
  buildMorningMessage,
  buildCheckoutMessage,
  evaluateMorningReminder,
  evaluateCheckoutReminder,
  buildCheckoutScheduleSlots,
};
