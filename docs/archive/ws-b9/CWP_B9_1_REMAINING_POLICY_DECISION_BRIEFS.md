# CWP Phase B9 — WS-B9.1: Remaining Policy Decision Briefs (`D-03`–`D-07`, `D-11`, `D-14`–`D-16`, `CUST-P10`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Status Summary:** Operational Policy Choices, Deferred Features, and Non-Blocking Ratifications.

---

## 1. Operational Policy Choices (Safe Defaults Implemented — Ratification Requested)

| ID | Topic & Exact Question | Implemented Default | Choices & Recommendation | Status |
|---|---|---|---|---|
| **D-03** | DCC anniversary clamping for 29th/30th/31st start dates? | `dccRecurrenceService.js:13-46` clamps to last day of shorter month (`28/29/30`). | **Option A (Recommended):** Keep month-end clamping. **Option B:** Clamp permanently to `28th`. | **OWNER INPUT REQUIRED** |
| **D-04** | `company_missed` DCC carry-forward expiry & settlement authority? | `dccRecurrenceService.js:80-92` never auto-expires; manual manager settle. | **Option A (Recommended):** Never auto-expire; manager-only settlement. **Option B:** Auto-expire after N days. | **OWNER INPUT REQUIRED** |
| **D-05** | Operational closure default action (`reschedule` vs `exclude`)? | `operationalCalendarService.js:10` supports per-closure `exclude`, `reschedule`, `carry_forward`. | **Option A (Recommended):** Default to `reschedule` (next open day) with per-closure override. | **OWNER INPUT REQUIRED** |
| **D-06** | `customer_unavailable` / `customer_skipped` forfeiture vs reschedule? | Kept distinct from `company_missed`; no automatic credit refund. | **Option A (Recommended):** Forfeited unless manager override. **Option B:** N grace reschedules/cycle. | **OWNER INPUT REQUIRED** |
| **D-07** | Half-yearly solar plan validity & unused visit expiry? | `solarAmcService.js:60-88` enforces strict `end_date` expiry. | **Option A (Recommended):** Strict 6-month expiry (manual manager extension for exceptions). **Option B:** 30-day grace. | **OWNER INPUT REQUIRED** |
| **D-15** | Staff PWA offline scope & mandatory photo vs GPS rules? | Photo proof enforced (`requirePhoto`); GPS best-effort (`046`) so basement washes never fail. | **Option A (Recommended):** Keep best-effort GPS + mandatory photo proof. **Option B:** Strict GPS hard-block. | **OWNER INPUT REQUIRED** |

---

## 2. Deferred Features (Confirm Deferral)

| ID | Topic | Current State | Recommendation | Status |
|---|---|---|---|---|
| **D-11** | Coupon stacking & manual discount limits | Coupons **deferred** (`pricingService.js` has no auto-stacking; manual overrides superadmin-restricted). | Confirm **D-11 Coupons deferred** post-launch; optionally confirm manual discount % cap for managers (e.g., 10%). | **DEFERRED** *(Manual caps: OWNER INPUT REQUIRED)* |
| **D-14** | Automated Customer Comms (WhatsApp/SMS/Email) | `outboxService.js` scaffold only; manual ops comms active. | Confirm deferral to Phase 12/13. | **DEFERRED** |
| **CUST-P10** | Authenticated Customer Portal (`/portal`) | Not built (`public/home.html` is marketing + lead capture). | Confirm deferral to post-cutover. | **DEFERRED** |

---

## 3. Non-Blocking Governance Ratifications & Cutover Hygiene

| ID | Topic | Current State | Status |
|---|---|---|---|
| **D-16** | React 19 + Vite 6 + Tailwind v4 stack ADR (`/admin`, `/staff`) | Implemented & live. | **OWNER INPUT REQUIRED** *(Formal ratification)* |
| **OPS-P1C-PIN** | Drop `staff_auth.display_pin` after `scrypt:` verification | `4` rows still have `display_pin` on DB-DEV. | **OWNER INPUT REQUIRED** *(Post-cutover hygiene)* |
| **OBS-Q1-LEG** | Disposition of `19` active legacy `subscriptions` rows in Prod | Preserved read-only. | **OWNER INPUT REQUIRED** |
| **B7-C Step 5 DDL** | Execute `CWP_B8_5_CLEANUP_EXECUTION_PLAN.sql` (`12` 0-row tables) | Proposed SQL ready; unexecuted. | **OWNER INPUT REQUIRED** |
