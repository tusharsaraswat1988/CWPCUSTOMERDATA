# CWP B7-C — Legacy Retirement Execution Report (Steps 1–4)

**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2, Phase 11)  
**Readiness Plan:** `CWP_B7_C_LEGACY_RETIREMENT_READINESS_AUDIT.md`  
**Scope Executed:** Authorized B7-C Steps 1–4 (Code, UI, and Legacy Service Retirement)  
**Database / External Scope:** Zero DDL/DML; Production, `.env.prod*`, Railway, Google Sheets, Step 5 DB drops, and B7-B untouched.

---

## 1. Executive Summary & Final Verdict

**B7-C Steps 1–4 Status: PASS.**  
All legacy UI portals (`public/admin-v2/*`, `public/js/app.js`, `public/js/staff-*.js`, legacy CSS), the legacy `POST /api` action dispatcher (`dispatchPostApiAction`, `handleSharedAuthAction`), `appState` / `loadLocalData()` / `saveLocalData()` / `isNeonPrimaryActive()` runtime hooks, and `services/dccService.js` have been retired. React Admin (`/admin`), React Staff PWA (`/staff`), public homepage (`/`), careers (`/careers`), dedicated public APIs (`/api/public/homepage-config`, `/api/leads`, `/api/careers/apply`), and all `302` legacy redirects are verified operational.

---

## 2. Baseline vs. Final Test Results

| Suite | Pre-Removal Baseline | Post-B7-C Final Result |
|---|---|---|
| `npm run build:admin` (Vite) | Built in 2.08s *(15 unused `postAction` warnings)* | **Built in 1.93s (0 warnings)** |
| `npm run build:staff` (Vite) | Built in 1.30s | **Built in 1.26s** |
| `tests/test_b7_b1_canonical_decoupling.js` | 7 passed, 0 failed | **7 passed, 0 failed** |
| `tests/test_b7_a_v1_api_migration.js` | 7 passed, 0 failed | **7 passed, 0 failed** |
| `tests/test_phase11_4_boot_safety.js` | 7 passed, 0 failed | **7 passed, 0 failed** |
| `tests/test_phase10_stage10_1_command_centre.js` | 6 passed, 0 failed | **6 passed, 0 failed** |
| `tests/test_phase10_stage10_2_operational_modules.js` | Pre-existing failure (`Migration 053 Pending` / `DatabaseUnavailableCard` removed in earlier phases) | Tests 1–4 pass; #5 fails on pre-existing `Migration 053 Pending` check in `BookingsPage.jsx` |
| `tests/test_b5_c_dcc_entitlements.js` (DB-DEV `ep-weathered-frost-bi6gwflo`) | 16 passed, 0 failed | **16 passed, 0 failed** (`dj_hist_cnt: 3 -> 3`, checksum preserved) |
| `tests/test_b5_d_dcc_renewal.js` (DB-DEV `ep-weathered-frost-bi6gwflo`) | 15/15 groups passed | **15/15 groups passed** |
| `tests/test_b6_acceptance_audit.js` (DB-DEV `ep-weathered-frost-bi6gwflo`) | 3 passed, 0 failed | **3 passed, 0 failed** |
| `tests/test_b6_browser_e2e.js` (Playwright + DB-DEV) | ALL CHECKS PASSED | **ALL CHECKS PASSED** |
| `tests/test_geofence_browser_e2e.js` (Playwright + DB-DEV) | ALL 10 CHECKS PASSED | **ALL 10 CHECKS PASSED** *(updated from `/api` to `/api/v1/workforce/me/attendance/checkin`)* |
| Live HTTP Route / Public / Redirect / `POST /api` 404 Check | N/A | **14/14 PASSED** |

---

## 3. Exact Deleted Files

- `public/admin-v2/` (entire directory: `index.html`, 21 CSS files, 29 JS files)
- `public/js/app.js`
- `public/js/staff-portal.js`
- `public/js/staff-attendance.js`
- `public/js/staff-redesign.js`
- `public/css/style.css`
- `public/css/staff-m3.css`
- `public/css/staff-redesign.css`
- `services/dccService.js`

---

## 4. Exact Modified Files

- `server.js` — Reduced from `12,825` to `~3,240` lines: removed `POST /api` dispatcher, `dispatchPostApiAction`, `handleSharedAuthAction`, `appState`, `DATA_FILE`, `loadLocalData()`, `saveLocalData()`, `isNeonPrimaryActive()`, `dccService` import, and duplicate Cloudinary/SSE implementations (replaced with `services/mediaUploadService.js` and `services/realtimeEventService.js`). Preserved `isValidAdminSession`, `getValidStaffSession`, `getSessionInfo`, `resolveAdminSession`, `resolveStaffSession`, `/api/v1/*`, `/api/public/homepage-config`, `/api/leads`, `/api/careers/apply`, and `302` redirects.
- `admin-react/src/lib/apiClient.js` — Removed dead `postAction()` helper; fixed `./dateTime.js` ESM import extension.
- 15 `admin-react/src` modules (`AdminShell.jsx`, `CustomerFormDialog.jsx`, `CustomerProfileDrawer.jsx`, `CustomersPage.jsx`, `CataloguePage.jsx`, `SolarPriceBookPanel.jsx`, `PricingPackagesPage.jsx`, `BookingsPage.jsx`, `RoutesPage.jsx`, `OperationsPage.jsx`, `ContractsPage.jsx`, `StaffFormDialog.jsx`, `StaffPage.jsx`, `FinancePage.jsx`, `SecuritySettingsPage.jsx`) — Removed unused `postAction` imports.
- `tests/test_b7_b1_canonical_decoupling.js` — Updated test #7 to assert `loadLocalData`, `appState`, and `dispatchPostApiAction` are absent from `server.js`.
- `tests/test_phase10_stage10_1_command_centre.js` — Updated `public/admin-v2/index.html` assertion to verify retirement.
- `tests/test_phase10_stage10_2_operational_modules.js` — Updated `public/admin-v2` and `server.js` scope-check assertions to target `/api/v1/*` (`resolveActorScopeFromDb`, `handleApiV1Request`, `bookingsRouter.js`, `bookingLifecycleService.js`).
- `tests/test_geofence_browser_e2e.js` — Updated Staff check-in E2E call from retired `POST /api` to canonical `POST /api/v1/workforce/me/attendance/checkin`.

---

## 5. Exact Retained Legacy Compatibility Components

- **302 Redirects in `server.js`:** `/admin-v2*` → `/admin`, `/admin/v2*` → `/admin`, `/admin/react*` → `/admin`, `/staff/react*` → `/staff`, `?admin=` → `/admin`, `?staff=` → `/staff?staff=...`.
- **On-disk Data/Test Assets (Not Loaded at Runtime):** `local_data.json` (zero references in `server.js`), historical `scripts/*.js`, and legacy test files in `tests/` / `tests/legacy_quarantine/`.
- **Database Tables (Untouched per Steps 1–4 Restriction):** All 14 `SAFE_TO_DROP` tables and all FK-referenced tables remain untouched pending separate Step 5 approval.

---

## 6. API Endpoint Verification

- `POST /api` (`{ action: 'getBookings' }`) → **HTTP 404** (`Endpoint Not Found`).
- `GET /api/v1/*` → Handled by `routes/v1/router.js` (`0` `authBridge`/`opsBridge` references).

---

## 7. Admin & Staff Workflow Verification

- **Admin & Staff Playwright E2E (`test_b6_browser_e2e.js`):** Passed login (`/admin`, `/staff`), Solar price book, quote preview/save, contract activation, staff assignment, visit completion with proof photo, workforce roster/training/fuel claim, and Staff IDOR isolation.
- **Geofence Playwright E2E (`test_geofence_browser_e2e.js`):** Passed Admin Geofence CRUD & audit history, Staff geofence readiness, `422 OUTSIDE_GEOFENCE`, `422 LOCATION_INACCURATE`, and `403` Admin-route block.

---

## 8. Public Endpoint Verification

- `GET /` and `GET /careers` → **HTTP 200**.
- `GET /api/public/homepage-config` → **HTTP 200**.
- `POST /api/leads` → **HTTP 400** on `{}` (endpoint active, validation intact).
- `POST /api/careers/apply` → Active (non-404).

---

## 9. Security & RBAC Regression Results

- `test_b7_b1_canonical_decoupling.js` (7/7), `test_b7_a_v1_api_migration.js` (7/7), `test_phase10_stage10_1_command_centre.js` (6/6), and `test_phase11_4_boot_safety.js` (7/7) all passed.
- D-17 role permissions, cross-BU/City/Zone denial, Staff self-IDOR, CSRF, HttpOnly cookies, and magic-byte upload validation verified intact.

---

## 10. Build & Browser E2E Evidence

- `npm run build:admin`: `1.93s`, 0 warnings.
- `npm run build:staff`: `1.26s`, 0 warnings.
- `test_b6_browser_e2e.js`: **ALL CHECKS PASSED**.
- `test_geofence_browser_e2e.js`: **ALL 10 CHECKS PASSED**.

---

## 11. Database Untouched Confirmation

- Zero DDL, zero DML migrations, zero table/column/trigger/constraint drops, and zero DB resets executed. DB-DEV remains at schema `075` (`ep-weathered-frost-bi6gwflo`).

---

## 12. Production, Railway & Google Sheets Untouched Confirmation

- `.env.prod*` was never read or accessed. No Production DB operations, Railway deployments/config changes, or Google Sheets modifications were performed.

---

## 13. Remaining Legacy Dependencies

- `test_phase10_stage10_2_operational_modules.js` (test #5) and `test_phase10_stage10_3_admin_modules.js` still contain pre-existing Phase 10 assertions (`Migration 053 Pending` / `postAction`) from before B7-A/B6.
- Legacy QA tests in `tests/` targeting retired `admin-v2` / `POST /api` remain on disk (unused by canonical verification).
- Step 5 DB table drops (14 `SAFE_TO_DROP` tables) remain unexecuted pending separate owner DDL authorization.

---

## 14. Rollback Instructions

- All B7-C Steps 1–4 changes are code/asset-only in Git (`server.js`, `public/`, `services/dccService.js`, `admin-react/src/`, `tests/`). Because no database DDL/DML was performed, rollback is a standard `git revert` / `git checkout` of the B7-C commit or working-tree changes.

---

## 15. B7-C Steps 1–4 Acceptance Status

**ACCEPTED / PASS.** Ready for owner review and next instruction (**B7-B Blank DB-DEV Initialization Rehearsal** or **Step 5 DB cleanup**).
