# CWP Production Release Candidate Test Report

**Document ID:** `CWP_PRODUCTION_RELEASE_CANDIDATE_TEST_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 18:06 +05:30`  
**Workspace:** `E:\CWP DATA APP\cwp customer data app` (`cwp-staff-viewer@3.2.1`)  
**Database Target:** New Neon Dev DB (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`)  

---

## 1. Executed Test Suites (Observed Commands, Exit Codes & Totals)

| Suite / Command | Scope | Result | Exit Code |
|---|---|---|---:|
| `npm test` (with `NODE_PATH=E:\CWP DATA APP\node_modules`) | 19 chained suites (`test_phase1_closure.js` [10/10], `test_connection_resolver.js` [7/7], `test_hardening_qa.js`, `test_regression_p2_3.js`, `test_card_location_display.js`, `test_staff_auto_sync_qa.js`, `test_p3_mobile_and_login_persistence.js`, `test_daily_clean_reports_backend.js`, `test_pwa_staff_qa.js`, `test_staff_login_logout_branded_qa.js`, `test_whatsapp_direct_image_share_qa.js`, `test_bilingual_search.js`, `test_aura_design_tokens_admin_qa.js`, `test_kanban_compact_dnd_qa.js`, `test_alarming_dispatch_sound_qa.js`, `test_package_validity_shadowing_qa.js`, `test_leads_convert_catalog_qa.js`, `e2e_brd/run_e2e.js --self-test --tier=all --browser=http`, `e2e_brd/run_e2e.js --dry-run` [132 scenarios]) | **PASS** (42s) | `0` |
| `node tests/test_track_b1_pg_adapters.js` | Track B1 PG repository adapters (mocked: schema fail-closed `503`, entitlement ledger, slot/closure, contracts, finance, payroll) | **6 passed, 0 failed** | `0` |
| `node tests/test_phase10_4_integration_contracts.js` | 71 Admin + 13 Staff `POST /api` action mappings, 401/403 separation, `/api/v1/auth/session`, `/workforce/me/today`, 12-widget Command Centre | **4 passed, 0 failed** | `0` |
| `node tests/test_d09_training_pay_policy.js` | D-09 training-day pay policy, RBAC & BU isolation | **3 passed, 0 failed** | `0` |
| `node tests/test_wp01_payroll_fuel_proration_incentives.js` | WP-01 fail-closed fuel rates, proration, incentives, finalized payroll immutability | **4 passed, 0 failed** | `0` |
| `node tests/test_wp02_staff_me_today_auth.js` | WP-02 staff cookie auth, IDOR `403` isolation, CSRF enforcement | **7 passed, 0 failed** | `0` |
| `node tests/test_phase11_4_boot_safety.js` | `Procfile`/`npm start` boot safety, production env validation, zero secret leakage, migration safety | **7 passed, 0 failed** | `0` |
| `node tests/test_admin_security_basic_01_qa.js` | Security headers, HttpOnly cookies, CSRF, session rotation, device revoke, rate limit, CAPTCHA, lockout, idle timeout | **47 passed, 0 failed** | `0` |
| `node tests/test_phase10_stage10_3_admin_modules.js` | 12/12 React Admin routes, lazy loading, D-17 7-role matrix, Finance/Payroll/Staff/Security module contracts | **8 passed, 0 failed** | `0` |
| `node --check server.js` | Syntax check on main server entrypoint | **PASS** | `0` |
| `node migrations/migrate.js --status` | Verified local safety guard refuses running migrations on DB classified as production without explicit override | **Blocked as designed (`BLOCKED_PRODUCTION_TARGET`)** | `1` |

---

## 2. Checks Not Re-Executed in This Session (Honest Status)

| Check | Status | Notes |
|---|---|---|
| `vite build` (`build:admin`, `build:staff`) | **NOT_RUN_LOCAL_TOOL_MISSING** | `vite` binary is not installed in `E:\CWP DATA APP\node_modules\.bin`; pre-built bundles exist in `public/admin-react/index.html` and `public/staff-react/index.html`. |
| Playwright Live Browser Suite (`npm run test:e2e`) | **NOT_RE_RUN** | Not re-executed in this session; prior browser verification is recorded in [CWP_FINAL_BUSINESS_ACCEPTANCE_REPORT.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_FINAL_BUSINESS_ACCEPTANCE_REPORT.md) and `test-artifacts/`. |
| Physical Device UAT (Android Chrome / iOS Safari) | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | See [CWP_STAFF_PHYSICAL_DEVICE_UAT_REPORT.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_STAFF_PHYSICAL_DEVICE_UAT_REPORT.md). |

---

## 3. Financial & Database Integrity Verification (Direct PG Queries)

Verified directly against `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`:
- `bookings`: `49` rows, `total_amount = ₹67,800.00`, `paid_amount = ₹1,600.00`, `due_amount = ₹66,200.00`, variance = `₹0.00`.
- `payments`: `7` confirmed rows (`₹4,900.00`: `₹1,600.00` Case B + `₹3,300.00` UAT/WF07), `0` duplicate payments for `1b38c473`.
- `financial_ledger_entries`: `8` rows (incl. `₹1,900.00` Case A waiver), `0` duplicate `idempotency_key`s.
- `meta.schema_migrations`: `57` rows (`001`–`057`); `128` `public` base tables + `1` view + `8` triggers.
