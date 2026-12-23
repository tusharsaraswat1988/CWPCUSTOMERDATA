# CWP Phase 11.3 Monitoring & Operations Readiness

**Document ID:** `CWP_PHASE_11_3_MONITORING_AND_OPERATIONS_READINESS`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## 1. Existing Capabilities

- **Health Check (`server.js:2226`):** `GET /health`, `/healthz`, `/ping` returns DB connectivity, admin config status, and Cloudinary status.
- **Request Correlation (`lib/requestContext.js`):** `AsyncLocalStorage` propagates `X-Request-Id` (validated 8–64 chars or generated UUID) and actor/BU/city context.
- **Structured Logging & Redaction (`lib/logger.js`):** Structured JSON logs with automatic PII/credential/KYC redaction.
- **Staff Offline/Sync Visibility (`staff-react/src/modules/ProfilePage.jsx`):** Local IndexedDB queue inspector shows `Waiting for sync` and `Sync failed` with `lastError` and Retry/Discard controls.
- **Admin Operational & Audit Visibility (`DashboardPage.jsx`, `SecuritySettingsPage.jsx`, `FinancePage.jsx`):** Command Centre alerts (`GET /api/v1/command-centre/alerts`), security events, and `getAuditLogs`.

## 2. Missing Monitoring Capabilities (Gaps)

1. **External Error Tracking / APM:** No centralized uncaught-exception alerting (logs go to stdout/Railway logs only).
2. **Client-Side Sync Failure Telemetry:** Staff PWA `sync_failed` errors stay on the device's `ProfilePage` unless retried; no automated server-side beacon alerts managers to stuck offline queues.
3. **Cron Execution Dashboard (`job_execution_logs`):** `050` `job_execution_logs` table is unexecuted while Neon is ON HOLD.
