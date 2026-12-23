# CWP Global Operating Hours — Final Critical Remediation Report

**Date:** 2026-12-19  
**Mode:** Source-code remediation & unit/mocked verification only (zero migrations executed, zero DB writes)  
**Final Verdict:** **`READY FOR FINAL DB-DEV REVIEW`**

---

## 1. Root Cause & Fix Summary (All Four Defects)

| # | Defect | Root Cause | Remediation Applied |
|---|---|---|---|
| 1 | Non-atomic calendar mutations & swallowed audit errors | `POST /calendar/config`, `POST /calendar/date-override`, and `DELETE /calendar/date-override` ran directly on `db.query` without `db.withTransaction`; `POST /calendar/closures` fell back to non-transactional `db`; all four endpoints appended `.catch(() => {})` to `operating_calendar_audit_logs` inserts. | All four endpoints now fail closed (`503 TRANSACTION_UNAVAILABLE`) if `typeof db.withTransaction !== 'function'`, execute their entire read/update/insert/audit sequence on the transaction `client` inside `db.withTransaction`, and propagate audit insert errors so any failure rolls back the transaction. |
| 2 | Exact-start-time capacity check & missing buffer persistence | `bookingCalendarPgRepo.reserveSlot()` and `createBookingWithSlot()` checked `slot_time = $5::time` without computing `[occStart, occEnd)` intervals or acquiring an advisory lock, and `INSERT INTO public.slot_reservations` omitted `buffer_before_minutes` and `buffer_after_minutes`. | Implemented half-open interval `[occStart, occEnd)` overlap detection and sweep-line max-concurrency evaluation (`computeOccupiedInterval`, `intervalsOverlap`, `evaluateIntervalCapacity`), added `pg_advisory_xact_lock(hashtext(...))` + `FOR UPDATE` over `slot_date BETWEEN ($4::date - 1) AND ($4::date + 1)` with `excludeReservationId` support, and persisted `buffer_before_minutes` and `buffer_after_minutes` in `slot_reservations`. |
| 3 | Missing `city_id` / `zone_id` propagation in entitlement scheduling | `scheduleServiceVisit()` and `rescheduleServiceVisit()` selected only `b.business_unit_id`, leaving `cityId` and `zoneId` as `null` in `resolveScopedSlotAvailability()` and omitting `city_id` / `zone_id` when inserting into `slot_reservations`. | Joined `public.service_locations` (via `(location_id, customer_id)`), `public.zones`, and `public.cities` to resolve `business_unit_id`, `city_id`, and `zone_id`, propagated them into `resolveScopedSlotAvailability()` and scoped `pg_advisory_xact_lock`, and persisted `city_id` and `zone_id` on `slot_reservations`. |
| 4 | Weak regression tests (static mocks, no rollback/overlap/scope-isolation coverage) | `tests/test_global_operating_hours_0600_2000_qa.js` used static mocks that ignored scope parameters and lacked audit-failure rollback, missing-transaction fail-closed, interval-overlap, and concurrency tests. | Added Tests 12–14 (labeled `[Unit/Mocked]`) with a scope-filtering/ranking mock across 2 BUs, 2 cities, 2 zones, and Global default; transactional rollback and fail-closed tests for all 4 calendar endpoints; and full interval-overlap, half-open boundary, buffer, release, reschedule, midnight-crossing, and concurrency tests on `reserveSlot()`. |

---

## 2. Exact Source Files & Functions Modified

1. `routes/v1/bookingsRouter.js` — `handleBookingsRoute()` handlers for:
   - `POST /api/v1/bookings/calendar/config`
   - `POST /api/v1/bookings/calendar/date-override`
   - `DELETE /api/v1/bookings/calendar/date-override`
   - `POST /api/v1/bookings/calendar/closures`
2. `db/repositories/bookingCalendarPgRepo.js` — `toDateKey()`, `dayDiff()`, `computeOccupiedInterval()`, `intervalsOverlap()`, `evaluateIntervalCapacity()`, `reserveSlot()`, `createBookingWithSlot()`
3. `services/entitlementEligibilityService.js` — `scheduleServiceVisit()`, `rescheduleServiceVisit()`, and exported `resolveScopedSlotAvailability`
4. `tests/test_global_operating_hours_0600_2000_qa.js` — updated Tests 8 & 11 for mandatory `withTransaction` + `assertReady`, and added Tests 12, 13, and 14.

---

## 3. Transaction Behavior & Rollback Evidence

- In PostgreSQL mode (`usePg === true`), all four calendar mutation endpoints verify `typeof db.withTransaction === 'function'` before running any mutation; if absent, they fail closed with HTTP `503` and error code `TRANSACTION_UNAVAILABLE`.
- Inside `db.withTransaction(async (client) => { ... })`, every `SELECT`, `UPDATE`, `INSERT`, and `INSERT INTO public.operating_calendar_audit_logs` uses `client.query(...)` (never the global `db` pool).
- All `.catch(() => {})` handlers on audit-log inserts were removed. When audit insertion throws, `db/index.js` `withTransaction` executes `ROLLBACK` and rethrows the error, leaving `operating_hours` and `operational_closures` unchanged.
- For `POST /calendar/date-override`, if an active override exists and `confirmReplace` is falsy, the transaction returns `{ conflict: true }` without writing and the handler responds with `409 OVERRIDE_EXISTS`.
- Verified by Test 13 in `tests/test_global_operating_hours_0600_2000_qa.js` across all 4 endpoints (success commit, audit-failure rollback, and missing-`withTransaction` fail-closed).

---

## 4. Overlap Calculation & Concurrency-Control Explanation

- **Occupied Interval:** `occStart = slotMin - bufferBeforeMinutes`, `occEnd = slotMin + durationMinutes + bufferAfterMinutes`, shifted by `dayOffset * 1440` relative to `slotDate` so reservations crossing midnight (`slot_date BETWEEN $4::date - 1 AND $4::date + 1`) are included.
- **Half-Open Semantics `[start, end)`:** Two intervals overlap iff `existing.occStart < requested.occEnd && existing.occEnd > requested.occStart`. Adjacent intervals such as `[10:00, 10:30)` and `[10:30, 11:00)` do not overlap.
- **Sweep-Line Max Concurrency:** `evaluateIntervalCapacity()` clips each overlapping active reservation (`status IN ('reserved', 'confirmed') AND (status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)`, excluding `excludeReservationId`) to `[reqStart, reqEnd)`, orders boundary events with `-1` before `+1` at equal timestamps, and compares `maxConcurrent >= effectiveCapacity`.
- **Concurrency Control:** Both `reserveSlot()` and `createBookingWithSlot()` run inside `withTransaction`, acquire `SELECT pg_advisory_xact_lock(hashtext('slot:' || bu || ':' || city || ':' || zone || ':' || date))` to serialize concurrent requests for the same scope/date even when zero rows exist yet, and lock candidate rows with `FOR UPDATE`.

---

## 5. Buffer Persistence Verification

- Migration `062_operating_calendar_capacity_engine.sql` (L76–79) already defines `buffer_before_minutes INTEGER NOT NULL DEFAULT 0` and `buffer_after_minutes INTEGER NOT NULL DEFAULT 0` on `public.slot_reservations`.
- Both `reserveSlot()` and `createBookingWithSlot()` in `db/repositories/bookingCalendarPgRepo.js` now persist `buffer_before_minutes` and `buffer_after_minutes` on `INSERT INTO public.slot_reservations` and select `COALESCE(buffer_before_minutes, 0)` and `COALESCE(buffer_after_minutes, 0)` when evaluating overlap.
- Verified in Test 14 (`buffer_before_minutes: 10`, `buffer_after_minutes: 15` persisted and enforced against subsequent reservations).

---

## 6. City / Zone Resolution & Scope-Isolation Evidence

- Schema inspection (`001_brd_schema.sql` L52–70 & L247–282, `050_phase2_platform_foundation.sql` L9–49 & L80–82) confirmed that `bookings` links to `service_locations` via `FOREIGN KEY (location_id, customer_id) REFERENCES public.service_locations(id, customer_id)`, and `service_locations` holds `city_id` and `zone_id` (while `zones.city_id` and `cities.business_unit_id` provide parent hierarchy).
- `scheduleServiceVisit()` and `rescheduleServiceVisit()` resolve `COALESCE(b.business_unit_id, c.business_unit_id)`, `COALESCE(sl.city_id, z.city_id)`, and `sl.zone_id` using that exact booking-to-location join, never inferring from unrelated customer addresses or other bookings.
- When `sl.city_id` or `sl.zone_id` is `NULL`, `cityId`/`zoneId` remain `null` and `resolveScopedSlotAvailability()` explicitly falls back along `Zone -> City -> Business Unit -> Global`.
- Verified by Test 12 (scope-filtering mock across 2 BUs, 2 cities, 2 zones, and Global default, plus `scheduleServiceVisit` and `rescheduleServiceVisit` end-to-end scope propagation and `slot_reservations` persistence).

---

## 7. Tests Added & Exact Results

- `node tests/test_global_operating_hours_0600_2000_qa.js`: **14 passed, 0 failed** (unit/mocked)
- `node tests/test_operating_calendar_qa.js --unit-only`: **4 passed, 0 failed** (unit/mocked)
- `node tests/test_entitlement_scheduling_qa.js --unit-only`: **2 passed, 0 failed** (unit/mocked)

*(Note: All tests above are unit/mocked tests; PostgreSQL integration tests were not run per zero-DB-write restriction.)*

---

## 8. Builds & Syntax Checks

- `node -c routes/v1/bookingsRouter.js`: **PASS**
- `node -c db/repositories/bookingCalendarPgRepo.js`: **PASS**
- `node -c services/entitlementEligibilityService.js`: **PASS**
- `node -c tests/test_global_operating_hours_0600_2000_qa.js`: **PASS**
- `npm run build:admin`: **PASS** (124 modules transformed, built in 1.90s)
- `npm run build:staff`: **PASS** (105 modules transformed, built in 1.28s)
- `git diff --stat`: Localized to the 4 target files (`bookingCalendarPgRepo.js`, `bookingsRouter.js`, `entitlementEligibilityService.js`, `test_global_operating_hours_0600_2000_qa.js`); all pre-existing WS-05/geofence changes preserved.

---

## 9. Remaining Schema or Migration Dependencies

- Requires forward-only migrations `061`–`065` (including `062_operating_calendar_capacity_engine.sql` for `buffer_before_minutes`, `buffer_after_minutes`, `operating_calendar_audit_logs`, and `065_global_operating_hours_0600_2000.sql`) to be executed on DB-DEV during authorized migration review.
- No new migrations are required for buffer persistence or `service_locations` city/zone resolution (`050` and `062` already define all referenced columns).

---

## 10. Zero-Database-Write Confirmation

- No migrations (`061`–`065`) were executed.
- `node migrations/migrate.js` was not run.
- Zero writes were performed against DB-A, DB-B, DB-C, DB-DEV, Railway, or Google Sheets.
- No git commit, push, merge, reset, clean, or branch switch was performed.
