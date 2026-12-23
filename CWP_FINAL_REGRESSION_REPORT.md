# CWP — Final Regression & Verification Report

**Date:** 2026-12-23  
**Environment:** DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`)  
**Production:** OFFLINE / NO-TOUCH (`.env.prod*` never accessed)  
**Git Operations:** No commit, push, tag, reset, or restore executed.

---

## 1. Frontend Build & Typecheck Results

| Command | Result | Details |
|---|---|---|
| `npm run build:admin` | **PASS** | Vite v6.4.6 — 137 modules transformed, built in `1.42s` |
| `npm run build:staff` | **PASS** | Vite v6.4.6 — 106 modules transformed, built in `932ms` |
| `npm run typecheck:staff` | **PASS** | TypeScript `--noEmit` — `0` errors |

---

## 2. Database Migration Result (DB-DEV Unpooled)

| Migration | Host Verified | Result |
|---|---|---|
| `migrations/082_canonical_service_categories.sql` | `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` | **PASS** — All `9` services aligned to canonical categories (`dcc`, `car_wash`, `solar`), `service_category_id`, `service_model`, and `status`. |

---

## 3. Automated Backend Test Results

| Suite | Result | Notes |
|---|---|---|
| `tests/test_package_engine_and_legacy_retirement.js` | **16 passed, 0 failed** | Legacy retirement, Service CRUD, DCC & non-DCC package validation, draft→publish→archive, entitlement idempotency/consume/reverse, anniversary math, D-17/D-18, UI contract checks |
| `tests/test_legacy_retirement_and_phone_identity.js` | **10 passed, 0 failed** | Phone normalization, permanent `uq_customers_phone`, 5-way concurrent `POST` (`1x201`, `4x409`, `0x500`), lead conversion, merge elimination |
| `tests/test_phase2_d17_rbac.js` | **10 passed, 0 failed** | All 7 D-17 roles, cross-city/BU denial, escalation field stripping, concurrent lead conversion |
| `tests/test_phase3_catalogue_pricing_entitlements.js` | **6 passed, 0 failed** | Version immutability, solar slabs (`single_slab`/`progressive`/floor), entitlement issuance/consumption/reversal/expiry |
| `tests/test_phase4_booking_calendar_slots.js` | **5 passed, 0 failed** | Operational calendar, slot capacity (8), booking lifecycle, DCC recurrence, Noida vs Varanasi isolation |
| `tests/test_phase5_contracts.js` | **11 passed, 0 failed** | 11-state lifecycle, cycle anchoring, closures/carry-forward, staff substitution, Solar AMC, renewal, cancellation, concurrent activation |
| `npm test` (all 10 core suites: `phase1_closure`, `connection_resolver`, `db_guard_security`, `startup_safety`, `phase1c_migration_safety`, `phase10_stage10_1_command_centre`, `phase10_4_integration_contracts`, `wp02_staff_me_today_auth`, `b9_6_workflow_assurance`, `b9_7_gap_closure`) | **PASS (Exit 0)** | Full core CI regression suite passed on DB-DEV |

---

## 4. Browser Verification (Headless Chromium)

| Check | Result | Evidence |
|---|---|---|
| Built Admin Portal (`/admin/pricing`) — canonical `dcc` recognition, blank `New Package` (0 rows), blank `Add Service`, removing final service row, empty-save validation error, saving DCC + Wash combo, canonical `/archive` call | **7 / 7 PASS** | `0` application console errors (only expected mocked SSE abort) |
| Live temp server (`http://127.0.0.1:5988`) — `/health` ready, `/staff` loads (`CWP Staff — Field Operations`), retired `GET /api/cloudinary-status` returns `404` | **PASS** | Verified against live DB-DEV |
| Legacy `tests/test_phase8_browser_e2e.js` & `tests/test_phase9_browser_e2e.js` | **STALE MOCKS** | Timed out waiting for legacy mock login copy (`Invalid password` / `Invalid mobile or PIN`) from pre-B7 auth/POST `/api` architecture; actual built React portals verified cleanly above. |

---

## 5. Remaining Risks & Recommended Follow-Up

1. **Legacy compatibility endpoints in `server.js`:** `GET /api/staff`, `/api/customers`, `/api/leads`, `/api/staff-data`, `/api/staff-ping-stream`, `POST /api/public/book`, `/api/admin-push/*`, `/api/admin/homepage-config`, `/api/admin/job-applications`, and `/api/indic/transliterate*` remain guarded because legacy test suites reference them (zero React callers).
2. **Stale browser E2E mocks (`test_phase8_browser_e2e.js`, `test_phase9_browser_e2e.js`):** Update mock responses to match current `/api/v1/auth/*` contracts (username + password login gate, canonical error messages).
3. **In-memory Phase 3–6 engines:** Coexist solely for `!usePg` unit tests; consider moving test doubles under `tests/helpers/` in a future cleanup PR.
4. **Root static remnants (`Index.html`, `sw.js`):** No longer routed by `server.js`; safe to delete with owner confirmation.
5. **Owner decisions (`D-01`–`D-20`):** Solar rate cards (`D-19`/`D-20`), GST matrix (`D-12`), refund caps (`D-13`), and D-06 cutover closure remain fail-closed pending owner input.
