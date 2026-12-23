# CWP Phase 7 — Attendance & Shift Specification (Objective B)

**Owner Module:** [`services/attendanceShiftService.js`](file:///d:/cwp%20customer%20data%20app/services/attendanceShiftService.js)

## 1. Independence & Date Safety
- Attendance is completely independent of job completion (`work_occurrences`).
- All date keys and shift late/early calculations use `Asia/Kolkata` (IST, `+05:30`) via [`services/operationalCalendarService.js`](file:///d:/cwp%20customer%20data%20app/services/operationalCalendarService.js).

## 2. Shift, Weekly-Off & Holiday Rules
- **`shift_definitions`**: Configurable `startTime`, `endTime`, `graceLateMinutes`, `earlyDepartureMinutes`, `halfDayHours`, `fullDayHours`.
- **`staff_weekly_off_schedules`**: Effective-dated weekly-off day arrays (`0=Sun..6=Sat`).
- **Holidays:** Configurable per `(businessUnitId, cityId, date)` or BU-wide (`*`).

## 3. Attendance Lifecycle & Controls
- **Duplicate Prevention:** `(staffId, attendanceDate)` allows at most one check-in and one check-out; duplicate punches fail with `409 DUPLICATE_ATTENDANCE` / `DUPLICATE_CHECKOUT`.
- **Leave & Corrections:** `requestLeave` / `reviewLeave` marks approved dates `on_leave` with `isPaidLeave` flag; `requestCorrection` / `reviewCorrection` updates attendance with audit trail.
- **Verification vs Override:** Supervisors can `verifyAttendance` (`workforce.attendance.verify`) within their zone/team/route, but cannot override (`workforce.attendance.override` restricted to City Manager, BU Admin, Superadmin with mandatory `reason` and `attendance_audit_events` entry).
