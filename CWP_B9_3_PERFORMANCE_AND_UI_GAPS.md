# CWP Phase B9 — WS-B9.3: Performance & Outstanding UI Gaps

**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Workstream G — Carry-forward of reproducible WS-B8.4 performance measurements and deferred UI items.

---

## 1. Carried-Forward Endpoint Benchmarks (Local `server.js` -> Neon Singapore DB-DEV)

| Endpoint | Load | Measured p95 (ms) | Target | Status | Root Cause & Infrastructure/Schema Recommendation |
|---|---|---:|---|---|---|
| `GET /api/v1/ops/routes` | 10c / 30r | `398.5` | `< 500 ms` | **PASS** | Batched `getStopsByRouteIds` in WS-B8.4. |
| `GET /api/v1/crm/customers` | 10c / 30r | `1,798.4` | `< 500 ms` | **OVER TARGET** | Loads up to 500 customers + 9 parallel hydration queries (90 concurrent queries at 10c) over ~110 ms remote RTT. Requires server-side pagination (`limit=50`) + `ap-southeast-1` app co-location. |
| `GET /api/v1/command-centre/overview` | 10c / 20r | `3,306.6` | `< 1,000 ms` | **OVER TARGET** | 11 parallel widget queries per request (110+ simultaneous queries at 10c) contending on 10-conn `pg` pool over ~110 ms remote RTT. Requires `ap-southeast-1` co-location, `PG_POOL_MAX` tuning, and short-TTL per-scope caching. |
| Authenticated 50-Staff Burst | 50c | `650.6–4,000.5` | `0%` errors | **0% Errors (`350/350`)** | Pool queueing over remote Singapore RTT (`CWP_B8_4_STAFF_CONCURRENCY_BENCHMARK_REPORT.md`). |

---

## 2. Outstanding UI / Functional Deferrals

- **Dedicated `/reports` Export Hub (`P3`):** Deferred; operational & financial reporting remains accessible inside `DashboardPage.jsx`, `FinancePage.jsx`, and `OperationsPage.jsx`.
- **Unresolved Owner Policy Inputs (`OWNER INPUT REQUIRED`):** `D-12`, `D-13`, `D-01`/`D-02`/`D-19`/`D-20`, `D-10`, `D-03`–`D-07`, `D-15`, `D-16`.
