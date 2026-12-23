# CWP — Final Database Identity Acceptance

**Document ID:** `CWP_FINAL_DATABASE_IDENTITY_ACCEPTANCE`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**File Audited:** [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js)  
**Acceptance Status:** **CONDITIONAL FAIL — NAMING TOKEN BYPASS PRESENT (`hasProdToken`)**

---

## 1. Security Verification Matrix

| Check | Status | Evidence in [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js) |
|---|---|---|
| Canonical hostname normalization (`-pooler.` -> `.`) | **PASS** | `normalizeCanonicalDbHost()` strips credentials/port/path, lowercases, and normalizes `-pooler.` for `.neon.tech`. |
| Allowlist parsing & validation | **PASS** | `parseHostAllowlist()` + `isValidAllowlistHostname()` reject wildcards (`*`), partials, bare suffixes (`neon.tech`), and `<4`-label `.neon.tech` hosts. |
| Strict canonical hostname equality | **PASS** | `matchesCanonical = (list) => Boolean(canonicalHost) && list.includes(canonicalHost)`. |
| Conflicting Production & Development identities | **PASS** | `hasIdentityConflict = isKnownDevHost && isExplicitProdHost` -> `CONFLICT` -> `BLOCKED_CONFLICTING_DATABASE_IDENTITY`. |
| DB-DEV protection (`ep-weathered-frost-bi6gwflo`) | **PASS** | Evaluated before any production indicator; cannot be overridden to `PRODUCTION` without triggering `CONFLICT`. |
| Unknown target rejection | **PASS** | Unrecognized hosts fall through to `UNKNOWN` -> `BLOCKED_UNKNOWN_DATABASE_TARGET`. |
| Runtime environment verification | **PASS** | `classifyRuntimeEnvironment()` and `classifyHostingEnvironment()` remain independent of DB target classification. |
| Post-connection identity verification | **PASS** | `EXPECTED_DB_NAME` & `EXPECTED_DB_HOST` enforced in [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L272-L289). |
| **Naming tokens cannot substitute for explicit Production authorization** | **FAIL** | Lines 139–149 (`hasProdToken`) classify any database with `prod`/`production` in `dbName` or `host` as `PRODUCTION` **without** `PROD_DB_HOSTS` authorization! |

---

## 2. Exact Finding

At [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L139-L149):
```js
const hasProdToken =
  /(?:^|[_-])prod(?:uction)?(?:$|[_-])/i.test(dbName) ||
  /(?:^|[_-])prod(?:uction)?(?:$|[_-])/i.test(host);
...
} else if (isKnownProdHost || hasProdToken) {
  classification = 'PRODUCTION';
  isProductionDb = true;
}
```
If an unapproved Neon branch or database is named `prod` or `ep-test-prod-1.c-5.ap-southeast-1.aws.neon.tech`, `hasProdToken` classifies it as `PRODUCTION` and allows `cli_migrate` on Railway **even if `PROD_DB_HOSTS` is unset or points to a different host**.

**Required Fix:** Remove `hasProdToken` from `PRODUCTION` authorization (or restrict `PRODUCTION` classification strictly to `isKnownProdHost`: `PROD_DB_HOSTS` when configured, or `CANONICAL_LEGACY_PROD_HOSTS` when `PROD_DB_HOSTS` is unset).
