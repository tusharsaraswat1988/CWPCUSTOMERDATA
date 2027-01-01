# ASSET VERIFICATION IMPLEMENTATION REPORT
**Project:** CWP Detailers & Motors – `cwpcustomerdata`  
**Feature:** Unified On-Site Asset Verification & Booking Correction (Vehicle + Solar)  
**Environment:** DEV ONLY (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Git Base Commit:** `main` HEAD `6ef6b39af2fbc92291bb989ff71ec66e7d38e0c7` (`origin/main`: `36d62bc42fda2c1f6df824059788a509dd719b30`)  
**Git Safety:** No `commit`, `push`, `merge`, `tag`, `stash`, `reset`, or production deployment performed. Pre-existing unrelated working-tree changes (AI MCP batch gateway, `migration 126`, etc.) were preserved untouched.

---

## 1. Phase A — Forensic Audit Findings

| Area | Finding | Resolution |
|---|---|---|
| `public.vehicles` schema | `registration_no` was `NOT NULL` with `chk_vehicles_reg_nonempty CHECK (TRIM(registration_no) <> '')` and no verification status/audit columns. | Migration `127_asset_verification.sql` allows `NULL` **only** when `verification_status IN ('pending_registration','exception_pending','pending_review','recheck_required')`, adds `registration_normalized`, `verified_at`, `verified_by`, `last_verification_request_id`, `verification_notes`, `legacy_raw_registration`. |
| Fake placeholder strings | `services/adminService.js` (`generateNextPendingPlate`) and `CustomerFormDialog.jsx` generated artificial strings (`PENDING-1`, `PLATE-PENDING`). | Replaced with clean `registration_no = NULL` + `verification_status = 'pending_registration'`. Multiple distinct pending vehicles per customer are now supported cleanly with distinct UUID asset IDs. |
| **Security Gap (IDOR)** | `POST /api/v1/crm/vehicles` did **not** verify `existingVehicle.customer_id === cust.id` on edit. | Fixed in `routes/v1/crmRouter.js` (returns `403 ASSET_CUSTOMER_MISMATCH` on mismatch). Same ownership guard added to `POST /api/v1/crm/solar-installations`. |
| Booking entry point | `NewBookingModal.jsx` was replaced by `JobBookingAssignmentDialog.jsx` in the active working tree; it lacked inline **Add Vehicle**, pending plate badges, and estimated solar checkbox. | Updated `JobBookingAssignmentDialog.jsx` with inline **Add Vehicle** (`Registration number not available yet`), `Number Plate Pending` / `Verified` / `Recheck` badges, and `Estimated panel count – verify on site` checkbox & badges. |
| Staff App roster & execution | `dccDailyJobsRepo.js`, `serviceJobsRepo.js`, `staffPortalService.js`, and `/me/solar-visits` did not project verification status fields. `JobsPage.jsx` and `StaffSolarVisitsPanel.jsx` had no pre-start verification popups. | Projected verification status across all repos & endpoints (included in roster version hash). Added shared `AssetVerificationModal.jsx` with exact Hindi prompts, live camera proof via `PhotoCaptureField`, plate exception workflow, correction proposals, solar `-`/`+` counter, customer ack/dispute selector, and separate `cleanedPanelCount` vs installed `panel_count`. |
| Evidence Security | `evidenceSecurityService.js` only accepted `dcc_job`, `service_job`, `solar_visit` target types. | Extended both DB constraints and `evidenceSecurityService.js` with `asset_verification` target type and `vehicle_plate_proof`, `vehicle_plate_exception`, `solar_panel_proof` evidence types. |
| Solar Commercial & Finance | No unified queue linking staff-observed solar count changes to server-calculated revised quotes, immutable bills, customer credit balances, or AMC amendments. | Built `public.asset_verification_requests`, `services/assetVerificationService.js`, `routes/v1/assetVerificationRouter.js`, and `admin-react/src/modules/AssetVerificationPage.jsx` reusing `solar_plan_slabs`, `pricingService`, `billing_documents`, `customer_credit_balances`, and `contract_amendments`. |
| DB Transaction Hazard Found | Optional audit/outbox writes inside `withTransaction` used JS `.catch()` without PostgreSQL `SAVEPOINT`, causing aborted transactions on fallback. | Wrapped all optional audit/outbox/history writes in `SAVEPOINT ... RELEASE / ROLLBACK TO SAVEPOINT`. |
| `billing_documents` & `customer_credit_balances` Constraints | Real DB-DEV integration testing caught `invoices_billing_trigger_check` (`'one_time'` / `'adjustment'`) and exact `customer_credit_balances` column names (`excess_credit_generated`, `remaining_unapplied_credit`, `created_by`). | Updated `services/assetVerificationService.js` to match canonical schema strictly. |

---

## 2. Database Snapshot (DB-DEV `ep-weathered-frost-bi6gwflo`, Non-PII Aggregates)

- Total active vehicles audited: **224** (prior to synthetic test cleanup; initial baseline: 230 total / 192 active; 0 blank, 0 `PENDING`-like, 0 `0000`, 124 std Indian, 29 other ending in 4 digits, 8 duplicate normalized groups).
- Solar installations in DEV: **78**; active `solar_plan_slabs`: **13**.
- Migration `127_asset_verification.sql` applied and verified cleanly on `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` (`neondb`), checksum `db28f3df1e59682f`.

---

## 3. Architecture & Lifecycle

```mermaid
flowchart LR
  A["Admin: Pending Plate / Est. Solar"] --> B["Normal Customer Asset & Booking"]
  B --> C["Assigned Staff Job (DCC / Wash / Solar)"]
  C --> D{"Needs Verification?"}
  D -- "Vehicle Pending / Recheck" --> E["Popup: इस गाड़ी का सही रजिस्ट्रेशन नंबर दर्ज करें।"]
  D -- "Solar Est. / Recheck" --> F["Popup: कृपया सोलर पैनल की वास्तविक संख्या जाँच लें।"]
  E -- "Valid Reg + Photo (No Dup)" --> G["Auto-Verify Same vehicles.id"]
  E -- "Exception / Correction / Dup Conflict" --> H["asset_verification_requests Queue"]
  F -- "Unchanged (20 -> 20)" --> I["Confirm Verified (No Bill Change)"]
  F -- "Changed (20 -> 24 / 20 -> 18) + Photo + Reason" --> H
  H --> J["Admin Queue: Approve / Correct / Reject / Recheck"]
  J -- "One-Time Solar (No Bill)" --> K["standard_service_bill (Idempotent)"]
  J -- "One-Time Solar (Issued Bill, Δ > 0)" --> L["Debit commercial_adjustment_note"]
  J -- "One-Time Solar (Paid Bill, Δ < 0)" --> M["Credit Note + customer_credit_balances"]
  J -- "Active Solar AMC" --> N["contract_amendments Proposal -> Explicit Apply"]
```

---

## 4. API Contracts

### Admin / Scoped (`/api/v1/asset-verifications`)
- `GET  /summary` — KPI counts (`pending_review`, `conflict_review`, `vehicle_pending`, `solar_pending`, `approved`, `pendingVehiclesTotal`, `estimatedSolarTotal`)
- `GET  /reconciliation/vehicles` — Non-destructive legacy vehicle audit report (counts + categorized candidates)
- `GET  /` — Unified queue listing with filters (`status`, `assetType`, `search`, `limit`, `offset`) & D-17 BU/City scoping
- `GET  /:id` — Single request detail
- `POST /:id/review` — `approve` | `correct_and_approve` | `reject` | `recheck` with optimistic `expectedRevision` & idempotency
- `POST /assets/:assetType/:assetId/flag-recheck` — Flag existing vehicle or solar installation for recheck at next assigned job
- `POST /solar/quote-preview` — Server-authoritative revised quote calculation from canonical `solar_plan_slabs` / `pricingService`
- `POST /contracts/:contractId/amendment-apply` — Explicit authorized application of a proposed Solar AMC amendment

### Staff Self-Scope (`/api/v1/workforce/me/asset-verifications`, D-18 zero payroll)
- `GET  /` — Staff member's own submitted verification requests only
- `POST /vehicle` — Assigned-job vehicle plate capture, plate-unavailable exception, or correction proposal (`409` on same-customer duplicate; cross-customer conflict queued **without** leaking other customer's identity)
- `POST /solar` — Assigned-job/visit solar panel count confirm/change with customer acknowledgment/refusal/dispute status

---

## 5. Files Created / Modified

### New Files
- `migrations/127_asset_verification.sql`
- `services/assetVerificationService.js`
- `routes/v1/assetVerificationRouter.js`
- `admin-react/src/modules/AssetVerificationPage.jsx`
- `staff-react/src/components/AssetVerificationModal.jsx`
- `tests/test_asset_verification_dev.js`

### Modified Files
- `routes/v1/router.js` (mounted `/api/v1/asset-verifications`)
- `routes/v1/crmRouter.js` (ownership IDOR fix + nullable pending plate + solar `isEstimated`)
- `routes/v1/bookingsRouter.js` (projected verification fields + `verificationPending=true` filter)
- `routes/v1/workforceRouter.js` (projected solar verification fields + `/me/asset-verifications` endpoints)
- `db/repositories/vehiclesRepo.js` (nullable pending reg + normalized lookup/uniqueness)
- `db/repositories/solarInstallationsRepo.js` (`isEstimated` + `verificationStatus`)
- `db/repositories/dccDailyJobsRepo.js` (projected `vehicle_verification_status`)
- `db/repositories/serviceJobsRepo.js` (projected vehicle & solar verification fields)
- `services/adminService.js` (removed artificial `PENDING-1` generation)
- `services/bookingLifecycleService.js` (estimated solar booking → `provisional_estimate`)
- `services/evidenceSecurityService.js` (added `asset_verification` evidence types)
- `services/solarContractLifecycleService.js` (`cleaned_panel_count` + `panel_access_exception`)
- `services/specialJobsService.js` (`cleaned_panel_count` + `panel_access_exception`)
- `services/staffPortalService.js` (roster projection + version hash + non-"Guest" display)
- `admin-react/src/shell/routeRegistry.js` (added `/asset-verification`)
- `admin-react/src/modules/CustomerFormDialog.jsx` (consistent checkbox, removed `'PLATE-PENDING'`, solar estimate checkbox)
- `admin-react/src/modules/CustomerQuickModals.jsx` (pending plate + recheck checkbox)
- `admin-react/src/modules/CustomerDetailPanel.jsx` (vehicle & solar verification badges)
- `admin-react/src/modules/BookingsPage.jsx` (`Number Plate Pending` & `Est. – Verify` badges)
- `admin-react/src/components/JobBookingAssignmentDialog.jsx` (inline **Add Vehicle** + pending/verified/estimated badges)
- `staff-react/src/lib/i18n.jsx` (English + Hindi verification keys)
- `staff-react/src/modules/JobsPage.jsx` (pre-start verification popups for DCC + Special Jobs + correction links)
- `staff-react/src/modules/StaffSolarVisitsPanel.jsx` (pre-start solar popup + separate installed vs cleaned panel note)

---

## 6. Build, Security & Test Verification Evidence

| Command / Suite | Target | Result |
|---|---|---|
| `npm run build:admin` | Admin React Vite bundle | **PASS** (0 errors, built in 3.91s; `AssetVerificationPage-DCZchYpa.js` emitted) |
| `npm run build:staff` | Staff React i18n check + Vite bundle | **PASS** (`Staff translation encoding check passed`, 0 errors, 1.24s) |
| `npm run typecheck:staff` | Staff JS/TS type check | **PASS** (0 errors) |
| `node tests/test_wp02_staff_me_today_auth.js` | Staff Auth / IDOR / CSRF | **PASS** (`7 passed, 0 failed`) |
| `node tests/test_b10_7_display_pin_security.js` | PIN serialization hygiene | **PASS** (`3 passed, 0 failed`) |
| `node tests/test_db_guard_security.js` | DB environment safety guard | **PASS** (`16 passed, 0 failed`) |
| `npm run test:staff` (unit subset) | Evidence, device, tracking, i18n | **25 passed, 1 pre-existing fail** (`sharp` native binary unavailable on Windows in `evidence-capture-security.test.js:288`) |
| `node tests/test_asset_verification_dev.js` | Real DB-DEV (`ep-weathered-frost-bi6gwflo`) | **PASS (`12 passed, 0 failed`)** |
| Playwright Chromium E2E (`server.js` + DB-DEV) | Admin 1440×900 & 390×844 + Staff 390×844 | **PASS** (0 page errors; 2 expected unauth 401 session probe logs before login) |

### Captured Screenshots (Artifact Directory)
- `e2e_admin_entry.png`
- `e2e_admin_asset_verification_desktop.png` (1440×900)
- `e2e_admin_asset_verification_mobile.png` (390×844)
- `e2e_admin_bookings_desktop.png`
- `e2e_staff_mobile.png` (390×844)

---

## 7. Release Risk, Rollback & Production Readiness Verdict

- **Production Readiness Verdict:** **HOLD (Pending Separate Owner Review & Release Authorization)**
  - DEV schema migration, backend services, API routes, Admin Portal queue/forms, Staff App verification popups, builds, security checks, and headless Chromium checks are implemented cleanly in DEV.
  - Remaining pre-production gates required before authorizing production rollout:
    1. Separate owner review of `migrations/127_asset_verification.sql` and production read-only backup before applying to production (`ep-still-block-bifdmum1` remains strictly untouched).
    2. Interactive authenticated QA walkthrough in Staff App with real mobile camera capture for `vehicle_plate_proof` & `solar_panel_proof` and `sharp` binary verification in Linux production runtime.
    3. Clean separation of pre-existing uncommitted AI MCP batch gateway changes prior to committing/deploying.
- **Rollback Plan:**
  - Feature is additive: revert application code to stop invoking `/api/v1/asset-verifications` and `/me/asset-verifications`. New nullable/defaulted columns and `asset_verification_requests` table do not break existing readers or historical records. Do **not** drop `legacy_raw_registration` or `asset_verification_requests` during rollback to preserve full auditability.

---

## 8. Final DEV Acceptance & Release-Readiness Audit

**Audit Date:** 2027-01-01  
**Environment:** Strictly DEV (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`). Production (`.env.prod*`, `ep-still-block-bifdmum1`), Railway, and live customer records untouched. Zero `git commit` / `push` / `merge` / `stash` / `reset` performed.

### 8.1 Git Base & Migration Numbering Audit
- **Local `HEAD`:** `6ef6b39af2fbc92291bb989ff71ec66e7d38e0c7` (`docs(dcc): append §M production release & acceptance verification report`)
- **`origin/main` Head (at final fetch):** `55ae6ee289879232f8ff23cd997a715394c54982` (`fix(bookings): streamline New Booking UX, auto-select single asset, show active DCC plans & gate staff list by service`)
  - Supersedes prior reviewed base `1e56f7c6bc9289324789ac78b59aeecfdea7f3a2` (`feat(bookings): unify New Booking dialog, fix search/entitlement/solar/DCC flows, remove NewBookingModal`).
  - Verified all Asset Verification markers (`Registration number not available yet`, `Number Plate Pending`, `Estimated panel count – verify on site`, inline `Add Vehicle`) remain intact in `admin-react/src/components/JobBookingAssignmentDialog.jsx` and `admin-react/src/modules/BookingsPage.jsx`.
- **Migration Files & Numbering:**
  - `126_ai_mcp_batch_gateway.sql` — pre-existing on `origin/main` (`36d62bc4`), untouched.
  - `127_asset_verification.sql` — **this feature**. SHA-256 checksum: `db28f3df1e59682f7faf899c569f245e5ec34da15a364a8ab46e9d906bdc979b`. Recorded in `meta.schema_migrations` (`version='127'`, `applied_by='dev_audit_runner'`).
  - `128_admin_security_shield_foundation.sql`, `129_admin_security_shield_stepup_lockdown.sql` — pre-existing untracked files, untouched.
- **Note on Clean Release Worktree Separation:** Main workspace contains pre-existing uncommitted AI MCP batch gateway & security shield changes alongside Asset Verification files. **Before owner commits/deploys**, isolate the Asset Verification diff cleanly against `origin/main` (`55ae6ee2`).

### 8.2 Migration 127 & Duplicate Registration Audit (DB-DEV)
- `chk_vehicles_reg_state` validated cleanly via `ALTER TABLE public.vehicles VALIDATE CONSTRAINT chk_vehicles_reg_state` (0 violations).
- `uq_vehicles_cust_reg_norm` active on DB-DEV; multiple `NULL` `registration_no` assets allowed **only** when `verification_status IN ('pending_registration','exception_pending','pending_review','recheck_required')`.
- **Null-reg reader audit:** 0 unsafe `registration_no.(trim|toUpperCase|replace|slice|toLowerCase|split|match)` calls across `services/*.js`, `routes/v1/*.js`, `admin-react/src/**/*.{jsx,js}`, and `staff-react/src/**/*.{jsx,js}`.
- **8 Normalized Duplicate Registration Groups in DB-DEV:** ALL 8 are `CROSS_CUSTOMER` (0 same-customer duplicates):
  - `UP65C1111` (13 vehicles / 13 customers)
  - `UP16H1001`–`UP16H1005` (4 vehicles / 4 customers each)
  - `UP16H1006` (3 vehicles / 3 customers)
  - `UP16LG1234` (3 vehicles / 3 customers)
- **Clean-Baseline Blank-DB Rehearsal:** **NOT RUN** (no separate disposable blank Neon branch provisioned for this audit; migration `127` was validated against live DB-DEV `ep-weathered-frost-bi6gwflo`).

### 8.3 Critical Security & Finance Fixes Applied During Final Audit
1. **Evidence Upload IDOR Fix (`services/evidenceSecurityService.js`):**
   - Forensic diff inspection caught that `resolveAuthorizedTarget()` for `targetType === 'asset_verification'` verified asset existence without checking current staff job/route assignment.
   - Fixed to require active assignment for non-admin staff:
     - `solar_panel_proof`: assigned `service_jobs` (`solar_id`) or `work_occurrences` (`solar_installation_id`).
     - `vehicle_plate_proof` / `vehicle_plate_exception`: assigned `service_jobs` (`vehicle_id`), `dcc_daily_jobs`, active route stop, or active temp cover assignment.
   - **Verified on real DB-DEV (`test_evidence_idor.js`):** **5 passed, 0 failed** (assigned staff allowed for both vehicle & solar; unrelated staff receives `403 STAFF_IDOR_FORBIDDEN`; wrong `evidenceType` receives `400 EVIDENCE_TYPE_MISMATCH`).
2. **Canonical Finance Engine Refactor (`services/assetVerificationService.js`):**
   - Verified **zero** raw `INSERT INTO billing_documents`, `customer_credit_balances`, or `financial_ledger_entries` calls.
   - Uses canonical `billingEngineService.createDocument` (no bill → `standard_service_bill`) and `billingEngineService.issueLinkedAdjustment` (unpaid/paid parent → `commercial_adjustment_note` or statutory `debit_note`/`credit_note` when parent is `tax_invoice`/`bill_of_supply`), wrapped in PostgreSQL `SAVEPOINT`s.
   - Fixed `contract_amendments.amendment_type` to canonical `'asset_update'`.
   - Fixed explicit `customerAckStatus` (`'disputed'` / `'refused'`) so `canProceedWithWork=false` is always honored.
   - **DB-DEV Note:** 31 BUs have active `standard_service_bill` series, 23 BUs have `commercial_adjustment_note` series, and **0 BUs have active statutory GST (`tax_invoice` / `credit_note` / `debit_note`) series** on DB-DEV — so statutory GST note issuance fails closed to `pending_finance_review` on DEV until statutory series/GST setup is provisioned.

### 8.4 Test Suite & Build Evidence

| Suite / Command | Result | Notes |
|---|---|---|
| `node tests/test_asset_verification_dev.js` (re-run post-Finance refactor) | **PASS (12/12)** | Verified DB-DEV host `ep-weathered-frost-bi6gwflo` |
| `node tests/test_asset_verification_finance_forensic.js` | **PASS (8/8)** | F1 no-bill concurrent `Promise.all` + tampered amt ignored; F2 unpaid debit note; F3 paid credit note + `customer_credit_balances` (no auto-refund); F4 `101+` negotiated quote hold; F5 AMC `asset_update` proposal + explicit apply; F6 partial clean preserves `panel_count`; F7 disputed count holds work; F8 reject/recheck reason required |
| `test_evidence_idor.js` (scratch, real DB-DEV) | **PASS (5/5)** | Assigned staff allowed; unrelated staff `403 STAFF_IDOR_FORBIDDEN`; mismatched type `400` |
| `npm run build:admin` | **PASS** | 0 errors |
| `npm run build:staff` | **PASS** | i18n encoding check passed, 0 errors |
| `npm run typecheck:staff` | **PASS** | 0 errors |
| `node tests/test_wp02_staff_me_today_auth.js` | **PASS (7/7)** | Staff auth/IDOR/CSRF |
| `node tests/test_b10_7_display_pin_security.js` | **PASS (3/3)** | PIN hygiene |
| `node tests/test_db_guard_security.js` | **PASS (16/16)** | DB guard safety |
| `tests/evidence-capture-security.test.js:288` (`sharp`) | **PRE-EXISTING FAIL (Windows)** | `npm ls sharp` is empty; `git diff origin/main` empty on both `imageIntegrityService.js` and the test file. Linux native `sharp` run **NOT RUN** |

### 8.5 Authenticated Browser QA Evidence (Real `server.js` + DB-DEV)
- **Admin Portal (`qa_admin_*` screenshots):** **9/9 PASS**, 0 API errors, 0 page errors:
  - Login gate verified, authenticated `/admin/asset-verification` loads cleanly (KPIs: `Pending Review: 3`, `Conflicts: 0`, `Pending Plates: 2`, `Estimated Solar: 4`, `Approved Total: 7`).
  - `Legacy Vehicle Audit` tab renders live DB-DEV data (`Total Active: 226`, `Pending Plate: 2`, `Std Indian: 151`, `Non-Std Format: 73`, `Duplicate Norm: 39`, showing both `NULL (Pending)` UAT vehicles).
  - Customer 360 (`QA Customer UAT-MYCSXFM9`) verified: `Vehicles (2)` both showing `Number Plate Pending` (`Hyundai Creta · Pearl White`, `Toyota Innova · Silver`, zero `"Guest Car"`), `Solar Assets (1)` showing `Main Terrace · 20 panels` + `Estimated – Verify on Site` badge, `Outstanding: ₹1,200`.
  - Admin mobile `390×844` verified zero horizontal overflow (`Pricing Disputed` / `Pending Finance Review` card `18 panels → 22 panels (+4)`).
- **Staff PWA (`qa_staff_service_jobs_mobile.png`, `390×844`, Hindi toggle):**
  - Hindi toggle, single-device session locking (`409` on second concurrent login until reset), Service tab (`सभी (3)`, `कार वॉश (2)`, `सोलर सफाई (1)`), both pending cars with `नंबर प्लेट बाकी है` badge and zero `"Guest Car"`, session reload persistence all **PASS**.
  - Pre-start vehicle & solar Hindi popup screenshot verification: tracked in final `qa_staff_verify.js` run (`task-425`).
- **Physical-Device Mobile Camera Capture:** **NOT RUN / PENDING** (no physical mobile device attached in this environment; browser simulation is **not** physical-device proof).

### 8.6 Acceptance Scenario Mapping (Original Prompt)

| # | Scenario | Status | Evidence |
|---|---|---|---|
| 1 | Normal known-registration booking unchanged | **PASS** | `bookingsRouter` + `JobBookingAssignmentDialog` markers intact |
| 2–3 | Pending plate creation (1 & 2 distinct assets, NULL reg, no dup invoice/credit) | **PASS** | `test_asset_verification_dev.js` #2; Admin Customer 360 screenshot |
| 4 | Inline Add Vehicle in booking wizard & Customer 360 | **PASS** | `JobBookingAssignmentDialog.jsx` markers + `CustomerQuickModals.jsx` |
| 5–6 | Staff pending cards (no "Guest Car"), separate asset verification | **PASS** | `qa_staff_service_jobs_mobile.png` + `test_asset_verification_dev.js` #4 |
| 7 | Reload/retry & idempotency (no duplicate writes) | **PASS** | `test_asset_verification_dev.js` #4 + Staff reload QA |
| 8 | Same/cross-customer duplicates, unreadable exception, recheck | **PASS** | `test_asset_verification_dev.js` #5, #6, #8 |
| 9 | Verified correction w/ Admin approval; IDOR/tampered/cross-scope denied | **PASS** | `test_asset_verification_dev.js` #3, #7 + `test_evidence_idor.js` (5/5) |
| 10 | Legacy placeholder classification & DCC job flow regression | **PASS** (API/Schema) / **NOT RUN** (full DCC UI stop-notice browser replay) | `test_asset_verification_dev.js` #12; Legacy Audit UI screenshot |
| 11 | Solar `20→20`, `20→24`, `20→18`, invalid count, Admin queue & repeat approval | **PASS** | `test_asset_verification_dev.js` #9–#11 + forensic F1–F3, F8 |
| 12 | Verified solar count change on later visit; partial clean keeps `panel_count` | **PASS** | Forensic F6 |
| 13 | Slab boundary, negotiated quote (`101+`), customer ack & dispute | **PASS** | Forensic F4, F7 |
| 14 | No bill / unpaid bill / paid bill, credit pool, no auto-refund | **PASS** (non-GST) / **NOT RUN** (statutory GST series — 0 active on DB-DEV) | Forensic F1–F3 |
| 15 | New AMC confirmation & active AMC proposal/apply preserving history | **PASS** | Forensic F5 |
| 16 | Admin Finance, Customer 360, Bookings, Staff Jobs & Solar Visits sync | **PASS** | Admin + Staff authenticated QA screenshots |
| 17 | Simultaneous approvals, stale preview, unauthorized staff | **PASS** | Forensic F1 (`Promise.all`) + `test_evidence_idor.js` (5/5) |
| 18 | Existing regression + physical mobile camera + Linux `sharp` | **HOLD / PARTIAL** | Builds & unit tests pass; physical camera & Linux `sharp` **NOT RUN** |

### 8.7 Leftover Synthetic DEV Data Disclosure
- **4 leftover `AVTEST-*` synthetic customers** (and forensic `AVFOR-*` / `UAT-MYCSXFM9` synthetic test rows) remain in **DB-DEV** because the immutable billing trigger `fn_prevent_issued_billing_doc_mutation()` legitimately blocks deleting issued `billing_documents`. Do **not** disable the trigger.

### 8.8 Final Production Readiness Verdict: **HOLD**
Production rollout remains **HOLD** until the following are completed and authorized by the owner:
1. Clean-baseline blank-DB rehearsal of `migrations/127_asset_verification.sql` on an isolated Neon branch.
2. Physical-device mobile camera capture QA for `vehicle_plate_proof` & `solar_panel_proof`.
3. Linux runtime run of `tests/evidence-capture-security.test.js` with native `sharp` binary installed.
4. Statutory GST (`tax_invoice` / `credit_note` / `debit_note`) series verification on an environment where statutory series are configured.
5. Separate clean release branch/PR isolating Asset Verification changes from pre-existing uncommitted AI MCP batch gateway & security shield files before owner commits/deploys.


---

## 9. Final Blocker Closure Report (DEV Only)

**Closure Date:** 2027-01-01  
**Target DB:** `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, DB-DEV ONLY). Production, `.env.prod*`, Railway, and live customer records untouched. No git commit, push, merge, or deployment performed.

### 9.1 Critical Real Bug Caught & Fixed in Staff PWA
- **Root Cause (`staff-react/src/lib/offlineStore.js`):** Real authenticated Chromium QA caught that `scrubJobs()` used an allowlist that silently **stripped** `solarId`, `solarIsEstimated`, `solarVerificationStatus`, `solarVerifiedAt`, `registrationNo`, `vehicleVerificationStatus`, and `vehicleVerifiedAt` before `JobsPage.jsx` received roster rows! Because `solarId` was stripped, `needsSolarCountVerify()` returned `false` on every solar job and `Start Service` bypassed `AssetVerificationModal`.
- **Fix:** Added all 7 asset-verification fields to `scrubJobs()` in `staff-react/src/lib/offlineStore.js`.
- **Verification:** `npm run build:staff` (1.25s, 0 errors), `npm run typecheck:staff` (0 errors), and live Chromium E2E **`STAFF POPUP E2E RESULTS: 7 PASS, 0 FAIL`** with visually inspected screenshots:
  - `qa_staff_jobs_both_badges.png`: `Hyundai Creta` (`नंबर प्लेट बाकी है`), `Solar Panel Cleaning — 20 Solar Panels` (`अनुमानित संख्या — जाँच करें`), `Toyota Innova` (`नंबर प्लेट बाकी है`), zero `"Guest Car"`.
  - `qa_staff_vehicle_popup_verified.png`: Exact Hindi prompt **`इस गाड़ी का सही रजिस्ट्रेशन नंबर दर्ज करें।`**, plate-unavailable checkbox, `UP32AB1234 / 22BH1234AA` input, live camera button (`लाइव मात्र`).
  - `qa_staff_solar_popup_clean.png`: Exact Hindi prompt **`कृपया सोलर पैनल की वास्तविक संख्या जाँच लें।`**, `-` / `24` / `+` counter, installed-vs-cleaned note, live camera proof (`लाइव मात्र`), mandatory reason input.

### 9.2 Duplicate Norm Discrepancy Reconciled & UI Fixed
- **Exact Math (DB-DEV):** `8` distinct normalized registration groups totaling **`39` vehicle rows** (all `CROSS_CUSTOMER`, zero same-customer duplicates): `UP65C1111` (13), `UP16H1001`–`UP16H1005` (4 each), `UP16H1006` (3), `UP16LG1234` (3) → `13+4+4+4+4+4+3+3 = 39`.
- **Fix:** Added `duplicateNormalizedGroups` to `getLegacyVehicleReconciliationReport()` in `services/assetVerificationService.js` and updated `admin-react/src/modules/AssetVerificationPage.jsx` KPI card to display `39 (8 grp)` (`npm run build:admin` passed in 3.74s).

### 9.3 Synthetic Statutory GST Finance Suite (`tests/test_asset_verification_gst_dev.js`)
- **Result: `4 passed, 0 failed`** on real DB-DEV using an isolated synthetic BU (`[SYNTH-GST] AVGST-*`), synthetic GST registration, `18%` exclusive `taxable` GST policy, and active statutory `billing_number_series` (`FY 2026-27`):
  - **G1 (`tax_invoice`):** `STX-DYBF/0001` — taxable `₹1200.00`, CGST `₹108.00`, SGST `₹108.00`, IGST `₹0.00`, total `₹1416.00`, `series_id` populated.
  - **G2 (`20→24`, linked `debit_note`):** `SDN-DYBF/0001` — taxable `₹240.00`, CGST `₹21.60`, SGST `₹21.60`, total `₹283.20`; parent `tax_invoice` immutable at `₹1416.00`.
  - **G3 (paid parent, `24→18`, linked `credit_note`):** `SCN-DYBF/0001` — taxable `₹120.00`, CGST `₹10.80`, SGST `₹10.80`, total `₹141.60`, `customer_credit_balances` pool `₹141.60` (no auto-refund); replay returns `idempotentReplay: true` with 1 `credit_note`.
  - **G4 (Ledger):** 1 balanced linked `financial_ledger_entries` row for each of all 3 statutory documents.

### 9.4 Evidence Capture-Session Security & Migration 127 Idempotency
- **Capture-Session Security (`test_capture_session_security.js` on real DB-DEV):** **`6 passed, 0 failed`** (issue for assigned asset, valid token accepted, stolen token rejected for other staff, cross-target `v2` rejected, consumed single-use session rejected on replay, expired session rejected).
- **Evidence IDOR (`test_evidence_idor.js` on real DB-DEV):** **`5 passed, 0 failed`**.
- **Migration 127 Idempotency (`rehearse_mig127.js`):** Executed `migrations/127_asset_verification.sql` **TWICE consecutively** inside `BEGIN / ROLLBACK` on verified DB-DEV with **0 errors**. Checksum `db28f3df1e59682f7faf899c569f245e5ec34da15a364a8ab46e9d906bdc979b` matches `meta.schema_migrations[127]`.

### 9.5 Honest Environment Blockers (Unavailable on This Windows Host)
- **WSL / Docker / Linux runtime:** Neither WSL nor Docker is installed on this host, so **native `sharp`** (`tests/evidence-capture-security.test.js:288`) could **not** be executed here (must run in a Linux CI/DEV container).
- **Isolated Blank Neon Branch:** `neonctl` is not installed on this host, so creating a fresh blank Neon branch for a clean-baseline `000→127` rehearsal requires Neon Console/CLI access.
- **Concurrent Workspace Isolation:** Pre-existing uncommitted AI MCP & Admin Security Shield files (`ai*`, `126_*`, `128_*`, `129_*`, `LoginGate.jsx`, `StepUpDialog.jsx`, `SessionLockModal.jsx`, `adminSecurity*`, `auth*`, `security*`, `turnstileService.js`) were preserved untouched. Isolate only Section 5 Asset Verification files plus `staff-react/src/lib/offlineStore.js`, `tests/test_asset_verification_finance_forensic.js`, and `tests/test_asset_verification_gst_dev.js` against `origin/main` (`55ae6ee2`).

### 9.6 Physical-Device Manual Acceptance Checklist (Owner)
Run on a real Android/iOS phone against DEV (never prod) before releasing:
1. Open Staff PWA in **Hindi**, accept a pending-plate Car Wash job, tap **`कार्य शुरू करें`**, confirm **`इस गाड़ी का सही रजिस्ट्रेशन नंबर दर्ज करें।`** appears.
2. Tap **`लाइव फोटो खींचें`**, capture a real camera photo of a test plate (confirm gallery picker is blocked), submit valid plate (`UP32AB1234` or `22BH1234AA`), verify same asset updates and popup does **not** repeat on next job.
3. Repeat on a second pending-plate car with **`नंबर प्लेट उपलब्ध नहीं / स्पष्ट नहीं है`** checkbox, capture photo + reason, verify it queues in Admin Asset Verification without inventing a plate.
4. Open an estimated Solar Cleaning job (`20`), tap **`कार्य शुरू करें`**, confirm **`कृपया सोलर पैनल की वास्तविक संख्या जाँच लें।`** appears, change to `24` with `+`, capture live camera photo, enter reason, select customer acknowledgment, submit, and approve from Admin Asset Verification queue.
5. Verify in Admin Finance & Customer 360 that the updated plate/panel count and linked bill/adjustment match, with zero console/API errors.

### 9.7 Updated Verdict: **`HOLD` (DEV Code Complete; 3 External Env Gates Remaining)**
Ready for owner review of the isolated release diff. Hold production deployment until: **(1)** Linux native `sharp` test run passes in CI/DEV container, **(2)** clean-baseline `000→127` rehearsal runs on an isolated Neon branch, and **(3)** physical-device camera QA checklist above passes.
