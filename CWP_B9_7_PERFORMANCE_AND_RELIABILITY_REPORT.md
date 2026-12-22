# CWP WS-B9.7 — Performance and Reliability Report

**Timestamp (`Asia/Kolkata`):** 2026-12-22 18:06 IST  
**Database Target:** Neon DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`)

---

## 1. Reliability & Bounded Resource Design

| Enhancement | Reliability / Performance Impact |
|---|---|
| **Finance Customer Selector (`CustomerSearchSelector.jsx`)** | Replaces full/default 50-row eager fetch with 250ms debounced, `pageSize=25`, `includeSummary=false` server-side search + `AbortController` cancellation + incremental "Load More". Prevents loading the entire CRM database into browser memory and eliminates stale out-of-order search overwrites. |
| **Attendance Idempotency (`staffAttendanceService.js`, `AttendancePage.jsx`)** | Eliminates duplicate Cloudinary uploads and duplicate `staff_attendance_logs` mutations on retries/double-taps via `public.idempotency_keys` (`createPgIdempotencyStore`) and `activeAttemptRef` stable mutation IDs. |
| **Solar AMC Offline Queue (`StaffSolarVisitsPanel.jsx`, `offlineStore.js`, `syncEngine.jsx`)** | Persists authorized Solar visits in IndexedDB for offline access, queues completions/outcomes with durable base64 proof and `clientMutationId`, and detects conflicts (`409 VISIT_ALREADY_COMPLETED` / `403 STAFF_IDOR_FORBIDDEN`) cleanly on replay. |
| **Multi-Page Streaming Reports Export (`POST /api/v1/reports/export`)** | Replaces 200–500 row client-side export caps with bounded multi-page streaming (`pageSize=500`, `default maxRows=10,000`, `hard maxRows=25,000`), keeping server memory bounded to one page at a time while explicitly reporting `X-Report-Row-Count`, `X-Report-Total-Matched`, and `X-Report-Truncated`. |

---

## 2. Test Execution Summary

| Command | Result | Scope |
|---|---|---|
| `npm run build:admin` | **PASS** (`1.72s`, `131` modules) | Production bundle of React Admin V2 |
| `npm run build:staff` | **PASS** (`1.38s`, `106` modules) | Production bundle of Staff PWA |
| `npm run typecheck:staff` | **PASS** (`0` errors) | TypeScript `--noEmit` verification |
| `node --env-file=.env tests/test_b9_7_gap_closure.js` | **PASS** (`4/4` workstreams + 14 live DB-DEV exports) | Finance selector, attendance idempotency, Solar offline, Reports export |
| `node --env-file=.env tests/test_b9_6_workflow_assurance.js` | **PASS** (`3/3`) | WS-B9.6 integrated workflow & scope checks |
| `node --env-file=.env tests/test_b9_5_closure.js` | **PASS** (`4/4`) | CRM pagination, Command Centre, Reports CSRF/CSV |
| `node tests/test_staff_attendance_qa.js` | **PASS** | Attendance & geofence QA |
| `node --env-file=.env tests/test_b9_2_approved_and_fail_closed.js` | **PASS** (`3/3`) | Fail-closed pending policies & D-18 isolation |
| `node tests/test_d09_training_pay_policy.js` | **PASS** (`3/3`) | D-09 training pay policy & BU isolation |
| `node --env-file=.env tests/test_b9_3_integrated_rc.js` | **PASS** (`6/6`) | Integrated Admin & Staff API + Playwright smoke |
| `node --env-file=.env tests/test_b8_2_isolation_and_offline.js` | **PASS** (`4/4`) | Multi-city browser isolation & Staff offline sync |

---

## 3. Remaining Known Latency Context
- Local-to-Singapore (`ap-southeast-1`) WAN RTT remains unchanged; co-located `ap-southeast-1` runtime benchmarking remains a deployment-phase prerequisite (not modified per safety boundaries).
