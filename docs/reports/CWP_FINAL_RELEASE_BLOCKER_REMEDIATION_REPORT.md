# CWP — Final Release Blocker Remediation Report

**Report Date:** 24 December 2026  
**Branch:** `feat/finance-canonical-billing-remediation` (base `main` at `279bd3c`)  
**Environment:** Isolated Feature Branch & DB-DEV only (`ep-weathered-frost-bi6gwflo`, `schemaReady: true`, `60/60`)

---

## 1. Final Verdict

### **`CONDITIONALLY GREEN — DOCUMENTED DEFERRED ITEMS`**

- **Zero code defects** remain in the committed Finance Canonical (`billing_documents`), D-17 Finance RBAC (`finance.payment.allocate`), Migration `090`, P1 Payment Allocation Cross-BU IDOR remediation, or runtime-DDL cleanup (`adminPushService.js`).
- **Clean-checkout verification (`df86783` in detached git worktree, zero uncommitted files):** **7 of 8 suites PASS 100%**, proving the committed branch itself has **zero hidden dependencies** on uncommitted files for Finance Canonical, D-17 RBAC, Payment Allocation IDOR, Migration `090`, Phase 1C, B9.6, and Track B1.
- **Why Conditionally Green (not unconditional Green):**
  1. `test_p0_payroll_financial_integrity.js` passes **7/7** against the current working tree (which includes the user's preserved uncommitted `db/repositories/workforcePayrollPgRepo.js`), **but fails 1 safeguard check** (`Historical compensation version closes prior open-ended rule`) on pure committed `df86783` without that uncommitted payroll file.
  2. `migrations/089_attendance_rejected_status.sql` is applied on DB-DEV (`2e8ec3c44c0a`) but remains uncommitted in the working tree; **if `df86783` merges to `main` alone**, `migrations/` would contain `088` → `090` (skipping `089`).
  3. **Production release gate (`RB-02` / `RB-03`):** Railway auto-deploys `main`; Production DB backup, unpooled migration (`089` if included + `090`), and owner-supervised smoke tests have not yet been authorized or executed.

---

## 2. Original Blockers & Resolution Status

| Blocker | Resolution Status | Evidence |
|---|---|---|
| **RB-01 (Working-Tree Dependencies)** | **ISOLATED & EMPIRICALLY VERIFIED** | Clean git worktree at `df86783` (later safely removed) ran all 8 suites without uncommitted files. **7/8 PASS**; only `test_p0_payroll_financial_integrity.js` requires the user's preserved uncommitted `workforcePayrollPgRepo.js`. |
| **RB-02 (Migration & Railway Sequencing)** | **DOCUMENTED** | Complete forward-only release sequence in Section 6 below. Production migrations and Railway config were **not** touched. |
| **RB-03 (Production Verification Plan)** | **DOCUMENTED** | Executable owner-supervised Production smoke-test checklist in Section 7 below. Zero authenticated/mutating Production tests run. |
| **RB-04 (`REVOKE EXECUTE FROM PUBLIC`)** | **DEFERRED (Forward Migration `091+`)** | Must not mutate already-applied `090` checksum (`efd256ae9718`); proposed SQL documented below. |
| **RB-05 (`adminPushService.js` Runtime DDL)** | **RESOLVED** | Replaced `CREATE TABLE IF NOT EXISTS` in [services/adminPushService.js](file:///d:/cwp%20customer%20data%20app/services/adminPushService.js#L23-L35) with read-only `to_regclass` check (`043_admin_push_subscriptions.sql`). Repo-wide scan confirms **zero** runtime DDL in `services/`, `routes/`, or `db/`. |
| **RB-06 (`P1-05` & `P2-DEF-004`)** | **DEFERRED (Pre-existing Tests)** | `P1-05` depends on preserved uncommitted `payrollRouter.js`; `P2-DEF-004` is a pre-existing RBAC sub-assertion in `test_phase2_defect_remediations_qa.js`. |

---

## 3. Clean-Checkout (`df86783`) Test Results (Zero Uncommitted Files)

| Suite | Pure Clean `df86783` | Working Tree (with preserved files) |
|---|---|---|
| `node tests/test_p1_payment_allocation_idor.js` | **PASS (8/8, EXIT:0)** | **PASS (8/8)** |
| `node tests/test_b5_b2_security_and_tx_remediation.js` | **PASS (9/9, EXIT:0)** | **PASS (9/9)** |
| `node tests/test_finance_canonical_billing_remediation.js` | **PASS (6/6, EXIT:0)** | **PASS (6/6)** |
| `node tests/test_d17_rbac_and_payroll_attribution_migration.js` | **PASS (5/5, EXIT:0)** | **PASS (5/5)** |
| `node tests/test_phase1c_migration_safety.js` | **PASS (11/11, EXIT:0)** | **PASS (11/11)** |
| `node tests/test_b9_6_workflow_assurance.js` | **PASS (3/3, EXIT:0)** | **PASS (3/3)** |
| `node tests/test_track_b1_pg_adapters.js` | **PASS (6/6, EXIT:0)** | **PASS (6/6)** |
| `node tests/test_p0_payroll_financial_integrity.js` | **FAIL (EXIT:1)** — `Historical compensation version closes prior open-ended rule` | **PASS (7/7 checks)** |

---

## 4. Migration Status (`089` vs `090`) & DB-DEV Readiness

- **`089_attendance_rejected_status.sql` (`2e8ec3c44c0a`):** Untracked in working tree; applied on DB-DEV (`0` existing rows affected). Independent of `090`.
- **`090_payroll_work_attributions.sql` (`efd256ae9718`):** Committed on branch; applied on DB-DEV. Required by `workforcePayrollPgRepo.js` (`FIN-03`).
- **DB-DEV `db.readinessCheck()`:** `healthy: true, schemaReady: true, appliedMigrationCount: 60, expectedMigrationCount: 60, pendingMigrationCount: 0, checksumErrorCount: 0, missingTableCount: 0, missingColumnCount: 0`.
- **Legacy `public.invoices`:** Zero runtime SQL queries remain.

---

## 5. Deferred Hardening (`RB-04` Forward Migration SQL)

When owner authorizes a future hardening migration (`091+`):
```sql
REVOKE EXECUTE ON FUNCTION public.fn_payroll_finalize_work_attributions(UUID) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.fn_payroll_void_work_attributions(UUID, TEXT) FROM PUBLIC;
```

---

## 6. Safe Production Migration & Deployment Sequence (Not Executed)

1. Owner decides whether to commit the preserved `089_attendance_rejected_status.sql` + attendance/payroll changes separately before merging `feat/finance-canonical-billing-remediation`.
2. Take verified Production Neon PostgreSQL snapshot/branch backup.
3. Run Production unpooled migration (`089` if included + `090`) **before** merging to `main` (both are additive & backward-compatible with `279bd3c`).
4. Merge reviewed branch into `main` (triggers Railway auto-deploy).
5. Verify `GET https://cwpdetailers.in/health` returns `readiness: "ready"`, `missingColumns: 0`, `checksumErrors: 0`.
6. Execute Section 7 supervised smoke checklist. On app failure, roll back Railway deployment to previous container image without dropping database tables (`089`/`090` are forward-only).

---

## 7. Owner-Supervised Production Smoke-Test Checklist

| Workflow | Role | Type | Expected Outcome |
|---|---|---|---|
| `GET /health` | Unauth | Read-only | `200`, `readiness: "ready"`, `missingColumns: 0` |
| `GET /staff` & `/api/v1/workforce/me/today` | Unauth / Cleaner | Read-only | Unauth `401`; Cleaner `200` with own profile only |
| Staff Attendance Check-In / Out | Test Cleaner | Mutating | Valid selfie/GPS succeeds; checkout without checkin `409` |
| Special-Job Enroll (`assigned -> enrolled`) | Test Cleaner | Mutating | Owning staff `200`; cross-staff `403` |
| Finance Invoice & Credit Note | Finance Admin | Mutating | Writes `billing_documents` with `document_number` / `parent_document_id` |
| Payment Allocation (Own BU vs Cross-BU) | Finance Admin | Mutating | Own BU `200`; cross-BU `403 CROSS_BU_DENIED`; BU Admin `403 ROLE_PERMISSION_DENIED` |
| Contracts List & Renewal Runs | Admin | Read-only | `200` from `public.billing_documents` (no `42703`) |
| Payroll Attribution Lock | Finance Admin | Read-only / Supervised | Duplicate work attribution raises `409 WORK_ALREADY_ATTRIBUTED` |

---

## 8. Explicit List of Actions NOT Performed

- **NO** Production DB connections, queries, DDL/DML, or migrations.
- **NO** Railway deployment, restart, rollback, or config/variable changes.
- **NO** merge or push to `main`.
- **NO** Google Sheets modifications.
- **NO** destructive rollback, `git reset`, `git stash`, or deletion of uncommitted user files.
