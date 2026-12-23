# CWP Phase 9 — Staff PWA API Integration Map

## 1. Authentication & Session
- `POST /api` (`action: 'verifyStaffPin'`): `{ phone, pin, deviceId }` -> sets `cwp_stf_sess` + `cwp_stf_csrf`.
- `POST /api` (`action: 'logoutStaff'`): revokes session + clears staff cookies.
- `GET /api/v1/workforce/me/today`: Optional Phase 7 self-scope summary (`profile`, `attendance`, `assignments` without payroll/financial exposure).

## 2. Operations, Jobs & Route
- `POST /api` (`action: 'getStaffData'`): `{ date }` -> staff identity, capabilities, `dailyCarCleaning` (route sequence), `otherJobs` (`carWashing`, `solarCleaning`, `detailingJobs`).
- `POST /api` (`action: 'enrollSpecialJob'`): `{ jobId, staffId }`
- `POST /api` (`action: 'startSpecialJob'`): `{ jobId, staffId, photos, latitude, longitude }`
- `POST /api` (`action: 'completeSpecialJob'`): `{ jobId, staffId, outcome: 'completed', photos, notes, latitude, longitude }`
- `POST /api` (`action: 'failServiceJob'`): `{ jobId, staffId, reason, failureReason, remarks, failureRemarks }`
- `POST /api` (`action: 'recordDailyCleanWithPhoto'`): `{ vehicleId, customerId, staffId, photoBase64, mimeType, completedAtDevice, carNotPresent, tag, status, notes }`
- `POST /api` (`action: 'syncCompletions'`): `{ completions: [{ clientMutationId, jobId?, vehicleId?, customerId?, photoBase64?, mimeType?, status, carNotPresent?, notes, completedAtDevice }] }`
- `GET /api/v1/workforce/me/assignments` & `POST /api/v1/workforce/me/assignments/:id/accept`

## 3. Attendance & History
- `POST /api` (`action: 'getStaffAttendanceStatus'`) -> `{ todayDate, record, checkinLocations, checkoutLocations }`
- `POST /api` (`action: 'submitStaffCheckIn'`) -> `{ photoBase64, mimeType, latitude, longitude, accuracyMeters, deviceId }`
- `POST /api` (`action: 'submitStaffCheckOut'`) -> `{ photoBase64, mimeType, latitude, longitude, accuracyMeters, deviceId, outsideConfirmed }`
- `POST /api` (`action: 'getStaffServiceHistory'`) -> `{ dateFrom, dateTo, serviceCategory, limit, offset }`
- `POST /api/v1/workforce/me/attendance/checkin` & `/checkout` (Phase 7 fallback/self-scope)
