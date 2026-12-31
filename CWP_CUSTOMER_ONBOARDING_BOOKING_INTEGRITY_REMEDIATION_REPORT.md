# CWP — P0 Customer Onboarding, Service Purchase & Booking Lifecycle Remediation Report

**Date (`Asia/Kolkata`):** 2026-12-31  
**Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` (`E:\CWP DATA APP`, branch `main`, base HEAD `7b6c833302e48945cf02e9f0d70333b8757d3574`)  
**DB-DEV Verified:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`  
**Production Safety:** Active production (`ep-still-block-bifdmum1` / Railway `CWP DETAILERS PROD` `b235e7c0-a6bf-4940-9196-fbade39540c4`) was **NOT** modified; `.env.prod*` was **NOT** opened or read per `AGENTS.md`.

---

## 1. Executive Summary

A P0 operational integrity defect in the CWP Admin Portal (`/admin/customers` → **Add New Customer** 5-step wizard) allowed administrators to select services or packages in Step 3, configure operations in Step 4, and complete Step 5 while **no booking, contract, or service job was ever created automatically**. The wizard previously persisted only customer profile fields (`profileOnly: true`) and text preference notes, then attempted a fragile secondary handoff into `NewBookingModal` only if the admin clicked a separate button and manually completed a second 3-step modal.

In addition, seven compounding defects were identified across solar pricing, multi-asset mapping, Customer 360 visibility, timezone handling, and deletion guards. All defects have been permanently remediated using the existing canonical backend services (**zero new DB migrations, zero parallel booking engines**), verified via automated DB-DEV integration tests, `npm test`, `npm run build:admin`, and live Chromium E2E testing reproducing the **Rehmat Tent House** 2-solar-installation scenario.

---

## 2. Production Evidence & Reproduced Behaviour

- **Affected Production Customer:** Rehmat Tent House (`CUST-058`, registered 31 Dec 2026, Varanasi — Badshah Bagh Colony, Fatman Road).
- **Evidence (attached screenshots):**
  - Solar installations: **2**
  - Service locations: **1**
  - Service purchases: **0**
  - Customer bookings: **0**
  - Service appointments & job history: **0**
  - Next service: **No upcoming dated visit recorded**
  - Outstanding: **₹0**
  - `Solar Panel Cleaning` category badge was visible **solely** because `CustomerDetailPanel.jsx` derived that chip from `if (solars.length > 0) set.add('Solar Panel Cleaning')`, creating the misleading appearance of an active solar service.
- **Note on Neon project `tiny-band-64812059`:** Per `AGENTS.md`, `tiny-band-64812059` (`ep-gentle-flower-aoym4u09`) is the **archived/frozen legacy `DB-A`**, not active production. Active production is `CWP MINOR APP NEW PROD` (`dawn-lab-73463951`, `ep-still-block-bifdmum1`), Railway project `CWP DETAILERS PROD` (`b235e7c0-a6bf-4940-9196-fbade39540c4`, latest deploy `7a54ed62-a93f-496b-a34b-053def35f29a`).

---

## 3. Confirmed Root Causes Matrix

| ID | Layer | Confirmed Root Cause | File & Location |
|---|---|---|---|
| **RC-01** | Architecture / Frontend | Step 5 had two ambiguous buttons (`Save Customer` and `Save & Create Booking`). Both called `POST /api/v1/crm/customers` with `profileOnly: true` and only wrote `Preferred Service(s)` / `Preferred Package(s)` into `customers.notes` — **never creating bookings or contracts**. | `admin-react/src/modules/CustomerFormDialog.jsx` |
| **RC-02** | Backend / Solar Asset Label | `adminService.saveCustomer` and `routes/v1/crmRouter.js` (`POST /solar-installations`) dropped `siteLabel` / `site_label`, preventing reliable mapping when a customer has 2+ solar installations. | `services/adminService.js`, `routes/v1/crmRouter.js` |
| **RC-03** | Backend / Solar Pricing | `solar_pricing_tiers` has `0` rows in canonical catalogue; solar rates live in `solar_plan_slabs` linked to `service_versions` / `package_versions`. `bookingLifecycleService.createAtomicOneTimeBooking` and `createBooking` only queried `calculateSolarQuote` (`solar_pricing_tiers`), causing solar bookings to price as `₹0`. | `services/bookingLifecycleService.js`, `routes/v1/catalogueRouter.js`, `admin-react/src/lib/serviceClassification.js` |
| **RC-04** | Backend / CRM Delete Guard | `crmService.deleteSolarInstallationGuarded` queried nonexistent column `solar_installation_id` instead of `solar_id` on `public.bookings`, `public.service_jobs`, and `payments` join. | `services/crmService.js:519-525` |
| **RC-05** | Customer 360 / Solar AMC | `GET /api/v1/crm/customers/:id/profile` omitted `public.work_occurrences`, so scheduled Solar AMC visits were invisible in Customer 360. | `routes/v1/crmRouter.js`, `admin-react/src/modules/CustomerDetailPanel.jsx` |
| **RC-06** | Customer 360 / UI Truthfulness | `CustomerDetailPanel.jsx` displayed `Solar Panel Cleaning` badge whenever `solars.length > 0` (even with 0 bookings), omitted `Pending scheduling` / `Pending assignment` badges, showed `Booking` instead of `b.service_name` in Overview, and sliced UTC ISO strings in `safeIsoDay()` (marking **today's** IST visit as overdue). | `admin-react/src/modules/CustomerDetailPanel.jsx` |
| **RC-07** | Step 5 Display | `CustomerFormDialog.jsx` Step 5 read `primaryLocationDraft.housePlotNo` / `localityArea` instead of canonical `houseUnitDetails` / `buildingSociety` / `locality`, always displaying `Configured`. | `admin-react/src/modules/CustomerFormDialog.jsx` |
| **RC-08** | Backend / Asset Match on Replay | Initial draft of `resolveAssetForItem` checked positional `solarIdx`/`vehicleIdx` before `solarSiteLabel`/`vehicleRegistrationNo`, which caused `IDEMPOTENCY_CONFLICT` if an unused asset was deleted before replay. Fixed to prioritize label/registration match. | `services/customerOnboardingService.js` |

---

## 4. Previous vs Corrected Request Lifecycle

- **Previous (broken):**  
  `Step 1–5` → `POST /api/v1/crm/customers (profileOnly: true)` → writes `Preferred Service(s)` to `notes` → closes dialog → *optional* second manual `NewBookingModal` → often abandoned or never completed → Customer 360 shows **0 bookings, 0 purchases, 0 jobs**.
- **Corrected (canonical orchestration):**  
  `Step 1–5` → **`POST /api/v1/crm/customers/onboard`** (`onboardingKey` + structured `customerData` + `solarInstallations[]` + `items[]`):
  1. Creates customer + locations + vehicles + solar installations **once per `onboardingKey`** (idempotent replay via `CUSTOMER_ONBOARDING_STARTED` audit lookup).
  2. Executes each confirmed item through **existing canonical services**:
     - One-time car wash / detailing / one-time solar → `bookingLifecycleService.createAtomicOneTimeBooking` (creates `bookings` + `booking_consumables` + `purchase_snapshots` + `entitlement_accounts` + `service_jobs` atomically, `payment_status='unpaid'`).
     - Solar AMC package (published `package_versions` + `solar_plan_slabs`) → `pricingService.calculateQuote` → `solar_quotes` → `solarContractLifecycleService.createContractFromQuote` → `activateSolarContract` (creates `contracts` + `entitlement_accounts` + `work_occurrences`, `issueAdvanceInvoice: false` so no premature invoice is issued).
     - Vehicle package / DCC subscription / recurring car wash → `bookingLifecycleService.createBooking`.
  3. Returns **explicit per-item persisted results** (`status`, `entityType`, `entityId`, `reference`, `assetId`, `assetLabel`, `schedulingStatus`, `assignmentStatus`, `totalAmount`, `financialStatus`, `error`, `errorCode`, `retryable`).
  4. Displays a **Verified Post-Submission Confirmation Screen** in Step 5 with real server-generated references (`BK-XXXXXXXX` / `SOL-...`).
  5. On partial failure, displays `"Customer created successfully. N service booking(s) could not be created."` and provides **`Retry Failed (N)`** calling `POST /api/v1/crm/customers/:id/onboard-items` (retries **only** failed items; never duplicates customer, assets, or succeeded bookings).
  6. Clicking **`Open Customer 360`** refreshes directory & Customer 360 immediately with no manual browser reload required.

---

## 5. Files Modified & Created

| File | Summary of Changes |
|---|---|
| `services/customerOnboardingService.js` | **New** canonical onboarding orchestration service with `onboardingKey` idempotency, per-item `idempotencyKey`, canonical service routing, `toIsoYmd` IST date formatting, label/reg-first asset resolution, and safe partial-failure retry (`onboardItemsForExistingCustomer`). |
| `routes/v1/crmRouter.js` | Added `POST /api/v1/crm/customers/onboard` and `POST /api/v1/crm/customers/:id/onboard-items` (RBAC: `crm.customers.write` + `ops.bookings.manage` when items exist); added `siteLabel` passthrough on `/solar-installations`; added `workOccurrences` to `GET /customers/:id/profile`. |
| `routes/v1/catalogueRouter.js` | Attached active `solar_slabs` from `public.solar_plan_slabs` for published `service_versions` and `package_versions` on `GET /services` and `GET /packages`. |
| `services/bookingLifecycleService.js` | Added canonical `solar_plan_slabs` pricing fallback (including `NEGOTIATED_QUOTE_REQUIRED` guard for 101+ panel sites) in both `createAtomicOneTimeBooking` and `createBooking`. |
| `services/adminService.js` | Persisted `siteLabel` / `site_label` when creating solar installations during `saveCustomer`. |
| `services/crmService.js` | Fixed `deleteSolarInstallationGuarded` column mismatch (`solar_installation_id` → `solar_id`). |
| `admin-react/src/lib/serviceClassification.js` | Updated `resolveItemPricing` to evaluate canonical `item.solar_slabs` + `min_visit_charge` and surface `Site survey / custom quote` for negotiated-quote slabs. |
| `admin-react/src/modules/CustomerFormDialog.jsx` | Wired `Save & Confirm Bookings (N)` + `Save Profile Only` (when items selected) / `Save Customer` (when none); fixed Step 5 address fields (`houseUnitDetails`, `buildingSociety`, `locality`); added asset mapping & date preview per item; added **Verified Post-Submission Confirmation Screen** with **`Retry Failed`** and **`Open Customer 360`**. |
| `admin-react/src/modules/CustomersPage.jsx` | Updated `handleSavedCustomer` to refresh `bookingRefreshVersion` on `onboarded: true` and show accurate toast message. |
| `admin-react/src/modules/CustomerDetailPanel.jsx` | Added `workOccurrences` to Overview / Next Service / Attention / Bookings & visits; fixed `safeIsoDay()` IST conversion; derived `Solar Panel Cleaning` badge only from real bookings/contracts (not bare assets); added `Pending scheduling` / `Pending assignment` / `Pending slot` badges; added `site_label` support in Solar modal & cards; displayed `b.service_name` in Active bookings & contracts; added explicit Retry button for finance balance errors. |
| `tests/test_customer_onboarding_booking_integrity.js` | **New** DB-DEV end-to-end integration test suite covering T01–T10, T12, T14–T16, T18, T21, T27, T30, and RC-07. |

---

## 6. Database & Schema Changes

- **Zero migrations required.** All persistence uses the existing canonical schema (`customers`, `service_locations`, `vehicles`, `solar_installations`, `bookings`, `booking_consumables`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`, `service_jobs`, `contracts`, `contract_events`, `solar_quotes`, `work_occurrences`, `audit_logs`).
- Backward compatible with existing production data and existing standalone booking workflows (`NewBookingModal`).

---

## 7. Verification Results

### A. Build & Syntax
- `node --check` on all 6 modified/created backend files: **PASS**
- `npm run build:admin`: **PASS** (`vite build` succeeded cleanly in `5.77s`; rebuilt bundle under `public/admin-react/`)

### B. Automated Tests (`DB-DEV`: `ep-weathered-frost-bi6gwflo`)
- `node tests/test_customer_onboarding_catalogue.js`: **5/5 PASS**
- `node tests/test_customer_onboarding_booking_integrity.js`: **ALL PASS**
  - ✅ T01: Customer-only registration creates zero bookings
  - ✅ T02/T07/T12/T14/T21/T27: 2-solar Rehmat scenario booked accurately on Site #2 (`Warehouse Shed`, 20 panels, `₹1,200`, `pending_scheduling`, `pending_assignment`, `unpaid`)
  - ✅ T16/T30: Idempotent onboarding replay creates zero duplicate customers/bookings
  - ✅ RC-07: `deleteSolarInstallationGuarded` uses `solar_id` cleanly (unused deleted, used blocked)
  - ✅ T03/T04/T08/T09/T10: Mixed car wash (vehicle #2) + 12-Month Solar AMC (contract + 4 `work_occurrences`)
  - ✅ T15/T18: Partial failure reports exact created vs failed per operation (150-panel negotiated quote guard)
  - ✅ T05/T06: DCC subscription and Car Wash package bookings persisted
  - ✅ Customer 360 data check: `work_occurrences` persisted for Solar AMC contract
- `npm test`: **100% PASS** (legal pages, Phase 1 closure, connection resolver, DB guard, startup safety, migration safety, command centre, integration contracts, staff auth, B9.6, B9.7, AI governance, AI owner security, and all AI MCP/BI suites)

### C. Live Chromium Browser Verification (`http://localhost:3005/admin/customers`)
Reproduced the Rehmat Tent House flow end-to-end in headless Chromium against `DB-DEV`:
- Step 1 → Step 2 (added `Main Hall Roof` 5 panels / 2.5 kW + `Warehouse Shed` 20 panels / 10.8 kW) → Step 3 (selected `Solar Panel Cleaning`, chose `Warehouse Shed` in **Target Solar Site**) → Step 4 (verified `Solar Cleaning Operations` shown and `DCC Operational Route` hidden) → Step 5 (verified real address, both solar sites, `Booking: Solar Panel Cleaning`, `Warehouse Shed (20 panels)`, `₹1,200 / visit (20 panels)`).
- Submitted **`Save & Confirm Bookings (1)`** → `POST /api/v1/crm/customers/onboard` returned **`201 Created`**:
  - `customerCode`: `CUST-132`
  - `reference`: **`BK-2DDA4BC4`**
  - `entityType`: `booking`, `status`: `created`
  - `assetLabel`: `Warehouse Shed (20 panels)`
  - `schedulingStatus`: `pending_scheduling`, `assignmentStatus`: `pending_assignment`
  - `totalAmount`: `1200`, `financialStatus`: `unpaid`
- Clicked **`Open Customer 360`** → verified **immediate** display (no reload) of `Solar Panel Cleaning [BK-2DDA4BC4]`, `Solar (20 panels) · ₹1,200`, `Pending scheduling`, `Pending assignment`, and `Service appointments & job history (1) · Pending slot · Unassigned`.
- Checked mobile viewport (**390×844**): **0 horizontal overflow**, clean wrapping.
- Refreshed browser directly to `/admin/customers?customerId=...&tab=overview`: verified `Solar installations: 2`, `Service purchases: 1`, `Locations: 1`, `Outstanding: ₹1,200`, `Service progress: 0 / 1`.
- Screenshots saved to `test-results/onboarding-e2e/` (`01`–`07`).
- Console errors: `0` post-login (1 expected pre-login `401 GET /api/v1/auth/session` probe before sign-in).

---

## 8. Staff PWA & Android APK Impact

- **No changes required** in `staff-react/` or the Android APK.
- Bookings created via `POST /api/v1/crm/customers/onboard` write directly into the exact canonical `public.bookings`, `public.service_jobs`, and `public.work_occurrences` tables read by Staff PWA and Android APK (`GET /api/v1/workforce/me/solar-visits`, `GET /api/v1/workforce/me/history`, `/api/v1/bookings/special-jobs/*`). Unassigned jobs remain hidden from staff queues until assigned.

---

## 9. Historical Investigation & Rehmat Tent House (`CUST-058`) Recovery Proposal

- **DB-DEV check:** Zero `customers` rows with `notes ILIKE '%Preferred%'` exist in `DB-DEV` (`CUST-058` in `DB-DEV` is an unrelated synthetic test row `B04-846b8d02-0`).
- **Production (`ep-still-block-bifdmum1`):** Strictly **OFFLINE / NO-TOUCH** under `AGENTS.md` without separate owner authorization.
- **Recommended Owner-Authorized Recovery Steps for Rehmat Tent House (`CUST-058`) in Production:**
  1. Confirm via read-only production query whether `CUST-058` has 0 rows in `bookings`, `contracts`, `service_jobs`, and `work_occurrences` and verify which of the 2 `solar_installations` rows was intended for **Solar Panel Single Cleaning** (and confirm its `panel_count` and whether a scheduled date/time or staff member was requested).
  2. Once confirmed, create the canonical one-time solar booking using **Book a Service** in Customer 360 (or `POST /api/v1/crm/customers/<id>/onboard-items` after deploying this release), **without** duplicating the customer or solar installations.
  3. Do **not** auto-backfill historical customers based solely on `solars.length > 0` or `notes` text tags.

---

## 10. Release Readiness & Rollback

- **Status:** Ready for owner review, commit, push, and Railway deployment.
- **Governance:** Per `AGENTS.md`, `git commit`, `git push`, and production deployment are **owner-reserved** and were not performed. Unrelated working-tree files (`cwp customer data app/`) were left untouched.
- **Rollback Strategy:** Revert the modified frontend/backend files and re-run `npm run build:admin`. Because zero database schema migrations were introduced, rollback requires no DB downgrade.


---

## 11. Supplementary Remediation — Service-Driven Standalone Booking Wizard & Release Closure

**Date (`Asia/Kolkata`):** 2026-12-31  
**Base HEAD / `origin/main`:** `7b6c833302e48945cf02e9f0d70333b8757d3574`

### 11.1 Confirmed Standalone Booking Root Causes (`NewBookingModal.jsx`)

All standalone booking entry points (`BookingsPage.jsx` → **Book a Service**, `CustomersPage.jsx` / Customer 360 → **Book a Service** and **Purchase a Package**) share the single canonical component `admin-react/src/components/NewBookingModal.jsx`. Forensic inspection reproduced and confirmed:

1. **Premature mandatory Vehicle selector:** Clicking **Book an Individual Service** hardcoded `assetType: 'vehicle'`, so Step 1 forced a mandatory `Vehicle` dropdown (`"No vehicles registered"`) **before** any service was selected, completely blocking solar-only customers (0 vehicles, 2 solar sites) such as Rehmat Tent House.
2. **Solar excluded from one-time service list:** `oneTimeServices` filtered out `cls.domain === 'solar'`.
3. **Missing `solarId` handoff & branch ordering:** `oneTimeBookingMutation` did not send `solarId` to `POST /api/v1/bookings/create-one-time`, and `handleSubmit` blocked `one_time` solar bookings at `if (!form.vehicleId)`.
4. **Solar pricing missing in standalone wizard:** `servicePriceMeta` passed only `{ kind: 'service', vehicle: selectedVehicle }` to `resolveItemPricing` — never `solar: selectedSolar`.
5. **Timed slot unconditionally required:** `scheduleError` blocked untimed one-time solar bookings even though `createAtomicOneTimeBooking` supports `Pending scheduling`.
6. **Premature auto-submit on Step 2 → Step 3 (caught by Playwright):** The Step 2 `Continue` button and Step 3 `Confirm One-Time Booking` (`type="submit"`) button shared the same DOM slot without React `key` props, causing React to reuse the node and auto-submit on click.

### 11.2 Changes Applied (`admin-react/src/components/NewBookingModal.jsx`)

- **Service-driven Step 1 (`Customer, service & asset`):** Shows **Individual Service** selector immediately after selecting a customer (including `Solar Panel Cleaning`). Dynamically resolves `effectiveAssetType = classifyService(selectedService).assetType`, clears incompatible asset/location/slot/staff state on service change, and shows **only** the applicable asset dropdown (`Solar Installation` for solar, `Vehicle` for car wash/detailing, none before service selection).
- **Dynamic Step 2 (`Operations & schedule`):** Resolves canonical `solar_plan_slabs` price against the selected solar installation (or seater price against the selected vehicle), displays `Site survey / custom quote` and blocks confirmation for negotiated-quote solar sites (101+ panels), and makes time slots optional for one-time solar (`Pending scheduling`).
- **Accurate Step 3 (`Review & confirm`):** Displays Customer, Target Asset (site label + panels + kW or vehicle reg), Service Address, Offering, Date (IST), Appointment Time (`Pending scheduling` if untimed), Staff (`Pending assignment` if unassigned), Verified Estimate, and Payment Status (`Unpaid`).
- **Safe button keys & submission:** Added `key="bk-continue-btn"` (`type="button"`) and `key="bk-confirm-btn"` (`type="submit"`) to prevent premature submission; wired `solarId` / `vehicleId` cleanly in `oneTimeBookingMutation` and invalidated `['customer-profile', form.customerId]` on success.
- **No unnecessary refactor:** Zero changes to `CustomerFormDialog.jsx` or backend migrations.

### 11.3 Additional Verification Evidence (`DB-DEV`: `ep-weathered-frost-bi6gwflo`)

- **`node tests/test_onboarding_concurrency_and_solar_standalone.js`:** **ALL PASS**
  - ✅ **PASS A (True Concurrency):** 3 simultaneous `Promise.all` calls to `createAtomicOneTimeBooking` with the same `idempotencyKey` produced strictly `1` booking, `1` `service_jobs` row, `1` `purchase_snapshots` row, and `1` `entitlement_accounts` row (2 of 3 returned `idempotentReplay: true`).
  - ✅ **PASS B (Staff Isolation):** Assigned solar job is visible to the assigned staff member (`service_category = 'solar'`, exact `solar_id`) and returns `0` rows for unauthorized staff.
  - ✅ **PASS C (Partial Failure + Recoverable Retry):** Missing solar site returned `SOLAR_ASSET_REQUIRED` (`retryable: true`) while car wash succeeded; after adding a 10-panel solar site, `onboardItemsForExistingCustomer` created **only** the failed solar booking (`10 × ₹60 = ₹600 → min_visit_charge floor ₹800`, total `2` bookings, `0` duplicates).
  - ✅ **PASS D:** Cross-customer `solarId` mismatch rejected server-side (`400`).
  - ✅ **PASS E:** Vehicle one-time service without `vehicleId` still rejected server-side (`400`).
- **Customer 360 terminology note:** For a one-time solar cleaning booking, `createAtomicOneTimeBooking` intentionally writes 1 canonical `purchase_snapshots` + `entitlement_accounts` row (`qty = 1`, consumed on job completion), which Customer 360 counts under `Service purchases: 1` (while displaying it as a `Booking`, never a package/AMC contract).
- **Playwright Standalone Solar E2E (`verify_standalone_solar_e2e.js`):** **PASS**
  - Seeded `CUST-139` (`0` vehicles, `2` solar sites: `Main Hall Roof` 5 panels / 2.5 kW, `Warehouse Shed` 20 panels / 10.8 kW).
  - Verified NO `Vehicle` dropdown before service selection → switching to car wash shows `Vehicle` → switching to `Solar Panel Cleaning` replaces `Vehicle` with `Solar Installation`.
  - Selected `Warehouse Shed`, verified Step 2 shows **`₹1,200 / visit (20 panels)`** and optional slot note, Step 3 shows complete Review table without premature submit, and submitting returned **`201`** (`bookingId: 39d98abb-4a51-4276-931e-4c99fc359ddb`, `solar_id: da6feaeb-088d-49e6-b878-08f793451a04`, `total_amount: 1200`, `payment_status: 'unpaid'`).
  - Verified immediate persistence in Customer 360 (`BK-39D98ABB`, `Solar (20 panels) · ₹1,200`, `Pending scheduling`, `Pending assignment`).
  - **Responsive overflow check (7/7 PASS):** `320×700`, `360×740`, `390×844`, `768×1024`, `1024×768`, `1280×800`, `1440×900` — all `overflow=false`.
  - Screenshots saved in `test-results/standalone-solar-e2e/` (`01`–`05`).
- **Built-in Browser Subagent (`/browser`):** Opened `http://localhost:3005/admin/bookings` (confirmed login screen at `401 /api/v1/auth/session`); did not bypass authentication per policy.
- **`npm run build:admin`:** Passed cleanly (`vite build` in `5.33s`).

### 11.4 Release Readiness

- **Status:** Ready for owner review, commit, push, and Railway deployment.
- **Unchanged governance:** `git commit`, `git push`, Railway deployment, and production data checks/repairs on `CUST-058` remain **owner-reserved** and were not executed.
