# CWP Phase B9 — WS-B9.1: Refund Policy Decision Brief (`D-13`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** **OWNER INPUT REQUIRED** (Conditional Launch Blocker for delegated refunds)  
**Fail-Closed Guard:** `services/receivablesService.js:29, 543-550` (`refundPolicy: { configured: false, maxThreshold: 0 }`).

---

## 1. Exact Business Question
What are the refund eligibility rules, cancellation/pro-rata deduction formula, approval hierarchy, and maximum ₹ refund approval thresholds per role (`superadmin`, `business_unit_admin`, `finance_admin`, `city_manager`)?

## 2. Current Architecture & Fail-Closed Implementation
- **Refund Lifecycle (`services/receivablesService.js:517-611`):**
  - Strictly separates `requested` -> `approved` -> `processing` -> `completed` / `failed` / `rejected`.
  - Requires a confirmed payment and optional `creditNoteId` linkage; posts an immutable debit entry to `financial_ledger_entries` (`refund-paid:<id>`) upon completion and updates `payment.refundedAmount`.
  - `approveRefund()` calls `orgScopeService.assertPermission(scope, 'finance.refund.approve', { refundThresholdConfigured, maxRefundThreshold, refundAmount })`.
- **Current Fail-Closed State:** `store.refundPolicy` defaults to `{ configured: false, maxThreshold: 0 }`, blocking all non-superadmin refund approvals.

## 3. Choices & Consequences
- **Option A (Recommended for Launch):** Keep **Superadmin-only refunds** at launch (`maxThreshold: 0` for all delegated roles) and define the manual cancellation/pro-rata policy for Superadmin execution.
  - *Consequence:* Zero risk of unauthorized cash/UPI refunds by field or finance staff; Superadmin must handle all refund approvals.
- **Option B (Delegated Thresholds):** Define explicit ₹ thresholds per role (e.g., `finance_admin` ≤ ₹X, `superadmin` unlimited) and a standardized pro-rata formula for DCC/Solar mid-cycle cancellations.
  - *Consequence:* Faster customer refund turnaround, but requires clear policy governance and periodic audit review.

## 4. Exact Owner Inputs Required
1. Confirm **Option A (Superadmin-only at launch)** OR specify per-role maximum ₹ refund thresholds (**Option B**).
2. Confirm cancellation fee and pro-rata calculation formula for mid-cycle DCC and Solar AMC cancellations (and whether partial refunds are allowed against partially consumed packages).
