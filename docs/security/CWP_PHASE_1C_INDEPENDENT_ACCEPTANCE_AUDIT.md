# CWP Phase 1C — Independent Acceptance Audit

**Verdict:** `ACCEPTED — PHASE 1C READY FOR PRODUCTION SCHEMA COMPARISON`

---

## 1. Git & Change Boundaries

- **Branch:** `feat/phase-1b-financial-integrity`
- **HEAD / Base Commit:** `2fc70e3436100ebd8aa1b8e156500d586635a23c` (Phase 1A commit)
- **Phase 1B Changes (Already Accepted):** `db/repositories/bookingsRepo.js`, `db/repositories/catalogRepo.js`, `db/repositories/paymentsRepo.js`, `public/admin-v2/index.html`, `public/admin-v2/js/v2-bookings.js`, `public/admin-v2/js/v2-payments.js`, `server.js`, `services/bookingService.js`, `services/offlineSyncService.js`, `services/paymentService.js`, `tests/test_phase1b_financial_integrity.js`.
- **Phase 1C Changes (Audited Here):**
  - Modified: `migrations/migrate.js`, `lib/startupSafety.js`, `tests/test_startup_safety.js`.
  - Added: `lib/schemaPreflight.js`, `tests/test_phase1c_migration_safety.js`, `docs/security/CWP_PHASE_1C_SCHEMA_COMPATIBILITY_PREFLIGHT_REPORT.md`, `docs/security/CWP_PHASE_1C_MIGRATION_RUNNER_IMPLEMENTATION_REPORT.md`, `docs/security/CWP_PHASE_1C_MIGRATION_RUNNER_TIMELINE.md`.
- **Migration SQL Diff (`git diff --name-only HEAD -- migrations/*.sql`):** `0` files.
- **Scope Compliance:** Zero DDL/DML executed, zero production/staging DB access, zero commits/pushes/merges, zero code or test edits during this audit, and Phase 1A/1B protections remain intact.

---

## 2. Migration Runner (`migrations/migrate.js`) & Advisory Lock Audit

- **Filename & Ordering:** `MIGRATION_FILENAME_RE` (`/^\d{3,}_[a-z0-9_]+\.sql$/i`) rejects malformed filenames; `discoverMigrations` rejects duplicate exact and numeric versions and sorts deterministically by numeric version.
- **Checksum & Drift Protection:** `computeChecksums` computes raw SHA-256 and LF-normalized SHA-256. `verifyAppliedMigrationChecksum` warns on CRLF/LF-only difference without rewriting `meta.schema_migrations`, and fails closed (`MIGRATION_CHECKSUM_MISMATCH`) on real SQL content drift. `ON CONFLICT DO UPDATE` was removed from `INSERT INTO meta.schema_migrations`.
- **Execution & Failure Handling:** Each unapplied migration executes inside `BEGIN ... COMMIT` with `ROLLBACK` on error; failed migrations are not recorded in `meta.schema_migrations` and halt execution immediately.
- **Advisory Lock:** `acquireAdvisoryLock` uses session-level `pg_try_advisory_lock(742190, 1001)` with bounded `timeoutMs` (`MIGRATION_LOCK_TIMEOUT` — no indefinite silent waiting). `releaseAdvisoryLock` runs in `finally` before `client.end()`, logging any unlock failure without masking primary errors.

---

## 3. Startup & Environment Safety Audit

- **`lib/startupSafety.js`:**
  - `cwp_customer_db` is no longer classified as `DEVELOPMENT` when `NODE_ENV=production` or `RAILWAY_ENVIRONMENT=production`.
  - Missing or ambiguous `NODE_ENV` (`BLOCKED_AMBIGUOUS_RUNTIME`) and `UNKNOWN` DB targets (`BLOCKED_UNKNOWN_DATABASE_TARGET`) fail closed in all runtimes.
  - `server_startup` requires explicit `AUTO_MIGRATE=true` even in production (`DISABLED_BY_DEFAULT` otherwise).
- **Call Sites:** `server.js:10669-10695` (`server_startup`) and `scripts/rebuild_brd_schema.js` (`cli_rebuild`) both route through `evaluateMigrationPolicy`; structured logs omit all credentials.

---

## 4. Schema Compatibility Preflight Audit

- **`lib/schemaPreflight.js` & Report:**
  - Discovers all `17` repository `.sql` migrations (`001`, `033`–`048`), extracts `44` expected tables and `1` view (`v_payments_effective`), and identifies `subscriptions` and `subscription_vehicles` as repo-referenced tables absent from `migrations/*.sql`.
  - Strictly non-destructive (`0` DB connections in static mode) and explicitly states that fresh live production schema comparison remains pending separate authorization.

---

## 5. Findings Register

| ID | Severity | File / Line | Finding | Evidence | Required Action |
|---|---|---|---|---|---|
| `F-P1C-01` | `LOW` | `lib/schemaPreflight.js:16-55` | Static SQL extractor uses regex for `CREATE TABLE`, `ALTER TABLE ... ADD COLUMN`, and `CREATE VIEW`; would not parse `DROP`/`RENAME` or dynamic `DO $$` DDL. | Covers all `44` tables and `1` view in current `migrations/*.sql`; live DB preflight uses `information_schema.columns`. | None required for Phase 1C; document limitation. |
| `F-P1C-02` | `INFORMATIONAL` | `tests/test_phase1c_migration_safety.js` | Advisory lock contention and partial-failure rollback tests run against mocked `pg` clients (`DATABASE_URL=''`) per zero-shared-DB rule. | Mock tests verify bounded timeout, `ROLLBACK`, and `finally` unlock; live PostgreSQL lock behavior requires isolated staging verification. | Exercise on isolated staging DB when authorized. |
| `F-P1C-03` | `INFORMATIONAL` | `docs/security/CWP_PHASE_1C_SCHEMA_COMPATIBILITY_PREFLIGHT_REPORT.md` | Static preflight does not establish live production schema compatibility; `AUTH-PROD-READ` is historical (`2026-12-15`). | Report explicitly classifies live production comparison as pending separate authorization. | Run authorized read-only production preflight next. |

---

## 6. Test Execution Results

| Command | Result | Exit Code |
|---|---|---|
| `node tests/test_phase1c_migration_safety.js` | `8 passed, 0 failed` | `0` |
| `node tests/test_startup_safety.js` | Passed | `0` |
| `node tests/test_connection_resolver.js` | `7/7` passed | `0` |
| `node tests/test_phase1b_financial_integrity.js` | `13 passed, 0 failed` | `0` |
| `node tests/test_phase1a_security.js` | `25 passed, 0 failed` | `0` |

---

## 7. Chronological Audit Summary

- `02:03:00 +05:30`: Verified branch `feat/phase-1b-financial-integrity`, `HEAD` `2fc70e3436100ebd8aa1b8e156500d586635a23c`, Phase 1B vs Phase 1C boundaries, and `0` `.sql` diffs.
- `02:06:00 +05:30`: Audited `migrations/migrate.js`, advisory lock lifecycle, `lib/startupSafety.js`, startup call sites, and `lib/schemaPreflight.js`.
- `02:10:00 +05:30`: Executed all 5 test suites (`exit 0`) and finalized audit timeline and acceptance report.

---

## 8. Final Verdict

`ACCEPTED — PHASE 1C READY FOR PRODUCTION SCHEMA COMPARISON`
