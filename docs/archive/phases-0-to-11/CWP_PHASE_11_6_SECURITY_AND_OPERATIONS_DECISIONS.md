# CWP Phase 11.6 Priority Decision Pack C — Staff Security & Operations

**Document ID:** `CWP_PHASE_11_6_SECURITY_AND_OPERATIONS_DECISIONS`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## Scope & Dependencies
- **UX-SEC-01 (Legacy Staff Bearer Retirement):** `public/js/staff-portal.js` still stores `cwp_staff_token` in `localStorage`/`sessionStorage`, and `securityPolicyService.js` retains transitional Bearer acceptance. Cannot be retired until staging cookie verification (`CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST.md`) passes.
- **OPS-P1C-PIN (`staff_auth.display_pin` Drop):** `staffAuthRepo.js` still writes `NULL` to `display_pin`. Requires staging test of 4 `scrypt:` staff logins + explicit owner DDL sign-off before dropping `display_pin`.
- **D-15 (Offline Staff Scope, Photo/HEIC & Live GPS Telemetry):** `staff-react/` supports offline DCC, Special Job completion/fail, and Attendance check-in/out; `/api/staff-ping-stream` live GPS telemetry remains in Vanilla `/staff` only. Owner must confirm whether live GPS ping telemetry must be ported to `staff-react/` or deprecated before retiring Vanilla `/staff`.
- **D-03 to D-07 (DCC & Solar Operational Rules):** Month-end clamping (`29/30/31`), `company_missed` carry-forward expiry, closure reschedule target, `customer_unavailable` forfeiture vs grace, and half-yearly Solar expiry require owner sign-off prior to `053`/`054` cutover.
