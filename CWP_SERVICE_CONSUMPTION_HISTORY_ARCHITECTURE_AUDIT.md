# CWP Service Consumption History & Entitlement Ledger Detail — Architecture Audit

**Date:** 2026-12-19  
**Phase:** Operations Architecture — Workstream 04  
**Target Environment:** Local development + isolated Neon DB-DEV (`dev-release-verify`, Branch ID `br-noisy-morning-bifzqug4`, PostgreSQL 18.7)  
**Database Host Verified:** `ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech` (`cwp_customer_db`)

---

## 1. Executive Summary & Forensic Schema Findings

A forensic audit of DB-DEV (`cwp_customer_db`) and the repository codebase established the following authoritative data model:

1. **Authoritative Current Entitlement Table — `public.booking_consumables` (Migration 039):**
   - Stores per-booking, per-service entitlement balances (`total_qty`, `reserved_qty`, `consumed_qty`), cadence (`cadence_mode`, `frequency`, `interval_days`), validity (`valid_from`, `valid_until`), and operational state (`status`, `last_completed_at`, `next_due_date`, `preferred_staff_id`).
   - Currently holds **258 rows** in DB-DEV across `dcc` (`dcc_recurring`), `car_wash` (`credit_pack`), `detailing` (`credit_pack`), and `solar` (`cadence_scheduled` / `credit_pack`).
   - Available quantity formula: `GREATEST(0, total_qty - reserved_qty - consumed_qty)`.
2. **Dormant Phase 3 SEE Tables (`entitlement_ledger`, `entitlement_accounts`, `purchase_snapshots`):**
   - Migration `052_phase3_catalogue_pricing_entitlements.sql` has **not** been executed in DB-DEV. `to_regclass('public.entitlement_ledger')`, `to_regclass('public.entitlement_accounts')`, and `to_regclass('public.purchase_snapshots')` are all `NULL`.
   - `db/repositories/entitlementsRepo.js` and `catalogueEntitlementsPgRepo.js` guard against this via `to_regclass(...) IS NOT NULL`.
3. **Active Event Ledger — `public.entitlement_visit_events` (Migration 063):**
   - Append-only event table created in Workstream 03, linked to `booking_id`, `consumable_id`, `service_job_id`, and `slot_reservation_id`.
   - Event types: `reserved`, `started`, `completed`, `consumed`, `cancelled`, `rescheduled`, `released`.
   - Currently holds **0 rows** in DB-DEV because all 108 existing `service_jobs` predate Workstream 03 (`consumable_id IS NULL`).
4. **Operational Non-DCC Service Visits — `public.service_jobs`:**
   - Currently holds **108 rows** in DB-DEV (`scheduled`: 34, `assigned`: 26, `cancelled`: 19, `verified`: 17, `in_progress`: 9, `enrolled`: 2, `completed`: 1).
   - All 108 legacy rows have `consumable_id IS NULL` and link to `booking_consumables` via `(booking_id, service_id)` (or `(booking_id, service_category)` if `service_id` is null).
   - Contains rich operational fields: `scheduled_date`, `scheduled_time`, `duration_minutes`, `assigned_staff_id`, `started_at`, `completed_at`, `verified_at`, `verified_by`, `notes`, `before_photos`, `after_photos`, `checklist_results`, `start_gps_verified`, `complete_gps_verified`.
5. **Recurring DCC Operational Jobs — `public.dcc_daily_jobs`:**
   - Currently holds **625 rows** in DB-DEV (`auto_generated`: 585, `completed`: 32, `car_not_available`: 6, `missed`: 2).
   - Uses a recurring operational model (`cadence_mode = 'dcc_recurring'`, `total_qty = 0` in `booking_consumables`) and must **not** be treated as one-time consumable deductions.
   - Contains `job_date`, `assigned_staff_id`, `actual_staff_id`, `route_id`, `status`, `photo_url`, `gps_verified`, `completed_at`, `notes`, `admin_notes`.
6. **Slot Reservations — `public.slot_reservations`:**
   - Linked via `service_jobs.slot_reservation_id` and `entitlement_visit_events.slot_reservation_id` (`slot_date`, `slot_time`, `duration_minutes`, `status`, `confirmed_at`, `expires_at`).
7. **Audit Logs — `public.audit_logs`:**
   - Currently holds **1,378 rows**, including `entity_type = 'service_job'` (`JOB_ENROLLED`, `JOB_STARTED`, `JOB_COMPLETED`, `JOB_VERIFIED`, `BOOKING_CREATED`, `BOOKING_RESCHEDULED`, etc.) and `entity_type = 'booking'`.

---

## 2. Active UI Ownership Protocol Verification

1. **Active application entry point:** `server.js`
2. **Active page/route:** `/admin` and `/admin/*` -> `public/admin-react/index.html` (Bookings & Calendar module)
3. **Active UI generation:** React Admin (`admin-react/`, built via `npm run build:admin` into `public/admin-react/`). Legacy `/admin-v2` and `/admin/v2` redirect to `/admin`.
4. **Target DOM element/location:** `admin-react/src/modules/BookingsPage.jsx` → Booking Detail Modal → `Package Consumables Ledger` section (lines 1796–1830).
5. **Owning JavaScript modules:** `admin-react/src/modules/BookingsPage.jsx` and new `admin-react/src/components/EntitlementHistoryModal.jsx`.
6. **Owning CSS:** Tailwind CSS compiled via Vite (`admin-react/src/index.css`).
7. **API endpoints involved:**
   - `GET /api/v1/bookings/:bookingId/consumables/:consumableId/history`
   - `GET /api/v1/bookings/:bookingId/consumables/:consumableId/history/:eventId`
8. **Evidence:** `server.js` line 11676 serves `public/admin-react/index.html` for `/admin` and `/admin/*`; `BookingsPage.jsx` line 1798 renders `Package Consumables Ledger`.

---

## 3. Data Reconciliation & De-Duplication Rules

1. **Hybrid Package Isolation:**
   - Each `booking_consumables` row is uniquely keyed by `(booking_id, service_id)`.
   - History queries filter strictly by `consumable_id` (and for legacy `service_jobs` where `consumable_id IS NULL`, by `booking_id` AND `service_id = bc.service_id`, or `service_id IS NULL AND service_category = bc.service_category`).
   - DCC consumables (`service_category = 'dcc'` or `cadence_mode = 'dcc_recurring'`) query `dcc_daily_jobs` by `booking_id` and **never** mix with non-DCC `service_jobs`.
2. **Preventing Double-Counting (Ledger vs Visit Lifecycle):**
   - For Workstream 03 visits where `entitlement_visit_events` rows exist for a `service_job_id`:
     - `reserved`, `started`, `consumed` (or `completed`), `released` (or `cancelled`), and `rescheduled` are sourced directly from `entitlement_visit_events` joined with `service_jobs`, `staff`, and `slot_reservations`.
     - If both `completed` and `consumed` exist for the same `service_job_id`, they are reconciled into a single completion/consumption representation (no double-counting of `quantityDelta`).
   - For legacy `service_jobs` (where `entitlement_visit_events` has 0 rows for that `service_job_id`):
     - Clearly marked as `isLegacyRecord: true` (`Legacy / Historical Record`).
     - Operational milestones are derived strictly from verified stored timestamps/fields on `service_jobs` (`created_at`/`scheduled_date`, `started_at`, `completed_at`, `verified_at`, `status === 'cancelled'`) and matching `audit_logs` (`entity_type = 'service_job' AND entity_id = service_job.id::text`) without fabricating missing timestamps.
3. **Data Integrity Warnings (Non-Mutating):**
   - If `bc.consumed_qty` disagrees with the count of verified/completed visits + `consumed` events (e.g., legacy backfill or manual DB adjustment), surface an explicit `integrityWarnings` banner in the API response and UI without mutating any data.
   - If `bc.reserved_qty` disagrees with active open scheduled visits, surface an explicit `integrityWarnings` notice.
4. **No Raw UUIDs in Ordinary Admin UI:**
   - Display human-readable references (e.g., `BK-XXXXXXXX`, `EV-XXXXXXXX`, `JOB-XXXXXXXX`, `DCC-XXXXXXXX`) instead of raw 36-character UUIDs.
