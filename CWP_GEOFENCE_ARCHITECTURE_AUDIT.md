# CWP Geofence Configuration — Architecture Audit (WS-05)

**Date:** 2026-12-19  
**Workstream:** WS-05 — Geofence Configuration  
**Target Environment:** Isolated Neon DB-DEV (`muddy-water-04232205`, branch `dev-release-verify` / `br-noisy-morning-bifzqug4`, host `ep-royal-moon-bipdfo5t`, PostgreSQL 18.7)  

---

## 1. Executive Summary

CWP already has partial GPS capture and legacy geofence location support (`public.staff_attendance_locations`), but it lacks:
1. Organizational scoping (`business_unit_id`, `city_id`, `zone_id`) and deterministic precedence resolution.
2. GPS accuracy validation (`max_accuracy_meters` / `LOCATION_INACCURATE`).
3. Structured validation outcomes distinguishing `gps_verified`, `outside_geofence`, `location_unavailable`, `location_inaccurate`, `not_configured`, `config_conflict`, and `invalid_location`.
4. Effective-date lifecycle (`effective_from`, `effective_until`), soft deactivation, and immutable audit history.
5. An Admin React UI for Geofence Configuration (`Attendance → Geofence Configuration`).
6. Actionable Staff PWA geofence status messaging and privacy-safe read-only status.

---

## 2. Existing Attendance Architecture

### 2.1 Active UI Ownership
- **Admin Portal (`/admin`, `/admin/*`):** Served by `server.js` -> `public/admin-react/index.html` (built from `admin-react/src/`). `public/admin-v2/` is legacy and redirected to `/admin`.
- **Staff PWA (`/staff`, `/staff/*`):** Served by `server.js` -> `public/staff-react/index.html` (built from `staff-react/src/`).

### 2.2 Dual Backend Attendance Paths
1. **RPC `/api` path (used by Staff PWA `AttendancePage.jsx` and `syncEngine.jsx`, and Admin `StaffPage.jsx` attendance list):**
   - `getStaffAttendanceStatus` -> `services/staffAttendanceService.js` -> `db/repositories/staffAttendanceRepo.js`
   - `submitStaffCheckIn` -> `services/staffAttendanceService.js` -> `db/repositories/staffAttendanceRepo.js`
   - `submitStaffCheckOut` -> `services/staffAttendanceService.js` -> `db/repositories/staffAttendanceRepo.js`
   - `adminGetStaffAttendance` -> `services/staffAttendanceService.js` -> `db/repositories/staffAttendanceRepo.js`
2. **REST `/api/v1/workforce` path (used by `workforceRouter.js` & Admin `verify`/`override`):**
   - `POST /api/v1/workforce/me/attendance/checkin` -> `db/repositories/workforcePgRepo.js#checkIn`
   - `POST /api/v1/workforce/me/attendance/checkout` -> `db/repositories/workforcePgRepo.js#checkOut`
   - `GET /api/v1/workforce/attendance` -> `db/repositories/workforcePgRepo.js#listAttendance`

**Integration Requirement:** Both paths must call the same authoritative `services/geofenceService.js` so check-in and check-out produce identical, deterministic validation outcomes regardless of endpoint.

---

## 3. Relevant Database Schema (DB-DEV Verified)

- `meta.schema_migrations`: Latest recorded migration is `060_admin_notification_reads.sql` (migrations `061`–`063` exist in `migrations/` and their tables exist on DB-DEV). Next unused migration number: **`064`**.
- `public.staff_attendance_locations` (Migration 045): Legacy flat table (`id SERIAL`, `name`, `address_text`, `latitude`, `longitude`, `radius_meters`, `applies_to_checkin`, `applies_to_checkout`, `is_active`). Currently has 2 rows (`CWP Sigra Office`, `CWP Gurudham Office`). Lacks BU/city/zone FKs, accuracy threshold, effective dates, soft deactivation timestamp, and audit history.
- `public.staff_attendance_logs` (Migrations 045 + 056): Daily record per `(staff_id, attendance_date)`. Stores `checkin_*` and `checkout_*` lat/lng/accuracy/device/location/distance/geofence_status, plus `business_unit_id`, `city_id`, `shift_id`, `verification_status` (`pending`, `verified`, `rejected`, `overridden`).
- `public.attendance_audit_events` (Migration 056): Append-only attendance audit events.
- `public.audit_logs` (Migration 058): Immutable global audit log protected by `prevent_audit_logs_mutation` trigger.

---

## 4. Existing Organizational Model & Scoping Gap

- **Supported Hierarchy:** `business_units` (UUID) → `cities` (UUID, `business_unit_id`) → `zones` (UUID, `city_id`).
- **Operational Sites:** `public.service_locations` are **customer** service addresses (`customer_id NOT NULL`), **not** operational staff sites/depots. CWP has no formal `sites` table.
- **Staff Assignment Model:**
  - `public.staff` has `business_unit_id`, `city_id`, `zone_id` (all nullable).
  - `public.staff_operational_assignments` has date-scoped `(staff_id, business_unit_id, city_id, zone_id, route_id, assignment_date, is_active)`.
- **Geofence Ownership Scope:**
  - Geofences will support **Business Unit**, **City**, and **Zone** scopes (with optional `site_label` / `address_text` for human-readable depot/office naming without inventing a new site table).
  - **Deterministic Precedence:**
    1. **Zone-level** (`zone_id = staffZoneId`)
    2. **City-level** (`city_id = staffCityId AND zone_id IS NULL`)
    3. **Business-Unit-level** (`business_unit_id = staffBuId AND city_id IS NULL AND zone_id IS NULL`)
  - **Fail-Closed Conflict Rule:** If 2+ active effective configurations match at the same precedence level, return `CONFIG_CONFLICT` and **never** fall back to a broader scope.

---

## 5. Existing Attendance Semantics & Gaps

1. **Check-in / Check-out:** Recorded in `staff_attendance_logs` keyed by `(staff_id, attendance_date)` in IST. Duplicate check-in/out is blocked in `workforcePgRepo` (`409`), while `staffAttendanceRepo` uses `ON CONFLICT DO UPDATE` with `COALESCE` for check-in.
2. **GPS & Accuracy:** Coordinates and `accuracy_m` are stored, but `accuracy_m` is **never validated** against a threshold.
3. **Offline Sync:** `staff-react/src/lib/syncEngine.jsx` queues `attendance_checkin` and `attendance_checkout` in IndexedDB and replays them via `submitStaffCheckIn` / `submitStaffCheckOut` when online. Server-side validation must evaluate at sync time using the submitted coordinates and effective geofence.
4. **Missing GPS / No Config:** Currently, missing GPS when `lat === null` skips evaluation in `workforcePgRepo` (`not_configured`), and `staffAttendanceRepo` marks missing coords as `outside` when a location exists! This conflates `location_unavailable` with `outside_geofence`.
5. **Payroll:** `workforcePayrollPgRepo.js` reads `staff_attendance_logs` for days worked, not geofence status directly, so preserving existing `status` values avoids breaking payroll.

---

## 6. Security, Privacy & Authorization (D-17)

- **Admin Geofence Management:** Requires D-17 permission (`ops.attendance.manage` or `org.zone.manage` / `workforce.attendance.verify` for read; `ops.attendance.manage` for write) + BU/City/Zone scope enforcement via `orgScopeService`. Superadmin has global scope; BU Admin is restricted to `scope.businessUnitIds`; City Manager to `scope.cityIds`; Supervisor to `scope.zoneIds`.
- **Staff Self-Scope:** `cleaner` (`ops.attendance.self`) can only read their own effective geofence readiness status (never raw coordinates of other BUs or other staff's location evidence).
- **Privacy:** Location is collected only on attendance action when AttendancePage is active; no continuous/background tracking; no external geocoding/map API calls with staff coordinates.

---

## 7. Recommended Design

### 7.1 Schema (`064_attendance_geofence_configuration.sql`)
- New table `public.attendance_geofences`:
  - `id` UUID PK
  - `name` TEXT NOT NULL
  - `site_label` TEXT NULL (optional human-readable office/depot label)
  - `business_unit_id` UUID NOT NULL REFERENCES `public.business_units(id)`
  - `city_id` UUID NULL REFERENCES `public.cities(id)`
  - `zone_id` UUID NULL REFERENCES `public.zones(id)`
  - `latitude` NUMERIC(10, 7) NOT NULL CHECK (`latitude >= -90 AND latitude <= 90`)
  - `longitude` NUMERIC(10, 7) NOT NULL CHECK (`longitude >= -180 AND longitude <= 180`)
  - `radius_meters` INTEGER NOT NULL CHECK (`radius_meters > 0 AND radius_meters <= 50000`)
  - `max_accuracy_meters` INTEGER NOT NULL DEFAULT 100 CHECK (`max_accuracy_meters > 0 AND max_accuracy_meters <= 5000`)
  - `applies_to_checkin` BOOLEAN NOT NULL DEFAULT TRUE
  - `applies_to_checkout` BOOLEAN NOT NULL DEFAULT TRUE
  - `status` TEXT NOT NULL DEFAULT `'active'` CHECK (`status IN ('active', 'inactive')`)
  - `effective_from` TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  - `effective_until` TIMESTAMPTZ NULL
  - `version` INTEGER NOT NULL DEFAULT 1
  - `reason` TEXT NOT NULL
  - `created_by` TEXT NOT NULL
  - `updated_by` TEXT NOT NULL
  - `created_at` TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  - `updated_at` TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  - `deactivated_at` TIMESTAMPTZ NULL
  - CHECK (`effective_until IS NULL OR effective_until > effective_from`)
  - CHECK (`zone_id IS NULL OR city_id IS NOT NULL`)
- New append-only table `public.attendance_geofence_audit_events` (immutable history of create/update/activate/deactivate).
- Alter `public.staff_attendance_logs` (additive, nullable columns + widened status check):
  - `checkin_geofence_id` UUID NULL REFERENCES `public.attendance_geofences(id)`
  - `checkin_geofence_version` INTEGER NULL
  - `checkin_geofence_outcome` TEXT NULL
  - `checkin_geofence_evaluated_at` TIMESTAMPTZ NULL
  - `checkout_geofence_id` UUID NULL REFERENCES `public.attendance_geofences(id)`
  - `checkout_geofence_version` INTEGER NULL
  - `checkout_geofence_outcome` TEXT NULL
  - `checkout_geofence_evaluated_at` TIMESTAMPTZ NULL
  - Preserve `checkin_geofence_status` / `checkout_geofence_status` backward compatibility (`inside`, `outside`, `not_configured`, plus `location_unavailable`, `location_inaccurate`, `invalid_location`, `config_conflict`).

### 7.2 API Contracts (`/api/v1/attendance/geofences`)
- `GET /api/v1/attendance/geofences` — List geofences (BU/city/zone/status/search filters, scoped by D-17).
- `POST /api/v1/attendance/geofences` — Create geofence (validates coords, radius, accuracy, effective range, scope access, overlap check).
- `GET /api/v1/attendance/geofences/:id` — Get geofence detail + recent audit events.
- `PATCH /api/v1/attendance/geofences/:id` — Update geofence (increments `version`, records audit diff).
- `POST /api/v1/attendance/geofences/:id/activate` — Activate geofence.
- `POST /api/v1/attendance/geofences/:id/deactivate` — Soft-deactivate geofence.
- `GET /api/v1/attendance/geofences/:id/history` — Read immutable audit history.
- `GET /api/v1/workforce/me/geofence-status` — Staff read-only readiness status (returns only status/message/radius/maxAccuracy, **no** raw center coordinates or other BU data).

### 7.3 UI Workflow
- **Admin React:** Add `Geofence Configuration` tab in `admin-react/src/modules/StaffPage.jsx` (or dedicated sub-module `GeofenceConfigTab.jsx` imported into `StaffPage.jsx`), accessible via **Staff & Attendance → Geofence Configuration**, with list, filters, create/edit modal with coordinate/radius SVG preview (no external map API), detail + audit history drawer, and activate/deactivate actions.
- **Staff PWA:** Update `staff-react/src/modules/AttendancePage.jsx` and `services/staffAttendanceService.js` to show clear geofence readiness status and actionable validation errors (`GPS verified`, `Outside geofence`, `Location unavailable`, `Poor accuracy`, `Not configured`, `Configuration conflict`).

### 7.4 Migration & Test Plan
- Create `migrations/064_attendance_geofence_configuration.sql` (forward-only, idempotent).
- Apply only to DB-DEV (`ep-royal-moon-bipdfo5t`, `dev-release-verify`).
- Run unit tests, PostgreSQL integration tests, Playwright browser E2E, existing regressions, `npm run build:admin`, `npm run build:staff`, and `npm test`.
