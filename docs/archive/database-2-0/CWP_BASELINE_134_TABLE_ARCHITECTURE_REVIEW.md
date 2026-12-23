# CWP — Baseline 134-Table Architecture Review

**Document ID:** `CWP_BASELINE_134_TABLE_ARCHITECTURE_REVIEW`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**File Audited:** `migrations/000_baseline.sql`

---

## 1. Why `000_baseline.sql` Contains 134 Tables

`000_baseline.sql` is a schema-only `pg_dump` snapshot of DB-DEV taken at migration `066` (after Phases 1A–7 had been layered onto the historical pre-001/033 schema). After `067`–`075` execute on top of `000_baseline.sql`, the `public` schema contains `146` objects (`117` canonical + `17` legacy-active + `12` legacy-unused).

---

## 2. Historical Migration Dependency Analysis

1. **Why is the new database using historical migration numbering (`001`–`066`, `067`–`075`)?**  
   Because `migrations/migrate.js` was built to support both existing DB-DEV/DB-B branches (which already had `001`–`066` in `meta.schema_migrations`) and blank databases (`000_baseline.sql` fast-path + pre-recording `001`–`066` + running `067`–`075`).
2. **Are `001`–`066` genuinely represented by `000_baseline.sql`?**  
   All `100` tables, all columns, `v_payments_effective`, functions, triggers, and `pgcrypto` are present. Only `3` partial unique indexes and ~12 constraints from `001`/`050` were lost in DB-DEV's `033` evolution.
3. **Do `067`–`075` represent current architecture requirements?**  
   **Yes.** `067`–`075` implement the latest B2–B6 rearchitecture features (solar slabs, immutable catalogue versioning, staff advances, DCC entitlement foundation & renewal engine, solar contracts, fuel claims).
4. **Are historical schema decisions carried forward unnecessarily?**  
   **Yes — 29 legacy tables:** `12` `LEGACY_UNUSED_CANDIDATE` tables have zero runtime need; `17` `LEGACY_ACTIVE_DEPENDENCY` tables are carried forward solely because active FKs (`route_stops`, `service_jobs`, `staff`, `packages`) and legacy SQL queries in `routesRepo.js`, `dccDailyJobsRepo.js`, `contractsPgRepo.js`, and `adminService.js` still reference them.
5. **Does the current application genuinely depend on this complete schema?**  
   **Yes for the `117` canonical + `17` `LEGACY_ACTIVE_DEPENDENCY` tables** (until those 17 FKs/SQL joins are refactored). **No for the `12` `LEGACY_UNUSED_CANDIDATE` tables.**
