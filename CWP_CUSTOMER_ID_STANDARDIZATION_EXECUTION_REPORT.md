# CWP Customer ID Standardization — Execution Report (Stage 1)

**Execution Status:** **`STAGE1_COMMITTED`**  
**Target Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Pre-Execution Snapshot:** `snap-calm-bird-bi9lepd8` (`CWP_PRE_CUSTOMER_ID_AND_DCC_MIGRATION_20261223`, `2026-12-23T14:12:35Z`)  
**Date:** 2026-12-23

---

## 1. Database Schema & Sequence Changes Executed

Applied atomically via [execute_stage1_customer_id_standardization.js](file:///d:/cwp%20customer%20data%20app/scripts/execute_stage1_customer_id_standardization.js) and recorded in [087_customer_id_standardization.sql](file:///d:/cwp%20customer%20data%20app/migrations/087_customer_id_standardization.sql):

1. Added columns on `public.customers`:
   - `original_lead_code VARCHAR(32) NULL`
   - `converted_from_lead_at TIMESTAMPTZ NULL`
2. Created global concurrency-safe sequences:
   - `public.customer_code_seq` (`AS BIGINT INCREMENT BY 1 MINVALUE 1 NO CYCLE`) — set to `53` (`is_called = true`, next `CUST-054`)
   - `public.lead_code_seq` (`AS BIGINT INCREMENT BY 1 MINVALUE 1 NO CYCLE`) — set to `8` (`is_called = true`, next `LEAD-009`)
3. Updated `61` active `public.customers` rows (`53` non-leads -> `CUST-001`..`CUST-053`; `8` active leads -> `LEAD-001`..`LEAD-008`), preserved `original_lead_code` + `converted_from_lead_at` on the `4` previously converted leads (`CUST-042`, `CUST-043`, `CUST-044`, `CUST-049`), and wrote `61` `standardize_customer_code` entries to `public.audit_logs`.

---

## 2. Local Backend Code Changes (Uncommitted / Undeployed per Boundary)

- [customersRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/customersRepo.js): Added `formatCustomerCode`, `formatLeadCode`, `allocateNextCustomerCode`, sequence-backed `createCustomer`, and `convertLeadToCustomer` (allocates `CUST-NNN`, preserves `original_lead_code` and `converted_from_lead_at`).
- [adminService.js](file:///d:/cwp%20customer%20data%20app/services/adminService.js): Replaced timestamp/phone `customer_code` generator with `repos.customers.allocateNextCustomerCode(isLeadRecord, client)`.
- [crmService.js](file:///d:/cwp%20customer%20data%20app/services/crmService.js): Updated `convertLead` audit log to capture `customerCode` and `originalLeadCode`.
