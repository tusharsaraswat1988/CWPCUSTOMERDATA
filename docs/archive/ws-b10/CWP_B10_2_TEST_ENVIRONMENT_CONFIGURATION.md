# CWP WS-B10.2 — Test Environment Configuration

**Date (`Asia/Kolkata`):** 2026-12-22  
**Verified DB-DEV Host:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)

---

## 1. Root Cause of `test_b9_6_workflow_assurance.js` Skip

- `test_b9_6_workflow_assurance.js` and `test_b9_7_gap_closure.js` check `db.isConfigured()` (`Boolean(process.env.DATABASE_URL)`).
- When run directly from a clean shell (`node tests/test_b9_6_workflow_assurance.js`) without manually exporting `.env` variables, `process.env.DATABASE_URL` was unset, causing `testDbDevReadOnlyConsistency()` to print `SKIP: 3. DB-DEV not configured in env` while exiting `0`.

---

## 2. Implemented Safe Loader (`lib/loadDevTestEnv.js`)

Created `lib/loadDevTestEnv.js` (`loadSafeDevTestEnv()`) and wired it into `tests/test_b9_6_workflow_assurance.js` and `tests/test_b9_7_gap_closure.js`:

1. **Precedence:** Uses already-exported `process.env.DATABASE_URL` first (if present); otherwise reads ONLY local `.env` (`DATABASE_URL`, fallback `DB_DEV_DATABASE_URL`).
2. **Production Isolation:** Never reads `.env.prod*` files, and validates every resolved URL through `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl` + `VERIFIED_DB_DEV_HOST_PREFIX = 'ep-weathered-frost-bi6gwflo'`).
3. **Write-Test Safety Preserved:** Never sets `TEST_DATABASE_URL` or `TEST_DATABASE_URL_UNPOOLED`, ensuring DB-writing suites (`test_b5_b2_security_and_tx_remediation.js` Block 9) remain blocked unless explicitly authorized.
4. **No Cross-Test Leakage:** Loader runs only inside read-only live DB-DEV integration suites and never mutates `.env` or prints secret connection strings.
5. **Verified Result:** Running `node tests/test_b9_6_workflow_assurance.js` and `node tests/test_b9_7_gap_closure.js` from a shell without pre-exported `DATABASE_URL` now executes all live DB-DEV read-only checks with `PASS` (`0` skips).
