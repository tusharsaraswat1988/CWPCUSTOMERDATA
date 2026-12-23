# CWP Legacy Customer Master Data Migration — Final Execution & Reconciliation Report

**Execution Status:** **COMPLETED & RECONCILED (`RECONCILED_PASS`)**  
**Execution Timestamp (UTC):** `2026-12-23T13:34:20.569Z`  
**Pre-Migration Snapshot ID (`D-MIG-03`):** `snap-divine-silence-bi26b016`  
**Source Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, strictly `BEGIN READ ONLY`)  
**Target Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)

---

## 1. Script Checksum & Authorization Verification

| Artifact | SHA-256 Checksum | Verification |
|---|---|---|
| [migrate_legacy_customers_phase7.js](file:///d:/cwp%20customer%20data%20app/scripts/migrate_legacy_customers_phase7.js) | `A683A8E4044E66BE0E891A409C93A6BA4D228FB946DC1819F7E05C3F5D68E9DA` | **MATCHED** (`CHECKSUMS_VERIFIED_OK`) |
| [verify_legacy_customers_phase7.js](file:///d:/cwp%20customer%20data%20app/scripts/verify_legacy_customers_phase7.js) | `599FD0EC5F886C1489FA4BD0ED8FD10627A480C1E5E895E9A8FB41CC81890009` | **MATCHED** |

---

## 2. Source-to-Target Count & Record-Level Reconciliation

Executed independently via `node scripts/verify_legacy_customers_phase7.js` (`BEGIN READ ONLY` on both databases):

| Entity | Source Eligible (`deleted_at IS NULL`) | Migrated | Pre-Existing Target | Final Target Total | Missing / Mismatched Records |
|---|---:|---:|---:|---:|---:|
| `public.customers` | **60** (52 non-leads + 8 leads) | **60** | 1 | **61** | **0** |
| `public.service_locations` | **60** | **60** | 1 | **61** | **0** |
| `public.vehicles` | **59** (19 location FKs remapped) | **59** | 0 | **59** | **0** |
| `public.solar_installations` | **5** | **5** | 0 | **5** | **0** |

### Record-Level Verification Results (`RECONCILED_PASS`)
- `missingCusts`: **0** | `fieldMismatches` (code, phone SHA-12, name SHA-12, `is_lead`): **0**
- `missingLocs`: **0** | `addrMismatches` (`address_text` SHA-12, `needs_address_review = true`): **0**
- `missingVehs`: **0** | `regMismatches` (`registration_no` SHA-12, `customer_id`): **0**
- `missingSolar`: **0**
- **Active Leads Preserved (`D-MIG-01`):** `8` (`is_lead = true`, `deleted_at IS NULL`)
- **Same-Name Pair (`D-MIG-02`):** Both `CUST_DC_R28_7355705802` (`f66ed844-1327-41f7-a7f0-895cf3780242`, 1 vehicle) and `CUST_DC_R29_9936355269` (`258d3316-0d8c-4ca4-b906-b778d56c5ae4`, 1 vehicle) present as separate active records — flagged for post-import manual owner review.
- **Cross-Reference Completeness:** 60/60 legacy-to-target UUID mappings recorded in local masked audit manifest (`phase7_xref_audit.json`).

---

## 3. Existing Data Protection & Excluded Data Verification

- **Pre-Existing Target Customer (`57c0ce42-fab9-4edc-b28e-934f8a26f781`):** Preserved untouched (`updated_at = 2026-12-23T11:21:09.492Z` unchanged).
- **Excluded Tables on Target (Verified `0` rows):**
  - `contracts`: `0`
  - `bookings`: `0`
  - `payments`: `0`
  - `entitlement_accounts`: `0`
  - `domain_outbox_events`: `0` (zero notifications/events triggered)
  - `dcc_daily_jobs`: `0`
  - `service_jobs`: `0`

---

## 4. Excluded Source Records (Intentional)

- `public.customers` (2 soft-deleted): `CUST_DC_R15_6666666666` and `LEAD_NOP_PQ1D_3849`
- `public.service_locations` (12 soft-deleted)
- `public.vehicles` (1 soft-deleted, belonging to `CUST_DC_R15_6666666666`)

---

## 5. Post-Migration Recommendations

1. Review the flagged same-name pair (`CUST_DC_R28_7355705802` and `CUST_DC_R29_9936355269`) in the new Admin Portal when convenient (`D-MIG-02`).
2. Complete structured address enrichment for the 60 imported `service_locations` flagged with `needs_address_review = true`.
3. Assign new packages, subscriptions, and entitlements natively in the new CWP application as planned.
