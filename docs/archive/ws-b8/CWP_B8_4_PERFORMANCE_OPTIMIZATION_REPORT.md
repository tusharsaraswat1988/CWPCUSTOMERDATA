# CWP Phase B8 — WS-B8.4: Performance Optimization Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Environment:** Local `server.js` (`NODE_ENV=test`) -> Neon DB-DEV (`ep-weathered-frost-bi6gwflo`, `ap-southeast-1` Singapore, ~110 ms TLS RTT per query).  
**Constraint:** Zero schema changes, zero new indexes, zero unsafe global data caches, identical response contracts.

---

## 1. Before vs. After Benchmark Comparison (Identical Conditions)

| Endpoint | Load | Before p50 (ms) | Before p95 (ms) | After p50 (ms) | After p95 (ms) | Target | Status |
|---|---|---:|---:|---:|---:|---|---|
| `GET /api/v1/command-centre/overview` | 10c / 20r | `2,615.8` | `2,746.5` | `2,958.0` | `3,306.6` | `< 1,000 ms` | **OVER TARGET** (pool saturation at 10c) |
| `GET /api/v1/ops/routes` | 10c / 30r | `787.0` | `864.8` | `334.1` | `398.5` | `< 500 ms` | **PASS (-53.9% p95)** |
| `GET /api/v1/crm/customers` | 10c / 30r | `1,146.5` | `2,033.7` | `1,104.8` | `1,798.4` | `< 500 ms` | **OVER TARGET (-11.6% p95)** |

All 3 endpoints recorded `0` errors (`0%` error rate).

---

## 2. Optimizations Implemented

1. **`services/commandCentreService.js`:**
   - Added a 60-second metadata-only cache for `probeSchemaCapabilities(defaultDb)` (schema tables/columns do not change at runtime; mock `dbClient` in tests still probes fresh).
   - Parallelized Widgets 1–11 via `Promise.all` instead of executing 11 sequential DB round-trips.
2. **`db/repositories/routesRepo.js`:**
   - Replaced the N+1 `getStopsByRouteId(r.id)` loop in `findAll()` with a single batched `getStopsByRouteIds(routeIds)` query (`WHERE rs.route_id = ANY($1::uuid[])`) executed in parallel with `findActiveTempAssignments()`.
3. **`services/adminService.js` (`getAllCustomers`):**
   - Consolidated 5 sequential entity hydration queries (`service_locations`, `vehicles`, `solar_installations`, `bookings`, `service_jobs`) plus BU/City/Zone/Contracts lookups into a single `Promise.all(...)`.

---

## 3. Honest Assessment of Endpoints Over Target

- **`GET /api/v1/crm/customers` (`p95 = 1,798.4 ms`):** Improved from `2,033.7 ms` to `1,798.4 ms` p95, **but did not achieve `< 500 ms`** at 10-way concurrency over remote Singapore TLS RTT. Each request loads up to 500 customers followed by 9 parallel hydration queries (90 simultaneous queries contending on the PG connection pool) plus ~58 KB JSON serialization.
- **`GET /api/v1/command-centre/overview` (`p95 = 3,306.6 ms` at 10c):** Parallelizing Widgets 1–11 reduces single-user DB round-trips, **but under 10-way concurrency** (110+ simultaneous widget queries contending on the 10-connection `pg` pool over ~110 ms remote Singapore RTT), p95 reached `3,306.6 ms` (**OVER TARGET `> 1,000 ms`**).
- **Recommended Next Steps (Future Optimization):**
  1. Add server-side pagination (`limit=50`) and SQL-level BU/city filtering before hydration in `crmRouter.js` / `customersRepo.js`.
  2. Co-locate the production Node.js server in `ap-southeast-1` (eliminating ~110 ms per-query RTT) and tune `PG_POOL_MAX` / short-TTL per-scope overview caching for `command-centre/overview`.
