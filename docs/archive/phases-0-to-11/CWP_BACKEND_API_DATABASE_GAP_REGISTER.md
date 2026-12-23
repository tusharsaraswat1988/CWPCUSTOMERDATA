# CWP Backend, API & Database Gap Register

**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Scope:** `server.js`, `routes/v1/*`, `services/*`, `db/repositories/*`, `migrations/001–058`.

---

## 1. Security & D-17 Authorization Gaps (`GAP-001`)

### 1.1 `POST /api` `ACTION_POLICY` Missing `requiredPermissions` (`services/securityPolicyService.js:262-328`)
The central `POST /api` dispatcher checks `securityPolicyService.ACTION_POLICY`, where ~50 admin mutation actions and ~20 read actions specify only `{ actor: 'admin' }` with `requiredPermissions: null`:
- **Finance Mutations (`server.js:9603-9701`):** `verifyStaffPayment`, `allocatePayment`, `correctOrReversePayment` check `checkAdminBusinessUnitAccess` ONLY — they do **not** verify `finance.payment.record` or `finance.allocation.reverse` (`business_unit_admin` or `city_manager` lacking finance permissions can execute them via `POST /api`).
- **Staff Delete (`server.js:5596-5616`):** `deleteStaffMember` lacks `enforceStaffAdminAction('staff.manage')` (unlike `saveStaffMember`, `toggleStaffActive`, `resetStaffPin`, `unlockStaff` which were hardened in `cef7e18`). `saveDesignation` / `deleteDesignation` also lack `staff.manage`.
- **Catalogue Mutations (`server.js:7803-8003`):** `saveService`, `deleteService`, `savePackage`, `deletePackage`, `saveSolarPricingTier`, `deleteSolarPricingTier`, `saveAddon`, `deleteAddon` have no D-17 permission check (`ops.bookings.manage` / `bu_admin`).
- **Lead Mutations (`server.js`):** `saveLead`, `updateLead`, `updateLeadStage`, `addLeadNote`, `convertLead`, `deleteLead` lack `crm.leads.write` / `crm.leads.transition` / `crm.leads.convert`.
- **Route Mutations (`server.js:10254+`):** `createRoute`, `updateRoute`, `setRouteStatus`, `deleteRoute`, `assignStaffToRoute`, `unassignStaffFromRoute`, `addStopToRoute`, `removeStopFromRoute`, `moveStopBetweenRoutes`, `reorderRouteStops` lack `ops.routes.manage`.
- **Attendance & Settings (`server.js:4461,7923`):** `adminUpdateAttendanceStatus`, `adminSaveAttendanceLocation`, `adminDeleteAttendanceLocation`, `saveAdminSettings` lack `ops.attendance.manage` / `workforce.attendance.verify` / `admin.users.manage`.
- **Destructive Job/Report Deletes (`server.js:11002+`):** `deleteSpecialJob`, `deleteDailyCleanReport` lack role/permission checks.

### 1.2 Payroll Permission Name Mismatch (`routes/v1/payrollRouter.js:85,152,190,209`)
- `payrollRouter.js` calls `orgScopeService.assertPermission(scope, 'workforce.payroll.manage')` on `POST /compensation-rules`, `POST /runs`, `POST /runs/:id/finalize`, `POST /runs/:id/settle`.
- In `orgScopeService.js:94-166`:
  - `business_unit_admin` holds `workforce.compensation.manage` (and `D-09` specifies `authority = workforce.compensation.manage`), **NOT** `workforce.payroll.manage` -> blocked with `403` when creating D-09 rules!
  - `finance_admin` holds `workforce.payroll.finalize` and `workforce.payroll.settle`, **NOT** `workforce.payroll.manage` -> blocked with `403` when finalizing or settling PG payroll runs!

---

## 2. `/api/v1/*` Endpoints Missing PostgreSQL (`usePg`) Wiring

Despite Migrations `049–058` being active in production (`Command Centre` screenshot shows `Migrations 001–058`), numerous `/api/v1/*` endpoints silently execute against **ephemeral in-memory stores** instead of PostgreSQL:

| Router | Endpoint(s) | Missing PG Behaviour | Impact | Gap ID |
|---|---|---|---|---|
| `catalogueRouter.js:169` | `POST /addons/:versionId/publish` | Calls in-memory `cat.publishAddonVersion` | Add-on version never publishes in PG | `GAP-014` |
| `catalogueRouter.js:181` | `POST /pricing/quote` | Reads empty `cat.store.packageVersions`/`serviceVersions`/`addonVersions` instead of PG `*_versions` + rejects `body.unitPrice` | Pricing Quote Simulator always fails in PG mode | `GAP-003` |
| `catalogueRouter.js:336,357,378` | `POST /entitlements/issue`, `/:id/consume`, `/:id/reverse` | Calls in-memory `ent.*` only (`catPg.applyEntitlementEvent` exists in `catalogueEntitlementsPgRepo.js` but is NOT called!) | Canonical entitlement ledger unused by REST API | `GAP-008` |
| `bookingsRouter.js:154-213` | `POST /bookings`, `/:id/assign`, `/:id/start`, `/:id/complete`, `/:id/cancel` | Calls in-memory `bookings.*` engine; only `/slots`, `/calendar/*`, `/occurrences/:id/outcome`, `GET /` use PG | Phase 4 unified booking lifecycle not PG-wired | `GAP-017` |
| `contractsRouter.js:208-290,306,331` | `POST /:id/activate`, `suspend`, `resume`, `terminate`, `renewal-quote`, `renew`, `staff-assign`, `GET /:id/reconcile` | Calls in-memory `contracts.*` / `dccSvc.*` | Contract lifecycle state transitions & renewals fail on PG contracts (`404`) | `GAP-018` |
| `financeRouter.js:331,342,674,734,747,756` | `POST /invoices/:id/credit-note`, `/write-off`, `/allocations/:id/reverse`, `/refunds/:id/approve`, `/refunds/:id/process`, `/billing/contract` | Calls in-memory `invoices`/`receivables`/`billing` | Credit notes, write-offs, PG allocation reversals, refund approvals & contract billing fail on PG records | `GAP-005` |
| `workforceRouter.js:35-270` | **ALL endpoints** (`/me/today`, `/me/assignments`, `/me/attendance/*`, `/staff/*`, `/attendance`, `/shifts`, `/training-sessions`, `/leave-requests`, `/assignments`, `/substitutions`) | Zero `usePg` branches anywhere in `workforceRouter.js` | Entire `/api/v1/workforce/*` router is in-memory only | `GAP-031` |
| `payrollRouter.js:59,76,98-133,164-187,201-206,220` | `GET /compensation-rules/effective`, `/audit`, `/fuel-claims*`, `GET /runs/:id`, `POST /runs/:id/calculate|submit|approve|reverse`, `GET /runs/:id/audit` | Zero `usePg` branches; `calculate` & `audit` fail with `404` on PG runs | Payroll calculation & approval lifecycle broken in PG | `GAP-004` |
| `orgRouter.js:1-65` | Missing `POST`/`PATCH`/deactivate for `business-units`, `cities`, `zones`, `teams` | Only 3 read-only `GET` endpoints exist | Zero Org Scope CRUD via REST API | `GAP-024` |

---

## 3. Database & Repository Logic Defects

1. **Historical Booking Mutation (`db/repositories/catalogRepo.js:292-331` — `GAP-002`):** Editing a package in `savePackage` runs `UPDATE public.booking_consumables` and `UPDATE public.bookings` for existing active bookings, violating purchase-snapshot immutability.
2. **Hard Deletes (`db/repositories/catalogRepo.js:130,522` — `GAP-006`):** `deleteService` and `deleteAddon` run `DELETE FROM public.services` / `public.addons` instead of soft retirement.
3. **Payroll PG Repo Bugs (`db/repositories/workforcePayrollPgRepo.js:48-100` — `GAP-004`):**
   - `listCompensationConfigs` puts `business_unit_id = $1` unconditionally even when `businessUnitId` is `null` (`PayrollPage` sends no query param -> always returns 0 rows).
   - `createCompensationConfig` does not map `trainingPayMode` / `trainingStipendRate` / `replaceBasePayOnTrainingDays` into `attendance_adjustment_rules` JSONB.
4. **Silent Missing `audit_logs` on DCC Override (`server.js:6936`, `dccDailyJobsRepo.js:602` — `GAP-007`):** `updateDailyCleanReportStatus` updates `dcc_daily_jobs` without inserting into `audit_logs` or requiring a reason, and does not clear `completed_at` on reset to `auto_generated`.
5. **Admin Manual Non-DCC Override Gaps (`server.js:10831-10958` — `GAP-012`):** `completeSpecialJob` supports `adminManualOverride`, but does not enforce a mandatory override reason, does not tag `audit_logs.after_state` with `adminManualOverride: true` / `overrideActor`, and only updates `booking_consumables` (not `entitlement_ledger`).
6. **Compulsory DCC Staff on `createBooking` (`server.js:9241-9243` — `GAP-021`):** Rejects DCC booking creation unless `assignedDccStaffId` is supplied, violating SOT §7.1.
7. **Add-on Persistence Drops Fields (`server.js:7890-7907`, `catalogRepo.js:479` — `GAP-014`):** `saveAddon` drops `code` and `description` and checks `d.is_active !== false` while `CataloguePage` sends `status: 'inactive'`.
8. **Attendance Response Key vs Schema Split (`services/staffAttendanceService.js:204` vs `056` — `GAP-011`, `GAP-020`):** `staffAttendanceService` writes/reads `public.staff_attendance_logs` (`045`) returning `{ logs }`, while `056` introduces `leave_requests`, `shift_definitions`, `attendance_audit_events`, and `StaffPage.jsx` expects `records`.
9. **Split Entitlement Ledgers (`GAP-008`):** `bookings.remaining_count` + `booking_consumables` (`039`) operate independently of `purchase_snapshots` + `entitlement_accounts` + `entitlement_ledger` (`052`).
10. **Non-Existent Table Reference (`ContractsPage.jsx:608` — `GAP-018`):** UI text cites `public.solar_amc_schedules`, which does not exist in `migrations/001–058` (Migration `054` uses `contracts`, `work_occurrences`, and `solar_inspection_records`).
11. **Missing Persisted Notification & Outbox Delivery (`GAP-023`):** No `admin_notifications` table exists for read/unread state across admin users; `outboxService.js` has no live worker dispatching to UI/push.
12. **Pending Production Data Hygiene (`GAP-010`):**
    - `49` legacy `bookings` with `business_unit_id = NULL` (`backfill_49_bookings_vns_hq.sql`).
    - `2` bookings with `-₹300` reconciliation variance (`0f1fa1c3`, `1b38c473`).
    - `19` active legacy `public.subscriptions` rows (`OBS-Q1-LEG`).
    - `staff_auth.display_pin` legacy column retained (`OPS-P1C-PIN`).
