# CWP Final Owner Decision Pack

**Document ID:** `CWP_FINAL_OWNER_DECISION_PACK`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:48 +05:30`  
**Scope:** Complete owner sign-off pack for production release (`D-01`–`D-20`, `CUST-P10`, `₹300` discrepancy, and operational cleanup items).

---

## 1. Preserved Approved Decisions (No Re-Approval Needed)

| ID | Policy | Approved Value | Status |
|---|---|---|---|
| **D-08** | Solar AMC Payment Terms | **Option A — Full Advance Payment (`billingTrigger = 'advance'`)** | **PASS (Approved)** |
| **D-09** | Training-Day Pay & Attendance | `cleaner` = `fixed_stipend` (Admin ₹/day); `supervisor`/`city_manager`/`bu_admin`/`finance_admin` = `paid`; Monthly/Hybrid replacement = `YES`; authority = `workforce.compensation.manage` | **PASS (Approved)** |
| **D-17** | RBAC & Org Scope Matrix | 7-role matrix in `services/orgScopeService.js` | **PASS (Approved)** |
| **D-18** | Staff App Salary Visibility | Zero salary/payroll exposure in Staff PWA | **PASS (Approved)** |
| **Booking BU Backfill** | Assign `49` legacy bookings to `VNS-HQ` | Approved by owner; awaiting authorized production DDL window | **PASS (Approved / Pending Execution)** |

---

## 2. Pending Owner Decisions (`OWNER_DECISION_REQUIRED`)

### Commercial, Pricing & Invoicing (`D-01`, `D-02`, `D-11`, `D-12`, `D-19`, `D-20`)

| ID | Business Question | Current Implementation | Available Choices | Implications | Recommendation | If Left Unresolved |
|---|---|---|---|---|---|---|
| **D-01** | Solar slab calculation: `single_slab` vs `progressive`? | Both modes supported in `pricingService.js` | A: `single_slab` · B: `progressive` | Changes multi-panel quote totals | **Recommend A (`single_slab`)** for transparent customer quotes | Solar slab quotes require manual override |
| **D-02** | Solar minimum billing unit (per visit, contract, site, or tier)? | Configurable in `pricingService.js` | A: Per visit · B: Per contract · C: Per tier | Affects minimum invoice floor | **Recommend A (per visit)** | Minimum floor cannot be enforced automatically |
| **D-11** | Coupon stacking & max manual discount %? | Configurable in `pricingService.js` | A: No stacking, max 10% · B: Custom rules | Prevents unauthorized discounting | **Recommend A (no stacking, superadmin >10%)** | Manual discounts unconstrained |
| **D-12** | GST rate %, HSN/SAC codes, inclusive/exclusive mode & seller GSTINs per BU? | **Fails closed** (`TAX_POLICY_INCOMPLETE`) in `gstInvoiceService.js` | A: Supply CA-verified GST matrix · B: Defer GST invoices | Legal/tax compliance for `tax_invoice` | **Recommend A (CA-verified `998533` / GSTINs)** before invoicing | Live GST `tax_invoice` issuance remains **BLOCKED** |
| **D-19** | Solar slab panel boundaries & ₹ rates? | Admin-configurable in `052` | A: Provide Varanasi/Noida rates | Required to seed `service_versions` | **Recommend A** prior to Solar AMC launch | Solar quotes require manual entry |
| **D-20** | Solar minimum billing rupee values? | Admin-configurable in `052` | A: Provide ₹ floors per city/plan | Prevents under-billed small visits | **Recommend A** | No automatic floor |

### Recurrence, Calendar & Cancellation (`D-03`–`D-07`, `D-13`)

| ID | Business Question | Current Implementation | Available Choices | Implications | Recommendation | If Left Unresolved |
|---|---|---|---|---|---|---|
| **D-03** | DCC anniversary clamping for 29th/30th/31st? | Implemented in `dccRecurrenceService.js` | A: Clamp to month-end (`28/29/30`) · B: Fixed 28th | Affects monthly renewal dates | **Recommend A (clamp to last day of month)** | Renewal dates on 29–31 may drift |
| **D-04** | Can `company_missed` carry-forwards expire, and who settles them? | Never auto-expire (`053` `carry_forward_obligations`) | A: Never expire, manager settle · B: 30-day expiry | Protects customer trust vs liability | **Recommend A (no auto-expiry; manager-only settle)** | Unsettled obligations accumulate |
| **D-05** | Closure rescheduling target? | Per-closure `exclude` vs `reschedule` in `053` | A: `reschedule` next open day · B: `exclude` | Controls holiday/closure handling | **Recommend per-closure selectable (default `reschedule`)** | Admin must pick per closure |
| **D-06** | Are `customer_unavailable` / `customer_skipped` occurrences forfeited or rescheduled? | Kept distinct in `053`/`054` | A: Forfeited (no credit) · B: Grace reschedule | Affects DCC entitlement balances | **Recommend A (forfeited unless manager override)** | Cannot automate credit adjustments |
| **D-07** | Half-yearly solar plan validity & unused visit expiry? | Enforced in `solarAmcService.js` | A: Strict 6-month expiry · B: 30-day grace | Affects renewal & entitlements | **Recommend A (strict 6-month expiry)** | Unused visits require manual review |
| **D-13** | Cancellation fee / pro-rata formula & role refund approval thresholds? | **Fails closed** (`refundPolicy.configured = false`) | A: Define pro-rata + role ₹ threshold · B: Superadmin-only refunds | Controls refund risk | **Recommend B (superadmin-only refunds) at launch** | Non-superadmin refunds remain **BLOCKED** |

### Workforce, Platform & Roadmap (`D-10`, `D-14`–`D-16`, `CUST-P10`, Operational)

| ID | Business Question | Current Implementation | Available Choices | Implications | Recommendation | If Left Unresolved |
|---|---|---|---|---|---|---|
| **D-10** | Fuel allowance km evidence & fixed rates? | Marked `Not Integrated` in `PayrollPage.jsx` (`WP-01` tested offline) | A: Define km/fixed rates · B: Defer fuel module post-launch | Payroll automation scope | **Recommend B (defer automated fuel module; handle manually at launch)** | Automated fuel claims stay `Not Integrated` |
| **D-14** | Customer communication channels & reminder cadence? | Deferred to Phase 12/13 | A: Defer to Phase 12/13 | Keeps current release focused | **Recommend A (defer)** | Manual WhatsApp/calls continue |
| **D-15** | Staff PWA offline scope & mandatory photo/GPS rules? | Offline queue + photo on DCC/Special complete | A: Keep current rules + live GPS ping · B: Strict GPS required | Field crew UX & data quality | **Recommend A** | Physical device UAT sets final baseline |
| **D-16** | Ratify React 19 + Vite 6 + Tailwind v4 stack? | Live at `/admin/react` & `/staff/react` | A: Ratify ADR | Governance closure | **Recommend A (ratify)** | Formal ADR remains open |
| **CUST-P10** | Authorize Customer Portal (`/portal`)? | Not built (`public/home.html` active) | A: Defer post-Phase 10 · B: Commission now | Roadmap scope | **Recommend A (defer post-cutover)** | No impact on Admin/Staff launch |
| **-₹300 Discrepancy** | Approve corrections for `0f1fa1c3` & `1b38c473`? | Preserved untouched | See `CWP_HISTORICAL_FINANCIAL_DISCREPANCY_REVIEW.md` | Restores `total - paid = due` invariant | **Recommend Option A (zero `0f1fa1c3` due; confirm `1b38c473` status)** | Historical variance stays `-₹300.00` |
| **OPS-P1C-PIN / OBS-Q1-LEG / UX-P1D-COPY** | Drop `display_pin`, `19` legacy subscriptions, homepage copy | Preserved untouched | Approve cleanup post-`scrypt:` check | Schema & UI hygiene | **Recommend approve post-cutover** | Legacy artifacts remain read-only |
