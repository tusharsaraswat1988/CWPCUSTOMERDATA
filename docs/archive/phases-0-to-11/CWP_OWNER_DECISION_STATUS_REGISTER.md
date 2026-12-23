# CWP Owner Decision Status Register (`D-01`–`D-20` & Operational Items)

**Document ID:** `CWP_OWNER_DECISION_STATUS_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:25 +05:30`  
**Authoritative Sources:** `docs/roadmap/CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md`, `CWP_OWNER_DECISION_SESSION_01_FINANCE_WORKFORCE.md`, `CWP_OWNER_DECISION_SESSION_02_D09_CONSOLIDATED_APPROVAL.md`

---

## 1. Core Decisions (`D-01`–`D-20` & `CUST-P10`)

| ID | Topic | Decision Status | Approved Value / Policy | Implementation Status | Remaining Dependency |
|---|---|---|---|---|---|
| **D-01** | Solar slab calculation (`single_slab` vs `progressive`) | **OWNER_DECISION_REQUIRED** | Unconfirmed | Both modes implemented in `pricingService.js` / `solarAmcService.js` | Owner confirms default |
| **D-02** | Solar minimum billing unit | **OWNER_DECISION_REQUIRED** | Unconfirmed | Configurable in `pricingService.js` / `solarAmcService.js` | Owner confirms granularity |
| **D-03** | DCC anniversary clamping (29th/30th/31st) | **OWNER_DECISION_REQUIRED** | Unconfirmed | Implemented in `dccRecurrenceService.js` | Owner confirms month-end rule |
| **D-04** | `company_missed` carry-forward expiry & settlement | **OWNER_DECISION_REQUIRED** | Unconfirmed (no auto-expiry) | Implemented in `dccRecurrenceService.js` & `053` | Owner confirms expiry/write-off |
| **D-05** | Closure rescheduling target | **OWNER_DECISION_REQUIRED** | Unconfirmed | Configurable `exclude` vs `reschedule` in `053` | Owner confirms default |
| **D-06** | `customer_unavailable` / `customer_skipped` forfeiture vs reschedule | **OWNER_DECISION_REQUIRED** | Unconfirmed | Kept distinct in `dccRecurrenceService.js` & `053` | Owner confirms grace/forfeiture |
| **D-07** | Half-yearly solar plan validity & unused visit expiry | **OWNER_DECISION_REQUIRED** | Unconfirmed | Enforced in `solarAmcService.js` | Owner confirms grace rules |
| **D-08** | Solar AMC instalments vs Full Advance Payment | **APPROVED (Closed)** | **Option A — Full Advance Payment (`billingTrigger = 'advance'`)** | Implemented in `billingIntegrationService.js:49` & `financeGstPgRepo.js:131` (`PASS`) | None |
| **D-09** | Training-day pay treatment & attendance policy | **APPROVED (Policy)** | `cleaner` = `fixed_stipend` (₹/day); `supervisor`/`city_manager`/`bu_admin`/`finance_admin` = `paid`; Monthly/Hybrid replacement = `YES`; authority = `workforce.compensation.manage` | Implemented (`test_d09_training_pay_policy.js` 3/3 PASS) + `056` applied on Neon dev DB | Production `056` + rate seeding |
| **D-10** | Fuel allowance (km evidence & fixed rates) | **OWNER_DECISION_REQUIRED** | Unconfirmed | `test_wp01_payroll_fuel_proration_incentives.js` 4/4 PASS in-memory; PG schema/rates pending | Owner defines km evidence & rates |
| **D-11** | Coupon stacking & manual discount limits | **OWNER_DECISION_REQUIRED** | Unconfirmed | Configurable in `pricingService.js` | Owner confirms limits |
| **D-12** | GST rates %, HSN/SAC codes & seller GSTINs | **OWNER_DECISION_REQUIRED** | Unconfirmed | Fails closed (`TAX_POLICY_INCOMPLETE`) in `gstInvoiceService.js` | CA/Owner supplies verified GST matrix |
| **D-13** | Cancellation fees, pro-rata & refund thresholds | **OWNER_DECISION_REQUIRED** | Unconfirmed | Fails closed (`refundPolicy.configured = false`) | Owner confirms thresholds |
| **D-14** | Customer communication channels & cadence | **OWNER_DECISION_REQUIRED** (Deferred) | Deferred to Phase 12/13 | Manual reminders initially | Phase 12/13 |
| **D-15** | Offline Staff app scope & photo/GPS rules | **OWNER_DECISION_REQUIRED** | Unconfirmed | `staff-react/` supports offline + photo checks | Owner confirms live GPS ping policy |
| **D-16** | React stack/build/deployment strategy | **IMPLEMENTED (De facto)** | React 19 + Vite 6 + Tailwind v4 + Wouter + TanStack Query v5 | Live at `/admin/react` & `/staff/react` | Formal owner ratification |
| **D-17** | City/zone roles & manager permissions | **APPROVED** | 7-role matrix in `services/orgScopeService.js` | Enforced across `/api/v1/*` & Command Centre; `050` applied on dev DB | Seed `admin_role_assignments` in prod |
| **D-18** | Staff app payroll visibility boundary | **APPROVED (Closed)** | Zero salary exposure in Staff App | Verified (`ProfilePage.jsx` + `06_staff_mobile_profile.png`) | None |
| **D-19** | Solar slab panel boundaries & rupee rates | **OWNER_DECISION_REQUIRED** | Unconfirmed | Configurable in `pricingService.js` / `052` | Business provides Varanasi/Noida rates |
| **D-20** | Solar minimum billing rupee values | **OWNER_DECISION_REQUIRED** | Unconfirmed | Configurable | Business provides floors |
| **CUST-P10** | Authenticated Customer Portal (`/portal`) | **OWNER_DECISION_REQUIRED** | Unconfirmed | Not built (`public/home.html` is marketing + lead capture) | Owner decision post-Ph10 |

---

## 2. Operational & Production Data Decisions

| Decision ID | Topic | Status | Notes |
|---|---|---|---|
| **Booking BU Backfill** | Assign `49` historical `bookings` to `VNS-HQ` | **OWNER APPROVED (Pending Execution)** | Execute `backfill_49_bookings_vns_hq.sql` in authorized DDL window |
| **Financial Discrepancies (`-₹300`)** | `0f1fa1c3` (`due: 1900 -> 0`) & `1b38c473` (`due: 0 -> 1600`) | **OWNER_DECISION_REQUIRED** | Preserved untouched in dev clone |
| **OPS-P1C-PIN** | Drop `staff_auth.display_pin` after `scrypt:` verification | **OWNER_DECISION_REQUIRED** | Still present for compatibility |
| **OBS-Q1-LEG** | `19` active legacy `subscriptions` rows | **OWNER_DECISION_REQUIRED** | Preserved read-only |
| **UX-P1D-COPY** | Honest interim wording in `public/home.html` & `public/js/home.js` | **OWNER_DECISION_REQUIRED** | Unmodified |
