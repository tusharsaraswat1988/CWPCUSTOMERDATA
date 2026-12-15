# CWP Phase 5 — Contract Architecture

## 1. Canonical Contract State Machine

Contract status is strictly separated from `work_status`, `booking_status`, `entitlement_status`, and `payment_status`.

### 1.1 Supported States (11)
1. `draft` — Initial unquoted contract record.
2. `quoted` — Server-authoritative commercial quote locked against a published catalogue version.
3. `pending_confirmation` — Awaiting customer/admin confirmation or payment pre-condition.
4. `active` — Live contract; entitlements issued; eligible for booking/recurrence execution.
5. `suspended` — Temporarily paused (e.g., customer hold, payment default, operational pause); blocks new reservations and recurring generation.
6. `on_hold` — Operational or administrative hold pending review.
7. `expired` — Validity window elapsed without renewal (`end_date` passed); never silently extended.
8. `renewal_pending` — Renewal quote/offer generated prior to or upon expiry.
9. `renewed` — Superseded by a new contract/version; historical snapshot preserved read-only.
10. `cancelled` — Cancelled prior to/during term with approved entitlement release/reversal.
11. `terminated` — Early termination for cause/breach with audit reason and entitlement closure.

### 1.2 Allowed Transitions
- `draft` -> `quoted`, `pending_confirmation`, `cancelled`
- `quoted` -> `pending_confirmation`, `active`, `cancelled`, `expired`
- `pending_confirmation` -> `active`, `cancelled`, `on_hold`
- `active` -> `suspended`, `on_hold`, `renewal_pending`, `expired`, `cancelled`, `terminated`
- `suspended` -> `active`, `on_hold`, `cancelled`, `terminated`, `expired`
- `on_hold` -> `active`, `suspended`, `cancelled`, `terminated`, `expired`
- `renewal_pending` -> `renewed`, `active`, `expired`, `cancelled`
- `expired` -> `renewal_pending`, `renewed`
- `renewed` -> `[]` (terminal; new contract carries forward)
- `cancelled` -> `[]` (terminal)
- `terminated` -> `[]` (terminal)

---

## 2. Core Contract Data Model

Every contract record carries:
- `id` (UUID) and `contractNumber` (e.g., `CWP-CNT-YYYYMM-XXXXXX`, unique).
- `contractType`: `'dcc'` | `'solar_amc'` | `'detailing_amc'` | `'custom'`.
- `customerId`, `assetId`, `assetType` (`'vehicle'` | `'solar_installation'`).
- `businessUnitId`, `cityId`, `zoneId` (explicit 6-tier org containment).
- `serviceId` / `serviceCode`, `packageId` / `packageCode`.
- `catalogueVersionId` / `catalogueVersionNumber` (published version at purchase).
- `commercialSnapshot` (frozen `Object.freeze` JSONB of server-computed pricing, tiers, add-ons, taxes, discounts).
- `startDate`, `endDate`, `firstBookingDate` (cycle anchor).
- `billingFrequency` (`'one_time'` | `'monthly'` | `'quarterly'` | `'semi_annual'` | `'annual'` | `'custom'`).
- `serviceFrequency` (`'daily'` | `'alternate'` | `'weekly'` | `'monthly'` | `'quarterly'` | `'annual'` | `'one_time'` | `'custom'`).
- `validityRules` (`{ validityDays, graceDays, carryForwardMaxDays, carryForwardEligible }`).
- `renewalPolicy` (`{ autoRemindDaysBefore, allowAutoQuote, priceFromCurrentCatalogue: true }`).
- `cancellationPolicy` (`{ releaseReserved, reverseUnconsumed, allowPartialRefund }`).
- `purchaseSnapshotId` & `entitlementAccountIds` (linkage to Phase 3 `entitlementService`).
- `parentContractId` & `versionNumber` (lineage across renewals/amendments).
- `auditHistory` (append-only actor, timestamp, action, before/after state, reason).

---

## 3. Security, Ownership & Idempotency Boundaries

- **D-17 RBAC:** Enforced on every `/api/v1/contracts/*` route via `orgScopeService.assertPermission`.
- **Cross-City / Cross-BU Guard:** `assertBusinessUnitAccess` and `assertCityAccess` fail closed on mismatch.
- **Customer & Asset Ownership:** `asset.customer_id === customer.id` verified before contract creation, activation, or amendment; `customer` role restricted to `portal.self.read` on own `customerId`.
- **Server-Authoritative Pricing:** Client-supplied `unitPrice`, `totalAmount`, `discountAmount`, `taxAmount` are rejected (`400 CLIENT_PRICE_REJECTED`).
- **Concurrency & Idempotency:** Activation and renewal accept `Idempotency-Key` and lock/guard against duplicate issuance (`purchaseSnapshot` keyed by `saleReference = contract:${contractId}:v${versionNumber}`).
- **Outbox & Audit:** Every lifecycle mutation emits a canonical `outboxService.buildOutboxEnvelope` event (`contract.created`, `contract.activated`, `contract.suspended`, `contract.resumed`, `contract.renewed`, `contract.amended`, `contract.cancelled`, `contract.terminated`, `contract.expired`).
