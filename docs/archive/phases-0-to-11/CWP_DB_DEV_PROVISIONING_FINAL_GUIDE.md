# CWP — DB-DEV Provisioning Final Guide

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Target Branch Name:** `dev-release-verify`  
**Source:** Current **DB-B** (`ep-round-glitter-bias6ik4`) production snapshot (`059` baseline)

---

## 1. Exact Owner Provisioning Checklist

1. **Create Isolated Neon Branch:**
   - In Neon Console (or `neonctl branches create --name dev-release-verify --parent <DB-B-branch>`), clone a new branch **`dev-release-verify`** from **DB-B** (`ep-round-glitter-bias6ik4`).
2. **Verify Independent Endpoint:**
   - Copy both the **Pooled** (`-pooler`) and **Direct/Unpooled** connection strings for `dev-release-verify`.
   - Confirm the hostname is **NOT** `ep-gentle-flower-aoym4u09` (DB-A), `ep-round-glitter-bias6ik4` (DB-B), or `ep-wild-wave-b3b9l7xf` (DB-C).
3. **Configure Local Test Environment:**
   - Set `TEST_DATABASE_URL=<pooled-dev-release-verify-url>` and `TEST_DATABASE_URL_UNPOOLED=<direct-dev-release-verify-url>` (do **not** overwrite Railway prod env).
4. **Verify Cloned Baseline (`059` already present):**
   - Expected in `meta.schema_migrations`: `001` through `059` already applied (`MAX(version) = '059'`).
   - Only **`060_admin_notification_reads.sql`** is pending.
5. **Apply Only Pending Migration (`060`) via `migrate.js`:**
   ```powershell
   $env:DATABASE_URL = $env:TEST_DATABASE_URL_UNPOOLED
   npm run migrate
   ```
   - `migrate.js` automatically skips `001`–`059` (verifying checksums, including `059` = `f732b794...`) and applies **only `060_admin_notification_reads.sql`**.
6. **Execute Real PostgreSQL Acceptance Suites:**
   ```powershell
   node tests/test_phase1_pg_integration.js
   node tests/test_phase2_pg_integration.js
   ```
   - Both suites are guarded by [lib/testDbGuard.js](file:///d:/cwp%20customer%20data%20app/lib/testDbGuard.js), refuse DB-A/DB-B/DB-C, verify `minMigration: '058'`, and roll back all test mutations via `ROLLBACK`.

---

## 2. Test Readiness Audit (`test_phase1_pg_integration.js` & `test_phase2_pg_integration.js`)

| Check | `test_phase1_pg_integration.js` | `test_phase2_pg_integration.js` |
|---|---|---|
| Reads `TEST_DATABASE_URL` first | Yes (`L21`) | Yes (`L21`) |
| Refuses DB-A, DB-B, DB-C | Yes (`assertSafeTestDatabaseUrl`) | Yes (`assertSafeTestDatabaseUrl`) |
| Requires schema `>= 058` | Yes (`verifyDbDevBaseline(pool, { minMigration: '058' })`) | Yes (`verifyDbDevBaseline(pool, { minMigration: '058' })`) |
| `ROLLBACK` isolation | Yes (`INTENTIONAL_TEST_ROLLBACK`) | Yes (`BEGIN ... ROLLBACK`) |
| Fixture isolation | Creates own customer/location/vehicle/booking inside TX (requires 1 active BU & 1 active `car_wash` service) | Creates own notification/read rows inside TX |
| `059`/`060` schema match | N/A (Phase 1 `052`–`058`) | Applies/verifies `059` & `060` inside TX + tests `admin_notification_reads` |
