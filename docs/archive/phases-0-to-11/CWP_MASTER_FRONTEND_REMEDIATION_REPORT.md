# CWP — Master Frontend Remediation Report

**Project:** CWP MINOR App (React Admin + React Staff PWA)  
**Date:** 2026-12-21  

---

## 1. Remediated Issues & Root Causes

### 1.1 P0: `/admin/operations` Crash (`TypeError: R.filter is not a function`) & `500` on Temp Route Assignments
- **Root Cause 1:** `db/repositories/dccDailyJobsRepo.js` (`queryDailyJobs`) returns `{ records: [...], ... }`. `routes/v1/opsRouter.js` assigned that object to `records` and wrapped it again as `{ records: scoped }`, producing `{ records: { records: [...] } }` for `superadmin` and throwing on `.filter()` for non-superadmin roles.
- **Root Cause 2:** `routes/v1/opsRouter.js` called `repos.routes.listTempAssignments({ activeOnly })`, which does not exist on `db/repositories/routesRepo.js` (the exported method is `findActiveTempAssignments`).
- **Root Cause 3:** `admin-react/src/modules/OperationsPage.jsx` did not guard query arrays with `Array.isArray(...)` and read `unassignedDccQuery.data?.vehicles` instead of `unassignedDccQuery.data?.unassigned`.
- **Fix:**
  - `routes/v1/opsRouter.js`: Normalized `queryDailyJobs` return value (`Array.isArray(qRes) ? qRes : qRes?.records || []`) and called `findActiveTempAssignments({})` when `listTempAssignments` is not present.
  - `admin-react/src/modules/OperationsPage.jsx`: Added `Array.isArray(...)` guards for `rawDccRecords`, `rawJobs`, `routes`, `tempCovers`, `unassignedDccVehicles`, `staffList`, and read `unassignedDccQuery.data?.unassigned || unassignedDccQuery.data?.vehicles`.

### 1.2 P0: `/staff/profile` HTTP 500 (`Staff member '[object Object]' not found`)
- **Root Cause:** `routes/v1/workforceRouter.js` (`GET /me/history` at line 66 and `GET /staff/:id/history` at line 454) called `staffPortalService.getStaffServiceHistory({ staffId, serviceCategory, dateFrom, limit })`, passing an object as the first positional parameter `staffCodeOrId`.
- **Fix:** Updated both call sites in `routes/v1/workforceRouter.js` to `staffPortalService.getStaffServiceHistory(staffId, { serviceCategory, dateFrom, limit })`.

### 1.3 P1: Staff PWA Fuel Claims Self-Service & Assignment Acceptance
- **Issue:** `payrollRouter.js` supports `cleaner`-scoped `GET /api/v1/payroll/fuel-claims` and `POST /api/v1/payroll/fuel-claims`, and `workforceRouter.js` supports `GET /me/assignments` and `POST /me/assignments/:id/accept`, but neither was exposed in `staff-react`. Additionally, `staffPortalService.getStaffData()` did not include `businessUnitId`.
- **Fix:**
  - `services/staffPortalService.js`: Added `businessUnitId: staff.business_unit_id || null` to `getStaffData()` response.
  - `staff-react/src/lib/staffAuthContext.jsx`: Stored `businessUnitId` on `staff` state.
  - `staff-react/src/modules/ProfilePage.jsx`: Added **Fuel & Travel Claims** card with submission form and status list.
  - `staff-react/src/modules/TodayPage.jsx`: Added **New Shift / Route Assignments** card with `Accept` action and removed raw Zone UUID fallback from header subtitle.

### 1.4 P1: Admin CRM Duplicate Detection & Merge
- **Issue:** `GET /api/v1/crm/customers/duplicates` and `POST /api/v1/crm/customers/merge` had no UI in `CustomersPage.jsx`.
- **Fix:** Added **Duplicates & Merge** button and modal in `admin-react/src/modules/CustomersPage.jsx` with phone scan, source/target selection, dry-run preview (`dryRun: true`), and audited merge execution.

### 1.5 P1: Admin Finance Receiving Accounts, Subledger & Receivables
- **Issue:** `FinancePage.jsx` lacked UI for `POST /api/v1/finance/receiving-accounts`, `GET /api/v1/finance/ledger`, and `GET /api/v1/finance/receivables`.
- **Fix:** Added **Receiving Accounts** list + creation form in the `billing` tab (gated by `canManageGst`) and **Financial Subledger Entries** + **Outstanding Receivables** tables in the `audit` tab of `admin-react/src/modules/FinancePage.jsx`.

### 1.6 P1: Admin Bookings Calendar History & Closure Impact Preview
- **Issue:** `BookingsPage.jsx` lacked UI for `GET /api/v1/bookings/calendar/history` and `POST /api/v1/bookings/calendar/closures/preview`.
- **Fix:** Added **Preview Impact** button in the Operational Closures form and **Calendar Change History** table in the `slots` tab of `admin-react/src/modules/BookingsPage.jsx`.

### 1.7 P1: Admin Solar Contract Expiry
- **Issue:** `SolarContractsVisitsTab.jsx` lacked `POST /api/v1/contracts/:id/solar-expire` for active contracts.
- **Fix:** Added `Expire` action button on `active` solar contracts in `admin-react/src/modules/SolarContractsVisitsTab.jsx`.

### 1.8 P2: Legacy Code & Silent Error Swallowing Cleanup
- **Fix:**
  - Removed dead `postStaffAction` (`fetch('/api', ...)`) from `staff-react/src/lib/apiClient.js` and unused imports from `staff-react/src/hooks/useStaffRoster.js` and `staff-react/src/lib/staffAuthContext.jsx`.
  - Removed `.catch(() => ({ visits: [] }))` from `staff-react/src/modules/StaffSolarVisitsPanel.jsx` and added an explicit error/retry alert state.

---

## 2. Files Modified

- `routes/v1/opsRouter.js`
- `routes/v1/workforceRouter.js`
- `services/staffPortalService.js`
- `staff-react/src/lib/apiClient.js`
- `staff-react/src/lib/staffAuthContext.jsx`
- `staff-react/src/hooks/useStaffRoster.js`
- `staff-react/src/modules/StaffSolarVisitsPanel.jsx`
- `staff-react/src/modules/TodayPage.jsx`
- `staff-react/src/modules/ProfilePage.jsx`
- `admin-react/src/modules/OperationsPage.jsx`
- `admin-react/src/modules/CustomersPage.jsx`
- `admin-react/src/modules/FinancePage.jsx`
- `admin-react/src/modules/BookingsPage.jsx`
- `admin-react/src/modules/SolarContractsVisitsTab.jsx`
- Rebuilt production bundles: `public/admin-react/*`, `public/staff-react/*`
