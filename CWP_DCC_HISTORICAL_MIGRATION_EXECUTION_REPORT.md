# CWP DCC Historical Migration — Execution Report (Stage 2)

**Execution Status:** **`STAGE2_EXECUTED_COMMITTED`**  
**Execution Timestamp (UTC):** `2026-12-23T14:22:50.826Z`  
**Pre-Execution Snapshot:** `snap-calm-bird-bi9lepd8` (`CWP_PRE_CUSTOMER_ID_AND_DCC_MIGRATION_20261223`, `2026-12-23T14:12:35Z`)  
**Source Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, strictly `BEGIN READ ONLY`)  
**Target Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Execution Script:** [execute_stage2_dcc_historical_migration.js](file:///d:/cwp%20customer%20data%20app/scripts/execute_stage2_dcc_historical_migration.js)

---

## 1. Stage 1 Preservation & Safeguards Verified
- `public.customers`: **61** active (`53` `CUST-001`..`CUST-053` + `8` `LEAD-001`..`LEAD-008`), `0` codes modified or renumbered.
- `customer_code_seq` = `53` (`is_called = true`), `lead_code_seq` = `8` (`is_called = true`).

---

## 2. Actual Target Records Inserted & Excluded

| Entity | Inserted | Excluded (Intentional) | Notes |
|---|---:|---:|---|
| `public.staff` (`STF03`) | **1** | — | `Rahul` (`e1e84bdc-...`), `is_active = false`, `status = 'Inactive'`, `employment_status = 'inactive'`, `0` auth/payroll |
| `public.purchase_snapshots` | **43** | **3** | `status = 'active'`, `0` payments fabricated |
| `public.contracts` | **43** | **3** | `30` `DCC Gold`, `7` `DCC Silver`, `6` `DCC Only` (`CNT-DCC-MIG-001`..`CNT-DCC-MIG-043`) |
| `public.entitlement_accounts` | **80** | — | `43` `dcc_daily` (`1,333` purchased) + `37` `wash_credit` (`67` purchased) |
| `public.entitlement_ledger` | **762** | — | `43` DCC grants + `680` DCC consumptions + `37` Wash grants + `2` Wash consumptions |
| `public.dcc_daily_jobs` | **856** | **34** | `680` `completed`, `85` `auto_generated`, `54` `missed`, `37` `car_not_available` (`32` location FKs remapped) |
| **Photo URLs (`photo_url`)** | **430** | **4** | `100%` original `res.cloudinary.com` URLs preserved verbatim |

### Excluded Bookings Manifest (`3` Bookings, `34` Jobs, `4` Photos)
1. `65b7a2c8-2a20-4a40-9261-813e8899aea2` (`CUST_DC_R48_9161230009` / `CUST-040`, `package_id = NULL`, `cancelled`): `14` `auto_generated` jobs, `0` photos.
2. `0f1fa1c3-5ce5-42bc-be42-ca6397527580` (`CUST_DC_R48_9161230009` / `CUST-040`, `Daily Car Cleaning + 2 Wash`, `cancelled` `2026-11-30..12-15`): `14` `auto_generated` jobs, `0` photos.
3. `8e682461-2dff-40c6-89a2-4b79431cbf39` (`CUST_DC_R16_8808825588` / `CUST-014`, `package_id = NULL`, `active`): `6` jobs (`4` `completed`, `2` `missed`), `4` photos.
