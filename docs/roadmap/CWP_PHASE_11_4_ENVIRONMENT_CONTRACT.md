# CWP Phase 11.4 Environment Variable Contract

**Document ID:** `CWP_PHASE_11_4_ENVIRONMENT_CONTRACT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Related:** `docs/roadmap/CWP_PHASE_11_3_ENVIRONMENT_VARIABLE_INVENTORY.md`, `.env.example`

---

## 1. Verification of Key Variables

| Variable | Usage Verified In Source | Classification | Default / Missing Behaviour |
|---|---|---|---|
| `ALLOWED_ORIGINS` | `services/securityPolicyService.js` | **Required in production** | Fail-closed in production; wildcard `*` rejected by `validateStartupConfig` |
| `RAILWAY_PUBLIC_DOMAIN` | `server.js:94`, `services/seoConfig.js:7`, `lib/startupSafety.js:27,238` | **Optional (Used)** | Falls back to `CUSTOM_DOMAIN` or `'cwpdetailers.in'` |
| `CUSTOM_DOMAIN` | `server.js:94`, `services/seoConfig.js:7`, `lib/startupSafety.js:239` | **Optional** | Overrides `RAILWAY_PUBLIC_DOMAIN` when set |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | `services/adminPushService.js` | **Optional (Admin Push)** | Auto-generates local scratch keys if unset |
| `ADMIN_SESSION_IDLE_MINUTES` / `ADMIN_SESSION_MAX_HOURS` | `services/adminSecurityService.js` | **Optional** | Defaults to `30` minutes idle, `12` hours max |
| `ADMIN_PASSWORD` | `server.js`, `services/adminSecurityService.js` | **Required for Admin login** | Admin login disabled; `validateStartupConfig` flags missing in production without printing values |
| `DATABASE_URL` | `db/connectionResolver.js`, `db/index.js` | **Required for PG** | Offline/test mode degrades cleanly; PG endpoints fail closed |

## 2. `.env.example` Alignment
- Updated `.env.example` with documented placeholder values for `ALLOWED_ORIGINS`, `CUSTOM_DOMAIN`, `ADMIN_SESSION_IDLE_MINUTES`, `ADMIN_SESSION_MAX_HOURS`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `DB_PROVIDER`, `USE_UNPOOLED`, `ALLOW_INSECURE_DB_SSL`, and `DATA_FILE`, while retaining `RAILWAY_PUBLIC_DOMAIN`.
