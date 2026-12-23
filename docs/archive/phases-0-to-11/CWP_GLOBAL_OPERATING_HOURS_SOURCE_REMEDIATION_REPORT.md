# CWP Global Operating Hours — Source-Code Remediation Report

**Date:** 2026-12-19  
**Audit Reference:** `CWP_GLOBAL_OPERATING_HOURS_DB_DEV_MIGRATION_READINESS_AUDIT.md`  
**Database Writes / Migrations Executed:** **ZERO**

---

## 1. Root Cause of Each Defect

1. **Defect 1 (`db/repositories/bookingCalendarPgRepo.js` — `ReferenceError: specialWorkingDay is not defined` + `getOperatingHours` fallback):**
   - A previous edit to `validateSlotConstraints()` replaced the closure check with `resolveDayWindows()` but left a stale `if (oh && !specialWorkingDay)` block referencing the removed `specialWorkingDay` variable.
   - Additionally, `getOperatingHours()` used `($1::uuid IS NULL OR business_unit_id = $1)` which prevented falling back to a global default row (`business_unit_id IS NULL`) when a BU/city/zone-specific row was absent.
2. **Defect 2 (`db/repositories/bookingCalendarPgRepo.js` — Duration & Buffers Not Validated in `reserveSlot`):**
   - `reserveSlot()` did not pass `durationMinutes`, `bufferBeforeMinutes`, or `bufferAfterMinutes` to `validateSlotConstraints()`, and `validateSlotConstraints()` only checked `slotMin < w.endMin` rather than `(slotMin - bufBefore) >= w.startMin && (slotMin + dur + bufAfter) <= w.endMin`.
3. **Defect 3 (`services/entitlementEligibilityService.js` — Unscoped Queries & Zero Reschedule Buffers):**
   - `scheduleServiceVisit()` and `rescheduleServiceVisit()` queried `operating_hours` and `operational_closures` without `business_unit_id`/`city_id`/`zone_id` scope.
   - `rescheduleServiceVisit()` passed `bufferBeforeMinutes: 0, bufferAfterMinutes: 0` instead of loading `services.buffer_before_minutes` and `services.buffer_after_minutes`.
4. **Additional Hardening (`routes/v1/bookingsRouter.js` — Legacy `POST /calendar/closures` Audit Log):**
   - `POST /api/v1/bookings/calendar/closures` (actively called by `BookingsPage.jsx` `addClosureMutation`) did not write to `public.operating_calendar_audit_logs`.

---

## 2. Exact Files and Functions Changed

| File | Functions Modified | Summary |
|---|---|---|
| `db/repositories/bookingCalendarPgRepo.js` | `getOperatingHours`, `validateSlotConstraints`, `reserveSlot` | Fixed `IS NULL OR` scope fallback + precedence ordering; removed stale `if (oh && !specialWorkingDay)` block; added `durationMinutes`, `bufferBeforeMinutes`, `bufferAfterMinutes` occupancy validation and scoped `operational_closures` query. |
| `services/entitlementEligibilityService.js` | `resolveScopedSlotAvailability` (new shared helper), `scheduleServiceVisit`, `rescheduleServiceVisit` | Extracted shared scope-aware slot availability helper (`business_unit_id`, `city_id`, `zone_id` + global fallback); updated `rescheduleServiceVisit` to load `business_unit_id`, `duration_minutes`, `buffer_before_minutes`, and `buffer_after_minutes` from `bookings` + `services`. |
| `routes/v1/bookingsRouter.js` | `handleBookingsRoute` (`POST /calendar/closures`) | Wrapped closure creation + `operating_calendar_audit_logs` insert in `db.withTransaction` (when available), recording `created_by`, `action`, `effective_date`, and `new_value`. |
| `tests/test_global_operating_hours_0600_2000_qa.js` | Tests 9, 10, 11 added | Added mocked-DB regression tests for Defects 1, 2, 3 and legacy closure audit logging. |

---

## 3. Before / After Behavior

| Path | Before | After |
|---|---|---|
| `bookingCalendarPgRepo.validateSlotConstraints` | Threw `ReferenceError: specialWorkingDay is not defined` when `operating_hours` row existed; only checked `slotMin < w.endMin` | Uses `resolveEffectiveOperatingConfig` + `resolveDayWindows`; checks `(slotMin - bufBefore) >= w.startMin && (slotMin + dur + bufAfter) <= w.endMin` |
| `bookingCalendarPgRepo.getOperatingHours` | Returned `null` instead of global row when BU/city/zone was passed without a scoped row | Matches `zone_id` → `city_id` → `business_unit_id` → global (`NULL`) in precedence order |
| `entitlementEligibilityService.scheduleServiceVisit` & `rescheduleServiceVisit` | Queried `operating_hours` / `operational_closures` globally; `rescheduleServiceVisit` used `0` buffers | Both use `resolveScopedSlotAvailability` with BU/city/zone scope; `rescheduleServiceVisit` enforces service duration + before/after buffers |
| `POST /api/v1/bookings/calendar/closures` | Inserted closure without audit log | Inserts closure + writes `operating_calendar_audit_logs` atomically |

---

## 4. Tests Added and Results (Unit & Mocked — Zero DB Writes)

- `node tests/test_global_operating_hours_0600_2000_qa.js`: **11 passed, 0 failed** (including Test 9: `reserveSlot` no `ReferenceError`, 60-min duration `18:00`/`19:00` pass, `19:15`/`20:00`/buffer-overflow reject, `null` config fallback, date override, full-day closure; Test 10: `rescheduleServiceVisit` scope + buffers + partial closure; Test 11: `POST /calendar/closures` audit log).
- `node tests/test_operating_calendar_qa.js --unit-only`: **4 passed, 0 failed**.
- `node tests/test_entitlement_scheduling_qa.js --unit-only`: **2 passed, 0 failed**.

---

## 5. Build and Syntax Results

- `node -c db/repositories/bookingCalendarPgRepo.js`, `services/entitlementEligibilityService.js`, `routes/v1/bookingsRouter.js`: **PASS**
- `npm run build:admin`: **PASS** (124 modules transformed)
- `npm run build:staff`: **PASS** (105 modules transformed)

---

## 6. Remaining Risks

- **PostgreSQL Acceptance Pending:** All verification in this task used unit and mocked-DB tests. Real PostgreSQL integration and Browser E2E acceptance on DB-DEV (`ep-royal-moon-bipdfo5t` / `neondb`) remain pending until migrations `061`, `062`, `063`, and `065` are authorized and applied.

---

## 7. Explicit Zero-Mutation Confirmation

- **Database writes executed:** **0**
- **Migrations executed:** **0** (`061`–`065` untouched on DB-DEV, DB-A, DB-B, DB-C)
- **Production / Railway / Google Sheets / Git changes:** **0**
