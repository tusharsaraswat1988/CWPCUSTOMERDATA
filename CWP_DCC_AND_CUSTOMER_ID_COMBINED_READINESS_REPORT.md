# CWP DCC Historical Migration & Customer ID Standardization — Combined Readiness Report

**Date:** 2026-12-23  
**Mode:** ARCHITECTURE REVALIDATION & PLANNING ONLY (Zero Production Writes)  
**Target:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Source:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)

---

## 1. Decisions Already Confirmed by the Project Owner

- **`DCC-01`:** Preserve original Dec 1–20 job dates, statuses (`completed`, `auto_generated`, `missed`, `car_not_available`), and completion timestamps; zero fabrication.
- **`DCC-02`:** Map `Daily Car Cleaning + 2 Wash` -> `DCC Gold`, `+ 1 Wash` -> `DCC Silver`, `Only` -> `DCC Only`. Exclude the `2` `package_id = NULL` bookings.
- **`DCC-03`:** Follow canonical CWP Package & Entitlement Engine (`completed` consumes; `auto_generated`, `missed`, `car_not_available` do not consume).
- **`DCC-04`:** All legacy bookings remain `unpaid` (`0` fabricated payments).
- **`DCC-05`:** Remap `32` jobs referencing `3` soft-deleted locations to active primary `service_locations` in Target; preserve legacy `location_id` in audit metadata.
- **`DCC-06`:** Preserve all `434` original `res.cloudinary.com` URLs verbatim (`100%` `HTTP 200 OK`).
- **`STF03` Preservation:** Include `STF03` (`Rahul`, `e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2`) as an inactive historical staff identity (`28` jobs) with zero auth/PIN/payroll/attendance records.
- **`STF04` Exclusion (Default):** Keep `STF04` (`450` jobs) excluded unless separately resolved and approved.
- **Customer ID Standardization:** Global sequential `CUST-001`, `CUST-002`, ... for customers and separate `LEAD-001`, `LEAD-002`, ... for leads.

---

## 2. Decisions Still Awaiting Owner Clarification

| Decision ID | Topic | Forensic Finding | Question for Project Owner |
|---|---|---|---|
| **`D-STF-01`** | **`STF04` (`450` jobs) vs `STF02` (`Danish Arshi`)** | In Source, `Danish Arshi` was **`STF04`** (`e1763c45-...`, **450** jobs), whereas `STF02` was `Tushar Testing` (`0` jobs). In Target, `Danish Arshi` was newly created as **`STF02`** (`79fc0032-...`). | Should Source `STF04` (`450` jobs of `Danish Arshi`) be mapped to Target `STF02` (`Danish Arshi`), OR remain excluded for now (importing only `440` jobs: `412` `STF01` + `28` `STF03`)? |
| **`D-DCC-05`** | **2 Cancelled Bookings (`package_id` present on 1)** | `1` cancelled booking (`2026-11-30..2026-12-15`, `Daily Car Cleaning + 2 Wash`) has historical jobs; the other cancelled booking has `package_id = NULL` (already excluded by `DCC-02`). | Should the `1` cancelled packaged booking be imported with `contract.status = 'cancelled'` (`end_date = '2026-12-15'`), or excluded? |
| **`D-CID-01`** | **Customer ID Standardization Authorization** | `53` non-leads (`CUST-001`..`CUST-053`) + `8` leads (`LEAD-001`..`LEAD-008`), plus `customer_code_seq`, `lead_code_seq`, and `original_lead_code` column. | Authorize Stage 3–4 schema migration + atomic `customer_code` standardization + backend generator update? |

---

## 3. Expected Migration Counts

### A. Customer ID Standardization
- Non-lead customers updated: **53** (`CUST-001` through `CUST-053`, incl. `4` previously converted leads preserving `original_lead_code`)
- Active leads updated: **8** (`LEAD-001` through `LEAD-008`)

### B. DCC Historical Migration (Dec 1–20, 2026)
- **If `STF04` remains excluded (Current Approved Staff Scope: `STF01` + `STF03`):**
  - Historical `staff` stub added: **1** (`STF03` — `Rahul`, inactive, non-payroll)
  - Eligible `dcc_daily_jobs`: **440** (`412` `STF01` + `28` `STF03`) minus any jobs on the `2` excluded `package_id = NULL` bookings.
- **If Owner confirms `D-STF-01` (`STF04` Source = `STF02` Target `Danish Arshi`):**
  - Eligible `dcc_daily_jobs`: Up to **890** (`412` `STF01` + `450` `STF04->STF02` + `28` `STF03`), minus jobs on the `2` excluded `package_id = NULL` bookings, with **434** photos (`100%` `HTTP 200`).

---

## 4. Required Architectural Changes & Implementation Sequence

1. **Schema Change (Part C):** Add `public.customer_code_seq` (start `54`), `public.lead_code_seq` (start `9`), and `original_lead_code VARCHAR(32)` on `public.customers`.
2. **Backend Code Change (Part C):** Update `adminService.js` and `crmService.js` / `customersRepo.js` to allocate `CUST-NNN` / `LEAD-NNN` atomically via `nextval()`.
3. **Implementation Sequence:**
   - **Step 1:** Owner resolves `D-STF-01`, `D-DCC-05`, and `D-CID-01`.
   - **Step 2:** Neon pre-execution snapshot on `ep-still-block-bifdmum1`.
   - **Step 3:** Execute Customer ID Standardization (schema + 61-row backfill + backend deploy).
   - **Step 4:** Execute DCC Historical Migration (`STF03` stub -> `contracts` / `purchase_snapshots` / `entitlement_accounts` -> `dcc_daily_jobs` + `entitlement_ledger` -> photo & count reconciliation).
4. **Rollback:** Restore Neon snapshot or execute reverse-FK delete / `audit_logs` `beforeState` restore.
