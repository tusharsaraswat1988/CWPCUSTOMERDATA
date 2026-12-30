# CWP — P0 Catalogue Restoration, Production Reconciliation & Release Closure Report

**Date (`Asia/Kolkata`):** 2026-12-30  
**Repository:** `E:\CWP DATA APP` (`main` at `aecef7f3f3884fef8a5816c828efda64cfe62b31`, aligned with `origin/main`)  
**Status:** **Code Fixes Verified on DB-DEV; Production DB Access & Browser Auth Pending Owner Action**

---

## 1. Environment & Access Findings

| Resource | Status | Verified Host / Location |
|---|---|---|
| Local Workspace | Checked | `E:\CWP DATA APP` (pre-existing uncommitted UI changes preserved) |
| Development DB (`DB-DEV`, `.env`) | **Accessible (verified)** | `ep-weathered-frost-bi6gwflo` (`neondb`) |
| Historical Archived DB (`DB-A`, `.env.prod.txt`) | **Accessible (read-only audit complete)** | `ep-gentle-flower-aoym4u09` |
| Active Production DB (`ep-still-block-bifdmum1`) | **Not configured locally** | No `.env.prod.env` file or `ep-still-block-bifdmum1` URL exists in this workspace |
| Railway CLI | **Not installed locally** | `Get-Command railway` returned empty |
| Production Browser (`https://cwpdetailers.in/admin/catalogue`) | **Paused at login screen** | Browser subagent reached `CWP Admin Portal` login (`GET /api/v1/auth/session -> HTTP 401`) |

> **Security Note:** Zero connection strings, credentials, tokens, or customer PII were printed or committed.

---

## 2. Confirmed Root Cause

1. **Why Production shows only 3 services and 4 packages:**
   - Read-only comparison against historical **`DB-A` (`ep-gentle-flower-aoym4u09`)** and [CWP_DCC_OLD_TO_NEW_PACKAGE_MAPPING.md](file:///e:/CWP%20DATA%20APP/CWP_DCC_OLD_TO_NEW_PACKAGE_MAPPING.md) proves that the new production database (`ep-still-block-bifdmum1`) was initialized with the canonical schema and received **only the DCC migration catalogue subset** (`Only Daily Clean`, `Foam Wash (One Time)`, `DCC Only`, `DCC Silver`, `DCC Gold`) plus `Solar Panel Cleaning` and `Car Wash Subscription`.
   - The 4 additional services seeded by `migrations/033_upgrade_legacy_to_brd_v1.sql` (`Car Wash`, `Interior Detailing`, `Exterior Detailing`, `Ceramic Coating`) existed in historical `DB-A` as `active` rows (with 0 direct bookings in `DB-A`) and were **not carried over** into the active production database.
   - It is **not** caused by pagination, hardcoded dropdowns, or frontend hiding.

2. **Confirmed Code & API Defects (Fixed):**
   - `routes/v1/catalogueRouter.js`: Default transactional `GET /api/v1/catalogue/services`, `/packages`, and `/addons` did not exclude `status = 'draft'` or `archived_at IS NOT NULL`. Added strict active/published/non-archived filtering on transactional calls and `?includeInactive=true` support on `/addons`.
   - `admin-react/src/modules/CataloguePage.jsx`: Duplicate `serviceVersionsQuery` and `addonVersionsQuery` omitted `?includeInactive=true` and silently swallowed errors with `.catch(() => ...)`. Now derived directly from `servicesQuery` / `addonsQuery` with `?includeInactive=true`.
   - `admin-react/src/components/NewBookingModal.jsx`: Switched to canonical `isPackageEligible`, `isServiceEligible`, `classifyPackage`, `classifyService`, and `resolveItemPricing` from `admin-react/src/lib/serviceClassification.js`; added price/validity/category option labels, explicit loading/error/Retry/empty states, mixed-package support, and removed developer-facing text.
   - `admin-react/src/modules/CustomerQuickModals.jsx`: Switched to `isPackageEligible` and `resolveItemPricing`, eliminating `base_price`-only `Quote` fallbacks and silent error swallowing.
   - `admin-react/src/modules/CustomersPage.jsx` & `admin-react/src/modules/BookingsPage.jsx`: Wired `packagesLoading`, `servicesLoading`, `catalogueError`, and `onRetryCatalogue` into `NewBookingModal`.

---

## 3. Historical vs DB-DEV Catalogue Reconciliation Matrix

### A. Services

| Service Name | Category | `DB-A` (Archived) | `DB-A` Bookings | `DB-DEV` (`ep-weathered-frost`) | Prod Expected Status | Action / Disposition |
|---|---|---|---:|---|---|---|
| `Daily Car Cleaning` (mapped → `Only Daily Clean`) | `dcc` | Active (`NULL/NULL`) | 8 | Test rows only | Present in Prod | Retain |
| `Car Foam Wash` (mapped → `Foam Wash (One Time)`) | `car_wash` | Active (`NULL/NULL`) | 38 | Test rows only | Present in Prod | Retain |
| `Solar Panel Cleaning` | `solar` | Active (`NULL/NULL`) | 1 | Active (canonical) | Present in Prod | Retain |
| `Car Wash` | `car_wash` | Active (`₹600 / ₹700`) | 0 | Not present | Missing | **Owner decision:** Confirm if distinct from `Foam Wash (One Time)` |
| `Interior Detailing` | `detailing` | Active (`₹1,499 / ₹1,799`) | 0 | Not present | Missing | **Owner decision:** Confirm current pricing & duration before restoring as published |
| `Exterior Detailing` | `detailing` | Active (`₹1,499 / ₹1,799`) | 0 | Not present | Missing | **Owner decision:** Confirm current pricing & duration before restoring as published |
| `Ceramic Coating` | `detailing` | Active (`₹11,999 / ₹13,999`) | 0 | Not present | Missing | **Owner decision:** Confirm current pricing & duration before restoring as published |

### B. Packages

| Package Name | Validity | `DB-A` (Archived) | `DB-A` Bookings | `DB-DEV` | Prod (Reported) | Action / Disposition |
|---|---|---|---:|---|---|---|
| `Daily Car Cleaning Only` → `DCC Only` | 30 days | Active (`₹1,200 / ₹1,200`) | 6 | Test rows | Present | Retain |
| `Daily Car Cleaning + 1 Wash` → `DCC Silver` | 30 days | Active (`₹1,300 / ₹1,600`) | 7 | Test rows | Present | Retain |
| `Daily Car Cleaning + 2 Wash` → `DCC Gold` | 30 days | Active (`₹1,600 / ₹1,900`) | 32 | Test rows | Present | Retain |
| `Car Wash Subscription ( 5 Seater)` | 180 days | Active (`₹1,600 / ₹1,900`, 1× Foam Wash) | 1 | Test rows | Prod shows `Car Wash Subscription (30 days)` | **Owner decision:** Confirm 30d vs 180d & wash count |
| `SOLAR CLEAN HMC(6)` | 183 days | Draft (6 monthly visits) | 0 | `6-Month Solar AMC` (180d, active) | Verify in live UI | Verify via `solar_plan_slabs` |
| `Solar Cleaning AMC(12)` | 365 days | Draft (12 monthly visits) | 0 | `12-Month Annual Solar AMC` (365d, active) | Verify in live UI | Verify via `solar_plan_slabs` |

### C. Add-ons & Solar Pricing

- **Add-ons:** `DB-A` had **0** rows. `DB-DEV` has **15** rows (all test fixtures; **2** active, **13** draft).
- **Solar Pricing Source of Truth (Phase D — Resolved):**
  - `public.solar_plan_slabs` (linked to `service_versions` / `package_versions`) is the **single canonical Solar pricing table** (13 rows in `DB-DEV`).
  - `public.solar_pricing_tiers` is the **legacy table** (0 rows in `DB-DEV`, 3 legacy mig-033 rows in `DB-A`: 1–20 @ ₹35, 21–50 @ ₹30, 51+ @ ₹25). **Do not duplicate records into `solar_pricing_tiers`.**
  - *Follow-up gap noted:* `admin-react/src/modules/CustomerFormDialog.jsx` line 300 still calls `/api/v1/catalogue/solar-pricing-tiers` for indicative onboarding previews.

### D. `DB-DEV` Post-Fix API Counts (`ep-weathered-frost-bi6gwflo`)

| Entity | Admin (`?includeInactive=true`) | Transactional Default | Drafts / Archived Leaked |
|---|---:|---:|---:|
| Services | 45 | 15 | **0** |
| Packages | 27 | 5 | **0** |
| Add-ons | 15 | 2 | **0** |

---

## 4. Verification Results

- **`npm run build:admin`:** Passed (`vite build` succeeded in 4.77s).
- **`node --env-file=.env tests/test_customer_onboarding_catalogue.js`:** Passed (5/5 test groups).
- **DB-DEV catalogue router check:** Confirmed 0 draft/archived leakage on transactional endpoints.
- **`npm test`:** Passed (exit code `0`, 1m23s) across all backend/security/MCP suites.

---

## 5. Remaining Blockers & Owner Action Needed

1. **Production Browser Login:** Sign in to `https://cwpdetailers.in/admin/catalogue` in the open browser pane so the browser subagent can complete read-only inspection of `/admin/catalogue`, `/admin/pricing`, and `/admin/solar`.
2. **Active Production DB Access (`ep-still-block-bifdmum1`):** No `.env.prod.env` URL or Railway CLI is available locally. Provide access if you want direct SQL reconciliation and idempotent restoration migration execution against active production.
3. **Owner Commercial Review Register (No Guessed Pricing):**
   - Confirm whether `Interior Detailing` (DB-A: ₹1,499/₹1,799), `Exterior Detailing` (DB-A: ₹1,499/₹1,799), `Ceramic Coating` (DB-A: ₹11,999/₹13,999), and `Car Wash` (DB-A: ₹600/₹700) should be restored as **active/published** or **draft**, and confirm their default service durations (minutes).
   - Confirm whether `Car Wash Subscription` should stay `30 days` or include a `180 days` variant.
4. **Git Commit / Push Hold:** Pre-existing uncommitted changes exist in unrelated `admin-react/src/` files and `public/admin-react/` was rebuilt with those changes in the tree. Confirm whether to commit only the catalogue files (without rebuilding over unrelated changes) or include the pending UI fixes together.
