# CWP Phase 10.4 Legacy Parity Gap Register

**Document ID:** `CWP_PHASE_10_4_LEGACY_PARITY_GAP_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Baseline:** `docs/roadmap/CWP_LEGACY_PARITY_AND_RETIREMENT_READINESS.md`

---

## 1. Parity Status Summary

- **Admin V2 (`/admin/react` vs `/admin`):** 12 of 12 routes run natively in React with preserved `Classic Admin V2` (`vanillaTab`) coexistence links. No Vanilla modules deleted.
- **Staff PWA (`/staff/react` vs `/staff`):** Core workflows (PIN login, Today, DCC & Special Jobs, Attendance, Offline IndexedDB Queue, Profile) run natively in React with `HttpOnly` cookies + CSRF.

## 2. Remaining Parity Gaps & Retirement Blockers

| Gap ID | Area | Description | Classification / Blocker |
|---|---|---|---|
| **GAP-10.4-01** | Staff PWA Live GPS Telemetry | `/api/staff-ping-stream` + `recordStaffHeartbeat` remains in Vanilla `public/js/staff-portal.js` | **Owner Policy (`D-15`)** — Decide whether to port to `staff-react/` or deprecate |
| **GAP-10.4-02** | Staff Leave & Fuel UI | Leave requests (`/api/v1/workforce/leave-requests*`) and fuel claims (`D-10`) not wired to PG | **Blocked by `056` + `D-10`** |
| **GAP-10.4-03** | Vanilla `/staff` Bearer Token | `public/js/staff-portal.js` still stores `cwp_staff_token` in `localStorage`/`sessionStorage` | **Blocked by `UX-SEC-01` staging check** before retiring Vanilla `/staff` |
| **GAP-10.4-04** | Phases 3–7 `/api/v1/*` PG Cutover | `catalogue`, `bookings/slots`, `contracts`, `finance`, `workforce`, `payroll` v1 routers use in-memory stores | **Blocked by Migrations `050`–`056` (Neon Hold)** |
| **GAP-10.4-05** | Physical Device UAT | Android Chrome & iOS Safari standalone PWA, camera/HEIC, real Airplane-mode cold boot | **Blocked by Staging + Physical Devices (`CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST.md`)** |
