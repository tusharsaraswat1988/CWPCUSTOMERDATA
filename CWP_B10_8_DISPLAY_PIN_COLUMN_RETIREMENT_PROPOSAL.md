# CWP WS-B10.8 — `display_pin` Column Retirement Proposal (`OPS-P1C-PIN`)

**Date (`Asia/Kolkata`):** 2026-12-23  
**Status:** **PROPOSED — DO NOT EXECUTE WITHOUT EXPLICIT OWNER AUTHORIZATION**

---

## 1. Current Application & Schema References

- **Migrations:**
  - `migrations/000_baseline.sql:1854`: `"display_pin" character varying(32),`
  - `migrations/001_brd_schema.sql:173`: `display_pin VARCHAR(32) NULL,`
  - `migrations/033_upgrade_legacy_to_brd_v1.sql:300`: `ALTER TABLE public.staff_auth ADD COLUMN IF NOT EXISTS display_pin ...`
- **Runtime Code:**
  - `db/repositories/staffAuthRepo.js:30,36` (`setPin`): unconditionally sets `display_pin = NULL` on every insert/update.
  - `db/repositories/notificationsRepo.js:16`: lists `display_pin` in `SENSITIVE_KEY_PATTERN`.
  - `admin-react/src/` & `staff-react/src/`: **0** references (verified in `test_b10_7_display_pin_security.js`).
- **Existing Data State (per `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`):**
  - `4` historical rows on DB-DEV still retain non-null `display_pin` values from pre-Phase-1A seeding.

## 2. Is the Column Still Required?

- **No.** Authentication verifies exclusively against `scrypt:`-hashed `pin_hash` (`services/authService.js:269`), and Admin/Staff UIs never display plaintext PINs (`StaffPage.jsx` shows `Reset PIN` only).

## 3. Proposed Migration & Rollback Plan (Requires Owner Authorization)

1. **Pre-condition Check:** Verify every active `public.staff_auth` row has a valid `scrypt:` `pin_hash` before dropping `display_pin` (both DB-DEV and Production at cutover).
2. **Proposed New Forward Migration (e.g., `migrations/077_drop_staff_auth_display_pin.sql`):**
   ```sql
   BEGIN;
   ALTER TABLE public.staff_auth DROP COLUMN IF EXISTS display_pin;
   COMMIT;
   ```
   And update `db/repositories/staffAuthRepo.js` `setPin()` to omit `display_pin` from the `INSERT`/`UPDATE` column list in the same authorized change.
3. **Risks & Rollback:**
   - *Risk:* Any legacy external script reading `display_pin` would fail (`column does not exist`). Mitigated by confirming zero references in active code/tests.
   - *Rollback:* Re-add nullable `display_pin VARCHAR(32) NULL` via `ALTER TABLE public.staff_auth ADD COLUMN IF NOT EXISTS display_pin VARCHAR(32) NULL;` (deleted historical plaintext values cannot and should not be restored; staff use `Reset PIN`).
