# CWP Staff App 2.0 — API & Data Contracts

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA`

---

## 1. Existing Canonical Contracts (Active & Verified)

| Endpoint | Method | Auth / Scope | Purpose |
|---|---|---|---|
| `/api/v1/auth/session?actor=staff` | GET | Staff session | Verify session & obtain CSRF token |
| `/api/v1/auth/staff/login` | POST | Public (rate-limited) | Mobile + 4–6 digit PIN login (`deviceId` bound) |
| `/api/v1/auth/staff/logout` | POST | Staff session + CSRF | Revoke session server-side |
| `/api/v1/workforce/me/attendance` | GET | `ops.attendance.self` | Current IST attendance state & geofence |
| `/api/v1/workforce/me/attendance/checkin` | POST | `ops.attendance.self` + CSRF | Check-in with selfie + GPS |
| `/api/v1/workforce/me/attendance/checkout` | POST | `ops.attendance.self` + CSRF | Check-out with selfie + GPS |
| `/api/v1/workforce/me/roster` | GET | `ops.attendance.self` | Today's authorized DCC & service jobs |
| `/api/v1/workforce/me/today` | GET | `ops.attendance.self` | Today's pending assignments summary |
| `/api/v1/workforce/me/evidence/sessions` | POST | `ops.attendance.self` + CSRF | Issue single-use capture session token |
| `/api/v1/workforce/me/sync-completions` | POST | `ops.attendance.self` + CSRF | Idempotent batch completion sync |
| `/api/v1/tracking/me/config` | GET | `ops.attendance.self` | Work hours, heartbeat interval, accuracy thresholds |
| `/api/v1/tracking/me/location` | POST | `ops.attendance.self` + CSRF | Live heartbeat (duty-guarded) / permission denied |
| `/api/v1/tracking/me/locations/batch` | POST | `ops.attendance.self` + CSRF | Idempotent offline batch upload (`clientEventId`) |
| `/api/v1/tracking/me/pings/pending` | GET | `ops.attendance.self` | Pending admin pings (returns `[]` when off-duty) |
| `/api/v1/tracking/me/pings/:id/respond` | POST | `ops.attendance.self` + CSRF | Fulfill ping (409 `STAFF_OFF_DUTY` when off-duty) |
| `/api/v1/tracking/staff/:id/ping` | POST | Admin tracking perm | Request ping (409 `STAFF_OFF_DUTY` when off-duty) |

All requests from `staff-react/` now include `X-CWP-Portal: staff` and `X-CWP-Platform: web | android | ios`.

---

## 2. Planned Native Contracts (Phases 4–8 — Reuse First)

Extend existing tables (`auth_sessions`, `staff_locations`, `staff_location_pings`, `staff_push_subscriptions`) before adding new tables:

- **Phase 4 — Device Registration & Key Binding:** `POST /api/v1/auth/staff/devices/register`, `POST /api/v1/auth/staff/devices/:id/revoke` (public key JWK/SPKI, attestation verdict, app version).
- **Phase 5 — Duty Session Telemetry:** Optional `duty_session_id` & `source_platform` columns on `staff_locations` / `staff_location_pings`.
- **Phase 6 — CameraX Provenance:** Optional hardware signature / Play Integrity token on `evidence_capture_sessions` & `service_evidence_records`.
- **Phase 7 — Sync Receipts:** Idempotent `clientMutationId` receipts returned from `/me/sync-completions` & `/tracking/me/locations/batch`.
- **Phase 8 — Version Policy & FCM:** `GET /api/v1/workforce/me/app-policy` (min/recommended APK version) & FCM token registration extending `staff_push_subscriptions`.
