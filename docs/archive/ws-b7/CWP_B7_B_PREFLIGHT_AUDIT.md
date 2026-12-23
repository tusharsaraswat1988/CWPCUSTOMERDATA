# CWP — B7-B: Blank DB-DEV Initialization Rehearsal — Preflight Audit

**Date:** 2026-12-22  
**Scope:** Preparation & Verification Only (Zero DDL/DML executed; Production, `.env.prod*`, Railway, Google Sheets, and all databases untouched)  
**Verdict:** **READY WITH REMEDIATIONS REQUIRED**

---

## 1. Executive Summary

A read-only preflight audit was conducted across the repository, `.env` configuration, `migrations/migrate.js`, `migrations/000_baseline.sql` through `075_b6_fuel_claims.sql`, `scripts/reset_dev_db.js`, `scripts/seed_dev_db.js`, `server.js`, `db/`, `lib/`, and `/api/v1/*` routers.

### Key Findings
1. **Git Baseline (Verified Fact):** Branch `main` is clean (`nothing to commit, working tree clean`), synced with `origin/main` at commit `1d54015` (following `d160ff3` B5–B7 & legacy retirement).
2. **DB-DEV Identity Mismatch in `.env` (Blocker for Reset/Seed):**
   - `DATABASE_URL` in `.env` points to the verified DB-DEV host `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`).
   - However, `DB_DEV_DATABASE_URL`, `TEST_DATABASE_URL`, and `DB_DEV_DATABASE_URL_UNPOOLED` in `.env` still point to the **retired legacy dev host** `ep-mute-breeze-bi93y919` (`neondb`), and `DATABASE_URL_UNPOOLED` is absent.
   - Because `scripts/reset_dev_db.js` and `scripts/seed_dev_db.js` enforce `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl` + `ep-weathered-frost-bi6gwflo` check), executing them with the current `.env` will **fail closed** (`BLOCKED`).
3. **Migration System (Verified Ready):** `migrations/migrate.js` + `000_baseline.sql` (schema at 066) + `067`–`075` are clean, additive, transactional, advisory-locked, and reproducible from a genuinely blank `public` schema with no hardcoded data assumptions.
4. **Deterministic Seed Script (`scripts/seed_dev_db.js`) (Verified with Gaps):**
   - Seeds deterministic UUIDs for BUs, cities, zones, `admin_users`, `staff`, `customers`, `service_locations`, `vehicles`, `solar_installations`, `services`, `packages`/`package_versions`, `addons`/`addon_versions`, `gst_tax_policies`, `receiving_accounts`, DCC `contracts`/`entitlement_accounts`, `invoices`, `payments`/`payment_allocations`, `contract_renewal_runs`, `operating_hours`, `operational_closures`, `routes`/`route_stops`, and `dcc_daily_jobs`.
   - **Critical Gap:** `public.staff_auth` is NOT seeded (no PIN hashes), which will cause `/api/v1/auth/staff/login` to reject all 4 seeded staff accounts until an admin sets their PINs or `seed_dev_db.js` is extended. Several secondary workflow tables (bookings, solar quotes/slabs/visits, attendance logs, fuel claims, payroll runs) are also unseeded and must be exercised via Admin/Staff UI/API creation during rehearsal.
5. **Application Boot Safety (Verified Ready):** `server.js` + `lib/startupSafety.js` + `routes/v1/router.js` disable auto-migrations by default (`DISABLED_BY_DEFAULT`), fail closed on missing PostgreSQL for `/api/v1/auth/*` (`503`), and isolate Admin vs Staff authentication.

---

## 2. Repository & Git Baseline (Section 3.A)

| Check | Verified Observation |
|---|---|
| Current Branch | `main` (tracking `origin/main`, up to date) |
| Working Tree | Clean (`nothing to commit, working tree clean`; 0 modified, 0 staged, 0 untracked files) |
| HEAD Commit | `1d54015` — `Complete Admin & Staff React frontend audit, remediation, completeness features, and browser E2E verification` |
| Prior B7 Commit | `d160ff3` — `feat(b5-b7): DCC renewal, solar contracts/visits, workforce rules, v1 API decoupling & legacy retirement` |
| Migration & Seed Baseline | `000_baseline.sql` + `001`–`075` present; `scripts/reset_dev_db.js` and `scripts/seed_dev_db.js` intact |

---

## 3. DB-DEV Identity Verification (Section 3.B)

Inspected `.env` variable names and parsed host/database pairs only (zero credentials exposed; `.env.prod*` untouched).

| `.env` Variable | Parsed Hostname | Database | Expected (`ep-weathered-frost-bi6gwflo` / `neondb`) | Status |
|---|---|---|---|---|
| `DATABASE_URL` | `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | `ep-weathered-frost-bi6gwflo` / `neondb` | **PASS** |
| `DATABASE_URL_UNPOOLED` | *(not set)* | — | `ep-weathered-frost-bi6gwflo` / `neondb` | **MISSING** (auto-derived by `connectionResolver.js` from `DATABASE_URL` if unset) |
| `DB_DEV_DATABASE_URL` | `ep-mute-breeze-bi93y919-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | `ep-weathered-frost-bi6gwflo` / `neondb` | **FAIL (Retired Host)** |
| `DB_DEV_DATABASE_URL_UNPOOLED` | `ep-mute-breeze-bi93y919.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | `ep-weathered-frost-bi6gwflo` / `neondb` | **FAIL (Retired Host — BLOCKER)** |
| `TEST_DATABASE_URL` | `ep-mute-breeze-bi93y919-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | `ep-weathered-frost-bi6gwflo` / `neondb` | **FAIL (Retired Host)** |

### Target-Selection Logic (Code-Level Findings)
- `db/index.js` & `migrations/migrate.js` (CLI): Call `resolveDatabaseConfig(env.DATABASE_URL, env.DATABASE_URL_UNPOOLED)`. When `DATABASE_URL_UNPOOLED` is absent, `db/connectionResolver.js` derives `directUrl` by replacing `-pooler.` with `.` on `DATABASE_URL`.
- `scripts/reset_dev_db.js` & `scripts/seed_dev_db.js`: Explicitly require `process.env.DB_DEV_DATABASE_URL_UNPOOLED` and validate it with `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl`), which **explicitly forbids** `ep-mute-breeze-bi93y919` (`DB_GUARD_FORBIDDEN_TARGET`) and requires `ep-weathered-frost-bi6gwflo`.
- **Remediation Required:** Update `.env` so `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, and `DATABASE_URL_UNPOOLED` all point to `ep-weathered-frost-bi6gwflo` (`neondb`).

---

## 4. Application Boot Safety (Section 3.E)

| Check | Code-Level Finding | Status |
|---|---|---|
| No silent fallback to legacy local data | `routes/v1/router.js` dispatches `/api/v1/*` to PostgreSQL-backed services; `services/authSessionService.js` (`loginAdmin`) returns HTTP `503` when `db.isConfigured()` is false. | **PASS** |
| Neon-primary mode uses canonical PG APIs | `db/index.js` uses `pg.Pool` with `resolveDatabaseConfig`; `server.js` `isNeonConfigured()` delegates to `db.isConfigured()`. | **PASS** |
| Missing DB config safe failure | `startupSafety.validateStartupConfig()` logs warnings in non-prod and `db/index.js` throws `[Database] CRITICAL: DATABASE_URL is not set in environment.` on any query. | **PASS** |
| No hidden auto-migration on startup | `server.js` calls `startupSafety.evaluateMigrationPolicy({ source: 'server_startup' })`. Without `AUTO_MIGRATE=true`, policy returns `DISABLED_BY_DEFAULT` (`allowed: false`). | **PASS** |
| Admin & Staff auth isolation | Admin sessions use `admin_users` + `ADMIN_PASSWORD` + `adminSecurityService` cookies/CSRF; Staff sessions use `staff` + `staff_auth` PINs + device/session isolation in `authService.js`. | **PASS** |

---

## 5. Critical Workflow Readiness (Section 3.F)

### Admin Workflows
- **Authentication & RBAC:** **Ready** (`seed_dev_db.js` seeds `test_superadmin`, `test_admin`, `test_ops_mgr`, `test_finance` with scrypt password `TestAdmin@2026!`).
- **Dashboard & Operations:** **Ready** (routes, stops, closures, operating hours, DCC jobs seeded).
- **Customers & CRM:** **Ready for Customers/Locations/Vehicles** (6 customers, 6 locations, 8 vehicles seeded); CRM leads start empty (testable via create).
- **Workforce, KYC & Transfers:** **Partial** (4 staff + designations + leave types seeded; KYC/transfers/training/weekly-off substitutions start empty, testable via Admin UI/API).
- **Bookings & Slot Reservations:** **Partial** (`operating_hours` & `operational_closures` seeded; no `bookings` or `service_jobs` seeded, testable via create).
- **DCC Contracts, Renewals & Entitlements:** **Ready** (7 DCC contracts across anchors 1/28/29/30/31/leap + failed/stopped/pending fixtures, `entitlement_accounts`, `contract_renewal_runs`).
- **Solar Contracts & Visits:** **Partial** (2 `solar_installations` + `SVC-SOLAR` seeded; `solar_plan_slabs`, `solar_quotes`, solar `contracts`, and `work_occurrences` not seeded, testable via UI/API).
- **Finance, Payments & Receivables:** **Ready** (`gst_tax_policies`, `receiving_accounts`, 3 `invoices`, 3 `payments`, 3 `payment_allocations` including reversed fixture).
- **Reports & Command Centre:** **Ready** (queries seeded contracts, invoices, payments, jobs).

### Staff Workflows
- **Authentication:** **Blocked without remediation** (`staff_auth` PINs are NOT seeded in `seed_dev_db.js`; requires either seeding `staff_auth` or Admin setting PINs first).
- **Today & Assigned Jobs:** **Partial** (`dcc_daily_jobs` seeded for `2026-12-20` and `2026-12-21`; `2026-12-22` jobs will be generated on server startup by `catchUpDCCGeneration()` from active `routes`/`route_stops`).
- **Job Acceptance & Completion:** **Ready** (once Staff logs in and today's jobs are generated).
- **Attendance & Location/Geofence:** **Partial** (no `staff_attendance_logs` or geofence overrides seeded; check-in/out testable live).
- **Fuel & Travel Claims:** **Partial** (`fuel_claims` table exists from `075`; starts empty, testable via submission/approval).
- **Profile & Service History:** **Ready** (reads seeded `staff` and completed `dcc_daily_jobs`).
- **Offline Queue & Synchronization:** **Ready** (`offlineSyncService.processCompletionBatch` backed by `dcc_daily_jobs`/`service_jobs`).

---

## 6. Explicit Statement of Non-Mutation

- **Production database (`ep-round-glitter-bias6ik4`):** Untouched.
- **`.env.prod*` files:** Never read, opened, printed, or used.
- **Railway & Google Sheets:** Untouched.
- **DB-DEV & all other databases:** Zero connections opened; zero DDL, DML, migrations, resets, or seeds executed.
