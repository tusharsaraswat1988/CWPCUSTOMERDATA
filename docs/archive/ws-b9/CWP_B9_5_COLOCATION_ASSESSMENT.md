# CWP Phase B9 — WS-B9.5: Application-to-Database Co-Location Assessment

**Date (`Asia/Kolkata`):** 2026-12-22  
**Workstream:** C — Application/Database Co-Location Assessment  
**Status:** **ASSESSED (No Infrastructure Changes Executed)**

---

## 1. Current Topology & Region Evidence

- **DB-DEV Host (`.env`):** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (**AWS `ap-southeast-1` Singapore**).
- **Non-Production Deployment Reference ([CWP_FINAL_RAILWAY_CUTOVER_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_FINAL_RAILWAY_CUTOVER_REPORT.md)):** Production Railway service (`asia-southeast1-eqsg3a`, Singapore) is already co-located in the Singapore region with Neon `ap-southeast-1`, whereas local developer/benchmark runs execute from **India (IST)** over the public internet to Singapore.
- *(No Railway CLI/API access or Production `.env.prod*` inspection was performed.)*

---

## 2. Measured RTT vs. PostgreSQL Execution Time

Measured directly on DB-DEV (`ep-weathered-frost-bi6gwflo`):

| Measurement | Measured Value | Notes |
|---|---:|---|
| `SELECT 1` RTT (Run 1 — Baseline) | `111.9 ms` p50 / `116.9 ms` p95 (`100.3–116.9 ms`) | India -> Singapore TLS RTT |
| `SELECT 1` RTT (Run 2 — After) | `270.7 ms` p50 / `481.9 ms` p95 (`129.0–481.9 ms`) | WAN jitter sensitivity |
| `EXPLAIN ANALYZE` (`crm_paginated_50`) | Plan `0.151 ms`, Exec **`0.129 ms`** (Wall `120.7 ms`) | **99.8% network RTT** |
| `EXPLAIN ANALYZE` (`cc_service_jobs_consolidated`) | Plan `0.266 ms`, Exec **`0.057 ms`** (Wall `116.0 ms`) | **99.7% network RTT** |
| `EXPLAIN ANALYZE` (`cc_dcc_daily_jobs_consolidated`) | Plan `0.116 ms`, Exec **`0.057 ms`** (Wall `117.2 ms`) | **99.9% network RTT** |

---

## 3. Co-Location Impact Projection (Hypothetical)

When the Node.js application runs co-located in `ap-southeast-1` (intra-region RTT ~`1–3 ms` instead of `112–270 ms`):
- **CRM Paginated (`limit=50`):** 2 sequential query waves (`customers` + `hydrateCustomerRows`) drop from ~`240–540 ms` RTT overhead to ~`2–6 ms` RTT overhead + ~`5–15 ms` Node/JSON serialization -> projected `< 50 ms` p95 (well under the `500 ms` target).
- **Command Centre Overview:** 1 parallel wave of ~10 queries drops from ~`112–270 ms` (plus pooler contention) to ~`2–10 ms` -> projected `< 100 ms` p95 (well under the `1,000 ms` target).

---

## 4. Remaining Application-Level Bottlenecks & Required Config

1. **Application-Level:** `hydrateCustomerRows()` still executes 7 parallel queries for the page's `custIds` after the initial `customers` query (2 sequential waves). For `limit=50` this is negligible in `ap-southeast-1` (~`2–6 ms`), though a compact summary mode could further reduce payload bytes (`~118 KB` for 40 rows).
2. **Required Infrastructure Config (for future Railway verification):**
   - Ensure Railway service region remains `asia-southeast1` (Singapore).
   - Set `PG_POOL_MAX=25` (or `20–30` depending on Neon pooler limits).
   - Keep `DATABASE_URL` pointing to the `-pooler` endpoint.
3. **Future Benchmark Methodology:** Run `b95_bench.js` from an `ap-southeast-1` container/runner against DB-DEV (`10c / 30r` for CRM, `10c / 20r` for Command Centre) and verify `p95 < 500 ms` and `< 1,000 ms` with `0%` errors.
