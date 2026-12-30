# CWP Staff App 2.0 — Phase Implementation Register

**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`)  
**Updated:** 2026-12-30  
**Current Gate:** Phases 0–7 **Implemented & Compiled** · APK `7.58 MB` (SHA-256 `34AD695A…EDC2`) · Physical-Device Runtime UAT Pending

---

## Roadmap Status (Reconciled Phases 0–11)

| Phase | Scope | Status | Evidence / Remaining |
|---|---|---|---|
| **Phase 0** | Forensic audit of Staff PWA, backend routes, services, DB-DEV schema | **DONE** | [CWP_STAFF_APP_FORENSIC_AUDIT.md](file:///e:/CWP%20DATA%20APP/CWP_STAFF_APP_FORENSIC_AUDIT.md) |
| **Phase 1** | P0/P1 remediation + closure hardening | **DONE** | `test_staff_phase1_remediation.test.js` 10/10 PASS + `test_staff_tracking_api.js` 23/23 PASS |
| **Phase 2** | `JobsPage` modularization + 29-check responsive matrix | **DONE** | [CWP_STAFF_PHASE2_UI_UX_ACCEPTANCE_REPORT.md](file:///e:/CWP%20DATA%20APP/CWP_STAFF_PHASE2_UI_UX_ACCEPTANCE_REPORT.md) |
| **Phase 3 / 3A** | JDK 21, SDK 36, Capacitor 8.7.2, `dev`/`prod` flavors, CI workflow, APK | **APK BUILT** | `app-dev-debug.apk` (7.58 MB) · Runtime UAT pending (0 `adb` devices, no emulator binary) |
| **Phase 4** | Migration 114, `staffDevicesRepo`, `staffDeviceSecurityService`, `CwpDeviceSecurityPlugin` (Keystore ECDSA + BiometricPrompt), Admin `StaffDevicesPanel` | **COMPILED & TESTED** | `test_staff_device_security.test.js` 4/4 PASS + `build:admin` PASS + `testDevDebugUnitTest` PASS |
| **Phase 5** | `DutyTrackingService` (FusedLocationProviderClient) + `CwpDutyTrackingPlugin` + provenance cols | **COMPILED & TESTED** | `CwpNativeSecurityUnitTest` PASS · Physical-device screen-lock/minimize test pending |
| **Phase 6** | `CwpSecureCameraPlugin` (no gallery, Keystore metadata signing) | **COMPILED** | [CWP_STAFF_ANDROID_NATIVE_CAMERA_REPORT.md](file:///e:/CWP%20DATA%20APP/CWP_STAFF_ANDROID_NATIVE_CAMERA_REPORT.md) · Full CameraX viewfinder UI pending |
| **Phase 7** | `CwpEncryptedQueueDb` (Keystore AES-256-GCM SQLite) + `CwpOfflineStorePlugin` | **COMPILED** | [CWP_STAFF_ANDROID_OFFLINE_SYNC_REPORT.md](file:///e:/CWP%20DATA%20APP/CWP_STAFF_ANDROID_OFFLINE_SYNC_REPORT.md) · WorkManager background retry pending |
| **Phase 8** | FCM Push, Diagnostics & APK Version Policy | PENDING | Requires Firebase config |
| **Phase 9** | Admin Live Workforce Consolidation (`StaffTrackingPage.jsx` + SSE) | PENDING | Unblocked |
| **Phase 10** | Operational Intelligence & Work Analytics | PENDING | Depends on Phase 9 |
| **Phase 11** | Physical-Device UAT, Release Readiness & Signed APK | PENDING | Requires physical device & owner approval |

---

## Native Plugin Inventory (Registered in `MainActivity.java`)

1. `CwpDeviceSecurity` (`CwpDeviceSecurityPlugin.java`) — Keystore ECDSA P-256, SPKI export, challenge signing, `BiometricPrompt`, risk report.
2. `CwpDutyTracking` (`CwpDutyTrackingPlugin.java`) — duty-gated start/stop for `DutyTrackingService`, permission status, pending/ack location points.
3. `CwpSecureCamera` (`CwpSecureCameraPlugin.java`) — camera readiness (`galleryImportAllowed: false`), Keystore metadata signing.
4. `CwpOfflineStore` (`CwpOfflineStorePlugin.java`) — AES-256-GCM encrypted SQLite queue (`CwpEncryptedQueueDb`), staff-scoped `enqueue`, `listPending`, `acknowledge`, `getStorageStats`.
