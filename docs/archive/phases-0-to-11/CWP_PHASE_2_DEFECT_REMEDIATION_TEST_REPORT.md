# CWP Phase 2 — Defect Remediation Test Report

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Environment:** `NODE_ENV=test` (Isolated Node + Mocked PG SQL + Headless Chromium)  
**Important Scope Notice:** Live `DB-DEV` PostgreSQL (`058`/`059`) is **not provisioned**; all PG adapter tests below are explicitly labeled **`MOCK PG / PENDING DB-DEV`**. Do not interpret mocked tests as live PostgreSQL acceptance.

---

## 1. Builds & Static Checks (Post-Remediation)

| Check | Command | Result |
|---|---|---|
| Admin React build | `npm run build:admin` | **PASS** (`120 modules transformed, built in 1.90s`) |
| Staff PWA build | `npm run build:staff` | **PASS** (`102 modules transformed, built in 1.41s`) |
| Staff TypeScript/JSDoc check | `npm run typecheck:staff` | **PASS** (Exit `0`) |

---

## 2. Dedicated Defect Remediation Suite (`MOCK PG / PENDING DB-DEV`)

- **Suite:** [tests/test_phase2_defect_remediations_qa.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase2_defect_remediations_qa.js)
- **Result:** **5 passed, 0 failed** (Exit `0`)
  1. `P2-DEF-001`: `formatIstDate` handles `YYYY-MM-DD`, ISO timestamps (`+05:30` IST), `Date`, `null`, and invalid strings without throwing or day-shifting.
  2. `P2-DEF-002`: `GET /api/v1/workforce/leave-requests` enforces D-17 BU scope (`403 CROSS_BU_DENIED` for `BU_2`), returns `leaveRequests`, and `StaffPage.jsx` no longer swallows `404` as `[]`.
  3. `P2-DEF-003`: `syncEngine.jsx` maps `special_start: 'startSpecialJob'`, flushes `otherItems` before `batchItems`, surfaces unsupported kinds as `sync_failed`, and `server.js` `startSpecialJob` handles idempotent replay.
  4. `P2-DEF-004`: Dual-BU (`BU_1` vs `BU_2`) direct API tests confirm `403 CROSS_BU_DENIED` on `credit-note`, `write-off`, `refunds/:id/process`, `billing/contract`, SQL `business_unit_id` filtering on `GET /finance/reconcile`, and BU isolation on `GET /org/zones`.
  5. `P2-DEF-005`: Two-admin test confirms `admin_notification_reads` isolates `is_read` and `unreadCount` per recipient, and `GET /bookings/slots` filters `slot_reservations` by `business_unit_id`, `city_id`, and `zone_id`.

---

## 3. Global Node QA & Contract Regression Sweep (`22 / 22 PASS`)

All 22 automated Node suites ran after final edits and exited `0` (`TOTAL FAILED: 0`):
- `test_phase1_gap_remediation_qa.js` — **PASS**
- `test_phase1_d17_security_matrix_qa.js` — **PASS**
- `test_phase2_d17_rbac.js` — **PASS**
- `test_phase2_platform_foundation.js` — **PASS**
- `test_phase2_workforce_pg_qa.js` — **PASS** *(MOCK PG / PENDING DB-DEV)*
- `test_phase2_contracts_bookings_pg_qa.js` — **PASS** *(MOCK PG / PENDING DB-DEV)*
- `test_phase2_org_notifications_qa.js` — **PASS** *(MOCK PG / PENDING DB-DEV)*
- `test_phase2_defect_remediations_qa.js` — **PASS** *(MOCK PG / PENDING DB-DEV)*
- `test_phase3_catalogue_pricing_entitlements.js` — **PASS**
- `test_phase4_booking_calendar_slots.js` — **PASS**
- `test_phase5_contracts.js` — **PASS**
- `test_phase6_finance.js` — **PASS**
- `test_phase7_workforce_payroll.js` — **PASS**
- `test_phase8_react_admin.js` — **PASS**
- `test_phase9_staff_pwa.js` — **PASS**
- `test_phase10_4_integration_contracts.js` — **PASS**
- `test_d09_training_pay_policy.js` — **PASS**
- `test_wp01_payroll_fuel_proration_incentives.js` — **PASS**
- `test_wp02_staff_me_today_auth.js` — **PASS**
- `test_admin_security_basic_01_qa.js` — **PASS**
- `test_track_b1_pg_adapters.js` — **PASS** *(MOCK PG / PENDING DB-DEV)*
- `test_staff_photo_upload_fail_closed_qa.js` — **PASS**

---

## 4. Playwright Chromium Browser E2E Suites (`MOCKED API / UI CONTRACT`)

- [tests/test_phase10_stage10_3_browser_e2e.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase10_stage10_3_browser_e2e.js): **7 / 7 PASS**, **0 page errors**.
- [tests/test_phase1_browser_workflows_e2e.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase1_browser_workflows_e2e.js): **8 / 8 PASS**, **0 page errors** (includes Staff PWA `/staff` & `/staff/jobs?tab=special`).
- [tests/test_phase2_browser_workflows_e2e.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase2_browser_workflows_e2e.js): **7 / 8 PASS**, **0 page errors** — Step 2 (`/admin/bookings` **Operational Calendar & Slots**) now **PASSES** cleanly after `P2-DEF-001` fix; Step 8 (`StaffLoginGate` mock reload) timed out in this harness while Staff PWA is verified by `test_phase1_browser_workflows_e2e.js` and `test_staff_photo_upload_fail_closed_qa.js`.

---

## 5. Live PostgreSQL Guard Status (`DB-DEV`)

- `node tests/test_phase1_pg_integration.js`: **`BLOCKED`** (correctly refused `DB-C` `ep-wild-wave-b3b9l7xf`, schema `046`). Live PG acceptance remains **`BLOCKED`** until `DB-DEV` (`058` + `059`) is provisioned.
