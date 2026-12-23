# CWP DB-DEV Migration Forensic Audit

**Date:** 2026-12-19  
**Target:** DB-DEV (`muddy-water-04232205` / `br-noisy-morning-bifzqug4` / `ep-royal-moon-bipdfo5t` / `neondb`)  
**Execution Status:** Read-only forensic audit (zero migrations executed)

---

## 1. Migration Dependency Graph (061–064)

```text
001/052 (services) ───────────────► 061 (services duration/buffers/team/skills)
                                      │ (runtime/service-layer dependency in WS-02/WS-03;
050 (business_units) + 053 (bookings/ │  no SQL FK to 061 columns)
  operating_hours/closures/slots) ────┴──► 062 (operating_hours, closures, slot_reservations,
                                                operating_calendar_audit_logs)
                                             │ (SQL FK: service_jobs.slot_reservation_id
001/039/052 (service_jobs,                   │  -> slot_reservations(id))
  booking_consumables, bookings) ────────────┴──► 063 (service_jobs cols + entitlement_visit_events)

050 (business_units, cities, zones) +
045/056 (staff_attendance_logs) ─────────────────► 064 (attendance_geofences, audit_events,
                                                        staff_attendance_logs geofence cols)
                                                        [ORTHOGONAL to 061–063]
```

### Key Dependency Findings
- **061 → 062 → 063:** `063` has an explicit SQL foreign key `slot_reservation_id REFERENCES public.slot_reservations(id)` and runtime dependency on `061` (`duration_minutes`) and `062` (`operating_hours`, `slot_reservations`).
- **064 is orthogonal:** `064_attendance_geofence_configuration.sql` depends only on `business_units`, `cities`, `zones` (050) and `staff_attendance_logs` (045/056). It has **zero** dependency on `061`, `062`, or `063`.

---

## 2. Migration Checksum Audit (`migrations/migrate.js`)

| Version | File | DB-DEV State | Raw SHA-256 Prefix | LF-Norm SHA-256 Prefix | Recorded SHA-256 Prefix |
|---|---|---|---|---|---|
| `061` | `061_service_operational_duration.sql` | **NOT_APPLIED** | `4c28bafb0d1a7a9b` | `395847bd5e890051` | — |
| `062` | `062_operating_calendar_capacity_engine.sql` | **NOT_APPLIED** | `e624310aa1bb4c81` | `e91648f6b0bc0118` | — |
| `063` | `063_entitlement_service_visit_scheduling.sql` | **NOT_APPLIED** | `778a1a4246cd0d0b` | `aebfbae6a3fb2caa` | — |
| `064` | `064_attendance_geofence_configuration.sql` | **APPLIED** (`exact_match`) | `2717c5ca0328dee7` | `2717c5ca0328dee7` | `2717c5ca0328dee7` |

- `migrations/migrate.js` iterates `001`..`064` in ascending order, skipping any version present in `meta.schema_migrations` (after checksum verification) and executing missing versions inside individual `BEGIN ... COMMIT` transactions.

---

## 3. Migration 064 Forensic Review

1. **Depends on 061–063?** No. Zero references to `services.duration_minutes`, `operating_hours`, `operational_closures`, `slot_reservations`, `service_jobs`, or `entitlement_visit_events`.
2. **Conditional creation logic?** Yes: `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, and `DO $$ IF EXISTS ... DROP CONSTRAINT ... ADD CONSTRAINT ... END $$`.
3. **Were any tables silently skipped?** No. `public.attendance_geofences` (22 cols, 2 indexes), `public.attendance_geofence_audit_events` (9 cols, 1 index), and all 8 `staff_attendance_logs` columns + both status constraints are present on DB-DEV.
4. **References to missing columns?** None.
5. **Constraints & FKs present?** Yes, all verified via `pg_constraint` on DB-DEV.
6. **Tracking record accurate?** Yes (`064` recorded `2026-12-19T04:07:24.385Z`, `exact_match` checksum `2717c5ca0328dee7`).
7. **Re-execution risk?** Safe/idempotent, though unnecessary since `064` is already applied and `migrate.js` skips it.
8. **Corrective forward migration needed for 064?** **No.**

---

## 4. Missing Objects & Recovery Sequence

- **Missing on DB-DEV:**
  - From `061`: `services.duration_minutes`, `buffer_before_minutes`, `buffer_after_minutes`, `required_team_size`, `required_skills` + 4 `CHECK` constraints.
  - From `062`: `operating_hours` (6 cols), `operational_closures` (6 cols), `slot_reservations` (3 cols + `idx_slot_res_lookup`), `public.operating_calendar_audit_logs` table.
  - From `063`: `service_jobs` (4 new cols: `consumable_id`, `slot_reservation_id`, `duration_minutes`, `idempotency_key` + `idx_service_jobs_consumable`), `public.entitlement_visit_events` table.
- **Recommended Recovery Sequence (Pending Owner Approval):** Apply `061` → `062` → `063` via `migrations/migrate.js` against verified DB-DEV.
