# CWP Phase 3 — Regression & Release Handover Register

**Status:** **Phase 3 & 3.1 Verification Complete** (30 December 2026) — see [CWP_ADMIN_PANEL_PHASE3_REGRESSION_AND_VERIFICATION_REPORT.md](CWP_ADMIN_PANEL_PHASE3_REGRESSION_AND_VERIFICATION_REPORT.md).  
**Final Automated Results:** `npm run build:admin` PASS, `npm run typecheck:staff` PASS, `npm run build:staff` PASS, `npm test` PASS (`exit 0`, `1m33s`), `node tests/test_admin_phase3_a11y_and_responsive.cjs` PASS (**22/22 Light & Dark scans = `0` critical / `0` serious violations; 210/210 responsive checks `0px` overflow; exact 1:1 `brandingRequests` (45) & `sseRequests` (45)**), `node scratch/verify_job_report_fixture.cjs` PASS (fixture cleaned up).  
**Prepared At (Historical Phase 2 Handover):** Baseline commit `7e8453a` (`origin/main`) → `53551c4` → `58322d7` → `aecef7f`.  
**Production Environment:** Active Production (`ep-still-block`), `.env.prod*`, and Google Sheets remain **UNTOUCHED** per `AGENTS.md`. Railway deployment inspection awaits `railway_mcp` sign-in.

---

## 1. Automated Verification Run Ledger (Post-Final-Edit Truthfulness Record)

| Suite / Command | Outcome | Coverage & Exact Notes |
|---|---|---|
| `npm run typecheck:staff` | **PASS** (0 errors) | Clean TypeScript/JSDoc verification on `staff-react/`. |
| `npm run build:staff` & `npm run build:admin` | **PASS** | Built production bundles into `public/staff-react/` & `public/admin-react/`; `check-staff-i18n.cjs` passed. |
| `git diff --check` | **PASS** (exit `0`) | Zero trailing whitespace or mixed-EOL errors after LF entrypoint normalization. |
| `npm test` | **PASS** (exit `0`) | Legal (4 docs), Phase 1 closure (10/10), Connection resolver (7/7), DB guard (16/16), Startup safety, Migration safety (11/11), Command Centre Stage 10.1 (6/6), Integration contracts 10.4 (5/5), WP-02 Staff Auth (7/7), WS-B9.6, WS-B9.7, AI Governance & MCP suites (all assertions passed). |
| `npm run verify:release -- --db-dev` | **PASS** (**26/26**) | All DB-DEV migration checksums (82), Finance/Payroll/CRM/Concurrency PostgreSQL suites, Attendance & Job Report (`9` assertions) tests, builds, generated bundle validation, Playwright Light/Dark (`1440/768/390`) UI checks (`test_payment_dues_ui.cjs`, `test_staff_workflow_ui.cjs`, `test_batch04_business_ui.cjs`), working tree diff, and staged diff passed cleanly. |
| `node tests/test_phase1_e2e_scenarios_ah.js` | **PASS** (8/8 Scenarios A–H) | End-to-end live DB-DEV scenarios: Car Wash, DCC Route, Solar-only, Combined Both, Reschedule/Cancel Draft Voiding, Payment Verify/Allocate/Reverse, Leave Overlap & Payroll Finality (`D-18`), Concurrency Conflict & `D-17`. |
| `node tests/test_phase1_addon_and_reservation_lifecycle.js` | **PASS** (5/5) | `addon_credit` issuance/consumption/reopen reversal, `staff_time_reservations` sync & release, job report projection. |
| `node tests/test_phase1_leave_concurrency_pg.js` | **PASS** (2/2) | Two independent DB-DEV connections verifying concurrent overlapping leave block (`409`) with zero prior leave rows. |
| `node tests/test_staff_tracking_api.js` | **PASS** (23/23) | Spatial math, GPS jitter/glitch filters, `service_jobs` GPS columns, `/api/v1/tracking/*` & RBAC. |
| `node tests/test_b4_payroll_and_hours_classifier.js` | **PASS** (16/16) | 30-min block classifier, `OD-ATT-02` NULL shift fail-closed, 30-day denominator across Feb/Dec, advance cap & PG payroll run. |
| `node tests/test_phase1b_financial_integrity.js` | **PASS** (13/13) | Financial creation invariants, `legacy_unverified`, TX rollbacks, cron sweeps. |
| `node tests/test_packages_and_entitlements_qa.js` | **PASS** (12/12) | Versioned catalogue, ledger invariants, over-redemption prevention, `/api/v1/catalogue/*` RBAC. |
| `node tests/test_staff_booking_visibility_and_assignment_regression.js` | **PASS** (12/12) | Role/capability separation, `reassignSpecialJob` enrolled transfer & `in_progress` block, SSE target matching. |
| `node tests/test_phase1_browser_chromium_e2e.js` | **PASS** (3/3 browsers) | Live server on DB-DEV (`3099`): Public `/` Car/Solar/Both `POST /api/leads` (201), Admin portal real login + 6 modules, Staff PWA mobile login + `D-18`. |
| `node tests/test_admin_rendering_and_reliability_e2e.js` | **PASS** (12/12) | Live server (`5997`): Cache-Control headers, 14 direct route reloads without raw icon leaks, 390px drawer, 500/Empty/Retry, slow skeleton, blocked font fallback, 403 non-retry, 401 login lock. |
| `node tests/test_phase1_lead_both_and_public_validation.js` | **PASS** | Public validation & Both conversion persistence. |
| `node tests/test_lead_source_attribution_and_quotation.js` | **PASS** (13/13) | Lead attribution sources, reference links, quotes, conversion privacy & RBAC. |
| `node tests/test_d17_rbac_and_payroll_attribution_migration.js` | **PASS** (5/5) | D-17 payment allocation RBAC & migration `090` attribution locks. |
| `node tests/test_finance_canonical_billing_remediation.js` | **PASS** (6/6) | Canonical `public.billing_documents` invoices, credit notes, write-offs, contract billing, schema preflight. |
| `node tests/test_b6_a_solar_pricing.js` | **PASS** (9/9) | Solar pricing slabs, Models A/B/C, GST, deterministic pricing hash. |
| `node tests/test_b6_c_staff_rules_workforce.js` | **PASS** (2/2) | Weekly-off, paid/unpaid leave, training stipend, fuel km & PG payroll integration. |
| `node tests/test_command_centre_accuracy_and_links.js` | **PASS** (4/4) | W1 DCC window, W3 un-routed vehicles, W6 skips, W7 org scope. |
| `scratch/verify_phase2_matrix.cjs` + live `browser` subagent (`d9aca49c`) | **PASS** (44 assertions, 63 width checks, 23 routes) | `320px–1920px` Light + Dark matrix (`0px` overflow), after-screenshot visual audit, interactive modal/filter/reports/Staff verification. |

---

## 2. Suites Blocked by Environment Competition or Superseded Pre-V2 Test Harness Contracts

Phase 3 must address or isolate the following suites before CI automation:

1. **`npm run test:comm` (`tests/test_communication_center.js`):**
   - **Observed Result:** Failed at worker claims (`line 338: 'queued'`, isolated re-run `line 386: 'claimed'` instead of `'suppressed'`) because an outside local `npm run dev` (`node server.js` PID `29776`, port `3005`, `COMM_WORKER_ENABLED=true` from `.env`) actively polls `ep-weathered-frost-bi6gwflo` every `5000ms` and claims test rows inserted by `test_communication_center.js` mid-test.
   - **Phase 3 Action:** Run `npm run test:comm` only with all local/remote `COMM_WORKER_ENABLED=true` processes against `DB-DEV` stopped (passed 30/30 during Phase 1 closure when isolated).
2. **Legacy Pre-V2 Mocked Browser Suites (`test_phase8_browser_e2e.js`, `test_phase9_browser_e2e.js`, `test_phase2_browser_workflows_e2e.js`):**
   - **Observed Reason for Failure:** All three still mock retired `POST /api` action switches (`verifyAdminSession`, `verifyAdminPassword`, `staffPortalLogin`, `getStaffData`) and pre-V2 tab labels (`Invoices, GST & Refunds`, `Payroll Runs & Settlement`). Note that `verify:release` Playwright suites, `test_phase1_browser_chromium_e2e.js`, and `test_admin_rendering_and_reliability_e2e.js` verify the canonical `/api/v1/*` bundles instead.
   - **Phase 3 Action:** Rewrite or formally retire these three historical mocked scripts to use canonical `/api/v1/*` endpoints.
3. **Stale Pre-Redesign / Single-Field Login E2E Scripts (`test_communication_center_e2e.js`, `test_b6_browser_e2e.js`):**
   - `test_communication_center_e2e.js` asserts superseded Communication Center headings (`Total Messages`, `Routing Matrix` tab relocated under Settings/Delivery Configuration).
   - `test_b6_browser_e2e.js` (`line 198`) only fills `Enter admin password` without filling `Enter your username` (`admin`), failing native HTML `required` submission since D-17 multi-admin login.
4. **Partially Superseded Legacy Integration Tests:**
   - `tests/test_b6_b_solar_contracts_visits.js`: 4/6 passed; 2 failed (`Assigned to a different business unit` inside `schedulingPolicyService`) because later D-17 cross-BU strictness rejects assigning staff from a different/unmatched BU without matching test seed.
   - `tests/test_booking_cancel_and_settle_qa.js`: Fails on line 50 checking retired `server.js` `POST /api` allowlist (`getBookingCancellationPreview`).
   - `tests/test_p0_payroll_financial_integrity.js`: Fails on line 215 expecting pre-`OD-ATT-02` auto-deduct warning text; active authoritative checks are in `test_payroll_integrity_remediation.js` (10/10 pass) and `test_b4_payroll_and_hours_classifier.js` (16/16 pass).

---

## 3. Open Owner Decisions (`CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` & `CWP_B10_8_MASTER_OWNER_DECISION_REGISTER.md`)

All unresolved business policies remain fail-closed (no invented policies or rates):
- `D-01`–`D-07`: Operational serviceability, cancellation/credit timelines, and settlement cutoffs awaiting formal sign-off.
- `D-10`: Fuel reimbursement per-km rates and eligibility policies remain database/config-gated per BU.
- `D-12`: GST applicability, HSN/SAC defaults, and receipt/refund tax voucher templates remain policy-guarded.
- `D-13`: Refund/credit-note supervisor vs finance vs owner approval thresholds remain fail-closed.
- `D-15`, `D-19`, `D-20`: Solar pricing discounts, custom quotes, and AI WhatsApp/CRM automation activation remain owner-governed.

---

## 4. Production Deployment & Phase 3 Gate Checklist

1. Stop competing `DB-DEV` dev workers and verify `npm run test:comm` (30/30) passes cleanly in isolation.
2. Owner reviews working-tree changes + `7e8453a` delta and explicitly authorizes `git commit`, `git push` to `origin/main`, Railway deploy, and production migration verification against `ep-still-block` after separate authorization.
3. Update or retire the 5 stale browser/legacy harness files listed in Section 2 during Phase 3 CI hardening.
4. Execute final Linux `docker build` + production smoke verification after owner deployment sign-off.
