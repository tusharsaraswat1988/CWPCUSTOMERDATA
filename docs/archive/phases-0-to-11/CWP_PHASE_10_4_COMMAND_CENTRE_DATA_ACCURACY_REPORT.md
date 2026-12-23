# CWP Phase 10.4 Command Centre Data Accuracy Report

**Document ID:** `CWP_PHASE_10_4_COMMAND_CENTRE_DATA_ACCURACY_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**API Endpoints:** `GET /api/v1/command-centre/overview`, `GET /api/v1/command-centre/alerts`  
**Frontend:** `admin-react/src/modules/DashboardPage.jsx` + `admin-react/src/lib/drillDown.js`

---

## 1. Honesty & Anti-Fabrication Verification

Verified via `tests/test_phase10_stage10_1_command_centre.js` (6/6 PASS) and `tests/test_phase10_4_integration_contracts.js` (#4 PASS):
- When PostgreSQL is unconfigured (`db.isConfigured() === false`), **all 12 widgets return `status: 'unavailable'` and `metrics: null`**—never synthetic zeroes.
- When `050_phase2_platform_foundation.sql` columns (`city_id`, `zone_id`, `business_unit_id`) are absent, non-global roles (`city_manager`, `supervisor`) fail closed as `unavailable` rather than leaking unscoped global counts.

---

## 2. 12-Widget Accuracy Matrix

| # | Widget Key | PG Baseline Source (`001`–`048`) | Unavailable Sub-Metrics (`052`–`056`) | Permission | Drilldown Destination |
|---|---|---|---|---|---|
| 1 | `todays_dcc_expected_work` | `dcc_daily_jobs` (**Partial PG**) | `053`/`054` `work_occurrences` | `org.read` | `/operations?tab=dcc&date=...` |
| 2 | `todays_other_bookings` | `service_jobs` (**Partial PG**) | `053` `work_occurrences` | `org.read` | `/operations?tab=jobs&date=...` |
| 3 | `unassigned_work_queue` | `service_jobs`, `bookings`, `route_stops` (**Partial PG**) | `053`/`056` `work_assignments` | `org.read` | `/bookings?tab=unassigned&assigned=unassigned` |
| 4 | `overdue_and_carry_forward` | `service_jobs` overdue (**Partial PG**) | `054` `dcc_carry_forwards` | `org.read` | `/operations?tab=exceptions&status=overdue` |
| 5 | `wip_and_completed_work` | `service_jobs`, `dcc_daily_jobs` (**Partial PG**) | `053` | `org.read` | `/operations?tab=jobs&status=completed` |
| 6 | `customer_unavailable_and_skipped` | `dcc_daily_jobs` `car_not_available` (**Partial PG**) | `054` `customer_skipped` | `org.read` | `/operations?tab=dcc&status=car_not_available` |
| 7 | `staff_attendance_and_availability` | `staff`, `staff_attendance_logs` (**Partial PG**) | `056` training/late rules | `org.read` | `/staff?date=...` |
| 8 | `closures_and_schedule_conflicts` | None (**Fully `unavailable`**) | `053` `operational_closures` & `slot_capacity_policies` | `org.read` | `/bookings?tab=calendar` |
| 9 | `solar_amc_scheduled_visits` | None (**Fully `unavailable`**) | `054` `contracts` & `contract_visits` | `ops.contracts.read` | `/contracts?tab=contracts&category=solar_amc` |
| 10 | `expiring_packages_and_entitlements` | `bookings` expiry (**Partial PG**) | `052` entitlements & `054` contracts | `ops.contracts.read` | `/contracts?tab=watchlist` |
| 11 | `unpaid_and_overdue_invoices` | `v_payments_effective`, `bookings` (**Partial PG**) | `055` GST `invoices` & ageing | `finance.ar.view` / `finance.payment.record` | `/finance` (or `/bookings?paymentStatus=unpaid`) |
| 12 | `alerts_requiring_manager_action` | Derived from role-visible signals #1–#11 (**Partial PG**) | `052`–`056` alerts | `org.read` | `/operations?tab=exceptions` |
