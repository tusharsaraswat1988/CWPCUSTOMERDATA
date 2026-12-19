/**
 * Re-export unified IST Date & Time utilities from the canonical Admin implementation
 * so Admin V2 and Staff PWA share identical, deterministic formatting and parsing.
 */
export {
  IST_TIMEZONE,
  MONTH_NAMES,
  WEEKDAY_SHORT,
  isValidDateValue,
  isValidTimeValue,
  getCurrentIstDate,
  getCurrentIstMonthKey,
  getCurrentIstDateTimeParts,
  formatIstDateKey,
  extractIstDate,
  shiftIstDate,
  compareIstDateKeys,
  formatIstDateDisplay,
  parseTimeTo24Parts,
  formatIstTime,
  formatIstDateTime,
  formatIstDateTimeCompact,
  formatRelativeIstDate,
  formatIstDateWithRelative,
  istDateTimeLocalToIso,
  isoToIstDateTimeParts,
  getMonthCalendarDays,
} from '../../../admin-react/src/lib/dateTime.js';
