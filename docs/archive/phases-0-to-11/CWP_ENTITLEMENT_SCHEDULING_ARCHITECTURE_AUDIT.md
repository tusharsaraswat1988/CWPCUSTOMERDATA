# CWP Entitlement-Aware Service Visit Scheduling — Architecture Audit

**Date:** 2026-12-18  
**Phase:** Operations Architecture — Workstream 03  
**Target Environment:** Local development + isolated Neon DB-DEV (`dev-release-verify`, PostgreSQL 18.7)

---

## 1. Executive Summary

A forensic audit of DB-DEV and the repository reveals:
1. **Authoritative Entitlement Storage in DB-DEV:**
   `public.booking_consumables` is the active PostgreSQL entitlement ledger per booking & service, tracking `total_qty`, `reserved_qty`, `consumed_qty`, `cadence_mode`, `frequency`, `interval_days`, `valid_from`, `valid_until`, `last_completed_at`, `next_due_date`, and `status`.
   `db/repositories/bookingConsumablesRepo.js` already implements `provisionForBooking`, `reserveCredit`, `releaseReservedCredit`, `consumeReservedCredit`, and `restoreConsumedToReservedCredit`.
2. **Service Visits Table:**
   `public.service_jobs` represents non-DCC operational service visits (`scheduled`, `enrolled`, `started`, `completed`, `verified`, `cancelled`), while `public.dcc_daily_jobs` handles recurring Daily Car Cleaning (DCC) jobs.
3. **Gaps Identified:**
   - `service_jobs` lacks explicit `consumable_id` (`booking_consumables.id`), `slot_reservation_id` (`slot_reservations.id`), `scheduled_time`, and `duration_minutes` columns.
   - No backend **Entitlement Eligibility Engine** exists yet to evaluate a booking's `booking_consumables` against validity dates, remaining available quantity (`total_qty - reserved_qty - consumed_qty`), frequency/cadence (`next_due_date`, same-day duplicate check), Workstream 01 `duration_minutes`, and Workstream 02 `operating_hours` / `slot_reservations`.
   - Admin UI (`BookingsPage.jsx`) does not yet have an entitlement-aware **Schedule Service Visit** workflow that loads a booking's purchased entitlements, shows eligibility statuses, fetches Workstream 02 available slots, assigns capable staff, and reserves both entitlement + slot atomically.

---

## 2. Hybrid Package Handling

- Hybrid packages (e.g. `Daily Car Cleaning + 2 Wash`) provision separate rows in `booking_consumables` per `service_id` (e.g., one `dcc` recurring row and one `car_wash` consumable row).
- Scheduling a wash visit reserves/consumes only the `car_wash` `booking_consumables` row, leaving the `dcc` recurring entitlement untouched.
