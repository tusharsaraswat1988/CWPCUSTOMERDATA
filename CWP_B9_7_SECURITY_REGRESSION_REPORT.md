# CWP WS-B9.7 — Security Regression Report

**Timestamp (`Asia/Kolkata`):** 2026-12-22 18:04 IST  
**Scope:** D-17 RBAC, BU/City/Zone scope isolation, D-18 payroll protection, Staff IDOR, CSRF, SQL parameterization, and CSV formula neutralization across WS-B9.7 changes.

---

## 1. Security Controls Verified Across Workstreams A–D

| Area | Control Verified | Evidence |
|---|---|---|
| **Workstream A (Finance Customer Selector)** | `GET /api/v1/crm/customers` enforces `crm.customers.read` + SQL BU/City pushdown; rejects cross-BU (`403 CROSS_BU_DENIED`) and cross-city (`403 CROSS_CITY_DENIED`). | `tests/test_b9_7_gap_closure.js` (Test A) |
| **Workstream B (Attendance Idempotency)** | `/api/v1/workforce/me/attendance/checkin|checkout` derives `staffId` strictly from authenticated staff session; `executeIdempotent` detects payload mismatch (`409 IDEMPOTENCY_CONFLICT`) and prevents duplicate check-in/check-out (`409 DUPLICATE_ATTENDANCE` / `DUPLICATE_CHECKOUT`). | `tests/test_b9_7_gap_closure.js` (Test B) |
| **Workstream C (Solar Offline Reliability)** | `/api/v1/workforce/me/solar-visits/:id/complete|outcome` enforces `assertStaffOwnsVisit` (`403 STAFF_IDOR_FORBIDDEN`); `offlineStore` clears authorized visit cache on logout while preserving `syncQueue`; `completeVisit` rejects conflicting completions (`409 VISIT_ALREADY_COMPLETED`). | `tests/test_b9_7_gap_closure.js` (Test C) |
| **Workstream D (Reports Export Endpoint)** | `POST /api/v1/reports/export` blocks non-admin roles (`403 FORBIDDEN`), enforces `D-17` permission per report, pushes down BU/City/Zone in parameterized SQL, blocks arbitrary report IDs (`400 INVALID_REPORT_ID`), excludes salary/KYC from `workforce_staff` (`D-18`), neutralizes `= + - @ \t \r` formulas, and strips escalation fields via `orgScopeService.stripEscalationFields`. | `tests/test_b9_7_gap_closure.js` (Test D) |
| **CSRF Enforcement** | `ReportsPage.jsx` sends `X-CSRF-Token` on `POST /api/v1/reports/export`; `router.js` rejects cookie-authenticated mutations without valid CSRF (`403 CSRF_INVALID`). | `routes/v1/router.js`, `tests/test_b9_5_closure.js`, `tests/test_b9_3_integrated_rc.js` |

---

## 2. Fail-Closed Policy & Safety Verification
- `D-12` GST, `D-13` Refunds, `D-01`/`D-02`/`D-19`/`D-20` Solar Pricing, and `D-10` Fuel Claims remain strictly fail-closed (`tests/test_b9_2_approved_and_fail_closed.js`).
- Zero DDL, zero schema changes, zero Production/Railway/Google Sheets access.
