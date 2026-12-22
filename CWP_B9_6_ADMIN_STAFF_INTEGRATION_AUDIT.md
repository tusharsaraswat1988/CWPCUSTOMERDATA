# CWP WS-B9.6 — Admin & Staff Integration Audit

**Timestamp (`Asia/Kolkata`):** 2026-12-22 17:50 IST  
**Scope:** Integration contracts between React Admin (`/admin`), Staff PWA (`/staff`), and `/api/v1/*` backend routers.

---

## 1. Cross-Surface Integration Findings

| Surface / Contract | Status | Finding & Resolution |
|---|---|---|
| Admin `FinancePage.jsx` <-> `POST /api/v1/finance/payments/:id/verify` | **FIXED** | Frontend sent `{ decision: 'confirm' | 'reject' }` while backend only checked `body.status === 'rejected'`. Fixed backend to normalize `body.status || body.decision`. |
| Admin `FinancePage.jsx` <-> `POST /api/v1/finance/payments` | **FIXED** | Frontend sent `referenceNumber` while backend read `referenceNo`, and omitted `idempotencyKey`. Fixed both frontend and backend. |
| Admin `ReportsPage.jsx` <-> `GET /api/v1/finance/payments` | **FIXED** | `finance_payments` report read `r.reference_number` instead of `r.reference_no`. Fixed accessor. |
| Admin `DashboardPage.jsx` <-> `/api/v1/command-centre/overview` | **VERIFIED** | Single consolidated `/overview` query (no duplicate `/alerts` call); 12-widget D-17 visibility & drill-down links match `OperationsPage`, `BookingsPage`, `ContractsPage`, `StaffPage`, `FinancePage`. |
| Admin `CustomersPage.jsx` <-> `GET /api/v1/crm/customers` | **VERIFIED** | Server-side pagination (`page`, `limit=50`, `search`, `sortBy`, `sortDir`) works end-to-end with BU/City filters. |
| Admin `OperationsPage.jsx` <-> Staff `JobsPage.jsx` | **VERIFIED** | Admin job assignment (`POST /api/v1/bookings/special-jobs/:id/assign`) and Staff execution (`start` -> `complete` / `sync-completions`) share canonical `service_jobs` and `dcc_daily_jobs` tables. |
| Staff `TodayPage.jsx` / `JobsPage.jsx` <-> `/api/v1/workforce/me/*` | **VERIFIED** | Staff self-scope endpoints (`/me/today`, `/me/roster`, `/me/attendance`, `/me/assignments`, `/me/history`, `/me/solar-visits`) enforce `staffId` ownership and `D-18` zero payroll exposure. |
| Staff `ProfilePage.jsx` <-> `POST /api/v1/payroll/fuel-claims` | **VERIFIED (Fail-Closed)** | Submits distance-only payload (`businessUnitId`, `claimDate`, `distanceKm`, `notes`); backend computes rate from `D-10` policy and returns `409 FUEL_POLICY_NOT_CONFIGURED` until owner configures rate. |

---

## 2. Documented Integration Limitations (Non-Blocking)
1. **`FinancePage.jsx` Customer Selector:** `customersQuery` calls `/api/v1/crm/customers` without pagination/search query params, so the dropdown receives only the first 50 customers. Operators with >50 customers should filter or search via server-side query in a future enhancement.
2. **`StaffSolarVisitsPanel.jsx` Offline Support:** Solar AMC visit completions (`POST /api/v1/workforce/me/solar-visits/:id/complete`) are online-only and do not use `executeOrQueue`.
3. **`AttendancePage.jsx` Online `clientMutationId`:** `onlineExecutor` does not attach `clientMutationId` when online (only `syncEngine` attaches it on offline replay).
