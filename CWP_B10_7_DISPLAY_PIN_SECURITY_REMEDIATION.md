# CWP WS-B10.7 — `display_pin` Security Review & Remediation

**Date (`Asia/Kolkata`):** 2026-12-23  
**Scope:** `OPS-P1C-PIN` (`staff_auth.display_pin`) end-to-end trace, API/UI exposure check, authorization hardening, and regression coverage (zero DDL/DB mutations).

---

## 1. End-to-End Trace & Classification

- **Classification:** `staff_auth.display_pin` is a **legacy cleartext credential** (4–6 digit staff login PIN), NOT a non-sensitive display value.
- **Database & Backend Storage:**
  - `db/repositories/staffAuthRepo.js:30,36` (`setPin`) unconditionally writes `display_pin = NULL` on both `INSERT` and `ON CONFLICT DO UPDATE`, storing only `scrypt:`-hashed `pin_hash` + `salt`.
  - `services/authService.js:450-485` (`resetStaffPin`) hashes with `hashPinScrypt`, revokes all active staff sessions, logs `{ staffCode, pinReset: true }` (no PIN) to `audit_logs`, and returns `{ success: true, message }` (no PIN).
  - `db/repositories/notificationsRepo.js:16` includes `display_pin` and `pin_hash` in `SENSITIVE_KEY_PATTERN` redaction.
- **API Serialization & Frontend Usage:**
  - `admin-react/src/` and `staff-react/src/` contain **0** references to `display_pin`, `displayPin`, `pin_hash`, or `pinHash`.
  - Verified live in Chromium (`/admin/staff` and `/staff/profile`): `apiHasDisplayPin=false`, `hasPlaintextOrDisplayPin=false`, `Reset PIN` dialog only accepts new PIN input (`hasExistingPin=false`).

## 2. Authorization Gap Found & Remediated

- **Finding:** `routes/v1/workforceRouter.js:462-476` (`POST /api/v1/workforce/staff/:id/reset-pin`) checked `staff.pin.reset` permission, but unlike `/unlock` (`478-488`) and `/history` (`500-510`), it did not enforce Business Unit / City scope for non-superadmin actors.
- **Remediation:** Added `orgScopeService.assertBusinessUnitAccess` and `orgScopeService.assertCityAccess` checks to `/staff/:id/reset-pin` in `routes/v1/workforceRouter.js`.
- **Regression Suite Added:** `tests/test_b10_7_display_pin_security.js` verifies zero frontend `display_pin`/`pin_hash` references, `display_pin = NULL` in `staffAuthRepo.setPin`, `401` unauthenticated, `403` cleaner, `403` cross-BU admin, and zero PIN/hash serialization on `200` `reset-pin`.
- **Remaining Schema Hygiene (Pending Cutover):** Dropping the physical `staff_auth.display_pin` column (which retains `4` historical non-null rows on DB-DEV per `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`) remains deferred until cutover DDL authorization.
