# CWP Communication Center — Test & Verification Report

**Audit Date:** 2026-12-23  
**Target Database:** DB-DEV (`ep-weathered-frost-bi6gwflo`, `neondb`)  
**Production Database:** Untouched / Offline  
**Provider Mode During Testing:** Mock adapters (`COMM_MOCK_MODE=true`), live providers disabled (`COMM_*_LIVE_ENABLED=false`)

---

## 1. Automated Suites Executed (Post-Final-Edit)

| Suite | Command | Scope | Result |
|---|---|---|---|
| Communication Center Suite | `node tests/test_communication_center.js` | Unit + DB-DEV Integration (all 30 scenarios + audit checks: OTP lease encryption scrub, concurrent resend serialization, `OTP_SUPERSEDED`, `COMM-D23` manual retry consent recheck, channel-specific consent, security OTP non-blocking) | **PASSED** (All scenarios verified) |
| Communication Center Chromium E2E | `node tests/test_communication_center_e2e.js` | Live `server.js` + DB-DEV + Playwright Chromium across all tabs, Manual Retry, Template Preview, Unified Inbox, OTP Security | **PASSED** (0 page errors) |
| Admin React Production Build | `npm run build:admin` | Vite 6 + Tailwind v4 production bundle verification | **PASSED** |
| Migration 086 Idempotency | `migrate.runMigration` on DB-DEV | Re-run migration runner against `ep-weathered-frost-bi6gwflo` | **PASSED** (`appliedCount: 0`, `verifiedCount: 56`, `driftWarnings: 0`) |
| Phase 1C Isolation Proof | `schemaPreflight.runSchemaPreflight` excluding pre-existing `customersRepo.js` / `087` | Verifies zero Communication Center migration/repository gaps | **PASSED** (`status: "COMPATIBLE"`, `missing: []`) |
| Regression: Phase 1 Closure | `node tests/test_phase1_closure.js` | Core capability, booking, staff portal & legacy retirement | **PASSED** (10/10) |
| Regression: Phase 10.1 Command Centre | `node tests/test_phase10_stage10_1_command_centre.js` | D-17 route visibility & Command Centre isolation | **PASSED** (6/6) |
| Regression: Phase 10.4 Integration Contracts | `node tests/test_phase10_4_integration_contracts.js` | Canonical `/api/v1/*` contracts, CSRF, 401/403 separation | **PASSED** (5/5) |
| Regression: WP-02 Staff Auth & B9.6 / B9.7 | `test_wp02_staff_me_today_auth.js`, `test_b9_6_workflow_assurance.js`, `test_b9_7_gap_closure.js` | Staff `/me/today`, D-17/D-18 isolation, finance/solar/reports | **PASSED** |
| Regression: Phase 1C Migration Safety | `node tests/test_phase1c_migration_safety.js` | Migration order, checksums, locks, preflight | **10/11 passed** (1 independently isolated pre-existing mismatch on `customer_code_seq`/`lead_code_seq` from uncommitted `customersRepo.js` + `087_customer_id_standardization.sql`) |

---

## 2. Four Mandatory Audit Areas — Verification Summary

| Area | Finding & Resolution |
|---|---|
| **A. OTP Failure & Worker Lease Recovery** | Confirmed `security_otp` enforces `retry_budget = 0` at DB, worker, and manual retry layers. All 4 failure paths (provider rejection, uncertain timeout, pre-dispatch lease expiry, post-accept crash) transition to terminal `status = 'failed'` with `retry_count = 0`, scrub `rendered_content_enc = NULL` (added to `recoverExpiredLeases` during audit), and block both automatic and Admin manual retries. `dead_letter` applies only when `retry_budget > 0` is exhausted. |
| **B. Resend OTP Challenge Lifecycle** | Confirmed Resend OTP creates a **new** `otp_challenges` row with a fresh OTP, fresh `dispatch_group_id`, `parent_challenge_id`, and `resend_count + 1`, while atomically superseding prior active challenges (`status = 'superseded'`) under `pg_advisory_xact_lock`. Concurrent resends serialize cleanly (`1` succeeds, `2nd` gets `429 OTP_COOLDOWN_ACTIVE`); verifying a superseded challenge fails with `409 OTP_SUPERSEDED`. |
| **C. Canonical Message Categories & Consent Mapping** | Extracted shared `services/communications/consentPolicy.js` mapping all 5 DB categories (`security_otp`, `transactional`, `operational_alert -> operational`, `reminder -> transactional`, `marketing`) and wired it uniformly across dispatch, worker pre-send recheck, and `COMM-D23` manual retry compliance recheck. Added channel opt-in checkboxes to `CommConsentTab.jsx`. |
| **D. Phase 1C Regression Isolation** | Proven **independently existing unrelated failure**: `086_communication_center.sql` and Communication Center repos do not reference `customer_code_seq` or `lead_code_seq`; `schemaPreflight` passes `COMPATIBLE` (`missing: []`) when excluding pre-existing uncommitted `customersRepo.js` and `087_customer_id_standardization.sql`. |

---

## 3. Visual Evidence

Captured in `screenshots/comm_center/` (`01_dashboard.png` through `07_otp_security.png`) via Playwright Chromium against live `server.js` + DB-DEV.
