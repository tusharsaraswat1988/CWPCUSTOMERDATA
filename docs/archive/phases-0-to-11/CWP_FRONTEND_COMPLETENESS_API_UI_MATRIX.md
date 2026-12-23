# CWP — Frontend Completeness API-to-UI Matrix

**Date:** 2026-12-21  

| Domain | Endpoint | Backend Support | Required Permission | Frontend Module | User Action | Verification Evidence | Status |
|---|---|---|---|---|---|---|---|
| Workforce | `GET /api/v1/workforce/staff/:id/kyc` | `workforceRouter.js` + `workforcePgRepo.listKycDocuments` | `workforce.staff.kyc.read` | `StaffPage.jsx` (`Documents` tab) | View canonical KYC document ledger | `test_frontend_completeness_browser_e2e.js` | **COMPLETE** |
| Workforce | `POST /api/v1/workforce/staff/:id/kyc` | `workforceRouter.js` + `workforcePgRepo.addKycDocument` | `staff.manage` | `StaffPage.jsx` (`Documents` tab) | Record private KYC document | `test_frontend_completeness_browser_e2e.js` | **COMPLETE** |
| Workforce | `POST /api/v1/workforce/staff/:id/transfer` | `workforceRouter.js` + `workforcePgRepo.transferStaff` | `workforce.staff.transfer` | `StaffPage.jsx` (`Assignment & History` tab) | Transfer staff BU/City/Zone | `test_frontend_completeness_browser_e2e.js` | **COMPLETE** |
| Workforce | `POST /api/v1/workforce/shifts` | `workforceRouter.js` + `workforcePgRepo.createShift` | `ops.attendance.manage` | `WorkforceOpsPanel.jsx` | Create shift definition | `test_frontend_completeness_browser_e2e.js` (HTTP 201) | **COMPLETE** |
| Workforce | `POST /api/v1/workforce/assignments` | `workforceRouter.js` + `workforcePgRepo.assignStaff` | `workforce.operations.assign` | `WorkforceOpsPanel.jsx` | Create operational assignment | `test_frontend_completeness_browser_e2e.js` | **COMPLETE** |
| Workforce | `POST /api/v1/workforce/substitutions` | `workforceRouter.js` + `workforcePgRepo.substituteWorkOccurrence` | `workforce.operations.substitute` | `WorkforceOpsPanel.jsx` | Substitute/assign unassigned occurrence | `WorkforceOpsPanel.jsx` + router contract | **COMPLETE** |
| Workforce | `GET /api/v1/workforce/unassigned-alerts` | `workforceRouter.js` + `workforcePgRepo.listUnassignedWorkAlerts` | `workforce.staff.read` | `WorkforceOpsPanel.jsx` | View unassigned work alerts | `test_frontend_completeness_browser_e2e.js` | **COMPLETE** |
| Workforce | `GET /api/v1/workforce/workload` | `workforceRouter.js` + `workforcePgRepo.getWorkloadSummary` | `workforce.staff.read` | `WorkforceOpsPanel.jsx` | View staff workload summary | `test_frontend_completeness_browser_e2e.js` | **COMPLETE** |
| Contracts | `GET /api/v1/contracts/:id/reconcile` | `contractsRouter.js` + `contractsPgRepo.reconcileContractEntitlements` | `ops.contracts.read` | `ContractsPage.jsx` (v1 Contract Drawer) | Inspect entitlement reconciliation | `test_frontend_completeness_browser_e2e.js` | **COMPLETE** |
| Catalogue | `POST /api/v1/catalogue/entitlements/issue` | `catalogueRouter.js` + `catalogueEntitlementsPgRepo.issueEntitlementAccount` | `ops.bookings.manage` | `ContractsPage.jsx` (`Issue Entitlement` modal) | Issue manual entitlement idempotently | `test_frontend_completeness_browser_e2e.js` | **COMPLETE** |
| Bookings | `POST /api/v1/bookings/slots/reserve` | `bookingsRouter.js` + `bookingCalendarPgRepo.reserveSlot` | `ops.bookings.manage` | `BookingsPage.jsx` (`Operational Calendar & Slots`) | Reserve 15-minute slot hold | `BookingsPage.jsx` + `reserveSlot` modal | **COMPLETE** |
| Staff PWA | `GET/POST /api/v1/payroll/fuel-claims` | `payrollRouter.js` (`cleaner` self-scope) | `cleaner` | `ProfilePage.jsx` | Submit & view fuel claims | `test_frontend_completeness_browser_e2e.js` | **COMPLETE** |
| Staff PWA | `GET/POST /api/v1/workforce/me/assignments` | `workforceRouter.js` | `ops.attendance.self`, `workforce.operations.self` | `TodayPage.jsx` | View & accept pending assignments | `TodayPage.jsx` + `workforceRouter.js` | **COMPLETE** |
| Customer Portal | `GET /api/v1/contracts/my`, `GET /api/v1/finance/my` | `contractsRouter.js`, `financeRouter.js` | `customer` | Out of Admin/Staff scope | Customer portal self-service | N/A (Customer portal scope) | **OUT OF SCOPE** |
