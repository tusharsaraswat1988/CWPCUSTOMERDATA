# CWP — Current Architecture State

**Audit Date:** 2026-12-22 (IST)  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Baseline:** `main` (`1d54015` + Task 3B.1 working-tree fixes), Schema `075` on DB-DEV (`ep-weathered-frost-bi6gwflo`)

---

## 1. Runtime Topology

- **Backend:** Modular Node.js monolith (`server.js`, ~3,240 lines) with 14 domain routers mounted under `/api/v1/*` (`routes/v1/router.js`):
  - `authRouter.js`, `orgRouter.js`, `crmRouter.js`, `catalogueRouter.js`, `bookingsRouter.js`, `contractsRouter.js`, `financeRouter.js`, `workforceRouter.js`, `payrollRouter.js`, `commandCentreRouter.js`, `notificationsRouter.js`, `geofenceRouter.js`, `opsRouter.js`, `apiResponse.js`.
- **Database:** Neon PostgreSQL (`neondb`), schema `075` (45 migrations: `000_baseline.sql`, `001_brd_schema.sql`, `033`–`075`), `neon_auth` preserved, `local_data.json` completely disconnected from runtime.
- **Admin Frontend:** React 18 + Vite + Material Design 3 (`admin-react/` → `public/admin-react/`), served at `/admin` and `/admin/*`, 13 lazy-loaded routes (`routeRegistry.js`).
- **Staff PWA:** React 18 + Vite + TypeScript/JSX + IndexedDB offline queue (`staff-react/` → `public/staff-react/`), served at `/staff` and `/staff/*`, 4 routes (`/today`, `/jobs`, `/attendance`, `/profile`).
- **Public Surfaces:** `public/home.html` (`/`), `public/careers.html` (`/careers`), served with `/api/public/homepage-config`, `/api/leads`, `/api/careers/apply`.
- **Legacy Compatibility:** `302` redirects for `/admin-v2*`, `/admin/v2*`, `/admin/react*`, `/staff/react*`, `?admin=`, `?staff=`. `POST /api` returns `404`.

---

## 2. Complete Frontend & Backend Module Coverage Matrix

### Classification Legend
1. **Backend implemented and frontend integrated**
2. **Backend implemented but frontend incomplete**
3. **Frontend present but backend incomplete**
4. **Workflow implemented but insufficiently verified**
5. **Not implemented**
6. **Deferred intentionally**

### 2.1 Admin Portal (`/admin/*`)

| Module | Classification | Backend & Frontend Evidence | Identified Gaps (API / Auth / Validation / Audit / Error / UI) |
|---|---|---|---|
| **Dashboard & Command Centre** | **2. Backend implemented but frontend incomplete** | `DashboardPage.jsx` + `/api/v1/command-centre/*` (12 widgets, severity alerts, drill-downs) | Some widgets report `unavailable`/`restricted` depending on role/module; no automated real-time SSE auto-refresh indicator on all tiles |
| **CRM and Customers** | **1. Backend implemented and frontend integrated** | `CustomersPage.jsx`, `LeadsPage.jsx`, `CustomerFormDialog.jsx`, `CustomerProfileDrawer.jsx`, `CustomerArchiveDialog.jsx` + `/api/v1/crm/*` | Customer merge UI is basic/admin-only; duplicate-asset cross-customer transfer UI minimal |
| **Bookings and Scheduling** | **1. Backend implemented and frontend integrated** | `BookingsPage.jsx`, `RoutesPage.jsx`, `OperationsPage.jsx` + `/api/v1/bookings/*`, `/api/v1/ops/*` | Pre-existing `legacy-create` route name remains on `/api/v1/bookings/legacy-create` (canonical service underneath, naming debt) |
| **Catalogue and Pricing** | **1. Backend implemented and frontend integrated** | `CataloguePage.jsx`, `PricingPackagesPage.jsx`, `SolarPriceBookPanel.jsx` + `/api/v1/catalogue/*` | Coupons/Promotions (`D-11`) intentionally deferred; legacy Solar Pricing Tiers tab kept read-only |
| **DCC Contracts and Renewals** | **2. Backend implemented but frontend incomplete** | `ContractsPage.jsx` + `/api/v1/contracts/*` (balances, watchlist, renewals, lifecycle) | `GET /api/v1/contracts/:id/reconciliation` and manual `POST /api/v1/catalogue/entitlements/issue` not yet wired into contract drawer |
| **Solar Contracts and Visits** | **1. Backend implemented and frontend integrated** | `SolarContractsVisitsTab.jsx`, `ContractsPage.jsx` + `/api/v1/contracts/solar/*` | Panel-count change mid-contract audit view is basic; verified via B6 Playwright E2E |
| **Workforce and Staff** | **2. Backend implemented but frontend incomplete** | `StaffPage.jsx`, `StaffFormDialog.jsx`, `GeofenceConfigTab.jsx`, `WorkforceRosterTrainingTab.jsx`, `WorkforceOpsPanel.jsx` + `/api/v1/workforce/*`, `/api/v1/geofence/*` | Backend endpoints for `/staff/:id/kyc`, `/staff/:id/transfer`, `/shifts`, `/assignments`, `/substitutions`, `/unassigned-alerts`, `/workload` lack dedicated full-featured UI panels in `StaffPage.jsx` |
| **Attendance and Payroll** | **1. Backend implemented and frontend integrated** | `StaffPage.jsx` (Attendance, Leave, Geofence) + `PayrollPage.jsx`, `PayrollAdvancesPanel.jsx` + `/api/v1/payroll/*` | `seed_dev_db.js` uses legacy role strings (`'finance'`, `'ops_manager'`) for test accounts; payroll run finalization/reversal needs broader multi-month E2E coverage |
| **Finance, Payments and Receivables** | **1. Backend implemented and frontend integrated** | `FinancePage.jsx` + `/api/v1/finance/*` (Ledger, Verification Queue, Manual Payment, GST Invoices, Refunds, Reconciliation) | Manual-only payment recording per SOT §0.3 (gateway deferred to Phase 15); invoice PDF download/print relies on browser print/basic view |
| **Reports and Analytics** | **2. Backend implemented but frontend incomplete** | Backend endpoints exist (`/api/v1/finance/receivables`, `/api/v1/finance/reconcile`, `/api/v1/contracts/consumables/watchlist`, `/api/v1/command-centre/*`) | No dedicated `/reports` route or unified exportable (CSV/PDF) reporting hub in `admin-react` |
| **Configuration and Operational Calendar** | **1. Backend implemented and frontend integrated** | `SecuritySettingsPage.jsx` (Sessions, D-17 Matrix, BU/City/Zone/Team Org Scope, Audit Logs, Approved Settings) + `BookingsPage.jsx` (`slots` tab for Operating Hours & Closures) | Approved Settings UI is partially read-only/scoped; city/zone-specific closure calendar UX could be surfaced more prominently outside `BookingsPage` |

### 2.2 Staff PWA (`/staff/*`)

| Module | Classification | Backend & Frontend Evidence | Identified Gaps (API / Auth / Validation / Audit / Error / UI) |
|---|---|---|---|
| **Authentication** | **1. Backend implemented and frontend integrated** | `StaffLoginGate.jsx`, `staffAuthContext.jsx` + `/api/v1/auth/staff/login`, `/logout` | PIN lock/reset works via Admin; no self-service PIN change in Staff PWA |
| **Today and Jobs** | **1. Backend implemented and frontend integrated** | `TodayPage.jsx`, `JobsPage.jsx`, `StaffSolarVisitsPanel.jsx` + `/api/v1/workforce/me/today`, `/me/roster`, `/me/assignments`, `/me/solar-visits` | `GET /api/v1/workforce/me/today` returns `0` occurrences when no non-DCC `work_occurrences` are assigned (DCC stops come from `/me/roster`) — dual-source mental model |
| **Job acceptance and completion** | **1. Backend implemented and frontend integrated** | `TodayPage.jsx` (accept assignment), `JobsPage.jsx` (DCC proof photo + `car_not_present`, Special Job start/proof/complete/exception), `StaffSolarVisitsPanel.jsx` | No explicit "decline assignment with reason" flow on Staff side; relies on supervisor reassignment |
| **Attendance and Geofence** | **1. Backend implemented and frontend integrated** | `AttendancePage.jsx` + `/api/v1/workforce/me/attendance`, `/checkin`, `/checkout`, `/geofence-status`, `/leave-requests` | Verified via `test_geofence_browser_e2e.js` (10/10); requires browser GPS permission on mobile devices |
| **Fuel and Travel Claims** | **1. Backend implemented and frontend integrated** | `ProfilePage.jsx` + `GET/POST /api/v1/payroll/fuel-claims` | Odometer/receipt photo attachment UI is minimal (distance km + notes); approval lives in Admin |
| **Profile and Service History** | **1. Backend implemented and frontend integrated** | `ProfilePage.jsx` + `/api/v1/workforce/me/history` (strictly excludes salary/payroll/other staff data) | History query capped at `limit=500` for current IST month |
| **Offline Queue and Synchronization** | **4. Workflow implemented but insufficiently verified** | `offlineStore.js` (IndexedDB), `syncEngine.jsx` + `/api/v1/workforce/me/sync-completions` | Tested via API (`200`), but real-world intermittent-network / multi-photo large-queue conflict & retry E2E under flaky mobile conditions needs deeper Playwright offline-throttling verification |

---

## 3. Source of Truth (`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2) Alignment & Conflicts

- **Aligned:** Modular Node.js monolith, Neon PostgreSQL authoritative, React Admin + React Staff PWA, manual payments only (no gateway), D-17 7-role RBAC, anniversary DCC cycles, Solar slab/minimum/AMC models, IST date-time handling.
- **Documented Deviations / Conflicts:**
  1. `POST /api/v1/bookings/legacy-create` route path still carries a `legacy-create` name despite being backed by canonical `bookingLifecycleService.js`.
  2. `scripts/seed_dev_db.js` seeds `test_admin`, `test_ops_mgr`, `test_finance` with legacy role strings (`admin`, `ops_manager`, `finance`) not mapped in `orgScopeService.ROLE_ALIASES`.
  3. **D-11 (Coupons & Promotions)** is specified in SOT §5.5 but intentionally deferred.
  4. **Phases 12–15 (Workstreams A, B, C)** are properly unimplemented and reserved as Future Planned Work.
