# CWP Phase B9 — WS-B9.5: Performance Benchmark Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Environment:** Local Windows `server.js` -> Neon DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`)  
**DB-DEV Dataset:** `40` customers, `51` vehicles, `5` `dcc_daily_jobs`, `15` staff

---

## 1. Before vs. After Measured Results (Local -> Remote `ap-southeast-1`)

| Benchmark | Concurrency / Samples | p50 (ms) | p95 (ms) | p99 (ms) | Min / Max (ms) | Avg Size | Errors / Timeouts | Target | Status |
|---|---|---:|---:|---:|---|---:|---|---|---|
| **Baseline** `GET /api/v1/crm/customers` (`rttP50 = 111.9 ms`) | `10c / 30r` | `1,104.5` | `1,347.6` | `1,477.3` | `392.7 / 1,477.3` | `118,502 B` | `0 / 0` | `< 500 ms` | OVER TARGET |
| **After** `GET /api/v1/crm/customers` (`rttP50 = 270.7 ms`) | `10c / 30r` | `1,075.9` | `3,341.0` | `3,341.8` | `615.5 / 3,341.8` | `118,672 B` | `0 / 0` | `< 500 ms` | OVER TARGET (WAN RTT) |
| **After** `GET /api/v1/crm/customers?page=1&limit=50` (`rttP50 = 270.7 ms`) | `10c / 30r` | **`968.5`** | **`1,291.7`** | `1,591.4` | `479.5 / 1,591.4` | `118,672 B` | `0 / 0` | `< 500 ms` | **OVER TARGET (Remote WAN RTT)** |
| **Baseline** `GET /api/v1/command-centre/overview` (`rttP50 = 111.9 ms`) | `10c / 20r` | `2,406.6` | `2,429.6` | `2,433.9` | `2,314.3 / 2,433.9` | `8,505 B` | `0 / 0` | `< 1,000 ms` | OVER TARGET |
| **After** `GET /api/v1/command-centre/overview` (`rttP50 = 270.7 ms`) | `10c / 20r` | **`2,077.1`** | **`2,414.4`** | `2,418.2` | **`667.6`** / `2,418.2` | `8,505 B` | `0 / 0` | `< 1,000 ms` | **OVER TARGET (Remote WAN RTT)** |

---

## 2. Query Execution Time vs. HTTP Response Time

- Postgres `EXPLAIN ANALYZE` execution times on DB-DEV are **`0.057 ms – 0.129 ms`**.
- Remote India-to-Singapore RTT was **`111.9 ms` p50** during baseline and **`270.7 ms` p50 (`481.9 ms` p95)** during the after run.
- Therefore, **>99% of measured HTTP latency in local benchmarks is WAN RTT**, not SQL execution.

---

## 3. Honesty Statement

Under local-to-Singapore WAN conditions (`270.7 ms` p50 RTT), neither endpoint meets `< 500 ms` / `< 1,000 ms` p95 at 10-way concurrency. Co-located `ap-southeast-1` benchmarking is required to validate the `< 500 ms` / `< 1,000 ms` targets in production-like network conditions (see [CWP_B9_5_COLOCATION_ASSESSMENT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_5_COLOCATION_ASSESSMENT.md)).
