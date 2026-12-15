# CWP Phase 9 — React Staff PWA Migration Plan

## Stage Overview
| Stage | Scope | Status |
|---|---|---|
| **Stage 1** | Screen/API/Offline inventory, Vite Staff build (`vite.staff.config.js`), scoped SW & manifest | **Complete** |
| **Stage 2** | HttpOnly cookie + CSRF auth (`StaffLoginGate`, `staffAuthContext`) & zero client token persistence | **Complete** |
| **Stage 3** | Mobile-first `StaffShell`, `TodayPage`, `JobsPage` (DCC & Special Jobs, Proof Capture, Exceptions) | **Complete** |
| **Stage 4** | Durable IndexedDB store (`offlineStore.js`) & batch `syncCompletions` engine (`syncEngine.jsx`) | **Complete** |
| **Stage 5** | `AttendancePage` (offline-capable check-in/out) & `ProfilePage` (history, queue inspector, zero salary exposure) | **Complete** |
| **Stage 6** | Live GPS ping SSE telemetry & dedicated leave-request UI (when backend leave endpoint is surfaced for staff) | **Pending / Remains in Vanilla `/staff`** |
