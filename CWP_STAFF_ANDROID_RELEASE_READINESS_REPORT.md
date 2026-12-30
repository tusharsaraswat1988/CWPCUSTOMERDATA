# CWP Staff Android v1.1 — Production Release Closure Report

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`)

---

## 1. Build Artifacts Verified (`versionCode 2` / `v1.1`)

| Variant | Absolute Path | Size | SHA-256 | Package / Label | Signing / Debug |
|---|---|---|---|---|---|
| **Dev Debug** | `E:\CWP DATA APP\android\app\build\outputs\apk\dev\debug\app-dev-debug.apk` | `6.58 MB` | `571DEDE4674F04C025875616D4DCD9C2047D09FD62F831C0C13890616A9DF8C4` | `in.cwpdetailers.staff.dev` / `CWP Staff (Dev)` | Debuggable, debug-signed |
| **Prod Release (Unsigned)** | `E:\CWP DATA APP\android\app\build\outputs\apk\prod\release\app-prod-release-unsigned.apk` | `5.05 MB` | `9E5F7E384C49D6F4C3D96442388E5BFDE47C34BCA665C72827A007AD837BAD88` | `in.cwpdetailers.staff` / `CWP Staff` | **Not debuggable**, **unsigned** |

## 2. Signing & Environment Isolation

- **Existing keystore check:** `$env:USERPROFILE\.cwp-signing` does **not** exist — no prior production signing identity found.
- **Gradle signing configured securely:** `android/app/build.gradle` reads `CWP_ANDROID_KEYSTORE_PATH`, `CWP_ANDROID_KEYSTORE_PASSWORD`, `CWP_ANDROID_KEY_ALIAS`, and `CWP_ANDROID_KEY_PASSWORD` strictly from environment variables (never committed to Git).
- **Strict env isolation verified:** `vite.staff.android.config.js` throws `[android-dev] Refusing to point dev APK at production origin: https://cwpdetailers.in` when `ANDROID_ENV=dev`, and enforces `https://cwpdetailers.in` when `ANDROID_ENV=prod`.
- **Gated download page added:** `GET /staff/download` in [server.js](file:///e:/CWP%20DATA%20APP/server.js) renders branded CWP download metadata and **blocks download** until `STAFF_APK_DOWNLOAD_ENABLED=true` and signed `downloads/CWP-Staff-v1.1.apk` exist.

## 3. Owner Commands to Create Keystore & Sign `CWP-Staff-v1.1.apk` (Outside Repo)

```powershell
# 1. Generate keystore OUTSIDE the repository (back up securely!)
New-Item -ItemType Directory -Force "$env:USERPROFILE\.cwp-signing" | Out-Null
& "C:\Program Files\Eclipse Adoptium\jdk-21.0.13.10002-hotspot\bin\keytool.exe" -genkeypair -v `
  -keystore "$env:USERPROFILE\.cwp-signing\cwp-staff-release.jks" `
  -alias cwp-staff-release -keyalg RSA -keysize 2048 -validity 10000

# 2. Set env vars in your session and build signed release APK
$env:CWP_ANDROID_KEYSTORE_PATH="$env:USERPROFILE\.cwp-signing\cwp-staff-release.jks"
$env:CWP_ANDROID_KEY_ALIAS="cwp-staff-release"
$env:CWP_ANDROID_KEYSTORE_PASSWORD="<YOUR_PASSWORD>"
$env:CWP_ANDROID_KEY_PASSWORD="<YOUR_PASSWORD>"
$env:ANDROID_ENV="prod"
npm run android:sync:prod
Set-Location android; .\gradlew.bat assembleProdRelease --no-daemon

# 3. Verify signature with apksigner
& "$env:LOCALAPPDATA\Android\Sdk\build-tools\36.0.0\apksigner.bat" verify --print-certs `
  app\build\outputs\apk\prod\release\app-prod-release.apk
```

## 4. Remaining Blockers (Not Claimed Complete)

- **Keystore (Owner Action):** No production signing keystore exists yet (`CWP-Staff-v1.1.apk` cannot be signed until owner creates/supplies one).
- **Physical Device UAT:** `adb devices` reported 0 attached devices; visual/runtime verification on a physical Android phone remains pending.
- **Production Deployment:** No `git push`, Railway deploy, or production DB migration (`114_staff_android_device_security.sql`) executed — awaiting explicit owner authorization.
- **Firebase FCM:** Real `google-services.json` not supplied (non-fatal; template committed at `android/app/google-services.json.example`).
