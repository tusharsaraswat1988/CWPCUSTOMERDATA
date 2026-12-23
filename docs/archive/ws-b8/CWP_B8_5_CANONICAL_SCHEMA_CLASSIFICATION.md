# CWP Phase B8 — WS-B8.5: Canonical Schema Classification

**Date (`Asia/Kolkata`):** 2026-12-22  

---

## 1. Classification Counts

| Classification | Count |
|---|---:|
| `LEGACY_UNUSED_CANDIDATE` | 12 |
| `CANONICAL_ACTIVE` | 107 |
| `CANONICAL_SUPPORTING` | 10 |
| `LEGACY_ACTIVE_DEPENDENCY` | 17 |
| `MIGRATION_METADATA` (`meta.schema_migrations`) | 1 |
| `SYSTEM_MANAGED` (`neon_auth.*`) | 9 |

---

## 2. Legacy Candidate Analysis

| Table | Rows | Classification | Canonical Replacement | Incoming FKs / Triggers | Why Legacy & Safe-to-Drop Assessment |
|---|---:|---|---|---|---|
| `addon_service_applicability` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `customer_packages` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: package_redemption_logs, service_jobs | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `entity_marketing_tags` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `holiday_blackouts` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `hybrid_membership_components` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: hybrid_membership_events | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `hybrid_membership_events` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | None | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `hybrid_membership_renewal_components` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | None | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `hybrid_membership_renewals` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: hybrid_membership_renewal_components | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `hybrid_memberships` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: hybrid_membership_components, hybrid_membership_events, hybrid_membership_renewals, subscriptions | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `hybrid_packages` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: hybrid_memberships | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `leads` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `legacy_service_mapping` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `marketing_tags` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | FKs from: entity_marketing_tags | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `package_addons` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `package_benefits` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `package_pricing_rules` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `package_redemption_logs` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `service_executions` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `service_logs` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | None | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `solar_verifications` | 0 | `LEGACY_UNUSED_CANDIDATE` | Canonical Phase 2–7 tables | None | Zero rows, zero incoming FKs, zero triggers, zero active SQL writes; superseded by canonical tables. |
| `staff_assignments` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | Triggers: trg_staff_assignments_immutability, trg_staff_assignments_immutability | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `staff_attendance_locations` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: staff_attendance_logs | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `staff_route_sequences` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | None | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `staff_type_addon_capabilities` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | None | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `staff_type_service_capabilities` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | None | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `staff_types` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: staff, staff_type_addon_capabilities, staff_type_service_capabilities | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `subscription_vehicles` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: route_stops, staff_route_sequences | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `subscriptions` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: route_stops, service_logs, staff_assignments, staff_route_sequences, subscription_vehicles | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
| `vehicle_segments` | 0 | `LEGACY_ACTIVE_DEPENDENCY` | Canonical Phase 2–7 tables | FKs from: package_pricing_rules, packages | Legacy table still referenced by active FK constraints, triggers, or legacy SQL joins — MUST NOT drop until refs are removed. |
