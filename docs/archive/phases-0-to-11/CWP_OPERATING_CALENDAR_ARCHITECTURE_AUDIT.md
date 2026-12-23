# CWP Operating Calendar & Capacity Engine — Architecture Audit

**Date:** 2026-12-18  
**Phase:** Operations Architecture — Workstream 02  
**Target Environment:** Local development + isolated Neon DB-DEV (`dev-release-verify`, PostgreSQL 18.7)

---

## 1. Executive Summary

A forensic audit of the repository and isolated DB-DEV (`dev-release-verify`) reveals:
1. **Database State:** `operating_hours`, `operational_closures`, and `slot_reservations` were defined in `migrations/053_phase4_booking_calendar_slots.sql` (marked `SCHEMA-ONLY / NOT EXECUTED`) and do **not** yet exist in DB-DEV.
2. **Backend Services:** `services/operationalCalendarService.js` and `services/slotCapacityService.js` provide in-memory engines for basic `openTime`/`closeTime`, `slotStepMinutes`, `hourlyCapacity`, `weeklyOffDays`, and `slot_reservations`. However:
   - `bookingsRouter.js` `GET /api/v1/bookings/slots` in PostgreSQL mode currently returns raw `operatingHours`, `closures`, and `reservations` rows without computing authoritative available start times.
   - `operationalCalendarService.js` silently falls back to hardcoded `08:00–18:00` and `hourlyCapacity = 8` when no config exists.
   - Partial-day closures, multiple daily working windows, effective date ranges, and Workstream 01 `buffer_before_minutes` / `buffer_after_minutes` are not yet integrated into occupancy calculation.
3. **Active Admin UI:** `admin-react/src/modules/BookingsPage.jsx` (`Operational Calendar & Slots` tab) already renders `Operational Calendar & 15-Minute Slot Availability`, `Operating Hours & Slot Capacity`, and `Add Holiday / Operational Closure`.

---

## 2. Design Decisions & Precedence

1. **Deterministic Scope Precedence:**
   `Service-specific override` → `Zone-specific` → `City-specific` → `Business Unit-specific`.
   If no active configuration exists for the requested scope in PostgreSQL, the slot engine fails safely with `isOpen: false, reason: 'NO_OPERATING_HOURS_CONFIGURED'` rather than silently assuming `08:00–18:00`.
2. **Date Exception Precedence:**
   `Special Working Day` (explicit date) → `Full-Day / Date-Range Closure` → `Partial-Day Closure` (subtracts unavailable windows) → `Weekly Working Hours`.
3. **Occupancy & Buffer Model:**
   For a service with `duration_minutes` ($D$), `buffer_before_minutes` ($B_1$), and `buffer_after_minutes` ($B_2$), a booking starting at $T$ occupies $[T - B_1, T + D + B_2)$. All 15-minute (or configured `slot_step_minutes`) steps in that occupancy window must fit within an open working window and have remaining capacity $> 0$.
4. **Concurrent Reservation Protection:**
   PostgreSQL transactions in `POST /api/v1/bookings/slots/reserve` use `pg_advisory_xact_lock` scoped to `(city_id, slot_date)` to serialize concurrent capacity checks and prevent double-allocation, with idempotency key support.
5. **Existing Booking Protection:**
   Closures and operating-hour changes never automatically cancel or reschedule confirmed bookings. A conflict preview endpoint detects overlapping confirmed reservations/bookings and requires explicit Admin confirmation.
