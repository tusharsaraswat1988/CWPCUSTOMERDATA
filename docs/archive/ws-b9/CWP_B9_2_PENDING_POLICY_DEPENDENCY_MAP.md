# CWP Phase B9 — WS-B9.2: Pending Operational Policy Dependency Map (`D-03`–`D-07`, `D-15`, `D-16`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** **OWNER INPUT REQUIRED** for all items below; no unapproved assumptions implemented.

---

| ID | Affected UI Screens | Affected APIs | Services & Repositories | Required Config / DB | Test Coverage | Exact Owner Decision Required |
|---|---|---|---|---|---|---|
| **D-03** | Admin `ContractsPage.jsx` | `/api/v1/contracts/*` | `dccRecurrenceService.js`, `dccRenewalService.js`, `contractsPgRepo.js` | `contracts.billing_day` / cycle policy | `test_b5_d_dcc_renewal.js` (`15/15`) | Confirm month-end clamping (`28/29/30`) vs fixed `28th`. |
| **D-04** | Admin `ContractsPage.jsx`, `OperationsPage.jsx`; Staff `JobsPage.jsx` | `/api/v1/contracts/*`, `/api/v1/ops/dcc/*` | `dccRecurrenceService.js`, `dccEntitlementService.js` | `carry_forward_obligations` | `test_b5_c_dcc_entitlements.js` (`16/16`) | Confirm never auto-expire (manager-only settle) vs N-day expiry. |
| **D-05** | Admin `BookingsPage.jsx`, `OperationsPage.jsx` | `/api/v1/bookings/closures*` | `operationalCalendarService.js`, `bookingCalendarPgRepo.js` | `operational_closures.closure_action` | `test_phase10_stage10_2_operational_modules.js` | Confirm `reschedule` vs `exclude` default on new closures. |
| **D-06** | Admin `OperationsPage.jsx`; Staff `JobsPage.jsx` | `/api/v1/workforce/me/sync-completions`, `/api/v1/ops/dcc/*` | `dccRecurrenceService.js`, `dccEntitlementService.js`, `offlineSyncService.js` | `dcc_daily_jobs.status`, `entitlement_ledger` | `test_b5_c_dcc_entitlements.js` | Confirm forfeiture on `car_not_available` vs N grace reschedules/cycle. |
| **D-07** | Admin `ContractsPage.jsx`, `SolarContractsVisitsTab.jsx` | `/api/v1/contracts/solar/*` | `solarAmcService.js`, `solarContractLifecycleService.js`, `entitlementService.js` | `contracts.end_date`, `entitlement_accounts.valid_to` | `test_b6_acceptance_audit.js` | Confirm strict 6-month expiry vs 30-day grace extension. |
| **D-15** | Staff `TodayPage.jsx`, `JobsPage.jsx`, `AttendancePage.jsx` | `/api/v1/workforce/me/sync-completions`, `/attendance/checkin` | `offlineSyncService.js`, `staffAttendanceService.js`, `geofenceService.js` | `service_jobs` GPS cols (`046`), `attendance_geofences` (`064`) | `test_b8_2_isolation_and_offline.js`, `test_geofence_pg.js` | Confirm best-effort GPS + mandatory photo proof vs strict GPS block. |
| **D-16** | Admin & Staff React Apps | `/admin`, `/staff` | `vite.config.js`, `vite.staff.config.js` | `package.json` | `build:admin`, `build:staff`, `typecheck:staff` | Formal ADR ratification of React 19 + Vite 6 + Tailwind v4 stack. |
