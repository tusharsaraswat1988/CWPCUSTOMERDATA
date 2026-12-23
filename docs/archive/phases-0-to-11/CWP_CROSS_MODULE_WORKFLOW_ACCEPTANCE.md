# CWP Phase 2 — Cross-Module Workflow Acceptance Report

**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Baseline:** `main` @ `f0fad2b`  
**Important Scope Notice:** Live `DB-DEV` PostgreSQL (`058`/`059`) is **not provisioned** (`tests/test_phase1_pg_integration.js` exited `BLOCKED` against `DB-C`). Therefore, PG-backed workflows are verified only at code + mocked-PG level (`FIXED` / `OPEN`), **not** `VERIFIED` end-to-end against real PostgreSQL.

---

## Workflow Acceptance Matrix (Areas A–G)

| Area | Workflow | Code & Contract Status | Test Evidence | Acceptance Verdict |
|---|---|---|---|---|
| **A. Customer & Booking** | Customer CRUD, vehicle/solar assets, quote, booking creation, optional DCC staff, cancellation/reschedule | `FIXED` (Backend + `BookingsPage` create/cancel) | `test_phase1_gap_remediation_qa.js` (PASS), `test_phase1_browser_workflows_e2e.js` W2 (PASS, Mocked) | **BLOCKED (`DB-DEV`)** |
| **A. Customer & Booking** | **15-Min Slot Availability, Operating Hours & Closures** (`BookingsPage.jsx` Slots tab + `/api/v1/bookings/slots`) | **`OPEN` (`P2-DEF-001`, `P2-DEF-005`)** | `test_phase2_browser_workflows_e2e.js` Step 2 **FAIL** (`y.getTime is not a function` crash at `BookingsPage.jsx:1176`); `test_phase2_contracts_bookings_pg_qa.js` (PASS, Mocked PG) | **OPEN (Defect)** |
| **B. Operations & Staff** | DCC route planning, unassigned DCC queue (`RoutesPage.jsx`), job verification, manual override (`OperationsPage.jsx`), dynamic SEE checklist (`JobsPage.jsx`) | `FIXED` | `test_phase2_browser_workflows_e2e.js` Step 1 (PASS, Mocked), `test_phase1_browser_workflows_e2e.js` W8 (PASS, Mocked) | **BLOCKED (`DB-DEV`)** |
| **B. Operations & Staff** | **Offline `startSpecialJob` Sync** (`JobsPage.jsx:437` + `syncEngine.jsx:98-104`) | **`OPEN` (`P2-DEF-003`)** | Code inspection: `actionMap` in `syncEngine.jsx` omits `special_start` | **OPEN (Defect)** |
| **B. Operations & Staff** | **Staff Leave Request -> Admin Leave Approval** (`AttendancePage.jsx:132` -> `StaffPage.jsx:251`) | **`OPEN` (`P2-DEF-002`)** | `test_phase10_stage10_3_browser_e2e.js` logged `HTTP 404 /api/v1/workforce/leave-requests`; `workforceRouter.js` lacks `GET /leave-requests` | **OPEN (Defect)** |
| **C. Catalogue & Entitlements** | Versioned service/package/addon publish, server-side quote pricing, `052` `purchase_snapshots` + `entitlement_accounts` + append-only `entitlement_ledger` | `FIXED` (Backend `052` bridge); `OPEN` (`GAP-013/014/015` legacy UI dual-write) | `test_phase3_catalogue_pricing_entitlements.js` (PASS), `test_phase1_gap_remediation_qa.js` `P1-07` (PASS, Mocked PG) | **BLOCKED (`DB-DEV`)** |
| **D. Contracts & Solar** | Contract lifecycle (`activate`, `suspend`, `resume`, `cancel`, `terminate`, `renew`, `inspections`, `reconcile`) | `FIXED` (Backend `contractsPgRepo.js`); Partial UI (`ContractsPage.jsx` lacks Create/Activate/Reconcile UI) | `test_phase2_contracts_bookings_pg_qa.js` (6/6 PASS, Mocked PG), `test_phase5_contracts.js` (11/11 PASS) | **BLOCKED (`DB-DEV`)** |
| **E. Finance** | Invoices, payment recording/verification, allocation, credit notes, write-offs, refunds, GST policy fail-closed (`D-12`/`D-13`) | **`OPEN` (`P2-DEF-004`)** | `test_phase6_finance.js` (9/9 PASS), `test_phase2_browser_workflows_e2e.js` Step 4 (PASS, Mocked); Code audit found missing BU scope on 5 mutations + `/reconcile` | **OPEN (Security Defect)** |
| **F. Payroll & Workforce** | Compensation config (`D-09`), payroll run Draft -> Calculate -> Submit -> Approve -> Finalize -> Settle, payslip drawer, `D-18` zero-salary | `FIXED` (`D-10` fuel/proration intentionally fail-closed) | `test_phase2_workforce_pg_qa.js` (4/4 PASS, Mocked PG), `test_wp01_payroll_fuel_proration_incentives.js` (PASS), `test_phase2_browser_workflows_e2e.js` Step 5 (PASS, Mocked) | **BLOCKED (`DB-DEV` & `D-10`)** |
| **G. Organization & Notifications** | BU/City/Zone/Team CRUD, soft-deactivation, notification generation, dedupe, read/unread, role/BU filtering | **`OPEN` (`P2-DEF-004`, `P2-DEF-005`)** | `test_phase2_org_notifications_qa.js` (7/7 PASS, Mocked PG); Code audit found shared `is_read` boolean in `059`/`notificationsRepo.js` and unfiltered `GET /org/zones` | **OPEN (Defect)** |

---

## Executed Test Suites Summary (`2026-12-17`)

1. **21 / 21 Node QA & Contract Suites (`NODE_ENV=test`):** All exited `0` (Phase 1, Phase 2 Wave 1 Mock PG, D-17 RBAC, Phases 3–10.4, D-09, WP-01, WP-02, Security Basic-01, Track B1 Mock PG, Staff Photo Fail-Closed).
2. **`npm run typecheck:staff`:** Exit `0`.
3. **`node tests/test_phase1_pg_integration.js`:** **BLOCKED** (correctly refused `DB-C` `ep-wild-wave-b3b9l7xf` schema `046`).
4. **`tests/test_phase10_stage10_3_browser_e2e.js` (Mocked API):** **7/7 PASS**, 0 page errors.
5. **`tests/test_phase1_browser_workflows_e2e.js` (Stateful Mock API):** **8/8 PASS**, 0 page errors.
6. **`tests/test_phase2_browser_workflows_e2e.js` (Mocked API / UI Contract):** **5/8 PASS, 3 FAIL** (Step 2 exposed real `BookingsPage.jsx:1176` crash; Steps 3 & 8 timed out on mock/tab alignment).
