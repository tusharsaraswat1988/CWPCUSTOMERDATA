# CWP — Production Environment Configuration Audit

**Document ID:** `CWP_PRODUCTION_ENVIRONMENT_CONFIGURATION_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Security Note:** Zero secret values, credentials, or `.env.prod*` contents were read or exposed.

---

## 1. Expected Environment Variables & Precedence

| Variable | Consumer(s) | Purpose & Behavior |
|---|---|---|
| `DATABASE_URL` | [db/connectionResolver.js](file:///d:/cwp%20customer%20data%20app/db/connectionResolver.js#L23-L24), [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js#L15), [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L198) | Primary PostgreSQL URL (`primaryUrl`). If `DATABASE_URL` is a Neon `-pooler.` host, `resolveDatabaseConfig()` automatically strips `-pooler.` to derive `directUrl` for migrations, and vice versa for `pooledUrl`. |
| `DATABASE_URL_UNPOOLED` | [db/connectionResolver.js](file:///d:/cwp%20customer%20data%20app/db/connectionResolver.js#L23-L60) | Optional explicit direct URL override (`explicitDirectUrl`). Used as `directUrl` when provided; used as fallback if `DATABASE_URL` is unset. Note: `dbConfig.host` (used by `classifyDatabaseTarget`) is `parsed.hostname` from `primaryUrl` (`DATABASE_URL`) when `DATABASE_URL` is set. |
| `NODE_ENV` | [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile#L5), [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L42-L48) | Set to `production` in `Dockerfile`. Controls `runtimeEnv === 'PRODUCTION'`. |
| `RAILWAY_ENVIRONMENT` / `RAILWAY_PROJECT_ID` / `RAILWAY_SERVICE_ID` / `RAILWAY_PUBLIC_DOMAIN` / `RAILWAY_STATIC_URL` | [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L22-L30) | Auto-injected by Railway. Controls `hostingEnv === 'RAILWAY'`. |
| `PROD_DB_HOSTS` | [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L77-L90) | Comma-separated hostnames or prefixes authorized as `PRODUCTION` DB targets. **Overrides** `defaultProdHosts` when non-empty. |
| `DEV_DB_HOSTS` | [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L81-L84) | Comma-separated hostnames or prefixes authorized as `DEVELOPMENT` DB targets. |
| `DB_ENVIRONMENT` | [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L66-L109) | Explicit classification override (`production`/`prod`, `development`/`dev`/`local`) when host/name heuristics are neutral. |
| `EXPECTED_DB_NAME` / `EXPECTED_DB_HOST` | [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L272-L289) | Optional post-connect identity guard verifying `current_database()` and `dbConfig.host` / `directUrl` hostname. |
| `AUTO_MIGRATE` | [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L191-L234), [server.js](file:///d:/cwp%20customer%20data%20app/server.js#L3069-L3087) | Controls `server_startup` auto-migration only; does **not** bypass `cli_migrate` or `BLOCKED_UNKNOWN_DATABASE_TARGET`. |
| `ADMIN_PASSWORD`, `ALLOWED_ORIGINS` | [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L299-L311) | Validated by `validateStartupConfig()` in `server.js` (logs errors if missing in `PRODUCTION`, non-fatal). |

---

## 2. Runtime Agreement & URL Handling Check

- **PostgreSQL URL Selection:** The startup logs show `database target 'neondb' (ep-sti***.c-5.ap-southeast-1.aws.neon.tech)`, confirming `resolveDatabaseConfig()` received a valid PostgreSQL URL for `neondb` on Neon (`c-5.ap-southeast-1.aws.neon.tech`).
- **Pooled vs. Unpooled Handling:** `db/connectionResolver.js` handles both `-pooler.` and direct `.neon.tech` hosts dynamically via `isPooled = parsed.hostname.includes('-pooler.')` and auto-derives the counterpart URL if `DATABASE_URL_UNPOOLED` is omitted.
- **Environment Agreement:** `NODE_ENV=production` (`runtimeEnv: PRODUCTION`) and Railway's injected variables (`hostingEnv: RAILWAY`) agree cleanly.
- **Fallback Check:** No fallback selected an unintended database target; `dbConfig.host` is the intended new Neon host (`ep-sti***`).

---

## 3. Configuration Documentation Gap

Neither [.env.example](file:///d:/cwp%20customer%20data%20app/.env.example) nor [CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md) lists `PROD_DB_HOSTS`, `DB_ENVIRONMENT`, `EXPECTED_DB_HOST`, or `EXPECTED_DB_NAME`. As a result, provisioning a fresh blank Neon database in Railway without setting `PROD_DB_HOSTS` (or `DB_ENVIRONMENT=production`) inevitably triggers `BLOCKED_UNKNOWN_DATABASE_TARGET`.
