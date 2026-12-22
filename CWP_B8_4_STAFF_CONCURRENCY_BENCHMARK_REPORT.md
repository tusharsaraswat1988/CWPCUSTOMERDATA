# CWP Phase B8 — WS-B8.4: Authenticated 50-Staff Concurrency Benchmark Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Environment:** Local `server.js` (`NODE_ENV=test`) -> Neon DB-DEV (`ep-weathered-frost-bi6gwflo`, `ap-southeast-1` Singapore).  
**Test Identity:** 50 concurrent authenticated sessions for `TST-CLN-01` (`cwp_staff_session` cookies, unique `deviceId` `bench-dev-0..49`).

---

## 1. Benchmark Results (50 Concurrent Authenticated Staff Sessions)

| Operation | Concurrency | Expected HTTP | p50 (ms) | p95 (ms) | p99 (ms) | Error Rate |
|---|---:|---:|---:|---:|---:|---:|
| `POST /api/v1/auth/staff/login` | 50 | `200` | `5,473.0` | `5,699.6` | `5,700.7` | `0%` (`0/50`) |
| `GET /api/v1/workforce/me/roster` | 50 | `200` | `2,094.7` | `2,333.6` | `2,350.3` | `0%` (`0/50`) |
| `GET /api/v1/workforce/me/attendance` | 50 | `200` | `3,773.4` | `4,000.5` | `4,021.2` | `0%` (`0/50`) |
| `GET /api/v1/workforce/me/history?limit=25` | 50 | `200` | `1,508.9` | `1,755.6` | `1,790.5` | `0%` (`0/50`) |
| `GET /api/v1/payroll/fuel-claims` | 50 | `200` | `342.0` | `650.6` | `652.7` | `0%` (`0/50`) |
| `GET /api/v1/workforce/staff` *(Admin isolation)* | 50 | `403` | `342.6` | `613.7` | `643.5` | `0%` (`0/50`) |
| `GET /api/customers` *(Legacy isolation)* | 50 | `401` | `19.6` | `24.5` | `24.7` | `0%` (`0/50`) |

---

## 2. Observations

- **Reliability & Isolation:** **350 / 350** authenticated Staff requests completed with `0%` errors, `0` timeouts, and `100%` enforcement of `403`/`401` on Admin endpoints.
- **Latency Profile:** Under a simultaneous 50-request burst from a single local Node.js process over ~110 ms remote Singapore RTT (`pg` pool queueing + `scrypt` CPU on 50 simultaneous logins), read endpoints queued to `1.7s–4.0s` p95, whereas `GET /api/v1/payroll/fuel-claims` completed in `650.6 ms` p95. Co-locating the application server in `ap-southeast-1` and tuning `PG_POOL_MAX` in Production will substantially reduce pool queue wait under burst load.
