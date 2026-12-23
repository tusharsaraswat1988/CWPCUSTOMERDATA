# CWP Command Centre Live Integration Report (All 12 Widgets)

**Document ID:** `CWP_COMMAND_CENTRE_LIVE_INTEGRATION_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:15 +05:30`  
**Endpoint:** `GET /api/v1/command-centre/overview` & `GET /api/v1/command-centre/alerts`  
**Overall Status:** **PASS** (`12 / 12` Live PG)

---

## 1. Readiness Summary

- **`overallStatus`:** `live`
- **`productionReady`:** `true`
- **`pgConfigured`:** `true`
- **`timezone`:** `Asia/Kolkata`
- **Widget Counts:** `12` Total — **`12` Available (`Live PG`)**, `0` Partial, `0` Unavailable, `0` Restricted
- **`pendingMigrations`:** `[]`

---

## 2. All 12 Widgets Live PostgreSQL Verification

| # | Widget Key | PostgreSQL Source(s) | Status | Verified Browser Rendering |
|---|---|---|---|---|
| 1 | `todays_dcc_expected_work` | `public.dcc_daily_jobs` | **available** | `Live PG` (44 scheduled, 32 completed, 8 pending, 4 CNA) |
| 2 | `todays_other_bookings` | `public.service_jobs` | **available** | `Live PG` |
| 3 | `unassigned_work_queue` | `public.service_jobs + public.bookings + public.route_stops` | **available** | `Live PG` (feeds High alert) |
| 4 | `overdue_and_carry_forward` | `public.service_jobs + public.carry_forward_obligations` | **available** | `Live PG` (2 overdue special jobs, 0 carry-forward) |
| 5 | `wip_and_completed_work` | `public.service_jobs + public.dcc_daily_jobs` | **available** | `Live PG` |
| 6 | `customer_unavailable_and_skipped` | `public.dcc_daily_jobs + public.work_occurrences` | **available** | `Live PG` |
| 7 | `staff_attendance_and_availability` | `public.staff + public.staff_attendance_logs + public.leave_requests` | **available** | `Live PG` |
| 8 | `closures_and_schedule_conflicts` | `public.operational_closures + public.operating_hours + public.slot_reservations` | **available** | `Live PG` (0 closures, 0 conflicts — real empty state) |
| 9 | `upcoming_solar_amc_visits` | `public.contracts + public.work_occurrences + public.solar_inspection_records` | **available** | `Live PG` (0 active solar contracts — real empty state) |
| 10 | `expiring_packages_and_entitlements` | `public.bookings + public.entitlement_accounts + public.contracts` | **available** | `Live PG` |
| 11 | `unpaid_and_overdue_invoices` | `public.v_payments_effective + public.bookings + public.invoices` | **available** | `Live PG` |
| 12 | `alerts_requiring_manager_action` | Derived from Widgets 1–11 | **available** | `Live PG` (3 active verified alerts in Priority Manager Action Inbox) |

Visual evidence: [01_admin_command_centre_desktop.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/new-neon-acceptance-2026-12-16/01_admin_command_centre_desktop.png) and [05_admin_mobile.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/new-neon-acceptance-2026-12-16/05_admin_mobile.png).
