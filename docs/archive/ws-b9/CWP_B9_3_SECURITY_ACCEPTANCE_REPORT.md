# CWP Phase B9 — WS-B9.3: Security Acceptance Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Workstream E — Reverification of D-17 RBAC, legacy CRM API scoping, CSRF, IDOR, single-device lock, and Staff payroll isolation.

| Control | Verification | Evidence | Status |
|---|---|---|---|
| **D-17 7-Role Matrix** | `superadmin` (global), `business_unit_admin` (BU), `city_manager` (city), `finance_admin` (BU finance), `cleaner`/`supervisor` (self-scope) | `test_b7_a`, `test_phase10_stage10_1`, `test_b8_4_remediation.js` | **PASS** |
| **Legacy CRM API Scoping** | `GET /api/customers` & `GET /api/leads` enforce `crm.customers.read` + BU/city filtering (`401` unauth/staff, `403` cross-scope) | `test_b8_4_remediation.js` | **PASS** |
| **CSRF Protection** | Cookie-authenticated `POST` without `X-CSRF-Token` returns `403 CSRF_INVALID` | `test_b9_3_integrated_rc.js` (Scenario 5) | **PASS** |
| **Single-Device Staff Lock & PIN Reset** | Active device blocks concurrent new device login; `staff.pin.reset` & `staff.manage` gated | `test_b7_b_task3b1_auth_remediation.js` (`8/8`), `test_b9_3_integrated_rc.js` | **PASS** |
| **Staff Payroll Isolation (`D-18`)** | Staff receives `403` on `/api/v1/payroll/runs`, `/compensation-rules`, `/workforce/staff`, `/finance/invoices` | `test_b9_2_approved_and_fail_closed.js` | **PASS** |
