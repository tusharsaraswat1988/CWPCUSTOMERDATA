# CWP WS-B10.6 — Unresolved Owner Decision Register

**Date (`Asia/Kolkata`):** 2026-12-23  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 (§20), `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`

---

## 1. Confirmed / Approved Decisions (Locked)

- **D-08:** Solar AMC Full Advance Payment (`billingTrigger = 'advance'`).
- **D-09:** Training-day pay (`cleaner` = `fixed_stipend`; manager roles = `paid`; `workforce.compensation.manage`).
- **D-17:** 7-role RBAC & 6-tier org containment matrix.
- **D-18:** Zero salary/payroll exposure in Staff PWA.

## 2. Unresolved Business & Policy Decisions Requiring Owner Input

| ID | Decision Required | Affected Workflows | Current Fail-Closed Behaviour | Exact Owner Input Required |
|---|---|---|---|---|
| **D-12** | GST rate %, HSN/SAC codes, and seller GSTIN by service & Business Unit | Taxable invoicing, Solar/DCC advance invoices, Finance | `gstInvoiceService.js` returns `409 TAX_POLICY_INCOMPLETE` | CA-verified GST rate/HSN/SAC matrix & BU GSTINs (or confirm non-GST receipts at launch). |
| **D-13** | Cancellation fees, pro-rata refund formula, and per-role refund approval ₹ thresholds | Finance Refunds, Booking/Contract cancellations | `receivablesService.js` sets `maxThreshold = 0` (non-superadmin blocked) | Approve Superadmin-only refunds at launch OR supply pro-rata formula + role ₹ caps. |
| **D-01 / D-02 / D-19 / D-20** | Solar pricing calculation (`single_slab` vs `progressive`), minimum billing unit, panel slab boundaries, ₹ rates & ₹ floors per city | Catalogue Solar Quote Simulator, Solar Price Book | `solar_pricing_tiers` has `0` rows; quote endpoint returns `400 SOLAR_TIERS_MISSING` | Confirm slab model + minimum unit + supply Varanasi/Noida panel brackets, ₹ rates & ₹ floors. |
| **D-10** | Fuel reimbursement evidence rules & ₹/km rate per Business Unit | Staff Fuel Claims submission & Admin approval | `payrollRouter.js` returns `409 FUEL_POLICY_NOT_CONFIGURED`; UI labels seeded test row as unapproved | Approve ₹/km rates & evidence rules per BU OR confirm deferral post-launch. |
| **D-03..D-07** | DCC 29th–31st clamping (`D-03`), `company_missed` expiry (`D-04`), holiday closure default (`D-05`), `customer_unavailable` forfeit (`D-06`), 6-month solar expiry (`D-07`) | DCC recurrence, carry-forward, holiday rescheduling, Solar AMC expiry | Safe defaults active (month-end clamp, never auto-expire, `reschedule`, forfeited unless override, strict expiry) | Confirm safe defaults or specify overrides. |
| **D-15 / D-16** | Confirm best-effort GPS + mandatory photo (`D-15`) and ratify React 19 + Vite 6 + Tailwind v4 stack (`D-16`) | Staff PWA field execution & architecture ADR | Best-effort GPS + mandatory photo active; React 19 stack live | Formal owner sign-off. |
| **OPS-P1C-PIN / OBS-Q1-LEG / B7-C DDL** | Drop `staff_auth.display_pin` (`4` rows), disposition of `19` legacy Prod `subscriptions`, execute `CWP_B8_5_CLEANUP_EXECUTION_PLAN.sql` (`12` 0-row tables) | Cutover & database hygiene | Preserved read-only until cutover approval | Explicit cutover authorization. |

## 3. Intentionally Deferred Items

- **D-11:** Coupons & promo stacking (deferred).
- **D-14 & Phases 12–15:** Automated WhatsApp/SMS/Email comms, Smart Operations Assistant, Payment Gateway (deferred).
- **CUST-P10:** Authenticated Customer Portal (`/portal`) (deferred post-cutover).
