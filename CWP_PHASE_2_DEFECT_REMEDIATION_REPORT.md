# CWP Phase 2 — Defect Remediation Report (`P2-DEF-001` – `P2-DEF-005`)

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Baseline:** `main` @ `f0fad2b` / `6684ae7`  
**Status:** **`FIXED`** *(All 5 defects remediated in code, Admin/Staff bundles rebuilt, 22/22 Node QA suites & Chromium UI tests passing; live PostgreSQL `DB-DEV` execution remains **`BLOCKED`** pending `P1-01`)*  
**Governance:** Zero commits/pushes, zero DB-A/DB-B/DB-C mutations, zero Railway/Google Sheets changes. `D-10`, `D-12`, `D-13`, `D-15` remain fail-closed.

---

## 1. `P2-DEF-001` — Operational Calendar Runtime Crash

- **Status:** **`FIXED`** *(Chromium UI verified via `test_phase2_browser_workflows_e2e.js` Step 2)*
- **Root Cause:** [BookingsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/BookingsPage.jsx#L1176) passed string `slotDate` (`'YYYY-MM-DD'`) to `formatIstDate(slotDate)`, while `formatIstDate(date = new Date())` in [apiClient.js](file:///d:/cwp%20customer%20data%20app/admin-react/src/lib/apiClient.js#L174-L202) called `date.getTime()` without handling strings, `null`, or invalid values.
- **Exact Files Changed:**
  - [admin-react/src/lib/apiClient.js](file:///d:/cwp%20customer%20data%20app/admin-react/src/lib/apiClient.js#L174-L202)
  - Rebuilt [public/admin-react/](file:///d:/cwp%20customer%20data%20app/public/admin-react/index.html) (`npm run build:admin`)
- **Implementation Details:** Updated `formatIstDate` to:
  - Return `YYYY-MM-DD` strings directly without timezone day-shift.
  - Parse ISO/timestamp strings into `Date` and format in `Asia/Kolkata`.
  - Default `null`/`undefined`/empty inputs to `new Date()` and return `''` for invalid dates.
- **Before / After:**
  - *Before:* Clicking **Operational Calendar & Slots** crashed `BookingsPage` with `TypeError: date.getTime is not a function`.
  - *After:* Tab renders slot grid, date navigation, operating hours, and closures with zero errors.
- **Remaining Limitations:** Live PG slot persistence awaits `DB-DEV` (`P1-01`).

---

## 2. `P2-DEF-002` — Missing Workforce Leave Endpoint

- **Status:** **`FIXED`** *(Mock PG verified; `DB-DEV` pending)*
- **Root Cause:** [StaffPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/StaffPage.jsx#L247-L253) called `GET /api/v1/workforce/leave-requests`, which was not implemented in [workforceRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/workforceRouter.js#L333-L352), and silently caught `404` as `{ leaveRequests: [], endpointFallbackUnavailable: true }`.
- **Exact Files Changed:**
  - [db/repositories/workforcePgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/workforcePgRepo.js#L1398-L1490) (`listLeaveRequests`)
  - [routes/v1/workforceRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/workforceRouter.js#L333-L352) (`GET /leave-requests`)
  - [admin-react/src/modules/StaffPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/StaffPage.jsx#L246-L253) (removed silent `404` swallow and fallback banner)
- **Implementation Details:**
  - Implemented `listLeaveRequests` joining `public.leave_requests` and `public.staff`, enforcing D-17 (`workforce.staff.read` for managers/supervisors; self-only `lr.staff_id` for `cleaner`), BU/City/Zone scope filtering, and `503 PERSISTENCE_UNAVAILABLE` readiness check.
  - Removed silent `404/405/501` fallback in `StaffPage.jsx` so real API/DB errors surface with retry.
- **Before / After:**
  - *Before:* `GET /api/v1/workforce/leave-requests` returned `404`, and Admin Leave Approvals showed empty list.
  - *After:* Authorized leave requests load from PostgreSQL with `staffName`/`staffCode`; cross-BU requests return `403 CROSS_BU_DENIED`.
- **Remaining Limitations:** Live `056` PG execution awaits `DB-DEV` (`P1-01`).

---

## 3. `P2-DEF-003` — Staff Offline Special Job Start Dropped

- **Status:** **`FIXED`** *(Unit/contract verified; physical device UAT pending)*
- **Root Cause:** [JobsPage.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/JobsPage.jsx#L437) queued `kind: 'special_start'`, but `actionMap` in [syncEngine.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/syncEngine.jsx#L53-L95) omitted `special_start` and silently `continue`d on unknown kinds, while `batchItems` ran before `otherItems`.
- **Exact Files Changed:**
  - [staff-react/src/lib/syncEngine.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/syncEngine.jsx#L53-L135)
  - [server.js](file:///d:/cwp%20customer%20data%20app/server.js#L10815-L10828) (`startSpecialJob` idempotent replay)
  - Rebuilt [public/staff-react/](file:///d:/cwp%20customer%20data%20app/public/staff-react/index.html) (`npm run build:staff`)
- **Implementation Details:**
  - Added `special_start: 'startSpecialJob'` to `actionMap` and flushed non-batch actions (`otherItems`) before `batchItems` (`syncCompletions`) so offline start precedes offline completion.
  - Unknown action kinds now transition to `sync_failed` with explicit error instead of silent skip.
  - Added idempotent replay guard in `server.js` `startSpecialJob` when `existingJob.status === 'in_progress' && payload.clientMutationId`.
- **Before / After:**
  - *Before:* Offline `special_start` stayed stuck in IndexedDB forever; repeated sync could hit `409`.
  - *After:* Offline `special_start` replays `startSpecialJob` in order before `special_complete` and handles idempotent replay.
- **Remaining Limitations:** Physical Android/iOS offline replay UAT pending.

---

## 4. `P2-DEF-004` — Cross-BU IDOR and Scope Leak

- **Status:** **`FIXED`** *(Dual-BU mock PG security verified; `DB-DEV` pending)*
- **Root Cause:** Five `financeRouter.js` mutations lacked target `business_unit_id` checks; `GET /api/v1/finance/reconcile` omitted `business_unit_id` filtering in SQL; `GET /api/v1/org/zones` lacked BU filtering when `cityId` was omitted.
- **Exact Files Changed:**
  - [routes/v1/financeRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L69-L80) (`assertRecordBuAccess`), [L342-L388](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L342-L388) (`credit-note`, `write-off`), [L756-L885](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L756-L885) (`refunds`, `refunds/:id/approve`, `refunds/:id/process`, `billing/contract`, `reconcile`)
  - [db/repositories/orgAccessRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/orgAccessRepo.js#L39-L58) (`listZones` joined with `public.cities` for `business_unit_id`)
  - [routes/v1/orgRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/orgRouter.js#L73-L140) (`POST /cities` BU check & `GET /zones` BU/City scope filtering)
- **Implementation Details:**
  - All 5 finance mutations now look up the authoritative target record (`invoices`, `refund_requests`, `contracts`, plus `customers`/`payments` on `POST /refunds`) and enforce `assertRecordBuAccess(scope, record)`.
  - `GET /finance/reconcile` applies `WHERE business_unit_id = $1` (or `ANY($1::uuid[])` for non-superadmin) across all 4 SQL queries.
  - `GET /org/zones` joins `cities` to filter zones by `business_unit_id` for `business_unit_admin` / `finance_admin` and validates `cityId` against caller BU/City scope.
- **Before / After:**
  - *Before:* BU-1 actor could mutate BU-2 finance records via guessed UUIDs, read global `/reconcile` totals, and enumerate BU-2 zones.
  - *After:* Cross-BU reads/writes are blocked with `403 CROSS_BU_DENIED` and SQL aggregates are strictly BU-scoped.
- **Remaining Limitations:** Live PG execution awaits `DB-DEV` (`P1-01`).

---

## 5. `P2-DEF-005` — Notification and Booking Slot Isolation

- **Status:** **`FIXED`** *(Mock PG verified; Migration `059` updated, not yet applied to any DB)*
- **Root Cause:** `admin_notifications.is_read` was a shared row boolean; `GET /api/v1/bookings/slots` and `reserveSlot` did not filter `slot_reservations` by `business_unit_id` / `zone_id`; `POST /calendar/config` inserted duplicate active `operating_hours` rows.
- **Exact Files Changed:**
  - [migrations/059_admin_notifications.sql](file:///d:/cwp%20customer%20data%20app/migrations/059_admin_notifications.sql#L52-L67) (added `public.admin_notification_reads`)
  - [db/repositories/notificationsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/notificationsRepo.js#L40-L345)
  - [routes/v1/notificationsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/notificationsRouter.js#L41-L55)
  - [db/repositories/bookingCalendarPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingCalendarPgRepo.js#L73-L105), [L217-L235](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingCalendarPgRepo.js#L217-L235)
  - [routes/v1/bookingsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/bookingsRouter.js#L64-L125)
- **Implementation Details:**
  - Added `public.admin_notification_reads (notification_id, recipient_key, actor_id, username, read_at)` with `PRIMARY KEY (notification_id, recipient_key)`. `listNotifications`, `markNotificationRead`, and `markAllNotificationsRead` now compute and store per-recipient read state without mutating other recipients' unread counts.
  - Added `listSlotReservations` in `bookingCalendarPgRepo.js` and scoped both `GET /slots` and `reserveSlot` (`FOR UPDATE`) by `(business_unit_id, city_id, zone_id)`. `POST /calendar/config` now deactivates prior active `operating_hours` for the same scope and `getOperatingHours` orders by `created_at DESC`.
- **Before / After:**
  - *Before:* Admin A marking a notification read marked it read for Admin B; BU-1 and BU-2 shared `slot_reservations` counts.
  - *After:* Notification read state is recipient-specific; booking slots and reservations are isolated by BU/City/Zone.
- **Remaining Limitations:** Migration `059` execution and live concurrency testing await `DB-DEV` (`P1-01`).
