# CWP Global Operating Hours — Final Pre-Migration Independent Review

**Date:** 2026-12-19  
**Review Mode:** Independent source-code, transaction, and test-quality review (zero migrations, zero DB writes)  
**Final Verdict:** **`NOT READY — REMEDIATION REQUIRED`**

---

## 1. Operating Hours Scope & Precedence (`bookingCalendarPgRepo.js`, `entitlementEligibilityService.js`)

| Check | Classification | Evidence |
|---|---|---|
| SQL precedence (`zone` > `city` > `business_unit` > global `NULL`) | **PASS** | `getOperatingHours` (`bookingCalendarPgRepo.js` L77–84) and `resolveScopedSlotAvailability` (`entitlementEligibilityService.js` L162–170) use `($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)` (and same for `city_id`, `zone_id`) with `ORDER BY (zone_id IS NOT NULL) DESC, (city_id IS NOT NULL) DESC, (business_unit_id IS NOT NULL) DESC, updated_at DESC`. |
| Active-only filtering | **PASS** | `WHERE is_active = TRUE` on `operating_hours` and `WHERE COALESCE(status, 'active') = 'active'` on `operational_closures`. |
| Missing `city_id` / `zone_id` propagation in entitlement visits | **FAIL** | `scheduleServiceVisit` (`bcRes`, L199) and `rescheduleServiceVisit` (`jRes`, L415) only select `b.business_unit_id` (not `city_id` / `zone_id` from `service_locations` or `bookings`), so `cityId` and `zoneId` are always `null` in `resolveScopedSlotAvailability`. |
| Multi-city / multi-zone / multi-BU isolation tests | **FAIL** | `tests/test_global_operating_hours_0600_2000_qa.js` Test 10 does not test 2 cities, 2 zones, and 2 BUs with a scope-filtering mock. |

---

## 2. Duration & Buffer Calculations

| Check | Classification | Evidence |
|---|---|---|
| `validateSlotConstraints` & `computeAvailableSlotsFromDb` boundary math | **PASS** | `validateSlotConstraints` checks `(slotMin - bufBefore) >= w.startMin && (slotMin + dur + bufAfter) <= w.endMin`; `computeAvailableSlotsFromDb` checks `occStart >= win.startMin && occEnd <= win.endMin` and partial-closure subtraction. |
| `scheduleServiceVisit` & `rescheduleServiceVisit` buffers | **PASS** | Both load `duration_minutes`, `buffer_before_minutes`, `buffer_after_minutes` from `services` and pass them to `computeAvailableSlotsFromDb` (and `rescheduleServiceVisit` excludes `job.slot_reservation_id`). |
| `bookingCalendarPgRepo.reserveSlot` overlapping capacity & buffer persistence | **FAIL** | `bookingCalendarPgRepo.js` L230–255 checks capacity only for exact `slot_time = $5::time` (ignoring overlapping `[occStart, occEnd]` intervals across consecutive 15-min steps) and `INSERT INTO public.slot_reservations` omits `buffer_before_minutes` and `buffer_after_minutes`. |

---

## 3. Transaction & Audit Integrity (`routes/v1/bookingsRouter.js`)

| Endpoint | Classification | Finding |
|---|---|---|
| `POST /api/v1/bookings/calendar/config` | **FAIL** | Runs `UPDATE` + `INSERT` + `INSERT operating_calendar_audit_logs` on pool **without** `db.withTransaction(...)`, and swallows audit errors with `.catch(() => {})` (L248). |
| `POST /api/v1/bookings/calendar/date-override` | **FAIL** | Runs `SELECT` + `UPDATE` + `INSERT` + `INSERT operating_calendar_audit_logs` **without** `db.withTransaction(...)`, and swallows audit errors with `.catch(() => {})` (L414). |
| `DELETE /api/v1/bookings/calendar/date-override` | **FAIL** | Runs `UPDATE` + `INSERT operating_calendar_audit_logs` **without** `db.withTransaction(...)`, and swallows audit errors with `.catch(() => {})` (L463). |
| `POST /api/v1/bookings/calendar/closures` | **FAIL** | Uses `db.withTransaction` when present, **but** swallows audit errors with `.catch(() => {})` (L508) so closure creation does NOT roll back if audit insertion fails, and falls back to non-transactional `execClosureInsert(db)` if `db.withTransaction` is absent (L511–513). |
| Audit-log schema compatibility (`062`) | **PASS** | Columns `entity_type`, `entity_id`, `business_unit_id`, `city_id`, `zone_id`, `action`, `previous_value`, `new_value`, `effective_date`, `changed_by` match `062_operating_calendar_capacity_engine.sql` L84–97. |
| Existing confirmed reservations preserved | **PASS** | None of the 4 calendar endpoints modify or delete `slot_reservations` or `bookings`. |

---

## 4. Test Quality & False-Positive Risks (`tests/test_global_operating_hours_0600_2000_qa.js`)

- **Tests 1–8:** Exercise real exported functions (`resolveEffectiveOperatingConfig`, `resolveDayWindows`, `computeAvailableSlotsFromDb`, `createSlotEngine`, `handleBookingsRoute`) and accurately test `06:00–20:00`, Sunday open, overrides, closures, `409 OVERRIDE_EXISTS`, `DELETE` restore, and `403` RBAC. **PASS**.
- **Tests 9–11 (False-Positive Risks):** **FAIL**:
  - Test 9 & 10 mocks for `FROM public.operating_hours` and `FROM public.operational_closures` return static rows without filtering by `params` (`businessUnitId`, `cityId`, `zoneId`), so they would pass even if SQL scope filtering were broken.
  - Test 11 does not test transaction rollback when `operating_calendar_audit_logs` insertion fails.

---

## 5. Final Diff & Verification Summary

- `git diff --stat` confirms changes are localized to the 6 expected files (`BookingsPage.jsx`, `bookingCalendarPgRepo.js`, `bookingsRouter.js`, `entitlementEligibilityService.js`, `operationalCalendarService.js`, `slotCapacityService.js`) with all pre-existing WS-05/Geofence changes preserved.
- Observed non-DB verification on current code:
  - `node tests/test_global_operating_hours_0600_2000_qa.js`: **11 passed, 0 failed** (mocked/unit).
  - `node tests/test_operating_calendar_qa.js --unit-only`: **4 passed, 0 failed**.
  - `node tests/test_entitlement_scheduling_qa.js --unit-only`: **2 passed, 0 failed**.
  - `npm run build:admin` (124 modules) & `npm run build:staff` (105 modules): **PASS**.

---

## 6. Required Remediations Before DB-DEV Migration Approval

1. **Atomic Transactions & Audit Rollback (`routes/v1/bookingsRouter.js`):** Wrap `POST /calendar/config`, `POST /calendar/date-override`, `DELETE /calendar/date-override`, and `POST /calendar/closures` in `db.withTransaction` (fail closed if `withTransaction` is unavailable in PG mode) and **remove `.catch(() => {})`** on `operating_calendar_audit_logs` inserts so audit failures roll back the transaction.
2. **Overlap & Buffer Persistence (`db/repositories/bookingCalendarPgRepo.js`):** Update `reserveSlot()` to check overlapping `[occStart, occEnd]` intervals (using `durationMinutes`, `bufferBeforeMinutes`, `bufferAfterMinutes`) rather than exact `slot_time = $5::time`, and persist `buffer_before_minutes` / `buffer_after_minutes` in `slot_reservations`.
3. **City/Zone Propagation (`services/entitlementEligibilityService.js`):** Resolve `city_id`/`zone_id` when available from `service_locations` / `bookings` (if columns exist) or document `business_unit_id` scope explicitly.
4. **Harden Regression Tests (`tests/test_global_operating_hours_0600_2000_qa.js`):** Add a 2-city / 2-zone / 2-BU scope-filtering mock test and an audit-failure transaction-rollback test.
