# CWP — Office Laptop Continuation & Git Handoff Guide

**Document ID:** `CWP_OFFICE_LAPTOP_HANDOFF`  
**Created (`Asia/Kolkata`):** `2026-12-16 03:58:16 +05:30`  
**Repository URL:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`  
**Handoff Branch:** `handoff/office-laptop-dec-2026`  
**Base Branch / Base Commit:** `feat/phase-1b-financial-integrity` @ `2fc70e3436100ebd8aa1b8e156500d586635a23c` (1 commit ahead of `origin/main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5`)  

---

## 1. Critical Safety Rules Before You Start

- **DO NOT push to `main`** or merge `handoff/office-laptop-dec-2026` into `main`. Railway production is connected to GitHub `main` and may auto-deploy pushes to `main`.
- **DO NOT run database migrations (`migrations/049`–`056`) or DDL/DML against production or staging databases** without explicit Track B owner authorization.
- **DO NOT store real credentials in Git.** Copy `.env.example` to `.env` locally on the office laptop and populate only your local/dev database and test admin password (never production secrets).

---

## 2. Step-by-Step Office Laptop Setup Commands

### Option A: If the repository is NOT yet cloned on the office laptop

```powershell
git clone https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git "cwp customer data app"
cd "cwp customer data app"
git fetch origin --prune
git checkout --track origin/handoff/office-laptop-dec-2026
```

### Option B: If the repository IS already present on the office laptop

```powershell
cd "<path-to>\cwp customer data app"
git status --short
git fetch origin --prune
git checkout --track origin/handoff/office-laptop-dec-2026
git pull --ff-only origin handoff/office-laptop-dec-2026
```

*(If `handoff/office-laptop-dec-2026` already exists locally, run `git checkout handoff/office-laptop-dec-2026` followed by `git pull --ff-only origin handoff/office-laptop-dec-2026`.)*

---

## 3. Verify Branch, HEAD, and Clean Working Tree

Run these verification commands before making any new edits:

```powershell
git branch --show-current
git rev-parse HEAD
git log -n 3 --oneline
git status --short
```

Expected state:
- `git branch --show-current` -> `handoff/office-laptop-dec-2026`
- Workspace preservation commit: `a17573ad360201d02a0ad8ab17abd73adab06003` (`chore(handoff): preserve CWP development workspace for office laptop`, `321` files)
- `git log -n 3 --oneline` shows the handoff commits on top of `2fc70e3` (`security(phase-1a): close independently accepted security remediation`) and `3067286` (on `origin/main`).
- `git status --short` -> empty (clean working tree).
- Exact timeline and commit hashes are recorded in [`CWP_GIT_HANDOFF_TIMELINE.md`](file:///d:/cwp%20customer%20data%20app/docs/roadmap/CWP_GIT_HANDOFF_TIMELINE.md).

---

## 4. Install Dependencies from Lockfile

```powershell
npm ci
```

*(If Playwright Chromium browser binaries are needed for browser E2E tests on the office laptop, run `npm run test:e2e:install-browsers`.)*

---

## 5. Local Environment Template Setup (No Secrets in Repo)

Create a local `.env` from `.env.example` (never commit `.env`):

```powershell
Copy-Item .env.example .env
```

Edit `.env` locally with your non-production `DATABASE_URL` (optional for mocked unit/E2E suites) and a local `ADMIN_PASSWORD`.

---

## 6. Build & Test Verification Commands

Run these after `npm ci` to confirm the office laptop environment matches the local PC baseline:

```powershell
# 1. Syntax checks on core entrypoints
node -c server.js
node -c services/securityPolicyService.js

# 2. Rebuild React Admin V2 & Staff PWA bundles
npm run build:admin
npm run build:staff

# 3. Default repository regression suite (18 suites + BRD dry-run)
npm test

# 4. Phase 1A/1B & Phase 10 Stage 10.1 / 10.2 targeted verification
node tests/test_phase1a_security.js
node tests/test_phase1b_financial_integrity.js
node tests/test_phase10_stage10_1_command_centre.js
node tests/test_phase10_stage10_2_operational_modules.js
node tests/test_phase8_react_admin.js
node tests/test_phase9_staff_pwa.js
```

Optional Playwright Chromium E2E tests (requires Chromium installed via `npm run test:e2e:install-browsers`):

```powershell
node tests/test_phase8_browser_e2e.js
node tests/test_phase9_browser_e2e.js
```

---

## 7. Next Development Context

- **Completed through:** Original Phase 10 Stage 10.2 (`BookingsPage`, `OperationsPage`, `ContractsPage`, `DashboardPage` drill-downs, `POST /api` D-17 RBAC & org-scope hardening).
- **Next implementation task:** Original Phase 10 Stage 10.3 (remaining 4 Admin modules: Staff & Attendance, Finance & Billing, Payroll, Security & Settings) + Track B owner DDL authorization (`049`–`056`).
- **Key reference docs:**
  - [`docs/roadmap/CWP_MASTER_ROADMAP_RECONCILIATION.md`](docs/roadmap/CWP_MASTER_ROADMAP_RECONCILIATION.md)
  - [`docs/roadmap/CWP_PHASE_10_STAGE_10_2_IMPLEMENTATION_REPORT.md`](docs/roadmap/CWP_PHASE_10_STAGE_10_2_IMPLEMENTATION_REPORT.md)
  - [`docs/roadmap/CWP_PHASE_10_STAGE_10_2_TEST_REPORT.md`](docs/roadmap/CWP_PHASE_10_STAGE_10_2_TEST_REPORT.md)
  - [`docs/roadmap/CWP_OFFICE_LAPTOP_REGRESSION_DIAGNOSIS_TIMELINE.md`](docs/roadmap/CWP_OFFICE_LAPTOP_REGRESSION_DIAGNOSIS_TIMELINE.md)

---

## 8. Office Laptop Baseline Closure (`2026-12-16 12:49:11 +05:30`)

### Recovered Baseline
- **Authoritative Workspace:** `E:\CWP DATA APP\cwp customer data app`
- **Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`
- **Branch:** `handoff/office-laptop-dec-2026`
- **HEAD:** `3855f7eab9837dea5dad1d6f4ac11b257083c71a`
- **Dependencies:** `npm ci` completed cleanly.
- **Builds:**
  - `npm run build:admin` — PASS (112 modules).
  - `npm run build:staff` — PASS (98 modules).
- **Verified Offline Test Results (`NODE_ENV=test`):**
  - `node tests/test_phase1_closure.js` — **10/10 PASS** (after mocking `db.withTransaction` and `bookingService.deallocateBookingOperationalState` in `7.1`).
  - `node tests/test_dcc_cancellation_cascade_qa.js` — **PASS**.
  - `node tests/test_leads_convert_catalog_qa.js` — **PASS**.
  - `npm test` — **ALL 19 STEPS PASSED** (exit code `0`).
  - **Live-database suites:** Not run under the no-database-connection restriction.

### Admin Security Test Exceptions (`tests/test_admin_security_basic_01_qa.js` — 42 PASSED, 3 FAILED)
Marked as **pending contract review** (not confirmed application defects; no code or test changes made):
1. `GET /admin-v2` returns an intentional `302` redirect to `/admin` instead of expected `200`.
2. `updateAdminPassword` unsupported action expectation (`400 unsupported action`).
3. Staff token rejected on admin-only `getAdminSecurityOverview` (`401`).

### Workspace Separation
- `E:\CWP DATA APP` (`main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5`) was the earlier wrong workspace and has been left untouched; do not merge the two workspaces.
- `E:\CWP DATA APP\cwp customer data app` (`handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`) is the sole authoritative development workspace.
