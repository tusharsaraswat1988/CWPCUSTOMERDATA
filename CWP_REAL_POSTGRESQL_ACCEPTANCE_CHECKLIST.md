# CWP — Real PostgreSQL (`DB-DEV`) Acceptance Checklist

**Precondition:** **NEVER** execute against **DB-A** (`ep-gentle-flower-aoym4u09`), **DB-B** (`ep-round-glitter-bias6ik4` / Prod), or **DB-C** (`ep-wild-wave-b3b9l7xf`). `lib/testDbGuard.js` enforces this automatically.

---

## 1. Provisioning & Migration Baseline (`001`–`060`)

- [ ] Provision isolated Neon branch `DB-DEV` cloned from `DB-B` (`058`).
- [ ] Set `TEST_DATABASE_URL` in `.env` (or environment) to `DB-DEV` pooled + unpooled URLs.
- [ ] Verify `SELECT MAX(version) FROM meta.schema_migrations;` returns `'058'` before applying new migrations.
- [ ] Run `npm run migrate` against `DB-DEV` and verify:
  - [ ] `059_admin_notifications.sql` applies cleanly with SHA-256 `f732b794...` (matches `DB-B` if already applied, or applies fresh).
  - [ ] `060_admin_notification_reads.sql` applies cleanly and creates `public.admin_notification_reads` + `idx_admin_notification_reads_recipient`.
  - [ ] Re-running `npm run migrate` is a 0-error no-op (100% idempotent).

## 2. Live PostgreSQL Integration Suite

- [ ] Run `node tests/test_phase1_pg_integration.js` against `DB-DEV` -> must exit `0` (not `BLOCKED`).
- [ ] Verify `052` `purchase_snapshots`, `entitlement_accounts`, and append-only `entitlement_ledger` (`UPDATE`/`DELETE` rejected or unused) inside real `ROLLBACK` / committed TXs.

## 3. Repository & Transactional Concurrency Verification

- [ ] **Booking Slots (`053`):** Run concurrent `POST /api/v1/bookings/slots/reserve` calls for the same `(business_unit_id, city_id, zone_id, slot_date, slot_time)` at capacity `1` -> confirm `FOR UPDATE` allows exactly 1 and rejects the second with `409 SLOT_CAPACITY_FULL`.
- [ ] **Cross-BU Slot Isolation (`053`):** Reserve capacity in `BU_1` -> confirm `GET /api/v1/bookings/slots?businessUnitId=BU_2` still shows full availability.
- [ ] **Contracts (`054`):** Verify `POST /api/v1/contracts/:id/activate` -> `suspend` -> `resume` -> `renew` -> `reconcile` writes immutable `contract_events` and `purchase_snapshots`.
- [ ] **Workforce & Leave (`045`/`056`):** Submit leave via `POST /api/v1/workforce/leave-requests`, list via `GET /api/v1/workforce/leave-requests`, approve via `POST .../review`, and verify `staff_attendance_logs` upserts `'on_leave'` + `attendance_audit_events`.
- [ ] **Notifications (`059`/`060`):** Insert notification with `dedupe_key` twice -> verify 1 row created, 2nd suppressed; mark read as Admin A -> verify Admin A `unreadCount = 0` and Admin B `unreadCount = 1`.

## 4. Direct API RBAC & Cross-BU Isolation (`D-17` / `D-18`)

- [ ] Test `finance_admin` (`BU_1`) calling `credit-note`, `write-off`, `refunds/:id/process`, `billing/contract` with `BU_2` UUIDs -> confirm `403 CROSS_BU_DENIED`.
- [ ] Test `GET /api/v1/finance/reconcile` as `BU_1` `finance_admin` -> confirm totals exclude `BU_2`.
- [ ] Test `GET /api/v1/org/zones` as `BU_1` `business_unit_admin` -> confirm `BU_2` zones are excluded and `?cityId=<BU_2_city>` returns `403`.
- [ ] Test `cleaner` calling `GET /api/v1/workforce/me/today` -> confirm zero salary/PIN/KYC fields in JSON response.

## 5. Full-Stack Browser Acceptance (Live `server.js` + `DB-DEV`)

- [ ] Start `server.js` against `DB-DEV` (`NODE_ENV=development`), log in as `superadmin` at `/admin`:
  - [ ] `/admin/bookings` -> **Operational Calendar & Slots** loads, saves operating hours & closures, persists across reload.
  - [ ] `/admin/staff` -> **Leave Approvals** lists staff-submitted leave requests and approves/rejects with reload persistence.
  - [ ] `/admin/routes` -> creates route, assigns staff, moves unassigned DCC vehicle, persists across reload.
  - [ ] Notification Bell -> displays notification, marks read for current user only.
- [ ] Log in as `cleaner` at `/staff` on mobile/Chromium:
  - [ ] View dynamic SEE checklist on special job, go offline, **Start Special Job**, restore network, verify single sync without duplicate start.
