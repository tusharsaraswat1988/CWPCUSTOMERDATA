# CWP Global Operating Hours — Pre-Migration Forensic Audit & DB-DEV Readiness Report

**Date:** 2026-12-19  
**Target Environment:** DB-DEV (`muddy-water-04232205` / `br-noisy-morning-bifzqug4` / `ep-royal-moon-bipdfo5t` / `neondb`)  
**Audit Mode:** Read-only forensic audit (zero migrations executed, zero DB writes)  
**Overall Readiness Verdict:** **BLOCKED** (Migration SQL `061`–`065` is **PASS / COMPATIBLE** with DB-DEV, but source-code audit found a confirmed `ReferenceError` in `db/repositories/bookingCalendarPgRepo.js` and scoping/buffer gaps in `services/entitlementEligibilityService.js` that must be fixed before DB-DEV PostgreSQL acceptance, alongside owner migration approval)

---

## 1. Source-Code Audit Findings (Phase 1)

| # | Check | Status | Evidence / Finding |
|---|---|---|---|
| 1 | One authoritative operating-hours resolution function | **PASS** | `operationalCalendarService.resolveEffectiveOperatingConfig` + `resolveDayWindows` are used by `slotCapacityService`, `bookingsRouter`, `bookingCalendarPgRepo`, and `entitlementEligibilityService`. (Note: in-memory fallback `createCalendarEngine.evaluateDate` does not parse `partial_day` closures). |
| 2 | No conflicting `08:00–18:00` or Sunday-closed defaults | **PASS** | All backend/UI weekly defaults use `06:00–20:00`, `working_days: [0..6]`, `weekly_off_days: []`. (`BookingsPage.jsx` L205–206 `08:00`/`18:00` is only the initial placeholder for the *Custom Hours* override input). |
| 3 | Weekly defaults resolve when DB has 0 `operating_hours` rows | **PASS** | `resolveEffectiveOperatingConfig(null)` returns `06:00–20:00`, Mon–Sun open. |
| 4 | Date-wise overrides take precedence over weekly defaults | **PASS** | `resolveDayWindows` evaluates `specialDay` (`special_windows_json`) before weekly `open_time`/`close_time`. |
| 5 | Full-day closure overrides all opening windows | **PASS** (with edge-case note) | `POST /calendar/date-override` deactivates prior exact-date overrides; in `resolveDayWindows` L148, if a legacy multi-day `full_day` closure is added *after* a `specialDay`, `if (fullClosure && !specialDay)` still lets `specialDay` win. |
| 6 | Partial closures applied correctly | **PASS** | `subtractUnavailableWindows` subtracts `partial_windows_json` from `baseWindows`. |
| 7 | Restore default removes only intended date-specific override | **PASS** | `DELETE /calendar/date-override` sets `status = 'inactive'` scoped by `start_date = $1::date AND end_date = $1::date` + `business_unit_id`/`city_id`/`zone_id`. |
| 8 | Booking creation & rescheduling use identical calendar rules | **FAIL** | **Defect 1 (`bookingCalendarPgRepo.js` L172):** `validateSlotConstraints` still references removed variable `specialWorkingDay` (`if (oh && !specialWorkingDay)`), which will throw `ReferenceError: specialWorkingDay is not defined` whenever `operating_hours` has a row. **Defect 2 (`bookingCalendarPgRepo.js` L216):** `reserveSlot` does not pass `durationMinutes` to `validateSlotConstraints`, so `validateSlotConstraints` only checks `slotMin < w.endMin` rather than `slotMin + durationMinutes <= w.endMin`. **Defect 3 (`entitlementEligibilityService.js` L191, L405, L416):** `scheduleServiceVisit` and `rescheduleServiceVisit` query `operating_hours` and `operational_closures` without `business_unit_id`/`city_id`/`zone_id` scope, and `rescheduleServiceVisit` passes `bufferBeforeMinutes: 0, bufferAfterMinutes: 0` instead of the service's buffers. |
| 9 | Slot generation & booking validation agree | **PASS** (via `computeAvailableSlotsFromDb`) / **FAIL** (in `bookingCalendarPgRepo.validateSlotConstraints` due to Defects 1 & 2 above) | `GET /slots` and `scheduleServiceVisit` both call `computeAvailableSlotsFromDb`; `reserveSlot` calls `validateSlotConstraints`. |
| 10 | `Asia/Kolkata` timezone consistency | **PASS** | `getDayOfWeekIst` evaluates at `T12:00:00+05:30`; `bookingCalendarPgRepo.getDayOfWeekFromDate` now delegates to `getDayOfWeekIst`. |
| 11 | Existing confirmed reservations not silently modified | **PASS** | `POST /calendar/config`, `POST /calendar/date-override`, and `DELETE /calendar/date-override` never `UPDATE`/`DELETE` `slot_reservations` or `bookings`. |
| 12 | Capacity, duration, and buffers enforced | **PASS** (in `computeAvailableSlotsFromDb` & `scheduleServiceVisit`) / **FAIL** (in `rescheduleServiceVisit` due to hardcoded `0` buffers) | See Defect 3 above. |

### API Endpoints Traced
- `GET /api/v1/bookings/slots` → `bookingPg.getOperatingHours` + `listClosures` + `listSlotReservations` → `resolveEffectiveOperatingConfig` → `computeAvailableSlotsFromDb`.
- `POST /api/v1/bookings/calendar/config` → `validateWorkingWindows` → `operating_hours` (`is_active=FALSE` then `INSERT`) → `operating_calendar_audit_logs`.
- `GET /api/v1/bookings/calendar/date-override` → `resolveEffectiveOperatingConfig` + `resolveDayWindows`.
- `POST /api/v1/bookings/calendar/date-override` → `409 OVERRIDE_EXISTS` if active & `!confirmReplace` → deactivate exact-date row → `INSERT operational_closures` → `operating_calendar_audit_logs`.
- `DELETE /api/v1/bookings/calendar/date-override` → `UPDATE operational_closures SET status='inactive'` → `operating_calendar_audit_logs`.
- `POST /api/v1/bookings/calendar/closures` (legacy range closure) → `INSERT operational_closures` (Note: does not write to `operating_calendar_audit_logs`).
- `POST /api/v1/bookings/slots/reserve` → `bookingPg.reserveSlot` → `validateSlotConstraints`.
- `POST /api/v1/bookings/:id/visits` & `POST /api/v1/bookings/visits/:id/reschedule` → `entitlementEligibilityService.scheduleServiceVisit` / `rescheduleServiceVisit`.

---

## 2. Migration SQL & DB-DEV Schema Comparison (Phases 2 & 3)

Verified DB-DEV identity via `neon` CLI + read-only SQL: `muddy-water-04232205` / `br-noisy-morning-bifzqug4` / `ep-royal-moon-bipdfo5t` / `neondb` (`neondb_owner`, PostgreSQL `18.7`).

| Migration | DB-DEV State | Pre-Existing Table / Data Snapshot on DB-DEV | Compatibility |
|---|---|---|---|
| `061_service_operational_duration.sql` | **NOT_APPLIED** | `public.services` (27 cols, 7 rows; lacks `duration_minutes`, `buffer_*`, `required_team_size`, `required_skills`) | **PASS** — `ADD COLUMN IF NOT EXISTS` + guarded `pg_constraint` checks |
| `062_operating_calendar_capacity_engine.sql` | **NOT_APPLIED** | `operating_hours` (14 cols, 0 rows, defaults `08:00`/`18:00`), `operational_closures` (10 cols, 0 rows), `slot_reservations` (13 cols, 0 rows), `operating_calendar_audit_logs` (**MISSING**) | **PASS** — Explicitly uses `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` for all new columns after `CREATE TABLE IF NOT EXISTS` |
| `063_entitlement_service_visit_scheduling.sql` | **NOT_APPLIED** | `service_jobs` (72 cols, 9 rows; `scheduled_time` already exists as `varchar`), `entitlement_visit_events` (**MISSING**) | **PASS** — `ADD COLUMN IF NOT EXISTS` + `CREATE TABLE IF NOT EXISTS`; `scheduled_time` no-ops safely (`TIME` casts to `varchar`) |
| `064_attendance_geofence_configuration.sql` | **APPLIED** (`exact_match` `2717c5ca0328`) | `attendance_geofences` (0), `attendance_geofence_audit_events` (0), `staff_attendance_logs` (6) | **PASS** — Orthogonal to `061`–`063`; `migrate.js` verifies checksum & skips |
| `065_global_operating_hours_0600_2000.sql` | **NOT_APPLIED** | `operating_hours` (0 rows) | **PASS** — Updates column defaults to `'06:00'`/`'20:00'` and inserts global default `WHERE NOT EXISTS` (never overwrites existing admin rows; idempotent) |

---

## 3. Dependency Graph & Runner Safety (Phase 4)

```text
001/052 (services) ──────────────────► 061
                                        │
050 + 053 (operating_hours, closures,   │
  slot_reservations) ───────────────────┴──► 062 ──► 065 (sets 06:00-20:00 defaults & seeds global row)
                                              │
001/039/052 (service_jobs, consumables) ──────┴──► 063 (FK to slot_reservations)

050 + 045/056 ───────────────────────────────────► 064 [ALREADY APPLIED ON DB-DEV]
```

- **Sequence `061 → 062 → 063 → 065`:** **PASS (Valid)**. `064` is already applied and skipped by `migrations/migrate.js` after checksum verification.
- **Runner (`migrations/migrate.js`):** Uses PostgreSQL advisory lock `(742190, 1001)`, wraps each pending migration in `BEGIN ... COMMIT` (`ROLLBACK` on failure), records checksum in `meta.schema_migrations`, and rejects unknown checksum drift for versions `> 048`.

---

## 4. Test Infrastructure Audit (Phase 5)

- `lib/testDbGuard.js`: `resolveVerifiedTestDatabaseUrl()` enforces explicit `TEST_DATABASE_URL`, rejects DB-A/B/C, rejects `DATABASE_URL`/`.env` fallback, and verifies `ep-royal-moon-bipdfo5t` + `neondb`. **PASS**.
- `tests/test_operating_calendar_qa.js`: `--unit-only` passes (`4/4`) with zero DB writes; DB-DEV mode enforces `resolveVerifiedTestDatabaseUrl` + `verifyDbDevBaseline(db, { minMigration: '062' })`. **PASS**.
- `tests/test_global_operating_hours_0600_2000_qa.js`: Unit + mocked-router suite (`8/8` pass, zero DB writes); does not claim PostgreSQL acceptance. **PASS**.
- **Missing Real PostgreSQL Acceptance Tests:**
  - Real DB-DEV test for `POST /api/v1/bookings/calendar/date-override`, `409 OVERRIDE_EXISTS`, `DELETE /api/v1/bookings/calendar/date-override`, `operating_calendar_audit_logs`, and `065` seeded `06:00–20:00` row.
  - Real DB-DEV test for `bookingCalendarPgRepo.reserveSlot` / `validateSlotConstraints` (currently blocked by Defect 1).

---

## 5. Exact Remediation List & Recommended Sequence

1. **Fix Defect 1 & 2 (`db/repositories/bookingCalendarPgRepo.js`):** Remove stale `if (oh && !specialWorkingDay)` block (L172–179) and pass `durationMinutes` into `validateSlotConstraints` so `slotMin + durationMinutes <= w.endMin` is enforced.
2. **Fix Defect 3 (`services/entitlementEligibilityService.js`):** Scope `operating_hours` and `operational_closures` queries by `business_unit_id`/`city_id`/`zone_id`, and load `buffer_before_minutes`/`buffer_after_minutes` in `rescheduleServiceVisit`.
3. **Optional Hardening:** Write to `operating_calendar_audit_logs` in legacy `POST /api/v1/bookings/calendar/closures` (`bookingsRouter.js`).
4. **Owner Approval Gate:** Authorize `node migrations/migrate.js` on DB-DEV (`061 → 062 → 063 → 065`), then run real PostgreSQL acceptance tests with explicit `TEST_DATABASE_URL` pointing to DB-DEV.

---

## 6. Final Migration Readiness Verdict

**`BLOCKED`** — Migration SQL (`061 → 062 → 063 → 065`) is **PASS / COMPATIBLE** with DB-DEV, but **source-code remediation** (Defects 1–3 above) and **explicit owner authorization** are required before executing migrations or running DB-DEV PostgreSQL acceptance tests.
