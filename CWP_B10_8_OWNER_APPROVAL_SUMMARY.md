# CWP WS-B10.8 — Owner Approval Summary (Executive Sign-Off Checklist)

**Date (`Asia/Kolkata`):** 2026-12-23  
**Purpose:** Single-page owner sign-off checklist organized by operational priority.

---

## 1. Required Before Financial Workflows Are Enabled
- [ ] **D-12 (GST):** Supply CA-verified GST %, HSN/SAC & BU GSTINs — OR confirm non-GST receipts only at launch.
- [ ] **D-13 (Refunds):** Confirm Superadmin-only refunds at launch — OR supply pro-rata formula & per-role ₹ caps.
- [ ] **D-10 (Fuel Claims):** Approve ₹/km rate(s) & evidence rules per BU — OR confirm deferral post-launch.

## 2. Required Before Solar Pricing / Billing Activation
- [ ] **D-01 & D-02 (Solar Model):** Confirm `single_slab` (recommended) vs `progressive` and `per_visit` (recommended) min unit.
- [ ] **D-19 & D-20 (Solar Rate Card):** Supply Varanasi & Noida panel brackets, ₹/panel rates, and ₹ floors.

## 3. Blocking Operational Enablement (Confirm Safe Defaults)
- [ ] **D-03:** Confirm month-end clamping (`28/29/30`) for 29th–31st DCC start dates.
- [ ] **D-04:** Confirm `company_missed` carry-forward never auto-expires (manager settlement).
- [ ] **D-05:** Confirm holiday closures default to `reschedule` (per-closure override).
- [ ] **D-06:** Confirm `customer_unavailable` is forfeited unless manager overrides.
- [ ] **D-07:** Confirm strict `end_date` expiry on half-yearly Solar AMC plans.
- [ ] **D-15:** Confirm mandatory photo proof + best-effort GPS on Staff PWA.

## 4. Documentation, Technical Cleanup & Test Governance
- [ ] **D-16:** Ratify React 19 + Vite 6 + Tailwind v4 stack ADR.
- [ ] **Category D Docs:** Approve archiving `docs/templates/CWP_CUSTOMER_IMPORT_GUIDE.md` & `docs/design-system/*` (7 files).
- [ ] **OPS-P1C-PIN:** Authorize `ALTER TABLE public.staff_auth DROP COLUMN IF EXISTS display_pin` (after `scrypt:` parity check).
- [ ] **OBS-Q1-LEG & B7-C DDL:** Approve Prod legacy `subscriptions` (`19` rows) disposition & `CWP_B8_5_CLEANUP_EXECUTION_PLAN.sql` (`12` 0-row tables).
- [ ] **B5.B2 Block 9:** Authorize dedicated disposable `TEST_DATABASE_URL` for live-PG TX atomicity test.
