# CWP Startup, Infrastructure & Platform Reliability Remediation Report

**Repository:** `d:\cwp customer data app` (`cwp-staff-viewer` v3.2.1)  
**Branch / Ancestor Baseline:** `main` (`871fe28f0a7ee5a5676f5229479779e522929983`, advancing over `a6b2ed2` and `be915e6`)  
**Date:** 2026-12-26  
**Authoritative Baselines:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`, `AGENTS.md`  
**Target Environment Verified:** `DB-DEV` (`ep-weathered-frost-bi6gwflo` / `neondb`; Production `OFFLINE / NO-TOUCH`)

---

## 1. Executive Summary

This report documents the 12-phase engineering audit, architecture remediation, and end-to-end verification of startup, database connectivity, PostgreSQL SSL handling, schema readiness, authentication/session lifecycles, public vs. administrative branding, structured logging, background job scheduling, media storage, local developer tooling, and Admin/Staff PWA delivery in the CWP Detailers & Motors application.

Key outcomes delivered across Milestones M1–M7:
- **Zero PostgreSQL SSL Deprecation Warnings Without Weakening TLS:** Resolved `pg@8.23.1` / `pg-connection-string@2.14.1` `deprecatedSslModeWarning` via `normalizePgSslConnectionString()` in `db/connectionResolver.js` while preserving `rejectUnauthorized: true`, certificate/hostname verification (`sslmode=verify-full`), and unit-test compatibility on `resolveDatabaseConfig()`.
- **True Schema Readiness Separated from Process Liveness:** Added bounded static caching in `lib/schemaPreflight.js`, 6-state `db.readinessCheck()` classification in `db/index.js`, and sanitized `/health/live`, `/health/ready`, `/health`, and `/ready` endpoints in `server.js` that never leak DB hostnames, credentials, or production domains in local development.
- **Clean Pre-Login Auth & Public Branding:** Kept `GET /api/v1/auth/session` HTTP `401` compatibility while classifying expected unauthenticated probes at `debug` severity in `routes/v1/router.js` and `routes/v1/authRouter.js`, preserving `503`/`403`/`details.inactive` propagation in `server.js` (`isStaffSelfRoute`) and `staff-react/src/lib/apiClient.js`, and introducing explicit 6-state `authState` machines in Admin and Staff React portals. Added unauthenticated `GET /api/v1/branding/public` with strict allowlisting, `ETag`/`304`, DB-fallback resilience, iterative percent-decode SVG rejection in `services/appBrandingService.js`, and admin/superadmin RBAC enforcement on `/api/v1/branding` and `/api/v1/branding/history`.
- **Reliable Background Jobs, Neon Advisory Locks & Fail-Closed Media:** Separated monotonic `setupDurationMs` from `processingDurationMs` and `totalDurationMs` in `services/jobRunnerService.js`; moved `services/dccSchedulerService.js` advisory locks onto short-lived dedicated direct `pg.Client` connections for Neon `-pooler` compatibility; added `recoverStaleRunningJobs()` in `db/repositories/jobExecutionLogsRepo.js`, env scheduler toggles, and `stopSchedulers()` graceful shutdown; and enforced fail-closed `503 PERSISTENT_MEDIA_UNAVAILABLE` in `services/mediaUploadService.js` when persistent media is required.
- **Hardened Local Tooling, Domain Isolation & Full Gate Verification:** Hardened `scripts/clean-port.js` with process-ownership inspection and strict CLI argument validation, isolated `https://cwpdetailers.in` fallback from local development runtime outputs while keeping SEO metadata intact, updated `.env*.example` templates with safe placeholders and `sslmode=verify-full`, bumped Staff PWA service worker cache to `cwp-staff-react-v1.4.0`, and passed Gate 1 (all builds, typechecks, automated suites, live `npm run dev` on port `3198`, 24-cell Chromium matrix) and Gate 2 (Cold-Start Reviewer + Empirical Challenger PASS).

---

## 2. Repository & Git Integrity Baseline

All work was executed directly on `d:\cwp customer data app` (`main` branch) under strict non-destructive Git governance:
- **Commit Lineage:** Started from `main` tracking `origin/main` across Batch 01–04 commits (`be915e6` -> `6f8fb71` -> `3eacf21` -> `a6b2ed2` -> `871fe28`). Commit `a6b2ed2` introduced scoped service job reporting APIs and historical ledger evidence, and `871fe28` added job report release build and entitlement execution safeguards.
- **Preserved Uncommitted Local Work:** All pre-existing local modifications and untracked files were preserved intact without overwriting or reverting:
  - **Finance (Batch 02–04):** `admin-react/src/components/RecordCashPaymentDialog.jsx`, `admin-react/src/lib/paymentFormHelpers.js`, `admin-react/src/modules/FinancePage.jsx`, `admin-react/src/modules/RecordPaymentPage.jsx`, `db/repositories/paymentsRepo.js`, `routes/v1/financeRouter.js`, `services/manualPaymentPolicy.js`, `services/creditAndRefundService.js`, `migrations/110_manual_payment_allocation_requests.sql`, and tests (`tests/test_manual_payment_workflow.cjs`, `tests/test_payment_dues_ui.cjs`, `tests/test_batch03_finance_pg.cjs`, `tests/test_batch04_finance_committed.cjs`).
  - **Workforce / Payroll:** `services/attendanceDayClassifier.js`, `services/workforceScheduleResolver.js`, `db/repositories/workforcePayrollPgRepo.js`, `admin-react/src/modules/PayrollPage.jsx`, `staff-react/src/components/ui.jsx`, `staff-react/src/env.d.ts`, `staff-react/src/lib/attendancePresentation.mjs`, `tests/test_payroll_integrity_remediation.js`, and Batch 03/04 workforce/payroll tests.
  - **CRM:** `db/repositories/customersRepo.js`, `services/crmService.js`, `routes/v1/crmRouter.js`, `admin-react/src/modules/LeadsPage.jsx`, and Batch 03/04 CRM concurrency tests.
  - **Release Verification & Local Artifacts:** `batch04-release-verification.log`, `docs/CWP_ENGINEERING_PROGRESS_20261226.md`, `scripts/verify-business-release.cjs`, `scripts/verify-generated-bundles.cjs`, `.cwp-customer-audit.cjs`, and `.cwp-customer-preview.cjs`.
- **No Destructive Git Operations:** Zero `git reset`, `git clean`, `git checkout --`, `git restore`, `git stash`, `git commit`, `git push`, or `git force-push` operations were performed.

---

## 3. Database Target & Migration Audit

- **Target Verification (`DB-DEV`):** All database operations targeted the owner-approved Neon development branch (`ep-weathered-frost-bi6gwflo`, database `neondb`, PostgreSQL 18.7):
  - `DATABASE_URL` / `DB_DEV_DATABASE_URL` / `TEST_DATABASE_URL`: `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`
  - `DATABASE_URL_UNPOOLED` / `DB_DEV_DATABASE_URL_UNPOOLED` / `TEST_DATABASE_URL_UNPOOLED`: `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`
  - Production files (`.env.prod.env`, `.env.prod.txt`) were never read, opened, or printed; all production and legacy/archived Neon hosts remained strictly `OFFLINE / NO-TOUCH`.
- **Migration Audit & `110_manual_payment_allocation_requests.sql`:**
  - `meta.schema_migrations` verified **80/80** migrations applied (`000`–`110`), **0 pending**, **0 missing in repo**, and **0 checksum errors** (68 exact SHA-256 matches, 12 historical CRLF/LF normalized matches on `089`–`092` and `096`–`103`).
  - Migration `110_manual_payment_allocation_requests.sql` is applied on `DB-DEV`, adding `public.payments.requested_allocations JSONB` and extending `payment_verification_events_event_type_check` to allow `'submitted_by_admin'`.
- **CLI Unpooled Enforcement (`migrations/migrate.js` & `lib/testDbGuard.js`):**
  - When `migrations/migrate.js` executes as a non-production CLI (`require.main === module` or `options.enforceCliDevGuard`), it calls `resolveVerifiedMigrationDatabaseUrl(env)` from `lib/testDbGuard.js`, strictly requiring `DB_DEV_DATABASE_URL_UNPOOLED`, rejecting `-pooler.` hostnames, and refusing fallback to `DATABASE_URL`.
  - Programmatic `runMigration({ source, dbConfig })` preserves `resolveDatabaseConfig()` compatibility for startup safety tests.

---

## 4. PostgreSQL SSL Warning Root Cause & Secure Fix

- **Captured Warning (`NODE_OPTIONS="--trace-warnings"`):**
  ```text
  Warning: SECURITY WARNING: The SSL modes 'prefer', 'require', and 'verify-ca' are treated as aliases for 'verify-full'.
  In the next major version (pg-connection-string v3.0.0 and pg v9.0.0), these modes will adopt standard libpq semantics, which have weaker security guarantees.
  To prepare for this change:
  - If you want the current behavior, explicitly use 'sslmode=verify-full'
  - If you want libpq compatibility now, use 'uselibpqcompat=true&sslmode=require'
  ```
- **Originating Package & Stack Trace:**
  - Originating packages: `pg@8.23.1` and `pg-connection-string@2.14.1`.
  - Stack trace: `deprecatedSslModeWarning` (`node_modules/pg-connection-string/index.js:222:13`) -> `parse` (`index.js:149:11`) -> `new ConnectionParameters` (`pg/lib/connection-parameters.js:60:42`) -> `new Client` -> `BoundPool.newClient` (`pg-pool/index.js:241:20`) -> `db/index.js`.
  - Root cause: `.env` and Neon connection strings used `?sslmode=require`. Both pooled (`db.getPool()`) and direct (`migrations/migrate.js`, `db.createDirectClient()`) paths passed the raw `?sslmode=require` string into `pg`, triggering `deprecatedSslModeWarning` even though `ssl: { rejectUnauthorized: true }` was already configured.
- **Secure Fix (`db/connectionResolver.js`, `db/index.js`, `migrations/migrate.js`):**
  - Added `normalizePgSslConnectionString(urlStr, env)` in `db/connectionResolver.js`, rewriting `sslmode=prefer|require|verify-ca` to `sslmode=verify-full` immediately before constructing `pg.Pool` or `pg.Client`.
  - Preserves existing behavior untouched when `ALLOW_INSECURE_DB_SSL=true`, `uselibpqcompat=true`, `sslmode=disable`, or local hosts (`localhost`, `127.0.0.1`, `::1`, `[::1]`) are specified.
  - `resolveDatabaseConfig()` continues returning raw input strings unchanged so `tests/test_connection_resolver.js` remains backward compatible, while `db/index.js` (`getPool()`, `createDirectClient()`) and `migrations/migrate.js` normalize connection strings while keeping `ssl: { rejectUnauthorized: true }` by default.
  - Verified under `NODE_OPTIONS="--trace-warnings"` on both live `DB-DEV` pooled/direct checks and `npm run dev`: **0 SSL deprecation warnings**.

---

## 5. Pool & Transaction Reliability

- **Bounded Query & Statement Timeouts (`db/index.js`):**
  - Added `resolvePgTimeouts(env)` configuring `PG_STATEMENT_TIMEOUT_MS`, clamped to `[5000, 120000]` ms (default `30000` ms).
  - Applied both server-side `statement_timeout` and client-side `query_timeout` to `pg.Pool` (`max` clamped `[5, 100]`, default `25`, `connectionTimeoutMillis: 30000`, `idleTimeoutMillis: 30000`, `keepAlive: true`) and `createDirectClient()` (`connectionTimeoutMillis: 15000`).
- **Dedicated Direct Client Factory (`createDirectClient` / `getDirectClient`):**
  - Exported `createDirectClient(options)` on `db/index.js` using normalized `directUrl` and validated SSL/timeout options for short-lived operations incompatible with PgBouncer transaction pooling (e.g., session advisory locks).
- **Transaction Safety & Idempotent Shutdown:**
  - `withTransaction(callback)` attaches a per-client `error` listener (`clientError`), rolls back safely when `!clientError`, removes the listener in `finally`, and passes `Boolean(clientError)` to `client.release(...)` so broken sockets are destroyed rather than returned to the pool.
  - `close()` caches an in-flight `closingPromise` and clears `pool = null`, guaranteeing `pool.end()` executes at most once across concurrent or repeated shutdown calls.

---

## 6. Schema Readiness vs Liveness Architecture

- **Cached Static Schema Extraction (`lib/schemaPreflight.js`):**
  - Added bounded directory-signature caching (`expectedSchemaCache` and `repoRefsCache`, max 16 entries, keyed by resolved path, file count, latest `mtimeMs`, and total byte size) around `extractExpectedSchemaFromMigrations()` and `extractRepoTableReferences()`. Repeated `/health/ready` probes avoid re-parsing 80 SQL files from disk while automatically invalidating on file edits.
  - Classified `RUNTIME_OPTIONAL_TABLES` (`staff_push_subscriptions`, `attendance_reminders`, `attendance_reminder_audit_events`) and `OPTIONAL_MIGRATION_VERSIONS` (`091`) separately from required schema tables/migrations.
- **6-State Schema Classification (`db/index.js` `readinessCheck()`):**
  - `readinessCheck()` distinguishes connectivity (`healthCheck()`) from schema verification and classifies `schemaState` into six explicit states:
    1. `compatible` (`schemaReady: true`)
    2. `pending_optional_migrations` (`schemaReady: true`)
    3. `pending_required_migrations` (`schemaReady: false`)
    4. `incompatible_schema` (`schemaReady: false` — triggered on checksum mismatches, missing repo tables, missing required columns/tables, or missing `meta.schema_migrations` `42P01`)
    5. `unknown_status` (`schemaReady: false` — non-`42P01` query/permission errors without masking `expectedMigrationCount`)
    6. `db_unavailable` (`healthy: false, schemaReady: false`)

---

## 7. Authentication & Session Lifecycle

- **Backend Probe Contract & Fail-Closed Outage Handling (`server.js`, `routes/v1/authRouter.js`, `services/securityPolicyService.js`):**
  - Preserved `GET /api/v1/auth/session` returning HTTP `401` (`UNAUTHORIZED`) when unauthenticated, maintaining contract compatibility with `tests/test_phase10_4_integration_contracts.js` and `tests/test_b7_a_v1_api_migration.js`.
  - Updated `resolveAdminSession()` and `resolveStaffSession()` in `server.js` to pass `{ rethrowOnDbError: true }` to `getSessionInfo()`, throwing `isTransientSessionError = true` on DB outages. `securityPolicyService.authenticateRequest()` catches transient lookup failures and returns HTTP `503` (`SERVICE_UNAVAILABLE`) instead of misleading `401`.
  - Hardened `isStaffSelfRoute` resolution in `server.js` (`/api/v1/workforce/me/*`, `/api/v1/auth/staff/logout`): preserves `503`, `403`, `inactive` (`details.inactive = true`), and Bearer `401` directly without falling back to `admin` cookies; admin fallback runs only on unauthenticated `401` without `inactive` and without a `Bearer` header.
  - Updated `getSessionInfo()` in `server.js` to return `{ valid: false, userType: 'staff', inactive: true, error }` when `authService.validateSession()` reports an inactive staff account.
- **Admin & Staff Frontend 6-State `authState` Machines:**
  - **`admin-react/src/lib/authContext.jsx`, `admin-react/src/lib/apiClient.js`, `admin-react/src/shell/LoginGate.jsx`:** Exposed `authState` (`'initializing' | 'authenticated' | 'unauthenticated' | 'session_expired' | 'authorization_denied' | 'service_unavailable'`) alongside backward-compatible `status` (`'checking' | 'authenticated' | 'unauthenticated'`). Startup `401` probes and non-admin `actorType !== 'admin'` responses transition cleanly to `unauthenticated` with zero error toast or redirect loop; mid-session `401` sets `session_expired`; `403` sets `authorization_denied`; `5xx`/network outage sets `service_unavailable` with a `Retry Connection` control. Preserved exact `apiClient.js` contract substrings asserted by `test_phase10_4_integration_contracts.js`.
  - **`staff-react/src/lib/staffAuthContext.jsx`, `staff-react/src/lib/apiClient.js`, `staff-react/src/shell/StaffLoginGate.jsx`, `staff-react/src/lib/i18n.jsx`:** Exposed the same 6-state `authState` while preserving offline PWA cached roster restoration (`cwp_react_staff_hint` + IndexedDB `loadAuthorizedRoster`). Updated `StaffApiError` and `extractApiErrorInfo()` in `staff-react/src/lib/apiClient.js` to extract `error.message` (eliminating `"[object Object]"`) and forward `details.inactive` (`errObj?.details?.inactive`) and `forbidden: status === 403`.

---

## 8. Cookie, CSRF & Proxy Security

- **Cookie Attributes (`services/adminSecurityService.js`, `services/securityPolicyService.js`):**
  - Session cookies remain `HttpOnly`, `Path=/`, `SameSite=Lax`, with `Secure` driven dynamically by `isHttpsRequest(req)` (checks `req.socket.encrypted` and comma-separated `x-forwarded-proto` / `x-forwarded-protocol` headers for Railway/reverse proxies while allowing local HTTP and LAN testing).
  - Double-submit CSRF cookies (`cwp_csrf` for Admin, `cwp_stf_csrf` for Staff) are validated via constant-time `crypto.timingSafeEqual` (`timingSafeEqualStrings`), with `X-CSRF-Token` verified on cookie-authenticated mutations in `routes/v1/router.js`.
- **Strict Admin/Staff Session & Cookie Isolation:**
  - Admin (`cwp_adm_sess`, `cwp_csrf`, `cwp_adm_dev`) and Staff (`cwp_stf_sess`, `cwp_stf_csrf`) cookies are strictly isolated with zero cross-pairing.
  - `Authorization: Bearer` headers take strict precedence over ambient cookies with zero fallback to cookies on invalid/expired Bearer tokens.

---

## 9. Public vs Administrative Branding Architecture

- **Unauthenticated Public Endpoint (`GET /api/v1/branding/public`):**
  - Whitelisted `pathname === '/api/v1/branding/public'` in `server.js` `isPreAuthV1` and dispatched in `routes/v1/router.js` -> `routes/v1/brandingRouter.js`.
  - `pickPublicBrandingAllowlist()` emits strictly non-sensitive visual fields: `{ version, appIcon, headerLogo, loginLogo, darkLogo, compactMark, customSlots }`.
  - Sets `Cache-Control: no-cache` and `ETag: "branding-v<version>"`, returning `304 Not Modified` on `If-None-Match` hits and falling back safely to `publicConfig(null)` via `appBrandingService.getPublic()` if the database is unavailable.
- **Administrative Protection (`GET /api/v1/branding`, `/history`, `PUT /api/v1/branding`):**
  - `GET /api/v1/branding` requires an authenticated `admin` actor (`401` unauthenticated, `403` for staff actors, `Cache-Control: no-store`).
  - `GET /api/v1/branding/history` and `PUT /api/v1/branding` enforce `superadmin` authorization, optimistic version locking (`expectedVersion` -> `409`), MIME/magic-byte validation (`<= 2MB`), and dimension checks.
- **Iterative SVG Guard (`services/appBrandingService.js`):**
  - `hasSvgPattern()` performs up to 3 passes of `decodeURIComponent` and raw hex `%xx` decoding (`decodeHexTokens`) before matching `SVG_RE` (`.svg`, `f_svg`, `image/svg+xml`), blocking encoded bypasses such as `w_200%2Cf_svg`, `f%5Fsvg`, and `.%73vg` in `safe()` and `isApprovedCloudinaryImageUrl()`.
- **Pre-Login Frontend Updates (`admin-react/src/lib/BrandLogo.jsx`, `staff-react/src/lib/BrandLogo.jsx`):**
  - Both portals fetch `/api/v1/branding/public` pre-login with `{ cache: force ? 'no-cache' : 'default' }`, deduplicating in-flight requests, applying `/cwp-logo.png` fallback, managing dark-surface plates, syncing cross-tab `BroadcastChannel`/`localStorage` refreshes, and updating browser favicons/apple-touch-icons without triggering pre-login `401` errors.

---

## 10. Structured Logging & Context-Aware Error Severity

- **Severity Levels (`lib/logger.js`):**
  - Added `logger.debug(event, details)` gated by `LOG_LEVEL` (`debug: 10`, `info: 20`, `warn: 30`, `error: 40`, `audit: 50`), defaulting to `info` unless `LOG_LEVEL=debug`.
  - Supports `LOG_FORMAT=pretty` (human-readable single-line local output) and `LOG_FORMAT=json` (automatically selected in Railway/production or when configured).
- **Context-Aware API Routing Severity (`routes/v1/router.js`, `routes/v1/authRouter.js`):**
  - Expected unauthenticated `401` bootstrap/session probes (`GET /api/v1/auth/session`, `/workforce/me/attendance`, `/workforce/me/roster`, `/workforce/me/today` without a `Bearer` header) log at `logger.debug('auth_session_probe_unauthenticated', ...)`.
  - Suspicious `401` failures (invalid `Bearer` token or non-probe routes) log at `logger.warn('api_v1_auth_rejected', ...)`.
  - `403` authorization/CSRF denials preserve `logger.audit('authorization_denied', ...)`.
  - `429` logs at `logger.warn('api_v1_rate_limited', ...)`; other `4xx` client/not-found errors log at `logger.info('api_v1_client_error', ...)`.
  - `>= 500` errors log at `logger.error('api_v1_request_error', ...)` and pass through `sanitizeServerError(err, statusCode)` so raw SQL text, DB errors, and stack traces never leak in HTTP 500 responses.
  - Replaced raw `console.error` calls in `routes/v1/brandingRouter.js` and `services/authSessionService.js` with structured `logger.error`.

---

## 11. Secret Redaction & Correlation IDs

- **Credential & PII Scrubbing (`lib/logger.js`):**
  - `sanitizeString()` and `sanitizeValue()` scrub:
    - Embedded PostgreSQL URL credentials (replaced with `postgresql://[REDACTED]@<host>`)
    - Embedded Cloudinary URL credentials (replaced with `cloudinary://[REDACTED]@<cloud>`)
    - Inline `Bearer <token>` values
    - Session/CSRF cookies (`cwp_adm_sess`, `cwp_stf_sess`, `cwp_adm_dev`, `cwp_csrf`, `cwp_stf_csrf`)
    - Sensitive query/key-value parameters (`access_token`, `refresh_token`, `token`, `api_secret`, `api_key`, `apikey`, `password`, `secret`, `signature`, `cloudinary_url`, `csrf`, `pin`)
    - Sensitive object keys (`SENSITIVE_KEY_RE`, `SENSITIVE_SUBSTR_RE`), KYC URLs (`[REDACTED_KYC_URL]`), and phone masking (`******1234`).
- **Correlation & Request Context (`lib/requestContext.js`, `server.js`, `routes/v1/router.js`, `services/jobRunnerService.js`):**
  - `server.js` resolves/generates `X-Request-Id` on every incoming HTTP request and wraps execution in `requestContext.runWithContext({ requestId })`.
  - `routes/v1/router.js` populates `actor`, `businessUnitId`, and `cityId` on `requestContext` without fabrication.
  - `jobRunnerService.runTrackedJob()` binds a UUID `correlationId` as `requestId` (`actor: 'system_cron'`, `action: jobName`) for end-to-end log and `job_execution_logs` correlation.

---

## 12. Job Runner Timing & Duration Semantics

- **Root Cause of Prior Discrepancy:** Previously, `jobRunnerService.runTrackedJob()` captured `startedAt = Date.now()` before `isJobExecutionLogsTableReady()` and `startJobRun()` Neon round-trips, while PostgreSQL `started_at = CURRENT_TIMESTAMP` and `job_started` log emission occurred *after* `startJobRun()`. That caused `duration_ms` to inflate by ~850–1,870 ms over `finished_at - started_at`.
- **Monotonic Separation (`services/jobRunnerService.js`):**
  - Records `wrapperStartNs = process.hrtime.bigint()`, executes `isJobExecutionLogsTableReady()` and `startJobRun()` first, then captures `execStartNs = process.hrtime.bigint()`, computes `setupDurationMs`, and emits `job_started`.
  - Upon completion or failure, captures `execEndNs = process.hrtime.bigint()` and computes:
    - `processingDurationMs`: monotonic execution time of `fn()` (persisted as `duration_ms` in `job_execution_logs`, matching wall-clock `finished_at - started_at`).
    - `setupDurationMs`: pre-execution DB log initialization latency.
    - `totalDurationMs`: end-to-end wrapper duration (`setup + processing + overhead`).
  - Zero-record job executions succeed cleanly with `status: 'succeeded'` and `recordsProcessed: 0`.
  - Live `npm run dev` verification (`dcc_startup_catchup`): `setupDurationMs=277 processingDurationMs=2564 durationMs=2564 totalDurationMs=2841 recordsProcessed=0`.

---

## 13. DCC Scheduler, Advisory Locks & Graceful Shutdown

- **Neon `-pooler` Advisory Lock Fix (`services/dccSchedulerService.js`):**
  - Replaced pooled `db.query('SELECT pg_try_advisory_lock(...)')` calls with `acquireLockClient(db, deps)` inside `withAdvisoryLock()`.
  - When running against Neon `-pooler` (or `db.createDirectClient`), opens a short-lived dedicated unpooled/direct `pg.Client` (with an `'error'` listener and normalized SSL), acquires `pg_try_advisory_lock(hashtext($1))`, runs the job, and unconditionally calls `pg_advisory_unlock(hashtext($1))` and `client.end()` in `finally` — eliminating orphaned PgBouncer session locks. Mocked `deps.db.query` remains supported for unit tests.
- **Expanded Lock Coverage & Stale Run Recovery (`services/dccSchedulerService.js`, `db/repositories/jobExecutionLogsRepo.js`):**
  - Wrapped `runDailyDccRenewalAndJobCycle` (`cwp_dcc_renewal_scheduler`), `runDccMissedSweep` (`cwp_dcc_missed_sweep`), and `runAutoVerifyExpiredJobs` (`cwp_auto_verify_expired_jobs`) with dedicated advisory locks alongside row-level idempotent updates.
  - Added `jobExecutionLogsRepo.recoverStaleRunningJobs({ maxAgeMinutes = 30 })`, invoked on startup before schedulers start when DB is healthy and schema-ready: marks abandoned `'running'` rows older than `maxAgeMinutes` as `status = 'failed'`, `error_summary = 'abandoned_stale_run_recovered'`, and `metadata.recoveryReason = 'stale_running_recovered'` (without altering migration `050`'s `CHECK` constraint).
- **Environment Controls & Graceful Shutdown:**
  - `getSchedulerConfig(env)` honors `DCC_SCHEDULER_ENABLED`, `DCC_STARTUP_CATCHUP_ENABLED`, and `AUTO_VERIFY_JOBS_ENABLED` (defaulting `true` in dev/prod unless `'false'`, and `false` in `NODE_ENV=test`).
  - `stopSchedulers({ timeoutMs })` clears all tracked `timeouts` and `intervals` and awaits in-flight tracked job promises up to `timeoutMs`. `server.js` `handleShutdown(signal)` sets `lifecycle.state = 'shutting_down'`, clears runtime intervals, stops attendance reminders and `dccSchedulerService`, closes the HTTP server, and runs `db.close()`.

---

## 14. Staff Car Wash Booking Visibility vs DCC Separation Verification

- Verified `staffPortalService.js`, `serviceJobsRepo.js`, `dccDailyJobsRepo.js`, and `specialJobsService.js` maintain strict separation between DCC daily cleaning stops and entitlement/service bookings (car wash, detailing, solar):
  - `tests/test_staff_booking_visibility_and_assignment_regression.js` executed and passed **12/12** checks:
    1. `findDispatchedForStaff` uses `LEFT JOIN public.service_locations` (never drops jobs missing location rows).
    2. `assignStaff` supports `scheduledTime` and `allowEnrolled` resets.
    3. Dual DCC + Car Wash staff sees both DCC stops and car wash jobs with `scheduledTime` while filtering unauthorized categories.
    4. DCC-only staff receives zero non-DCC service jobs.
    5. Car-wash-only staff receives car wash jobs and zero DCC stops.
    6. Multi-category staff routes `car_wash`, `detailing`, and `solar` to separate buckets.
    7. Inactive staff is rejected from roster access.
    8. `computeStaffDataVersion` invalidates when `scheduledTime` or `notes` change.
    9. `reassignSpecialJob` handles `enrolled` transfers, blocks `in_progress` with `409`, and fails closed on zero-row races.
    10. `getSpecialJobsAdmin` forwards `scheduledDate` filters cleanly.
    11. `emitStaffEvent` matches both `staffId` UUID and `staffCode`.
    12. `rescheduleServiceJob` emits `STAFF_JOB_RESCHEDULED` to assigned staff.

---

## 15. Cloudinary & Media Storage Architecture

- **Accurate Integration Classification (`services/mediaUploadService.js`):**
  - Added `getMediaStorageStatus(env, { available })` classifying storage into `'configured' | 'optional_not_configured' | 'missing_required' | 'unavailable'` with explicit `fallbackMode` (`null | 'local_uploads' | 'fail_closed'`).
- **Fail-Closed Production Persistence:**
  - When `NODE_ENV=production` or `REQUIRE_PERSISTENT_MEDIA=true`, `saveLocalUpload()` and `uploadToCloudinary()` **never** fall back to ephemeral local disk (`uploads/`) — both unconfigured credentials and double-failed Cloudinary upload retries throw HTTP `503` (`PERSISTENT_MEDIA_UNAVAILABLE`).
  - In local development/test with Cloudinary unconfigured, `getMediaStorageStatus` reports `optional_not_configured` (`fallbackMode: 'local_uploads'`), surfaced as `[INFO] Media Storage: Not configured (using local uploads/ fallback in dev)` in the startup banner instead of the prior misleading `[OK] Cloudinary Status: Pending Environment Variables`.

---

## 16. Application Startup Lifecycle & Health Architecture

- **Explicit Lifecycle States & Bounded Timings (`server.js`):**
  - Tracks `lifecycle.state` across `'starting'`, `'listening'`, `'ready'`, `'degraded'`, `'not_ready'`, `'shutting_down'`, and `'failed'`.
  - Records monotonic stage durations in `lifecycle.timings`: `envValidationMs`, `dbReadinessMs`, `httpListenMs`, `schedulerInitMs`, and `totalStartupMs`.
- **Sanitized Health & Readiness Endpoints (`server.js`):**
  - **`/health/live` (aliases `/healthz`, `/ping`):** Process liveness probe returning `200` (`liveness: 'alive'`) unless `shutting_down` or `failed` (`503`). Contains zero DB hostnames, secrets, or production domains.
  - **`/health/ready` (aliases `/ready`, `/readyz`):** Evaluates `db.readinessCheck()`, `startupSafety.validateStartupConfig()`, and `lifecycle.state`. Returns `200` when `ready` (or `degraded` only for optional degradation such as `optional_not_configured` media in dev or `pending_optional_migrations`), and `503` (`not_ready`) when DB is unconfigured/unreachable, schema is incompatible or has pending required migrations, config is invalid, or server is shutting down.
  - **`/health`:** Comprehensive sanitized diagnostic payload preserving `status`, `liveness`, `readiness`, `lifecycleState`, `schemaReady`, `schemaState`, `checks`, `mediaStorage`, and `timings` without exposing DB hostnames, secrets, or `cwpdetailers.in` in local dev.
- **Truthful Startup Output (`server.js`):**
  - Emits `[OK]`, `[INFO]`, `[WARN]`, `[ERROR]`, `[DISABLED]`, `[SKIPPED]`, `[DEGRADED]` tags in local pretty mode, or structured JSON `server_started` logs when `LOG_FORMAT=json` / Railway hosted.

---

## 17. Port Cleaner & Local Development Tooling

- **Safe Ownership-Verified Port Cleaner (`scripts/clean-port.js`):**
  - Inspects active TCP listeners (`Get-NetTCPConnection` + `Win32_Process` on Windows; `lsof` + `ps` on Unix) before terminating any process.
  - `isOwnedCwpProcess()` protects system PIDs (`pid <= 4`), self/parent PIDs, browsers/IDEs/databases (`chrome.exe`, `msedge.exe`, `Code.exe`, `postgres.exe`), and any Node/Vite process whose command line references an external directory (`hasExternalPath` check for drive paths, UNC paths, `/...`, `../`, or non-local subpaths) or `-e`/`--eval`.
  - Non-CWP listeners log `[WARN] Port <port> held by non-CWP process (<name>, PID <pid>) — skipping termination` unless `--force` / `CLEAN_PORT_FORCE=true` is explicitly passed.
  - Strict CLI validation in `parsePorts()`: invalid `--port` / `--ports` arguments (e.g., `--port=99999`, `--port=abc`, `--port=0`, `--port`, `--ports=invalid,70000`) throw and exit `1` cleanly instead of silently falling back to `PORT` `3005`.
- **Regression Suites:** Verified by `tests/test_clean_port_and_env.js` (4/4), `tests/test_clean_port_unrelated_vite_regression.js` (PASS), and `tests/test_challenger_regressions.js` (2/2).

---

## 18. Production Domain Isolation & LAN Mobile Binding

- **Configurable Host Binding (`server.js`):**
  - `HOST = (process.env.HOST || process.env.BIND_HOST || '0.0.0.0').trim() || '0.0.0.0'`, preserving the owner's LAN mobile staff PWA testing workflow by default while allowing `HOST=127.0.0.1` for isolated localhost runs.
- **Production Domain Isolation (`server.js`, `services/seoConfig.js`):**
  - In `server.js`, `resolveLocalSafeDomain()` and `resolvePublicOriginUrl()` resolve `PUBLIC_BASE_URL` or `http://localhost:${PORT}` during local non-Railway development, preventing `https://cwpdetailers.in` from appearing in local startup banners, `server_started` JSON logs, or `/health` responses.
  - `seoConfig.getDomain()` / `seoConfig.getBaseUrl()` optionally honor `PUBLIC_BASE_URL` when `CUSTOM_DOMAIN` and `RAILWAY_PUBLIC_DOMAIN` are unset, while preserving the canonical `cwpdetailers.in` fallback required by SEO sitemaps, `robots.txt`, and `tests/test_homepage_and_careers_qa.js`.

---

## 19. Environment Governance & Example Templates

Updated and validated all three non-secret templates with `sslmode=verify-full`, `AUTO_MIGRATE=false`, `ALLOW_INSECURE_DB_SSL=false`, and placeholder credentials only:
- **`.env.example`:** Master `[DEV]` / `[PROD]` / `[SHARED]` reference covering server binding (`HOST`, `BIND_HOST`, `PORT`, `CLEAN_PORTS`, `PUBLIC_BASE_URL`, `ALLOWED_ORIGINS`), logging (`LOG_LEVEL`, `LOG_FORMAT`), DB/pool/migration controls (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DB_DEV_DATABASE_URL*`, `TEST_DATABASE_URL*`, `PG_POOL_MAX`, `PG_STATEMENT_TIMEOUT_MS`, `ALLOW_INSECURE_DB_SSL`, `AUTO_MIGRATE`, `CWP_V1_PG_GUARD`), auth/session secrets (`ADMIN_PASSWORD`, `SESSION_SECRET`, `STAFF_PIN_PEPPER`), schedulers (`DCC_SCHEDULER_ENABLED`, `DCC_STARTUP_CATCHUP_ENABLED`, `AUTO_VERIFY_JOBS_ENABLED`, `ATTENDANCE_REMINDER_SCHEDULER_ENABLED`), media (`CLOUDINARY_*`, `REQUIRE_PERSISTENT_MEDIA`), and Communication Center flags.
- **`.env.development.example`:** Local `DB-DEV` development template with mock communication adapters enabled and live channels disabled.
- **`.env.test.example`:** Isolated automated test template (`NODE_ENV=test`, `HOST=127.0.0.1`, `PORT=5999`, schedulers disabled, `DISABLE_LIVE_SHEETS=true`, `REQUIRE_PERSISTENT_MEDIA=false`).

---

## 20. Admin & Staff Frontend Build, Typecheck & PWA Verification

- **Admin Portal (`admin-react/` -> `public/admin-react/`):**
  - `npm run build:admin` (Vite v6.4.6): transformed 2,449 modules, built `public/admin-react/` cleanly (exit `0`).
- **Staff PWA (`staff-react/` -> `public/staff-react/`):**
  - `npm run typecheck:staff` (`tsc -p staff-react/jsconfig.json --noEmit`): passed cleanly (exit `0`).
  - `node scripts/check-staff-i18n.cjs`: passed cleanly (exit `0`, including new `login.serviceUnavailable`, `login.retryConnection`, and `login.accessDenied` keys).
  - `npm run build:staff` (Vite v6.4.6): transformed 117 modules, built `public/staff-react/` cleanly (exit `0`).
  - `staff-react/public/sw.js` (copied to `public/staff-react/sw.js`): bumped `CACHE_NAME` to `'cwp-staff-react-v1.4.0'`, preserving `/api/` and `/api/v1/` network-only exclusions and IndexedDB (`cwp_staff_react_offline_v1`) retention.
- **Bundle Integrity (`scripts/verify-generated-bundles.cjs`):**
  - Passed both `PASS admin generated bundle references` and `PASS staff generated bundle references` (exit `0`).

---

## 21. Full Test & Browser Verification Matrix

### 21.1 Builds, Typechecks & Automated Suites (Gate 1 & Gate 2)

| Command | Exit Code | Result / Evidence |
|---|---|---|
| `npm run build:admin` | 0 | Vite v6.4.6 built 2,449 modules into `public/admin-react/` in 5.66s |
| `npm run typecheck:staff` | 0 | `tsc -p staff-react/jsconfig.json --noEmit` clean |
| `node scripts/check-staff-i18n.cjs` | 0 | Translation encoding & keys verified |
| `npm run build:staff` | 0 | Vite v6.4.6 built 117 modules into `public/staff-react/` in 1.79s |
| `node scripts/verify-generated-bundles.cjs` | 0 | Admin & Staff generated bundle references verified |
| `npm test` (12 suites) | 0 | All 12 suites passed (`phase1_closure`, `connection_resolver`, `db_guard_security`, `startup_safety`, `phase1c_migration_safety`, `phase10_stage10_1_command_centre`, `phase10_4_integration_contracts`, `wp02_staff_me_today_auth`, `b9_6_workflow_assurance`, `b9_7_gap_closure`, `ai_governance_phase1`, `ai_owner_security_phase2`) |
| `node tests/test_db_ssl_and_readiness.js` | 0 | 5/5 passed (live DB-DEV `schemaState: "compatible"`, 80/80, 0 SSL warnings under `--trace-warnings`) |
| `node tests/test_logging_and_branding_contracts.js` | 0 | 5/5 passed (debug gating, redaction, `/branding/public` allowlist & `ETag`/`304`, RBAC, `router.js` severity & 500 sanitization, 503 session outage) |
| `node tests/test_scheduler_health_and_media.js` | 0 | 10/10 passed (timing semantics, stale recovery, dedicated direct advisory locks, toggles, shutdown, media fail-closed 503, `/health/*`, `isStaffSelfRoute` 503/403 fallback isolation) |
| `node tests/test_clean_port_and_env.js` | 0 | 4/4 passed (CLI port validation, ownership filter, non-CWP skip, `.env*.example` governance) |
| `node tests/test_clean_port_unrelated_vite_regression.js` | 0 | Passed (unrelated external Vite processes skipped) |
| `node tests/test_challenger_regressions.js` | 0 | 2/2 passed (percent-encoded SVG URL rejection & invalid `--port` CLI rejection) |
| `node tests/test_baseline_and_readiness.js` | 0 | 5 checks passed |
| `node tests/test_phase11_4_boot_safety.js` | 0 | 7/7 passed |
| `node tests/test_staff_booking_visibility_and_assignment_regression.js` | 0 | 12/12 passed |
| `node tests/test_b7_a_v1_api_migration.js` | 0 | 7/7 passed |
| `node tests/test_b7_b1_canonical_decoupling.js` | 0 | 7/7 passed |
| `node tests/test_phase9_staff_pwa.js` | 0 | 5/5 passed |
| `node tests/test_job_report_architecture.cjs` | 0 | Passed (9 assertions) |
| `node tests/test_manual_payment_workflow.cjs` | 0 | Passed |
| `node tests/test_attendance_workflow_fixtures.cjs` | 0 | Passed |
| `node tests/test_lead_conversion_concurrency.cjs` | 0 | Passed |
| `node tests/test_payment_dues_ui.cjs` | 0 | Passed (6/6 viewport/theme cells) |
| `node tests/test_staff_workflow_ui.cjs` | 0 | Passed (6/6 viewport/theme cells) |
| `node -r ./tests/helpers/batch04LiveEnv.cjs tests/test_payroll_integrity_remediation.js` | 0 | 10/10 passed, 0 skipped (live DB-DEV lock test passed) |
| `git diff --check` | 0 | Clean (no whitespace errors) |

- **Gate 2 Independent Reviews:** Both Gate 2 Cold-Start Reviewer (`teamwork_reviewer`) and Gate 2 Empirical Challenger (`teamwork_challenger`) returned **PASS** after targeted repairs (`server.js` `isStaffSelfRoute` fallback isolation, `appBrandingService.js` iterative SVG decoding, `scripts/clean-port.js` strict CLI error exit & external-path guard, and `staff-react/src/lib/apiClient.js` `details.inactive` extraction).

### 21.2 Live `npm run dev` Startup Capture (Port `3198`, Redacted)

Executed with `PORT=3198`, `HOST=127.0.0.1`, `PUBLIC_BASE_URL=http://127.0.0.1:3198`, `NODE_OPTIONS="--trace-warnings"`, `LOG_LEVEL="debug"`:
- **PostgreSQL SSL Deprecation Warnings:** `0`
- **Startup Terminal Output:**
```text
> cwp-staff-viewer@3.2.1 predev
> node scripts/clean-port.js


> cwp-staff-viewer@3.2.1 dev
> node server.js

[SKIPPED] [Bootstrap] Auto-migration skipped (DISABLED_BY_ENV).
===============================================================
CWP Detailers & Motors — Application Startup Report
===============================================================
[INFO] Environment      : LOCAL DEVELOPMENT (LOCAL MACHINE)
[OK]   HTTP Listener    : http://127.0.0.1:3198 (127.0.0.1:3198)
[INFO] Local Endpoint   : http://127.0.0.1:3198 (prod domain fallback isolated)
[OK]   Database         : neondb (NEON_POOLED | DEVELOPMENT | ep-wea***.c-5.ap-southeast-1.aws.neon.tech)
[OK] Schema Readiness : compatible (applied=80/80, pending=0, missingTables=0)
[DISABLED] Migration Policy : DISABLED (AUTO_MIGRATE=false)
[INFO] Media Storage    : Not configured (using local uploads/ fallback in dev)
[OK]   Admin Auth       : Configured
[OK]   DCC Schedulers   : Active (gen=590m, missed=285m, catchup=true, autoVerify=true)
[OK] Comm Worker      : Started (poll=5000ms, mockMode=true)
[DEGRADED]   Lifecycle State  : DEGRADED (env=1ms, db=1948ms, listen=9ms, sched=65ms, total=2027ms)
===============================================================
[2026-12-26T13:39:35.128Z] INFO  job_started req=26d3c50f-509e-41a7-94b1-8342005a4229 actor=system_cron jobName=dcc_startup_catchup correlationId=26d3c50f-509e-41a7-94b1-8342005a4229 setupDurationMs=277
[2026-12-26T13:39:35.746Z] INFO  job_started req=76a11d58-118e-478a-b51b-d197058a7352 actor=system_cron jobName=auto_verify_expired_jobs correlationId=76a11d58-118e-478a-b51b-d197058a7352 setupDurationMs=895
```
- **Live HTTP Endpoint Probes:**
  - `GET /health/live` -> HTTP `200` (`{"status":"ok","liveness":"alive","state":"degraded","service":"cwp-data-app"}`, no DB host or secret)
  - `GET /health/ready` -> HTTP `200` (`status:"degraded"`, `schemaReady:true`, `schemaState:"compatible"`, `appliedMigrations:80`, `expectedMigrations:80`, `pendingMigrations:0`, `mediaStorage:"optional_not_configured"`)
  - `GET /api/v1/branding/public` -> HTTP `200` (`ETag: "branding-v0"`); `If-None-Match` -> HTTP `304`
  - `GET /api/v1/branding` (unauthenticated) -> HTTP `401`
  - `GET /api/v1/auth/session` (unauthenticated) -> HTTP `401`, logged at `DEBUG auth_session_probe_unauthenticated` (`hasErrorLog: false`)
  - `GET /staff/manifest.json` -> HTTP `200`; `GET /staff/sw.js` -> HTTP `200` (`cwp-staff-react-v1.4.0` verified)
  - Graceful shutdown released port `3198` cleanly (`remainingPids: []`).

### 21.3 Chromium Responsive, Theme, Favicon & PWA Verification (24 Cells)

Verified against live server (`http://127.0.0.1:3198`) across `/admin` and `/staff` in `light` and `dark` color schemes across `360x800`, `390x844`, `430x932`, `768x1024`, `1024x768`, and `1440x900`. On `/staff`, fresh browser contexts record `2` main-frame navigations due to the single initial Service Worker `clients.claim()` `controllerchange` reload (zero 3xx redirects, zero redirect loops):

| Portal | Theme | Viewport | `/branding/public` | `/branding` (pre-login) | Logo Loaded | Favicons (4) | Alerts/Toasts | `pageerror` | `5xx` | Horizontal Overflow |
|---|---|---|---|---|---|---|---|---|---|---|
| `/admin` | light | 360x800 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (360/360) |
| `/admin` | light | 390x844 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (390/390) |
| `/admin` | light | 430x932 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (430/430) |
| `/admin` | light | 768x1024 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (768/768) |
| `/admin` | light | 1024x768 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (1024/1024) |
| `/admin` | light | 1440x900 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (1440/1440) |
| `/admin` | dark | 360x800 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (360/360) |
| `/admin` | dark | 390x844 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (390/390) |
| `/admin` | dark | 430x932 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (430/430) |
| `/admin` | dark | 768x1024 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (768/768) |
| `/admin` | dark | 1024x768 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (1024/1024) |
| `/admin` | dark | 1440x900 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (1440/1440) |
| `/staff` | light | 360x800 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (360/360) |
| `/staff` | light | 390x844 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (390/390) |
| `/staff` | light | 430x932 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (430/430) |
| `/staff` | light | 768x1024 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (768/768) |
| `/staff` | light | 1024x768 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (1024/1024) |
| `/staff` | light | 1440x900 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (1440/1440) |
| `/staff` | dark | 360x800 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (360/360) |
| `/staff` | dark | 390x844 | 200 | 0 | True | All 200 | 0 | 0 | 0 | False (390/390) |
| `/staff` | dark | 430x932 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (430/430) |
| `/staff` | dark | 768x1024 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (768/768) |
| `/staff` | dark | 1024x768 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (1024/1024) |
| `/staff` | dark | 1440x900 | 200,200 | 0 | True | All 200 | 0 | 0 | 0 | False (1440/1440) |

---

## 22. Production Compatibility, Migration Prerequisites & Rollout Checklist

Before any owner-authorized deployment to Railway Production (`CWP MINOR APP NEW PROD`):

1. **Migration Prerequisites:**
   - Ensure `AUTO_MIGRATE=false` remains set in production runtime variables (`evaluateMigrationPolicy` keeps startup migrations disabled unless explicitly enabled).
   - Run controlled CLI migrations via `DATABASE_URL_UNPOOLED` against a verified backup-protected production window, including `110_manual_payment_allocation_requests.sql` if not yet applied on production, and rehearse blank-database initialization on a disposable branch if required.
2. **Required Production Environment Variables:**
   - `NODE_ENV=production`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `STAFF_PIN_PEPPER`, exact HTTPS `ALLOWED_ORIGINS` (no wildcard `*`), `PROD_DB_HOSTS` set to the exact canonical production Neon hostname, `ALLOW_INSECURE_DB_SSL=false`, and `PG_STATEMENT_TIMEOUT_MS=30000`.
   - **Cloudinary Required:** Supply `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (or `CLOUDINARY_URL`); in production, missing or unreachable Cloudinary fails closed with HTTP `503 PERSISTENT_MEDIA_UNAVAILABLE`.
   - **Logging & Domain:** Set `LOG_FORMAT=json` (or rely on Railway auto-detection), `LOG_LEVEL=info`, `PUBLIC_BASE_URL=https://cwpdetailers.in`, `CUSTOM_DOMAIN=cwpdetailers.in`.
   - **Communication Center Flags:** Keep `COMM_ENGINE_ENABLED=false` and `COMM_WORKER_ENABLED=false` until separate owner live-messaging cutover authorization.
3. **Railway Health Check & Deployment Verification:**
   - Configure Railway liveness/readiness probes to `/health/live` (startup/liveness) and `/health/ready` (readiness gating `200` on `schemaReady: true`, `503` otherwise).
   - Confirm zero SSL warnings in deployment logs, confirm `GET /api/v1/branding/public` returns `200` while `GET /api/v1/branding` returns `401` pre-login, and verify Staff PWA Service Worker upgrades cleanly from prior caches to `cwp-staff-react-v1.4.0`.
4. **Release Authorization Gate:**
   - No `git commit`, `git push`, Railway deployment, or production DB mutation has been executed; all remain gated on explicit owner approval.

---

## 23. Final Architecture Hardening & Release Closure (Phases 13–18)

Executed immediately after the Gate 1 + Gate 2 baseline to close all remaining frontend, database-isolation, scheduler-recovery, media-error, and live port-3005 verification items without repeating previously verified work.

### 23.1 Phase 13 — Remaining Frontend Corrections

- **Admin Login Password Toggle Alignment (`admin-react/src/components/ui/Input.jsx`, `admin-react/src/shell/LoginGate.jsx`):**
  - Added an optional `trailingAction` slot inside `<Input>`'s `<div className="relative flex items-center">` (with `paddingRight: '2.5rem'`), replacing the hardcoded `top-[30px]` overlay in `LoginGate.jsx`.
  - Live Chromium bounding-box measurements on `http://localhost:3005/admin`:
    - Desktop (`1440x900`): `inputCenterY = 508.35`, `btnCenterY = 508.35` (`diff = 0 px`).
    - Tablet (`768x1024`): `inputCenterY = 570.35`, `btnCenterY = 570.35` (`diff = 0 px`).
    - Mobile (`390x844`): `inputCenterY = 483.15`, `btnCenterY = 483.15` (`diff = 0 px`).
- **Staff Pre-Login Probe & Protected Query Gating:**
  - Switched `staff-react/src/lib/staffAuthContext.jsx` from probing `/api/v1/workforce/me/attendance` to `GET /api/v1/auth/session?actor=staff`.
  - Added `actor=staff` handling in `server.js` (so dual-cookie browsers never resolve an admin cookie as a staff session) and updated `routes/v1/authRouter.js` to return `cwp_stf_csrf` when `scope.actorType === 'staff'` (fixing a latent bug where staff session probes returned the admin `cwp_csrf` cookie).
  - Gated all protected Staff React queries on `Boolean(isAuthenticated && staff?.staffId ...)` across `TodayPage.jsx`, `AttendancePage.jsx`, `JobsPage.jsx`, `ProfilePage.jsx`, `MonthlyAttendanceCalendar.jsx`, and `StaffSolarVisitsPanel.jsx`.
  - Added `queryClient.cancelQueries()` + `queryClient.clear()` on logout and account switching in both `staff-react/src/App.jsx` and `admin-react/src/App.jsx`, added `cancelQueries` to `staff-react/src/env.d.ts`, and reset `morningCheckedForRef` / `acknowledgedIdsRef` in `staff-react/src/lib/attendanceReminders.jsx`.
  - Updated `tests/test_staff_workflow_ui.cjs` fixture to mock `/api/v1/auth/session` (`{ valid: true, actorType: 'staff', csrfToken: 'demo-csrf' }`).
  - Verified live in Chromium on `http://localhost:3005/staff` (desktop, tablet, mobile, including resizes and tab blur/refocus): **0** pre-login requests to `/api/v1/workforce/me/attendance`, `/api/v1/workforce/me/roster`, or `/api/v1/branding`; single `GET /api/v1/auth/session?actor=staff` → `401` and `GET /api/v1/branding/public` → `200`.
- **Rebuilds:** `npm run build:admin`, `npm run typecheck:staff`, `node scripts/check-staff-i18n.cjs`, `npm run build:staff`, and `node scripts/verify-generated-bundles.cjs` all exited `0`.

### 23.2 Phase 14 — Database & Test Isolation

- **Audit Finding:** `TEST_DATABASE_URL` and `DB_DEV_DATABASE_URL` intentionally share the owner-approved canonical replica (`ep-weathered-frost-bi6gwflo*.c-5.ap-southeast-1.aws.neon.tech / neondb`) per `docs/POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md`. No paid infrastructure was provisioned.
- **Hardening (`lib/testDbGuard.js`):**
  - Added `describeDatabaseIsolation(env)` returning `mode` (`shared_db_dev | dedicated_test_db | unconfigured | forbidden`) with zero credential exposure.
  - Added `assertIsolatedOrRollbackSafe(env, { allowSharedDbDev })` so destructive schema/truncate tests refuse to run against shared `DB-DEV` unless explicitly opted in.
  - Confirmed `migrations` count = `80` (`000`–`110`), `110` applied (`payments.requested_allocations` `jsonb`, nullable).

### 23.3 Phase 15 — Scheduler Concurrency & Recovery Hardening

- **Heartbeat & Lock-Aware Recovery (`db/repositories/jobExecutionLogsRepo.js`, `services/jobRunnerService.js`):**
  - Added `touchJobHeartbeat(id)` writing `metadata.lastHeartbeatAt` (UTC ISO).
  - Updated `runTrackedJob()` to emit periodic heartbeats (default `60_000` ms, cleared in `finally`) and record `metadata.skippedLock = true` on lock-contended runs so skipped runs are distinct from zero-record executions.
  - Hardened `recoverStaleRunningJobs()` to inspect `pg_locks` (verifying `((classid::bigint << 32) | (objid::bigint & 4294967295)) = hashtext(lock_key)::bigint`) and `lastHeartbeatAt` grace windows before marking any `running` row `failed`, preventing recovery of active or >30-min jobs on other instances.
- **Dedicated Advisory Lock Lifecycle & UI Dev Mode (`services/dccSchedulerService.js`, `.env.development.example`):**
  - Added `SCHEDULER_LOCK_KEYS`, `INSTANCE_OWNER_ID`, and `lockLost` tracking on dedicated `pg.Client` `'error'`/`'end'` events (skipping `pg_advisory_unlock` if the connection already dropped and logging `scheduler_lock_lost`).
  - Added `UI_DEV_MODE=true` / `DISABLE_BACKGROUND_MUTATIONS=true` toggle in `getSchedulerConfig(env)` to disable all background mutations during pure UI development while keeping default dev behavior backward compatible.
  - Verified live on `DB-DEV` (`tests/test_phase13_16_hardening.js`, 7/7 passed): concurrent worker skipped lock cleanly and `pg_locks` query matched the active advisory lock (`true`) without matching unrelated keys (`false`).

### 23.4 Phase 16 — Production Media & Infrastructure Compatibility (Read-Only)

- Preserved HTTP `503` and `PERSISTENT_MEDIA_UNAVAILABLE` in both `startSpecialJob()` and `completeSpecialJob()` in `services/specialJobsService.js` (previously flattened to `502 PHOTO_UPLOAD_FAILED`).
- Read-only `DB-DEV` audit: `service_jobs` currently has `0` rows (`0` Cloudinary / `0` local upload refs); `job_execution_logs` has `342` `succeeded`, `1` `failed`, `0` stuck `running`; `mediaStatus` in dev is `local_uploads` / `optional_not_configured` (`requirePersistent: false`).
- **Schema Reconciliation (Task 1 Closure):** Earlier Section 23.4 listed four incorrectly guessed table names (`app_branding_config`, `comm_messages`, `comm_providers`, `comm_delivery_events`). Actual canonical tables are **all present** in `DB-DEV`:
  - Dynamic branding: `public.app_settings` (`key = 'app_branding_v1'`, CAS-protected via `compareAndSetBranding()`, `0` rows = safe defaults) and `public.billing_branding_settings` (`0` rows). `settingsRepo.compareAndSetBranding()` was updated to accept an optional transactional `client = null` parameter, and branding CAS persist/reload/history/409-conflict passed inside a rolled-back `DB-DEV` transaction. Live Cloudinary upload in dev remains blocked solely by missing `CLOUDINARY_*` env vars (fail-closed `503`).
  - Communication Center (`086_communication_center.sql`): `public.communication_messages` (`0`), `public.communication_message_types` (`16`), `public.communication_conversation_messages` (`0`), `public.communication_conversations`, `public.communication_manual_retries`, `public.communication_preferences`, `public.communication_routing_rules`, `public.communication_security_state`, `public.communication_status_events`, and `public.communication_templates`. Keep `COMM_ENGINE_ENABLED=false` and `COMM_WORKER_ENABLED=false` in production until owner cutover.
- **Scheduler Lock-Loss Hardening (Task 2 Closure):** `runDailyDccRenewalAndJobCycle()` now uses `SCHEDULER_LOCK_KEYS.DCC_RENEWAL_CYCLE` and checks `isLockLost()` before each of its 7 sequential mutation stages, aborting immediately with `SCHEDULER_LOCK_LOST` if the dedicated advisory-lock connection drops mid-cycle while skipping `pg_advisory_unlock` on the dead socket. Underlying writes remain protected by `ON CONFLICT` unique constraints and `SELECT ... FOR UPDATE` transactions (`dccDailyJobsRepo.generateForDate`, `dccRenewalService`).
- Production `Procfile` runs `web: node server.js`; Railway readiness checks must target `/health/ready` (with `/health/live` for liveness).

### 23.5 Phase 17 — Verification Summary

- **Automated Suites (All Exit `0`):**
  - `node tests/test_phase13_16_hardening.js` — **7/7 PASS** (including live `DB-DEV` `pg_locks` & advisory lock exclusion)
  - `node tests/test_scheduler_health_and_media.js` — **10/10 PASS**
  - `node tests/test_db_ssl_and_readiness.js` — **5/5 PASS** (`LIVE_DB_DEV_OK`, 80/80, 0 SSL warnings)
  - `node tests/test_logging_and_branding_contracts.js` — **5/5 PASS**
  - `node tests/test_clean_port_and_env.js` — **4/4 PASS**; `node tests/test_clean_port_unrelated_vite_regression.js` — **PASS**
  - `node tests/test_staff_booking_visibility_and_assignment_regression.js` — **12/12 PASS**
  - `node tests/test_job_report_architecture.cjs` — **9/9 PASS**
  - `npm test` — **12/12 suites PASS**
  - `node tests/test_manual_payment_workflow.cjs`, `test_attendance_workflow_fixtures.cjs`, `test_lead_conversion_concurrency.cjs` — **PASS**
  - `node tests/test_payment_dues_ui.cjs` (6/6 viewport/theme cells) & `node tests/test_staff_workflow_ui.cjs` (6/6 viewport/theme cells) — **PASS**
  - `git diff --check` — **PASS** (0 whitespace errors)
- **Live Browser Verification (`http://localhost:3005`, unauthenticated):** `/admin` (eye icon `0 px` offset at `1440x900`, `768x1024`, `390x844`; `0` console errors), `/staff` (`0` pre-login `/workforce/me/*` calls even after resize/refocus; `0` console errors), `/health/live` (`200`), `/health/ready` (`200`, sanitized, `schemaState: "compatible"`, `80/80`).
- **Remaining Gap:** Authenticated live-credential walkthrough in Chromium (creating/completing a live booking with proof-of-work upload using owner/staff credentials) was not executed to avoid guessing credentials or leaving persistent test records in shared `DB-DEV`. Recommend a brief owner-led smoke test before production deploy.

### 23.6 Phase 18 — Actual Port `3005` `npm run dev` Startup Output

Executed on primary port `3005` with `NODE_OPTIONS="--trace-warnings"` and `LOG_LEVEL="debug"` (**0** SSL warnings):

```text
> cwp-staff-viewer@3.2.1 predev
> node scripts/clean-port.js


> cwp-staff-viewer@3.2.1 dev
> node server.js

[SKIPPED] [Bootstrap] Auto-migration skipped (DISABLED_BY_ENV).
===============================================================
CWP Detailers & Motors — Application Startup Report
===============================================================
[INFO] Environment      : LOCAL DEVELOPMENT (LOCAL MACHINE)
[OK]   HTTP Listener    : http://localhost:3005 (0.0.0.0:3005)
[INFO] Local Endpoint   : http://localhost:3005 (prod domain fallback isolated)
[OK]   Database         : neondb (NEON_POOLED | DEVELOPMENT | ep-wea***.c-5.ap-southeast-1.aws.neon.tech)
[OK] Schema Readiness : compatible (applied=80/80, pending=0, missingTables=0)
[DISABLED] Migration Policy : DISABLED (AUTO_MIGRATE=false)
[INFO] Media Storage    : Not configured (using local uploads/ fallback in dev)
[OK]   Admin Auth       : Configured
[OK]   DCC Schedulers   : Active (gen=574m, missed=269m, catchup=true, autoVerify=true)
[OK] Comm Worker      : Started (poll=5000ms, mockMode=true)
[DEGRADED]   Lifecycle State  : DEGRADED (env=1ms, db=1660ms, listen=3ms, sched=18ms, total=1685ms)
===============================================================
[2026-12-26T13:55:31.803Z] INFO  job_started req=4a49bcd5-5ff5-4621-b784-d80bd25dd84c actor=system_cron jobName=dcc_startup_catchup correlationId=4a49bcd5-5ff5-4621-b784-d80bd25dd84c setupDurationMs=227
[2026-12-26T13:55:32.460Z] INFO  job_started req=dd446b78-63ec-4089-86fd-9944ac856864 actor=system_cron jobName=auto_verify_expired_jobs correlationId=dd446b78-63ec-4089-86fd-9944ac856864 setupDurationMs=886
[2026-12-26T13:55:33.722Z] INFO  job_succeeded req=dd446b78-63ec-4089-86fd-9944ac856864 actor=system_cron jobName=auto_verify_expired_jobs correlationId=dd446b78-63ec-4089-86fd-9944ac856864 setupDurationMs=886 processingDurationMs=1165 durationMs=1165 totalDurationMs=2051 recordsProcessed=0
[Scheduler] DCC startup catch-up (expired=0, entExpired=0, stageB=0, expContracts=0, stageA=0/0fail, reconciledStops=0, generated=0)
[2026-12-26T13:55:34.766Z] INFO  job_succeeded req=4a49bcd5-5ff5-4621-b784-d80bd25dd84c actor=system_cron jobName=dcc_startup_catchup correlationId=4a49bcd5-5ff5-4621-b784-d80bd25dd84c setupDurationMs=227 processingDurationMs=2868 durationMs=2868 totalDurationMs=3096 recordsProcessed=0
```

### 23.7 Git Working Tree Summary

- Branch: `main` (`871fe28`, aligned with `origin/main`).
- Working tree: `67` modified, `42` deleted (replaced hashed Vite assets), `74` untracked (new hashed Vite assets, Batch 02–04 tests/helpers, `migrations/110_manual_payment_allocation_requests.sql`, `tests/test_phase13_16_hardening.js`, and documentation).
- Exclude before commit if not intended for release: `.cwp-customer-audit.cjs`, `.cwp-customer-preview.cjs` (pre-existing temporary local scripts), `batch04-release-verification.log`, and local `uploads/*`.
- No `git commit`, `git push`, Railway deploy, or production DB write performed.
