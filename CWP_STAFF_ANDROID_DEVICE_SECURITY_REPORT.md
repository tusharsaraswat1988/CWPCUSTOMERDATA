# CWP Staff App 2.0 — Device Security & Native Tracking Report (Phases 4 & 5 Foundation)

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`)

---

## 1. Migration 114 (Applied & Verified on DB-DEV)

- **File:** [114_staff_android_device_security.sql](file:///e:/CWP%20DATA%20APP/migrations/114_staff_android_device_security.sql)
- **Checksum:** `f4e128d149fc` (`verifiedCount: 82`, `historicalExceptionCount: 0`, `sequencesSynced: true`)
- **Tables added:** `public.staff_devices`, `public.staff_device_challenges`
- **Additive columns:**
  - `auth_sessions.staff_device_id`
  - `staff_locations.{source_platform, duty_session_id, staff_device_id, movement_state, app_integrity_status}`
  - `staff_location_pings.{source_platform, duty_session_id, staff_device_id}`

## 2. Phase 4 — Device Authentication & Cryptographic Security

- Repository: [staffDevicesRepo.js](file:///e:/CWP%20DATA%20APP/db/repositories/staffDevicesRepo.js)
- Service: [staffDeviceSecurityService.js](file:///e:/CWP%20DATA%20APP/services/staffDeviceSecurityService.js) (ECDSA P-256 SPKI verification, SHA-256 single-use 120s challenges, audit logging, session revocation on device revoke)
- Canonical routes in [authRouter.js](file:///e:/CWP%20DATA%20APP/routes/v1/authRouter.js):
  - `POST /api/v1/auth/staff/devices/register` (staff self-scope)
  - `POST /api/v1/auth/staff/devices/challenge` (staff self-scope)
  - `POST /api/v1/auth/staff/devices/verify` (staff self-scope)
  - `GET /api/v1/auth/admin/staff/:staffId/devices` (admin only)
  - `POST /api/v1/auth/admin/staff-devices/:deviceId/revoke` (admin only, revokes all active staff sessions)
- Unit tests: [test_staff_device_security.test.js](file:///e:/CWP%20DATA%20APP/tests/test_staff_device_security.test.js) (**2/2 PASS**)

## 3. Phase 5 — Duty-Bound Foreground Location Service Foundation

- Added [DutyTrackingService.java](file:///e:/CWP%20DATA%20APP/android/app/src/main/java/in/cwpdetailers/staff/DutyTrackingService.java) declared with `android:foregroundServiceType="location"` and `android:exported="false"` in `AndroidManifest.xml`.
- Always displays a persistent notification (`CWP Staff — On Duty`) when active; stops cleanly on `ACTION_STOP` / `onDestroy`.
- Full Capacitor plugin bridge (`CwpDutyTracking`), FusedLocationProviderClient adaptive polling, encrypted native queue, and physical device UAT remain pending after APK build verification.
