# CWP Staff Tracking & Intelligence — Unified Native App & PWA API Contract

**Base Path:** `/api/v1/tracking`  
**Platforms Supported:** `pwa`, `android`, `ios`  
**Auth:** HttpOnly session cookie (with `X-CSRF-Token` on mutations) or Bearer token resolving to a verified server-side actor scope.

---

## 1. Unified Location Telemetry Event Schema

All client adapters (Staff PWA, future Android Kotlin service, future iOS Swift CoreLocation manager) send the same JSON shape:

```json
{
  "sourcePlatform": "pwa | android | ios",
  "latitude": 25.317600,
  "longitude": 82.973900,
  "accuracyMeters": 12.5,
  "speed": 1.8,
  "heading": 180.0,
  "batteryLevel": 78,
  "isCharging": false,
  "capturedAt": "2026-12-24T08:30:00.000Z",
  "triggerType": "heartbeat | ping_response | check_in | check_out | dcc_complete | job_start | job_complete | job_fail | solar_visit_start | solar_visit_complete | solar_visit_outcome",
  "clientEventId": "unique-idempotency-key-per-fix",
  "deviceId": "stable-device-id",
  "appVersion": "3.2.1",
  "networkType": "4g | wifi | unknown",
  "connectivityStatus": "online | offline",
  "permissionStatus": "granted | denied | prompt | unavailable | unsupported"
}
```

### Validation & Idempotency Rules
- Coordinates `(0, 0)`, out-of-range lat/lng, or `NaN` are rejected with `400 INVALID_COORDINATES`.
- `capturedAt` must be valid ISO-8601, not more than 10 minutes in the future, and not older than 30 days (`400 INVALID_TIMESTAMP`).
- Duplicate `(staff_id, client_event_id)` submissions return `200` with `{ duplicate: true }` without creating duplicate rows.
- Historical offline points (older than `staff_tracking_current.last_seen_at`) are inserted into `staff_locations` chronologically without overwriting the live snapshot.
- If `permissionStatus === "denied"` with no coordinates, the server records a `permission_denied` event in `staff_tracking_events` without fabricating coordinates.

---

## 2. Staff Self-Scope Endpoints (PWA / Android / iOS)

Requires permission: `ops.attendance.self`. Staff ID is strictly derived from the authenticated session (never trusted from request body).

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/v1/tracking/me/config` | Fetch active working hours, heartbeat interval, accuracy threshold, and ping expiry |
| `POST` | `/api/v1/tracking/me/location` | Record single GPS heartbeat or `permission_denied` health event. Returns `hasPendingPing` & `pendingPingId` |
| `POST` | `/api/v1/tracking/me/locations/batch` | Upload up to 100 queued offline location fixes sorted chronologically and processed idempotently |
| `GET` | `/api/v1/tracking/me/pings/pending` | Poll for unexpired admin-requested on-demand location pings |
| `POST` | `/api/v1/tracking/me/pings/:pingId/respond` | Fulfill a pending ping with a **fresh** GPS fix (`maximumAge: 0`) or report `{ status: "failed", reason }` |

---

## 3. Admin & Operational Intelligence Endpoints

Requires one of: `workforce.staff.read`, `ops.work.verify`, `ops.routes.manage`, `ops.staff.progress.view`. Strictly filtered server-side by D-17 BU / City / Zone / Supervisor scope.

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/v1/tracking/live` | KPIs, scoped staff list with standardized `displayStatus`, active stoppages, and alerts |
| `GET` | `/api/v1/tracking/staff/:id/history?date=YYYY-MM-DD` | Breadcrumbs, stoppages, detected `gaps`, moving/stationary minutes, and job destinations |
| `GET` | `/api/v1/tracking/staff/:id/timeline?date=YYYY-MM-DD` | Chronological unified timeline keeping `actualLocation` separate from `customerLocation` |
| `POST` | `/api/v1/tracking/staff/:id/ping` | Create an on-demand location ping (`pending`, expires in 5 min) |
| `GET` | `/api/v1/tracking/staff/:id/pings` | Recent ping lifecycle history (`pending` / `fulfilled` / `expired` / `failed`) |
| `GET` | `/api/v1/tracking/alerts?date=YYYY-MM-DD&activeOnly=true` | Operational alerts & exceptions |
| `POST` | `/api/v1/tracking/alerts/:eventId/acknowledge` | Supervisor acknowledgement (records `acknowledged_by` and `acknowledged_at`) |
| `GET` | `/api/v1/tracking/config` | Read tracking configuration (`canEdit` is `true` only for Super Admin) |
| `PUT` | `/api/v1/tracking/config` | Update global / BU / City tracking config in `app_settings` (**Super Admin only**) |

---

## 4. Customer / BU-Scoped Job Tracking

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/v1/tracking/customer/:customerId/jobs?date=YYYY-MM-DD` | Returns only that customer's jobs and assigned staff's latest status/distance. Enforces self-customer or BU/City admin scope. |

---

## 5. Standardized `displayStatus` Values

The backend NEVER labels a stale location as `live`.

| Value | Meaning |
|---|---|
| `live` | Valid fix ≤ 2 min old with acceptable accuracy |
| `stopped` | Valid fix ≤ 2 min old, currently dwelling in stoppage |
| `recent` | Valid fix 2–10 min old |
| `stale` | Fix > 10 min old |
| `poor_accuracy` | Fresh fix, accuracy > 50m |
| `permission_denied` | Client explicitly reported denied GPS permission |
| `offline` | Client reported offline status |
| `unavailable` | No valid GPS fix recorded |
