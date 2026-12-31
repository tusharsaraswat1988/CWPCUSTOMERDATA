# CWP Staff App — P0 Incident Remediation Closure Report — 31 December 2026

> **Status:** Implementation complete across Batches 1, 2, and 3 (local workspace only). **NO** git commits, pushes, production DB modifications, Railway config changes, or APK fleet rollouts were executed. Awaiting owner review and approval.

---

## 1. Executive Summary

Following owner approval of `cwp_staff_app_p0_forensic_audit_20261231.md`, all three remediation batches have been implemented in the local workspace (`e:\CWP DATA APP`, HEAD `d6a18c0`), typechecked, built for both Staff PWA and Android Capacitor, compiled cleanly with Gradle (`prodRelease`), and verified with **32/32 passing automated unit & regression tests**.

- **Primary P0 blocker (`DEF-P0-01` — camera restart / capture wipe loop)** is **implemented and unit-verified**: `LiveCameraCaptureDialog.jsx` now extracts primitive identity from `evidenceContext`, separates camera/GPS/session lifecycles, guards against duplicate/stale async session requests, preserves captured photos across parent re-renders and language toggles, and exposes explicit EN/HI **Retry Session** & **Save Offline (Review)** controls (`DEF-P1-04`).
- **Primary P0 Android blocker (`DEF-P0-02` — session loss on APK restart)** is **implemented and Gradle-compiled**: added Android Keystore-backed `CwpSecureStorePlugin.java` (AES-256-GCM encrypted token storage; zero `localStorage` plaintext tokens; zero third-party cookie weakening), wired into `MainActivity.java` and `staffAuthContext.jsx`.
- **Signed APK `v1.6` (`versionCode 7`)** is **version-bumped, web-synced, and Java-compiled**, **but final release signing is BLOCKED in this shell** because `CWP_ANDROID_KEYSTORE_PATH` is not set in the current session environment.

---

## 2. Defect-by-Defect Remediation Status (All 12 Defects)

| ID | Severity | Status | Summary of Remediation |
|---|---|---|---|
| `DEF-P0-01` | P0 | **Implemented & verified (unit + build)** | Decoupled `LiveCameraCaptureDialog.jsx` camera/GPS/session lifecycles using primitive identity (`evTargetType:evTargetId:evType`), `cameraActiveForOpenRef`, `sessionActiveKeyRef`, and `sessionReqSeqRef` stale-response guard. Immune to inline `evidenceContext` literals, language changes, and parent re-renders. |
| `DEF-P0-02` | P0 | **Implemented & Gradle-compiled (awaiting signed APK + device test)** | Added `CwpSecureStorePlugin.java` (`AndroidKeyStore`, AES-256-GCM, allowlisted key `staff_session_token`). Restores token before `checkSession()`, persists on login, clears on logout/revocation. No `localStorage` token storage and no broad third-party cookie acceptance. |
| `DEF-P1-01` | P1 | **Preserved & documented** | Retained single-device security policy (`authService.js:305–320`) and Admin Unlock (`405516f`). Clear EN/HI `SESSION_CONFLICT` messaging preserved. Device handover UX remains a recommended follow-up after pilot verification. |
| `DEF-P1-02` | P1 | **Implemented & verified (unit)** | Raised default online `captureSessionTtlSeconds` from `120` → `600` (env-configurable). Added `isControlledOfflineSubmission(payload)` requiring `evidenceSource === 'offline_live_camera'`, `clientMutationId` (≥8 chars), and sane `clientCapturedAt` (≤24h old, ≤120s future). Applied to `dccExecutionService.js` & `specialJobsService.js` with `pendingReview: true` audit metadata. Tagged `evidenceSource` in `JobsPage.jsx`. **Never** bypasses validation unconditionally. |
| `DEF-P1-03` | P1 | **Implemented & verified (unit)** | Separated GPS freshness checks in `evidenceSecurityService.js`: evaluates `\|clientCapturedAt - gpsCapturedAt\| ≤ 45s` (immune to slow 3G/4G upload latency) while separately validating `clientCapturedAt` vs `serverNow` for future clock skew (`>120s` → `future_client_timestamp`) and offline delay (`>5 min` → `delayed_offline_sync`, `>24h` → `excessive_offline_delay`). Geofence distance (`100m`) and accuracy (`30m`/`150m`) unchanged. |
| `DEF-P1-04` | P1 | **Implemented & verified (unit + build)** | Added visible EN/HI error banner inside `LiveCameraCaptureDialog.jsx` preview distinguishing `network`, `auth`, and `security` failures, with working **Retry Session** button and **Save Offline (Review)** button on network errors. Fixed stale Hindi `photo.emptyHint` string that still mentioned gallery selection. |
| `DEF-P2-01` | P2 | **Implemented (pending signed APK artifact + env var)** | Bumped `android/app/build.gradle` to `versionCode 7` / `versionName "1.6"`. Updated `server.js` (`STAFF_APK_VERSION` env-driven, default `'1.6'`) and `routes/v1/workforceRouter.js` `/me/app-policy` default (`minVersionCode: 6`, `recommendedVersionCode: 7`, `latestVersionName: '1.6'`, env-configurable). |
| `DEF-P2-02` | P2 | **Implemented & verified (unit)** | Added `closeAllClients()` to `services/realtimeEventService.js` and invoked it in `server.js` `handleShutdown` on `SIGTERM`/`SIGINT` so open SSE streams close cleanly before the 10s shutdown timeout. |
| `DEF-P2-03` | P2 | **Implemented & verified (unit + build)** | Guarded `window.location.reload()` in `staff-react/src/lib/pwa.jsx` behind `userRequestedUpdateRef.current` so Service Worker updates never force-reload mid-camera, mid-form, or mid-upload. |
| `DEF-P2-04` | P2 | **Audited — retained stable WebView pipeline** | Per owner instruction, retained the verified live camera dialog pipeline for this emergency release rather than replacing it with an untested native CameraX swap. Native `CwpSecureCameraPlugin` integration remains a planned follow-up. |
| `DEF-P3-01` | P3 | **Investigated — deferred deep tuning** | Attendance check-in latency (`22.2s` for 67 KB in prod logs) is consistent with synchronous Cloudinary upload / cold network. Preserved image quality and evidence integrity; recommend adding backend stage timing logs in a follow-up patch. |
| `DEF-P3-02` | P3 | **Documented** | Misleading `"Unauthorized: Valid Admin session required"` log text originates from legacy shared middleware fallback (`securityPolicyService.js:626`) on unauthenticated probes. Authorization rules were **not** weakened. |

---

## 3. Changed Files

**Modified (16):**
- `android/app/build.gradle` (`versionCode 7`, `versionName "1.6"`)
- `android/app/src/main/java/in/cwpdetailers/staff/MainActivity.java` (register `CwpSecureStorePlugin`)
- `routes/v1/workforceRouter.js` (env-driven `/me/app-policy` defaults)
- `server.js` (SSE shutdown cleanup + env-driven `STAFF_APK_VERSION`)
- `services/dccExecutionService.js` (controlled offline pathway + `pendingReview` metadata)
- `services/evidenceSecurityService.js` (600s TTL, `isControlledOfflineSubmission`, `gpsCapturedAt` vs `clientCapturedAt` check, clock-skew guard)
- `services/realtimeEventService.js` (`closeAllClients()`)
- `services/specialJobsService.js` (controlled offline pathway on `start`/`complete`)
- `staff-react/src/components/LiveCameraCaptureDialog.jsx` (primitive identity, decoupled lifecycles, stale-response guard, Retry Session & Save Offline UI)
- `staff-react/src/lib/i18n.jsx` (removed stale Hindi gallery text in `photo.emptyHint`)
- `staff-react/src/lib/platform/index.js` (exposed `secureStore` native plugin accessor)
- `staff-react/src/lib/pwa.jsx` (removed forced mid-session SW reload)
- `staff-react/src/lib/staffAuthContext.jsx` (Keystore-backed native token restore/persist/clear)
- `staff-react/src/modules/JobsPage.jsx` (pass `evidenceSource` on `specialStart` & `specialComplete`)
- `public/staff-react/index.html` + hashed bundles (rebuilt)
- `public/staff-android/index.html` + hashed bundles (rebuilt & synced into Android assets)

**Added (2):**
- `android/app/src/main/java/in/cwpdetailers/staff/CwpSecureStorePlugin.java`
- `tests/test_p0_staff_incident_remediation.test.js`

**Preserved untouched:** untracked `cwp customer data app/`.

---

## 4. Verification Results (Executed vs Blocked)

| Verification | Command / Scope | Result | Evidence |
|---|---|---|---|
| **TypeScript Check** | `npm run typecheck:staff` | **PASS** | Exit 0, 0 errors |
| **Staff i18n + PWA Build** | `npm run build:staff` | **PASS** | Built in `1.92s` (`public/staff-react/`) |
| **Staff Android Build & Assets** | `npm run build:staff:android` | **PASS** | Built in `1.92s` (`public/staff-android/`) |
| **Capacitor Sync** | `npx cap sync android` | **PASS** | Synced in `0.284s` |
| **Android Release Java Compile** | `.\gradlew.bat :app:compileProdReleaseJavaWithJavac --no-daemon` | **PASS** | `BUILD SUCCESSFUL in 23s` (94 tasks) |
| **P0 Remediation & CORS Tests** | `node --test tests/test_p0_staff_incident_remediation.test.js tests/test_android_v12_cors.test.js` | **PASS** | **6 / 6 passed** |
| **Evidence & Security Suites** | `node --test tests/evidence-capture-security.test.js tests/test_staff_phase1_remediation.test.js tests/test_staff_device_security.test.js` | **PASS** | **26 / 26 passed** |
| **Signed Release APK v1.6** | `.\gradlew.bat :app:assembleProdRelease` | **BLOCKED** | `CWP_ANDROID_KEYSTORE_PATH` not configured in shell |
| **Physical Android Device Test** | Low-end + recent Android hardware | **BLOCKED** | No physical device attached in this environment |
| **DB-DEV / Production DB Writes** | N/A | **NOT RUN (no schema changes required)** | No new SQL migration required for these fixes |

---

## 5. Proposed Railway Configuration Changes (Owner Action Required)

When approving deployment, set/confirm these Railway env vars on `Cwpdetailers`:
- `EVIDENCE_SESSION_TTL_SECONDS=600`
- `EVIDENCE_GPS_CAPTURE_SKEW_SECONDS=45`
- `EVIDENCE_CLIENT_CLOCK_SKEW_SECONDS=120`
- `EVIDENCE_MAX_OFFLINE_DELAY_HOURS=24`
- `STAFF_APK_VERSION=1.6` (set **only after** signed `downloads/CWP-Staff-v1.6.apk` is committed and SHA-256 verified)
- `STAFF_APK_MIN_VERSION_CODE=6`
- `STAFF_APK_RECOMMENDED_VERSION_CODE=7`
- `STAFF_APK_FORCE_UPDATE=false` (flip to `true` only after pilot confirms `v1.6` stability)

---

## 6. Data Preservation & Rollback Strategy

- **Zero destructive actions:** No IndexedDB schemas, offline queues, or pending drafts were cleared or altered.
- **No DB migrations required:** All fixes are backward-compatible with existing Neon migrations `001`–`115`.
- **Safe rollback:** Reverting the code deploy immediately restores previous behavior without any database rollback risk. Existing `v1.5` APKs remain compatible with all backend endpoints during the transition.

---

## 7. Pilot Staff Acceptance Checklist (Before Fleet Rollout)

1. Sign release APK `v1.6` (`versionCode 7`) using the production keystore and verify SHA-256 matches the existing signing certificate.
2. Install `v1.6` **over** `v1.5` on 1–2 pilot staff phones (do **not** uninstall `v1.5` first — verify existing data/queue preserved).
3. Login → force-close app → reopen → confirm session restores without PIN prompt (`DEF-P0-02`).
4. Complete 1 DCC job, 1 Car Wash start+complete (before+after photos), and 1 Solar visit on normal & slow network — confirm camera stays open without restarting (`DEF-P0-01`) and jobs appear in Admin (`DEF-P1-03`).
5. Capture 1 offline photo → reconnect → confirm clean sync with `pending_review` flag (`DEF-P1-02`).
6. Confirm zero `server_shutdown_timeout` errors on the next Railway deploy (`DEF-P2-02`).

---

## 8. Final GO / NO-GO Recommendation

- **PWA (`https://cwpdetailers.in/staff`) + Backend Deploy:** **GO (for controlled deployment after owner commit/push)** — all P0/P1 camera, GPS, offline, SSE, and SW fixes are implemented, built, and verified with **32/32 passing tests**.
- **Android APK `v1.6` Fleet Rollout:** **HOLD (Pending Keystore Signing + 1–2 Pilot Device Sign-Off)** — Java compilation passes, but signed artifact & physical-device acceptance are still required before unrestricted rollout.

**STOPPING HERE. Awaiting explicit owner approval for git commit/push, Railway deployment, and APK `v1.6` signing.**
