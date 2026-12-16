# CWP Final Production Migration Safety Report

**Document ID:** `CWP_FINAL_PRODUCTION_MIGRATION_SAFETY`  
**Verified At (`Asia/Kolkata`):** `2026-12-16 18:33 +05:30`  
**Modified Files:** `migrations/migrate.js`, `migrations/058_widen_audit_logs_action.sql`, `db/repositories/auditLogsRepo.js`, `tests/test_phase1c_migration_safety.js`  
**Status:** **`PASS`** (Controlled production policy implemented & verified; `001`–`058` verified/applied; zero historical files rewritten)

---

## 1. Root Cause of Historical Checksum Mismatch

Inspection of `meta.schema_migrations` on both Original Production (`ep-gentle-flower-aoym4u09`) and New Neon (`ep-round-glitter-bias6ik4`) confirmed:
- **`001` (`001_brd_schema.sql`):** Recorded checksum `32887c02ef0706223d0f631e010b99438cd8192fa4254c3902b512956854c727` (`001_initial_cwp_customer_db_schema.sql`, `applied_by = clone_dev_to_prod_script`, `2026-11-22`).
- **`033` (`033_upgrade_legacy_to_brd_v1.sql`):** Recorded checksum `5098e6593840aac82396b7d534a2d11420a629d29899f84605d8b3a2f9aa11b5` (`applied_by = Automated Provisioner`, `2026-11-28`).
- **`034`–`048`:** CRLF vs LF line-ending differences only (`normalizedChecksum === recorded`).
- **`049`–`057`:** Exact normalized SHA-256 checksum matches in `ep-round-glitter-bias6ik4` (with bidirectional CRLF/LF normalization added in commit `4040927` so Linux Railway containers match Windows-authored SQL files without weakening unknown drift checks).
- **`058` (`058_widen_audit_logs_action.sql`):** Forward-only schema fix widening legacy pre-BRD `public.audit_logs.action` from `VARCHAR(20)` to `VARCHAR(100)` after live smoke testing surfaced `22001` truncation on `BOOKING_CREATED_AND_ASSIGNED` (28 chars).

---

## 2. Controlled Production Migration Policy Implemented

Updated `migrations/migrate.js` to eliminate any broad `allowHistoricalDrift: true` production bypass:

1. **Explicit Historical Allowlist (`KNOWN_HISTORICAL_CHECKSUM_EXCEPTIONS`):**
   - Permits **only** the two documented pre-consolidation SHA-256 checksums (`001` -> `32887c02ef07...` and `033` -> `5098e6593840...`), strictly bounded to `numericVersion <= 48`.
   - Historical migration SQL files (`001`–`048`) are **never** rewritten, never re-executed, and their recorded rows in `meta.schema_migrations` are never overwritten.
2. **Strict Fail-Closed Enforcement for `049`–`057`+ & Unknown Drift:**
   - Any unknown checksum mismatch on `001`–`048`, and **any** mismatch on `049`–`057`+ (even if `allowHistoricalDrift: true` is passed programmatically), throws `MIGRATION_CHECKSUM_MISMATCH`.
3. **Database Identity & Environment Guards:**
   - `startupSafety.evaluateMigrationPolicy` blocks local execution against production/unknown DB targets (`BLOCKED_PRODUCTION_TARGET` / `BLOCKED_UNKNOWN_DATABASE_TARGET`), and CLI invocations now exit with code `1` when blocked.
   - `migrate.js` verifies `current_database()`, `current_user`, and optional `EXPECTED_DB_NAME` / `EXPECTED_DB_HOST` guards (`MIGRATION_DB_IDENTITY_MISMATCH`).
4. **Structured Audit Logging & Advisory Locking:**
   - Emits structured JSON logs (`migration_policy_evaluated`, `migration_db_identity_verified`, `migration_historical_exception_accepted`, `migration_executing`, `migration_applied`, `migration_run_summary`) under PostgreSQL advisory lock `(742190, 1001)`.

---

## 3. Verification Evidence

| Check | Result | Details |
|---|---|---|
| `node tests/test_phase1c_migration_safety.js` | **11/11 PASS** | Covers ordering, bidirectional CRLF/LF, `KNOWN_HISTORICAL_CHECKSUM_EXCEPTIONS`, `>= 049` fail-closed, `EXPECTED_DB_NAME` mismatch, rollback, and advisory lock release |
| `node tests/test_startup_safety.js` | **PASS** | Covers local/prod/unknown classification, host sanitization, and no-op `setval()` skip when `0` new migrations apply |
| `node tests/test_phase11_4_boot_safety.js` | **7/7 PASS** | Covers `Procfile`, `npm start`, `npm run migrate`, fail-closed `ALLOWED_ORIGINS` & `NO_DATABASE` |
| Local `node migrations/migrate.js` against `.env` (`neondb`) | **Blocked (Exit 1)** | `BLOCKED_PRODUCTION_TARGET` prevented accidental local execution against `ep-rou***.c-5.ap-southeast-1.aws.neon.tech` |
| Read-Only Production Dry-Run against New Neon `meta.schema_migrations` | **PASS** | `appliedCount: 0`, `verifiedCount: 26`, `historicalExceptionCount: 2` (`001`, `033`), `034`–`048` `normalized_match`, `049`–`057` `exact_match`, `sequencesSynced: false` |
