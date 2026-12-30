# CWP Staff App 2.0 — Android Container Architecture (Phase 3 Foundation)

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`)  
**Target:** Capacitor Android container wrapping locally bundled `staff-react/` assets (`public/staff-react/`), paired with selective Kotlin native modules (Phases 4–8).

---

## 1. Core Architectural Decisions

1. **Locally Bundled Assets (NOT a remote WebView wrapper):** `capacitor.config.json` and `capacitor.config.dev.json` serve `webDir: "public/staff-react"` over `androidScheme: "https"` with `cleartext: false` and `allowNavigation: []`.
2. **Environment Isolation:**
   - Development: `appId: "in.cwpdetailers.staff.dev"`, `webContentsDebuggingEnabled: true` (`capacitor.config.dev.json`).
   - Production: `appId: "in.cwpdetailers.staff"`, `webContentsDebuggingEnabled: false` (`capacitor.config.json`).
3. **Shared Platform Abstraction:** `staff-react/src/lib/platform/index.js` exposes `isNativeContainer()`, `getPlatformName()`, `getPlatformCapabilities()`, `registerBackButtonHandler()`, and `registerAppStateListener()`.
4. **No Conflicting Service Workers:** `staff-react/src/lib/pwa.jsx` checks `getPlatformCapabilities().allowServiceWorker` and skips `navigator.serviceWorker.register('/staff/sw.js')` inside native Android/iOS containers.
5. **Back-Button & Lifecycle Integration:** `StaffShell.jsx` binds Android hardware back button to dismiss overlays first (`removeId` → `logoutOpen` → `syncSheetOpen`), then return to `/today`.
6. **API Transport Tagging:** `staff-react/src/lib/apiClient.js` sends `X-CWP-Platform: web | android | ios` on every request while preserving `HttpOnly` cookie / `X-CSRF-Token` web security.

---

## 2. Roadmap Reconciliation (Phases 0–11)

| Phase | Scope | Status |
|---|---|---|
| Phase 0 | Forensic Audit | **DONE** |
| Phase 1 | P0/P1 Staff PWA Remediation & Closure | **DONE** |
| Phase 2 | UI/UX Audit, `JobsPage` Decomposition & Responsive QA | **DONE** |
| Phase 3 | Capacitor Android Container Foundation | **SCAFFOLDED (Build Blocked on Local JDK / Android SDK 34+)** |
| Phase 4 | Device Authentication & Security (Android Keystore, Biometrics, Device Registration) | PENDING |
| Phase 5 | Attendance & Native Duty-Bound Foreground GPS (`FOREGROUND_SERVICE_LOCATION`) | PENDING |
| Phase 6 | CameraX Live Evidence Capture & Hardware Metadata Signing | PENDING |
| Phase 7 | Encrypted Offline Storage (SQLCipher/Keystore) & WorkManager Sync | PENDING |
| Phase 8 | FCM Push Notifications, Diagnostics & APK Version Policy | PENDING |
| Phase 9 | Admin Live Workforce Integration (`StaffTrackingPage.jsx` + SSE) | PENDING |
| Phase 10 | Operational Intelligence & Work Analytics | PENDING |
| Phase 11 | Physical-Device UAT, Release Readiness & Signed APK Distribution | PENDING |

---

## 3. Local Android Build Environment Probe (2026-12-30)

| Tool | Detected Status | Required for APK Build |
|---|---|---|
| Node.js / npm | `v22.23.1` / `10.9.8` (OK) | Node 18+ |
| Java / JDK | **NOT FOUND** | OpenJDK 17 (or 21) |
| Gradle | **NOT FOUND** | Provided via Android Studio / wrapper (`gradlew`) |
| `adb` | **NOT FOUND** | Android `platform-tools` on `PATH` |
| `ANDROID_HOME` / `ANDROID_SDK_ROOT` | **UNSET** | Set to SDK root |
| `C:\Users\win 10\AppData\Local\Android\Sdk` | Present, contains only `android-28`, `android-29`, build-tools `28.0.3`/`29.0.2` | **Upgrade required:** SDK Platform `android-34` / `android-35` + Build-Tools `34.0.0`+ |

**Blocker:** Because JDK 17+, `ANDROID_HOME`, and Android SDK Platform 34/35 are not installed on this machine, an installable APK cannot be compiled locally in this turn. Installing Android Studio (or JDK 17 + `cmdline-tools` + `platforms;android-35` + `build-tools;35.0.0`) unblocks `npx @capacitor/cli add android && npx cap sync android && ./gradlew assembleDebug`.
