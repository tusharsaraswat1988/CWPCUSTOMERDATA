# CWP Data App — Unified Date & Time System Architecture Design

**Branch:** `feature/unified-date-time-system`  
**Business Timezone:** `Asia/Kolkata` (IST, UTC+05:30, no DST)

---

## 1. Unified Display Standard

| Category | Standard Format | Example | Usage |
| :--- | :--- | :--- | :--- |
| **Date (Standard)** | `DD/MM/YYYY · Weekday` | `19/12/2026 · Saturday` | Detail views, cards, picker trigger display, headers |
| **Time (Standard)** | `HH:MM:SS AM/PM` | `08:30:45 AM` | Operational timestamps, check-in/out, logs |
| **Date-Time (Standard)** | `DD/MM/YYYY · Weekday · HH:MM:SS AM/PM` | `19/12/2026 · Saturday · 08:30:45 AM` | Audit logs, completion timestamps, notifications, geofence validity |
| **Date (Compact)** | `DD Mon YYYY` | `19 Dec 2026` | Dense tables, mobile cards, badges |
| **Time (Compact)** | `HH:MM AM/PM` | `08:30 AM` | Compact job cards, WhatsApp captions, time slots |
| **Date-Time (Compact)** | `DD Mon · HH:MM AM/PM` | `19 Dec · 08:30 AM` | Mobile activity rows, compact table cells |
| **Relative Date** | `Today` / `Yesterday` / `Tomorrow` | `Today · 19/12/2026 · Saturday` | Operational headers & filters (always paired with actual date) |

All AM/PM markers are normalized to uppercase (`AM` / `PM`) regardless of browser ICU locale differences.

---

## 2. Core Utility Layer (`admin-react/src/lib/dateTime.js`)

`staff-react/src/lib/dateTime.js` re-exports all functions from `../../admin-react/src/lib/dateTime.js` so both Vite applications share a single deterministic implementation with zero duplication.

### Strict Value-Type Separation
1. **Date-Only Calendar Keys (`YYYY-MM-DD`):**
   - Parsed strictly via regex `/^(\d{4})-(\d{2})-(\d{2})$/` + calendar validity check (month 1–12, day 1–daysInMonth including leap years).
   - **Never** passed to `new Date("YYYY-MM-DD")` (which parses as UTC midnight and risks day-shifting).
   - Weekday and formatting are computed using `Date.UTC(y, m - 1, d)` formatted with `timeZone: 'UTC'`, guaranteeing the calendar date never shifts in any browser timezone.
2. **Instant Timestamps (ISO-8601 with `Z` or offset, `Date` instance, epoch ms):**
   - Parsed via `new Date(value)` and validated with `!Number.isNaN(dt.getTime())`.
   - Converted to IST calendar parts (`year`, `month`, `day`, `weekday`, `hour`, `minute`, `second`) using `Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', ... })` with `formatToParts()`.
3. **Time-Only Values (`HH:MM` or `HH:MM:SS`, 24-hour API format):**
   - Validated via `/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/`.
   - Formatted to `HH:MM:SS AM/PM` or `HH:MM AM/PM` without constructing a `Date` object.

### Exported API

- `IST_TIMEZONE = 'Asia/Kolkata'`
- `isValidDateValue(value)` — Returns `true` for valid `YYYY-MM-DD`, valid `Date`, or valid ISO timestamp.
- `isValidTimeValue(value)` — Returns `true` for valid `HH:MM` or `HH:MM:SS` (24h) or `HH:MM(:SS) AM/PM`.
- `getCurrentIstDate()` — Current `YYYY-MM-DD` in `Asia/Kolkata`.
- `getCurrentIstDateTimeParts()` — Current IST `{ year, month, day, hour, minute, second, ymd }`.
- `formatIstDateKey(value)` — Returns `YYYY-MM-DD` in IST (or `''` if invalid/empty). Preserves `YYYY-MM-DD` inputs without shifting.
- `extractIstDate(value)` — Alias/wrapper for `formatIstDateKey(value)` for backward compatibility.
- `shiftIstDate(value, days)` — Pure calendar arithmetic on `YYYY-MM-DD` using `Date.UTC` (immune to DST/local TZ).
- `formatIstDateDisplay(value, options?)` — Returns `DD/MM/YYYY · Weekday` (or `'—'` if empty/invalid). Supports `{ compact: true }` -> `DD Mon YYYY`.
- `formatIstTime(value, options?)` — Accepts timestamp or `HH:MM(:SS)` time string; returns `HH:MM:SS AM/PM` (or `HH:MM AM/PM` when `{ includeSeconds: false }` or `{ compact: true }`).
- `formatIstDateTime(value, options?)` — Returns `DD/MM/YYYY · Weekday · HH:MM:SS AM/PM` (plus optional ` IST` suffix via `{ showTz: true }`).
- `formatIstDateTimeCompact(value)` — Returns `DD Mon · HH:MM AM/PM`.
- `formatRelativeIstDate(value, referenceDate?)` — Returns `'Today'`, `'Yesterday'`, `'Tomorrow'`, or `formatIstDateDisplay(value)`. Also provides `formatIstDateWithRelative(value)` -> `Today (19/12/2026 · Saturday)` when relative applies.
- `istDateTimeLocalToIso(ymd, hhmm)` / `isoToIstDateTimeParts(iso)` — Converts between IST date+time inputs and UTC ISO strings for `GeofenceConfigTab` without using browser-local timezone.

---

## 3. Reusable UI Components

### Admin V2 (`admin-react/src/components/ui/DateTimeControls.jsx`)
1. **`DatePicker`:**
   - Trigger button styled like `Input.jsx` (`rounded-xl border border-slate-300 bg-white`, focus ring, error/disabled states, calendar icon, clear button).
   - Displays `formatIstDateDisplay(value)` (`19/12/2026 · Saturday`) while `value`/`onChange` strictly use `YYYY-MM-DD`.
   - Popover rendered with `position: fixed` calculated from trigger `getBoundingClientRect()` (auto-flips above/below and clamps horizontally) so it **never clips** inside `Dialog`, `Drawer`, or `DataTable`.
   - Calendar grid with previous/next month navigation, month/year header, **Today** shortcut, **Clear** action, `minDate`/`maxDate`, `disabledDates` callback/array, and keyboard navigation (Arrow keys, Enter, Escape).
2. **`TimePicker`:**
   - Accepts and emits `HH:MM` (or `HH:MM:SS` when `includeSeconds` is enabled) 24-hour API format.
   - Displays `HH:MM AM/PM` (or `HH:MM:SS AM/PM`).
   - Popover with accessible Hour (1–12), Minute (00–59, 5-min quick steps + 1-min fine control or select), optional Second (00–59), and AM/PM toggle, plus quick preset slots.
3. **`DateTimePicker`:**
   - Combines IST Date selection + IST Time selection in one responsive control.
   - Emits UTC ISO string (`istDateTimeLocalToIso`) for timestamp fields like `effective_from` / `effective_until`, ensuring IST semantics regardless of admin browser timezone.
4. **`DateRangePicker`:**
   - Manages `{ startDate, endDate }` (`YYYY-MM-DD`).
   - Dual-month calendar on desktop, single-month on mobile.
   - Quick presets: Today, Yesterday, Last 7 days, Last 30 days, This month, Previous month, Clear.
   - Prevents `endDate < startDate` (auto-orders or validates).
5. **Display Components:**
   - `FormattedDate` (`compact`, `showRelative`, `fallback`)
   - `FormattedTime` (`compact` / `includeSeconds`, `showTz`, `fallback`)
   - `FormattedDateTime` (`compact`, `showTz`, `fallback`)

### Staff PWA (`staff-react/src/components/DateTimeControls.jsx`)
- Mobile-first `DatePicker` (with bottom-sheet/centered modal popover on small screens, `min-h-11` 44px touch targets) and `FormattedDate`, `FormattedTime`, `FormattedDateTime` tailored for `staff-react`.

---

## 4. API & Business Logic Preservation

- **No backend, DB, migration, or API contract changes.**
- All date-only inputs continue to send/receive `YYYY-MM-DD`.
- All time-only inputs continue to send/receive `HH:MM` (24h).
- All timestamp inputs continue to send/receive ISO-8601 UTC strings.
