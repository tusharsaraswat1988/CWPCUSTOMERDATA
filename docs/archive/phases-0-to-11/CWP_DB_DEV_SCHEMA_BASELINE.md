# CWP DB-DEV Schema Baseline Audit

**Date:** 2026-12-19  
**Verified Identity (Neon CLI + Read-Only SQL):**
- **Neon Project ID:** `muddy-water-04232205` (`CWP MINOR APP PROD DB`)
- **Branch:** `dev-release-verify` (`br-noisy-morning-bifzqug4`)
- **Endpoint:** `ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech`
- **Database:** `neondb` (`neondb_owner`)
- **PostgreSQL:** `18.7 (fc890652)`

---

## 1. Workstream Schema Classification (WS-01 through WS-05)

| Workstream | Object | DB-DEV Classification | Details |
|---|---|---|---|
| **WS-01** | `public.services` | **PRESENT BUT INCOMPLETE** | 7 rows. Missing `061` columns (`duration_minutes`, `buffer_before_minutes`, `buffer_after_minutes`, `required_team_size`, `required_skills`) & 4 `chk_services_*` constraints |
| **WS-02** | `public.operating_hours` | **PRESENT BUT INCOMPLETE** | 0 rows. Missing `062` columns (`service_id`, `service_category`, `weekly_windows_json`, `effective_from`, `effective_to`, `updated_by`) |
| **WS-02** | `public.operational_closures` | **PRESENT BUT INCOMPLETE** | 0 rows. Missing `062` columns (`closure_name`, `closure_type`, `partial_windows_json`, `special_windows_json`, `status`, `created_by`) |
| **WS-02** | `public.slot_reservations` | **PRESENT BUT INCOMPLETE** | 0 rows. Missing `062` columns (`service_id`, `buffer_before_minutes`, `buffer_after_minutes`) & `idx_slot_res_lookup` |
| **WS-02** | `public.operating_calendar_audit_logs` | **MISSING** | Table does not exist (`062` not applied) |
| **WS-03** | `public.service_jobs` | **PRESENT BUT INCOMPLETE** | 9 rows. Missing `063` columns (`consumable_id`, `slot_reservation_id`, `duration_minutes`, `idempotency_key`) & `idx_service_jobs_consumable` |
| **WS-03 / WS-04** | `public.entitlement_visit_events` | **MISSING** | Table does not exist (`063` not applied) |
| **WS-04** | `public.booking_consumables` | **PRESENT AND CORRECT** | 88 rows. All 19 columns, constraints, and indexes intact |
| **WS-04** | `public.dcc_daily_jobs` | **PRESENT AND CORRECT** | 870 rows. All 24 columns, constraints, and indexes intact |
| **WS-04** | `public.audit_logs` | **PRESENT AND CORRECT** | 192 rows. All 9 columns, constraints, and indexes intact |
| **WS-05** | `public.attendance_geofences` | **PRESENT AND CORRECT** | 0 rows. All 22 columns, constraints (`chk_geofence_*`), and 2 indexes intact (`064` applied) |
| **WS-05** | `public.attendance_geofence_audit_events` | **PRESENT AND CORRECT** | 0 rows. All 9 columns, constraints, and index intact (`064` applied) |
| **WS-05** | `public.staff_attendance_logs` | **PRESENT AND CORRECT** | 6 rows. All 8 `064` geofence evidence columns & both status check constraints intact |

---

## 2. Data Preservation Baseline (Read-Only Counts Before Recovery)

| Table | Row Count on DB-DEV |
|---|---:|
| `public.services` | 7 |
| `public.operating_hours` | 0 |
| `public.operational_closures` | 0 |
| `public.slot_reservations` | 0 |
| `public.operating_calendar_audit_logs` | MISSING |
| `public.service_jobs` | 9 |
| `public.entitlement_visit_events` | MISSING |
| `public.booking_consumables` | 88 |
| `public.dcc_daily_jobs` | 870 |
| `public.audit_logs` | 192 |
| `public.attendance_geofences` | 0 |
| `public.attendance_geofence_audit_events` | 0 |
| `public.staff_attendance_logs` | 6 |
| `meta.schema_migrations` | 61 (`001`–`060`, `064`) |
