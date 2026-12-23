# CWP — B7 Implementation Evidence Matrix

**Audit Date:** 2026-12-22 (IST)  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)

> **Verification Legend:**
> - `INDEPENDENTLY-VERIFIED`: Directly confirmed in this read-only audit from repository source files, directory listings, and Git state.
> - `REPORT-VERIFIED`: Confirmed from B7 execution/acceptance reports in the repository; live DB-DEV execution was not re-run per read-only audit rules.

---

## 1. B7-A — Controlled Frontend API Migration Evidence

| Requirement | Evidence Source | Verification Level | Result |
|---|---|---|---|
| Admin React uses `/api/v1/*` exclusively | `admin-react/src/lib/apiClient.js`, `Select-String` across `admin-react/src/**` | `INDEPENDENTLY-VERIFIED` | **PASS** (0 `postAction` refs) |
| Staff React uses `/api/v1/*` exclusively | `staff-react/src/lib/apiClient.js`, `Select-String` across `staff-react/src/**` | `INDEPENDENTLY-VERIFIED` | **PASS** (0 `postStaffAction` refs) |
| B7-A contract test suite | `tests/test_b7_a_v1_api_migration.js` (7/7) | `REPORT-VERIFIED` | **PASS** |

---

## 2. B7-B1 — Canonical Backend Decoupling Evidence

| Requirement | Evidence Source | Verification Level | Result |
|---|---|---|---|
| 30 bridged endpoints decoupled from `authBridge`/`opsBridge` | `routes/v1/authRouter.js`, `workforceRouter.js`, `opsRouter.js`, `bookingsRouter.js`, `contractsRouter.js`, `server.js` | `INDEPENDENTLY-VERIFIED` | **PASS** (0 `authBridge`/`opsBridge` refs) |
| Canonical services created | `services/authSessionService.js`, `dccExecutionService.js`, `bookingLifecycleService.js`, `specialJobsService.js`, `mediaUploadService.js`, `realtimeEventService.js` | `INDEPENDENTLY-VERIFIED` | **PASS** (all 6 files present) |
| `loadLocalData` / `saveLocalData` / `appState` removed | `Select-String` on `server.js` | `INDEPENDENTLY-VERIFIED` | **PASS** (0 matches) |
| PostgreSQL-primary guard & boot safety | `routes/v1/router.js` (`resolveV1PgGuardMode`), `tests/test_phase11_4_boot_safety.js` (7/7) | `INDEPENDENTLY-VERIFIED` / `REPORT-VERIFIED` | **PASS** |
| Decoupling, RBAC, BU-scope, magic-byte tests | `tests/test_b7_b1_canonical_decoupling.js` (7/7) | `REPORT-VERIFIED` | **PASS** |

---

## 3. B7-B — Blank DB-DEV Initialization Rehearsal Evidence

| Requirement | Evidence Source | Verification Level | Result |
|---|---|---|---|
| Exact DB-DEV endpoint & branch identity | `CWP_B7_B_ENV_VERIFICATION_REPORT.md`, `CWP_B7_B_TASK3B_RESET_EXECUTION_REPORT.md` (`ep-weathered-frost-bi6gwflo`, `neondb`, `br-fancy-darkness-bifuledy`) | `REPORT-VERIFIED` | **PASS** |
| Reset scope limited to `public` & `meta` | `CWP_B7_B_TASK3B_RESET_EXECUTION_REPORT.md` (Gate B log) | `REPORT-VERIFIED` | **PASS** |
| `neon_auth` preserved (9 tables) | `CWP_B7_B_TASK3B_DATABASE_INTEGRITY_REPORT.md` | `REPORT-VERIFIED` | **PASS** |
| 45 migration files present (`000`–`075`) | `Get-ChildItem migrations/*.sql` (`Count = 45`) | `INDEPENDENTLY-VERIFIED` | **PASS** |
| 45 migration ledger rows, 0 drift warnings | `CWP_B7_B_TASK3B_MIGRATION_VERIFICATION.md` (`MIN='000'`, `MAX='075'`) | `REPORT-VERIFIED` | **PASS** |
| 33 seeded tables & 2nd-run idempotency (delta 0) | `CWP_B7_B_TASK3B_SEED_IDEMPOTENCY_REPORT.md` | `REPORT-VERIFIED` | **PASS** |
| App boot safety (`DISABLED_BY_DEFAULT`) & `/health` 200 | `CWP_B7_B_TASK3B_DATABASE_INTEGRITY_REPORT.md` | `REPORT-VERIFIED` | **PASS** |
| `catchUpDCCGeneration()` IST job generation | `server.js:3125-3148`, `CWP_B7_B_TASK3B_SEED_IDEMPOTENCY_REPORT.md` (`+3` jobs) | `INDEPENDENTLY-VERIFIED` / `REPORT-VERIFIED` | **PASS** |
| Admin login & D-17 RBAC (`test_superadmin` + CSRF 403) | `CWP_B7_B_TASK3B1_ADMIN_AUTH_VERIFICATION.md` | `REPORT-VERIFIED` | **PASS** *(see Gap #2 for legacy role strings)* |
| Staff PIN provisioning (`reset-pin`) & login | `routes/v1/workforceRouter.js` diff, `CWP_B7_B_TASK3B1_STAFF_AUTH_VERIFICATION.md` | `INDEPENDENTLY-VERIFIED` / `REPORT-VERIFIED` | **PASS** |
| Staff workflows (Today, Geofence, Fuel, History, Sync, Solar E2E) | `CWP_B7_B_TASK3B1_STAFF_AUTH_VERIFICATION.md` | `REPORT-VERIFIED` | **PASS** |
| 13/13 sequential regression suites | `CWP_B7_B_TASK3B1_REGRESSION_REPORT.md` | `REPORT-VERIFIED` | **PASS** |

---

## 4. B7-C — Legacy Retirement Evidence (Steps 1–4 & Step 5 Hold)

| Requirement | Evidence Source | Verification Level | Result |
|---|---|---|---|
| Legacy Admin V2 UI removed (`public/admin-v2/`) | `Get-ChildItem public/` (directory absent) | `INDEPENDENTLY-VERIFIED` | **PASS** |
| Legacy Staff/Portal JS & CSS removed (`app.js`, `staff-*.js`, `style.css`, `staff-*.css`) | `Get-ChildItem public/` (files absent) | `INDEPENDENTLY-VERIFIED` | **PASS** |
| Legacy `POST /api` dispatcher removed from `server.js` | `Select-String` on `server.js` (0 refs to `dispatchPostApiAction`, `handleSharedAuthAction`) | `INDEPENDENTLY-VERIFIED` | **PASS** |
| Dead service `services/dccService.js` retired | `Get-ChildItem services/` (file absent) | `INDEPENDENTLY-VERIFIED` | **PASS** |
| `302` redirects preserved (`/admin-v2*`, `/admin/v2*`, `/admin/react*`, `/staff/react*`, `?admin=`, `?staff=`) | `server.js:2863-2896` | `INDEPENDENTLY-VERIFIED` | **PASS** |
| React Admin (`/admin`) & Staff (`/staff`) entry points preserved | `server.js:2905-2919`, `public/admin-react/index.html`, `public/staff-react/index.html` | `INDEPENDENTLY-VERIFIED` | **PASS** |
| Obsolete Phase 10 tests updated & legacy QA quarantined | `CWP_POST_B7_C_PHASE10_REGRESSION_CLEANUP_REPORT.md` | `REPORT-VERIFIED` | **PASS** |
| **Step 5: Database table drops** | `migrations/` (no `076_*.sql`), `CWP_B7_C_LEGACY_RETIREMENT_EXECUTION_REPORT.md` | `INDEPENDENTLY-VERIFIED` | **NOT AUTHORIZED / UNEXECUTED** |
