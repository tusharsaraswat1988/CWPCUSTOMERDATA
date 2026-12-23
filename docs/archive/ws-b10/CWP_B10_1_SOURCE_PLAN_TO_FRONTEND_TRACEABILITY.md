# CWP WS-B10.1 — Source Plan to Frontend Traceability Matrix

**Date (`Asia/Kolkata`):** 2026-12-22  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), B1–B7 Reports, B8.1–B8.5 Reports, B9.1–B9.7 Reports  
**Method:** Reconciled planned capabilities from SOT v1.2 & B1–B9 reports against `routes/v1/*.js`, `services/*`, `admin-react/src/*`, and live browser verification on DB-DEV (`ep-weathered-frost-bi6gwflo`).

---

## 1. Master Traceability Matrix

| Domain / Planned Capability | Backend / API Exists | Admin UI Exists | Browser Verified (Pre-Fix) | Functional Status | Notes / Evidence |
|---|---|---|---|---|---|
| **Architecture & Organization** | | | | | |
| D-17 7-role RBAC & 6-tier containment | Yes (`orgScopeService.js`, `authRouter.js`) | Yes (`authContext.jsx`, `routeRegistry.js`, `SecuritySettingsPage.jsx`) | Yes | **Fully implemented** | Backend enforces all perms; UI hides restricted routes/actions cleanly. |
| Business-unit, city & zone scoping | Yes (`orgRouter.js`, `orgAccessRepo.js`) | Yes (`SecuritySettingsPage.jsx` Org Scope tab) | Yes | **Fully implemented** | CRUD + soft deactivate/reactivate for BU, City, Zone, Teams. |
| Admin users account CRUD | Partial (`adminUsersRepo.js`, `.env` / CLI only; no `/api/v1` CRUD) | No (read-only notice in `SecuritySettingsPage.jsx`) | Yes | **Deferred by owner decision** | Admin credentials remain `.env`/seed-managed by design (`SecuritySettingsPage.jsx:350`). |
| Admin security sessions & trusted devices | Yes (`/api/v1/auth/admin/security-overview`, `revoke`, `logout`) | Yes (`SecuritySettingsPage.jsx`) | Yes | **Fully implemented** | Opaque refs displayed; session termination & device revocation wired. |
| Operational settings (`auto_verify_hours`) | Yes (`GET/PUT /api/v1/org/settings`) | Yes (`SecuritySettingsPage.jsx`) | Yes | **Fully implemented** | Bounded 1–720h setting persisted to `app_settings`. |
| **CRM & Assets** | | | | | |
| CRM server-side pagination, search & sorting | Yes (`GET /api/v1/crm/customers`) | Yes (`CustomersPage.jsx`) | Yes | **Partially implemented** | Works functionally, but `CustomersPage` rendered duplicate pagination bar alongside `DataTable` client pagination (`pageSize=20` vs `50`) and overflowed horizontally. |
| Customer profile, vehicles, locations & solar sites | Yes (`crmRouter.js`) | Yes (`CustomerProfileDrawer.jsx`, `CustomerFormDialog.jsx`) | **Failed (`ReferenceError`)** | **UI present but non-functional** | `CustomerProfileDrawer.jsx` crashed on open (`restRequest is not defined`). Fixed in WS-B10.1. |
| Customer duplicate detection & merge | Yes (`GET /duplicates`, `POST /merge`) | Yes (`CustomersPage.jsx`) | Yes | **Partially implemented** | Works, but dry-run preview displayed raw JSON (`<pre>JSON.stringify(...)</pre>`). |
| Customer archive / soft-deactivate | Yes (`POST /crm/customers/:id/archive|status`) | Yes (`CustomerArchiveDialog.jsx`) | Yes | **Fully implemented** | Preserves financial/service history. |
| Leads pipeline, notes, transitions & conversion | Yes (`crmRouter.js` `/leads/*`) | Yes (`LeadsPage.jsx`) | Yes | **Partially implemented** | Functional, but had duplicate Stage + Status columns. |
| Finance customer selector (server search) | Yes (`GET /api/v1/crm/customers`) | Yes (`CustomerSearchSelector.jsx` in `FinancePage.jsx` Record Payment) | Yes | **Partially implemented** | Used in Record Payment, but Refunds Lookup still demanded a raw Customer UUID input. |
| **Catalogue, Pricing & Contracts** | | | | | |
| Services & Add-ons catalogue + versions | Yes (`catalogueRouter.js`) | Yes (`CataloguePage.jsx`) | Yes | **Partially implemented** | Works, but used native `window.confirm` for retire actions. |
| Packages & billing cycles + versions | Yes (`catalogueRouter.js`) | Yes (`PricingPackagesPage.jsx`) | Yes | **Partially implemented** | Works, but exposed `B2 Feature Flags` developer banner. |
| Pricing Quote Simulator | Yes (`POST /api/v1/catalogue/pricing/quote`) | Yes (`PricingPackagesPage.jsx`) | Failed feedback | **Partially implemented** | Server rejects unconfigured solar tiers (`SOLAR_TIERS_MISSING`); UI omitted inline error feedback and solar package auto-detection. |
| Solar Price Book & slabs (`D-01`/`D-02`/`D-19`/`D-20`) | Yes (`catalogueRouter.js` `/slabs`, `solar_pricing_tiers`) | Yes (`SolarPriceBookPanel.jsx`, `PricingPackagesPage.jsx`) | Yes | **Deferred by owner decision (Fail-closed)** | UI & API exist; `solar_pricing_tiers` = 0 rows pending owner rate card (`D-19`/`D-20`). |
| DCC contracts, renewals, cutover & entitlement ledger | Yes (`contractsRouter.js`, `catalogueRouter.js`) | Yes (`ContractsPage.jsx`, `EntitlementHistoryModal.jsx`) | Yes | **Fully implemented** | Anniversary cycles, 26-credit ledger, cutover dry-run & renewal runs wired. |
| Solar contract lifecycle & visits | Yes (`contractsRouter.js` `/solar/*`) | Yes (`SolarContractsVisitsTab.jsx`) | Yes | **Partially implemented** | Lifecycle works; used invalid `Button size="xs"`. |
| Coupons & promo stacking (`D-11`) | Partial (`pricingService.js` engine support) | No | N/A | **Deferred by owner decision** | `D-11` explicitly deferred per `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`. |
| **Bookings & Operations** | | | | | |
| Dynamic operational calendar, hours, date overrides & closures | Yes (`bookingsRouter.js` `/calendar/*`, `/slots`) | Yes (`BookingsPage.jsx`) | Yes | **Partially implemented** | Works; date override replacement used `window.confirm`. |
| Booking slots & reservations | Yes (`GET /slots`, `POST /slots/reserve`) | Yes (`BookingsPage.jsx`) | Yes | **Fully implemented** | 15-min slot holds with conflict detection. |
| Central booking creation, edit & cancel-settle | Yes (`bookingsRouter.js`) | Yes (`BookingsPage.jsx`) | Partial defect | **Partially implemented** | Asset-type package filter allowed Solar AMC packages when `Asset Type = Vehicle`. |
| Operations & job lifecycle (DCC + Special jobs + Exceptions) | Yes (`opsRouter.js`, `bookingsRouter.js`) | Yes (`OperationsPage.jsx`) | Yes | **Fully implemented** | Note: automated carry-forward ledger (`054`) remains partial/pending per backend readiness. |
| Route planning & stop sequencing | Yes (`opsRouter.js` `/routes*`) | Yes (`RoutesPage.jsx`) | **Failed (`ReferenceError`)** | **UI present but non-functional** | `RoutesPage.jsx` omitted `import { restRequest }`, silently breaking all route queries/actions. Fixed in WS-B10.1. |
| **Workforce & Staff** | | | | | |
| Staff roster, onboarding, KYC, transfer & PIN reset | Yes (`workforceRouter.js`) | Yes (`StaffPage.jsx`, `StaffFormDialog.jsx`) | Yes | **Partially implemented** | Functional, but table overflowed horizontally hiding Edit/Deactivate, and `StaffFormDialog` used `window.confirm`. |
| Staff attendance & geofence verification | Yes (`workforceRouter.js`, `geofenceRouter.js`) | Yes (`StaffPage.jsx`, `GeofenceConfigTab.jsx`) | Yes | **Fully implemented** | Date-window verification, overrides, geofence config & history wired. |
| Weekly offs, substitutions & training sessions | Yes (`workforceRouter.js`) | Yes (`WorkforceRosterTrainingTab.jsx`) | Yes | **Partially implemented** | Functional, but used raw enum values (`paid_full`) and invalid `Button size="xs" variant="outline"`. |
| Staff Today / Jobs / Profile / Offline Sync / Retries | Yes (`workforceRouter.js` `/me/*`) | N/A (`staff-react`) | N/A | **Not applicable to Admin** | Owned by Staff PWA (`/staff`, `staff-react/`). |
| **Finance & Payroll** | | | | | |
| Payment recording, verification & rejection | Yes (`financeRouter.js`) | Yes (`FinancePage.jsx`) | Partial UX defect | **Partially implemented** | `GET /finance/payments` omitted customer names (rendered raw UUIDs). |
| Ledger, allocations, reversals & customer dues | Yes (`financeRouter.js`) | Yes (`FinancePage.jsx`) | Yes | **Fully implemented** | Subledger, allocation drawer, reversal & booking dues selector wired. |
| Receivables & cross-ledger reconciliation | Yes (`financeRouter.js`) | Yes (`FinancePage.jsx`) | Yes | **Fully implemented** | Variance & receivables summary live. |
| Invoices & GST policy (`D-12`) | Yes (`financeRouter.js`) | Yes (`FinancePage.jsx`) | Yes | **Deferred by owner decision (Fail-closed)** | Invoice issuance & GST config exist; taxable invoicing fail-closed (`409 TAX_POLICY_INCOMPLETE`) pending `D-12`. |
| Refund requests & approvals (`D-13`) | Yes (`financeRouter.js`) | Yes (`FinancePage.jsx`) | Partial UX defect | **Deferred by owner decision (Fail-closed)** | Non-superadmin refunds fail closed (`maxThreshold = 0`); UI lookup required raw Customer UUID. |
| Payroll rules, D-09 training pay, runs & advances | Yes (`payrollRouter.js`) | Yes (`PayrollPage.jsx`, `PayrollAdvancesPanel.jsx`) | Partial defect | **Partially implemented** | `PayrollAdvancesPanel` rendered blank `<StatusBadge status={...} />`; `PayrollPage` used `window.prompt` for reversal. |
| Fuel claims (`D-10`) | Yes (`payrollRouter.js` `/fuel-claims`) | Yes (`WorkforceRosterTrainingTab.jsx`) | Yes | **Deferred by owner decision (Fail-closed)** | Admin approval/rejection UI exists; staff claim submission fails closed (`409 FUEL_POLICY_NOT_CONFIGURED`) pending `D-10`. |
| **Reports & Communications** | | | | | |
| All 14 Report definitions, filters & CSV export (`POST /api/v1/reports/export`) | Yes (`reportsRouter.js`, `reportsExportService.js`) | Yes (`ReportsPage.jsx`) | Partial defect | **Partially implemented** | All 14 reports wired with D-17/D-18 RBAC; UI had stale state risk on report switch and `"Preview Report"` vs `"Run Report"` copy mismatch. |
| Command Centre (12 operational widgets & alerts) | Yes (`commandCentreRouter.js`, `commandCentreService.js`) | Yes (`DashboardPage.jsx`) | **Failed (`ReferenceError`)** | **UI present but non-functional** | Crashed on `alertsQuery is not defined`. Fixed in WS-B10.1. |
| Automated Comms / Smart Assistant / Payment Gateway (Phases 12–15) | No (reserved seams only) | No | N/A | **Deferred by owner decision** | Future planned work (`SOT §19`); intentionally excluded. |
| Customer Portal (`/portal`) | No | No | N/A | **Deferred by owner decision** | `CUST-P10` deferred post-cutover. |
