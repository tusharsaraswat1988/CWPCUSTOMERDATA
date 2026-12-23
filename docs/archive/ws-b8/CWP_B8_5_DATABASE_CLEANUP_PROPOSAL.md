# CWP Phase B8 — WS-B8.5: Database Cleanup Proposal (Read-Only Plan)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** **PROPOSAL ONLY — NOT EXECUTED** (B7-C Step 5 requires separate explicit owner authorization).

---

## 1. Grouping of All `public` Tables (146 Objects)

### Group 1 — Must Not Be Dropped (`CANONICAL_ACTIVE`: 107 + `CANONICAL_SUPPORTING`: 10 = 117 Objects)
- All 107 `CANONICAL_ACTIVE` tables/view (`customers`, `vehicles`, `service_locations`, `solar_installations`, `bookings`, `contracts`, `entitlement_accounts`, `entitlement_ledger`, `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `v_payments_effective`, `financial_ledger_entries`, `payroll_runs`, `payroll_line_items`, `fuel_claims`, `staff`, `staff_auth`, `staff_attendance_logs`, `routes`, `route_stops`, `dcc_daily_jobs`, `service_jobs`, `audit_logs`, etc.) and 10 `CANONICAL_SUPPORTING` tables (`service_categories`, `service_frequencies`, `staff_designations`, `designations`, `solar_pricing_tiers`, `media_assets`, `attendance_correction_requests`, `service_job_addons`, `staff_capability_overrides`, `staff_service_capabilities`).
- Plus `meta.schema_migrations` (1) and `neon_auth.*` (9).

### Group 2 — Safe to Retain / Defer (`LEGACY_ACTIVE_DEPENDENCY`: 17 Tables — **DO NOT DROP**)
These legacy tables have **active foreign key constraints, triggers, or SQL references** in current repositories/services and **must NOT be dropped** in B7-C Step 5:
- `subscriptions`, `subscription_vehicles` (active FKs from `route_stops` + SQL joins in `routesRepo.js`, `dccDailyJobsRepo.js`, `contractsPgRepo.js`)
- `customer_packages` (active FK from `service_jobs.package_id`)
- `staff_attendance_locations` (active FK from `staff_attendance_logs`)
- `staff_types`, `staff_type_service_capabilities`, `staff_type_addon_capabilities` (active FK from `staff.staff_type_id`)
- `vehicle_segments` (active FKs from `packages`, `package_pricing_rules`)
- `hybrid_packages`, `hybrid_memberships`, `hybrid_membership_components`, `hybrid_membership_events`, `hybrid_membership_renewals`, `hybrid_membership_renewal_components` (FK chain from `subscriptions.hybrid_membership_id`)
- `staff_assignments` (2 immutability triggers + refs in `adminService.js`)
- `service_logs`, `staff_route_sequences` (legacy SQL refs remaining in `adminService.js` / `dccDailyJobsRepo.js` — note: **corrected from earlier B7-C report**, do not drop until those SQL refs are removed!)

### Group 3 — Potential DROP Candidates Requiring Explicit Owner Approval (`LEGACY_UNUSED_CANDIDATE`: 12 Tables)
Every table below has **0 rows on DB-DEV**, **0 incoming FKs from active tables**, **0 triggers**, and **0 active SQL writes**:

| # | Schema & Table | Rows | Origin | FK / Trigger Deps | Replacement | Risk | Rollback Strategy |
|---:|---|---:|---|---|---|---|---|
| 1 | `public.leads` | 0 | `000_baseline.sql` | None | `public.customers` (`tag='lead'`) | Low | Recreate DDL from `000_baseline.sql` |
| 2 | `public.holiday_blackouts` | 0 | `001_brd_schema.sql` | None | `public.operational_closures` | Low | Recreate DDL from `001_brd_schema.sql` |
| 3 | `public.legacy_service_mapping` | 0 | `033_upgrade_legacy_to_brd_v1.sql` | None | `services` / `service_versions` | Low | Recreate DDL from `033` |
| 4 | `public.service_executions` | 0 | `000/001` | None | `work_occurrences`, `job_execution_logs` | Low | Recreate DDL from baseline |
| 5 | `public.solar_verifications` | 0 | `000/001` | None | `solar_inspection_records` | Low | Recreate DDL from baseline |
| 6 | `public.package_benefits` | 0 | `000/001` | None | `package_items` | Low | Recreate DDL from baseline |
| 7 | `public.package_addons` | 0 | `000/001` | None | `addons` / `package_items` | Low | Recreate DDL from baseline |
| 8 | `public.package_pricing_rules` | 0 | `000/001` | None | `service_versions` | Low | Recreate DDL from baseline |
| 9 | `public.addon_service_applicability` | 0 | `000/001` | None | `addons` | Low | Recreate DDL from baseline |
| 10 | `public.package_redemption_logs` | 0 | `000/001` | None (outgoing to `customer_packages`) | `entitlement_ledger` | Low | Recreate DDL from baseline |
| 11 | `public.entity_marketing_tags` | 0 | `000/001` | None (drop before `marketing_tags`) | None | Low | Recreate DDL from baseline |
| 12 | `public.marketing_tags` | 0 | `000/001` | `entity_marketing_tags.tag_id` (drop #11 first) | None | Low | Recreate DDL from baseline |

### Preconditions Before Any Future Execution
1. Explicit written owner authorization naming the exact approved `DROP TABLE` list.
2. Pre-execution `pg_dump` / Neon snapshot on target branch.
3. Verify `COUNT(*) = 0` on every table in the target environment (if Production has historical rows in `public.leads`, migrate/archive before dropping!).
