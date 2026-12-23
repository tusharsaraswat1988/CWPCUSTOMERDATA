# CWP WS-B10.8 — Master Owner Decision Register

**Date (`Asia/Kolkata`):** 2026-12-23  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2, `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`, WS-B10.1–B10.7 evidence.  
**Rule:** No policy is marked `APPROVED` without explicit owner sign-off. All unresolved policies remain fail-closed.

---

## 1. Prioritized Unresolved Owner Decisions

| ID | Priority Classification | Decision Required | Current Behaviour & Fail-Closed Guard | Status |
|---|---|---|---|---|
| **D-12** | **Required before financial workflows** | GST rate %, HSN/SAC codes, seller GSTIN by service & BU | `gstInvoiceService.js` returns `409 TAX_POLICY_INCOMPLETE`; non-GST receipts only | **OWNER INPUT REQUIRED** |
| **D-13** | **Required before financial workflows** | Cancellation fees, pro-rata refund formula & per-role ₹ caps | `receivablesService.js` sets `maxThreshold = 0` (non-superadmin blocked) | **OWNER INPUT REQUIRED** |
| **D-10** | **Required before financial workflows** | Fuel reimbursement evidence rules & ₹/km rate per BU | `payrollRouter.js` returns `409 FUEL_POLICY_NOT_CONFIGURED`; UI marks `[TEST]` row non-payable | **OWNER INPUT REQUIRED** |
| **D-01** | **Required before Solar pricing/billing** | Solar slab model (`single_slab` vs `progressive`) | Proposed default `single_slab` (`pricingService.js` supports both) | **OWNER INPUT REQUIRED** |
| **D-02** | **Required before Solar pricing/billing** | Solar minimum billing unit (`per_visit`, `per_contract`, `per_site`, `per_tier`) | Proposed default `₹800` minimum billing once at quote/contract level (`annual_panel` / `one_time`) | **OWNER INPUT REQUIRED** |
| **D-19** | **Required before Solar pricing/billing** | Solar panel slab boundaries & ₹ rates per city | Proposed contiguous boundaries `1–30`, `31–100`, `101+` (custom site visit) seeded on DB-DEV; awaiting owner confirmation for `30`/`100` overlap | **OWNER INPUT REQUIRED** |
| **D-20** | **Required before Solar pricing/billing** | Solar minimum billing ₹ floor values by plan/city/zone | Proposed `₹800` per owner rate card (seeded on DB-DEV) | **OWNER INPUT REQUIRED** |
| **D-03** | **Blocking operational enablement** | DCC anniversary clamping for 29th/30th/31st start dates | Safe default active (`dccRecurrenceService.js`: month-end `28/29/30` clamp) | **OWNER INPUT REQUIRED** |
| **D-04** | **Blocking operational enablement** | `company_missed` DCC carry-forward expiry & settlement authority | Safe default active (never auto-expiring; manual manager settlement) | **OWNER INPUT REQUIRED** |
| **D-05** | **Blocking operational enablement** | Holiday closure default (`reschedule`, `exclude`, or per-closure) | Safe default active (`operationalCalendarService.js`: per-closure with `reschedule`) | **OWNER INPUT REQUIRED** |
| **D-06** | **Blocking operational enablement** | `customer_unavailable` / `customer_skipped` forfeiture vs reschedule | Safe default active (forfeited unless manager override; distinct from `company_missed`) | **OWNER INPUT REQUIRED** |
| **D-07** | **Blocking operational enablement** | Half-yearly solar plan validity & unused visit expiry | Safe default active (`solarAmcService.js`: strict `end_date` expiry) | **OWNER INPUT REQUIRED** |
| **D-15** | **Blocking operational enablement** | Staff offline photo & GPS enforcement rules by service | Safe default active (mandatory photo proof + best-effort GPS) | **OWNER INPUT REQUIRED** |
| **D-16** | **Technical / Governance** | Formal ADR ratification of React 19 + Vite 6 + Tailwind v4 stack | Implemented and live at `/admin` & `/staff` | **OWNER INPUT REQUIRED** |
| **Cat-D Docs** | **Documentation governance** | Disposition of 8 remaining Category D files (`CWP_CUSTOMER_IMPORT_GUIDE.md` + 7 `docs/design-system/*`) | Preserved intact for owner review | **OWNER INPUT REQUIRED** |
| **OPS-P1C-PIN** | **Technical cleanup** | Drop `staff_auth.display_pin` column (`4` historical non-null DB-DEV rows) | App writes `display_pin = NULL`; APIs/UI never expose it | **OWNER INPUT REQUIRED** |
| **OBS-Q1-LEG** | **Technical cleanup** | Disposition of `19` active legacy `subscriptions` rows in Prod | Preserved read-only | **OWNER INPUT REQUIRED** |
| **B7-C DDL** | **Technical cleanup** | Execute `CWP_B8_5_CLEANUP_EXECUTION_PLAN.sql` (`12` 0-row legacy tables) | Unexecuted; SQL prepared | **OWNER INPUT REQUIRED** |
| **B5.B2 Block 9** | **Test governance** | Authorize dedicated disposable `TEST_DATABASE_URL` for TX atomicity test | Intentionally blocked (`exit 2`) per safety policy | **OWNER INPUT REQUIRED** |

## 2. Already Approved (Locked) & Intentionally Deferred Items

- **Approved & Locked:** `D-08` (Solar AMC Full Advance Payment), `D-09` (Training-day pay), `D-17` (7-role RBAC & 6-tier containment), `D-18` (Zero Staff payroll exposure).
- **Intentionally Deferred:** `D-11` (Coupons — manual discount % caps still need owner input if enabled), `D-14` & Phases 12–15 (Automated comms, Smart Assistant, Payment Gateway), `CUST-P10` (Customer Portal `/portal`).
