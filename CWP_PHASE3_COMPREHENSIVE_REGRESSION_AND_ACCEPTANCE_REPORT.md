# CWP Phase 3 — Comprehensive System Regression & Acceptance Report

**Date (`Asia/Kolkata`):** 30 December 2026  
**Execution Scope:** Complete CWP Admin Portal (`admin-react/`), Staff PWA (`staff-react/`), Public Lead Capture (`public/home.html`), Node.js modular monolith (`server.js` + `routes/v1/*`), Neon PostgreSQL (`DB-DEV`).  
**Git Baseline Verified:** `HEAD` = `origin/main` = `2f690c013c0ee7fbf06f63ecb3c053134ea28aae` (`0` ahead, `0` behind; supersedes historical Phase 2 baseline `7e8453a` with `0c9afbe`, `dbdb17c`, `2f690c0`).  
**DB-DEV Host Verified:** `ep-weathered-frost-bi6gwflo` (`neondb`, pooled + unpooled).  
**Production Safety:** Active Production (`ep-still-block`), `.env.prod*`, Railway config, Google Sheets, and owner-reserved Git actions (`commit`/`push`) remained **UNTOUCHED** per `AGENTS.md`.

---

## 1. Executive Summary

Phase 3 audited, verified, and reconciled the CWP application as one interconnected business management system across 168 PostgreSQL tables (429 FKs, 89 uniques, 1,990 CHECK constraints, 537 indexes, 38 triggers), 83 applied migrations (`000`–`113`), canonical `/api/v1/*` APIs, React Admin Portal, Staff PWA, and public lead capture.

### Key Outcomes

- **Neon Connectivity Diagnosis (Batch 1):** All 6 DB-DEV environment URLs resolve cleanly to `ep-weathered-frost-bi6gwflo` (`neondb`). DNS (`18.136.225.198`, `54.255.3.74`, `47.131.202.219`), TCP `5432`, and PostgreSQL `SELECT 1` probes succeeded on both pooled (`676ms`) and unpooled (`708ms`) endpoints. Prior `getaddrinfo ENOTFOUND` logs were transient local network/DNS interruptions — not a misconfigured hostname or Neon outage.
- **Communication Worker Test Isolation (Batch 1):** Verified `COMM_ENGINE_ENABLED` and `COMM_WORKER_ENABLED` are unset in `.env` and `public.communication_messages` had `0` queued rows. Note: local `npm run dev` (PID `20856` → `node server.js` PID `3060` on port `3005`) was running in the background and left untouched; **`npm run test:comm` passed 30/30 on live DB-DEV (`1m18s`)**.
- **Critical Security Finding Confirmed (`ENG-02`):** Four historical database export/backup files remain **tracked in Git**:
  - `data/brd_export_20261128T134519Z.json`
  - `data/brd_export_20261128T140701Z.json`
  - `data/brd_export_latest.json`
  - `data/legacy_raw_backup_20261128T134519Z.json`  
  None were opened, printed, or rewritten (per owner-reserved Git rules). Immediate containment plan transferred to Phase 4.
- **Regression Suite Reconciliation & Root Fixes (Batch 2):**
  1. **Fixed** `tests/test_b6_b_solar_contracts_visits.js`: Now selects same-BU active staff (respecting D-17 cross-BU strictness) **and adds an explicit negative test asserting cross-BU assignment is rejected (`STAFF_OUTSIDE_BU`)**. Result: **6/6 PASS**.
  2. **Fixed** `tests/test_booking_cancel_and_settle_qa.js`: Migrated assertions from retired `server.js` `POST /api` allowlist and `public/admin-v2/index.html` to canonical `routes/v1/bookingsRouter.js`, `admin-react/src/modules/BookingsPage.jsx`, `void_draft` billing cancellation, and `booking_consumables` cancellation. Result: **PASS**.
  3. **Fixed** `tests/test_phase1b_financial_integrity.js` (#11): Replaced forbidden external photo URL (`https://cdn.example/after.jpg`) with a `sharp`-generated JPEG buffer + mocked storage upload so `offlineSyncService.processCompletionBatch` actually traverses image validation, `consumeReservedCredit` rollback, and idempotency retry. Result: **13/13 PASS**.
- **Live-Camera-Only Evidence Security Upgrade (`0c9afbe`) Impact:** Two older E2E fixtures (`tests/test_phase1_e2e_scenarios_ah.js` line 224 and `tests/test_phase1_addon_and_reservation_lifecycle.js` line 197) still pass dummy external photo URLs and are **correctly rejected** with `400 EXTERNAL_PHOTO_URL_FORBIDDEN`. `tests/evidence-capture-security.test.js` passed **12/12**.

---

## 2. Defects & Findings Identified (By Severity)

| ID | Severity | Area | Finding & Root Cause | Disposition |
|---|---|---|---|---|
| **ENG-02** | **Critical** | Repository Security | 4 historical DB export JSON files remain tracked in Git under `data/`. | **OPEN (Owner-Gated Phase 4)** — do not rewrite history without authorization. |
| **FIN-DEV-01** | **Medium** | DB-DEV Historical Data | 13 issued `standard_service_bill`/`tax_invoice` rows on DB-DEV have `allocated_amount` totaling `₹9,087.00` without matching active rows in `payment_allocations` (`pa_active_sum = 0.00`). | **Documented (Read-Only)** — historical DB-DEV fixture/seed discrepancy; not silently altered. |
| **DOCKER-01** | **Medium** | Build / Deployment | `Dockerfile` line 15 runs `npm run build:admin` only and does **not** run `npm run build:staff`, relying on checked-in `public/staff-react/`. | **Transferred to Phase 4** — add `npm run build:staff` to Docker build. |
| **PG-SSL-01** | **Low** | Database Driver | `pg` emits deprecation warning that `sslmode=require` will adopt weaker libpq semantics in `pg@9` / `pg-connection-string@3`. | **Transferred to Phase 4** — standardize on `sslmode=verify-full`. |
| **TEST-SOLAR-BU** | **Medium (Test)** | `test_b6_b_solar_contracts_visits.js` | Selected arbitrary `LIMIT 2` active staff ignoring `business_unit_id`, triggering valid D-17 `STAFF_OUTSIDE_BU` rejection. | **RESOLVED** — fixed + negative cross-BU assertion added (`6/6 PASS`). |
| **TEST-CANCEL-V2** | **Low (Test)** | `test_booking_cancel_and_settle_qa.js` | Asserted retired `POST /api` allowlist, `admin-v2/index.html`, and retired `subscriptions` table. | **RESOLVED** — migrated to `/api/v1/*` + React Admin (`PASS`). |
| **TEST-OFFLINE-IMG** | **Medium (Test)** | `test_phase1b_financial_integrity.js` | Passed `https://cdn.example/after.jpg`, which `0c9afbe` blocked before reaching `consumeReservedCredit`. | **RESOLVED** — uses `sharp`-generated JPEG + upload mock (`13/13 PASS`). |
| **TEST-E2E-IMG** | **Low (Test)** | `test_phase1_e2e_scenarios_ah.js`, `test_phase1_addon_and_reservation_lifecycle.js` | Older fixtures pass external photo URLs rejected by `0c9afbe` (`EXTERNAL_PHOTO_URL_FORBIDDEN`). | **Documented** — update fixtures to use capture-session upload in follow-up test wave. |
| **TEST-PAYROLL-OLD** | **Low (Test)** | `test_p0_payroll_financial_integrity.js` | Line 215 expects legacy pre-`OD-ATT-02` auto-deduct warning text for pending attendance. | **Superseded** — authoritative `test_payroll_integrity_remediation.js` (`10/10 PASS`) and `test_b4_payroll_and_hours_classifier.js` (`16/16 PASS`) verify current policy. |

---

## 3. Executed Verification Evidence

| Command / Suite | Result | Details |
|---|---|---|
| `node migrations/migrate.js --status` | **PASS** | `83` applied (`000`–`113`), `0` drift (`13` exact, `70` CRLF/LF normalized), `0` historical exceptions. |
| `npm run typecheck:staff` | **PASS** | `0` TypeScript/JSDoc errors. |
| `npm run build:staff` | **PASS** | `check-staff-i18n.cjs` passed; Vite build `1.60s`. |
| `npm run build:admin` | **PASS** | Vite build `5.68s` (`2,460` modules). |
| `npm test` | **PASS** | Exit `0` (`1m20s`): Legal, Phase 1 closure `10/10`, Connection resolver `7/7`, DB guard, Startup safety, Migration safety `11/11`, Command Centre `6/6`, Integration contracts `5/5`, WP-02 auth `7/7`, WS-B9.6, WS-B9.7, AI Governance & MCP suites. |
| `npm run test:comm` | **PASS** | **30/30 PASS** on live DB-DEV (`1m18s`). |
| `tests/evidence-capture-security.test.js` | **PASS** | **12/12 PASS** (including `sharp` pixel dHash, EXIF-strip SHA-256, GPS freshness). |
| `tests/test_b6_b_solar_contracts_visits.js` | **PASS** | **6/6 PASS** (same-BU + negative cross-BU D-17 rejection). |
| `tests/test_booking_cancel_and_settle_qa.js` | **PASS** | Canonical `/api/v1/bookings` + React Admin + `void_draft` checks. |
| `tests/test_phase1b_financial_integrity.js` | **PASS** | **13/13 PASS** (real `sharp` JPEG through `offlineSyncService`). |
| `tests/test_finance_canonical_billing_remediation.js` | **PASS** | **6/6 PASS** (`public.billing_documents` canonical invoices/credits/write-offs). |
| `tests/test_d17_rbac_and_payroll_attribution_migration.js` | **PASS** | **5/5 PASS** (D-17 `finance.payment.allocate` + Migration `090` locks). |
| `tests/test_payroll_integrity_remediation.js` | **PASS** | **10/10 PASS** (including DB-DEV concurrent lock #25). |
| `tests/test_b4_payroll_and_hours_classifier.js` | **PASS** | **16/16 PASS** (`OD-ATT-02`, 30-day denominator, advances). |
| `tests/test_b6_a_solar_pricing.js` | **PASS** | **9/9 PASS**. |
| `tests/test_b6_c_staff_rules_workforce.js` | **PASS** | **2/2 PASS**. |
| `tests/test_command_centre_accuracy_and_links.js` | **PASS** | **4/4 PASS**. |
| `tests/test_lead_source_attribution_and_quotation.js` | **PASS** | **13/13 PASS**. |
| `tests/test_packages_and_entitlements_qa.js` | **PASS** | **12/12 PASS**. |
| `tests/test_staff_booking_visibility_and_assignment_regression.js` | **PASS** | **12/12 PASS**. |
| `tests/test_staff_tracking_api.js` | **PASS** | **23/23 PASS**. |
| `tests/test_phase1_leave_concurrency_pg.js` | **PASS** | **2/2 PASS** (2-connection overlapping leave race from zero rows). |
| `tests/test_phase1_browser_chromium_e2e.js` | **PASS** | **3/3 browsers PASS** (`36s`): Public lead form, Admin login + 6 modules, Staff PWA + `D-18`. |
| `tests/test_admin_rendering_and_reliability_e2e.js` | **PASS** | **12/12 PASS** (`55s`): Cache-Control, 14 routes, 390px, 500/Retry, empty, slow skeleton, blocked fonts, 403/401. |
| `git diff --check` | **PASS** | Exit `0` (clean whitespace/EOL). |
| `npm run verify:release -- --db-dev` | **PASS** | **25/25 checks PASS (`3m53s`)**: Manual payments, Phase 6 Finance, Attendance, Payroll `10/10`, Lead concurrency, Job Report (`9`), Migration safety (`83` files), Batch 03/04 PG & committed suites, Admin/Staff builds & typecheck, Playwright UI (`1440/768/390` Light & Dark), working tree & staged diffs. |

---

## 4. Acceptance Status Separation

- **Implemented & Unit Verified:** All core modules, D-17 RBAC, D-18 isolation, `0c9afbe` live-camera evidence security.
- **Integration & DB-DEV Verified:** 83/83 migrations, 0 referential orphans, 0 negative entitlement/invoice balances, 30/30 comms, 10/10 payroll remediation, 16/16 B4 payroll, 13/13 Phase 1B finance, 6/6 solar contracts, 23/23 tracking, 2/2 2-connection leave concurrency.
- **Browser Verified:** Public lead form, Admin Portal (6 modules + 14 direct reloads + 500/403/401 reliability), Staff PWA mobile + D-18 isolation.
- **Production Verified:** **NOT PERFORMED** (per `AGENTS.md`: Production `ep-still-block` is strictly offline / no-touch without separate owner authorization).
- **Blocked / Owner-Gated:** `ENG-02` tracked data exports, unresolved owner policies (`D-01`–`D-07`, `D-10`, `D-12`, `D-13`, `D-15`, `D-19`, `D-20`), Linux Docker build verification, Railway deployment smoke check.

**Phase 4 Readiness:** **READY FOR PHASE 4** (infrastructure, security, `ENG-02` export containment, Docker build completeness, `pg` SSL mode upgrade, and owner-authorized release hardening).
