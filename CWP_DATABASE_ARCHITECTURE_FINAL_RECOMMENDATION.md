# CWP — Database Architecture Final Recommendation

**Document ID:** `CWP_DATABASE_ARCHITECTURE_FINAL_RECOMMENDATION`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Final Verdict:** **`ARCHITECTURAL RECONCILIATION REQUIRED`**

---

## 1. Why `ARCHITECTURAL RECONCILIATION REQUIRED`

1. **Not purely the new architecture:** `000_baseline.sql` is a `pg_dump` hybrid at `066` containing **134 tables**—of which **29** (`17` `LEGACY_ACTIVE_DEPENDENCY` + `12` `LEGACY_UNUSED_CANDIDATE`) are legacy tables from the pre-rearchitecture system, and `3` partial unique indexes + ~12 constraints from `001`/`050` are absent.
2. **Cannot simply delete legacy tables in SQL alone:** The `17` `LEGACY_ACTIVE_DEPENDENCY` tables (`subscriptions`, `subscription_vehicles`, `customer_packages`, `hybrid_*`, `staff_types`, `vehicle_segments`, `staff_assignments`, `staff_attendance_locations`, `service_logs`, `staff_route_sequences`) are still coupled to active FKs and backend SQL queries.
3. **Current canonical coverage is strong:** All `117` canonical tables/views and `067`–`075` (B2–B6) are present and functional for a blank database if launching on the current codebase.

---

## 2. Recommended Owner Decision Path

- **Path A (Launch Now on Current Codebase, Reconcile Later):**  
  Provision the blank Production DB with `000_baseline.sql` + `067`–`075` (plus an optional `076` constraint-reconciliation migration), then execute Stage 2 legacy-table decoupling and clean-baseline consolidation (`v2.0.0`) post-launch.
- **Path B (Clean-Slate Before Launch):**  
  Hold Production provisioning until the `17` `LEGACY_ACTIVE_DEPENDENCY` backend/FK couplings are refactored, the `29` legacy tables are removed, and a single authoritative canonical baseline (`~117` tables/views) is generated and verified.

Stopping here and awaiting explicit owner authorization.
