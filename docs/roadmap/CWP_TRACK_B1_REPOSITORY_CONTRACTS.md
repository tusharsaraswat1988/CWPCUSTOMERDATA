# CWP Track B1 — Repository Contracts

**Document ID:** `CWP_TRACK_B1_REPOSITORY_CONTRACTS`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Barrel Export:** `db/repositories/index.js`

---

## 1. Common Adapter Contract

Every Track B1 adapter factory accepts `{ db = defaultDb } = {}` and exposes:
- `checkReadiness(client = null)` -> `{ ready: boolean, persistenceMode: 'postgresql' | 'unavailable', requiredMigration: string }`
- `assertReady(client = null)` -> throws `Error` (`code: 'PERSISTENCE_UNAVAILABLE'`, `statusCode: 503`) if schema tables are absent. **No silent fallback.**

---

## 2. Exported Adapters & Key Methods

| Barrel Key | File | Methods | Key Guarantees |
|---|---|---|---|
| `catalogueEntitlementsPg` | `db/repositories/catalogueEntitlementsPgRepo.js` | `createServiceVersion`, `createPackageVersion`, `createAddonVersion`, `listCities`, `listZones`, `createPurchaseSnapshot`, `applyEntitlementEvent` | Idempotent `sale_reference`, `FOR UPDATE` balance check, append-only `entitlement_ledger`. |
| `bookingCalendarPg` | `db/repositories/bookingCalendarPgRepo.js` | `getOperatingHours`, `listClosures`, `reserveSlot`, `recordWorkOccurrenceOutcome` | 15-min slot alignment (`isValidSlotStep`), closure rejection, capacity lock, `company_missed`-only carry-forward. |
| `contractsPg` | `db/repositories/contractsPgRepo.js` | `createContract`, `appendAmendment`, `recordSolarInspection`, `listContracts` | Transactional `contract_events` insert, idempotent `idempotency_key`, legacy `subscriptions` untouched. |
| `financeGstPg` | `db/repositories/financeGstPgRepo.js` | `appendLedgerEntry`, `getGstPolicy`, `issueInvoice`, `createRefundRequest` | Append-only ledger, zero hardcoded GST rates, `billing_trigger` default `'advance'`, rejects `pending_verification` refunds. |
| `workforcePayrollPg` | `db/repositories/workforcePayrollPgRepo.js` | `listCompensationConfigs`, `createCompensationConfig`, `createPayrollRun`, `recordSalarySettlement` | Requires `finalized`/`partially_settled` run status, records `payroll_audit_events`, zero invented formulas. |
