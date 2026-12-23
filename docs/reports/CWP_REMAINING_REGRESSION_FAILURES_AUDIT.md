# CWP — Remaining Regression Failures Investigation & Resolution Audit

**Audit Date:** 24 December 2026  
**Branch:** `feat/finance-canonical-billing-remediation` (`88d398f`)  
**Mode:** Audit Only (No payroll edits, no RBAC weakening, no DB DDL/DML/migrations, no Finance canonical edits)

---

## 1. Consolidated Failure Ownership & Remediation Matrix

| Suite & Failing Case | Category | Exact Root Cause & Evidence | Finance Canonical Regression? | Recommended Fix (Owner Approval Needed Where Marked) |
|---|---|---|---|---|
| **1. `test_phase1c_migration_safety.js` (L266)**<br>`schemaPreflight reports repo-vs-migration gaps` | **Genuine Missing Migrations (Preserved Uncommitted Payroll)** | `repoReferencedTablesMissingInMigrations` returns `["fn_payroll_finalize_work_attributions", "fn_payroll_void_work_attributions", "payroll_work_attributions"]`. All 3 are referenced in the preserved uncommitted `db/repositories/workforcePayrollPgRepo.js` and have no migration in `migrations/000`–`088`. (`customer_code_seq`/`lead_code_seq` were already resolved cleanly via `CREATE SEQUENCE` parsing.) | **No** | Do **not** mask in `schemaPreflight.js`. Authorize and add the pending payroll migration (`089+`) when committing the preserved payroll changes. |
| **2. `test_b5_b2_security_and_tx_remediation.js` (L184)**<br>`Test 2: POST /api/v1/finance/payments/:id/allocate` | **Genuine RBAC / Permission Key Mismatch** | `routes/v1/financeRouter.js:940` enforces `orgScopeService.assertPermission(scope, 'finance.payment.allocate')`. However, `'finance.payment.allocate'` does not appear anywhere in `services/orgScopeService.js` (`D17_ROLE_PERMISSIONS.finance_admin` at L198–221 grants `finance.payment.record`, `verify`, `reverse`, `allocation.reverse`, not `finance.payment.allocate`), so `finance_admin` (`buAAdmin`) is rejected with `403`. Only `superadmin` bypasses `assertPermission`. | **No** (Pre-existing D-17 RBAC mismatch) | **Owner RBAC Decision Required:** Confirm whether `finance_admin` (and/or `business_unit_admin`) should be granted `'finance.payment.allocate'` in `D17_ROLE_PERMISSIONS`, or whether `financeRouter.js:940` should check `'finance.payment.record'`. |
| **3. `test_phase2_defect_remediations_qa.js` (L80–84)**<br>`P2-DEF-001: formatIstDate` | **Test Fixture / `eval` Defect** | `admin-react/src/lib/apiClient.js` refactored `formatIstDate` to call `formatIstDateKey(...)` (imported from `dateTime.js`). The test extracts `export function formatIstDate` via regex and executes `new Function(fnBody)()` without `formatIstDateKey` in scope, throwing `ReferenceError: formatIstDateKey is not defined`. | **No** | **Test-only fix:** Import/evaluate `formatIstDateKey` from `admin-react/src/lib/dateTime.js` (or test `dateTime.js` directly) instead of isolated `new Function` regex extraction. |
| **4a. `test_phase1_gap_remediation_qa.js` (L242)**<br>`P1-04 & P1-07: catalogue/entitlements/issue` | **Pre-Existing Route / Mock Fixture Mismatch** | `routes/v1/catalogueRouter.js:884` expects `mockDb` rows/handlers for `/entitlements/issue` after `/addons/av-1/publish` (`404 !== 200`). Unrelated to `billing_documents`. | **No** | Update `test_phase1_gap_remediation_qa.js` `mockDb` / route fixture to match current `catalogueRouter.js` contract. |
| **4b. `test_phase1_gap_remediation_qa.js` (L396)**<br>`P1-05: Payroll PG calculate/submit/approve/reverse` | **Preserved Uncommitted Payroll Change vs Test Actor** | Uncommitted `routes/v1/payrollRouter.js:420` (`assertRunScope`) throws `403 Business Unit scope is required` because the test's `admin` actor has empty `businessUnitIds`. | **No** | Update test actor fixture (`businessUnitIds`) when committing the preserved payroll changes. |
| **4c. `test_phase1_gap_remediation_qa.js` (L501)**<br>`P1-08 & P1-09: dccDailyJobsRepo` | **Stale String Assertion in Test** | Test asserts `dccDailyJobsRepoSrc.includes("WHEN $2::varchar IN ('auto_generated', 'missed') THEN NULL")`. `db/repositories/dccDailyJobsRepo.js:716-719` was refactored to the stricter `CASE WHEN $2::varchar = 'completed' THEN COALESCE(...) ELSE NULL END`, which clears `completed_at` for all non-completed statuses. | **No** | **Test-only fix:** Update assertion at `L501` to verify the actual `CASE WHEN $2::varchar = 'completed' ... ELSE NULL END` guard. |
| **4d. `test_phase1_gap_remediation_qa.js` (L617)**<br>`P1-07: issueBookingEntitlements` | **Stale Mock SQL Parameter Index in Test** | `catalogueEntitlementsPgRepo.js` `INSERT INTO public.entitlement_ledger` passes `'wash_credit'` at `params[1]`; the test's mock at `L589` reads `balance_after: params[1]` (`'wash_credit' !== 4`). | **No** | **Test-only fix:** Update `mockDb` parameter index mapping in `test_phase1_gap_remediation_qa.js:585-593`. |
| **5. `test_track_b1_pg_adapters.js` (L207)**<br>`Workstream F: recordSalarySettlement` | **Preserved Uncommitted Payroll Change vs Mock** | Preserved uncommitted `workforcePayrollPgRepo.js` `recordSalarySettlement` now queries `public.payroll_items` to verify active payroll items for the staff member; `makeMockDb` in `test_track_b1_pg_adapters.js:194-198` only stubs `payroll_runs`, `salary_settlements`, and `payroll_audit_events`, returning `[]` for `payroll_items`. | **No** | Update `makeMockDb` in `test_track_b1_pg_adapters.js` to stub `FROM public.payroll_items` when committing the preserved payroll changes. |

---

## 2. Key Conclusions

1. **Zero Finance Canonical Regressions:** None of the 5 remaining suite failures are caused by the Option B Finance Canonical Architecture Remediation (`public.billing_documents` / `lib/schemaPreflight.js`).
2. **Clear Separation of Causes:**
   - **1 Genuine Missing Migration Set:** Uncommitted `workforcePayrollPgRepo.js` (`payroll_work_attributions`, `fn_payroll_*`) flagged by `test_phase1c_migration_safety.js`.
   - **1 Genuine RBAC/Route Mismatch:** `finance.payment.allocate` in `financeRouter.js:940` vs `D17_ROLE_PERMISSIONS` in `orgScopeService.js`.
   - **2 Uncommitted Payroll Mock Mismatches:** `test_phase1_gap_remediation_qa.js` (`P1-05`) and `test_track_b1_pg_adapters.js` (`Workstream F`).
   - **4 Test-Only Stale Fixtures/Assertions:** `test_phase2_defect_remediations_qa.js` (`P2-DEF-001`), `test_phase1_gap_remediation_qa.js` (`P1-04`, `P1-08`, `P1-07`).

---

## 3. Group 1 Test-Only Cleanup Results (Executed After Owner Authorization)

| Suite | Exact Result | Details |
|---|---|---|
| `node tests/test_track_b1_pg_adapters.js` | **PASS (6/6)** | Fixed Workstream F `makeMockDb` (`payroll_items`, `payroll_runs.net_payable`, `financial_ledger_entries`, `sql.includes`). |
| `node --env-file=.env tests/test_finance_canonical_billing_remediation.js` | **PASS (6/6)** | Finance canonical DB-DEV integration suite green. |
| `node tests/test_phase1_gap_remediation_qa.js` | **7 PASS / 1 FAIL (`P1-05`)** | `P1-04`, `P1-08`, and `P1-07` now **PASS**. `P1-05` (`L397`) remains failing on preserved uncommitted `routes/v1/payrollRouter.js:420` (`assertRunScope` throws `403 Business Unit scope is required` because `mockDb`'s `FROM public.payroll_runs WHERE id = $1` omits `business_unit_id`, so `existingRun.businessUnitId` is `undefined`). |
| `node tests/test_phase2_defect_remediations_qa.js` | **3 PASS / 1 FAIL (`P2-DEF-004` at L199)** | `P2-DEF-001`, `P2-DEF-002`, and `P2-DEF-003` now **PASS**. `P2-DEF-004` (`L199`) hits the same D-17 RBAC mismatch as `test_b5_b2` (`finance_admin` is not granted `'finance.payment.allocate'`, returning `ROLE_PERMISSION_DENIED` instead of `CROSS_BU_DENIED`). |

### Protected Files Confirmation
`routes/v1/financeRouter.js`, `services/orgScopeService.js`, `routes/v1/payrollRouter.js`, `db/repositories/workforcePayrollPgRepo.js`, and `tests/test_p0_payroll_financial_integrity.js` were **not** modified.

**STOPPED — Awaiting owner approval.**
