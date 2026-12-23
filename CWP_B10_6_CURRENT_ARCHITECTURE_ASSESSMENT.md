# CWP WS-B10.6 — Current Architecture Assessment

**Date (`Asia/Kolkata`):** 2026-12-23  
**Primary Source of Truth:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2  
**Assessment Scope:** Post-WS-B10.1..B10.5 codebase inspection (assessment-only; zero DB or code mutations).

---

## 1. Frontend Architecture (`admin-react/` & `staff-react/`)

| Aspect | React Admin (`/admin` → `admin-react/`) | React Staff PWA (`/staff` → `staff-react/`) |
|---|---|---|
| **Stack** | React 19, Vite 6, Tailwind v4, Wouter, TanStack Query v5 (`131` built modules, `48` source files) | React 19, Vite 6, Tailwind v4, Wouter, TanStack Query v5 (`106` built modules, `23` source files) |
| **Routes & Navigation** | `14` canonical routes across `7` groups (`Dashboard`, `Reports`, `Customers`, `Leads`, `Catalogue`, `Pricing`, `Contracts`, `Bookings`, `Routes`, `Operations`, `Staff`, `Finance`, `Payroll`, `Security`) + `/` & `/command-centre` aliases | `5` canonical routes (`/` / `/today`, `/jobs`, `/attendance`, `/profile`, plus `StaffLoginGate` & `Page Not Found`) with mobile bottom navigation |
| **Shared Utilities** | `admin-react/src/lib/dateTime.js` (`Asia/Kolkata` canonical), `apiClient.js` (`restRequest` with `401`/`403` separation, CSRF), `authContext.jsx`, `ui/*` | `staff-react/src/lib/dateTime.js` re-exports directly from `admin-react/src/lib/dateTime.js`; `apiClient.js` (`restStaffRequest`), `staffAuthContext.jsx`, `offlineStore.js`, `syncEngine.jsx`, `public/sw.js` |
| **Offline & Error States** | `ErrorBoundary`, `DatabaseUnavailableCard`, inline form/query errors, `<Dialog>` confirmations | `ErrorBoundary`, IndexedDB `cwp_staff_react_offline_v1` (`authorizedRoster`, `syncQueue`), `5xx`/`401` retry preservation, `Last synced:` |
| **Build & Typecheck** | `npm run build:admin` passes (`0` errors); no `tsconfig.json`/`jsconfig.json` in `admin-react/` | `npm run typecheck:staff` and `npm run build:staff` pass (`0` errors) |

**Frontend Gaps Observed:**
1. `admin-react/` lacks a `jsconfig.json` / `tsconfig.json` typecheck script (unlike `staff-react/`'s `npm run typecheck:staff`).
2. `admin-react/` has `2` minor non-blocking display items noted in B10.4 (`Payroll` `D-10` pending setup notice alongside seeded `₹5.00/km` row, and `Operations` `Generate Daily Jobs ({startDate})` reflecting filter `startDate`).

## 2. Backend Architecture (`server.js`, `routes/v1/*`, `services/*`, `db/*`)

- **Modular Monolith:** `server.js` delegates `/api/v1/*` to `routes/v1/router.js`, which dispatches across `15` domain routers (`auth`, `org`, `crm`, `catalogue`, `bookings`, `contracts`, `finance`, `workforce`, `payroll`, `commandCentre`, `notifications`, `geofence`, `ops`, `reports`).
- **Legacy Containment:** Retired `POST /api` action switches (`getBookings`, `generateDccDailyJobs`, etc.) and `services/dccService.js` / `loadLocalData` are removed (`404`). Remaining non-v1 endpoints in `server.js` are public/shared utilities (`/api/leads`, `/api/careers/apply`, `/api/admin/homepage-config`, `/api/indic/transliterate*`, `/health`).
- **Cross-Cutting Guards:** `router.js` centralizes `resolveAuthContext`, `verifyCsrf` (`403 CSRF_INVALID`), `requestContext` (`X-Request-Id`), structured logging (`lib/logger.js`), and `CWP_V1_PG_GUARD`.
- **Transactions & Idempotency:** `db.withTransaction` wraps multi-step financial, solar visit (`FOR UPDATE`), and contract lifecycle writes; `public.idempotency_keys` (`createPgIdempotencyStore`) protects attendance check-in/out and payments.

## 3. Database Architecture (`db/*`, `migrations/*`)

- **Canonical PostgreSQL (Neon):** `46` SQL migration files (`000_baseline.sql` + `001`–`076+`) managed via `migrations/migrate.js` with advisory lock (`742190, 1001`) and checksum ledger (`meta.schema_migrations`).
- **Connection & Pool (`db/index.js`):** `pg.Pool` (`max: PG_POOL_MAX` default `25`, `connectionTimeoutMillis: 30000`, `idleTimeoutMillis: 30000`), single transient retry on `ECONNRESET`/`ETIMEDOUT`/`EPIPE`, pooled vs unpooled derivation (`db/connectionResolver.js`).
- **Environment Safety (`lib/testDbGuard.js`, `lib/migrationSafety.js`):** Production host (`ep-round-glitter`) is blocked from local dev/test/startup auto-migrations; migrations require explicit unpooled URL (`DB_DEV_DATABASE_URL_UNPOOLED`).
- **Pending Cleanup:** `CWP_B8_5_CLEANUP_EXECUTION_PLAN.sql` (`12` 0-row legacy tables) and `staff_auth.display_pin` drop (`OPS-P1C-PIN`) remain pending owner cutover approval.
