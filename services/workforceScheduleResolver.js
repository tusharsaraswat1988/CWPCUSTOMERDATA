'use strict';

/**
 * Authoritative Workforce Shift & Weekly-Off Resolver
 *
 * Single source of truth for:
 * - Effective-dated staff_shift_assignments (temporary > permanent precedence)
 * - Shift rules from shift_definitions (overnight, break, grace, early departure)
 * - Independent effective-dated staff_weekly_off_schedules + substitutions
 *
 * Strictly ZERO fallback to legacy staff.shift_start_time, staff.shift_end_time, or staff.weekly_off.
 */

const operationalCalendarService = require('./operationalCalendarService');

function formatDateOnly(val) {
  if (!val) return null;
  if (val instanceof Date) return operationalCalendarService.formatIstDate(val);
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return operationalCalendarService.formatIstDate(new Date(s));
}

function normalizeShiftRow(r) {
  if (!r || !r.start_time || !r.end_time) return null;
  return {
    assignmentId: r.assignment_id || r.id || null,
    shiftId: r.shift_id,
    shiftCode: r.shift_code || r.code || null,
    shiftName: r.shift_name || r.name || null,
    assignmentType: r.assignment_type || 'permanent',
    effectiveFrom: formatDateOnly(r.effective_from),
    effectiveTo: formatDateOnly(r.effective_to),
    startTime: String(r.start_time).slice(0, 5),
    endTime: String(r.end_time).slice(0, 5),
    breakDurationMinutes: Number(r.break_duration_minutes || 0),
    graceLateMinutes: Number(r.grace_late_minutes || 0),
    earlyDepartureMinutes: Number(r.early_departure_minutes || 0),
    halfDayHours: r.half_day_hours != null ? Number(r.half_day_hours) : 4,
    fullDayHours: r.full_day_hours != null ? Number(r.full_day_hours) : 8,
    isOvernight: Boolean(r.is_overnight),
    reason: r.reason || null,
    source: 'shift_assignment',
  };
}

async function resolveEffectiveShiftAssignment(runner, staffId, dateStr) {
  const targetDate = dateStr || operationalCalendarService.formatIstDate();
  const res = await runner.query(
    `SELECT a.id AS assignment_id, a.shift_id, a.assignment_type, a.effective_from, a.effective_to, a.reason,
            sd.code AS shift_code, sd.name AS shift_name, sd.start_time, sd.end_time,
            sd.break_duration_minutes, sd.grace_late_minutes, sd.early_departure_minutes,
            sd.half_day_hours, sd.full_day_hours, sd.is_overnight
     FROM public.staff_shift_assignments a
     JOIN public.shift_definitions sd ON sd.id = a.shift_id
     WHERE a.staff_id = $1::uuid
       AND a.is_active = TRUE
       AND sd.is_active = TRUE
       AND a.effective_from <= $2::date
       AND (a.effective_to IS NULL OR a.effective_to >= $2::date)
     ORDER BY
       (CASE WHEN a.assignment_type = 'temporary' THEN 0 ELSE 1 END),
       a.effective_from DESC,
       a.created_at DESC
     LIMIT 1`,
    [staffId, targetDate]
  );
  return normalizeShiftRow(res.rows[0] || null);
}

async function loadShiftAssignmentsForRange(runner, staffId, startDate, endDate) {
  const res = await runner.query(
    `SELECT a.id AS assignment_id, a.shift_id, a.assignment_type, a.effective_from, a.effective_to, a.reason, a.created_at,
            sd.code AS shift_code, sd.name AS shift_name, sd.start_time, sd.end_time,
            sd.break_duration_minutes, sd.grace_late_minutes, sd.early_departure_minutes,
            sd.half_day_hours, sd.full_day_hours, sd.is_overnight
     FROM public.staff_shift_assignments a
     JOIN public.shift_definitions sd ON sd.id = a.shift_id
     WHERE a.staff_id = $1::uuid
       AND a.is_active = TRUE
       AND sd.is_active = TRUE
       AND a.effective_from <= $2::date
       AND (a.effective_to IS NULL OR a.effective_to >= $3::date)
     ORDER BY
       (CASE WHEN a.assignment_type = 'temporary' THEN 0 ELSE 1 END),
       a.effective_from DESC,
       a.created_at DESC`,
    [staffId, endDate, startDate]
  );
  return res.rows.map(normalizeShiftRow).filter(Boolean);
}

function pickShiftForDate(assignments, dateStr) {
  if (!Array.isArray(assignments) || assignments.length === 0) return null;
  const matching = assignments.filter((a) => (!a.effectiveFrom || a.effectiveFrom <= dateStr) && (!a.effectiveTo || a.effectiveTo >= dateStr));
  if (matching.length === 0) return null;
  const temp = matching.find((a) => a.assignmentType === 'temporary');
  return temp || matching[0];
}

async function loadWeeklyOffForRange(runner, staffId, startDate, endDate) {
  const [schedRes, subRes] = await Promise.all([
    runner.query(
      `SELECT id, weekly_off_days, effective_from, effective_to, reason, created_by, created_at
       FROM public.staff_weekly_off_schedules
       WHERE staff_id = $1::uuid
         AND effective_from <= $2::date
         AND (effective_to IS NULL OR effective_to >= $3::date)
       ORDER BY effective_from DESC, created_at DESC`,
      [staffId, endDate, startDate]
    ).catch(() => ({ rows: [] })),
    runner.query(
      `SELECT id, original_off_date, substitute_off_date, reason, authorized_by, created_at
       FROM public.staff_weekly_off_substitutions
       WHERE staff_id = $1::uuid
         AND ((original_off_date >= $2::date AND original_off_date <= $3::date)
           OR (substitute_off_date >= $2::date AND substitute_off_date <= $3::date))`,
      [staffId, startDate, endDate]
    ).catch(() => ({ rows: [] })),
  ]);

  return {
    schedules: schedRes.rows.map((r) => ({
      id: r.id,
      weeklyOffDays: Array.isArray(r.weekly_off_days) ? r.weekly_off_days.map(Number) : [],
      effectiveFrom: formatDateOnly(r.effective_from),
      effectiveTo: formatDateOnly(r.effective_to),
      reason: r.reason || null,
    })),
    substitutions: subRes.rows.map((r) => ({
      id: r.id,
      originalOffDate: formatDateOnly(r.original_off_date),
      substituteOffDate: formatDateOnly(r.substitute_off_date),
      reason: r.reason || null,
      authorizedBy: r.authorized_by || null,
    })),
  };
}

function resolveWeeklyOffOnDate(schedules, substitutions, dateStr) {
  const dow = operationalCalendarService.getDayOfWeekIst(dateStr);
  const effectiveSched = (schedules || []).find(
    (s) => (!s.effectiveFrom || s.effectiveFrom <= dateStr) && (!s.effectiveTo || s.effectiveTo >= dateStr)
  ) || null;
  const isRecurringWeeklyOff = Boolean(effectiveSched && effectiveSched.weeklyOffDays.includes(dow));

  const subOut = (substitutions || []).find((s) => s.originalOffDate === dateStr) || null;
  const subIn = (substitutions || []).find((s) => s.substituteOffDate === dateStr) || null;

  let isWeeklyOff = isRecurringWeeklyOff;
  if (subIn) isWeeklyOff = true;
  else if (subOut) isWeeklyOff = false;

  return {
    isWeeklyOff,
    isRecurringWeeklyOff,
    isSubstitutedToWeeklyOff: Boolean(subIn),
    isSubstitutedToWorkingDay: Boolean(subOut && !subIn),
    substitution: subIn || subOut || null,
    schedule: effectiveSched,
  };
}

module.exports = {
  formatDateOnly,
  normalizeShiftRow,
  resolveEffectiveShiftAssignment,
  loadShiftAssignmentsForRange,
  pickShiftForDate,
  loadWeeklyOffForRange,
  resolveWeeklyOffOnDate,
};
