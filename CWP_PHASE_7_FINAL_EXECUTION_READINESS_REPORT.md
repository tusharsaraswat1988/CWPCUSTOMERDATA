# CWP Phase 7 — Final Execution Readiness Report

**Project:** CWP MINOR App  
**Date:** 2026-12-23  
**Execution Status:** **LOCKED — AWAITING EXPLICIT WRITTEN OWNER AUTHORIZATION FOR PHASE 7**  
**Source Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Target Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)

---

## 1. Confirmed Owner Decisions

- **D-MIG-01 (Lead Scope — Option A Approved):** Import all **60** active customers (**52** non-lead customers + **8** active leads retaining `is_lead = true`), **60** active `service_locations`, **59** active `vehicles`, and **5** active `solar_installations`. Do not convert leads into regular customers.
- **D-MIG-02 (Same-Name Customer Pair — Approved for Separate Import):** Import both `CUST_DC_R28_7355705802` and `CUST_DC_R29_9936355269` as separate records, preserving their respective mobile numbers and vehicles, and flag both for post-import manual review.
- **D-MIG-03 (Pre-Migration Snapshot — Mandatory):** Create and verify a Neon pre-migration snapshot / PITR recovery checkpoint on Target (`ep-still-block-bifdmum1`) prior to any Phase 7 write.

---

## 2. Final Source & Target Database Identity Verification

Verified via `node scripts/migrate_legacy_customers_phase7.js --dry-run` (`BEGIN READ ONLY` on both databases):
- **Source Host:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, PostgreSQL 18.7)
- **Target Host:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, PostgreSQL 18.7)
- **Target Org/Geo Anchors Verified:**
  - `business_units` (`code = 'VNS'`): `7b3aec58-f907-4086-8a48-9d8f8e8e9ec3`
  - `cities` (`code = 'VNS'`): `9c147d82-66fd-40b0-bf5a-9a87d7d3a835`
- **Existing Target Data Verified:**
  - `customers`: **1** (`57c0ce42-fab9-4edc-b28e-934f8a26f781`, `CUST_DC_9889960999_9495`)
  - `service_locations`: **1** (`9676e268-538c-4b22-b064-46b5080318b7`)
  - `vehicles`: **0**, `solar_installations`: **0**

---

## 3. Approved Entity Counts

| Entity | Pre-Existing Target | Approved Import (Option A) | Excluded (Soft-Deleted) | Expected Target Total |
|---|---:|---:|---:|---:|
| `public.customers` | 1 | **60** (52 non-leads + 8 leads) | 2 | **61** |
| `public.service_locations` | 1 | **60** | 12 | **61** |
| `public.vehicles` | 0 | **59** | 1 | **59** |
| `public.solar_installations` | 0 | **5** | 0 | **5** |

---

## 4. Final Field Mapping Reference

All field-level mappings, transformations, null handling, and constraints are locked in [CWP_CUSTOMER_FIELD_MAPPING_MATRIX.md](file:///d:/cwp%20customer%20data%20app/CWP_CUSTOMER_FIELD_MAPPING_MATRIX.md). Zero `AMBIGUOUS` or unresolved mappings remain.

---

## 5. Pre-Execution Safety Verification (Checks A–L)

| Check | Requirement | Verification Result |
|---|---|---|
| **A** | Existing Target customer & location remain untouched | **PASS** — Script uses `INSERT ... ON CONFLICT (id) DO NOTHING`; 0 `UPDATE`/`DELETE` statements |
| **B** | Imported Source UUIDs are collision-free | **PASS** — 0 UUID, `customer_code`, or `phone` collisions with Target |
| **C** | Customer and asset relationships are valid | **PASS** — All 60 locations, 59 vehicles, and 5 solar sites belong to the 60 active customers |
| **D** | All 19 vehicle location anomalies deterministically remapped | **PASS** — Dry-run verified 19/19 remapped to their customer's active primary `service_location` |
| **E** | No asset imported without its corresponding customer | **PASS** — Queries join `customers WHERE deleted_at IS NULL` |
| **F** | Same-name customer pair remains separate | **PASS** — Both `CUST_DC_R28_7355705802` and `CUST_DC_R29_9936355269` preserved separately & flagged |
| **G** | 8 leads retain `is_lead = true` | **PASS** — `is_lead` preserved verbatim; post-insert assertion verifies `leads = 8` |
| **H** | No packages, subscriptions, entitlements, payments, or financial records imported | **PASS** — Script touches only `customers`, `service_locations`, `vehicles`, `solar_installations` |
| **I** | No customer notifications (SMS/WhatsApp/email) triggered | **PASS** — Direct SQL `INSERT` only; no app webhooks/outbox events |
| **J** | Idempotent and duplicate-safe | **PASS** — `ON CONFLICT (id) DO NOTHING` + pre-flight phone/code collision checks |
| **K** | Atomic with verified rollback strategy | **PASS** — Single `BEGIN ... COMMIT` transaction with in-transaction count assertions before commit |
| **L** | Existing Target data not modified | **PASS** — Verified zero `UPDATE`, `DELETE`, `TRUNCATE`, or `DDL` statements in script |

---

## 6. Vehicle Location Remapping & Duplicate Handling Verification

- **Vehicle Location Remapping:** 19 active vehicles (9 with `default_location_id = NULL`, 10 pointing to soft-deleted locations) are resolved via `COALESCE(active_location_id, active_default_location_id, customer_active_primary_location_id)` and verified against Target's composite FK `fk_veh_location_same_customer`.
- **Duplicate Handling (`D-MIG-02`):** `CUST_DC_R28_7355705802` and `CUST_DC_R29_9936355269` are both inserted as distinct UUIDs with distinct mobile numbers and vehicles, and tagged `manual_review_flag: true` in the emitted cross-reference manifest.

---

## 7. Existing Target Data Protection Strategy

1. Pre-flight check confirms `57c0ce42-fab9-4edc-b28e-934f8a26f781` and `9676e268-538c-4b22-b064-46b5080318b7` exist before migration.
2. Zero `UPDATE` or `DELETE` statements exist in `migrate_legacy_customers_phase7.js`.
3. `ON CONFLICT (id) DO NOTHING` guarantees existing Target rows are never overwritten.

---

## 8. Migration Script Review & Checksums

| Script | Purpose | SHA-256 Checksum |
|---|---|---|
| [migrate_legacy_customers_phase7.js](file:///d:/cwp%20customer%20data%20app/scripts/migrate_legacy_customers_phase7.js) | Phase 7 idempotent import (`--dry-run` default; requires `--execute-phase7`, `CONFIRM_PHASE7_EXECUTION=YES`, and `--snapshot-ref=...`) | `A683A8E4044E66BE0E891A409C93A6BA4D228FB946DC1819F7E05C3F5D68E9DA` |
| [verify_legacy_customers_phase7.js](file:///d:/cwp%20customer%20data%20app/scripts/verify_legacy_customers_phase7.js) | Strictly read-only post-migration record-level reconciliation | `599FD0EC5F886C1489FA4BD0ED8FD10627A480C1E5E895E9A8FB41CC81890009` |

---

## 9. Neon Backup & Recovery Readiness Procedure (`D-MIG-03`)

**Current Backup Status:** **PENDING OWNER ACTION** (Neon Console / CLI snapshot must be taken immediately before Phase 7 execution).

1. In Neon Console (or `neonctl`), create a **Branch Snapshot / Restore Point** on Target (`ep-still-block-bifdmum1`, database `neondb`) and record the **Snapshot ID** and **UTC Timestamp**.
2. Verify the snapshot appears in Neon's restore/branch list for `ep-still-block-bifdmum1`.
3. Pass `--snapshot-ref=<SNAPSHOT_ID>` to `migrate_legacy_customers_phase7.js` (the script refuses `--execute-phase7` without it).

---

## 10. Transaction & Rollback Strategy

- **In-Flight Rollback:** All 184 row inserts (`60 + 60 + 59 + 5`) execute inside one atomic `BEGIN ... COMMIT` block. Any error or count-assertion failure triggers immediate `ROLLBACK`.
- **Post-Commit Rollback:** Restore the Neon pre-migration snapshot from `D-MIG-03`, or delete migrated rows (`WHERE id <> '57c0ce42-fab9-4edc-b28e-934f8a26f781'`) in reverse FK order (`solar_installations` -> `vehicles` -> `service_locations` -> `customers`).

---

## 11. Final Execution Checklist

- [ ] **Owner Action:** Create & verify Neon pre-migration snapshot on `ep-still-block-bifdmum1` (`D-MIG-03`).
- [ ] **Owner Action:** Issue explicit written authorization for Phase 7 execution.
- [ ] Execute `node scripts/migrate_legacy_customers_phase7.js --execute-phase7 --snapshot-ref=<ID> --audit-out=phase7_xref_audit.json` (with `CONFIRM_PHASE7_EXECUTION=YES`).
- [ ] Execute `node scripts/verify_legacy_customers_phase7.js` and confirm `RECONCILED_PASS`.
- [ ] Produce `CWP_LEGACY_CUSTOMER_MIGRATION_FINAL_REPORT.md`.

---

## 12. Remaining Risks / Unresolved Issues

- **None** for schema, data quality, or constraint compatibility.
- **Operational Prerequisite:** Neon pre-migration snapshot (`D-MIG-03`) must be created and verified by the Project Owner prior to Phase 7 authorization.
