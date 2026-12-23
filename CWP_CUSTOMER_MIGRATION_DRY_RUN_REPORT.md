# CWP Customer Master Data Migration — Identity, Design & Dry-Run Report (Phases 4, 5 & 6)

**Mode:** DRY-RUN / PRE-EXECUTION APPROVAL PACKAGE (Zero Target Writes Executed)  
**Source Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Target Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Date:** 2026-12-23

---

## 1. Phase 4 — Customer Identity & Duplicate Detection Strategy

### 1.1 Matching & Deduplication Rules
1. **Primary Identity Key (Cross-System):** Normalized 10-digit Indian mobile number (`^[6-9][0-9]{9}$`) + `id` (UUID) + `customer_code`.
2. **Secondary Identity Signals:** Normalized `email` (0 populated in Source), normalized `name` (`LOWER(TRIM(name))`), and normalized `address_text`.
3. **Never Auto-Merge on Name or Partial Signal:** Records sharing a name with different mobile numbers and different vehicles are **not** merged automatically; both are preserved and flagged for manual owner verification.
4. **Target Conflict Policy:** Never overwrite an existing Target customer (`57c0ce42-fab9-4edc-b28e-934f8a26f781`) without an explicit owner policy.

### 1.2 Customer & Asset Classification Counts

| Category | Count | Disposition |
|---|---:|---|
| **Total Source `customers`** | **62** | — |
| Existing matching customers in Target (by phone, code, or UUID) | **0** | Target's 1 existing customer (`CUST_DC_9889960999_9495`) has no match in Source |
| Soft-deleted / invalid Source customers (`deleted_at IS NOT NULL`) | **2** | **SKIPPED / EXCLUDED** (`CUST_DC_R15_6666666666` dummy phone + `LEAD_NOP_PQ1D_3849` missing phone) |
| **New eligible active customers (`deleted_at IS NULL`)** | **60** | **52** non-lead customers + **8** active leads (`is_lead = true`) |
| Potential duplicates / Conflicting identities | **0** | 0 phone collisions, 0 email collisions |
| **Records flagged for manual owner review** | **2** | Same-name + same-address pair (`CUST_DC_R28_7355705802` & `CUST_DC_R29_9936355269`) with different phones & different vehicles — import both, review post-migration |
| **Total Source `service_locations`** | **72** | **60** active imported; **12** soft-deleted excluded |
| **Total Source `vehicles`** | **60** | **59** active imported; **1** soft-deleted excluded (0 duplicate reg numbers) |
| **Total Source `solar_installations`** | **5** | **5** active imported (0 excluded) |

---

## 2. Phase 5 — Idempotent Migration Architecture & Dry-Run Results

### 2.1 Idempotent Design
- **Single-Transaction Boundary:** Execute all inserts inside a single PostgreSQL `BEGIN ... COMMIT` transaction on Target with `ON CONFLICT (id) DO NOTHING` (plus pre-flight `phone` and `customer_code` collision checks).
- **Permanent Cross-Reference:** Because Source UUIDs (`id`) have **0 collisions** with Target, preserving `id` provides an exact 1:1 UUID link; additionally, the migration runner will emit an immutable JSON/CSV cross-reference manifest (`legacy_customer_id -> target_customer_id`, `customer_code`, status) in the local audit log (without credentials).
- **Zero Side Effects:** Pure SQL `INSERT` only; no application event triggers, no SMS/WhatsApp/email notifications, no package/subscription/entitlement creation.
- **Location FK Resolution for Vehicles:** For all 19 active vehicles whose `default_location_id` or `location_id` is `NULL` or points to a soft-deleted location, deterministically resolve to `COALESCE(active_location_id, active_default_location_id, customer_active_primary_location_id)`.

### 2.2 Approved Migration Scope & Expected Target Totals (`D-MIG-01` Option A Confirmed)

| Entity | Approved Import | Existing Target | Expected Target Total After Import |
|---|---:|---:|---:|
| `public.customers` | **60** (52 non-leads + 8 `is_lead = true`) | 1 | **61** |
| `public.service_locations` | **60** | 1 | **61** |
| `public.vehicles` | **59** | 0 | **59** |
| `public.solar_installations` | **5** | 0 | **5** |

*Confirmed Owner Decisions (2026-12-23):*
- **D-MIG-01 (Option A Approved):** All 60 active customers (including 8 `is_lead = true` retaining their lead classification) and all associated active locations, vehicles, and solar installations are in scope.
- **D-MIG-02 (Same-Name Pair):** `CUST_DC_R28_7355705802` and `CUST_DC_R29_9936355269` are imported as two separate customer records with their respective mobile numbers and vehicles, and flagged for post-import manual review.
- **D-MIG-03 (Pre-Migration Snapshot):** Mandatory Neon pre-migration snapshot / PITR recovery checkpoint on Target (`ep-still-block-bifdmum1`) must be created and verified before Phase 7 execution.

### 2.3 Sample Before-and-After Structural Transformations (Masked)

1. **Customer Org/Geo Backfill (`customers`):**
   - *Before (Source):* `customer_code = 'CUST_DC_R28_735570****'`, `business_unit_id = NULL`, `city_id = NULL`
   - *After (Target):* `customer_code = 'CUST_DC_R28_735570****'`, `business_unit_id = '7b3aec58-f907-4086-8a48-9d8f8e8e9ec3'`, `city_id = '9c147d82-66fd-40b0-bf5a-9a87d7d3a835'`
2. **Legacy Address Preservation (`service_locations`):**
   - *Before (Source):* `address_text = '<Street / Locality, Varanasi>'`, `city_id = NULL`, `latitude = NULL`, `longitude = NULL`
   - *After (Target):* `address_text = '<Street / Locality, Varanasi>'`, `legacy_address_text = '<Street / Locality, Varanasi>'`, `needs_address_review = TRUE`, `location_source = NULL`, `city_id = '9c147d82-66fd-40b0-bf5a-9a87d7d3a835'`
3. **Vehicle Soft-Deleted Location Remap (`vehicles`):**
   - *Before (Source):* `vehicle_id = '55330a40-...'`, `default_location_id = 'dec2ea08-...'` (soft-deleted), `registration_no = 'up65xx1234'`
   - *After (Target):* `vehicle_id = '55330a40-...'`, `default_location_id = '501a1bd7-...'` (customer's active primary location), `location_id = '501a1bd7-...'`, `registration_no = 'UP65XX1234'`

---

## 3. Risk Assessment, Backup & Rollback Plan

| Risk | Severity | Mitigation |
|---|---|---|
| Accidental write to Source DB | High | Source connection opened in `BEGIN READ ONLY` transaction only |
| Target `uq_customers_phone` conflict | Low | Pre-flight check confirmed **0** phone/code/UUID collisions with Target's 1 existing row |
| Vehicle FK failure on soft-deleted locations | Medium | Resolved in dry-run: all 19 affected vehicles remap cleanly to their customer's active primary location |
| Unintended partial import on error | Medium | Entire import runs inside a single atomic `BEGIN ... COMMIT` transaction; any error rolls back 100% |

### Backup & Rollback Plan
1. **Pre-Execution Snapshot:** Take a Neon branch snapshot / point-in-time recovery checkpoint on Target (`ep-still-block-bifdmum1`) immediately before Phase 7 execution.
2. **Transaction Rollback:** Automatic `ROLLBACK` on any constraint or count-verification mismatch before `COMMIT`.
3. **Post-Commit Rollback:** Since Target currently has only 1 pre-existing customer (`57c0ce42-...`) and 1 pre-existing location (`9676e268-...`), any post-commit rollback can either restore the Neon PITR snapshot or delete migrated IDs (`WHERE id <> '57c0ce42-...'`) in reverse FK order (`solar_installations` -> `vehicles` -> `service_locations` -> `customers`).

---

## 4. Phase 6 — Final Owner Authorization Gate (STOPPED HERE)

**No writes have been performed on either database.**  
Decisions **D-MIG-01 (Option A)**, **D-MIG-02 (Same-Name Pair)**, and **D-MIG-03 (Mandatory Snapshot)** are incorporated.

Phase 7 production execution remains **LOCKED** until the Project Owner:
1. Creates and verifies the Neon pre-migration snapshot / PITR checkpoint on Target (`ep-still-block-bifdmum1`) per `D-MIG-03`.
2. Issues explicit written authorization to execute Phase 7 (`scripts/migrate_legacy_customers_phase7.js`).
