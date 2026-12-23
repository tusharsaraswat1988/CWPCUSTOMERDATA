# CWP Customer ID Global Dependency Mapping (Part C)

**Date:** 2026-12-23  
**Scope:** Target PostgreSQL Schema + Backend Services + APIs + Admin Portal + Staff PWA + Exports

---

## 1. Database Foreign Key & Storage Audit

- **Primary Key / Foreign Key Relationships (`25` FKs):** Every single FK across `service_locations`, `vehicles`, `solar_installations`, `bookings`, `contracts`, `purchase_snapshots`, `entitlement_accounts`, `dcc_daily_jobs`, `work_occurrences`, `billing_documents`, `payments`, `customer_gst_registrations`, `customer_credit_balances`, `staff_stoppages`, etc., references `public.customers(id)` (**UUID**), **NOT** `customer_code`.
- **`public.customers.customer_code`:** `VARCHAR(32) NOT NULL` with `UNIQUE (customer_code)` (`customers_customer_code_key`).
- **`public.document_sequences`:** Currently `0` rows in Target (previously used for `receipt` sequences in Source).

---

## 2. Application-Wide Codebase Reference Audit

| Layer / Module | File(s) | Usage of `customer_code` / `lead_code` | Impact of `CUST-001` / `LEAD-001` |
|---|---|---|---|
| **Customer Creation** | `services/adminService.js` (`L917-925`) | Generates `LEAD_${phoneSnippet}_${uniqueSuffix}` or `CUST_DC_${normPhone}_${uniqueSuffix}` | **UPDATE REQUIRED:** Replace timestamp-based generator with PostgreSQL `SEQUENCE` (`CUST-NNN` / `LEAD-NNN`) |
| **Lead Conversion** | `services/crmService.js` (`L192-215`), `db/repositories/customersRepo.js` | `convertLeadToCustomer()` flips `is_lead = false` in-place; keeps `LEAD_*` in `customer_code` | **UPDATE REQUIRED:** Generate new `CUST-NNN` on conversion and preserve original `LEAD-NNN` in `original_lead_code` (or `lead_code`) |
| **Customer Search & Lookup** | `services/adminService.js` (`L756, 773`), `crmService.js` (`L142`) | `LOWER(COALESCE(c.customer_code, '')) LIKE ...`, `findByCode()` | **COMPATIBLE:** Works seamlessly with `CUST-001` / `LEAD-001` |
| **Billing & Credit** | `services/billingEngineService.js` (`L807, 1349`), `creditAndRefundService.js` (`L1126`) | Maps `customerCode: ctx.customer.customer_code` into invoice/receipt DTOs | **COMPATIBLE:** No invoices/receipts exist in Target yet (`0` rows) |
| **Admin Portal UI** | `CustomersPage.jsx`, `CustomerProfileDrawer.jsx`, `BookingsPage.jsx`, `ContractsPage.jsx`, `ReportsPage.jsx`, `CustomerSearchSelector.jsx`, `AdminShell.jsx` | Displays `customerCode`, sorts by `Customer ID (Asc)`, exports `customerCode` column | **COMPATIBLE:** Sequential `CUST-001`..`CUST-053` improves sorting & readability |
| **Staff PWA** | `staff-react/src/` | Uses `customerId` (UUID) & `customerName` | **COMPATIBLE:** Zero breaking dependencies |
| **Migration Manifest** | `phase7_xref_audit.json` (local scratch) | Recorded `legacy_customer_id`, `target_customer_id`, `customer_code` | **COMPATIBLE:** UUIDs remain unchanged; cross-ref remains valid |
