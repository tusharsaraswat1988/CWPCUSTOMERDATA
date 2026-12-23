# `CWP_PHASE_1A_EXECUTION_SCOPE_AND_AUTHORIZATION_PACKAGE.md`

> **Mode:** Strictly READ-ONLY execution-scope verification and owner authorization package. **No code changes, no SQL/DDL, no migrations, no database connections/writes, no Railway deployments, no configuration edits, and no files created on disk.**

---

## 1. Executive Summary

This package defines the frozen implementation boundary, complete `POST /api` + REST/SSE/push dispatcher inventory, centralized authentication/CSRF architecture, Staff cookie transition design, isolated verification plan, deployment safeguards, and explicit owner authorization gates for **Phase 1A — Security Containment**.

**Scope & Isolation Summary:**
- **Code-Only (`0` SQL DDL / `0` Backfills):** Every item in Phase 1A executes cleanly in application code (`server.js`, `services/`, `db/repositories/`, and `public/admin-v2/js/v2-staff.js` + `public/admin-v2/index.html` cache-bust). `staff.documents JSONB NOT NULL DEFAULT '{}'::jsonb` (`001_brd_schema.sql:153`, `033:206`) and `staffRepo.js` (`185, 240`) already exist, so KYC persistence requires zero DDL. `DROP COLUMN display_pin` remains strictly deferred to `Phase 1C`.
- **Zero Workforce Lockout:** Phase 1A introduces `HttpOnly` Staff cookies (`cwp_stf_sess` + `cwp_stf_csrf`) **alongside transitional `Authorization: Bearer` compatibility**, protecting all active field devices until Phase 1D client rollout and Phase 9 Bearer removal.
- **Complete Dispatcher Reconciliation:** All **`175` unique `POST /api` action entries (`174` implemented handlers + `1` dead `toggleCustomerActive`)** plus all REST, SSE, static, `/uploads/*`, and `/api/admin-push/*` routes are classified below, including resolving dead/duplicate `adminProtectedActions` entries (`4123`, `4155-4163`).
- **Owner Inputs Blocking Implementation / Production Rollout:**
  - **`AUTH-PH1A`** *(Formal Phase 1A implementation authorization)* — required before touching any code.
  - **`OPS-P1A-CORS`** *(Exact `ALLOWED_ORIGINS` production list)* — **BLOCKS production rollout** (and prod-mode CORS tests cannot assume origins).
  - **`OPS-P1A-UPLOAD`** *(Cloudinary authenticated assets vs Railway persistent volume proxy)* — required to finalize KYC binary confidentiality guarantees.

---

## 2. Repository Baseline (Verified Directly via CLI)

| Field | Verified Value | Status |
|---|---|---|
| Local Workspace | `d:\cwp customer data app` | Verified |
| `origin` Remote | `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` | Verified |
| Current Branch | `main` | Verified |
| `HEAD` Commit | `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` | Verified |
| Tracked Working Tree | Clean (`0` modified, `0` staged, `0` deleted tracked files) | Verified |
| Untracked Phase 0 Docs | `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2, `docs/architecture/CWP_*.md`, `docs/audits/CWP_PHASE0_TASK01..07C_*.md`, `docs/roadmap/*` | Verified untouched |

---

## 3. Frozen Phase 1A Scope (All 14 Security Domains)

| # | Domain | Finding ID(s) | Exact File & Function | Current Behavior | Required Target Behavior | Deps | Code-Only? | Test ID | Acceptance Criterion | Rollback / Forward-Fix Rule |
|---|---|---|---|---|---|---|---|---|---|---|
| **1** | **Admin auth & privilege escalation** | `S-01` / `S-05` | `authService.js` `loginAdmin` (`155-185`); `server.js` `verifyAdminPassword` (`3420-3441`); `paymentsRepo.js` `checkAdminBusinessUnitAccess` (`165-167`) | Unknown admin username matching `ADMIN_PASSWORD` auto-inserts `role='superadmin'` in `admin_users`; DB failure/fallthrough grants local `adminId: null` superadmin bypassing BU checks (`paymentsRepo:165`). | Reject unknown usernames (`401`); block inactive `admin_users` (`403`); delete runtime `superadmin` auto-provisioning & Neon-error env fallback; remove non-UUID BU bypass for DB sessions. | `AUTH-PH1A` | **Yes** | `T-SEC-S01` | Unknown/inactive admin + `ADMIN_PASSWORD` returns `401`/`403` and inserts `0` rows. | Forward-fix only; never restore bypass. |
| **2** | **Staff PIN exposure & fallbacks** | `S-09` | `server.js` `revealStaffPin` (`4845-4905`), `verifyStaffPin` (`3549-3666`); `staffAuthRepo.js` `setPin` (`18-48`); `v2-staff.js` + `v2/index.html` | `revealStaffPin` returns `display_pin`, raw hash, `'123456'` (`STF01`) / `'654321'` (`STF02`); `setPin` writes `display_pin`; DB error falls back to `appState.staffList`. | Return `410` on `revealStaffPin`, remove hardcoded PINs & UI button, omit `display_pin` writes, fail closed on Neon errors. *(Column `DROP` stays in `Ph1C`.)* | `AUTH-PH1A` | **Yes** | `T-SEC-S09` | `revealStaffPin` -> `410`; `STF01`+`'123456'` -> `401`; `display_pin` never written. | Forward-fix only; PIN reset via one-way `resetStaffPin`. |
| **3** | **Staff active/inactive status** | `S-09` / `RSK-1A-ACT-01` | `authService.js` `loginStaff` (`233-362`); `staffCapabilityService.js`; `offlineSyncService.js` | Prod has `1/4` row with `status='Inactive'` & `is_active=true`; downstream guards must agree on both fields. | Require BOTH `is_active === true` AND `String(status).toLowerCase() === 'active'` at login, token resolution, assignment, & completion. | `AUTH-PH1A` | **Yes** | `T-STF-INACT` | Staff with `status='Inactive'` (even if `is_active=true`) receives `403` on login & sync. | Forward-fix only. |
| **4** | **Staff `HttpOnly` cookie intro + Bearer compat** | `UX-SEC-01` | `server.js` `extractAuthToken` (`970-993`), `resolveStaffSession` (`955-964`), `verifyStaffPin` (`3571-3589`), `2631-2652` | `verifyStaffPin` returns JSON Bearer token only; Staff SSE accepts `?token=`/`Bearer` only. | Set `cwp_stf_sess` (`HttpOnly; SameSite=Lax; Secure`) + `cwp_stf_csrf`; resolve cookie OR transitional Bearer; keep Bearer compat through `Ph1D` (`client switch`) until `Ph9`. | `AUTH-PH1A` | **Yes** | `T-STF-DUAL` | Both `cwp_stf_sess`+CSRF and transitional Bearer pass all Staff routes. | Safe additive compatibility fixes permitted without dropping auth. |
| **5** | **Central auth & CSRF gate** | `S-03` | `server.js` (`2578-2627, 3491, 3925-4032, 4075-4263, 6829, 6963, 8800-9048, 10325`) | `adminProtectedActions` (`4239-4301`) misses `10` finance routes (`8800-9048`), `6` attendance routes (`3925-4032`), tracking (`6829, 6963`), `cancelSpecialJob` (`10325`), `logoutAdmin` (`3491`), `/api/admin-push/*` POSTs (`2578-2627`), plus Staff cookies. Also enforce superadmin (`saveBusinessUnit`) & BU checks (`saveReceivingAccount`, `reversePaymentAllocation`) (`S-07`). | Replace scattered post-hoc checks with ONE central pre-dispatch policy gate classifying every REST & `POST /api` action (`§4`, `§5`). Enforce `'superadmin'` + `checkAdminBusinessUnitAccess` on finance routes (`S-07`). | `AUTH-PH1A` | **Yes** | `T-SEC-S03`, `T-SEC-S07` | `100%` of cookie-auth mutations without `X-CSRF-Token` return `403`; cross-BU/non-superadmin finance writes return `403`. | Forward-fix only; zero prod CSRF bypass flags. |
| **6** | **Staff job, vehicle, route & capability ownership** | `S-02` | `offlineSyncService.js` `processCompletionBatch` (`14-124`); `server.js` `recordDailyCleanWithPhoto` (`6109-6275`), `enroll/start/upload/complete/fail/cancelSpecialJob` | `syncCompletions` omits capability check (`jobId`) & skips both ownership and `can_dcc` (`vehicleId`); `recordDailyCleanWithPhoto:6237` bypasses check if `!existingDaily && !activeStop`. | Enforce `assigned_staff_id` OR active `route_stops` / active cover assignment + `staffCapabilityService` + BU match on every job & DCC punch. Always fail closed (`403`) on `6237`. | `AUTH-PH1A` | **Yes** | `T-SEC-S02` | Unassigned or non-capable staff completions fail `100%` with `403` / rejected batch item. | Forward-fix only. |
| **7** | **Customer PII access restriction** | `S-04` | `server.js` `GET /api/customers` (`2709-2731`) | Permits `staffSess` (`2711`) to dump all customer PII/vehicles/financial notes & leaks cache/fallback on DB failure (`2724`). | Restrict `GET /api/customers` strictly to `adminSess` (`403` for Staff); fail closed (`500`) on DB error; staff read only assigned stops/jobs via `getStaffData`. | `AUTH-PH1A` | **Yes** | `T-SEC-S04` | Staff token calling `GET /api/customers` receives `403`; zero customer PII returned. | Forward-fix only. |
| **8** | **Location ping ownership** | `S-10` | `server.js` `respondToLocationPing` (`6869-6910`) | Checks `payload.staffId` (`6882`) but does not verify `payload.pingId` belongs to `staffSess.staffId` (`6889`). | Verify ping row ownership (`staff_id = staffSess.staffId`) inside DB/repo before responding (`403` on mismatch). | `AUTH-PH1A` | **Yes** | `T-SEC-S10` | Staff A submitting Staff B's `pingId` receives `403`. | Forward-fix only. |
| **9** | **Upload/download auth & KYC persistence** | `S-08` / `WF-A7-01` | `server.js` (`269-320, 2494-2510, 2895-2926, 5082-5228, 9185, 9935, 10065, 10124`); `adminService.js` (`1946-2220`) | Public `/uploads/*` downloads (`2494`); no magic-byte or byte-size validation; `server.js:5213-5228` omits all 5 KYC docs/numbers when calling `adminService.saveStaffMember`. | Gate `/uploads/*` behind authenticated Admin/authorized proof session (KYC Admin-only); validate JPEG/PNG/WEBP/PDF magic bytes & `<=5MB` ceiling; populate `staff.documents JSONB` (`0` DDL). *(Binary durability decided under `OPS-P1A-UPLOAD`.)* | `AUTH-PH1A` + `OPS-P1A-UPLOAD` | **Yes** | `T-SEC-S08` | Anon `GET /uploads/*` -> `401`; non-Admin KYC fetch -> `403`; fake magic bytes -> `400`; KYC persisted in Postgres. | Forward-fix only. |
| **10** | **Maps & Indic API auth** | `S-11` | `server.js` `getMapsConfig` (`6954-6960`), `POST /api/indic/transliterate*` (`2942-3010`), `GET /api/admin/job-applications` (`2929-2939`) | `getMapsConfig` leaks `GOOGLE_MAPS_API_KEY` unauth; `/api/indic/*` proxies `10MB` unauth; `/api/admin/job-applications` skips auth in `NODE_ENV==='test'` (`2932`). | Require `adminSess \|\| staffSess` on `getMapsConfig` & `/api/indic/*` (`64KB` limit + cookie CSRF); remove `NODE_ENV !== 'test'` bypass on `2932`. | `AUTH-PH1A` | **Yes** | `T-SEC-S11` | Anonymous callers to Maps/Indic/job-applications receive `401`. | Forward-fix only. |
| **11** | **SSE token transport** | `S-12` / `UX-SEC-01` | `server.js` `/api/admin-realtime-stream` (`2514-2552`), `/api/staff-ping-stream` (`2631-2682`) | Both accept `?token=` in query string (proxy/log leakage). | Reject URL `?token=` on Admin SSE immediately (`401`; require `cwp_adm_sess` cookie or `Bearer` header); accept `cwp_stf_sess` cookie on Staff SSE (`?token=` deprecated until `Ph1D`/`Ph9`). | `AUTH-PH1A` | **Yes** | `T-SEC-S12` | Admin SSE `?token=...` without cookie/header returns `401`. | Forward-fix only. |
| **12** | **CORS exact-origin allowlist** | `S-14` | `server.js` (`2135-2157`) | Prod checks `.endsWith('railway.app')` & `.includes('localhost')` with `Credentials: true`, and `*` when `Origin` empty. | Require explicit `ALLOWED_ORIGINS` (`https://...`, zero `*` / wildcards); in prod fail closed on invalid/empty env or non-allowlisted `Origin` (zero `Allow-Origin` / `Credentials` headers). | `AUTH-PH1A` + **`OPS-P1A-CORS`** | **Yes** | `T-SEC-S14` | Evil subdomain (`evilrailway.app`) receives no `Access-Control-Allow-Origin`; empty `ALLOWED_ORIGINS` fails closed. | Add missing legit origin cleanly; never add wildcards. |
| **13** | **Admin & Staff logout / revocation** | `S-03` / `UX-SEC-01` | `server.js` `logoutAdmin` (`3491-3518`), `logoutStaff` (`3686-3695`), `adminSecurityService` | `logoutAdmin` is outside CSRF (`4075`); `logoutStaff` clears token without clearing `cwp_stf_sess` / `cwp_stf_csrf` cookies. | Require CSRF on cookie-auth `logoutAdmin` & `logoutStaff`; revoke DB (`auth_sessions`) + memory sessions + expire `HttpOnly` & CSRF cookies (`Max-Age=0`). | `AUTH-PH1A` | **Yes** | `T-LOGOUT` | Re-using cookie/Bearer post-logout returns `401`. | Forward-fix only. |
| **14** | **Admin/Staff security audit logging** | `OBS-01..04` *(Security Attribution)* | `server.js` (`4895, 5194`), `adminSecurityService.logSecurityEvent` (`495+`), `auditLogsRepo.js` (`7-34`) | `saveStaffMember` (`5194`) & `revealStaffPin` (`4895`) hardcode `changedBy: 'admin'`; Staff auth/admin mutations lack consistent real actor & IP attribution. | Log `adminSess.username` (never hardcoded `'admin'`) on staff KYC/PIN/session security events & `adminSecurityService.logSecurityEvent`. *(General payment/booking TX `.catch` cleanup sits in `Ph1B`.)* | `AUTH-PH1A` | **Yes** | `T-OBS-SEC` | `audit_logs` & `admin_security_events` record authenticated username (`!= 'admin'` alias when named user acts). | Forward-fix only. |

**Strict Phase Boundary Exclusion Table:**
- **Phase 1B (NOT 1A):** Booking price authority (`S-06`), `createBooking`/`updateBooking`/`cancelAndSettle` `due_amount`/`paid_amount`/`payment_status` fixes (`FIN-D1-01`), `SAVEPOINT`/`.catch` entitlement rollback fixes (`R-06`), `offlineSyncService` `consumeReservedCredit` deduction (`45-98`), `catalogRepo` guard (`R-02`), `getPackages` `500` error, `scheduleDCCMissed` + `autoVerifyServiceJobs` cron repairs (`OBS-01..04`).
- **Phase 1C (NOT 1A):** `DROP COLUMN display_pin`, `service_jobs.client_mutation_id`, `001`–`048`/`049` migration parity, `migrate.js` advisory lock & checksum guard, `lib/startupSafety.js:91`, historical `₹300` / `49` `NULL` BU backfill.
- **Phase 1D (NOT 1A):** Updating `staff-portal.js` client wrapper to use cookies + CSRF (`credentials: 'same-origin'`), `v2-see-addons.js` `saveAddon`, `"Mark Leave"`, public `home.js` copy.
- **Phase 2 (NOT 1A):** `auth_rate_limits` PostgreSQL store (`S-13`), 6-tier city/zone RBAC (`D-17`), `subscriptions` (`19` rows) reconciliation (`OBS-Q1-LEG`), `local_data.json` retirement (`ADR-03`).

---

## 4. Complete Dispatcher & Route Inventory (`100%` Coverage of `server.js`)

*(Every endpoint/action verified directly from `server.js` lines `2163–10488`: `175` unique `POST /api` action keys + all REST/SSE/Push/Upload routes.)*

### 4.1 REST, Push, SSE, Upload & Public Routes
| Route | Method | Source Line(s) | Actor | Auth Req. (`Ph1A`) | Authorization (`Ph1A`) | CSRF Req. (`Ph1A`) | BU Scope | Audit Req. | Target Phase | Test ID |
|---|---|---|---|---|---|---|---|---|---|---|
| `/health`, `/healthz`, `/ping`, `/api/cloudinary-status`, `/robots.txt`, `/sitemap*`, manifests, SWs, `/offline.html`, static JS/CSS/fonts/images/logos | `GET` | `2163–2488` | Public | None (Intentional Public) | N/A | Exempt (Safe GET) | N/A | No | Exempt | Existing |
| `/uploads/*` | `GET` | `2494-2510` | Admin / Staff | **Admin/Staff session** | **Admin-only for KYC paths**; Admin OR assigned job owner for proof photos | Exempt (GET) | `Ph2` | Security/access log rec (`Ph2`) | **1A** | `T-SEC-S08` |
| `/api/admin-realtime-stream` | `GET` (SSE) | `2514-2552` | Admin | `adminSess` (Cookie or Bearer header; **reject `?token=`**) | Admin | Exempt (GET) | `Ph2` | No | **1A** | `T-SEC-S12` |
| `/api/admin-push/vapid-public-key` | `GET` | `2566-2576` | Admin | `adminSess` | Admin | Exempt (GET) | `Ph2` | No | Exempt | Existing |
| `/api/admin-push/subscribe`, `/unsubscribe`, `/test`, `/announce` | `POST` | `2578-2627` | Admin | `adminSess` | Admin | **Required (Cookie CSRF)** | `Ph2` | Yes (`announce`) | **1A** | `T-SEC-S03` |
| `/api/staff-ping-stream` | `GET` (SSE) | `2631-2682` | Staff / Admin | `cwp_stf_sess` cookie OR transitional Bearer (`?token=` deprecated to `Ph1D`/`Ph9`) | `staffId === staffSess.staffId` (`2642`) | Exempt (GET) | `Ph2` | No | **1A -> 1D -> 9** | `T-STF-DUAL` |
| `/api/staff` | `GET` | `2685-2706` | Public (Legacy) / Auth | Sanitized minimal DTO (`Ph1A` check whether unused; confirmed unused by `staff-portal.js`) | Non-PII public DTO | Exempt (GET) | N/A | No | **1A** (audit) | `T-SEC-S04` |
| `/api/customers` | `GET` | `2709-2731` | Admin | **`adminSess` ONLY (`403` Staff)** | Admin | Exempt (GET) | `Ph2` | No | **1A** | `T-SEC-S04` |
| `/api/leads` | `GET` | `2734-2755` | Admin | `adminSess` (fail closed on DB fail) | Admin | Exempt (GET) | `Ph2` | No | **1A** | `T-SEC-ADMIN` |
| `/api/public/homepage-config` | `GET` | `2758-2765` | Public | None (Intentional Public) | Public rates/config only | Exempt (GET) | N/A | No | Exempt | Existing |
| `/api/admin/homepage-config` | `PUT`/`POST` | `2768-2815` | Admin | `adminSess` | Admin | **Required (`2775`)** | Global/BU | Recommended (`Ph1B`) | **1A** | `T-SEC-S03` |
| `/api/leads`, `/api/public/book` | `POST` | `2818-2892` | Public | Public exempt | 10-digit mobile + validation | **Exempt (Public lead)** | Default | Lead created | Public | Existing |
| `/api/careers/apply` | `POST` | `2895-2926` | Public | Public exempt | Enforce magic-byte & size limit on `fileData` | **Exempt (Public career)** | N/A | App created | **1A** | `T-SEC-S08-APP` |
| `/api/admin/job-applications` | `GET` | `2929-2939` | Admin | `adminSess` (**remove `NODE_ENV!=='test'` skip at `2932`**) | Admin | Exempt (GET) | `Ph2` | No | **1A** | `T-SEC-ADMIN` |
| `/api/indic/transliterate`, `/transliterate-customer` | `POST` | `2942, 2982` | Admin / Staff | **`adminSess \|\| staffSess`** | `64KB` payload limit | **Required (Cookie CSRF)** | N/A | No | **1A** | `T-SEC-S11` |
| `/api/staff-sequence` | `GET` | `3013-3048` | Admin | `adminSess` | Admin | Exempt (GET) | `Ph2` | No | Exempt | Existing |
| `/api/staff-data` | `GET` | `3050-3155` | Staff | `staffSess` (`cwp_stf_sess` OR Bearer) | Self-scoped jobs/stops (`status==='Active'`) | Exempt (GET) | `Ph2` | No | **1A** | `T-STF-DUAL` |
| `/api/see/*` | `ALL` | `10476` | Disabled | `404 FEATURE_REMOVED` | Disabled | N/A | N/A | N/A | Disabled | Existing |

### 4.2 Complete Machine-Readable Inventory of All `175` `POST /api` Actions (`server.js:3157–10465`)
Legend: **`ProtLine`** = line inside `adminProtectedActions` (`4075-4197`, `-` if absent); **`ROLine`** = line inside `adminReadOnlyActions` (`4199-4237`, `-` if absent); **`HandlerLine`** = line in dispatcher (`-` if dead); **`CSRF(1A)`**: `Exempt(Login)` / `Exempt(Pub-RO)` / `Exempt(Adm-RO)` / `Exempt(Stf-RO)` / `Req(Cookie)` (centralized gate).

```text
action | protLine | roLine | handlerLine | actor | auth | authz_Ph1A | csrf_Ph1A | buScope | audit | phase | testId
getAdminCaptcha | - | - | 3183 | Public | Pre-auth | Rate-limited | Exempt(Login) | - | SecurityEvt | 1A | Existing
verifyAdminPassword | - | - | 3204 | Public | Pre-auth | No auto-superadmin; active admin only (S-01) | Exempt(Login) | - | SecurityEvt | 1A | T-SEC-S01
verifyStaffPin | - | - | 3521 | Public | Pre-auth | Active staff + scrypt only; no appState fallback (S-09); set stf cookies | Exempt(Login) | - | SessionLog | 1A | T-SEC-S09,T-STF-DUAL
logoutAdmin | - | - | 3491 | Admin | AdminSess | Revoke DB+mem session & clear cookies | Req(Cookie) | - | SecurityEvt | 1A | T-LOGOUT,T-SEC-S03
logoutStaff | - | - | 3686 | Staff | StaffSess | Revoke DB+mem session & clear stf cookies | Req(Cookie) | - | SessionLog | 1A | T-LOGOUT,T-STF-DUAL
verifyAdminSession | 4076 | 4200 | 4265 | Admin | AdminSess | Active admin + ensure CSRF cookie | Exempt(Adm-RO) | - | No | 1A | Existing
getStaffData | - | - | 3700 | Staff | StaffSess | Self staffId + active check | Exempt(Stf-RO) | Ph2 | No | 1A | T-STF-DUAL
getStaffServiceHistory | - | - | 3816 | Staff | StaffSess | Self staffId + active check | Exempt(Stf-RO) | Ph2 | No | 1A | T-STF-DUAL
getStaffAttendanceStatus | - | - | 3855 | Staff | StaffSess | Self staffId + active check | Exempt(Stf-RO) | Ph2 | No | 1A | T-STF-DUAL
submitStaffCheckIn | - | - | 3872 | Staff | StaffSess | Self staffId + status='Active' | Req(Cookie) | Ph2 | AttendLog | 1A | T-STF-DUAL,T-SEC-S03
submitStaffCheckOut | - | - | 3898 | Staff | StaffSess | Self staffId + status='Active' | Req(Cookie) | Ph2 | AttendLog | 1A | T-STF-DUAL,T-SEC-S03
adminResolveMapsUrl | - | - | 3925 | Admin | AdminSess | Central gate (was outside 4075!) | Req(Cookie) | Ph2 | No | 1A | T-SEC-S03
adminGetAttendanceLocations | - | - | 3941 | Admin | AdminSess | Central gate (was outside 4075!) | Exempt(Adm-RO) | Ph2 | No | 1A | T-SEC-S03
adminSaveAttendanceLocation | - | - | 3957 | Admin | AdminSess | Central gate (was outside 4075!) | Req(Cookie) | Ph2 | AuditRec | 1A | T-SEC-S03
adminDeleteAttendanceLocation | - | - | 3974 | Admin | AdminSess | Central gate (was outside 4075!) | Req(Cookie) | Ph2 | AuditRec | 1A | T-SEC-S03
adminGetStaffAttendance | - | - | 3990 | Admin | AdminSess | Central gate (was outside 4075!) | Exempt(Adm-RO) | Ph2 | No | 1A | T-SEC-S03
adminUpdateAttendanceStatus | - | - | 4011 | Admin | AdminSess | Central gate (was outside 4075!) | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
getStaffList | - | - | 4035 | Admin(or audit Pub) | Audit: Restrict to AdminSess\|\|StaffSess if unused pre-login | Sanitized DTO | Exempt(RO) | Ph2 | No | 1A | T-SEC-S04
getStaffSequence | 4130 | 4214 | 4304 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
saveStaffSequence | 4131 | - | 4338 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | RouteSeq | 1A | T-SEC-S03
resetStaffSequence | 4132 | - | 4374 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | RouteSeq | 1A | T-SEC-S03
getAllCustomers | 4077 | 4201 | 4402 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
getLeads | 4078 | 4203 | 4410 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
lookupPhoneMatch | 4080 | - | 4417 | Admin | AdminSess | Admin (**add to RO list if read-only**) | Exempt(Adm-RO*) | Ph2 | No | 1A | Existing
convertLead | 4079 | - | 4463 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
addLeadNote | 4081 | - | 4520 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
updateLeadStage | 4084 | - | 4558 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
updateLead | 4085 | - | 4598 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
saveLead | 4082 | - | 5653,5661 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
deleteLead | 4083 | - | 6008 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
resetStaffPin | 4127 | - | 4719 | Admin | AdminSess | Drop display_pin write (S-09) | Req(Cookie) | Ph2 | SecurityEvt+Audit | 1A | T-SEC-S09
unlockStaff | 4128 | - | 4775 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | SecurityEvt | 1A | T-SEC-S03
revealStaffPin | 4133 | - | 4842 | Admin | AdminSess | **DISABLED -> 410 Gone (S-09)** | Req(Cookie) | - | RejectLog | 1A | T-SEC-S09
saveStaffMember | 4124 | - | 4933 | Admin | AdminSess | Magic-byte KYC + pass docs to DB + real actor (S-08) | Req(Cookie) | Ph2 | Audit(real) | 1A | T-SEC-S08,T-OBS-SEC
toggleStaffActive | 4126 | - | 5331 | Admin | AdminSess | Admin (real actor) | Req(Cookie) | Ph2 | Audit(real) | 1A/1D | T-SEC-S03
deleteStaffMember | 4125 | - | 5369 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
toggleCustomerActive | 4123 | - | - | **DEAD** | - | **Prune dead key from adminProtectedActions** | - | - | - | 1A | Cleanup
getAdminSecurityOverview | 4190 | 4236 | 5412 | Admin | AdminSess | Admin | Exempt(Adm-RO) | - | No | Exempt | Existing
renameAdminDevice | 4191 | - | 5487 | Admin | AdminSess | Admin | Req(Cookie) | - | SecurityEvt | 1A | T-SEC-S03
revokeAdminDevice | 4192 | - | 5500 | Admin | AdminSess | Admin | Req(Cookie) | - | SecurityEvt | 1A | T-SEC-S03
revokeOtherAdminDevices | 4193 | - | 5531 | Admin | AdminSess | Admin | Req(Cookie) | - | SecurityEvt | 1A | T-SEC-S03
logoutAdminSession | 4194 | - | 5553 | Admin | AdminSess | Admin | Req(Cookie) | - | SecurityEvt | 1A | T-SEC-S03
logoutOtherAdminSessions | 4195 | - | 5597 | Admin | AdminSess | Admin | Req(Cookie) | - | SecurityEvt | 1A | T-SEC-S03
logoutAllAdminSessions | 4196 | - | 5624 | Admin | AdminSess | Admin | Req(Cookie) | - | SecurityEvt | 1A | T-SEC-S03
saveCustomer | 4086 | - | 5653 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
updateCustomer | 4121 | - | 5814 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
backfillHindi | 4189 | - | 5969 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | No | 1A | T-SEC-S03
deleteCustomer | 4122 | - | 6008 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
syncCompletions | - | - | 6045 | Staff | StaffSess | **Ph1A:** Active + capability + route/job ownership (S-02); **Ph1B:** TX consume | Req(Cookie) | Ph2 | Yes | 1A/1B | T-SEC-S02,T-INV-TXN
getAuditLogs | 4147 | 4219 | 6089 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
recordDailyCleanWithPhoto | - | - | 6109 | Staff | StaffSess | **Ph1A:** Fix 6237 bypass + magic bytes + active stop/cover (S-02/S-08) | Req(Cookie) | Ph2 | Yes | 1A | T-SEC-S02,T-SEC-S08
getDailyCleanReports | 4134 | 4215 | 6415 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
updateDailyCleanReportStatus | 4136 | - | 6529 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
deleteDailyCleanReport | 4137 | - | 6610 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
cleanAndSyncStaff | 4129 | - | 6668 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | SyncLog | 1A | T-SEC-S03
recordStaffHeartbeat | - | - | 6683 | Staff | StaffSess | Self staffId + active check | Req(Cookie) | Ph2 | TrackEvt | 1A | T-STF-DUAL
recordStaffLocationHeartbeat | - | - | 6683 | Staff | StaffSess | Self staffId + active check | Req(Cookie) | Ph2 | TrackEvt | 1A | T-STF-DUAL
getStaffTrackingSummary | - | - | 6759 | Admin | AdminSess | Central gate | Exempt(Adm-RO) | Ph2 | No | 1A | T-SEC-S03
getStaffTrackingData | - | - | 6759 | Admin | AdminSess | Central gate | Exempt(Adm-RO) | Ph2 | No | 1A | T-SEC-S03
getStaffMovementHistory | - | - | 6788 | Admin | AdminSess | Central gate | Exempt(Adm-RO) | Ph2 | No | 1A | T-SEC-S03
pingStaffLocation | - | - | 6829 | Admin | AdminSess | **Central gate (was missing CSRF!)** | Req(Cookie) | Ph2 | PingLog | 1A | T-SEC-S03
requestStaffLocationPing | - | - | 6829 | Admin | AdminSess | **Central gate (was missing CSRF!)** | Req(Cookie) | Ph2 | PingLog | 1A | T-SEC-S03
respondToLocationPing | - | - | 6869 | Staff | StaffSess | **Verify pingId belongs to staffSess (S-10)** | Req(Cookie) | Ph2 | PingLog | 1A | T-SEC-S10
respondStaffLocationPing | - | - | 6869 | Staff | StaffSess | **Verify pingId belongs to staffSess (S-10)** | Req(Cookie) | Ph2 | PingLog | 1A | T-SEC-S10
getPendingStaffPings | - | - | 6913 | Staff | StaffSess | Self staffId (`6924`) | Exempt(Stf-RO) | Ph2 | No | 1A | T-STF-DUAL
checkStaffLocationPing | - | - | 6913 | Staff | StaffSess | Self staffId (`6924`) | Exempt(Stf-RO) | Ph2 | No | 1A | T-STF-DUAL
getMapsConfig | - | - | 6954 | Admin/Staff | **Require AdminSess\|\|StaffSess (was NONE! S-11)** | Key protected | Exempt(RO) | - | No | 1A | T-SEC-S11
acknowledgeTrackingAlert | - | - | 6963 | Admin | AdminSess | **Central gate (was missing CSRF!)** | Req(Cookie) | Ph2 | TrackAck | 1A | T-SEC-S03
getStaffTrackingEvents | - | - | 6988 | Admin | AdminSess | Central gate | Exempt(Adm-RO) | Ph2 | No | 1A | T-SEC-S03
assignSpecialJob | 4139 | - | 7013 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
getDashboardSummary | 4135 | 4216 | 7060 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
getSpecialJobs | 4138 | 4217 | 7114 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
reassignSpecialJob | 4140 | - | 7156 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
assignDailyCleanCustomer | 4142 | - | 7207 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
unassignDailyCleanCustomer | 4143 | - | 7244 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
getDailyCleanAssignments | 4144 | 4218 | 7277 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
assignCustomerService | 4145 | - | 7306 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
stopCustomerService | 4146 | - | 7336 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
getServiceCatalog | - | - | 7366 | Public/Auth | Static safe catalog metadata | None | Exempt(Pub-RO) | - | No | Exempt | Existing
getServices | 4094 | 4204 | 7382 | Admin | AdminSess | Admin | Exempt(Adm-RO) | - | No | Exempt | Existing
saveService | 4095 | - | 7393 | Admin | AdminSess | Admin | Req(Cookie) | - | AuditYes | 1A | T-SEC-S03
deleteService | 4096 | - | 7531 | Admin | AdminSess | Admin | Req(Cookie) | - | AuditYes | 1A | T-SEC-S03
savePackage | 4097 | - | 7413 | Admin | AdminSess | **Ph1B:** Guard active quota mutations (R-02) | Req(Cookie) | - | AuditYes | 1B | T-CAT-R02
deletePackage | 4098 | - | 7547 | Admin | AdminSess | **Ph1B:** Block if referenced by bookings (409) | Req(Cookie) | - | AuditYes | 1B | T-CAT-R02
getSolarPricingTiers | 4099 | 4207 | 7432 | Admin | AdminSess | Admin | Exempt(Adm-RO) | - | No | Exempt | Existing
saveSolarPricingTier | 4100 | - | 7443 | Admin | AdminSess | Admin | Req(Cookie) | - | AuditYes | 1A | T-SEC-S03
deleteSolarPricingTier | 4101 | - | 7563 | Admin | AdminSess | Admin | Req(Cookie) | - | AuditYes | 1A | T-SEC-S03
getAddons | 4102 | 4208 | 7469 | Admin | AdminSess | Admin | Exempt(Adm-RO) | - | No | Exempt | Existing
saveAddon | 4103 | - | 7480 | Admin | AdminSess | Admin | Req(Cookie) | - | AuditYes | 1A | T-SEC-S03
deleteAddon | 4104 | - | 7579 | Admin | AdminSess | Admin | Req(Cookie) | - | AuditYes | 1A | T-SEC-S03
getAdminSettings | 4105 | 4209 | 7499 | Admin | AdminSess | Admin | Exempt(Adm-RO) | - | No | Exempt | Existing
saveAdminSettings | 4106 | - | 7513 | Admin | AdminSess | Admin | Req(Cookie) | - | AuditYes | 1A | T-SEC-S03
getCustomerProfile | 4087 | 4202 | 7595 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
saveCustomerLocation | 4088 | - | 7633 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
deleteCustomerLocation | 4089 | - | 7712 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
saveVehicle | 4090 | - | 7742 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
deleteVehicle | 4091 | - | 7809 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
saveSolarInstallation | 4092 | - | 7830 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
deleteSolarInstallation | 4093 | - | 7886 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
createTempRouteAssignment | 4116 | - | 7907 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
endTempRouteAssignment | 4117 | - | 7971 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
getTempRouteAssignments | 4118 | 4212 | 8005 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
generateDccDailyJobs | 4119 | - | 8039 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | JobLog | 1A | T-SEC-S03
getDccDailyJobs | 4120 | 4213 | 8056 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
enrollSpecialJob | - | - | 8075 | Staff/Admin | StaffSess\|\|AdminSess | Assigned staffId + active (`8093`) | **Req(Cookie)** | Ph2 | AuditYes | 1A | T-SEC-S03,T-STF-DUAL
verifySpecialJob | 4115 | - | 8126 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
getPackageCatalog | - | 4206 | 8164 | Public/Admin | Intent Public Catalog (**remove from adminReadOnlyActions or confirm public**) | Public RO | Exempt(Pub-RO) | - | No | 1B(`500`) | T-OBS-01
getPackages | - | 4205 | 8164 | Public/Admin | Same as getPackageCatalog; **Ph1B returns 500 on DB error** | Public RO | Exempt(Pub-RO) | - | No | 1B(`500`) | T-OBS-01
getCustomerPackages | 4151 | 4220 | 8176 | Admin | AdminSess | Legacy pkg view | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
sellCustomerPackage | 4148 | - | 8182 | Admin | AdminSess | Legacy pkg write (deprecate/guard) | Req(Cookie) | Ph2 | AuditYes | 1A/2 | T-SEC-S03
redeemPackageEntitlement | 4149 | - | 8188 | Admin | AdminSess | Legacy pkg write | Req(Cookie) | Ph2 | AuditYes | 1A/2 | T-SEC-S03
cancelCustomerPackage | 4150 | - | 8194 | Admin | AdminSess | Legacy pkg write | Req(Cookie) | Ph2 | AuditYes | 1A/2 | T-SEC-S03
getPackageRedemptionHistory | 4152 | 4221 | 8200 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
getBookings | 4107 | 4210 | 8207 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
getAllBookings | 4108 | 4211 | 8207 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
updateBooking | 4110 | - | 8219 | Admin | AdminSess | **Ph1B:** Block paymentStatus & recalc due_amount | Req(Cookie) | Ph2 | AuditYes | 1B | T-FIN-UPDATE
createBooking | 4109 | - | 8546 | Admin | AdminSess | **Ph1B:** DB prices, init due_amount & BU | Req(Cookie) | Ph2 | AuditYes | 1B | T-FIN-CREATE,T-SEC-S06
getBookingCancellationPreview | 4112 | - | 8741 | Admin | AdminSess | Admin (**add to RO list if safe GET semantics**) | Exempt(Adm-RO*) | Ph2 | No | 1A | Existing
cancelAndSettleBooking | 4113 | - | 8759,8768,8771 | Admin | AdminSess | **Ph1B:** Fix waive due_amount & block phantom paid | Req(Cookie) | Ph2 | AuditYes | 1B | T-FIN-300-WAIVE
cancelBooking | 4111 | - | 8759,10325 | Admin/Staff | AdminSess (or Staff at 10325 fallthrough) | Clarify Staff vs Admin path (`4111` blocks Staff anyway!) | Req(Cookie) | Ph2 | AuditYes | 1A/1B | T-FIN-300-WAIVE
getFinanceBootstrap | - | - | 8800 | Admin | AdminSess | Central gate + BU access (`8808`) | Exempt(Adm-RO) | Req (`S-07`) | No | 1A | T-SEC-S07
saveBusinessUnit | - | - | 8825 | Admin | AdminSess | **Require role==='superadmin' (S-07)** | **Req(Cookie)** | Global | AuditRec | 1A | T-SEC-S07,T-SEC-S03
saveReceivingAccount | - | - | 8852 | Admin | AdminSess | **Enforce BU access (`checkAdminBusinessUnitAccess` S-07)** | **Req(Cookie)** | Req (`S-07`) | AuditRec | 1A | T-SEC-S07,T-SEC-S03
getPayments | - | - | 8878 | Admin | AdminSess | BU access enforced | Exempt(Adm-RO) | Req (`S-07`) | No | 1A | T-SEC-S07
getPaymentDetails | - | - | 8906 | Admin | AdminSess | BU access enforced | Exempt(Adm-RO) | Req (`S-07`) | No | 1A | T-SEC-S07
recordPayment | - | - | 8935 | Admin/Staff | AdminSess\|\|StaffSess | Admin BU check (`8943`); Staff sets `pending_verification` | **Req(Cookie)** | Req (`S-07`) | PaymentTX | 1A/1B | T-SEC-S03,T-OBS-AUDIT
verifyStaffPayment | - | - | 8963 | Admin | AdminSess | BU access checked (`8971`) | **Req(Cookie)** | Req (`S-07`) | PaymentTX | 1A/1B | T-SEC-S03,T-OBS-AUDIT
allocatePayment | - | - | 8986 | Admin | AdminSess | BU access checked (`8997`) + remove non-UUID bypass (`paymentsRepo:165`) | **Req(Cookie)** | Req (`S-07`) | PaymentTX | 1A/1B | T-SEC-S03,T-SEC-S07
reversePaymentAllocation | - | - | 9009 | Admin | AdminSess | **Enforce BU access check BEFORE reverseAllocation (S-07)** | **Req(Cookie)** | Req (`S-07`) | PaymentTX | 1A/1B | T-SEC-S07,T-SEC-S03
correctOrReversePayment | - | - | 9027 | Admin | AdminSess | BU access checked (`9037`) | **Req(Cookie)** | Req (`S-07`) | PaymentTX | 1A/1B | T-SEC-S03
createServiceJob | 4114 | - | 9051 | Admin | AdminSess | **Already protected at `4114`!** | Req(Cookie) | Ph2 | JobLog | 1A/1B | T-SEC-S03
createServiceBooking | 4153 | - | 9170 | Admin | AdminSess | **Ph1A:** magic-byte check on afterPhotos (`9185`); **Ph1B:** atomic TX | Req(Cookie) | Ph2 | AuditYes | 1A/1B | T-SEC-S08,T-INV-TXN
getEligiblePackagesForBooking | 4159 | 4222 | 9216 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
getCustomerServiceJobs | 4160 | 4223 | 9236 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
rescheduleServiceJob | 4154 | - | 9254 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
getDueConsumables | 4157,4163 | 4226 | 9283 | Admin | AdminSess | Deduplicate `4157/4163` | Exempt(Adm-RO) | Ph2 | No | 1A | Cleanup
bulkScheduleConsumables | 4158 | - | 9297 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | JobLog | 1A | T-SEC-S03
getConsumablesWatchlist | 4156,4162 | 4225 | 9319 | Admin | AdminSess | Deduplicate `4156/4162` | Exempt(Adm-RO) | Ph2 | No | 1A | Cleanup
getCustomerTimeline | 4155,4161 | 4224 | 9333 | Admin | AdminSess | Deduplicate `4155/4161` | Exempt(Adm-RO) | Ph2 | No | 1A | Cleanup
failServiceJob / failServiceBooking / failSpecialJob (`3`) | - | - | 9351 | Staff/Admin | StaffSess\|\|AdminSess | Assigned staffId (`9371`) + capability (`1A`); atomic release (`1B`) | **Req(Cookie)** | Ph2 | AuditYes | 1A/1B | T-SEC-S03,T-INV-TXN
getCustomerDccDetails / getCustomerDccSubscriptions (`2`) | 4164,4165 | 4227,4228 | 9430 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
renewCustomerDccSubscription | 4166 | - | 9448 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
stopCustomerDccSubscription | 4167 | - | 9473 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
cancelCustomerDccSubscription | 4168 | - | 9495 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
getAllRoutes / getRoutes (`2`) | 4169,4170 | 4229,4230 | 9521 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
getRouteDetails | 4171 | 4231 | 9533 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
createRoute / updateRoute / setRouteStatus / deleteRoute (`4`) | 4172–4175 | - | 9546–9593 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
assignStaffToRoute / unassignStaffFromRoute (`2`) | 4176,4177 | - | 9608,9627 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
addStopToRoute / removeStopFromRoute / moveStopBetweenRoutes / reorderRouteStops / moveStopInRoute (`5`) | 4178–4182 | - | 9646–9724 | Admin | AdminSess | Admin | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
getUnassignedDccVehicles | 4183 | 4232 | 9744 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
getStaffRouteView / getStaffRouteWorklist (`2`) | - | - | 9756,9793 | Staff | StaffSess | Self staffId + active check | Exempt(Stf-RO) | Ph2 | No | 1A | T-STF-DUAL
getDailyRouteReconciliation | 4184 | 4233 | 9834 | Admin | AdminSess | Admin | Exempt(Adm-RO) | Ph2 | No | Exempt | Existing
getDesignationsList / getStaffHierarchy (`2`) | 4185,4188 | 4234,4235 | 9846,9884 | Admin | AdminSess | Admin | Exempt(Adm-RO) | - | No | Exempt | Existing
saveDesignation / deleteDesignation (`2`) | 4186,4187 | - | 9858,9871 | Admin | AdminSess | Admin | Req(Cookie) | - | AuditYes | 1A | T-SEC-S03
startSpecialJob | - | - | 9896 | Staff/Admin | StaffSess\|\|AdminSess | Assigned staffId + active + capability + photo magic bytes (`9935`) | **Req(Cookie)** | Ph2 | AuditYes | 1A | T-SEC-S02,T-SEC-S08
uploadSpecialJobProofPhotos | - | - | 10022 | Staff/Admin | StaffSess\|\|AdminSess | Assigned staffId + magic bytes (`10065`) | **Req(Cookie)** | Ph2 | No | 1A | T-SEC-S08,T-SEC-S02
completeSpecialJob / completeServiceBooking (`2`) | - | - | 10083 | Staff/Admin | StaffSess\|\|AdminSess | Assigned staffId + active + capability (`1A`); TX consume + audit (`1B`) | **Req(Cookie)** | Ph2 | AuditYes(TX) | 1A/1B | T-SEC-S02,T-INV-TXN
deleteSpecialJob | 4141 | - | 10273 | Admin | AdminSess | Admin (real actor) | Req(Cookie) | Ph2 | AuditYes | 1A | T-SEC-S03
cancelSpecialJob | - | - | 10325 | Staff/Admin | StaffSess\|\|AdminSess | **Add to CSRF gate (`Req(Cookie)`)!** Assigned staffId (`10347`); fix audit keys (`1B`: `10409`) | **Req(Cookie)** | Ph2 | AuditYes | 1A/1B | T-SEC-S03,T-OBS-01
```
*(Total accounted: `175` unique `POST /api` action keys = `174` implemented handlers + `1` dead `toggleCustomerActive`, plus all REST/SSE/Push/Static routes.)*

---

## 5. Central Authentication and CSRF Design (Pre-Dispatch Security Gate)

Instead of fragile inline checks and an incomplete `adminProtectedActions` array (`server.js:4075-4301`) whose rules can be skipped by handlers defined earlier (`3925`) or later (`8800`), Phase 1A replaces the top of `POST /api` + REST `/api/admin*` / `/api/indic/*` routing with **ONE declarative `ROUTE_SECURITY_POLICY` map executed BEFORE handler dispatch**:

1. **Declarative Policy Classes:**
   - `PUBLIC_PREAUTH` *(Explicitly narrow & audited — never blocks legitimate public flows)*: `POST /api/leads`, `POST /api/public/book`, `POST /api/careers/apply`, `GET /api/public/homepage-config`, `POST /api` actions: `getAdminCaptcha`, `verifyAdminPassword`, `verifyStaffPin`, `getServiceCatalog`, `getPackageCatalog`, `getPackages` *(plus `GET` static/health/robots/sitemap)*.
   - `ADMIN_READ`: Requires `resolveAdminSession(token)` (`cwp_adm_sess` HttpOnly cookie or `Authorization: Bearer` header — **never `?token=`**). Rejects `401` on missing/expired/inactive admin; CSRF exempt (non-mutating read).
   - `ADMIN_WRITE` *(Includes `logoutAdmin`, all `adminSave*`/`delete*`, `10` finance routes, `/api/admin-push/*` POSTs, `/api/admin/homepage-config`)*: Requires `ADMIN_READ` **PLUS** when `authMethod === 'cookie'`, requires `crypto.timingSafeEqual(reqCookies[COOKIE_CSRF], req.headers['x-csrf-token'])` (`403` otherwise) **AND** optional role/BU guard (`superadmin` on `saveBusinessUnit`; `checkAdminBusinessUnitAccess` on BU-bound finance writes).
   - `STAFF_READ`: Requires `resolveStaffSession(token)` (`cwp_stf_sess` HttpOnly cookie OR transitional Bearer during `Ph1A->Ph9` window), verifies `staff.is_active === true && status === 'Active'`; CSRF exempt (read-only).
   - `STAFF_WRITE` *(All Staff mutations + `logoutStaff`)*: Requires `STAFF_READ` **PLUS** when authenticated via `cwp_stf_sess` cookie, requires `timingSafeEqual(reqCookies[COOKIE_STF_CSRF], req.headers['x-csrf-token'])` (`403` on missing/mismatch); transitional Bearer requests remain CSRF-exempt because `Authorization` headers are not sent ambiently by browsers.
   - `DUAL_ADMIN_OR_STAFF`: Resolves `adminSess` first, then `staffSess`. Applies Admin CSRF when authenticated by `cwp_adm_sess`, or Staff CSRF when authenticated by `cwp_stf_sess`; then handler enforces resource ownership when acting as Staff (`assigned_staff_id === staffSess.staffId`).
2. **GET / HEAD / OPTIONS Handling:** Pre-flight `OPTIONS` runs strict `ALLOWED_ORIGINS` validation (`204` or omit credentials); `GET` endpoints `/api/admin-realtime-stream` (cookie/Bearer header only — `?token=` rejected `401`), `/api/staff-ping-stream` (cookie primary + `?token=` deprecated compatibility until `Ph1D`/`Ph9`), `/api/customers` (`ADMIN_READ` only — Staff `403`), `/api/leads` (`ADMIN_READ`), `/api/admin/job-applications` (`ADMIN_READ` unconditionally — remove `NODE_ENV !== 'test'`), `/uploads/*` (`ADMIN_READ` for KYC, `DUAL` owner check for job photos) enforce their guards deterministically before touching storage/SSE sockets.
3. **Standardized Error Responses:** `401 Unauthorized` (unauthenticated/expired), `403 Forbidden` (CSRF failed, insufficient role/BU, inactive staff, cross-staff IDOR, disallowed origin), `400 Bad Request` (invalid magic bytes / oversized upload / malformed input), `410 Gone` (`revealStaffPin`). Zero silent `200` on auth failure.

---

## 6. Staff Session Migration Plan (`Ph1A` -> `Ph1D` -> `Ph9`)

| Lifecycle Control | Phase 1A Specification (Zero Workforce Lockout) |
|---|---|
| **Cookies Issued on `verifyStaffPin`** | `cwp_stf_sess`: `HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000` (30d matching `STAFF_SESSION_TTL_MS`) + `Secure` when `adminSecurityService.isHttpsRequest(req)` is true.<br>`cwp_stf_csrf`: Non-`HttpOnly` (JS-readable for `Ph1D`), `Path=/; SameSite=Lax; Max-Age=2592000; Secure` (HTTPS). |
| **Railway HTTPS / Reverse Proxy** | `adminSecurityService.isHttpsRequest(req)` (`server.js:85-91`) inspects `x-forwarded-proto` / `x-forwarded-protocol`, which Railway sets to `https`. Verify in staging that `Secure` triggers behind Railway proxy so mobile Android Chrome/WebViews persist `SameSite=Lax; Secure` cookies seamlessly. |
| **Session Expiry & Revocation** | Validated in `auth_sessions` (`expires_at`, `revoked_at IS NULL`, `device_id` match) and `staff.is_active === true && status === 'Active'`. Deactivating staff or calling `resetStaffPin` / `logoutStaff` immediately revokes all active staff sessions in DB + memory AND emits `Set-Cookie` `Max-Age=0` on `logoutStaff`. |
| **Cached Legacy Staff PWA Compatibility** | Cached field tabs running current `public/js/staff-portal.js` (`localStorage`/`sessionStorage` Bearer `token` + `EventSource('/api/staff-ping-stream?...&token=...')`) continue working seamlessly during Phase 1A via transitional Bearer acceptance (`extractAuthToken` checks cookie first, then Bearer header, and Staff SSE accepts `?token=` strictly for Staff until `Ph1D`/`Ph9`). |
| **Phase 1D & Phase 9 Handoff** | **`Ph1D`:** Switch `staff-portal.js` to `credentials: 'same-origin'` + `X-CSRF-Token` header and `EventSource({ withCredentials: true })` (removing `?token=`). **`Ph9`:** Permanently disable `localStorage` tokens, POST body `staffToken`, URL `?token=`, and Bearer fallback on Staff routes. |

---

## 7. CORS Owner-Input Template (`OPS-P1A-CORS`)

> **BLOCKING REQUIREMENT:** Production rollout is **BLOCKED** until the owner supplies exact origin URLs below. Never invent Railway subdomains or permit `*` / suffix wildcards (`*.railway.app`) in production.

### Allowed Behavior Rules (`server.js:2135-2157`)
- **Required Origins:** Only exact `scheme://host[:port]` strings serving Admin V2, Staff PWA, and Public site.
- **Matching Rule:** Strict `Set.has(origin)` equality (never `.endsWith()` or `.includes()`).
- **Wildcard Rejection:** Boot validation fails closed if `NODE_ENV === 'production'` and `ALLOWED_ORIGINS` is empty, missing, unparseable, contains `*`, or uses `http://` for public hosts.
- **Missing Origin Header (`curl`/healthcheck/same-origin):** Do **NOT** emit `Access-Control-Allow-Origin: *`! Omit CORS headers for non-CORS/unmatched requests (and never emit `Access-Control-Allow-Credentials: true` on non-allowlisted origins).
- **Environment Separation:** Distinct `ALLOWED_ORIGINS` env vars on **Staging** Railway service vs **Production** Railway service.

```env
# === OWNER INPUT TEMPLATE — OPS-P1A-CORS (DO NOT GUESS) ===
# Provide comma-separated exact HTTPS origins for PRODUCTION (no trailing slashes, no wildcards):
ALLOWED_ORIGINS=

# Provide comma-separated exact HTTPS origins for STAGING (distinct from production):
STAGING_ALLOWED_ORIGINS=
```

---

## 8. Upload / KYC Owner-Decision Comparison (`OPS-P1A-UPLOAD`)

Both options below require **ZERO DB DDL** (metadata writes cleanly into existing `public.staff.documents JSONB` via `staffRepo.js:185, 240`), validate **JPEG/PNG/WEBP/PDF magic bytes** (`0xFFD8FF`, `0x89504E47`, `RIFF....WEBP`, `%PDF-`) and **`<= 5 MB` size limit** before persistence, and enforce **strict Admin-only access control** on KYC downloads:

| Evaluation Criterion | Option A: Private Cloudinary (`authenticated` / signed URLs) *(Recommended)* | Option B: Persistent Railway Volume + Authenticated `/uploads/*` Download Proxy |
|---|---|---|
| **KYC Confidentiality** | **Strong** if uploaded with `type: 'authenticated'` / `private` + short-lived signed delivery URLs generated exclusively for authenticated Admin sessions. *(Note: current `uploadToCloudinary` at `281` defaults to PUBLIC `secure_url` — must switch KYC calls to private mode!)* | **Strong** — files never live on a public CDN URL; served solely through `GET /uploads/*` gated by verified `adminSess` (rejecting anonymous `401` and Staff `403` for KYC paths). |
| **Redeployment Durability** | **100% Durable** (managed external object store; survives Railway container rebuilds automatically). | Requires mounting a **Railway Persistent Volume** at `UPLOADS_DIR` (without a mounted volume, container rebuilds wipe local uploads). |
| **File & Size Validation** | Magic-byte + `<= 5 MB` check runs in `server.js` **before** calling Cloudinary SDK (`281`). | Magic-byte + `<= 5 MB` check runs in `server.js` **before** `fs.writeFileSync` (`320`). |
| **`staff.documents` Compatibility** | Stores `{ assetType: 'cloudinary_private', publicId, docNumber, uploadedAt, uploadedBy }` cleanly in `staff.documents JSONB`. | Stores `{ assetType: 'local_protected', path: '/uploads/<safe_uuid_name>', docNumber, uploadedAt, uploadedBy }` cleanly in `staff.documents JSONB`. |
| **Owner Decision Required (`OPS-P1A-UPLOAD`)** | Confirm if Cloudinary account is active & supports authenticated assets, OR confirm persistent Railway volume mount for `/uploads`. | Same. |

---

## 9. Exact File & Function Change Plan (`Phase 1A` Only — Zero SQL / Zero Edits Executed Now)

| File | Function / Scope & Lines | Summary of Planned Code Change |
|---|---|---|
| `server.js` | CORS middleware (`2135-2157`) | Fail-closed exact `Set` validation against `ALLOWED_ORIGINS`; zero wildcards/substrings; no `*`. |
| `server.js` | Auth token / cookie helpers (`955-1000`, `3491-3695`) | Add `cwp_stf_sess` + `cwp_stf_csrf` cookie issuance/clearing/extraction keeping transitional Bearer compatibility; remove `appState.staffList` DB fallback; enforce cookie CSRF on `logoutAdmin` & `logoutStaff`. |
| `server.js` | Central `ROUTE_SECURITY_POLICY` (`2578-10465`) | Replace `adminProtectedActions` (`4075-4301`) with pre-dispatch gate covering ALL REST (`admin-push/*`, `indic/*`, `job-applications` removing test bypass `2932`, `/uploads/*`, SSEs removing Admin `?token=` `2520`) & ALL `174` `POST /api` actions (`cancelSpecialJob`, finance, attendance, tracking); prune dead `toggleCustomerActive` & duplicate entries; restrict `GET /api/customers` (`2709`) to `adminSess` only. |
| `server.js` | Finance handlers (`8825, 8852, 9009`), Maps (`6954`), `revealStaffPin` (`4845-4905`), `recordDailyCleanWithPhoto` (`6237`), `respondToLocationPing` (`6889`), `saveStaffMember` (`5082-5228`), `uploadToCloudinary` (`269-320`) | Enforce `'superadmin'` (`saveBusinessUnit`) & BU checks (`saveReceivingAccount`, `reversePaymentAllocation`); gate `getMapsConfig`; return `410` on `revealStaffPin` + delete `STF01`/`STF02` hardcoded fallbacks; fix `6237` DCC auth bypass; check `pingId` ownership (`6889`); validate magic bytes + `<=5MB`; pass all KYC `documents` + `adminSess.username` to `adminService.saveStaffMember`. |
| `services/authService.js` | `loginAdmin` (`155-185`), `loginStaff` (`233-362`) | Reject unknown admin usernames (`401`); delete dynamic `'superadmin'` creation (`173-185`); enforce `is_active === true && status === 'Active'` on Staff login. |
| `db/repositories/staffAuthRepo.js` | `setPin` (`18-48`) | Omit plaintext `display_pin` writes from `INSERT` and `ON CONFLICT DO UPDATE`. |
| `services/adminService.js` | `saveStaffMember` (`1946-2220`) | Persist structured KYC URLs & numbers cleanly into existing `staff.documents JSONB` + audit with real actor. |
| `services/offlineSyncService.js` | `processCompletionBatch` (`14-124`) | Validate Staff active status, `staffCapabilityService`, BU scope, and `assigned_staff_id` / active route-stop or cover assignment for both `jobId` & `vehicleId`. |
| `db/repositories/paymentsRepo.js` | `checkAdminBusinessUnitAccess` (`156-178`) | Remove unconditional `true` non-UUID env-admin bypass when Neon DB auth is active. |
| `public/admin-v2/js/v2-staff.js` + `public/admin-v2/index.html` | PIN Reveal UI & `?v=` cache bust | Remove Reveal PIN button/call; retain write-only PIN Reset modal; bump `?v=` on `v2-staff.js` in `public/admin-v2/index.html` per `AGENTS.md`. |

---

## 10. Test and Acceptance Matrix (Isolated Test DB Only)

**Test Environment Rule:** Execute ONLY against an ephemeral local PostgreSQL or disposable Neon test branch (`NODE_ENV=test`, `DB_ENVIRONMENT=test`) — **zero production or shared DB connections**.

| Test ID | Target Scope | Negative / Compatibility Check | Measurable Acceptance Criterion |
|---|---|---|---|
| `T-SEC-S01` | Admin Auth | Unknown `username` + valid `ADMIN_PASSWORD`; inactive `admin_users` + `ADMIN_PASSWORD` | `401`/`403`, `0` new `admin_users` rows inserted |
| `T-SEC-S02` | Staff IDOR/Caps | Non-`can_dcc` / unassigned staff submits `syncCompletions` (`jobId` & `vehicleId`) or `recordDailyCleanWithPhoto` (no existing record/stop) | `403` / rejected batch item; `0` DB rows mutated |
| `T-SEC-S03` | Central CSRF | Cookie-auth Admin or Staff POSTs without `X-CSRF-Token` to `saveBusinessUnit`, `recordPayment`, `reversePaymentAllocation`, `adminUpdateAttendanceStatus`, `pingStaffLocation`, `acknowledgeTrackingAlert`, `cancelSpecialJob`, `logoutAdmin`, `/api/admin-push/announce`, `/api/indic/transliterate`, `submitStaffCheckIn` | `100%` fail with HTTP `403` (`CSRF verification failed`) |
| `T-SEC-S04` | Customer PII | Valid Staff token calls `GET /api/customers` | HTTP `403`; zero customer PII returned |
| `T-SEC-S07` | Finance BU/Role | Non-superadmin `saveBusinessUnit`; BU-A admin calling `saveReceivingAccount` or `reversePaymentAllocation` on BU-B | HTTP `403`; zero mutations |
| `T-SEC-S08` | Uploads & KYC | Anon `GET /uploads/*`; Staff fetching KYC `/uploads/*`; upload HTML masked as `.jpg`; valid KYC via `saveStaffMember` | Anon -> `401`; Staff KYC -> `403`; bad magic bytes -> `400`; KYC stored cleanly in `staff.documents` |
| `T-SEC-S09` | PIN Hygiene | Call `revealStaffPin`; login `STF01` + `'123456'`; inspect `display_pin` after `setPin`; login `Inactive`/`is_active=true` staff | `revealStaffPin` -> `410`; fallback -> `401`; `display_pin` unwritten; `Inactive` -> `403` |
| `T-SEC-S10/11/12` | Ping/Maps/Indic/SSE | Staff A `respondToLocationPing(pingB)`; anon `getMapsConfig`, `/api/indic/transliterate`, `/api/admin/job-applications` (`NODE_ENV=test`); Admin SSE `?token=` | Ping IDOR -> `403`; anon Maps/Indic/apps/SSE -> `401` |
| `T-SEC-S14` | Fail-Closed CORS | Prod mode with `Origin: https://evilrailway.app` & `https://localhost.evil.com`; boot check with empty/`*` `ALLOWED_ORIGINS` | Zero `Allow-Origin`/`Allow-Credentials` leaked; startup check aborts/denies cleanly |
| `T-STF-DUAL` | Staff Compat | `verifyStaffPin` issues `cwp_stf_sess` + `cwp_stf_csrf`; execute Staff workflows via Cookie+CSRF **AND** via legacy Bearer header; call `logoutStaff` | Both auth paths succeed; `logoutStaff` clears cookies & revokes session (`401` on reuse) |
| `T-OBS-SEC` | Audit Attribution | Named admin executes `saveStaffMember` & `resetStaffPin` | `audit_logs.changed_by` matches real username (not hardcoded `'admin'`) |
| `npm test` | Regression Suite | Existing 18 QA/contract scripts in `package.json:14` on isolated test DB | Exit code `0` (`0` regressions) |

---

## 11. Deployment Safeguards (Why `AUTO_MIGRATE=false` Alone Is Insufficient)

- **Critical Infrastructure Fact Verified in Code:** [package.json:10](file:///d:/cwp%20customer%20data%20app/package.json#L10), [Dockerfile:14](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14), and [Procfile:1](file:///d:/cwp%20customer%20data%20app/Procfile#L1) execute **`node migrations/migrate.js && node server.js`** on boot (`source = 'cli_migrate'`). In [lib/startupSafety.js:202-214](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L202-L214), CLI execution ALWAYS evaluates to `allowed: true` (`PRODUCTION_CLI`), **completely bypassing `AUTO_MIGRATE=false`**!
- **Mandatory Phase 1A Release Guard Rules:**
  1. **Zero Migration Edits (`CI / Pre-Deploy Check`):** `git diff --name-only HEAD -- migrations/*.sql` **MUST equal `0` files**, and `Get-ChildItem migrations\*.sql` **MUST contain zero files above `048`** — ensuring `migrate.js:123-127` skips all already-applied versions (`001`–`048`) and executes `0` SQL DDL on boot.
  2. **No Manual Migration Runs / No Schema Changes / No Prod Writes:** Zero `psql`/`neon` DDL/DML commands.
  3. **No Auto Deploy Without Owner Sign-Off:** Do not trigger Railway deployment or modify Railway env vars until Phase 1A code/tests pass staging and the owner supplies `ALLOWED_ORIGINS` (`OPS-P1A-CORS`) + deploy sign-off. *(Fixing `Procfile`/`startupSafety.js` belongs to `Phase 1C`.)*

---

## 12. Dependencies & Unresolved Owner Decisions

| ID | Dependency / Question | Impact on Phase 1A | Current State |
|---|---|---|---|
| **`AUTH-PH1A`** | Explicit written owner authorization for Phase 1A implementation | **BLOCKS ALL Phase 1A code & test edits** | Not Granted |
| **`OPS-P1A-CORS`** | Exact list of approved `ALLOWED_ORIGINS` URLs (staging + production, zero wildcards) | **BLOCKS Phase 1A production deployment** | Missing |
| **`OPS-P1A-UPLOAD`** | Choice between Private Cloudinary authenticated assets vs Persistent Railway Volume `/uploads/` proxy for KYC docs | Required for production KYC binary confidentiality durability | Open |
| **Separate Gated Tracks** | `Phase 1B` (`FIN-D1-01`/`R-06`/`OBS-01..04`), `Phase 1C` (`049`/`display_pin` drop/runner fix), `Phase 1D` (Staff cookie client UI) | Must NOT execute under Phase 1A authorization | Separately Gated |

---

## 13. Recommended Implementation Sequence *(Once `AUTH-PH1A` Is Granted)*

1. Implement central `ROUTE_SECURITY_POLICY` gate (`server.js`), fail-closed `ALLOWED_ORIGINS` (`S-14`), Admin auth cleanup (`S-01`), and remove test-env bypass (`2932`).
2. Purge `revealStaffPin` (`S-09`), hardcoded fallbacks, `display_pin` writes (`staffAuthRepo.js`), inactive Staff mismatch (`S-09`), and update `v2-staff.js` + `v2/index.html` `?v=`.
3. Add Staff `HttpOnly` cookie + CSRF dual-mode support (`UX-SEC-01`) + Admin/Staff SSE query-token lock (`S-12`) + `GET /api/customers` restriction (`S-04`) + Maps/Indic auth (`S-11`).
4. Close Staff ownership/IDORs (`offlineSyncService`, `recordDailyCleanWithPhoto:6237`, `respondToLocationPing:6889`, `S-02/S-10`), finance `'superadmin'`/BU guards (`S-07`), and `/uploads/*` auth + magic-byte KYC persistence in `staff.documents JSONB` (`S-08`).
5. Run `npm test` + full `T-SEC-*` + `T-STF-DUAL` suite on isolated test DB + verify `git diff --name-only -- migrations/*.sql` is empty -> Submit test evidence for `AUTH-PH1B` / staging review.

---

## 14. Effort Estimate *(Engineering Planning Estimate)*

- **Backend & Dispatcher Security Implementation (`server.js`, `services/*`, `db/repositories/*`, `v2-staff.js`):** `3.5 – 4.5` developer days.
- **Negative Security Test Matrix & Isolated Verification (`T-SEC-*`, `T-STF-DUAL`, `npm test`):** `1.5 – 2.0` days.

---

## 15. Owner Authorization Checklist

- [ ] **Owner approves `AUTH-PH1A`** — authorizes Phase 1A code-only implementation and isolated test-DB verification (`0` SQL/DDL, `0` prod DB access).
- [ ] **Owner provides `OPS-P1A-CORS`** — exact `ALLOWED_ORIGINS` for Staging and Production (`https://...`, zero wildcards).
- [ ] **Owner decides `OPS-P1A-UPLOAD`** — Private Cloudinary authenticated mode vs Railway Persistent Volume `/uploads/*` proxy for KYC files.
- [ ] **Separate Authorizations Held Back:** `AUTH-PH1B`, `AUTH-PH1C`, `AUTH-PH1D`, and Production Deployment remain separately gated after Phase 1A verification.

---

## 16. Final Readiness Verdict

| Area | Verdict | Basis / Condition |
|---|---|---|
| **Scope completeness** | **PASS** | All 14 security items frozen with exact file/line mappings and zero Phase 1B/1C/1D/2 boundary leakage. |
| **Dispatcher inventory** | **PASS** | 100% of `175` unique `POST /api` action keys plus all REST/SSE/Push/Upload routes reconciled cleanly against `adminProtectedActions` (`4075-4301`). |
| **Authentication/CSRF design** | **PASS** | Centralized pre-dispatch `ROUTE_SECURITY_POLICY` closes all CSRF gaps (`finance`, `attendance`, `tracking`, `admin-push`, `cancelSpecialJob`, `logoutAdmin`) while preserving intentional public forms. |
| **Staff session compatibility** | **PASS** | Dual-mode `cwp_stf_sess` cookie+CSRF + transitional Bearer support guarantees zero mid-shift disruption for active field staff. |
| **Upload/KYC design** | **PASS** *(Pending `OPS-P1A-UPLOAD` for prod durability)* | Verified `staff.documents JSONB` already exists (`0` DDL); auth `/uploads/*` + magic bytes implementable immediately; Cloudinary private vs volume pending owner input for prod durability. |
| **Deployment safety** | **PARTIAL** | Safe for zero-DDL Phase 1A only with mandatory `migrations/*.sql` empty-diff CI/release guard (because `Procfile`/`Dockerfile` `cli_migrate` ignores `AUTO_MIGRATE=false`) and pending `OPS-P1A-CORS`. |
| **Test readiness** | **PASS** | Complete negative security matrix (`T-SEC-S01..S14`, `T-STF-DUAL`, `T-OBS-SEC`) defined strictly for isolated non-production test DBs. |
| **Phase 1A authorization package** | **BLOCKED** *(Pending Owner Action)* | Technically complete and ready for execution, **blocked solely on explicit owner authorization (`AUTH-PH1A`)** (and `OPS-P1A-CORS` before production rollout). |

---

This task is limited to Phase 1A execution-scope verification and owner authorization planning. It grants no implementation, database, migration, production configuration, or deployment authority. Phase 1A implementation requires explicit owner authorization. Phase 1B, Phase 1C and Phase 1D remain separately gated.
