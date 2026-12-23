# CWP Phase 2 — Full System Integration Audit

**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Repository:** `d:\cwp customer data app`  
**Branch & HEAD:** `main` @ `f0fad2b3970372972d550b0b6c24307a11781557` (`f0fad2b` — *Phase 2 Wave 1 & Wave 2: PG adapters, Org/Notifications CRUD, Routes/Calendar/Contracts/Finance/Staff UI*)  
**Audit Posture:** Read-only verification + non-destructive test execution. Zero Git commits/pushes, zero DB-A/DB-B/DB-C mutations, zero Railway/Sheets changes.

---

## 1. Executive Verdict

**Overall Platform Status:** **`BLOCKED` on Live PostgreSQL (`DB-DEV` not provisioned) / `OPEN` Defects Discovered in Integration Audit**

While Phase 2 Wave 1 & Wave 2 (`f0fad2b`) delivered substantial PostgreSQL adapters (`workforcePgRepo.js`, `contractsPgRepo.js`, `bookingCalendarPgRepo.js`, `orgAccessRepo.js`, `notificationsRepo.js`) and React Admin / Staff PWA UI modules (`RoutesPage.jsx`, `BookingsPage.jsx`, `ContractsPage.jsx`, `FinancePage.jsx`, `PayrollPage.jsx`, `SecuritySettingsPage.jsx`, `StaffPage.jsx`, `AdminShell.jsx`, `JobsPage.jsx`, `AttendancePage.jsx`), our source-code and browser integration audit **disproves the claim that all Phase 2 workflows are ready for production**:

1. **All 21 existing Node QA/contract suites pass** (`NODE_ENV=test`), and `npm run typecheck:staff` passes, **but all Phase 2 PG suites run against mocked SQL** because `.env` points to `DB-C` (`ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech`, schema `046`), and `tests/test_phase1_pg_integration.js` exits `BLOCKED` (code `2` / `1` in PowerShell).
2. **Five genuine cross-module integration & security defects** were discovered in `f0fad2b` during code and Playwright verification:
   - **`P2-DEF-001` (P1 — Runtime Crash):** Clicking **Operational Calendar & Slots** in `BookingsPage.jsx` immediately crashes the entire Bookings module with `TypeError: date.getTime is not a function` (`admin-react/src/modules/BookingsPage.jsx:1176` calls `formatIstDate(slotDate)` with a string, while `admin-react/src/lib/apiClient.js:183` assumes `date` is a `Date`).
   - **`P2-DEF-002` (P1 — Missing Backend Endpoint):** `StaffPage.jsx:251` calls `GET /api/v1/workforce/leave-requests`, which **does not exist** in `routes/v1/workforceRouter.js` (only `POST /leave-requests` and `POST /leave-requests/:id/review` exist). `StaffPage.jsx:253-254` silently swallows the `404`, so staff leave requests submitted from Staff PWA (`AttendancePage.jsx:132`) never appear in Admin Leave Approvals.
   - **`P2-DEF-003` (P1 — Offline Queue Drop):** `staff-react/src/modules/JobsPage.jsx:437` queues `kind: 'special_start'` via `executeOrQueue`, but `staff-react/src/lib/syncEngine.jsx:98-104` `actionMap` only handles `attendance_checkin`, `attendance_checkout`, and `special_fail`. Offline `special_start` items are silently skipped forever (`if (!action) continue;`), and `server.js:10815` `startSpecialJob` lacks `clientMutationId` idempotency.
   - **`P2-DEF-004` (P1 — Cross-BU IDOR & Global Aggregation in Finance/Org):**
     - `routes/v1/financeRouter.js` `POST /invoices/:id/credit-note` (`L331`), `POST /invoices/:id/write-off` (`L352`), `POST /billing/contract` (`L800`), `POST /refunds/:id/approve` (`L758`), and `POST /refunds/:id/process` (`L780`) do **not** verify `assertBusinessUnitAccess` against the target record's `business_unit_id`.
     - `GET /api/v1/finance/reconcile` (`financeRouter.js:820-835`) checks `assertBusinessUnitAccess(scope, businessUnitId)` but omits `WHERE business_unit_id = $1` from all four SQL queries, returning global cross-BU totals.
     - `GET /api/v1/org/zones` (`orgRouter.js:111` + `orgAccessRepo.js:39-52`) returns zones from all BUs to `business_unit_admin` / `finance_admin` when `cityId` is omitted.
   - **`P2-DEF-005` (P2 — Shared Notification Read State & Slot Scope Leak):**
     - `migrations/059_admin_notifications.sql:25` & `db/repositories/notificationsRepo.js:188,286,332` store `is_read` as a single boolean on the shared notification row; one admin marking a notification read marks it read for all other admins/roles.
     - `routes/v1/bookingsRouter.js:77` `GET /slots` queries `public.slot_reservations` without filtering by `business_unit_id`, `city_id`, or `zone_id`, and `bookingCalendarPgRepo.js:77-85` `getOperatingHours` lacks `ORDER BY created_at DESC` while `POST /calendar/config` inserts duplicate rows.

---

## 2. Baseline Verification (`f0fad2b`)

- **Git HEAD:** `f0fad2b3970372972d550b0b6c24307a11781557` on `main` (clean working tree prior to audit).
- **Migrations Present:** `001_brd_schema.sql` through `059_admin_notifications.sql` (96 tables across `public` and `meta` schemas). Migration `059` is authored only and **not** executed on DB-A, DB-B, or DB-C.
- **Automated Test Execution Observed:**
  - `21 / 21` Node QA & contract suites (`NODE_ENV=test`): **PASS** (note: Wave 1 PG suites `test_phase2_workforce_pg_qa.js`, `test_phase2_contracts_bookings_pg_qa.js`, `test_phase2_org_notifications_qa.js`, `test_track_b1_pg_adapters.js` use mocked PG SQL).
  - `npm run typecheck:staff`: **PASS** (Exit `0`).
  - `node tests/test_phase1_pg_integration.js`: **`BLOCKED`** (correctly refused `DB-C` `ep-wild-wave-b3b9l7xf` schema `046`).
  - `tests/test_phase10_stage10_3_browser_e2e.js` (Mocked API): **7/7 PASS**, 0 page errors (console logged 404s for `/api/v1/notifications` and `/api/v1/workforce/leave-requests`).
  - `tests/test_phase1_browser_workflows_e2e.js` (Stateful Mock API): **8/8 PASS**, 0 page errors.
  - `tests/test_phase2_browser_workflows_e2e.js` (New Mocked API / UI Contract suite): **5/8 PASS, 3 FAIL** — exposed `P2-DEF-001` (`BookingsPage.jsx:1176` crash).

---

## 3. Database & Migration 059 Audit Summary

- **Migrations 001–058:** All referenced tables (`business_units` in `042`, `cities`/`zones` in `050`, `service_versions`/`package_versions`/`addon_versions`/`purchase_snapshots`/`entitlement_accounts`/`entitlement_ledger` in `052`, `operating_hours`/`operational_closures`/`slot_reservations`/`work_occurrences`/`carry_forward_obligations` in `053`, `contracts`/`contract_events`/`contract_amendments`/`contract_staff_assignments`/`solar_inspection_records` in `054`, `invoices`/`financial_ledger_entries`/`gst_tax_policies`/`refund_requests`/`write_off_records` in `055`, `designations`/`leave_requests`/`payroll_runs`/`payroll_items`/`salary_settlements` in `056`, `audit_logs` widened in `058`) exist with matching column names.
- **Migration `059_admin_notifications.sql`:**
  - **Idempotency:** **`VERIFIED`** (`CREATE TABLE IF NOT EXISTS`, `CREATE UNIQUE INDEX IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`).
  - **Index Correctness:** **`VERIFIED`** (`uq_admin_notifications_dedupe_key` partial unique index `WHERE dedupe_key IS NOT NULL`, GIN index on `target_roles`, composite `(business_unit_id, city_id, created_at DESC)`).
  - **Deduplication:** **`VERIFIED`** (`ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`).
  - **Referential Integrity:** **`VERIFIED`** (`ON DELETE RESTRICT` to `business_units`, `cities`, `zones`).
  - **Recipient Isolation:** **`OPEN` (`P2-DEF-005`)** — `is_read` is a shared row boolean rather than per-recipient read state.

---

## 4. Security Audit Summary (D-17 & D-18)

- **D-17 `ACTION_POLICY` (`services/securityPolicyService.js`):** 100% of `POST /api` actions are mapped (verified by `test_phase10_4_integration_contracts.js`). Public `getStaffList` uses `sanitizeStaffForPublic(s)` (`server.js:4532`).
- **D-18 Zero-Salary & Staff PWA Offline Queue:**
  - `workforcePgRepo.js` `/me/*` queries exclude salary, PIN hashes, and KYC documents (`VERIFIED`).
  - `staff-react/src/lib/offlineStore.js:58-105` (`scrubRosterForOffline`) scrubs sensitive fields before writing to IndexedDB (`VERIFIED`).
- **D-10, D-12, D-13, D-15 Fail-Closed Governance:**
  - `D-10` (fuel/proration/incentives): remains unintegrated/fail-closed in `PayrollPage.jsx:213`.
  - `D-12` / `D-13` (GST taxable invoices & non-superadmin refund approval): fail-closed in `financeRouter.js:760-763` (`refundThresholdConfigured: false, maxRefundThreshold: 0`).
  - `D-15` (live GPS heartbeat tracking): remains `BLOCKED` pending owner approval.
- **Security Gaps Found (`OPEN`):** Cross-BU IDOR on 5 `financeRouter.js` mutations + global `GET /finance/reconcile` (`P2-DEF-004`), and global `GET /org/zones` for BU-scoped roles (`P2-DEF-004`).

---

## 5. Remediation Proposals (Smallest Safe Fixes)

1. **`P2-DEF-001` (`BookingsPage.jsx:1176` / `apiClient.js:183`):** Guard `formatIstDate(date)` in `apiClient.js` for string inputs (`if (typeof date === 'string') return extractIstDate(date);`) and/or pass `slotDate` directly in `BookingsPage.jsx:1176`.
2. **`P2-DEF-002` (`workforceRouter.js` + `workforcePgRepo.js`):** Add `listLeaveRequests({ businessUnitId, cityId, status, staffId, scope })` in `workforcePgRepo.js` and `GET /leave-requests` in `workforceRouter.js` (D-17 scoped: `cleaner` sees own requests; `supervisor`/`city_manager`/`business_unit_admin`/`superadmin` see scoped requests).
3. **`P2-DEF-003` (`syncEngine.jsx:98-104` + `server.js:10777`):** Add `special_start: 'startSpecialJob'` to `actionMap` in `syncEngine.jsx`, and add `clientMutationId` idempotency check in `server.js` `startSpecialJob`.
4. **`P2-DEF-004` (`financeRouter.js` + `orgRouter.js`):** Add `assertBusinessUnitAccess` on target invoice/contract/refund in `financeRouter.js`, filter `GET /reconcile` by `businessUnitId` when provided (and enforce BU scope for non-superadmins), and join `cities` in `orgAccessRepo.listZones` to filter by `business_unit_id`.
5. **`P2-DEF-005` (`bookingsRouter.js:77`, `bookingCalendarPgRepo.js:77`, `notificationsRepo.js`):** Filter `slot_reservations` by `business_unit_id`/`city_id`/`zone_id` in `GET /slots`, order `getOperatingHours` by `created_at DESC` (or deactivate prior active rows), and compute per-actor unread state from `read_by` JSONB (or a `admin_notification_reads` table) for `notificationsRepo.js`.
