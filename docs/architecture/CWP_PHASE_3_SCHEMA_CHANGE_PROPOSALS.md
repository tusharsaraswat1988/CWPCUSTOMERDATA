# CWP Phase 3 — Schema Change Proposals (Local Draft Only — Not Executed)

**Constraint:** Zero DDL/DML executed. `migrations/052_phase3_catalogue_pricing_entitlements.sql` is drafted locally and NOT executed.

---

## 1. Reconciliation with Production Schema Comparison

Per [`CWP_PRODUCTION_SCHEMA_DIFFERENCE_REGISTER.md`](file:///d:/cwp%20customer%20data%20app/docs/architecture/CWP_PRODUCTION_SCHEMA_DIFFERENCE_REGISTER.md):
- Production (`neondb`) already has dormant SEE tables (`service_versions`, `package_benefits`, `package_addons`, `package_pricing_rules`, `addon_service_applicability`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`) with active immutability triggers on `purchase_snapshots` and `entitlement_ledger`.
- Git `001_brd_schema.sql` only has `services`, `packages`, `package_items`, `solar_pricing_tiers`, `addons`, `bookings`, `booking_addons`.
- Therefore, `052_phase3_catalogue_pricing_entitlements.sql`:
  - Uses `CREATE TABLE IF NOT EXISTS` and `ADD COLUMN IF NOT EXISTS` so it **reuses** existing production SEE tables without dropping or recreating them.
  - Adds Phase 3 multi-city/versioning columns (`business_unit_id`, `city_ids`, `zone_ids`, `city_pricing`, `version_number`, `published_at`, `published_by`) cleanly.
  - Adds `package_versions` and `addon_versions` for full immutable versioning across services, packages, and add-ons.
  - Never deletes or recreates `purchase_snapshots`, `entitlement_accounts`, or `entitlement_ledger`.
