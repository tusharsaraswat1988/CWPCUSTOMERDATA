# CWP — B7-B Task 3B: Reset Execution Report

**Execution Timestamp (IST):** 2026-12-22 10:43:27 IST (Gate A) → ~10:43:55 IST (Gate B/C completion, 21s duration)  
**Target:** `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` / `neondb` (`neon.branch_id = br-fancy-darkness-bifuledy`, user `neondb_owner`)  
**Script:** `node scripts/reset_dev_db.js`  
**Status:** **PASS**

---

## 1. Gate A — Pre-Reset Verification

- `DB_DEV_DATABASE_URL_UNPOOLED` validated via `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl`).
- Retired host `ep-mute-breeze-bi93y919` absent.
- Live identity confirmed: `current_database() = neondb`, `current_user = neondb_owner`, `neon.branch_id = br-fancy-darkness-bifuledy`, TLS enabled.
- Pre-reset object counts: `meta` (1 table, 45 migration rows), `neon_auth` (9 tables), `public` (145 tables).

---

## 2. Gate B — Reset Execution

- Executed `node scripts/reset_dev_db.js` (exit code `0`, duration `21s`).
- Sanitized log summary:
  - `[Reset DB-DEV] Verified target host: ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech (db: neondb)`
  - `[Reset DB-DEV] Connected to db=neondb, user=neondb_owner`
  - `[Reset DB-DEV] Dropping public and meta schemas...`
  - `[Reset DB-DEV] Blank public schema recreated.`
- Only `public` and `meta` were dropped and recreated; `neon_auth` (9 tables) and `pg_catalog` remained untouched.
