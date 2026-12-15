# CWP SECURITY & GOVERNANCE BLUEPRINT

**Document ID:** `CWP_SECURITY_AND_GOVERNANCE_BLUEPRINT`  
**Version:** 1.2 (Phase 0 Final Sign-Off Baseline — Tasks 07–07C)  
**Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 (§12.6, §17) · Repo `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` · Tasks 01–07B Deliverables

---

## 1. Containment vs Structural Closure Strategy

Security vulnerabilities cannot wait for React migration or feature phases. **Phase 1A isolates and eliminates immediate attack vectors** (alongside Phase 1B transaction/audit fixes and gated Phase 1C schema cleanup), while **Phase 2 builds declarative RBAC, multi-replica auth throttle persistence, and multi-tier geographic/team scoping**.

> **Core Security Invariant:** Hiding a button or tab in Admin V2, Staff PWA, or future React UIs is presentation convenience—NEVER authorization. Every state-changing or PII-returning endpoint must enforce verified identity, role, capability, resource ownership, and city/BU scope server-side and **fail closed** in production.

---

## 2. Authoritative Security Finding-to-Phase Closure Matrix

This table is the **single authoritative phase mapping** across all Phase 0 deliverables for `S-01`..`S-14`, `UX-SEC-01`, and `OBS-01`..`OBS-04` *(preserving original Task 03/05/06 severities untouched)*:

| Security ID *(Severity)* | Interim Containment Phase | Primary Closure Phase | Verified Issue & Remediation Design | Specific Negative Security Test | Measurable Closure Criterion |
|---|---|---|---|---|---|
| **`S-01`** *(CRITICAL)* | None *(direct)* | **Phase 1A** | Cross-vehicle DCC completion IDOR & missing `can_dcc` check (`offlineSyncService.js:79-98`). Require `isDccEligible(staff)` AND active route-stop / booking / temp-cover ownership inside TX. | `T-SEC-S01`: Staff without `can_dcc` or without active stop assignment posts `syncCompletions` with another vehicle's ID -> HTTP `403` / rejected item; `0` DB rows mutated. | `100%` of offline/online DCC completions fail if unassigned or non-DCC-eligible. |
| **`S-02` / `DOM-A-04`** *(CRITICAL)* | None *(direct)* | **Phase 1A** | `GET /api/customers` permits any `staffSess` to dump all customer PII (`server.js:2709-2731`). Restrict route strictly to `adminSess`; staff queries use job-scoped DTOs without unrelated PII or financial totals. | `T-SEC-S02`: Valid Staff token requests `GET /api/customers` -> HTTP `403`; zero customer PII returned. | `GET /api/customers` returns `403` for all non-Admin tokens. |
| **`S-03` / `DOM-SEC-FIN`** *(HIGH)* | None *(direct)* | **Phase 1A** | CSRF check sits only inside `adminProtectedActions` (`server.js:4251`), skipping finance (`8825–9048`), attendance (`3957–4032`), tracking (`6829, 6963`). Move CSRF verification into global pre-routing middleware for all cookie-auth non-GET/HEAD/OPTIONS routes. | `T-SEC-S03`: Cookie-authenticated Admin (and cookie-auth Staff) sends `POST` to `recordPayment`, `reversePaymentAllocation`, `adminUpdateAttendanceStatus`, `saveBusinessUnit` without matching `X-CSRF-Token` -> HTTP `403`. | `100%` of cookie-authenticated state-changing routes fail with `403` when CSRF token is absent or mismatched. |
| **`S-04`** *(HIGH)* | None *(direct)* | **Phase 1A** | Wildcard `*.railway.app` and substring `localhost` CORS matching with credentials (`server.js:2137-2141`). Replace with strict exact-origin allowlist from `ALLOWED_ORIGINS` (fail-closed in prod; see §5). | `T-SEC-S04`: Request with `Origin: https://evil-app.railway.app` or `https://localhost.evil.com` in prod config receives no `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials`; boot/startup self-check aborts if `ALLOWED_ORIGINS` is empty/wildcard in prod. | Zero wildcard or substring CORS rules remain; unrecognized origins receive zero credentialed CORS headers. |
| **`S-05`** *(HIGH)* | None *(direct)* | **Phase 1A** | Auto-provisioning DB `superadmin` on arbitrary username (`authService.js:173-185`) + deactivated admin env `ADMIN_PASSWORD` bypass (`server.js:3421-3441`). Disable runtime auto-provisioning; block inactive `admin_users` unconditionally; restrict env bootstrap to empty-table seed CLI only. | `T-SEC-S05`: Deactivated admin row + env `ADMIN_PASSWORD` returns `403`; unknown username + `ADMIN_PASSWORD` returns `401` and creates `0` rows in `admin_users`. | Zero fallback logins succeed for unknown or disabled admin accounts. |
| **`S-06` / `DOM-B-04`** *(HIGH)* | **Phase 1B** *(reject client overrides)* | **Phase 3 & Phase 6** *(authoritative pricing & invoices)* | Client `unitPrice`/`servicePrice`/`paymentStatus` accepted directly (`server.js:8663, 8677, 8703`). **Ph1B:** Ignore/reject client price & status overrides, lookup catalog server-side, stop direct `payment_status='paid'` mutations. **Ph3/Ph6:** Full `PricingService` & ledger invoices. | `T-SEC-S06`: Client submits `createBooking` with `unitPrice: 0` or `paymentStatus: 'paid'` -> server rejects (HTTP `400`/`422`) or enforces catalog price and `'unpaid'` unless allocated via `paymentService`. | `0` bookings created with client-altered prices or unbacked `'paid'` status. |
| **`S-07` / `FIN-D5-01`** *(HIGH)* | **Phase 1A** *(finance admin & BU hotfix guards)* | **Phase 2** *(full RBAC + geographic scope)* | No Admin role differentiation; `reversePaymentAllocation`, `saveBusinessUnit`, `saveReceivingAccount` skip BU checks (`8825–9009`); env-admin bypass (`paymentsRepo:165`); `044:22` skips NULL BU. **Ph1A:** Enforce BU & `superadmin` guards on these endpoints immediately. **Ph2:** Full 6-tier RBAC/city/zone middleware & retire non-UUID bypass. | `T-SEC-S07`: Non-superadmin Admin calls `saveBusinessUnit` -> `403`; BU-A Admin calls `reversePaymentAllocation` or `saveReceivingAccount` for BU-B -> `403`; Phase 2 City-VNS manager accessing City-NOIDA customer -> `403`. | `100%` of cross-BU and cross-city mutations return `403` under automated negative matrix. |
| **`S-08` / `WF-A7-01`** *(CRITICAL / HIGH)* | None *(direct)* | **Phase 1A** *(+ private bucket enhancement Ph2+)* | Unauthenticated `/uploads/:filename` (`2494`), missing magic-byte/MIME validation (`5086–5160`), dropped staff KYC metadata (`5213`). Gate `/uploads/*` strictly by Admin/owner session (KYC restricted to Admin), validate magic bytes + size ceiling, persist KYC metadata in PostgreSQL. | `T-SEC-S08`: Unauthenticated `GET /uploads/<file>` -> `401`; non-owner Staff fetching KYC file -> `403`; upload of HTML/EXE payload masquerading as `.jpg` -> `400` rejected before write. | `0` unauthenticated file downloads; `0` non-whitelist magic-byte uploads accepted; KYC persisted cleanly in Postgres. |
| **`S-09`** *(HIGH)* | **Phase 1A** *(code & API removal)* | **Phase 1C** *(gated DB `DROP COLUMN`)* | Plaintext `staff_auth.display_pin`, `revealStaffPin` (`4869`), hardcoded `STF01`/`STF02` PINs (`1802`). **Ph1A:** Delete `revealStaffPin` endpoint/UI, remove hardcoded `STF01`/`STF02` fallbacks, stop writing `display_pin`. **Ph1C *(only after Read-Only Prod Check confirms 100% active `pin_hash` coverage + owner DDL sign-off)*:** `DROP COLUMN display_pin`. | `T-SEC-S09`: Admin calling `revealStaffPin` -> `404`/`410`; login as `STF01` with `'123456'` (unless genuinely hashed) -> `401`; schema audit post-Ph1C confirms `display_pin` absent. | Zero plaintext PIN columns or hardcoded fallback credentials exist. |
| **`S-10`** *(MEDIUM)* | None *(direct)* | **Phase 1A** | `respondToLocationPing` (`server.js:6869-6900`) does not verify `pingId` belongs to `staffSess.staffId`. Enforce `WHERE id = $1 AND staff_id = $2`. | `T-SEC-S10`: Staff A submits `respondToLocationPing` using Staff B's pending `pingId` -> HTTP `403`. | Cross-staff ping responses fail 100% with `403`. |
| **`S-11`** *(MEDIUM)* | None *(direct)* | **Phase 1A** | Unauthenticated `getMapsConfig` exposing `GOOGLE_MAPS_API_KEY` (`6954`) & unauthenticated `/api/indic/transliterate*` (`2942`). Require verified Admin/Staff session + per-user throttling on both (plus GCP HTTP-referrer restriction doc check). | `T-SEC-S11`: Anonymous POST `getMapsConfig` or `GET /api/indic/transliterate` -> HTTP `401`. | Zero unauthenticated Maps key or Indic proxy responses. |
| **`S-12`** *(MEDIUM)* | None *(direct)* | **Phase 1A** | SSE endpoints `/api/admin-realtime-stream` (`2520`) and `/api/staff-ping-stream` (`2633`) accept `?token=` in query strings. Reject query-string tokens strictly; authenticate SSE via `HttpOnly` cookies (supporting Ph1A transitional Staff cookie). | `T-SEC-S12`: Connecting to SSE with `?token=<valid_token>` and no session cookie -> HTTP `401`. | Zero SSE connections succeed via URL query tokens. |
| **`S-13`** *(MEDIUM)* | **Phase 1A** *(config guard / single-instance check)* | **Phase 2** *(DB persistence)* | In-memory admin rate-limiter & CAPTCHA store (`adminSecurityService.js:163-167`) resets on restart and splits across replicas. **Ph2:** Migrate throttles, lockouts, and CAPTCHA nonces into `auth_rate_limits` PostgreSQL table (`expires_at` indexed). *(Explicitly NOT closed in Phase 1.)* | `T-SEC-S13`: Trigger 5 failed Admin logins, clear Node in-memory Maps / simulate new worker pool -> 6th attempt remains throttled/locked (`429`) from PostgreSQL state. | Rate-limit & CAPTCHA state survives process restarts and multi-replica concurrency. |
| **`S-14`** *(MEDIUM)* | None *(direct)* | **Phase 1A** | `recordDailyCleanWithPhoto` (`server.js:6237`) skips ownership check when neither `existingDaily` nor `activeStop` exists. Fail closed unless active route-stop/temp-cover/job ownership AND `isDccEligible(staff)` both pass. | `T-SEC-S14`: Staff submits `recordDailyCleanWithPhoto` for an unassigned vehicle with no today route stop -> HTTP `403`. | `0` unassigned photo cleans succeed. |
| **`UX-SEC-01`** *(HIGH)* | **Phase 1A & 1D** *(Ph1A dual cookie+CSRF intro; Ph1D client cookie switch)* | **Phase 9** *(remove `localStorage` & Bearer fallback completely)* | `staff-portal.js:196-201` persists `cwp_staff_token` in `localStorage` & `sessionStorage`. Ph1A introduces `HttpOnly` cookie + CSRF while accepting transitional Bearer auth; Ph1D switches existing client workflows onto cookies while keeping Bearer compatibility; Ph9 React Staff PWA removes browser token storage & retires Bearer fallback (see §4). | `T-SEC-UX01`: Ph1A verifies cookie + Bearer dual support; Ph1D verifies staging client runs on cookies; Ph9 verifies zero tokens in `localStorage`/`sessionStorage`/`document.cookie` & Bearer fallback disabled (`401`). | Zero XSS-readable Staff session tokens persist in browser storage post-Phase 9. |
| **`OBS-01..04`** *(HIGH)* | **Phase 1B** *(attribution, error status, audit fix, crons)* | **Phase 2** *(`X-Request-Id`, `job_execution_logs`, JSON logs)* | Silent `200 []` (`8170`), `.catch(() => null)` audit drops (`10417`), hardcoded `'admin'` actors (`4738+`), dead cron names (`10738, 10752`), missing correlation IDs. | `T-OBS-01`: Simulated DB error on `getPackages` returns HTTP `500` (not `200 []`); `cancelSpecialJob` writes real `adminSess.username` in same TX (`0` swallowed exceptions). | `0` audit drops, `0` hardcoded `'admin'` audit rows, persistent cron & request telemetry. |

---

## 3. Target Six-Tier Scope Hierarchy & Role Matrix (Phase 2 — Pending `D-17`)

### Hierarchy Definition (`Contradiction H` Resolution)
Authorization boundaries follow a strict parent-to-child containment hierarchy enforced **on the backend on every query and mutation**:
```text
Business Unit (legal/financial accounting unit)
  └─▶ City (operational city market, e.g., Varanasi, Noida)
        └─▶ Zone (geographic service cluster & closure scope)
              └─▶ Team (supervisory span of staff)
                    └─▶ Route (ordered DCC vehicle stops + temp cover)
                          └─▶ Work Occurrence (individual scheduled/assigned job or stop)
```

### Role Boundaries *(Proposed Baseline Policy — Subject to Owner Confirmation under `D-17`)*
| Role | Authoritative Backend Scope Join | Permitted Capabilities | Explicitly Denied |
|---|---|---|---|
| **`superadmin` / Owner** | Global (all `business_units`, `cities`, `zones`) | Manage BUs, Cities, Zones, Admin users/roles, Tax/Solar/Payroll policies; high-value refund/fixed-AMC approvals; cross-city reporting. | Un-audited history/ledger mutation (blocked by DB triggers). |
| **`business_unit_admin`** *(optional optionality vs `city_manager`)* | Assigned `business_unit_id`(s) via `user_business_unit_access` | Cross-city operations within assigned BU(s), BU-level financial oversight & staff admin (if granted under `D-17`). | Any resource outside assigned `business_unit_id`. |
| **`city_manager`** | Explicitly assigned `city_id`(s) via `user_city_access` *(does NOT inherit sibling cities in same BU without explicit grant)* | Full CRM, bookings, slot/closure overrides, DCC routes, work verification, staff rostering & leave approvals strictly where `resource.city_id IN authorized_city_ids`. | Sibling cities' customers/bookings; creating BUs/cities; changing central GST policy; editing settled payroll runs. |
| **`finance_admin`** | Assigned `business_unit_id`(s) *(plus optional city filter)* | Issue/void/credit invoices, verify staff collections, record manual payments, allocate/reverse allocations, initiate refunds (up to threshold), AR/GST exports. | Altering staff attendance or work completion states; changing confirmed payment amounts; cross-BU allocations. |
| **`supervisor` / `zone_lead`** | Explicitly assigned `zone_id`(s) + supervised `team_id`/`route_id`s (`user_zone_access` / `staff.reports_to_id`) | View supervised staff daily progress, approve/flag field work verification, review field exceptions & fuel claims strictly within assigned zone/team. | Creating/deleting Admin accounts; viewing/editing payroll or salaries; viewing unrelated zones' customer PII or company financials. |
| **`cleaner` / `field_staff`** | Strictly individual active assignments (`work_assignments.staff_id = session.staffId` or active `route_temp_assignments`) within own BU/city | Morning/evening attendance check-in/out; execute **currently assigned** DCC stops & service jobs; submit leave requests & fuel claims. | Viewing `GET /api/customers`; completing unassigned vehicles/jobs; viewing payroll settlements (`D-18`) or company financials; modifying historical attendance. |
| **`customer`** *(Phase 10)* | Strictly `customer_id = session.customerId` | View own assets, active packages/credits, cleaning proof photos, GST invoices, receipts, dues; submit service/reschedule requests. | Any other customer, lead, staff, route, or internal admin endpoint. |

---

## 4. Staff Authentication Transition Plan (`localStorage` Bearer -> HttpOnly Cookies)

To eliminate XSS-accessible `cwp_staff_token` storage (`UX-SEC-01`) **without locking out active field cleaning staff mid-shift**:

1. **Dual-Mode Cookie Introduction (`Phase 1A`):** Update `verifyStaffPin` (`server.js:3521`) to issue an `HttpOnly; Secure; SameSite=Lax` cookie (`cwp_stf_sess`) plus a JS-readable CSRF cookie (`cwp_stf_csrf`) on login, while continuing to accept transitional `Authorization: Bearer` tokens (`resolveStaffSession`). Test both cookie auth and transitional Bearer compatibility. Do **NOT** require all existing Staff devices to migrate in Phase 1A, and do **NOT** claim browser token storage has been removed yet.
2. **CSRF & Session Extraction Rules (`Phase 1A`):** `extractStaffSession` resolves cookie first, then transitional Bearer header. Any Staff non-GET request authenticated via `cwp_stf_sess` cookie MUST pass `X-CSRF-Token` validation (matching `cwp_stf_csrf`); Bearer-only requests remain exempt from double-submit CSRF strictly during the migration window because browsers do not send `Authorization` headers ambiently. Single-device binding and DB `auth_sessions` TTL enforcement remain mandatory for both.
3. **Existing-Device & Legacy Client Cookie Switch (`Phase 1D`):** Update the existing Staff client (`staff-portal.js` API wrapper) to send cookie credentials (`credentials: 'same-origin'`) and `X-CSRF-Token` headers. Verify login, attendance check-in/out, photo uploads, job completion, SSE, and location workflows on staging devices operate using cookies. **Retain transitional Bearer compatibility** across the server so un-refreshed or mid-migration field devices never lock out.
4. **Controlled Re-Login & Recovery (`Phase 1A` / `Phase 1C`):** Remove hardcoded `STF01`/`STF02` PINs and `revealStaffPin` (`S-09`) in Phase 1A, providing supervisors/admin with `resetStaffPin` (one-time PIN display on reset only). Before disabling legacy fallbacks, confirm `staff_auth.pin_hash IS NOT NULL` for 100% of active staff so every cleaner can re-authenticate smoothly via phone + PIN if needed.
5. **Final Removal of Browser Storage & Bearer Fallback (`Phase 9` Closure Gate):** After controlled migration to the React Staff PWA, remove `localStorage`/`sessionStorage` (`cwp_staff_token`) storage permanently, reject `payload.staffToken` body fields (`server.js:972-977`), and reject legacy `Authorization: Bearer` authentication on Staff browser routes (`401`).
6. **Conditions for Dropping `staff_auth.display_pin` (`Phase 1C` Gate):** Do **NOT** execute `ALTER TABLE staff_auth DROP COLUMN display_pin` until: (a) Phase 1A code no longer reads or writes `display_pin`; (b) Read-Only Production Schema & Data Check confirms `0` active staff rows have `pin_hash IS NULL`; and (c) owner gives explicit DDL sign-off for Phase 1C.

---

## 5. Fail-Closed Production Security Invariants

When `NODE_ENV === 'production'`, **no environment omission or feature flag may weaken security controls**:
- **Strict `ALLOWED_ORIGINS` (`S-04`):** `ALLOWED_ORIGINS` must parse to explicit `https://` origins on startup. If missing, empty, or containing `*` / wildcard suffixes (`*.railway.app`), the server logs a fatal configuration error and either refuses startup OR denies all cross-origin headers (never issuing permissive `Access-Control-Allow-Origin` or `Access-Control-Allow-Credentials: true`).
- **Always-On Global CSRF (`S-03`):** Every cookie-authenticated `POST`, `PUT`, `PATCH`, and `DELETE` route passes global CSRF validation before route handlers execute. No `STRICT_CSRF_AND_CORS` toggle may disable it in production.
- **Explicit Pre-Auth / Webhook Exemptions Only:** Unauthenticated POST exemptions are restricted strictly to explicit public forms (`POST /api/leads`, `POST /api/careers/apply`), login actions (`verifyAdminPassword`, `verifyStaffPin`, customer OTP login), and future cryptographic-HMAC-verified webhooks (Phases 13–15, never cookie-auth).
- **Security Remediation Rollback Policy (`Forward-Fix Default`):** Normal code reverts MUST NOT restore closed security vulnerabilities (IDOR, PII leaks, CSRF bypasses, wildcard CORS, auth bypasses, or unvalidated uploads). Any security patch regression uses a forward fix, safe non-weakening config adjustment, or compatibility-preserving fallback between additive cookie & transitional Bearer support—never emergency full revert unless a documented compensating edge/access control is active and explicitly approved by the owner.

---

## 6. Sensitive Data & File Governance

1. **Staff KYC & Financial Docs (`S-08` / `WF-A7-01`):** Never store public `/uploads/*` URLs or serve KYC docs unauthenticated. Store private object keys (`private-kyc/<bu>/<staffId>/<uuid>`) delivered solely through authenticated RBAC-checked proxy endpoints (`Admin` only for KYC; `Admin`/`assigned Staff` for job proof photos) with access audit logging.
2. **Credential Hygiene:** Hash staff PINs and admin passwords exclusively with per-user salted `crypto.scrypt` (zero plaintext columns, zero hardcoded default credentials).
3. **Upload Validation:** Enforce strict allowlist (`image/jpeg`, `image/png`, `image/webp`; plus `application/pdf` for resumes/invoices) via **file magic-byte signature verification** (`0xFFD8FF`, `0x89504E47`, `52494646...57454250`, `%PDF-`) and payload size bounds before persisting or uploading to Cloudinary.

---

## Document Version & Change History

| Version | Task / Milestone | Summary of Preserved Changes | Baseline |
|---|---|---|---|
| **1.0** | Task 07 | Initial security containment vs Phase 2 governance matrix, RBAC table, and private file/credential hygiene rules. | `SOT v1.2` / `30672866` |
| **1.1** | Task 07A | Established authoritative per-finding security closure matrix (`S-01`–`S-14`, `UX-SEC-01`, `OBS-01..04`), 6-tier geography/role hierarchy (`D-17`), and fail-closed prod CORS/CSRF invariants. | `SOT v1.2` / `30672866` |
| **1.1.1** | Task 07B | Refined §4 3-stage Staff cookie rollout (`Ph1A` -> `Ph1D` -> `Ph9`) and added Security Remediation Forward-Fix Rollback Policy in §5. | `SOT v1.2` / `30672866` |
| **1.2** | Task 07C | Added standard Document Version & Change History and confirmed Phase 1A foundation / separate authorization gates. | `SOT v1.2` / `30672866` |
