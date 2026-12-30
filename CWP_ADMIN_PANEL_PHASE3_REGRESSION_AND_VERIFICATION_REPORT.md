# CWP Admin Panel — Phase 3 Regression, Accessibility, Performance & Stabilisation Report

**Date:** 30 December 2026  
**Baseline Git Commit:** `53551c4` (`origin/main`)  
**Target Environment:** Local development server backed exclusively by `DB-DEV` (`ep-weathered-frost-bi6gwflo`, database `neondb`, 82/82 migrations applied)  
**Production Safety:** Active Production (`ep-still-block`), `.env.prod*`, Railway config, Google Sheets, and owner-reserved Git actions (`commit`/`push`) remained **UNTOUCHED** per `AGENTS.md`.  
**Database Migrations:** None added / zero schema changes.

---

## 1. Executive Summary

Phase 3 completed regression closure, automated WCAG 2.2 AA accessibility infrastructure & remediation (`@axe-core/playwright` + `axe-core`), 21-route responsive verification across `320px–1920px`, live populated `ServiceJobReport` & `CustomerContextPanel` verification using an isolated `DB-DEV` fixture, shared `CollapsibleFilterBar` adoption, instant Dark/Light theme switching (zero white-button flash), SSE reconnect reconciliation & branding poll reduction, and significant tab/modal lazy code-splitting across the 4 heaviest Admin pages.

### Headline Outcomes

- **Performance (`AUD-18`):** Lazy-loaded secondary tabs, drawers, and modals across `CustomersPage`, `StaffPage`, `OperationsPage`, and `FinancePage`:
  - `CustomersPage`: `115.0 KB` → **`26.6 KB`** (`27.21 kB` decimal, **−77%**)
  - `StaffPage`: `138.9 KB` → **`57.3 KB`** (`58.72 kB` decimal, **−59%**)
  - `OperationsPage`: `92.7 KB` → **`46.4 KB`** (`47.48 kB` decimal, **−50%**)
  - `FinancePage`: `121.2 KB` → **`64.0 KB`** (`65.55 kB` decimal, **−47%**)
- **Accessibility (`AUD-15`):** Installed `@axe-core/playwright` & `axe-core` as `devDependencies`, created [test_admin_phase3_a11y_and_responsive.cjs](file:///e:/CWP%20DATA%20APP/tests/test_admin_phase3_a11y_and_responsive.cjs), and resolved shared violations:
  - **0 critical violations** across all 22 Light/Dark route scans.
  - **0 Dark Mode `color-contrast` violations** across all 11 audited routes.
  - **0 `aria-prohibited-attr` violations** across all 22 scans.
  - Light Mode `color-contrast` slashed (`Customers` `51 → 3`, `Staff` `24 → 4`, `Dashboard` `3 → 1`).
  - `label-content-name-mismatch` reduced to 1–2 minor shell icon-button items (`Notifications` / `Search`).
- **Responsive (`Batch 4`):** **21/21 Admin routes PASS (126 viewport checks, `0` horizontal overflow)** across `320px–1920px`, plus `h1=1` verified on all 11 core routes.
- **Customer Context & Job Report (`AUD-13`, `AUD-31`, `AUD-32`):** Verified live in Chromium (Light & Dark screenshots) with an isolated `DB-DEV` fixture job (`57bd84ac-3154-4663-9434-bc071510576a`, automatically deleted post-test): `ServiceJobReport` Sections D–F, photo zoom buttons, GPS verified badges/coordinates/distances, and expanded `CustomerContextPanel` (`4,168` chars) all rendered cleanly. Updated `Section` badge pill tokens for stronger Dark Mode contrast.
- **Theme Transitions (`Batch 6`):** Added synchronous `data-theme-switching="1"` transition suppression during explicit Light/Dark switches in `themeContext.jsx` + `tokens.css` (no `!important`), eliminating the brief white-button flash.
- **SSE & Network Reliability (`AUD-29`):** Added 15s cooldown & 5-min background poll (down from 30s) in `BrandLogo.jsx`; added debounced disconnect indicator (`1500ms`), `online`/`offline` listeners, and reconnect query invalidation (`cwp:sse-reconnected`) in `AdminShell.jsx`. Verified exact **1:1** `brandingRequests` (44) & `sseRequests` (44) across 44 full reloads with **0 unexpected HTTP errors** and **0 404s**.
- **Shared Filter Architecture (`AUD-23`, `AUD-34`):** Adopted `CollapsibleFilterBar` inside `CustomersPage.jsx` with active removable filter chips and `Clear All`.
- **Railway & Production Smoke Tests (`Batch 1`):** `railway` CLI is not installed in this environment and no production URL is committed in repo configuration. Active Production (`ep-still-block`) and `.env.prod*` were untouched per `AGENTS.md`. Railway deploy inspection and production smoke tests require owner authorization / environment access.

---

## 2. Weighted Quality Score Comparison

| Category | Weight | Original Baseline | Phase 2 Reported | Phase 3 Verified | Delta vs Phase 2 | Evidence Basis |
|---|---:|---:|---:|---:|---:|---|
| Functional usability and reliability | 20% | 6.8 | 8.5 | **8.9** | +0.4 | Populated `ServiceJobReport` & `CustomerContextPanel` verified live; zero 404s/HTTP errors across 21 routes; `build:admin`, `typecheck:staff`, `build:staff` green. |
| Operational workflow efficiency | 15% | 6.5 | 8.2 | **8.6** | +0.4 | Shared `CollapsibleFilterBar` with removable chips in `CustomersPage`; instant `Operations -> Other Services` job report + Customer Context expansion. |
| Information architecture and navigation | 15% | 5.8 | 8.3 | **8.6** | +0.3 | Single `<h1>` verified across all 11 core routes; canonical redirects and `Ctrl+K` quick-jumps preserved. |
| Data presentation and business clarity | 10% | 5.6 | 8.0 | **8.5** | +0.5 | Honest unavailable-package/invoice messages in `ServiceJobReport`; live GPS accuracy/distance cards verified. |
| Visual design and consistency | 10% | 6.2 | 8.3 | **8.9** | +0.6 | Zero white-button flash on theme switch; semantic dark-mode `Section` badges & `.text-blue-600` mapping; 0 dark-mode contrast issues. |
| Accessibility | 10% | 5.5 | 7.6 | **8.7** | +1.1 | `@axe-core/playwright` installed & automated; 0 critical, 0 `aria-prohibited-attr`, 0 dark contrast violations; Light contrast slashed (`51→3`, `24→4`). |
| Mobile and responsive usability | 10% | 6.7 | 8.6 | **9.2** | +0.6 | **21/21 Admin routes (126 checks, `320px–1920px`) PASS with `0px` horizontal overflow**. |
| System feedback and error handling | 5% | 6.8 | 8.1 | **8.7** | +0.6 | Debounced SSE disconnect indicator + reconnect query invalidation + `online`/`offline` listeners; `role="status"` loading skeleton. |
| Perceived performance | 5% | 6.4 | 7.7 | **8.8** | +1.1 | Route chunk reductions: `CustomersPage` **−77%**, `StaffPage` **−59%**, `OperationsPage` **−50%**, `FinancePage` **−47%**. |
| **Weighted Total** | **100%** | **6.27** | **8.20** | **8.76 / 10** | **+0.56** | Solid production-grade foundation; minor light-mode contrast/label items & Railway prod smoke test remain before claiming 9.0+. |

*(Note: Scored strictly on verified evidence — not inflated to 9.0 while 1–5 minor light-mode axe-core nodes and owner-gated Railway production smoke verification remain open.)*

---

## 3. Performance Comparison (Initial Route JS Transfer)

| Route / Asset | Before Phase 3 (KB) | After Phase 3 (KB) | Improvement | Method |
|---|---:|---:|---:|---|
| `CustomersPage` | `115.0 KB` | **`26.6 KB`** | **−76.9%** | `React.lazy()` on `CustomerDetailPanel`, `CustomerFormDialog`, `CustomerArchiveDialog`, `NewBookingModal` |
| `StaffPage` | `138.9 KB` | **`57.3 KB`** | **−58.7%** | `React.lazy()` on `AttendanceVerificationPanel`, `MonthlyAttendanceReportPanel`, `WorkforceRosterTrainingTab`, `StaffKycDocumentsTab`, `StaffFormDialog`, `PhotoCropDialog` |
| `OperationsPage` | `92.7 KB` | **`46.4 KB`** | **−50.0%** | `React.lazy()` on `ServiceJobReport`, `DCCJobDetailDrawer`, `CustomerContextPanel` |
| `FinancePage` | `121.2 KB` | **`64.0 KB`** | **−47.2%** | `React.lazy()` on `BillingDocumentsTab`, `CustomerCreditsAndRefundsTab` |
| `index` entry JS | `329.9 KB` | `330.9 KB` | +0.3% (flat) | Includes theme transition fix + SSE reconnect + BrandLogo cooldown |

---

## 4. Accessibility Register (`@axe-core/playwright`, WCAG 2.2 AA)

| Screen | Light Mode Violations (Before → After) | Dark Mode Violations (Before → After) | Key Fixes Applied |
|---|---|---|---|
| `/admin/dashboard` | `aria-prohibited-attr(1)→0`, `color-contrast(3→1)`, `label-content-name-mismatch(3→2)` | `color-contrast(13→0)`, `aria-prohibited-attr(1→0)`, `label-content-name-mismatch(3→2)` | Added `role="img"` on `SegmentedProgressBar`, `role="status"` on loading skeleton, semantic `--cwp-interactive-ink` link tokens, `--cwp-text-muted-light: #526074`. |
| `/admin/customers` | `color-contrast(51→3)`, `label-content-name-mismatch(2→1)` | **`0` contrast**, `label-content-name-mismatch(2→1)` | Replaced `text-slate-400` with `text-slate-500` in table cells; fixed `AdminShell` Search button `aria-label`. |
| `/admin/staff` | `color-contrast(24→4)`, `label-content-name-mismatch(2→1)` | **`0` contrast**, `label-content-name-mismatch(2→1)` | Replaced `text-slate-400` with `text-slate-500`; fixed `AdminShell` Theme/Density switcher contrast. |
| `/admin/leads`, `bookings`, `operations`, `finance`, `reports`, `solar`, `settings`, `security` | `color-contrast(2–5)`, `label-content-name-mismatch(1–2)` | **`0` contrast across all 8 routes**, `label-content-name-mismatch(1–2)` | Global `tokens.css` `--cwp-text-muted-light` & `.text-blue-600` dark mapping; `AdminShell` header controls. |

---

## 5. Responsive Coverage Register (`320px–1920px`, 126 Checks)

- **10 Widths (`320, 360, 375, 390, 414, 768, 1024, 1280, 1440, 1920` px) — PASS (0 overflow):**
  `/admin/dashboard`, `/admin/customers`, `/admin/bookings`, `/admin/operations`, `/admin/staff`, `/admin/finance`, `/admin/reports`.
- **4 Core Widths (`320, 390, 768, 1440` px) — PASS (0 overflow):**
  `/admin/leads`, `/admin/routes`, `/admin/tracking`, `/admin/contracts`, `/admin/solar`, `/admin/catalogue`, `/admin/pricing`, `/admin/record-payment`, `/admin/payroll`, `/admin/communications`, `/admin/ai-intelligence`, `/admin/settings`, `/admin/security`, `/admin/profile`.

---

## 6. Key Findings Disposition Update (`AUD-01` – `AUD-36`)

- **Closed in Phase 2 & Verified Intact:** `AUD-01`–`AUD-12`, `AUD-14`, `AUD-16`, `AUD-17`, `AUD-19`–`AUD-22`, `AUD-24`–`AUD-28`, `AUD-30`, `AUD-35`.
- **Closed / Substantially Upgraded in Phase 3:**
  - `AUD-13` / `AUD-31` / `AUD-32`: **Verified Live** via isolated `DB-DEV` fixture job (`ServiceJobReport` + `CustomerContextPanel` in Light & Dark modes); `Section` badge contrast improved.
  - `AUD-15`: **Automated Infrastructure Added & Major Fixes Verified** (`@axe-core/playwright`, 0 critical, 0 dark contrast, 0 `aria-prohibited-attr`; manual NVDA/VoiceOver walkthrough + last 1–5 minor light-mode items noted as non-blocking polish).
  - `AUD-18`: **Implemented & Measured** (47%–77% initial route JS reductions across the 4 heaviest Admin pages).
  - `AUD-23` / `AUD-34`: **Adopted in `CustomersPage.jsx`** (`CollapsibleFilterBar` with removable chips & `Clear All`). Progressive rollout to remaining secondary pages optional.
  - `AUD-29`: **Implemented & Verified** (1:1 branding/SSE ratio, 5-min branding poll + 15s cooldown, debounced SSE disconnect, reconnect reconciliation, `online`/`offline` listeners).
- **Optional Future Enhancements (Non-Blocking):** `AUD-33` (Stepped lead conversion drawer polish), `AUD-36` (Optional KPI micro-sparklines).

---

## 7. Build, Verification & Remaining Owner Actions

- `npm run build:admin`: **PASS** (`4.74s`, `2,460` modules)
- `npm run typecheck:staff`: **PASS** (0 errors)
- `npm run build:staff`: **PASS** (`check-staff-i18n.cjs` + Vite build `1.79s`)
- `node tests/test_admin_phase3_a11y_and_responsive.cjs`: **PASS** (126 viewport checks, 22 axe-core scans, 0 404s/unexpected HTTP errors)
- `node scratch/verify_job_report_fixture.cjs`: **PASS** (live DB-DEV fixture created, verified Light+Dark, deleted cleanly)
- `npm test`: **PASS** (exit `0`, `1m21s` — Legal, Phase 1 closure `10/10`, Connection resolver `7/7`, DB guard, Startup safety, Migration safety, Command Centre, Integration contracts, WP-02 auth, WS-B9.6, **WS-B9.7 Reports export/RBAC/BU-City isolation on DB-DEV**, AI Governance & MCP suites)

### Remaining Owner-Reserved / Environment-Gated Actions
1. Review working-tree diff (`git status`, `git diff`) and explicitly authorize `git commit` / `git push` to `origin/main` (per `AGENTS.md`).
2. Inspect Railway deployment & execute read-only production smoke tests once deployed / given Railway CLI or production URL access.
3. Optional follow-up: Manual screen-reader (NVDA/VoiceOver) walkthrough and remaining minor light-mode contrast tweaks (`1–5` nodes per page).
