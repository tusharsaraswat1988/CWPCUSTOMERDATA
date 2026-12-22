# CWP Phase B9 — WS-B9.4: Environment Configuration Contract

**Date (`Asia/Kolkata`):** 2026-12-22  
**Security Rule:** Zero actual secret values included; `.env.prod*` never read.

---

## Complete Backend & Build Environment Variable Inventory

| Variable | Req / Opt | Scope | Purpose | Safe Example Format | Secret? | Missing / Invalid Behavior |
|---|---|---|---|---|---|---|
| `NODE_ENV` | Required | Backend | Enables production cookie `Secure` flag & `CWP_V1_PG_GUARD` default | `production` | No | Defaults to non-prod behavior |
| `PORT` | Required | Backend | HTTP listen port (Railway injects automatically) | `3000` | No | Defaults to `3000` |
| `DATABASE_URL` | Required | Backend | Pooled Neon PostgreSQL connection string | `postgresql://user:***@ep-xxx-pooler.../neondb?sslmode=verify-full` | **Yes** | Server/v1 routes fail closed (`503 PG_REQUIRED` in strict mode) |
| `DATABASE_URL_UNPOOLED` | Required (Migrations) | Migrations | Direct unpooled Neon connection for `migrations/migrate.js` | `postgresql://user:***@ep-xxx.../neondb?sslmode=verify-full` | **Yes** | `migrate.js` auto-derives from `DATABASE_URL` if unset |
| `PROD_DB_HOSTS` | Required (New Prod Hosts) | Migrations / Safety | Comma-separated exact canonical production Neon hostnames (pooled/unpooled normalized) | `ep-xxx.c-5.ap-southeast-1.aws.neon.tech` | No | Unrecognized Neon hosts classify as `UNKNOWN` and block migrations |
| `EXPECTED_DB_NAME` / `EXPECTED_DB_HOST` | Recommended | Migrations | Post-connect identity guard in `migrations/migrate.js` | `neondb` / `ep-xxx.c-5.ap-southeast-1.aws.neon.tech` | No | Skips post-connect name/host assertion if unset |
| `CWP_V1_PG_GUARD` | Recommended | Backend | Prevents silent fallback to in-memory stores on `/api/v1/*` | `strict` | No | Defaults to `warn` in `production` |
| `ADMIN_PASSWORD` | Bootstrap | Backend | Legacy/bootstrap admin fallback password | `<strong-secret>` | **Yes** | DB `admin_users` `scrypt:` auth preferred |
| `ADMIN_SESSION_MAX_HOURS` | Optional | Backend | Absolute admin session TTL (hours) | `12` | No | Defaults to `12` hours |
| `ADMIN_SESSION_IDLE_MINUTES` | Optional | Backend | Idle session timeout | `60` | No | Defaults to `60` |
| `ALLOWED_ORIGINS` | Recommended | Backend | CORS/origin allowlist for production domain | `https://app.cwpdetailers.in` | No | Restricts cross-origin requests |
| `CLOUDINARY_URL` (or `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`) | Required (Media) | Backend | Staff photo proof upload storage | `cloudinary://key:secret@cloud` | **Yes** | Photo proof uploads fail closed |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional | Backend | Admin Web Push notifications | `mailto:ops@cwpdetailers.in` | **Private Key: Yes** | Push disabled if unset |
| `GEOFENCE_DEFAULT_MAX_ACCURACY_METERS`, `GEOFENCE_MAX_RADIUS_METERS`, `GEOFENCE_MAX_ACCURACY_LIMIT_METERS` | Optional | Backend | Attendance geofence bounds | `150` / `500` / `500` | No | Safe defaults in `geofenceService.js` |
| `ALLOW_INSECURE_DB_SSL` | Prohibited in Prod | Backend | Must NEVER be `true` in Production | `false` | No | Weakens TLS if `true` |

*(Frontend `admin-react` and `staff-react` bundles contain **zero** `VITE_*` server secrets; verified clean in WS-B9.4 artifact scan.)*
