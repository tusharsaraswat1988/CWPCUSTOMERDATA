# CWP Production Data Synchronization Plan

**Document ID:** `CWP_PRODUCTION_DATA_SYNCHRONIZATION_PLAN`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:48 +05:30`  
**Snapshot Cutoff (UTC):** `2026-12-16T10:44:09.5677073Z`  
**Current Post-Cutoff Delta Observed (Read-Only):** **`0` rows** across all 10 checked production tables (as of `2026-12-16T11:45Z`).

---

## 1. Live Production Source Delta Inspection (`ep-gentle-flower-aoym4u09`, `BEGIN READ ONLY`)

| Table | Total Rows | Rows Modified After Cutoff | Max Timestamp After Cutoff | Sync Strategy |
|---|---:|---:|---|---|
| `public.customers` | 58 | **0** | `null` | UUID-keyed upsert (`ON CONFLICT (id)`) |
| `public.bookings` | 49 | **0** | `null` | UUID-keyed upsert + preserve `VNS-HQ` & `-₹300` status |
| `public.payments` | 0 | **0** | `null` | Append-only insert (`ON CONFLICT (id) DO NOTHING`) |
| `public.payment_allocations` | 0 | **0** | `null` | Append-only insert (`ON CONFLICT (id) DO NOTHING`) |
| `public.staff` | 4 | **0** | `null` | UUID-keyed upsert (`staff_code` conflict check) |
| `public.dcc_daily_jobs` | 782 | **0** | `null` | Upsert by `(booking_id, vehicle_id, job_date)` |
| `public.service_jobs` | 9 | **0** | `null` | UUID-keyed upsert |
| `public.subscriptions` | 19 | **0** | `null` | Read-only legacy upsert (`OBS-Q1-LEG`) |
| `public.audit_logs` | 132 | **0** | `null` | Append-only insert (`ON CONFLICT (id) DO NOTHING`) |
| `public.staff_attendance_logs` | 4 | **0** | `null` | Upsert by `(staff_id, attendance_date)` |

---

## 2. Safe Cutover Synchronization Procedure (When Authorized)

1. **Freeze Production Writes:** Put Railway production in brief maintenance mode (or pause cron/writes).
2. **Re-Run Read-Only Delta Check:** Query `updated_at > '2026-12-16T10:44:09.5677073Z'` on `ep-gentle-flower-aoym4u09` inside `BEGIN READ ONLY`.
3. **Clean Dev UAT Artifacts:** Provision a clean production-ready branch/snapshot from `ep-round-glitter-bias6ik4` (or purge UAT test rows `UAT-20261216-*` / `Browser UI Test Customer` before syncing, noting immutable `payments` test rows require a clean pre-UAT clone + `049`–`057` re-run!).
4. **Conflict Detection:** Verify zero duplicate `phone`, `staff_code`, `receipt_number`, or `booking_id` collisions; reconcile `SUM(total_amount)`, `SUM(paid_amount)`, and `SUM(due_amount)` before opening traffic.
