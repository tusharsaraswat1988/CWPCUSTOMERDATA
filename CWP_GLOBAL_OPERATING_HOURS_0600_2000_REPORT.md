# CWP Global Operating Hours Policy (06:00 AM – 08:00 PM) — Implementation & Verification Report

**Date:** 2026-12-19  
**Policy:** `06:00–20:00` IST (`Asia/Kolkata`), Monday through Sunday open by default, with Date-Wise Admin Overrides  
**Database Writes / Migrations Executed:** **ZERO** (awaiting separate owner approval)

---

## 1. Initial Architecture & Source-Code Audit

### Files Inspected
- `services/operationalCalendarService.js`
- `services/slotCapacityService.js`
- `services/entitlementEligibilityService.js`
- `db/repositories/bookingCalendarPgRepo.js`
- `routes/v1/bookingsRouter.js`
- `admin-react/src/modules/BookingsPage.jsx`
- `migrations/062_operating_calendar_capacity_engine.sql`

### Key Gaps Identified
1. **Conflicting `08:00–18:00` defaults:** Hardcoded in `operationalCalendarService.js`, `bookingCalendarPgRepo.js`, `bookingsRouter.js`, and `BookingsPage.jsx`.
2. **Null-config gap:** When `public.operating_hours` had `0` rows (as on DB-DEV), `bookingsRouter.js` `/slots` returned `NO_OPERATING_HOURS_CONFIGURED` and `entitlementEligibilityService.scheduleServiceVisit` skipped operating-hours validation altogether.
3. **Reschedule gap:** `entitlementEligibilityService.rescheduleServiceVisit` did not validate against operating hours or closures.
4. **UTC weekday bug:** `bookingCalendarPgRepo.getDayOfWeekFromDate` used `T00:00:00Z` instead of `Asia/Kolkata`.
5. **Missing date-wise override UI & confirmation guard:** `BookingsPage.jsx` lacked a Date-Wise Operating Hours Override panel (custom hours, full-day closure, partial-day closure, restore weekly default) and confirmation before replacing an existing override.

---

## 2. Files Modified / Created & Why

| File | Change |
|---|---|
| `services/operationalCalendarService.js` | Defined `GLOBAL_DEFAULT_OPEN_TIME = '06:00'`, `GLOBAL_DEFAULT_CLOSE_TIME = '20:00'`, `GLOBAL_DEFAULT_WORKING_DAYS = [0..6]`, `GLOBAL_DEFAULT_OPERATING_HOURS`, and `resolveEffectiveOperatingConfig(config)`. Updated `resolveDayWindows` to return `source` (`full_day_closure` / `partial_closure` / `date_override` / `weekly_default`). |
| `services/slotCapacityService.js` | Added `source` and `effectiveWindows` to `computeAvailableSlotsFromDb` return payload while preserving `NO_OPERATING_HOURS_CONFIGURED` when `config` is explicitly `null`. |
| `services/entitlementEligibilityService.js` | Updated `scheduleServiceVisit` and `rescheduleServiceVisit` to validate against `resolveEffectiveOperatingConfig(oh)` + `operational_closures` + `slot_reservations`. |
| `db/repositories/bookingCalendarPgRepo.js` | Fixed `getDayOfWeekFromDate` to use `getDayOfWeekIst`; updated `validateSlotConstraints` to use `resolveEffectiveOperatingConfig` + `resolveDayWindows`. |
| `routes/v1/bookingsRouter.js` | Updated `GET /slots` and `POST /calendar/config` to use `06:00–20:00` Mon–Sun defaults, validation, and `operating_calendar_audit_logs`. Added `GET`, `POST` (with `409 OVERRIDE_EXISTS` confirmation guard), and `DELETE` (restore weekly default) for `/api/v1/bookings/calendar/date-override`. |
| `admin-react/src/modules/BookingsPage.jsx` | Updated `slots` tab with Mon–Sun weekly schedule (`06:00–20:00` default) and Date-Wise Operating Hours Override card (Custom Hours, Full-Day Closure, Partial-Day Closure, Restore Default, confirmation prompt on overwrite, Effective Hours badge). |
| `migrations/065_global_operating_hours_0600_2000.sql` | **Prepared (NOT executed):** Sets `operating_hours` column defaults to `06:00`–`20:00` Mon–Sun and seeds a global default row only if none exists. |
| `tests/test_global_operating_hours_0600_2000_qa.js` | Added 8 unit + mocked-router tests covering all 14 policy, timezone, capacity, RBAC, and audit requirements. |

---

## 3. Database Schema Compatibility & Migration Plan

- **Existing Schema Compatibility:** `public.operating_hours`, `public.operational_closures`, `public.slot_reservations`, and `public.operating_calendar_audit_logs` (from `053` + `062`) already support weekly defaults (`working_days`, `weekly_off_days`, `weekly_windows_json`) and date-wise overrides (`is_special_working_day`, `special_windows_json`, `closure_type`, `partial_windows_json`, `status`). No new tables are needed.
- **Migration Plan (Pending Owner Approval):**
  - `065_global_operating_hours_0600_2000.sql` depends on `062_operating_calendar_capacity_engine.sql`.
  - Apply `061` → `062` → `063` → `065` via `node migrations/migrate.js` against verified DB-DEV (`ep-royal-moon-bipdfo5t` / `neondb`).

---

## 4. Verification Results (Zero DB Writes)

- `node tests/test_global_operating_hours_0600_2000_qa.js`: **8 passed, 0 failed** (all 7 days `06:00–20:00`, Sunday open, custom date overrides `08:00–18:00` & `06:00–14:00`, full-day & partial-day closures, outside/inside bounds + buffers, capacity & existing confirmed booking preservation, `409 OVERRIDE_EXISTS`, `DELETE` restore, `403` RBAC, audit logs).
- `node tests/test_operating_calendar_qa.js --unit-only`: **4 passed, 0 failed**.
- `npm run build:admin`: **PASS** (122 modules transformed).
- `npm run build:staff`: **PASS** (102 modules transformed).
- `node -c` syntax checks on all 5 modified backend files: **PASS**.
- Playwright Chromium Admin UI verification (mocked API, zero DB): Verified Mon–Sun `06:00–20:00`, `Weekly Default` -> `Date Override` (`08:00–18:00`) -> `Restore Default` (`06:00–20:00`), 0 page errors.

---

## 5. Known Gaps & Owner Approval Request

1. **DB-DEV Migration Execution:** `061`, `062`, `063`, and `065` have **not** been executed on DB-DEV (`ep-royal-moon-bipdfo5t` / `neondb`).
2. **PostgreSQL DB-DEV Acceptance:** End-to-end PostgreSQL integration & Browser E2E against live DB-DEV remain pending until owner authorizes `node migrations/migrate.js` on DB-DEV.
