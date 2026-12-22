# CWP — B7-B: Blank DB-DEV Initialization Rehearsal — Execution Plan

**Status:** Pending Owner Authorization (STOP GATE ACTIVE)

---

## 1. Pre-Execution Remediations Required

1. **Fix `.env` DB-DEV Variables (Mandatory Blocker):**
   - Update `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, and add `DATABASE_URL_UNPOOLED` in `.env` so all point to `ep-weathered-frost-bi6gwflo` (`neondb`), removing all references to retired host `ep-mute-breeze-bi93y919`.
2. **Staff PIN Provisioning (Recommended):**
   - Either extend `scripts/seed_dev_db.js` (if authorized) to seed deterministic `staff_auth` PIN hashes for `TST-SUP-01` and `TST-CLN-01..03`, OR provision Staff PINs via Admin UI/API immediately after seeding during the rehearsal.

---

## 2. Operations That Will Modify DB-DEV (Explicit Inventory)

When authorized by the owner, the following operations will mutate **only** DB-DEV (`ep-weathered-frost-bi6gwflo` / `neondb`):
1. `scripts/reset_dev_db.js`:
   - `DROP SCHEMA IF EXISTS public CASCADE;`
   - `DROP SCHEMA IF EXISTS meta CASCADE;`
   - `CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO public;`
2. `migrations/migrate.js` (invoked by `reset_dev_db.js`):
   - `CREATE SCHEMA IF NOT EXISTS meta;`
   - `CREATE TABLE IF NOT EXISTS meta.schema_migrations ...;`
   - Executes `000_baseline.sql` (DDL for all baseline tables/sequences/indexes/functions/triggers).
   - Inserts `000`–`066` into `meta.schema_migrations`.
   - Executes `067` through `075` sequentially and records each in `meta.schema_migrations`.
   - Synchronizes all `public` sequences (`syncSequences`).
3. `scripts/seed_dev_db.js`:
   - `INSERT ... ON CONFLICT (id) DO NOTHING` across 25 core tables with deterministic `[TEST]` / `TST-*` fixtures.

---

## 3. Proposed Execution Sequence (After Owner Authorization)

1. **Verify `.env` Hosts:** Print parsed hosts for `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL` and assert all match `ep-weathered-frost-bi6gwflo` (`neondb`).
2. **Run Reset + Canonical Migration:** Execute `node scripts/reset_dev_db.js` and verify `meta.schema_migrations` count (`000`–`075`, 76 records).
3. **Run Deterministic Seed (Idempotency Check):** Execute `node scripts/seed_dev_db.js` twice; verify row counts remain identical on the second run.
4. **Boot Server & Verify Health:** Start `node server.js` against DB-DEV; confirm `DISABLED_BY_DEFAULT` migration policy, `catchUpDCCGeneration()` generates today's IST DCC jobs, and `/api/v1/health` (or `/health`) is healthy.
5. **Execute Admin & Staff Verification Suite:**
   - Admin login (`test_superadmin` / `TestAdmin@2026!`), RBAC role checks, Dashboard, Customers, Workforce (set Staff PINs if not seeded), Bookings/Slots, DCC Contracts/Renewals, Solar Quotes/Contracts/Visits, Finance/Payments, Reports.
   - Staff login, Today's Jobs, Job Completion, Attendance/Geofence, Fuel Claims, Profile, Offline Queue Sync.
6. **Produce B7-B Closure Report:** Document verified row counts, API/UI pass results, and any discovered defects.
