# CWP — Final Release Candidate Report

**Report Date:** 24 December 2026  
**Release Candidate Branch:** `fix/payroll-effective-date-safeguard` (`4ae4c92`, branched from `feat/finance-canonical-billing-remediation` at `6bdc5ab`)  
**Base `main`:** `279bd3c` (untouched)  
**Environment:** Isolated clean worktree & DB-DEV only (`ep-weathered-frost-bi6gwflo`, `schemaReady: true`, `60/60`)

---

## 1. Executive Outcome

### **`8 / 8 TARGET SUITES PASSED (EXIT:0) IN PURE CLEAN CHECKOUT (4ae4c92)`**

Every single suite passes from the committed release candidate with **zero uncommitted files present**. All pre-existing uncommitted user files in the main working tree remain completely preserved and untouched.

---

## 2. Exact Root Cause & Surgical Fix (`4ae4c92`)

- **Failing Assertion on `df86783` / `6bdc5ab`:**
  `tests/test_p0_payroll_financial_integrity.js` → `Safeguard: Historical compensation version closes prior open-ended rule`
- **Root Cause:**
  `saveCompensationConfig` in `db/repositories/workforcePayrollPgRepo.js` (`L240–255`) **already correctly closed** the prior open-ended rule in PostgreSQL (`UPDATE public.staff_compensation_configs SET effective_to = $5::date ... effective_from < $4::date`).
  The failure occurred solely because `pg` returns PostgreSQL `DATE` columns as JavaScript `Date` objects, and both:
  1. `db/repositories/workforcePayrollPgRepo.js` (`normalizeConfigRow`, lines 74–75)
  2. `tests/test_p0_payroll_financial_integrity.js` (lines 171–172)
  called `String(dateValue).slice(0, 10)`, which evaluates to `'Sat Oct 31'` (from `Date.prototype.toString()`) instead of `'2026-10-31'`.
- **Surgical Fix Committed on `fix/payroll-effective-date-safeguard` (`4ae4c92`, 2 files, `+4 / -4`):**
  - `db/repositories/workforcePayrollPgRepo.js:74–75`: Format `Date` values with `operationalCalendarService.formatIstDate(...)` instead of `String(...).slice(0, 10)`.
  - `tests/test_p0_payroll_financial_integrity.js:171–172`: Select `effective_to::text AS effective_to` and assert `assert.strictEqual(oldRow.effective_to, '2026-10-31')` (assertion strength preserved verbatim).

---

## 3. Clean-Checkout Verification Results (`4ae4c92` — Zero Uncommitted Files)

All 8 suites ran against DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`) from the isolated clean worktree at `4ae4c92`:

| # | Test Suite Command | Observed Result | Exit Code |
|---|---|---|---|
| 1 | `node tests/test_p1_payment_allocation_idor.js` | **8 passed, 0 failed** | `0` |
| 2 | `node tests/test_b5_b2_security_and_tx_remediation.js` | **9 passed, 0 failed** | `0` |
| 3 | `node tests/test_finance_canonical_billing_remediation.js` | **6 passed, 0 failed** | `0` |
| 4 | `node tests/test_p0_payroll_financial_integrity.js` | **7/7 checks passed** (incl. `Historical compensation version closes prior open-ended rule`) | `0` |
| 5 | `node tests/test_d17_rbac_and_payroll_attribution_migration.js` | **5 passed, 0 failed** | `0` |
| 6 | `node tests/test_phase1c_migration_safety.js` | **11 passed, 0 failed** | `0` |
| 7 | `node tests/test_b9_6_workflow_assurance.js` | **3/3 checks passed** | `0` |
| 8 | `node tests/test_track_b1_pg_adapters.js` | **6 passed, 0 failed** | `0` |

---

## 4. Migration 089 vs 090 Scope & Separate Commit Plan

| Migration / File Group | Relationship to Release Candidate (`4ae4c92`) | Status |
|---|---|---|
| **`migrations/090_payroll_work_attributions.sql`** (`efd256ae9718`) | Required for payroll work attribution (`FIN-03`) | **Committed** on `feat/finance-canonical-billing-remediation` & `fix/payroll-effective-date-safeguard`; applied on DB-DEV. |
| **`migrations/089_attendance_rejected_status.sql`** (`2e8ec3c44c0a`) | Independent `OD-ATT-01` attendance constraint widening (`'rejected'`) | **Untracked / Preserved** in working tree; applied on DB-DEV (`0` existing rows affected). **Recommended:** Commit separately in its own PR (`feat(attendance): OD-ATT-01 rejected verification status`) along with `services/attendanceDayClassifier.js`, `services/staffAttendanceService.js`, `db/repositories/workforcePgRepo.js`, and `routes/v1/workforceRouter.js`. |
| **Remaining Uncommitted Payroll / Admin Files** | `db/repositories/workforcePayrollPgRepo.js` (remaining hunks), `routes/v1/payrollRouter.js`, `admin-react/src/modules/*`, `public/admin-react/*`, `.env.example`, `scripts/issue_december_dcc_invoices.js` | **Preserved Untouched** in main working tree. Review and commit in separate scoped PRs; do not bundle into Finance Canonical. |

---

## 5. Remaining P2 Risks (Non-Blocking)

- **`RB-04` (P2):** Explicit `REVOKE EXECUTE ON FUNCTION ... FROM PUBLIC` for `fn_payroll_finalize_work_attributions` and `fn_payroll_void_work_attributions` should be shipped as a forward migration (`091+`) so applied `090` checksum (`efd256ae9718`) stays immutable.
- **`RB-06` (P2):** Pre-existing test items (`P1-05` in `test_phase1_gap_remediation_qa.js` and `P2-DEF-004` in `test_phase2_defect_remediations_qa.js`) remain tracked separately.

---

## 6. Ordered Production Release Sequence (Not Executed — Awaiting Owner Authorization)

1. Decide whether to commit `089_attendance_rejected_status.sql` + attendance files separately before merging `fix/payroll-effective-date-safeguard` (`4ae4c92`).
2. Take verified Production Neon PostgreSQL backup/snapshot.
3. Run Production unpooled migration (`089` if included + `090`) **before** merging to `main`.
4. Merge reviewed release candidate into `main` (triggers Railway auto-deploy).
5. Verify `GET https://cwpdetailers.in/health` returns `readiness: "ready"`, `missingColumns: 0`, `checksumErrors: 0`.
6. Execute the owner-supervised smoke-test checklist from [CWP_FINAL_RELEASE_BLOCKER_REMEDIATION_REPORT.md](file:///d:/cwp%20customer%20data%20app/docs/reports/CWP_FINAL_RELEASE_BLOCKER_REMEDIATION_REPORT.md).

---

## 7. Strict Restrictions Confirmed

- **Zero** Production DB access/migrations, **zero** Railway operations, **zero** `main` merge/push, **zero** Google Sheets modifications, **zero** destructive Git operations, and all existing uncommitted files in the main working tree preserved intact.

**STOPPED — Awaiting explicit owner authorization.**
