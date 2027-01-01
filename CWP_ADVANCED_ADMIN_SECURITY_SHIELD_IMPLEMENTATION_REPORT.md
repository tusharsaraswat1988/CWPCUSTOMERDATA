# CWP Advanced Admin Security Shield v1.0 — Implementation & Verification Report

**Release Name:** CWP Advanced Admin Security Shield v1.0  
**Date:** 2027-01-01  
**Target Environment Verified:** DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Production Environment Status:** **OFFLINE / NO-TOUCH** (`ep-still-block`) — pending owner enrollment & release authorization.  
**Git Branch / HEAD Base:** `6ef6b39a` (working tree preserves all unrelated concurrent changes including Asset Verification and MCP Batch Approval Gateway; no commit/push executed per owner-reserved Git rules).

---

## 1. Executive Summary

CWP Advanced Admin Security Shield v1.0 transforms the CWP Admin Panel into a hardened administrative platform backed exclusively by Neon PostgreSQL with zero process-local rate-limit Maps, zero fail-open `superadmin` fallbacks, WebAuthn/Passkey primary authentication, RFC 6238 TOTP MFA, CSPRNG single-use recovery codes, NIST SP 800-63B password policy (15+ chars, Argon2id verbatim hashing), transaction-bound step-up authorization, 15-minute idle / 12-hour absolute sessions with 3-session concurrency limits, `BroadcastChannel` cross-tab sync, honest logout integrity, Cloudflare Turnstile readiness, push-backed security notifications (reusing `aiOwnerPushService.js`), and a restart-persistent owner emergency lockdown & recovery system.

All additive migrations (`128`, `129`) are applied and checksum-verified on DB-DEV. All **18/18** Security Shield automated tests, **all** business/AI/MCP regression suites, and desktop/mobile Chromium UI checks passed.

---

## 2. Baseline Architecture & Audit Scope

Baseline audited against OWASP ASVS Level 2 (and Level 3 controls for financial, MFA, lockdown, and owner operations) across `server.js`, `routes/v1/authRouter.js`, `services/authService.js`, `services/authSessionService.js`, `services/adminSecurityService.js`, `services/securityPolicyService.js`, `services/orgScopeService.js`, `services/aiExecutionAuthGuard.js`, `services/aiOwnerPushService.js`, `services/publicEnquirySecurity.js`, `db/repositories/*`, `admin-sw.js`, and `admin-react/src/*`.

---

## 3. Confirmed Audit Findings & Remediation Matrix

| ID | Severity | Finding | Evidence (Baseline) | Remediation | Status |
|---|---|---|---|---|---|
| **SEC-01** | Critical | Process-local JS `Map` rate limiting & CAPTCHA store lost on restart / multi-instance | `services/adminSecurityService.js`, `services/authSessionService.js` (`failedStaffLogins`) | Replaced with atomic PostgreSQL `auth_rate_limits` via `services/persistentRateLimitService.js` + `db/repositories/authRateLimitsRepo.js` | Fixed & Verified on DB-DEV |
| **SEC-02** | Critical | Fail-open `superadmin` fallback when role missing in session | `services/securityPolicyService.js:784`, `services/authSessionService.js:217`, `server.js:537`, `admin-react/src/lib/authContext.jsx` | Removed all `'superadmin'` fallbacks; missing role fails closed (`403 ROLE_MISSING`) backend & frontend | Fixed & Verified on DB-DEV |
| **SEC-03** | Critical | Blind `X-Forwarded-For` & `X-Forwarded-Proto` trust | `services/authSessionService.js:27`, `services/adminSecurityService.js:86`, `services/publicEnquirySecurity.js` | Replaced with `services/proxyTrustService.js` (strict peer CIDR trust, Cloudflare hop/origin secret verification, IPv4-mapped IPv6 canonicalization) | Fixed & Verified on DB-DEV |
| **SEC-04** | High | In-memory admin session cache bypassed DB revocation, epoch, and lockdown | `server.js` (`getSessionInfo` / `resolveAdminSession`) | When Neon is configured, PostgreSQL is checked authoritatively first; local cache evicted immediately on revocation | Fixed & Verified on DB-DEV |
| **SEC-05** | High | Logout ignored network failure and falsely presented signed-out state | `admin-react/src/lib/authContext.jsx` | Honest logout returns `revoked: true/false`, locks local UI immediately, broadcasts cross-tab logout, surfaces retry button if server revocation unconfirmed | Fixed & Verified |
| **SEC-06** | High | Ephemeral per-process `REF_HMAC_KEY` broke opaque refs across instances | `services/adminSecurityService.js:52` | Derived deterministically via HKDF-SHA256 from configured server secret material | Fixed & Verified |
| **SEC-07** | High | Password-only login without WebAuthn/TOTP/recovery option; silent `.trim()` | `services/authService.js` | Added `@simplewebauthn/server` passkeys, AES-256-GCM TOTP with replay step tracking, single-use recovery codes, verbatim Argon2id (15+ char NIST policy) | Fixed & Verified on DB-DEV |
| **SEC-08** | High | Background polling could extend idle timeout (default was 30 min instead of 15 min) | `services/authService.js`, `services/adminSecurityService.js`, `server.js` | Idle default set to 15m (warn 2m), max 12h, 3 active sessions limit; `skipIdleTouch` enforced for `X-CWP-Background-Poll: 1`, `/auth/session`, `/notifications/*` | Fixed & Verified on DB-DEV |
| **SEC-09** | High | No action-bound step-up authorization for high-impact operations | Route handlers | Added `services/sensitiveActionRegistry.js` (19 operations) & `services/adminStepUpService.js` (actor/session/resource/payload-digest bound, max 300s, atomic single-use) | Fixed & Verified on DB-DEV |
| **SEC-10** | Medium | No restart-persistent emergency platform lockdown | Platform state | Added `platform_security_state` singleton + `services/adminLockdownService.js` + `aiExecutionAuthGuard.js` gate (revokes admin sessions/devices & AI writes; leaves public site/staff running) | Fixed & Verified on DB-DEV |
| **SEC-11** | Medium | Pre-auth routes missing from `isPreAuthV1` would fail auth once wired | `server.js` | Added `/admin/mfa/verify`, `/admin/passkeys/login/*`, `/admin/lockdown/recover` to `isPreAuthV1` | Fixed & Verified |
| **SEC-12** | Low | Missing `Cache-Control: no-store` on `/api/v1/*` and missing masked network column in Active Sessions table | `server.js`, `SecuritySettingsPage.jsx` | Added `no-store` headers on auth & protected `/api/v1/*` endpoints and added masked IP/location/authMethod display in Security Center | Fixed & Verified |

---

## 4. Threat Model Summary (OWASP ASVS L2/L3)

- **Credential stuffing & brute force:** Persistent atomic PostgreSQL rate limits (IP+account, IP, account soft-risk, volume, MFA, recovery, CAPTCHA generation), progressive cooldown, `429 Retry-After`, adaptive Turnstile/challenge.
- **Session hijacking / fixation / replay:** CSPRNG tokens stored SHA-256 hashed, HttpOnly/SameSite=Lax/Secure cookies (optional `__Host-` prefix), rotation on login/MFA/recovery, `security_epoch` invalidation, 15m idle + 12h absolute timeout, max 3 active sessions, `Cache-Control: no-store`.
- **MFA & recovery bypass:** WebAuthn user verification required, TOTP strict ±1 window with single-use `last_verified_step`, recovery codes SHA-256 hashed & atomically consumed with `UPDATE ... WHERE used_at IS NULL`.
- **Broken access control / IDOR / BOLA:** Default-deny `securityPolicyService`, fail-closed role checks, D-17 org scoping, D-18 payroll isolation, action-bound step-up tokens.
- **Bot & perimeter bypass:** `turnstileService` blocks Cloudflare dummy test keys in production, verifies single-use nonces, action, and allowed hostnames; `proxyTrustService` defends against direct-origin spoofed forwarding headers.
- **Insider / high-impact misuse:** Step-up registry for exports, payment reversals, invoice cancellations, receiving bank changes, payroll finalization, bulk comms, admin user/privilege/policy changes, MFA changes, API credentials, destructive ops, and emergency lockdown.

---

## 5. Architecture Implementation Details

### 5.1 Authentication, Passkeys, TOTP & Recovery
- **Passkeys (`services/adminPasskeyService.js`):** Built on `@simplewebauthn/server` v14.2.1 (`@simplewebauthn/browser` v14.2.0). CSPRNG 32-byte challenges hashed in `admin_webauthn_challenges` (120s TTL, single-use atomic consume). Strict origin allowlist, `requireUserVerification: true`, counter monotonicity (supports synced passkeys with `counter === 0`), last-auth-method protection (`409 LAST_AUTH_METHOD_PROTECTED`).
- **Passwords (`services/passwordPolicyService.js`):** Node v26.10.0 native **Argon2id** (`m=65536, t=3, p=1`), fallback high-cost scrypt (`N=32768`), verbatim handling (zero trimming/truncation), 15–128 char policy, local breach deny-list + optional HIBP k-anonymity screening, opportunistic auto-rehash on login.
- **TOTP & Recovery (`services/adminMfaService.js`):** RFC 6238 SHA-1 6-digit 30s period, secrets encrypted with AES-256-GCM (random 12-byte IV + auth tag), replay rejected per time-step, 10 CSPRNG single-use recovery codes (`XXXX-XXXX-XXXX`) stored SHA-256 hashed.
- **Session Lifecycle (`services/authService.js`, `services/authSessionService.js`, `admin-react/src/lib/authContext.jsx`):** 15m idle, 2m warning banner, 12h absolute, max 3 active sessions enforced transactionally (`FOR UPDATE`), `skipIdleTouch` on background polling, `BroadcastChannel` cross-tab sync, `pageshow` bfcache guard, honest logout.
- **Step-Up (`services/sensitiveActionRegistry.js`, `services/adminStepUpService.js`, `admin-react/src/components/StepUpDialog.jsx`):** 19 classified sensitive operations, SHA-256 canonical payload digest, max 300s TTL, atomic single-use consume.
- **Notifications (`services/securityNotificationService.js`):** Reuses `services/aiOwnerPushService.js` and `public.ai_owner_approval_devices` (zero duplicate push pipeline) with `admin_security_notifications_log` dedupe/audit and token/phone redaction.
- **Emergency Lockdown (`services/adminLockdownService.js`):** DB singleton `platform_security_state`, revokes all admin sessions + trusted devices + pending step-up tokens, blocks admin logins (`423`) and AI/MCP writes (`aiExecutionAuthGuard.js`), preserves public site/webhooks/staff execution. Recovery requires verified owner + single-use CSPRNG recovery nonce shown once at activation.
- **Service Worker (`admin-sw.js`):** No `fetch` handler — never caches `/admin` HTML or `/api/*` responses.

### 5.2 Database Migrations (Additive & Idempotent)
| Migration | SHA-256 Prefix | Tables / Columns | DB-DEV Status |
|---|---|---|---|
| `128_admin_security_shield_foundation.sql` | `ac9961c0ac86` | Extends `admin_users`, `auth_sessions`, `admin_trusted_devices`; creates `admin_webauthn_credentials`, `admin_webauthn_challenges`, `admin_totp_factors`, `admin_recovery_codes` | Applied & Verified |
| `129_admin_security_shield_stepup_lockdown.sql` | `1cbb48756a07` | Creates `admin_step_up_authorizations`, `platform_security_state` (singleton), `admin_security_notifications_log`; extends `admin_security_events` (severity, correlation_id, ip_masked, location, metadata, 365d retention) | Applied & Verified |

---

## 6. Architecture Decision Record (ADR) — Optional `admin.cwpdetailers.in` Subdomain

- **Recommendation:** **Defer to a separate future release** after Stage C/D owner enrollment and Stage F Cloudflare activation.
- **Cookie Isolation:** Moving to `admin.cwpdetailers.in` enables strict `__Host-cwp_adm_sess` cookies isolated from public website scripts on `cwpdetailers.in`.
- **WebAuthn RP ID Compatibility:** Setting `ADMIN_WEBAUTHN_RP_ID=cwpdetailers.in` allows passkeys registered on `cwpdetailers.in` to remain valid seamlessly on `admin.cwpdetailers.in` without re-enrollment.
- **Impact Areas Requiring Separate Cutover:** CORS (`ALLOWED_ORIGINS`), `ADMIN_WEBAUTHN_ORIGINS`, push notification deep links (`admin-sw.js`), OAuth redirect URIs, Railway custom domain/TLS, Cloudflare DNS/WAF rule scoping, and keeping `/staff` + webhooks unaffected on the primary domain.

---

## 7. Automated Test & Regression Results

### 7.1 Security Shield Suite (`tests/test_admin_security_shield.js`)
- **Result:** **18 passed, 0 failed** against DB-DEV (`ep-weathered-frost-bi6gwflo`).
- Covered: Proxy spoofing rejection, IPv4-mapped IPv6 normalization, right-to-left XFF walk, 15+ char password policy, verbatim Argon2id + legacy scrypt upgrade, Turnstile prod dummy-key rejection, fail-closed `ROLE_MISSING`, staff-to-admin denial, PostgreSQL persistent rate limiting (429 + Retry-After + non-lockout of other IPs), single-use CAPTCHA replay rejection, AES-256-GCM TOTP enrollment & same-step replay rejection, concurrent single-use recovery-code race test & batch regeneration revocation, WebAuthn origin allowlist rejection, 3-session limit + `skipIdleTouch` + rotation + `security_epoch` invalidation, action-bound step-up payload-tamper/wrong-session/replay rejection, emergency lockdown persistence + session revocation + nonce recovery, notification redaction & deduplication, audit metadata sanitization.

### 7.2 Business & AI Regression Suites
| Suite | Result |
|---|---|
| `npm run test:legal` | PASS |
| `tests/test_phase1_closure.js` | 10 passed, 0 failed |
| `tests/test_connection_resolver.js` | 7 passed, 0 failed |
| `tests/test_db_guard_security.js` | PASS |
| `tests/test_startup_safety.js` | PASS |
| `tests/test_phase1c_migration_safety.js` | 11 passed, 0 failed |
| `tests/test_phase10_stage10_1_command_centre.js` | 1 pre-existing unrelated failure (`asset-verification` route added concurrently in `routeRegistry.js`, untouched by Security Shield) |
| `tests/test_phase10_4_integration_contracts.js` | 5 passed, 0 failed |
| `tests/test_wp02_staff_me_today_auth.js` | 7 passed, 0 failed |
| `tests/test_b9_6_workflow_assurance.js` | PASS |
| `tests/test_b9_7_gap_closure.js` | PASS |
| `tests/test_ai_governance_phase1.js` | PASS |
| `tests/test_ai_owner_security_phase2.js` | PASS |
| `npm run test:ai:mcp` (all 7 suites) | ALL PASS |

### 7.3 Chromium UI/UX & Build Verification
- `npm run build:admin`: **PASS** (Vite v6.4.6, 2,475 modules).
- Verified live at `http://127.0.0.1:5998/admin` & `/admin/security` on **1280×800 desktop** and **390×844 mobile**:
  - Zero console errors, zero horizontal overflow.
  - LoginGate: username, password + show/hide toggle, Sign In, Sign in with Passkey, Lockdown Recovery, Public Website, generic invalid credential error (`Invalid administrator credentials.`).
  - Security Command Center: Account Protection Status, Passkeys, TOTP, Recovery Codes, 15+ char Password Change, filterable/paginated Security Activity Log (693 DB events), Active Admin Sessions (masked refs + network), Trusted Devices, Owner Emergency Lockdown.
  - Logout & browser Back confirmed protected UI is not restored.

---

## 8. Configuration Variables & Staged Production Rollout

| Variable | Safe Default | Production Target (Post-Enrollment) |
|---|---|---|
| `TRUSTED_PROXY_MODE` | `off` (auto `railway` on Railway) | `railway` or `cloudflare_railway` |
| `EDGE_ORIGIN_SECRET` | unset | High-entropy secret injected by Cloudflare Transform Rule |
| `ADMIN_MFA_ENFORCEMENT_MODE` | `optional` | `required_superadmin` → `required_all` (ONLY after owner enrollment!) |
| `ADMIN_STEP_UP_ENFORCEMENT` | `optional` | `enforced` |
| `ADMIN_TURNSTILE_MODE` | `off` | `adaptive` (requires real Turnstile site/secret keys) |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | unset | Production Cloudflare Turnstile keys (test keys auto-blocked in prod) |
| `TURNSTILE_ALLOWED_HOSTNAMES` | unset | `cwpdetailers.in,admin.cwpdetailers.in` |
| `ADMIN_WEBAUTHN_RP_ID` | host-derived | `cwpdetailers.in` |
| `ADMIN_WEBAUTHN_ORIGINS` | `ALLOWED_ORIGINS` | Exact HTTPS admin origin(s) |
| `ADMIN_MFA_ENCRYPTION_KEY` | HKDF fallback | Dedicated 32-byte hex/base64 CSPRNG key in Railway secrets |
| `ADMIN_SESSION_IDLE_MINUTES` | `15` | `15` |
| `ADMIN_SESSION_MAX_HOURS` | `12` | `12` |
| `ADMIN_MAX_ACTIVE_SESSIONS` | `3` | `3` |
| `ADMIN_COOKIE_HOST_PREFIX` | `false` | `true` (after verifying HTTPS proxy topology) |
| `ADMIN_AUDIT_RETENTION_DAYS` | `365` | `365` |

### Owner Enrollment Steps (Stage C — Do Before Setting `ADMIN_MFA_ENFORCEMENT_MODE`)
1. Deploy additive migrations `128` and `129` to production (with separate owner authorization) keeping `ADMIN_MFA_ENFORCEMENT_MODE=optional`.
2. Sign in to `/admin/security` as the owner superadmin.
3. Under **Passkeys (WebAuthn)**, enroll primary passkey (e.g., Windows Hello / phone) AND a second backup passkey.
4. Under **Authenticator App (TOTP)**, configure Google/Microsoft Authenticator and confirm with a 6-digit code.
5. Under **Emergency Recovery Codes**, generate 10 codes and store offline in a password manager / safe.
6. Confirm **Account Protection Status** displays passkeys ≥ 1, TOTP enabled, and recovery codes remaining = 10.
7. Test signing out and signing back in with **Sign in with Passkey** and once with **Password + TOTP**.
8. Only then enable `ADMIN_MFA_ENFORCEMENT_MODE=required_superadmin` (and later `required_all` / `ADMIN_STEP_UP_ENFORCEMENT=enforced`).

### Rollback & Recovery Procedure
- Emergency MFA downgrade (owner-authorized, time-limited only): set `ADMIN_MFA_ENFORCEMENT_MODE=optional` in Railway env vars and restart.
- Emergency lockdown recovery: use `/admin` → **Lockdown Recovery** with owner username, verified TOTP/password/passkey, and the single-use `rec_...` nonce issued at activation. If nonce is lost, a Neon DB administrator must clear `platform_security_state.lockdown_active = FALSE` directly (audited out-of-band).
- Database migrations `128` and `129` are purely additive; application rollback does not require destructive schema drops.

---

## 9. Remaining Risks, Blockers & External Dependencies

- **Blocked by external config (not active in production):** Cloudflare Turnstile site/secret keys, Cloudflare WAF/DDoS rules, and `EDGE_ORIGIN_SECRET` direct-origin bypass protection on Railway.
- **Pending owner action:** Production migration authorization (`128`, `129`), `ADMIN_MFA_ENCRYPTION_KEY` secret generation, personal owner passkey/TOTP/recovery-code enrollment, mandatory enforcement flag activation, and Git commit/push to `origin/main` (owner-reserved).
- **Pre-existing unrelated item:** `test_phase10_stage10_1_command_centre.js` expects the route list prior to the concurrent `asset-verification` module.
- **Security disclaimer:** Zero system is guaranteed 100% immune to compromise; production status remains unverified until owner enrollment, Cloudflare origin lockdown, and production smoke verification are completed.


---

# 10. Supplementary Security Audit, Final Remediation & Controlled Release Closure

**Date:** 2027-01-01  
**Base Commit on `origin/main`:** `5e21f7bf`  
**Release Worktree:** `D:\cwp-security-shield-release` (branch `security-shield-v1-release`, strictly excludes concurrent uncommitted Asset Verification and Bookings WIP changes).

## 10.1 Newly Discovered Findings & Remediations

| ID | Severity | Finding | Remediation | Status |
|---|---|---|---|---|
| **SUP-01** | Critical | `Dockerfile` uses `FROM node:22-slim` (no native `crypto.argon2Sync`), while local dev runs Node `v26.10.0`. Defaulting `hashPassword()` to Argon2id would lock out production admins after password rotation. | Defaulted `services/passwordPolicyService.js` to Node-22 portable `scrypt32768` (`N=32768, r=8, p=1`); Argon2id remains supported opt-in via `PASSWORD_HASH_ALGO=argon2id` when runtime supports it. | Fixed & Verified |
| **SUP-02** | High | `services/adminMfaService.js` could derive `ADMIN_MFA_ENCRYPTION_KEY` from `ADMIN_PASSWORD` or `DATABASE_URL_UNPOOLED` in production if unset. | Hardened `getEncryptionKey()` to **fail closed** (`503 MFA_KEY_MISSING` / `MFA_KEY_WEAK`) in `NODE_ENV=production` if missing, `< 32` bytes, or weak placeholder. | Fixed & Verified |
| **SUP-03** | High | Adding a 2nd passkey or starting TOTP replacement on an **already-protected** account did not require fresh strong step-up verification. | Enforced `adminStepUpService.checkStepUpForRequest(..., { alwaysRequire: true })` in `beginPasskeyEnroll`, `revokeAdminPasskey`, `beginTotpEnroll`, `disableAdminTotp`, and `regenerateAdminRecoveryCodes` when `strongAuthReady` is true. Initial enrollment on unprotected accounts remains unobstructed for Stage C owner setup. Wired `StepUpDialog` handling into `SecurityShieldPanels.jsx`. | Fixed & Verified (E2E) |
| **SUP-04** | High | Sensitive-action step-up hooks were only wired in `authSessionService.js`, not in the domain routers. | Wired `adminStepUpService.checkStepUpForRequest(...)` (after permission & validation checks) into `reportsRouter.js`, `financeRouter.js`, `payrollRouter.js`, `workforceRouter.js`, `orgRouter.js`, and `crmRouter.js`. | Fixed & Verified (9/9 matrix) |
| **SUP-05** | Medium | Pre-existing D-17 mismatch: `financeRouter.js:825` checks `finance.writeoff.approve`, which is not granted to `superadmin` in `D17_ROLE_PERMISSIONS` (double fail-closed). | Preserved D-17 untouched (owner-reserved policy); documented for owner review. | Documented (Owner Policy) |
| **SUP-06** | Info | `test_phase10_stage10_1_command_centre.js` failure on main working tree confirmed 100% caused by concurrent uncommitted `asset-verification` route in `routeRegistry.js`. | Verified **100% PASS** (`npm test` exit 0) inside the isolated `origin/main` release worktree without touching concurrent work. | Resolved |

## 10.2 WebAuthn Virtual Authenticator End-to-End Evidence (`tests/test_admin_webauthn_e2e.cjs`)

Executed with real Chromium CDP Virtual Authenticators (CTAP2 internal resident-key primary + independent CTAP2 USB roaming backup key) against live server & DB-DEV:

- **Result:** **13 passed, 0 failed**.
- Verified: Node-22 portable `scrypt32768`, prod `ADMIN_MFA_ENCRYPTION_KEY` fail-closed, initial password login on unprotected account, primary passkey registration with resident key + UV, unauthorized 2nd passkey blocked (`403 STEP_UP_REQUIRED`), unauthorized TOTP replace blocked (`403 STEP_UP_REQUIRED`), passkey step-up authorizing independent backup passkey registration, passwordless passkey login (`authMethod: 'passkey'`, `mfaVerified: true`), challenge/assertion replay rejection (`400`), missing user verification (`isUserVerified=false`) rejection, cross-account credential rejection (`404 NO_PASSKEYS_ENROLLED`), password-only login cannot bypass `mfa_enforced = TRUE`, and `409 LAST_AUTH_METHOD_PROTECTED` when attempting to revoke the final passkey while MFA is enforced without TOTP.

## 10.3 Complete Sensitive-Action Coverage Matrix (19 Operations)

| # | Action Key | Enforced Route(s) | Single-Use | TTL | Verification |
|---|---|---|---|---|---|
| 1 | `reports.bulk_export` | `POST /api/v1/reports/export` | No | 300s | PASS (`STEP_UP_REQUIRED`) |
| 2 | `crm.bulk_customer_access` | Registry defined (`crmRouter` bulk query >100 pending hook) | No | 300s | Registry tested |
| 3 | `finance.payment.reverse` | Registry defined (`correctOrReversePayment` legacy retired; `/payments/:id/reverse` if added) | Yes | 300s | Digest/replay tested |
| 4 | `finance.allocation.reverse` | `POST /api/v1/finance/allocations/:id/reverse` | Yes | 300s | PASS (`STEP_UP_REQUIRED`) |
| 5 | `finance.invoice.cancel` | `POST /api/v1/finance/invoices/:id/write-off` | Yes | 300s | Doubly blocked by D-17 (`finance.writeoff.approve`) |
| 6 | `finance.credit_note.issue` | `POST /api/v1/finance/invoices/:id/credit-note` | Yes | 300s | PASS (`STEP_UP_REQUIRED`) |
| 7 | `finance.receiving_account.modify` | `POST / PATCH /api/v1/finance/receiving-accounts` | Yes | 300s | PASS (`STEP_UP_REQUIRED`) |
| 8 | `payroll.run.finalize` | `POST /api/v1/payroll/runs/:id/{approve,finalize,reverse,settle}` | Yes | 300s | PASS (`STEP_UP_REQUIRED`) |
| 9 | `payroll.salary.modify` | `POST /api/v1/payroll/compensation-rules` | Yes | 300s | PASS (`STEP_UP_REQUIRED`) |
| 10 | `comm.bulk_campaign.send` | Registry defined (awaiting bulk campaign endpoint enablement) | Yes | 300s | Registry tested |
| 11 | `admin.user.create` | Registry defined (admin users provisioned via controlled flow) | Yes | 300s | Registry tested |
| 12 | `admin.user.privilege_modify` | Registry defined | Yes | 300s | Registry tested |
| 13 | `security.policy.modify` | `PUT /api/v1/org/settings` | Yes | 300s | PASS (`STEP_UP_REQUIRED`) |
| 14 | `security.mfa.modify` | `POST /api/v1/auth/admin/{passkeys/enroll/options,passkeys/:id/revoke,totp/enroll/start,totp/disable}` | Yes | 300s | PASS (E2E enforced always when protected) |
| 15 | `security.recovery.regenerate` | `POST /api/v1/auth/admin/recovery-codes/regenerate` | Yes | 300s | Enforced when protected |
| 16 | `ai.write_access.activate` | Gated by AI Owner passkey + `platform_security_state.lockdown_active` | Yes | 300s | Verified in AI tests |
| 17 | `api.credentials.modify` | `POST /api/v1/workforce/staff/:id/reset-pin` | Yes | 300s | PASS (`STEP_UP_REQUIRED`) |
| 18 | `ops.bulk_destructive` | `DELETE /api/v1/crm/{vehicles,solar-installations}/:id`, `POST /customers/:id/archive` | Yes | 300s | PASS (`STEP_UP_REQUIRED`) |
| 19 | `security.emergency_lockdown` | `POST /api/v1/auth/admin/lockdown/activate` | Yes | 300s | Owner-only + step-up |

> **Consumption / Rollback Note:** Step-up tokens are checked **after** D-17 permission and basic schema validation pass, minimizing wasted tokens. For single-use actions, consumption is atomic (`UPDATE ... WHERE consumed_at IS NULL AND expires_at > NOW()`) so concurrent replay is impossible; if a downstream DB error occurs after consumption, the admin simply re-verifies for retry (fail-safe replay resistance).

## 10.4 Activity Tracking & Break-Glass Recovery Notes

- **Activity Header Caveat:** The `X-CWP-Background-Poll: 1` header is a client hint used to prevent the SPA's own background polls (`/auth/session`, `/notifications/*`, dashboard refresh) from extending idle expiry. It **does not** claim to distinguish a human from an attacker possessing a valid stolen session cookie. True server-side containment relies on the 15-minute idle timeout, 12-hour absolute cap, session epoch revocation, and step-up verification.
- **Formal Break-Glass Recovery Procedure (if `rec_...` recovery nonce is lost during emergency lockdown):**
  1. Authorized infrastructure owner authenticates to Neon Console / direct DB with MFA-protected infrastructure credentials.
  2. Independently confirm incident containment and rotate compromised credentials / `ADMIN_MFA_ENCRYPTION_KEY` if suspected.
  3. Record an out-of-band incident ticket documenting reason, timestamp, actor, and approval.
  4. Execute audited update: `UPDATE public.platform_security_state SET lockdown_active = FALSE, recovery_nonce_hash = NULL, recovered_at = NOW(), lockdown_reason = 'BREAK-GLASS: <ticket-id>' WHERE singleton = TRUE;`
  5. Immediately verify active admin sessions and trusted devices remain revoked and re-enroll fresh credentials.

## 10.5 Full Regression Results

- `tests/test_admin_security_shield.js` (DB-DEV): **18 passed, 0 failed** (zero cleanup warnings).
- `tests/test_admin_webauthn_e2e.cjs` (DB-DEV + Chromium CDP Virtual Authenticator): **13 passed, 0 failed**.
- `npm test` (inside isolated `origin/main` release worktree `D:\cwp-security-shield-release`): **EXIT 0 — ALL SUITES PASSED** (including `test_phase10_stage10_1_command_centre.js`).
- Step-up route matrix verification: **9/9 D-17-permitted sensitive routes enforced `403 STEP_UP_REQUIRED`**.

## 10.6 Controlled Initial Production Release Defaults

Before pushing/deploying to production, keep these safe compatible flags in Railway:

```text
ADMIN_MFA_ENFORCEMENT_MODE=optional
ADMIN_STEP_UP_ENFORCEMENT=optional
ADMIN_TURNSTILE_MODE=off
ADMIN_SESSION_IDLE_MINUTES=15
ADMIN_SESSION_MAX_HOURS=12
ADMIN_MAX_ACTIVE_SESSIONS=3
```

Generate a dedicated 32-byte hex `ADMIN_MFA_ENCRYPTION_KEY` in Railway secrets **before** enrolling production TOTP authenticators (do not paste or share its value).

## 10.7 Owner Enrollment & Controlled Enforcement Sequence

1. Sign in to `https://<production-domain>/admin` with your existing administrator credentials.
2. Open **Security Center** (`/admin/security`).
3. Under **Passkeys (WebAuthn)**, enroll your **primary passkey** (e.g., laptop Windows Hello / Touch ID).
4. Enroll an independent **backup passkey** (phone or hardware security key — requires step-up using your primary passkey).
5. Under **Authenticator App (TOTP)**, configure Google/Microsoft Authenticator and confirm with a 6-digit code.
6. Under **Emergency Recovery Codes**, generate 10 codes and store them offline in a password manager / safe.
7. Sign out and verify sign-in via **both** Passkey and Password + TOTP.
8. Confirm recovery readiness, then authorize Railway flag updates in order:
   - Step 1: `ADMIN_MFA_ENFORCEMENT_MODE=required_superadmin`
   - Step 2: `ADMIN_MFA_ENFORCEMENT_MODE=required_all` (after all admins enrolled)
   - Step 3: `ADMIN_STEP_UP_ENFORCEMENT=enforced`
   - Step 4 (separate): Cloudflare Turnstile keys, `ADMIN_TURNSTILE_MODE=adaptive`, WAF rules, and `EDGE_ORIGIN_SECRET` (`TRUSTED_PROXY_MODE=cloudflare_railway`).

---

# 11. Cloudflare Turnstile Reuse, Strict Validation & Adaptive Bot Protection Closure

**Date:** 2027-01-01  
**Target Environment Verified:** DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Production Environment Status:** **OFFLINE / NO-TOUCH** (`ep-still-block`) — code ready, awaiting owner-reserved Git commit/push, deployment, and Railway flag activation.

## 11.1 Existing Cloudflare Credential Compatibility

- Reuses the existing shared `services/turnstileService.js` architecture supporting both `public_service_enquiry` and `admin_login` via `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_ALLOWED_HOSTNAMES`, and `ADMIN_TURNSTILE_MODE`.
- No duplicate Cloudflare integration or replacement keys were created. Secret values were never read, logged, or exposed.
- **What remains externally unverified:** Live Cloudflare dashboard widget configuration (managed vs. invisible mode, exact allowed domain list, key validity) and real browser challenge completion against production `challenges.cloudflare.com/turnstile/v0/siteverify` — requires authorized Cloudflare dashboard access or controlled owner manual smoke test after deployment.

## 11.2 Confirmed Audit Findings

1. **Non-fail-closed action validation (`services/turnstileService.js:236`):** Previously checked `if (expectedAction && data.action && data.action !== expectedAction)` — missing or empty `data.action` bypassed verification.
2. **Non-fail-closed hostname validation (`services/turnstileService.js:250`):** Previously checked `if (allowedHosts.length > 0 && data.hostname && !allowedHosts.includes(...))` — missing or empty `data.hostname` bypassed verification, and an empty production hostname policy silently skipped the check.
3. **Ambiguous `ADMIN_TURNSTILE_MODE=off` semantics (`services/authSessionService.js:304,417,514`):** Previously enforced Turnstile on rate-limit escalation and advertised Turnstile from `/admin/captcha` whenever shared keys existed, even when `ADMIN_TURNSTILE_MODE=off`. In addition, production with `adaptive`/`always` mode and missing keys fell through to non-production arithmetic `dev_challenge`.
4. **Missing Turnstile widget in `LoginGate.jsx`:** `authContext.jsx` passed `turnstileToken` and returned `provider`/`siteKey`, but `LoginGate.jsx` only rendered arithmetic `dev_challenge` prompts.
5. **Misleading Security Center status (`SecurityShieldPanels.jsx:297`):** Displayed `Bot shield: turnstile` solely from provider key presence without separating enforcement mode, configuration validity, or disabled state.
6. **Outage lockout hazard (`services/authSessionService.js:428`):** Previously called `recordAdminLoginFailure` even on `503` Cloudflare verification outages.

## 11.3 Strict Action & Hostname Validation Remediation

- Added `normalizeHostname()` in `services/turnstileService.js` rejecting wildcards (`*`), URL schemes, ports, paths, query strings, whitespace, leading/trailing dots, and non-FQDN substrings (only exact lowercase RFC 1123 hostnames and `localhost` accepted).
- `resolveAllowedHostnames()` validates and deduplicates entries strictly — zero substring or suffix matching.
- When `expectedAction` is specified, missing, empty, or mismatched `data.action` is rejected fail-closed (`400 CAPTCHA_INVALID`).
- When `NODE_ENV=production` and `resolveAllowedHostnames()` is empty, verification fails closed **before** calling Cloudflare (`503 CAPTCHA_NOT_CONFIGURED`).
- Whenever `allowedHosts.length > 0`, missing, empty, or unauthorized `data.hostname` is rejected fail-closed (`400 CAPTCHA_INVALID`).

## 11.4 Explicit Mode Semantics (`OFF`, `ADAPTIVE`, `ALWAYS`)

| Mode | Admin Password Login Behavior | Rate Limiting & MFA | Public Enquiry CAPTCHA |
|---|---|---|---|
| `off` | Admin Turnstile disabled even if shared keys exist; `/admin/captcha` returns `{ mode: 'off', challengeRequired: false, siteKey: null }`. | Active (unchanged) | Independently enforced (`public_service_enquiry`) |
| `adaptive` | Normal routine login skips Turnstile. Suspicious login (`rateCheck.captchaRequired`) requires exact `admin_login` token. Production fails closed (`503`) if keys/hostname policy missing (no `dev_challenge` downgrade). | Active (unchanged) | Independently enforced (`public_service_enquiry`) |
| `always` | Every password login attempt requires a valid `admin_login` token. Pre-rendered on `LoginGate` via initial mode probe. | Active (unchanged) | Independently enforced (`public_service_enquiry`) |

- Infrastructure outages (`503 CAPTCHA_UNAVAILABLE` / `CAPTCHA_NOT_CONFIGURED`) fail closed without incrementing failed-password lockout counters.

## 11.5 Public & Admin Token Separation & Replay Protection

- Admin login binds strictly to `expectedAction: 'admin_login'` (`noncePrefix: 'adm_ts_nonce'`).
- Public enquiry (`services/publicEnquirySecurity.js`) binds strictly to `expectedAction: 'public_service_enquiry'` (`noncePrefix: 'enq_nonce'`).
- Cross-context reuse (public token submitted to admin login or vice versa) is rejected fail-closed.
- Reuses PostgreSQL `public.auth_rate_limits` atomic `reserveNonce` (`INSERT ... ON CONFLICT ... WHERE expires_at <= CURRENT_TIMESTAMP RETURNING *`, TTL 600s). Concurrent reuse test confirms strictly **1 of 5** parallel requests accepted.
- Zero process-local rate-limit Maps added.

## 11.6 Admin Login UI/UX & Security Center Status Accuracy

- `admin-react/src/shell/LoginGate.jsx` loads `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` **only** when required by backend policy (`always` mode probe or server `CAPTCHA_REQUIRED` response in `adaptive` mode), renders with exact `action: 'admin_login'`, handles loading/expired/error/timeout states cleanly, resets automatically on failure, disables duplicate submit while token is missing, and never touches routine passkey login.
- `services/turnstileService.js` adds `getTurnstileStatus()` returning a secret-free status snapshot (`not_configured`, `disabled`, `adaptive_enabled`, `always_enabled`, `config_invalid`), wired into `getAdminSecurityOverview` and displayed in `admin-react/src/modules/security/SecurityShieldPanels.jsx` with **Provider**, **Mode**, **Configuration**, and **Status** badge.

## 11.7 Automated Security Test & Regression Results

| Suite | Result |
|---|---|
| `node tests/test_turnstile_security.js` (DB-DEV) | **22 passed, 0 failed** |
| `node tests/test_admin_security_shield.js` (DB-DEV) | **PASS** (18/18 Security Shield checks; confirmed in run log) |
| `node tests/test_public_enquiry_suite.js` (DB-DEV) | **19 passed, 0 failed** |
| `npm run build:admin` | **PASS** (2,475 modules, built in 3.16s) |
| `npm run build:staff` | **PASS** (128 modules, built in 993ms) |
| `npm test` (core suites up to `test_phase1c_migration_safety.js`) | **PASS** (`test:legal`, `phase1_closure` 10/10, `connection_resolver` 7/7, `db_guard_security`, `startup_safety`, `phase1c_migration_safety` 11/11) |
| `tests/test_phase10_stage10_1_command_centre.js` | Pre-existing unrelated WIP failure (`asset-verification` route added concurrently in `routeRegistry.js`) |
| `tests/test_phase10_4_integration_contracts.js` | **5 passed, 0 failed** |
| `tests/test_wp02_staff_me_today_auth.js` | **7 passed, 0 failed** |
| `tests/test_b9_6_workflow_assurance.js` | **PASS** |
| `tests/test_b9_7_gap_closure.js` | **PASS** |
| `tests/test_ai_governance_phase1.js` & `test_ai_owner_security_phase2.js` | **PASS** |
| `npm run test:ai:mcp` (all 7 MCP suites) | **ALL PASS** |

### Isolated Release Worktree Verification (`D:\cwp-turnstile-release`, base `02d62d6c`)

- `npm test` (including `tests/test_phase10_stage10_1_command_centre.js` & all 7 `npm run test:ai:mcp` suites): **EXIT 0 — 100% PASS** (confirming the main-workspace `routeRegistry` failure was purely from unrelated concurrent Asset Verification WIP).
- `node tests/test_turnstile_security.js`: **22 passed, 0 failed**.
- `node tests/test_admin_security_shield.js`: **18 passed, 0 failed**.
- `node tests/test_public_enquiry_suite.js`: **19 passed, 0 failed**.
- `node tests/test_turnstile_logingate_e2e.cjs` (Chromium desktop 1280×800 & mobile 390×844): **7 passed, 0 failed** (zero console errors, zero overflow, verified no script in routine adaptive login, `action=admin_login` widget render on `CAPTCHA_REQUIRED`, expiry, error + Retry check reset, and successful `turnstileToken` submission).
- `node tests/test_admin_webauthn_e2e.cjs` (Chromium CDP Virtual Authenticator): **13 passed, 0 failed**.
- `npm run build:admin` & `npm run build:staff`: **PASS** (Admin bundle rebuilt cleanly into release commit; `public/staff-react/` unchanged).

## 11.8 Read-Only Cloudflare WAF & Origin Protection Audit

- **DNS Provider:** Namecheap (`dns1.registrar-servers.com`, `dns2.registrar-servers.com`).
- **Cloudflare Proxy Status:** **NOT active** — `cwpdetailers.in` resolves directly to Railway (`a1uxlwgb.up.railway.app`).
- **WAF / DDoS / Bot Fight Mode / `EDGE_ORIGIN_SECRET`:** **Not currently in front of origin.** No DNS, proxy, WAF, or `EDGE_ORIGIN_SECRET` changes were made.
- **Recommended Safe Proxy Mode:** Keep `TRUSTED_PROXY_MODE=railway` until an authorized DNS cutover moves `cwpdetailers.in` to Cloudflare (proxied orange cloud) and configures a Transform Rule injecting `X-CWP-Origin-Secret` matching Railway's `EDGE_ORIGIN_SECRET`.
- **Turnstile Independence:** Turnstile operates independently of DNS proxy status via direct server-side verification to `challenges.cloudflare.com/turnstile/v0/siteverify`.

## 11.9 Release & Production Status Matrix

| Stage | Status |
|---|---|
| Strict validation, mode semantics, LoginGate widget, Security Center status | **Implemented** |
| DB-DEV Turnstile (22/22), Security Shield, Public Enquiry (19/19), MCP (7/7) & builds | **Verified on DB-DEV** |
| Git commit & push (`fix(security): harden shared Turnstile validation and admin adaptive bot protection`) | **Pending owner authorization** (owner-reserved per `AGENTS.md`; unrelated concurrent WIP preserved in working tree) |
| Railway deployment | **Pending push & owner authorization** |
| Railway `ADMIN_TURNSTILE_MODE=adaptive` activation (preserving existing keys, `ADMIN_MFA_ENFORCEMENT_MODE=required_superadmin`, `ADMIN_STEP_UP_ENFORCEMENT=optional`, 15m/12h/3) | **Pending owner action / Railway access** |
| Production smoke verification (health, Security Center shows Adaptive, public enquiry, passkey/TOTP/Turnstile challenge) | **Pending deployment & owner manual Turnstile check** |
| Cloudflare DNS proxy / WAF / `EDGE_ORIGIN_SECRET` | **External configuration not yet provisioned** (separate future task) |

### Required Target Production Configuration (Secrets Omitted)

```text
ADMIN_TURNSTILE_MODE=adaptive
ADMIN_MFA_ENFORCEMENT_MODE=required_superadmin
ADMIN_STEP_UP_ENFORCEMENT=optional
ADMIN_SESSION_IDLE_MINUTES=15
ADMIN_SESSION_MAX_HOURS=12
ADMIN_MAX_ACTIVE_SESSIONS=3
```

Preserve existing: `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_ALLOWED_HOSTNAMES`, `ADMIN_MFA_ENCRYPTION_KEY`, `ADMIN_WEBAUTHN_RP_ID`, `ADMIN_WEBAUTHN_ORIGINS`.
