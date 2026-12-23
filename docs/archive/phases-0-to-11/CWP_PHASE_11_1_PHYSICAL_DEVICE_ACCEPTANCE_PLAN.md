# CWP Phase 11.1 Physical-Device Acceptance Plan (Staff PWA)

**Document ID:** `CWP_PHASE_11_1_PHYSICAL_DEVICE_ACCEPTANCE_PLAN`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Status:** **NOT YET EXECUTED** (Requires HTTPS staging environment + physical Android/iOS hardware; do not claim physical-device verification from headless Chromium runs).

---

## Physical-Device Test Matrix

| Scenario | Device / Surface | Preconditions | Steps & Expected Result | Status |
|---|---|---|---|---|
| **PD-01: Installability & SW Scope Isolation** | Android Chrome (Browser & Installed PWA) | HTTPS staging `/staff/react` | Install to Home Screen; verify `manifest.json` (`CWP Staff`), SW scope `/staff/react` does not intercept `/staff` or `/admin`. | **PENDING STAGING** |
| **PD-02: HttpOnly Cookie & App Restart** | Installed Android PWA & iOS Safari | Signed in with 4–6 digit PIN | Verify `cwp_stf_sess` + `cwp_stf_csrf` work over HTTPS; force-close & reopen PWA -> session persists; `localStorage`/`sessionStorage` have zero tokens/PINs. | **PENDING STAGING** |
| **PD-03: Poor Network (3G/Flaky) Upload** | Android Chrome / PWA | Throttled 3G network | Capture rear-camera JPEG (< 5 MB), submit DCC completion -> completes or gracefully falls back to IndexedDB queue without duplicate rows. | **PENDING STAGING** |
| **PD-04: Network Loss, Background/Foreground & Restoration** | Installed Android PWA | Loaded Today/Jobs online | Enable Airplane Mode -> background app -> foreground -> mark 1 DCC clean + 1 `carNotPresent` + 1 attendance punch -> verify `Waiting for sync` -> disable Airplane Mode -> auto-sync via `syncCompletions` with 0 duplicates. | **PENDING STAGING** |
| **PD-05: Browser/App Restart with Pending Offline Jobs** | Installed Android PWA | 2+ items in IndexedDB `syncQueue` | Force-kill PWA while offline -> relaunch offline -> verify shell loads from `sw.js` and pending items remain intact in `ProfilePage` -> restore network -> auto-sync succeeds. | **PENDING STAGING** |
| **PD-06: iOS Camera / HEIC & Safe-Area Ergonomics** | Physical iOS Safari / Home-Screen WebApp | HTTPS staging `/staff/react` | Capture live photo (verify JPEG/PNG/WebP vs HEIC conversion need), verify `env(safe-area-inset-bottom)` and `>= 48px` tap targets. | **PENDING STAGING** |
