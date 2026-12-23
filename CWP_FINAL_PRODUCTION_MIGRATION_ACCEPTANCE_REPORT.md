# CWP Final Production Migration Acceptance Report

**Final Status:** **`COMPLETED_AND_RECONCILED`**  
**Date:** 2026-12-23  
**Target Production Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Pre-Execution Snapshot (`snap-calm-bird-bi9lepd8`):** `CWP_PRE_CUSTOMER_ID_AND_DCC_MIGRATION_20261223` (`2026-12-23T14:12:35Z`)  
**Production App Deployment:** **NOT DEPLOYED YET** (held per Owner boundary; local edits in `customersRepo.js`, `adminService.js`, `crmService.js`)

---

## 1. End-to-End Summary (Stage 1 + Stage 2)

| Workstream | Target State | Verification |
|---|---|---|
| **Stage 1: Customer ID Standardization** | `53` non-leads (`CUST-001`..`CUST-053`) + `8` leads (`LEAD-001`..`LEAD-008`), `4` `original_lead_code`s preserved, `customer_code_seq = 53`, `lead_code_seq = 8` | **`VERIFIED_PASS`** (DB + `/admin/customers`) |
| **Stage 2: Staff Preservation** | `STF01` (`406` jobs), `STF02` from `STF04` (`426` jobs), `STF03` `Rahul` inactive stub (`24` jobs, `0` auth/payroll) | **`COMPLETED_AND_RECONCILED`** |
| **Stage 2: DCC Packages & Contracts** | `43` active contracts (`30` `DCC Gold`, `7` `DCC Silver`, `6` `DCC Only`), `3` bookings excluded | **`COMPLETED_AND_RECONCILED`** (DB + `/admin/contracts?tab=lifecycle`) |
| **Stage 2: Entitlements & Payments** | `dcc_daily`: `1,333` purchased / `680` consumed / `653` remaining; `wash_credit`: `67` purchased / `2` consumed / `65` remaining; `payments = 0` (`₹0`) | **`COMPLETED_AND_RECONCILED`** (DB + Customer Drawers) |
| **Stage 2: Historical DCC Jobs (Dec 1–20)** | `856` jobs (`680` `completed`, `85` `auto_generated`, `54` `missed`, `37` `car_not_available`), `34` excluded, `0` orphan FKs | **`COMPLETED_AND_RECONCILED`** (DB + `/admin/operations`) |
| **Stage 2: Original Photos** | `430` `res.cloudinary.com` URLs (`4` excluded), `0` mismatches, `37/37` UI image requests `HTTP 200 OK` | **`COMPLETED_AND_RECONCILED`** (DB + `/admin/operations`) |

---

## 2. Live Admin Portal UI Observations (Non-Blocking)

Verified in read-only browser session (`https://cwpdetailers.in/admin`):
1. `/admin/customers` renders `CUST-001`..`CUST-053` sequentially and shows `38` customers with contracts (`43` total contracts).
2. `/admin/operations` displays `856` jobs and renders `res.cloudinary.com` thumbnails (`40×40` px) and drawer photos (`608×256` px) with `HTTP 200`. Note: `/admin/operations` UI groups `29` `completed` jobs (with car-not-present notes) under `Customer Unavailable` (`651 + 66 = 717 = 680 + 37`), while DB retains exact `680 completed` and `37 car_not_available`.
3. `/admin/operations` staff filter dropdown queries `status=active`, so inactive `STF03` (`24` jobs) is omitted from the filter dropdown even though its `24` rows appear in the table.
4. `/admin/leads` API returns `LEAD-001`..`LEAD-008`, though the table UI does not render the `lead_code` column.
5. `/admin/contracts?tab=balances` shows `0` while `/admin/contracts?tab=lifecycle` shows all `43` active contracts (`CNT-DCC-MIG-001`..`043`), and `GET /api/v1/contracts/admin/renewals/runs` returned `HTTP 500`.

---

## 3. Next Required Owner Action
1. **Commit, Push & Deploy Stage 1 Backend Changes** ([customersRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/customersRepo.js), [adminService.js](file:///d:/cwp%20customer%20data%20app/services/adminService.js), [crmService.js](file:///d:/cwp%20customer%20data%20app/services/crmService.js)) to Railway so new customer creation and lead conversion use `customer_code_seq` (`CUST-054+`) and `lead_code_seq` (`LEAD-009+`).
2. Keep customer creation / lead conversion paused on live endpoints until that deployment completes.
