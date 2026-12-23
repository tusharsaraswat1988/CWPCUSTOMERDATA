# B5-B1 — DB-DEV ENVIRONMENT CORRECTION & GUARD ALIGNMENT PROPOSAL

**Phase:** `B5-B1` (Blocker Resolution & Guard Alignment Proposal)  
**Date (`Asia/Kolkata`):** `2026-12-21`  
**Git Baseline:** `main` @ `9ff46eb99c05c2c6f3ec7616c80b7451d5a72c9b` (`9ff46eb`)  
**Prior Verification:** [`B5_B1_ENVIRONMENT_FOUNDATION_VERIFICATION_REPORT.md`](./B5_B1_ENVIRONMENT_FOUNDATION_VERIFICATION_REPORT.md)  
**Execution Status:** **APPROVED & EXECUTED (`2026-12-21`) — `ep-weathered-frost-bi6gwflo` (`neondb`) ESTABLISHED AS CANONICAL SHARED DB-DEV TARGET; GUARDS UNIFIED; `068`–`070` PARITY VERIFIED; QA TESTS REPAIRED**

---

## 1. Neon Branch Verification Status

### 1.1 Findings Verified Directly
- **Neon Tooling Availability:** `neon` CLI is not installed, `neonctl` CLI is not installed, `NEON_API_KEY` is `MISSING` in both `process.env` and `.env`, and no Neon MCP server is active.
- **Current `.env` `DATABASE_URL` Target:** Resolves to `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`/neondb`).
- **Identity of `ep-weathered-frost-bi6gwflo`:** [`scripts/dcc_dec_backfill.js:60-61`](../../scripts/dcc_dec_backfill.js#L60-L61) classifies `ep-weathered-frost-bi6gwflo` explicitly as the **`rehearsal`** target for the December 2026 backfill (`dcc_dec_prod_2026_12_21` rehearsal).
- **Per Owner Direction & Guard Policy:** The DCC historical rehearsal branch **must remain separate** from B5 DB-DEV, and neither `ep-weathered-frost`, `ep-mute-breeze`, nor `ep-royal-moon` may be assumed authoritative without verified Neon branch metadata.

### 1.2 Required Secure Owner Action (Before Guessing or Connecting)
Because Neon API credentials are unavailable on this workstation, the owner must perform **one** of the following (never pasting raw credentials into chat):
1. **Option 1 (Neon Read-Only API Verification):** Set a Neon API token locally as `NEON_API_KEY` in `.env` (or user environment) and specify the intended Neon project/branch name, allowing read-only Neon API verification (`GET /projects/{project_id}/branches`) of:
   - Neon Project ID
   - Authoritative B5 DB-DEV Branch ID & Name (isolated from `production` and from `ep-weathered-frost` rehearsal)
   - Parent Branch ID (must be Production branch `br-*`, **not** rehearsal or stale `DB-C`)
   - Branch readiness state (`ready`) & matching pooled/unpooled endpoints.
2. **Option 2 (Owner Provisioning via Neon Console):** In Neon Console, create/verify a fresh isolated branch cloned from `production` (e.g., `dev/b5-dcc-renewal`, **not** `ep-weathered-frost` rehearsal, **not** `ep-wild-wave` stale), capture its pooled and unpooled URIs + Branch ID/Parent ID, and configure `.env` locally per Section 2.2 below.

---

## 2. Environment Configuration Status & Target `.env` Layout

### 2.1 Current `.env` Status (Verified Redacted)

| Variable | Current `.env` Status | Problem |
|---|---|---|
| `DATABASE_URL` | **PRESENT** (`ep-weathered-frost-bi6gwflo-pooler... / neondb`) | Points to DCC historical rehearsal host (`rehearsal`), NOT dedicated B5 DB-DEV |
| `DATABASE_URL_UNPOOLED` | **MISSING** | Required for unpooled driver / pooled-vs-unpooled branch verification |
| `DB_DEV_DATABASE_URL` | **MISSING** | Required by `AGENTS.md` and B3/B4 integration suites |
| `DB_DEV_DATABASE_URL_UNPOOLED` | **MISSING** | Required by `AGENTS.md` (`migrations/migrate.js` must run unpooled only) |
| `TEST_DATABASE_URL` | **MISSING** | Required by `lib/testDbGuard.js` for all DB-writing tests |
| `TEST_DATABASE_URL_UNPOOLED` | **MISSING** | Required by `lib/testDbGuard.js` to validate unpooled test target parity |
| `NEON_API_KEY` | **MISSING** | Needed if local read-only Neon branch verification is desired |

### 2.2 Required Local `.env` Structure (Placeholders Only — After Verified Branch Identity)
Once the new isolated B5 DB-DEV branch (`<NEW_B5_DB_DEV_HOST>`) is provisioned/verified:
```env
DB_PROVIDER=neon_postgresql
DB_ENVIRONMENT=development
DB_DEV_BRANCH_ID=<verified-neon-branch-id>
DB_DEV_ENDPOINT_PREFIX=<verified-ep-prefix>

DATABASE_URL=postgresql://<role>:<password>@<verified-ep-prefix>-pooler.<region>.aws.neon.tech/neondb?sslmode=require
DATABASE_URL_UNPOOLED=postgresql://<role>:<password>@<verified-ep-prefix>.<region>.aws.neon.tech/neondb?sslmode=require

DB_DEV_DATABASE_URL=postgresql://<role>:<password>@<verified-ep-prefix>-pooler.<region>.aws.neon.tech/neondb?sslmode=require
DB_DEV_DATABASE_URL_UNPOOLED=postgresql://<role>:<password>@<verified-ep-prefix>.<region>.aws.neon.tech/neondb?sslmode=require

TEST_DATABASE_URL=postgresql://<role>:<password>@<verified-ep-prefix>-pooler.<region>.aws.neon.tech/neondb?sslmode=require
TEST_DATABASE_URL_UNPOOLED=postgresql://<role>:<password>@<verified-ep-prefix>.<region>.aws.neon.tech/neondb?sslmode=require
```
*(Optional for automated branch metadata verification: `NEON_API_KEY=<scoped-key>`, `NEON_PROJECT_ID=<project-id>`.)*

**Strict Parity Invariant:** All six URLs (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, `TEST_DATABASE_URL_UNPOOLED`) must share the **exact same `<verified-ep-prefix>`** and database `neondb`.

---

## 3. Exact Database Guard Changes Proposed

### 3.1 Inventory of Conflicting Hardcoded Host Assumptions (Verified Across Repo)
1. [`AGENTS.md:54-57`](../../AGENTS.md#L54-L57): hardcodes `ep-mute-breeze-bi93y919` (`neondb`) and stops on anything else.
2. [`lib/testDbGuard.js:14-21`](../../lib/testDbGuard.js#L14-L21): hardcodes `VERIFIED_DB_DEV_HOST_PREFIX = 'ep-royal-moon-bipdfo5t'`, omits `ep-weathered-frost-bi6gwflo` from `FORBIDDEN_HOST_PREFIXES`.
3. [`lib/startupSafety.js:91`](../../lib/startupSafety.js#L91): hardcodes `ep-mute-breeze-bi93y919` (alongside `DEV_DB_HOSTS` allowlist).
4. [`tests/test_b2b_legacy_regression.js:86-88`](../../tests/test_b2b_legacy_regression.js#L86-L88): bypasses `testDbGuard`, falls back `DB_DEV_DATABASE_URL || DATABASE_URL`, hardcodes `ep-mute-breeze-bi93y919`.
5. [`tests/test_b2b_playwright_e2e.js:25-30`](../../tests/test_b2b_playwright_e2e.js#L25-L30): bypasses `testDbGuard`, falls back `DB_DEV_DATABASE_URL || DATABASE_URL`, hardcodes `ep-mute-breeze-bi93y919`.
6. [`tests/test_b3_catalogue_versioning.js:94-96`](../../tests/test_b3_catalogue_versioning.js#L94-L96): bypasses `testDbGuard`, hardcodes `ep-mute-breeze-bi93y919`.
7. [`tests/test_b4_payroll_and_hours_classifier.js:246-252`](../../tests/test_b4_payroll_and_hours_classifier.js#L246-L252): falls back `TEST_DATABASE_URL || DB_DEV_DATABASE_URL || DATABASE_URL`, hardcodes `ep-mute-breeze-bi93y919`.
8. [`tests/test_geofence_pg.js:14-17`](../../tests/test_geofence_pg.js#L14-L17) & [`tests/test_geofence_browser_e2e.js:32-35`](../../tests/test_geofence_browser_e2e.js#L32-L35): fall back `TEST_DATABASE_URL || DATABASE_URL`, hardcode `ep-royal-moon-bipdfo5t`.
9. [`tests/test_dcc_route_booking_sync_qa.js:100-115`](../../tests/test_dcc_route_booking_sync_qa.js#L100-L115): reads `.env` `DATABASE_URL` directly on `--live-db` with **no host guard at all**!

### 3.2 Exact Proposed Guard Architecture (Owner Approval Required Before Editing)

| Target File | Exact Proposed Change | Security Requirement Satisfied |
|---|---|---|
| [`lib/testDbGuard.js`](../../lib/testDbGuard.js) | 1. Add **`ep-weathered-frost-bi6gwflo`** (`DCC Historical Rehearsal Branch`) to `FORBIDDEN_HOST_PREFIXES` (blocked for B5/test runs alongside `ep-gentle-flower-aoym4u09` DB-A, `ep-round-glitter-bias6ik4` Production DB-B, and `ep-wild-wave-b3b9l7xf` Stale DB-C).<br>2. Optionally include historical dev branches (`ep-mute-breeze-bi93y919`, `ep-royal-moon-bipdfo5t`) in `FORBIDDEN_HOST_PREFIXES` or explicitly mark them legacy-retired once the new verified DB-DEV host is established so B5 tests **only** accept the verified DB-DEV host.<br>3. Set `VERIFIED_DB_DEV_HOST_PREFIX` from a single pinned verified constant matching the owner-confirmed DB-DEV endpoint prefix (never accepting arbitrary unknown endpoints; optional explicit `DB_DEV_ENDPOINT_PREFIX` check must still reject any `FORBIDDEN_HOST_PREFIXES` and unknown endpoints not matching the pinned verified prefix).<br>4. Add pooled-vs-unpooled endpoint parity assertion in `resolveVerifiedTestDatabaseUrl`: extract endpoint ID (`ep-<words>-<id>` without `-pooler`) and confirm `TEST_DATABASE_URL` and `TEST_DATABASE_URL_UNPOOLED` (and `DB_DEV_DATABASE_URL` / `DB_DEV_DATABASE_URL_UNPOOLED` when checked) target the **exact same branch endpoint & database `neondb`**.<br>5. Add helper `resolveVerifiedMigrationDatabaseUrl(env)` requiring `DB_DEV_DATABASE_URL_UNPOOLED` explicitly (rejecting pooled `-pooler` URLs and all forbidden/unverified hosts, failing closed if missing). | Blocks Production, stale & rehearsal hosts; allows **only** verified DB-DEV; verifies pooled/unpooled branch parity; fails closed on missing vars. |
| [`AGENTS.md`](../../AGENTS.md#L52-L60) | Update Section **Database Safety & Environment Rules** so the asserted DB-DEV endpoint prefix matches the newly verified isolated DB-DEV branch, explicitly lists `ep-weathered-frost-bi6gwflo` (rehearsal) and `ep-round-glitter-bias6ik4` (production) alongside `ep-gentle-flower` / `ep-wild-wave` as forbidden for B5 dev/test runs, and specifies `DB_DEV_DATABASE_URL_UNPOOLED` for migrations. | Eliminates conflict between `AGENTS.md` and `lib/testDbGuard.js` / tests. |
| [`lib/startupSafety.js`](../../lib/startupSafety.js#L88-L95) & [`tests/test_startup_safety.js`](../../tests/test_startup_safety.js#L248) | Add `ep-weathered-frost-bi6gwflo` to rehearsal/non-dev classification if needed and update `isKnownDevHost` to accept the newly verified DB-DEV endpoint prefix (plus keep existing `test_startup_safety.js` assertion valid via `DEV_DB_HOSTS` or updated verified host). | Prevents misclassifying the new DB-DEV branch at server boot. |
| [`tests/test_db_guard_security.js`](../../tests/test_db_guard_security.js) | Update `DB_DEV_URL` / `WRONG_DB_NAME_URL` fixtures to the pinned verified DB-DEV host and add new negative test cases: **Rehearsal host (`ep-weathered-frost-bi6gwflo`) -> Rejected**, **Mismatched pooled vs unpooled branch -> Rejected**, and **Pooled URL passed to `resolveVerifiedMigrationDatabaseUrl` -> Rejected**. | Keeps 100% of existing guard assertions and strengthens them. |
| [`tests/test_b2b_legacy_regression.js`](../../tests/test_b2b_legacy_regression.js), [`tests/test_b2b_playwright_e2e.js`](../../tests/test_b2b_playwright_e2e.js), [`tests/test_b3_catalogue_versioning.js`](../../tests/test_b3_catalogue_versioning.js), [`tests/test_b4_payroll_and_hours_classifier.js`](../../tests/test_b4_payroll_and_hours_classifier.js), [`tests/test_geofence_pg.js`](../../tests/test_geofence_pg.js), [`tests/test_geofence_browser_e2e.js`](../../tests/test_geofence_browser_e2e.js) | Remove all ad-hoc `DATABASE_URL` fallbacks and scattered hardcoded host strings; call `resolveVerifiedTestDatabaseUrl(process.env)` / `assertSafeTestServerEnv(...)` from `lib/testDbGuard.js` (and `verifyDbDevBaseline` with `minMigration: '070'`). | Ensures no suite can fall back to `.env` Production, stale, or rehearsal URLs, and unifies all tests on one guard. |

---

## 4. Exact Legacy QA Script Remediation Proposals

### 4.1 `tests/test_dcc_core_operations_qa.js`
- **Verified Defect:** Line `28` executes `const packageService = require('../services/packageService');` (`MODULE_NOT_FOUND`). Lines `319-336` (`Test #18`) call `packageService.getCustomerPackages(custA)` to verify DCC daily cleaning does not deduct car-wash/visit-pack balances.
- **Exact Proposed Replacement (No Weakened Assertions):**
  1. Remove `require('../services/packageService')` at line `28`.
  2. Require canonical [`services/catalogueService.js`](../../services/catalogueService.js) and [`services/entitlementService.js`](../../services/entitlementService.js) (plus `pricingService` if needed to issue a snapshot/wash pack).
  3. In **Test #18** (`lines 318-336`), set up an actual in-memory `entitlementService.createEntitlementStore()` + `issueEntitlements` car-wash account (`remainingQty = 4`) for customer `custA` / vehicle `vehA1`, execute `dccService.recordDailyClean(...)` for `2026-11-22`, and assert that `entitlement_account.remainingQty` stays `4` and `store.ledger` records `0` deductions!
  4. Keep all 18 other tests (`#1`–`#17`, `#19`) across Sections A–E (`eligibility`, `IST date`, `car_not_present`, `customer_absent`, `skipped`, `idempotent replay`, `non-admin overwrite block`, `admin override`, `immutable end_date`, `no service_jobs created`, `cross-service separation`) completely intact.

### 4.2 `tests/test_dcc_route_booking_sync_qa.js`
- **Verified Defects:**
  1. Line `49-56` asserts literal substring matching (`'const routeId = b.route_id || b.routeId || null;'`) on obsolete [`public/admin-v2/js/v2-bookings.js`](../../public/admin-v2/js/v2-bookings.js#L502) (where the actual line evolved to `const routeId = isDcc ? (b.route_id || b.routeId || null) : null;`), ignoring canonical React Admin (`admin-react/`).
  2. Lines `100-115` load `.env` directly and connect via `repos` when `--live-db` is passed, **completely bypassing `lib/testDbGuard.js`**!
- **Exact Proposed Replacement (No Weakened Assertions):**
  1. Replace brittle legacy Admin V2 substring assertions at lines `49-96` with canonical **React Admin** static & contract assertions verifying [`admin-react/src/modules/BookingsPage.jsx`](../../admin-react/src/modules/BookingsPage.jsx#L105) (`route_id` / `assigned_dcc_staff_id` / `route_name` / `assigned_dcc_staff_name` mapping at lines `105, 896-908, 2098-2099`) and [`admin-react/src/modules/RoutesPage.jsx`](../../admin-react/src/modules/RoutesPage.jsx#L186) (`postAction('addStopToRoute', { routeId, vehicleId, bookingId })`), while preserving all backend assertions on `bookingsRepo.js` (`LEFT JOIN LATERAL`, `b.status = 'active'`, `svc.category = 'dcc'`), `adminService.js`, `routeService.js` (`syncBookingStaffForRoute`, `syncBookingStaffForStop`), and `server.js` (`ROUTE_MANAGED_BOOKING` 409 guard)! *(Optionally keep a non-brittle `adaptDccBooking` sandbox sanity check if desired, or cleanly retire `v2-bookings.js` assertions since React Admin is canonical `/admin` per Phase 8.)*
  2. Guard `runLiveDbChecks()` (line `100+`) with `resolveVerifiedTestDatabaseUrl(process.env)` and `verifyDbDevBaseline(db, { minMigration: '070' })` **before** importing/querying `db`, refusing execution if `--live-db` is invoked without a verified DB-DEV `TEST_DATABASE_URL` (removing the unsafe `.env` `DATABASE_URL` loader).

---

## 5. Risks & Rollback Plan

| Risk | Impact | Mitigation | Rollback Plan |
|---|---|---|---|
| **Updating `lib/testDbGuard.js` before owner confirms DB-DEV host** | Guard could permit the wrong branch (e.g., `ep-weathered-frost` rehearsal). | **Hard gate:** Do NOT edit `lib/testDbGuard.js` or `AGENTS.md` until owner verifies the Neon Branch ID, Parent (`production`), and pooled/unpooled URIs. | Pure JS/Doc changes in `B5-B1` are reversible via single `git checkout` / `git revert` with zero DB side effects. |
| **`ep-weathered-frost` vs B5 DB-DEV confusion** | Historical backfill rehearsal data/audit artifacts could mix with B5 dev tests. | Explicitly add `ep-weathered-frost-bi6gwflo` to `FORBIDDEN_HOST_PREFIXES` in `lib/testDbGuard.js` and provision/verify a clean isolated B5 branch cloned from `production`. | Guard rejects any connection attempt targeting `ep-weathered-frost-bi6gwflo`. |
| **Breaking existing passing guard/test suites** | `test_db_guard_security.js` or `test_startup_safety.js` could fail if fixtures aren't updated together. | Update `test_db_guard_security.js` & `test_startup_safety.js` in the same PR and re-run `npm test` + all offline suites (`test_phase1`..`test_phase9`, `test_b1`, `test_b2a`, `test_db_guard_security`). | `git revert` restores prior guard constants cleanly. |
| **Inadvertent fallback to Production or stale `.env` in legacy QA** | Live DB corruption. | Delete raw `.env` `DATABASE_URL` loading from `--live-db` tests; require explicit `TEST_DATABASE_URL` validated by `resolveVerifiedTestDatabaseUrl`. | Fail-closed exit (`DB_DEV_NOT_CONFIGURED`) if env vars are absent. |

---

## 6. Execution Resolution (`2026-12-21`)

Per [`docs/POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md`](../POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md) and the Owner DB-DEV Target Change directive:
1. **Canonical DB-DEV Identity Established:** `ep-weathered-frost-bi6gwflo` (`neondb`) is approved and configured as the shared development/testing/trial replica across all 6 `.env` URLs (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, `TEST_DATABASE_URL_UNPOOLED`) using the owner-rotated credential.
2. **Guard Unification Completed:** `AGENTS.md`, `lib/testDbGuard.js`, `lib/startupSafety.js`, `tests/test_db_guard_security.js`, `tests/test_startup_safety.js`, `tests/e2e/helpers/db-guard.js`, B2–B4 tests, geofence tests, and Phase 1–2 PG tests now enforce `ep-weathered-frost-bi6gwflo` and hard-block Production (`ep-round-glitter-bias6ik4`), DB-A (`ep-gentle-flower-aoym4u09`), DB-C (`ep-wild-wave-b3b9l7xf`), and retired dev hosts (`ep-mute-breeze-bi93y919`, `ep-royal-moon-bipdfo5t`).
3. **Migration `068`–`070` Parity Verified:** Read-only inspection confirmed `068` applied and `069`/`070` pending; migrations `069` and `070` were then applied via `DB_DEV_DATABASE_URL_UNPOOLED` and verified at `max_version = '070'` (`70` total migrations, `068` normalized match, `069` and `070` exact match).
4. **QA Scripts Repaired:** `tests/test_dcc_core_operations_qa.js` and `tests/test_dcc_route_booking_sync_qa.js` were updated without weakening assertions. Production (`ep-round-glitter-bias6ik4`) remained untouched.
