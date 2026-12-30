# CWP Phase 3 — Regression Test Register

**Date (`Asia/Kolkata`):** 30 December 2026 | **Baseline:** `2f690c0`.

| Test File / Command | Capability Covered | Env Required | Command | Result | Classification |
|---|---|---|---|---|---|
| `npm test` | Legal, Phase 1 closure, connection resolver, DB guard, startup, migrations, Command Centre, contracts, WP-02, B9.6, B9.7, AI Governance & MCP | DB-DEV | `npm test` | **PASS** (exit `0`, `1m20s`) | Active |
| `npm run test:comm` | Communication Center (30 scenarios: routing, OTP, retry, webhooks, lease recovery) | DB-DEV (isolated worker) | `npm run test:comm` | **PASS** (30/30, `1m18s`) | Active |
| `tests/evidence-capture-security.test.js` | Live-camera-only evidence, dHash, EXIF SHA-256, GPS freshness | Unit | `node tests/evidence-capture-security.test.js` | **PASS** (12/12) | Active |
| `tests/test_b6_b_solar_contracts_visits.js` | Solar multi-site contracts, visits, D-17 cross-BU rejection, IDOR | DB-DEV | `node tests/test_b6_b_solar_contracts_visits.js` | **PASS** (6/6) | **Updated** |
| `tests/test_booking_cancel_and_settle_qa.js` | Pro-rata math, Date normalization, canonical `/api/v1/bookings`, `void_draft` | Unit | `node tests/test_booking_cancel_and_settle_qa.js` | **PASS** | **Updated** |
| `tests/test_phase1b_financial_integrity.js` | Financial creation, PATCH guards, TX rollbacks, offline sync w/ `sharp` JPEG | Unit | `node tests/test_phase1b_financial_integrity.js` | **PASS** (13/13) | **Updated** |
| `tests/test_finance_canonical_billing_remediation.js` | Canonical `billing_documents` invoices, credit notes, write-offs, preflight | DB-DEV | `node tests/test_finance_canonical_billing_remediation.js` | **PASS** (6/6) | Active |
| `tests/test_d17_rbac_and_payroll_attribution_migration.js` | D-17 payment allocation RBAC & Migration `090` locks | DB-DEV | `node tests/test_d17_rbac_and_payroll_attribution_migration.js` | **PASS** (5/5) | Active |
| `tests/test_payroll_integrity_remediation.js` | Payroll exceptions, stale fingerprint, immutability, DB-DEV TX lock #25 | DB-DEV | `node tests/test_payroll_integrity_remediation.js` | **PASS** (10/10) | Active |
| `tests/test_b4_payroll_and_hours_classifier.js` | 30-min classifier, `OD-ATT-02`, 30-day denominator, advance cap | DB-DEV | `node tests/test_b4_payroll_and_hours_classifier.js` | **PASS** (16/16) | Active |
| `tests/test_b6_a_solar_pricing.js` | Solar slabs, Models A/B/C, GST, pricing hash | DB-DEV | `node tests/test_b6_a_solar_pricing.js` | **PASS** (9/9) | Active |
| `tests/test_b6_c_staff_rules_workforce.js` | Weekly-off, leave, training stipend, fuel km & PG payroll | DB-DEV | `node tests/test_b6_c_staff_rules_workforce.js` | **PASS** (2/2) | Active |
| `tests/test_command_centre_accuracy_and_links.js` | W1/W3/W6/W7 accuracy & org scope | DB-DEV | `node tests/test_command_centre_accuracy_and_links.js` | **PASS** (4/4) | Active |
| `tests/test_lead_source_attribution_and_quotation.js` | Lead attribution, quote privacy, conversion, cross-BU rejection | DB-DEV | `node tests/test_lead_source_attribution_and_quotation.js` | **PASS** (13/13) | Active |
| `tests/test_packages_and_entitlements_qa.js` | Versioned catalogue, ledger invariants, over-redemption prevention | DB-DEV | `node tests/test_packages_and_entitlements_qa.js` | **PASS** (12/12) | Active |
| `tests/test_staff_booking_visibility_and_assignment_regression.js` | Capability separation, enrolled reassignment, SSE matching | Unit | `node tests/test_staff_booking_visibility_and_assignment_regression.js` | **PASS** (12/12) | Active |
| `tests/test_staff_tracking_api.js` | Spatial math, jitter filter, GPS columns, `/api/v1/tracking/*` & RBAC | DB-DEV | `node tests/test_staff_tracking_api.js` | **PASS** (23/23) | Active |
| `tests/test_phase1_leave_concurrency_pg.js` | 2-connection overlapping leave race from zero prior rows | DB-DEV | `node tests/test_phase1_leave_concurrency_pg.js` | **PASS** (2/2) | Active |
| `tests/test_phase1_browser_chromium_e2e.js` | Public lead (Car/Solar/Both), Admin 6 modules, Staff PWA + D-18 | DB-DEV + Chromium | `node tests/test_phase1_browser_chromium_e2e.js` | **PASS** (3/3, `36s`) | Active |
| `tests/test_admin_rendering_and_reliability_e2e.js` | Cache-Control, 14 route reloads, 390px, 500/Retry, empty, slow, 403/401 | DB-DEV + Chromium | `node tests/test_admin_rendering_and_reliability_e2e.js` | **PASS** (12/12, `55s`) | Active |
| `tests/test_phase1_e2e_scenarios_ah.js` | Phase 1 E2E Scenarios A–H | DB-DEV | `node tests/test_phase1_e2e_scenarios_ah.js` | **FAIL** (`EXTERNAL_PHOTO_URL_FORBIDDEN` line 224) | Needs fixture update post-`0c9afbe` |
| `tests/test_phase1_addon_and_reservation_lifecycle.js` | Add-on credits & reservations | DB-DEV | `node tests/test_phase1_addon_and_reservation_lifecycle.js` | **FAIL** (`EXTERNAL_PHOTO_URL_FORBIDDEN` line 197) | Needs fixture update post-`0c9afbe` |
| `tests/test_p0_payroll_financial_integrity.js` | Legacy P0 payroll checks | DB-DEV | `node tests/test_p0_payroll_financial_integrity.js` | **FAIL** (line 215 pre-`OD-ATT-02` warning text) | Superseded by `test_payroll_integrity_remediation.js` (`10/10`) & `test_b4_payroll_and_hours_classifier.js` (`16/16`) |
| `tests/test_phase8_browser_e2e.js`, `test_phase9_browser_e2e.js`, `test_phase2_browser_workflows_e2e.js` | Historical pre-V2 mocked `POST /api` action switches | Retired | N/A | **Superseded** | Replaced by `verify:release` Playwright, `test_phase1_browser_chromium_e2e.js`, `test_admin_rendering_and_reliability_e2e.js` |
| `tests/test_communication_center_e2e.js`, `tests/test_b6_browser_e2e.js` | Pre-redesign headings / single-field login | Stale | N/A | **Stale** | Needs selector & username/password update in CI hardening |
