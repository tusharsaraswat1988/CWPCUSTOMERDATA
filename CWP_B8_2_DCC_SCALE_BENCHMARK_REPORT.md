# CWP Phase B8 — WS-B8.2: 500+ DCC Vehicle Scale Benchmark Report

**Timestamp (IST):** 2026-12-22 11:36 IST  
**Environment:** Local Node.js (`server.js`) + Neon DB-DEV (`ep-weathered-frost-bi6gwflo`, `ap-southeast-1` Singapore)  
**Disclaimer:** These are **development/test-environment benchmarks** (including ~110 ms Windows-to-Singapore TLS RTT), not a claim of production capacity.

---

## 1. 500-Vehicle PostgreSQL Query & Plan Benchmark (Rollback-Isolated)

Executed inside a single `BEGIN; ... ROLLBACK;` transaction on DB-DEV (`0` persistent rows added) with **500 synthetic active DCC customers, locations, vehicles, contracts, and `dcc_daily_jobs`**:

| Workload (10 iterations) | Client-Side p50 (ms) | Client-Side p95 (ms) | PG `EXPLAIN ANALYZE` Exec Time (ms) | Plan Node Type |
|---|---:|---:|---:|---|
| `dcc_daily_jobs_retrieval` (500 jobs, city-scoped) | `120.96` | `333.74` | `0.728` | `Nested Loop` |
| `customer_vehicle_search` (500 vehicles, `ILIKE` + `LIMIT 50`) | `114.12` | `120.50` | `1.058` | `Limit` |
| `dcc_renewal_due_query` (500 active contracts) | `122.22` | `129.04` | `0.210` | `Bitmap Heap Scan` |
| `finance_receivables_agg` (BU invoice aggregate) | `109.65` | `121.66` | `0.055` | `Aggregate` |
| `staff_roster_500` (assigned staff daily jobs) | `112.38` | `124.63` | `0.164` | `Index Scan` |

**Result:** All 5 core PostgreSQL queries execute in **`< 1.1 ms`** inside Postgres at 500-vehicle scale.

---

## 2. Live HTTP API Latency & Concurrency Benchmark (`server.js` → DB-DEV)

| Endpoint | Concurrency / Total | p50 (ms) | p95 (ms) | p99 (ms) | RPS | Error Rate | Avg Payload | Target Status |
|---|---|---:|---:|---:|---:|---:|---:|---|
| `GET /api/v1/bookings` | 10c / 50r | `322.5` | `382.2` | `391.9` | `28.4` | `0%` | `250 B` | **PASS** (< 500 ms) |
| `GET /api/v1/contracts` | 10c / 50r | `241.7` | `459.1` | `473.8` | `34.6` | `0%` | `110,485 B` | **PASS** (< 500 ms; large payload) |
| `GET /api/v1/finance/receivables` | 10c / 50r | `201.1` | `240.4` | `249.0` | `44.5` | `0%` | `294 B` | **PASS** (< 500 ms) |
| `GET /api/v1/ops/routes` | 10c / 50r | `688.5` | `795.5` | `822.6` | `13.4` | `0%` | `3,701 B` | **OVER TARGET** (> 500 ms) |
| `GET /api/v1/crm/customers` | 10c / 50r | `1077.8` | `1930.8` | `2014.6` | `8.1` | `0%` | `58,866 B` | **OVER TARGET** (> 500 ms) |
| `GET /api/v1/command-centre/overview` | 10c / 30r | `2662.5` | `3414.3` | `3575.5` | `3.5` | `0%` | `8,499 B` | **OVER TARGET** (> 1,000 ms) |
| `GET /health` | 100c / 100r | `711.0` | `1197.2` | `1238.3` | `80.6` | `0%` | `246 B` | **0% errors at 100c** |

- **Process Memory (`server.js`):** `92 MB` RSS post-burst.
- **Note on `staff_50_concurrent`:** Initial script's `staff/login` call did not capture a valid session cookie (`100%` `401` at `17.3 ms` p50), so Staff endpoint concurrency under authenticated load remains unmeasured in this run (documented limitation).

---

## 3. Identified Bottlenecks & Schema/Query Recommendations (No Schema Changes Made)

1. **`GET /api/v1/crm/customers` (`p95 = 1,930.8 ms`, `58.8 KB` for 20 rows):** `adminService.getAllCustomers()` executes ~8 sequential DB queries per request and loads up to 500 customers with all nested vehicles, locations, solar sites, bookings, and jobs. **Recommendation:** Add server-side pagination (`limit=50`) and SQL-level BU/City filtering before hydration.
2. **`GET /api/v1/ops/routes` (`p95 = 795.5 ms`):** `routesRepo.findAll()` executes an N+1 `getStopsByRouteId()` loop per route. **Recommendation:** Batch-load stops via `WHERE route_id = ANY($1::uuid[])`.
3. **`GET /api/v1/command-centre/overview` (`p95 = 3,414.3 ms`):** 12 widget queries execute sequentially across remote DB RTT. **Recommendation:** Parallelize independent widget queries via `Promise.all` and/or short-TTL cache.
4. **Index Recommendations (For Future Separate Authorization):** `CREATE INDEX CONCURRENTLY idx_customers_city_active ON public.customers(city_id) WHERE deleted_at IS NULL;` and `idx_dcc_daily_jobs_date_staff ON public.dcc_daily_jobs(job_date, assigned_staff_id);` for 1,000+ vehicle scale.
