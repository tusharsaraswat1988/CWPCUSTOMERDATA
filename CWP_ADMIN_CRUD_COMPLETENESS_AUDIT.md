# CWP React Admin CRUD Completeness Audit

**Date:** 2026-12-16  
**Scope:** All 12 modules under `admin-react/src/modules/`

---

## 1. Verified P0 Defects Fixed in This Pass

| Module | File | P0 Defect Found | Fix Applied |
|---|---|---|---|
| **Staff & Attendance** | `StaffPage.jsx`, `StaffFormDialog.jsx` | Missing Add Staff, Edit Staff, Reset PIN, Unlock, KYC viewer, Audit History, BU/City/Zone assignment | Restored full Staff CRUD, PIN reset/unlock, KYC viewer, Audit History, and D-17 server RBAC |
| **Customers & Assets** | `CustomersPage.jsx` | `profile.locations` read instead of `profile.addresses`; `addLocationMutation` sent `address` instead of `addressText` (400 error); `addSolarMutation` sent `kwLoad` instead of `capacityKw` and failed due to empty `locations` | Fixed `profile.addresses \|\| profile.locations`, sent `addressText` + `address`, and `capacityKw` + `kwLoad` |
| **Leads & Pipeline** | `LeadsPage.jsx` | `leadsQuery.data?.leads` expected object, but `getLeads` returns bare JSON array `[...]` (table always empty) | Added `Array.isArray(leadsQuery.data)` handling |
| **Services & Add-ons** | `CataloguePage.jsx` | "New Service" reset form with wrong keys (`serviceCode`, `basePrice`, invalid `category: 'car_washing'`) causing `NaN` prices & 400 error | Fixed reset state to `price5Seater`, `price5PlusSeater`, `category: 'car_wash'` |
| **Bookings & Calendar** | `BookingsPage.jsx` | `customersQuery.data?.customers` expected object, but `getAllCustomers` returns bare JSON array `[...]` (Create Booking customer dropdown always empty) | Added `Array.isArray(customersQuery.data)` handling |

---

## 2. Remaining Prioritized Defect Register (P1 / P2 — Documented)

### P1 (High Priority)
- **`PayrollPage.jsx`**: Missing "New Payroll Run" modal (`POST /api/v1/payroll/runs`), missing `Submit` lifecycle button, unguarded lifecycle buttons shown regardless of `r.status`, wrong `DataTable` props (`emptyMessage`/`rowKey`), hardcoded `'VNS-HQ'` default.
- **`DashboardPage.jsx`**: Solar AMC drill-down case mismatch (`solar_amc_scheduled_visits` vs `upcoming_solar_amc_visits`) and `/contracts?category=solar` vs `solar_amc`; swallowed `.catch()` on `/api/v1/org/*` queries.
- **`CustomersPage.jsx`**: No `hasPermission` gating; Vehicles tab is read-only; Solar/Location deletes have no confirmation dialog.
- **`PricingPackagesPage.jsx`**: Cannot edit included services (`items`) in Edit Package mode; missing `deletePackage` UI and `hasPermission` gating.
- **`ContractsPage.jsx`**: `Entitlement Ledger & Solar AMC` tab renders static cards instead of `/api/v1/contracts/*` CRUD; Detail Drawer lacks Edit/Renew/Cancel.
- **`BookingsPage.jsx`**: `15-Min Slots & Closures` tab is non-interactive; `Edit Booking` cannot edit `assigned_dcc_staff_id` or `route_id`.
- **`OperationsPage.jsx`**: `Exceptions & Overdue` row click carries stale verification status/notes; `Routes & Temp Cover` lacks Route CRUD; Service Job Drawer lacks `Reschedule`.
- **`FinancePage.jsx`**: `Invoices, GST & Refunds` tab is read-only; raw UUID inputs for Customer/Booking IDs; shared `reverseReason` state across rows.
- **`SecuritySettingsPage.jsx`**: `Org Access Scope` tab is read-only; Sessions/Devices/Settings lack `canManageAdminUsers` gating separate from `org.bu.manage`.

### P2 (Medium Priority)
- **`LeadsPage.jsx`**: Missing `hasPermission` gating, `deleteLead` action, Lead Detail Drawer for notes history, and `'converted'` stage option.
- **`CataloguePage.jsx`**: Add-on `status` (`is_active`) mismatch (`server.js` checks `is_active !== false`); missing Solar Pricing Tiers CRUD UI.
- **Secondary Query Error States**: Several modules (`CustomersPage`, `ContractsPage`, `OperationsPage`, `PayrollPage`) omit `error` / `onRetry` props on secondary `DataTable`s.
