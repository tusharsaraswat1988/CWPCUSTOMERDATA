# CWP Phase 3 — Entitlement Engine Specification

## 1. Core Model

- **`purchase_snapshots` (Immutable):** Freezes `customer_id`, `business_unit_id`, `city_id`, `asset_id`, `package_version_id`, `pricing_breakdown`, and `included_services` at purchase time.
- **`entitlement_accounts`:** One account per `(purchase_snapshot_id, service_id, asset_id)` tracking `purchased_qty`, `adjusted_qty`, `reserved_qty`, `consumed_qty`, `expired_qty`, `refunded_qty`, `remaining_qty`, `valid_from`, `valid_to`, and `status` (`active`, `exhausted`, `expired`, `cancelled`).
- **`entitlement_ledger` (Append-Only):** Records every `issue`, `reserve`, `consume`, `release`, `reverse`, `adjust`, `expire`, `cancel` event with `idempotency_key`, `actor`, `work_occurrence_id`, and `balance_after`.

## 2. Invariants & Guards

- **Balance Invariant:** `remaining_qty = purchased_qty + adjusted_qty - reserved_qty - consumed_qty - expired_qty - refunded_qty >= 0`.
- **Transactional & Idempotent:** Every mutation runs inside `db.withTransaction`, locks the account row (`FOR UPDATE` in SQL / per-account lock in memory), and checks `idempotency_key` to prevent double consumption or double reversal.
- **Scope & Ownership Guards:**
  - `customer_id` on the entitlement account MUST match the target customer/job.
  - `city_id` / `business_unit_id` on the entitlement account MUST match the target work/job city & BU (blocks cross-city entitlement usage).
  - Consumption fails if `now < valid_from` or `now > valid_to`, or if `status !== 'active'`, or if `remaining_qty + reserved_qty < qty`.
- **DCC & Car Wash Rule:** Car wash package entitlements NEVER auto-generate recurring jobs; DCC recurring occurrence generation remains Phase 4.
