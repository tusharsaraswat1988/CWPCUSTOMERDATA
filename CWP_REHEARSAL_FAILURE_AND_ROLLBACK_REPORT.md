# CWP Rehearsal Failure & Rollback Report (Phase I)

**Document ID:** `CWP_REHEARSAL_FAILURE_AND_ROLLBACK_REPORT`  
**Executed At (UTC):** `2026-12-16T12:29:00Z`  
**Target:** `ep-delicate-lab-bilnie07.c-5.ap-southeast-1.aws.neon.tech` / `cwp_rehearsal_staging`  
**Status:** **`PASS`** (All failure modes failed closed; post-recovery integrity verified)

---

## 1. Failure & Rollback Matrix

| Scenario | Failure Injected | Expected Behaviour | Actual Behaviour | Recovery Action | Post-Recovery Integrity |
|---|---|---|---|---|---|
| **1. Migration Failure** | Simulated `058_simulated_failure.sql` (`CREATE TABLE` + `SELECT` from nonexistent table) | Transaction rolls back; `058` not recorded | Failed with `relation "public.nonexistent_table_xyz" does not exist`; rolled back | Removed temp `058` file | `should_rollback_tbl = NULL`; `meta.schema_migrations` at `57` (`057`) |
| **2. DB Connection Failure** | Unreachable `DATABASE_URL` (`127.0.0.1:59999`) | Clean `healthy: false` error, non-zero exit | `{"healthy":false,"error":"connect ECONNREFUSED 127.0.0.1:59999"}`, exit `1` | None required | No secrets leaked; target untouched |
| **3. Invalid Config Guard** | `NODE_ENV=development` targeting `neondb` | `startupSafety` blocks migration | `allowed: false`, `mode: "BLOCKED_PRODUCTION_TARGET"` | Use authorized runtime or non-prod DB name | Zero DDL/DML executed |
| **4. Transaction Rollback** | `BEGIN; UPDATE public.bookings SET due_amount = 99999; ROLLBACK;` | Zero rows modified | Rolled back cleanly | None required | `SUM(due_amount)` = `₹66,200.00` |
| **5. Duplicate Replay** | Re-running `replay_approved_data.js` (`run2`) | Idempotent no-op | `vnsHqBackfillCount: 0`, `caseA.skipped: true`, `caseB.skipped: true` | None required | `1` payment, `2` ledger entries |
| **6. Failed Financial Allocation** | `INSERT INTO payment_allocations` with mismatched `booking_id` & `-50.00` | Trigger/constraint rejects & rolls back | Rejected: `Customer mismatch between payment and booking` | `ROLLBACK` | `payment_allocations` count unchanged (`1`) |
| **7. App / Cutover Rollback** | Runbook procedure (`ep-gentle-flower-aoym4u09` retained 48h) | Production traffic can revert to untouched source | Verified source `ep-gentle-flower-aoym4u09` remains untouched (`48` migrations, `49` bookings) | Revert Railway `DATABASE_URL` & deploy | Source intact |
