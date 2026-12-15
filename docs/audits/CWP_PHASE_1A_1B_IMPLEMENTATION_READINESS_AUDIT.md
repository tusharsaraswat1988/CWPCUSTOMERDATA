# CWP Phase 1A + Phase 1B Implementation Readiness & Execution Planning Audit (`CWP_PHASE_1A_1B_IMPLEMENTATION_READINESS_AUDIT.md`)

> **Deliverable Mode:** Output in full directly below. Per strict read-only audit rules, **no file was created, edited, deleted, committed, pushed, or deployed**.

---

## 1. Executive Summary

This read-only implementation-readiness audit establishes the verified code paths, transaction boundaries, security gaps, production-schema evidence (`AUTH-PROD-READ`), test plans, execution gates, and rollback strategies required to safely execute **Phase 1A (Security Containment)** and **Phase 1B (Financial Integrity & Ledger Enforcement)**.

**Key Verified Findings:**
1. **Critical Security Containment Gaps (`Phase 1A`):**
   - Plaintext staff PIN retrieval exists (`revealStaffPin` at [server.js](file:///d:/cwp%20customer%20data%20app/server.js#L4845-L4905)) with hardcoded `'123456'` (`STF01`) and `'654321'` (`STF02`) fallbacks and `staff_auth.display_pin` persistence ([staffAuthRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/staffAuthRepo.js#L18-L48)). Live `AUTH-PROD-READ` confirmed all `4/4` production `staff_auth` rows still hold non-null `display_pin` alongside `scrypt` hashes (`4/4` `scrypt`, `0` legacy `sha256`, `0` `NULL` `pin_hash`).
   - Unknown admin usernames auto-provision as `'superadmin'` if `ADMIN_PASSWORD` matches ([authService.js](file:///d:/cwp%20customer%20data%20app/services/authService.js#L173-L185)), with local `.env` fallback issuing an un-persisted `'admin'` superadmin session ([server.js](file:///d:/cwp%20customer%20data%20app/server.js#L3420-L3441)).
   - Staff sessions rely exclusively on `Bearer` tokens stored in `localStorage` and `sessionStorage` ([staff-portal.js](file:///d:/cwp%20customer%20data%20app/public/js/staff-portal.js#L30-L69), [198-201](file:///d:/cwp%20customer%20data%20app/public/js/staff-portal.js#L198-L201)) and leaked into SSE URL query parameters ([staff-portal.js](file:///d:/cwp%20customer%20data%20app/public/js/staff-portal.js#L2189), [server.js](file:///d:/cwp%20customer%20data%20app/server.js#L2631-L2633)).
   - Multiple severe authorization, IDOR, CSRF, upload, and CORS defects are live in `server.js`, `offlineSyncService.js`, and `paymentsRepo.js` — including unauthenticated `/uploads/*`, unauthenticated `getMapsConfig` exposing `GOOGLE_MAPS_API_KEY`, full customer dump on `GET /api/customers` for staff sessions, `syncCompletions` and `recordDailyCleanWithPhoto` ownership/capability bypasses, and all Phase 1A finance + attendance + tracking mutations sitting **outside** `adminProtectedActions` (bypassing CSRF).
2. **Critical Financial & Ledger Integrity Gaps (`Phase 1B`):**
   - `AUTH-PROD-READ` established that `49` live production bookings (`total_amount = ₹67,800`, `paid_amount = ₹0`, `due_amount = ₹68,100`, all `unpaid`, `0` rows in `payments` / `payment_allocations`) already suffer a **₹300 aggregate drift** across 2 specific bookings:
     - Cancelled booking `0f1fa1c3-5ce5-42bc-be42-ca6397527580` (`CANCEL_AND_SETTLE` waive mode): `total_amount = 0.00`, `due_amount = 1900.00` (`-₹1,900` diff) — directly caused by `cancelAndSettleCentralBooking` zeroing `total_amount` without updating `due_amount` ([bookingService.js](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L1679-L1695)).
     - Active booking `1b38c473-e517-4db9-a7a0-460a1f315234` (created post-`042` on `2026-12-15`): `total_amount = 1600.00`, `due_amount = 0.00` (`+₹1,600` diff) — directly caused by `bookingsRepo.createBooking` inserting 17 columns while **omitting `due_amount` and `paid_amount`** ([bookingsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingsRepo.js#L370-L395)).
   - `server.js` trusts client `a.unitPrice` (`8677`), client `payload.paymentStatus` (`8703`), and hardcodes `800`/`500` (`8663`) in `createBooking`.
   - `runOptionalInTx` (`SAVEPOINT` in [bookingService.js](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L34-L59), [767](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L767)) and `.catch(() => null)` patterns in `bookingsRepo.js`, `server.js` (`completeSpecialJob`), and `paymentService.js` swallow entitlement consumption and audit log failures while committing primary state changes.
   - `scheduleDCCMissed` ([server.js](file:///d:/cwp%20customer%20data%20app/server.js#L10734-L10745)) references undefined `dccService.markMissedJobs`, making automated missed-job sweeps a no-op.

**Readiness Verdict Summary:** **Planning for Phase 1A and Phase 1B passes**, **implementation remains unauthorized**, and **production rollout of Phase 1A/1B is BLOCKED** until owner-supplied `ALLOWED_ORIGINS` (`OPS-P1A-CORS`) and separate phase authorizations are granted.

---

## 2. Verification of Baseline & Evidence Sources

### 2.1 Repository Identity & Git State (Verified via CLI in This Session)
| Verification Item | Observed Value | Status |
|---|---|---|
| Local Workspace | `d:\cwp customer data app` | Verified |
| Git Remote (`origin`) | `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` | Verified |
| Branch | `main` | Verified |
| HEAD Commit | `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` | Verified |
| Tracked Working Tree | Clean (`0` modified, `0` staged, `0` deleted tracked files) | Verified via `git status --short` |
| Untracked Phase 0 Docs | `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `docs/architecture/CWP_*.md`, `docs/audits/CWP_PHASE0_TASK01..07C_*.md`, `docs/roadmap/*` | Verified untouched |

### 2.2 Evidence Boundary Classification
- **Verified Repository Evidence:** Exact source files, lines, SQL statements, and dispatch logic read in `server.js`, `services/authService.js`, `services/adminService.js`, `services/adminSecurityService.js`, `services/offlineSyncService.js`, `services/bookingService.js`, `services/paymentService.js`, `db/repositories/*`, `migrations/044_phase1a_closure_fixes.sql`, `lib/startupSafety.js`, `public/js/staff-portal.js`, `package.json`, `Dockerfile`, and `Procfile`.
- **Verified `AUTH-PROD-READ` Evidence:** Authorized read-only observations retrieved from Neon project `CWP DATA PRODUCTION` (`tiny-band-64812059` / branch `br-icy-resonance-aoscu22e` / DB `neondb`, PostgreSQL 18.7), including migration checksums `001`–`048`, live row aggregates, `staff_auth` hash/PIN status, `bookings` `₹300` drift diagnosis, `receiving_accounts` / `business_units` / `cities` counts, and Neon network/RLS settings.
- **Unverified / Not Executed:** No runtime execution, no test runner execution, no Playwright tests, no live DDL/DML writes, and no uninspected helper implementations (for example, `repos.serviceJobs.autoVerifyCompleted` implementation inside `serviceJobsRepo.js` was not opened beyond `server.js:10752-10753`, so its internal SQL behavior is explicitly flagged unverified).

---

## 3. Reconciled Phase Boundaries (1A vs 1B vs 1C vs 1D vs Phase 2+)

| Package | In-Scope Controls | Strictly Excluded (Must NOT Leak Into 1A/1B) | Primary Dependencies & Gates |
|---|---|---|---|
| **Phase 1A** *(Security Containment)* | `S-01`–`S-05`, `S-08`, `S-10`–`S-12`, `S-14`, `S-07` finance BU guardrails, `S-09` code containment (`revealStaffPin` removal, stop writing `display_pin`, remove `STF01`/`STF02` fallbacks), fail-closed `ALLOWED_ORIGINS` & CSRF, KYC Postgres storage + auth downloads, dual-mode Staff `HttpOnly` cookies + CSRF alongside transitional Bearer compatibility | **No SQL DDL / `DROP COLUMN display_pin`** (`Ph1C`), **no `auth_rate_limits` DB table** (`S-13` -> `Ph2`), **no forcing immediate Staff device migration / no Bearer rejection yet** (`Ph1D`/`Ph9`), **no RBAC UI** (`Ph8`) | `AUTH-P0-SIGN` + owner `ALLOWED_ORIGINS` (`OPS-P1A-CORS`) + **Separate Phase 1A Auth** |
| **Phase 1B** *(Ledger & TX Integrity)* | `FIN-D1-01` (block direct `'paid'`/`'waive'`/non-ledger `due_amount` drift in `createBooking`, `updateBooking`, `cancelAndSettleCentralBooking`), `S-06` interim server price authority, `R-06`/`DOM-C-03` atomic transactions (eliminate `SAVEPOINT` & `.catch(() => null)` swallowing in `bookingService`, `bookingsRepo`, `completeSpecialJob`, `offlineSyncService`), `OBS-01..04` immediate fixes, repair `scheduleDCCMissed` cron | **No DDL/DML backfills on live DB** (`Ph1C`/`Ph2`), **no `invoices`/`credit_notes`/`refunds` schema** (`Ph6`), **no `package_versions`** (`Ph3`) | Verified **Phase 1A** protections *(or documented co-authorization)* + **Separate Phase 1B Auth** |
| **Phase 1C** *(Migration & Schema Safety)* | `migrations/migrate.js` advisory locks + checksum drift mode, fresh DB `001..049` parity (resolving missing `002..032` + `001`/`033` drift + CRLF normalization), conditional `DROP COLUMN display_pin` (confirmed safe since `0/4` prod rows have `NULL` `pin_hash`) | App-layer RBAC (`Ph2`), billing ledger (`Ph6`), Staff PWA (`Ph9`) | `AUTH-PROD-READ` Report + `OPS-P1C-PIN` + **Separate Phase 1C DDL Auth** |
| **Phase 1D** *(Urgent UI & Public Hotfixes)* | `saveAddon` crash, `"Mark Leave"` modal/lockout bugs, receiving account modal, dead SW claims, public copy, update `staff-portal.js` to send `credentials: 'include'` + CSRF & drop query-string `token=` on SSE once cookie auth is active | Removing transitional server Bearer acceptance (`Ph9`), React Admin rewrite (`Ph8`) | `AUTH-P0-SIGN` + `UX-P1D-COPY` + `Ph1A` Staff cookie endpoints + **Separate Phase 1D Auth** |
| **Phase 2+** *(Platform, RBAC, Finance, PWA)* | Full `city_id`/`zone_id` 6-tier scoping (`Noida`), `S-13` DB-backed rate limits, separated `leads`, `purchase_snapshots`, `invoices`, `credit_notes`, React Admin/Staff PWA (`UX-SEC-01` full Bearer removal in `Ph9`) | Any unapproved direct rollout prior to Phase 1 containment | Verification of Ph1A–1D closures + `D-17` |

---

## 4. Production Context & Live Evidence Reconciliation (`AUTH-PROD-READ`)

### 4.1 Verified Live Production Facts vs Application Behavior
1. **Booking Finance Drift (`₹300` Discrepancy across 49 Rows):**
   - Production `bookings` aggregates: `total_amount = ₹67,800`, `paid_amount = ₹0`, `due_amount = ₹68,100`; `49/49` bookings have `payment_status = 'unpaid'` and `business_unit_id = NULL`; `payments = 0` and `payment_allocations = 0`.
   - **Root Cause #1 (Verified in Code & Prod Data):** Booking `0f1fa1c3-5ce5-42bc-be42-ca6397527580` has `status = 'cancelled'`, `payment_status = 'unpaid'`, `total_amount = 0.00`, `due_amount = 1900.00` (`-₹1,900` difference). Production `audit_logs` confirms `CANCEL_AND_SETTLE` executed at `2026-12-15T08:27:54.736Z` with `settlementMode = 'waive'`, `settledAmount = 0`. Directly traced to [bookingService.js](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L1679-L1695), which updates `total_amount` and `payment_status` without updating `due_amount` or recording a settlement/waiver ledger event.
   - **Root Cause #2 (Verified in Code & Prod Data):** Booking `1b38c473-e517-4db9-a7a0-460a1f315234` (created `2026-12-15T10:30:58.107Z`, post-`042`) has `status = 'active'`, `payment_status = 'unpaid'`, `total_amount = 1600.00`, `due_amount = 0.00` (`+₹1,600` difference), `historical_classification = 'verified'`. Directly traced to `bookingsRepo.createBooking` ([bookingsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingsRepo.js#L370-L395)), whose `INSERT` lists 17 columns while omitting `due_amount` (defaulting to `0` instead of `totalAmount`) and `business_unit_id`.
   - **Impact on Phase 1B:** Phase 1B code fixes immediately halt **new** drift on creation, update, and cancellation. **Historical reconciliation of these 2 live rows and the 49 `business_unit_id = NULL` rows requires a separate authorized DML/backfill plan under `Phase 1C`/`Phase 2`** — do NOT silently mutate existing prod data during Phase 1B app deployment.

2. **Business-Unit Scoping (`VNS-HQ`) & `NULL` Bypass:**
   - Production has `1` business unit (`820ad6c1-a465-48b8-91ff-1cb879deb576`, `VNS-HQ`), `3` receiving accounts under it, `1` city (`DEFAULT`), `0` zones, and `49/49` bookings with `business_unit_id = NULL`.
   - In code, both `allocatePayment` ([paymentService.js:251](file:///d:/cwp%20customer%20data%20app/services/paymentService.js#L251)) and DB trigger `fn_validate_payment_allocation` ([044_phase1a_closure_fixes.sql:28](file:///d:/cwp%20customer%20data%20app/migrations/044_phase1a_closure_fixes.sql#L28)) skip BU enforcement when `booking.business_unit_id IS NULL`. Meanwhile `saveBusinessUnit`, `saveReceivingAccount`, and `reversePaymentAllocation` ([server.js:8825-9048](file:///d:/cwp%20customer%20data%20app/server.js#L8825-L9048)) lack authorization/BU scope checks, and `checkAdminBusinessUnitAccess` ([paymentsRepo.js:165-167](file:///d:/cwp%20customer%20data%20app/db/repositories/paymentsRepo.js#L165-L167)) unconditionally returns `true` for non-UUID env-admin sessions.
   - **Phase 1A/1B Compatibility Note:** Phase 1B `createBooking` should populate `business_unit_id` cleanly (defaulting/requiring canonical `VNS-HQ` UUID only after verifying single-BU transition rules vs multi-BU UI inputs), while legacy `business_unit_id = NULL` bookings must remain allocatable only through controlled reconciliation until backfilled.

3. **Staff Roster & Authentication Status:**
   - Production `staff_auth`: `4/4` rows have `scrypt` hashes, `0` have `NULL` `pin_hash`, `0` have legacy `sha256`, and `4/4` still store plaintext `display_pin`. Production `auth_sessions` has `3` active staff sessions and `5` active admin sessions; `1` row in `admin_users`.
   - Production `staff`: `4` rows (`3` `Active` / `is_active = true`; **`1` `Inactive` string status with `is_active = true`** — status-flag inconsistency requiring guard verification on login/assignment). `0` rows have KYC in DB `aadhar` column or `docs` JSONB — confirming either zero KYC uploaded or KYC isolated in local fallback storage (`local_data.json` contents on prod host are unverified via DB inspection).

4. **Migration & Database Infrastructure Baseline (`AUTH-PROD-READ`):**
   - Migration runner checksum drift (`001` & `033` mismatches, `002..032` missing in repo, `036/037/048` CRLF differences) is isolated to **Phase 1C**. Note that [package.json:10](file:///d:/cwp%20customer%20data%20app/package.json#L10), [Dockerfile:14](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14), and [Procfile:1](file:///d:/cwp%20customer%20data%20app/Procfile#L1) execute `node migrations/migrate.js && node server.js` on every deploy/start — so **no new SQL migration file may be committed before separate `Phase 1C` DDL authorization**.
   - Neon `tiny-band-64812059` (`br-icy-resonance-aoscu22e`) currently has `0` RLS policies, `allowed_ips = []`, `protected = false`, `block_public_connections = false`, and `16` active triggers — reinforcing why application-layer containment (`Phase 1A`) and ledger/trigger preservation (`Phase 1B`) cannot rely on DB RLS alone.

5. **Active Entitlement & Job State (`booking_consumables` vs SEE):**
   - `purchase_snapshots = 0`, `entitlement_accounts = 0`, `entitlement_ledger = 0` (`SEE` `/api/see/` explicitly returns `404 FEATURE_REMOVED` at [server.js:10476-10479](file:///d:/cwp%20customer%20data%20app/server.js#L10476-L10479)).
   - Live entitlement usage relies on **`booking_consumables`** (`88` rows) + `bookings.remaining_count`, with `44/44` active `route_stops` linked to `booking_id` (`subscription_vehicles = 0`), and `6/8` `service_jobs` having `booking_id = NULL`. Thus Phase 1B atomicity fixes MUST target `booking_consumables`, `bookings`, `service_jobs`, and `dcc_daily_jobs`.

---

## 5. Deep-Dive Technical Findings — Phase 1A (Security Containment)

### 5.1 Admin Authentication Bypass & Superadmin Escalation
- **Location:** [services/authService.js:155-185](file:///d:/cwp%20customer%20data%20app/services/authService.js#L155-L185), [server.js:3420-3441](file:///d:/cwp%20customer%20data%20app/server.js#L3420-L3441)
- **Observed Code:** When `loginAdmin` receives a username that does not exist in `admin_users`, if `inputPass` matches `process.env.ADMIN_PASSWORD`, `authService.js:173-185` inserts a brand-new `admin_users` record with `role = 'superadmin'`. If DB auth throws or falls through, [server.js:3421-3440](file:///d:/cwp%20customer%20data%20app/server.js#L3421-L3440) grants a local `'superadmin'` session with `adminId: null` (which later triggers the non-UUID bypass in `paymentsRepo.checkAdminBusinessUnitAccess` at [paymentsRepo.js:165-167](file:///d:/cwp%20customer%20data%20app/db/repositories/paymentsRepo.js#L165-L167)).
- **Severity / Confidence:** **CRITICAL** (Verified in code).
- **Remediation:** Disable dynamic auto-provisioning of unknown admin usernames (seed canonical `'admin'` only in controlled setup/migration, reject unknown usernames with HTTP `401`); eliminate fallback `adminId: null` sessions when Neon is active; close non-UUID bypass in `checkAdminBusinessUnitAccess` cleanly for canonical `admin_users`.

### 5.2 Staff PIN Plaintext Exposure & Hardcoded Fallbacks (`S-09`)
- **Location:** [server.js:4845-4905](file:///d:/cwp%20customer%20data%20app/server.js#L4845-L4905) (`revealStaffPin`), [server.js:3658-3666](file:///d:/cwp%20customer%20data%20app/server.js#L3658-L3666), [db/repositories/staffAuthRepo.js:18-48](file:///d:/cwp%20customer%20data%20app/db/repositories/staffAuthRepo.js#L18-L48) (`setPin`)
- **Observed Code:** `revealStaffPin` returns `auth.display_pin` (`4869`), raw numeric `auth.pin_hash` (`4871`), hardcoded `'123456'` for `'STF01'` (`4873-4874`), `'654321'` for `'STF02'` (`4875-4876`), or local `staffList` PINs (`4878-4886`), logging `changedBy: 'admin'` (`4895`). Meanwhile `staffAuthRepo.setPin` writes plaintext `display_pin` (`COALESCE(EXCLUDED.display_pin, public.staff_auth.display_pin)` at line `40`). Also note `server.js:3549-3599` (Neon error catch at `3596` falls back to `appState.staffList`).
- **Severity / Confidence:** **CRITICAL** (Verified in code + confirmed `4/4` non-null `display_pin` rows in `AUTH-PROD-READ`).
- **Remediation:** Delete `revealStaffPin` API action (return `410 Gone` / `404`), remove hardcoded `'123456'`/`'654321'` fallbacks, remove `display_pin` writes from `staffAuthRepo.setPin` and `server.js`, strip any PIN reset UI reliance on reveal in `v2-staff.js` (admin resets PIN via one-way write-only `setPin`), and fail closed when Neon is configured (never fall back to `appState.staffList` on DB lookup/error). Keep `DROP COLUMN display_pin` strictly deferred to `Phase 1C`.

### 5.3 Staff Session Security & Dual-Mode Transition (`UX-SEC-01`)
- **Location:** [public/js/staff-portal.js:27-30](file:///d:/cwp%20customer%20data%20app/public/js/staff-portal.js#L27-L30), [60-69](file:///d:/cwp%20customer%20data%20app/public/js/staff-portal.js#L60-L69), [194-201](file:///d:/cwp%20customer%20data%20app/public/js/staff-portal.js#L194-L201), [2189](file:///d:/cwp%20customer%20data%20app/public/js/staff-portal.js#L2189); [server.js:955-1000](file:///d:/cwp%20customer%20data%20app/server.js#L955-L1000), [2631-2652](file:///d:/cwp%20customer%20data%20app/server.js#L2631-L2652), [3571-3589](file:///d:/cwp%20customer%20data%20app/server.js#L3571-L3589)
- **Observed Code:** `verifyStaffPin` returns raw bearer `token` in JSON; `staff-portal.js` persists it in both `sessionStorage` and `localStorage` (`cwp_staff_token`) and opens `/api/staff-ping-stream?staffId=...&token=...` via `EventSource` (`2189`). On the backend, `extractAuthToken` checks Admin `cwp_adm_sess` cookie (`985`) but has **no Staff cookie**, while `/api/staff-ping-stream` explicitly reads `parsedUrl.searchParams.get('token')` (`2633`). Also note `staff.status = 'Inactive'` with `is_active = true` observed in prod (`1` row) needs checking in `authService.loginStaff` so inactive status cannot log in.
- **Severity / Confidence:** **HIGH** (Verified in code; 3 active staff sessions in prod).
- **Mandatory 3-Stage Rollout (No Workforce Lockout):**
  - **Phase 1A (Server Additive Dual-Mode):** Issue `HttpOnly; SameSite=Lax; Secure (HTTPS)` `cwp_stf_sess` and JS-readable `cwp_stf_csrf` cookies on `verifyStaffPin` (cleared on `logoutStaff`); accept Staff cookies in `extractAuthToken`, `resolveStaffSession`, and `GET /api/staff-ping-stream`; enforce `X-CSRF-Token` validation whenever a Staff request authenticates via cookie; **preserve transitional Bearer token acceptance** so all currently active field devices stay operational.
  - **Phase 1D (Client Migration):** Update `staff-portal.js` (`credentials: 'same-origin'`/`'include'`, `X-CSRF-Token` header, `EventSource({ withCredentials: true })` without `?token=`), test on staging Android devices.
  - **Phase 9 (Final Cutover):** Decommission `localStorage`/`sessionStorage` token storage and disable Staff Bearer & URL query-token fallback.

### 5.4 Staff Ownership, Capability & IDOR Bypasses
- **`offlineSyncService.processCompletionBatch` ([offlineSyncService.js:14-124](file:///d:/cwp%20customer%20data%20app/services/offlineSyncService.js#L14-L124)):** For `item.jobId` it checks `assigned_staff_id` (`42`), **omits `staffCapabilityService` validation**, and skips `consumeReservedCredit`/`remaining_count`; for `item.vehicleId` (`79-98`) it **checks neither route/stop assignment ownership nor `can_dcc`**, allowing any authenticated staff member to punch DCC completions for arbitrary vehicles by supplying any `vehicleId`.
- **`recordDailyCleanWithPhoto` ([server.js:6109-6275](file:///d:/cwp%20customer%20data%20app/server.js#L6109-L6275)):** Line `6237` writes `if (!authorized && (existingDaily || activeStop))` — **if neither `existingDaily` nor `activeStop` exists for the target vehicle/date, authorization is bypassed**, letting any DCC-eligible cleaner record a clean on an unassigned customer vehicle.
- **`respondToLocationPing` ([server.js:6869-6910](file:///d:/cwp%20customer%20data%20app/server.js#L6869-L6910)):** Validates `payload.staffId` matches session (`6882`) but passes `payload.pingId` (`6889`) to `repos.staffTracking.respondToPing` **without verifying `ping.staff_id === staffSess.staffId`**, enabling cross-staff ping tampering (IDOR).
- **`GET /api/customers` ([server.js:2709-2731](file:///d:/cwp%20customer%20data%20app/server.js#L2709-L2731)):** Accepts `staffSess` (`2711-2716`) to return all customer PII, vehicle data, financials, and notes via `fetchAllLiveCustomers()`, and leaks `appState`/cached PII on fallback (`2724`).
- **Severity / Confidence:** **CRITICAL** (Verified in code).
- **Remediation:** Enforce server-side `assigned_staff_id` / active route-stop or cover assignment + capability + BU match inside every staff endpoint (`syncCompletions`, `recordDailyCleanWithPhoto`, `respondToLocationPing`, `failServiceJob`, `cancelSpecialJob`); restrict `GET /api/customers` to `adminSess` only (staff receive strictly scoped assigned-job summaries).

### 5.5 Admin CSRF Bypasses & Unscoped Mutations
- **Location:** [server.js:3925-4032](file:///d:/cwp%20customer%20data%20app/server.js#L3925-L4032), [4075-4275](file:///d:/cwp%20customer%20data%20app/server.js#L4075-L4275), [6829](file:///d:/cwp%20customer%20data%20app/server.js#L6829), [6963](file:///d:/cwp%20customer%20data%20app/server.js#L6963), [8800-9051](file:///d:/cwp%20customer%20data%20app/server.js#L8800-L9051)
- **Observed Code:** `adminProtectedActions` + CSRF guard executes at lines `4075-4263`, **before** handlers later in the same `POST /api` block or standalone blocks above it. Specifically bypassed from CSRF (`S-03`):
  1. All 10 Phase 1A finance endpoints (`8800-9048`: `getFinanceBootstrap`, `saveBusinessUnit`, `saveReceivingAccount`, `getPayments`, `getPaymentDetails`, `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reversePaymentAllocation`, `correctOrReversePayment`).
  2. `createServiceJob` (`9051`), `adminResolveMapsUrl` (`3925`), `adminSaveAttendanceLocation` (`3950`), `adminDeleteAttendanceLocation` (`3975`), `adminUpdateAttendanceStatus` (`4010`), `acknowledgeTrackingAlert` (`6963`), and ping creation (`6829`).
  3. Furthermore, `saveBusinessUnit` (`8825`) lacks a `'superadmin'` role check, and `saveReceivingAccount` (`8852`) + `reversePaymentAllocation` (`9009`) lack `checkAdminBusinessUnitAccess` (`S-07`).
- **Remediation:** Convert `POST /api` authorization + CSRF verification to a **central pre-dispatch middleware/gate** covering ALL state-changing Admin and cookie-authenticated Staff actions (never rely on ordering inside a 10,800-line `if` chain); enforce `'superadmin'` on `saveBusinessUnit` and BU scope on all finance mutations.

### 5.6 Unauthenticated Endpoints, Sensitive Key Exposure & KYC/Upload Gaps
- **`/uploads/*` ([server.js:2494-2510](file:///d:/cwp%20customer%20data%20app/server.js#L2494-L2510)):** Serves arbitrary files in `UPLOADS_DIR` publicly without authentication (`2494-2507`), exposing local fallback customer clean photos and KYC documents (`S-08`).
- **`GET /api/indic` / `POST /api/indic/*` ([server.js:2942-3010](file:///d:/cwp%20customer%20data%20app/server.js#L2942-L3010)) & `getMapsConfig` ([server.js:6954-6960](file:///d:/cwp%20customer%20data%20app/server.js#L6954-L6960)):** `getMapsConfig` has zero auth and returns `GOOGLE_MAPS_API_KEY`; `/api/indic/transliterate*` has zero auth and accepts up to `10 MB` payloads proxying Google Indic (`S-10`).
- **Admin SSE `token=` query fallback ([server.js:2514-2520](file:///d:/cwp%20customer%20data%20app/server.js#L2514-L2520)):** `GET /api/admin-realtime-stream` still accepts query `token`, enabling URL/proxy-log leakage (`S-12`).
- **`saveStaffMember` KYC Upload & Persistence ([server.js:5082-5228](file:///d:/cwp%20customer%20data%20app/server.js#L5082-L5228), [services/adminService.js:1946-1978](file:///d:/cwp%20customer%20data%20app/services/adminService.js#L1946-L1978)):**
  - `uploadToCloudinary` ([server.js:269-320](file:///d:/cwp%20customer%20data%20app/server.js#L269-L320)) accepts untrusted `mimeType` without magic-byte inspection or byte-size validation, falling back to unauthenticated `saveLocalUpload`.
  - `server.js:5194` hardcodes `adminUser = 'admin'`, and `5213-5228` calls `adminService.saveStaffMember` **omitting all 5 KYC document URLs (`aadharFront`, `aadharBack`, `bankPassbook`, `panCard`, `drivingLicense`) and numbers**, persisting them only in local fallback state (`WF-A7-01`). Meanwhile `completeSpecialJob` ([server.js:10124-10144](file:///d:/cwp%20customer%20data%20app/server.js#L10124-L10144)) and `createServiceBooking` ([9185-9197](file:///d:/cwp%20customer%20data%20app/server.js#L9185-L9197)) share unvalidated base64 image handling.
- **CORS Fail-Open Configuration ([server.js:2135-2157](file:///d:/cwp%20customer%20data%20app/server.js#L2135-L2157)):** In production, `origin.endsWith('railway.app')` (substring suffix bypass: e.g. `https://evilrailway.app` matches!) and `origin.includes('localhost')` (substring bypass: e.g. `https://localhost.attacker.com` matches!) reflect arbitrary origins with `Access-Control-Allow-Credentials: true`, and absent `Origin` emits `*` (`S-14`).

---

## 6. Deep-Dive Technical Findings — Phase 1B (Financial Integrity & Transaction Safety)

### 6.1 Non-Ledger Financial Mutations & Direct Price Manipulation (`FIN-D1-01`, `S-06`)
1. **`createBooking` ([server.js:8546-8738](file:///d:/cwp%20customer%20data%20app/server.js#L8546-L8738)) & `bookingsRepo.createBooking` ([db/repositories/bookingsRepo.js:370-405](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingsRepo.js#L370-L405)):**
   - Trusts frontend `a.unitPrice` (`8677`) and hardcoded fallbacks (`800`/`500` at `8663`) instead of authoritative DB catalog/package/add-on prices (`S-06`).
   - Accepts arbitrary client `payload.paymentStatus` (`8703`), bypassing `paymentService` (`FIN-D1-01`).
   - `bookingsRepo.createBooking` (`370-395`) inserts `total_amount` while omitting `due_amount`, `paid_amount`, and `business_unit_id`, leaving newly created unpaid bookings with `due_amount = 0.00` (directly observed on prod booking `1b38c473-e517-4db9-a7a0-460a1f315234`) and `business_unit_id = NULL` (`49/49` prod bookings).
2. **`updateBooking` ([server.js:8219-8290](file:///d:/cwp%20customer%20data%20app/server.js#L8219-L8290)) & `bookingsRepo.updateBooking` ([db/repositories/bookingsRepo.js:424-522](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingsRepo.js#L424-L522)):**
   - Permits direct `paymentStatus` (`465`) and `totalAmount` (`469`) column writes without recalculating `due_amount` from confirmed `payment_allocations` or gating behind payment state invariants.
3. **`cancelAndSettleCentralBooking` ([services/bookingService.js:1637-1775](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L1637-L1775)):**
   - Directly sets `payment_status = 'paid'` (`prorata_paid`) with **zero row in `payments` / `payment_allocations`** and zeroes `total_amount = 0` (`waive`) **without zeroing `due_amount`** (directly observed on prod booking `0f1fa1c3-5ce5-42bc-be42-ca6397527580`: `due_amount = 1900.00`).
4. **Canonical Allocation Summary & Ledger Guard (`paymentService.js`, `paymentsRepo.js`):**
   - `paymentsRepo.recalculateBookingPaymentSummary` ([paymentsRepo.js:360-402](file:///d:/cwp%20customer%20data%20app/db/repositories/paymentsRepo.js#L360-L402)) cleanly recalculates `paid_amount`, `due_amount = GREATEST(0, total_amount - paid)`, and `payment_status` from confirmed allocations (and handles `legacy_unverified` at `376`). Every booking financial change (`create`, `update`, `cancelAndSettle`) must derive `paid_amount`, `due_amount`, and `payment_status` exclusively through `paymentsRepo.recalculateBookingPaymentSummary` inside the same transaction — never via client status flags or raw column sets.

### 6.2 Broken Transaction Boundaries, Swallowed Failures & Split Ledger/Count State (`R-06`, `DOM-C-03`)
| Flow | File & Lines | Observed Defect | Concrete Failure Mode | Phase 1B Fix |
|---|---|---|---|---|
| **Booking Provisioning & Sync** | [bookingsRepo.js:399](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingsRepo.js#L399), [515](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingsRepo.js#L515) | `.catch(() => null)` on `provisionForBooking` & `syncAfterBookingUpdate` outside a unified DB transaction | Booking commits with `0` `booking_consumables` rows or stale quotas after edit | Wrap `createBooking` + `provisionForBooking` + `recalculateBookingPaymentSummary` (and `updateBooking` + `syncAfterBookingUpdate`) inside `db.withTransaction`; **fail and rollback cleanly** on error |
| **Central Service Job Lifecycle** | [bookingService.js:34-59](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L34-L59), [483](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L483), [526](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L526), [767](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L767), [868](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L868), [978](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L978) | `runOptionalInTx` creates PostgreSQL `SAVEPOINT` and silently rolls back only the entitlement reserve/consume/release or audit log when an error occurs | Job marks `'completed'` while `booking_consumables` is un-decremented (`completeJob:767`) or cancelled job keeps credit locked (`868`/`978`) | Eliminate `runOptionalInTx` on entitlement mutations and audit writes inside `createBooking`, `completeJob`, `cancelJob`, `failJob`; propagate errors to roll back the parent transaction |
| **Special Job Completion (`POST`)** | [server.js:10083-10270](file:///d:/cwp%20customer%20data%20app/server.js#L10083-L10270) | `serviceJobs.completeJob` (`10192`) and `consumeReservedCredit` (`10227`) run **outside any transaction**; `.catch(() => null)` swallows credit & audit errors (`10227`, `10247`); `bookings.remaining_count` is not decremented for special jobs | Job completion succeeds even if credit consumption fails or races | Delegate `completeSpecialJob` inside a single `db.withTransaction` matching `bookingService.completeJob`, or route `server.js` directly through canonical `bookingService.completeJob` |
| **Offline Sync Completions** | [offlineSyncService.js:42-98](file:///d:/cwp%20customer%20data%20app/services/offlineSyncService.js#L42-L98) | `item.jobId` completion does NOT call `consumeReservedCredit` or update `bookings.remaining_count` (`45-49`) | Offline-synced special jobs give free unlimited visits without deducting entitlements | Route offline `jobId` & `vehicleId` completions through transactional completion methods with idempotent mutation keys (`clientMutationId`) + `consumeReservedCredit` |
| **Direct Mutable Catalog Coupling** | [catalogRepo.js:259-341](file:///d:/cwp%20customer%20data%20app/db/repositories/catalogRepo.js#L259-L341) | `savePackage` overwrites active `booking_consumables.total_qty` and `bookings.total_count`; `deletePackage` hard-deletes packages | Editing a catalog package silently mutates active customer entitlements (`R-02` risk) | Full versioning sits in `Phase 3`; in **Phase 1B** add defensive lock/guard blocking silent retroactive overwrite of purchased booking quotas without explicit adjustment |

### 6.3 Broken Observability, Audit Trails & Dead Scheduler Crons (`OBS-01..04`)
- **Swallowed Finance Audit Logs ([paymentService.js:135, 208, 277, 308](file:///d:/cwp%20customer%20data%20app/services/paymentService.js#L135)):** All `auditLogs.logChange` calls inside `paymentService.js` pass `client` inside `withTransaction` yet attach `.catch(() => null)` — masking schema/write errors inside financial transactions. Same in `bookingService.js:1763`, `server.js:9407`, `server.js:10247`.
- **Broken Audit Payload & Spoofed Actor:** `cancelSpecialJob` ([server.js:10409-10416](file:///d:/cwp%20customer%20data%20app/server.js#L10409-L10416)) passes `{ tableName, recordId, oldData, newData }` while `repos.auditLogs.logChange` expects `{ entityType, entityId, beforeState, afterState }`; `saveStaffMember` (`5194`) and `revealStaffPin` (`4895`) hardcode `changedBy: 'admin'` instead of `adminSess.username`.
- **Silent DB Outage Masking:** `getPackages` ([server.js:8164-8170](file:///d:/cwp%20customer%20data%20app/server.js#L8164-L8170)) catches DB errors and returns HTTP `200`.
- **Dead Scheduled DCC Missed-Job Sweep:** `scheduleDCCMissed` ([server.js:10734-10745](file:///d:/cwp%20customer%20data%20app/server.js#L10734-L10745)) checks `if (typeof dccService !== 'undefined' && dccService.markMissedJobs)` — `dccService` is never imported/defined in `server.js`, making the `23:55 IST` missed-job cron silently skip execution every night. *(Note: `autoVerifyServiceJobs` at [server.js:10747-10762](file:///d:/cwp%20customer%20data%20app/server.js#L10747-L10762) calls `repos.serviceJobs.autoVerifyCompleted(cutoff)`; internal implementation of `autoVerifyCompleted` was not opened in this session and must be verified during Phase 1B test execution.)*

---

## 7. Complete Phase 1A + Phase 1B Remediation Matrices (`7A`–`7G`)

### Matrix 7A — Staff PIN & Admin Auth Remediation (`Phase 1A`)
| ID | Endpoint / Symbol | Exact File & Lines | Vulnerability / Defect | Target Phase 1A Behavior | Negative Test ID |
|---|---|---|---|---|---|
| `S-09` | `revealStaffPin` | `server.js:4845-4905`, `v2-staff.js` | Exposes `display_pin`, raw PIN hash, hardcoded `'123456'`/`'654321'` | Return `410`/`404`, delete hardcoded fallbacks & UI reveal trigger | `T-SEC-S09-API` |
| `S-09` | `staffAuthRepo.setPin` / `verifyStaffPin` | `db/repositories/staffAuthRepo.js:18-48`, `server.js:3549-3666` | Persists plaintext `display_pin`; falls back to `appState.staffList` on DB error | Stop writing `display_pin` (pass `null`/omit); fail closed when Neon active; enforce `staff.is_active` AND `status !== 'Inactive'` | `T-SEC-S09-WRITE`, `T-STF-INACT` |
| `S-01` | `loginAdmin` / fallback session | `services/authService.js:155-185`, `server.js:3420-3441` | Unknown username auto-creates `'superadmin'` if `ADMIN_PASSWORD` matches; `adminId: null` fallback | Reject unknown `username` with `401`; remove dynamic `'superadmin'` auto-create & Neon fallback | `T-SEC-S01` |

### Matrix 7B — Staff Session, Cookie & CSRF Remediation (`Phase 1A` vs `1D` vs `9`)
| Control | Current State | Phase 1A Action | Phase 1D Action | Phase 9 Action |
|---|---|---|---|---|
| Login Issuance (`verifyStaffPin`) | Returns raw `token` in JSON (`server.js:3581-3589`) | Set `cwp_stf_sess` (`HttpOnly; SameSite=Lax; Secure`) + `cwp_stf_csrf` **AND** return `token` temporarily | Keep dual-mode issuance | Stop relying on JSON `token` storage |
| Token Extraction (`extractAuthToken`) | Reads `cwp_adm_sess` only (`server.js:984-987`) | Read `cwp_stf_sess` cookie OR transitional `Authorization: Bearer` | Cookie primary from `staff-portal.js` | Reject legacy Bearer & payload token |
| CSRF Validation | Admin cookies only (`server.js:4251-4263`) | Require `X-CSRF-Token == cwp_stf_csrf` whenever Staff authenticates via cookie | Send `X-CSRF-Token` from `staff-portal.js` | Mandatory on all Staff mutations |
| SSE Stream (`/api/staff-ping-stream`) | Query `?token=` / `Bearer` (`server.js:2631-2633`, `staff-portal.js:2189`) | Accept `cwp_stf_sess` cookie on SSE upgrade (keep `?token=` temporarily for un-updated tabs) | Update `EventSource` to `{ withCredentials: true }`, drop `?token=` | Remove `?token=` query acceptance |
| Logout (`logoutStaff`) | Revokes token only (`server.js:3686-3695`) | Revoke DB/memory session AND clear `cwp_stf_sess` + `cwp_stf_csrf` (`Max-Age=0`) | Update client logout | Same |

### Matrix 7C — Staff IDOR, Ownership & Customer Scope (`Phase 1A`)
| ID | Endpoint / Service | Exact File & Lines | Missing Check | Required Server-Side Enforcement | Negative Test ID |
|---|---|---|---|---|---|
| `S-02` | `syncCompletions` / `processCompletionBatch` | `server.js:6045-6086`, `offlineSyncService.js:14-124` | `jobId` lacks `can_car_wash`/`can_solar`/`can_detailing`; `vehicleId` skips BOTH assignment/route-stop ownership AND `can_dcc` | Verify `staff.is_active`, `status='Active'`, capability flag, BU match, AND (job `assigned_staff_id === staff.id` OR active `route_stops`/cover assignment for `vehicleId`) | `T-SEC-S02-SYNC` |
| `S-02` | `recordDailyCleanWithPhoto` | `server.js:6109-6275` | Line `6237` skips ownership check when `!existingDaily && !activeStop` | Remove conditional bypass (`!authorized` MUST always return `403` unless valid route/cover stop exists) | `T-SEC-S02-DCC` |
| `S-02` | `respondToLocationPing` | `server.js:6869-6910` | `pingId` not checked against `staffSess.staffId` (`6889`) | Enforce `WHERE id = $1 AND staff_id = $2` (return `403` on mismatch) | `T-SEC-S02-PING` |
| `S-04` | `GET /api/customers` | `server.js:2709-2731` | Permits `staffSess` (`2711`) to dump full customer table + falls back to cache (`2724`) | Restrict to `adminSess` only (`403` for `staffSess`); staff views come solely from `getStaffData` scoped to assigned stops/jobs; remove `appState` PII fallback when DB fails | `T-SEC-S04` |

### Matrix 7D — Admin CSRF, Role & Business-Unit Scope (`Phase 1A`)
| ID | Endpoint / Action Group | Exact File & Lines | Missing Protection | Phase 1A Fix | Negative Test ID |
|---|---|---|---|---|---|
| `S-03` | Finance (`10` actions), Attendance Admin (`6` actions), `createServiceJob`, `acknowledgeTrackingAlert`, `requestLocationPing` | `server.js:3925-4032`, `6829`, `6963`, `8800-9051` | Located outside `adminProtectedActions` (`4075-4237`), bypassing `X-CSRF-Token` check (`4251`) | Move auth + CSRF enforcement into unified pre-dispatch table/allowlist BEFORE routing | `T-SEC-S03` |
| `S-07` | `saveBusinessUnit`, `saveReceivingAccount`, `reversePaymentAllocation` | `server.js:8825-9048`, `paymentsRepo.js:156-178` | Missing `'superadmin'` role check (`saveBusinessUnit`); missing BU access check (`saveReceivingAccount`, `reversePaymentAllocation`); non-UUID `userId` returns `true` (`165-167`) | Require `'superadmin'` on `saveBusinessUnit`; call `checkAdminBusinessUnitAccess` on all BU-bound finance writes; restrict non-UUID bypass | `T-SEC-S07-FIN` |
| `S-10` | `getMapsConfig`, `POST /api/indic/*` | `server.js:6954-6960`, `2942-3010` | Unauthenticated `GOOGLE_MAPS_API_KEY` leak & 10MB transliteration proxy | Require valid `adminSess` or `staffSess` on `getMapsConfig` and `/api/indic/*` + tight payload cap (`64 KB`) | `T-SEC-S10` |
| `S-12` | `GET /api/admin-realtime-stream` | `server.js:2514-2520` | Accepts `?token=` in URL query string | Reject URL query `token=` on Admin SSE; require `cwp_adm_sess` cookie or `Authorization: Bearer` header | `T-SEC-S12` |

### Matrix 7E — Uploads, KYC & CORS (`Phase 1A`)
| ID | Area | Exact File & Lines | Defect | Phase 1A Fix | Block / Dependency |
|---|---|---|---|---|---|
| `S-08` / `WF-A7-01` | `/uploads/*` + `saveStaffMember` + `uploadToCloudinary` | `server.js:269-320`, `2494-2510`, `5082-5228`, `10124-10144`, `services/adminService.js:1946-1978` | Public `/uploads/` file access; no magic-byte or byte-size validation; `server.js:5213-5228` drops all 5 KYC files/numbers when calling `adminService.saveStaffMember` | Require authenticated admin/authorized-staff check on `/uploads/*` (with owner check for KYC); validate PNG/JPEG/PDF magic bytes & size (`<=5MB`); pass & persist all KYC URLs/docs in Postgres `staff.documents` (never local JSON in prod) | None (`Phase 1A`) |
| `S-14` | CORS Middleware | `server.js:2135-2157` | Production accepts `*railway.app` & `*localhost*` substrings with `Credentials: true`, and `*` when `Origin` empty | Fail closed in production if `ALLOWED_ORIGINS` is unset/empty or contains `*`; validate exact `Set` equality against `ALLOWED_ORIGINS` (`https://...`); return `403` / omit `Allow-Origin` on mismatch | **`OPS-P1A-CORS` owner input required before deploy** |

### Matrix 7F — Financial Ledger & Pricing Remediation (`Phase 1B`)
| ID | Endpoint / Service | Exact File & Lines | Defect | Phase 1B Fix | Test ID |
|---|---|---|---|---|---|
| `FIN-D1-01` / `S-06` | `createBooking` | `server.js:8546-8738`, `bookingsRepo.js:370-395` | Trusts client `a.unitPrice` (`8677`) & `paymentStatus` (`8703`), uses hardcoded `800`/`500` (`8663`), omits `due_amount` & `business_unit_id` on INSERT | Derive total solely from DB package/service/addon rows; force initial `payment_status = 'unpaid'`, `paid_amount = 0`, `due_amount = total_amount`; set canonical `business_unit_id` (if initial payment received, require separate `paymentService.recordAndAllocate` workflow) | `T-FIN-CREATE`, `T-SEC-S06` |
| `FIN-D1-01` | `updateBooking` | `server.js:8219-8290`, `bookingsRepo.js:424-522` | Allows direct `paymentStatus` (`465`) & `totalAmount` (`469`) column writes without updating `due_amount` | Reject direct `paymentStatus` writes; when `totalAmount` changes on authorized adjustment, recompute `due_amount`/`payment_status` via `recalculateBookingPaymentSummary` inside TX | `T-FIN-UPDATE` |
| `FIN-D1-01` | `cancelAndSettleCentralBooking` | `bookingService.js:1637-1775` | Sets `payment_status = 'paid'` with no `payments` row, and sets `total_amount = 0` without updating `due_amount` | For `waive`, set `total_amount = paid_amount` and run `recalculateBookingPaymentSummary` (bringing `due_amount` to `0`); forbid setting `'paid'` without a verified ledger payment/allocation | `T-FIN-CANCEL` |

### Matrix 7G — Atomic Transactions, Audit Logs & Crons (`Phase 1B`)
| ID | Flow / Cron | Exact File & Lines | Defect | Phase 1B Fix | Test ID |
|---|---|---|---|---|---|
| `R-06` / `DOM-C-03` | `bookingService.completeJob`, `createBooking`, `cancelJob`, `failJob` | `services/bookingService.js:34-59, 483, 526, 767, 868, 978` | `runOptionalInTx` uses `SAVEPOINT` to swallow entitlement reserve/consume/release errors while committing job state | Remove `runOptionalInTx` for `reserveCredit`, `consumeReservedCredit`, `releaseReservedCredit`; throw on failure to force full TX rollback | `T-INV-TXN-SVC` |
| `R-06` | `completeSpecialJob` | `server.js:10083-10270` | Runs `completeJob` (`10192`) + `consumeReservedCredit` (`10227`) without TX + `.catch(() => null)` | Execute both + `bookings.remaining_count` + audit log inside single `db.withTransaction` via `bookingService.completeJob` | `T-INV-TXN-SPEC` |
| `R-06` | `bookingsRepo` & `offlineSyncService` | `bookingsRepo.js:399, 515`, `offlineSyncService.js:45-98` | Swallows `provisionForBooking`/`syncAfterBookingUpdate`; omits `consumeReservedCredit` on sync | Put `provisionForBooking` & `syncAfterBookingUpdate` inside `client` TX without `.catch`; add atomic `consumeReservedCredit` in `offlineSyncService` | `T-INV-TXN-SYNC` |
| `OBS-01..04` | `paymentService`, `server.js` audit & `getPackages`, `scheduleDCCMissed` | `paymentService.js:135,208,277,308`, `server.js:5194,8164-8170,10409,10738` | Swallowed audit errors; wrong `auditLogs` payload (`cancelSpecialJob`); `'admin'` hardcoded actor; `200` on DB error; undefined `dccService.markMissedJobs` | Remove audit `.catch(() => null)` inside TXs; fix `cancelSpecialJob` payload keys & real actor (`adminSess.username`); return `500` on `getPackages` DB fail; wire `scheduleDCCMissed` to `repos.dccDailyJobs.sweepMissedForDate` (verify `autoVerifyCompleted` repo method cleanly) | `T-OBS-AUDIT`, `T-CRON-DCC` |

---

## 8. Sequence & Architecture Impact Diagrams

### 8.1 Phase 1A Dual-Mode Staff Auth Transition Sequence
```mermaid
sequenceDiagram
    autonumber
    participant Staff as Staff PWA (staff-portal.js)
    participant API as server.js Middleware
    participant Auth as authService.js + DB
    Staff->>API: POST verifyStaffPin (phone, pin, deviceId)
    API->>Auth: loginStaff (verify scrypt hash + is_active + status='Active')
    Auth-->>API: staff session created in auth_sessions
    API-->>Staff: Set-Cookie cwp_stf_sess (HttpOnly) + cwp_stf_csrf + JSON token (Ph1A compat)
    Note over API: Ph1A accepts Cookie+CSRF OR transitional Bearer.<br/>SSE /api/staff-ping-stream accepts Cookie OR ?token= temporarily.
    Staff->>API: POST syncCompletions (Bearer in old cached tab OR Cookie+X-CSRF-Token in Ph1D)
    API->>API: Verify CSRF (if cookie auth) -> resolveStaffSession
    API->>Auth: Verify assigned_staff_id / route_stop + can_dcc + business_unit_id
    Auth-->>API: Single DB TX (complete + consumeReservedCredit + audit)
```

### 8.2 Phase 1B Atomic Completion & Ledger Flow
```mermaid
flowchart LR
    Req["POST completeSpecialJob / completeJob / syncCompletions"] --> Auth["Ph1A Auth + CSRF + Ownership"]
    Auth --> TX["BEGIN db.withTransaction"]
    TX --> Job["Lock & Complete service_job / dcc_daily_job (no SAVEPOINT swallow)"]
    Job --> Ent["consumeReservedCredit + decrement remaining_count (tx client)"]
    Ent --> Audit["auditLogs.logChange (real actor, tx client, no .catch swallow)"]
    Audit -->|Success| Commit["COMMIT + SSE Broadcast"]
    Ent -->|Error| Rollback["ROLLBACK (Zero orphaned completions)"]
```

---

## 9. Implementation Sequencing & Dependency Graph (Step-by-Step)

1. **Step 0 — Pre-Implementation Gate (`Phase 1A`):** Obtain separate **Phase 1A Authorization** + owner-verified **`ALLOWED_ORIGINS`** list (`OPS-P1A-CORS`).
2. **Step 1 — Centralize Auth & CSRF Dispatch (`server.js`):** Refactor `POST /api` route validation so session extraction, dual-mode Staff cookie (`cwp_stf_sess`/`cwp_stf_csrf`) + Admin cookie/CSRF enforcement, and `ALLOWED_ORIGINS` fail-closed CORS run **once** before any action handler executes (closing `S-03`, `S-14`).
3. **Step 2 — Purge PIN Exposure & Unknown Superadmin Escalation (`authService.js`, `staffAuthRepo.js`, `server.js`, `v2-staff.js`):** Remove `loginAdmin` auto-provisioning & fallback bypass (`S-01`), delete `revealStaffPin` & `STF01`/`STF02` fallbacks (`S-09`), stop `display_pin` writes, enforce `is_active && status === 'Active'`.
4. **Step 3 — Lock Down IDORs, Customer PII & Uploads (`offlineSyncService.js`, `server.js`, `adminService.js`, `paymentsRepo.js`):** Close `S-02` (`syncCompletions`, `recordDailyCleanWithPhoto`, `respondToLocationPing`), `S-04` (`GET /api/customers`), `S-07` (finance BU + `saveBusinessUnit` superadmin), `S-08`/`WF-A7-01` (`/uploads/` auth + magic bytes + Postgres KYC save), `S-10` (`getMapsConfig`, `/api/indic/*`), and `S-12` (Admin SSE query token removal).
5. **Step 4 — Verify Phase 1A Negative Security Matrix (`T-SEC-S01..S14`):** All negative checks pass cleanly with dual-mode Staff cookie + transitional Bearer verified.
6. **Step 5 — Phase 1B Gate:** Confirm Phase 1A verification passes (or explicit documented co-authorization) + obtain separate **Phase 1B Authorization**.
7. **Step 6 — Enforce Finance & Pricing Authority (`server.js`, `bookingsRepo.js`, `bookingService.js`, `paymentsRepo.js`):** Lock `createBooking` & `updateBooking` to DB catalog pricing (`S-06`), compute `due_amount`/`paid_amount`/`payment_status` strictly via `recalculateBookingPaymentSummary`, fix `cancelAndSettleCentralBooking` (`FIN-D1-01`), populate canonical `business_unit_id`.
8. **Step 7 — Eliminate Swallowed Transactions, Repair Audits & Wire Crons (`bookingService.js`, `bookingsRepo.js`, `paymentService.js`, `offlineSyncService.js`, `server.js`):** Remove `runOptionalInTx` & `.catch(() => null)` around entitlement and audit writes; unify `completeSpecialJob` and `syncCompletions` inside `db.withTransaction`; fix `getPackages` error HTTP code (`500`) and `scheduleDCCMissed` handler (`OBS-01..04`).
9. **Step 8 — Run Verification Suite & Gate Staging Tests:** Pass unit, contract, and staging integration suite before seeking deployment sign-off (remembering existing `npm test` already runs 18 test scripts in [package.json:14](file:///d:/cwp%20customer%20data%20app/package.json#L14)).

---

## 10. File-by-File Modification Blueprint (`Phase 1A` vs `Phase 1B`)

| File | Phase | Exact Modifications Planned *(Not Applied)* |
|---|---|---|
| `server.js` | **1A** | Fail-closed `ALLOWED_ORIGINS` CORS (`2135-2157`); remove Admin SSE `?token=` (`2520`); Staff cookie + CSRF extraction & SSE cookie support (`955-1000`, `2631-2652`, `3521-3695`); unified pre-dispatch CSRF/auth gate covering `3925-4032`, `6829`, `6963`, `8800-9051`; restrict `GET /api/customers` (`2709`); auth `/uploads/` & magic-byte validation (`269-320`, `2494-2510`, `10124`); delete `revealStaffPin` (`4845-4905`); auth `getMapsConfig` & `/api/indic/*` (`2942-3010`, `6954`); wire KYC payload to `adminService.saveStaffMember` (`5082-5228`); fix line `6237` DCC auth bypass; verify `pingId` ownership (`6889`); require `'superadmin'` / BU checks (`8825-9048`). |
| `services/authService.js` | **1A** | Remove unknown-username `'superadmin'` auto-creation (`173-185`); enforce `staff.status !== 'Inactive'` alongside `is_active` in `loginStaff`. |
| `db/repositories/staffAuthRepo.js` | **1A** | Stop writing plaintext `display_pin` in `setPin` (`18-48`). |
| `services/adminService.js` | **1A** | Accept and persist KYC URLs & document metadata inside Postgres `staff.documents` in `saveStaffMember` (`1946+`). |
| `services/offlineSyncService.js` | **1A & 1B** | **1A:** Enforce `assigned_staff_id` / active route stop + `can_dcc`/service capability + BU match on both `jobId` & `vehicleId` batches (`14-124`). **1B:** Call `consumeReservedCredit` + decrement `bookings.remaining_count` idempotently inside completion TX. |
| `db/repositories/paymentsRepo.js` | **1A & 1B** | **1A:** Remove unconditional `true` non-UUID env-admin bypass in `checkAdminBusinessUnitAccess` (`165-167`). **1B:** Ensure booking financial updates invoke `recalculateBookingPaymentSummary` (`360-402`). |
| `public/admin-v2/js/v2-staff.js` | **1A** | Remove Reveal PIN button/flow and support write-only PIN reset *(bump `?v=` in `public/admin-v2/index.html` per `AGENTS.md`)*. |
| `server.js` | **1B** | Server-authoritative prices + block client `paymentStatus` in `createBooking` (`8546-8738`) & `updateBooking` (`8219-8290`); route `completeSpecialJob` (`10083-10270`) through transactional `bookingService.completeJob`; fix `getPackages` `500` error (`8170`), `cancelSpecialJob` audit keys (`10409`), real actor logging; wire `scheduleDCCMissed` (`10738`). |
| `db/repositories/bookingsRepo.js` | **1B** | Include `due_amount`, `paid_amount`, `business_unit_id` on `createBooking` (`370-395`); block direct `paymentStatus` overrides in `updateBooking` (`465`); remove `.catch(() => null)` on `provisionForBooking` & `syncAfterBookingUpdate` (`399`, `515`). |
| `services/bookingService.js` | **1B** | Remove `runOptionalInTx` (`SAVEPOINT`) swallowing on `reserveCredit`, `consumeReservedCredit`, `releaseReservedCredit` & audits (`34-59, 483, 526, 767, 868, 978`); fix `cancelAndSettleCentralBooking` (`1637-1775`) ledger/waive `due_amount` invariant & audit `.catch`. |
| `services/paymentService.js` | **1B** | Remove `.catch(() => null)` on transactional `auditLogs.logChange` (`135, 208, 277, 308`). |
| `db/repositories/catalogRepo.js` | **1B** | Add protective guard preventing silent retroactive quota shrinkage/overwrite of active purchased `booking_consumables` on `savePackage` (`259-331`). |

---

## 11. Security & Integrity Verification Plan (Detailed Test Specification)

Every Phase 1A/1B test suite must execute against a **disposable branch/test PostgreSQL instance** (`NODE_ENV=test` / ephemeral Neon branch — **never production**):

| Test ID | Scope | Exact Attack / Failure Simulation | Expected Pass Assertion |
|---|---|---|---|
| `T-SEC-S01` | Admin Auth | Login with unknown `username` + valid `ADMIN_PASSWORD` | HTTP `401`; zero rows inserted into `admin_users` |
| `T-SEC-S02-SYNC` | Staff IDOR | Staff A (no `can_dcc`, unassigned) submits `syncCompletions` with Staff B's `vehicleId` & `jobId` | HTTP `403` / item-level `'forbidden'`; `0` DB job rows mutated |
| `T-SEC-S02-DCC` | DCC Bypass | Staff A posts `recordDailyCleanWithPhoto` on unassigned vehicle with no `existingDaily` / `activeStop` | HTTP `403` (line `6237` bypass eliminated) |
| `T-SEC-S02-PING` | Ping IDOR | Staff A posts `respondToLocationPing` with Staff B's `pingId` | HTTP `403`; Staff B's ping remains pending |
| `T-SEC-S03` | Admin CSRF | Cookie-authenticated browser POST to `recordPayment`, `saveReceivingAccount`, `createServiceJob`, `adminSaveAttendanceLocation`, `acknowledgeTrackingAlert` **without `X-CSRF-Token`** | HTTP `403` (`CSRF verification failed`) across **100%** of endpoints |
| `T-SEC-S04` | Customer PII | Authenticated Staff calls `GET /api/customers` | HTTP `403`; zero customer PII returned |
| `T-SEC-S07-FIN` | BU & Role | Non-superadmin calls `saveBusinessUnit`; restricted BU admin calls `saveReceivingAccount` or `reversePaymentAllocation` on foreign BU | HTTP `403`; zero ledger/BU changes |
| `T-SEC-S08` | Uploads/KYC | Anonymous `GET /uploads/<file>`; upload fake JPEG magic bytes (`"<html>..."`); admin `saveStaffMember` with KYC Docs | Anon `GET` -> `401`; fake MIME -> `400`; KYC URLs stored cleanly in Postgres `staff.documents` |
| `T-SEC-S09` | PIN Security | Call `revealStaffPin`; inspect `staff_auth.display_pin` after `setPin`; login with `STF01` + `'123456'` when hash differs; login `Inactive` staff | `revealStaffPin` -> `410`/`404`; `display_pin` unchanged/not written; fallback `'123456'` rejected (`401`); inactive rejected (`403`) |
| `T-SEC-S10/12` | Maps/Indic/SSE | Unauth `getMapsConfig` & `/api/indic/transliterate`; Admin SSE `/api/admin-realtime-stream?token=...` | Unauth Maps/Indic -> `401`; Admin SSE query `?token=` -> `401` |
| `T-SEC-S14` | CORS | Production `NODE_ENV=production` with `Origin: https://evilrailway.app`, `https://localhost.evil.com`, empty `ALLOWED_ORIGINS` | Fails closed on startup / omits `Access-Control-Allow-Origin` & never returns `Allow-Credentials: true` |
| `T-STF-DUAL` | Staff Cookie | `verifyStaffPin` sets `cwp_stf_sess`+`cwp_stf_csrf`; Staff executes mutations via Cookie+CSRF **AND** separate legacy client via Bearer | Both succeed in `Ph1A`; Cookie without CSRF returns `403` |
| `T-FIN-LEDGER` | Pricing/Ledger (`1B`) | `createBooking` sends `{ unitPrice: 0, paymentStatus: 'paid' }`; `updateBooking` sends `{ paymentStatus: 'paid' }`; `cancelAndSettleCentralBooking` (`waive` & `prorata_paid`) | Client price/status rejected/ignored; `due_amount == total_amount` on unpaid create; `waive` sets `due_amount = 0`; `prorata_paid` impossible without `payments` row |
| `T-INV-TXN` | Atomicity (`1B`) | Force SQL/constraint error inside `consumeReservedCredit` during `bookingService.completeJob`, `completeSpecialJob`, & `offlineSyncService` | Entire DB TX rolls back; job stays `assigned`/`in_progress`, zero partial state |
| `T-OBS-CRON` | Observability (`1B`) | Force DB error on `getPackages`; cancel special job; invoke `scheduleDCCMissed` logic | `getPackages` returns `500`; `audit_logs` has real `adminSess.username`; missed sweep transitions pending past-cutoff DCC stops via canonical repo |

---

## 12. Business Continuity & Zero-Disruption Safeguards

1. **Zero Field-Workforce Lockout (`3` Active Prod Staff Sessions):** Phase 1A keeps transitional Bearer authentication active alongside the new `HttpOnly` Staff cookies (`cwp_stf_sess` + `cwp_stf_csrf`). Active staff phones running cached PWA scripts will continue punching daily car cleans (`253` completed already on prod) with zero forced re-login until Phase 1D/9.
2. **Preserve `19` Active Subscriptions & `44` Route Stops:** All Phase 1A ownership checks explicitly resolve active `route_stops` (`44/44` linked to `booking_id` in prod) and active cover assignments before authorizing or rejecting DCC completions — preventing false `403` rejections for valid assigned cleaners.
3. **Preserve Historical Ledger Compatibility:** Phase 1B stops **future** `due_amount` / `payment_status` drift cleanly in code while intentionally leaving the `2` historically drifted live rows (`0f1fa1c3-...`, `1b38c473-...`) and `49` `business_unit_id = NULL` rows intact until reconciled cleanly via a separate owner-authorized data repair script (`Phase 1C`/`2`).

---

## 13. Rollback & Contingency Policy (Security-Safe Forward-Fix Rule)

1. **Default Rule — Forward-Fix Only for Security Defects:** A normal `git revert` MUST **NOT** be executed if doing so restores any closed security vulnerability (`S-01`–`S-05`, `S-08`, `S-09` PIN reveals, `S-10`, `S-12`, `S-14`, `S-07` finance BU checks) or financial-integrity guard (`FIN-D1-01`, `S-06`, `R-06` non-swallowing transactions).
2. **Additive Configuration & Compatibility Rollbacks Permitted:** Non-weakening fixes (e.g., adding an omitted HTTPS subdomain to `ALLOWED_ORIGINS` or patching cookie `SameSite`/path parsing while maintaining strict allowlist & CSRF checks) may be rolled out directly.
3. **Emergency Release Revert Gate:** Full rollback to pre-Phase-1A/1B code is **prohibited** unless (a) an emergency compensating control (edge WAF block / endpoint suspension) is verified active **AND** (b) explicit written owner approval is granted.
4. **Startup Safety Note:** Because [Dockerfile:14](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14) and [Procfile:1](file:///d:/cwp%20customer%20data%20app/Procfile#L1) run `node migrations/migrate.js` on boot, Phase 1A/1B releases contain **zero `.sql` files**, guaranteeing application deployment cannot trigger unintended DB DDL. *(Also verify `ADMIN_PASSWORD` / session secret availability before startup, and ensure [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js) staging/prod environment classification aligns with actual DB name — `cwp_customer_db` is currently classified `DEVELOPMENT` at line `91` while prod runs `neondb`.)*

---

## 14. Pre-Execution Checklist & Owner Input / Authorization Dependencies

| Gate / Input ID | Owner Action Required | Blocks What | Current Status |
|---|---|---|---|
| **`OPS-P1A-CORS`** | Provide the exact list of approved production origins for `ALLOWED_ORIGINS` (e.g., custom domain, exact Railway app URL) — **must not contain wildcards `*`** | **Production rollout of Phase 1A** | **OPEN — MISSING** *(Deployment BLOCKED)* |
| **`AUTH-PH1A`** | Explicit owner authorization to begin Phase 1A code edits & staging tests | Phase 1A implementation | **NOT GRANTED** |
| **`AUTH-PH1B`** | Explicit owner authorization for Phase 1B (plus confirmation of Phase 1A verification prerequisite or explicit co-authorization) | Phase 1B implementation | **NOT GRANTED** |
| **`OPS-P1A-UPLOAD`** | Confirm long-term production media storage choice: Cloudinary vs authenticated volume-mounted `/uploads/` on Railway (note ephemeral container FS loses local `/uploads` on redeploy if volume unmounted) | Staff KYC / photo durability verification | **OPEN — OWNER INPUT RECOMMENDED** |
| **`AUTH-PH1C` *(Future)*** | Separate DDL authorization for `049` (advisory locks, schema parity, conditional `DROP COLUMN display_pin`, historical `due_amount` & `VNS-HQ` `business_unit_id` backfill) | Phase 1C DDL & data reconciliation | **NOT GRANTED** |
| **`OPS-P1B-HIST` *(Future)*** | Decision on handling the `2` pre-existing `₹300`-drifted prod bookings (`0f1fa1c3-...` waive `₹1900` vs `1b38c473-...` `₹1600` due) during controlled backfill | Live DB financial clean-up | **OPEN** |

---

## 15. Risk Register (Remaining Implementation & Operational Risks)

| Risk ID | Description | Severity | Likelihood | Mitigation |
|---|---|---|---|---|
| `RSK-1A-01` | Re-introducing subtle auth/CSRF gaps due to `server.js` being a `10,827`-line monolithic `if`-chain | High | Medium | Enforce auth + CSRF in ONE centralized pre-router gate before action branching + run `T-SEC-S01..S14` negative matrix on every change |
| `RSK-1A-02` | Cached Staff PWA devices breaking if Bearer tokens are prematurely rejected or `SameSite`/HTTPS headers fail behind proxy | High | Medium | Dual-mode server acceptance (`cwp_stf_sess` Cookie+CSRF **plus** legacy Bearer) verified explicitly by `T-STF-DUAL`; verify `X-Forwarded-Proto` via `adminSecurityService.isHttpsRequest` |
| `RSK-1A-03` | Inactive staff (`status='Inactive'`, `is_active=true` seen in `1/4` prod row) logging in or receiving assignments | Medium | High | Enforce strict `(staff.is_active === true && String(staff.status).toLowerCase() === 'active')` check in `authService.loginStaff`, `bookingService`, & `offlineSyncService` |
| `RSK-1B-01` | Existing Admin V2 screens (`v2-bookings.js`, etc.) breaking if they currently pass client `unitPrice`/`paymentStatus` or expect `'paid'` on `cancelAndSettleBooking` | High | High | Inspect/co-align error handling or UI payload expectations before deployment (Phase 1D/staging UI validation) without relaxing backend server authority |
| `RSK-1B-02` | `scheduleDCCMissed` wiring immediately sweeps legacy past-cutoff `auto_generated` jobs (`468` in prod) if run on past dates | Medium | Medium | Restrict `scheduleDCCMissed` sweep strictly to **current IST service date (`todayIst`)** with clear dry-run/staging test verification first |

---

## 16. Immediate Readiness Audit Conclusion & Go/No-Go Conditions

1. **Is the codebase architecture clearly understood down to exact line-level remediations for Phase 1A and Phase 1B?** **Yes** — all entry points, bypasses, transaction boundaries, dead crons, and live `AUTH-PROD-READ` evidence reconcile 1:1.
2. **Are there unresolved technical blockers preventing engineering *planning*?** **No.**
3. **Are there blockers preventing production *deployment* today?** **Yes:**
   - Separate owner authorizations (`AUTH-PH1A`, `AUTH-PH1B`) have not been issued.
   - `OPS-P1A-CORS` (`ALLOWED_ORIGINS`) exact production origin list has not been provided by the owner, **blocking fail-closed production rollout**.

---

## 17. Read-Only Compliance Confirmation

- **Repository Verified Unmodified:** `git status --short` executed in this session confirms **zero** tracked files created, edited, deleted, staged, committed, or pushed; only the previously existing untracked Phase 0 architecture/audit Markdown deliverables are present.
- **Zero Writes / Zero Deployments:** No DDL, DML, migrations, seed scripts, Google Sheets mutations, Neon config changes, environment variable changes, Railway deployments, Playwright/browser runs, or production write requests were performed.
- **Privacy Compliance:** Zero PII, staff phone numbers/names, PIN values, bank details, or credentials were printed or exposed.

---

## 18. Final Verdicts & Mandatory Governance Notice

| Gate / Track | Verdict | Condition / Justification |
|---|---|---|
| **1. Phase 1A Planning Readiness** | **PASS** | Complete endpoint-to-test matrix (`§7A`–`§7E`), file plan (`§10`), and dual-mode Staff continuity path verified from source code. |
| **2. Phase 1B Planning Readiness** | **PASS** | Complete ledger/atomic-transaction matrix (`§7F`–`§7G`), live `₹300` prod drift root-cause trace, and test specs verified. |
| **3. Phase 1A Implementation Authorization** | **NOT AUTHORIZED** *(Blocked on `AUTH-PH1A`)* | Awaiting explicit owner authorization for Phase 1A code changes & staging test execution. |
| **4. Phase 1B Implementation Authorization** | **NOT AUTHORIZED** *(Blocked on `AUTH-PH1B` + Ph1A)* | Requires Phase 1A verification *(or documented co-authorization)* plus explicit owner authorization for Phase 1B. |
| **5. Production Rollout Readiness** | **BLOCKED** | Blocked pending: (1) Phase 1A + Phase 1B authorizations and passing negative test gates, and (2) owner-supplied exact `ALLOWED_ORIGINS` list (`OPS-P1A-CORS`). |

> **This audit grants no implementation, database, migration, production access, configuration, or deployment authority. Each phase requires separate explicit owner authorization.**
