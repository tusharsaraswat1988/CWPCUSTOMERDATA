# CWP Phase B8 — WS-B8.5: Consolidated Phase B8 Architecture Readiness

**Date (`Asia/Kolkata`):** 2026-12-22  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), WS-B8.1 through WS-B8.5.

---

## 1. Domain & Layer Readiness Matrix

| Area | Readiness | Evidence & Remaining Gaps |
|---|---|---|
| **React Admin (`/admin`)** | **READY** | React 19 + Vite 6 + Tailwind v4 (`build:admin` 0 errors); `LoginGate.jsx` supports named D-17 accounts; 8/9 operational modules complete (`/reports` hub deferred `P3`). |
| **Staff PWA (`/staff`)** | **READY** | Mobile-first offline-capable PWA (`build:staff` & `typecheck:staff` 0 errors); IndexedDB offline reload persistence & 503 recovery verified (`test_b8_2_isolation_and_offline.js` 4/4). |
| **Backend API (`/api/v1/*`)** | **READY** | Canonical modular routers; legacy `POST /api` retired; legacy `GET /api/customers` & `GET /api/leads` hardened with D-17 scope (`test_b8_4_remediation.js`). |
| **Multi-City Isolation & D-17 RBAC** | **VERIFIED** | 7-role RBAC & BU/city/zone containment verified across HTTP & browser E2E (`test_b8_1`, `test_b8_2`, `test_b8_4_remediation`). |
| **DCC Lifecycle** | **VERIFIED** | Daily generation, IST dual-date window, Global Lock Hierarchy 1, reversal, and automated monthly renewal verified (`test_b5_c` 16/16, `test_b5_d` 15/15). |
| **Solar Lifecycle** | **PARTIAL (Owner Input)** | Contracts, inspections & visits verified (`test_b6_acceptance_audit.js` 3/3); automated quoting awaits `D-01`/`D-02`/`D-19`/`D-20` rate card (`solar_pricing_tiers` = 0). |
| **Workforce & Attendance** | **VERIFIED** | Geofence (`17/17` + `11/11`), KYC, transfers, shifts, substitutions, `D-09` training pay, and `D-18` zero salary exposure verified. |
| **Finance & Payroll** | **PARTIAL (Owner Input)** | Ledger invariants, Global Lock Hierarchy 2, and `D-10` fuel fail-closed verified; `D-12` (GST matrix) & `D-13` (refund thresholds) intentionally fail closed awaiting owner/CA input. |
| **Performance & Concurrency** | **PARTIAL (P3)** | `ops/routes` (`398.5 ms` p95) **PASS**; 50-Staff concurrency `0%` errors (`350/350`). `crm/customers` (`1,798.4 ms` p95) & `command-centre/overview` (`3,306.6 ms` p95 at 10c) remain over target over remote Singapore RTT. |
| **Database Baseline & Cleanup** | **READY (Audit Complete)** | 45/45 migrations (`000`–`075`) match `meta.schema_migrations`; 117 canonical objects, 17 `LEGACY_ACTIVE_DEPENDENCY` (keep), 12 `LEGACY_UNUSED_CANDIDATE` (proposed SQL ready, unexecuted). |

---

## 2. Production Cutover Prerequisites

1. Resolve blocking owner decisions: **`D-12`** (GST matrix & BU GSTINs), **`D-13`** (refund thresholds), **`D-01`/`D-02`/`D-19`/`D-20`** (if Solar quoting live at launch), and **`D-10`** (if fuel claims enabled at launch).
2. Ratify non-blocking defaults (`D-03`–`D-07`, `D-11`, `D-14`–`D-16`, `CUST-P10`) and authorize pre-cutover hygiene (`backfill_49_bookings_vns_hq.sql`, `OPS-P1C-PIN`, `OBS-Q1-LEG`).
3. Follow [CWP_B8_3_PRODUCTION_CUTOVER_READINESS_PLAN.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_3_PRODUCTION_CUTOVER_READINESS_PLAN.md) in a separately authorized window.
