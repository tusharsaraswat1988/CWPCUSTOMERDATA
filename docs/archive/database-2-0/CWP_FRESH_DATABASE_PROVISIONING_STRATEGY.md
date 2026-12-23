# CWP — Fresh Database Provisioning Strategy

**Document ID:** `CWP_FRESH_DATABASE_PROVISIONING_STRATEGY`  
**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Strategy Evaluation

| Option | Fresh Install | Cleanliness (Zero Legacy) | Runtime Compatibility Today | Future Incremental Upgrades |
|---|---|---|---|---|
| **Option 1: Keep `000_baseline.sql` + `067`–`075` as-is** | Works | Poor (creates 29 legacy tables) | **100% compatible** | `076+` forward migrations |
| **Option 2: Immediate brand-new clean baseline (dropping 29 legacy tables) without backend refactor** | Fails at runtime | Clean | **BROKEN** (crashes on 17 active FK/SQL refs in `routesRepo`, `dccDailyJobsRepo`, `adminService`, `staff`, `packages`) | N/A |
| **Option 3: Two-Stage Architectural Reconciliation (Recommended)** | **Works** | **Clean in Stage 2** | **100% compatible at both stages** | Clean `000_canonical.sql` + `001+` |

---

## 2. Recommended Strategy (Two-Stage)

### Stage 1 — Immediate Safe Blank-DB Provisioning (Current Codebase)
If launching Production on the current codebase:
- Use the existing `000_baseline.sql` + `067`–`075` sequence (optionally adding `076_reconcile_missing_001_constraints.sql` for `uq_locations_one_primary`, `uq_vehicles_cust_reg`, `uq_route_stops_active_vehicle`, `uq_zones_city_code`).
- Why: All `117` canonical tables/views are present, and the `17` `LEGACY_ACTIVE_DEPENDENCY` tables are required by the current backend until decoupled.

### Stage 2 — Authoritative Clean-Slate Baseline (`v2.0.0`, Recommended Before Long-Term Expansion)
1. **Decouple the 17 `LEGACY_ACTIVE_DEPENDENCY` references** in `routesRepo.js`, `dccDailyJobsRepo.js`, `contractsPgRepo.js`, `adminService.js`, and drop legacy FK columns (`route_stops.subscription_id`, `service_jobs.package_id`, `staff.staff_type_id`, `packages.vehicle_segment_id`).
2. **Retire the 12 `LEGACY_UNUSED_CANDIDATE` tables** (and `leads` -> `customers` unification).
3. **Generate a single authoritative `000_canonical_schema.sql`** (`~117` canonical tables/views, zero legacy/hybrid tables, all `001`–`075` constraints/indexes included) and reset incremental migration numbering to `001+` for future application versions.
