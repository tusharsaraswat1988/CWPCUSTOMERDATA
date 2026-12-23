# CWP Communication Center — Test & Verification Report

**Target Database:** DB-DEV (`ep-weathered-frost-bi6gwflo`, `neondb`)  
**Production Database:** Untouched / Offline  
**Provider Mode During Testing:** Mock adapters (`COMM_MOCK_MODE=true`), live providers disabled (`COMM_*_LIVE_ENABLED=false`)

---

## 1. Automated Suites Executed

| Suite | Command | Scope | Result |
|---|---|---|---|
| Communication Center 30-Scenario Suite | `node tests/test_communication_center.js` | Unit + DB-DEV Integration (all 30 required scenarios) | **PASSED** (`PASS: 1–30`) |
| Communication Center Chromium E2E | `node tests/test_communication_center_e2e.js` | Live `server.js` + DB-DEV + Playwright Chromium across all UI tabs, Manual Retry, Template Preview, Unified Inbox, OTP Security | **PASSED** (0 page errors) |
| Admin React Production Build | `npm run build:admin` | Vite 6 + Tailwind v4 production bundle verification | **PASSED** |
| Regression: Phase 1 Closure | `node tests/test_phase1_closure.js` | Core capability, booking, staff portal & legacy retirement checks | **PASSED** (10/10) |
| Regression: Connection Resolver / DB Guard / Startup Safety | `test_connection_resolver.js`, `test_db_guard_security.js`, `test_startup_safety.js` | DB URL resolution & prod-host guards | **PASSED** |
| Regression: Phase 1C Migration Safety | `node tests/test_phase1c_migration_safety.js` | Migration order, checksums, locks, preflight | **10/11 passed** (1 pre-existing `schemaPreflight` mismatch on `customer_code_seq` / `lead_code_seq` from pre-existing uncommitted `customersRepo.js` + `087_customer_id_standardization.sql`; zero Communication Center tables/repos missing) |
| Regression: Phase 10.1 Command Centre & Route Registry | `node tests/test_phase10_stage10_1_command_centre.js` | Updated for `/communications` route; all 7 D-17 roles & scope guards | **PASSED** (6/6) |
| Regression: Phase 10.4 Integration Contracts | `node tests/test_phase10_4_integration_contracts.js` | 158 admin `/api/v1/*` endpoints, CSRF, 401/403 separation | **PASSED** (5/5) |
| Regression: WP-02 Staff Auth & B9.6 / B9.7 Suites | `test_wp02_staff_me_today_auth.js`, `test_b9_6_workflow_assurance.js`, `test_b9_7_gap_closure.js` | Staff `/me/today`, D-17/D-18 isolation, finance/solar/reports | **PASSED** |

---

## 2. Scenario Verification Matrix (30 / 30 Verified)

| # | Scenario | Verification Type | Status |
|---|---|---|---|
| 1 | All channels disabled -> dispatch suppressed | Integration (DB-DEV) | Passed |
| 2 | Single channel enabled -> single channel dispatched | Integration (DB-DEV) | Passed |
| 3 | Multiple channels enabled -> concurrent parallel dispatch | Integration (DB-DEV) | Passed |
| 4 | One channel fails while sibling channels succeed | Integration (DB-DEV) | Passed |
| 5 | Manual retry of failed channel never resends successful sibling | Integration (DB-DEV) | Passed |
| 6 | Live Routing Matrix rechecked by worker immediately before send | Integration (DB-DEV) | Passed |
| 7 | Global Mandatory Deny overrides all rules & blocks dispatch | Integration (DB-DEV) | Passed |
| 8 | OTP zero automatic retries (DB CHECK + worker + manual retry block) | Integration (DB-DEV) | Passed |
| 9 | Customer Resend OTP creates new explicit dispatch group & challenge | Integration (DB-DEV) | Passed |
| 10 | OTP 60s resend cooldown, rate limits & emergency shutdown | Integration (DB-DEV) | Passed |
| 11 | OTP expiry, max 5 failed attempts lock, and single-use consumption | Integration (DB-DEV) | Passed |
| 12 | Manual Retry restricted to `failed` messages only | Integration (DB-DEV) | Passed |
| 13 | Manual Retry role permissions (`superadmin`, own-BU `business_unit_admin`, 403 for `city_manager`) & Routing Matrix write restriction (`COMM-D22`) | Integration (DB-DEV) | Passed |
| 14 | 3-retry limit per dispatch group | Integration (DB-DEV) | Passed |
| 15 | 10-retry per-actor per-minute limit | Integration (DB-DEV) | Passed |
| 16 | 60-second cooldown & mandatory >=10 non-whitespace char reason | Integration (DB-DEV) | Passed |
| 17 | Concurrent duplicate manual retry race prevention (`Promise.allSettled`) | Integration (DB-DEV) | Passed |
| 18 | Uncertain acceptance reconciliation & duplicate-risk acknowledgement | Integration (DB-DEV) | Passed |
| 19 | Email complaint suppression (`email_complaint_recorded`) separate from bounce | Integration (DB-DEV) | Passed |
| 20 | Transactional email remains eligible after marketing complaint | Integration (DB-DEV) | Passed |
| 21 | Webhook signature enforcement (401 on invalid), deduplication, & `email.opened` ignored (`COMM-D24`) | Integration (DB-DEV) | Passed |
| 22 | Late webhook status healing (`receipt_unconfirmed` -> `delivered`) | Integration (DB-DEV) | Passed |
| 23 | Receipt wait timeout (`receipt_unconfirmed` when polling unsupported) | Integration (DB-DEV) | Passed |
| 24 | BU/City isolation on logs, consent & inbox conversations | Integration (DB-DEV) | Passed |
| 25 | Cross-BU `city_id` ownership rejection at PostgreSQL level (Composite FK) | Integration (DB-DEV) | Passed |
| 26 | Staff role denied access to Communication Center & Payroll (`D-17`/`D-18`) | Integration (DB-DEV) | Passed |
| 27 | Template version increment & immutable approved-version trigger | Integration (DB-DEV) | Passed |
| 28 | Worker 60s lease recovery (normal message re-queued; `security_otp` -> `failed`) | Integration (DB-DEV) | Passed |
| 29 | Secret, API key, mobile & OTP plaintext redaction | Unit + DB-DEV | Passed |
| 30 | Mock mode isolation & disabled live external providers | Unit + Adapter | Passed |

---

## 3. Defects Discovered & Fixed During Verification

1. **PostgreSQL `42P18` parameter type inference** in `communicationRepo.js` parameterized `CASE WHEN $2 THEN ...`: fixed with explicit SQL parameter casts (`$2::boolean`, `$2::varchar(...)`, etc.).
2. **OTP failed-attempt rollback bug** in `otpService.verifyOtp`: `recordFailedAttempt` and `markExpired` previously ran inside `db.withTransaction` before throwing HTTP 400/429/410, which rolled back `attempt_count`. Fixed by returning `{ error }` from the transaction callback so DB state commits before throwing.
3. **Mock email webhook event naming** in `mockAdapter.js`: added `'email.delivered'`, `'email.sent'`, `'email.delivery_delayed'`, `'email.failed'` alongside bare event names so late webhook healing works uniformly across mock and Resend payloads.
4. **Email complaint suppression priority** in `communicationEngineService.evaluateChannelConsent`: prioritized `email_complaint_recorded` check before generic `marketing_opt_out` on email channel for clearer `email_complaint_suppressed` audit reason.
5. **Transaction socket resilience** in `db/index.js`: attached an error listener during `withTransaction` and passed `Boolean(clientError)` to `client.release(...)` to discard broken sockets cleanly.

---

## 4. Visual Evidence (Playwright Chromium Screenshots)

Captured under `screenshots/comm_center/`:
- `01_dashboard.png` — Communication Center Dashboard KPIs & scope selectors
- `02_routing_matrix.png` — Routing Matrix effective preview & rule management
- `03_message_logs.png` — Message Logs with masked recipient & `Retry (0/3)` button
- `04_templates_preview.png` — Bilingual template list & live preview dialog
- `05_consent.png` — Consent, preferences & complaint evidence screen
- `06_unified_inbox.png` — Unified Inbox thread viewer & reply composer
- `07_otp_security.png` — OTP Security KPIs & Emergency Shutdown panel
