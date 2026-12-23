# CWP Phase 5 — Renewal & Amendment Specification

## 1. Renewal Workflow

1. **Renewal Eligibility & Reminders (`detectExpiringContracts`):**
   - Evaluates active contracts against `endDate` and `renewalPolicy.autoRemindDaysBefore` (default 7 days) using IST dates.
   - Emits `contract.renewal_reminder` outbox event (idempotent per contract + reminder window).
2. **Renewal Quote (`generateRenewalQuote`):**
   - Transitions contract to `renewal_pending` (or generates offer while `active`/`expired`).
   - Always fetches the **current published catalogue version** and computes a fresh server-authoritative quote via `pricingService.calculateQuote`.
   - **Never** mutates the existing contract's `commercialSnapshot`.
3. **Renewal Execution (`renewContract`):**
   - Guarded by `Idempotency-Key` and duplicate-renewal lock (`alreadyRenewedToContractId` check).
   - Marks the prior contract as `renewed` (terminal, snapshot preserved).
   - Creates a **new** contract (`parentContractId = oldContract.id`, `versionNumber = oldContract.versionNumber + 1`, new `contractNumber`) in `active` state with the new `commercialSnapshot`.
   - Issues new entitlement accounts for the new validity window without altering prior entitlement ledger history.

---

## 2. Expiry Handling

- `expireElapsedContracts(asOfDate)` transitions `active` / `suspended` / `on_hold` / `renewal_pending` contracts whose `endDate < asOfDate` to `expired`.
- Never silently extends `endDate` or issues free entitlements.
- Expired contracts reject new bookings/recurrence generation until explicitly renewed.

---

## 3. Amendments, Upgrades & Downgrades

- `amendContract(contractId, { amendmentType, newPackageVersion, additionalAddonVersions, newPanelCount, newWeeklyOffDays, reason, idempotencyKey, actor, scope })`:
  - Supported `amendmentType`: `'upgrade'`, `'downgrade'`, `'addon_attach'`, `'schedule_change'`, `'asset_update'`.
  - Records an immutable entry in `contract.amendments` with `beforeSnapshot`, `afterSnapshot`, `priceDelta`, `reason`, `actor`, `amendedAt`.
  - For commercial changes (`upgrade`, `downgrade`, `addon_attach`), computes delta via `pricingService.calculateQuote` and adjusts/issues entitlements transactionally.
  - Emits `contract.amended` outbox event and audit log.

---

## 4. Suspension, Reactivation & Cancellation

- **Suspend (`suspendContract`):** Transitions `active` -> `suspended`; blocks new entitlement reservations and DCC recurrence generation.
- **Reactivate (`resumeContract`):** Transitions `suspended` / `on_hold` -> `active`; restores reservation eligibility.
- **Cancel (`cancelContract`) / Terminate (`terminateContract`):** Releases any reserved entitlements (`release`) and reverses/cancels remaining unconsumed entitlements (`cancel`) per `cancellationPolicy`, preserving consumed history.
