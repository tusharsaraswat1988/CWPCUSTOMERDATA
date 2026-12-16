# CWP Track B2A — Adapter-to-Schema Compatibility Matrix

**Document ID:** `CWP_TRACK_B2A_ADAPTER_SCHEMA_COMPATIBILITY_MATRIX`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## 1. Compatibility Summary

All five Track B1 PostgreSQL adapters were audited line-by-line against `migrations/049–056`:
- **Direct SQL Mismatches Found:** **0** against the target `052`–`056` definitions.
- **049–051 Prerequisite Coverage:** Confirmed — `050` provides `cities`, `zones`, and `idempotency_keys`; `051` provides `leads` and constraint parity; `049` reconciles `service_jobs.scheduled_time` and `customers.source_row_index`.
- **Conditional Dormant-Table Watch Item:** In `052`, `purchase_snapshots`, `entitlement_accounts`, and `entitlement_ledger` already exist in prod from `002`–`032`; staging pre-flight must verify their column lists match `052` (and `catalogueEntitlementsPgRepo.js`).

---

## 2. Adapter-by-Adapter Mapping

| Adapter & Method | Tables & Key Columns | Indexes / Constraints Used | Tx / Idempotency / Concurrency | Migration |
|---|---|---|---|---|
| **`catalogueEntitlementsPgRepo.js`** | | | | |
| `createServiceVersion`, `createPackageVersion`, `createAddonVersion` | `service_versions`, `package_versions`, `addon_versions` | `uq_service_version_num`, `uq_package_version_num`, `uq_addon_version_num` | Single `INSERT ... RETURNING *` | `052` |
| `listCities`, `listZones` | `cities` (`business_unit_id`, `is_active`), `zones` (`city_id`, `is_active`) | `idx_cities_bu`, `idx_zones_city` | Read-only parameterized | `050` |
| `createPurchaseSnapshot` | `purchase_snapshots` (`sale_reference`, `customer_id`, `business_unit_id`, `city_id`, `pricing_snapshot`) | `UNIQUE (sale_reference)` | `withTransaction`, idempotent replay on `sale_reference` | `052` (`050` FKs) |
| `applyEntitlementEvent` | `entitlement_accounts`, `entitlement_ledger` (`event_type`, `quantity`, `balance_after`, `idempotency_key`) | `chk_entitlement_balance`, `UNIQUE (idempotency_key)` | `withTransaction` + `FOR UPDATE` row lock + append-only ledger | `052` |
| **`bookingCalendarPgRepo.js`** | | | | |
| `getOperatingHours`, `listClosures` | `operating_hours`, `operational_closures` | `chk_closure_dates` | Read-only parameterized | `053` (`050` FKs) |
| `reserveSlot` | `slot_reservations`, `operational_closures` | `idx_slot_res_lookup`, `UNIQUE (idempotency_key)` | `withTransaction`, 15-min step check, closure check, `FOR UPDATE` capacity check | `053` |
| `recordWorkOccurrenceOutcome` | `work_occurrences`, `carry_forward_obligations` | `uq_work_occ_booking_date` | `withTransaction`; carry-forward ONLY when `work_status = 'company_missed'` | `053` |
| **`contractsPgRepo.js`** | | | | |
| `createContract`, `listContracts` | `contracts`, `contract_events` | `UNIQUE (contract_number)`, `UNIQUE (idempotency_key)`, `chk_contract_dates`, `idx_contracts_*` | `withTransaction`, idempotent replay, append-only `contract_events` | `054` (`050`–`053` FKs) |
| `appendAmendment` | `contract_amendments` | `UNIQUE (idempotency_key)`, `idx_contract_amendments_contract` | `withTransaction`, immutable insert | `054` |
| `recordSolarInspection` | `solar_inspection_records` | `idx_solar_inspections_contract_asset` | Parameterized `INSERT ... RETURNING *` | `054` |
| **`financeGstPgRepo.js`** | | | | |
| `appendLedgerEntry` | `financial_ledger_entries` | `UNIQUE (transaction_ref)`, `UNIQUE (idempotency_key)`, `idx_fin_ledger_*` | `withTransaction`, append-only | `055` (`050` FKs) |
| `getGstPolicy` | `gst_tax_policies` (`business_unit_id`, `service_code`, `tax_enabled`, `rate_pct`) | `tax_rate_pct` nullable (no invented rates) | Read-only | `055` |
| `issueInvoice` | `invoices`, `invoice_lines` | `UNIQUE (invoice_number)`, `UNIQUE (idempotency_key)`, `chk_invoice_receivable_invariant` | `withTransaction`, default `billing_trigger = 'advance'` | `055` (`054` FK) |
| `createRefundRequest` | `refund_requests` | `UNIQUE (refund_number)`, `UNIQUE (idempotency_key)` | Rejects `pending_verification` / unverified payments (`UNVERIFIED_PAYMENT_REJECTED`) | `055` |
| **`workforcePayrollPgRepo.js`** | | | | |
| `listCompensationConfigs`, `createCompensationConfig` | `staff_compensation_configs` | `idx_staff_comp_lookup`, `chk_comp_dates` | Zero invented fuel/proration/incentive formulas | `056` (`050` FKs) |
| `createPayrollRun` | `payroll_runs`, `payroll_audit_events` | `UNIQUE (business_unit_id, period_code)`, `chk_payroll_dates` | `withTransaction` + audit event | `056` |
| `recordSalarySettlement` | `payroll_runs`, `salary_settlements`, `payroll_audit_events` | `UNIQUE (idempotency_key)`, `idx_salary_settlements_run_staff` | `withTransaction` + `FOR UPDATE` on run; requires `finalized` / `partially_settled` | `056` (`055` FK) |
