# CWP Final Go-Live and Rollback Report

**Document ID:** `CWP_FINAL_GO_LIVE_AND_ROLLBACK_REPORT`  
**Reported At (`Asia/Kolkata`):** `2026-12-16 18:36 +05:30`  
**Live URL:** `https://cwpdetailers.in` (`CWP DETAILERS PROD` / `Cwpdetailers` / Deployment `ca290b64-a4cf-4315-8b13-018a922d11d5` / `main` @ `2cab795`)  
**Live Database:** New Neon (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`)  
**Final Go-Live Status:** **`CUTOVER_COMPLETED_WITH_KNOWN_LIMITATIONS`**

---

## 1. Initial Live Monitoring Report (Post-Cutover Telemetry)

Verified via Railway `get-status`, `http-error-rate`, and `railql-query` across `ca290b64-a4cf-4315-8b13-018a922d11d5`:

| Signal | Observation Window | Result | Assessment |
|---|---|---|---|
| **HTTP 5xx Rate (Current Live Build)** | `13:02:50Z`–`13:04:27Z` | **`0` 5xx responses** across all requests on `ca290b64` (including SSE `/api/admin-realtime-stream`) | **HEALTHY** (`4` 5xx seen in trailing 1h metrics occurred at `12:50:00Z` during the discarded `aa467bbd` boot failure prior to `4040927`) |
| **Database Connectivity & Health** | Live `/health` & startup | `databaseHealthy: true`, `provider: neon_postgresql`, `cloudinary: true` | **HEALTHY** |
| **Authentication / Authorization** | Live smoke + real Chrome SSE | Admin (`200`), Staff (`200`), Unauthenticated (`401`), D-17 RBAC (`403`), Single-Device Lock (`409`) | **HEALTHY** |
| **Bookings & Financial Invariants** | Post-smoke `READ ONLY` query | `49` bookings (`null_bu=0`), `₹67,800.00` total, `₹1,600.00` paid, `₹66,200.00` due, `₹0.00` variance, `0` orphan smoke rows | **HEALTHY** |
| **Background DCC Scheduler** | Startup (`13:03:12Z`) | `DCC startup catch-up complete (expired=0, reconciledStops=0, purgedJobs=0, generated=8)` | **HEALTHY** |
| **Non-Blocking Runtime Warning Observed** | `13:03:45Z` (`cancelSpecialJob`) | Logged non-fatal warning: `Audit log write error: null value in column "entity_type" of relation "audit_logs"` from `server.js:10744` (`tableName`/`recordId` arg mismatch caught in `try/catch`). Booking cancellation succeeded (`200`). | **TRACKED POST-CUTOVER FIX** |

---

## 2. Verified Rollback Procedure (Ready if Needed)

Because Railway has two healthy prior deployments with `can roll back` enabled and **Original Production Neon (`ep-gentle-flower-aoym4u09`)** remains completely untouched:

1. **Application Code Rollback Only (Keep New Neon):**
   - Trigger Railway rollback to `21c533aa-8870-40d0-8112-3f6b1b2b1115` (`4040927`) or `9109acbc-c28b-4b69-8487-dd91ae790871` (`3067286`). Note: schema change `058` (`audit_logs.action` `VARCHAR(20)` -> `VARCHAR(100)`) is backward-compatible with earlier builds and requires **no** down-migration.
2. **Full Cutback to Original Production Neon (`ep-gentle-flower-aoym4u09`) — Last Resort:**
   - **Never discard post-cutover writes:** Before changing `DATABASE_URL`, put the app in maintenance mode and dump any rows written to New Neon after `2026-12-16T11:45:02Z` (`staff_attendance_logs`, `staff_locations`, `staff_tracking_events`, `staff_tracking_current`, `dcc_daily_jobs`, Case A `0f1fa1c3`, Case B `1b38c473` + payment `c92e4653`, and any live customer/booking/payment rows).
   - Restore `DATABASE_URL` and `DATABASE_URL_UNPOOLED` to Original Production Neon, roll back Railway service to `9109acbc-c28b-4b69-8487-dd91ae790871`, verify `/health` and finance totals, and replay the captured post-`11:45Z` writes into Original Neon cleanly.

---

## 3. Known Non-Blocking Launch Limitations (Why Status Is `CUTOVER_COMPLETED_WITH_KNOWN_LIMITATIONS`)

1. **`D-12` GST Taxable Invoice Generation Is Fail-Closed:** `POST /api/v1/finance/invoices` for `tax_invoice` rejects requests with `409 TAX_POLICY_INCOMPLETE` until the owner enters CA-verified GST %, HSN/SAC codes (`998533`), and seller GSTIN/state codes via `/admin/react/finance` (`POST /api/v1/finance/gst-policy`). Manual cash/UPI receipt recording (`VNS/RCPT/...`) works normally.
2. **Physical Android / iOS Device UAT Not Executed on Workstation (`adb`/Device Unavailable):** Verified via Chromium `390x844` mobile emulation + `STF01`'s live `11:59:32Z` Android Chrome checkout photo upload; full physical iOS Safari & Android Airplane-Mode PWA testing remains queued for field device verification.
3. **Explicitly Deferred Post-Launch Scope:** `CUST-P10` authenticated Customer Portal `/portal`, `D-10` automated fuel allowance, `D-14` WhatsApp/SMS automation, and fixing the non-blocking `cancelSpecialJob` audit parameter naming (`server.js:10744`) + post-stabilization Railway/Neon credential rotation (`SEC-P1C-01`).
