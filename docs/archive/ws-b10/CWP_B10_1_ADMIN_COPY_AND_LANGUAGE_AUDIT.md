# CWP WS-B10.1 — Admin Copy and Language Audit

**Date (`Asia/Kolkata`):** 2026-12-22  
**Requirement:** Remove all AI-sounding generic descriptions, developer jargon, API paths, database table/column names, migration IDs, internal policy codes (`D-01`–`D-20`), and React/implementation terminology from visible Admin UI copy.

---

## 1. Systematic Copy Transformations Applied

| Category | Visible UI Before (Defects Found) | Business-Readable Replacement | Files Affected |
|---|---|---|---|
| **App Identity & Shell** | `Admin V2 · IST`; `Site`; `Scoped to your authorized org boundary` | `CWP Operations · IST`; `Public Site`; `Filtered to your assigned branches` | `AdminShell.jsx`, `LoginGate.jsx` |
| **Access & Permissions** | `D-17 Role & Permission Enforcement`; `RBAC`; `crm.customers.read`; `workforce.payroll.view`; `D-17 Matrix: OWNER_APPROVED`; `Enforced at backend router and React layer` | `Access Restricted`; `Permission Required`; human-readable role descriptions (e.g., `Your current role does not include access to Customer Directory`) | `App.jsx`, `CustomersPage.jsx`, `FinancePage.jsx`, `PayrollPage.jsx`, `ReportsPage.jsx`, `SecuritySettingsPage.jsx`, `StaffPage.jsx` |
| **Database & Persistence** | `PostgreSQL (POST /api)`; `Live PG`; `Partial PG`; `Migrations 001–058`; `Migrations 056–058`; `persistenceMode: unavailable`; `staff_compensation_configs, payroll_runs & payroll_audit_events`; `booking_consumables`; `v_payments_effective` | `Live` / `Service Unavailable`; `Compensation Rules`, `Payroll Runs`, `Package Visit Credits`, `Confirmed Payments`; plain-English error messages with Retry action | `OperationalStatePanel.jsx`, `DashboardPage.jsx`, `BookingsPage.jsx`, `ContractsPage.jsx`, `FinancePage.jsx`, `PayrollPage.jsx`, `SecuritySettingsPage.jsx`, `WorkforceOpsPanel.jsx`, `PayrollAdvancesPanel.jsx` |
| **Architecture & Phases** | `Canonical SEE service definitions`; `Canonical package definitions`; `Canonical Contracts`; `kept canonical`; `Phase 3 pricing engine`; `Immutable Phase 3`; `B2 Feature Flags (Read-Only): CWP_PRICE_BOOK_ENFORCED`; `Central Booking` | `Service & Add-on Definitions`; `Service Packages & Pricing`; `Active Contracts`; `Primary Customer Record`; `Server Pricing Engine`; `New Booking` | `routeRegistry.js`, `CataloguePage.jsx`, `PricingPackagesPage.jsx`, `ContractsPage.jsx`, `CustomersPage.jsx`, `CustomerProfileDrawer.jsx`, `BookingsPage.jsx`, `StaffPage.jsx` |
| **Policy IDs (`D-08`..`D-20`)** | `D-18 payroll reports`; `D-09 Training Pay Configuration`; `D-09 Live · D-10 Policy Pending`; `D-12 fail-closed gate`; `D-13 Threshold-Gated`; `D-08` | `Payroll Reports`; `Training Day Pay Policy`; `Training Pay Active · Fuel Policy Pending`; `GST Policy Required`; `Approval-Controlled Refunds`; `Full Advance Billing` | `routeRegistry.js`, `ReportsPage.jsx`, `PayrollPage.jsx`, `FinancePage.jsx`, `PricingPackagesPage.jsx` |
| **API & Env Jargon** | `/api/v1/crm/customers`; `/api/v1/reports/export`; `/api/v1/contracts`; `POST /api`; `GET /api/v1/auth/session`; `(.env)` | Removed from visible UI; replaced with plain operational status/action explanations (`Managed by system configuration`) | `ReportsPage.jsx`, `OperationalStatePanel.jsx`, `SecuritySettingsPage.jsx`, `StaffPage.jsx`, `FinancePage.jsx` |
| **Raw Enums & Technical Terms** | `Asia/Kolkata (+05:30)`; `pending_verification`; `periodic_contract`; `paid_full`, `paid_half`; `car_not_available`; `Opaque Ref`; `Customer UUID`; `intentionally unfabricated` | `IST`; `Pending Verification`; `Periodic Billing`; `Full Pay`, `Half Pay`, `Stipend`; `Customer Unavailable`; `Session ID`; `Search Customer`; `Pending business policy approval` | `routeRegistry.js`, `DashboardPage.jsx`, `BookingsPage.jsx`, `FinancePage.jsx`, `WorkforceRosterTrainingTab.jsx`, `SecuritySettingsPage.jsx`, `PayrollPage.jsx`, `LeadsPage.jsx` |
| **Test Fixture Leak** | Login placeholder `"e.g. admin, test_admin, test_ops_mgr"` | `"Enter your admin username"` | `LoginGate.jsx` |

---

## 2. Verification Criteria for Copy Audit

After implementation, a case-sensitive/insensitive scan across `admin-react/src/` for visible JSX text must confirm zero user-facing occurrences of:
- `D-01` through `D-20`, `B2 `, `B7`, `B8`, `B9`, `Phase 3`, `Phase 6`, `SOT`
- `PostgreSQL`, `Admin V2`, `Canonical` / `canonical`, `SEE `, `RBAC`, `Opaque Ref`
- `Migrations 0`, `persistenceMode`, `actualSource`, `canonicalSource`, `Widget #`
- Raw `/api/v1/` endpoint strings or `.env` references in visible labels
- Raw snake_case database table/column names (`booking_consumables`, `staff_compensation_configs`, `v_payments_effective`, `pending_verification`) in visible labels
