# CWP Phase 11.2 Owner-Executable Device Test Checklist

**Document ID:** `CWP_PHASE_11_2_DEVICE_TEST_EXECUTION_CHECKLIST`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Target URL:** `https://<staging-host>/staff/react` (requires HTTPS staging + Neon staging branch)

---

## Instructions for Tester (Android Chrome & iOS Safari)

1. **Installability & Update:**
   - [ ] Open `https://<staging-host>/staff/react` in Android Chrome; tap **Install App** / **Add to Home Screen**; verify `CWP Staff` icon, dark splash (`#0E141B`), and standalone window.
   - [ ] Verify DevTools / `chrome://serviceworker-internals` shows `/staff/react/sw.js` scoped strictly to `/staff/react`.
2. **Auth, Cookies & Session Expiry:**
   - [ ] Sign in with registered 10-digit mobile + 4–6 digit PIN.
   - [ ] Force-close and reopen installed PWA -> verify session remains active (`cwp_stf_sess` `HttpOnly` cookie).
   - [ ] Deactivate test staff in Admin -> verify Staff PWA signs out cleanly with inactive notice.
3. **GPS & Camera Capture:**
   - [ ] Deny location permission once -> tap **Submit Check-In** -> verify `Location permission denied — punch recorded without GPS coordinates.` appears and punch still succeeds.
   - [ ] Grant location permission -> verify `GPS captured (±Xm)` appears.
   - [ ] Capture rear-camera photo on DCC stop & front-camera selfie on Attendance -> verify upload succeeds (< 5 MB, JPEG/PNG/WebP; on iOS check for HEIC errors).
4. **Offline Queue, App Restart & Reconnection Sync:**
   - [ ] Enable Airplane Mode -> background app -> foreground -> complete 1 DCC stop + 1 `Car Not Present` -> verify `Waiting for sync` in `ProfilePage`.
   - [ ] Force-kill PWA while offline -> relaunch offline -> verify shell loads and pending items remain in `ProfilePage`.
   - [ ] Disable Airplane Mode -> verify automatic batch sync (`syncCompletions`) and `Server confirmed` with zero duplicates.
5. **iOS Safari Specific:**
   - [ ] Verify bottom 4-tab navigation clears home indicator (`env(safe-area-inset-bottom)`), zero horizontal scroll, and `>= 48px` tap targets.
