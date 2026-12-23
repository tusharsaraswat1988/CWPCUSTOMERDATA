# CWP Customer ID Standardization Implementation Plan (Part C)

**Date:** 2026-12-23  
**Status:** ARCHITECTURE & IMPLEMENTATION PLAN — NO EXECUTION AUTHORIZATION

---

## 1. Concurrency-Safe Sequence & Formatting Design

1. **Global Sequences (Database-Level, City- & BU-Independent):**
   - `CREATE SEQUENCE IF NOT EXISTS public.customer_code_seq START WITH 54 INCREMENT BY 1;` (next allocated: `CUST-054`)
   - `CREATE SEQUENCE IF NOT EXISTS public.lead_code_seq START WITH 9 INCREMENT BY 1;` (next allocated: `LEAD-009`)
   - Formatting function:
     - `formatCustomerCode(n)` -> `'CUST-' + String(n).padStart(3, '0')` (`CUST-001`..`CUST-999`, `CUST-1000`, ...)
     - `formatLeadCode(n)` -> `'LEAD-' + String(n).padStart(3, '0')` (`LEAD-001`..`LEAD-999`, `LEAD-1000`, ...)
   - **Concurrency Guarantee:** PostgreSQL `nextval()` is atomic and lock-free across concurrent transactions; two simultaneous requests can never receive the same sequence number, and rolled-back transactions never reuse an allocated number.

2. **Lead-to-Customer Separation Schema Addition (Recommended):**
   - Add `original_lead_code VARCHAR(32) NULL` and `converted_from_lead_at TIMESTAMPTZ NULL` on `public.customers` (or keep `converted_at` + `original_lead_code`).
   - On `crmService.convertLeadToCustomer()`:
     - Preserve the existing `LEAD-NNN` in `original_lead_code`.
     - Allocate `nextval('public.customer_code_seq')` -> assign `CUST-NNN` to `customer_code`.
     - Never copy `LEAD-*` into `customer_code` and never delete the original lead audit/history.

---

## 2. Controlled Backfill & Rollout Sequence (Pending Owner Approval)

1. **Pre-Migration Neon Snapshot** on Target (`ep-still-block-bifdmum1`).
2. **Schema Migration:** Create `customer_code_seq` (start `54`), `lead_code_seq` (start `9`), and `original_lead_code VARCHAR(32)` column on `public.customers`.
3. **Atomic Reassignment (`BEGIN ... COMMIT`):**
   - Update the `53` non-lead customers to `CUST-001`..`CUST-053` per the exact matrix in `CWP_CUSTOMER_ID_STANDARDIZATION_FORENSIC_AUDIT.md` (preserving `original_lead_code` for the `4` previously converted leads `CUST-042`, `CUST-043`, `CUST-044`, `CUST-049`).
   - Update the `8` active leads to `LEAD-001`..`LEAD-008`.
   - Record before/after `customer_code` mapping in `audit_logs` (`entity_type = 'customer'`, `action = 'standardize_code'`).
4. **Application Code Deployment:** Update `services/adminService.js` and `services/crmService.js` + `db/repositories/customersRepo.js` to use `nextval('public.customer_code_seq')` / `nextval('public.lead_code_seq')`.
5. **Verification:** Confirm `COUNT(DISTINCT customer_code) = 61`, `0` `LEAD_*` codes on `is_lead = false`, `0` `CUST_*` codes on `is_lead = true`, and verify UI search/sort in Admin Portal.
