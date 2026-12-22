# CWP Phase B8 — WS-B8.4: Final Acceptance Report

**Timestamp (`Asia/Kolkata`):** 2026-12-22 12:15 IST  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Final Verdict:** **WS-B8.4 CLOSED WITH DOCUMENTED GAPS**

---

## 1. Deliverables Produced

1. [CWP_B8_4_SECURITY_REMEDIATION_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_4_SECURITY_REMEDIATION_REPORT.md)
2. [CWP_B8_4_FUEL_CLAIM_POLICY_INTEGRITY_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_4_FUEL_CLAIM_POLICY_INTEGRITY_REPORT.md)
3. [CWP_B8_4_STAFF_OFFLINE_PERSISTENCE_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_4_STAFF_OFFLINE_PERSISTENCE_REPORT.md)
4. [CWP_B8_4_ADMIN_STAFF_UI_COMPLETENESS_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_4_ADMIN_STAFF_UI_COMPLETENESS_REPORT.md)
5. [CWP_B8_4_PERFORMANCE_OPTIMIZATION_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_4_PERFORMANCE_OPTIMIZATION_REPORT.md)
6. [CWP_B8_4_STAFF_CONCURRENCY_BENCHMARK_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_4_STAFF_CONCURRENCY_BENCHMARK_REPORT.md)
7. [CWP_B8_4_REGRESSION_LOCK_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_4_REGRESSION_LOCK_REPORT.md)
8. [CWP_B8_4_REMEDIATION_CHANGELOG.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_4_REMEDIATION_CHANGELOG.md)
9. [CWP_B8_4_FINAL_ACCEPTANCE_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_4_FINAL_ACCEPTANCE_REPORT.md)

---

## 2. Acceptance Gate Summary

| Gate | Status | Evidence |
|---|---|---|
| **P1 Legacy API D-17 Scope (`B83-SEC-01`)** | **PASS** | `server.js` enforces D-17 `crm.customers.read` & BU/city filtering on `GET /api/customers` and `GET /api/leads` (`test_b8_4_remediation.js`). |
| **Fuel Claim Policy Integrity (`B83-FIN-01`)** | **PASS** | `payrollRouter.js` ignores client `ratePerKm`/`amount` and fails closed (`409 FUEL_POLICY_NOT_CONFIGURED`) when D-10 is unconfigured; `ProfilePage.jsx` hardcoded `'5'` removed. |
| **Staff Offline Persistence (`B83-TEST-01`)** | **PASS** | `staffAuthContext.jsx` awaits `saveAuthorizedRoster` on login; `test_b8_2_isolation_and_offline.js` passes `4/4`. |
| **LoginGate Named Accounts (`B82-UI-01`)** | **PASS** | `LoginGate.jsx` supports visible `Username` input; Playwright verified `test_superadmin`, `test_admin`, `test_ops_mgr`, `test_finance`. |
| **Admin/Staff UI Completeness** | **PASS** | 8/9 previously reported gaps verified wired end-to-end; dedicated `/reports` hub documented as deferred (`P3`). |
| **Performance Optimization** | **PARTIAL** | `ops/routes` improved from `864.8 ms` to `398.5 ms` p95 (**PASS < 500 ms**); `crm/customers` (`1,798.4 ms` p95) and `command-centre/overview` (`3,306.6 ms` p95 at 10c) remain over target under 10-way concurrency over remote Singapore RTT. |
| **50-Staff Concurrency Benchmark** | **PASS** | 50 concurrent authenticated Staff sessions (`350/350` requests, `0%` errors, `100%` `403`/`401` Admin isolation). |
| **Builds & Regression Lock** | **PASS** | `build:admin`, `build:staff`, `typecheck:staff`, and `13/13` regression suites pass against DB-DEV. |

---

## 3. Documented Remaining Gaps & Owner Dependencies

- **P3 Performance (`B82-PERF-01`, `B82-PERF-03`):** `GET /api/v1/crm/customers` (`1,798.4 ms` p95) and `GET /api/v1/command-centre/overview` (`3,306.6 ms` p95 at 10c) require server-side pagination (`limit=50`) / `ap-southeast-1` app co-location / `PG_POOL_MAX` tuning in Production deployment.
- **P3 Deferred Feature:** Dedicated `/reports` export hub remains deferred.
- **Unresolved Owner Decisions (`OWNER INPUT REQUIRED`):** `D-12` (GST matrix & BU GSTINs), `D-13` (refund thresholds), `D-01`/`D-02`/`D-19`/`D-20` (Solar slab mode, floor unit & rate card), `D-10` (fuel km evidence & ₹/km rates), and `D-03`–`D-07`, `D-11`, `D-14`–`D-16`.
- **Safety & Boundaries:** Zero Production access, `.env.prod*` untouched, zero DDL/migrations/resets/reseeds, Railway & Google Sheets untouched, existing uncommitted work preserved.
