# CWP Phase 2 — Parallel Implementation Execution Plan

**Plan Date (`Asia/Kolkata`):** `2026-12-17`  
**Repository Baseline:** `main` @ `7edfd84`  
**Phase 1 Status:** **`BLOCKED`** *(Code fixes `P1-02`–`P1-09` are `FIXED` and unit/security/mock-E2E tested; live `DB-DEV` `058` PostgreSQL acceptance via `tests/test_phase1_pg_integration.js` remains `BLOCKED` pending owner provisioning of an isolated `DB-DEV` Neon branch cloned from `DB-B`)*

---

## 1. Execution Rules & Environment Boundaries

1. **Preserve Phase 1:** Do not revert, rewrite, or duplicate Phase 1 fixes (`P1-02`–`P1-09`), `lib/testDbGuard.js`, or `tests/test_phase1_*`.
2. **Phase 1 Gate Remains Open:** Do **not** declare Phase 1 closed until `node tests/test_phase1_pg_integration.js` passes against a freshly provisioned **`DB-DEV`** (`058`) branch.
3. **Strict Environment Isolation:**
   - Never run tests or migrations against **DB-A** (`ep-gentle-flower-aoym4u09`), **DB-B** (`ep-round-glitter-bias6ik4`), or **DB-C** (`ep-wild-wave-b3b9l7xf`).
   - Never modify production **DB-B**, Railway configuration, or live Google Sheets.
4. **Honest Test Labeling:** Any Phase 2 test exercising PostgreSQL repositories against mock SQL runners must be labeled **`MOCK PG / PENDING DB-DEV`** until executed against live `DB-DEV`.

---

## 2. Codebase Reconciliation (Avoiding Duplicate Work)

Before starting Phase 2, each target gap is reconciled against `main` (`7edfd84`):

| Gap ID | Already Completed in Phase 1 (`7edfd84`) | Actual Remaining Scope for Phase 2 |
|---|---|---|
| `GAP-001` | Server-side D-17 enforcement added across `POST /api` (`ACTION_POLICY`), `financeRouter`, `payrollRouter`, `server.js` inline checks; 7-role backend matrix verified. | **UI permission gating (`GAP-037`)** in `CataloguePage.jsx`, `PricingPackagesPage.jsx`, `LeadsPage.jsx`, plus D-17 scope filtering in `workforceRouter.js`, `bookingsRouter.js`, `contractsRouter.js`, and `orgRouter.js`. |
| `GAP-004` / `GAP-019` | `workforcePayrollPgRepo.js` PG persistence, D-09 fields, BU UUID dropdown, D-17 split, and `PayrollPage.jsx` New Run + Draft→Finalize lifecycle complete. | **Settle action button & Payslip/Run Line-Items detail drawer** in `PayrollPage.jsx` (`POST /runs/:id/settle`, `GET /runs/:id`), plus `D-10` fuel/proration/incentive integration hooks *(blocked on `D-10` owner rates)*. |
| `GAP-005` / `GAP-025` | `financeGstPgRepo.js` & `financeRouter.js` 6 missing `usePg` mutations + permission fixes complete. | **Finance UI workflows** in `FinancePage.jsx` `billing` tab: issue GST/contract invoice (`POST /contracts/:id/bill`), credit note, write-off, refund request/approve/process, and superadmin GST policy form *(taxable issuance stays fail-closed until `D-12`/`D-13`)*. |
| `GAP-031` | `workforcePayrollPgRepo.js` handles Payroll (`056`); `Admin` `StaffPage.jsx` attendance read fixed (`GAP-011`). | **`routes/v1/workforceRouter.js` (`0/23` endpoints use PG)**: migrate `/me/today`, `/me/assignments`, `/me/attendance/{checkin,checkout}`, `/staff`, `/attendance`, `/attendance/{override,verify}`, `/shifts`, `/training-sessions`, `/leave-requests`, `/assignments`, `/substitutions`, `/unassigned-alerts`, `/workload` from in-memory `workforceMasterService`/`attendanceShiftService` to PG (`045`/`056`). |
| `GAP-016` | Backend `routeService.js` & `routesRepo.js` already exist; `OperationsPage` & `StaffPage` have partial read-only views. | **Dedicated Route Planning & DCC Sequencing screen** (restoring `v2-sequence.js` capabilities in React: route CRUD, staff assignment, drag/reorder stops, unassigned DCC car placement, nav item in `routeRegistry.js`). |
| `GAP-017` | `bookingsRouter.js` already has `usePg` on `GET /`, `GET /slots`, `POST /calendar/config`, `POST /calendar/closures`. | **Wire `bookingsRouter.js` `POST /` & job endpoints to PG** (`053` `booking_slots` / `operational_closures`) + replace static `BookingsPage.jsx` `15-Min Slots & Closures` tab with interactive slot availability, capacity, and closure management UI. |
| `GAP-018` | `contractsRouter.js` has `usePg` on `7/15` routes (`GET /my`, `GET /`, `GET /:id`, `POST /`, `POST /:id/renew`, `POST /:id/dcc/carry-forward`, `GET /carry-forwards`). | **Wire remaining `8/15` `contractsRouter.js` routes to PG** (`contractsPgRepo.js` for suspend/resume/terminate/solar-schedule/inspect/events) + upgrade `ContractsPage.jsx` from legacy `bookings` read + static `not_integrated` text to full `/api/v1/contracts/*` lifecycle UI. |
| `GAP-020` | `StaffPage.jsx` reads `d?.logs` (`GAP-011`) and `server.js` aliases `records`. | **Attendance & Leave end-to-end persistence**: unify `045` (`staff_attendance_logs`) and `056` (`leave_requests`), wire `StaffPage.jsx` Leave Requests & Attendance Verify/Override actions to PG `workforceRouter.js`, and add Geofence config UI. |
| `GAP-023` | `adminPushService.js` & `043_admin_push_subscriptions.sql` exist; SSE broadcast exists in `server.js`. | **Persistent Admin Notification Centre**: new migration (`059_admin_notifications.sql`), backend event emitter + read/unread API, `AdminShell.jsx` notification bell/drawer, role/BU filtering, and duplicate suppression. |
| `GAP-024` | `orgRouter.js` has 3 read-only `GET` endpoints (`/business-units`, `/cities`, `/zones`); `050` tables exist. | **Organization Scope CRUD**: add `POST`/`PATCH` BU, City, Zone, Team routes in `orgRouter.js` (with `org.*.manage` D-17 guards & referential-integrity soft-deactivation) + Org Management tab in `SecuritySettingsPage.jsx`. |
| `GAP-029` | Fail-closed photos, compression, `Retake Photo`, soft GPS, offline `failServiceJob`, `checkJs` already complete (`a2c6b50`). | **Remaining Staff PWA gaps**: queue `startSpecialJob` offline via `executeOrQueue` (`JobsPage.jsx:436`), render dynamic SEE service checklists, add Staff Leave Request form, and prep Android/iOS physical UAT checklist. |

---

## 3. Dependency-Aware Execution Order & Parallel Workstreams

```
[WS-0: External Owner Gate] ── Provision DB-DEV (058) ──> Unblocks live PG integration & Phase 1 closure
                                                          (Does NOT block WS-2A..2E code implementation)

Parallel Wave 1 (Backend Foundation — Zero Cross-File Conflicts):
  ├── WS-2A: Workforce & Attendance PG (GAP-031, GAP-020 backend, GAP-001 workforce)
  ├── WS-2B: Contracts & Booking Slots PG (GAP-018 backend, GAP-017 backend)
  └── WS-2C: Org CRUD & Notifications Backend + Migration 059 (GAP-024, GAP-023 backend)

Parallel Wave 2 (Frontend Modules & Operational UI — Depends on Wave 1 API Contracts):
  ├── WS-2D: Operations, Route Planning & Bookings Calendar UI (GAP-016, GAP-017 UI, GAP-021)
  ├── WS-2E: Finance, Payroll & Contracts UI + D-17 Gating (GAP-001/037 UI, GAP-005/025, GAP-018 UI, GAP-019)
  └── WS-2F: Staff Attendance/Leave UI, Notifications Bell, Org CRUD UI & Staff PWA (GAP-020 UI, GAP-023 UI, GAP-024 UI, GAP-029)
```

---

## 4. Detailed Workstream Specifications

### Workstream `WS-2A` — Workforce & Attendance PostgreSQL Persistence (`GAP-031`, `GAP-020`, `GAP-001`)
- **Backend Files:** `routes/v1/workforceRouter.js`, `db/repositories/workforcePayrollPgRepo.js`, `db/repositories/staffAttendanceRepo.js`, `db/repositories/staffRepo.js`, `services/orgScopeService.js`.
- **Database Objects:** `public.staff`, `public.staff_attendance_logs` (`045`), `public.staff_shifts`, `public.leave_requests`, `public.training_sessions`, `public.staff_assignments` (`056`).
- **Exact Scope:**
  1. Add `usePg` adapter layer in `workforceRouter.js` covering all 23 routes (`/me/*`, `/staff`, `/attendance`, `/attendance/{verify,override}`, `/shifts`, `/training-sessions`, `/leave-requests`, `/assignments`, `/substitutions`, `/unassigned-alerts`, `/workload`).
  2. Enforce D-17 permissions & BU/City/Route containment on every route; ensure `/me/*` strictly omits salary/compensation fields (`D-18`).
  3. Unify `staff_attendance_logs` (`045`) and `leave_requests` (`056`) read/write queries so Staff PWA check-in/out and Admin attendance verification read the exact same PG rows.
- **Tests:** `tests/test_phase7_workforce_payroll.js`, new `tests/test_phase2_workforce_pg_qa.js` (`MOCK PG / PENDING DB-DEV`), and D-18 zero-salary assertion.

### Workstream `WS-2B` — Contracts & Booking Calendar PG Wiring (`GAP-018`, `GAP-017`, `GAP-001`)
- **Backend Files:** `routes/v1/contractsRouter.js`, `db/repositories/contractsPgRepo.js`, `routes/v1/bookingsRouter.js`, `db/repositories/bookingCalendarPgRepo.js`.
- **Database Objects:** `public.contracts`, `public.contract_events`, `public.solar_amc_schedules` *(or `054` exact table names)*, `public.operational_calendar_configs`, `public.operational_closures`, `public.booking_slots` (`053`).
- **Exact Scope:**
  1. Wire remaining `8/15` `contractsRouter.js` endpoints (suspend, resume, terminate, solar AMC schedule/inspect, events history) to `contractsPgRepo.js` with `FOR UPDATE` locks and append-only `contract_events`.
  2. Wire `bookingsRouter.js` `POST /` and job slot reservation endpoints to `bookingCalendarPgRepo.js` (`053`), enforcing 15-minute slot step, dynamic operating hours, and closure date blocks (`Asia/Kolkata`).
  3. Enforce `orgScopeService.assertBusinessUnitAccess` / `assertCityAccess` on all contract and booking slot mutations.
- **Tests:** `tests/test_phase4_booking_calendar_slots.js`, `tests/test_phase5_contracts.js`, plus PG adapter unit tests (`PENDING DB-DEV`).

### Workstream `WS-2C` — Organization Scope CRUD & Persistent Notifications (`GAP-024`, `GAP-023`)
- **Backend Files:** `routes/v1/orgRouter.js`, `db/repositories/orgAccessRepo.js`, new `db/repositories/notificationsRepo.js`, new `routes/v1/notificationsRouter.js`, `routes/v1/router.js`, `server.js` (event emission).
- **Database Objects:** `public.business_units`, `public.cities`, `public.zones`, `public.routes` (`050`), plus new migration `migrations/059_admin_notifications.sql` (`admin_notifications`, `notification_reads` or per-recipient rows, `dedupe_key` index). *(Schema migration runs on `DB-DEV` only once provisioned.)*
- **Exact Scope:**
  1. `orgRouter.js`: Add `POST`/`PATCH` for Business Units (`org.bu.manage`), Cities (`org.city.manage`), Zones (`org.zone.manage`), and Team/Supervisor mapping. Block hard deletion when referenced by customers/staff/bookings (soft-deactivate `is_active = FALSE` only).
  2. `notificationsRouter.js`: `GET /api/v1/notifications` (role + BU/City scoped, unread count), `POST /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`. Emit notifications on new booking, unassigned job alert, job exception/unavailable, missed attendance, payment pending verification, and security alert with `dedupe_key` suppression.
- **Tests:** `tests/test_phase2_org_and_notifications_qa.js` (D-17 role/BU filtering + soft-deactivation + dedupe assertions).

### Workstream `WS-2D` — Route Planning, Operational Calendar & DCC Assignment UI (`GAP-016`, `GAP-017`, `GAP-021`)
- **Frontend Files:** New `admin-react/src/modules/RoutesPage.jsx`, `admin-react/src/shell/routeRegistry.js`, `admin-react/src/modules/BookingsPage.jsx`, `admin-react/src/modules/OperationsPage.jsx`, `server.js` (optional DCC staff assignment rule in `createBooking`).
- **Exact Scope:**
  1. Create `RoutesPage.jsx` (`/admin/routes`, permission `['ops.routes.manage', 'ops.work.verify']`) using existing `routeService` / `POST /api` route actions (`getAllRoutes`, `createRoute`, `updateRoute`, `addRouteStop`, `removeRouteStop`, `reorderRouteStops`) + unassigned DCC vehicles queue.
  2. Separate DCC route planning cleanly from one-time Car Wash / Detailing / Solar jobs; allow creating DCC bookings with optional `assignedDccStaffId` (`GAP-021`) that appear in the Unassigned DCC Queue for subsequent route placement.
  3. Replace static `BookingsPage.jsx` `15-Min Slots & Closures` tab with live `/api/v1/bookings/slots` & `/calendar/closures` interactive schedule/closure management UI.
- **Build & Tests:** `npm run build:admin`, update `tests/test_phase8_react_admin.js` route count (`12` → `13`), Playwright E2E route/slot tests.

### Workstream `WS-2E` — Finance, Payroll, Contracts UI & D-17 Button Gating (`GAP-001/037`, `GAP-005/025`, `GAP-018`, `GAP-019`)
- **Frontend Files:** `admin-react/src/modules/FinancePage.jsx`, `admin-react/src/modules/PayrollPage.jsx`, `admin-react/src/modules/ContractsPage.jsx`, `admin-react/src/modules/CataloguePage.jsx`, `admin-react/src/modules/PricingPackagesPage.jsx`, `admin-react/src/modules/LeadsPage.jsx`.
- **Exact Scope:**
  1. **D-17 UI Gating (`GAP-037`):** Gate create/edit/retire/publish/convert buttons with `hasPermission(...)` in `CataloguePage`, `PricingPackagesPage`, and `LeadsPage`.
  2. **Finance UI (`GAP-025`):** Add interactive Credit Note, Write-Off, Contract Billing (`advance` default / `periodic_contract`), Refund Request/Approve/Process modals, and Superadmin GST Policy config panel (keeping GST invoice issuance strictly fail-closed until `D-12` policy is complete).
  3. **Payroll UI (`GAP-019`):** Add `Settle` action (`workforce.payroll.settle`) on `finalized` runs, Run Line-Items / Payslip preview drawer (`GET /api/v1/payroll/runs/:id`), and clear `Not Integrated` governance badges for `D-10` fuel/proration.
  4. **Contracts UI (`GAP-018`):** Switch `ContractsPage.jsx` to `/api/v1/contracts/*` + `/api/v1/catalogue/entitlements/customer/:id`, removing static `not_integrated` placeholders and exposing renew/suspend/resume/terminate + Solar AMC inspection actions.
- **Build & Tests:** `npm run build:admin`, Playwright E2E contract/finance/payroll UI checks.

### Workstream `WS-2F` — Workforce Leave/Geofence UI, Notification Bell, Org CRUD UI & Staff PWA (`GAP-020`, `GAP-023`, `GAP-024`, `GAP-029`)
- **Frontend Files:** `admin-react/src/modules/StaffPage.jsx`, `admin-react/src/shell/AdminShell.jsx`, `admin-react/src/modules/SecuritySettingsPage.jsx`, `staff-react/src/modules/JobsPage.jsx`, `staff-react/src/modules/AttendancePage.jsx`, `staff-react/src/modules/ProfilePage.jsx`.
- **Exact Scope:**
  1. **Admin Workforce (`GAP-020`):** Wire `StaffPage.jsx` Attendance Verify/Override and Leave Approve/Reject tabs to PG-backed `/api/v1/workforce/*` endpoints + Geofence tolerance config.
  2. **Notifications Bell (`GAP-023`):** Add notification bell + unread drawer in `AdminShell.jsx` consuming `/api/v1/notifications` + SSE refresh.
  3. **Org Scope UI (`GAP-024`):** Add Business Unit, City, Zone, and Team management tab in `SecuritySettingsPage.jsx` (Superadmin/BU Admin gated).
  4. **Staff PWA (`GAP-029`):** Route `startSpecialJob` (`JobsPage.jsx:436`) through `executeOrQueue` for offline resilience, render dynamic service checklists where returned by API, and add Staff Leave Request submission UI in `AttendancePage.jsx` / `ProfilePage.jsx`.
- **Build & Tests:** `npm run build:admin`, `npm run build:staff`, `npm run typecheck:staff`, Playwright Staff PWA offline/leave E2E.

---

## 5. Critical Risks & Owner Decisions Required

| Risk / Decision | Impact | Mitigation / Action |
|---|---|---|
| **`DB-DEV` (`P1-01`) Not Yet Provisioned** | Blocks real PostgreSQL acceptance for both Phase 1 and Phase 2. | Develop Wave 1 & Wave 2 in parallel; run mocked PG + Playwright E2E suites now; execute `test_phase1_pg_integration.js` + Phase 2 PG suites immediately once owner supplies `DB-DEV` (`058`). |
| **`D-10` Fuel Allowance, Proration & Incentives** | Payroll calculation cannot compute fuel/proration/incentive payouts. | Keep `D-10` lines marked `Not Integrated` (`0` assumed values) until owner signs off exact formulas. |
| **`D-12` GST Policy & `D-13` Refund Thresholds** | Taxable GST invoices & non-superadmin refunds cannot be enabled. | Build Finance UI with fail-closed server validation; enable only after owner provides GSTIN, SAC codes, rates, and refund limits. |
| **`D-15` Live Staff Tracking Privacy Policy** | `GAP-022` (Live Staff Tracking) cannot ship without working-hours/retention approval. | Defer `GAP-022` to Phase 3 (or behind `D-15` sign-off) while shipping `GAP-016` Route Planning first. |
| **Migration `059` Coordination** | `GAP-023` (`admin_notifications`) requires new DDL. | Author `migrations/059_admin_notifications.sql` cleanly as idempotent SQL; apply only on `DB-DEV` first, never on `DB-B`. |

---

## 6. Test, Browser Acceptance Criteria & Definition of Done

### Global Phase 2 Acceptance Gate
1. **Zero Regressions:** All 16 Phase 1 Node suites + `npm run build:admin` + `npm run build:staff` + `npm run typecheck:staff` pass.
2. **Real PostgreSQL (`DB-DEV` `058`):** Phase 1 (`test_phase1_pg_integration.js`) **AND** Phase 2 PG integration tests pass with independent SQL read-back verification (`BLOCKED` until `DB-DEV` is supplied).
3. **Browser E2E (Headless Chromium):** Route Planning, 15-min Slots/Closures, Contracts lifecycle, Finance billing/refunds, Payroll settle/payslip, Attendance/Leave approval, Notification Centre, Org CRUD, and Staff PWA offline `startSpecialJob` + Leave submission all pass with `0` console/page errors and reload persistence.

### Definition of Done per Gap
- **`GAP-001` / `GAP-037`:** Every Admin React action button is `hasPermission`-gated AND every backend `POST /api` + `/api/v1/*` route enforces D-17 role + BU/City/Route scope server-side (`403` verified).
- **`GAP-004` / `GAP-019`:** Payroll `settle` + run line-items/payslip view work end-to-end against `056` PG tables; `D-10` remains safely unfabricated until owner policy approval.
- **`GAP-005` / `GAP-025`:** Finance `billing` tab executes real PG contract billing (`D-08`), credit notes, write-offs, and refunds; `D-12`/`D-13` fail-closed guards verified.
- **`GAP-031` / `GAP-020`:** Zero in-memory fallback in `workforceRouter.js`; Staff PWA check-in/out and Admin verify/override/leave read & write unified `045`/`056` PG tables; `D-18` zero-salary in Staff App verified.
- **`GAP-016` / `GAP-017` / `GAP-021`:** Dedicated `/admin/routes` page manages DCC routes/stops; non-DCC jobs dispatch without routes; optional DCC staff assignment works; 15-min slot engine & closures backed by `053` PG tables.
- **`GAP-018`:** All 15 `contractsRouter.js` routes backed by `054` PG tables; `ContractsPage.jsx` manages full contract + Solar AMC lifecycle without mutating `purchase_snapshots` or `entitlement_ledger`.
- **`GAP-023` / `GAP-024`:** Persistent `admin_notifications` table (`059`) + bell UI with dedupe and role/BU filtering; Org BU/City/Zone/Team CRUD backed by `050` PG tables with referential-integrity protection.
- **`GAP-029`:** `startSpecialJob` queues offline cleanly; dynamic checklists & Staff Leave request form work end-to-end; zero salary/PIN/KYC leakage in IndexedDB.
