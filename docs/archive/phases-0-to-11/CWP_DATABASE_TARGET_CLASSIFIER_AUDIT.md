# CWP — Database Target Classifier Audit

**Document ID:** `CWP_DATABASE_TARGET_CLASSIFIER_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Primary File Audited:** [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js)  
**Supporting File Audited:** [db/connectionResolver.js](file:///d:/cwp%20customer%20data%20app/db/connectionResolver.js)

---

## 1. How `classifyDatabaseTarget()` Works

`classifyDatabaseTarget(dbConfig, env)` in [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L51-L129) classifies a resolved database target into one of `NONE`, `PRODUCTION`, `DEVELOPMENT`, `LOCAL`, or `UNKNOWN`:

| Priority | Condition ([lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L77-L118)) | Resulting Classification | `isProductionDb` |
|---|---|---|---|
| 0 | `!dbConfig || !dbConfig.isConfigured` | `NONE` | `false` |
| 1 | `isKnownDevHost && !matchesAllowlist(prodHostAllowlist)` (matches `ep-weathered-frost-bi6gwflo` or `DEV_DB_HOSTS`) | `DEVELOPMENT` | `false` |
| 2 | `hasProdIndicator`: `isKnownProdHost` (matches `PROD_DB_HOSTS` if non-empty, else `defaultProdHosts`) OR `prod`/`production` token in `dbName` or `host` | `PRODUCTION` | `true` |
| 3 | `DB_ENVIRONMENT` is `'production'` or `'prod'` | `PRODUCTION` | `true` |
| 4 | `DB_ENVIRONMENT` is `'development'`, `'dev'`, or `'local'` | `DEVELOPMENT` / `LOCAL` | `false` |
| 5 | `host` is `localhost`, `127.0.0.1`, or `::1` | `LOCAL` | `false` |
| 6 | `(!runtimeIsProd && dbName === 'cwp_customer_db')` OR `dev`/`development`/`staging`/`test`/`local` token in `dbName` or `host` | `DEVELOPMENT` | `false` |
| Fallback | None of the above matched | `UNKNOWN` | `false` |

---

## 2. Why the New Blank Production Neon Endpoint Classified as `UNKNOWN`

For the new Railway Production target (`ep-sti***.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`):

1. **Hardcoded `defaultProdHosts` Allowlist:**  
   Line 88 defines:
   ```js
   const defaultProdHosts = ['ep-gentle-', 'ep-round-glitter', 'ep-gen.'];
   ```
   These entries correspond to legacy Neon endpoints (`ep-gentle-flower-aoym4u09` / DB-A, `ep-round-glitter-bias6ik4` / DB-B). The new blank Production Neon endpoint (`ep-sti***`) does not match any of these prefixes.
2. **`PROD_DB_HOSTS` Not Set:**  
   Because `env.PROD_DB_HOSTS` is unset in Railway, `effectiveProdHosts` falls back to `defaultProdHosts`.
3. **Database Name & Hostname Heuristics:**  
   - `dbName` is `neondb` (Neon's default database name, shared across dev and prod). Line 94 explicitly forbids classifying as `PRODUCTION` solely because `dbName === 'neondb'`.
   - `host` is `ep-sti***.c-5.ap-southeast-1.aws.neon.tech`, which contains no `prod` or `production` token.
4. **`DB_ENVIRONMENT` Not Set:**  
   `env.DB_ENVIRONMENT` is unset, so the explicit override branch (lines 105-107) does not fire.

Consequently, `classification` remains `'UNKNOWN'` and `isProductionDb` remains `false`.

---

## 3. Security Assessment of Classifier Design

- **Why `UNKNOWN` blocking exists:** Blocking `UNKNOWN` targets (lines 177-187) prevents accidental migrations against unverified/unclassified cloud databases in both local and production environments. Changing `UNKNOWN` to `PRODUCTION` or removing the `UNKNOWN` block would be unsafe.
- **Why `PROD_DB_HOSTS` is the intended mechanism:** When `PROD_DB_HOSTS` is set to the exact production Neon hostname (or endpoint prefix), `effectiveProdHosts` uses `PROD_DB_HOSTS` **instead of** `defaultProdHosts` (line 89), which both authorizes the new production database and de-authorizes legacy `ep-gentle-` / `ep-round-glitter` hosts.
- **Gaps identified in the classifier & diagnostics:**
  1. `PROD_DB_HOSTS` and `DB_ENVIRONMENT` are undocumented in `.env.example` and `CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md`.
  2. The `BLOCKED_UNKNOWN_DATABASE_TARGET` reason string does not mention `PROD_DB_HOSTS` or `DB_ENVIRONMENT`, making the block opaque to operators.
  3. `defaultProdHosts` relies on legacy hardcoded prefixes (`ep-gentle-`, `ep-gen.`) that do not scale to newly provisioned Neon endpoints.
