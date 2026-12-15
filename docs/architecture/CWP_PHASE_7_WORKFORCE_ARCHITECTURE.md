# CWP Phase 7 — Workforce Architecture (Objective A)

**Owner Module:** [`services/workforceMasterService.js`](file:///d:/cwp%20customer%20data%20app/services/workforceMasterService.js)  
**Schema Draft:** [`migrations/056_phase7_workforce_attendance_payroll.sql`](file:///d:/cwp%20customer%20data%20app/migrations/056_phase7_workforce_attendance_payroll.sql)

## 1. Canonical Entities
- **`designations`**: DB-backed designation catalog (`cleaner`, `supervisor`, `city_manager`, `business_unit_admin`, `finance_admin`) replacing hardcoded stubs (`WF-A2-01`).
- **`staff_employment_periods`**: Tracks each BU/city/zone/designation/supervisor assignment with `joining_date`, `exit_date`, `status`, and `is_current` partial unique index (`uq_staff_employment_current`).
- **`staff_kyc_documents`**: Stores `doc_type`, `doc_number_masked`, `verification_status`, and private `storage_key` (rejects `http(s)://`, `/uploads/`, or `public/` paths).
- **`staff_employment_audit_events`**: Append-only employment state and transfer audit log.

## 2. Invariants
1. **No Duplicate Staff Identity:** Unique `staff_code` and active `phone` enforced per Business Unit (`uq_staff_bu_code_active`).
2. **History Preservation on Transfer:** `transferStaff` closes the prior `staff_employment_periods` row (`is_current = false`, `exit_date = effectiveDate`) and opens a new period without deleting historical jobs or payroll.
3. **Access Revocation on Termination:** `updateEmploymentState(..., 'terminated')` sets `accessRevoked = true`, records `exitDate`, and adds `staffId` to `revokedStaffSessions` (blocking check-in and active sessions).
4. **Private KYC Isolation:** Access gated by `workforce.staff.kyc.read` (denied for `supervisor`, `finance_admin`, `cleaner`, `customer`).
