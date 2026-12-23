# CWP — Migration 089 Scope Verification Audit

**Audit Date:** 24 December 2026  
**File:** [migrations/089_attendance_rejected_status.sql](file:///d:/cwp%20customer%20data%20app/migrations/089_attendance_rejected_status.sql) (`68` lines, checksum `2e8ec3c44c0a`)  
**Status:** Applied to DB-DEV (`ep-weathered-frost-bi6gwflo`); untouched/not reversed per owner directive.

---

## 1. Exact SQL Operations in Migration 089
Inside `BEGIN; ... COMMIT;` (`DO $$ ... END $$;`):
1. Queries `pg_constraint` for `public.staff_attendance_logs` constraint `staff_attendance_logs_verification_status_check` (`contype = 'c'`).
2. If absent or not matching `CHECK (verification_status = ANY (ARRAY['pending', 'verified', 'rejected', 'overridden']))`:
   - `ALTER TABLE public.staff_attendance_logs DROP CONSTRAINT IF EXISTS staff_attendance_logs_verification_status_check;`
   - `ALTER TABLE public.staff_attendance_logs ADD CONSTRAINT staff_attendance_logs_verification_status_check CHECK (verification_status::text = ANY (ARRAY['pending'::character varying::text, 'verified'::character varying::text, 'rejected'::character varying::text, 'overridden'::character varying::text]));`
3. Runs post-install validation confirming `convalidated = TRUE` and exact normalized constraint text.

## 2. Purpose, Dependencies & Why Runner Applied It
- **Purpose & Dependencies:** Supports pre-existing uncommitted attendance work (`OD-ATT-01`) in `services/attendanceDayClassifier.js:189-215` and `services/staffAttendanceService.js`, where supervisor-rejected attendance is treated as non-payable (`dayStatus: 'rejected'`) unless overridden by Admin.
- **Why `migrate.js` Applied It:** `089_attendance_rejected_status.sql` already existed untracked in `migrations/` in the working tree before Migration `090` was authored. `migrations/migrate.js` discovers and executes **all** unapplied `.sql` files in `migrations/` in numeric version order (`089` before `090`).
- **Required by Migration 090?** **No.** Migration `090_payroll_work_attributions.sql` has zero dependency on `089`.

## 3. DB-DEV Objects Changed & Existing Data Impact
- **Changed DB-DEV Object:** `pg_constraint` `staff_attendance_logs_verification_status_check` on `public.staff_attendance_logs` (additive `CHECK` widening adding `'rejected'`).
- **Impact on Existing Data:** Verified on DB-DEV (`ep-weathered-frost-bi6gwflo`): `SELECT COUNT(*) FROM public.staff_attendance_logs WHERE verification_status = 'rejected'` = `0`. Zero existing attendance rows were modified, invalidated, or deleted, and the effect is consistent with the separate `OD-ATT-01` attendance work.
