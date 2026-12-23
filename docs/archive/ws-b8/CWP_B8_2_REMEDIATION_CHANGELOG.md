# CWP Phase B8 — WS-B8.2: Remediation Changelog

**Timestamp (IST):** 2026-12-22 11:37 IST  
**Base Commit:** `76642ab` (`main`)

---

## Files Modified (7)

| File | Severity | Root Cause Addressed | Summary of Change |
|---|---|---|---|
| `db/repositories/routesRepo.js` | **P0** | Route & unassigned vehicle queries lacked BU/City metadata | Selected `s.business_unit_id AS staff_business_unit_id`, `s.city_id AS staff_city_id` in `findAll()`, and `c.business_unit_id`, `c.city_id`, `c.zone_id` in `findUnassignedDccVehicles()`. |
| `routes/v1/opsRouter.js` | **P0** | `/api/v1/ops/routes*` leaked cross-city/cross-BU routes & allowed unscoped mutations | Added `isRecordInScope()` and `assertRouteInScope()`, filtered `GET /routes`, `GET /routes/unassigned-vehicles`, `GET /routes/temp-assignments`, enforced BU/City defaults on `POST /routes` and scope checks on `PATCH/POST/DELETE` route/stop mutations. |
| `db/repositories/workforcePgRepo.js` | **P1** | `city_manager` blocked (`0` staff/attendance) by `buList.length === 0` guard | Extracted `appendOrgScopeFilter()` helper so `city_manager` scopes by `cityIds` and `supervisor` scopes by `zoneIds` across `listStaff`, `listAttendanceLogs`, `listTrainingSessions`, `listUnassignedAlerts`, and `getWorkloadSummary`. |
| `admin-react/src/modules/RoutesPage.jsx` | **P2** | Hardcoded `'Varanasi'` default in route creation modal | Replaced `'Varanasi'` default with `''` / `null`. |
| `staff-react/src/lib/apiClient.js` | **P1** | Timeout (`AbortError`) & `5xx` not classified for offline retry | Included `AbortError` in `isNetworkOfflineError()` and added `isTransientServerError()` (`status >= 500`). |
| `staff-react/src/lib/syncEngine.jsx` | **P1/P2** | Transient `5xx`/`401` marked items `sync_failed`; no `lastSyncedAt` | Kept `5xx`/network/timeout/`401` items as `waiting_sync` for automatic recovery; persisted `lastSyncedAt`. |
| `staff-react/src/modules/TodayPage.jsx` | **P2** | Sync status card lacked `Last synced` timestamp | Rendered `Last synced: <IST time>` when available. |

## Files Created (1 Test + 6 Reports)

- `tests/test_b8_2_isolation_and_offline.js` — Idempotency unit + Playwright Multi-City Admin Isolation + Staff Offline Reload & 503 Recovery E2E suite.
- 6 `CWP_B8_2_*.md` deliverable reports.
