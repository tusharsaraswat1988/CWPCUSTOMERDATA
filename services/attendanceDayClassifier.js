'use strict';

/**
 * Attendance Day Classifier (Hours-Worked in Configurable Blocks, IST)
 *
 * All policy parameters are configurable (per-org via app_settings + per-staff shift):
 * - blockMinutes (default 30)
 * - roundingMode ('floor' | 'ceil' | 'nearest', default 'floor')
 * - graceMinutes (default 60; full day iff shortfall < graceMinutes)
 * - halfDayThresholdRatio (default 0.5; half day iff worked >= half of scheduled)
 * - weeklyOffPaid (default true)
 * - hourlyProration (default false)
 */

const IST_OFFSET_MS = 330 * 60 * 1000;

function round4(n) {
  return Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
}

function parseTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const m = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 24 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

/**
 * Converts a timestamp (ISO string or Date) or HH:MM into minutes relative to IST midnight of dateStr.
 */
function toIstMinutesOnDate(val, dateStr) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(val.trim())) {
    return parseTimeToMinutes(val.trim());
  }
  const dt = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(dt.getTime())) return null;
  const dayStartUtcMs = Date.parse(`${dateStr}T00:00:00+05:30`);
  if (Number.isNaN(dayStartUtcMs)) {
    const istMs = dt.getTime() + IST_OFFSET_MS;
    const istDate = new Date(istMs);
    return istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
  }
  return Math.floor((dt.getTime() - dayStartUtcMs) / 60000);
}

function roundToBlocks(minutes, blockMinutes = 30, roundingMode = 'floor') {
  const blk = Math.max(1, Number(blockMinutes) || 30);
  const val = Math.max(0, Number(minutes) || 0);
  if (roundingMode === 'ceil') return Math.ceil(val / blk) * blk;
  if (roundingMode === 'nearest') return Math.round(val / blk) * blk;
  return Math.floor(val / blk) * blk;
}

function resolveDefaultPolicy(policy = {}) {
  return {
    blockMinutes: Number(policy.blockMinutes ?? 30),
    roundingMode: ['floor', 'ceil', 'nearest'].includes(policy.roundingMode) ? policy.roundingMode : 'floor',
    graceMinutes: Number(policy.graceMinutes ?? 60),
    halfDayThresholdRatio: Number(policy.halfDayThresholdRatio ?? 0.5),
    weeklyOffPaid: policy.weeklyOffPaid !== undefined ? Boolean(policy.weeklyOffPaid) : true,
    hourlyProration: Boolean(policy.hourlyProration),
    requireVerifiedAttendance: policy.requireVerifiedAttendance !== undefined ? Boolean(policy.requireVerifiedAttendance) : true,
    absentDeductionBasis: policy.absentDeductionBasis || 'fixed_30_days',
    advanceRecoveryMode: policy.advanceRecoveryMode || 'full_balance',
  };
}

function classifyAttendanceDay({
  dateStr,
  punches = [],
  shiftStart = null,
  shiftEnd = null,
  isOvernight = false,
  breakMinutes = 0,
  graceLateMinutes = 0,
  earlyDepartureMinutes = 0,
  policy = {},
  isWeeklyOff = false,
  isHoliday = false,
  holidayName = null,
  approvedLeave = null,
  trainingDay = null,
  adminOverride = null,
} = {}) {
  const cfg = resolveDefaultPolicy(policy);

  const shiftStartMin = parseTimeToMinutes(shiftStart);
  const rawShiftEndMin = parseTimeToMinutes(shiftEnd);
  const shiftEndMin = (shiftStartMin !== null && rawShiftEndMin !== null && rawShiftEndMin <= shiftStartMin && isOvernight)
    ? rawShiftEndMin + 1440
    : rawShiftEndMin;
  const hasValidShift = shiftStartMin !== null && shiftEndMin !== null && shiftEndMin > shiftStartMin;
  const breakMins = Math.max(0, Number(breakMinutes || 0));

  // 1. Admin Override (legacy staff_attendance_day_overrides) takes precedence ONLY when shift is configured (OD-ATT-02)
  if (adminOverride && ['full', 'half', 'absent'].includes(adminOverride.day_status || adminOverride.dayStatus)) {
    if (!hasValidShift) {
      return {
        dateStr,
        dayStatus: 'shift not configured',
        payableFraction: 0.0,
        rawWorkedMinutes: null,
        workedMinutes: null,
        scheduledMinutes: null,
        shortfallMinutes: null,
        flaggedForAdmin: true,
        overridden: false,
        overrideReason: adminOverride.reason || null,
      };
    }
    const st = adminOverride.day_status || adminOverride.dayStatus;
    const frac = st === 'full' ? 1.0 : st === 'half' ? 0.5 : 0.0;
    return {
      dateStr,
      dayStatus: st,
      payableFraction: frac,
      rawWorkedMinutes: null,
      workedMinutes: null,
      scheduledMinutes: null,
      shortfallMinutes: null,
      flaggedForAdmin: false,
      overridden: true,
      overrideReason: adminOverride.reason || null,
    };
  }

  // 2. Weekly off
  if (isWeeklyOff) {
    return {
      dateStr,
      dayStatus: 'weekly_off',
      payableFraction: cfg.weeklyOffPaid ? 1.0 : 0.0,
      rawWorkedMinutes: 0,
      workedMinutes: 0,
      scheduledMinutes: 0,
      shortfallMinutes: 0,
      overtimeMinutes: 0,
      lateMinutes: 0,
      earlyDepartureMinutes: 0,
      isLate: false,
      isEarlyDeparture: false,
      flaggedForAdmin: false,
      overridden: false,
    };
  }

  // 2b. Holiday / operational closure
  if (isHoliday) {
    return {
      dateStr,
      dayStatus: 'holiday',
      holidayName: holidayName || null,
      payableFraction: cfg.weeklyOffPaid ? 1.0 : 0.0,
      rawWorkedMinutes: 0,
      workedMinutes: 0,
      scheduledMinutes: 0,
      shortfallMinutes: 0,
      overtimeMinutes: 0,
      lateMinutes: 0,
      earlyDepartureMinutes: 0,
      isLate: false,
      isEarlyDeparture: false,
      flaggedForAdmin: false,
      overridden: false,
    };
  }

  // 3. Approved leave
  if (approvedLeave) {
    const isPaid = Boolean(approvedLeave.is_paid ?? approvedLeave.isPaid);
    return {
      dateStr,
      dayStatus: isPaid ? 'paid_leave' : 'unpaid_leave',
      payableFraction: isPaid ? 1.0 : 0.0,
      rawWorkedMinutes: 0,
      workedMinutes: 0,
      scheduledMinutes: 0,
      shortfallMinutes: 0,
      flaggedForAdmin: false,
      overridden: false,
    };
  }

  // 3b. Attended training day with configurable pay treatment
  if (trainingDay) {
    const treatment = String(trainingDay.pay_treatment || trainingDay.payTreatment || 'paid_full');
    let dayStatus = 'training_paid';
    let payableFraction = 1.0;
    let stipendAmount = 0;
    if (treatment === 'paid_half') {
      dayStatus = 'training_half';
      payableFraction = 0.5;
    } else if (treatment === 'unpaid') {
      dayStatus = 'training_unpaid';
      payableFraction = 0.0;
    } else if (treatment === 'stipend') {
      dayStatus = 'training_stipend';
      payableFraction = 0.0;
      stipendAmount = Number(trainingDay.stipend_amount ?? trainingDay.stipendAmount ?? 0);
    }
    return {
      dateStr,
      dayStatus,
      payableFraction,
      stipendAmount,
      trainingTreatment: treatment,
      rawWorkedMinutes: 0,
      workedMinutes: 0,
      scheduledMinutes: 0,
      shortfallMinutes: 0,
      flaggedForAdmin: false,
      overridden: false,
    };
  }

  // Fail closed when shift_start/end is NULL or invalid: do not silently make 100% payable; flag for admin review (OD-ATT-02)
  if (!hasValidShift) {
    return {
      dateStr,
      dayStatus: 'shift not configured',
      payableFraction: 0.0,
      rawWorkedMinutes: null,
      workedMinutes: null,
      scheduledMinutes: null,
      shortfallMinutes: null,
      flaggedForAdmin: true,
      overridden: false,
    };
  }

  // 4. Collect check-in / check-out punches
  const ins = [];
  const outs = [];
  const hasExplicitStatus = (punches || []).some(p => Boolean(p && (p.verification_status ?? p.verificationStatus)));
  let hasVerifiedOrOverridden = false;
  let hasRejected = false;
  let hasAdminOverrideRow = false;
  let hasPendingPunch = false;
  for (const p of punches || []) {
    if (!p) continue;
    const vs = p.verification_status ?? p.verificationStatus;
    if (vs !== undefined && vs !== null && vs !== '') {
      if (vs === 'rejected') {
        hasRejected = true;
      } else if (vs === 'overridden') {
        hasVerifiedOrOverridden = true;
        hasAdminOverrideRow = true;
      } else if (vs === 'verified') {
        hasVerifiedOrOverridden = true;
      }
    }
    if (vs !== 'verified' && vs !== 'overridden' && (p.check_in_at || p.checkInAt || p.in || p.check_out_at || p.checkOutAt || p.out)) {
      hasPendingPunch = true;
    }
    // When verification is required, pending rows must not extend a verified work interval.
    if (cfg.requireVerifiedAttendance && hasExplicitStatus && vs !== 'verified' && vs !== 'overridden') continue;
    const ci = toIstMinutesOnDate(p.check_in_at || p.checkInAt || p.in, dateStr);
    let co = toIstMinutesOnDate(p.check_out_at || p.checkOutAt || p.out, dateStr);
    if (co !== null && isOvernight && shiftStartMin !== null && co < shiftStartMin && typeof (p.check_out_at || p.checkOutAt || p.out) === 'string' && /^\d{1,2}:\d{2}/.test(String(p.check_out_at || p.checkOutAt || p.out).trim())) {
      co += 1440;
    }
    if (ci !== null) ins.push(ci);
    if (co !== null) outs.push(co);
  }

  // Explicit Admin Override on staff_attendance_logs is deterministic whether raw punches exist or not (OD-PHC-01)
  // OD-PHC-04: `on_leave` override without a matching approved leave record must NOT auto-pay; return 0.0 and flag for admin.
  if (hasAdminOverrideRow) {
    const ovrRow = (punches || []).find((p) => p && (p.verification_status ?? p.verificationStatus) === 'overridden');
    const st = String(ovrRow?.status || 'present').toLowerCase();
    let frac;
    let flaggedForAdmin = false;
    if (st === 'present') {
      frac = 1.0;
    } else if (st === 'on_leave') {
      if (approvedLeave) {
        frac = Boolean(approvedLeave.is_paid ?? approvedLeave.isPaid) ? 1.0 : 0.0;
      } else {
        frac = 0.0;
        flaggedForAdmin = true;
      }
    } else if (st === 'half_day') {
      frac = 0.5;
    } else if (st === 'weekly_off') {
      frac = cfg.weeklyOffPaid ? 1.0 : 0.0;
    } else {
      frac = 0.0;
    }
    return {
      dateStr,
      dayStatus: st,
      payableFraction: frac,
      rawWorkedMinutes: null,
      workedMinutes: null,
      scheduledMinutes: null,
      shortfallMinutes: null,
      flaggedForAdmin,
      overridden: true,
      overrideReason: ovrRow?.admin_note || ovrRow?.adminNote || ovrRow?.reason || null,
    };
  }

  // Supervisor-rejected attendance is NEVER payable unless superseded by an explicit Admin Override (OD-ATT-01)
  if (hasRejected && !hasAdminOverrideRow) {
    return {
      dateStr,
      dayStatus: 'rejected',
      payableFraction: 0.0,
      rawWorkedMinutes: null,
      workedMinutes: null,
      scheduledMinutes: null,
      shortfallMinutes: null,
      flaggedForAdmin: true,
      overridden: false,
    };
  }

  // Safeguard: unverified attendance must NEVER silently become fully payable
  if (cfg.requireVerifiedAttendance && hasExplicitStatus && (!hasVerifiedOrOverridden || hasPendingPunch)) {
    return {
      dateStr,
      dayStatus: 'unverified',
      payableFraction: 0.0,
      rawWorkedMinutes: null,
      workedMinutes: null,
      scheduledMinutes: null,
      shortfallMinutes: null,
      flaggedForAdmin: true,
      overridden: false,
    };
  }

  if (ins.length === 0 && outs.length === 0) {
    return {
      dateStr,
      dayStatus: 'absent',
      payableFraction: 0.0,
      rawWorkedMinutes: 0,
      workedMinutes: 0,
      scheduledMinutes: null,
      shortfallMinutes: null,
      flaggedForAdmin: false,
      overridden: false,
    };
  }

  // Missing check-out or single punch -> incomplete, flagged for admin, DO NOT auto-deduct
  if (ins.length === 0 || outs.length === 0) {
    return {
      dateStr,
      dayStatus: 'incomplete',
      payableFraction: 1.0,
      rawWorkedMinutes: null,
      workedMinutes: null,
      scheduledMinutes: null,
      shortfallMinutes: null,
      flaggedForAdmin: true,
      overridden: false,
    };
  }

  const firstIn = Math.min(...ins);
  const lastOut = Math.max(...outs);

  const clippedIn = Math.max(firstIn, shiftStartMin);
  const clippedOut = Math.min(lastOut, shiftEndMin);
  const actualSpanMinutes = Math.max(0, lastOut - firstIn);
  const rawWorkedMinutes = Math.max(0, (clippedOut - clippedIn) - breakMins);
  const workedMinutes = roundToBlocks(rawWorkedMinutes, cfg.blockMinutes, cfg.roundingMode);
  const scheduledMinutes = Math.max(1, (shiftEndMin - shiftStartMin) - breakMins);
  const shortfallMinutes = Math.max(0, scheduledMinutes - workedMinutes);
  const overtimeMinutes = Math.max(0, (actualSpanMinutes - breakMins) - scheduledMinutes);
  const lateThreshold = shiftStartMin + Math.max(0, Number(graceLateMinutes || 0));
  const lateMinutes = firstIn > lateThreshold ? (firstIn - shiftStartMin) : 0;
  const earlyDepThreshold = shiftEndMin - Math.max(0, Number(earlyDepartureMinutes || 0));
  const earlyDepMins = lastOut < earlyDepThreshold ? (shiftEndMin - lastOut) : 0;

  if (cfg.hourlyProration) {
    const frac = round4(Math.min(1, workedMinutes / scheduledMinutes));
    const st = frac >= 1 ? 'full' : frac > 0 ? 'prorated' : 'absent';
    return {
      dateStr,
      dayStatus: st,
      payableFraction: frac,
      rawWorkedMinutes,
      actualSpanMinutes,
      breakDeductedMinutes: breakMins,
      workedMinutes,
      scheduledMinutes,
      shortfallMinutes,
      overtimeMinutes,
      lateMinutes,
      earlyDepartureMinutes: earlyDepMins,
      isLate: lateMinutes > 0,
      isEarlyDeparture: earlyDepMins > 0,
      flaggedForAdmin: false,
      overridden: false,
    };
  }

  let dayStatus;
  let payableFraction;
  if (shortfallMinutes < cfg.graceMinutes) {
    dayStatus = 'full';
    payableFraction = 1.0;
  } else if (workedMinutes >= scheduledMinutes * cfg.halfDayThresholdRatio) {
    dayStatus = 'half';
    payableFraction = 0.5;
  } else {
    dayStatus = 'absent';
    payableFraction = 0.0;
  }

  return {
    dateStr,
    dayStatus,
    payableFraction,
    rawWorkedMinutes,
    actualSpanMinutes,
    breakDeductedMinutes: breakMins,
    workedMinutes,
    scheduledMinutes,
    shortfallMinutes,
    overtimeMinutes,
    lateMinutes,
    earlyDepartureMinutes: earlyDepMins,
    isLate: lateMinutes > 0,
    isEarlyDeparture: earlyDepMins > 0,
    flaggedForAdmin: false,
    overridden: false,
  };
}

module.exports = {
  parseTimeToMinutes,
  toIstMinutesOnDate,
  roundToBlocks,
  resolveDefaultPolicy,
  classifyAttendanceDay,
};
