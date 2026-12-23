# CWP D-09 Attendance Verification Report

**Document ID:** `CWP_D09_ATTENDANCE_VERIFICATION_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

- **Training Attendance Gate (`services/attendanceShiftService.js`, `services/payrollEngineService.js`):**
  - Only records with `status === 'training'` **AND** `verificationStatus === 'verified'` are counted as payable training days.
  - Pending (`verificationStatus === 'pending'`), rejected (`'rejected'`), absent, and unverified records generate `₹0` training stipend.
  - `verifyAttendance` records `verifiedBy`, `verifiedAt`, and an audit event (`supervisor_verified` / `supervisor_rejected`), and prevents duplicate audit entries on idempotent re-verification.
- **Planned Training Duration (`createTrainingSession`, `cancelTrainingSession`, `listTrainingSessions`):**
  - Supports variable `plannedDays` without auto-creating verified attendance records; cancelled/unattended days are never automatically payable.
