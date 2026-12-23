# CWP WS-B9.7 — Finance Customer Selector (Workstream A)

**Timestamp (`Asia/Kolkata`):** 2026-12-22 18:02 IST  
**Classification:** **`PASS`**

---

## 1. Problem Addressed
In WS-B9.6, [FinancePage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/FinancePage.jsx) fetched `/api/v1/crm/customers` with no search or pagination parameters, restricting the customer dropdown to the default first 50 rows and forcing client-side filtering over an incomplete slice.

## 2. Implementation Summary
- **New Reusable Component:** [CustomerSearchSelector.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/components/CustomerSearchSelector.jsx)
  - Queries `GET /api/v1/crm/customers` via `buildFinanceCustomerSearchQuery` (`page`, `limit=25`, `includeSummary=false`, `search`, and `businessUnitId` when filtered).
  - Debounces search input (`250ms`) and protects against out-of-order responses using `AbortController` + monotonic sequence guard (`seqRef`).
  - Supports incremental pagination ("Load More Customers (X / Y)") without loading the full database into the browser.
  - Preserves the active selection (`selectedRecordCustomer` state) independently of the current search query or page so changing/clearing search never drops the selected customer.
  - Displays customer name, code, phone, city, and vehicle registration numbers (`formatCustomerOptionSummary`), plus clear loading, error/retry, and no-result states.
- **Backend Search & Scope Reused:** `routes/v1/crmRouter.js` + `services/adminService.js` (`listCustomersPaginated`) already support bilingual (`name_hi`), name, phone, code, email, and vehicle registration search with SQL-level D-17 BU/City pushdown.

## 3. Regression Verification (`tests/test_b9_7_gap_closure.js`)
- Verified server-side search locates customers beyond row 50 on DB-DEV (`OFFSET 52`).
- Verified `403 CROSS_BU_DENIED` / `403 CROSS_CITY_DENIED` isolation on unauthorized `businessUnitId` / `cityId`.
- Verified empty-result state (`ZZZ_NONEXISTENT_99999` -> `0` rows, `total: 0`).
- Verified selected customer payment association (`POST /api/v1/finance/payments`) with `referenceNo` and `idempotencyKey`.
