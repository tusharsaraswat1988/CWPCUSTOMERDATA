# `CWP_PHASE_1A_1B_FINAL_READINESS_BLUEPRINT.md`

> **Mode:** Strictly READ-ONLY technical audit and execution planning deliverable. **No application code, SQL, documentation files, database records, Google Sheets, configurations, or deployments were modified or created.**

---

## 1. Executive Summary

This blueprint consolidates verified repository source inspection (`HEAD 306728666dd46929739b6e2e4cd4b58aa3c7b0d5`), Phase 0 approved architecture decisions (`Tasks 01–07D`, `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2), and authorized read-only production observations (`AUTH-PROD-READ` on Neon `CWP DATA PRODUCTION` / `neondb`, PG 18.7) into a single executable plan for **Phase 1A (Security Containment)** and **Phase 1B (Financial Integrity and Ledger Enforcement)**.

**Core Assessment:**
- **Phase 1A (Security Containment):** **Code-level remediation is fully mapped** across [server.js](file:///d:/cwp%20customer%20data%20app/server.js), [authService.js](file:///d:/cwp%20customer%20data%20app/services/authService.js), [offlineSyncService.js](file:///d:/cwp%20customer%20data%20app/services/offlineSyncService.js), [adminService.js](file:///d:/cwp%20customer%20data%20app/services/adminService.js), [staffAuthRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/staffAuthRepo.js), and [paymentsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/paymentsRepo.js). Immediate containment eliminates:
  - Unknown-username `'superadmin'` auto-provisioning (`authService.js:173-185`) and fallback `adminId: null` sessions (`server.js:3421-3441`).
  - Plaintext staff PIN retrieval (`revealStaffPin` at `server.js:4845-4905`), hardcoded `'123456'` (`STF01`) / `'654321'` (`STF02`) fallbacks, and ongoing writes to `staff_auth.display_pin` (`staffAuthRepo.js:40`).
  - Cross-staff/cross-vehicle IDORs in `syncCompletions` (`offlineSyncService.js:14-124`), `recordDailyCleanWithPhoto` (`server.js:6237` bypass), `respondToLocationPing` (`server.js:6889`), and unrestricted staff PII access on `GET /api/customers` (`server.js:2711-2716`).
  - CSRF gaps across all 10 Phase 1A finance actions (`8800-9048`), 6 attendance admin actions (`3925-4032`), `createServiceJob` (`9051`), tracking mutations (`6829, 6963`), and `/api/admin-push/*` POST routes (`2578-2627`).
  - Public `/uploads/*` leaks (`2494-2510`), unauthenticated `GOOGLE_MAPS_API_KEY` exposure (`6954-6960`), unauthenticated `/api/indic/*` proxy (`2942-3010`), `?token=` query leaks on SSE streams (`2520, 2633`), dropped staff KYC metadata (`5213-5228`), and wildcard/substring CORS (`2137-2150`).
- **Phase 1B (Financial Integrity & Ledger Enforcement):** **Code-level remediation resolves both root causes of the verified `₹300` live production discrepancy** across 49 unpaid bookings (`₹67,800` total vs `₹68,100` due) without losing ledger history:
  1. `cancelAndSettleCentralBooking` (`bookingService.js:1679-1695`) zeroing `total_amount` on `'waive'` without resetting `due_amount` (live proof: booking `0f1fa1c3-...` with `total=0.00`, `due=1900.00`).
  2. `bookingsRepo.createBooking` (`bookingsRepo.js:370-395`) omitting `due_amount` and `business_unit_id` on INSERT (live proof: booking `1b38c473-...` with `total=1600.00`, `due=0.00`).
  - Phase 1B also closes `S-06` client price/paymentStatus spoofing (`server.js:8663, 8677, 8703`, `bookingsRepo.updateBooking:465`), eliminates `SAVEPOINT` / `.catch(() => null)` swallowing of `booking_consumables` and audit writes, wraps `completeSpecialJob` and `syncCompletions` in ACID transactions, repairs `scheduleDCCMissed` (`server.js:10738` referencing undefined `dccService`), and enforces HTTP `500` on `getPackages` DB failures (`server.js:8170`).
- **Critical Distinction:** Planning is **PASS**, **implementation is NOT authorized** (`AUTH-PH1A`, `AUTH-PH1B`), and **production rollout is BLOCKED** pending exact owner `ALLOWED_ORIGINS` (`OPS-P1A-CORS`). Schema changes (`049`, `display_pin` drop) and historical live DB backfills (`2` drifted bookings, `49` null `business_unit_id`, `19` legacy `subscriptions`) remain strictly segregated under `Phase 1C` / `Phase 2`.

---

## 2. Repository Identity and Baseline

| Verification Field | Observed Value (Verified Directly via CLI) | Baseline Match |
|---|---|---|
| **Git Remote (`origin`)** | `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` | Exact Match |
| **Workspace Root** | `d:\cwp customer data app` | Exact Match |
| **Current Branch** | `main` | Exact Match |
| **HEAD Commit Hash** | `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` | Exact Match |
| **Tracked File Modifications** | `0` modified, `0` staged, `0` deleted | Clean |
| **Untracked Baseline Docs** | `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `docs/architecture/CWP_*.md`, `docs/audits/CWP_PHASE0_TASK01..07C_*.md`, `docs/roadmap/*` | Verified Present |

---

## 3. Previous Findings Reconciliation (Repository vs `AUTH-PROD-READ` vs Unverified)

| Domain / Item | Verified Repository Evidence | Verified `AUTH-PROD-READ` Production Fact | Reconciliation Conclusion |
|---|---|---|---|
| **Admin Auth (`S-01`/`S-05`)** | `authService.js:173-185` auto-creates `superadmin` for unknown usernames if `ADMIN_PASSWORD` matches; `server.js:3421-3441` allows fallback `adminId: null` local superadmin; `paymentsRepo.js:165-167` bypasses BU checks for non-UUID sessions. | `admin_users` has `1` row; `auth_sessions` has `5` active admin sessions. | Real production privilege/fallback exposure; clean Phase 1A closure without DB DDL. |
| **Staff PINs (`S-09`)** | `revealStaffPin` (`server.js:4845-4905`) returns `display_pin`, `'123456'`/`'654321'`; `staffAuthRepo.setPin:40` still persists `display_pin`. | `4/4` `staff_auth` rows have `scrypt` `pin_hash` (`0` NULL, `0` SHA-256) **and `4/4` have non-null `display_pin`**. `1/4` `staff` row has `status='Inactive'` with `is_active=true`. | Dropping `display_pin` is confirmed data-safe once `Phase 1C` runs, because `100%` of staff already have valid `scrypt` hashes. Phase 1A must also enforce `status === 'Active'`. |
| **Staff Sessions (`UX-SEC-01`)** | `staff-portal.js:30, 198-201` stores `cwp_staff_token` in `localStorage` & `sessionStorage`; `2189` puts `?token=` on SSE URL; `server.js:3581` only returns JSON token. | `3` active staff sessions in prod `auth_sessions`. | **Must use dual-mode cookie intro (`Ph1A`) -> client cookie switch (`Ph1D`) -> Bearer removal (`Ph9`)** so live cleaners never lock out. |
| **Bookings & `₹300` Drift (`FIN-D1-01`)** | `bookingsRepo.createBooking:370-395` omits `due_amount` & `business_unit_id`; `cancelAndSettleCentralBooking:1679-1695` skips `due_amount` on `'waive'` & fabricates `'paid'` without `payments`; `server.js:8677, 8703` trusts client prices & `paymentStatus`. | `49` bookings (`total ₹67,800`, `paid ₹0`, `due ₹68,100`, all `unpaid`, `49/49` `business_unit_id=NULL`, `0` rows in `payments`/`payment_allocations`). Specifically: `0f1fa1c3-...` (`waive`, `total=0`, `due=1900`) and `1b38c473-...` (`active`, `total=1600`, `due=0`). | Code bugs 100% explain live drift. Phase 1B stops **new** drift immediately; fixing the 2 live rows & 49 `NULL` BUs awaits separate `Ph1C`/`Ph2` backfill approval (`OPS-P1B-HIST`). |
| **Entitlements & SEE (`R-06`, `DOM-C-03`)** | `bookingService.js:34-59, 483, 526, 767, 868, 978` swallows errors via `SAVEPOINT` (`runOptionalInTx`); `completeSpecialJob` (`10083-10270`) has no TX & uses `.catch(() => null)`; `offlineSyncService:42-98` skips `consumeReservedCredit`. `/api/see/` returns `404` (`10476`). | `purchase_snapshots=0`, `entitlement_accounts=0`, `entitlement_ledger=0`; **`booking_consumables=88`** (`45` DCC, `31` cadence, `9` credit pack, `3` cancelled); `44/44` active `route_stops` linked to `booking_id`; `6/8` `service_jobs` have `booking_id=NULL`. | Active production entitlement ledger is **`booking_consumables`** (`88` rows), NOT SEE. Phase 1B must harden `booking_consumables` + `bookings` atomicity. |
| **Legacy Subscriptions & Migration Drift (`R-01`, `R-04`, `R-09`)** | Repo has `001_brd_schema.sql` + `033`–`048` (`002`–`032` deleted in `2efa811`). `047` queries `subscription_vehicles` & `subscriptions` (`90, 178`), breaking fresh DB installs. | Prod has `001`–`048` in `meta.schema_migrations`; `001` & `033` content mismatch; `036/037/048` CRLF diff; `subscriptions=19` (`active`), `subscription_vehicles=0`. | **Unverified Historical Note:** Exact historical SQL semantics of `001_initial_...` vs `032` exist in Git history (`2efa811~1`), not live runtime tests. Fresh-DB parity belongs to `Ph1C`; `19` subscriptions need non-destructive `Ph2` audit. |
| **KYC Uploads & Local State (`S-08`, `WF-A7-01`)** | `server.js:5082-5228` uploads 5 KYC docs via `uploadToCloudinary` (no magic bytes) & **omits all KYC URLs/numbers when calling `adminService.saveStaffMember:1946`**. | `0/4` prod `staff` rows have DB KYC columns (`aadhar`, `docs`). | Either no KYC was uploaded, or KYC was written solely to container-local `local_data.json` *(actual prod container filesystem contents unverified under read-only DB scope)*. |
| **Dead Crons (`OBS-01..04`)** | `scheduleDCCMissed` (`server.js:10738`) checks `typeof dccService !== 'undefined'` (always undefined); `autoVerifyServiceJobs` (`10747-10757`) calls `repos.serviceJobs.autoVerifyCompleted(cutoff)`. | `468` `auto_generated` DCC jobs remain in prod (alongside `253` completed, `17` car_not_available). | `scheduleDCCMissed` is confirmed dead (`dccService` undefined). *(Note: internal behavior of `serviceJobsRepo.autoVerifyCompleted` was not opened in this pass and remains unverified until `Ph1B`.)* |

---

## 4. Phase 1A Security Matrix

| Finding ID | Category | File, Symbol & Lines | Evidence Summary | Severity | Confidence | Required Phase 1A Remediation | Dependencies / Blocking Inputs |
|---|---|---|---|---|---|---|---|
| **`S-01` (`S-05` in Security Blueprint)** | Admin Auth & Privilege Escalation | `services/authService.js` `loginAdmin` (`155-185`); `server.js` `verifyAdminPassword` (`3420-3441`); `paymentsRepo.js` (`165-167`) | Unknown admin username matching `ADMIN_PASSWORD` auto-inserts `role='superadmin'` row in `admin_users`; DB failure/fallthrough issues local `adminId: null` superadmin bypassing BU checks. | **CRITICAL** | **Verified (Code + Prod)** | Reject unknown usernames (`401`); block `is_active = false` admin accounts unconditionally; remove auto-create & Neon-configured local password fallback; require valid DB `admin_users.id` UUID. | `AUTH-PH1A` |
| **`S-09`** | Staff PIN Exposure & Fallbacks | `server.js` `revealStaffPin` (`4845-4905`), `verifyStaffPin` (`3549-3666`); `staffAuthRepo.js` `setPin` (`18-48`); `v2-staff.js` | `revealStaffPin` returns `display_pin` / raw hash / hardcoded `'123456'` (`STF01`) & `'654321'` (`STF02`); `setPin` writes `display_pin`; inactive string status with `is_active=true` possible (`1` prod row). | **CRITICAL** | **Verified (Code + `4/4` Prod Rows)** | Delete `revealStaffPin` (`410`/`404`) and UI button; purge `'123456'`/`'654321'` fallbacks; stop writing `display_pin`; remove Neon-error `appState.staffList` fallback; enforce `is_active === true && status === 'Active'`. *(Column drop stays in `Ph1C`.)* | `AUTH-PH1A` *(Col drop: `Ph1C`)* |
| **`UX-SEC-01`** | Staff Token Transport & SSE | `staff-portal.js` (`30, 62-68, 198-201, 2189`); `server.js` (`955-1000, 2631-2652, 3571-3695`) | Staff token stored in `localStorage` & `sessionStorage` + sent in `/api/staff-ping-stream?token=...`; server lacks Staff `HttpOnly` cookie support. | **HIGH** | **Verified (Code + `3` Active Prod Sessions)** | **Ph1A:** Issue `cwp_stf_sess` (`HttpOnly; SameSite=Lax; Secure`) + `cwp_stf_csrf`; validate CSRF when Staff authenticates via cookie; accept cookie OR transitional Bearer so active cleaners do not lock out (`Ph1D` updates client; `Ph9` retires Bearer). | `AUTH-PH1A` *(Client: `Ph1D`, Drop Bearer: `Ph9`)* |
| **`S-02` (formerly `S-01` in Security Blueprint)** | Staff IDOR — Sync & DCC | `services/offlineSyncService.js` `processCompletionBatch` (`14-124`); `server.js` `recordDailyCleanWithPhoto` (`6109-6275`) | `syncCompletions` checks `assigned_staff_id` only for `jobId` (missing capability check) & skips **both** ownership and `can_dcc` for `vehicleId`; `recordDailyCleanWithPhoto:6237` skips auth if `!existingDaily && !activeStop`. | **CRITICAL** | **Verified (Code)** | Verify `is_active && status==='Active'`, `staffCapabilityService` flag (`can_dcc` / `can_car_wash` / `can_solar` / `can_detailing`), BU scope, AND active route-stop/temp-cover/assigned-job ownership unconditionally. Always fail closed (`403`) on `server.js:6237`. | `AUTH-PH1A` |
| **`S-10` (Ping IDOR)** | Staff Location Ping IDOR | `server.js` `respondToLocationPing` (`6869-6910`) | Checks `payload.staffId` (`6882`) but does not verify `payload.pingId` belongs to `staffSess.staffId` (`6889`). | **MEDIUM** | **Verified (Code)** | Require `staff_id = $2` check on `pingId` update; return `403` on mismatch. | `AUTH-PH1A` |
| **`S-04` (`S-02` Customer PII)** | Customer PII Dump to Staff | `server.js` `GET /api/customers` (`2709-2731`) | Authorizes `staffSess` (`2711-2716`) to download all customer PII/vehicles/financial notes and leaks `getCombinedCustomerRecords()` fallback (`2724`). | **CRITICAL** | **Verified (Code)** | Restrict `GET /api/customers` strictly to `adminSess` (`403` for staff); staff receive strictly job/route-scoped summaries via `getStaffData`; fail closed on DB failure. | `AUTH-PH1A` |
| **`S-03`** | Admin & Staff CSRF Bypasses | `server.js` (`2578-2627, 3925-4032, 4075-4263, 6829, 6963, 8800-9051`) | CSRF validation (`4251`) applies only to `adminProtectedActions` (`4075-4237`), completely bypassing 10 finance endpoints (`8800-9048`), 6 attendance admin actions (`3925-4032`), `createServiceJob` (`9051`), tracking mutations (`6829, 6963`), and `/api/admin-push/*` POSTs (`2578-2627`). | **HIGH** | **Verified (Code)** | Move authentication + double-submit `X-CSRF-Token` validation into a **single centralized pre-dispatch gate** covering 100% of cookie-authenticated non-GET/HEAD/OPTIONS API routes & `POST /api` actions. | `AUTH-PH1A` |
| **`S-07` (Interim BU Guards)** | Finance BU & Role Scoping | `server.js` (`8825, 8852, 9009`); `paymentsRepo.js` (`156-178`) | `saveBusinessUnit` (`8825`) lacks `'superadmin'` role check; `saveReceivingAccount` (`8852`) & `reversePaymentAllocation` (`9009`) lack `checkAdminBusinessUnitAccess`; `paymentsRepo:165-167` skips check for non-UUID sessions. | **HIGH** | **Verified (Code + `1` BU in Prod)** | Require `role === 'superadmin'` on `saveBusinessUnit`; enforce `checkAdminBusinessUnitAccess` on `saveReceivingAccount`, `reversePaymentAllocation`, and all finance writes; remove non-UUID bypass for DB sessions. *(Full 6-tier city/zone scope sits in `Ph2` under `D-17`.)* | `AUTH-PH1A` *(Full RBAC: `Ph2`/`D-17`)* |
| **`S-08` / `WF-A7-01`** | Unauthenticated Uploads & Dropped KYC | `server.js` (`269-320, 2494-2510, 5082-5228, 9185, 10124`); `adminService.js` (`1946-1978`) | `/uploads/*` serves files publicly (`2494`); `uploadToCloudinary` trusts client `mimeType` without magic bytes or size limits; `saveStaffMember` omits all 5 KYC document URLs & numbers (`5213-5228`) when calling `adminService.saveStaffMember`. | **CRITICAL** | **Verified (Code)** | Gate `/uploads/*` strictly by authenticated Admin session (and owner/assigned check for job photos; KYC strictly Admin); validate PNG/JPEG/WEBP/PDF magic bytes + max size (`5MB`) before write; persist all KYC metadata cleanly into Postgres `staff.documents`. | `AUTH-PH1A` + `OPS-P1A-UPLOAD` (recommended) |
| **`S-11` & `S-12`** | Unauth Maps/Indic & SSE Query Token | `server.js` (`2514-2520, 2631-2633, 2942-3010, 6954-6960`) | `getMapsConfig` returns `GOOGLE_MAPS_API_KEY` unauthenticated; `/api/indic/transliterate*` proxies unauthenticated 10MB payloads; Admin SSE (`2520`) & Staff SSE (`2633`) accept `?token=` in URL. | **MEDIUM** | **Verified (Code)** | Require `adminSess || staffSess` on `getMapsConfig` and `/api/indic/*` (`64KB` limit); reject `?token=` on Admin SSE immediately (`401`); accept `cwp_stf_sess` cookie on Staff SSE (`?token=` retained only temporarily until `Ph1D`/`Ph9`). | `AUTH-PH1A` |
| **`S-14` (`S-04` CORS)** | Wildcard/Substring CORS & Missing Env Fail-Open | `server.js` (`2135-2157`) | Prod checks `origin.endsWith('railway.app')` (matches `evilrailway.app`) & `origin.includes('localhost')` with `Credentials: true`, and emits `*` when `Origin` is empty. | **HIGH** | **Verified (Code)** | Fail closed in production if `ALLOWED_ORIGINS` is missing/empty/contains `*`; match strict exact origin URLs only (`new Set(ALLOWED_ORIGINS)`); omit credentialed headers & reject non-allowlisted origins. | `AUTH-PH1A` + **`OPS-P1A-CORS` (BLOCKS PROD ROLLOUT)** |
| **`S-13`** *(Defer Notice)* | In-Memory Rate Limit / CAPTCHA | `adminSecurityService.js` (`163-167`) | Rate limiters and CAPTCHA store live in Node `Map`s. | **MEDIUM** | **Verified (Code)** | **Ph1A:** Keep single-instance assumption & log warning if missing DB table; **Ph2:** Canonical `auth_rate_limits` PostgreSQL store (`Ph2` closure). | Tracked in `Ph2` |

---

## 5. Phase 1B Financial Integrity Matrix

| Invariant / Finding ID | Workflow | File, Symbol & Lines | Evidence & Exact Failure Mode | Severity | Confidence | Required Phase 1B Remediation | Dependencies |
|---|---|---|---|---|---|---|---|
| **`FIN-D1-01` (Create Path — `₹1,600` Drift)** | Booking Creation Due Initialization & BU Scope | `db/repositories/bookingsRepo.js` `createBooking` (`370-395`) | `INSERT INTO public.bookings` lists 17 columns while **omitting `due_amount`, `paid_amount`, and `business_unit_id`**. Unpaid bookings default to `due_amount = 0.00`. | **CRITICAL** | **Verified (Code + Live Prod Row `1b38c473-...`)** | Force initial `paid_amount = 0`, `due_amount = total_amount`, `payment_status = 'unpaid'` on `createBooking` INSERT (or derive via `recalculateBookingPaymentSummary` inside TX) and require/populate `business_unit_id`. | `AUTH-PH1B` + `Ph1A` |
| **`FIN-D1-01` (Cancel Path — `₹1,900` Drift)** | Booking Cancellation / Waiver Settlement | `services/bookingService.js` `cancelAndSettleCentralBooking` (`1637-1775`) | `'waive'` sets `total_amount = 0` & `payment_status = 'unpaid'` **without updating `due_amount`** (leaving `1900.00` stale due). `'prorata_paid'` sets `payment_status = 'paid'` with **zero `payments` / `payment_allocations` row**. | **CRITICAL** | **Verified (Code + Live Prod Row `0f1fa1c3-...`)** | In `waive`, update `total_amount = paid_amount` (never below confirmed allocations) and call `recalculateBookingPaymentSummary` so `due_amount` reconciles cleanly to `0`; prohibit setting `'paid'` without a confirmed `payments` allocation; fail transaction if `auditLogs.logChange` fails. | `AUTH-PH1B` + `Ph1A` |
| **`FIN-D1-01` (`updateBooking`)** | Direct Booking Balance / Status Mutation | `db/repositories/bookingsRepo.js` `updateBooking` (`424-522`) | Allows direct updates to `payment_status` (`465`) and `total_amount` (`469`) without calling `recalculateBookingPaymentSummary`. | **HIGH** | **Verified (Code)** | Strip/reject direct `paymentStatus` overrides from `updateBooking`; whenever `totalAmount` changes cleanly, immediately invoke `recalculateBookingPaymentSummary` inside the same transaction. | `AUTH-PH1B` |
| **`S-06`** | Client Price & Status Authority | `server.js` `createBooking` (`8546-8738`) | Uses hardcoded fallbacks `800`/`500` (`8663`), trusts client `a.unitPrice` (`8677`), and accepts client `payload.paymentStatus` (`8703`). | **HIGH** | **Verified (Code)** | Compute `baseAmount` & `addonsAmount` exclusively from authoritative DB `services`/`packages`/`addons` tables (explicit server-validated discount/adjustment fields only); reject/ignore client `unitPrice` & `paymentStatus`. *(Full pricing policies/coupons sit in `Ph3`.)* | `AUTH-PH1B` |
| **`R-06` / `DOM-C-03` (Service Jobs)** | Swallowed `SAVEPOINT` & Non-TX Completion | `services/bookingService.js` (`34-59, 483, 526, 767, 868, 978`); `server.js` `completeSpecialJob` (`10083-10270`) | `runOptionalInTx` uses `SAVEPOINT` to roll back failed `reserveCredit`, `consumeReservedCredit`, `releaseReservedCredit` while keeping the job state committed; `server.js:10192/10227` commits completion without any transaction wrapper and swallows errors via `.catch(() => null)` (`10227`). | **CRITICAL** | **Verified (Code)** | Eliminate `runOptionalInTx` around all entitlement mutations; wrap `completeSpecialJob` inside `db.withTransaction` (or delegate to `bookingService.completeJob`); force atomic rollback if `consumeReservedCredit` or `auditLogs` fails. | `AUTH-PH1B` |
| **`R-06` (Offline & Repo Provision)** | Swallowed Provisioning & Free Synced Jobs | `db/repositories/bookingsRepo.js` (`399, 515`); `services/offlineSyncService.js` (`42-98`); `db/repositories/bookingConsumablesRepo.js` (`170-204`) | `bookingsRepo` calls `.catch(() => null)` on `provisionForBooking` & `syncAfterBookingUpdate`; `offlineSyncService` completes `item.jobId` without calling `consumeReservedCredit` or updating `bookings.remaining_count` (`45-49`). | **CRITICAL** | **Verified (Code)** | Move `provisionForBooking` & `syncAfterBookingUpdate` inside `db.withTransaction` (`client`) with zero `.catch` suppression; add transactional + idempotent `consumeReservedCredit` + `remaining_count` update inside `offlineSyncService` (`!r.idempotent`). | `AUTH-PH1B` |
| **`FIN-BU-NULL`** | Cross-BU Allocation Guard Gap | `services/paymentService.js:251`; `migrations/044_phase1a_closure_fixes.sql:28` | `if (booking.business_unit_id && ...)` and DB trigger allow allocating any BU's payment onto a `business_unit_id = NULL` booking; `49/49` prod bookings currently have `NULL` BU. | **MEDIUM** | **Verified (Code + Prod)** | **Ph1B Code:** Always populate canonical `business_unit_id` (`VNS-HQ`) on new bookings and require exact match once backfilled; **Ph1C/2 Data Repair:** Backfill existing `49` `NULL` rows under authorized backfill before tightening `044` trigger/NOT NULL. | `AUTH-PH1B` *(Backfill: `Ph1C`/`2`)* |
| **`R-02` *(Defensive Ph1B Guard)*** | Catalog Mutation Overwriting Sold Quotas | `db/repositories/catalogRepo.js` `savePackage` (`259-341`) | `savePackage` updates active `booking_consumables.total_qty` (`292-331`) and `deletePackage` executes hard `DELETE` (`341`). | **HIGH** | **Verified (Code)** | Full immutable `package_versions` sits in `Phase 3`; in **Ph1B** prevent silent shrinking/mutating of active sold `booking_consumables` below consumed/reserved qty and reject `deletePackage` (`409`) if active bookings exist. | `AUTH-PH1B` *(Versioning: `Ph3`)* |
| **`OBS-01..04`** | Swallowed Audits, Wrong Payloads, `200 []`, Dead Cron | `paymentService.js` (`135, 208, 277, 308`); `server.js` (`5194, 8170, 10409, 10738`) | `paymentService` swallows `auditLogs.logChange` inside TX via `.catch(() => null)`; `cancelSpecialJob` passes wrong keys (`tableName`/`recordId`); `getPackages` returns `200` on DB error; `scheduleDCCMissed` calls undefined `dccService.markMissedJobs`. | **HIGH** | **Verified (Code)** | Remove `.catch(() => null)` on TX audit calls; fix `cancelSpecialJob` keys to `entityType`/`entityId`/`beforeState`/`afterState`; replace `'admin'` with `adminSess.username`; return `500` on `getPackages` DB error; wire `scheduleDCCMissed` to canonical `repos.dccDailyJobs.sweepMissedForDate(todayIst)`. *(Verify `serviceJobsRepo.autoVerifyCompleted` method in `Ph1B`.)* | `AUTH-PH1B` |

---

## 6. Exact File and Function Change Matrix (`Phase 1A` vs `Phase 1B` — Plan Only)

| File | Function / Symbol & Lines | Phase | Exact Planned Change |
|---|---|---|---|
| `server.js` | Global CORS middleware (`2135-2157`) | **1A** | Fail closed if `NODE_ENV==='production'` and `ALLOWED_ORIGINS` is empty/wildcard; parse exact origin `Set`; remove `.endsWith('railway.app')`, `.includes('localhost')`, and `*`. |
| `server.js` | `extractAuthToken` (`970-993`), `resolveStaffSession` (`955-964`), `verifyStaffPin` (`3521-3683`), `logoutStaff` (`3686-3695`) | **1A** | Extract `cwp_stf_sess` cookie (preserving Bearer temporarily); set `cwp_stf_sess` (`HttpOnly`) + `cwp_stf_csrf` on login; clear both on logout; fail closed when Neon active (no `appState.staffList` fallback). |
| `server.js` | `POST /api` auth & CSRF gate (`2578-2627, 3925-4263, 6829, 6963, 8800-9051`) | **1A** | Enforce session & double-submit `X-CSRF-Token` validation centrally BEFORE dispatching ANY Admin or cookie-auth Staff mutation (including all `10` finance, `6` attendance, tracking, `createServiceJob`, and `/api/admin-push/*` POSTs); add `'superadmin'` check on `saveBusinessUnit` (`8825`) & BU check on `saveReceivingAccount` (`8852`), `reversePaymentAllocation` (`9009`). |
| `server.js` | `/uploads/*` (`2494-2510`), `uploadToCloudinary` (`269-320`), `saveStaffMember` (`5082-5228`) | **1A** | Require Admin (or owner-verified proof) session on `/uploads/*`; validate image/PDF magic bytes & size ceiling (`<= 5MB`); forward all 5 KYC docs/numbers + real `adminSess.username` to `adminService.saveStaffMember`. |
| `server.js` | `revealStaffPin` (`4845-4905`), `GET /api/customers` (`2709-2731`), `getMapsConfig` (`6954-6960`), `/api/indic/*` (`2942-3010`), SSE (`2514-2552, 2631-2682`), `GET /api/admin/job-applications` (`2929-2939`) | **1A** | Return `410` on `revealStaffPin`; restrict `GET /api/customers` to `adminSess`; require auth on `getMapsConfig` & `/api/indic/*` (64KB cap); strip `?token=` from Admin SSE; allow cookie on Staff SSE; audit `job-applications` auth guard (`NODE_ENV==='test'` bypass audit). |
| `server.js` | `recordDailyCleanWithPhoto` (`6237`), `respondToLocationPing` (`6889`) | **1A** | Remove `&& (existingDaily || activeStop)` condition so unassigned cleans always return `403`; verify `pingId` ownership (`staff_id === staffSess.staffId`). |
| `services/authService.js` | `loginAdmin` (`155-185`), `loginStaff` (`233-362`) | **1A** | Delete unknown-username `superadmin` auto-provisioning (`173-185`); enforce `staff.is_active === true && String(staff.status).toLowerCase() === 'active'`. |
| `db/repositories/staffAuthRepo.js` | `setPin` (`18-48`) | **1A** | Stop inserting or updating plaintext `display_pin` column (`pin = null` or column omitted from `INSERT`/`ON CONFLICT UPDATE`). |
| `services/adminService.js` | `saveStaffMember` (`1946+`) | **1A** | Persist validated KYC file URLs and metadata into Postgres `staff.documents` inside `db.withTransaction`. |
| `services/offlineSyncService.js` | `processCompletionBatch` (`14-124`) | **1A & 1B** | **1A:** Validate `is_active && status==='Active'`, `staffCapabilityService`, BU scope, AND active route-stop/temp-cover/assigned-job ownership for both `jobId` and `vehicleId`. **1B:** Wrap completion + `consumeReservedCredit` + `bookings.remaining_count` decrement in single atomic TX with idempotent guard. |
| `db/repositories/paymentsRepo.js` | `checkAdminBusinessUnitAccess` (`156-178`) | **1A** | Remove unconditional `return true` for non-UUID sessions when Neon auth is active; ensure strict UUID user lookup (`user_business_unit_access`). |
| `public/admin-v2/js/v2-staff.js` | Reveal PIN handler & `v2/index.html` `?v=` | **1A** | Remove Reveal PIN button/call; use write-only Reset PIN modal *(bump `?v=` query parameter in `public/admin-v2/index.html` per `AGENTS.md`)*. |
| `server.js` | `createBooking` (`8546-8738`), `updateBooking` (`8219-8290`), `completeSpecialJob` (`10083-10270`), `getPackages` (`8164-8170`), `cancelSpecialJob` (`10409`), `scheduleDCCMissed` (`10734-10745`) | **1B** | Authoritative DB pricing & forced initial `unpaid`/`due_amount` on `createBooking`; block `paymentStatus` overrides; run `completeSpecialJob` via transactional `bookingService.completeJob`; return `500` on `getPackages` DB errors; fix `cancelSpecialJob` audit payload & real actor; wire `scheduleDCCMissed` to `repos.dccDailyJobs.sweepMissedForDate(todayIst)`. |
| `db/repositories/bookingsRepo.js` | `createBooking` (`370-395, 399`), `updateBooking` (`424-522, 515`) | **1B** | Insert `paid_amount = 0`, `due_amount = totalAmount`, `business_unit_id`; forbid direct `paymentStatus` column writes; recalculate `due_amount` via `recalculateBookingPaymentSummary` when `totalAmount` changes; propagate `provisionForBooking` & `syncAfterBookingUpdate` errors inside `client` TX (zero `.catch(() => null)`). |
| `services/bookingService.js` | `runOptionalInTx` (`34-59, 483, 526, 767, 868, 978`), `cancelAndSettleCentralBooking` (`1637-1775`) | **1B** | Remove `SAVEPOINT` fallback for entitlement & audit ops; fix `waive` (`total_amount = paid_amount` + `recalculateBookingPaymentSummary`), prohibit synthetic `'paid'` on `'prorata_paid'` without ledger allocations, remove audit `.catch(() => null)`. |
| `services/paymentService.js` | `recordPayment` (`135`), `verifyStaffPayment` (`208`), `allocatePayment` (`277`), `reverseAllocation` (`308`), `allocatePayment:251` | **1B** | Remove `.catch(() => null)` on TX `auditLogs.logChange`; enforce explicit `business_unit_id` match unless explicit legacy reconciliation override flag is passed with audit note. |
| `db/repositories/catalogRepo.js` | `savePackage` (`259-331`), `deletePackage` (`341`) | **1B** | Prevent retroactive shrinking/mutating of active sold `booking_consumables` below consumed/reserved qty; block `deletePackage` (`409`) when referenced by bookings. |

---

## 7. Complete API Security Matrix (All Routes & `POST /api` Actions in `server.js`)

*Verified against `server.js` dispatcher (`lines 2163–10484`, ~145 action branches + REST/SSE/static routes).*

### 7.1 HTTP / REST / SSE / Static Endpoints
| Route | Method | Auth / Session Required Now | CSRF Now | Phase 1A Fix Required |
|---|---|---|---|---|
| `/health`, `/healthz`, `/ping`, `/api/cloudinary-status`, `/robots.txt`, `/sitemap*`, manifests, SWs, `/offline.html`, static JS/CSS/fonts/images/logos | `GET` | Public | N/A | Keep public (safe non-PII assets) |
| `/uploads/*` (`2494-2510`) | `GET` | **NONE (CRITICAL `S-08`)** | N/A | **Require valid Admin session (or owner/staff for job photos; KYC Admin-only)** |
| `/api/public/homepage-config` (`2758`), `POST /api/leads`, `POST /api/public/book` (`2818`), `POST /api/careers/apply` (`2895`) | `GET`/`POST` | Intentional Public Forms | Public exempt | Keep public; tighten magic-byte/rate-limit validation on `/api/careers/apply` (`fileData`) |
| `/api/admin/homepage-config` (`2768`) | `PUT`/`POST` | `adminSess` | Yes (`2775`) | Keep protected |
| `/api/admin/job-applications` (`2929`) | `GET` | `adminSess` *(skipped if `NODE_ENV==='test'` at `2932`)* | N/A | Remove `NODE_ENV !== 'test'` bypass |
| `/api/indic/transliterate`, `/api/indic/transliterate-customer` (`2942, 2982`) | `POST` | **NONE (`S-11`)** | **NONE** | **Require `adminSess || staffSess` + CSRF (if cookie) + `64KB` limit** |
| `/api/admin-realtime-stream` (`2514`) | `GET` (SSE) | `adminSess` via Cookie / Bearer / **`?token=` (`S-12`)** | N/A | **Reject URL `?token=`**; cookie/Bearer header only |
| `/api/admin-push/vapid-public-key` (`2566`) | `GET` | `adminSess` | N/A | OK |
| `/api/admin-push/subscribe`, `/unsubscribe`, `/test`, `/announce` (`2578-2627`) | `POST` | `adminSess` | **MISSING (`S-03`)** | **Enforce cookie CSRF check + body size limit** |
| `/api/staff-ping-stream` (`2631`) | `GET` (SSE) | `staffSess || adminSess` via Bearer / **`?token=` (`UX-SEC-01`)** | N/A | **Ph1A:** Add `cwp_stf_sess` cookie auth (`?token=` deprecated until `Ph1D`/`Ph9`) |
| `/api/staff` (`2685`) | `GET` | Public sanitized (`sanitizeStaffForPublic`) | N/A | Audit whether public `/api/staff` needed on `/staff` login or restrict further (`Ph1A`/`1D`) |
| `/api/customers` (`2709`) | `GET` | `adminSess || staffSess` (**CRITICAL `S-04`**) | N/A | **Restrict strictly to `adminSess` (`403` for Staff)** |
| `/api/leads` (`2734`), `/api/staff-sequence` (`3013`), `/api/staff-data` (`3050`) | `GET` | `adminSess` (`leads`/`sequence`), `staffSess` (`staff-data`) | N/A | Remove Neon-error `appState` leak on `/api/leads` (`2748`) |
| `/api/see/*` (`10476`) | `ALL` | Returns `404 FEATURE_REMOVED` | N/A | Keep disabled |

### 7.2 `POST /api` Action Families (Verified Lines `3183–10430`)
| Action Family & Line Numbers | Actor Intended | Auth Present Now | CSRF Enforced Now? (`4251`) | Ownership / BU / Role Gaps Verified | Phase 1A / 1B Target |
|---|---|---|---|---|---|
| **Pre-Auth Actions:** `getAdminCaptcha` (`3183`), `verifyAdminPassword` (`3204`), `verifyStaffPin` (`3521`) | Public login | Pre-auth | Exempt (Login) | `verifyAdminPassword` (`authService:173` + `server:3421`) auto-creates `superadmin`/local bypass; `verifyStaffPin` (`3581`) lacks cookies & checks inactive poorly | **Ph1A:** Disable auto-provision/fallback; add Staff cookies; check `status === 'Active'` |
| **Session Logout/Check:** `logoutAdmin` (`3491`), `logoutStaff` (`3686`), `verifyAdminSession` (`4265`) | Admin / Staff | Token/Cookie | `logoutAdmin` in CSRF allowlist | `logoutStaff` needs cookie clearing + CSRF if cookie auth | **Ph1A:** Dual-cookie logout & CSRF |
| **Staff Self-Ops (Pre-`4075`):** `getStaffData` (`3700`), `getStaffServiceHistory` (`3816`), `getStaffAttendanceStatus` (`3855`), `submitStaffCheckIn` (`3872`), `submitStaffCheckOut` (`3898`) | `staffSess` | `staffSess` | **NO Staff CSRF yet** | Self-scoped via `staffSess` | **Ph1A:** Enforce CSRF whenever Staff authenticates via cookie |
| **Admin Attendance (Pre-`4075`):** `adminResolveMapsUrl` (`3925`), `adminGetAttendanceLocations` (`3941`), `adminSaveAttendanceLocation` (`3957`), `adminDeleteAttendanceLocation` (`3974`), `adminGetStaffAttendance` (`3990`), `adminUpdateAttendanceStatus` (`4011`) | `adminSess` | `adminSess` inline | **BYPASSED (`S-03`)** (runs above `4075`!) | Zero CSRF protection on 4 admin attendance mutations | **Ph1A:** Include in central Admin CSRF gate |
| **Core Protected Read-Only Set (`adminReadOnlyActions` `4199-4237`):** `getStaffList` (`4035`), `getStaffSequence` (`4304`), `getAllCustomers` (`4402`), `getLeads` (`4410`), `lookupPhoneMatch` (`4417`), `getAdminSecurityOverview` (`5412`), `getDailyCleanReports` (`6415`), `getStaffTrackingSummary` (`6759`), `getStaffMovementHistory` (`6788`), `getStaffTrackingEvents` (`6988`), `getDashboardSummary` (`7060`), `getSpecialJobs` (`7114`), `getDailyCleanAssignments` (`7277`), `getServiceCatalog` (`7366`), `getServices` (`7382`), `getSolarPricingTiers` (`7432`), `getAddons` (`7469`), `getAdminSettings` (`7499`), `getCustomerProfile` (`7595`), `getTempRouteAssignments` (`8005`), `getDccDailyJobs` (`8056`), `getPackageCatalog`/`getPackages` (`8164`), `getCustomerPackages` (`8176`), `getPackageRedemptionHistory` (`8200`), `getBookings`/`getAllBookings` (`8207`), `getBookingCancellationPreview` (`8741`), `getCustomerServiceJobs` (`9236`), `getDueConsumables` (`9283`), `getConsumablesWatchlist` (`9319`), `getCustomerTimeline` (`9333`), `getCustomerDccDetails` (`9430`), `getAllRoutes` (`9521`), `getRouteDetails` (`9533`), `getUnassignedDccVehicles` (`9744`), `getDailyRouteReconciliation` (`9834`), `getDesignationsList` (`9846`), `getStaffHierarchy` (`9884`) | `adminSess` | `adminSess` (`4239`) | Exempt (Read-Only POST) | `getPackages` (`8170`) masks DB errors with `200`; `getAuditLogs` (`6089`) checks `adminSess` inline | **Ph1B:** `getPackages` `500` on DB fail; **Ph2:** BU/city scoping |
| **Admin Mutations Inside `adminProtectedActions` (`4075-4197`):** `saveStaffSequence` (`4338`), `resetStaffSequence` (`4374`), `convertLead` (`4463`), `addLeadNote` (`4520`), `updateLeadStage` (`4558`), `updateLead` (`4598`), `resetStaffPin` (`4719`), `unlockStaff` (`4775`), `revealStaffPin` (`4842`), `saveStaffMember` (`4933`), `toggleStaffActive` (`5331`), `deleteStaffMember` (`5369`), `renameAdminDevice` (`5487`), `revokeAdminDevice` (`5500`), `revokeOtherAdminDevices` (`5531`), `logoutAdminSession` (`5553`), `logoutOtherAdminSessions` (`5597`), `logoutAllAdminSessions` (`5624`), `saveCustomer`/`saveLead` (`5653`), `updateCustomer` (`5814`), `backfillHindi` (`5969`), `deleteCustomer`/`deleteLead` (`6008`), `updateDailyCleanReportStatus` (`6529`), `deleteDailyCleanReport` (`6610`), `cleanAndSyncStaff` (`6668`), `assignSpecialJob` (`7013`), `reassignSpecialJob` (`7156`), `assignDailyCleanCustomer` (`7207`), `unassignDailyCleanCustomer` (`7244`), `assignCustomerService` (`7306`), `stopCustomerService` (`7336`), `saveService` (`7393`), `savePackage` (`7413`), `saveSolarPricingTier` (`7443`), `saveAddon` (`7480`), `saveAdminSettings` (`7513`), `deleteService`/`deletePackage`/`deleteSolarPricingTier`/`deleteAddon` (`7531-7579`), `saveCustomerLocation`/`deleteCustomerLocation` (`7633-7712`), `saveVehicle`/`deleteVehicle` (`7742-7809`), `saveSolarInstallation`/`deleteSolarInstallation` (`7830-7886`), `createTempRouteAssignment`/`endTempRouteAssignment` (`7907-7971`), `generateDccDailyJobs` (`8039`), `enrollSpecialJob` (`8075`), `verifySpecialJob` (`8126`), `sell/redeem/cancelCustomerPackage` (`8182-8194`), `updateBooking` (`8219`), `createBooking` (`8546`), `cancelAndSettleBooking`/`cancelBooking` (`8759`), `createServiceBooking` (`9170`), `rescheduleServiceJob` (`9254`), `bulkScheduleConsumables` (`9297`), `renew/stop/cancelCustomerDccSubscription` (`9448-9495`), Route CRUD & stop moves (`9546-9724`), Designations (`9858-9871`), `deleteSpecialJob` (`10273`) | `adminSess` | `adminSess` (`4239`) | Yes (`4251`) | `revealStaffPin` (`S-09`); `saveStaffMember` drops KYC & hardcodes `'admin'` (`S-08`); `createBooking`/`updateBooking`/`cancelAndSettleBooking` trust client price/status & mutate finance (`FIN-D1-01`/`S-06`); `cancelBooking` (`10325`) shares branch with `cancelSpecialJob`; `savePackage`/`deletePackage` (`R-02`) | **Ph1A:** Kill `revealStaffPin`, fix KYC/actor; **Ph1B:** Lock pricing/ledger/transactions |
| **Post-`4075` Admin & Finance Actions (CSRF BYPASSED `S-03`!):** `getFinanceBootstrap` (`8800`), `saveBusinessUnit` (`8825`), `saveReceivingAccount` (`8852`), `getPayments` (`8878`), `getPaymentDetails` (`8906`), `recordPayment` (`8935`), `verifyStaffPayment` (`8963`), `allocatePayment` (`8986`), `reversePaymentAllocation` (`9009`), `correctOrReversePayment` (`9027`), `createServiceJob` (`9051`), `pingStaffLocation` (`6829`), `acknowledgeTrackingAlert` (`6963`) | `adminSess` *(note `recordPayment` also staff collection? check inline)* | `adminSess` inline | **NO (`S-03`)** (dispatch block sits outside `4075`!) | Missing CSRF across all finance mutations, missing `'superadmin'` check on `saveBusinessUnit`, missing BU check on `saveReceivingAccount` & `reversePaymentAllocation` (`S-07`) | **Ph1A:** Central CSRF gate + `'superadmin'` / BU checks |
| **Dual Staff/Admin & Staff-Only Field Actions:** `syncCompletions` (`6045`), `recordDailyCleanWithPhoto` (`6109`), `recordStaffHeartbeat` (`6683`), `respondToLocationPing` (`6869`), `getPendingStaffPings` (`6913`), `getMapsConfig` (`6954` — **UNAUTH**!), `getEligiblePackagesForBooking` (`9216`), `failServiceJob` (`9351`), `getStaffRouteView`/`Worklist` (`9756, 9793`), `startSpecialJob` (`9896`), `uploadSpecialJobProofPhotos` (`10022`), `completeSpecialJob` (`10083`), `cancelSpecialJob` (`10325`) | `staffSess` or `adminSess` | Inline checks *(except `getMapsConfig` = NONE)* | **NO Staff CSRF yet** | `syncCompletions` (`S-02`), `recordDailyCleanWithPhoto:6237` (`S-02`), `respondToLocationPing:6889` (`S-10`), `getMapsConfig` (`S-11`), `completeSpecialJob` non-TX + swallowed `.catch` (`R-06`), `cancelSpecialJob` bad audit payload (`OBS-01`) | **Ph1A:** Staff CSRF (when cookie), auth `getMapsConfig`, ownership/capability/ping checks; **Ph1B:** TX `completeSpecialJob` & audits |

---

## 8. Financial Lifecycle and Transaction Matrix

| Event | Authoritative Handler(s) | Tables Read / Locked (`FOR UPDATE`) | Tables Written (Single `db.withTransaction`) | Derived Fields & Ledger Rules | Idempotency / Failure Rollback |
|---|---|---|---|---|---|
| **1. Create Booking** | `server.js:8546` -> `bookingsRepo.createBooking:370` + `bookingConsumablesRepo.provisionForBooking:43` | `services`, `packages`, `package_items`, `addons`, `business_units` | `bookings` (`total_amount`, `paid_amount=0`, `due_amount=total`, `payment_status='unpaid'`, `business_unit_id`), `booking_addons`, `booking_consumables`, `audit_logs` | Reject client `unitPrice`/`paymentStatus`; initial payment requires separate `paymentService.recordPayment` + `allocatePayment` | Atomic TX: any `booking_consumables` or `audit_logs` failure rolls back entire booking creation (no `.catch(() => null)`). |
| **2. Record Payment** | `paymentService.recordPayment:20` | `customers`, `receiving_accounts` | `document_sequences`, `payments` (`confirmed` for admin, `pending_verification` for staff), `payment_verification_events`, `payment_allocations` (if admin & allocated), `bookings` summary (if allocated), `audit_logs` | Trigger `prevent_payments_mutation` enforces immutability; `auditLogs.logChange` participates cleanly in TX | `payments.idempotency_key` unique; error in audit/allocation aborts full TX. |
| **3. Verify Staff Payment** | `paymentService.verifyStaffPayment:147` | `payments FOR UPDATE`, `receiving_accounts` | `payments.verification_status` (`pending_verification` -> `confirmed`/`rejected`), `payment_verification_events`, optional `payment_correction_events`, `audit_logs` | Only confirmed payments become allocatable (`fn_validate_payment_allocation`) | Locked row prevents concurrent double-verification; full rollback on error. |
| **4. Allocate Payment (or Credit)** | `paymentService.allocatePayment:216` | `payments FOR UPDATE`, `bookings FOR UPDATE` | `payment_allocations` (`active`), `bookings` (`recalculateBookingPaymentSummary`), `audit_logs` | Trigger verifies `SUM(active alloc) <= payment.amount` & `customer_id` match; service enforces `business_unit_id` match; excess remains unallocated customer credit (`v_payments_effective`) | `payment_allocations.idempotency_key` unique; rollback on mismatch/over-allocation. |
| **5. Reverse Allocation vs Correct/Reverse Payment** | `paymentService.reverseAllocation:285`, `correctOrReversePayment:316` | `payment_allocations FOR UPDATE`, `payments FOR UPDATE` | `payment_allocations.status = 'reversed'` (recalculates `due_amount`), OR `payment_correction_events` + `payments.verification_status='reversed'` + auto-reversed allocations | **Separate from Refunds:** Reversals void erroneous entries/bounces; cash refunds to customers sit in canonical `refunds` / `credit_notes` (`Ph6`) — never mutating historical receipts | `payment_correction_events.idempotency_key` unique; atomic recalculation of affected bookings. |
| **6. Cancel / Waive Booking** | `bookingService.cancelAndSettleCentralBooking:1637` | `bookings FOR UPDATE`, active `service_jobs`, `routes`, `dcc_daily_jobs` | `bookings` (`status='cancelled'`), `service_jobs` (`cancelled`), `route_stops`, `dcc_daily_jobs`, `audit_logs` | **`waive`:** set `total_amount = confirmed_paid_amount` -> `recalculateBookingPaymentSummary` (`due_amount = 0`). **`prorata_paid`:** strictly forbidden to set `'paid'` unless `confirmed_paid >= settled_total` from real ledger allocations | Single DB TX; never creates negative or un-allocated phantom `'paid'` states. |
| **7. Consume / Release Entitlement** | `bookingService.completeJob:703`, `cancelJob`, `failJob`, `server.js:10083`, `offlineSyncService:14` | `service_jobs FOR UPDATE` / `dcc_daily_jobs`, `booking_consumables` | `service_jobs`/`dcc_daily_jobs` + `booking_consumables` (`reserved_qty`/`consumed_qty`) + `bookings.remaining_count` + `audit_logs` | Remove all `SAVEPOINT` (`runOptionalInTx`) & `.catch(() => null)` traps; protect against double consumption via job state guard (`status <> 'completed'`) + `clientMutationId` | Any consumable/count/audit error aborts completion and rolls back job status. |

---

## 9. Legacy Subscription Reconciliation Plan (`19` Production Subscriptions — Audit & Design Only)

`AUTH-PROD-READ` established **`19` active rows in `public.subscriptions`**, **`0` rows in `public.subscription_vehicles`**, **`19/19` of those subscription customers already possessing active `public.bookings`**, and **`44/44` active `route_stops` linked to `booking_id` (`with_sub_id=0`)**. Additionally, `services/adminService.js:2405, 2556, 3703` and `dccDailyJobsRepo.js:82, 229, 342` / `routesRepo.js:109` still contain legacy fallback joins to `subscriptions` / `subscription_vehicles`.

**Critical Guard:** Do **NOT** assume the 19 subscriptions are mere duplicates and never blindly delete, archive, or mutate them in Phase 1A/1B. A single customer may legitimately hold multiple vehicles or multiple services, or a historical balance may differ from the linked `bookings` row.

### 9.1 Reconciliation Data Model (Nine-Point Correlation Audit Under Separate Authorization)
| Dimension | Source in Canonical Tables (`bookings` / `booking_consumables` / `dcc_daily_jobs` / `service_jobs`) | Source in Legacy Tables (`subscriptions` / `subscription_vehicles` / `service_logs` / `staff_assignments`) | Gap / Verification Status |
|---|---|---|---|
| **1. Customer Identity** | `bookings.customer_id` -> `customers` | `subscriptions.customer_id` | Joinable; confirm `19/19` customer IDs match (`AUTH-PROD-READ` noted `19/19` have active `bookings`). |
| **2. Vehicle Identity** | `bookings.vehicle_id`, `route_stops.vehicle_id` | `subscription_vehicles.vehicle_id` (`0` rows in prod!), `subscriptions` vehicle columns if any (`Unverified exact cols in prod subscriptions`) | **`subscription_vehicles` has `0` rows**, breaking `subscription_vehicles` joins in `adminService.js:2556` & `047`. Check legacy `subscriptions` columns directly before mapping. |
| **3. Service & Package** | `bookings.service_id` / `package_id` | `subscriptions.service_category_id` (`daily_car_cleaning` check seen at `adminService.js:2557`) & package/price columns *(exact cols unverified)* | Must compare exact service/package scope per customer to spot multi-service vs duplicate DCC rows. |
| **4. Validity Period** | `bookings.start_date`, `bookings.end_date` | `subscriptions.start_date` / `end_date` / `created_at` *(exact cols unverified)* | Compare active date windows for overlap vs prior expired cycles. |
| **5. DCC Cycle** | Anniversary dates (`bookings.start_date..end_date`) & `route_stops` (`44/44` linked to `booking_id`) | `staff_assignments` / `staff_route_sequences` (referenced at `adminService.js:2561-2565`) | Verify whether any `subscriptions` row drives a live `staff_assignments` or `dcc_daily_jobs` outside `route_stops.booking_id`. |
| **6. Historical Consumption** | `booking_consumables.consumed_qty`, `dcc_daily_jobs` (`253` completed, `17` car_not_available) | `service_logs` *(existence & row count in prod NOT YET RETRIEVED in summary)* | **Missing Metric:** Read-only row counts/aggregates of `service_logs` and `staff_assignments` needed before archival (`OBS-Q1-LEG`). |
| **7. Completed Work** | `dcc_daily_jobs` & `service_jobs` (`booking_id`) | `service_logs.subscription_id` | Verify zero un-migrated completed proof records remain tied solely to `subscription_id`. |
| **8. Future Scheduled Work** | `route_stops.booking_id` (`44/44`) + pending `service_jobs` (`8` rows) | Active `staff_assignments` | `44/44` route stops already reference `booking_id`; verify `0` `subscriptions` lack a matching active `booking_id`. |
| **9. Remaining Entitlement** | `booking_consumables.total_qty - reserved - consumed` & `bookings.remaining_count` | `subscriptions` remaining count/amount fields | Verify financial `total_amount` / `due_amount` on `bookings` covers any active obligation from `19` `subscriptions` cleanly (`0` lost credits, `0` double-billed renewals). |

**Safe Disposition Sequence (`Phase 1C`/`Phase 2` — NOT Ph1A/1B):** Run read-only correlation query under `OBS-Q1-LEG` -> categorize each of the `19` rows (`100%_covered_by_booking` vs `orphan_delta`) -> backfill any missing historical logs into canonical `bookings`/`audit_logs` -> remove dead `subscriptions` joins in `adminService.js`/`dccDailyJobsRepo.js`/`routesRepo.js`/`047` -> archive legacy tables (`legacy_*`).

---

## 10. Migration Drift Dependencies (Strictly Segregated to `Phase 1C`)

*No SQL migrations or DDL may be added or executed in Phase 1A or Phase 1B. Remember [package.json:10](file:///d:/cwp%20customer%20data%20app/package.json#L10), [Dockerfile:14](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14), and [Procfile:1](file:///d:/cwp%20customer%20data%20app/Procfile#L1) run `node migrations/migrate.js && node server.js` on boot.*

1. **Missing Migrations (`002`–`032`) Inventory (Deleted in Commit `2efa811`):**
   - `001_initial_cwp_customer_db_schema.sql` (replaced by `001_brd_schema.sql`)
   - `002_add_hindi_name_and_address.sql`
   - `003_add_leads_support.sql`
   - `004_allow_optional_lead_phone.sql`
   - `005_add_service_jobs_journey.sql`
   - `006_add_car_make_and_car_color.sql`
   - `007_expand_services_other_jobs_and_reassignment.sql` (`007_...` prefix verified from git stat)
   - `008_sync_database_sequences.sql`
   - `009_add_car_not_present_and_booking_cancellation.sql` (`009_...` prefix)
   - `010_add_staff_extended_fields.sql`
   - `011_add_staff_tracking_and_punch_coordinates.sql`
   - `012_add_homepage_config_and_careers.sql`
   - `013_enhance_subscriptions_and_booking_lifecycle.sql`
   - `014_enhance_multi_locations_system.sql`
   - `015_add_scheduled_time_and_sequence_to_service_jobs.sql` *(added `service_jobs.scheduled_time` used by `serviceJobsRepo.js:220`!)*
   - `016_add_admin_action_and_reason_to_service_logs.sql`
   - `017_create_packages_and_entitlements.sql`
   - `018_enhance_service_jobs_lifecycle_and_packages.sql`
   - `019_add_device_id_to_auth_sessions.sql`
   - `020_create_routes_and_route_stops.sql`
   - `021_create_staff_service_capabilities.sql`
   - `022_create_staff_designation_and_hierarchy.sql`
   - `023_add_tracking_reliability_and_intelligence.sql`
   - `024_admin_security_hardening.sql`
   - `025_create_see_engine_schema.sql`
   - `026_see_03_remediation_guards.sql`
   - `027_p0_completion_integrity_and_idempotency.sql`
   - `028_create_hybrid_package_engine.sql`
   - `029_hybrid_purchase_idempotency_links.sql`
   - `030_hybrid_durable_recovery.sql`
   - `031_hybrid_renewal_lifecycle.sql`
   - `032_restore_dcc_core_indexes.sql`
2. **Exact `001` & `033` + Checksum Drift (`AUTH-PROD-READ` Facts):**
   - `001`: Production applied `001_initial_cwp_customer_db_schema.sql` (`32887c02ef07...`), while Git holds `001_brd_schema.sql` (`80f676edd3c3...`). Because production already had version `'001'`, `migrate.js` skipped `001_brd_schema.sql` and applied `033_upgrade_legacy_to_brd_v1.sql`.
   - `033`: Production checksum (`5098e6593840...`) differs from repo `033_upgrade_legacy_to_brd_v1.sql` (`f3743b554a33...`).
   - `036, 037, 048`: CRLF-vs-LF line-ending checksum differences only; `034, 035, 038–047` match byte-for-byte.
   - `migrate.js:123-127` skips **any** version present in `meta.schema_migrations` without comparing `checksum`, lacks `pg_advisory_lock` concurrency protection, and relies on `lib/startupSafety.js:91` which labels `cwp_customer_db` as `DEVELOPMENT`.
3. **Phase 1C Fresh-DB vs Prod-Upgrade Strategy (Deferred to `AUTH-PH1C`):**
   - Guard/clean `047` references to `subscriptions`/`subscription_vehicles` (or check `to_regclass`) + add missing `service_jobs.scheduled_time` & `001` constraints idempotently in additive migration `049+` so fresh CI/staging DBs replay `001..049` cleanly without crashing.
   - Update `migrate.js` with `pg_advisory_lock`, `AUTO_MIGRATE=false` prod guard, normalized LF checksum verification with explicit historical baseline reconciliation table/allowlist for `001`, `033`, `036`, `037`, `048`, and conditional `ALTER TABLE staff_auth DROP COLUMN IF EXISTS display_pin` (validated safe by `4/4` `scrypt` `pin_hash` coverage in prod).
   - Mandatory Neon PITR snapshot/branch backup & staging dry-run replay **before** any production `Phase 1C` DDL runs.

---

## 11. Cross-Phase Dependency Graph

```mermaid
flowchart TD
    P0["Phase 0 Closed<br/>(AUTH-P0-SIGN · HEAD 30672866)"] -->|"Auth: AUTH-PH1A +<br/>Owner Input: OPS-P1A-CORS"| P1A["Phase 1A: Security Containment<br/>(S-01..S-05, S-08, S-10..S-12, S-14,<br/>S-07 BU, S-09 Code, Dual Staff Cookie)"]
    P0 -->|"Verified Read-Only Fact Base"| APR["AUTH-PROD-READ Complete<br/>(48 migrations, ₹300 drift, 4/4 pin_hash)"]
    P1A -->|"Verified Ph1A Protections<br/>(or Co-Authorized) + Auth: AUTH-PH1B"| P1B["Phase 1B: Ledger & TX Integrity<br/>(FIN-D1-01, S-06, R-06, OBS-01..04, DCC Cron)"]
    APR -->|"Schema Diff + OPS-P1C-PIN<br/>+ Separate DDL Auth: AUTH-PH1C"| P1C["Phase 1C: Runner, 049 Parity,<br/>DROP display_pin & Optional Drift Repair"]
    P1A -.->|"Ph1A Staff Cookie<br/>& CSRF Endpoints"| P1D["Phase 1D: Urgent UI & Public Copy Hotfixes<br/>(staff-portal.js Cookie Switch, saveAddon, Mark Leave)"]
    P1A & P1B & P1C & P1D -->|"Separate Auth + D-17 RBAC"| P2["Phase 2: Platform, BU/City/Zone, S-13 DB Throttle,<br/>19 Subscriptions Audit & Legacy Cleanup"]
    P2 --> P3["Phase 3: Versioning, Pricing & Solar Engine"]
    P3 --> P4567["Phases 4–7: Work Orders, DCC/Solar, GST Invoices, Payroll"]
    P4567 --> P89["Phases 8–9: React Admin & Staff PWA (Drop Bearer in Ph9)"]
```

---

## 12. Test Strategy

All automated tests run strictly against an **isolated PostgreSQL test database / ephemeral Neon branch (`NODE_ENV=test`, `AUTO_MIGRATE` isolated)** — **never production**:

1. **Existing Baseline Regression Gate ([package.json:14](file:///d:/cwp%20customer%20data%20app/package.json#L14)):**
   - Run all 18 existing `npm test` scripts (`test_phase1_closure.js`, `test_connection_resolver.js`, `test_hardening_qa.js`, ..., `tests/e2e_brd/run_e2e.js --self-test --tier=all --browser=http`) to ensure zero regressions on healthy flows.
2. **Phase 1A Automated Negative Security Matrix (`tests/test_phase1a_security_containment.js` — Planned):**
   - `T-SEC-S01`: Unknown admin username + `ADMIN_PASSWORD` -> `401`, `0` new rows in `admin_users`; deactivated admin -> `403`.
   - `T-SEC-S02`: Unassigned / non-`can_dcc` staff posting `syncCompletions` (`vehicleId` & `jobId`) or `recordDailyCleanWithPhoto` (no existing record/stop) -> `403` / rejected.
   - `T-SEC-S03`: Cookie-auth Admin & cookie-auth Staff calling `recordPayment`, `saveBusinessUnit`, `reversePaymentAllocation`, `adminUpdateAttendanceStatus`, `createServiceJob`, `acknowledgeTrackingAlert`, `/api/admin-push/announce`, `submitStaffCheckIn` **without `X-CSRF-Token`** -> `403`.
   - `T-SEC-S04`: Staff token requesting `GET /api/customers` -> `403`.
   - `T-SEC-S07`: Non-superadmin `saveBusinessUnit` -> `403`; BU-A admin calling `saveReceivingAccount` or `reversePaymentAllocation` on BU-B -> `403`.
   - `T-SEC-S08`: Anonymous `GET /uploads/<name>` -> `401`; non-owner staff -> `403`; PNG/JPEG upload with HTML magic bytes -> `400` pre-write; `saveStaffMember` stores KYC URLs inside DB `staff.documents`.
   - `T-SEC-S09`: `revealStaffPin` -> `410`/`404`; `STF01` + `'123456'` -> `401`; `staff_auth.display_pin` remains unchanged/NULL on `setPin`; `status='Inactive'` (`is_active=true`) rejected (`403`).
   - `T-SEC-S10/11/12`: Cross-staff `respondToLocationPing` -> `403`; anonymous `getMapsConfig` & `/api/indic/transliterate` -> `401`; `/api/admin-realtime-stream?token=...` -> `401`.
   - `T-SEC-S14`: `NODE_ENV=production` with `ALLOWED_ORIGINS=''` or `*` fails closed; `Origin: https://evilrailway.app` & `https://localhost.evil.com` get zero credentialed CORS headers.
   - `T-STF-DUAL`: `verifyStaffPin` issues `cwp_stf_sess` + `cwp_stf_csrf` AND accepts both Cookie+CSRF requests AND transitional Bearer requests cleanly.
3. **Phase 1B Financial, Atomic-TX & Cron Matrix (`tests/test_phase1b_financial_integrity.js` — Planned):**
   - `T-FIN-300-CREATE`: `createBooking` with client `unitPrice: 0, paymentStatus: 'paid'` -> server enforces catalog price, `paid_amount = 0`, `due_amount = total_amount`, `payment_status = 'unpaid'`, non-null `business_unit_id`.
   - `T-FIN-300-WAIVE`: `cancelAndSettleCentralBooking` in `'waive'` sets `total_amount = paid_amount` and `due_amount = 0.00` (invariant `total_amount = paid_amount + due_amount` holds). In `'prorata_paid'`, rejects `payment_status = 'paid'` without verified `payment_allocations`.
   - `T-FIN-UPDATE`: `updateBooking` ignores/rejects client `paymentStatus: 'paid'` and recalculates `due_amount` when `totalAmount` changes.
   - `T-INV-TXN`: Fault-inject SQL failure inside `consumeReservedCredit` during `bookingService.completeJob`, `completeSpecialJob`, and `offlineSyncService.processCompletionBatch` -> full rollback; job stays non-completed; `audit_logs` failure inside `paymentService` rolls back payment transaction.
   - `T-OBS-CRON`: DB outage during `getPackages` returns `500` (not `200`); `cancelSpecialJob` records valid `entityType`/`entityId` with real `adminSess.username`; missed sweep executes cleanly against `repos.dccDailyJobs.sweepMissedForDate`.

---

## 13. Measurable Acceptance Criteria

### Phase 1A Done Criteria
1. **100%** of `T-SEC-S01` through `T-SEC-S14` negative tests pass (`400`/`401`/`403` fail-closed responses).
2. `0` occurrences of plaintext PIN display, `STF01`/`STF02` hardcoded strings, or `display_pin` write queries remain in active runtime paths.
3. **100%** of state-changing Admin routes (`POST /api`, `/api/admin/*`, `/api/admin-push/*`, `/api/indic/*`) and cookie-authenticated Staff mutations enforce CSRF.
4. Staff dual-mode session test (`T-STF-DUAL`) confirms both `cwp_stf_sess` cookie sessions and legacy Bearer headers pass cleanly without disrupting existing staff devices.
5. Production `NODE_ENV=production` startup/CORS self-check rejects missing or wildcard `ALLOWED_ORIGINS`.

### Phase 1B Done Criteria
1. **100%** compliance with `total_amount = paid_amount + due_amount` (except explicitly guarded `legacy_unverified` with `confirmedPaid === 0`) across `createBooking`, `updateBooking`, `cancelAndSettleCentralBooking`, and `paymentService`.
2. `0` bookings created with client-altered pricing (`S-06`) or `business_unit_id IS NULL`.
3. `0` `runOptionalInTx` (`SAVEPOINT`) or `.catch(() => null)` handlers remain around entitlement updates (`booking_consumables`, `bookings.remaining_count`) or financial audit writes.
4. `completeSpecialJob` and `offlineSyncService` run inside atomic transactions and fail atomically under fault injection (`T-INV-TXN`).
5. `scheduleDCCMissed` invokes canonical `dccDailyJobs` sweep cleanly with test verification.

---

## 14. Rollback and Recovery Strategy

1. **Security-Safe Forward-Fix Rule (Mandatory):** Standard `git revert` / release rollbacks **must not restore** any closed vulnerability (`S-01`–`S-14`) or financial bypass (`FIN-D1-01`, `S-06`, `R-06`). Any defect discovered in Phase 1A or Phase 1B must be remediated by a **forward fix** or non-weakening config update (e.g., adding an exact HTTPS origin to `ALLOWED_ORIGINS`).
2. **Additive Compatibility Continuity:** Dual-mode Staff authentication (`cwp_stf_sess` cookie + transitional Bearer) ensures any browser UI caching glitch during Phase 1A causes zero field lockouts and can be tuned compatibly without removing auth/CSRF controls.
3. **Zero Unintended Schema Mutation:** Because Phase 1A & 1B contain zero `.sql` migration files, `node migrations/migrate.js && node server.js` on Railway boot applies `0` DDL changes.
4. **Emergency Rollback Exception Only:** Reverting a Phase 1A/1B release tag is strictly forbidden unless (a) an edge compensating control (e.g., WAF rule/endpoint disablement) is verified active **AND** (b) explicit written owner approval is logged.
5. **Pre-Release Production Snapshot:** Even for code-only deploys, capture a Neon branch checkpoint before deploying Phase 1B to production so application state can be verified cleanly if ever needed.

---

## 15. Resource and Effort Estimates *(Engineering Estimates Only — Not Commitments)*

| Work Package | Scope Summary | Estimated Engineering Effort | Verification / Staging Effort |
|---|---|---|---|
| **Phase 1A** | Auth/PIN purge, centralized CSRF gate, Staff dual cookies, CORS fail-closed, IDORs, `/uploads` + KYC Postgres, negative security suite | `3.5–5.0` dev days | `1.5–2.0` QA/security days |
| **Phase 1B** | Catalog price lookup, `createBooking`/`updateBooking`/`cancelAndSettle` ledger & `due_amount` fixes, TX/audit hardening, `scheduleDCCMissed`, integrity tests | `3.0–4.5` dev days | `1.5–2.0` QA/reconciliation days |
| **Safe Staging / Co-Validation** | Existing `npm test` (18 scripts) + UI smoke check (`v2-bookings`, `v2-staff`, `staff-portal`) for strict validation error handling | Included above | `1.0` day |

---

## 16. Unresolved Owner Decisions

| ID | Decision / Input Needed | Blocks | Notes |
|---|---|---|---|
| **`OPS-P1A-CORS`** | Exact approved production `ALLOWED_ORIGINS` list (`https://...`, zero wildcards) | **Production rollout of Phase 1A** | Cannot guess Railway/custom origins safely; missing list blocks prod CORS fail-closed boot. |
| **`AUTH-PH1A`** | Explicit owner authorization to begin Phase 1A implementation | **Phase 1A code/testing** | Separate from Phase 0 sign-off (`AUTH-P0-SIGN`). |
| **`AUTH-PH1B`** | Explicit owner authorization to begin Phase 1B implementation (after Ph1A or co-authorized) | **Phase 1B code/testing** | Separate from `AUTH-PH1A`. |
| **`OPS-P1A-UPLOAD`** *(Rec)* | Confirm Cloudinary configuration in prod vs persistent Railway volume for private `/uploads/` media | Long-term KYC/photo durability | Note container-local `uploads/` resets on redeploy if unmounted without Cloudinary. |
| **`OPS-P1B-HIST`** *(Future Ph1C/2)* | Approve historical data fix for the 2 drifted bookings (`0f1fa1c3-...` `₹1900` stale due; `1b38c473-...` `₹1600` missing due) & `49` `NULL` `business_unit_id` -> `VNS-HQ` | Live DB historical cleanup | Must remain separate authorized DML (`Ph1C`/`2`), never silent inside `Ph1B`. |
| **`OPS-P1C-PIN` & `AUTH-PH1C`** | Confirm `049` parity, checksum allowlist, and `DROP COLUMN display_pin` timing | **Phase 1C DDL** | `AUTH-PROD-READ` confirmed `4/4` active `pin_hash` rows exist; awaits separate `Ph1C` DDL auth. |
| **`OBS-Q1-LEG`** *(Future Ph2)* | Disposition of the `19` active `subscriptions` rows once `service_logs`/`staff_assignments` read check completes | Legacy table archival (`Ph2`) | Zero deletion/mutation authorized now. |

---

## 17. Risk Register

| Risk ID | Risk | Severity | Likelihood | Mitigation |
|---|---|---|---|---|
| `RSK-1A-SEC-01` | Incomplete endpoint coverage in `10,827`-line `server.js` dispatcher leaves another CSRF/auth gap | High | Medium | Replace scattered handler checks with ONE centralized pre-dispatch auth + CSRF table (`§7`) + full `T-SEC-*` suite. |
| `RSK-1A-STF-01` | Cached `staff-portal.js` fails CSRF/auth behind Railway TLS proxy if `isHttpsRequest` misreads headers | High | Medium | Keep transitional Bearer compatibility active (`T-STF-DUAL`); verify `x-forwarded-proto` cookie flags (`Secure`, `SameSite=Lax`) on Railway staging before prod. |
| `RSK-1A-ACT-01` | Prod staff row with `status='Inactive'` + `is_active=true` retains portal access (`1/4` prod row) | Medium | High | Enforce strict `is_active === true && status === 'Active'` check in `authService.loginStaff` & assignment guards (`bookingService`, `offlineSyncService`). |
| `RSK-1B-UI-01` | Admin V2 (`v2-bookings.js`, `v2-payments.js`) displays raw errors or breaks when `createBooking`/`updateBooking` rejects client `unitPrice`/`paymentStatus` | High | High | Inspect/co-align Admin V2 payload construction & user error toast feedback during staging/Phase 1D without relaxing backend server authority. |
| `RSK-1B-CRON-01` | Re-enabling `scheduleDCCMissed` accidentally alters historical `auto_generated` rows (`468` in prod) | High | Medium | Constrain automated `scheduleDCCMissed` strictly to **current IST business date (`todayIst`)** after 23:55 IST; verify with dry-run & staging unit tests first. |
| `RSK-1B-SS-01` | [lib/startupSafety.js:91](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L91) classifies `cwp_customer_db` as `DEVELOPMENT`, while live prod runs `neondb` | High | High | Align `startupSafety.js` database/environment checks strictly under `Phase 1C` before any future migrations run. |

---

## 18. Recommended Execution Sequence

1. **Immediate Owner Inputs:** Issue separate authorization **`AUTH-PH1A`** + supply exact **`ALLOWED_ORIGINS`** (`OPS-P1A-CORS`) + confirm Cloudinary/volume config (`OPS-P1A-UPLOAD`).
2. **Execute & Verify Phase 1A:** Implement security containment (`§4`, `§6`, `§7`), verify 100% pass of `T-SEC-S01..S14`, `T-STF-DUAL`, and existing `npm test` on isolated DB + staging.
3. **Authorize & Execute Phase 1B:** Obtain **`AUTH-PH1B`**, implement ledger/price/transaction/cron fixes (`§5`, `§6`, `§8`), verify `T-FIN-*`, `T-INV-TXN`, and `T-OBS-CRON` on isolated DB + staging.
4. **Controlled Staging Co-Test & Production Rollout:** Validate Admin V2 + legacy Staff PWA flows on staging -> snapshot Neon prod branch -> deploy Phase 1A+1B **code-only** build (`0` SQL DDL).
5. **Follow-On Separately Authorized Tracks:** **`Phase 1C`** (`049` parity, `migrate.js` advisory lock & checksum guard, `display_pin` drop, + separate authorized `₹300` & `VNS-HQ` data backfill) -> **`Phase 1D`** (Staff client cookie switch, urgent UI/copy hotfixes) -> **`Phase 2+`**.

---

## 19. Final Readiness Verdict

| Area | Verdict | Basis / Condition |
|---|---|---|
| **Phase 1A planning readiness** | **PASS** | All endpoints, file lines, dual-mode Staff auth path, KYC Postgres pipeline, and negative security tests are fully specified. |
| **Phase 1B planning readiness** | **PASS** | Both live `₹300` drift root causes (`createBooking` & `cancelAndSettleCentralBooking`), all `SAVEPOINT`/`.catch` traps, `scheduleDCCMissed`, and reconciliation plans are fully specified. |
| **Phase 1A implementation readiness** | **BLOCKED** | Technically ready to code, **blocked pending separate owner authorization (`AUTH-PH1A`)** *(and `OPS-P1A-CORS` prior to prod/prod-mode config validation)*. |
| **Phase 1B implementation readiness** | **BLOCKED** | Technically ready to code, **blocked pending verified Phase 1A protections *(or explicit co-authorization)* AND separate owner authorization (`AUTH-PH1B`)**. |
| **Phase 1C dependency readiness** | **PARTIAL** | `AUTH-PROD-READ` established `001`–`048` checksum drift (`001`, `033`, CRLF `036/037/048`) and `4/4` valid `pin_hash` coverage; still **gated on `OPS-P1C-PIN` SOP, historical `service_logs`/`19` `subscriptions` correlation check (`OBS-Q1-LEG`), and separate `AUTH-PH1C` DDL authorization**. |
| **Production rollout readiness** | **BLOCKED** | **Blocked** pending (1) passing Phase 1A + 1B staging gates, (2) owner-supplied `ALLOWED_ORIGINS` (`OPS-P1A-CORS`), and (3) explicit production release authorization. |

---

This task is limited to technical audit and execution planning. It grants no implementation, database, migration, production configuration, or deployment authority. Phase 1A, Phase 1B, Phase 1C and Phase 1D each require their own explicit owner authorization.
