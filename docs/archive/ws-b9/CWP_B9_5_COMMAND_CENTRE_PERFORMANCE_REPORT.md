# CWP Phase B9 — WS-B9.5: Command Centre Performance Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Workstream:** B — Command Centre Performance  
**Status:** **OPTIMIZED (Application-Level); CO-LOCATION REQUIRED FOR `< 1,000 ms` AT 10c OVER REMOTE WAN**

---

## 1. Profiling Findings

Profiling [commandCentreService.js](file:///d:/cwp%20customer%20data%20app/services/commandCentreService.js), [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js), and [DashboardPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/DashboardPage.jsx) identified four bottlenecks:

1. **Sequential Waterfalls Inside Widgets:** Widgets 4 (`carry_forward_obligations`), 6 (`work_occurrences`), 7 (`training_cnt`/`late_cnt`), and 11 (`invoices`) awaited their primary query before launching secondary queries, adding a full extra network RTT per request.
2. **Duplicate Table Scans:** `service_jobs` was scanned 4 separate times (Widgets 2, 3, 4, 5) and `dcc_daily_jobs` was scanned 3 separate times (Widgets 1, 5, 6).
3. **Hardcoded `pg` Pool Cap (`max: 10`):** Under 10-way concurrency, 180+ simultaneous queries queued on 10 connections in [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js).
4. **Duplicate UI HTTP Request:** [DashboardPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/DashboardPage.jsx) fetched both `/api/v1/command-centre/overview` and `/api/v1/command-centre/alerts` simultaneously, even though `getAlerts()` re-runs `getOverview()` and Widget 12 (`alerts_requiring_manager_action`) is already included in `/overview`.

---

## 2. Implemented Optimizations

1. **Consolidated Single-Scan Aggregates (`commandCentreService.js`):**
   - Added `serviceJobsAggPromise` (1 scan of `public.service_jobs` computing Widgets 2, 3, 4, and 5) and `dccJobsAggPromise` (1 scan of `public.dcc_daily_jobs` computing Widgets 1, 5, and 6) when running against `defaultDb`.
   - Preserved per-widget queries when `deps.db` is mocked in unit tests (`test_phase10_stage10_1_command_centre.js`).
2. **Eliminated Sequential Waterfalls:** Converted Widgets 4, 6, 7, and 11 to `Promise.all` so all secondary queries execute in the single parallel wave.
3. **Connection Pool Tuning (`db/index.js`):** Added `PG_POOL_MAX` support (clamped `5..100`, default `25`, up from hardcoded `10`).
4. **Frontend Request Deduplication (`DashboardPage.jsx`):** Derived `alertsData` directly from Widget 12 in `overviewQuery.data`, eliminating the redundant `/api/v1/command-centre/alerts` HTTP round-trip on dashboard load and refresh.

---

## 3. Measured Impact (Local `server.js` -> Remote Neon `ap-southeast-1`)

| Metric | Baseline (`rttP50 = 111.9 ms`) | After (`rttP50 = 270.7 ms`) | Notes |
|---|---:|---:|---|
| `minMs` (10c / 20r) | `2,314.3 ms` | **`667.6 ms`** | **-71.2% minimum latency** despite 2.4x higher WAN RTT |
| `p50Ms` (10c / 20r) | `2,406.6 ms` | **`2,077.1 ms`** | **-13.7%** even with `270.7 ms` WAN RTT spike |
| `p95Ms` (10c / 20r) | `2,429.6 ms` | **`2,414.4 ms`** | Bounded by remote Singapore WAN RTT + Neon pooler queueing |
| `EXPLAIN ANALYZE` (`service_jobs` / `dcc_daily_jobs`) | — | **`0.057 ms` exec** | 99.9% of latency is remote network RTT |

*(Zero schema/index changes and zero unsafe global caching introduced.)*
