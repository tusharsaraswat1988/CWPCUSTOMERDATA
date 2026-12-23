# CWP — B7-B Task 3B.1: Authentication Remediation Report

**Timestamp (IST):** 2026-12-22 11:02:00 IST  
**Scope:** Repository code fixes + DB-DEV test-account verification (No DB reset, no DDL/migrations, Production & `.env.prod*` untouched)

---

## 1. Files Modified / Added

| File | Change |
|---|---|
| `scripts/seed_dev_db.js` | Updated `hashTestPassword(pw)` (line 50) from 64-byte `scryptSync(pw, salt, 64)` to `crypto.scryptSync(pw.toString().trim(), salt, 32, { N: 16384, r: 8, p: 1 })` to match `services/authService.js` `verifyPasswordScrypt()`. |
| `routes/v1/workforceRouter.js` | Fixed `POST /staff/:staffId/reset-pin` (line 429) and `POST /staff/:staffId/unlock` (line 440) to invoke `authService.resetStaffPin({ staffId, newPin: body.newPin, adminUser: actorName })` and `authService.unlockStaff({ staffCodeOrId: staffId, adminUser: actorName })` using the expected options-object signatures. |
| `tests/test_b7_b_task3b1_auth_remediation.js` | Added unit & route-contract regression tests covering seeded password hash verification, authorized PIN reset, unauthorized finance-role rejection, invalid PIN, missing/invalid staff IDs, `staff_auth` persistence, `audit_logs` creation, and `unlockStaff`. |

---

## 2. Related Audit: `unlockStaff`

Inspection of `routes/v1/workforceRouter.js:440` vs `services/authService.js:490` confirmed the **same** positional-argument defect existed for `unlockStaff(staffId, actorName)` vs `unlockStaff({ staffCodeOrId, adminUser, clearSessions })`. Both endpoints were corrected and covered in `tests/test_b7_b_task3b1_auth_remediation.js`.

---

## 3. Security & Non-Bypass Confirmation

- Production authentication algorithm (`verifyPasswordScrypt`, 32-byte scrypt) was preserved untouched.
- D-17 RBAC (`staff.pin.reset`, `staff.manage`), CSRF protection, `staff_auth` lockout/audit logging, and Admin/Staff session isolation were preserved intact.
- No plaintext passwords, PINs, or session cookies are logged or included in reports.
