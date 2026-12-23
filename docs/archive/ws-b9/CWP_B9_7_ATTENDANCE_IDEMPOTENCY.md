# CWP WS-B9.7 — Staff Online Attendance Idempotency (Workstream B)

**Timestamp (`Asia/Kolkata`):** 2026-12-22 18:02 IST  
**Classification:** **`PASS`**

---

## 1. Root Cause Identified
1. [AttendancePage.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/AttendancePage.jsx) previously ignored the `clientMutationId` argument passed to `onlineExecutor` by `syncEngine.jsx`.
2. [staffAttendanceService.js](file:///d:/cwp%20customer%20data%20app/services/staffAttendanceService.js) did not inspect `clientMutationId` before uploading photos or writing to `staff_attendance_logs`.
3. `staffAttendanceRepo.recordCheckOut` updated `checkout_at` on `ON CONFLICT (staff_id, attendance_date)`, which could overwrite timestamps on duplicate replay.

## 2. Implementation Summary
- **PostgreSQL Idempotency Store ([idempotencyService.js](file:///d:/cwp%20customer%20data%20app/services/idempotencyService.js)):** Added `createPgIdempotencyStore({ db })` backed by existing canonical `public.idempotency_keys` (`uq_idempotency_scope_key`, zero DDL required).
- **Backend Attendance Service & Router ([staffAttendanceService.js](file:///d:/cwp%20customer%20data%20app/services/staffAttendanceService.js), [workforceRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/workforceRouter.js)):**
  - Extracts `clientMutationId` (from `body.clientMutationId`, `body.mutationId`, `body.idempotencyKey`, or `Idempotency-Key` header) on both `/me/attendance/checkin` and `/me/attendance/checkout`.
  - Executes via `executeIdempotent`: duplicate online retries or offline replays with the same `clientMutationId` return `{ ..., idempotentReplay: true }` immediately without re-uploading photos or overwriting `checkin_at`/`checkout_at`.
  - Conflicting payloads on an existing `clientMutationId` return `409 IDEMPOTENCY_CONFLICT`; a genuinely different `clientMutationId` after attendance is already recorded fails safely with `409 DUPLICATE_ATTENDANCE` / `409 DUPLICATE_CHECKOUT`.
- **Frontend Consistency ([AttendancePage.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/AttendancePage.jsx), [syncEngine.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/syncEngine.jsx)):**
  - `AttendancePage.jsx` keeps `activeAttemptRef` per logical punch action: retries after non-queued failures reuse the same `clientMutationId`; once confirmed or queued, the ref clears so the next distinct action (e.g. check-out after check-in) receives a new `clientMutationId`.
  - `executeOrQueue` forwards `clientMutationId` to both `onlineExecutor` and `syncQueue`.

## 3. Regression Verification (`tests/test_b9_7_gap_closure.js` & `tests/test_staff_attendance_qa.js`)
- Verified online duplicate check-in and check-out replay with the same `clientMutationId` execute photo upload and DB write only once and preserve timestamps.
- Verified `409 DUPLICATE_ATTENDANCE` for a different `clientMutationId` and `409 IDEMPOTENCY_CONFLICT` for payload mismatch.
