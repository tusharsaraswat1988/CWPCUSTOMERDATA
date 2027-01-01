# CWP — Unified Package Lifecycle, Entitlement Exceptions, Shared Multi-Asset Subscriptions & Customer 360 UX Remediation Report

**Date (`Asia/Kolkata`):** 1 January 2027  
**Repository:** `d:\cwp customer data app` (`https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`)  
**Isolated Remediation Worktree:** `D:\cwp-unified-pkg-remediation`  
**Branch:** `fix/unified-package-entitlement-multi-asset` (branched cleanly from `origin/main` at `a280b477`, preserving all unrelated concurrent changes in the primary working tree)  
**Target Environment for Schema / Code / Testing:** `DB-DEV` (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`)  
**Production Environment (`ep-still-block-bifdmum1`):** **OFFLINE / NO-TOUCH** (zero writes, migrations, customer adjustments, or Railway changes performed)

---

## 1. Executive Summary

A full-stack forensic audit, database/domain architecture upgrade, Admin UX redesign, and DB-DEV + Chromium regression verification were completed for the interconnected CWP package lifecycle, entitlement exception, booking workflow, dialog layering, multi-asset sharing, Customer 360, and Customer Directory issues.

### Core Systemic Defects Confirmed & Resolved
1. **Renewal silently dropped bundled non-DCC entitlements (`services/dccRenewalService.js`, `db/repositories/contractsPgRepo.js`):** Stage B renewal activation (`activateRenewalChild`) and `contractsPgRepo.activateContract()` only created `dcc_daily` entitlement accounts and never issued bundled `package_items` (e.g., Foam Wash / `wash_credit`, detailing, add-ons).
2. **No authorized Admin previous-period entitlement exception mechanism:** Unused credits on expired package periods (`purchased_qty = 2, used = 0, expired = 2, remaining = 0`) could not be legally consumed or scheduled without mutating contracts or creating fake invoices/GPS evidence.
3. **New Booking & Assignment completely ignored canonical `entitlement_accounts` (`routes/v1/bookingsRouter.js`, `admin-react/src/components/JobBookingAssignmentDialog.jsx`):** `GET /api/v1/bookings/context` queried only legacy `booking_consumables`, making every bundled wash credit inside canonical DCC contracts completely invisible. Because no non-DCC entitlement appeared, the dialog entered `isDccInfoOnly` mode, left `Offering` empty (`—`), kept `Schedule Visit` disabled, and still displayed the misleading *"Covered by existing package / AMC — no duplicate charge"* banner.
4. **Dialog Top-Layer stacking defect (`admin-react/src/components/JobBookingAssignmentDialog.jsx`, `admin-react/src/components/ui/Dialog.jsx`, `admin-react/src/modules/CustomersPage.jsx`):** Customer 360 rendered inside a native HTML `<dialog>` (`showModal()` Top Layer), while `JobBookingAssignmentDialog` rendered as a regular `fixed inset-0 z-50` `<div>`. Per the HTML Top Layer specification, **no CSS `z-index` can render above a `showModal()` `<dialog>`**, causing Book a Service to open behind Customer 360.
5. **No opt-in shared multi-asset package architecture:** Contracts assumed a single `asset_id`, `dcc_daily_jobs` generated per-vehicle jobs unconditionally, and there was no effective-dated asset membership table or slot-level uniqueness constraint.
6. **Customer 360 fragmented internal entities & malformed separator (`admin-react/src/modules/CustomerDetailPanel.jsx`):** Repeated `DCC Gold` appeared across separate sections (*Daily cleaning subscriptions*, *Car wash packages & credits*, *Active service contracts*), tab badges counted duplicated internal rows, and wash summaries rendered literal ` ? ` separators instead of `·`.
7. **Customer Directory inaccurately displayed `Not Scheduled` for active DCC customers (`services/adminService.js`, `admin-react/src/modules/CustomersPage.jsx`):** `hydrateCustomerRows` and the `upcoming_service` filter only checked `public.service_jobs`, ignoring active `contracts` (`contract_type = 'dcc'`), `dcc_daily_jobs`, and `work_occurrences` (27 active DCC customers in DB-DEV affected).

---

## 2. Ashutosh Upadhyay (`CUST-029`, `UP 65 FA 9485`) Incident Analysis

> **Environment Note:** `CUST-029` exists in production (which is strictly **OFFLINE / NO-TOUCH**). No production queries or mutations were executed. Root-cause findings combine the observed production state/screenshots with source-code verification and reproduction via an equivalent synthetic fixture on `DB-DEV`.

| Question | Confirmed Finding & Code Evidence |
|---|---|
| Is December 2026 expiry correctly enforced? | **Yes.** `valid_to = 2026-12-31` and `status = 'expired'`, so `available = 0` correctly prevents ordinary booking against the expired period. |
| Why did `Foam Wash (One Time)` show `Purchased: 2 ? Used: 0 ? Available: 0`? | The account is expired (`remaining_qty = 0`), while `CustomerDetailPanel.jsx:1260` hardcoded `' ? '` instead of `' · '` and did not surface `Unused/Expired: 2` separately from `Available: 0`. |
| Did January renewal (`CNT-DCC-MIG-029-C2`) create bundled wash credits? | **Root cause confirmed in code:** `dccRenewalService.activateRenewalChild()` previously inserted only `entitlement_kind = 'dcc_daily'` and **never** looped over non-DCC `package_items` (such as Foam Wash `wash_credit`). Remediated in `services/dccRenewalService.js` and `db/repositories/contractsPgRepo.js`. *(Production cycle `C2` must be audited read-only separately before any authorized backfill.)* |
| Why was `Offering` empty and `Schedule Visit` disabled in New Booking & Assignment? | `GET /api/v1/bookings/context` (`routes/v1/bookingsRouter.js`) only queried `booking_consumables`, never `entitlement_accounts`. Thus `activeAssetEntitlements` was empty even when active contract wash credits existed, putting `JobBookingAssignmentDialog.jsx` into `isDccInfoOnly` mode. |
| Why did the dialog say *"Covered by existing package / AMC — no duplicate charge"*? | The banner rendered whenever `isEntitlementScheduleFlow && customerId` was true, regardless of whether an entitlement (`consumableId || solarContractId`) was actually selected. |
| How should Danish's 1 Jan wash against Dec 2026 package be handled? | Via the new **Previous-Period Service Exception** (`POST /api/v1/catalogue/entitlements/:accountId/exception`, `operation = 'record_completed'`), using the Dec 2026 expired `wash_credit`, vehicle `UP 65 FA 9485`, `actualServiceDate = 2027-01-01`, `staffId = Danish`, and mandatory reason. This preserves Dec 31 expiry, leaves Jan `C2` credits untouched, creates zero bills, and records honest `admin_exception_completed` provenance with zero fabricated GPS or photos. |

---

## 3. Existing vs. Proposed Architecture

```mermaid
flowchart TB
  subgraph Before["Before Remediation"]
    B1["GET /bookings/context"] -->|"booking_consumables ONLY"| B2["Bundled DCC wash_credit invisible"]
    B3["Customer 360 showModal dialog"] -->|"HTML Top Layer"| B4["JobBookingAssignmentDialog fixed div hidden behind"]
    B5["dccRenewalService Stage B"] -->|"dcc_daily ONLY"| B6["Wash credits dropped on renewal"]
    B7["Admin Directory"] -->|"service_jobs ONLY"| B8["Active DCC shows Not Scheduled"]
    B9["Single asset_id contract"] --> B10["No shared multi-asset plans"]
  end

  subgraph After["After Remediation (Canonical Single-Source Architecture)"]
    A1["Migration 133 (Additive)"] --> A2["packages multi-asset flags + contracts sharing metadata + contract_assets + service_jobs/ledger provenance + slot unique index"]
    A3["entitlementExceptionService"] -->|"FOR UPDATE + advisory lock + append-only ledger"| A4["Schedule Pending / Record Completed / Safe Reversal to expired_qty"]
    A5["multiAssetPackageService"] -->|"Deterministic rotation"| A6["1 daily job/slot + shared wash pool + substitution + offline replay guard"]
    A7["GET /bookings/context"] -->|"entitlement_accounts + booking_consumables + expiredExceptionEntitlements"| A8["Unified JobBookingAssignmentDialog (native dialog Top Layer)"]
    A9["Customer 360 Packages & Services"] -->|"Current / Upcoming / History by contract identity"| A10["One card per commercial period + authorized exception action"]
  end
```

---

## 4. Database & API Changes

### Migration `133_unified_entitlement_exceptions_and_multi_asset.sql` (Applied to `DB-DEV`, checksum `33f1baa530ac`)
Strictly additive, idempotent, and backward-compatible (defaults preserve single-asset behavior for all existing records):
1. **`public.packages`**: `multi_asset_enabled BOOLEAN DEFAULT FALSE`, `max_eligible_assets INTEGER DEFAULT 1`, `daily_slot_count INTEGER DEFAULT 1`, `rotation_policy VARCHAR(40) DEFAULT 'none'`, `share_wash_credits BOOLEAN DEFAULT FALSE` (+ CHECK constraints).
2. **`public.contracts`**: `asset_sharing_mode VARCHAR(30) DEFAULT 'single'`, `max_eligible_assets`, `daily_slot_count`, `rotation_policy` (+ CHECK constraints).
3. **`public.contract_assets` (new effective-dated membership table)**: `contract_id`, `customer_id`, `asset_type`, `asset_id`, `rotation_order`, `effective_from`, `effective_to`, `is_active`, audit columns + unique partial index `uq_contract_assets_active_member`.
4. **`public.service_jobs`**: `entry_source` (`live_staff | offline_sync | admin_scheduled | admin_exception_scheduled | admin_exception_completed | legacy_migrated`), `exception_reason`, `exception_approved_by`, `actual_service_date`, `actual_staff_id`, `substituted_from_asset_id`, `substitution_reason`.
5. **`public.entitlement_ledger`**: `exception_reason`, `actual_service_date`, `entry_source`, `metadata JSONB` (reuses the canonical append-only ledger — zero parallel ledger).
6. **`public.dcc_daily_jobs`**: `contract_slot_number`, `substituted_from_vehicle_id`, `substitution_reason` + partial unique index `uq_dcc_daily_jobs_contract_date_slot` ensuring at most one non-cancelled daily job per `(contract_id, job_date, contract_slot_number)`.

### New & Updated API Endpoints
- `GET /api/v1/catalogue/entitlements/customer/:customerId/exceptions` — lists expired-period unused credits eligible for Admin exception.
- `POST /api/v1/catalogue/entitlements/:accountId/exception` — executes `schedule_pending` or `record_completed` with `ops.bookings.manage` + `ops.work.verify`, step-up action policy (`entitlement.exception.use`), idempotency key, `FOR UPDATE` locking, ownership validation, and immutable audit + ledger entries.
- `POST /api/v1/catalogue/entitlements/exceptions/:serviceJobId/reverse` — safely reverses an exception job back to `expired_qty` (never `remaining_qty`).
- `GET /api/v1/contracts/:id/assets` | `POST /api/v1/contracts/:id/assets` | `POST /api/v1/contracts/:id/assets/:assetId/remove` | `POST /api/v1/contracts/:id/assets/replace` — effective-dated shared multi-asset membership management.
- `POST /api/v1/ops/dcc/jobs/:id/substitute-vehicle` — authorized single-day vehicle substitution without duplicate daily jobs or offline replay risk (`JOB_ASSET_SUBSTITUTED`).
- `GET /api/v1/bookings/context` — now returns deduplicated canonical `entitlement_accounts` (including contract-bound and shared multi-asset wash credits), `activeDccContracts` (with route/package/sharing metadata), and `expiredExceptionEntitlements`.
- `GET /api/v1/crm/customers/:id/profile` — enriches `contracts` with `package_name`, `assigned_staff_name`, `route_name`, and `contract_assets`.

---

## 5. Scoped Files Changed / Added in Isolated Worktree

| File | Action | Purpose |
|---|---|---|
| `migrations/133_unified_entitlement_exceptions_and_multi_asset.sql` | Added | Additive schema for multi-asset sharing, provenance, and slot uniqueness |
| `services/entitlementExceptionService.js` | Added | Canonical expired-period exception execution & safe reversal |
| `services/multiAssetPackageService.js` | Added | Pure alternate-day rotation selector, membership CRUD, ownership validation, substitution |
| `services/sensitiveActionRegistry.js` | Modified | Added `entitlement.exception.use` step-up action policy |
| `services/dccRenewalService.js` | Modified | Stage B bundled non-DCC entitlement issuance, `contract_assets` rollover copy, reserved-credit guard on expiry |
| `services/dccEntitlementService.js` | Modified | Shared multi-asset contract/account lookup + offline replay block on substituted vehicles (`JOB_ASSET_SUBSTITUTED`) |
| `services/specialJobsService.js` | Modified | Shared multi-asset eligibility validation + exception reversal strictly back to `expired_qty` |
| `services/adminService.js` | Modified | Directory `packageName`, `routeName`, `hasActiveRecurringDcc`, accurate `nextServiceDate`, and `upcoming_service` filter across `dcc_daily_jobs`, `contracts`, `work_occurrences` |
| `db/repositories/contractsPgRepo.js` | Modified | Bundled non-DCC entitlement issuance in `activateContract()` |
| `db/repositories/dccDailyJobsRepo.js` | Modified | Shared multi-asset slot-based deterministic generation + `is_substituted` staff visibility |
| `routes/v1/bookingsRouter.js` | Modified | Canonical `entitlement_accounts` + `expiredExceptionEntitlements` + enriched `activeDccContracts` in `/context` |
| `routes/v1/catalogueRouter.js` | Modified | Expired-period exception list/execute/reverse endpoints with RBAC & step-up |
| `routes/v1/contractsRouter.js` | Modified | Multi-asset membership GET/add/remove/replace endpoints |
| `routes/v1/crmRouter.js` | Modified | Profile contract enrichment (`package_name`, `route_name`, `contract_assets`) |
| `routes/v1/opsRouter.js` | Modified | `POST /dcc/jobs/:id/substitute-vehicle` endpoint |
| `admin-react/src/components/ui/Dialog.jsx` | Modified | Added `suspended` prop to `Drawer` so only one native `<dialog>` is open in Top Layer |
| `admin-react/src/components/EntitlementExceptionDialog.jsx` | Added | Controlled Admin dialog for `Record Completed Service` & `Schedule Pending Service` |
| `admin-react/src/components/JobBookingAssignmentDialog.jsx` | Modified | Migrated to native `<dialog>` Top Layer, canonical `entitlement_account` booking, conditional no-charge banner, clear unavailable explanations, smooth mobile/tablet scroll |
| `admin-react/src/modules/CustomerDetailPanel.jsx` | Modified | Unified **Packages & Services** tab (`Current` / `Upcoming` / `History` grouped chronologically), fixed ` · ` separators, expandable technical details, exception trigger |
| `admin-react/src/modules/CustomersPage.jsx` | Modified | Suspends Customer 360 Drawer while booking dialog is open; renders `DCC Gold` / `Daily DCC`, route/staff fallback, and accurate `Next Service` |
| `public/admin-react/*` | Rebuilt | Clean production build (`npm run build:admin`, 5.56s) |
| `tests/test_unified_package_entitlement_multi_asset_dev.cjs` | Added | 14-check DB-DEV integration & concurrency regression suite |

---

## 6. Security & Financial Integrity Assessment

- **RBAC & Org Containment (`D-17`):** Every new endpoint enforces permissions (`ops.bookings.manage`, `ops.work.verify`, `ops.contracts.manage`, `crm.customers.read`) plus BU/City scope checks.
- **Step-Up Protection:** `entitlement.exception.use` registered in `services/sensitiveActionRegistry.js` (R3, single-use, 300s TTL, canonical SHA-256 payload digest).
- **Zero Parallel Ledger / Zero Negative Balances:** Reuses `public.entitlement_accounts` + append-only `public.entitlement_ledger`. CHECK constraint `chk_entitlement_ledger_balance` enforces `remaining_qty = purchased_qty + adjusted_qty - reserved_qty - consumed_qty - expired_qty - refunded_qty >= 0`.
- **Zero Duplicate Billing:** Exception jobs record `payment_status = 'package_covered'`, `is_billable = FALSE`; verified zero new `billing_documents` created.
- **No Fabricated Evidence:** Historical exception entries store `entry_source = 'admin_exception_completed'`, `photo_url = NULL`, and never set `complete_gps_verified = TRUE`.
- **Staff Payroll Isolation (`D-18`) & Credential Hygiene:** Untouched.

---

## 7. Automated DB-DEV Regression & Verification Results

| Suite | Result | Verified Coverage |
|---|---|---|
| `node tests/test_unified_package_entitlement_multi_asset_dev.cjs` | **PASS — 14/14** | Renewal bundled wash issuance, expired ordinary booking rejection, Ashutosh Dec→Jan exception, idempotency, 5-way concurrent race protection, reversal back to `expired_qty`, invalid request rejection (active/future/unrelated vehicle), current-period DCC Gold booking, Directory `nextServiceDate`, shared 2-vehicle contract & `max_eligible_assets`, alternate-day 1-job/day generation, single-day substitution + offline replay block (`JOB_ASSET_SUBSTITUTED`), shared wash pool consumption without multiplication, shared renewal continuity |
| `node tests/test_b5_d_dcc_renewal.js` | **PASS — 15/15 groups** | Full renewal lifecycle, anchor 28–31/leap-year, unpaid continuity, stop auto-renew vs cancel, concurrent Stage A, failed renewal retry, cutover dry-run, IDOR protection |
| `node tests/test_dcc_lifecycle_remediation.js` | **PASS — 12/12** | IST boundaries, billing classification, catch-up recovery, D-17 cross-BU scope |
| `node tests/test_dcc_hardening_closure.js` | **PASS — 8/8** | Immutable Stage A snapshot, malformed qty fail-closed, staff unassignment/inactive guards, concurrent Stage B vs cancel, advance payment allocation |
| `node tests/test_dcc_admin_correction_dev.cjs` | **PASS — 19/19** | Correction provenance, evidence invalidation, spoofed client timestamp rejection, stale capture session rejection, fresh session allowed |
| `node tests/test_dcc_lifecycle_search.js` | **PASS — 6/6** | Plate/phone normalization, SQLi parameterization, D-17 scoping |
| `node tests/dcc-gps-report-classification.test.js` | **PASS — 6/6** | GPS classification rules |
| `node scripts/check-staff-i18n.cjs` | **PASS** | Staff PWA translation encoding |
| `npm run typecheck:staff` | **PASS (0 errors)** | Staff PWA TypeScript/JSDoc verification |
| `npm run build:admin` | **PASS (5.56s)** | Clean production Vite build |

---

## 8. Visual & Interactive Browser Verification Evidence

**Playwright Chromium E2E (`verify_ui_chromium.cjs`, 0 console/page errors, served from live `localhost:3099`):**
- `after_customers_directory_desktop.png` (1440×900): Shows `Upcoming Service: 1`, `Plan / Package: DCC Gold · Daily DCC`, `Route: Bhelupura Morning`, `Next Service: 01 Jan 2027 · Recurring DCC`.
- `after_customer360_packages_current.png` (1440×900): Shows unified `Packages & Services` tab with `Current (2)`, `History (1)`, single compact **DCC Gold (Active)** card with clean `·` separators (`Purchased: 2 · Used: 0 · Available: 2`), and separate **UPCOMING (1)** section.
- `after_customer360_packages_history.png` (1440×900): Shows chronological **DECEMBER 2026** group, `Unused/Expired: 2`, `Available: 0`, and `Use Previous-Period Credit` button.
- `after_exception_dialog_desktop.png` (1440×900): Shows **Previous-Period Service Exception** modal with both operations, validity banner, asset/location/date/staff/reason fields.
- `after_booking_dialog_desktop.png` (1440×900): Verifies strictly **1 open `<dialog>`** in Top Layer, `Foam Wash (One Time)` selectable inside `Use Existing Plan (2)`, conditional no-charge banner, and enabled `Schedule Visit` button.
- `after_booking_dialog_tablet.png` (768×1024) & `after_booking_dialog_mobile.png` (390×844): Verified clean responsive layout with full-height unified scrolling (no cramped bottom summary pane).
- `after_customer360_restored_mobile.png` (390×844): Verified Customer 360 restores cleanly on `Packages & Services → Current (2)` after closing the booking dialog.

**Built-in `/browser` subagent note:**
- First pass verified live DB-DEV `http://localhost:3099/admin` (HTTP 200, authenticated `admin · superadmin` session, `/admin/dashboard` clean with 0 console errors; host-verified screenshot saved at `browser_evidence/e088279f-4de8-42a6-89bb-5f178372eda3/final_step_12.png`).
- Follow-up interactive pass on `/admin/customers` stopped due to `RESOURCE_EXHAUSTED (code 429)` quota limit on the browser subagent model. Playwright headless Chromium completed the full desktop/tablet/mobile visual & functional verification instead.

---

## 9. Remaining Blockers, Owner Decisions & Rollback Plan

### Remaining Items / Owner Decisions Required
1. **Production read-only audit of `CUST-029` (`CNT-DCC-MIG-029-C2`):** Once owner authorizes read-only production inspection, verify whether `C2` has its bundled `wash_credit` account and determine whether a one-off historical exception entry for Danish's 1 Jan wash should be entered through the new UI after deployment.
2. **Multi-asset commercial pricing & package enablement:** Multi-asset sharing is disabled by default (`multi_asset_enabled = FALSE`) on all existing packages. Owner must explicitly configure pricing, `max_eligible_assets`, `daily_slot_count`, and `rotation_policy` on specific higher-tier packages before enabling sharing.
3. **Production deployment & migration 133 approval:** Per `AGENTS.md`, `git commit`, `git push`, production migration `133`, and Railway deployment remain **owner-reserved**.
4. **Minor test cleanup note:** `test_unified_package_entitlement_multi_asset_dev.cjs` leaves behind immutable `entitlement_ledger` / `billing_documents` test rows on DB-DEV because DB triggers enforce append-only immutability (as intended). No real customer data is affected.

### Rollback Plan
- Code revert of branch `fix/unified-package-entitlement-multi-asset` + `npm run build:admin` cleanly restores prior behavior.
- Migration `133` is strictly additive with backward-compatible defaults (`multi_asset_enabled = FALSE`, `asset_sharing_mode = 'single'`), so reverting application code requires zero destructive database rollback.


---

# 10. Final Release-Closure Phase (Section A–G)

**Date (`Asia/Kolkata`):** 1 January 2027  
**Release Worktree:** `D:\cwp-unified-pkg-final-release` (`release/unified-pkg-entitlement-multi-asset`)  
**Base `origin/main` Commit:** `a9b11480` (includes concurrent finance commits `a0ab4e47` and `a9b11480`)  
**Migration 133 SHA-256 Checksum (prefix):** `33f1baa530ac` (verified cleanly against `migrations/migrate.js`)

## A. Concurrent Release Compatibility Audit

- Fetched latest `origin/main` and confirmed two concurrent finance commits after `a280b477`:
  - `a0ab4e47 feat(finance): unify business language, payment review/reject dialogs, bill matching, logo upload & company GSTIN clarity`
  - `a9b11480 fix(finance): enrich requested allocations, remove all raw UUID leaks, fix advance payment refund dropdown & polish bill/ledger copy`
- **Source overlap:** Zero. Concurrent commits touched only `businessLanguage.js`, `FinancePage.jsx`, `billing/*.jsx`, `paymentsRepo.js`, `financeRouter.js`, and `orgRouter.js`.
- **Migration collision check:** Zero. Latest migration on `origin/main` is `132_dcc_admin_correction_provenance.sql`; `133_unified_entitlement_exceptions_and_multi_asset.sql` slots cleanly with zero conflicts.
- Integrated all scoped changes onto a fresh worktree branched directly from `a9b11480` and rebuilt `public/admin-react/` cleanly (`npm run build:admin`, 6.44s). Primary working tree (`d:\cwp customer data app`) preserved untouched.

## B. Missing Entitlement Recovery & Read-Only Reconciliation Status

- **Production DB reconciliation:** Strictly blocked per `AGENTS.md` (*`.env.prod.env` / `.env.prod*` is strictly prohibited to read, open, print, or use; active production `ep-still-block-bifdmum1` is OFFLINE / NO-TOUCH*). Production backfill was **not** executed.
- **Canonical recovery service implemented:** `services/entitlementRecoveryService.js` + `POST /api/v1/contracts/admin/entitlement-recovery` (superadmin-only, defaults to `dryRun: true`).
  - Scans all non-cancelled DCC contracts comparing expected `package_items` against actual `entitlement_accounts`.
  - Expired cycles recover strictly into `expired_qty` (`remaining_qty = 0`, `status = 'expired'`).
  - Active cycles recover into `remaining_qty` (`status = 'active'`).
  - Refuses partial-account overwrites and missing `purchase_snapshot_id` rows; fully transactional with advisory lock, idempotency key, `entitlement_ledger`, and `audit_logs`.
- **DB-DEV dry-run result (`asOfIst: 2027-01-01`):**
  - Scanned: `13` bundled DCC contract rows.
  - Discrepancies detected: **`2`** synthetic expired renewal Cycle #2 test fixtures (`CNT-328516`, `CNT-A8164D`, `Synthetic Bundled`, `Car Wash Test`, `2` missing expired credits each = **`4` expired missing credits**, **`0` active missing credits**). Both flagged `hasPurchaseSnapshot: false` (safely skipped unless valid snapshot exists).

## C. Complete Multi-Asset Admin UX Closure

All operational UI workflows implemented inside existing Admin pages (zero duplicate multi-asset subsystem):
1. **Package Catalogue (`PricingPackagesPage.jsx` + `catalogRepo.js`):** Opt-in **Shared Multi-Asset Eligibility** section (`multi_asset_enabled`, `max_eligible_assets`, `daily_slot_count`, `rotation_policy`, `share_wash_credits`). Disabled by default (`single-asset`) for all existing packages.
2. **Purchase Workflow (`JobBookingAssignmentDialog.jsx` + `bookingsRepo.js` + `bookingLifecycleService.js` + `dccBookingContractService.js`):** Multi-vehicle selector with numbered rotation order (`#1`, `#2`, ...) when selling a `multi_asset_enabled` package.
3. **Contract Membership Management (`SharedContractAssetsDialog.jsx` + `CustomerDetailPanel.jsx`):** Add, replace, or effective-dated remove eligible vehicles with full history preservation.
4. **Daily Job Substitution (`DCCJobDetailDrawer.jsx`):** **Substitute Vehicle** action on pending contract-backed jobs invoking `POST /api/v1/ops/dcc/jobs/:id/substitute-vehicle`, keeping strictly one daily job and blocking stale offline replay on the superseded vehicle (`JOB_ASSET_SUBSTITUTED`).

## D. Staff App & Native APK Compatibility Audit

- `npm run typecheck:staff` — **PASS (0 errors)**.
- `node scripts/check-staff-i18n.cjs` — **PASS**.
- `staff-react/src/modules/JobsPage.jsx` requires zero changes to render shared multi-asset jobs: `dccDailyJobsRepo.findByStaffAndDate()` returns the actual assigned vehicle (`registration_no`, `car_model`, `car_color`, `location`, `address_text`) with `is_substituted`, keeping technical `contract_number` and `entitlement_account_id` fields out of the staff interface.
- `tests/evidence-capture-security.test.js`, `tests/test_staff_phase1_remediation.test.js`, `tests/test_staff_device_security.test.js`: **25/26 PASS** (1 pre-existing Windows dev environment failure: optional `sharp` native package absent locally; declared in `package.json` for Linux/Railway runtime).
- `tests/test_wp02_staff_me_today_auth.js`, `tests/test_b10_7_display_pin_security.js`, `tests/test_attendance_voice_assistant_unit.mjs` (7/7), `tests/test_staff_tracking_intelligence.js` (23/23), `tests/test_staff_tracking_api.js` (23/23): **PASS**.
- `tests/test_staff_workflow_ui.cjs`: timed out waiting for `Today's duty` (pre-existing UI/mock test drift; `staff-react/` source files were not modified in this remediation).
- Android APK rebuild was not needed because `staff-react/` source files were unchanged; existing native APK consumes canonical `/api/v1/*` payloads seamlessly.

## E. Customer 360 Final UX Closure

- **Tab badge & count accuracy:** `Packages & Services` tab badge and Overview KPI card now count **only genuinely active** package periods (`currentPackages.length`), excluding upcoming renewals (`Current (1) + 1 Upcoming`, badge `1`).
- **Scroll restoration:** `CustomerDetailPanel.jsx` persists `bodyScrollRef.current.scrollTop` when suspended by `JobBookingAssignmentDialog` and restores it via `requestAnimationFrame` upon closing the dialog.
- Verified in Playwright Chromium (`after_customer360_packages_current.png`, `after_customer360_packages_history.png`, `after_exception_dialog_desktop.png`, `after_booking_dialog_desktop.png`, `after_booking_dialog_tablet.png`, `after_booking_dialog_mobile.png`, `after_customer360_restored_mobile.png`).

## F. Release Gate Summary

| Gate | Result |
|---|---|
| `node tests/test_unified_package_entitlement_multi_asset_dev.cjs` | **PASS — 14/14** |
| `node tests/test_b5_d_dcc_renewal.js` | **PASS — 15/15 groups** |
| `node tests/test_dcc_lifecycle_remediation.js` | **PASS — 12/12** |
| `node tests/test_dcc_hardening_closure.js` | **PASS — 8/8** |
| `node tests/test_dcc_admin_correction_dev.cjs` | **PASS — 19/19** |
| `node tests/test_connection_resolver.js` | **PASS — 7/7** |
| `node tests/test_db_guard_security.js` | **PASS — 16/16** |
| `node tests/test_startup_safety.js` (incl. mig `133` checksum `33f1baa530ac`) | **PASS** |
| `node tests/test_dcc_lifecycle_search.js` | **PASS — 6/6** |
| `node tests/dcc-gps-report-classification.test.js` | **PASS — 6/6** |
| `npm run typecheck:staff` & `node scripts/check-staff-i18n.cjs` | **PASS** |
| `npm run test:staff` | **25/26 PASS** (1 pre-existing Windows local failure: optional `sharp` native package absent locally) |
| `tests/test_staff_workflow_ui.cjs` | **Pre-existing timeout** waiting for `Today's duty` (`staff-react/` unchanged) |
| `npm run build:admin` (on top of `a9b11480`) | **PASS (6.44s)** |
| Playwright Chromium Desktop / Tablet / Mobile E2E | **PASS (0 errors)** |

## G. Remaining Owner Actions After Push

1. Run read-only `POST /api/v1/contracts/admin/entitlement-recovery` (`{ "dryRun": true }`) on production once deployed and authorized, to inspect any real customer renewal discrepancies (including `CUST-029` / `CNT-DCC-MIG-029-C2`).
2. Explicitly authorize any production backfill (`dryRun: false`) or historical exception entry for Ashutosh Upadhyay's 1 Jan wash by Danish.
3. Configure commercial pricing and enable `multi_asset_enabled` only on specific owner-approved higher-tier packages.
