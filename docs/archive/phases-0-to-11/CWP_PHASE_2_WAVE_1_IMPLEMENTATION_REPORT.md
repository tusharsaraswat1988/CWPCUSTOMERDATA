# CWP Phase 2 — Wave 1 Implementation Report (`WS-2A`, `WS-2B`, `WS-2C`)

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Baseline:** `main` @ `7edfd84`  
**Wave 1 Status:** **`FIXED`** *(All Wave 1 backend code, migration `059`, router integration, builds, and unit/contract/mock-PG tests complete; live `DB-DEV` PostgreSQL verification remains **`BLOCKED`** pending `P1-01` `DB-DEV` branch provisioning)*

---

## 1. Workstream-by-Workstream Implementation Summary

### `WS-2A` — Workforce & Attendance PostgreSQL Persistence (`GAP-031`, `GAP-020`, `GAP-001`)
- **Status:** **`FIXED`** *(Mock PG verified; `DB-DEV` PG verification `BLOCKED`)*
- **Files Created / Modified:**
  - Created: [db/repositories/workforcePgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/workforcePgRepo.js)
  - Modified: [routes/v1/workforceRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/workforceRouter.js)
  - Modified (barrel export): [db/repositories/index.js](file:///d:/cwp%20customer%20data%20app/db/repositories/index.js)
  - Created: [tests/test_phase2_workforce_pg_qa.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase2_workforce_pg_qa.js)
- **Routes Wired (`25` handlers in `workforceRouter.js`):**
  - Staff PWA Self-Scope (`D-18` zero-salary enforced): `GET /me/today`, `GET /me/assignments`, `POST /me/assignments/:id/accept`, `POST /me/attendance/checkin`, `POST /me/attendance/checkout`.
  - Workforce Master: `GET /staff`, `POST /staff`, `GET /staff/:id`, `GET /staff/:id/kyc`, `POST /staff/:id/kyc`, `POST /staff/:id/transfer`, `POST /staff/:id/status`.
  - Attendance, Shifts, Training & Leave: `GET /attendance`, `POST /shifts`, `POST /attendance/override`, `POST /attendance/verify`, `GET /training-sessions`, `POST /training-sessions`, `POST /training-sessions/:id/cancel`, `POST /leave-requests`, `POST /leave-requests/:id/review`.
  - Operations: `POST /assignments`, `POST /substitutions`, `GET /unassigned-alerts`, `GET /workload`.
- **Fallback Removal:** When `db.isConfigured()` is true and no unit-test `deps.*` mocks are injected, `workforceRouter.js` fails closed with `503 PERSISTENCE_UNAVAILABLE` if `045`/`056` tables are absent rather than falling back to in-memory services.
- **Database Objects (`045`, `053`, `056`):** `public.staff`, `public.staff_attendance_locations`, `public.staff_attendance_logs`, `public.designations`, `public.staff_employment_periods`, `public.staff_kyc_documents`, `public.staff_employment_audit_events`, `public.shift_definitions`, `public.staff_weekly_off_schedules`, `public.leave_types`, `public.leave_requests`, `public.attendance_audit_events`, `public.staff_operational_assignments`, `public.work_occurrences`, `public.work_substitution_history`.

---

### `WS-2B` — Contracts & Booking Slots PostgreSQL Wiring (`GAP-018`, `GAP-017`, `GAP-001`)
- **Status:** **`FIXED`** *(Mock PG verified; `DB-DEV` PG verification `BLOCKED`)*
- **Files Modified / Created:**
  - Modified: [db/repositories/contractsPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/contractsPgRepo.js)
  - Modified: [routes/v1/contractsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/contractsRouter.js)
  - Modified: [db/repositories/bookingCalendarPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingCalendarPgRepo.js)
  - Modified: [routes/v1/bookingsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/bookingsRouter.js)
  - Created: [tests/test_phase2_contracts_bookings_pg_qa.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase2_contracts_bookings_pg_qa.js)
- **Routes Wired:**
  - **Contracts (`15/15` routes PG-backed):** Added/completed `GET /:id`, `GET /:id/events`, `POST /` (client-price rejection `CLIENT_PRICE_REJECTED` + city check), `POST /:id/activate` (`FOR UPDATE` + immutable `purchase_snapshots` + `entitlement_accounts` + `entitlement_ledger`), `POST /:id/{suspend,resume,cancel,terminate}` (`FOR UPDATE` + 11-state guard + append-only `contract_events`), `POST /:id/renewal-quote`, `POST /:id/renew` (idempotency + `409 ALREADY_RENEWED`), `POST /:id/amend`, `POST /:id/staff-assign`, `POST /:id/inspections`, `GET /:id/reconcile`.
  - **Bookings & Slots (`bookingsRouter.js`):** Wired `GET /` (BU/City/Customer scoped), `POST /slots/reserve` (`FOR UPDATE` capacity + 15-min step + `operating_hours` + `operational_closures` + duplicate booking guard), `POST /` (`createBookingWithSlot`), `POST /occurrences/:id/outcome` (`assertWorkAccess`), `POST /:id/cancel` (`cancelBookingWithSlot`).
- **Database Objects (`052`, `053`, `054`):** `public.contracts`, `public.contract_events`, `public.contract_amendments`, `public.contract_staff_assignments`, `public.solar_inspection_records`, `public.purchase_snapshots`, `public.entitlement_accounts`, `public.entitlement_ledger`, `public.bookings`, `public.operating_hours`, `public.operational_closures`, `public.slot_reservations`, `public.work_occurrences`, `public.carry_forward_obligations`.

---

### `WS-2C` — Organization CRUD & Persistent Notifications (`GAP-024`, `GAP-023`)
- **Status:** **`FIXED`** *(Migration `059` authored only, NOT executed on any DB; mock PG verified; `DB-DEV` PG verification `BLOCKED`)*
- **Files Created / Modified:**
  - Created: [migrations/059_admin_notifications.sql](file:///d:/cwp%20customer%20data%20app/migrations/059_admin_notifications.sql)
  - Created: [db/repositories/notificationsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/notificationsRepo.js)
  - Created: [routes/v1/notificationsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/notificationsRouter.js)
  - Modified: [db/repositories/orgAccessRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/orgAccessRepo.js)
  - Modified: [routes/v1/orgRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/orgRouter.js)
  - Modified (shared integration): [routes/v1/router.js](file:///d:/cwp%20customer%20data%20app/routes/v1/router.js) (mounted `/api/v1/notifications`), [db/repositories/index.js](file:///d:/cwp%20customer%20data%20app/db/repositories/index.js) (exported `notifications` & `workforcePg`), [server.js](file:///d:/cwp%20customer%20data%20app/server.js) (`emitAdminNotification` non-blocking hooks on `createBooking`, `recordPayment` staff collections, and `failServiceJob`).
  - Created: [tests/test_phase2_org_notifications_qa.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase2_org_notifications_qa.js)
- **Routes Implemented:**
  - `GET /api/v1/notifications`, `POST /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all` (D-17 `org.read` + role/BU/City scoping + dedupe suppression + sensitive metadata sanitization excluding salary/PIN/KYC/secrets).
  - `orgRouter.js`: `POST`/`PATCH`/`DELETE` for `/business-units`, `/cities`, `/zones`, and `GET`/`POST`/`PATCH`/`DELETE` for `/teams` (referential integrity checks preventing unsafe delete; soft-deactivation `is_active = FALSE` / `status = 'Inactive'`).
- **Database Objects (`050`, `059`):** `public.business_units`, `public.cities`, `public.zones`, `public.staff`, `public.customers`, `public.routes`, and new `public.admin_notifications` (`059`, idempotent `CREATE TABLE IF NOT EXISTS` + `CREATE UNIQUE INDEX IF NOT EXISTS`).

---

## 2. Shared-File Integration & Boundary Verification

- **No Duplicate / Conflicting Edits:** Parallel subagents touched strictly disjoint files; shared integration (`routes/v1/router.js`, `db/repositories/index.js`, `server.js`, `CWP_UPDATED_GAP_REGISTER.md`) was applied cleanly by the coordinator afterwards.
- **No Production DB / Git Mutations:** Migration `059` was NOT executed against **DB-A**, **DB-B**, or **DB-C**. Railway config and Google Sheets were untouched.
- **Wave 2 Readiness:** Wave 1 backend endpoints (`/api/v1/workforce/*`, `/api/v1/contracts/*`, `/api/v1/bookings/*`, `/api/v1/org/*`, `/api/v1/notifications/*`) are stabilized and ready for Wave 2 frontend integration (`WS-2D`, `WS-2E`, `WS-2F`).
