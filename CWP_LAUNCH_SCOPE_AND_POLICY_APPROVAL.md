# CWP Launch Scope and Policy Approval Register

**Document ID:** `CWP_LAUNCH_SCOPE_AND_POLICY_APPROVAL`  
**Verified At (`Asia/Kolkata`):** `2026-12-16 18:12 +05:30`  
**Status:** **`LAUNCH_SAFE_WITH_EXPLICIT_FAIL_CLOSED_CONTROLS`**

---

## 1. Preserved Approved Policies (Active in Codebase)

| Policy ID | Decision | Enforcement / Status |
|---|---|---|
| **D-08** | Solar AMC Full Advance Payment (`billingTrigger = 'advance'`) | Active in `billingIntegrationService.js` & `financeGstPgRepo.js` |
| **D-09** | Training-day pay (`cleaner` = `fixed_stipend`, managers = `paid`, Monthly/Hybrid = `YES`) | Active in `056` + `payrollEngineService.js` (`test_d09_training_pay_policy.js` 3/3 PASS) |
| **D-17** | 7-role RBAC & org scope matrix | Active in `services/orgScopeService.js` |
| **D-18** | Zero salary/payroll exposure in Staff PWA | Active in `staff-react/` & `workforceRouter.js` |
| **Case A & B** | `0f1fa1c3` (`₹1,900` waiver) & `1b38c473` (`₹1,600` cash `VNS/RCPT/26-27/0001`) | Applied & reconciled on New Neon (`₹0` variance) |
| **VNS-HQ Backfill** | Assign `49` legacy bookings to `VNS-HQ` (`820ad6c1-a465-48b8-91ff-1cb879deb576`) | Executed & verified live (`null_bu = 0` across all `49` bookings) |

---

## 2. Mandatory Launch Scope & Safe Fail-Closed Restrictions

Unresolved commercial/statutory policies are **never** invented silently; affected operations fail closed safely until the owner supplies authoritative values:

| Policy ID | Scope | Launch Status | Safe Launch Restriction Implemented | Owner Input Needed (If Enabling Now) |
|---|---|---|---|---|
| **D-12** | GST rate %, HSN/SAC codes & seller GSTIN per BU | **FAIL-CLOSED AT LAUNCH** | `routes/v1/financeRouter.js` (`POST /api/v1/finance/invoices` for `tax_invoice`) now enforces `409 TAX_POLICY_INCOMPLETE` in PostgreSQL mode unless `gst_tax_policies` + BU `gstin`/`state_code` are configured. Manual payment receipts (`VNS/RCPT/...`) operate normally. | Supply CA-verified GST %, SAC/HSN (`998533`), inclusive/exclusive mode, and seller GSTINs via `/admin/react/finance` (`POST /api/v1/finance/gst-policy`) before issuing GST `tax_invoice`s. |
| **D-13** | Cancellation fee / pro-rata & refund approval thresholds | **SUPERADMIN-ONLY AT LAUNCH** | `routes/v1/financeRouter.js` (`POST /api/v1/finance/refunds/:id/approve`) enforces `finance.refund.approve` (`superadmin` only) with `refundThresholdConfigured: false, maxThreshold: 0`. Non-superadmin refund approvals are blocked (`403`). | Confirm superadmin-only refunds for launch OR define pro-rata fee formula + delegated ₹ thresholds. |
| **D-01, D-02, D-19, D-20** | Solar slab mode, min billing unit, panel brackets & ₹ floors | **ADMIN-CONFIGURABLE / SAFE FALLBACK** | `pricingService.js` defaults to `single_slab` and blocks automated solar quoting (`400 SOLAR_TIERS_MISSING`) if active tiers are not seeded. Existing `solar_pricing_tiers` (`3` legacy rows) & manual booking pricing work safely. | Supply Varanasi/Noida solar panel slab table & minimum ₹ floors before activating automated Solar AMC quotes. |
| **D-03..D-07** | DCC anniversary clamping (`month-end`), `company_missed` no-expiry, closure `reschedule`, `customer_unavailable` forfeit, 6-month solar validity | **SAFE DEFAULTS ACTIVE** | Implemented deterministically in `dccRecurrenceService.js`, `operationalCalendarService.js`, and `solarAmcService.js`. | Owner ratification at convenience (does not block launch). |
| **D-11** | Coupon stacking & manual discount caps | **NO AUTO-STACKING** | Coupons do not auto-stack in `pricingService.js`. | Define max manager discount % if non-superadmin staff create discounted bookings. |
| **D-15** | Staff PWA offline queue & photo/GPS rules | **ACTIVE (BEST-EFFORT GPS)** | Offline sync + camera photo on completion; GPS captured without blocking basement/low-signal washes. | Complete physical Android/iOS validation post-cutover (or accept desktop emulation baseline as known launch limitation). |

---

## 3. Explicitly Deferred Post-Launch Scope (Non-Blocking)

- **D-10 (Automated Fuel Allowance):** Explicitly deferred post-launch; marked `Not Integrated` in `PayrollPage.jsx` (`0` auto-calculated fuel in PG payroll runs).
- **CUST-P10 (Authenticated Customer Portal `/portal`):** Explicitly deferred post-launch; `public/home.html` remains the public website & lead-capture entry point.
- **D-14 (Automated WhatsApp/SMS Reminder Cadence):** Deferred to Phase 12/13; manual operations messaging continues.
- **D-16 / OPS-P1C-PIN / OBS-Q1-LEG / UX-P1D-COPY:** Non-blocking governance/hygiene items deferred post-cutover (`display_pin` drop only after `scrypt:` verification, legacy `19` `subscriptions` retained read-only, homepage copy refresh).
