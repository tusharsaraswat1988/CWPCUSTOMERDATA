# CWP — Database Architecture 2.0 Design

**Document ID:** `CWP_DATABASE_ARCHITECTURE_2_0_DESIGN`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Decision:** Path B Approved — Clean-Slate Canonical Reconciliation

---

## 1. Architectural Principles

- **Zero Retired Legacy Tables:** All `28` retired tables (`16` legacy-active subscription/hybrid/staff-type/vehicle-segment tables + `12` legacy-unused tables) are removed from the active schema via [migrations/076_canonical_v2_reconciliation.sql](file:///d:/cwp%20customer%20data%20app/migrations/076_canonical_v2_reconciliation.sql).
- **Retained Active Attendance Location Table:** `public.staff_attendance_locations` was independently verified as actively owned by [db/repositories/staffAttendanceRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/staffAttendanceRepo.js) (`staff_attendance_logs.location_id` FK) and is **retained** alongside `attendance_geofences`.
- **Multi-City & Multi-Service Isolation:** Enforced via `business_units`, `cities`, `zones`, `user_business_unit_access`, `user_city_access`, `user_zone_access`, and versioned catalogue tables (`service_versions`, `package_versions`, `addon_versions`, `solar_plan_slabs`).
- **Financial & Operational Auditability:** Append-only `financial_ledger_entries`, `entitlement_ledger`, `contract_events`, `audit_logs`, `payment_allocations`, and `gst_tax_policies`.
- **Reproducible Provisioning:** `000_baseline.sql` + `067`–`076` produces the exact **117 base tables** + `v_payments_effective` view on any blank PostgreSQL database without rewriting historical migrations `000`–`075`.
