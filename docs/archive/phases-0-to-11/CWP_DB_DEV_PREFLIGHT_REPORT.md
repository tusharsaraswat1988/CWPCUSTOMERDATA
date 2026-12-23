# CWP DB-DEV PostgreSQL Acceptance Preflight Report

**Date:** 2026-12-17  
**Target Project:** `muddy-water-04232205`  
**Target Branch:** `dev-release-verify` (`br-noisy-morning-bifzqug4`, parent: `production`)  
**Overall Preflight Status:** **PASS**

---

## 1. Environment & Endpoint Verification (Task 1)

| Check | Result | Details |
| --- | --- | --- |
| Local `.env` inspection (without exposing secrets) | **PASS** | `.env` `DATABASE_URL` and `DATABASE_URL_UNPOOLED` point to `ep-wild-wave-b3b9l7xf*.ap-southeast-1.aws.neon.tech` (`cwp_customer_db`, **DB-C**). Left untouched per strict restrictions. |
| Local `.env.test` / process env baseline | **PASS** | `.env.test` did not exist (only `.env.test.example`); `TEST_DATABASE_URL` and `TEST_DATABASE_URL_UNPOOLED` were unset globally and injected per-run for DB-DEV only. |
| `TEST_DATABASE_URL` (pooled) target | **PASS** | Host: `ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech`, Port: `5432`, Database: `neondb`, `sslmode=require&channel_binding=require`. |
| `TEST_DATABASE_URL_UNPOOLED` (direct) target | **PASS** | Host: `ep-royal-moon-bipdfo5t.c-5.ap-southeast-1.aws.neon.tech`, Port: `5432`, Database: `neondb`, `sslmode=require&channel_binding=require`. |
| Live PostgreSQL version & user | **PASS** | `PostgreSQL 18.7 (fc890652) on aarch64-unknown-linux-gnu, compiled by gcc (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0, 64-bit`, user `neondb_owner`, database `neondb`. |
| `lib/testDbGuard.js` — Permit DB-DEV | **PASS** | `assertSafeTestDatabaseUrl` permitted both pooled and unpooled DB-DEV endpoints. |
| `lib/testDbGuard.js` — Reject DB-A, DB-B, DB-C | **PASS** | Explicitly rejected `ep-gentle-flower-aoym4u09` (DB-A), `ep-round-glitter-bias6ik4` (DB-B), and `ep-wild-wave-b3b9l7xf` (DB-C) with `DB_GUARD_FORBIDDEN_TARGET`. |
| SSL certificate verification | **PASS** | `pg.Pool` configured with `ssl: { rejectUnauthorized: true }` and `sslmode=require` (which `pg-connection-string` treats as `verify-full` against Neon's TLS proxy; `ALLOW_INSECURE_DB_SSL` is not set). |
| Baseline schema guard (`verifyDbDevBaseline`) | **PASS** | `meta.schema_migrations` verified: `maxVersion = "060"`, `migrationCount = 60` (>= required `058`). |

---

## 2. Migration Reconciliation Result (Task 2)

Read-only comparison of all 29 repository SQL files (`migrations/001_brd_schema.sql` and `033`–`060`) against `meta.schema_migrations` (60 rows, `001`–`060`) on DB-DEV using `migrations/migrate.js` (`discoverMigrations` & `verifyAppliedMigrationChecksum`):

| Category | Count | Details |
| --- | --- | --- |
| `exact_match` | 14 | Includes `060_admin_notification_reads.sql` (SHA-256 `6a474dba2a06db6dbc21784dbf8a5b31844bdc245d636d9a2a8c757adbf8578c`). |
| `normalized_match` | 13 | CRLF/LF line-ending difference only; LF-normalized SHA-256 matches DB-DEV. Includes `059_admin_notifications.sql` (`f732b7941a7133ce0822f508f7fd7105edf331f8a1ab50b6846f1ec91cd98284`). |
| `known_historical_exception` | 2 | `001_brd_schema.sql` and `033_upgrade_legacy_to_brd_v1.sql` (explicitly allowlisted pre-consolidation historical checksums <= 048). |
| `mismatch` | 0 | Zero unexpected checksum drift. |
| `repo_only` (pending) | 0 | No unapplied migrations in repository. |
| `db_only` (historical 002–032) | 31 | Pre-consolidation versions `002`–`032` consolidated into `001_brd_schema.sql`. |

### Migration 059 & 060 Consistency
- `059_admin_notifications.sql`: **PASS** (`normalized_match` — LF-normalized SHA-256 matches `meta.schema_migrations`).
- `060_admin_notification_reads.sql`: **PASS** (`exact_match` — raw and LF-normalized SHA-256 match `meta.schema_migrations`).
- Neither `059` nor `060` is duplicated or renamed in `migrations/`.
- **No migrations were executed** against DB-DEV because all 60 migrations were already applied and reconciled.
