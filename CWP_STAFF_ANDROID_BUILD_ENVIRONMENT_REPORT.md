# CWP Staff App 2.0 — Android Build Environment Report (Phase 3A)

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`)

---

## 1. Compatibility Selection (Node 22 + Capacitor 8)

- `@capacitor/cli@9.2.1` requires **`node >= 24.0.0`** — rejected to maintain compatibility with local & Railway `node:22-slim` (`v22.23.1`).
- Selected **`@capacitor/core@8.7.2`**, **`@capacitor/cli@8.7.2`**, **`@capacitor/android@8.7.2`** (`node >= 22.0.0`, 0 vulnerabilities) with:
  - `@capacitor/app@8.1.3`
  - `@capacitor/keyboard@8.0.7`
  - `@capacitor/splash-screen@8.0.3`
  - `@capacitor/status-bar@8.0.6`

## 2. Generated Android Build Matrix

- `minSdkVersion`: `24` (Android 7.0)
- `compileSdkVersion`: `36` (Android 16)
- `targetSdkVersion`: `36`
- Android Gradle Plugin: `8.13.0`
- Gradle Wrapper: `8.14.3`
- JDK: **Eclipse Temurin OpenJDK `21.0.13.1` LTS** (`C:\Program Files\Eclipse Adoptium\jdk-21.0.13.10002-hotspot`)
- Environment variables configured (User scope): `JAVA_HOME`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`.
- Flavors configured in `android/app/build.gradle`:
  - `dev` → `in.cwpdetailers.staff.dev` (`CWP Staff (Dev)`)
  - `prod` → `in.cwpdetailers.staff` (`CWP Staff`)
- CI workflow added: [.github/workflows/android-staff-build.yml](file:///e:/CWP%20DATA%20APP/.github/workflows/android-staff-build.yml)
- Security hardening in `AndroidManifest.xml`: `allowBackup="false"`, `usesCleartextTraffic="false"`, `DutyTrackingService` declared with `foregroundServiceType="location"`, `exported="false"`.

## 3. Verified Development APK Build

- **Command:** `npm run android:sync:dev` → `.\gradlew.bat assembleDevDebug --no-daemon`
- **Result:** `BUILD SUCCESSFUL in 3m 29s` (148 actionable tasks)
- **APK:** `E:\CWP DATA APP\android\app\build\outputs\apk\dev\debug\app-dev-debug.apk` (`4.17 MB`, `4,377,226` bytes)
- **SHA-256:** `5AF67C171496E0385DD5D20846EDE332D7CCEA903C402E79B636568DBC43320C`
- **`adb`:** `1.0.41` (0 attached devices at build time)
