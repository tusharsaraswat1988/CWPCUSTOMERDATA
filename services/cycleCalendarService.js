/**
 * =========================================================================
 * CWP B5-D — Pure Asia/Kolkata (IST) Anniversary Cycle Calendar Service
 *
 * Implements:
 *   - Original anniversary_day (1..31) preservation across all cycles
 *   - Month-end clamping (e.g. Jan 31 -> Feb 28/29 -> Mar 31 -> Apr 30)
 *   - Leap-year handling (2024, 2028, etc.)
 *   - Zero overlaps, zero gaps: cycleEnd(k) = addDaysIst(cycleStart(k + 1), -1)
 *   - Dynamic Indian Financial Year helper (Apr 1 - Mar 31)
 * =========================================================================
 */
'use strict';

function toIstDateStr(val = null) {
  if (!val) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  if (val instanceof Date) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(val);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return s.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(parsed);
}

function parseYmd(ymd) {
  const s = toIstDateStr(ymd);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`Invalid YYYY-MM-DD date: '${ymd}'`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

function formatYmd(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function daysInMonth(year, month1to12) {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

function addDaysIst(ymd, deltaDays) {
  const { year, month, day } = parseYmd(ymd);
  const dt = new Date(Date.UTC(year, month - 1, day + Number(deltaDays || 0)));
  return formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function addMonthsClamped(baseYear, baseMonth1to12, monthsToAdd, anchorDay) {
  const totalMonths = (baseYear * 12 + (baseMonth1to12 - 1)) + Number(monthsToAdd || 0);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const clampedDay = Math.min(Number(anchorDay), daysInMonth(targetYear, targetMonth));
  return formatYmd(targetYear, targetMonth, clampedDay);
}

/**
 * Computes exact IST [startDate, endDate] for cycle `cycleNumber` (>= 1)
 * anchored at `anchorStartDateStr` with `originalAnchorDay` (1..31).
 */
function computeCycleBounds(anchorStartDateStr, cycleNumber = 1, originalAnchorDay = null) {
  const cycleNum = Number(cycleNumber);
  if (!Number.isInteger(cycleNum) || cycleNum < 1) {
    throw new Error(`cycleNumber must be a positive integer (got ${cycleNumber})`);
  }
  const { year, month, day } = parseYmd(anchorStartDateStr);
  const anchorDay = originalAnchorDay != null ? Number(originalAnchorDay) : day;
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
    throw new Error(`originalAnchorDay must be 1..31 (got ${anchorDay})`);
  }

  const startDate = addMonthsClamped(year, month, cycleNum - 1, anchorDay);
  const nextCycleStart = addMonthsClamped(year, month, cycleNum, anchorDay);
  const endDate = addDaysIst(nextCycleStart, -1);

  return {
    cycleNumber: cycleNum,
    anniversaryDay: anchorDay,
    startDate,
    endDate,
    nextCycleStartDate: nextCycleStart,
  };
}

/**
 * Computes the next cycle's bounds from a parent contract row.
 * Uses `first_booking_date` (or `start_date` if `first_booking_date` is null)
 * and `anniversary_day` to ensure February clamping never permanently shifts the anchor.
 */
function computeNextCycleBounds(parentContract) {
  if (!parentContract) throw new Error('parentContract is required');
  const currentCycle = Number(parentContract.cycle_number || 1);
  const nextCycle = currentCycle + 1;

  const anchorSource = parentContract.first_booking_date || parentContract.start_date;
  const parsedCurrentStart = parseYmd(parentContract.start_date);
  const anchorDay = parentContract.anniversary_day != null
    ? Number(parentContract.anniversary_day)
    : parseYmd(anchorSource).day;

  // Derive Cycle 1's base year/month by stepping back (currentCycle - 1) months from current start_date
  const totalCurrentMonths = parsedCurrentStart.year * 12 + (parsedCurrentStart.month - 1);
  const cycle1TotalMonths = totalCurrentMonths - (currentCycle - 1);
  const cycle1Year = Math.floor(cycle1TotalMonths / 12);
  const cycle1Month = (cycle1TotalMonths % 12) + 1;
  const cycle1AnchorStr = formatYmd(cycle1Year, cycle1Month, Math.min(anchorDay, daysInMonth(cycle1Year, cycle1Month)));

  const nextBounds = computeCycleBounds(cycle1AnchorStr, nextCycle, anchorDay);
  // Guarantee continuity: next cycle must start on addDaysIst(parent.end_date, 1)
  const expectedStart = addDaysIst(parentContract.end_date, 1);
  if (nextBounds.startDate !== expectedStart && parentContract.first_booking_date) {
    // Re-anchor from first_booking_date if parent.start_date had prior drift
    const fbBounds = computeCycleBounds(parentContract.first_booking_date, nextCycle, anchorDay);
    if (fbBounds.startDate === expectedStart) {
      return fbBounds;
    }
  }
  return nextBounds;
}

/**
 * Dynamic Indian Financial Year (e.g. 2026-04-01 .. 2027-03-31 => '2026-27').
 */
function getIndianFinancialYear(ymd = null) {
  const { year, month } = parseYmd(ymd || toIstDateStr());
  const startYear = month >= 4 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endYearShort}`;
}

module.exports = {
  toIstDateStr,
  parseYmd,
  formatYmd,
  daysInMonth,
  addDaysIst,
  addMonthsClamped,
  computeCycleBounds,
  computeNextCycleBounds,
  getIndianFinancialYear,
};
