# CWP — Final Architecture & Release Readiness Audit

**Audit Date:** 24 December 2026  
**Branch:** `feat/finance-canonical-billing-remediation` (`df86783`)  
**Base `main`:** `279bd3c` (`279bd3c2d63f6951d7f01139867468477d6c9bd6`)  
**Mode:** Strict Read-Only Audit (Zero code, migration, Git, DB, Railway, or Google Sheets mutations)

---

## 1. Executive Verdict

### **`CONDITIONALLY READY — SPECIFIC BLOCKERS`**

All implemented changes on `feat/finance-canonical-billing-remediation` (`e273d03` → `df86783`: Finance Canonical `billing_documents` migration, `schemaPreflight.js` fixes, D-17 `finance.payment.allocate`, Migration `090`, and P1 Payment Allocation Cross-BU IDOR remediation) are **architecturally sound and 100% green in targeted DB-DEV & unit suites**. However, the branch is **not** cleared for unconditional merge to `main` due to **three explicit release blockers** (uncommitted working-tree payroll/attendance dependencies, `089`/`090` sequencing under Railway auto-deploy, and pending production verification gates).

---

## 2. Git Diff & Branch Integrity

6 commits ahead of `main` (`279bd3c`):
- `e273d03` — `fix(finance): migrate legacy public.invoices callers to billing_documents and fix schemaPreflight`
- `88d398f` — `chore(finance): migrate remaining seed/test public.invoices refs, resolve B9.6 mock, and parse CREATE SEQUENCE`
- `211e7bb` — `test(qa): apply owner-approved Group 1 test-only fixture corrections`
- `941bcc9` — `feat(rbac,payroll): implement D-17 finance.payment.allocate and Migration 090 payroll_work_attributions`
- `c3959d5` — `docs(audit): add Migration 089 scope audit, 090 security review, and B5-B2 IDOR finding`
- `df86783` — `fix(security): enforce source and destination BU ownership on payment allocation`

**Branch Delta vs `main`:** `44 files changed, 2080 insertions(+), 150 deletions(-)`.

**Critical Working-Tree Finding (Uncommitted Files Preserved Untouched):**
The following modified/untracked files are **not committed** on `feat/finance-canonical-billing-remediation`, even though some regression tests ran against them:
- `migrations/089_attendance_rejected_status.sql` *(applied to DB-DEV)*
- `db/repositories/workforcePayrollPgRepo.js`, `routes/v1/payrollRouter.js`, `tests/test_p0_payroll_financial_integrity.js`
- `services/attendanceDayClassifier.js`, `services/staffAttendanceService.js`, `routes/v1/workforceRouter.js`, `db/repositories/workforcePgRepo.js`
- `admin-react/src/modules/*` & rebuilt `public/admin-react/*`
- `.env.example`, `scripts/issue_december_dcc_invoices.js`, `docs/reports/CWP_D17_FINANCE_RBAC_OWNER_DECISION.md`, `docs/reports/CWP_PAYROLL_MIGRATION_ARCHITECTURE_PLAN.md`

---

## 3. Domain-Wise Readiness

| Domain | Status | Evidence |
|---|---|---|
| **Finance Canonical Architecture (`billing_documents`)** | **READY (Dev/DB-DEV)** | Zero runtime SQL queries on `public.invoices` remain; `test_finance_canonical_billing_remediation.js` **PASS (6/6)** on DB-DEV. |
| **D-17 Finance RBAC & Cross-BU Payment Allocation** | **READY (Dev/DB-DEV)** | `finance.payment.allocate: 'bu'` granted exclusively to `finance_admin`; source payment & destination doc/booking/contract BU ownership verified (`test_p1_payment_allocation_idor.js` **8/8**, `test_b5_b2` **9/9**). |
| **Payroll Attribution Migration `090`** | **READY (DB-DEV)** | Applied cleanly (`efd256ae9718`), `SECURITY DEFINER`, fixed `search_path=pg_catalog, public`, partial unique index (`23505`), `test_d17_090` **5/5**, `test_p0_payroll` **7/7**. |
| **Migration `089` (`attendance_rejected_status`)** | **SEPARATE / UNCOMMITTED** | Applied on DB-DEV (`2e8ec3c44c0a`, `0` existing rows affected), **not** committed to branch, **not** required by `090`. |
| **DB-DEV Schema Readiness** | **READY** | `db.readinessCheck()`: `healthy: true, schemaReady: true, appliedMigrationCount: 60, expectedMigrationCount: 60, pendingMigrationCount: 0, checksumErrorCount: 0, missingTableCount: 0, missingColumnCount: 0`. |
| **Staff App Phase 2** | **LIVE ON `main` (`279bd3c`)** | Static/HTTP `200 OK` on `/staff`; authenticated/mutating prod workflows unverified; `test_b9_7_gap_closure.js` JPEG fixture committed on this branch (`e273d03`). |
| **Legacy `public.invoices` Dependencies** | **CLEAN** | Only 2 `actualSource` label strings (`commandCentreService.js:1259,1309`), 1 comment (`test_b6_acceptance_audit.js:237`), 1 mock fallback (`test_p1_payment_allocation_idor.js:60`), and 1 intentional view-existence test (`test_billing_v2_3_comprehensive.js:134`). |
| **Runtime DDL Hygiene** | **P2 OPEN** | Removed from `staffPushService.js`; still present in `services/adminPushService.js:27,41` (`CREATE TABLE IF NOT EXISTS`). |

---

## 4. Complete Risk Register & Remaining Blockers

| ID | Severity | Description | Blocker for `main` Merge? |
|---|---|---|---|
| **RB-01** | **P0 (Release)** | **Uncommitted Payroll & Attendance Dependencies:** `test_b9_6`, `test_track_b1`, `test_p0_payroll`, and DB-DEV `60/60` include uncommitted `089_attendance_rejected_status.sql`, `workforcePayrollPgRepo.js`, `payrollRouter.js`, and attendance files. Merging `df86783` alone leaves `089` out and creates code-vs-test divergence on `main`. | **YES** |
| **RB-02** | **P0 (Release)** | **Railway Auto-Deploy on `main`:** Pushing/merging to `main` automatically triggers production deployment (`source.branch: "main"`). No production migration (`089`/`090`) or release smoke window has been authorized yet. | **YES** |
| **RB-03** | **P1 (Prod Verification)** | Authenticated/mutating Staff App Phase 2 and Finance workflows have not been executed against production (`cwpdetailers.in`). | **YES (Post-Deploy Gate)** |
| **RB-04** | **P2 (Security Hygiene)** | `fn_payroll_finalize_work_attributions` & `fn_payroll_void_work_attributions` do not explicitly `REVOKE EXECUTE FROM PUBLIC`. | No (hardening follow-up) |
| **RB-05** | **P2 (Hygiene)** | `services/adminPushService.js:27,41` retains runtime `CREATE TABLE IF NOT EXISTS` DDL. | No |
| **RB-06** | **P2 (Pre-existing Tests)** | `test_phase1_gap_remediation_qa.js` (`P1-05` mock missing `business_unit_id`) and `test_phase2_defect_remediations_qa.js` (`P2-DEF-004` earlier sub-assertion) remain documented pre-existing test items. | No |

---

## 5. Exact Test & Migration Evidence

- **DB-DEV Recent Migrations (`meta.schema_migrations`):**
  - `087` (`0ff2b671c583...`), `088` (`f1a1003f4b7e...`), `089` (`2e8ec3c44c0a...`), `090` (`efd256ae9718...`).
- **Green Regression Suites (Most Recent Runs on `feat/finance-canonical-billing-remediation`):**
  - `test_p1_payment_allocation_idor.js`: **8/8 PASS**
  - `test_b5_b2_security_and_tx_remediation.js` (DB-DEV): **9/9 PASS**
  - `test_finance_canonical_billing_remediation.js` (DB-DEV): **6/6 PASS**
  - `test_p0_payroll_financial_integrity.js` (DB-DEV): **7/7 checks PASS**
  - `test_d17_rbac_and_payroll_attribution_migration.js` (DB-DEV): **5/5 PASS**
  - `test_phase1c_migration_safety.js`: **11/11 PASS**
  - `test_b9_6_workflow_assurance.js`: **3/3 PASS**
  - `test_track_b1_pg_adapters.js`: **6/6 PASS**

---

## 6. Recommended Release Sequence & Production Impact Assessment

1. **Decide Working-Tree Payroll & Attendance Scope (`RB-01`):** Owner must either commit `089` + payroll/attendance files in a dedicated reviewed PR before `main` merge, or re-run clean-checkout CI on `df86783` alone (without uncommitted files).
2. **Confirm Migration Sequencing & Rollback (`RB-02`):** Authorize production backup + unpooled migration execution (`089` if included, `090`), noting both are **forward-only** (do not `DROP` `payroll_work_attributions` after live runs).
3. **Production Deployment & Supervised Smoke Check (`RB-03`):** Authorize merge to `main` (which triggers Railway auto-deploy), confirm `https://cwpdetailers.in/health` returns `readiness: "ready"` (`missingColumns: 0`), and run owner-supervised Finance + Staff smoke checks.

**Explicit Production Impact Assessment:** Zero changes were made to Production DB (`ep-round-glitter`), Railway, `main` (`279bd3c`), or Google Sheets during this audit or branch implementation.

**STOPPED — Awaiting owner decision.**
