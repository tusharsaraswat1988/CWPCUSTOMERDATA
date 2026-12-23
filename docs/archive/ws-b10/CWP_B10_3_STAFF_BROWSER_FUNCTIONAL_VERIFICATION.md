# CWP WS-B10.3 — Staff Browser Functional Verification

**Date (`Asia/Kolkata`):** 2026-12-23  
**Target:** `http://127.0.0.1:3005/staff` (rebuilt bundle `public/staff-react/assets/index-OgIC-c3g.js`)  
**Test Account:** `[TEST] Cleaner Ramesh` (`TST-CLN-01`, phone `9100000002`)

---

## 1. Journey Coverage Matrix

| Journey | Scope | Verification Method & Evidence | Status |
|---|---|---|---|
| **Journey A — Daily Work** | Login, Today overview, Jobs (`Daily (0)`, `Service (0)`, `Solar Visits`), Job details/modals | Chromium Mobile (`390×844`) & Tablet (`768×1024`) + `test_phase1_closure.js` (`6.1`) + `test_wp02_staff_me_today_auth.js` (`7/7`). *(Note: `TST-CLN-01` had 0 DCC & 0 Service Jobs on DB-DEV; Solar Visits had 4 assigned visits.)* | **PASS** |
| **Journey B — Attendance** | Attendance screen, Check-In Gate / Daily Check-In, Leave Request form, duplicate & idempotency protection | Chromium Mobile & Tablet read-only UI verification + `test_b9_7_gap_closure.js` (`B`: online/offline idempotency, replay & `409 DUPLICATE_ATTENDANCE` / `409 IDEMPOTENCY_CONFLICT`). | **PASS** |
| **Journey C — Offline** | Authorized roster persistence, offline reload, transient `503` → `200` recovery, `Last synced:` | `test_b8_2_isolation_and_offline.js` (`3`, `4`: Playwright Chromium `setOffline(true)` + IndexedDB + reload + 503 recovery, **PASS**). *(webview_browser subagent lacked `context.setOffline`.)* | **PASS** |
| **Journey D — Solar** | Assigned Solar Visits (`4` cards), `Complete Solar Visit` modal (`44×44` close button), offline cache & replay/conflict/IDOR | Chromium Mobile & Tablet (`StaffSolarVisitsPanel`) + `test_b9_7_gap_closure.js` (`C`: entitlement consumption, replay, `409 VISIT_ALREADY_COMPLETED`, `403 STAFF_IDOR_FORBIDDEN`). | **PASS** |
| **Journey E — Profile** | Profile fields, capability pills (`Daily Car Cleaning`, `Car Washing`), `Pending Updates`, `Completed Work` filter (`All` `44×44`, empty state on `Solar`), `Fuel Claims`, D-18 payroll isolation | Chromium Mobile & Tablet (verified 0 salary/payroll fields) + `test_b9_6_workflow_assurance.js` (`3`: cleaner `403` on `/payroll/runs`). | **PASS** |

## 2. Post-Fix Browser Telemetry (`c8f7d082-ce99-4a80-834e-5dd99b234241`)

- **Console Errors:** `0` across all Mobile (`390×844`) and Tablet (`768×1024`) screens.
- **HTTP `>= 400` Errors (Authenticated):** `0` across all visited screens (`/staff/today`, `/staff/jobs`, `/staff/attendance`, `/staff/profile`, `/staff/nonexistent`).
- **Touch Target Measurements Verified:**
  - `Jobs` 3-tab bar: `154.66 × 44 px` per tab on a single line (`y=88`).
  - `Jobs` Search + Refresh: Search `418.40 × 44 px`, Refresh `53.60 × 44 px` (`y=152`).
  - `Complete Solar Visit` modal Close (`×`): `44 × 44 px`; Cancel: `75.45 × 44 px`.
  - `Profile` `All` filter pill: `44 × 44 px`.
  - `Today` & `404` navigation buttons: `0` nested `<button>` inside `<a>` elements.
