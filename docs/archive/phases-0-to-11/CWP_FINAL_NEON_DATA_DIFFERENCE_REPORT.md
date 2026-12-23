# CWP Final Neon Data Difference Report

**Document ID:** `CWP_FINAL_NEON_DATA_DIFFERENCE_REPORT`  
**Audit Date (`Asia/Kolkata`):** `2026-12-16 18:12 +05:30`  
**Database A (Original Production Neon):** `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Database B (New Neon — Intended & Current Railway Target):** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Audit Scope:** Full primary-key & column-level comparison across all `85` common `public` relations (`84` base tables + `v_payments_effective`), `meta.schema_migrations`, and all `44` Phase 2–7 tables (`049`–`057`).

---

## 1. Critical Environment Timeline Finding

1. **Clone Cutoff:** Database B was cloned from Database A at `2026-12-16T10:44:09.567Z`, then upgraded with migrations `049`–`057` (`10:57:46Z`–`10:58:46Z`).
2. **Railway Database Cutover Already Occurred:** At `2026-12-16T11:45:02.528Z`, Railway deployment `9109acbc-c28b-4b69-8487-dd91ae790871` (`CWP DETAILERS PROD` / `Cwpdetailers`, running `origin/main` commit `3067286`) switched `DATABASE_URL` from Database A to **Database B (`ep-round-glitter-bias6ik4`)**.
3. **Implication:** Database A has `5` telemetry rows written between `11:03:50Z` and `11:05:08Z` (before Railway switched), while **Database B already has live production writes after `11:45:02Z`** (including a field staff checkout with Cloudinary photo at `11:59:32Z`).

---

## 2. Classification Summary

| Classification | Tables & Record Counts | Financial Impact | Treatment |
|---|---|---|---|
| **`PRODUCTION_ONLY`** | `staff_locations` (`3`), `staff_stoppages` (`1`), `staff_tracking_events` (`1`) — all for real staff `d8a68612-f23c-4395-9b5a-ae9c421b1295` (`STF01`) between `11:03:50Z`–`11:05:08Z` | `₹0.00` | **Transfer to Database B (`ON CONFLICT DO NOTHING`)** |
| **`NEW_NEON_ONLY_LEGITIMATE`** | Live post-`11:45Z` Railway traffic on B: `staff_attendance_logs` (`id=4` checkout at `11:59:32Z` + Cloudinary photo), `staff_locations` (`8bec24ea`), `staff_tracking_events` (`9b9f3fe2`), `staff_tracking_current` (`d8a68612` newer `11:59:09Z` state), `dcc_daily_jobs` (`8` `updated_at` updates at `12:01:43Z`), `auth_sessions` (`a902969b` staff session, `de0b954d` prod admin session), `admin_trusted_devices` (`878eddcf`), `admin_push_subscriptions` (`2`), `admin_users` (`last_login_at`) | `₹0.00` | **PRESERVE** (Do NOT overwrite `staff_tracking_current` with A's older `11:05Z` row) |
| **`APPROVED_OWNER_CORRECTION`** | Case A (`bookings` `0f1fa1c3`, `₹1,900` waiver `ccea3305`, `audit_logs` `#168`); Case B (`bookings` `1b38c473`, `payments` `c92e4653` `VNS/RCPT/26-27/0001` `₹1,600`, `payment_allocations` `98335b3e`, `payment_verification_events` x2, `financial_ledger_entries` `1f48e678`, `document_sequences` `35620a81`, `audit_logs` `#169`) | `₹1,600.00` paid, `₹1,900.00` waiver, `₹0.00` variance | **PRESERVE** |
| **`CONFIGURATION_DIFFERENCE`** | `meta.schema_migrations` (`48` in A vs `57` in B for `049`–`057`), `44` new Phase 2–7 tables (`0` in A vs `44` in B). Note: `bookings.business_unit_id` is still `NULL` on all `49` rows in B (`VNS-HQ` backfill pending). | `₹0.00` | **PRESERVE `049`–`057`; execute pending `VNS-HQ` backfill** |
| **`NEW_NEON_ONLY_UAT`** | `customers` (`20`), `vehicles` (`19`), `service_locations` (`20`), `service_jobs` (`19`), `staff` (`12` `TWF*`), `staff_auth` (`12`), `receiving_accounts` (`7` `WF07 Test Account`), `payments` (`6` = `₹3,300`), `invoices` (`8` = `₹4,300`, `₹1,000` due), `financial_ledger_entries` (`6` `pay-verify-*` = `₹3,300`), `contracts` (`24`), `contract_events` (`24`), `contract_amendments` (`12`), `solar_inspection_records` (`12`), `payroll_runs` (`2` `WF08-*`), `payroll_audit_events` (`2`), `staff_compensation_configs` (`2`), `service_versions` (`17`), `slot_reservations` (`2`), `operating_hours` (`17`), `job_execution_logs` (`32`), `audit_logs` (`33`: `#134`–`#166`), plus `127.0.0.1` test `auth_sessions` / `admin_trusted_devices` / `admin_security_events` | `₹3,300.00` UAT payments; `₹4,300.00` UAT invoices (`₹1,000.00` due) | **DEPENDENCY-SAFE CLEANUP (Awaiting Owner Approval)** |
| **`UNKNOWN_REQUIRES_REVIEW`** | `0` rows | `₹0.00` | None |

---

## 3. Exact `PRODUCTION_ONLY` Records (Database A -> Database B)

All `5` rows belong to field technician `d8a68612-f23c-4395-9b5a-ae9c421b1295` (`Gaurav Kr Gupta`, `STF01`) during `2026-12-16T11:03:50Z`–`11:05:08Z`:

1. `public.staff_locations`:
   - `ff9e0ad1-92d9-4d84-a3b3-071e356a7b56` (`heartbeat`, `2026-12-16T11:03:50.037Z`)
   - `aa233c21-5f31-4706-a930-18dd7bb77027` (`heartbeat`, `2026-12-16T11:04:48.098Z`)
   - `ba2caee5-6805-4692-83ab-7a9474a1c695` (`heartbeat`, `2026-12-16T11:05:08.578Z`)
2. `public.staff_stoppages`:
   - `d481585f-8fa2-40cd-a925-14b3bc442ff3` (`arrived_at: 2026-12-16T11:04:48.098Z`, `stoppage_date: 2026-12-16 IST`)
3. `public.staff_tracking_events`:
   - `fc0d9ba4-1276-416f-ad9c-0a5cac99955d` (`gap_recovery`, `2026-12-16T11:03:50.037Z`, `348.00` min)

**Conflict Rule (`staff_tracking_current`):** Database B's row for `d8a68612` (`last_seen_at = 2026-12-16T11:59:09.136Z`, `today_distance_meters = 20672.23`, `moving`) is strictly newer than Database A (`11:05:08.578Z`, `20667.72`, `stopped`). Database B's state is preserved.

---

## 4. Core Business Tables Parity Check

- `customers`: `58` identical historical rows (`20` UAT-only rows on B).
- `vehicles`: `59` identical historical rows (`19` UAT-only rows on B).
- `bookings`: `49` identical PKs; only `0f1fa1c3` (Case A waiver) and `1b38c473` (Case B cash) differ due to `APPROVED_OWNER_CORRECTION`.
- `staff`: `4` identical real staff rows (`12` `WF04` UAT rows on B); `staff_auth`: all `4` real staff have `scrypt:` hashes; `1b8793e3` `last_login_at` updated in B (`11:09:28Z`).
- `service_locations`: `68` identical historical rows (`20` UAT rows on B).
- `service_jobs`: `9` identical historical rows (`19` UAT rows on B).
- `service_versions`: `2` identical historical rows (`17` UAT rows on B).
- `receiving_accounts`: `3` identical seeded accounts (`Cash Drawer (Office)`, `Company Bank Current A/c`, `Business UPI`) + `7` `WF07 Test Account` rows on B.
- `audit_logs`: `132` identical historical rows (`#1`–`#133`) + `#168`/`#169` (`APPROVED_OWNER_CORRECTION`) + `#134`–`#166` (`33` `WF01`–`WF08` / `UAT-20261216-9619` UAT rows on B).
