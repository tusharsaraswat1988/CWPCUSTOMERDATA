# CWP Geofence Configuration — Implementation Report (WS-05)

**Date:** 2026-12-19  
**Workstream:** WS-05 — Geofence Configuration  
**Target Environment:** Isolated Neon DB-DEV (`muddy-water-04232205`, branch `dev-release-verify` / `br-noisy-morning-bifzqug4`, host `ep-royal-moon-bipdfo5t`, PostgreSQL 18.7)  

---

## 1. Files Created & Modified

### Created
- `migrations/064_attendance_geofence_configuration.sql` — Forward-only, idempotent migration creating `public.attendance_geofences`, `public.attendance_geofence_audit_events`, and additive evidence columns + widened status constraints on `public.staff_attendance_logs`.
- `services/geofenceService.js` — Pure geofence validation, Haversine distance evaluation, deterministic scope precedence (`zone` → `city` → `business_unit`), fail-closed `CONFIG_CONFLICT` handling, accuracy validation, and structured outcomes.
- `db/repositories/geofencePgRepo.js` — PostgreSQL CRUD, D-17 scope checks, overlap prevention, soft activation/deactivation, immutable audit history, and staff operational assignment scope resolution.
- `routes/v1/geofenceRouter.js` — `/api/v1/attendance/geofences` REST endpoints with D-17 RBAC.
- `admin-react/src/modules/GeofenceConfigTab.jsx` — Admin React Geofence Configuration UI (list, filters, create/edit modal with local SVG coordinate/radius preview, detail & audit history drawer, activate/deactivate).
- `tests/test_geofence_unit.js` — 17 unit test scenarios.
- `tests/test_geofence_pg.js` — 11 PostgreSQL integration tests against DB-DEV.
- `tests/test_geofence_browser_e2e.js` — Headless Chromium Browser E2E against real `server.js` + DB-DEV.

### Modified
- `routes/v1/router.js` — Mounted `/api/v1/attendance/geofences`.
- `routes/v1/workforceRouter.js` — Added read-only `GET /api/v1/workforce/me/geofence-status` for Staff PWA.
- `db/repositories/workforcePgRepo.js` — Integrated `geofencePgRepo.evaluateStaffAttendance` into `checkIn` and `checkOut` with fail-closed rejection and audit logging.
- `db/repositories/staffAttendanceRepo.js` — Persisted geofence evidence columns (`*_geofence_id`, `*_geofence_version`, `*_geofence_outcome`, `*_geofence_evaluated_at`) on check-in/out.
- `services/staffAttendanceService.js` — Integrated `geofencePgRepo.getStaffGeofenceReadiness` and `geofencePgRepo.evaluateStaffAttendance` into `getStaffAttendanceStatus`, `submitStaffCheckIn`, and `submitStaffCheckOut`.
- `server.js` — Preserved structured HTTP status codes (`422` / `409`), `code`, and `geofence` payload in `/api` `submitStaffCheckIn` / `submitStaffCheckOut` error responses.
- `admin-react/src/modules/StaffPage.jsx` — Added `Geofence Configuration` tab.
- `staff-react/src/modules/AttendancePage.jsx` — Added privacy-safe Geofence Readiness banner, actionable GPS permission/unavailable/outside/accuracy messages, and removed client-side `outsideConfirmed: true` bypass.

---

## 2. Database Migration & Schema Changes

- **Migration:** `064_attendance_geofence_configuration.sql`
- **Applied To:** DB-DEV (`neondb` on `ep-royal-moon-bipdfo5t`, `dev-release-verify`) ONLY.
- **Checksum (SHA-256 LF-normalized):** `2717c5ca0328dee774206dae487f6fd981d31917cbe81683f3767d73ed9a73d9`
- **Tables Added:**
  - `public.attendance_geofences` (UUID PK, BU/City/Zone FKs, lat/lng/radius/max_accuracy CHECK constraints, effective date range, `status` `'active'|'inactive'`, `version`, `reason`, `created_by`, `updated_by`, `deactivated_at`).
  - `public.attendance_geofence_audit_events` (append-only `create`, `update`, `activate`, `deactivate` history).
- **Columns Added to `public.staff_attendance_logs`:**
  - `checkin_geofence_id`, `checkin_geofence_version`, `checkin_geofence_outcome`, `checkin_geofence_evaluated_at`
  - `checkout_geofence_id`, `checkout_geofence_version`, `checkout_geofence_outcome`, `checkout_geofence_evaluated_at`
  - Historical attendance rows were NOT modified.

---

## 3. API Contracts & Authorization (D-17)

- `GET /api/v1/attendance/geofences` — Admin read (`ops.attendance.manage` / `workforce.attendance.verify` / `workforce.staff.read`), BU/City/Zone scoped.
- `POST /api/v1/attendance/geofences` — Admin create (`ops.attendance.manage`), BU/City/Zone scoped, overlap-checked.
- `GET /api/v1/attendance/geofences/:id` — Admin detail + history.
- `PATCH /api/v1/attendance/geofences/:id` — Admin update (`ops.attendance.manage`), increments `version`.
- `POST /api/v1/attendance/geofences/:id/activate` — Admin reactivate (`ops.attendance.manage`), overlap-checked.
- `POST /api/v1/attendance/geofences/:id/deactivate` — Admin soft-deactivate (`ops.attendance.manage`).
- `GET /api/v1/attendance/geofences/:id/history` — Immutable audit log.
- `GET /api/v1/workforce/me/geofence-status` — Staff self-scope (`ops.attendance.self`), returns readiness/label/radius/maxAccuracy only (no raw center coordinates).

---

## 4. Staff Experience & Privacy Safeguards

- Staff Attendance screen displays clear status (`Geofence Ready`, `Geofencing Not Configured`, `Geofence Configuration Conflict`) and actionable error messages for GPS permission denied, GPS unavailable/timeout, poor accuracy, and outside geofence.
- Raw geofence center coordinates are never exposed to Staff PWA or other BUs.
- Location is captured only when the Staff member taps Check-In/Check-Out on the Attendance page — no continuous or background tracking, and no external map/geocoding calls.
