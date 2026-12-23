# CWP WS-B10.6 — Performance and Scalability Assessment

**Date (`Asia/Kolkata`):** 2026-12-23  
**Important Caveat:** All measurements below are from local dev (`server.js` on Windows) against Neon DB-DEV (`ap-southeast-1` Singapore) and local Vite builds — **not** production measurements.

---

## 1. Frontend Bundle & Client Caching Profile

- **Admin Bundle (`npm run build:admin`):** `131` modules; main entry `index-DsbrJT_Y.js` (`260.07 kB` raw / `80.97 kB` gzip) + `index-BHKx0iz8.css` (`50.25 kB` raw / `9.51 kB` gzip) + route-split lazy chunks (`StaffPage` `107.05 kB`, `BookingsPage` `91.52 kB`, `CustomersPage` `74.77 kB`, etc.).
- **Staff PWA Bundle (`npm run build:staff`):** `106` modules; main entry `index-CMcT5SbR.js` (`258.66 kB` raw / `80.71 kB` gzip) + `index-Db4ALRIc.css` (`27.52 kB` raw / `6.24 kB` gzip) + lazy page chunks (`JobsPage` `39.80 kB`, `AttendancePage` `9.22 kB`, `ProfilePage` `8.66 kB`, `TodayPage` `7.45 kB`).
- **Client Query & Pagination Patterns:**
  - `CustomerSearchSelector` uses 250ms debounce, `limit=25`, `includeSummary=false`, and `AbortController` cancellation.
  - TanStack Query v5 manages staleTimes (`30s–60s`) and targeted invalidation (`queryClient.invalidateQueries`) on mutations.

## 2. Backend, Database & Historical Benchmark Evidence

- **PostgreSQL Query Efficiency (Historical B8.2 / B9.5 DB-DEV Rollback Benchmarks):**
  - 500-vehicle rollback-isolated `EXPLAIN ANALYZE` in B8.2 showed `< 1.1 ms` SQL execution (`0.055 ms – 1.058 ms`) across DCC jobs, vehicle search, renewal due, receivables, and staff roster.
  - B9.5 DB-DEV `EXPLAIN ANALYZE` measured `0.057 ms – 0.129 ms`.
- **WAN Latency vs. Co-location (Historical B9.5 Benchmark):**
  - Local Windows → Singapore (`ap-southeast-1`) WAN RTT (`111.9 ms`–`270.7 ms` p50) caused `GET /api/v1/crm/customers` (`1,291.7 ms` p95) and `GET /api/v1/command-centre/overview` (`2,414.4 ms` p95) to exceed `< 500 ms` / `< 1,000 ms` targets locally. Production hosting must be co-located in `ap-southeast-1` and benchmarked there before launch.
- **50-Staff Concurrent Burst (Historical B8.4 Benchmark):**
  - `350/350` requests succeeded with `0%` errors; `scrypt` CPU + `PG_POOL_MAX=25` queueing pushed 50-way simultaneous login p95 to `5.7s` and roster reads to `2.3s` over remote WAN.
- **Streaming Reports Export (B9.7):**
  - `POST /api/v1/reports/export` streams in bounded `500`-row pages (`default maxRows=10,000`, `hard maxRows=25,000`) to keep Node RSS bounded.
- **Bottlenecks / Risks Identified:**
  1. `GET /api/v1/contracts` returns all `92` rows in a single payload (~`110 KB` in B8.2); as contracts grow into thousands, server-side pagination will be needed.
  2. `PG_POOL_MAX` defaults to `25` in `db/index.js`; should be tuned alongside `ap-southeast-1` co-location for peak morning check-in bursts.
