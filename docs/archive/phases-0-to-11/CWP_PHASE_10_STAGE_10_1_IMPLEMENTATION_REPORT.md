# CWP Original Phase 10 — Stage 10.1 Implementation Report

**Document ID:** `CWP_PHASE_10_STAGE_10_1_IMPLEMENTATION_REPORT`  
**Date:** 2026-12-16 (Asia/Kolkata `+05:30`)  
**Scope:** React Admin Stabilization + D-17 Permission Alignment + Finance Domain Fixes + Command Centre Foundation  
**SOT Authority:** [`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`](file:///d:/cwp%20customer%20data%20app/CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md) v1.2, [`CWP_PHASE_10_COMMAND_CENTRE_IMPLEMENTATION_PLAN.md`](file:///d:/cwp%20customer%20data%20app/docs/roadmap/CWP_PHASE_10_COMMAND_CENTRE_IMPLEMENTATION_PLAN.md)

---

## 1. Executive Summary

Stage 10.1 stabilizes the existing React Admin foundation (`admin-react/` -> `/admin/react`) and closes critical permission, navigation, finance, and regression-test gaps without restarting the React Admin app, without altering database schemas/data, and without inventing new permissions or synthetic Command Centre metrics.

### Readiness Verdict
- **React Admin Permission Alignment & IA Navigation:** **Complete & Verified** (all 7 D-17 roles + `team_lead` + `field_staff` aligned to `D17_ROLE_PERMISSIONS`; `ui-lab` removed from production nav without deleting Vanilla `v2View_ui-lab`).
- **Finance Domain Fixes:** **Complete & Verified in Service/API & Tests** (`billContract` default aligned to `'advance'`; `receivablesService` preserves `pending_verification` with explicit confirm/reject workflow and reconciliation invariants). *Note: Phase 6 `/api/v1/finance/*` router still operates on in-memory stores pending `055` PG repository wiring.*
- **Command Centre Foundation:** **Foundation Complete (Partial PostgreSQL)** — **NOT production-ready yet**. Baseline `001`–`048` PostgreSQL sources (`dcc_daily_jobs`, `service_jobs`, `bookings`, `route_stops`, `staff`, `staff_attendance_logs`, `v_payments_effective`) provide partial live metrics for 10 widgets, while widgets/sub-metrics requiring unexecuted migrations (`050`–`056`) explicitly return `status: 'unavailable'` (`metrics: null`) instead of synthetic zeroes.

---

## 2. Files Created & Modified

### Created
1. [`services/commandCentreService.js`](file:///d:/cwp%20customer%20data%20app/services/commandCentreService.js) — 12-widget Command Centre aggregator & alert emitter with D-17 role/scope enforcement and PG table/column capability probing.
2. [`routes/v1/commandCentreRouter.js`](file:///d:/cwp%20customer%20data%20app/routes/v1/commandCentreRouter.js) — `GET /api/v1/command-centre/overview` and `GET /api/v1/command-centre/alerts`.
3. [`tests/test_phase10_stage10_1_command_centre.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase10_stage10_1_command_centre.js) — Stage 10.1 contract, D-17 role/scope, and React route alignment suite.
4. [`docs/roadmap/CWP_PHASE_10_STAGE_10_1_IMPLEMENTATION_REPORT.md`](file:///d:/cwp%20customer%20data%20app/docs/roadmap/CWP_PHASE_10_STAGE_10_1_IMPLEMENTATION_REPORT.md)
5. [`docs/roadmap/CWP_PHASE_10_STAGE_10_1_TEST_REPORT.md`](file:///d:/cwp%20customer%20data%20app/docs/roadmap/CWP_PHASE_10_STAGE_10_1_TEST_REPORT.md)
6. [`docs/roadmap/CWP_PHASE_10_STAGE_10_1_API_CONTRACT.md`](file:///d:/cwp%20customer%20data%20app/docs/roadmap/CWP_PHASE_10_STAGE_10_1_API_CONTRACT.md)
7. [`docs/roadmap/CWP_PHASE_10_STAGE_10_1_IMPLEMENTATION_TIMELINE.md`](file:///d:/cwp%20customer%20data%20app/docs/roadmap/CWP_PHASE_10_STAGE_10_1_IMPLEMENTATION_TIMELINE.md)

### Modified
1. [`services/orgScopeService.js`](file:///d:/cwp%20customer%20data%20app/services/orgScopeService.js) — Added `team_lead: 'supervisor'` and `team_leader: 'supervisor'` aliases in `ROLE_ALIASES` (preserving the 7 approved roles & canonical `D17_ROLE_PERMISSIONS`).
2. [`admin-react/src/shell/routeRegistry.js`](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/routeRegistry.js) — Aligned all route `permission` keys to canonical `D17_ROLE_PERMISSIONS`, organized `NAV_GROUPS` into the 7 approved IA areas, restricted `Security & Settings` to `['admin.users.manage', 'org.bu.manage']`, and removed `ui-lab` from production nav.
3. [`admin-react/src/shell/AdminShell.jsx`](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/AdminShell.jsx) — Gated Global Search (`Ctrl+K`) queries on `crm.customers.read` / `crm.leads.read` permissions so unauthorized roles do not fire restricted actions.
4. [`admin-react/src/App.jsx`](file:///d:/cwp%20customer%20data%20app/admin-react/src/App.jsx) — Added `/command-centre` -> `/dashboard` redirect while preserving `hasPermission(route.permission)` route guards.
5. [`admin-react/src/modules/DashboardPage.jsx`](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/DashboardPage.jsx) — Upgraded into the Command Centre presentation shell backed by `/api/v1/command-centre/overview` and `/api/v1/command-centre/alerts` with loading, empty, error, restricted, and not-integrated states (replacing duplicate `getDashboardSummary` + full-table client fan-out).
6. [`public/admin-react/*`](file:///d:/cwp%20customer%20data%20app/public/admin-react/index.html) — Rebuilt production React Admin bundle via `npm run build:admin`.
7. [`routes/v1/router.js`](file:///d:/cwp%20customer%20data%20app/routes/v1/router.js) — Registered `/api/v1/command-centre/*`.
8. [`services/billingIntegrationService.js`](file:///d:/cwp%20customer%20data%20app/services/billingIntegrationService.js) — Changed `billContract` default `billingTrigger` from `'periodic_contract'` to `'advance'` while preserving explicit `'periodic_contract'`; updated `recordAdvanceAndApply` so `pending_verification` payments are never auto-allocated.
9. [`services/receivablesService.js`](file:///d:/cwp%20customer%20data%20app/services/receivablesService.js) — Preserved `pending_verification` on `recordManualPayment` (`unallocatedAmount: 0`, no premature ledger credit), blocked `allocatePayment` & `requestRefund` until confirmed (`409 PAYMENT_NOT_CONFIRMED`), added `verifyManualPayment` (`confirm`/`reject` + idempotency + verification audit events), `listPayments`, `listPendingPayments`, and `getReceivablesSummary` confirmed vs pending separation.
10. [`services/reconciliationService.js`](file:///d:/cwp%20customer%20data%20app/services/reconciliationService.js) — Enforced zero allocation/unallocated invariant on non-confirmed payments and surfaced `pendingVerificationPayments`.
11. [`routes/v1/financeRouter.js`](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js) — Added `GET /api/v1/finance/payments`, `GET /api/v1/finance/payments/pending`, and `POST /api/v1/finance/payments/:id/verify`.
12. [`tests/test_leads_convert_catalog_qa.js`](file:///d:/cwp%20customer%20data%20app/tests/test_leads_convert_catalog_qa.js) — Updated stale `v2-leads.js?v=2.2.3` assertion to match actual intended `v2-leads.js?v=2.2.7`.
13. [`tests/test_phase6_finance.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase6_finance.js) — Updated existing tests for explicit `verifyManualPayment` confirmation and added tests for `advance` vs `periodic_contract` contract billing and `pending_verification` receivables/HTTP workflow.
14. [`tests/test_phase8_react_admin.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase8_react_admin.js) — Aligned permission assertions with canonical `D17_ROLE_PERMISSIONS`, 7 IA groups, and `ui-lab` removal.
15. [`tests/test_phase8_browser_e2e.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase8_browser_e2e.js) — Updated browser E2E for Command Centre shell and added D-17 non-superadmin (`supervisor`) nav/guard check.
16. [`docs/roadmap/CWP_MASTER_ROADMAP_RECONCILIATION.md`](file:///d:/cwp%20customer%20data%20app/docs/roadmap/CWP_MASTER_ROADMAP_RECONCILIATION.md) — Updated with Stage 10.1 progress and remaining PostgreSQL integration dependencies.

---

## 3. Permission Matrix Alignment Results

Every route in `admin-react/src/shell/routeRegistry.js` now maps exclusively to canonical keys in `D17_ROLE_PERMISSIONS`:

| Route | IA Group | Canonical Permission(s) | `superadmin` | `bu_admin` | `city_manager` | `finance_admin` | `supervisor` / `team_lead` | `cleaner` / `field_staff` |
|---|---|---|---|---|---|---|---|---|
| `/dashboard` | Command Centre | `org.read` | Allow | Allow | Allow | Allow | Allow | Deny |
| `/customers` | Customers & Assets | `crm.customers.read` | Allow | Allow | Allow | Allow | Deny | Deny |
| `/leads` | Sales & Catalogue | `crm.leads.read` | Allow | Allow | Allow | Deny | Allow | Deny |
| `/catalogue` | Sales & Catalogue | `ops.bookings.manage` | Allow | Allow | Allow | Deny | Deny | Deny |
| `/pricing` | Sales & Catalogue | `ops.bookings.manage` | Allow | Allow | Allow | Deny | Deny | Deny |
| `/contracts` | Sales & Catalogue | `ops.contracts.read` | Allow | Allow | Allow | Allow | Allow | Deny |
| `/bookings` | Bookings & Operations | `ops.bookings.manage` | Allow | Allow | Allow | Deny | Deny | Deny |
| `/operations` | Bookings & Operations | `ops.work.verify`, `ops.routes.manage` | Allow | Allow | Allow | Deny | Allow | Deny |
| `/staff` | Workforce | `workforce.staff.read`, `staff.manage`, `ops.attendance.manage`, `workforce.attendance.verify`, `workforce.leave.approve` | Allow | Allow | Allow | Deny | Allow | Deny |
| `/finance` | Finance | `finance.ar.view`, `finance.payment.record`, `finance.allocation.reverse`, `finance.refund.approve`, `finance.gst.policy.manage` | Allow | Deny | Deny | Allow | Deny | Deny |
| `/payroll` | Finance | `workforce.payroll.view` | Allow | Allow | Allow | Allow | Deny | Deny |
| `/security` | Security & Settings | `admin.users.manage`, `org.bu.manage` | Allow | Deny | Deny | Deny | Deny | Deny |

---

## 4. Command Centre Widget Data Source Status

- **Partial PostgreSQL-Backed (`001`–`048` live tables; canonical `052`–`056` sub-metrics marked `unavailable`):**
  - `#1 Today's DCC Expected Work` (`public.dcc_daily_jobs`; `053`/`054` `work_occurrences` pending)
  - `#2 Today's Other Service Bookings` (`public.service_jobs`; `053` `work_occurrences` pending)
  - `#3 Unassigned Work Queue` (`public.service_jobs` + `public.bookings` + `public.route_stops`; `053`/`056` `work_assignments` pending)
  - `#4 Overdue & Carry-Forward Work` (`public.service_jobs` overdue; `054` `dcc_carry_forwards` `unavailable`)
  - `#5 Work in Progress & Completed Work` (`public.service_jobs` + `public.dcc_daily_jobs`; `053` pending)
  - `#6 Customer Unavailable / Skipped Exceptions` (`public.dcc_daily_jobs` `car_not_available`; `customer_skipped` `unavailable` pending `054`)
  - `#7 Staff Attendance & Availability` (`public.staff` + `public.staff_attendance_logs`; `056` training/late rules `unavailable`)
  - `#10 Expiring Packages, Contracts & Entitlements` (`public.bookings` expiry; `052` entitlements & `054` contracts `unavailable`)
  - `#11 Unpaid Dues & Payment Verification` (`public.v_payments_effective` + `public.bookings` via `paymentsRepo.getFinanceKpis`; `055` GST `invoices` & ageing `unavailable`)
  - `#12 Alerts Requiring Manager Action` (derived strictly from role-visible PG signals #1–#11)
- **Fully Unavailable (`status: 'unavailable'`, `metrics: null`, zero synthetic data):**
  - `#8 Closures & Schedule Conflicts` (`053` `operational_closures` & `slot_capacity_policies` unexecuted)
  - `#9 Upcoming Solar AMC Visits` (`054` `contracts` & `contract_visits` unexecuted)
- **Non-Global Scope Guard:** When `050_phase2_platform_foundation.sql` columns (`city_id`, `zone_id`, `routes.business_unit_id`, `staff.business_unit_id`) are absent in PostgreSQL, `city_manager`, `supervisor`/`team_lead`, and non-global BU queries fail closed as `unavailable` rather than leaking unscoped global counts.
