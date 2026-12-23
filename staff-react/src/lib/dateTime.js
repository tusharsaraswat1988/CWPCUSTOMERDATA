/**
 * Re-export unified IST Date & Time utilities from the canonical Admin implementation
 * plus Hindi-aware formatting helpers for Staff PWA.
 */
import {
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
};

export const MONTH_NAMES_HI = [
  'जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून',
  'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर',
];

export const WEEKDAY_SHORT_HI = ['रवि', 'सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि'];

const WEEKDAY_HI_MAP = {
  sunday: 'रविवार',
  monday: 'सोमवार',
  tuesday: 'मंगलवार',
  wednesday: 'बुधवार',
  thursday: 'गुरुवार',
  friday: 'शुक्रवार',
  saturday: 'शनिवार',
  sun: 'रवि',
  mon: 'सोम',
  tue: 'मंगल',
  wed: 'बुध',
  thu: 'गुरु',
  fri: 'शुक्र',
  sat: 'शनि',
};

export function localizeWeekday(value, lang = 'en') {
  const raw = String(value || '').trim();
  if (!raw || lang !== 'hi') return raw;
  const parts = raw.split(',').map((p) => {
    const key = p.trim().toLowerCase();
    return WEEKDAY_HI_MAP[key] || p.trim();
  });
  return parts.join(', ');
}

export function formatStaffDateDisplay(value, lang = 'en', { compact = false, fallback = '—' } = {}) {
  const ymd = formatIstDateKey(value);
  if (!ymd) return fallback;
  if (lang !== 'hi') {
    return formatIstDateDisplay(ymd, { compact, fallback });
  }
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (compact) {
    return `${String(d).padStart(2, '0')} ${MONTH_NAMES_HI[m - 1] || ''} ${y}`;
  }
  const wd = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'][dt.getUTCDay()] || '';
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y} · ${wd}`;
}

export function formatStaffTimeDisplay(value, lang = 'en', options = {}) {
  const str = formatIstTime(value, options);
  if (lang !== 'hi' || !str || str === '—') return str;
  return str.replace(/\bAM\b/g, 'सुबह').replace(/\bPM\b/g, 'शाम');
}
