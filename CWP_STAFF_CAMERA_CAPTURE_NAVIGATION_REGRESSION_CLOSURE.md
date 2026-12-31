# CWP Staff App — P0 Camera Capture & Navigation Regression Closure Report

> **Date:** 2026-12-31  
> **Status:** Root cause reproduced live, permanent architecture fix implemented, **13/13** real-browser touchscreen E2E checks passing, **32/32** security/unit regression tests passing, **6/6** responsive UI checks passing, **Staff PWA & Android assets rebuilt**, **signed Staff APK v1.7 (`versionCode 8`) built and certificate-verified** against the existing v1.5/v1.6 production keystore.  
> **Safety:** Production Neon and `.env.prod*` were **never touched**. No `git commit`, `git push`, or Railway deployment was executed (awaiting owner authorization).

---

## 1. Exact Reproduced Symptom

When field staff opened the live camera inside a job dialog (DCC, Car Wash before/after, or Solar) and tapped the shutter button on a touch screen, **no photograph was captured or previewed**, the parent job dialog disappeared immediately, and the app **navigated straight to `/staff/attendance`**.

---

## 2. Confirmed Root Cause (Proven Live in Chromium)

The preliminary nested-modal hypothesis was **confirmed 100% by live touchscreen event instrumentation** against the pre-fix production-equivalent PWA bundle (`public/staff-react/assets/index-BMp8c2iS.js`):

1. **`LiveCameraCaptureDialog` was nested inside the parent native `<dialog>`** (rendered inside `PhotoCaptureField` inside `Dialog`). Its `fixed inset-0 z-[100]` overlay sat geometrically outside the centered parent `<dialog>` box — on a `390×844` viewport, the shutter center `(195, 788)` was **60–160px below** the parent dialog's `bottom` edge (`728px` DCC, `679px` Car Wash after, `750px` Solar, `628px` Attendance).
2. **`Dialog` (`staff-react/src/components/ui.jsx`) dismissed on bubbled pointer events:** `onPointerDown` / `onPointerUp` checked `e.clientY > el.getBoundingClientRect().bottom` **without verifying `e.target === ref.current`**.
3. **Missing `photoProcessing` in `busy` prop:** `DccProofDialog`, `SpecialStartDialog`, `SpecialCompleteDialog`, and Solar `completeTarget` passed `busy={Boolean(busyJobId)}` (omitting `photoProcessing`). Only `AttendancePage.jsx` included `photoProcessing` in `busy`, which masked the dismissal on the Attendance selfie flow.
4. **Why it navigated specifically to `/staff/attendance`:** On touch devices (mobile PWA & Android WebView), a single tap emits `pointerdown` → `touchstart` → `pointerup` → **synthetic compatibility mouse events (`mousedown` → `mouseup` → `click`)**. When `pointerup` bubbled to the parent `<dialog>`, `onClose()` synchronously closed and unmounted the camera. The browser's follow-up `mousedown`/`mouseup`/`click` at `(207, 788)` then hit-tested the newly exposed bottom navigation link **`<a href="/staff/attendance">`** (which occupies column 3: `x: 195–292, y: 780–844`), calling `history.pushState('/staff/attendance')`.

### Before-fix runtime event trace (DCC, Car Wash After, Solar at `390×844`, touch tap `+12px` right of shutter center)

```text
pointerdown  (207, 788)  target=span                          top=span
touchstart   (207, 788)  target=span                          top=span
pointerup    (207, 788)  target=span                          top=span
  -> [bubbled to parent <dialog>.onPointerUp -> isOutsideDialog() === true -> onClose() unmounted camera!]
mousedown    (207, 788)  target=a[href="/staff/attendance"]   top=a[href="/staff/attendance"]
mouseup      (207, 788)  target=a[href="/staff/attendance"]   top=a[href="/staff/attendance"]
click        (207, 788)  target=a[href="/staff/attendance"]   top=a[href="/staff/attendance"]
pushState    -> /staff/attendance
Result: previewShown=false, parentDialogOpen=false, NAVIGATED_TO_ATTENDANCE=true
```

---

## 3. Was APK v1.6 Affected?

**YES — confirmed directly inside `downloads/CWP-Staff-v1.6.apk`.**  
Inspecting `assets/public/assets/index-cBs2nGu2.js` inside `downloads/CWP-Staff-v1.6.apk` (`versionCode 7`, `versionName 1.6`, SHA-256 `CC9EFE1C52360AD064B6E40406F5FB86924EB6438AE29565964482DB9FF45C67`) confirmed it shipped with the exact same `z-[100]` nested overlay and `getBoundingClientRect` + `showModal` dismissal logic.

---

## 4. Permanent Architectural Changes

### Modal & Top-Layer Architecture
- **New `staff-react/src/lib/modalGuard.js`:** Lightweight LIFO camera overlay coordinator (`registerCameraOverlay`, `closeTopCameraOverlay`, `isCameraOverlayOpen`, `useIsCameraOverlayOpen`), firing `cwp:camera-overlay-closed` when the stack empties.
- **`staff-react/src/components/LiveCameraCaptureDialog.jsx`:**
  - Moved out of parent `<dialog>` DOM nesting into a **dedicated native HTML `<dialog>` rendered via `React.createPortal(..., document.body)`** and opened with `showModal()` (browser native top layer — underlying forms, bottom navigation, and banners are strictly inert).
  - Added `stopPropagation()` on pointer, mouse, touch, click, and cancel events so React synthetic bubbling across the portal can never hit parent `<dialog>` handlers.
  - Registered with `modalGuard` so **Escape** and **Android hardware back** close **only** the active camera first, keeping the parent job dialog mounted and restoring focus to the opener.
  - Full safe-area handling (`env(safe-area-inset-top/bottom/left/right)`), `h-dvh w-screen`, `overscroll-contain`, `touch-none` viewport, `touch-manipulation` controls.
- **`staff-react/src/components/ui.jsx`:** Hardened `Dialog` outside-click detection to strictly require **`e.target === ref.current`** and **`!isCameraOverlayOpen()`** (both on pointer dismissal and `cancel` events).
- **`staff-react/src/modules/jobs/JobDialogs.jsx` & `staff-react/src/modules/StaffSolarVisitsPanel.jsx`:** Added `photoProcessing` to the `busy` prop on `DccProofDialog`, `SpecialStartDialog`, `SpecialCompleteDialog`, and Solar `completeTarget` (matching `AttendancePage.jsx`) as defense-in-depth.
- **`staff-react/src/styles/tokens.css`:** Preserved pure black background and crisp white shutter styling for `dialog.cwp-camera-dialog` in both light and dark modes (`:not(.cwp-camera-dialog)`).

### Camera Shutter & Capture Lifecycle Changes
- Strict shutter readiness gating (`videoReady` derived from live `MediaStreamTrack`, `readyState >= 2`, `videoWidth > 0`, `videoHeight > 0` across `loadedmetadata`/`loadeddata`/`canplay`/`playing`/`resize` events), plus track `onended` recovery.
- Synchronous `captureLockRef` duplicate-tap guard + **400ms post-capture accidental double-tap cooldown** on `Retake` / `Confirm & Save` / `Save Offline (Review)` so rapid shutter taps cannot immediately dismiss or retake the newly displayed preview.
- **Instant preview without frozen shutter:** Captured JPEG frame is preserved and displayed **immediately** (measured `19ms` in slow-GPS test), and stream stops immediately after extraction. If GPS is missing or older than 12s, fresh GPS refreshes **asynchronously** in the background with visible `"Verifying fresh GPS..."` progress and a **Retry GPS** button on failure — never losing the photo and never weakening GPS verification rules.
- Preserved all v1.6 invariants: primitive `evidenceKey`, `cameraActiveForOpenRef`, `sessionActiveKeyRef` + `sessionReqSeqRef`, `Retry Session`, `Save Offline (Review)`, live-camera-only (zero `<input type="file">`, zero gallery fallback).
- Cleaned up stale `"select"` gallery wording in `staff-react/src/lib/i18n.jsx` (`jobs.afterPhotoHint` EN/HI).

### Navigation, Reminder & Service Worker Isolation
- **`staff-react/src/shell/StaffShell.jsx`:**
  - Android hardware back checks `closeTopCameraOverlay()` **first** before dismissing shell overlays or navigating to `/today`.
  - Sets `aria-hidden="true"` and `pointer-events-none` on bottom `<nav>` while a camera overlay is open (defense-in-depth alongside top-layer inertness).
  - Guards reminder and booking-alert banner actions against `isCameraOverlayOpen()`.
  - Handles `CWP_NOTIFICATION_NAVIGATE` messages cleanly without hard-reloading or interrupting an active camera capture.
- **`staff-react/src/lib/attendanceReminders.jsx`:** Defers TTS voice playback while a camera overlay is open and resumes automatically when `cwp:camera-overlay-closed` fires.
- **`staff-react/public/sw.js`:** Bumped cache to `cwp-staff-react-v1.5.0`; replaced disruptive `client.navigate(targetUrl)` in `notificationclick` with safe `postMessage({ type: 'CWP_NOTIFICATION_NAVIGATE', ... })` so background push taps never hard-reload an active camera/form. (Existing `pwa.jsx` `userRequestedUpdateRef` guard against mid-session SW reloads remains intact.)
- **Audit result:** Zero automatic `useEffect` redirects to `/attendance` exist anywhere in `staff-react/src/`. All remaining `/attendance` routes are strictly user-initiated actions.

### Android v1.7 & Server Policy Defaults
- **`android/app/build.gradle`:** Bumped `versionCode 8`, `versionName "1.7"`.
- **`server.js` & `routes/v1/workforceRouter.js`:** Updated default APK metadata to `1.7`, `recommendedVersionCode: 8`, SHA-256 `27FF6D562DFA7F73FAF97625DC1C6D5CE3F717C87BBAF41C0B4A21CE397AC7D2`, keeping `minVersionCode: 6` and **`forceUpdate: false`** until physical-device acceptance.

---

## 5. Modified & Added Files (This Hotfix)

**Added:**
- `staff-react/src/lib/modalGuard.js`
- `tests/test_staff_camera_navigation_regression.cjs`
- `downloads/CWP-Staff-v1.7.apk` (and `releases/CWP-Staff-v1.7.apk`)
- `CWP_STAFF_CAMERA_CAPTURE_NAVIGATION_REGRESSION_CLOSURE.md`

**Modified:**
- `staff-react/src/components/LiveCameraCaptureDialog.jsx`
- `staff-react/src/components/ui.jsx`
- `staff-react/src/modules/jobs/JobDialogs.jsx`
- `staff-react/src/modules/StaffSolarVisitsPanel.jsx`
- `staff-react/src/shell/StaffShell.jsx`
- `staff-react/src/lib/attendanceReminders.jsx`
- `staff-react/src/lib/i18n.jsx`
- `staff-react/src/styles/tokens.css`
- `staff-react/public/sw.js`
- `staff-react/jsconfig.json` & `staff-react/src/env.d.ts` (added `react-dom` `createPortal` declaration so `typecheck:staff` stays strict with 0 errors)
- `android/app/build.gradle` (`versionCode 8`, `versionName "1.7"`)
- `server.js` & `routes/v1/workforceRouter.js` (default APK metadata; `forceUpdate: false`)
- Rebuilt bundles: `public/staff-react/*`, `public/staff-android/*`, synced into `android/app/src/main/assets/public/*`

> **Unrelated pre-existing working-tree changes (NOT touched by this hotfix):** `routes/v1/aiMcpGateway.js`, `services/aiCapabilityStatus.js`, `services/aiOAuthDiscovery.js`, `services/aiBiGateway.js`, `services/aiScopeRegistry.js`, `services/bi*.js`, `migrations/116_ai_bi_gateway_capabilities.sql`, and `cwp customer data app/`. **Stage only hotfix files when committing.**

---

## 6. Verification Results (Before vs After)

### Real-Browser Touchscreen E2E (`tests/test_staff_camera_navigation_regression.cjs` — **13/13 PASS**)

| Scenario | Before Fix (`v1.6`) | After Fix (`v1.7`) |
|---|---|---|
| DCC evidence capture + submit (`390×844`, tap `+12px` over Attendance) | Dismissed parent, navigated to `/staff/attendance`, no photo | **PASS** — top-layer portal, preview shown, route unchanged, `POST /workforce/me/dcc-completions` |
| Car Wash BEFORE photo + start | Nested modal + missing `busy` prop | **PASS** — preview shown, route unchanged, `POST /bookings/special-jobs/job-cw-start/start` |
| Car Wash AFTER photo + complete | Dismissed parent, navigated to `/staff/attendance`, no photo | **PASS** — preview shown, route unchanged, `POST /bookings/special-jobs/job-cw-done/complete` |
| Solar cleaning photo + complete | Dismissed parent, navigated to `/staff/attendance`, no photo | **PASS** — preview shown, route unchanged, `POST /workforce/me/solar-visits/solar-e2e-1/complete` |
| Attendance selfie capture + check-in | Masked only by `busy`, still nested inside `<dialog>` | **PASS** — top-layer portal, preview shown, `POST /workforce/me/attendance/checkin` |
| Retake + Escape + Rapid double-tap + 3× open/close | Rapid double-tap could immediately trigger Retake | **PASS** — 400ms cooldown prevents spillover, parent stays mounted |
| Slow GPS (`getCurrentPosition` hangs) | Froze shutter for up to 4.5s before preview | **PASS** — instant preview in **`19ms`** with `"Verifying fresh GPS..."` progress |
| Network error on evidence session | — | **PASS** — photo preserved, `Retry Session` & `Save Offline (Review)` work |
| Camera permission denial | — | **PASS** — live-only error shown, 0 `<input type="file">`, Cancel keeps parent open |
| Android hardware back + Attendance reminder mid-camera | Could leave route / interrupt audio | **PASS** — back closes camera first, reminder isolated & voice deferred |
| Multi-viewport (`360×800` light, `412×915` light, `430×932` dark) | — | **PASS** — pure black camera background in dark mode, zero clipping/leakage |

### Automated Regression, Security & Build Gates

| Check | Result |
|---|---|
| `npm run typecheck:staff` | **PASS** (0 errors) |
| `npm run build:staff` (`check-staff-i18n` + Vite PWA) | **PASS** (`1.44s`, `public/staff-react/assets/index-CYG_aNHW.js`) |
| `npm run build:staff:android` + `npx cap sync android` | **PASS** (`1.58s` + `0.191s`, `index-DnpRhMNm.js`) |
| `tests/test_p0_staff_incident_remediation.test.js` + `evidence-capture-security.test.js` + `test_staff_phase1_remediation.test.js` + `test_staff_device_security.test.js` + `test_android_v12_cors.test.js` | **PASS — 32/32 passed** |
| `tests/test_staff_workflow_ui.cjs` (390/768/1440 light & dark) | **PASS — 6/6 passed** |
| Gradle `:app:assembleProdRelease` (signed) | **PASS** (`BUILD SUCCESSFUL in 27s`, 261 tasks) |

---

## 7. DB-DEV Verification

- Verified DB host before running: **`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`** (approved DB-DEV).
- Read counts: `staff: 51`, `service_jobs: 0`, `evidence_capture_sessions: 0`.
- Verified transactional `INSERT` → `UPDATE (status='consumed')` → `SELECT` → `ROLLBACK` round-trip on `evidence_capture_sessions` (`post-rollback count: 0`).
- **Note:** No database schema migrations were needed or modified; Admin visibility queries are unchanged. Full live end-to-end DB-DEV job-record creation + Admin browser check requires seeded active DCC/Car Wash/Solar jobs on DB-DEV (currently `service_jobs: 0`).

---

## 8. Signed Staff APK v1.7 Artifact Details

| Field | Value |
|---|---|
| **Artifact paths** | `downloads/CWP-Staff-v1.7.apk`, `releases/CWP-Staff-v1.7.apk` |
| **Application ID** | `in.cwpdetailers.staff` (upgrade-in-place compatible with v1.5/v1.6) |
| **Version** | `versionName='1.7'`, `versionCode='8'` (`minSdkVersion=24`, `targetSdkVersion=36`) |
| **File size** | `10,931,707` bytes (`10.43 MB`) |
| **APK SHA-256** | `27FF6D562DFA7F73FAF97625DC1C6D5CE3F717C87BBAF41C0B4A21CE397AC7D2` |
| **Signing cert DN** | `CN=CWP Detailers & Motors, OU=Mobile Engineering, O=CWP Detailers & Motors, L=Varanasi, ST=Uttar Pradesh, C=IN` |
| **Signing cert SHA-256** | `9a6ac54f3bad036677bda0658996abd25c39d5eeeae2b0ca1a14d7c42f58834f` (**exact match with v1.6!**) |
| **Bundled JS verification** | `assets/public/assets/index-DnpRhMNm.js` — `has_cwp_camera_dialog: True`, `has_verifying_gps: True`, `has_retry_session: True` |
| **Forced update** | **Disabled** (`STAFF_APK_FORCE_UPDATE=false`, `minVersionCode=6`) |

---

## 9. Remaining Blockers & Pilot Release Sequence

- **Physical Android device acceptance:** Not yet executed in this environment (no attached device/emulator). Must be completed on 1–2 pilot phones by **upgrading in place over v1.6** (do **not** uninstall — verify pending offline records persist) and testing DCC, Car Wash before/after, Solar, Attendance selfie, slow GPS, offline mode, and hardware back before flipping `STAFF_APK_FORCE_UPDATE=true`.
- **Full seeded DB-DEV + Admin UI submission test:** Optional extra check once sample jobs exist on DB-DEV (`service_jobs` currently has 0 rows).

### Recommended Owner Release Sequence
1. Review diff and stage **only** the hotfix files listed in Section 5 (exclude unrelated AI BI gateway changes and `cwp customer data app/`).
2. Commit and push to GitHub.
3. Deploy to Railway (updates Staff PWA + `/staff/download` to v1.7) and confirm env vars:
   - `STAFF_APK_VERSION=1.7`
   - `STAFF_APK_SHA256=27FF6D562DFA7F73FAF97625DC1C6D5CE3F717C87BBAF41C0B4A21CE397AC7D2`
   - `STAFF_APK_MIN_VERSION_CODE=6`
   - `STAFF_APK_RECOMMENDED_VERSION_CODE=8`
   - `STAFF_APK_FORCE_UPDATE=false`
4. Verify live Staff PWA shutter tap on mobile Chrome/Safari (no Attendance redirect, instant preview, job submission succeeds).
5. Install `CWP-Staff-v1.7.apk` **over** v1.6 on 1–2 pilot Android phones; verify offline queue preservation and all 5 camera flows.
6. Only after pilot sign-off, set `STAFF_APK_FORCE_UPDATE=true` (if desired).
