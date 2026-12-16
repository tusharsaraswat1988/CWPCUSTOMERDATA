# CWP Master Pending Decisions & Blockers Register

**Document ID:** `CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS`  
**Date:** 2026-12-16 (Asia/Kolkata `+05:30`)  
**Sources Reconciled:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 §20 (`D-01..D-34`), `CWP_PRODUCTION_RECONCILIATION_OWNER_DECISIONS.md`, `CWP_PHASE_1D_FINALIZATION_REPORT.md`, and Phases 2–9 Implementation Reports.

---

## 1. Business & Architecture Decisions Register (`D-01`–`D-34` + Operational Approvals)

### 1.1 Core Operational Decisions Required for Phases 2–11 (Active Core)

| ID | Question / Policy | Current Code / Report State | Impacted Phase / Module | Required Action |
|---|---|---|---|---|
| **D-01** | Solar slab calculation: `single_slab` (applicable rate to all panels) vs `progressive`? | `pricingService.js` & `solarAmcService.js` implement **both** (`single_slab` & `progressive`), configurable per policy; default unconfirmed. | Original Ph3/Ph6 (`pricingService`, `solarAmcService`) | Owner confirms business default (`single_slab` vs `progressive`). |
| **D-02** | Solar minimum billing unit: per visit, per contract, per site, or per tier? | Configurable in `pricingService.js` / `solarAmcService.js`; default granularity unconfirmed. | Original Ph3/Ph6 | Owner confirms minimum-billing rule per plan type (One-time, Half-yearly, AMC). |
| **D-03** | Exact DCC anniversary clamping for start dates on 29th / 30th / 31st? | `dccRecurrenceService.js` implements anniversary cycle clamping; exact month-end convention unconfirmed by owner. | Original Ph5 (`dccRecurrenceService`, `dccContractService`) | Owner confirms month-end convention (e.g., 31 Jan -> 28/29 Feb -> 31 Mar vs 28th onward). |
| **D-04** | Can `company_missed` DCC carry-forward expire, and who can settle/close it? | `dccRecurrenceService.js` & `dccContractService.js` never auto-expire carry-forwards (compliant with default rule). | Original Ph5 & Ph10 Command Centre | Owner confirms max age/expiry or manager write-off/settlement rule. |
| **D-05** | Closure rescheduling target: same cycle, next available day, or configurable? | `operationalCalendarService.js` & `dccContractService.js` support per-closure `exclude` vs `reschedule`; default policy open. | Original Ph4/Ph5 | Owner confirms default closure behavior & reschedule target rule. |
| **D-06** | Can `customer_unavailable` / `customer_skipped` occurrences be rescheduled or are they forfeited? | Kept distinct in `dccRecurrenceService.js` / `dccContractService.js`; forfeiture vs grace reschedule policy open. | Original Ph5 & Customer Portal | Owner confirms policy before customer self-service or automated billing credits. |
| **D-07** | Half-yearly solar plan validity boundaries and unused visit expiry treatment? | `solarAmcService.js` supports custom visit counts & expiry enforcement; business expiry grace rules open. | Original Ph6 | Owner confirms whether unused half-yearly visits expire strictly at 6 months. |
| **D-08** | Solar AMC instalments vs advance full payment? | **APPROVED (`2026-12-16`):** `Option A — Full Advance Payment` (`billingTrigger = 'advance'` retained in `billingIntegrationService.js:49`; multi-instalment billing deferred; `test_phase6_finance.js` 9/9 PASS). | Original Ph6/Ph8 (`billingIntegrationService`) | **APPROVED (Closed):** Full advance payment retained; no instalment schedule authorized. |
| **D-09** | Exact training-day default pay treatment (paid, stipend, unpaid)? | **OWNER POLICY APPROVED (`2026-12-16`):** `cleaner` = `fixed_stipend` (Admin-configurable ₹/day); `supervisor`/`city_manager`/`business_unit_admin`/`finance_admin` = `paid`; Fixed Monthly/Hybrid replacement = `YES`; authority = `workforce.compensation.manage` (`superadmin` + `bu_admin`); scope = BU + Category + City/Staff overrides; attendance = `verified` only; Cleaner piece-rate = `BOTH`; effective-date = forward-only + locked finalized runs. **Application implemented offline (`test_d09_training_pay_policy.js` 3/3 PASS); live PG blocked by `056` & Neon hold.** | Original Ph7/Ph9 (`compensationService`, `payrollEngineService`, `PayrollPage`) | **APPROVED (Policy) / BLOCKED BY DATABASE:** Execute Migration `056` & wire `workforcePayrollPgRepo.js` once Neon hold lifts. |
| **D-10** | Fuel allowance: km evidence/approval source (GPS, odometer, manual claim) & fixed allowance rates? | **GAP FOUND:** `compensationService.js`, `payrollEngineService.js`, and `056` have **no fuel-by-km or fixed fuel allowance engine/schema** (only `workforce.fuel.*` permission keys and generic `reimbursements` array). | Original Ph9 (`compensationService`, `payrollEngineService`, `056`) | Owner defines km verification & rates; dev implements fuel module + schema before Payroll launch. |
| **D-11** | Coupon stacking, eligibility, and manual discount approval thresholds? | `pricingService.js` supports coupons/discounts; stacking priority and max manual discount threshold need policy values. | Original Ph3/Ph10 | Owner confirms stacking rules & manager discount limits. |
| **D-12** | GST rate %, HSN/SAC codes (e.g., `998533`), inclusive/exclusive mode, and seller GSTINs per Business Unit? | `gstInvoiceService.js:77-81` **fails closed** (`TAX_POLICY_INCOMPLETE`) when `ratePct`, `sacCode`/`hsnCode`, `sellerGstin`, `sellerStateCode` are missing. | Original Ph8 (`gstInvoiceService`, `055`) | Accountant/Owner provides verified GST rates, HSN/SAC per service, and BU GSTINs before live invoicing. |
| **D-13** | Cancellation fees, pro-rata formulas, and refund/credit rules by service & timing? | `bookingService.js` has pro-rata cancel; `receivablesService.js` has `refundPolicy: { configured: false, maxThreshold: 0 }` (fails closed). | Original Ph4/Ph8 (`receivablesService`, `bookingService`) | Owner confirms cancellation rules & `D-17` refund approval threshold. |
| **D-14** | Customer communication channels & reminder cadence? | Deferred to Workstream A (Phase 12/13); manual reminders initially. | Phase 12/13 & Finance reminders | Defer to Phase 12 unless manual reminder cadence needed in Admin UI. |
| **D-15** | Offline Staff app scope & mandatory photo/GPS requirements by service? | `staff-react/` supports offline DCC, Special Job completion/fail, and Attendance check-in/out; photo required on DCC (`!carNotPresent`) & Special complete. | Original Ph7 (`staff-react/`) | Confirm offline rules, HEIC handling, and whether live GPS ping telemetry is required in `/staff/react`. |
| **D-16** | React stack/build/deployment strategy? | **IMPLEMENTED (De facto):** React 19 + Vite 6 + Tailwind v4 + Wouter + TanStack Query v5 (`admin-react/` & `staff-react/`). | Original Ph7/Ph10 | Owner ratifies existing `admin-react/` + `staff-react/` stack as final ADR. |
| **D-17** | Exact city/zone roles and manager permissions? | **APPROVED (`2026-12-16`):** 7-role matrix in `services/orgScopeService.js`. `routeRegistry.js` permission keys aligned in Stage 10.1 (`TECHNICAL ISSUE RESOLVED`, verified `test_phase10_stage10_1_command_centre.js` 6/6). | Original Ph1/Ph2/Ph10 | **APPROVED (Policy) / BLOCKED BY DATABASE:** Seed real `admin_role_assignments` rows in DB once Migration `050` executes. |
| **D-18** | Staff app payroll visibility boundary? | **CONFIRMED:** Excluded from Staff App in initial release (`ProfilePage.jsx` shows zero salary data). | Original Ph7/Ph9 (`staff-react/`) | Confirmed closed for initial rollout; revisit only if separately approved. |
| **D-19** | Solar slab panel boundaries & rupee rates? | Admin-configurable in `pricingService.js` / `052`; production rates not yet seeded. | Original Ph3/Ph6 | Business provides initial Varanasi/Noida solar slab rates prior to `052` seed. |
| **D-20** | Solar minimum billing rupee values by plan/city/zone? | Admin-configurable; production amounts not yet seeded. | Original Ph3/Ph6 | Business provides minimum billing floors per plan/city. |
| **CUST-P10** | Should an authenticated Customer Portal (`/portal`) be authorized and built, and with what scope? | No Customer Portal or customer auth exists (`public/home.html` is marketing + lead form). | Cross-cutting / Post-Ph10 | Owner decides whether to commission React Customer Portal after Phase 10 Admin & `050`–`055` PG integration. |

### 1.2 Pre-Existing Operational, Security & Production Data Decisions

| Decision ID | Topic | Current State | Required Action |
|---|---|---|---|
| **Booking BU Backfill** | Assign `49` historical `bookings` (`business_unit_id IS NULL`) to `VNS-HQ` | **OWNER APPROVED** (`CWP_PRODUCTION_RECONCILIATION_OWNER_DECISIONS.md`), **not executed**. | Execute `migrations/proposals/backfill_49_bookings_vns_hq.sql` during authorized DDL window. |
| **Financial Discrepancies (`-₹300`)** | `0f1fa1c3` (`due: 1900 -> 0`) and `1b38c473` (`due: 0 -> 1600`) | **PENDING OWNER** | Owner confirms both adjustments before `chk_bookings_balance_eq` constraint validation. |
| **OPS-P1C-PIN** | Remove `staff_auth.display_pin` reads/writes & drop column | **PENDING OWNER** (`staffAuthRepo.js:30,36` still writes `NULL` to `display_pin`) | Staging test of 4 staff `scrypt:` logins + `OPS-P1C-PIN` sign-off -> code cleanup -> drop column. |
| **OBS-Q1-LEG** | `19` active legacy `subscriptions` rows (all 19 already have canonical `bookings`) | **PENDING OWNER** | Owner chooses Option 1 (Archive `'stopped'`), Option 2 (Read-only), or Option 3 (`DROP` after JS/`047` cleanup). |
| **UX-P1D-COPY** | Honest interim wording in `public/home.html:720` & `public/js/home.js:1142,1172` | **PENDING OWNER** (files unmodified) | Owner approves `UX-P1D-COPY` wording update. |
| **OPS-P1A-CORS** | Strict `ALLOWED_ORIGINS` environment variable | Enforced fail-closed in `server.js` | Verify `ALLOWED_ORIGINS` is populated on Railway Staging & Production. |

### 1.3 Future Integration Decisions (`D-21`–`D-34` — Workstreams A, B, C; Do Not Implement Now)

- **Workstream A (Phases 12–13):** `D-21` (WhatsApp BSP selection), `D-22` (Indian DLT SMS provider selection), `D-25` (channel consent, opt-out & retention), `D-26` (fallback categories & retry limits), `D-33` (outbox retention, dead-letter SLA, `en`/`hi` template governance).
- **Workstream B (Phase 14):** `D-23` (Telegram bot hosting approach), `D-27` (owner-only action tiers & second-approval rules), `D-28` (owner identity linking & recovery), `D-29` (AI/NLU provider & zero-SQL tool-calling boundary), `D-34` (future expansion criteria beyond owner-only).
- **Workstream C (Phase 15):** `D-24` (payment gateway comparison: Razorpay vs Cashfree vs alternatives), `D-30` (audit historical Razorpay setup first), `D-31` (gateway fee/GST & settlement payout accounting), `D-32` (refund approval thresholds & initiation rules).

---

## 2. Recommended Next Execution Sequence (Practical & Dependency-Ordered)

Do **not** restart completed backend domains or start an unapproved Customer Portal rewrite. Proceed in five distinct tracks based on authorization boundaries:

### Step 1 — Immediate Local Work (Zero DB / Zero Production Changes)
1. **Fix `routeRegistry.js` Permission Mismatch & Nav Hygiene:** Align React Admin permission strings to `services/orgScopeService.js`, split Attendance/Reports/Security cleanly, remove `ui-lab` from production nav, and fix `tests/test_leads_convert_catalog_qa.js` stale cache-buster assertion (`v2-leads.js?v=2.2.3` -> `2.2.7`+).
2. **Finish Phase 10 React Admin UI & Command Centre Components (Against Canonical Contracts):** Build React pages/drawers for Bookings & Calendar, Operations & DCC, Contracts & Entitlements, Finance, Workforce/Attendance, and the 12-widget Command Centre (`services/commandCentreService.js`), plus fix `billingIntegrationService.js:49` `'advance'` default and `compensationService`/`payrollEngineService` fuel (km + fixed) + joining-date proration logic.

### Step 2 — Owner Decision & Staging Environment Setup
3. **Collect Pending Owner Decisions:** Obtain sign-off on `UX-P1D-COPY`, Financial Decision 2 (`-₹300`), `OPS-P1C-PIN`, `OBS-Q1-LEG`, and core commercial policies (`D-01..D-13`, `D-19`, `D-20`).
4. **Provision Isolated Staging Branch + Env:** Ensure Railway Staging + non-production Neon branch have `ALLOWED_ORIGINS` (`OPS-P1A-CORS`), Cloudinary credentials, and test staff/admin fixtures.

### Step 3 — Staging Integration & Physical Device Verification
5. **Wire PostgreSQL Repositories for Phases 3–7:** Build `db/repositories/*` adapters for `052`–`056` so `/api/v1/{catalogue,bookings,contracts,finance,workforce,payroll}/*` persist to PostgreSQL instead of `createInMemory*Store()`.
6. **Execute `049`–`056` + Approved Backfills on Staging Only:** Validate `migrate.js` advisory lock, `schemaPreflight`, live Cloudinary `authenticated` PDF/image roundtrip, and `D-17` multi-city (`Varanasi` vs `Noida`) isolation against real PostgreSQL.
7. **Run Phase 1D (`UX-SEC-01`) & Phase 9 Physical Staff PWA Acceptance:** Execute `CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST.md` on physical Android Chrome and iOS Safari + run full `npm run test:e2e` Playwright suite against live staging backend.

### Step 4 — Separate Production DDL/DML & Release Authorization (Original Phase 11)
8. **Production Pre-Flight & Snapshot:** Re-run read-only `schemaPreflight`, create protected Neon snapshot, rehearse restore on disposable branch.
9. **Authorized Production DDL Window:** Apply `049`–`056` + `backfill_49_bookings_vns_hq.sql` + owner-approved financial reconciliation + `OPS-P1C-PIN` / `OBS-Q1-LEG` actions.
10. **Controlled Rollout & Legacy Retirement:** Roll out `/admin/react` + `/staff/react` with Vanilla coexistence fallback -> monitor 7 days -> obtain final sign-off to delete legacy `app.js`, `style.css`, and Vanilla bridges.

### Step 5 — Future Workstreams (Only After Step 4 Sign-Off)
11. Commission **Customer Portal (`CUST-P10`)** if approved, followed sequentially by **Phase 12** (Outbox/Comms Platform), **Phase 13** (WhatsApp BSP/Resend/SMS), **Phase 14** (Owner Smart Assistant), and **Phase 15** (Payment Gateway).
