# CWP Staff App 2.0 — Security & Privacy Specification

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA`

---

## 1. Non-Negotiable Security Invariants

1. **D-17 RBAC & Org Containment:** Enforced strictly server-side via `services/orgScopeService.js`. Staff cannot read/modify another staff member's attendance, pings, evidence, or assignments.
2. **D-18 Staff Payroll Isolation:** `staff-react/` and `/api/v1/workforce/me/*` never expose salary, compensation, or payroll records.
3. **Credential & PIN Hygiene:** Staff PINs are hashed with `scrypt:` (`display_pin = NULL`). Zero tokens, PINs, or raw KYC numbers stored in `localStorage`, `IndexedDB`, or logs.
4. **CSRF & Session Security:** Web cookie mutations require `X-CSRF-Token`. Offline auth restoration is bounded to 24 hours from **last successful server authorization** (`cwp_react_staff_auth_at`), never roster cache refresh.
5. **Live-Camera-Only Evidence:** Zero gallery pickers or `<input type="file">` in service evidence workflows. Server validates dimensions, strips EXIF/APP segments, computes `sharp` pixel dHash, and rejects exact duplicates (HTTP 409).

---

## 2. Location Privacy & Anti-Surveillance Policy

- **Duty-Bounded Tracking Only:** Automatic heartbeats, pending ping retrieval, ping creation, and ping responses are strictly restricted to active duty sessions (checked in today IST and not checked out).
- **Immediate Termination:** Tracking stops immediately on checkout, offline checkout, logout, session revocation, or IST midnight rollover. A `dutyGenerationRef` token aborts any in-flight GPS requests that resolve after duty ends.
- **No Hidden / Off-Duty Tracking:** Admin `POST /api/v1/tracking/staff/:id/ping` returns HTTP `409 STAFF_OFF_DUTY` when the staff member is not checked in.
- **Honest Telemetry:** Missing GPS or permission denials remain explicit (`unavailable` / `permission_denied`). Never fabricate coordinates or misclassify missing telemetry as absence.

---

## 3. Android Container Hardening (Phases 3–8)

- **Origin Lock:** `allowNavigation: []`, `cleartext: false`, `allowMixedContent: false`, locally bundled assets only (`public/staff-react`).
- **Scoped Native Bridges:** Only explicit Capacitor plugins (`CwpDutyTracking`, `CwpCameraEvidence`, `CwpDeviceSecurity`, `CwpSecureStore`) will be exposed — never unrestricted `addJavascriptInterface` bridges.
- **Foreground Notification:** Native duty GPS (Phase 5) must run as a visible Android `FOREGROUND_SERVICE_LOCATION` with a persistent notification explaining why location is active.
- **Hardware Key Protection (Phase 4):** Device authentication keys stored in Android Keystore (`StrongBox` where supported).
