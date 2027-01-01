/**
 * CWP Staff Presentation Helpers
 * Centralizes:
 * - Internal terminology sanitization (never exposing "Legacy:", "[ADMIN OVERRIDE: ...]", raw ISO timestamps)
 * - Friendly Hinglish / Hindi / English status chip model (never mapping unverified completed jobs to verified)
 * - Simple IST date/time formatting for field staff
 */
import { formatIstDateKey, formatIstTime, getCurrentIstDate, shiftIstDate, MONTH_NAMES } from './dateTime.js';

const LOCATION_LABEL_MAP = {
  home: { hinglish: 'Ghar', hi: 'घर', en: 'Home' },
  house: { hinglish: 'Ghar', hi: 'घर', en: 'House' },
  office: { hinglish: 'Office', hi: 'ऑफ़िस', en: 'Office' },
  shop: { hinglish: 'Shop', hi: 'दुकान', en: 'Shop' },
  parking: { hinglish: 'Parking', hi: 'पार्किंग', en: 'Parking' },
  apartment: { hinglish: 'Flat', hi: 'फ़्लैट', en: 'Flat' },
  flat: { hinglish: 'Flat', hi: 'फ़्लैट', en: 'Flat' },
  society: { hinglish: 'Society', hi: 'सोसाइटी', en: 'Society' },
};

/**
 * Strips internal migration/origin prefixes like "Legacy:" and maps location types to simple labels.
 * @param {string} raw
 * @param {'hinglish' | 'hi' | 'en'} [lang]
 */
export function cleanStaffLocationText(raw, lang = 'hinglish') {
  let s = String(raw || '').trim();
  if (!s) return '';
  // Remove internal origin markers without altering real address details
  s = s.replace(/^\s*(?:home|house|office|shop|parking)\s*[·•\-]\s*(?:legacy|migrated|imported)\s*[:\-–—]\s*/i, '').trim();
  s = s.replace(/\b(?:legacy|migrated|imported)\s*[:\-–—]\s*/gi, '').trim();
  s = s.replace(/\s+/g, ' ');
  return s;
}

/**
 * @param {string} rawType
 * @param {'hinglish' | 'hi' | 'en'} [lang]
 */
export function localizeLocationType(rawType, lang = 'hinglish') {
  const key = String(rawType || '').trim().toLowerCase();
  if (!key || key === 'legacy' || key === 'migrated' || key === 'unknown') return '';
  const mapped = LOCATION_LABEL_MAP[key];
  if (mapped) return mapped[lang] || mapped.hinglish;
  return cleanStaffLocationText(rawType, lang);
}

/**
 * Parses internal bracketed admin override notes into safe, truthful staff-facing statements.
 * Original audit notes in DB remain completely untouched.
 * @param {string} rawNote
 * @param {'hinglish' | 'hi' | 'en'} [lang]
 * @returns {{ messages: string[], cleanNote: string }}
 */
export function parseStaffJobNotes(rawNote, lang = 'hinglish') {
  const text = String(rawNote || '').trim();
  if (!text) return { messages: [], cleanNote: '' };

  const messages = [];
  const hasAdminOverride = /\[\s*ADMIN\s+OVERRIDE\b[^\]]*\]/i.test(text);
  const hasCustomerConfirmed = /\[\s*Customer\s+Confirmed\s*\]/i.test(text);

  if (hasAdminOverride) {
    messages.push(
      lang === 'hi'
        ? 'CWP ऑफ़िस ने काम कन्फर्म किया है।'
        : lang === 'en'
        ? 'Confirmed by CWP office.'
        : 'CWP office ne kaam confirm kiya hai.'
    );
  }
  if (hasCustomerConfirmed) {
    messages.push(
      lang === 'hi'
        ? 'कस्टमर से कन्फर्मेशन मिल गया है।'
        : lang === 'en'
        ? 'Confirmed by customer.'
        : 'Customer se confirmation mil gaya hai.'
    );
  }

  let cleanNote = text
    .replace(/\[\s*ADMIN\s+OVERRIDE\b[^\]]*\]/gi, '')
    .replace(/\[\s*Customer\s+Confirmed\s*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip raw technical prefixes if any remain
  cleanNote = cleanNote.replace(/^(?:override|system|auto)\s*:\s*/i, '').trim();

  return { messages, cleanNote };
}

/**
 * Formats a booking date + optional time without raw ISO strings or bogus 00:00 midnight times.
 * Output examples: "Aaj, 3:00 PM", "Kal, 9:00 AM", "31 Dec", "31 Dec, 3:00 PM".
 * @param {string | Date | null | undefined} dateValue
 * @param {string | null | undefined} timeValue
 * @param {'hinglish' | 'hi' | 'en'} [lang]
 */
export function formatStaffSchedule(dateValue, timeValue = null, lang = 'hinglish') {
  const ymd = formatIstDateKey(dateValue);
  let dateLabel = '';

  if (ymd) {
    const today = getCurrentIstDate();
    const tomorrow = shiftIstDate(today, 1);
    const yesterday = shiftIstDate(today, -1);
    if (ymd === today) {
      dateLabel = lang === 'hi' ? 'आज' : lang === 'en' ? 'Today' : 'Aaj';
    } else if (ymd === tomorrow) {
      dateLabel = lang === 'hi' ? 'कल' : lang === 'en' ? 'Tomorrow' : 'Kal';
    } else if (ymd === yesterday) {
      dateLabel = lang === 'hi' ? 'कल (बीता)' : lang === 'en' ? 'Yesterday' : 'Kal';
    } else {
      const [, m, d] = ymd.split('-').map(Number);
      const mon = (MONTH_NAMES[m - 1] || '').slice(0, 3);
      dateLabel = `${d} ${mon}`.trim();
    }
  }

  let timeLabel = '';
  const rawTime = String(timeValue || '').trim();
  if (rawTime && !/^00:00(:00)?$/.test(rawTime)) {
    const formatted = formatIstTime(rawTime, { includeSeconds: false });
    if (formatted && formatted !== '—') {
      timeLabel = lang === 'hi'
        ? formatted.replace(/\bAM\b/g, 'सुबह').replace(/\bPM\b/g, 'शाम')
        : formatted;
    }
  }

  if (dateLabel && timeLabel) return `${dateLabel}, ${timeLabel}`;
  return dateLabel || timeLabel || '';
}

/**
 * Centralized operational status chip metadata.
 * Preserves distinction between completed (submitted/pending review) and verified.
 */
export function getStaffJobStatusMeta(rawStatus, {
  lang = 'hinglish',
  syncConflict = false,
  syncFailed = false,
  syncWaiting = false,
  isStopped = false,
  isCarMissing = false,
  isDone = false,
  isVerified = false,
} = {}) {
  const s = String(rawStatus || '').trim().toLowerCase();

  const pick = (hinglish, hi, en) => (lang === 'hi' ? hi : lang === 'en' ? en : hinglish);

  if (syncConflict) {
    return { label: pick('Office se alag hai — refresh karein', 'ऑफ़िस से अलग है — रीफ़्रेश करें', 'Out of sync — refresh'), tone: 'warning', icon: 'sync_problem' };
  }
  if (syncFailed) {
    return { label: pick('Submit nahi hua — dobara try karein', 'सबमिट नहीं हुआ — दोबारा प्रयास करें', 'Sync failed — retry'), tone: 'danger', icon: 'error' };
  }
  if (syncWaiting) {
    return { label: pick('Phone mein saved hai', 'फ़ोन में सेव है', 'Saved on phone'), tone: 'warning', icon: 'cloud_upload' };
  }
  if (isStopped) {
    return { label: pick('Service ruki hui hai', 'सर्विस रुकी हुई है', 'Paused'), tone: 'neutral', icon: 'pause_circle' };
  }
  if (isCarMissing || s === 'car_not_available' || s === 'car_not_present' || s === 'customer_unavailable' || s === 'failed') {
    return { label: pick('Dikkat office ko bata di hai', 'दिक्कत ऑफ़िस को बता दी है', 'Issue reported'), tone: 'warning', icon: 'report_problem' };
  }
  if (s === 'cancelled') {
    return { label: pick('Kaam radd — Do Not Clean', 'काम रद्द — साफ न करें', 'Cancelled — Do Not Clean'), tone: 'danger', icon: 'block', pulse: false };
  }
  if (isVerified || s === 'verified') {
    return { label: pick('Kaam poora', 'काम पूरा', 'Completed & verified'), tone: 'success', icon: 'check_circle', pulse: false };
  }
  if (s === 'pending_review') {
    return { label: pick('Office ki manzoori baaki', 'ऑफ़िस से मंज़ूरी बाकी', 'Pending office approval'), tone: 'warning', icon: 'hourglass_top', pulse: false };
  }
  if (isDone || s === 'completed') {
    return { label: pick('Kaam poora', 'काम पूरा', 'Completed'), tone: 'success', icon: 'task_alt', pulse: false };
  }
  if (s === 'in_progress') {
    return { label: pick('Kaam chal raha hai', 'काम चल रहा है', 'In progress'), tone: 'active', icon: 'play_circle', pulse: true };
  }
  if (s === 'enrolled' || s === 'accepted') {
    return { label: pick('Kaam mil gaya', 'काम मिल गया', 'Ready to start'), tone: 'teal', icon: 'check_circle', pulse: false };
  }
  if (s === 'assigned') {
    return { label: pick('Naya kaam', 'नया काम', 'New job'), tone: 'info', icon: 'fiber_new', pulse: false };
  }
  if (s === 'scheduled') {
    return { label: pick('Naya kaam', 'नया काम', 'Scheduled'), tone: 'neutral', icon: 'schedule', pulse: false };
  }
  return { label: pick('Jaanch baaki', 'जाँच बाकी', 'Pending check'), tone: 'warning', icon: 'pending_actions', pulse: false };
}
