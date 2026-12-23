# CWP — Package Engine Verification Report

**Date:** 2026-12-23  
**Environment:** DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`)  
**Production Status:** Untouched / Offline

---

## 1. Root Causes Identified & Repaired

| # | Defect | Root Cause | Resolution |
|---|---|---|---|
| 1 | **Missing DCC service warning in Package Builder** | `[TEST] Daily Car Cleaning` (`SVC-DCC`) in DB-DEV had `category = 'daily_cleaning'` instead of canonical `'dcc'`; `B5C DCC Service` rows had `category = NULL`. | Added `migrations/082_canonical_service_categories.sql` (applied on DB-DEV via `DB_DEV_DATABASE_URL_UNPOOLED`) and canonicalized category reads/writes in `catalogRepo.js` + `catalogueRouter.js`. |
| 2 | **Packages list stripped `items`, category badges & retired packages** | `GET /api/v1/catalogue/packages` queried raw `public.packages` with `WHERE is_active = TRUE` and never joined `public.package_items`, causing Edit to lose rows and Archive to fail. | Updated `GET /api/v1/catalogue/packages` to hydrate all rows via `catalogRepo.hydratePackages()`, attach `versions`, and honor `?includeInactive=true`. |
| 3 | **Auto-preselection of first service / package** | `Add Service` preselected `activeServices[0]`, `Edit Package` fell back to `activeServices[0]`, and `New Draft Version` preselected `packages[0]`. | Removed all auto-preselection in `PricingPackagesPage.jsx` and `CataloguePage.jsx`. |
| 4 | **Final service row could not be deleted** | Delete button was disabled on the final row. | Enabled removal of all rows including the final row with clear empty-state prompt and pre-save validation. |
| 5 | **Broken add-on cap validation closure & silent frequency coercion** | `catalogRepo.savePackage()` read `arguments[0]?.addons` inside an inner arrow function (always empty) and silently mutated invalid DCC/non-DCC frequencies without syncing `package_versions`. | Destructured `addons` explicitly, rejected invalid/duplicate/missing/inactive services and DCC/non-DCC frequency mismatches with HTTP `400`, and synchronized `packages.status`, `package_items`, and `package_versions.included_services_json` atomically. |
| 6 | **PostgreSQL parameter type deduction error** | `UPDATE public.packages ... status = $8 ... CASE WHEN $8 = 'retired'` failed with `inconsistent types deduced for parameter $8`. | Added explicit `$8::varchar` and `$10::boolean` casts in `catalogRepo.js`. |
| 7 | **Retire button bypassed canonical archive endpoint** | `PricingPackagesPage.jsx` re-POSTed to `packages/upsert` on retire instead of `POST /api/v1/catalogue/packages/:id/archive`. | Switched Retire action to `/api/v1/catalogue/packages/:id/archive` and synced `packages.status = 'retired'`. |
| 8 | **Missing `draft` lifecycle option in Package form** | UI only offered `active` / `retired`. | Added `draft` → `active` → `retired` lifecycle options and synchronized `package_versions.status`. |

---

## 2. Verification Matrix (Executed Against DB-DEV & Chromium)

| Workflow | Verification Method | Result |
|---|---|---|
| Service creation (`dcc`, `car_wash`, `solar`, `detailing`) | `tests/test_package_engine_and_legacy_retirement.js` | **PASS** |
| Service editing (name, prices, duration) | `tests/test_package_engine_and_legacy_retirement.js` | **PASS** |
| Service activation / deactivation (`status` + `is_active` sync) | `tests/test_package_engine_and_legacy_retirement.js` | **PASS** |
| Package creation with no auto-preselected service | Chromium (`pkg_ui_verify.js`) + static check | **PASS** |
| Adding blank / multiple service rows | Chromium (`pkg_ui_verify.js`) | **PASS** |
| Removing individual & final service row | Chromium (`pkg_ui_verify.js`) | **PASS** |
| Validation blocks empty / duplicate / invalid / inactive services | DB-DEV suite + Chromium (`pkg_ui_verify.js`) | **PASS** |
| DCC vs Non-DCC frequency enforcement (`daily`/`alternate` vs `one_time`/`quarterly`/etc.) | `tests/test_package_engine_and_legacy_retirement.js` | **PASS** |
| DCC + Wash combo draft → save → reload → publish → versions synced | `tests/test_package_engine_and_legacy_retirement.js` + Chromium | **PASS** |
| Non-DCC Solar AMC package creation (no car seater price required) | `tests/test_package_engine_and_legacy_retirement.js` | **PASS** |
| Package archive sets `status = 'retired'`, `is_active = false`, retires published version | DB-DEV suite + Chromium | **PASS** |
| Purchase snapshot → entitlement issue → idempotent replay → consume → reverse | `tests/test_package_engine_and_legacy_retirement.js` | **PASS** |
| DCC anniversary cycle clamping (Jan 31 → Feb 27) | `tests/test_package_engine_and_legacy_retirement.js` | **PASS** |
| Catalogue, pricing, solar slabs, add-ons, contract lifecycle, renewal, cancellation & reversal | `test_phase3_catalogue_pricing_entitlements.js`, `test_phase4_booking_calendar_slots.js`, `test_phase5_contracts.js` | **PASS** |
| D-17 cross-city / cross-BU isolation & D-18 staff payroll isolation | `test_phase2_d17_rbac.js` + `test_package_engine_and_legacy_retirement.js` | **PASS** |

---

## 3. Known Limitations & Owner-Dependent Items

- **DB-DEV legacy test packages:** Existing `18` seeded rows in `public.packages` (created prior to this repair with empty `package_items` and `included_services_json = []`) remain in DB-DEV as historical synthetic rows; they now render cleanly without crashing Edit/Archive.
- **Solar Tier / Minimum Billing Values (`D-01`, `D-02`, `D-19`, `D-20`):** `public.solar_pricing_tiers` and `public.solar_plan_slabs` have `0` rows on DB-DEV; quote calculation remains fail-closed pending owner-approved rate cards.
- **GST Tax Matrix (`D-12`) & Refund Thresholds (`D-13`):** Fail-closed guards remain active per `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`.
