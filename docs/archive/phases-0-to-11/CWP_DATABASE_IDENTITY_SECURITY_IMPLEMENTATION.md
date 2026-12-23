# CWP — Database Identity & Security Implementation

**Document ID:** `CWP_DATABASE_IDENTITY_SECURITY_IMPLEMENTATION`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Primary Module:** [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js)

---

## 1. Canonical Host Identity Rules

1. **Pooled/Unpooled Neon Normalization (`normalizeCanonicalDbHost`):**
   - Strips accidental credentials/ports/paths, lowercases, and normalizes `-pooler.` to `.` for `.neon.tech` hosts (matching `extractNeonBranchKey` in [lib/testDbGuard.js](file:///d:/cwp%20customer%20data%20app/lib/testDbGuard.js#L28)).
   - Both `ep-xxx-pooler.c-5.ap-southeast-1.aws.neon.tech` and `ep-xxx.c-5.ap-southeast-1.aws.neon.tech` resolve to the identical canonical host `ep-xxx.c-5.ap-southeast-1.aws.neon.tech`.
2. **Strict Canonical Hostname Equality:**
   - `classifyDatabaseTarget()` checks `list.includes(canonicalHost)` — **zero** substring `.includes()` matching, **zero** partial prefix matching.
3. **Allowlist Entry Validation (`isValidAllowlistHostname`, `parseHostAllowlist`):**
   - Rejects wildcards (`*`), whitespace, partial prefixes (e.g., `ep-gentle-`), single-label hostnames (except `localhost`), bare cloud suffixes (`neon.tech`, `aws.neon.tech`, `rds.amazonaws.com`, `supabase.co`), and `.neon.tech` entries with fewer than 4 labels.
   - `validateStartupConfig()` fails (`ok: false`) if `PROD_DB_HOSTS` or `DEV_DB_HOSTS` contains any invalid entry.
4. **Conflict Detection (`CONFLICT` -> `BLOCKED_CONFLICTING_DATABASE_IDENTITY`):**
   - If a host matches both `isKnownDevHost` (`ep-weathered-frost-bi6gwflo` or `DEV_DB_HOSTS`) and `PROD_DB_HOSTS`, it is classified as `'CONFLICT'` (`isProductionDb: false`) and hard-blocked in `evaluateMigrationPolicy()`.
5. **`DB_ENVIRONMENT` Hardening:**
   - `DB_ENVIRONMENT=production` can **no longer** promote an `UNKNOWN` or `LOCAL` host into `PRODUCTION`. Only strict canonical host allowlisting (`PROD_DB_HOSTS` / `CANONICAL_LEGACY_PROD_HOSTS`) or explicit `prod`/`production` naming tokens (excluding `isKnownDevHost`) can classify a target as `PRODUCTION`.
6. **Preserved Protections:**
   - DB-DEV (`ep-weathered-frost-bi6gwflo`) remains `DEVELOPMENT`.
   - Unrecognized hosts remain `UNKNOWN` and fail closed (`BLOCKED_UNKNOWN_DATABASE_TARGET`) with actionable guidance to configure `PROD_DB_HOSTS`.
   - Production DB targets remain hard-blocked from non-Railway/non-production runtimes (`BLOCKED_PRODUCTION_TARGET`).
