# CWP — Database Acceptance Report (`DB-DEV` Readiness & Real PG Gate)

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Status:** **`BLOCKED` on `DB-DEV` Provisioning (`P1-01`)**  
**Safety Guard:** [lib/testDbGuard.js](file:///d:/cwp%20customer%20data%20app/lib/testDbGuard.js) verified active — refuses **DB-A** (`ep-gentle-flower-aoym4u09`), **DB-B** (`ep-round-glitter-bias6ik4`), **DB-C** (`ep-wild-wave-b3b9l7xf`), and any schema `< 058`.

---

## 1. Current Environment State

| Target | Host Prefix | Schema | Status |
|---|---|---|---|
| **DB-A** | `ep-gentle-flower-aoym4u09` | `048` | Forbidden (Frozen Source) |
| **DB-B** | `ep-round-glitter-bias6ik4` | `058` / `059` | Forbidden (Live Railway Prod) |
| **DB-C** | `ep-wild-wave-b3b9l7xf` | `046` | Forbidden (Stale Local `.env`) |
| **DB-DEV** | *Not yet provisioned* | `>= 058` | **`BLOCKED` (Owner Provisioning Required)** |

---

## 2. Exact `DB-DEV` Provisioning Instructions (Owner Action)

1. In **Neon Console** (or `neonctl`), create an isolated branch **`dev-release-verify`** cloned directly from **DB-B** (`ep-round-glitter-bias6ik4`).
2. Confirm the new branch has an **independent endpoint** (NOT `ep-gentle-flower-aoym4u09`, `ep-round-glitter-bias6ik4`, or `ep-wild-wave-b3b9l7xf`) and `SELECT MAX(version) FROM meta.schema_migrations;` returns `'058'` (or `'059'`).
3. Set `TEST_DATABASE_URL` (pooled) and `TEST_DATABASE_URL_UNPOOLED` (direct) in local `.env` (or shell env).
4. Run migrations & both real PostgreSQL acceptance suites:
   ```powershell
   $env:DATABASE_URL = $env:TEST_DATABASE_URL
   npm run migrate
   node tests/test_phase1_pg_integration.js
   node tests/test_phase2_pg_integration.js
   ```
5. Expected: `060_admin_notification_reads.sql` applies cleanly, `059_admin_notifications.sql` matches checksum `f732b794...`, and both PG suites exit `0` with `ROLLBACK` isolation.

---

## 3. Evidence Separation

- **Code Verified:** Migrations `001`–`060`, `workforcePgRepo.js`, `contractsPgRepo.js`, `bookingCalendarPgRepo.js`, `orgAccessRepo.js`, `notificationsRepo.js`, `catalogueEntitlementsPgRepo.js`, `financeGstPgRepo.js`, `workforcePayrollPgRepo.js`.
- **Mock Tested (`MOCK PG / PENDING DB-DEV`):** `22 / 22` Node QA suites PASS (`test_phase2_workforce_pg_qa.js`, `test_phase2_contracts_bookings_pg_qa.js`, `test_phase2_org_notifications_qa.js`, `test_phase2_defect_remediations_qa.js`, `test_track_b1_pg_adapters.js`, `test_phase1_gap_remediation_qa.js`, `test_phase1_d17_security_matrix_qa.js`).
- **Real PostgreSQL Verified:** **`BLOCKED`** — both `tests/test_phase1_pg_integration.js` and [tests/test_phase2_pg_integration.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase2_pg_integration.js) exited `BLOCKED` against `.env` (`DB-C`).
