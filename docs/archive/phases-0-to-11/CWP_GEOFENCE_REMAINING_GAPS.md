# CWP Geofence Configuration — Remaining Gaps & Known Limitations (WS-05)

**Date:** 2026-12-19  
**Workstream:** WS-05 — Geofence Configuration  

---

## 1. Known Limitations & Remaining Gaps

1. **No Formal Operational Site Model:**
   - CWP's organizational hierarchy is `Business Unit → City → Zone` (`service_locations` is customer-owned). Geofences support BU, City, and Zone scopes with an optional `site_label` text field rather than a separate `sites` table.
2. **Legacy `staff_attendance_locations` Table:**
   - The legacy `public.staff_attendance_locations` table (Migration 045, 2 rows on DB-DEV) was left intact for backward compatibility with legacy RPC actions (`adminGetAttendanceLocations`, `adminSaveAttendanceLocation`, `adminDeleteAttendanceLocation`), while authoritative attendance validation now uses `public.attendance_geofences`.
3. **Local Coordinate/Radius Preview Only:**
   - Admin UI renders a local SVG coordinate & radius preview rather than an external interactive map provider, avoiding external API keys or transmitting location data to third parties.
4. **GPS Spoofing & Retention Policy:**
   - Server-side validation enforces coordinate validity, Haversine distance, and GPS accuracy thresholds (`max_accuracy_meters`), but client-submitted GPS cannot cryptographically prevent OS-level GPS spoofing.
   - No automated location-coordinate purge/retention job exists in the codebase; coordinates remain governed by existing `staff_attendance_logs` retention.
5. **Pre-existing `test_phase1_browser_workflows_e2e.js` Failure:**
   - `test_phase1_browser_workflows_e2e.js` failed on `E2E Ceramic Wash` (catalogue mock test unrelated to WS-05).
6. **Out-of-Scope Workstream 06:**
   - Admin Manual Attendance Correction (WS-06) was intentionally not implemented here.
