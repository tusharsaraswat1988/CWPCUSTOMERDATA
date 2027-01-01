# CWP DCC Renewal Lifecycle — Forensic Audit, Architecture Remediation & UI/UX Improvement Report

**Date (`Asia/Kolkata`):** 1 January 2027  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA`  
**Target Branch:** `main`  
**Environments Verified:**  
- **Development (`DB-DEV`, `.env`):** `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` (`neondb`) — **all reads/writes/tests executed here only**  
- **Production (`ep-still-block-bifdmum1`):** **OFFLINE / NO-TOUCH** (zero writes, migrations, or repairs executed against production)

---

## 1. Executive Summary

A full end-to-end forensic audit, architecture remediation, billing/entitlement alignment, and Admin UI/UX redesign were executed for the CWP DCC (Daily Car Cleaning) Contract & Renewal Lifecycle (`/admin/contracts?tab=lifecycle`).

- **Reported customer (`CUST-048`, Pawan Agarwal)** is **not** corrupted in its active service: Cycle #1 (`CNT-DCC-MIG-043`, 5 Dec 2026 – 4 Jan 2027) remains active and daily cleaning continued normally. Cycle #2 (`CNT-DCC-MIG-043-C2`, 5 Jan – 4 Feb 2027) was legitimately pre-generated in `renewal_pending` by Stage A advance billing (`T - 5 days`, 30 Dec 2026).
- **However, the audit uncovered 9 real systemic defects** affecting all DCC customers, including:
  1. **Critical scheduler defect:** `expireStoppedContracts()` expired `active` contracts even when `auto_renew = TRUE` and a `renewal_pending` child existed, permanently stranding **11 of 12** `renewal_pending` contracts in DB-DEV (`parent = expired`, `child = renewal_pending`, permanently un-activatable by `activateRenewalChild()`).
  2. **Hardcoded credit issuance (`26`):** `dccRenewalService.js` and `ContractsPage.jsx` hardcoded `26` instead of resolving authoritative `package_items.quantity` / snapshot values.
  3. **Lost Stage B failures:** `activateDueRenewalContracts()` caught activation exceptions only into an in-memory array and discarded them without writing to `contract_renewal_runs` or `contract_events`.
  4. **Financial reporting inconsistency (`advance_receipt`):** Non-GST Business Units emit `doc_type = 'advance_receipt'` (`settlement_status = 'not_applicable'` enforced by migration `079`) with `outstanding_balance > 0` and a debit `contract_charge` ledger entry — while Customer 360 and BI MCP reported `₹0` outstanding invoices.
  5. **Broken lifecycle UI model:** `listContracts()` returned disconnected cycle rows sorted by `created_at DESC`, placing upcoming `renewal_pending` Cycle #2 above active Cycle #1 and displaying `"No account"` next to `"Credits (26)"`.
  6. **Hidden secondary entitlements:** `LIMIT 1` lateral joins and `.find()` in the Renewal History drawer hid `wash_credit` accounts (or hid `dcc_daily` behind a newer `wash_credit`).
  7. **Missing icons:** `more_vert` and `timeline` were absent from `admin-react/src/components/ui/AppIcon.jsx`, falling back to a generic circle dot.
  8. **Locale-dependent scheduler timing:** `msUntilISTTime()` in `dccSchedulerService.js` relied on `toLocaleString()` parsing instead of pure UTC+05:30 arithmetic.
  9. **Missing IST validity window guard on job generation:** `dccDailyJobsRepo.generateForDate()` checked `remaining_qty > 0` without checking `valid_from` / `valid_to` bounds.

All backend, reporting, and Admin UI remediations were implemented without unnecessary schema migrations, rebuilt cleanly via `npm run build:admin`, verified with automated DB-DEV tests (`12/12` passing in `tests/test_dcc_lifecycle_remediation.js`), and visually verified in headless Chromium across desktop, detail drawer, and mobile viewports with zero console or page errors.

---

## 2. Verified Root Causes (Finding Matrix)

| ID | Severity | Root Cause | Affected Files / Functions | DB Entities | Impact | Reproduction | Remediation | Regression Test |
|---|---|---|---|---|---|---|---|---|
| **F-01** | **CRITICAL** | `expireStoppedContracts()` does not exclude `auto_renew = TRUE` parents that have a `renewal_pending` child; `activateRenewalChild()` rejects `parent.status === 'expired'`. | `services/dccRenewalService.js` (`expireStoppedContracts`, `activateRenewalChild`) | `contracts` | Any transient Stage B failure or out-of-order run permanently strands the series (`expired` parent + un-activatable `renewal_pending` child). Verified on **11/12** pending renewals in DB-DEV. | Run `expireStoppedContracts` on `asOfIst = child.start_date` while child is still `renewal_pending`. | Exclude parents with `auto_renew = TRUE` + `renewal_pending` child from expiry; allow catch-up recovery when `parent.status === 'expired' && auto_renew = TRUE && renewed_to_contract_id IS NULL`. | `test_dcc_lifecycle_remediation.js` #7, #10 |
| **F-02** | **CRITICAL** | Hardcoded `26` cleaning credits in Stage A snapshot, Stage B account/ledger inserts, event text, and Lifecycle UI. | `services/dccRenewalService.js` (`runStageAForContract`, `activateRenewalChild`), `admin-react/src/modules/ContractsPage.jsx` | `contracts`, `entitlement_accounts`, `entitlement_ledger` | Packages with non-26 quantities (e.g., 31, 28, alternate-day) receive wrong credits on renewal. | Create DCC package with `package_items.quantity = 28` and run Stage A/B. | Added `resolveDccEntitlementQty()` (priority: `package_items` for `dcc` → `child.commercial_snapshot.entitlementQuantity` → `parent.commercial_snapshot.entitlementQuantity` → fallback `26`). | `test_dcc_lifecycle_remediation.js` #5, #9 |
| **F-03** | **HIGH** | Stage B failures caught in memory and discarded; Stage A persisted only `PACKAGE_RETIRED_REQUIRES_ADMIN` and `TAX_POLICY_INCOMPLETE`. | `services/dccRenewalService.js` (`activateDueRenewalContracts`, `runStageAForContract`, `recordStageBFailure`) | `contract_renewal_runs`, `contract_events` | Failed activations disappear after restart; no retry or ops exception visibility. | Trigger Stage B error during `activateDueRenewalContracts`. | Added durable `recordStageBFailure()`, persisted all non-validation Stage A errors, and routed `retryFailedRenewalRun()` directly to Stage B when `child_contract_id` is already `renewal_pending`. | Code & flow verified; `test_dcc_lifecycle_remediation.js` |
| **F-04** | **HIGH** | Non-GST BUs emit `advance_receipt` (`settlement_status = 'not_applicable'`) with `outstanding_balance > 0`, excluded from Customer 360 and BI AR totals; `biReportingService.js` also omitted `bill_of_supply` & `debit_note`. | `services/dccRenewalService.js`, `migrations/079_billing_v2_3_schema.sql`, `services/biReportingService.js`, `routes/v1/financeRouter.js` | `billing_documents`, `financial_ledger_entries` | Lifecycle shows ₹1,600 open while Customer 360 & BI show ₹0 outstanding (16 issued `advance_receipt` rows totaling ₹17,450.00 in DB-DEV). | Generate Stage A renewal on a BU without `tax_enabled` GST policy, then compare `/dues`, `/summary`, and BI `customer_360`. | Preserved `advance_receipt` semantics (no fake payments / no unapproved accounting change). Harmonized `receivableDocTypes` across BI & Finance; added explicit `advanceRenewalPendingTotal`, `advanceRenewalUpcomingTotal`, `advanceRenewalDueTodayTotal`, `advanceRenewalOverdueTotal`, and `financialClassificationNote`. | `test_dcc_lifecycle_remediation.js` #3, #6 |
| **F-05** | **HIGH** | Lifecycle table renders flat contract rows sorted by `created_at DESC` instead of Customer+Vehicle+Series rows; displays `"No account"` for future `renewal_pending` cycles. | `db/repositories/contractsPgRepo.js`, `admin-react/src/modules/ContractsPage.jsx`, `admin-react/src/components/DccLifecycleTab.jsx` | `contracts` | Operators see upcoming Cycle #2 above active Cycle #1, appearing abnormal/broken. | View `/admin/contracts?tab=lifecycle` when Stage A has generated Cycle #2. | Added `services/dccLifecycleDomainService.js`, `contractsPgRepo.listDccLifecycleSeries()`, `GET /api/v1/contracts/admin/dcc-lifecycle`, and redesigned `DccLifecycleTab.jsx`. | `test_dcc_lifecycle_remediation.js` #5, #11, #12; Chromium E2E |
| **F-06** | **MEDIUM** | `listContracts` lateral join (`ORDER BY cycle_number DESC, created_at DESC LIMIT 1`) and Renewal History drawer `.find()` hide secondary accounts (`wash_credit` vs `dcc_daily`). | `db/repositories/contractsPgRepo.js`, `admin-react/src/modules/ContractsPage.jsx` | `entitlement_accounts` | Customers with both DCC and foam-wash credits lose visibility of one account. | Attach both `dcc_daily` and `wash_credit` to a cycle. | Prioritized `dcc_daily` in `listContracts`, added `wash_entitlement_*` lateral join, and rendered all accounts/documents per cycle in Series Drawer and History Drawer. | `test_dcc_lifecycle_remediation.js` #5 |
| **F-07** | **MEDIUM** | `activateRenewalChild()` expired all `entitlement_accounts` on parent regardless of validity window or kind, and did not carry over parent staff reassignments made after Stage A. | `services/dccRenewalService.js` (`activateRenewalChild`) | `entitlement_accounts`, `contracts` | Long-lived `wash_credit` could be prematurely expired; post-Stage-A staff reassignments could be reverted on activation. | Reassign parent staff after Stage A; attach `wash_credit` valid past cycle end; activate Stage B. | Expire only `dcc_daily` or accounts with `valid_to <= parent.end_date`; carry forward `COALESCE(parent.assigned_staff_id, child.assigned_staff_id)`. Added parent advisory lock in `activateRenewalChild()`. | `test_dcc_lifecycle_remediation.js` #9 |
| **F-08** | **MEDIUM** | `msUntilISTTime()` parsed `new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })`; `generateForDate()` omitted IST `valid_from` / `valid_to` bounds on `entitlement_accounts`. | `services/dccSchedulerService.js`, `db/repositories/dccDailyJobsRepo.js` | `dcc_daily_jobs`, `entitlement_accounts` | Potential locale-dependent timer drift and job generation against expired/future entitlement windows. | Call `msUntilISTTime()` across UTC midnight boundaries. | Pure UTC+05:30 arithmetic in `msUntilISTTime()`; added `valid_from` / `valid_to` IST window checks in `generateForDate()`. | `test_dcc_lifecycle_remediation.js` #2 |
| **F-09** | **LOW** | `more_vert` and `timeline` missing in `AppIcon.jsx`; wide columns overflowed Actions off-screen at 1440px. | `admin-react/src/components/ui/AppIcon.jsx`, `admin-react/src/components/DccLifecycleTab.jsx` | None (UI) | Overflow button rendered generic circle icon; `Actions` clipped horizontally at 1440px. | Open `/admin/contracts?tab=lifecycle` at 1440×900. | Added `MoreVertical` (`more_vert`) and `timeline` icons; tightened column widths/labels and made `Actions` column `sticky right-0`. | Chromium screenshot verification |

---

## 3. Pawan Agarwal (`CUST-048`) Case Analysis

Based on the read-only production evidence provided in the brief (zero production queries or writes executed):

- **Current Cycle — Cycle #1 (`CNT-DCC-MIG-043`):** 5 Dec 2026 – 4 Jan 2027, `active`, ₹1,600 fully paid, 31 legacy DCC credits (17 consumed, 14 remaining), 2 wash credits (1 consumed, 1 remaining).
- **Upcoming Cycle — Cycle #2 (`CNT-DCC-MIG-043-C2`):** 5 Jan 2027 – 4 Feb 2027, `renewal_pending`, auto-renew enabled, advance doc `ADV-DCC-2-740E590C` (`advance_receipt`, issued 30 Dec 2026, due 5 Jan 2027, ₹1,600 open, `settlement_status = 'not_applicable'`).
- **Why Cycle #2 appeared on 1 Jan 2027:** Stage A advance renewal generation intentionally runs at `end_date - renewal_advance_days` (`2027-01-04 - 5 = 2026-12-30`).
- **Why it looked broken:**
  1. The old table sorted flat contract rows by `created_at DESC`, pushing Cycle #2 above Cycle #1.
  2. Cycle #2 has no entitlement account yet (by design, accounts are created on Stage B activation on 5 Jan 2027), which the old UI rendered as `"No account"`.
  3. Customer 360 reported ₹0 outstanding invoices because `advance_receipt` is excluded from posted AR invoices (`tax_invoice`, `standard_service_bill`, `bill_of_supply`, `debit_note`).
- **Expected transition:**
  - **1–4 Jan 2027 (IST):** Cycle #1 remains `Active`, daily cleaning continues uninterrupted, Cycle #2 shows `Renewal scheduled` (`Starts in 4 days` on 1 Jan 2027).
  - **5 Jan 2027 (00:00+ IST / 05:00 IST scheduled run):** Stage B atomically closes Cycle #1 (`renewed`), lapses unused Cycle #1 `dcc_daily` credits (preserving any `wash_credit` valid beyond 4 Jan 2027), activates Cycle #2 (`active`), issues Cycle #2 entitlements from package configuration, and preserves staff continuity (`Gaurav Kumar Gupta`). Unpaid advance documents do **not** block activation under existing CWP policy.

---

## 4. Expected vs. Actual Lifecycle Behavior

| Aspect | Before Remediation | After Remediation |
|---|---|---|
| Primary row identity | Individual contract cycle row (`created_at DESC`) | Customer + Vehicle + Contract Series (`currentCycle` + `upcomingCycle`) |
| Future `renewal_pending` entitlements | Rendered as gray `"No account"` | Rendered as `"Activates [date]"` (`Renewal scheduled`), never an error |
| Active contract missing account | Indistinguishable from pending cycle | Explicitly flagged `"Entitlement error"` (`isEntitlementError: true`) |
| `expireStoppedContracts` with `auto_renew = TRUE` + pending child | Expired parent, permanently stranding child | Never expires parent while pending child exists |
| Catch-up after downtime / premature expiry | Permanently skipped (`PARENT_NOT_RENEWABLE`) | Safe catch-up recovery when `parent.status === 'expired' && auto_renew === TRUE && !renewed_to_contract_id` |
| Entitlement credit quantity | Hardcoded `26` | Dynamic resolution from `package_items` / snapshot (fallback `26`) |
| Post-Stage-A staff reassignment | Child kept stale Stage A staff ID | Child inherits live `COALESCE(parent.assigned_staff_id, child.assigned_staff_id)` |
| Stage B failure visibility | Caught in memory and lost | Durably recorded in `contract_renewal_runs` + `contract_events` |
| Advance doc vs AR invoice totals | Silently omitted from BI / Customer 360 | Strictly separated: `totalOutstandingInvoices` (AR) vs `advanceRenewalPendingTotal` (advance renewal docs) |

---

## 5. System-Wide DB-DEV Audit Results

Read-only queries executed strictly on DB-DEV (`ep-weathered-frost-bi6gwflo`):

| Integrity Check | Count | Assessment |
|---|---:|---|
| `overlapping_active_dcc_same_asset` | 0 | Clean |
| `orphaned_renewal_pending_no_parent` | 0 | Clean |
| `renewal_pending_with_cancelled_parent` (includes `expired` parents!) | **11** | All 11 have `parent_status = 'expired'` + `parent_auto_renew = true` — **direct proof of defect F-01** (`TST-DCC-A28-C3`, `TST-DCC-A29-C2`, and 9 `B5D_*` rows) |
| `overdue_renewal_pending_past_start` | **2** | `TST-DCC-A28-C3` (`2026-12-28`), `TST-DCC-A29-C2` (`2026-12-29`) — stranded by F-01 |
| `active_dcc_without_entitlement_account` | 0 | Clean |
| `active_dcc_past_end_date` | 0 | Clean |
| `duplicate_entitlement_accounts_per_contract_kind` | 0 | Clean |
| `renewal_pending_with_entitlement_account` | 0 | Clean |
| `active_dcc_missing_staff` | **1** | `B5D_1797922030740_0712-V4-C1` (test fixture created without staff) |
| `dcc_parent_child_date_overlap` | 0 | Clean |
| `dcc_parent_child_date_gap` | 0 | Clean |
| `advance_receipt_with_outstanding_gt_0` | **16** | ₹17,450.00 across 16 issued `advance_receipt` docs (`settlement_status = 'not_applicable'`) — **direct proof of F-04** |
| `expired_dcc_jobs_after_end_date` | 0 | Clean |
| `dcc_jobs_linked_to_renewal_pending` | 0 | Clean |
| `duplicate_non_cancelled_invoices_per_contract_cycle` | 0 | Clean |

---

## 6. Before-and-After Lifecycle Architecture

```mermaid
flowchart LR
  subgraph Before["Before (Disconnected Flat Cycles)"]
    B1["contracts (ORDER BY created_at DESC)"] --> B2["Flat Table Row: Cycle #2 'No account'"]
    B3["expireStoppedContracts()"] -->|"Ignores pending child"| B4["Parent 'expired' -> Strands Cycle #2"]
  end
  subgraph After["After (Series Read Model + Recoverable State Machine)"]
    A1["contracts + entitlements + billing_docs + renewal_runs"] --> A2["dccLifecycleDomainService.buildSeriesGroups()"]
    A2 --> A3["1 Row per Series: Current Active + Upcoming Scheduled"]
    A4["Stage B: activateRenewalChild()"] -->|"Advisory lock + catch-up"| A5["Dynamic credits + Staff continuity + Durable failures"]
    A6["expireStoppedContracts()"] -->|"Skips auto_renew + pending child"| A7["Zero stranded renewals"]
  end
```

---

## 7. Billing Reconciliation Findings

- **Why `advance_receipt` has `settlement_status = 'not_applicable'`:** Migration `079_billing_v2_3_schema.sql` (line 348) and its `BEFORE INSERT` trigger (`fn_billing_documents_defaults`) explicitly classify `advance_receipt` as a non-receivable document (`not_applicable`).
- **Why Customer 360 & BI showed ₹0 outstanding:** `biReportingService.js` previously summed only `tax_invoice` and `standard_service_bill` (also omitting `bill_of_supply` and `debit_note`). `financeRouter.js` summed `standard_service_bill`, `tax_invoice`, `bill_of_supply`, and `debit_note`, also excluding `advance_receipt`.
- **Remediation applied (no historical mutation, no fake receipts/allocations):**
  - `totalOutstandingInvoices` / `canonicalOutstandingTotal` / `invoiceOutstandingTotal` remain strictly posted AR invoices (`tax_invoice`, `standard_service_bill`, `bill_of_supply`, `debit_note`).
  - Added explicit `advanceRenewalPendingTotal`, `advanceRenewalPendingCount`, and IST-bucketed `upcoming` / `due_today` / `overdue` amounts in `biReportingService.js`, `routes/v1/financeRouter.js` (`/customers/:id/dues` and `/customer/:id/summary`), and `services/dccLifecycleDomainService.js`.
  - Unpaid renewal activation policy was **preserved** (unpaid invoices never block Stage B activation).

---

## 8. Legacy Entitlement Migration Findings

- Existing `dcc_daily` entitlement accounts in DB-DEV all use `purchased_qty = 26`; legacy migrated contracts (like Pawan Agarwal's 31 DCC + 2 wash) preserve their historical purchased/consumed quantities verbatim.
- No historical entitlement rows, consumed credits, or ledger entries were modified, converted, or overwritten.
- New cycles resolve entitlement quantity dynamically via `resolveDccEntitlementQty()` (`package_items` for `dcc` → child snapshot → parent snapshot → fallback `26`).
- Long-lived `wash_credit` accounts whose `valid_to` exceeds `parent.end_date` are now preserved across DCC monthly rollovers.

---

## 9. Files Modified / Added

| File | Action | Purpose |
|---|---|---|
| `services/dccLifecycleDomainService.js` | Added | Shared pure domain model: IST date diff, billing bucket classifier, series grouper, display status derivation, summary metrics |
| `services/dccRenewalService.js` | Modified | `resolveDccEntitlementQty`, `recordStageBFailure`, Stage A error persistence, advisory lock & catch-up recovery in `activateRenewalChild`, wash-credit preservation, live staff continuity, `expireStoppedContracts` pending-child guard, Stage B retry routing |
| `services/dccSchedulerService.js` | Modified | Pure UTC+05:30 `msUntilISTTime` (exported), `renewalsActivationFailedCount` reporting |
| `db/repositories/dccDailyJobsRepo.js` | Modified | IST `valid_from`/`valid_to` window checks on `entitlement_accounts` join in `generateForDate` |
| `db/repositories/contractsPgRepo.js` | Modified | Enriched `listContracts` (`dcc_daily` priority, `wash_entitlement_*`, staff name, vehicle make/model, invoice doc metadata) + added `listDccLifecycleSeries` |
| `routes/v1/contractsRouter.js` | Modified | Added `GET /api/v1/contracts/admin/dcc-lifecycle` with D-17 RBAC/BU/City scoping; enriched `GET /admin/renewals/runs` |
| `services/biReportingService.js` | Modified | Harmonized `receivableDocTypes` + surfaced `advanceRenewalPendingTotal` / IST buckets / `financialClassificationNote` |
| `routes/v1/financeRouter.js` | Modified | Added `advanceRenewalPendingTotal` & `advanceRenewalPendingCount` to `/customer/:id/summary` and `/customers/:id/dues` |
| `admin-react/src/components/DccLifecycleTab.jsx` | Added | Compact, responsive, series-grouped DCC Lifecycle table, clickable summary chips, filter bar, sticky Actions menu, Scheduler Tools menu, Series Detail Drawer, Renewal Exceptions queue |
| `admin-react/src/modules/ContractsPage.jsx` | Modified | Wired `DccLifecycleTab`, differentiated Stop Auto-Renew vs Cancel Contract dialogs, rendered all entitlement accounts & documents in Renewal History drawer, preserved `matchesDccLifecycleSearch` export |
| `admin-react/src/modules/CustomerDetailPanel.jsx` | Modified | Separated `Upcoming scheduled renewals` (`renewal_pending`) from `Active service contracts` in Customer 360 |
| `admin-react/src/components/ui/AppIcon.jsx` | Modified | Added `MoreVertical` (`more_vert`) and `timeline` icon mappings |
| `tests/test_dcc_lifecycle_remediation.js` | Added | 12-check automated unit + DB-DEV integration + concurrency + RBAC regression suite |
| `public/admin-react/*` | Rebuilt | Production Admin bundle rebuilt cleanly via `npm run build:admin` |

---

## 10. Database Migrations

**None required.** Existing columns, triggers, and unique indexes (`uq_contracts_parent_active`, `uq_contracts_active_dcc_asset`, `uq_invoices_contract_cycle_active`, `uq_contract_renewal_runs_parent_cycle`, `uq_entitlement_account_contract_cycle`) safely support all remediations.

---

## 11. UI/UX Improvements

- **Series-grouped primary table:** `Customer & Vehicle | Current Cycle | Entitlements | Upcoming Renewal | Billing | Auto-Renew | Actions` — one row per legitimate contract series.
- **User-friendly labels** without altering DB enums: `Active`, `Renewal scheduled`, `Activation pending`, `Renewal failed`, `Ending [date]`, `Expired`, `Cancelled`, `Entitlement error`, `Activates [date]`.
- **Compact operational summary chips** (clickable filters): `Active`, `Upcoming`, `Due Today`, `Failures`, `Ending`, `Entitlement Err`.
- **Hidden historical noise by default** via `Historical (N)` toggle.
- **Scheduler Tools dropdown** houses read-only `Preview Legacy Cutover` and idempotent `Run Renewal Cycle Now` instead of cluttering the primary header.
- **Sticky `Actions` column** with primary `Details` button and compact `⋮` overflow menu (`Cycle history`, `Audit events`, `Retry renewal`, `Stop auto-renew`, `Resume auto-renew`, `Cancel contract`).
- **Clear destructive action copy** distinguishing end-of-cycle `Stop Auto-Renew` from immediate `Cancel Contract`.

---

## 12. Visual Verification Evidence

Captured in headless Chromium against the rebuilt `public/admin-react/` bundle (artifact directory):
- Desktop (`1440×900`): `dcc_lifecycle_desktop_after.png` — zero horizontal overflow, sharp icons, compact single-row Pawan-like series with Cycle #1 (`17/31 used · 14 left`, `Wash: 1/2 · 1 left`, `₹1,600 paid`) and Cycle #2 (`Renewal scheduled`, `Starts in 4 days · Credits 05 Jan`, `₹1,600 adv · 05 Jan`).
- Series Detail Drawer (`1440×900`): `dcc_lifecycle_drawer_after.png` — both cycles, both entitlement accounts, both billing documents with document type & classification, and renewal run metadata.
- Mobile (`390×844`): `dcc_lifecycle_mobile_after.png` — clean responsive layout with horizontal scroll wrapper for dense table columns.
- **Zero console/page errors.**

---

## 13. Automated Test Evidence

| Suite | Command | Result |
|---|---|---|
| DCC Lifecycle Remediation (DB-DEV) | `node tests/test_dcc_lifecycle_remediation.js` | **PASS — 12/12 checks** |
| DCC Lifecycle Search | `node tests/test_dcc_lifecycle_search.js` | **PASS — 6/6 checks** |
| DCC Cancellation Unit | `node tests/dcc-cancellation-transaction.test.js` | **PASS — 1/1 unit passed** (7 PG-env skipped) |
| AI BI Gateway | `node tests/test_ai_bi_gateway.js` | **PASS — 7/7 checks** |
| Admin Vite Build | `npm run build:admin` | **PASS — built in 5.22s** |
| Chromium UI Verification | Playwright script against `public/admin-react/` | **PASS — 0 errors, 3 screenshots inspected** |
| B5-D Renewal Suite (DB-DEV) | `node tests/test_b5_d_dcc_renewal.js` | **Partial (pre-existing test drift):** Checks `1, 2, 3, 4, 5, 6, 7, 8, 12, 15` **passed**; check `10` failed due to pre-existing `IDEMPOTENCY_KEY_REQUIRED` enforcement on `POST /payments/:id/allocate` (`routes/v1/financeRouter.js:1699`) that predates this task. |

---

## 14. Concurrency & Idempotency Verification

- `runStageAForContract()` holds `pg_try_advisory_xact_lock(hashtext('dcc_renewal'), hashtext(parentId))` + `FOR UPDATE` + unique indexes (`uq_contracts_parent_active`, `uq_invoices_contract_cycle_active`, `uq_contract_renewal_runs_parent_cycle`). Verified with `Promise.all × 5` → 1 child contract, 1 invoice.
- `activateRenewalChild()` now holds the same parent advisory lock + ordered `FOR UPDATE` locks + `ON CONFLICT (idempotency_key) DO NOTHING` on `entitlement_ledger`. Verified with `Promise.all × 5` → 1 activation, 1 entitlement account.

---

## 15. DB-DEV Environment Verification

Every DB script and test asserted hostname contains `ep-weathered-frost-bi6gwflo` before connecting. All test fixtures created by `test_dcc_lifecycle_remediation.js` were cleaned up in `finally`. Production (`ep-still-block-bifdmum1`) was never contacted or modified.

---

## 16. Production Data Repair Dry-Run Status

- **No production data repair was executed** (strictly offline / no-touch).
- Once owner authorizes production inspection, the following read-only checks should be run first before deciding on any repair:
  1. Count `renewal_pending` contracts whose parent is `expired` with `auto_renew = TRUE` (stranded by F-01 prior to this fix).
  2. Count open `advance_receipt` documents with `outstanding_balance > 0` for non-GST Business Units.
  3. Confirm whether Pawan Agarwal's Cycle #2 (`CNT-DCC-MIG-043-C2`) automatically activates on 5 Jan 2027 after deploying this fix.

---

## 17. Remaining Owner Decisions

1. **Non-GST Renewal Document Type (D-12 alignment):** Keep `advance_receipt` for non-GST DCC advance renewals (reported separately from AR invoices, as implemented here), or switch **future** Stage A non-GST renewals to `standard_service_bill` (so they appear directly in posted AR invoices)?
2. **Legacy 31-day vs package-credit policy:** Confirm authoritative `package_items.quantity` values for every active DCC package so renewed cycles issue the exact business-approved credit count.
3. **Unpaid renewal activation policy:** Current behavior keeps unpaid renewals activating without blocking service. Any mandatory prepayment or grace/suspension cutoff requires explicit owner sign-off.
4. **Price-increase messaging provider (D-14):** Price increases still record `notification_status = 'failed_provider_unconfigured'` until a messaging provider is authorized.
5. **Pre-existing test update:** Update `tests/test_b5_d_dcc_renewal.js` line 380 to pass an `Idempotency-Key` header for `POST /payments/:id/allocate`.

---

## 18. Known Limitations & Unresolved Issues

- Live authenticated server E2E against a running `server.js` instance was not run in this session (Admin UI was verified in Chromium with the built bundle and mocked `/api/v1/*` payloads; backend APIs were verified directly against real DB-DEV).
- Staff PWA (`staff-react/`) was not modified and therefore not rebuilt; staff job visibility is governed by `dccDailyJobsRepo.js` (updated and verified).
- Dark mode & compact/comfortable density toggles were not separately screenshotted in Chromium, though all classes use existing Tailwind tokens and UI kit primitives.
- Existing `test_b5_d_dcc_renewal.js` stops at step 10 because of the pre-existing `IDEMPOTENCY_KEY_REQUIRED` check on `POST /payments/:id/allocate`.

---

## 19. Git Commit & Release Status

Per `AGENTS.md`, `git commit`, `git push`, `git tag`, `git stash`, `git reset`, and `git checkout --` are **owner-reserved**. No commit or push was performed. All changes remain preserved cleanly in the working tree awaiting owner review and release authorization.

---

## 20. Rollback & Recovery Strategy

- Because **zero database schema migrations** were applied and **zero historical records** were mutated, rollback is a clean code-only revert of the modified files + `npm run build:admin` (or redeploying the previous container image).
- `activateRenewalChild()` catch-up recovery and `expireStoppedContracts()` pending-child guard are strictly backward-compatible with all existing rows and indexes.


---

# Supplementary Hardening & Final Release Closure (Pass 2)

**Date (`Asia/Kolkata`):** 1 January 2027  
**Environment:** DB-DEV (`ep-weathered-frost-bi6gwflo`) exclusively. Production (`ep-still-block-bifdmum1`) remained **OFFLINE / NO-TOUCH**.

## K.1 Remaining Defects Discovered & Fixed in Pass 2

| ID | Severity | Defect Found | Root Cause | Resolution |
|---|---|---|---|---|
| **H-01** | **HIGH** | Stage B read live `package_items.quantity` before `child.commercial_snapshot.entitlementQuantity`, allowing mid-window package edits to alter already-billed renewal terms. | Pass 1 `resolveDccEntitlementQty()` did not differentiate `stage: 'prepare'` vs `stage: 'activate'`. | Added stage-aware precedence (`activate` prefers immutable `child.commercial_snapshot.entitlementQuantity` first; `prepare` prefers `package_items` and records `entitlementQuantitySource`). Added strict `validateEntitlementQty()` failing closed with `INVALID_ENTITLEMENT_QUANTITY` (1..366 integer only; zero silent fallback on malformed data). |
| **H-02** | **HIGH** | Explicit staff unassignment (`parent.assigned_staff_id = NULL`) after Stage A was silently reverted to the stale child staff ID during Stage B, and inactive/deleted staff could be assigned to newly activated cycles. | Pass 1 used `parent?.assigned_staff_id || child.assigned_staff_id` with `COALESCE` and no `staff.is_active` check. | Authoritatively propagate `parent.assigned_staff_id` (including `NULL`) without `COALESCE`; verify `public.staff.is_active = TRUE AND deleted_at IS NULL`, setting `NULL` + auditing `staffAssignmentWarning = 'ASSIGNED_STAFF_INACTIVE' | 'ASSIGNED_STAFF_MISSING'` otherwise. |
| **H-03** | **HIGH** | `stopAutoRenewal()` returned `cancelledInvoice.status === undefined` on `public.billing_documents` (`document_status` column name mismatch), caught by full execution of `tests/test_b5_d_dcc_renewal.js`. | `UPDATE public.billing_documents ... RETURNING *` was returned raw without normalizing `status` / `invoice_number`. | Normalized `cancelledInvoice` to include `status: document_status` and `invoice_number: document_number`. |
| **H-04** | **MEDIUM** | `SummaryChip` in `DccLifecycleTab.jsx` used `/60` opacity variants not targeted by `admin-react/src/styles/tokens.css` (`html[data-resolved-theme="dark"]` selectors), causing washed-out pastel chips in dark mode. | CWP Admin dark mode targets `bg-blue-50`, `bg-amber-50`, `bg-rose-50`, `bg-emerald-50` rather than Tailwind `.dark` class or `/60`. | Switched `SummaryChip` to native `bg-*-50` / `hover:bg-*-100` classes; re-verified crisp native dark-mode contrast in `auth_live_desktop_dark.png`. |
| **H-05** | **LOW** | `latestFailedRun` in `dccLifecycleDomainService.js` could highlight a historical failed run alongside a newer healthy scheduled renewal. | `seriesRuns.find(r => r.status === 'failed' ...)` matched superseded failures instead of checking `latestRun.status === 'failed'`. | Restricted `latestFailedRun` to `latestRun.status === 'failed'` for `cycle_number >= currentCycle.cycle_number`. |

## K.2 Complete Regression Test Matrix (Pass 2)

| Suite | Command | Result | Notes |
|---|---|---|---|
| **B5-D DCC Renewal Engine (DB-DEV)** | `node tests/test_b5_d_dcc_renewal.js` | **PASS — 15/15 groups** | Added required `Idempotency-Key` header in test (production security untouched); caught and fixed `H-03`. |
| **DCC Hardening Closure (DB-DEV)** | `node tests/test_dcc_hardening_closure.js` | **PASS — 8/8 checks** | Covers immutable Stage A snapshot, malformed qty fail-closed, durable Stage B failure + retry, explicit staff unassignment (`NULL`), inactive staff guard, concurrent Stage B vs cancel, expired parent 0 daily jobs, and advance payment allocation with zero double-counting. |
| **DCC Lifecycle Remediation (DB-DEV)** | `node tests/test_dcc_lifecycle_remediation.js` | **PASS — 12/12 checks** | Re-verified green after Pass 2 hardening. |
| **DCC Cancellation Settlement (DB-DEV)** | `node tests/test_dcc_cancellation_settlement_dev.js` | **PASS — 14/14 checks** | Verified Shubham/Bharti/custom/paid-credit-pool/upcoming-renewal/bundled-wash/multi-vehicle/idempotency/staff-roster/standalone-legacy cases on real DB-DEV. |
| **B5-C DCC Entitlements & Concurrency (DB-DEV)** | `node tests/test_b5_c_dcc_entitlements.js` | **14 PASS / 2 pre-existing test drifts** | **All 5 real PG concurrency tests (C1–C5) passed.** Pre-existing drifts: test #7 hardcodes `valid_to = '2026-12-31'` (expired on `2027-01-01`); test #11 omits `Idempotency-Key` on `/payments/:id/allocate`. (Checksum delta occurred because `test_b5_d` & `test_dcc_hardening_closure` ran concurrently against DB-DEV.) |
| **DCC Cancellation PGLite Suite** | `node tests/dcc-cancellation-transaction.test.js` | **1 PASS / 7 SKIP** | The 7 skipped tests strictly require optional `DCC_PGLITE_MODULE` (`@electric-sql/pglite`), which is **not installed** in this repo. Real PostgreSQL cancellation settlement parity was verified via `test_dcc_cancellation_settlement_dev.js` and `test_dcc_hardening_closure.js` (#6). |
| **DCC Stop Notices / GPS Classification / Search / BI** | `dcc-stop-notices.test.js`, `dcc-gps-report-classification.test.js`, `test_dcc_lifecycle_search.js`, `test_ai_bi_gateway.js` | **PASS** (1/1 unit + 2 DB-env skips in stop notices; 6/6 GPS; 6/6 search; 7/7 BI) | Verified green. |
| **Staff PWA Typecheck** | `npm run typecheck:staff` | **1 pre-existing error** | `staff-react/src/modules/JobsPage.jsx(1073,64)` TS2322 `key` prop in JSDoc typing (file untouched by this task). |
| **Admin Build** | `npm run build:admin` | **PASS (3.49s)** | Rebuilt cleanly after all Pass 2 UI edits. |

## K.3 Authenticated End-to-End Verification (`server.js` + Real DB-DEV + Chromium)

Ran actual `server.js` on port `5987` against DB-DEV (`ep-weathered-frost-bi6gwflo`, `DCC_SCHEDULER_ENABLED=false`, `DISABLE_BACKGROUND_MUTATIONS=true`) with real Playwright Chromium:
- Unauthenticated `GET /api/v1/contracts/admin/dcc-lifecycle` → **`401 Unauthorized`**.
- Real login via `POST /api/v1/auth/admin/login` (HttpOnly cookie + CSRF token) → **`200 OK`**.
- Authenticated live API assertions:
  - `GET /api/v1/contracts/admin/dcc-lifecycle?includeHistorical=false` → **`200 OK`**
  - `GET /api/v1/contracts/admin/dcc-lifecycle?includeHistorical=true` → **`200 OK`**
  - `GET /api/v1/contracts/admin/renewals/runs` → **`200 OK`**
  - `POST /api/v1/contracts/admin/dcc-cutover` (`{ dryRun: true }`) → **`200 OK`**, `executed: false`
  - `POST /api/v1/contracts/admin/dcc-cutover` (`{ dryRun: false }`) → **`403 Forbidden`**
- Real Chromium interactive verification:
  - Live series rendering, `Historical` toggle, `Scheduler Tools` → `Preview Legacy Cutover` read-only modal, Light/Dark mode toggle, Density toggles (`Cmp` / `Std` / `Cmf`), and keyboard `Tab` focus all verified.
  - **Responsive sweep — zero page-level horizontal overflow across all 6 viewports:** `320×640`, `390×844`, `768×1024`, `1024×768`, `1280×800`, `1440×900` (`scrollWidth === innerWidth` on all 6).
  - Real authenticated screenshots inspected: `auth_live_desktop_light.png`, `auth_live_desktop_dark.png`, `auth_live_historical.png`, `auth_live_cutover_dryrun.png`.
  - Console output contained only the two intentional security test responses (`401` pre-login, `403` blocked cutover execute).

## K.4 Non-GST Renewal Billing Recommendation (`advance_receipt` vs `standard_service_bill`)

**Current behavior preserved** (zero unapproved accounting change; zero historical mutation; unpaid renewal never blocks cleaning).

| Criterion | Keep `advance_receipt` (current) | Switch future non-GST renewals to `standard_service_bill` (Recommended upon Owner approval) |
|---|---|---|
| **Accounts Receivable (AR)** | Excluded (`settlement_status = 'not_applicable'`), causing AR vs Lifecycle confusion unless reported separately | Included cleanly in posted AR with real `unpaid` / `partially_paid` / `paid` / `overdue` settlement states |
| **Ledger Debit Entry** | Currently posts `contract_charge` debit on an `advance_receipt` document (semantic mismatch) | Matches standard accrual/billing debit semantics (`contract_charge` against receivable bill) |
| **Upcoming vs Overdue** | Must be computed separately from `due_date` (implemented in Pass 1) | Natively supported by `billing_documents` derived status and ageing buckets |
| **Advance Collection & Receipt** | Conflates unpaid demand notice with a receipt document | Cleanly separates **Demand (`standard_service_bill`)** from **Collection (`payment_receipt`)** |
| **Cancellation / Credit Note** | Auto-voids unused unallocated `advance_receipt` (existing `financeDisposition` rule) | Requires updating `financeDisposition` only if unallocated future bills should also auto-cancel |
| **Tax / GST Impact (D-12)** | Non-GST (`tax_enabled = false`) | Non-GST (`tax_enabled = false`); zero GST tax liability difference until BU enables GST |

**Recommendation:** With owner sign-off, keep historical `advance_receipt` rows immutable and switch **future** non-GST Stage A renewals to `standard_service_bill` so Billing, AR, Customer 360, BI MCP, and Contracts share one exact accounting model.

## K.5 D-14 Communications Integration Audit

Audited `services/communications/` (existing Fast2SMS DLT + WhatsApp BSP + `communicationEngineService` + `consentPolicy` + `dltVariableMapper`):
- **DB-DEV readiness:** `package.expiring` and `invoice.issued` message types exist, but **no `dcc.renewal_price_increase` message type or approved DLT/WhatsApp template exists**. Only `otp.login` (`sms`, `fast2sms`, template `219740`) has a provider template ID.
- **Environment flags:** `SMS_LIVE_ENABLED`, `FAST2SMS_API_KEY`, `WHATSAPP_LIVE_ENABLED`, and `WHATSAPP_PROVIDER` are unset in dev.
- **Action taken:** Kept existing `notification_status = 'failed_provider_unconfigured'` fail-closed tracking — zero fabricated template IDs, zero separate messaging stack, zero customer messages sent.

## K.6 Production Reconciliation Pack

Created strictly read-only (`SELECT`-only) SQL pack at [dcc_renewal_prod_reconciliation_readonly.sql](file:///d:/cwp%20customer%20data%20app/scripts/sql/dcc_renewal_prod_reconciliation_readonly.sql) covering all 9 checks (stranded/overdue renewals, missing entitlement accounts, active past `end_date`, duplicate contracts, duplicate accounts/invoices, staff continuity & inactive staff, daily job leakage, open `advance_receipt` IST buckets, and failed renewal runs). **Not executed against production** (requires separate owner authorization).

## K.7 Release Readiness Status

- **Code & Architecture:** Hardened, built cleanly (`npm run build:admin`), verified live against `server.js` + DB-DEV + Chromium across 6 viewports and both light/dark themes.
- **Honest Release Gate:** Not yet fully green for automatic sign-off solely because:
  1. Owner decisions remain open (`advance_receipt` vs `standard_service_bill` for future non-GST renewals, D-12 GST matrix, D-14 messaging templates/credentials, unpaid renewal policy).
  2. Pre-existing test drifts outside our scope remain (`test_b5_c_dcc_entitlements.js` #7 hardcoded date & #11 missing `Idempotency-Key`; optional `@electric-sql/pglite` absent for `dcc-cancellation-transaction.test.js`; `staff-react/src/modules/JobsPage.jsx:1073` JSDoc `key` prop in `typecheck:staff`).
  3. Git commit/push to `main` is owner-reserved per `AGENTS.md`.
- **Unrelated concurrent changes:** Fully preserved untouched.


---

# Final Release Execution Closure (Pass 3)

**Date (`Asia/Kolkata`):** 1 January 2027  
**Environment:** DB-DEV (`ep-weathered-frost-bi6gwflo`) exclusively. Production (`ep-still-block-bifdmum1`) remained **OFFLINE / NO-TOUCH**.

## L.1 Critical Defect Caught & Fixed in Pass 3

| ID | Severity | Defect | Root Cause | Resolution |
|---|---|---|---|---|
| **R-01** | **CRITICAL** | Missed Stage A across a month boundary permanently expired `auto_renew = TRUE` contracts in `runDailyDccRenewalAndJobCycle()` before Stage A ran. | `services/dccSchedulerService.js` executed `expireStoppedContracts()` **before** `generateDueRenewals()`. | Reordered `runDailyDccRenewalAndJobCycle()` to canonical sequence: **`Stage A (generateDueRenewals) → Stage B (activateDueRenewalContracts) → expireEndedBookings → expireElapsedDccEntitlements → expireStoppedContracts → reconcileInactiveDccOperationalState → generateForDate`**. Caught and verified green by `tests/test_dcc_scheduler_orchestration_dev.js` (#4 single-pass recovery). |
| **R-02** | **LOW** | `npm run typecheck:staff` failed on `staff-react/src/modules/JobsPage.jsx(1073,64)` (`TS2322: key does not exist on StoppedDccNoticeCard props`). | `staff-react/jsconfig.json` uses a lightweight React stub without `Fragment`. | Wrapped `<StoppedDccNoticeCard />` in `<div key={'stop-' + job.id}>...</div>` with zero behavioral change. Both `npm run typecheck:staff` and `npm run build:staff` pass cleanly. |

## L.2 Final Automated Test Matrix

| Suite | Command | Result | Notes |
|---|---|---|---|
| **B5-C DCC Entitlements & Concurrency (DB-DEV)** | `node tests/test_b5_c_dcc_entitlements.js` | **16/16 functional & concurrency PASS** | Fixed #7 (clock-relative dates) and #11 (`Idempotency-Key` header). All 5 real PG concurrency tests (C1–C5) passed. Post-test historical checksum mismatch was caused by concurrent activity on the shared DB-DEV branch (`max_ver 122 → 123`, unrelated AI owner push tests running concurrently). |
| **B5-D DCC Renewal Engine (DB-DEV)** | `node tests/test_b5_d_dcc_renewal.js` | **PASS — 15/15 groups** | Includes `Idempotency-Key` on allocation & `cancelledInvoice.status` normalization. |
| **DCC Scheduler Orchestration (DB-DEV)** | `node tests/test_dcc_scheduler_orchestration_dev.js` | **PASS — 5/5 checks** | Verified `runDailyDccRenewalAndJobCycle()` directly with injectable IST clock: T-2 Stage A, boundary Stage B before daily job gen, staff Cycle #2 completion (`26→25`) + long-lived `wash_credit` preserved, single-pass missed Stage A catch-up across month boundary (`R-01`), and same-day idempotency. |
| **DCC Hardening Closure (DB-DEV)** | `node tests/test_dcc_hardening_closure.js` | **PASS — 8/8 checks** | Immutable Stage A snapshot, malformed qty fail-closed, durable Stage B failure + retry, explicit staff unassignment (`NULL`), inactive staff guard, concurrent Stage B vs cancel, expired parent 0 jobs, advance payment allocation with zero double-counting. |
| **DCC Lifecycle Remediation (DB-DEV)** | `node tests/test_dcc_lifecycle_remediation.js` | **PASS — 12/12 checks** | IST boundary, UTC+05:30 timer math, billing buckets, anchors 28–31, Pawan-like series grouping, cross-app billing consistency, catch-up recovery, D-17 scope. |
| **DCC Cancellation Settlement (DB-DEV)** | `node tests/test_dcc_cancellation_settlement_dev.js` | **PASS — 14/14 checks** | Shubham/Bharti/custom/paid-credit-pool/upcoming-renewal/bundled-wash/multi-vehicle/idempotency/staff-roster/standalone-legacy cases. |
| **AI BI Gateway & Closure Matrix** | `npm run test:ai:bi` | **PASS** | `test_ai_bi_gateway.js` (7/7) + `test_ai_bi_closure_matrix.js` (adversarial 1–6). |
| **Core Backend & Workflow Regressions** | `test_dcc_lifecycle_search.js`, `test_db_guard_security.js`, `test_startup_safety.js`, `test_b9_6_workflow_assurance.js`, `test_b9_7_gap_closure.js` | **PASS — 5/5 suites** | Search 6/6, DB guard 16/16, startup safety, WS-B9.6, WS-B9.7 all green. |
| **Staff Security & Build** | `npm run typecheck:staff`, `npm run build:staff`, `test_wp02_staff_me_today_auth.js`, `test_b10_7_display_pin_security.js`, `test_staff_tracking_intelligence.js` | **PASS** | Zero typecheck errors; Staff bundle built in 925ms; WP-02 7/7, B10.7 3/3, Tracking all green. |
| **Admin Build & Live Auth E2E** | `npm run build:admin` + real `server.js` + Chromium | **PASS** | 3.49s build; `401` unauth, `200` live APIs, `200` cutover dry-run (`executed: false`), `403` cutover execute blocked; light & dark modes + 6 viewports (`320–1440px`) zero horizontal overflow. |
| **Optional PGLite Suites** | `dcc-cancellation-transaction.test.js` (1 pass, 7 skip), `dcc-stop-notices.test.js` (1 pass, 2 skip) | **Documented Skips** | Optional `@electric-sql/pglite` is not installed (`DCC_PGLITE_MODULE` unset). Equivalent real PostgreSQL coverage is verified by `test_dcc_cancellation_settlement_dev.js` (14/14), `test_dcc_hardening_closure.js` (#6), and `test_dcc_scheduler_orchestration_dev.js` (5/5). Only gap: in-process PGLite execution of 3-working-day stop-notice acknowledgement counter transitions beyond the passing pure unit test (`workingDayNumber`). |

## L.3 D-14 Communications Preparation

- Created additive, idempotent, **inactive** migration [124_dcc_renewal_price_increase_msg_type.sql](file:///d:/cwp%20customer%20data%20app/migrations/124_dcc_renewal_price_increase_msg_type.sql) registering `dcc.renewal_price_increase` with typed variable contract (`customer_name`, `contract_number`, `vehicle_reg`, `previous_amount`, `new_amount`, `effective_date`, `opt_out_url`) and an inactive global routing rule (`sms_enabled = FALSE`, `whatsapp_enabled = FALSE`, `email_enabled = FALSE`).
- Zero fabricated DLT/WhatsApp template IDs, credentials, or delivery confirmations. Not executed against production or DB-DEV.

## L.4 Git Release Preparation & Owner Authorization Status

Per `AGENTS.md`, `git commit` and `git push` are **owner-reserved** and were **NOT** executed automatically.

**Recommended DCC-only staging set** (excluding unrelated concurrent AI owner push work):
- `services/dccLifecycleDomainService.js`
- `services/dccRenewalService.js`
- `services/dccSchedulerService.js`
- `services/biReportingService.js`
- `db/repositories/contractsPgRepo.js`
- `db/repositories/dccDailyJobsRepo.js`
- `routes/v1/contractsRouter.js`
- `routes/v1/financeRouter.js`
- `admin-react/src/components/DccLifecycleTab.jsx`
- `admin-react/src/components/ui/AppIcon.jsx`
- `admin-react/src/modules/ContractsPage.jsx`
- `admin-react/src/modules/CustomerDetailPanel.jsx`
- `staff-react/src/modules/JobsPage.jsx`
- `migrations/124_dcc_renewal_price_increase_msg_type.sql`
- `scripts/sql/dcc_renewal_prod_reconciliation_readonly.sql`
- `tests/test_b5_c_dcc_entitlements.js`
- `tests/test_b5_d_dcc_renewal.js`
- `tests/test_dcc_lifecycle_remediation.js`
- `tests/test_dcc_hardening_closure.js`
- `tests/test_dcc_scheduler_orchestration_dev.js`
- `CWP_DCC_RENEWAL_LIFECYCLE_INTEGRITY_REMEDIATION_REPORT.md`
- Rebuilt static bundles (`public/admin-react/*`, `public/staff-react/*`) — coordinate with concurrent AI owner push edits before staging shared `public/admin-react/*`.

**Recommended commit message:**
`fix(dcc): harden renewal lifecycle, billing integrity and contract series operations`

**Diff safety scan:** Zero matches for `PASSWORD`, `SECRET`, `API_KEY`, `DATABASE_URL`, or `ep-still-block` across modified DCC service/repository diffs. No `.env` or `.env.prod*` files touched.

## L.5 Production Deployment, Reconciliation & Pawan Agarwal (`CUST-048`) Status

- **Railway Deployment:** **NOT EXECUTED** (awaits explicit owner authorization to commit & push to `origin/main`).
- **Read-Only Production Reconciliation:** [dcc_renewal_prod_reconciliation_readonly.sql](file:///d:/cwp%20customer%20data%20app/scripts/sql/dcc_renewal_prod_reconciliation_readonly.sql) is strictly `SELECT`-only and **ready**; **NOT executed against production**.
- **Pawan Agarwal (`CUST-048`, `CNT-DCC-MIG-043` → `CNT-DCC-MIG-043-C2`):** **Untouched.** After authorized deployment, run read-only verification before 5 Jan 2027 (confirm Cycle #1 active, Cycle #2 `Renewal scheduled`, 31/2 credits displayed, `₹1,600 adv · 05 Jan`, staff `Gaurav Kumar Gupta`), and again after 05:00 IST on 5 Jan 2027 to confirm automatic Stage B rollover and daily job generation.

## L.6 Remaining Owner Decisions

1. Authorize `git commit` + `git push origin main` (note concurrent AI owner push changes share `public/admin-react/*`).
2. Authorize read-only production execution of `scripts/sql/dcc_renewal_prod_reconciliation_readonly.sql` and post-deploy verification.
3. Decide whether future non-GST Stage A renewals remain `advance_receipt` (current, separately reported) or switch to `standard_service_bill` (§K.4).
4. Confirm D-12 GST matrix, D-14 approved Fast2SMS DLT / WhatsApp templates + credentials, and unpaid renewal activation policy.


---

# §M — Production Release & Acceptance Verification

**Date (`Asia/Kolkata`):** 1 January 2027  
**Released Commit SHA:** `a38d06c59aff0922013aaf7750dab1ec1354b47b`  
**Parent Commit (`origin/main` before push):** `df90ebd07e0b2ef986e194ec6ee1dbbf494e5f05` (`fix(ai-push): preserve /admin service worker, add owner push test/recovery lifecycle & migration 123`)  
**Push Status:** **PUSHED (fast-forward, no force push):** `df90ebd..a38d06c  a38d06c59aff0922013aaf7750dab1ec1354b47b -> main`

## M.1 Final Pre-Release Verification Results

| Gate | Status | Evidence |
|---|---|---|
| **Migration `124_dcc_renewal_price_increase_msg_type.sql` numbering** | **PASS** | Latest on `origin/main` was `123_ai_owner_push_lifecycle_and_tests.sql`; zero conflict. |
| **Migration `124` DB-DEV idempotency & safety** | **PASS** | SHA-256 `a6483875722057cc78c8ca80567daf4aa01ae69de8f1d4c90c769a3a58c9dcc1`. Executed twice idempotently on `ep-weathered-frost-bi6gwflo`. Verified `default_channels = []`, `sms_enabled = false`, `whatsapp_enabled = false`, `email_enabled = false`, `0` fabricated templates. |
| **Concurrent AI Owner Push coordination (`df90ebd`)** | **PASS** | Verified byte-for-byte identical (CRLF/LF normalized) for all 15 AI Owner Push source files (`admin-react/index.html`, `main.jsx`, `AiOwnerDevicesCard.jsx`, `pushRegistration.js`, `admin-sw.js`, `aiGovernanceRouter.js`, `adminPushService.js`, `aiOwnerPushService.js`, `aiOwnerSecurityService.js`, `migrations/123_*`, `package.json`, `CWP_IMPLEMENTATION_CHANGELOG.md`, tests, and report). |
| **Coupled DCC Cancellation Settlement Verification** | **PASS — 5/5** | `node tests/test_dcc_remediation_hardening_dev.js` passed (`1A`, `1B`, `2`, `3`, `4`). Staged together with `DccCancellationModal.jsx` and `dccCancellationSettlementService.js` because `ContractsPage.jsx` and `routes/v1/contractsRouter.js` import them directly. |
| **Final Generated Bundles (`public/admin-react/*`, `public/staff-react/*`)** | **PASS** | Rebuilt via `npm run build:admin` (6.17s, 2470 modules) and `npm run build:staff` (925ms). `node scripts/verify-generated-bundles.cjs` reported `PASS admin generated bundle references` and `PASS staff generated bundle references`. |
| **B5-C Entitlement & Concurrency Suite (DB-DEV)** | **16/16 functional & concurrency PASS** | Isolated re-run passed all 16 functional checks + C1–C5 real two-client PG concurrency matrix (`dj_dec_cnt = 4`, `pa_cnt = 94` unchanged). Overall snapshot assertion differed solely because a concurrent test process (`LC_8_tn5r`, `LC_9_tn5r`, `LC_10_tn5r`) was actively writing to the shared DB-DEV branch during the run window (`07:45:12Z–07:45:15Z`). |
| **Optional PGLite Suites** | **Documented Non-Blocking Skips** | `@electric-sql/pglite` is not installed (`DCC_PGLITE_MODULE` unset): `dcc-cancellation-transaction.test.js` (1 pass, 7 skip), `dcc-stop-notices.test.js` (1 pass, 2 skip). Equivalent real PostgreSQL coverage passed via `test_dcc_cancellation_settlement_dev.js` (14/14), `test_dcc_remediation_hardening_dev.js` (5/5), `test_dcc_hardening_closure.js` (8/8), and `test_dcc_scheduler_orchestration_dev.js` (5/5). |
| **Secrets & Env File Scan** | **PASS** | Zero `.env*`, credential, `.pem`, or `.key` files staged. |

## M.2 Exact Committed Files (`a38d06c`)

Built on top of `origin/main` (`df90ebd`) using a clean temporary index (no `git reset`, no `git stash`, no force push):
- `admin-react/src/components/DccCancellationModal.jsx`
- `admin-react/src/components/DccLifecycleTab.jsx`
- `admin-react/src/components/ui/AppIcon.jsx`
- `admin-react/src/components/ui/Dialog.jsx`
- `admin-react/src/modules/BookingsPage.jsx`
- `admin-react/src/modules/ContractsPage.jsx`
- `admin-react/src/modules/CustomerDetailPanel.jsx`
- `db/repositories/contractsPgRepo.js`
- `db/repositories/dccDailyJobsRepo.js`
- `migrations/124_dcc_renewal_price_increase_msg_type.sql`
- `routes/v1/bookingsRouter.js`
- `routes/v1/contractsRouter.js`
- `routes/v1/financeRouter.js`
- `scripts/sql/dcc_renewal_prod_reconciliation_readonly.sql`
- `services/biReportingService.js`
- `services/bookingService.js`
- `services/dccCancellationImpactService.js`
- `services/dccCancellationSettlementService.js`
- `services/dccEntitlementService.js`
- `services/dccLifecycleDomainService.js`
- `services/dccRenewalService.js`
- `services/dccSchedulerService.js`
- `staff-react/src/modules/JobsPage.jsx`
- `tests/dcc-cancellation-fixture.cjs`
- `tests/dcc-cancellation-transaction.test.js`
- `tests/dcc-stop-notices.test.js`
- `tests/test_b5_c_dcc_entitlements.js`
- `tests/test_b5_d_dcc_renewal.js`
- `tests/test_dcc_cancellation_settlement_dev.js`
- `tests/test_dcc_hardening_closure.js`
- `tests/test_dcc_lifecycle_remediation.js`
- `tests/test_dcc_live_admin_ui_dev.cjs`
- `tests/test_dcc_remediation_hardening_dev.js`
- `tests/test_dcc_scheduler_orchestration_dev.js`
- `CWP_DCC_RENEWAL_LIFECYCLE_INTEGRITY_REMEDIATION_REPORT.md`
- `public/admin-react/*` and `public/staff-react/*` (freshly rebuilt combined bundles)

*Note: Two concurrent edits (`admin-react/src/lib/apiClient.js`, `tests/test_dcc_live_admin_ui_dev.cjs`) appeared in the working tree during/after commit and were preserved untouched.*

## M.3 Railway Deployment & Production Verification Status (Blocked by Tool Access / `AGENTS.md`)

- **Railway CLI (`railway.exe`):** Not installed on this machine's `PATH` (only metadata in `C:\Users\ishit\.railway\`), and no Railway MCP server is attached to this session. Therefore, exact Railway deployment ID, build/runtime logs, migration `124` application on production, and scheduler startup logs **could not be inspected directly from this environment**.
- **Public health probe (`https://cwpdata.up.railway.app` from `README.md`):** Returned `HTTP 404 Not Found` on `/health`, `/health/live`, `/admin`, and `/staff` (likely superseded Railway hostname or pending custom domain routing). **Production deployment is NOT claimed as verified.**
- **Production Read-Only Reconciliation (`scripts/sql/dcc_renewal_prod_reconciliation_readonly.sql`):** **NOT executed** from this session because:
  1. `AGENTS.md` strictly prohibits reading, opening, printing, or using `.env.prod*` (`ep-still-block-bifdmum1`).
  2. No read-only production CWP BI MCP tool is exposed in this session.
- **Pawan Agarwal (`CUST-048`, `CNT-DCC-MIG-043` → `CNT-DCC-MIG-043-C2`):** **Untouched — zero manual activation or mutation executed.**

## M.4 Required Owner Follow-Up Steps

1. Confirm the active Railway production service/domain, verify commit `a38d06c59aff0922013aaf7750dab1ec1354b47b` deployed cleanly, check `/health` & `/health/ready`, confirm migration `124` recorded in `meta.schema_migrations` (`a6483875722057cc78c8ca80567daf4aa01ae69de8f1d4c90c769a3a58c9dcc1`), and confirm zero scheduler startup exceptions.
2. Execute `scripts/sql/dcc_renewal_prod_reconciliation_readonly.sql` inside a `BEGIN READ ONLY;` session against production (`ep-still-block-bifdmum1`) and review the 9 reconciliation outputs (active DCC contracts, scheduled renewals, overdue activations, stranded renewals, missing entitlements, duplicates, staff continuity, job leakage, open `advance_receipt` buckets, failed renewal runs).
3. Before 5 Jan 2027, inspect `CUST-048` (`Pawan Agarwal`) in `/admin/contracts?tab=lifecycle` (read-only) to confirm Cycle #1 (`CNT-DCC-MIG-043`) is `Active` & paid (31 DCC / 2 wash), Cycle #2 (`CNT-DCC-MIG-043-C2`) is `Renewal scheduled` (`₹1,600 adv · 05 Jan`), and staff is `Gaurav Kumar Gupta`.
4. **Post-renewal acceptance check (after 05:00 IST on 5 Jan 2027):** Verify read-only that `CNT-DCC-MIG-043` transitioned to `renewed`, `CNT-DCC-MIG-043-C2` transitioned to `active`, configured credits issued, `Gaurav Kumar Gupta` continuity preserved, and daily cleaning job generated for 5 Jan 2027.
5. Remaining policy decisions: `advance_receipt` vs `standard_service_bill` for future non-GST renewals (§K.4), D-12 GST matrix, D-14 approved templates/credentials, and unpaid renewal activation policy.
