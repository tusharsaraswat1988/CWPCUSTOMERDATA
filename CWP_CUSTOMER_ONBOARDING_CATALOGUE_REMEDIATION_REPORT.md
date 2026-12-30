# CWP — Customer Onboarding, Service Catalogue Integration & Dynamic Service Operations Remediation Report

**Date (`Asia/Kolkata`):** 2026-12-30  
**Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` (`E:\CWP DATA APP`, branch `main`)  
**Database Verified:** `DB-DEV` (`ep-weathered-frost-bi6gwflo` / `neondb`)

---

## 1. Original Defects & Confirmed Root Causes

| Defect | Root Cause | Resolution |
|---|---|---|
| **DEF-01**: Standalone services missing from onboarding | `CustomerFormDialog.jsx` only fetched `GET /api/v1/catalogue/packages` and never fetched `GET /api/v1/catalogue/services`. | Added `GET /api/v1/catalogue/services` + `GET /api/v1/catalogue/solar-pricing-tiers` with explicit loading, error, and Retry states; separated **Individual Services** and **Packages & Subscriptions**. |
| **DEF-02**: All packages displayed `Quote` | `CustomerFormDialog.jsx` read `pkg.base_price ?? pkg.price ?? pkg.amount`, ignoring `price_5_seater`, `price_5_plus_seater`, and solar slab tiers. | Added canonical `resolveItemPricing` handling 5-seater, 5+ seater, solar panel-tier floor/rate estimation, and never displaying `₹0` for missing prices. |
| **DEF-03**: Unconditional DCC route selector | Step 4 rendered `Operational Route` whenever `showOps` was true and fetched `/api/v1/ops/routes` unconditionally. | Step 4 (**Service Operations**) now renders domain-specific sections conditionally and fetches `/api/v1/ops/routes` only when `hasDcc` is true. |
| **DEF-04**: Staff selector missing | No staff selector existed in Step 4 of `CustomerFormDialog.jsx`. | Added domain-specific `Preferred Staff` selectors filtered by active employment, `can_dcc` / `can_car_wash` / `can_detailing` / `can_solar`, and BU/City scope (`filterEligibleStaff`), with `Assign later`, loading, error+Retry, and empty-list messaging. |
| **DEF-05**: Service domains mixed | Generic `Operations` step mixed parking/key/route across all service types. | Separated into **Daily Car Cleaning (DCC)**, **Car Wash & Detailing**, and **Solar Cleaning** sections; Solar hides vehicle/route/key fields. |
| **DEF-06**: No booking handoff from onboarding | Onboarding only saved `Preferred Plan(s)` in notes (`profileOnly: true`) with no transition to `NewBookingModal`. | Added **Save Customer** (profile-only, no phantom transactions) and **Save & Create Booking** (saves customer once, preserves `createdCustomerId` on retry, and opens `NewBookingModal` prefilled with sequential queue support for multiple selections). |
| **DEF-07**: Draft/archived items, silent errors, stale preferences, Step 4 submit bug | Draft packages (`status='draft'`) passed `status !== 'archived'`; `.catch(() => {})` hid failures; `Next` -> `Save Customer` (`type="submit"`) in the same DOM slot caused Step 4 `Next` to submit prematurely. | Filtered by `is_active !== false && !archived_at && ['active','published']`, city & effective dates; added explicit error/Retry banners; cleared stale preferences on domain/city change; keyed buttons and used explicit `type="button"` handlers with form submit guard. |

---

## 2. Architecture References Used

- `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)
- `CWP_TARGET_UX_ARCHITECTURE.md`
- `CWP_B10_7_SERVICES_CATALOGUE_ALIGNMENT.md`
- `AGENTS.md` (D-17 RBAC & org containment, DB-DEV safety, React Admin build/verify requirements)

---

## 3. Files Modified & Created

| File | Change Summary |
|---|---|
| `db/repositories/catalogRepo.js` | Extended `hydratePackages` to include `package_type`, `category`, `vehicle_segment`, `pricing_model`, `base_price`, `city_zone_eligibility`, `effective_from`, and `effective_to`. |
| `admin-react/src/lib/serviceClassification.js` | New central service classification, eligibility, canonical pricing, domain union resolver, and staff capability/scope filter (zero package-name string matching). |
| `admin-react/src/modules/CustomerFormDialog.jsx` | Redesigned Step 3 (**Services & Packages**), Step 4 (**Service Operations**), and Step 5 (**Review & Save**), with edit-mode read-only plan summary, stale-state cleanup, error/Retry states, and **Save & Create Booking** handoff. |
| `admin-react/src/components/NewBookingModal.jsx` | Added prefill props (`initialAssetType`, `initialVehicleId`, `initialSolarId`, `initialLocationId`, `initialPackageId`, `initialServiceId`, `initialSolarPlanTarget`, `initialDccStaffId`, `initialNotes`, `handoffQueueMeta`) and customer BU/City staff scoping. |
| `admin-react/src/modules/CustomersPage.jsx` | Wired `handleSavedCustomer` to open `NewBookingModal` with prefilled context and sequential multi-item onboarding booking queue. |
| `tests/test_customer_onboarding_catalogue.js` | Added automated unit + DB-DEV regression test suite covering eligibility, pricing, domain classification, mixed packages, staff filtering, and `catalogRepo.hydratePackages`. |

---

## 4. APIs Reused & Database Changes

- **APIs Reused (no new endpoints or DB migrations required):**
  - `GET /api/v1/catalogue/services`
  - `GET /api/v1/catalogue/packages`
  - `GET /api/v1/catalogue/solar-pricing-tiers`
  - `GET /api/v1/workforce/staff`
  - `GET /api/v1/ops/routes` (fetched only when DCC is applicable)
  - `POST /api/v1/crm/customers` (`profileOnly: true`)
  - `POST /api/v1/crm/solar-installations`
  - Canonical booking handoff via `NewBookingModal` (`POST /api/v1/bookings/create-one-time`, `POST /api/v1/bookings/legacy-create`, Solar quote→contract→activate).
- **Database Changes:** None (zero migrations required; existing canonical schema and `hydratePackages` projection reused).

---

## 5. Build, Test & Live Browser Verification Results

- **`npm run build:admin`**: Passed (`vite build` succeeded cleanly).
- **`node tests/test_customer_onboarding_catalogue.js`**: All 5 test groups passed (eligibility, pricing, domain classification, staff filtering, DB-DEV `hydratePackages`).
- **`npm test`**: Full suite passed (including Phase 1 closure, connection resolver, DB guard, startup safety, migration safety, command centre, integration contracts, staff auth, B9.6, B9.7, AI governance, and MCP tests).
- **Live Browser Verification (`http://localhost:3005/admin/customers`)**:
  - Verified Step 1 → Step 2 → Step 3 (**Individual Services (15)** & **Packages & Subscriptions (5)** with real prices) → Step 4 (**Car Wash** hides DCC Route and shows eligible Car Wash staff; **Solar** shows Solar Operations and hides DCC Route/vehicle fields) → Step 5 (**Review & Save** with **Save Customer** & **Save & Create Booking**, zero premature submit) → **Save & Create Booking** opens `NewBookingModal` prefilled with customer, vehicle, location, and `serviceId`.
  - Verified 1280×800 desktop and 390×844 mobile layouts with 0 horizontal overflow, 0 console errors, and 0 failed network requests (`>= 400`).

---

## 6. Known Limitations / Follow-ups

- On Step 5 (`Review & Save`), `Primary Service Location` falls back to `Configured` when `CustomerAddressForm` uses `houseNumber` / `locality` keys rather than `housePlotNo` / `localityArea`, and `City` in the Step 5 summary can show `Not specified` if the city list is still refreshing. Both are cosmetic display-only items; the underlying customer record and address save with the exact selected City and address fields.
- Packages in DB-DEV that have zero `package_items` rows and no `category`/`includes_*` flags display `Unresolved items` as designed rather than guessing their operational domain.
