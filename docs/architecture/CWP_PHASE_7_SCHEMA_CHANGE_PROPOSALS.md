# CWP Phase 7 — Schema Change Proposals

**Local Migration Draft:** [`migrations/056_phase7_workforce_attendance_payroll.sql`](file:///d:/cwp%20customer%20data%20app/migrations/056_phase7_workforce_attendance_payroll.sql)  
**Execution Status:** **NOT EXECUTED** (Schema-only local draft; requires `049`–`055` and explicit owner DDL authorization).

## 1. Preserved Legacy Structures
- `public.staff` (preserved; additive columns only: `business_unit_id`, `city_id`, `zone_id`, `employment_type`, `employment_status`, `exit_date`, `emergency_contact_*`).
- `public.staff_auth` (`display_pin` preserved untouched pending `OPS-P1C-PIN` signoff).
- `public.staff_attendance_logs` & `public.staff_attendance_locations` (preserved; additive shift/verification columns).

## 2. New Phase 7 Tables & Constraints
- **Workforce Master:** `designations`, `staff_employment_periods` (with `uq_staff_employment_current`), `staff_kyc_documents` (private `storage_key` only), `staff_employment_audit_events`.
- **Attendance & Shifts:** `shift_definitions`, `staff_weekly_off_schedules`, `leave_types`, `leave_requests`, `attendance_correction_requests`, `attendance_audit_events`.
- **Operations:** `staff_operational_assignments`, `work_substitution_history` (`preserves_original_ownership BOOLEAN DEFAULT TRUE`).
- **Compensation & Payroll:** `staff_compensation_configs`, `payroll_runs`, `payroll_items` (with `uq_payroll_item_occ_component` and `uq_payroll_item_occ_base_piece_rate`), `staff_advances`, `salary_settlements` (FK to `receiving_accounts` & `financial_ledger_entries`), `payroll_audit_events`.
