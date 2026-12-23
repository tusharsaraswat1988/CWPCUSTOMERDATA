# CWP Physical Staff PWA Device UAT Checklist (Android & iOS)

**Document ID:** `CWP_STAFF_DEVICE_UAT_CHECKLIST`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:42 +05:30`  
**Target URL:** `/staff/react` (using isolated UAT staff account, never production crew accounts)

---

## 1. Pre-Flight Setup
- [ ] Connect Android Chrome (Android 12+) and iOS Safari (iOS 16+) to test/staging HTTPS origin.
- [ ] Verify isolated UAT staff account (`staff_code` + 4–6 digit PIN) is active and not device-locked.

## 2. Authentication & Device Lock
- [ ] Sign in with mobile/staff code + wrong PIN -> verify `401` error message.
- [ ] Sign in with valid PIN -> verify Today tab loads cleanly.
- [ ] Attempt second login from another device while first session is active -> verify `409` single-device lock message.
- [ ] Admin unlocks device from Security/Staff -> verify staff can sign in again.

## 3. Attendance & GPS Geofence
- [ ] Tap **Check In** -> grant location permission -> verify GPS coordinates & geofence status recorded in `staff_attendance_logs`.
- [ ] Reload browser -> verify checked-in state persists.
- [ ] Tap **Check Out** -> verify `checkout_at` & worked duration persisted.

## 4. Daily DCC & Special Jobs Execution
- [ ] View Today's DCC stops in route sequence order.
- [ ] Mark one DCC stop **Done** with camera photo capture (test both JPEG/PNG and iPhone HEIC upload).
- [ ] Mark one DCC stop **Car Not Available** (verify photo optional / reason recorded).
- [ ] Toggle Airplane Mode / Offline -> queue a completion -> restore network -> verify sync without duplicate execution.

## 5. Security & Privacy (`D-18`)
- [ ] Open **Profile** tab -> confirm **zero** salary, compensation rate, or payroll figures are visible.
- [ ] Tap **Sign Out** -> verify session cleared and redirected to Staff Login gate.
