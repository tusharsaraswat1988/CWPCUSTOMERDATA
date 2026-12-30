# CWP Phase 3 — Consolidated Owner Decision Register

**Date (`Asia/Kolkata`):** 30 December 2026  
**Authority:** Reconciled directly from `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` and `CWP_B10_8_OWNER_APPROVAL_SUMMARY.md`. Recommendations are **not** approvals — all unresolved policies remain **fail-closed** until explicit owner sign-off.

| ID | Business Question | Current Behavior (Fail-Closed?) | Available Options | Recommended Option & Rationale | Financial / Operational Impact | Prevents Release? |
|---|---|---|---|---|---|---|
| **D-01** | Solar slab calculation: `single_slab` vs `progressive`? | Both implemented; `solar_pricing_tiers` = `0` rows (**Fail-Closed**) | A: `single_slab` · B: `progressive` | **A (`single_slab`)** — simpler customer verification | Changes multi-panel quote & contract totals | Yes (Solar quoting) |
| **D-02** | Solar minimum billing unit? | Supports scoped floors (**Fail-Closed** until configured) | A: `per_visit` · B: `per_contract` | **A (`per_visit`)** — protects unit economics per dispatch | Prevents under-billing small rooftop visits | Yes (Solar quoting) |
| **D-03** | Anniversary clamping for DCC start dates on 29th–31st? | Clamps to month-end (`28/29/30`) (Safe default) | A: Month-end clamp · B: Fixed `28th` | **A (Month-end clamp)** — keeps calendar alignment | Prevents missed/drifted monthly cycles | No (safe default active) |
| **D-04** | Can `company_missed` DCC carry-forward ever expire? | Never auto-expires; manual manager settle (Safe default) | A: Never auto-expire · B: Expire after N days | **A (Never auto-expire)** — protects customer trust | Liabilities remain visible until settled | No (safe default active) |
| **D-05** | Holiday closure rescheduling behavior? | Per-closure configurable; `reschedule` default | A: `reschedule` default · B: `exclude` default | **A (`reschedule` default)** — preserves service delivery | Governs holiday crew workload | No (safe default active) |
| **D-06** | `customer_unavailable` / `customer_skipped` treatment? | Forfeited unless manager override (Safe default) | A: Forfeit unless override · B: N grace reschedules | **A (Forfeit unless override)** — prevents backlog | Affects entitlement balances & capacity | No (safe default active) |
| **D-07** | Half-yearly Solar AMC validity & unused visit expiry? | Strict `end_date` expiry (Safe default) | A: Strict expiry + manual extend · B: 30-day grace | **A (Strict expiry)** — clean accounting | Governs revenue recognition | No (safe default active) |
| **D-10** | Fuel reimbursement ₹/km rate & evidence rules? | **Fail-Closed** (`409 FUEL_POLICY_NOT_CONFIGURED`) | A: Supply rates/BU · B: Defer automated claims | **B (Defer at launch)** or **A** with verified rates | Prevents unauthorized client-supplied fuel claims | Yes (Fuel claims only) |
| **D-12** | GST %, HSN/SAC & BU GSTINs? | **Fail-Closed** (`409 TAX_POLICY_INCOMPLETE`) | A: CA-verified matrix · B: Non-GST receipts at launch | **A (Supply CA-verified matrix)** | Statutory tax compliance | **Yes (Tax invoices)** |
| **D-13** | Cancellation fees, pro-rata formula & refund thresholds? | **Fail-Closed** (`maxThreshold = 0`) | A: Superadmin-only · B: Role ₹ caps + formula | **A (Superadmin-only at launch)** | Prevents unauthorized refunds | Yes (Delegated refunds) |
| **D-15** | Staff PWA photo/GPS requirements by service? | Mandatory live photo + best-effort GPS (Safe default) | A: Best-effort GPS + live photo · B: Strict GPS block | **A** — prevents basement parking failures | Field execution reliability | No (safe default active) |
| **D-16** | Ratify React 19 + Vite 6 + Tailwind v4 stack? | Implemented de facto | A: Ratify current stack | **A (Ratify)** | Governance ADR only | No |
| **D-19** | Solar slab panel brackets & ₹/panel rates (Varanasi/Noida)? | **Fail-Closed** (`SOLAR_TIERS_MISSING`) | A: Provide rate card | **A (Provide rate card)** | Required for Solar AMC quoting | Yes (Solar quoting) |
| **D-20** | Solar minimum billing ₹ floors by plan/city/zone? | **Fail-Closed** (`0` if unconfigured) | A: Provide floors alongside `D-19` | **A (Provide ₹ floors)** | Prevents unprofitable small visits | Yes (Solar quoting) |

**Previously Approved & Locked (Enforced):** `D-08` (Solar AMC advance billing), `D-09` (Training pay policy), `D-17` (7-role RBAC & 6-tier containment), `D-18` (Zero payroll exposure in Staff PWA).
