# CWP Phase 11.3 Environment Variable Inventory

**Document ID:** `CWP_PHASE_11_3_ENVIRONMENT_VARIABLE_INVENTORY`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Source:** `.env.example` and `process.env.*` references in `server.js`, `db/*.js`, `lib/*.js`, `services/*.js` (Zero actual secret files inspected).

---

## 1. Complete Variable Inventory

| Variable | Purpose | Req / Opt | Secret? | Safe Example | Missing Behaviour |
|---|---|---|---|---|---|
| `PORT` | HTTP server listen port | Optional (default `3000`) | No | `3000` | Defaults to `3000` |
| `NODE_ENV` | Runtime mode (`production`, `test`) | Required in prod | No | `production` | Enables fail-closed `ALLOWED_ORIGINS` & prod safety |
| `DATABASE_URL` | Primary PostgreSQL/Neon connection URL | Required for PG | **Secret** | `postgresql://user:pass@ep-host-pooler.neon.tech/db?sslmode=require` | Falls back to unconfigured / `local_data.json` |
| `DATABASE_URL_UNPOOLED` | Direct non-pooler PG URL override | Optional | **Secret** | `postgresql://user:pass@ep-host.neon.tech/db?sslmode=require` | Auto-derived from `DATABASE_URL` by `connectionResolver` |
| `DB_PROVIDER` | Explicit DB provider hint | Optional | No | `neon` | Auto-detected from URL |
| `USE_UNPOOLED` | Force unpooled connection | Optional | No | `false` | Uses pooled runtime connection |
| `ALLOW_INSECURE_DB_SSL` | Allow self-signed DB SSL (non-prod only) | Optional | No | `false` | Enforces strict SSL |
| `ADMIN_PASSWORD` | Environment-only Admin login password | **Required** | **Secret** | `<strong-admin-password>` | Admin login disabled (`adminConfigured: false`) |
| `ADMIN_SESSION_IDLE_MINUTES` | Admin idle timeout | Optional (default `30`) | No | `30` | Defaults to 30 min |
| `ADMIN_SESSION_MAX_HOURS` | Admin absolute session TTL | Optional (default `12`) | No | `12` | Defaults to 12 hours |
| `ALLOWED_ORIGINS` | Comma-separated CORS/CSRF allowed origins | **Required in prod** | No | `https://cwpdata.up.railway.app` | **Fail-closed in prod** (cross-origin rejected) |
| `CUSTOM_DOMAIN` | Canonical domain reported by `/health` | Optional | No | `cwpdata.up.railway.app` | Uses default domain |
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` / `CLOUDINARY_URL` | Proof/selfie/KYC media CDN | Optional (prod recommended) | **Secret** | `cloudinary://<key>:<secret>@<cloud>` | Local `/uploads/` storage only |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Admin web-push notifications | Optional | **Secret** (Private) | `mailto:ops@example.com` | Auto-generates local scratch keys if unset |
| `GOOGLE_MAPS_API_KEY` | Admin Fleet Tracking Google Maps JS | Optional | **Secret** | `<maps-api-key>` | Falls back to Leaflet/OpenStreetMap |
| `DATA_FILE` | Override path for `local_data.json` | Optional | No | `local_data.json` | Uses default `./local_data.json` |

## 2. Configuration Discrepancies Identified
1. `.env.example` lists `RAILWAY_PUBLIC_DOMAIN`, which is **unused** in application code (`CUSTOM_DOMAIN` is used instead).
2. `.env.example` is **missing** `ALLOWED_ORIGINS` (required fail-closed in production) and `VAPID_*` / `ADMIN_SESSION_*` variables.
