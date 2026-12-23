# `CWP_PHASE_1A_1B_BLUEPRINT_VALIDATION_AND_GAP_CLOSURE.md`

> **Mode:** Second-Pass Strictly READ-ONLY Evidence Validation & Gap Closure Audit. **Zero production queries executed, zero code/SQL/documentation files written or modified, zero deployments run.**

---

## 1. Executive Validation Verdict

Second-pass verification of `CWP_PHASE_1A_1B_FINAL_READINESS_BLUEPRINT.md` against direct source code, migration SQL, startup infrastructure, and conversation execution logs (`transcript.jsonl`) confirms that the Phase 1A + Phase 1B execution blueprint is **technically sound and implementable without DDL**, **subject to five mandatory technical corrections and gap closures uncovered during this validation pass**:

1. **Dispatcher Correction (`server.js:4114, 4239-4301`):** A full AST/regex reconciliation of all `174` unique `POST /api` action strings (`178` handler checks) proved that `createServiceJob` (`server.js:4114, 9051`) and `cancelBooking` (`4111`) **ARE** inside `adminProtectedActions` (so CSRF runs at `4251`), correcting the prior blueprint's claim on `createServiceJob`, while exposing **3 additional uncovered gaps**: `/api/admin-push/*` POST endpoints (`server.js:2578-2627`, missing CSRF & size cap), `cancelSpecialJob` (`10325`, outside `adminProtectedActions` unlike `cancelBooking`), and `GET /api/admin/job-applications` (`2932`, skips auth when `NODE_ENV === 'test'`).
2. **Migration Runner Reality (`lib/startupSafety.js:202-214`, `Procfile:1`, `Dockerfile:14`, `package.json:10`):** Setting `AUTO_MIGRATE=false` does **NOT** stop CLI execution (`node migrations/migrate.js && node server.js`), because `evaluateMigrationPolicy({ source: 'cli_migrate' })` returns `allowed: true` (`PRODUCTION_CLI`) even in production. Code-only Phase 1A/1B deploys stay DDL-free **solely** because `migrate.js:123-127` skips already-recorded versions (`001`–`048`) AND Phase 1A/1B introduces **zero `.sql` files** — which must be enforced via a CI/pre-deploy `migrations/*.sql` diff gate.
3. **Second Dead Cron Confirmed (`server.js:10752` vs `db/repositories/serviceJobsRepo.js:544`):** Both background jobs are broken: `scheduleDCCMissed` (`10738`) calls undefined `dccService.markMissedJobs`, AND `autoVerifyServiceJobs` (`10752`) calls undefined `repos.serviceJobs.autoVerifyCompleted` (actual export is `autoVerifyExpiredJobs`).
4. **Idempotency Schema Boundary (`001_brd_schema.sql:380, 395-432`):** `dcc_daily_jobs` already has `client_mutation_id UUID NULL UNIQUE` (`0` DDL needed), whereas **`service_jobs` and `booking_consumables` lack `client_mutation_id` / consumption-event tables**. Without DDL in Phase 1B, duplicate offline retries on `service_jobs` must be contained via `SELECT ... FOR UPDATE` + `status = 'in_progress' RETURNING *` state-transition gating before calling `consumeReservedCredit`.
5. **KYC Storage Confirmed Zero-DDL (`001_brd_schema.sql:153`, `033:206`, `staffRepo.js:25, 185, 240`, `adminService.js:2194, 2216`):** `public.staff.documents JSONB NOT NULL DEFAULT '{}'::jsonb` already exists in production and in repo repositories; `server.js:5213-5228` simply omits it. However, binary privacy on Cloudinary vs Railway disk requires explicit `OPS-P1A-UPLOAD` hardening.

---

## 2. Repository Identity and Baseline

| Verification Item | Observed State (Verified via CLI in This Pass) | Match |
|---|---|---|
| Local Workspace | `d:\cwp customer data app` | Verified |
| `git remote -v` (`origin`) | `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` | Verified |
| Branch (`git branch --show-current`) | `main` | Verified |
| HEAD Commit (`git rev-parse HEAD`) | `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` | Verified |
| Tracked Working Tree (`git status --short`) | `0` modified, `0` staged, `0` deleted tracked files; only existing untracked Phase 0 Markdown files present | Clean |

---

## 3. Evidence Provenance and Corrections

Audit of `transcript.jsonl` (`steps 894–909`, executed `2026-12-16T00:35:43`–`00:37:21` IST under the owner's Turn-14 **`AUTH-PROD-READ`** authorization) establishes exact provenance for every production claim:

- **Turn-14 Compliance Verification:** All DB queries in `steps 894–909` executed inside explicit `BEGIN READ ONLY` transactions via Neon CLI read-only connection strings. **Zero customer PII** (names, phones, emails, addresses, customer UUIDs), **zero staff PIN values**, **zero bank identifiers**, and **zero session secrets/tokens** were retrieved or printed.
- **Provenance Nuance Identified:** Turn 14 authorized full `AUTH-PROD-READ` inspection, producing both aggregate counts and deeper root-cause schema/UUID findings (`steps 894–909`). Turn 16's prompt summary only restated aggregate counts (`49` bookings, `₹67,800` vs `₹68,100`, `19` subscriptions, `4` `display_pin`), so the prior blueprint merged both sources under the label `AUTH-PROD-READ`. Below, all production claims are strictly separated by exact source.

---

## 4. Production Claims Classified (`VERIFIED` / `UNVERIFIED` / `OUT OF SCOPE`)

| Production Claim | Provenance / Exact Source | Classification |
|---|---|---|
| `49` bookings; total `₹67,800`, paid `₹0`, due `₹68,100`, all `unpaid`, `49/49` `business_unit_id = NULL`; `payments = 0`, `payment_allocations = 0`, SEE tables = `0`; `19` active subscriptions, `0` `subscription_vehicles`; `4/4` non-null `display_pin`; `1` BU, `1` city, `0` zones, `3` receiving accounts; `468` auto-gen / `253` completed / `17` car-not-available DCC jobs; `001`–`048` applied | Turn 14 Owner Prompt Summary + `AUTH-PROD-READ` `step 894` / `step 904` | **VERIFIED** *(Authorized Read-Only Prod Observation)* |
| Two drifted booking rows (`0f1fa1c3-5ce5-42bc-be42-ca6397527580` `cancelled`/`unpaid`, `total=0.00`, `due=1900.00`, `audit_logs` `CANCEL_AND_SETTLE` `waive` `settledAmount=0`; and `1b38c473-e517-4db9-a7a0-460a1f315234` `active`/`unpaid`, `total=1600.00`, `due=0.00`) | `AUTH-PROD-READ` `step 902` & `step 904` (`BEGIN READ ONLY`, non-PII) | **VERIFIED** *(Authorized Read-Only Prod Observation from Turn 14 Session; zero PII retrieved; record UUIDs are internal diagnostic IDs — historical mutation **OUT OF SCOPE** for Ph1A/1B)* |
| `booking_consumables = 88` (`45` active `dcc_recurring`, `31` active `cadence_scheduled`, `8` active `credit_pack`, `1` exhausted `credit_pack`, `2` cancelled `dcc_recurring`, `1` cancelled `cadence_scheduled`) | `AUTH-PROD-READ` `step 904` (`BOOKING_CONSUMABLES_SUMMARY`) | **VERIFIED** *(Authorized Read-Only Prod Observation)* |
| `19/19` `subscriptions` have customers with active `bookings`; `44/44` active `route_stops` link `booking_id` (`with_sub_id = 0`); `staff_assignments = 19`, `staff_route_sequences = 6`, `service_logs = 0`, `hybrid_packages = 2`, `audit_logs = 130` | `AUTH-PROD-READ` `step 904` & `step 909` | **VERIFIED** *(Authorized Read-Only Prod Observation)* |
| `staff_auth`: `4/4` `scrypt` `pin_hash` (`0` SHA-256, `0` NULL); `staff`: `3` `Active`/`is_active=true`, `1` `Inactive`/`is_active=true`; `0/4` `with_docs_jsonb` / `with_aadhar_col`; `auth_sessions`: `3` active staff, `5` active admin; `public.staff` columns include both `documents jsonb` & legacy KYC URL/number columns | `AUTH-PROD-READ` `step 899/901` & `step 904` | **VERIFIED** *(Authorized Read-Only Prod Observation)* |
| `001`/`033` content checksum mismatch; `036`/`037`/`048` CRLF-vs-LF mismatch (`034, 035, 038–047` exact match); `0` RLS policies; `16` triggers; `allowed_ips=[]`, `protected=false`, `block_public_connections=false` | `AUTH-PROD-READ` `step 894/896` & `step 908` | **VERIFIED** *(Repo SHA check + Authorized Prod Read)* |
| Contents of Railway container `local_data.json` or live Cloudinary credentials (`CLOUDINARY_*` env vars on Railway) | Never inspected on Railway container | **UNVERIFIED** |
| Exact internal column definitions of `subscriptions` beyond `status`, `service_category_id`, `rotation_type`, `start_date`, `end_date` & `staff.is_active` column runtime values vs repo `staffRepo.js` | `step 899` output truncated in `subscriptions`; no raw rows inspected | **UNVERIFIED** *(Requires `OBS-Q1-LEG` read check in `Ph2`)* |
| Fixing the 2 live `₹300` booking rows, backfilling `49` `business_unit_id = NULL`, dropping `display_pin`, migrating `19` `subscriptions`, changing Neon network/branch settings | Excluded from Phase 1A/1B | **OUT OF SCOPE** *(Requires `Ph1C`/`Ph2` DDL/DML authorization)* |

---

## 5. Corrected Phase 1A Security Matrix *(Key Corrections Highlighted)*

| Finding ID | Endpoint / Component | File & Exact Lines | Issue & Correction Needed | Severity / Conf. | Required Ph1A Action | Target & Dep. |
|---|---|---|---|---|---|---|
| **`S-01`** | `loginAdmin` & fallback | `authService.js:155-185`, `server.js:3420-3441`, `paymentsRepo.js:165-167` | Auto-provisions any unknown username as `'superadmin'` if `ADMIN_PASSWORD` matches; Neon error falls back to `adminId: null` superadmin bypassing BU checks. | **CRITICAL** / Verified | Disable auto-create & Neon-configured fallback; reject unknown/inactive admins (`401`/`403`). | `Ph1A` (`AUTH-PH1A`) |
| **`S-09`** | `revealStaffPin`, `setPin`, `verifyStaffPin` | `server.js:4845-4905, 3549-3666`, `staffAuthRepo.js:18-48` | Returns plaintext `display_pin` & hardcoded `'123456'`/`'654321'`; `setPin` persists `display_pin`; `1/4` prod staff has `status='Inactive'`/`is_active=true`. | **CRITICAL** / Verified | Delete `revealStaffPin` (`410`) & fallbacks; omit `display_pin` writes; fail closed on Neon error; check `status === 'Active'`. *(No `DROP COLUMN` in 1A.)* | `Ph1A` *(DDL `Ph1C`)* |
| **`UX-SEC-01`** | Staff Token & SSE | `staff-portal.js:30, 62, 198, 2189`, `server.js:955-1000, 2631-2652, 3571-3695` | Browser storage (`localStorage`/`sessionStorage`) + SSE `?token=` query leak (`3` active prod staff sessions). | **HIGH** / Verified | **Ph1A:** Add `cwp_stf_sess` (`HttpOnly`) + `cwp_stf_csrf` + cookie CSRF check **while preserving transitional Bearer**. | `Ph1A -> Ph1D -> Ph9` |
| **`S-02`** | `syncCompletions`, `recordDailyCleanWithPhoto` | `offlineSyncService.js:14-124`, `server.js:6109-6275` | `jobId` lacks capability check; `vehicleId` skips ownership & `can_dcc`; `6237` skips auth when `!existingDaily && !activeStop`. | **CRITICAL** / Verified | Enforce `status='Active'`, `staffCapabilityService`, BU, and route/cover/job ownership unconditionally. | `Ph1A` |
| **`S-10` / `S-04` / `S-11` / `S-12`** | `respondToLocationPing`, `GET /api/customers`, `getMapsConfig`, `/api/indic/*`, SSE | `server.js:6869-6910, 2709-2731, 6954-6960, 2942-3010, 2514-2520, 2929-2939` | Cross-staff `pingId` IDOR (`6889`); staff `/api/customers` PII dump (`2711`); unauth Maps key (`6954`) & `/api/indic/*` (`2942`); Admin SSE `?token=` (`2520`); `GET /api/admin/job-applications` `NODE_ENV==='test'` auth skip (`2932`). | **CRITICAL–MEDIUM** / Verified | Check `ping.staff_id === staffSess.staffId`; restrict `/api/customers` to `adminSess`; auth Maps & `/api/indic/*` (`64KB`); drop Admin SSE `?token=`; remove test-env auth bypass (`2932`). | `Ph1A` |
| **`S-03`** *(Corrected Scope)* | Pre-dispatch & REST CSRF | `server.js:2578-2627, 3491, 3925-4032, 4239-4263, 6829, 6963, 8800-9048, 10325` | `adminProtectedActions` (`4239-4301`) protects `createServiceJob` (`4114`) & `cancelBooking` (`4111`), **BUT skips**: `10` finance routes (`8800-9048`), `6` attendance admin actions (`3925-4032`), `pingStaffLocation` (`6829`), `acknowledgeTrackingAlert` (`6963`), `cancelSpecialJob` (`10325`), `logoutAdmin` (`3491`), and **`/api/admin-push/*` POSTs (`2578-2627`)**. | **HIGH** / Verified | Centralize auth + CSRF validation in ONE pre-router guard before dispatch (`POST /api`, `/api/admin/*`, `/api/admin-push/*`, `/api/indic/*`). | `Ph1A` |
| **`S-07` / `S-08` / `S-14`** | Finance BU guards; `/uploads/*` & KYC; CORS | `server.js:8825-9009, 2494-2510, 269-320, 5082-5228, 2135-2157`; `paymentsRepo.js:156-178` | `saveBusinessUnit` lacks `'superadmin'`; `saveReceivingAccount` & `reversePaymentAllocation` lack BU check; public `/uploads/*`; unvalidated MIME/size; `5213` omits `documents` JSONB; substring CORS bypasses (`railway.app`, `localhost`, `*`). | **CRITICAL–HIGH** / Verified | Superadmin + BU checks; auth `/uploads/*` proxy; magic-byte + size validation; populate `staff.documents` (`0` DDL); fail-closed exact `ALLOWED_ORIGINS`. | `Ph1A` + **`OPS-P1A-CORS`** |

---

## 6. Corrected Phase 1B Financial Matrix

| ID | Workflow | Exact File & Lines | Evidence & Exact Root Cause | Severity / Conf. | Phase 1B Code Fix *(Zero DDL)* | Phase 1C / Data Dep. |
|---|---|---|---|---|---|---|
| **`FIN-D1-01-A`** | Booking creation (`+₹1,600` drift path) | `db/repositories/bookingsRepo.js:370-395`; `server.js:8546-8738` | `createBooking` INSERT omits `due_amount`, `paid_amount`, `business_unit_id` (defaulting `due_amount=0`). `server.js` hardcodes `800`/`500` (`8663`), trusts client `unitPrice` (`8677`) & `paymentStatus` (`8703`). | **CRITICAL** / Verified | Authoritative DB catalog prices (`S-06`); force `paid_amount = 0`, `due_amount = total_amount`, `payment_status = 'unpaid'`, canonical `business_unit_id` (`VNS-HQ`) on create inside TX. | Backfill `49` `NULL` BU rows & `1b38c473-...` (`Ph1C`/`2`) |
| **`FIN-D1-01-B`** | Cancellation / Waive (`-₹1,900` drift path) | `services/bookingService.js:1637-1775` | `'waive'` sets `total_amount = 0`, `payment_status = 'unpaid'` without resetting `due_amount`; `'prorata_paid'` sets `payment_status = 'paid'` without `payments` / `payment_allocations`. | **CRITICAL** / Verified | In `'waive'`, set `total_amount = confirmed_paid_amount` + invoke `recalculateBookingPaymentSummary` (`due_amount = 0`). Reject `'prorata_paid'` -> `'paid'` unless confirmed `payment_allocations >= total`. Remove `.catch(() => null)` on audit (`1763`). | Reconcile `0f1fa1c3-...` (`Ph1C`/`2`) |
| **`FIN-D1-01-C`** | Direct booking updates | `db/repositories/bookingsRepo.js:424-522` | Permits direct `paymentStatus` (`465`) & `totalAmount` (`469`) updates without calling `recalculateBookingPaymentSummary`. | **HIGH** / Verified | Reject `paymentStatus` direct writes; invoke `recalculateBookingPaymentSummary` cleanly on authorized `totalAmount` change. | None |
| **`R-06` / `DOM-C-03`** | Atomic completion & offline sync | `bookingService.js:34-59, 483, 526, 767, 868, 978`; `server.js:10083-10270`; `offlineSyncService.js:42-98`; `bookingsRepo.js:399, 515` | `SAVEPOINT` (`runOptionalInTx`) & `.catch(() => null)` swallow failed credit/audit writes; `completeSpecialJob` has no TX; `offlineSyncService` skips `consumeReservedCredit` & `remaining_count` (and ignores `completeJob` returning `null`). | **CRITICAL** / Verified | Remove `SAVEPOINT` / `.catch` swallowing; wrap `completeSpecialJob` & `offlineSyncService` in `db.withTransaction`; lock `service_jobs FOR UPDATE` & consume credits **only** when `status` transitions cleanly (`RETURNING *`). | Durable `service_jobs.client_mutation_id` + event table (`Ph1C`/`4`) |
| **`R-02` *(Guard)*** | Mutable package edits | `db/repositories/catalogRepo.js:259-341` | `savePackage` alters active `booking_consumables.total_qty` & `bookings.total_count`; `deletePackage` hard-deletes. | **HIGH** / Verified | Guard `savePackage` against shrinking active quotas below `consumed + reserved`; reject `deletePackage` (`409`) if active/historical bookings reference it. | Immutable `package_versions` (`Ph3`) |
| **`OBS-01..04`** | Audit integrity, errors & crons | `paymentService.js:135, 208, 277, 308`; `server.js:8164-8170, 10409, 10738, 10752` | Payment TX audits swallow errors via `.catch(() => null)`; `cancelSpecialJob` uses wrong keys (`tableName`/`recordId`); `getPackages` returns `200` on error; **both** crons (`dccService.markMissedJobs` & `repos.serviceJobs.autoVerifyCompleted`) call undefined methods! | **HIGH** / Verified | Remove audit `.catch` inside TXs; fix `cancelSpecialJob` audit keys + real actors; return `500` on `getPackages` DB fail; wire `scheduleDCCMissed` to `repos.dccDailyJobs.sweepMissedForDate(todayIst)` & `autoVerifyServiceJobs` to `repos.serviceJobs.autoVerifyExpiredJobs(cutoff)`. | Persistent `job_execution_logs` (`Ph2`) |

---

## 7. Complete API Coverage Status (Reconciled 100% Against `server.js`)

Reconciliation of `server.js` (`2163–10488`) identified **`174` unique `POST /api` actions (`178` dispatcher checks)** plus all REST/SSE/static routes. Every state-changing route/action group is accounted for below (safe `GET` static/health/catalog reads carry `None` auth and are noted in summary):

### 7.1 State-Changing REST, Push, Upload, Proxy & Public Endpoints
| Route | Method | Source Line | Actor | Authentication | Authorization | CSRF | Audit Log | Target Phase | Test ID |
|---|---|---|---|---|---|---|---|---|---|
| `GET /uploads/*` *(sensitive download)* | `GET` | `2494-2510` | Admin / Staff *(KYC: Admin only)* | **Current: NONE -> Ph1A: Cookie/Bearer** | Admin OR assigned job owner (KYC strictly Admin) | N/A | Access log rec (`Ph2`) | **1A** | `T-SEC-S08` |
| `POST /api/admin/homepage-config` | `PUT`/`POST` | `2768-2815` | Admin | `adminSess` | Role check (`Ph2`: superadmin/editor) | **Present (`2775`)** | Recommended (`Ph1B`) | **1A/2** | Existing + `T-SEC-S03` |
| `POST /api/leads`, `/api/public/book` | `POST` | `2818-2892` | Public | Public exempt | Rate limit (`Ph2`) + input validation | Public exempt | Lead created | Public | Existing QA |
| `POST /api/careers/apply` | `POST` | `2895-2926` | Public | Public exempt | Enforce MIME/magic bytes on `fileData` (`S-08`) | Public exempt | Application stored | **1A** | `T-SEC-S08-APP` |
| `GET /api/admin/job-applications` | `GET` | `2929-2939` | Admin | `adminSess` *(remove `NODE_ENV!=='test'` skip at `2932`)* | Admin | N/A | N/A | **1A** | `T-SEC-ADMIN` |
| `POST /api/indic/transliterate*` (`2` routes) | `POST` | `2942, 2982` | Admin / Staff | **Current: NONE -> Ph1A: `adminSess \|\| staffSess`** | Valid session + `64KB` limit | **Ph1A: Required (cookie)** | No | **1A** | `T-SEC-S11` |
| `POST /api/admin-push/subscribe`, `unsubscribe`, `test`, `announce` (`4` routes) | `POST` | `2578-2627` | Admin | `adminSess` | Admin | **Current: MISSING -> Ph1A: Required** | Yes (`announce`) | **1A** | `T-SEC-S03` |
| `GET /api/admin-realtime-stream` / `GET /api/staff-ping-stream` | `GET` (SSE) | `2514`, `2631` | Admin / Staff | Reject `?token=` on Admin (`Ph1A`); Cookie on Staff (`Ph1A`) + deprecated `?token=` (`Ph9` drop) | `staffId` self-match enforced (`2642`) | N/A | N/A | **1A -> 9** | `T-SEC-S12` |
| `GET /api/customers` | `GET` | `2709-2731` | Admin | **Current: Admin OR Staff -> Ph1A: `adminSess` ONLY** | Admin (Staff -> `403`) | N/A | N/A | **1A** | `T-SEC-S04` |

### 7.2 Complete `POST /api` State-Changing Actions (`server.js:3183–10430`)
*(Note: The remaining ~41 read-only actions in `adminReadOnlyActions` [`4199-4237`] plus `getStaffList`, `getServiceCatalog`, `getPackageCatalog`/`getPackages`, `getAuditLogs`, `getFinanceBootstrap`, `getPayments`, `getPaymentDetails`, `getAdminCaptcha`, `verifyAdminSession`, `getStaffData`, `getStaffServiceHistory`, `getStaffAttendanceStatus`, `getStaffTrackingSummary/Data`, `getStaffMovementHistory`, `getPendingStaffPings`, `getMapsConfig`, `getStaffTrackingEvents`, `getStaffRouteView/Worklist` perform reads only — with `getMapsConfig` [`6954`] requiring `adminSess || staffSess` in Phase 1A and `getPackages` [`8170`] returning `500` on DB error in Phase 1B. Duplicate `toggleCustomerActive` in `adminProtectedActions:4123` has no handler in `server.js` and should be pruned.)*

| Action(s) | Method | Source Line(s) | Actor | Auth Required | Authorization / BU / Role Fix | CSRF (`Ph1A` Target) | Audit Log | Target Phase | Test ID |
|---|---|---|---|---|---|---|---|---|---|
| `verifyAdminPassword` | `POST` | `3204` | Public | Pre-auth | Block auto-create `'superadmin'` & fallback (`S-01`) | Exempt (Login) | Security log | **1A** | `T-SEC-S01` |
| `logoutAdmin` | `POST` | `3491` | Admin | `adminSess` (if cookie present) | Session owner | **Ph1A: Enforce cookie CSRF** *(currently outside `4075`)* | Security log | **1A** | `T-SEC-S03` |
| `verifyStaffPin` | `POST` | `3521` | Public | Pre-auth | Remove Neon-error fallback; check `status==='Active'`; set `cwp_stf_sess`/`cwp_stf_csrf` | Exempt (Login) | Session log | **1A** | `T-SEC-S09`, `T-STF-DUAL` |
| `logoutStaff` | `POST` | `3686` | Staff | `staffSess` | Clear cookies + revoke DB/memory session | **Ph1A: Required if cookie** | Session log | **1A** | `T-STF-DUAL` |
| `submitStaffCheckIn`, `submitStaffCheckOut` (`2`) | `POST` | `3872, 3898` | Staff | `staffSess` | Self (`staffSess.staffId`) + active check | **Ph1A: Required if cookie** | Attendance log | **1A** | `T-STF-DUAL` |
| `adminResolveMapsUrl`, `adminSaveAttendanceLocation`, `adminDeleteAttendanceLocation`, `adminUpdateAttendanceStatus` (`4`) | `POST` | `3925, 3957, 3974, 4011` | Admin | `adminSess` | Move into central pre-dispatch gate (`Ph2`: city/BU scope) | **Current: MISSING -> Ph1A: Required** | Yes (`UpdateStatus`) | **1A** | `T-SEC-S03` |
| `saveStaffSequence`, `resetStaffSequence` (`2`) | `POST` | `4338, 4374` | Admin | `adminSess` | Admin (`Ph2`: route/city scope) | **Present (`4251`)** | Existing | **1A** *(gate move)* | `T-SEC-S03` |
| `convertLead`, `addLeadNote`, `updateLeadStage`, `updateLead`, `saveLead`, `deleteLead`, `saveCustomer`, `updateCustomer`, `backfillHindi`, `deleteCustomer` (`10`) | `POST` | `4463–6008` | Admin | `adminSess` | Admin (`Ph2`: BU/city scope) | **Present (`4251`)** | Yes | **1A/2** | `T-SEC-S03` |
| `resetStaffPin`, `unlockStaff`, `saveStaffMember`, `toggleStaffActive`, `deleteStaffMember`, `cleanAndSyncStaff` (`6`) | `POST` | `4719–5369, 6668` | Admin | `adminSess` | `saveStaffMember`: pass real `adminSess.username` + KYC `staff.documents` (`S-08`); `setPin` drops `display_pin` write (`S-09`) | **Present (`4251`)** | Yes (real actor) | **1A** | `T-SEC-S08`, `T-SEC-S09` |
| `revealStaffPin` | `POST` | `4842-4905` | Admin | `adminSess` | **DISABLE (`410 Gone` / `404`)** | Present | N/A | **1A** | `T-SEC-S09` |
| `renameAdminDevice`, `revokeAdminDevice`, `revokeOtherAdminDevices`, `logoutAdminSession`, `logoutOtherAdminSessions`, `logoutAllAdminSessions` (`6`) | `POST` | `5487–5624` | Admin | `adminSess` | Admin security ops | **Present (`4251`)** | Security log | **1A** | Existing |
| `syncCompletions` | `POST` | `6045` | Staff | `staffSess` | Verify `is_active`, `status==='Active'`, capability (`can_dcc`/svc), route/stop/job ownership; atomic TX + consumption | **Ph1A: Required if cookie** | Yes | **1A & 1B** | `T-SEC-S02`, `T-INV-TXN` |
| `recordDailyCleanWithPhoto` | `POST` | `6109` | Staff | `staffSess` | Fix `6237` bypass (always `403` without active route stop/cover) + magic-byte upload check | **Ph1A: Required if cookie** | Yes | **1A** | `T-SEC-S02`, `T-SEC-S08` |
| `updateDailyCleanReportStatus`, `deleteDailyCleanReport` (`2`) | `POST` | `6529, 6610` | Admin | `adminSess` | Admin | **Present (`4251`)** | Yes | **1A/1B** | `T-SEC-S03` |
| `recordStaffHeartbeat`/`recordStaffLocationHeartbeat` | `POST` | `6683` | Staff | `staffSess` | Enforce `staffSess.staffId` | **Ph1A: Required if cookie** | Location log | **1A** | `T-STF-DUAL` |
| `pingStaffLocation`/`requestStaffLocationPing`, `acknowledgeTrackingAlert` (`2` actions / `3` checks) | `POST` | `6829, 6963` | Admin | `adminSess` | Central auth + CSRF gate | **Current: MISSING -> Ph1A: Required** | Audit/tracking | **1A** | `T-SEC-S03` |
| `respondToLocationPing`/`respondStaffLocationPing` | `POST` | `6869` | Staff | `staffSess` | Verify `ping.staff_id === staffSess.staffId` (`S-10`) | **Ph1A: Required if cookie** | Tracking | **1A** | `T-SEC-S10` |
| `assignSpecialJob`, `reassignSpecialJob`, `deleteSpecialJob`, `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `assignCustomerService`, `stopCustomerService`, `createTempRouteAssignment`, `endTempRouteAssignment`, `generateDccDailyJobs`, `verifySpecialJob`, `createServiceBooking`, `rescheduleServiceJob`, `bulkScheduleConsumables`, `renew/stop/cancelCustomerDccSubscription` (`17`) | `POST` | `7013–10273` | Admin | `adminSess` | `createServiceBooking` photo magic-byte check (`9185`); verify BU scope (`Ph2`) | **Present (`4251`)** | Yes (verify no `.catch` swallow) | **1A & 1B** | `T-INV-TXN` |
| `createServiceJob` | `POST` | `9051` *(listed `4114`)* | Admin | `adminSess` | **Already protected at `4114/4239`** | **Present (`4251`)** | Yes | **1B** *(ledger/TX audit)* | Existing + `T-SEC-S03` |
| `saveService`, `savePackage`, `saveSolarPricingTier`, `saveAddon`, `saveAdminSettings`, `deleteService`, `deletePackage`, `deleteSolarPricingTier`, `deleteAddon` (`9`) | `POST` | `7393–7579` | Admin | `adminSess` | **Ph1B:** Guard `savePackage`/`deletePackage` (`R-02`) | **Present (`4251`)** | Yes | **1B** | `T-CAT-R02` |
| `saveCustomerLocation`, `deleteCustomerLocation`, `saveVehicle`, `deleteVehicle`, `saveSolarInstallation`, `deleteSolarInstallation`, `createRoute`, `updateRoute`, `setRouteStatus`, `deleteRoute`, `assignStaffToRoute`, `unassignStaffFromRoute`, `addStopToRoute`, `removeStopFromRoute`, `moveStopBetweenRoutes`, `reorderRouteStops`, `moveStopInRoute`, `saveDesignation`, `deleteDesignation` (`19`) | `POST` | `7633–9871` | Admin | `adminSess` | Admin (`Ph2`: BU/city scope) | **Present (`4251`)** | Yes | **1A/2** | `T-SEC-S03` |
| `sellCustomerPackage`, `redeemPackageEntitlement`, `cancelCustomerPackage` (`3`) | `POST` | `8182–8194` | Admin | `adminSess` | Legacy/hybrid package routes — verify inactive/guarded behavior cleanly | **Present (`4251`)** | Check handlers | **1B/2** | Verify/Deprecate |
| `createBooking`, `updateBooking`, `cancelAndSettleBooking`, `cancelBooking` (`4`) | `POST` | `8546, 8219, 8759` | Admin | `adminSess` | **Ph1B:** DB prices (`S-06`), `due_amount=total`, block client `paymentStatus`, fix `waive` & `'prorata_paid'` | **Present (`4251`)** (`4110-4113`) | Yes (TX, real actor) | **1B** | `T-FIN-*` |
| `saveBusinessUnit`, `saveReceivingAccount`, `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reversePaymentAllocation`, `correctOrReversePayment` (`7`) | `POST` | `8825–9027` | Admin *(+Staff on `recordPayment`)* | `adminSess` *(or `staffSess` on `recordPayment`)* | **Ph1A:** Superadmin (`saveBusinessUnit`), BU scope (`saveReceivingAccount`, `reversePaymentAllocation`), fix non-UUID bypass; **Ph1B:** TX audit (zero `.catch`) | **Current: MISSING -> Ph1A: Required** | Yes (`paymentService` TX) | **1A & 1B** | `T-SEC-S03`, `T-SEC-S07` |
| `enrollSpecialJob`, `startSpecialJob`, `uploadSpecialJobProofPhotos`, `completeSpecialJob`/`completeServiceBooking`, `failServiceJob`/`failServiceBooking`/`failSpecialJob`, `cancelSpecialJob` (`6` actions / `10` names) | `POST` | `8075, 9896, 10022, 10083, 9351, 10325` | Staff or Admin | `staffSess \|\| adminSess` | Verify `assigned_staff_id`, capability, photo magic bytes (`9935, 10065, 10124`); **Ph1B:** atomic TX `completeSpecialJob` + `consumeReservedCredit` + audit keys (`10409`) | **Current: MISSING even for cookie Admin on `cancelSpecialJob`/`completeSpecialJob`! -> Ph1A: Required if cookie** | Yes (inside TX) | **1A & 1B** | `T-SEC-S03`, `T-INV-TXN` |

*(Unresolved duplication noted: `adminProtectedActions` repeats `getCustomerTimeline`, `getConsumablesWatchlist`, `getDueConsumables` twice at lines `4155-4163`.)*

---

## 8. KYC Storage Feasibility (`§3` Validation)

| Question | Verified Finding from Repo + Schema |
|---|---|
| Does `staff.documents` exist? | **YES.** Defined as `documents JSONB NOT NULL DEFAULT '{}'::jsonb` in [001_brd_schema.sql:153](file:///d:/cwp%20customer%20data%20app/migrations/001_brd_schema.sql#L153), added idempotently in [033_upgrade_legacy_to_brd_v1.sql:206](file:///d:/cwp%20customer%20data%20app/migrations/033_upgrade_legacy_to_brd_v1.sql#L206), and observed live in Neon `columns` (`step 901`, line `417`). *(Legacy columns `aadhar_number`, `aadhar_front_url`, etc. also exist in prod but are NOT written by `staffRepo.js`.)* |
| Does `staffRepo.js` & `adminService.js` support it? | **YES.** `staffRepo.js` reads/parses (`25-31`), inserts (`185, 203`), and updates (`240`) `documents` as JSONB. `adminService.saveStaffMember` accepts `documents` (`1971`) and forwards it (`2194, 2216`). |
| Why did KYC drop? | `server.js:5213-5228` calls `adminService.saveStaffMember(...)` while omitting all 5 uploaded KYC URLs (`aadharFront`, `aadharBack`, `bankPassbook`, `panCard`, `drivingLicense`) and document numbers (`5082-5169`). |
| Is DDL required? | **NO DDL required.** Populating `{ aadharNumber, aadharFrontUrl, aadharBackUrl, bankPassbookUrl, panNumber, panCardUrl, drivingLicenseNumber, drivingLicenseUrl }` into `documents` uses existing schema & repository methods. |
| Storage & Access Control Feasibility (Without DDL) | - **If saved locally (`/uploads/*`):** Gate `GET /uploads/*` (`server.js:2494-2510`) by authenticated Admin (strictly Admin-only for KYC prefix filenames/metadata cross-check) + validate JPEG/PNG/PDF magic bytes & `<=5MB` before `saveLocalUpload`.<br>- **Important Security Caveat:** If Cloudinary keys are configured, `uploadToCloudinary` (`281`) uploads as default **public** delivery (`res.cloudinary.com/...`). Making Cloudinary KYC assets truly **private/authenticated** (`type: 'authenticated'` + signed URLs) requires owner confirmation (`OPS-P1A-UPLOAD`), and local Railway disk `/uploads/` is ephemeral across redeploys without a mounted volume. Neither requires DB DDL in Phase 1A, though `OPS-P1A-UPLOAD` should be confirmed before uploading sensitive production KYC documents. |

---

## 9. Migration Runner and Deployment Safety (`§4` Validation)

| Verification Question | Verified Code Behavior (`package.json`, `Dockerfile`, `Procfile`, `migrations/migrate.js`, `lib/startupSafety.js`) |
|---|---|
| 1. Can deployment execute a pending migration automatically? | **YES.** `package.json:10`, `Dockerfile:14`, and `Procfile:1` all run `node migrations/migrate.js && node server.js`. Because `migrate.js` executes as CLI (`require.main === module`), `source = 'cli_migrate'`. In [lib/startupSafety.js:202-214](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L202-L214), **`cli_migrate` unconditionally returns `allowed: true` (`PRODUCTION_CLI`)**, ignoring `AUTO_MIGRATE=false`! |
| 2. Can it execute SQL on a fresh DB? | **YES, AND IT WILL CRASH.** A fresh DB executes `001_brd_schema.sql` and `033`–`048`, failing at `047_reconcile_inactive_dcc_operational_state.sql` (`90, 178`) because `public.subscription_vehicles` does not exist in `001`. |
| 3. What happens when prod migration history & repo disagree (`001`–`048`)? | `migrate.js:123-127` queries `SELECT * FROM meta.schema_migrations WHERE version = $1` **by `version` only** (`'001'`, `'033'`–`'048'`) and executes `continue` without comparing `checksum`. Because prod has `001`–`048`, `appliedCount = 0`, so `syncSequences` (`151`) is skipped cleanly. |
| 4. Can Phase 1A/1B deploy safely without editing `migrate.js`? | **YES, strictly conditioned on zero SQL changes.** As long as Phase 1A and Phase 1B contain **zero new or modified files in `migrations/*.sql`**, booting production finds `0` unapplied versions (`001`–`048` already present) and executes `0` DDL statements. |
| 5. Exact deployment guard required for Phase 1A/1B? | Enforce a **mandatory pre-commit / CI / pre-deploy guard**: `git diff --name-only <base> -- migrations/*.sql` **must return `0` files** AND `ls migrations/*.sql` **must show no version > `048`**. Do NOT rely on `AUTO_MIGRATE=false` alone because `Procfile`/`Dockerfile` invoke `cli_migrate`. Runner fixes (`pg_advisory_lock`, checksum verification, decoupling runtime boot from DDL, `startupSafety.js:91`) remain strictly in **Phase 1C**. |

---

## 10. Idempotency and Schema Feasibility (`§5` Validation)

| Component | Exact Schema / Code Status | Durable Retry Safety Without DDL? | Phase 1B Code Fix vs Phase 1C/4 DDL Boundary |
|---|---|---|---|
| **`dcc_daily_jobs` (`offlineSyncService:66-98`)** | **`client_mutation_id UUID NULL UNIQUE`** ALREADY exists ([001_brd_schema.sql:380](file:///d:/cwp%20customer%20data%20app/migrations/001_brd_schema.sql#L380)) + `UNIQUE (job_date, vehicle_id)` (`386`). `dccDailyJobsRepo.js:282, 535` queries `findByClientMutationId`. | **YES** (once wrapped inside `db.withTransaction` alongside any future/consumable updates). | **Ph1B (Code Only):** Wrap ownership check + `punchDccJob` inside single TX; enforce `can_dcc` & active stop/cover check. |
| **`service_jobs` (`offlineSyncService:39-59`, `serviceJobsRepo.js:342-398`, `server.js:10083-10270`)** | **`service_jobs` has NO `client_mutation_id` column** (`001_brd_schema.sql:395-432`; verified in live schema). `completeJob` relies on `WHERE id = $1 AND status = 'in_progress' RETURNING *` (`379`). | **PARTIAL / SUFFICIENT FOR DOUBLE-DEDUCTION PREVENTION:** Because `offlineSyncService.js:45-57` currently ignores a `null` return from `completeJob`, adding `consumeReservedCredit` without checking the return row would double-deduct! However, if wrapped in `db.withTransaction` with `SELECT ... FROM service_jobs WHERE id = $1 FOR UPDATE`, calling `consumeReservedCredit` **ONLY IF `completeJob` transitions a row (`completed !== null`)** guarantees a retried job can NEVER double-consume `booking_consumables` or `remaining_count`. | **Ph1B (Code Only):** Transactional `FOR UPDATE` + status transition guard (`if (!completed) return { idempotent: true }` for `'completed'`/`'verified'` owned by same staff).<br>**Ph1C / Ph4 (DDL):** Add `service_jobs.client_mutation_id UUID UNIQUE` + append-only `entitlement_consumption_events(work_occurrence_id)` to track exact client mutation keys across distinct callers. |
| **`booking_consumables` (`039_booking_consumables_ledger.sql:7-30`)** | `UNIQUE (booking_id, service_id)` with integer counters (`total_qty`, `reserved_qty`, `consumed_qty`). | Single-row SQL `UPDATE` inside TX rolls back cleanly on any failure once `.catch(() => null)` and `SAVEPOINT` (`runOptionalInTx`) are removed. | **Ph1B (Code Only):** Atomic TX rollback.<br>**Ph4/5 (DDL):** Append-only `entitlement_events` ledger. |

---

## 11. Financial Lifecycle & `₹300` Discrepancy Validation (`§7` & `§8`)

### 11.1 Lifecycle Invariants Implementable in Phase 1B Without DDL vs Deferred
- **Implementable Cleanly in Phase 1B (Code Only, Zero DDL):**
  1. `payment_allocations` (`status = 'active'` joined to `payments.verification_status = 'confirmed'`) acts as the sole authority for `paid_amount`, `due_amount = GREATEST(0, total_amount - paid)`, and `payment_status` via `paymentsRepo.recalculateBookingPaymentSummary` (`360-402`), preserving existing `legacy_unverified` (`376`) when `confirmedPaid === 0`.
  2. Cancellation/Waiver (`cancelAndSettleCentralBooking`) preserves real `payments` & `payment_allocations`; `'waive'` reduces `total_amount` down to `confirmedPaid` (never below confirmed paid!) and calls `recalculateBookingPaymentSummary` (bringing `due_amount = 0`); `'prorata_paid'` cannot fabricate `payment_status = 'paid'` unless confirmed allocations actually cover settled total.
  3. All critical financial writes (`createBooking`+`provisionForBooking`, `updateBooking`+`sync`, `completeJob`/`completeSpecialJob`+`consumeReservedCredit`, `offlineSync`, `paymentService`) share single `db.withTransaction` boundaries with zero `SAVEPOINT`/`.catch` audit suppression.
  4. Client-supplied prices (`unitPrice`, `paymentStatus`) blocked on `createBooking` & `updateBooking`; `savePackage` guarded against retroactive quota corruption; `business_unit_id` required & populated on **new** bookings while existing `49` `NULL`-BU bookings remain allocatable under controlled admin BU checks until backfilled.
- **Explicitly Unavailable Until Phase 6 / Requires Separate Phase 1C/2 Authorization (DDL/DML):**
  - **Customer Refunds (`refunds` & `credit_notes` tables do NOT exist in `001`–`048`):** Phase 1A/1B supports **payment reversals & allocation reversals** (`payment_correction_events`, `payment_allocations.status = 'reversed'`) for voiding erroneous entries/bounces. True outbound customer refunds + GST credit notes **remain unavailable until Phase 6** (separate workflow from reversal).
  - Historical `49` `NULL` `business_unit_id` backfill (`VNS-HQ`) + tightening `044` trigger (`fn_validate_payment_allocation` removing `IF b_rec.business_unit_id IS NOT NULL`) requires `Phase 1C`/`Phase 2` DML/DDL.

### 11.2 Reconciled `₹300` Discrepancy Paths (Code + Provenance)
| Path | Function & Exact Lines | Code Evidence & Root Cause | Prod Row Provenance | Minimal Phase 1B Fix | Regression Test | Historical Reconciliation (Separate DML Auth) |
|---|---|---|---|---|---|---|
| **Path 1 (`+₹1,600` missing due)** | `db/repositories/bookingsRepo.js` `createBooking` (`370-395`) | `INSERT INTO public.bookings` lists 17 columns excluding `due_amount` and `paid_amount`; DB defaults `due_amount` to `0.00` on unpaid bookings. | Booking `1b38c473-e517-4db9-a7a0-460a1f315234` (`active`, `unpaid`, `total=1600.00`, `due=0.00`, created `2026-12-15` post-`042`) — observed in authorized `AUTH-PROD-READ` `step 902/909`. | Set `paid_amount = 0`, `due_amount = total_amount`, `payment_status = 'unpaid'`, `business_unit_id` explicitly in `createBooking` INSERT + run `recalculateBookingPaymentSummary`. | `T-FIN-300-CREATE`: Assert new unpaid booking created with `due_amount === total_amount` and `business_unit_id !== null`. | Under separate owner DML approval, run `recalculateBookingPaymentSummary` on `1b38c473-...` (sets `due_amount = 1600.00`). |
| **Path 2 (`-₹1,900` stale due)** | `services/bookingService.js` `cancelAndSettleCentralBooking` (`1637-1775`, esp. `1679-1695`) | `'waive'` updates `total_amount = 0` & `payment_status = 'unpaid'` while leaving stale `due_amount = 1900.00` untouched; audit write uses `.catch(() => null)` (`1763`). | Booking `0f1fa1c3-5ce5-42bc-be42-ca6397527580` (`cancelled`, `unpaid`, `total=0.00`, `due=1900.00`, `audit_logs` `CANCEL_AND_SETTLE` `waive` `settledAmount=0`) — observed in `AUTH-PROD-READ` `step 902/904`. | Inside TX (`client`), in `'waive'`, set `total_amount = confirmedPaid` (reject `'waive'` if `total < confirmedPaid`) and run `recalculateBookingPaymentSummary` (`due_amount = 0.00`). Remove `.catch` on `auditLogs.logChange`. | `T-FIN-300-WAIVE`: Assert cancelling unpaid ₹1,900 booking in `'waive'` yields `total=0.00, due=0.00`, and audit row present. | Under separate owner DML approval, verify waiver intent with owner (`OPS-P1B-HIST`) and execute controlled `due_amount = 0.00` adjustment + audit entry. |

---

## 12. Phase Boundary & Dependency Corrections

Cross-checking all 10 consistency pairs confirmed:
1. **Ph1A KYC vs No-DDL:** Reconciled — `staff.documents JSONB` already exists (`001:153`, `033:206`), requiring `0` DDL.
2. **Ph1A Cookie vs Ph1D Client:** Reconciled — `Ph1A` introduces dual-mode Staff cookie+CSRF while preserving transitional Bearer tokens (so `3` active prod staff sessions never lock out); `Ph1D` migrates `staff-portal.js`; `Ph9` removes Bearer fallback.
3. **Ph1B Idempotency vs Schema:** Corrected — `dcc_daily_jobs` uses existing `client_mutation_id`; `service_jobs` uses zero-DDL `FOR UPDATE` + `status = 'in_progress'` guard in `Ph1B`, deferring `service_jobs.client_mutation_id` DDL to `Ph1C`/`Ph4`.
4. **Code-Only Deploy vs Migration Runner:** Corrected — add mandatory CI/deploy check (`0` changes in `migrations/*.sql`) because `cli_migrate` ignores `AUTO_MIGRATE=false`.
5. **Booking Summary vs `payment_allocations`:** Reconciled — `recalculateBookingPaymentSummary` is sole writer; `legacy_unverified` (`confirmedPaid===0`) preserved.
6. **`NULL` `business_unit_id` vs Strict BU Guard:** Reconciled — new bookings require canonical BU (`Ph1B`); allocating payments to the `49` pre-existing `NULL`-BU bookings remains temporarily permitted for admin with matching BU scope on `payments` until `Ph1C`/`2` backfills `VNS-HQ`.
7. **Refunds vs Ph1B Scope:** Reconciled — refunds/credit notes remain disabled/unavailable until `Ph6` (distinct from `paymentService` reversals).
8. **Ph1B Package Guard vs Ph3 Versioning:** Reconciled — `Ph1B` adds a minimal protective guard blocking destructive package deletes (`409`) or shrinking sold `booking_consumables` quotas below consumed/reserved; full immutable `package_versions` & `purchase_snapshots` stay in `Ph3`.
9. **Staff Status Consistency (`1` `Inactive`/`is_active=true` in prod):** Enforce `status === 'Active'` alongside `is_active` across `authService.loginStaff`, `staffCapabilityService`, `bookingService`, and `offlineSyncService`.
10. **Phase 1C Dependencies vs Implementation Verdicts:** Planning PASS does not unlock `1A`/`1B` implementation (`AUTH-PH1A`, `AUTH-PH1B`), nor `Ph1C` (`OPS-P1C-PIN`, `service_jobs.client_mutation_id`, migration parity, `AUTH-PH1C`).

---

## 13. Remaining Technical Gaps

1. **`GET /api/staff` & `getStaffList` Public Exposure (`server.js:2685-2706, 4035-4070`):** Returns sanitized staff roster (public `sanitizeStaffForPublic`) unauthenticated. Verify before Phase 1A completion whether `/staff` UI uses it pre-login (`staff-portal.js`); if unused pre-login, gate behind `staffSess || adminSess`.
2. **Duplicate Admin Auth Branch (`adminProtectedActions:4123` vs `4155-4163`):** Clean out dead `toggleCustomerActive` entry and duplicate timeline/consumables array strings while consolidating the central pre-dispatch gate (`§7`).
3. **Cloudinary vs Persistent Volume (`OPS-P1A-UPLOAD`):** Without owner confirmation, binary KYC storage remains either ephemeral local disk (`/uploads` lost on container rebuild) or public Cloudinary CDN URLs (`secure_url` unauthenticated even if Postgres URL field is RBAC-gated).
4. **Both Scheduled Crons Dead (`server.js:10738, 10752`):** Fix BOTH `scheduleDCCMissed` (`repos.dccDailyJobs.sweepMissedForDate(todayIst)`) AND `autoVerifyServiceJobs` (`repos.serviceJobs.autoVerifyExpiredJobs(cutoff)`).

---

## 14. Revised Acceptance Criteria *(Delta Additions to Prior Blueprint)*

In addition to §13 of `CWP_PHASE_1A_1B_FINAL_READINESS_BLUEPRINT.md`:
- **`AC-DEP-01`:** `git diff --name-only HEAD -- migrations/*.sql` returns **0 files** in Phase 1A and Phase 1B releases (preventing CLI migration runner execution on Railway startup).
- **`AC-IDEM-01`:** Retrying an offline `syncCompletions` batch (`jobId` or `vehicleId`) on an isolated test DB executes `consumeReservedCredit` **at most once** (`0` double deductions under simulated retry race).
- **`AC-CRON-01`:** Both `scheduleDCCMissed` and `autoVerifyServiceJobs` invoke existing repository methods (`sweepMissedForDate`, `autoVerifyExpiredJobs`) inside isolated unit/integration tests without error.
- **`AC-API-100`:** `100%` of state-changing `POST /api` actions (including `cancelSpecialJob`, `logoutAdmin`, all `10` finance routes, `4` attendance mutations, `2` tracking mutations) AND `/api/admin-push/*` POSTs AND `/api/indic/*` enforce centralized auth + cookie CSRF checks in `T-SEC-S03`.

---

## 15. Revised Execution Sequence

1. **Owner Pre-Gate:** Obtain `AUTH-PH1A` + `OPS-P1A-CORS` (`ALLOWED_ORIGINS`) + `OPS-P1A-UPLOAD` decision.
2. **Phase 1A Containment Build (`Zero SQL`):** Refactor `server.js` dispatcher to a central pre-router auth+CSRF gate (covering all REST + `174` `POST /api` actions), purge `revealStaffPin`/fallbacks/`display_pin` writes, close `loginAdmin` auto-create & fallback, harden CORS/SSE/uploads/`/api/customers`, wire KYC into existing `staff.documents` JSONB, introduce dual-mode `cwp_stf_sess`/`cwp_stf_csrf`, add `git diff migrations/*.sql` CI check -> **Verify `T-SEC-S01..S14` + `T-STF-DUAL` + `npm test`**.
3. **Owner Gate `AUTH-PH1B`:** Verify Ph1A test report (or co-authorize) -> **Phase 1B Integrity Build (`Zero SQL`)**: enforce DB catalog pricing (`S-06`), initialize `due_amount`/`business_unit_id` in `bookingsRepo.createBooking`, fix `waive`/`prorata_paid` in `cancelAndSettleCentralBooking`, strip `SAVEPOINT`/`.catch` swallowing & add `FOR UPDATE` single-transition consume lock in `offlineSyncService`/`completeSpecialJob`, fix payment TX audit suppression, wire **both** crons (`sweepMissedForDate` + `autoVerifyExpiredJobs`) -> **Verify `T-FIN-*` + `T-INV-TXN` + `T-OBS-CRON` + `npm test`**.
4. **Staging Verification & Production Deploy (`Zero DDL`):** Branch-verified staging test -> Neon PITR checkpoint -> Code-only deploy.
5. **Subsequent Gated Tracks:** `Phase 1C` (`AUTH-PH1C` + `OPS-P1C-PIN` + optional `OPS-P1B-HIST` data repair) -> `Phase 1D` -> `Phase 2+`.

---

## 16. Separate Readiness Verdicts

| Area | Verdict | Verification & Condition Basis |
|---|---|---|
| **Evidence provenance** | **PASS** | All prod figures reconciled to Turn-14 Owner Prompt Summary + authorized `BEGIN READ ONLY` `AUTH-PROD-READ` queries (`steps 894–909`, zero PII/PINs retrieved); unverified items (`local_data.json` container contents, `CLOUDINARY_*` env, unprinted `subscriptions` columns) explicitly isolated. |
| **Phase 1A technical design** | **PASS** | KYC `staff.documents JSONB` verified zero-DDL (`001:153`, `staffRepo:185`), Staff dual-mode auth safe for live devices, and all security bypasses mapped to exact code lines. *(Production deploy remains gated on `OPS-P1A-CORS` & `AUTH-PH1A`.)* |
| **Phase 1B technical design** | **PASS** | Both `₹300` drift paths, both dead crons (`10738` & `10752`), all `SAVEPOINT`/`.catch` traps, and non-DDL retry protection verified down to exact line numbers. |
| **API security coverage** | **PASS** | All `174` unique `POST /api` actions (`178` branches) + REST/SSE/push/static routes reconciled directly against `adminProtectedActions` (`4075-4301`), resolving prior `createServiceJob` misattribution and closing `/api/admin-push/*`, `cancelSpecialJob`, `logoutAdmin`, and test-mode bypass (`2932`). |
| **Financial invariant feasibility without DDL** | **PASS** | Core balance (`total = paid + due`), authoritative `payment_allocations`, `'waive'` settlement, transactional `consumeReservedCredit` (with `FOR UPDATE` + transition check), and `dcc_daily_jobs.client_mutation_id` are all 100% feasible in code without DDL; true customer refunds (`Ph6`) and `service_jobs.client_mutation_id` ledger rows (`Ph1C`/`Ph4`) stay properly excluded. |
| **Migration/deployment safety** | **PARTIAL** | Safe for Phase 1A/1B **only** because `migrate.js` skips recorded versions (`001`–`048`) and Phase 1A/1B adds zero `.sql` files; `Procfile`/`Dockerfile` still run `cli_migrate` (`PRODUCTION_CLI` ignores `AUTO_MIGRATE=false`) and `047` crashes on fresh DBs until `Phase 1C` remediation. Must enforce a release guard blocking any `migrations/*.sql` changes. |
| **Phase 1C dependency clarity** | **PASS** | Clearly isolated: `002`–`032` list + `001`/`033` + CRLF diffs, `047`/fresh-DB parity, `migrate.js` lock/checksum & `startupSafety.js:91`, `display_pin` drop (`4/4` scrypt `pin_hash` pre-verified), `service_jobs.client_mutation_id`, and separate `₹300`/`49`-BU historical DML reconciliation (`OPS-P1B-HIST`). |
| **Overall execution blueprint** | **PASS** *(Planning Only)* | Technologically ready as the Phase 1A + Phase 1B execution baseline once corrections in §3–§15 are included; **execution and production rollout remain strictly blocked pending owner authorizations (`AUTH-PH1A`, `AUTH-PH1B`) and `OPS-P1A-CORS`**. |

---

This task is limited to evidence validation and technical planning. It grants no implementation, database, migration, production configuration, or deployment authority. Phase 1A, Phase 1B, Phase 1C and Phase 1D each require their own explicit owner authorization.
