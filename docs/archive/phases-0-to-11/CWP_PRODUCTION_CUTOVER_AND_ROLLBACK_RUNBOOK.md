# CWP Production Cutover and Rollback Runbook

**Document ID:** `CWP_PRODUCTION_CUTOVER_AND_ROLLBACK_RUNBOOK`  
**Date (`Asia/Kolkata`):** `2026-12-16 18:02 +05:30`  
**Execution Status:** **PREPARED / BLOCKED** (Do NOT execute without explicit owner authorization)  
**Verified Runtime Config:** `Procfile` (`web: node server.js`), `Dockerfile` (`CMD ["sh", "-c", "node migrations/migrate.js && node server.js"]`), `package.json` (`start: node server.js`, `migrate: node migrations/migrate.js`)  

---

## 1. Pre-Cutover Gates (All Mandatory Before Step 1)

1. **Owner Policy Decisions:** Pending blocking decisions resolved (`D-12` GST matrix or explicit deferral, `D-13` superadmin-only refund confirmation, `D-10` fuel deferral confirmation, `D-01`/`D-02`/`D-11`/`D-19`/`D-20` as applicable).
2. **Physical Device UAT:** `CWP_STAFF_PHYSICAL_DEVICE_UAT_REPORT.md` completed on real Android Chrome & iOS Safari, OR owner explicitly accepts as a known pre-cutover limitation.
3. **UAT Data Hygiene:** Clean UAT-free target database strategy approved (`CWP_UAT_CLEANUP_DRY_RUN_REPORT.md`).
4. **Full Synchronization Plan Ready:** `CWP_PRODUCTION_DATABASE_SYNCHRONIZATION_PLAN.md` verified.
5. **Financial Reconciliation Baseline:** `₹67,800` total, `₹1,600` paid, `₹66,200` due, `₹0` variance, Case A (`0f1fa1c3`) + Case B (`1b38c473`) ready.
6. **Security & Credential Rotation:** `CWP_CREDENTIAL_ROTATION_AND_SECURITY_PLAN.md` approved.
7. **Production Backup/Snapshot:** Neon snapshot capability confirmed on `ep-gentle-flower-aoym4u09`.
8. **Railway Environment Changes Reviewed:** `DATABASE_URL`, `ADMIN_PASSWORD`, `ALLOWED_ORIGINS=https://cwpdata.up.railway.app`, `NODE_ENV=production`.
9. **Health Checks Prepared:** `GET /health`, `GET /api/v1/finance/reconcile`, `GET /api/v1/command-centre/overview`.
10. **Rollback Target Confirmed:** Original `ep-gentle-flower-aoym4u09` + previous Railway deployment retained active during 24–48h window.

---

## 2. Step-by-Step Cutover Sequence

| Step | Action | Responsible | Preconditions | Command / Action | Expected Result | Failure Condition | Rollback Action |
|---|---|---|---|---|---|---|---|
| **1** | **Owner Authorization** | Owner | All pre-cutover gates reviewed | Written owner go-ahead for cutover window | Cutover window opened | Any gate unapproved | Abort; keep production unchanged |
| **2** | **Production Write Freeze** | Release Operator | Maintenance notice issued | Enable maintenance mode / pause writes on Railway (`ep-gentle-flower-aoym4u09`) | Zero new writes to source DB | Active writes still arriving | Re-enable normal service; reschedule |
| **3** | **Final Source Snapshot** | Release Operator | Write freeze active | Create Neon snapshot/branch of `ep-gentle-flower-aoym4u09` (`CWP DATA PRODUCTION`) | Snapshot ID recorded | Snapshot fails | Abort cutover; lift write freeze |
| **4** | **Destination Sync & Migrations** | Release Operator | Clean UAT-free Neon target provisioned from snapshot | Run `node migrations/migrate.js` (`049`–`057`), `backfill_49_bookings_vns_hq.sql`, `admin_role_assignments` seed, and atomic Case A (`₹1,900` waiver) + Case B (`₹1,600` cash) transaction | `meta.schema_migrations` = `57`; `8` triggers intact; `49` bookings = `VNS-HQ` | Migration or checksum error | Discard target branch; keep `ep-gentle-flower-aoym4u09` |
| **5** | **DB Integrity & Financial Check** | Release Operator | Step 4 complete | Run deterministic reconciliation query (`bookings = 49`, `total = 67800`, `paid = 1600`, `due = 66200`, `variance = 0`, `payments = 1`, `invoices = 0`, `ledger = 2`) | All invariants exact match | Any variance or UAT row present | Abort cutover; do not point Railway to target |
| **6** | **Credential Rotation** | Owner / Operator | Step 5 PASS | Rotate `neondb_owner` password on clean target Neon DB & generate new `ADMIN_PASSWORD` | New credentials stored in password manager | Rotation error | Revert to previous target password or abort |
| **7** | **Railway Env Update** | Release Operator | Step 6 complete | Update Railway Variables: `DATABASE_URL` (rotated target pooler), `ADMIN_PASSWORD`, `ALLOWED_ORIGINS=https://cwpdata.up.railway.app`, `NODE_ENV=production` | Variables staged in Railway | Missing/wildcard `ALLOWED_ORIGINS` | Revert Railway Variables |
| **8** | **Controlled Deployment** | Release Operator | Git branch merged & built | Deploy release candidate to Railway (`Procfile`: `web: node server.js`; `Dockerfile`: runs `migrate.js && server.js`) | Build & container startup succeed | Boot failure / `503` | Rollback Railway deployment + revert `DATABASE_URL` |
| **9** | **Health Checks** | Release Operator | Step 8 live | `GET https://cwpdata.up.railway.app/health` | `200 OK`, `databaseHealthy: true`, `provider: "neon_postgresql"` | Non-200 or `databaseHealthy: false` | Execute Section 3 Rollback |
| **10** | **Login Verification** | Release Operator | Step 9 PASS | Admin login (`/admin/react`) + Staff PIN login (`/staff/react`) | `200`, cookies `cwp_adm_sess`/`cwp_stf_sess`/`cwp_csrf` issued | `401`/`500` on valid credentials | Execute Section 3 Rollback |
| **11** | **Workflow Smoke Tests** | Release Operator | Step 10 PASS | Verify Command Centre (`12/12 Live PG`), Customers list, Bookings calendar, Finance (`VNS/RCPT/26-27/0001`), Staff Today tab (read-only smoke) | All pages `200`, `0` console/500 errors | Broken route or missing data | Execute Section 3 Rollback |
| **12** | **Post-Deploy Financial Reconcile** | Release Operator | Step 11 PASS | `GET /api/v1/finance/reconcile` | `bookingBalanceVariance: 0`, `paid_amount: "1600.00"`, `due_amount: "66200.00"` | Non-zero variance | Execute Section 3 Rollback |
| **13** | **Owner Acceptance & Unfreeze** | Owner | Steps 9–12 PASS | Owner confirms production live; lift maintenance notice | Production live; monitor 24–48h before rotating old `ep-gentle-flower-aoym4u09` password | Owner rejects | Execute Section 3 Rollback |

---

## 3. Rollback Plan (Zero-Data-Loss Protocol)

1. **Trigger Conditions:** Health check failure, `500`/`503 PERSISTENCE_UNAVAILABLE`, auth outage, or financial variance != `₹0`.
2. **Application & Credential Rollback:**
   - Revert Railway `DATABASE_URL` to the original `ep-gentle-flower-aoym4u09` connection string (kept active during the 24–48h window) and `ADMIN_PASSWORD` if changed.
   - Roll back Railway deployment to the previous stable release.
3. **Database Rollback & Post-Cutover Transaction Preservation (CRITICAL):**
   - **Never silently discard legitimate transactions created after cutover.**
   - Before switching traffic back to `ep-gentle-flower-aoym4u09`:
     1. Place Railway in brief maintenance mode.
     2. Query the new Neon target (`created_at > <cutover_timestamp>` / `recorded_at > <cutover_timestamp>`) for any post-cutover bookings, payments, customers, attendance logs, or audit entries.
     3. Export and reconcile any post-cutover payments/bookings with the owner; replay compatible historical-schema records (customers, bookings, attendance) or hold Phase 2–7-only records (invoices, contracts) in a documented reconciliation queue for re-cutover.
4. **DNS / Routing:** `cwpdata.up.railway.app` (and custom domain if configured) remains on the same Railway service; no DNS TTL wait is required for rollback.
5. **Recovery Verification & Owner Communication:** Verify `/health`, Admin/Staff login, and `bookings` totals on `ep-gentle-flower-aoym4u09`, and notify the owner with exact rollback reason and any post-cutover transactions preserved.
