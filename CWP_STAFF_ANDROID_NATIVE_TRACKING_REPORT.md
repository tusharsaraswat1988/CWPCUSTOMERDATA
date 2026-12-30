# CWP Staff App 2.0 — Phase 5 Native Tracking Report

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`)

---

## 1. Completed Foundation

- **Database schema (Migration 114, DB-DEV verified):** Additive provenance columns on `public.staff_locations` (`source_platform`, `duty_session_id`, `staff_device_id`, `movement_state`, `app_integrity_status`) and `public.staff_location_pings` (`source_platform`, `duty_session_id`, `staff_device_id`).
- **Backend duty enforcement:** `staffTrackingRepo.isStaffOnDutyToday()` and `trackingRouter.js` enforce duty-window rules on live heartbeats, `GET /me/pings/pending`, `POST /me/pings/:id/respond`, and `POST /staff/:id/ping` (HTTP `409 STAFF_OFF_DUTY`), while preserving cross-staff IDOR `403` precedence.
- **PWA tracking engine hardening:** `trackingEngine.jsx` binds tracking strictly to active attendance (`isOnDuty`), stops on checkout/offline checkout/logout/revocation/IST midnight rollover, guards in-flight GPS resolutions with `dutyGenerationRef`, stores up to 1,000 offline points in IndexedDB (`locationQueue`), removes only server-acked `clientEventId`s, and surfaces overflow warnings in EN & HI.
- **Android foreground service foundation:** `android/app/src/main/java/in/cwpdetailers/staff/DutyTrackingService.java` declared in `AndroidManifest.xml` with `android:foregroundServiceType="location"`, `android:exported="false"`, and a persistent `CWP Staff — On Duty` notification.

## 2. Remaining Native Work (Requires Physical Device Testing)

- Capacitor plugin bridge (`CwpDutyTrackingPlugin`) connecting `staff-react/src/lib/platform/index.js` to `DutyTrackingService`.
- Adaptive `FusedLocationProviderClient` polling (30–60s moving, reduced stationary).
- Encrypted native SQLite/Keystore location queue shared with Phase 7 WorkManager sync.
- Physical-device verification: screen lock, app minimize, permission revocation, force-stop, OEM battery restrictions, and offline/online transitions.
