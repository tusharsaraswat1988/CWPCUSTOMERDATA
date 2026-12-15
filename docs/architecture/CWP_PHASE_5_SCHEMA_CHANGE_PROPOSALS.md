# CWP Phase 5 — Schema Change Proposals

**Status:** **LOCAL DRAFT ONLY — NOT EXECUTED**  
**Target Migration File:** `migrations/054_phase5_contract_management.sql`  
**Prerequisites:** `049`–`053` (all unexecuted/gated pending owner DDL authorization).

---

## 1. Legacy Compatibility & Non-Destructive Guarantees

- `public.subscriptions` and `public.subscription_vehicles` remain untouched (no `DROP`, no `RENAME`, no data backfill in `054`).
- Data migration/backfill from legacy `subscriptions` to `contracts` is intentionally separated into a future post-DDL backfill proposal after Phase 5 schema deployment and owner approval.
- Contract records (`public.contracts`) are strictly distinct from recurring work occurrences (`public.work_occurrences`) and bookings (`public.bookings`).

---

## 2. Proposed Tables in `054_phase5_contract_management.sql`

1. **`public.contracts`** — Canonical contract header with `contract_number` (UNIQUE), `contract_type`, `status` (11-state CHECK), `customer_id`, `asset_id`, `asset_type`, `business_unit_id`, `city_id`, `zone_id`, `service_id`, `package_id`, `catalogue_version_id`, `commercial_snapshot` (JSONB), `start_date`, `end_date`, `first_booking_date`, `billing_frequency`, `service_frequency`, `validity_rules` (JSONB), `renewal_policy` (JSONB), `cancellation_policy` (JSONB), `purchase_snapshot_id`, `parent_contract_id`, `version_number`, `idempotency_key` (UNIQUE).
2. **`public.contract_staff_assignments`** — Append-only staff assignment & substitution history (`primary`, `temp_cover`, `reassigned`).
3. **`public.contract_amendments`** — Immutable amendment/upgrade/downgrade/addon-attachment ledger with `before_snapshot`, `after_snapshot`, `price_delta`.
4. **`public.contract_events`** — Append-only contract lifecycle audit/timeline log.
5. **`public.solar_inspection_records`** — Asset-specific Solar AMC inspection & cleaning output records (`panel_count_checked`, `pre_clean_output_kw`, `post_clean_output_kw`, `inverter_status`, `hotspot_detected`).
6. **Additive Foreign Keys:** `public.bookings.contract_id` and `public.work_occurrences.contract_id` (nullable `UUID REFERENCES public.contracts(id) ON DELETE RESTRICT`).

---

## 3. Indexes

- `idx_contracts_customer_status` on `(customer_id, status)`
- `idx_contracts_scope_status` on `(business_unit_id, city_id, zone_id, status)`
- `idx_contracts_end_date_status` on `(end_date, status)`
- `idx_contracts_asset` on `(asset_type, asset_id)`
- `idx_contract_staff_contract` on `(contract_id, assigned_at DESC)`
- `idx_solar_inspections_contract_asset` on `(contract_id, asset_id, inspected_at DESC)`
