# CWP Global Operating Hours — Final Independent DB-DEV Readiness Review

**Date:** 2026-12-19  
**Review Mode:** Independent source-code, transaction, concurrency, scope-isolation, and test-quality verification (zero migrations, zero DB writes)  
**Final Verdict:** **`READY FOR DB-DEV MIGRATION APPROVAL`**

---

## 1. Original Defects & Final Verification Status

| # | Original Defect | Final Status | Summary of Independent Verification |
|---|---|---|---|
| 1 | Non-atomic calendar mutations & swallowed audit errors (`routes/v1/bookingsRouter.js`) | **PASS** | All 4 calendar mutation endpoints use `db.withTransaction`, run every query on `client`, fail closed (`503 TRANSACTION_UNAVAILABLE`) when `db.withTransaction` is absent, and propagate audit errors without `.catch(() => {})`. |
| 2 | Exact-start-time capacity check & missing buffer persistence (`db/repositories/bookingCalendarPgRepo.js`) | **PASS** | `reserveSlot()` and `createBookingWithSlot()` use half-open `[occStart, occEnd)` interval overlap, sweep-line max concurrency, `pg_advisory_xact_lock` + `FOR UPDATE`, `excludeReservationId`, midnight-crossing date range, and persist `buffer_before_minutes` / `buffer_after_minutes`. |
| 3 | Missing `city_id` / `zone_id` propagation (`services/entitlementEligibilityService.js`) | **PASS** | `scheduleServiceVisit()` and `rescheduleServiceVisit()` join `service_locations` on `(location_id, customer_id)`, `zones`, and `cities` to resolve `business_unit_id`, `city_id`, and `zone_id`, propagate them to `resolveScopedSlotAvailability()`, and persist them on `slot_reservations`. |
| 4 | Weak regression tests (`tests/test_global_operating_hours_0600_2000_qa.js`) | **PASS** | Tests 12–14 use scope-filtering mocks across 2 BUs / 2 cities / 2 zones / Global, test audit-failure rollback & fail-closed missing-`withTransaction` across all 4 endpoints, and test interval overlap, buffers, release, rescheduling, midnight-crossing, and concurrency. |

---

## 2. Transaction & Audit Atomicity (`routes/v1/bookingsRouter.js`, `db/index.js`)

| Check | Status | Exact Source Evidence |
|---|---|---|
| `db.withTransaction` implementation | **PASS** | `db/index.js` L93–110: acquires client via `getClient()`, runs `BEGIN`, executes `await callback(client)`, runs `COMMIT`, executes `ROLLBACK` on catch and rethrows `err`, and calls `client.release()` in `finally`. |
| `POST /api/v1/bookings/calendar/config` | **PASS** | `routes/v1/bookingsRouter.js` L194–256: fails closed (`503 TRANSACTION_UNAVAILABLE`) if `typeof db.withTransaction !== 'function'`; executes `SELECT`, `UPDATE`, `INSERT operating_hours`, and `INSERT operating_calendar_audit_logs` via `client.query` inside `db.withTransaction`. |
| `POST /api/v1/bookings/calendar/date-override` | **PASS** | `routes/v1/bookingsRouter.js` L348–434: fails closed (`503 TRANSACTION_UNAVAILABLE`) if `typeof db.withTransaction !== 'function'`; executes `SELECT`, `409 OVERRIDE_EXISTS` conflict guard, `UPDATE`, `INSERT operational_closures`, and `INSERT operating_calendar_audit_logs` via `client.query` inside `db.withTransaction`. |
| `DELETE /api/v1/bookings/calendar/date-override` | **PASS** | `routes/v1/bookingsRouter.js` L462–488: fails closed (`503 TRANSACTION_UNAVAILABLE`) if `typeof db.withTransaction !== 'function'`; executes `UPDATE ... RETURNING *` and `INSERT operating_calendar_audit_logs` via `client.query` inside `db.withTransaction`. |
| `POST /api/v1/bookings/calendar/closures` | **PASS** | `routes/v1/bookingsRouter.js` L498–539: fails closed (`503 TRANSACTION_UNAVAILABLE`) if `typeof db.withTransaction !== 'function'`; executes `INSERT operational_closures` and `INSERT operating_calendar_audit_logs` via `client.query` inside `db.withTransaction` with no non-transactional fallback. |
| Zero `.catch(() => {})` on audit inserts | **PASS** | Verified across entire `routes/v1/bookingsRouter.js` (zero `.catch(` occurrences). |
| RBAC & audit actor identity | **PASS** | All 4 endpoints enforce `orgScopeService.assertPermission(scope, 'org.zone.manage')`, `assertBusinessUnitAccess`, and `assertCityAccess`, and record `actorName = scope.username || 'admin'` in `changed_by`. |

---

## 3. Reservation Interval Capacity & Concurrency-Control Analysis (`db/repositories/bookingCalendarPgRepo.js`)

| Check | Status | Exact Source Evidence |
|---|---|---|
| Half-open `[occStart, occEnd)` interval math | **PASS** | `computeOccupiedInterval()` (L55–72) computes `occStart = offset + startMin - bufBefore`, `occEnd = offset + startMin + dur + bufAfter`. `intervalsOverlap()` (L74–77) checks `a.occStart < b.occEnd && a.occEnd > b.occStart`. |
| Sweep-line max-concurrency across different start times | **PASS** | `evaluateIntervalCapacity()` (L79–111) clips overlapping intervals to `[reqInterval.occStart, reqInterval.occEnd)`, sorts boundary events with `-1` before `+1` at equal timestamps, and compares `maxConcurrent >= effectiveCapacity`. |
| Existing reservation duration/buffers & new buffer persistence | **PASS** | `reserveSlot()` (L326–329, L358–367) and `createBookingWithSlot()` (L458–461, L524–545) select `duration_minutes`, `COALESCE(buffer_before_minutes, 0)`, `COALESCE(buffer_after_minutes, 0)` and persist `buffer_before_minutes` and `buffer_after_minutes` on `INSERT INTO public.slot_reservations`. |
| Reschedule exclusion & cancelled/expired exclusion | **PASS** | `reserveSlot()` L334–336 filters `($5::uuid IS NULL OR id IS DISTINCT FROM $5::uuid)`, `status IN ('reserved', 'confirmed')`, and `(status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)`. |
| Midnight-crossing intervals | **PASS** | `reserveSlot()` L333 and `createBookingWithSlot()` L465 query `slot_date BETWEEN ($4::date - 1) AND ($4::date + 1)`, and `dayDiff()` (L46–53) offsets intervals by `dayDelta * 1440` minutes. |
| Transaction-scoped concurrency control | **PASS** | Both `reserveSlot()` (L297, L322–339) and `createBookingWithSlot()` (L425, L454–470) acquire `pg_advisory_xact_lock(hashtext('slot:' || bu || ':' || city || ':' || zone || ':' || date))` and `FOR UPDATE` inside `withTransaction(db, ...)` prior to capacity evaluation and `INSERT`. |
| Live PostgreSQL concurrency test execution | **NOT VERIFIED** | Prohibited by zero-DB-write restriction; must be executed against DB-DEV after migration approval. |

---

## 4. Scope-Isolation & City/Zone Propagation Analysis (`services/entitlementEligibilityService.js`)

| Check | Status | Exact Source Evidence |
|---|---|---|
| Verified schema joins (`bookings` -> `service_locations` -> `zones` -> `cities`) | **PASS** | `001_brd_schema.sql` L270–271 (`fk_bookings_location_customer`) + `050_phase2_platform_foundation.sql` L9–49, L80–82 (`service_locations.city_id`, `service_locations.zone_id`, `zones.city_id`, `cities.business_unit_id`). `scheduleServiceVisit()` (L207–224) and `rescheduleServiceVisit()` (L452–469) join strictly on `(location_id, customer_id)`. |
| Scope propagation to availability & `slot_reservations` | **PASS** | Resolved `business_unit_id`, `city_id`, `zone_id` are passed to `resolveScopedSlotAvailability()` (L255–263, L484–493), advisory lock key (L250–253, L480–483), and `INSERT INTO public.slot_reservations` (L273–285, L507–517). |
| Zone / City / BU isolation & Global fallback | **PASS** | `resolveScopedSlotAvailability()` (L141–150) filters `($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)` (and same for `city_id`, `zone_id`) with `ORDER BY (zone_id IS NOT NULL) DESC, (city_id IS NOT NULL) DESC, (business_unit_id IS NOT NULL) DESC, updated_at DESC LIMIT 1`. Zone A cannot match Zone B; City A cannot match City B; BU A cannot match BU B; Global (`NULL`) is used only when no scoped row matches. |

---

## 5. Test Quality Assessment (`tests/test_global_operating_hours_0600_2000_qa.js`)

- **Test 12 (`[Unit/Mocked]` Scope isolation):** **PASS** — Uses `filterAndRankOh(params)` that filters by `businessUnitId`, `cityId`, `zoneId` and ranks by specificity (`zone > city > bu > global`), verifying Zone A, Zone B, City B, BU B, and end-to-end `scheduleServiceVisit` / `rescheduleServiceVisit` `slot_reservations` persistence.
- **Test 13 (`[Unit/Mocked]` Audit rollback & fail-closed):** **PASS** — Uses transactional draft/commit/rollback state across all 4 calendar endpoints (`POST /calendar/config`, `POST /calendar/date-override`, `DELETE /calendar/date-override`, `POST /calendar/closures`) to verify success commit, full rollback on audit failure, and `503 TRANSACTION_UNAVAILABLE` with zero queries when `withTransaction` is missing.
- **Test 14 (`[Unit/Mocked]` Interval overlap, buffers, midnight & concurrency):** **PASS (unit/mocked)** — Exercises `reserveSlot()` and `evaluateIntervalCapacity()` for `10:00–11:00` vs `10:30–11:00`, half-open `10:00–11:00` vs `11:00–11:30`, before/after buffers and buffer persistence, `released` exclusion, `excludeReservationId`, midnight crossing, and `Promise.allSettled` concurrency serialized via a JS Promise-chain mutex on `pg_advisory_xact_lock`.
- **Mocked Concurrency Limitation:** Test 14 simulates `pg_advisory_xact_lock` in-process using a JavaScript Promise chain; it validates that `reserveSlot()` acquires the lock inside `withTransaction` and enforces capacity under concurrent async execution, **not** PostgreSQL multi-session lock/transaction behavior under real `pg` connections.

---

## 6. Regression, Syntax, Build & Diff Verification

| Check | Status | Observed Result |
|---|---|---|
| `node tests/test_global_operating_hours_0600_2000_qa.js` | **PASS** | 14 passed, 0 failed (unit/mocked) |
| `node tests/test_operating_calendar_qa.js --unit-only` | **PASS** | 4 passed, 0 failed (unit/mocked) |
| `node tests/test_entitlement_scheduling_qa.js --unit-only` | **PASS** | 2 passed, 0 failed (unit/mocked) |
| `node -c` syntax checks (all 4 modified `.js` files) | **PASS** | Exit code 0 |
| `npm run build:admin` | **PASS** | 124 modules transformed, built in 1.71s |
| `npm run build:staff` | **PASS** | 105 modules transformed, built in 1.21s |
| Git diff & WS-05 preservation | **PASS** | Source edits localized to `routes/v1/bookingsRouter.js`, `db/repositories/bookingCalendarPgRepo.js`, `services/entitlementEligibilityService.js`, and `tests/test_global_operating_hours_0600_2000_qa.js` (plus rebuilt bundle assets); pre-existing WS-05/geofence changes preserved. |

---

## 7. Remaining DB-DEV Acceptance Requirements (Post-Migration Approval)

Once DB-DEV migration execution (`061`–`065`) is authorized:
1. Run `test_operating_calendar_qa.js` and `test_entitlement_scheduling_qa.js` against live DB-DEV PostgreSQL.
2. Verify live `pg_advisory_xact_lock` + `FOR UPDATE` concurrency under parallel PostgreSQL connections at `hourly_capacity = 1` and `hourly_capacity = 2`.
3. Verify live `ROLLBACK` on `operating_calendar_audit_logs` constraint/trigger failure across all 4 calendar endpoints.
4. Verify live `service_locations` (`city_id`, `zone_id`) propagation on real `bookings` and `service_jobs` rows.
