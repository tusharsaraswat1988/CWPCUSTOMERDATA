# CWP Phase 7 — Staff Operations Specification (Objective C)

**Owner Module:** [`services/staffOperationsService.js`](file:///d:/cwp%20customer%20data%20app/services/staffOperationsService.js)

## 1. Assignments & Availability
- **`assignStaff`**: Supports `primary`, `daily`, and `substitution` assignments across BU, City, Zone, Team, and Route. Enforces same-BU containment (`CROSS_BU_ASSIGNMENT_DENIED` if staff belongs to another BU).
- **`acceptAssignment`**: Allows field staff (`workforce.operations.self`) to accept their own assigned shifts/routes.
- **`getStaffAvailability`**: Evaluates staff employment status (`active`/`training`) and attendance state (`on_leave`, `weekly_off`, `absent`).

## 2. Substitution & Ownership Preservation
- **`substituteWorkOccurrence`**: Updates active `assignedStaffId` on pending/scheduled `work_occurrences` while preserving `originalStaffId` and appending an immutable `work_substitution_history` record (`preservesOriginalOwnership: true`). Completed or verified jobs cannot be substituted (`409 WORK_ALREADY_COMPLETED`).

## 3. Operational Visibility
- **`listUnassignedWorkAlerts`**: Returns scheduled `work_occurrences` with `assignedStaffId === null` scoped by D-17 BU/city/zone.
- **`getWorkloadSummary`**: Aggregates per-staff `total`, `completed`, and `pending` counts by date.
