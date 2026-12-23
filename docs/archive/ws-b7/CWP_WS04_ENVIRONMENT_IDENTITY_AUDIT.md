# CWP Workstream 04 — Environment Identity Audit

**Audit Date:** 2026-12-19  
**Workstream:** Workstream 04 — Service Consumption History & Entitlement Ledger Detail  
**Audit Classification:** **REJECTED — WRONG DATABASE USED (DB-C)**

---

## 1. Executive Summary

Forensic inspection of `.env`, test scripts, `lib/testDbGuard.js`, Neon API metadata (`neon` CLI), and live read-only PostgreSQL queries proves that the previously reported Workstream 04 verification (`CWP_SERVICE_CONSUMPTION_HISTORY_VERIFICATION_REPORT.md`) **did not execute against DB-DEV**. It executed against **DB-C** (`ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech`, `cwp_customer_db`, Neon project `royal-river-43863980`, branch `br-holy-paper-b3dsx8nf` `development`).

Furthermore, the real isolated **DB-DEV** branch (`ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech`, `neondb`, Neon project `muddy-water-04232205`, branch `br-noisy-morning-bifzqug4` `dev-release-verify`) is missing `public.entitlement_visit_events` (`TABLE_MISSING`) because migrations `061`, `062`, and `063` have not been applied to DB-DEV.

---

## 2. Sanitized Environment Variable Matrix

All sensitive values (connection strings, credentials, tokens) are redacted.

| Variable | Configured (`.env` / Process) | Host Fingerprint | Consumer | Guard Result |
|---|---|---|---|---|
| `DATABASE_URL` | Yes (`.env`), Unset in `process.env` | `ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech` (`cwp_customer_db`) | `db/index.js`, `tests/test_service_consumption_history_qa.js`, `tests/test_ws04_history_browser_e2e.js` | **BLOCKED** by `lib/testDbGuard.js` (`DB_GUARD_FORBIDDEN_TARGET`: DB-C); **NOT CHECKED** by WS-04 tests |
| `DATABASE_URL_UNPOOLED` | Yes (`.env`), Unset in `process.env` | `ep-wild-wave-b3b9l7xf.c-4.ap-southeast-1.aws.neon.tech` (`cwp_customer_db`) | `db/connectionResolver.js` | **BLOCKED** by `lib/testDbGuard.js` (`DB_GUARD_FORBIDDEN_TARGET`: DB-C) |
| `.env.prod.env` `DATABASE_URL` | Yes (`.env.prod.env`) | `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech` (`neondb`) | Archived production config | **BLOCKED** by `lib/testDbGuard.js` (`DB_GUARD_FORBIDDEN_TARGET`: DB-A) |
| `TEST_DATABASE_URL` | No (Unset in `.env`, `.env.local` absent, unset in `process.env`) | N/A | `tests/test_phase1_pg_integration.js`, `tests/test_phase2_pg_integration.js` | `DB_DEV_NOT_CONFIGURED` if `.env` absent; falls back to `.env` `DATABASE_URL` (DB-C) -> **BLOCKED** |
| `TEST_DATABASE_URL_UNPOOLED` | No (Unset) | N/A | `lib/testDbGuard.js` | N/A |

---

## 3. Database Connection Path Trace

1. **WS-04 QA & Browser E2E (`tests/test_service_consumption_history_qa.js`, `tests/test_ws04_history_browser_e2e.js`):**
   - Both scripts manually parse `../.env` into `process.env` (lines 11–22 and 16–27 respectively) if keys are not already set.
   - Neither script reads `TEST_DATABASE_URL`.
   - Neither script invokes `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl` or `verifyDbDevBaseline`).
   - Both scripts require `../db` (`db/index.js`), which calls `resolveDatabaseConfig(process.env.DATABASE_URL, process.env.DATABASE_URL_UNPOOLED)` in `db/connectionResolver.js` and creates a `pg.Pool` to `ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech` (`cwp_customer_db`, DB-C).
2. **Phase 1 / Phase 2 PG Integration (`tests/test_phase1_pg_integration.js`, `tests/test_phase2_pg_integration.js`):**
   - Both scripts call `readEnvDatabaseUrl()` (`TEST_DATABASE_URL` -> `DATABASE_URL` -> `.env` `DATABASE_URL`).
   - Both scripts call `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl` and `verifyDbDevBaseline`), which rejects `ep-wild-wave-b3b9l7xf` as `DB-C (Stale Local Branch, schema 046)` and exits with code `2` (`BLOCKED`).

---

## 4. Authoritative Neon & PostgreSQL Identity Verification

Verified via authenticated `neon` CLI (`neon projects list`, `neon branches list`, `neon api .../endpoints`, `neon api .../databases`) and read-only PostgreSQL queries.

### 4.1 DB-DEV Identity Table (Expected vs Actual)

| Identity Field | Expected DB-DEV | Actual Result (Neon API + Read-Only SQL) | Verified |
|---|---|---|---|
| Neon Project ID | `muddy-water-04232205` | `muddy-water-04232205` (`CWP MINOR APP PROD DB`) | **YES** |
| Branch Name | `dev-release-verify` | `dev-release-verify` (parent: `br-nameless-sunset-bixv48r9` / `production`) | **YES** |
| Branch ID | `br-noisy-morning-bifzqug4` | `br-noisy-morning-bifzqug4` | **YES** |
| Database | `cwp_customer_db` | `neondb` (user: `neondb_owner`) | **MISMATCH** (`neondb`, not `cwp_customer_db`) |
| Host Fingerprint | `ep-royal-moon-bipdfo5t` | `ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech` (direct: `ep-royal-moon-bipdfo5t.c-5.ap-southeast-1.aws.neon.tech`) | **YES** |
| PostgreSQL | `18.7` | `18.7 (fc890652)` | **YES** |

### 4.2 Complete Neon Environment Map

| Env | Neon Project ID | Branch Name (ID) | Endpoint Prefix | Database | Max Migration in `meta.schema_migrations` |
|---|---|---|---|---|---|
| **DB-A** | `tiny-band-64812059` | `production` (`br-icy-resonance-aoscu22e`, archived) | `ep-gentle-flower-aoym4u09` | `neondb` | Frozen source (048) |
| **DB-B** | `muddy-water-04232205` | `production` (`br-nameless-sunset-bixv48r9`) | `ep-round-glitter-bias6ik4` | `neondb` | Live production |
| **DB-DEV** | `muddy-water-04232205` | `dev-release-verify` (`br-noisy-morning-bifzqug4`) | `ep-royal-moon-bipdfo5t` | `neondb` | `064` (61 rows: `001`–`060`, `064`; **missing `061`–`063`**) |
| **DB-C** | `royal-river-43863980` | `development` (`br-holy-paper-b3dsx8nf`) | `ep-wild-wave-b3b9l7xf` | `cwp_customer_db` | `046` (15 rows) |

---

## 5. Dataset Fingerprint Comparison (Read-Only)

| Table | WS-04 Report Claimed (as "DB-DEV") | Actual DB-C (`ep-wild-wave-b3b9l7xf`) | Actual DB-DEV (`ep-royal-moon-bipdfo5t`) | Classification |
|---|---:|---:|---:|---|
| `booking_consumables` | 258 | **258** | 88 | Exact match to **DB-C**; Different on DB-DEV |
| `service_jobs` | 108 | **108** | 9 | Exact match to **DB-C**; Different on DB-DEV |
| `dcc_daily_jobs` | 625 | **625** | 870 | Exact match to **DB-C**; Different on DB-DEV |
| `audit_logs` | 1,378 | **1,378** | 192 | Exact match to **DB-C**; Different on DB-DEV |
| `entitlement_visit_events` | 0 | **0** | **TABLE_MISSING** | Exact match to **DB-C**; **Table missing on DB-DEV** |
| `slot_reservations` | — | 0 | 0 | Exists on both |
| `meta.schema_migrations` | — | 15 rows (max `046`) | 61 rows (max `064`, missing `061`–`063`) | DB-C is stale `046`; DB-DEV is `060`+`064` |

---

## 6. Historical Test Execution Evidence & Identity Discrepancy

- **Evidence:** `CWP_SERVICE_CONSUMPTION_HISTORY_VERIFICATION_REPORT.md` line 5 states:
  `Database Host Verified: ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech (cwp_customer_db)`
- **Source of Output:** `tests/test_service_consumption_history_qa.js` line 143 logs `DB-DEV Host Verified: ${u.hostname} (${u.pathname.replace('/', '')})` directly from `process.env.DATABASE_URL`, which was loaded from `.env` (DB-C).
- **Conclusion:** The WS-04 verification report mislabeled **DB-C** (`ep-wild-wave-b3b9l7xf`) as **DB-DEV** (`dev-release-verify` / `br-noisy-morning-bifzqug4`). All 5 dataset counts in the WS-04 report match DB-C to the exact row.
