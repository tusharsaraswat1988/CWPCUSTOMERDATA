# CWP WS-B9.7 — Solar AMC Offline Visit Reliability (Workstream C)

**Timestamp (`Asia/Kolkata`):** 2026-12-22 18:02 IST  
**Classification:** **`PASS`**

---

## 1. Audit Determination
Solar AMC visit completion (`POST /api/v1/workforce/me/solar-visits/:id/complete`) and outcome reporting (`/outcome`) **can safely use** the existing Staff PWA offline queue (`cwp_staff_react_offline_v1`) because:
1. `PhotoCaptureField` produces compressed base64 JPEG strings (`50–150 KB`) that serialize durably in IndexedDB (unlike `blob:` `previewUrl`s, which were removed from the offline payload).
2. `workforceRouter.js` enforces strict ownership (`assertStaffOwnsVisit`: `assigned_staff_id === staffId` -> `403 STAFF_IDOR_FORBIDDEN`).
3. `solarContractLifecycleService.completeVisit` executes inside a serializable `FOR UPDATE` transaction and consumes entitlement credits via `entitlement_ledger.idempotency_key`.

## 2. Implementation Summary
- **Backend Hardening ([solarContractLifecycleService.js](file:///d:/cwp%20customer%20data%20app/services/solarContractLifecycleService.js), [workforceRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/workforceRouter.js)):**
  - `workforceRouter.js` now forwards `body.clientMutationId` alongside `body.idempotencyKey` and `Idempotency-Key` to `completeVisit`.
  - `completeVisit` now checks `occ.work_status === 'completed'` unconditionally (even if `entitlement_ledger_id` is null) and compares `completion_proof.clientMutationId`: same `clientMutationId` returns `{ visit: occ, idempotentReplay: true }`; conflicting `clientMutationId` throws `409 VISIT_ALREADY_COMPLETED`.
- **Offline Cache & Sync Queue ([offlineStore.js](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/offlineStore.js), [syncEngine.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/syncEngine.jsx), [StaffSolarVisitsPanel.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/StaffSolarVisitsPanel.jsx)):**
  - Added `saveAuthorizedSolarVisits` / `loadAuthorizedSolarVisits` (cleared on logout while preserving `syncQueue`).
  - Registered `solar_visit_complete` and `solar_visit_outcome` in `syncEngine.jsx` `routeMap` and added `['staffSolarVisits']` query invalidation on sync completion.
  - Updated `StaffSolarVisitsPanel.jsx` to use `executeOrQueue`, fall back to cached visits when offline, prevent duplicate submissions while queued, and display clear per-visit status (`Saved locally`, `Waiting for Sync`, `Syncing...`, `Sync Failed` with Retry/Discard).

## 3. Regression Verification (`tests/test_b9_7_gap_closure.js`)
- Verified `completeVisit` consumes 1 entitlement credit on first completion, returns `idempotentReplay: true` with 0 extra consumption on replay, and throws `409 VISIT_ALREADY_COMPLETED` on conflicting mutation ID.
- Verified `403 STAFF_IDOR_FORBIDDEN` for unassigned staff.
- Verified `offlineStore` caches visits, clears visit cache on logout, and preserves `syncQueue` items across logout.
