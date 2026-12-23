# CWP WS-B10.5 — Document Classification Matrix

**Date (`Asia/Kolkata`):** 2026-12-23  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)

---

## 1. Classification Rules Applied

- **A (CURRENT AUTHORITATIVE — KEEP):** Primary Source of Truth (`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2), active owner policies, unresolved owner decision register (`CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`), current operational runbooks/contracts, active code/test dependencies, and active workspace skills.
- **B (HISTORICAL BUT VALUABLE — ARCHIVE):** Completed B5–B10 workstream reports, Phase 0–11 audits/reports/specs, Track B1/B2 reports, Database 2.0 records, and early SEE/Phase 1F–2B verification evidence. Moved to `docs/archive/`.
- **C (OBSOLETE / SUPERSEDED — REMOVE):** Retired `docs/admin-v2/` docs, legacy Apps Script / `local_data.json` guides (`docs/SECURITY_AUTH_QA_GUIDE.md`), superseded pre-rearchitecture DB specs (`CWP_DATA_APP_DATABASE_ARCHITECTURE*`), and completed phase execution plans/timelines.
- **D (AMBIGUOUS — PRESERVE AND FLAG):** Documents mixing active and legacy guidance (`AGENTS.md`, `docs/services-catalog-and-workflow.md`, `docs/templates/CWP_CUSTOMER_IMPORT_GUIDE.md`, `docs/design-system/*`) preserved for owner review.

---

## 2. Category A — Current Authoritative (31 files)

| Path | Rationale |
|---|---|
| `.agents/skills/material-design-3-icons/SKILL.md` | Active workspace agent skill documentation |
| `.agents/skills/material-design-3/SKILL.md` | Active workspace agent skill documentation |
| `.agents/skills/material-design-3/references/color-tokens.md` | Active workspace agent skill documentation |
| `.agents/skills/material-design-3/references/components.md` | Active workspace agent skill documentation |
| `.agents/skills/material-design-3/references/typography-layout.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/README.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/SKILL.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/references/accessibility.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/references/components-and-patterns.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/references/discovery-and-brief.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/references/foundations.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/references/governance-and-validation.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/references/platform-adaptation.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/references/source-map.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/references/tokens-and-architecture.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/templates/component-spec.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/templates/design-decision-record.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/templates/design-system-audit.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/templates/design-system-brief.md` | Active workspace agent skill documentation |
| `.agents/skills/universal-design-system/templates/design-system-specification.md` | Active workspace agent skill documentation |
| `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` | Current authoritative documentation or active runtime/test dependency |
| `CWP_B9_4_BACKUP_RESTORE_ROLLBACK_RUNBOOK.md` | Current authoritative documentation or active runtime/test dependency |
| `CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md` | Current authoritative documentation or active runtime/test dependency |
| `CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md` | Current authoritative documentation or active runtime/test dependency |
| `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` | Current authoritative documentation or active runtime/test dependency |
| `README.md` | Current authoritative documentation or active runtime/test dependency |
| `docs/POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md` | Current authoritative documentation or active runtime/test dependency |
| `docs/architecture/CWP_DATE_TIME_SYSTEM_DESIGN.md` | Current authoritative documentation or active runtime/test dependency |
| `docs/architecture/CWP_PACKAGE_CATALOGUE_ALIGNMENT.md` | Current authoritative documentation or active runtime/test dependency |
| `public/robots.txt` | Current authoritative documentation or active runtime/test dependency |
| `tests/legacy_quarantine/README.md` | Current authoritative documentation or active runtime/test dependency |

## 3. Category D — Ambiguous / Preserved for Owner Review (10 files)

| Path | Reason Flagged |
|---|---|
| `AGENTS.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |
| `docs/design-system/01-product-and-user-context.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |
| `docs/design-system/02-applicable-design-standards.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |
| `docs/design-system/03-design-system-specification.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |
| `docs/design-system/05-component-specifications.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |
| `docs/design-system/06-responsive-and-accessibility-contract.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |
| `docs/design-system/07-validation-checklist-and-governance.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |
| `docs/design-system/README.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |
| `docs/services-catalog-and-workflow.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |
| `docs/templates/CWP_CUSTOMER_IMPORT_GUIDE.md` | Contains mix of active/potentially active guidance and legacy references; requires owner review |

## 4. Category C — Obsolete / Superseded & Removed (88 files)

| Path | Rationale |
|---|---|
| `CWP_ADMIN_CRUD_COMPLETENESS_AUDIT.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_ADMIN_STAFF_ROOT_ROUTE_MIGRATION_REPORT.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_ADMIN_V2_COMPLETE_UI_UX_AUDIT.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_B7_B_EXECUTION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_LEGACY_DEPENDENCY_REFACTORING_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_MASTER_ROADMAP_UPDATED.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_NEXT_PHASE_RECOMMENDATION.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_PHASE_1_EXECUTION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_PHASE_2_IMPLEMENTATION_EXECUTION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_POST_B7A_LEGACY_DECOUPLING_IMPLEMENTATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_PRIORITIZED_REMEDIATION_ROADMAP.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_PRODUCTION_DATABASE_SYNCHRONIZATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_PRODUCTION_DATA_SYNCHRONIZATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_RELEASE_BACKLOG_PRIORITIZATION.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_UNIFIED_DESIGN_SYSTEM_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `CWP_UX_REDESIGN_ROADMAP.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/SECURITY_AUTH_QA_GUIDE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/admin-v2/BOOKING_WORKFLOW_OWNERSHIP_AUDIT.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/admin-v2/CWP_ADMIN_V2_API_DATA_MAP.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/admin-v2/CWP_ADMIN_V2_MIGRATION_ROADMAP.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/admin-v2/CWP_ADMIN_V2_REGRESSION_MATRIX.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/admin-v2/CWP_AURA_LIVE_MIGRATION_MASTER_AUDIT.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/admin-v2/CWP_AURA_PRODUCTION_COMPONENT_MAPPING.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CUSTOMER_MASTER_TARGET_ARCHITECTURE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_DATA_APP_DATABASE_ARCHITECTURE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_DATA_APP_DATABASE_ARCHITECTURE_v2.1.1.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_DATA_APP_DATABASE_ARCHITECTURE_v2.1.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_DATA_APP_DATABASE_ARCHITECTURE_v2.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_DDL_EXECUTION_RUNBOOK.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_1D_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_2_IMPLEMENTATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_2_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_2_SCHEMA_CHANGE_PROPOSALS.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_3_IMPLEMENTATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_3_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_3_SCHEMA_CHANGE_PROPOSALS.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_4_IMPLEMENTATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_4_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_4_SCHEMA_CHANGE_PROPOSALS.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_5_IMPLEMENTATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_5_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_5_SCHEMA_CHANGE_PROPOSALS.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_6_IMPLEMENTATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_6_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_6_SCHEMA_CHANGE_PROPOSALS.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_7_IMPLEMENTATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_7_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_7_SCHEMA_CHANGE_PROPOSALS.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_8_COEXISTENCE_AND_ROLLBACK_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_8_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_8_MIGRATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_9_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_9_MIGRATION_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_PHASE_9_ROLLBACK_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_SEE_API_CONTRACT.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_SEE_DATABASE_SCHEMA.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/architecture/CWP_SERVICE_ENTITLEMENT_ENGINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/migrations/CWP_SEE_LEGACY_MAPPING.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_D09_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_DEVELOPMENT_COMPLETION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_GIT_HANDOFF_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_IMPLEMENTATION_ROADMAP.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_MASTER_ROADMAP_RECONCILIATION.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_MASTER_ROADMAP_RECONCILIATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_OFFICE_LAPTOP_REGRESSION_DIAGNOSIS_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_10_4_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_10_STAGE_10_1_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_10_STAGE_10_2_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_10_STAGE_10_3_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_11_1_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_11_2_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_11_3_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_11_4_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_11_5_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_11_6_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_11_6_MASTER_OWNER_DECISION_REGISTER.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_11_7_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PHASE_11_RELEASE_READINESS_PLAN.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_PROJECT_COMPLETION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_REACT_ADMIN_MIGRATION_BACKLOG.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_REMAINING_DEVELOPMENT_WORK_REGISTER.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_REMAINING_IMPLEMENTATION_BACKLOG.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_TRACK_B1_PERSISTENCE_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_TRACK_B2A_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_TRACK_B2B1A_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_TRACK_B2B1B_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_TRACK_B2B1_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |
| `docs/roadmap/CWP_TRACK_B2B2A_IMPLEMENTATION_TIMELINE.md` | Obsolete or superseded (retired Admin V2, pre-rearchitecture spec, or completed phase execution plan/timeline) |

## 5. Category B — Historical Archived Summary (627 files)

| Archive Group | File Count | Target Directory |
|---|---:|---|
| `database-2-0` | 15 | `docs/archive/database-2-0/` |
| `phases-0-to-11` | 381 | `docs/archive/phases-0-to-11/` |
| `see-and-early-phases` | 48 | `docs/archive/see-and-early-phases/` |
| `track-b1-b2` | 16 | `docs/archive/track-b1-b2/` |
| `ws-b10` | 35 | `docs/archive/ws-b10/` |
| `ws-b5-b6` | 7 | `docs/archive/ws-b5-b6/` |
| `ws-b7` | 32 | `docs/archive/ws-b7/` |
| `ws-b8` | 38 | `docs/archive/ws-b8/` |
| `ws-b9` | 55 | `docs/archive/ws-b9/` |
