# CWP — Baseline Full Schema Equivalence Audit (`000_baseline.sql` vs `001`–`066`)

**Document ID:** `CWP_BASELINE_FULL_SCHEMA_EQUIVALENCE_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Files Audited:** `migrations/000_baseline.sql` vs `migrations/001_brd_schema.sql` through `migrations/066_quarterly_semi_annual_annual_frequencies.sql` (zero DB connections)

---

## 1. Object-by-Object Static Comparison

| Object Category | `000_baseline.sql` | Cumulative `001`–`066` | Missing in `000_baseline.sql` | Extra in `000_baseline.sql` | Notes |
|---|---:|---:|---:|---:|---|
| **Tables** | 134 | 100 | **0** | 34 | Extra 34 are pre-001/legacy tables (`customer_packages`, `hybrid_packages`, `subscriptions`, etc.) |
| **Columns** | All matched | All matched | **0** | — | Verified via `lib/schemaPreflight.js` |
| **Views** | 1 (`v_payments_effective`) | 1 (`v_payments_effective`) | **0** | 0 | Exact match |
| **Functions** | 7 | 4 | **0** | 3 | Extra 3 are legacy helper functions |
| **Triggers** | 8 | 5 | **0** | 3 | Extra 3 are legacy triggers |
| **Indexes** | 198 | 103 | **3** | 98 | Missing: `uq_locations_one_primary`, `uq_vehicles_cust_reg`, `uq_route_stops_active_vehicle` (all from `001_brd_schema.sql`) |
| **Constraints** | 1,995 | 66 | **~12 real** | 1,947 | Missing from `001_brd_schema.sql`: `chk_customers_nonlead_phone`, `chk_customers_active_deleted`, `chk_locations_address_nonempty`, `fk_vehicles_location_customer`, `chk_staff_phone_nonempty`, `uq_services_category_name`, `fk_service_jobs_*`, `chk_service_jobs_asset_match`; from `050`: `uq_zones_city_code`; (`uq_service_version_num` from `052` is added by `068_catalogue_version_unique.sql`) |
| **Sequences** | 6 | 0 | **0** | 6 | Plus `DEFAULT nextval(...)` / `gen_random_uuid()` |
| **Identity Columns** | 0 | 0 | **0** | 0 | Uses `UUID`/`SERIAL` defaults |
| **Extensions** | 1 (`pgcrypto`) | 1 (`pgcrypto`) | **0** | 0 | Exact match |
| **Custom Types / Enums** | 0 | 0 | **0** | 0 | Uses `VARCHAR` + `CHECK` constraints |
| **RLS Policies** | 0 | 0 | **0** | 0 | App-layer RBAC |
| **Grants / Permissions** | 0 | 0 | **0** | 0 | Default owner role (`neondb_owner`) |
| **DML / Data Side Effects** | 0 `INSERT`/`UPDATE`/`DELETE` | `047` has `DELETE` | N/A | N/A | `000_baseline.sql` is pure DDL; `067`–`075` have no `001`–`066` dependencies on those missing `001` constraints |

---

## 2. Justification of Pre-Recording `001`–`066`

- **Why the 3 indexes and ~12 constraints from `001`/`050` are absent:** `000_baseline.sql` was dumped from DB-DEV at schema `066` (which evolved from legacy schema + `033_upgrade_legacy_to_brd_v1.sql` rather than a fresh `001_brd_schema.sql`). Notably, `068_catalogue_version_unique.sql` already explicitly reconciles `uq_service_version_num`.
- **Verdict on Pre-Recording `001`–`066`:** Pre-recording `001`–`066` in `meta.schema_migrations` on a blank database is **justified for `067`–`075` execution** (all tables, columns, views, functions, triggers, and extensions exist), **provided** the missing `001`/`050` uniqueness/check constraints (`uq_locations_one_primary`, `uq_vehicles_cust_reg`, `uq_route_stops_active_vehicle`, `uq_zones_city_code`, etc.) are noted and optionally reconciled in a future additive migration.
