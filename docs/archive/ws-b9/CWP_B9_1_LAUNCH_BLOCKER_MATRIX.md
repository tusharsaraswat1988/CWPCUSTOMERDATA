# CWP Phase B9 — WS-B9.1: Launch Blocker Matrix

**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Classification of Unresolved Decisions

| Category | Decision IDs | Blocks Production Launch? | Current Fail-Closed / Safe Behavior |
|---|---|---|---|
| **Hard Launch Blockers** *(for respective capability)* | **`D-12`** (GST Matrix & BU GSTINs) | **YES** for live GST `tax_invoice` issuance | `409 TAX_POLICY_INCOMPLETE` blocks taxable invoices & renewals. |
| **Conditional Launch Blockers** *(for respective capability)* | **`D-13`** (Refund Thresholds) | **YES** for delegated manager refunds; **No** if Superadmin-only at launch | `maxThreshold: 0` blocks all non-superadmin refunds. |
| **Conditional Launch Blockers** *(for Solar AMC)* | **`D-01`**, **`D-02`**, **`D-19`**, **`D-20`** (Solar Pricing & Rate Card) | **YES** for Solar quoting/contracts; **No** for Car Wash / DCC | `400 SOLAR_TIERS_MISSING` (`solar_pricing_tiers` = `0` rows). |
| **Conditional Launch Blocker** *(for Fuel Claims)* | **`D-10`** (Fuel Evidence & ₹/km Rate) | **YES** for automated fuel claims; **No** if deferred post-launch | `409 FUEL_POLICY_NOT_CONFIGURED` blocks client-submitted fuel claims. |
| **Operational Policy Ratifications** | **`D-03`**, **`D-04`**, **`D-05`**, **`D-06`**, **`D-07`**, **`D-15`** | **No** (safe defaults active in code) | Conservative defaults active (month-end clamp, no auto-expiry, forfeiture, best-effort GPS). |
| **Deferred Scope** | **`D-11`** (Coupons), **`D-14`** (Comms), **`CUST-P10`** (`/portal`) | **No** | Not active / scaffolded only. |
| **Governance & Pre-Cutover Hygiene** | **`D-16`**, **`OPS-P1C-PIN`**, **`OBS-Q1-LEG`**, **`B7-C Step 5 DDL`** | **No** | Awaiting owner sign-off for post-cutover/cutover window. |
