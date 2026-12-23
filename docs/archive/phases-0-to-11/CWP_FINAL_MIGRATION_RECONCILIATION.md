# CWP — Final Migration Reconciliation (`001`–`060`)

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Repository Baseline:** `main` @ `8906ff5`  
**DB-B Connection Policy:** **NOT queried or modified.** All production state below is derived from verified Railway deploy logs and repository history.

---

## 1. Resolution of Reported `059` Checksum Discrepancy

| Value | What It Actually Is | Scope |
|---|---|---|
| `f732b7941a7133ce0822f588f7fd7105edf331f8a1ab50b6846f1ec91cd98284` | **Normalized LF SHA-256 checksum** of `migrations/059_admin_notifications.sql` computed by [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L65-L72) (`computeChecksums`) and recorded in `meta.schema_migrations`. | Database Migration Checksum |
| `ac7ce51` | **Git commit SHA** (`git commit ac7ce51`: *"fix(migrations): restore 059 checksum and move admin_notification_reads to 060"*). | Git Version Control |

They are **not equivalent** — one is a 64-char SHA-256 file hash of `059_admin_notifications.sql`, and the other is the 7-char Git commit ID that restored `059` to its `f0fad2b` content and moved `public.admin_notification_reads` into `060_admin_notification_reads.sql`.

---

## 2. DB-B Verified Baseline Reconciliation (`058` vs `059`)

- **Prior to `f0fad2b`:** DB-B was at baseline `058` (`058_widen_audit_logs_action.sql`).
- **After `f0fad2b`:** Railway auto-deployed `main` and executed `migrate.js`, **applying `059_admin_notifications.sql` to DB-B** and recording `version = '059'` with `checksum = 'f732b7941a7133ce0822f588f7fd7105edf331f8a1ab50b6846f1ec91cd98284'` in `meta.schema_migrations`.
- **Evidence:** The Railway deploy log from `2026-12-17 09:54:03 GMT+5:30` explicitly printed:
  `Checksum mismatch for already-applied migration 059_admin_notifications.sql (059): recorded=f732b7941a7133ce0822f588f7fd7105edf331f8a1ab50b6846f1ec91cd98284`
- **Conclusion:** **DB-B's verified current migration baseline is `059`.** Any fresh Neon branch cloned from current DB-B already has `001`–`059` applied, leaving **`060_admin_notification_reads.sql` as the only pending migration**.

---

## 3. Migration Runner & `001`–`060` Verification ([migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js))

- **Ordering & Uniqueness (`L74-L116`):** `discoverMigrations` enforces `<NNN>_<description>.sql`, rejects duplicate numeric versions, and sorts strictly ascending (`001`–`060`, 29 migration files total).
- **Checksum Verification (`L118-L144`):** `verifyAppliedMigrationChecksum` checks `rawChecksum`, `normalizedChecksum` (LF), and `crlfChecksum` (CRLF). For versions `> 048`, any drift throws `MIGRATION_CHECKSUM_MISMATCH` and refuses to start.
- **Advisory Lock (`L146-L160`):** `pg_try_advisory_lock` prevents concurrent migration races.
- **Current Key Normalized SHA-256 Checksums:**
  - `058_widen_audit_logs_action.sql`: `e38f19c850e39b6f...`
  - `059_admin_notifications.sql`: `f732b7941a7133ce0822f588f7fd7105edf331f8a1ab50b6846f1ec91cd98284` (matches DB-B recorded checksum)
  - `060_admin_notification_reads.sql`: `6a474dba2a06db6d...` (idempotent `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`)
