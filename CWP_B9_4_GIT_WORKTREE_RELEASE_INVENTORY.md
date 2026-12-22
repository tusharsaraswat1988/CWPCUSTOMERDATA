# CWP Phase B9 — WS-B9.4: Git Working-Tree Release Inventory

**Timestamp (`Asia/Kolkata`):** 2026-12-22 13:00 IST  
**Branch:** `main`  
**HEAD:** `76642ab09de7e00f1d3516ee5f5edf8043e15b2c` (`fix(b8.1): preserve Task 3B.1 auth fixes and align seed_dev_db D-17 roles & scopes`)  
**Mode:** Read-only working-tree audit (zero files discarded, stashed, or reset).

---

## 1. Working-Tree Category Summary (`165` Total Entries Observed)

| Category | Count | Release Inclusion Decision | Notes |
|---|---:|---|---|
| **Modified Source / Test Files** | `16` | **INCLUDE IN RELEASE COMMIT** | B8.2, B8.4, and B9.2 fixes & tests. |
| **Modified Build Entry HTML** | `2` | **INCLUDE IN RELEASE COMMIT** | `public/admin-react/index.html`, `public/staff-react/index.html`. |
| **Deleted Old Build Assets** | `24` | **INCLUDE IN RELEASE COMMIT** | Superseded hashed Vite bundles replaced by current build. |
| **Untracked New Build Assets** | `24` | **INCLUDE IN RELEASE COMMIT** | Current Vite build outputs (`public/admin-react/assets/*`, `public/staff-react/assets/*`). |
| **Untracked Regression Tests** | `4` | **INCLUDE IN RELEASE COMMIT** | `tests/test_b8_2_isolation_and_offline.js`, `test_b8_4_remediation.js`, `test_b9_2_approved_and_fail_closed.js`, `test_b9_3_integrated_rc.js`. |
| **Untracked Reports & Proposals** | `95` | **INCLUDE DOCS / EXCLUDE UNAPPROVED EXECUTION** | Phase B7/B8/B9 audit reports (`*.md`) and proposed SQL (`CWP_B8_1_D17_DML_EXECUTION_PLAN.sql`, `CWP_B8_5_CLEANUP_EXECUTION_PLAN.sql` — proposals only, not executed). |

---

## 2. Modified Tracked Source & Test Files (`16`)

| File | Workstream | Purpose | Include? |
|---|---|---|---|
| `admin-react/src/modules/RoutesPage.jsx` | B8.2 | Multi-city route scope & UI alignment | **INCLUDE** |
| `admin-react/src/shell/LoginGate.jsx` | B8.4 | Visible required `Username` field for named D-17 accounts | **INCLUDE** |
| `db/repositories/routesRepo.js` | B8.2 / B8.4 | Multi-city route isolation + batched `getStopsByRouteIds` (`-53.9%` p95) | **INCLUDE** |
| `db/repositories/workforcePgRepo.js` | B8.2 | `city_manager` scope fix | **INCLUDE** |
| `routes/v1/opsRouter.js` | B8.2 | Multi-city ops isolation | **INCLUDE** |
| `routes/v1/payrollRouter.js` | B8.4 | Server-authoritative D-10 fuel rate check (`409 FUEL_POLICY_NOT_CONFIGURED`) | **INCLUDE** |
| `server.js` | B8.4 | D-17 BU/city scoping on legacy `GET /api/customers` & `GET /api/leads` | **INCLUDE** |
| `services/adminService.js` | B8.4 | Parallelized 9 hydration queries in `getAllCustomers` | **INCLUDE** |
| `services/commandCentreService.js` | B8.4 | 60s metadata `probeSchemaCapabilities` cache + `Promise.all` widgets 1–11 | **INCLUDE** |
| `staff-react/src/lib/apiClient.js` | B8.2 | Transient 5xx/timeout error classification | **INCLUDE** |
| `staff-react/src/lib/offlineStore.js` | B8.4 | Preserve `businessUnitId` in `scrubRosterForOffline` | **INCLUDE** |
| `staff-react/src/lib/staffAuthContext.jsx` | B8.4 | Await `saveAuthorizedRoster` on login for offline reload continuity | **INCLUDE** |
| `staff-react/src/lib/syncEngine.jsx` | B8.2 | Transient 503 retry (`waiting_sync` instead of `sync_failed`) | **INCLUDE** |
| `staff-react/src/modules/ProfilePage.jsx` | B8.4 | Removed hardcoded `'5'` ₹/km default & client rate input | **INCLUDE** |
| `staff-react/src/modules/TodayPage.jsx` | B8.2 | Sync status & offline queue display | **INCLUDE** |
| `tests/test_b6_acceptance_audit.js` | B8.4 | Added `fuelRatePerKm: 10` to isolated test fixture for D-10 server check | **INCLUDE** |

---

## 3. Immutability Blocker Note
- Because the 165 working-tree entries are currently uncommitted on `main`, an **immutable Git release tag** cannot be cut until the owner authorizes committing the validated release-inclusion set above (no tag or push was executed in WS-B9.4).
