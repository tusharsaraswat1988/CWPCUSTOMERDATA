# CWP — Migration Sequence Blank Database Audit (000–075)

**Document ID:** `CWP_MIGRATION_SEQUENCE_BLANK_DATABASE_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Files Audited:** [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js), `migrations/000_baseline.sql` through `migrations/075_b6_fuel_claims.sql` (45 SQL files total)

---

## 1. How `migrate.js` Provisions a Blank Database

In [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L306-L353):
1. Creates `meta.schema_migrations` if absent (lines 291–300).
2. Queries `SELECT COUNT(*)::int AS cnt FROM meta.schema_migrations` (line 306).
3. When `existingMigrationCount === 0` (blank database):
   - Executes `000_baseline.sql` inside a single `BEGIN ... COMMIT` transaction (lines 311–349).
   - Records `'000'` AND pre-marks `'001'` through `'066'` in `meta.schema_migrations` (`ON CONFLICT (version) DO NOTHING`) using their local `rawChecksum` values (lines 322–337).
   - **Result:** `001`–`066` are **not** executed individually on a blank database because `000_baseline.sql` already represents the consolidated schema through `066`.
4. Executes `067` through `075` sequentially, each in its own `BEGIN ... COMMIT` transaction, recording `rawChecksum` in `meta.schema_migrations` (lines 354–410).

---

## 2. Audit of `000_baseline.sql` and `067`–`075`

| Migration Range | Blank-DB Designed? | Idempotent? | Assumes Existing Prod Records? | Destructive Ops (`DROP TABLE` / `TRUNCATE` / `DELETE`)? |
|---|---|---|---|---|
| `000_baseline.sql` | **Yes** (consolidated schema through `066`) | **Yes** (`CREATE TABLE IF NOT EXISTS`, guarded constraints) | **No** (0 `INSERT`, 0 `UPDATE`, 0 `DELETE`) | **No** (0 `DROP TABLE`, 0 `TRUNCATE`, 0 `DELETE`) |
| `001`–`066` | Skipped on blank DB (`migrate.js` line 329) | N/A on blank DB (`047` has `DELETE` for legacy reconciliation, never run on blank DB) | N/A on blank DB | N/A on blank DB |
| `067_catalogue_solar_price_book.sql` | **Yes** | **Yes** (`ADD COLUMN IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`) | **No** | **No** (constraint drops only) |
| `068_catalogue_version_unique.sql` | **Yes** | **Yes** (`DO $$` / `IF NOT EXISTS`) | **No** | **No** |
| `069_b3_catalogue_versioning_and_archive.sql` | **Yes** | **Yes** (`ADD COLUMN IF NOT EXISTS`, `WHERE NOT EXISTS`, `CREATE UNIQUE INDEX IF NOT EXISTS`) | **No** (`UPDATE`/`INSERT ... SELECT` affect 0 rows safely on empty tables) | **No** |
| `070`–`075` | **Yes** | **Yes** (`IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS`, `CREATE OR REPLACE FUNCTION`) | **No** | **No** (only `DROP CONSTRAINT IF EXISTS` and `ALTER COLUMN booking_id DROP NOT NULL` in `071`/`074`) |

---

## 3. Migration Tracking & Sequence Synchronization Reliability

- **Tracking Reliability:** `meta.schema_migrations` stores `version` (PK), `name`, `checksum` (SHA-256), `applied_by`, and `applied_at`. Advisory lock `(742190, 1001)` prevents concurrent runners ([migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L146-L167)). Checksum verification (`verifyAppliedMigrationChecksum`, lines 118–144) enforces strict immutability for `>= 049` and detects drift on subsequent restarts.
- **Sequence Synchronization (`syncSequences`):**
  - Implemented as a separate function ([lines 457–487](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L457-L487)).
  - Has **no** standalone CLI entrypoint; it only runs inside `runMigration()` when `appliedCount > 0 || env.FORCE_SYNC_SEQUENCES === 'true'` ([line 413](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L413)).
  - On a blank database, `appliedCount > 0` during initial provisioning, so `syncSequences()` runs once safely (`GREATEST(COALESCE(MAX(col), 1), 1)`), and is skipped on all subsequent restarts when `appliedCount === 0`.
