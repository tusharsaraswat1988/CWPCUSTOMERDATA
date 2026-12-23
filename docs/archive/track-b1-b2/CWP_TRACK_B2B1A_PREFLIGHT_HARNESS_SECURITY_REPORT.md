# CWP Track B2B-1A — Preflight Harness Security Report

**Document ID:** `CWP_TRACK_B2B1A_PREFLIGHT_HARNESS_SECURITY_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## 1. Security Controls Enforced

1. **Zero Production Fallback:** `envValidator.js` refuses to run unless `CWP_STAGING_DATABASE_URL` is explicitly set and distinct from `DATABASE_URL`. Never reads `E:\CWP DATA APP\.env`.
2. **Independent Neon Branch Proof:** Requires `NEON_API_KEY` (verifying `name === 'staging/track-b2'` and `parent_id === 'br-icy-resonance-aoscu22e'`) or `CWP_VERIFIED_STAGING_BRANCH_ID` (`!== 'br-icy-resonance-aoscu22e'`). Never infers branch identity from `current_database()`.
3. **Read-Only Transaction + SQL Allowlist:** Every connection executes `BEGIN TRANSACTION READ ONLY`, `SET LOCAL statement_timeout`, rejects multi-statement SQL and all write/DDL/commit keywords (`INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `DROP`, `ALTER`, `CREATE`, `GRANT`, `REVOKE`, `COMMIT`, `COPY`, `CALL`), and always runs `ROLLBACK` in `finally`.
4. **Zero Migration Runner Coupling:** `migrations/migrate.js` is never imported or invoked.
5. **Secret Redaction:** `redactSecrets()` strips PostgreSQL URI credentials, `Bearer` tokens, and configured secret values from stdout, stderr, and generated JSON reports.
