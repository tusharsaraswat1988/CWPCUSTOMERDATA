# CWP Phase 4 — Schema Change Proposals (Local Draft Only — Not Executed)

**Constraint:** Zero DDL/DML executed. [`migrations/053_phase4_booking_calendar_slots.sql`](file:///d:/cwp%20customer%20data%20app/migrations/053_phase4_booking_calendar_slots.sql) is drafted locally and NOT executed.

## Summary of Additive Schema (`053`)
- `public.operating_hours`: BU/city/zone configurable working hours, `slot_step_minutes`, `hourly_capacity`, `weekly_off_days`, `timezone`.
- `public.operational_closures`: date-range closures with `closure_policy` (`exclude`, `reschedule`, `carry_forward`) & `is_special_working_day`.
- `public.slot_reservations`: atomic slot holds (`slot_date`, `slot_time`, `duration_minutes`, `expires_at`, `status`, `idempotency_key`).
- `public.work_occurrences` & `public.work_assignments`: canonical execution occurrences + append-only assignment history (`company_missed` vs `customer_unavailable`, `UQ (booking_id, scheduled_date)` for DCC).
- `public.carry_forward_obligations`: company-missed carry-forward tracking.
- Additive columns on `public.bookings`: `booking_status`, `work_status`, `entitlement_status`, `invoice_status`, `purchase_snapshot_id`, `idempotency_key`.
