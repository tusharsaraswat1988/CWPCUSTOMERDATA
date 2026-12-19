/**
 * CWP Unified Date & Time Utilities
 * Business Timezone: Asia/Kolkata (IST, UTC+05:30)
 *
 * Strictly separates:
 *  A. Date-only calendar keys (YYYY-MM-DD) — never parsed with `new Date("YYYY-MM-DD")`
 *     so calendar dates never shift across browser timezones.
 *  B. Instant timestamps (ISO-8601 with Z/offset, Date, epoch ms) — formatted in Asia/Kolkata.
 *  C. Time-only strings (HH:MM or HH:MM:SS, 24-hour API wire format).
 */

export const IST_TIMEZONE = 'Asia/Kolkata';

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_24_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const TIME_12_RE = /^(0?[1-9]|1[0-2]):([0-5]\d)(?::([0-5]\d))?\s*(AM|PM)$/i;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isValidCalendarYmd(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Parse a date-only string strictly without timezone shift.
 * @param {unknown} value
 * @returns {{ year: number, month: number, day: number, ymd: string } | null}
 */
function parseDateOnly(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const m = YMD_RE.exec(trimmed);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!isValidCalendarYmd(year, month, day)) return null;
  return { year, month, day, ymd: `${pad2(year)}-${pad2(month)}-${pad2(day)}` };
}

/**
 * Parse an instant timestamp (Date, epoch ms, or ISO timestamp string).
 * Rejects bare YYYY-MM-DD so callers handle date-only values explicitly.
 * @param {unknown} value
 * @returns {Date | null}
 */
function parseTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || YMD_RE.test(trimmed)) return null;
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

const istPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'long',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/**
 * Extract IST calendar and clock parts from a valid Date instant.
 * @param {Date} date
 */
function getIstPartsFromDate(date) {
  const parts = istPartsFormatter.formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  // Intl hour12:false can emit '24' for midnight in some ICU builds
  const rawHour = Number(map.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute);
  const second = Number(map.second);
  const weekday = map.weekday || WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday,
    ymd: `${pad2(year)}-${pad2(month)}-${pad2(day)}`,
  };
}

/**
 * Validate whether a value is a valid date-only string or instant timestamp.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidDateValue(value) {
  if (parseDateOnly(value)) return true;
  if (parseTimestamp(value)) return true;
  return false;
}

/**
 * Validate whether a value is a valid 24h (HH:MM or HH:MM:SS) or 12h time string.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidTimeValue(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return TIME_24_RE.test(trimmed) || TIME_12_RE.test(trimmed);
}

/**
 * Get current IST calendar date as YYYY-MM-DD.
 * @returns {string}
 */
export function getCurrentIstDate() {
  return getIstPartsFromDate(new Date()).ymd;
}

/**
 * Get current IST YYYY-MM month key.
 * @returns {string}
 */
export function getCurrentIstMonthKey() {
  const { year, month } = getIstPartsFromDate(new Date());
  return `${year}-${pad2(month)}`;
}

/**
 * Get current IST date & time parts.
 */
export function getCurrentIstDateTimeParts() {
  return getIstPartsFromDate(new Date());
}

/**
 * Convert any valid date-only or timestamp value to an IST YYYY-MM-DD calendar key.
 * Returns '' for null, undefined, or invalid values.
 * @param {unknown} value
 * @returns {string}
 */
export function formatIstDateKey(value) {
  if (value === null || value === undefined || value === '') return '';
  const dateOnly = parseDateOnly(value);
  if (dateOnly) return dateOnly.ymd;
  const ts = parseTimestamp(value);
  if (ts) return getIstPartsFromDate(ts).ymd;
  return '';
}

/**
 * Backward-compatible alias for formatIstDateKey.
 * @param {unknown} value
 * @returns {string}
 */
export function extractIstDate(value) {
  return formatIstDateKey(value);
}

/**
 * Shift an IST calendar date (or timestamp) by `days` calendar days.
 * Uses pure Date.UTC arithmetic so it never drifts across browser timezones.
 * @param {unknown} value
 * @param {number} [days=0]
 * @returns {string} YYYY-MM-DD or '' if base value is invalid
 */
export function shiftIstDate(value, days = 0) {
  const baseKey = value === undefined || value === null || value === ''
    ? getCurrentIstDate()
    : formatIstDateKey(value);
  const parsed = parseDateOnly(baseKey);
  if (!parsed) return '';
  const delta = Number(days || 0);
  if (!Number.isFinite(delta)) return parsed.ymd;
  const utc = Date.UTC(parsed.year, parsed.month - 1, parsed.day + Math.trunc(delta));
  const dt = new Date(utc);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * Compare two date values by their IST calendar key.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {number} -1, 0, or 1 (returns 0 if either is invalid)
 */
export function compareIstDateKeys(a, b) {
  const ka = formatIstDateKey(a);
  const kb = formatIstDateKey(b);
  if (!ka || !kb) return 0;
  if (ka < kb) return -1;
  if (ka > kb) return 1;
  return 0;
}

function getDateDisplayParts(value) {
  const dateOnly = parseDateOnly(value);
  if (dateOnly) {
    const weekdayIdx = new Date(Date.UTC(dateOnly.year, dateOnly.month - 1, dateOnly.day)).getUTCDay();
    return {
      year: dateOnly.year,
      month: dateOnly.month,
      day: dateOnly.day,
      weekday: WEEKDAYS[weekdayIdx],
      ymd: dateOnly.ymd,
    };
  }
  const ts = parseTimestamp(value);
  if (ts) {
    return getIstPartsFromDate(ts);
  }
  return null;
}

/**
 * Format a date-only key or timestamp for display in IST.
 * Standard: "DD/MM/YYYY · Weekday" (e.g. "19/12/2026 · Saturday")
 * Compact:  "DD Mon YYYY" (e.g. "19 Dec 2026")
 * @param {unknown} value
 * @param {{ compact?: boolean, fallback?: string }} [options]
 * @returns {string}
 */
export function formatIstDateDisplay(value, { compact = false, fallback = '—' } = {}) {
  const parts = getDateDisplayParts(value);
  if (!parts) return fallback;
  if (compact) {
    return `${pad2(parts.day)} ${MONTHS_SHORT[parts.month - 1]} ${parts.year}`;
  }
  return `${pad2(parts.day)}/${pad2(parts.month)}/${parts.year} · ${parts.weekday}`;
}

function format12HourClock(hour24, minute, second, includeSeconds) {
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  if (includeSeconds) {
    return `${pad2(h12)}:${pad2(minute)}:${pad2(second)} ${period}`;
  }
  return `${pad2(h12)}:${pad2(minute)} ${period}`;
}

/**
 * Parse a 24h or 12h time string into { hour, minute, second }.
 * @param {unknown} value
 * @returns {{ hour: number, minute: number, second: number } | null}
 */
export function parseTimeTo24Parts(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const m24 = TIME_24_RE.exec(trimmed);
  if (m24) {
    return {
      hour: Number(m24[1]),
      minute: Number(m24[2]),
      second: m24[3] !== undefined ? Number(m24[3]) : 0,
    };
  }
  const m12 = TIME_12_RE.exec(trimmed);
  if (m12) {
    let hour = Number(m12[1]) % 12;
    if (m12[4].toUpperCase() === 'PM') hour += 12;
    return {
      hour,
      minute: Number(m12[2]),
      second: m12[3] !== undefined ? Number(m12[3]) : 0,
    };
  }
  return null;
}

/**
 * Format an instant timestamp or HH:MM(:SS) time string in IST.
 * Standard: "HH:MM:SS AM/PM" (e.g. "08:30:45 AM")
 * Compact / includeSeconds=false: "HH:MM AM/PM" (e.g. "08:30 AM")
 * @param {unknown} value
 * @param {{ includeSeconds?: boolean, compact?: boolean, showTz?: boolean, fallback?: string }} [options]
 * @returns {string}
 */
export function formatIstTime(
  value,
  { includeSeconds = true, compact = false, showTz = false, fallback = '—' } = {}
) {
  if (value === null || value === undefined || value === '') return fallback;
  const withSec = compact ? false : includeSeconds;
  const suffix = showTz ? ' IST' : '';

  const timeParts = parseTimeTo24Parts(value);
  if (timeParts) {
    return `${format12HourClock(timeParts.hour, timeParts.minute, timeParts.second, withSec)}${suffix}`;
  }

  const ts = parseTimestamp(value);
  if (!ts) return fallback;
  const parts = getIstPartsFromDate(ts);
  return `${format12HourClock(parts.hour, parts.minute, parts.second, withSec)}${suffix}`;
}

/**
 * Format an instant timestamp (or date-only fallback) as IST Date & Time.
 * Standard: "DD/MM/YYYY · Weekday · HH:MM:SS AM/PM"
 * @param {unknown} value
 * @param {{ includeSeconds?: boolean, showTz?: boolean, fallback?: string }} [options]
 * @returns {string}
 */
export function formatIstDateTime(
  value,
  { includeSeconds = true, showTz = false, fallback = '—' } = {}
) {
  if (value === null || value === undefined || value === '') return fallback;
  const dateOnly = parseDateOnly(value);
  if (dateOnly) {
    return formatIstDateDisplay(dateOnly.ymd, { fallback });
  }
  const ts = parseTimestamp(value);
  if (!ts) return fallback;
  const p = getIstPartsFromDate(ts);
  const dateStr = `${pad2(p.day)}/${pad2(p.month)}/${p.year} · ${p.weekday}`;
  const timeStr = format12HourClock(p.hour, p.minute, p.second, includeSeconds);
  return `${dateStr} · ${timeStr}${showTz ? ' IST' : ''}`;
}

/**
 * Format an instant timestamp in compact IST form: "19 Dec · 08:30 AM".
 * @param {unknown} value
 * @param {{ fallback?: string }} [options]
 * @returns {string}
 */
export function formatIstDateTimeCompact(value, { fallback = '—' } = {}) {
  if (value === null || value === undefined || value === '') return fallback;
  const dateOnly = parseDateOnly(value);
  if (dateOnly) {
    return `${pad2(dateOnly.day)} ${MONTHS_SHORT[dateOnly.month - 1]}`;
  }
  const ts = parseTimestamp(value);
  if (!ts) return fallback;
  const p = getIstPartsFromDate(ts);
  const timeStr = format12HourClock(p.hour, p.minute, p.second, false);
  return `${pad2(p.day)} ${MONTHS_SHORT[p.month - 1]} · ${timeStr}`;
}

/**
 * Return relative IST date label ("Today", "Yesterday", "Tomorrow") or formatted date.
 * @param {unknown} value
 * @param {unknown} [referenceDate]
 * @param {{ compact?: boolean, fallback?: string }} [options]
 * @returns {string}
 */
export function formatRelativeIstDate(value, referenceDate, { compact = false, fallback = '—' } = {}) {
  const key = formatIstDateKey(value);
  if (!key) return fallback;
  const ref = referenceDate ? formatIstDateKey(referenceDate) : getCurrentIstDate();
  if (key === ref) return 'Today';
  if (key === shiftIstDate(ref, -1)) return 'Yesterday';
  if (key === shiftIstDate(ref, 1)) return 'Tomorrow';
  return formatIstDateDisplay(key, { compact, fallback });
}

/**
 * Return relative label paired with actual formatted date when relative applies,
 * e.g. "Today · 19/12/2026 · Saturday", or just "19/12/2026 · Saturday".
 * @param {unknown} value
 * @param {unknown} [referenceDate]
 * @param {{ compact?: boolean, fallback?: string }} [options]
 * @returns {string}
 */
export function formatIstDateWithRelative(value, referenceDate, { compact = false, fallback = '—' } = {}) {
  const key = formatIstDateKey(value);
  if (!key) return fallback;
  const formatted = formatIstDateDisplay(key, { compact, fallback });
  const ref = referenceDate ? formatIstDateKey(referenceDate) : getCurrentIstDate();
  if (key === ref) return `Today · ${formatted}`;
  if (key === shiftIstDate(ref, -1)) return `Yesterday · ${formatted}`;
  if (key === shiftIstDate(ref, 1)) return `Tomorrow · ${formatted}`;
  return formatted;
}

/**
 * Convert an IST date (YYYY-MM-DD) and IST time (HH:MM or HH:MM:SS) to a UTC ISO string.
 * @param {string} ymd
 * @param {string} [hhmm='00:00']
 * @returns {string} ISO-8601 UTC string or '' if invalid
 */
export function istDateTimeLocalToIso(ymd, hhmm = '00:00') {
  const d = parseDateOnly(ymd);
  if (!d) return '';
  const t = parseTimeTo24Parts(hhmm || '00:00');
  if (!t) return '';
  // IST = UTC + 05:30 => UTC = IST - 330 minutes
  const utcMs = Date.UTC(d.year, d.month - 1, d.day, t.hour, t.minute, t.second) - 330 * 60 * 1000;
  return new Date(utcMs).toISOString();
}

/**
 * Convert an ISO timestamp to IST { date: 'YYYY-MM-DD', time: 'HH:MM' }.
 * @param {unknown} iso
 * @returns {{ date: string, time: string }}
 */
export function isoToIstDateTimeParts(iso) {
  const ts = parseTimestamp(iso);
  if (!ts) return { date: '', time: '' };
  const p = getIstPartsFromDate(ts);
  return {
    date: p.ymd,
    time: `${pad2(p.hour)}:${pad2(p.minute)}`,
  };
}

/**
 * Build a 6-week (42-cell) calendar grid for a given year and 1-based month.
 * @param {number} year
 * @param {number} month 1-12
 * @returns {Array<{ ymd: string, day: number, inMonth: boolean, weekdayIndex: number }>}
 */
export function getMonthCalendarDays(year, month) {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const startUtc = Date.UTC(year, month - 1, 1 - firstDow);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(startUtc + i * 86400000);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    cells.push({
      ymd: `${y}-${pad2(m)}-${pad2(d)}`,
      day: d,
      inMonth: y === year && m === month,
      weekdayIndex: dt.getUTCDay(),
    });
  }
  return cells;
}

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const WEEKDAY_SHORT = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
