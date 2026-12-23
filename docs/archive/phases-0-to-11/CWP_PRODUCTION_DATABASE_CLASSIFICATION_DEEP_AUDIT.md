# CWP — Production Database Classification Deep Audit

**Document ID:** `CWP_PRODUCTION_DATABASE_CLASSIFICATION_DEEP_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Primary Files Audited:** [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js), [db/connectionResolver.js](file:///d:/cwp%20customer%20data%20app/db/connectionResolver.js), [lib/testDbGuard.js](file:///d:/cwp%20customer%20data%20app/lib/testDbGuard.js)

---

## 1. Complete `classifyDatabaseTarget()` Verification

`classifyDatabaseTarget(dbConfig, env)` ([lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L51-L129)) evaluates inputs in the following strict order:

1. **Unconfigured Guard (Lines 52–62):** Returns `classification: 'NONE'`, `isProductionDb: false` if `!dbConfig || !dbConfig.isConfigured`.
2. **Allowlist Construction (Lines 77–91):**
   - `prodHostAllowlist`: parsed from `env.PROD_DB_HOSTS` (comma-separated, lowercased, trimmed).
   - `devHostAllowlist`: parsed from `env.DEV_DB_HOSTS`.
   - `defaultProdHosts`: `['ep-gentle-', 'ep-round-glitter', 'ep-gen.']` (line 88).
   - `effectiveProdHosts`: `prodHostAllowlist.length > 0 ? prodHostAllowlist : defaultProdHosts` (line 89).
   - `isKnownProdHost = matchesAllowlist(effectiveProdHosts)` (line 90).
   - `isKnownDevHost = lowerHost.includes('ep-weathered-frost-bi6gwflo') || matchesAllowlist(devHostAllowlist)` (line 91).
3. **Classification Precedence (Lines 95–118):**
   - **Rule 1 (Line 100):** `if (isKnownDevHost && !matchesAllowlist(prodHostAllowlist))` -> `'DEVELOPMENT'` (`isProductionDb = false`).
   - **Rule 2 (Lines 102–104):** `else if (hasProdIndicator)` -> `'PRODUCTION'` (`isProductionDb = true`), where `hasProdIndicator` is `isKnownProdHost || /(?:^|[_-])prod(?:uction)?(?:$|[_-])/i.test(dbName) || /(?:^|[_-])prod(?:uction)?(?:$|[_-])/i.test(host)`.
   - **Rule 3 (Lines 105–107):** `else if (explicitEnv === 'production' || explicitEnv === 'prod')` -> `'PRODUCTION'` (`isProductionDb = true`).
   - **Rule 4 (Lines 108–109):** `else if (explicitEnv === 'development' || explicitEnv === 'dev' || explicitEnv === 'local')` -> `'LOCAL'` or `'DEVELOPMENT'`.
   - **Rule 5 (Lines 110–111):** `else if (host === 'localhost' || host === '127.0.0.1' || host === '::1')` -> `'LOCAL'`.
   - **Rule 6 (Lines 112–118):** `else if ((!runtimeIsProd && dbName === 'cwp_customer_db') || /(?:^|[_-])(dev|development|staging|test|local)(?:$|[_-])/i.test(dbName) || /(?:^|[_-])(dev|staging|test)(?:$|[_-])/i.test(host))` -> `'DEVELOPMENT'`.
   - **Fallback (Line 71):** `'UNKNOWN'` (`isProductionDb = false`).

---

## 2. `PROD_DB_HOSTS` Matching Semantics & Pooled/Unpooled Gap

### Current Matching Behavior
Line 87 defines:
```js
const matchesAllowlist = (list) => list.some((entry) => lowerHost === entry || lowerHost.includes(entry));
```
- This is **exact OR substring matching** (`includes`), not strict exact hostname matching.
- **Risk of broad entries:** A short substring (e.g., `ep-` or `.neon.tech`) in `PROD_DB_HOSTS` would classify *every* Neon endpoint as `PRODUCTION`.
- **Critical Pooled/Unpooled Mismatch:**  
  `db/connectionResolver.js` ([line 83](file:///d:/cwp%20customer%20data%20app/db/connectionResolver.js#L83)) sets `dbConfig.host = parsed.hostname` from `primaryUrl` (`DATABASE_URL` when set, otherwise `DATABASE_URL_UNPOOLED`).
  - If `DATABASE_URL` is a **pooled** Neon URL (`ep-sti...-pooler.c-5.ap-southeast-1.aws.neon.tech`) and `PROD_DB_HOSTS` is set to the **exact unpooled** hostname (`ep-sti....c-5.ap-southeast-1.aws.neon.tech`), then `lowerHost === entry` is `false` AND `lowerHost.includes(entry)` is **`false`** (because `-pooler` sits in the middle of `lowerHost`).
  - Conversely, if `DATABASE_URL` is **unpooled** and `PROD_DB_HOSTS` is set to the **exact pooled** hostname, `matchesAllowlist` also returns **`false`**.
  - By contrast, [lib/testDbGuard.js](file:///d:/cwp%20customer%20data%20app/lib/testDbGuard.js#L27-L29) already solves this with `extractNeonBranchKey(hostname)` (`.replace(/-pooler\./, '.')`), which normalizes both pooled and unpooled Neon hostnames to the same canonical endpoint host.

---

## 3. Environment-Variable Precedence & Safety Guarantees

| Safety Invariant | Verified Status | Mechanism in [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js) |
|---|---|---|
| **DB-DEV protection** | **Protected** | `ep-weathered-frost-bi6gwflo` and `DEV_DB_HOSTS` are evaluated at line 100 **before** `hasProdIndicator` and `DB_ENVIRONMENT=production`. |
| **UNKNOWN target protection** | **Protected** | Unrecognized hosts fall through to `'UNKNOWN'` and are hard-blocked at lines 177–187 (`BLOCKED_UNKNOWN_DATABASE_TARGET`) for both `server_startup` and `cli_migrate`. |
| **Local-to-Prod protection** | **Protected** | Lines 164–174 (`BLOCKED_PRODUCTION_TARGET`) block any `isProductionDb === true` target unless `runtimeEnv === 'PRODUCTION' && hostingEnv === 'RAILWAY'`. |
| **`DB_ENVIRONMENT=production` override scope** | **Overly Broad for non-DEV hosts** | Because `explicitEnv === 'production'` (line 105) runs *before* `localhost` (line 110) and `cwp_customer_db`/`staging` checks (lines 112–118), `DB_ENVIRONMENT=production` can override an `UNKNOWN` or `LOCAL` target into `PRODUCTION`. **Exact host allowlisting via `PROD_DB_HOSTS` is therefore strictly preferred over `DB_ENVIRONMENT=production`.** |
