# CWP Operating Calendar & Capacity Engine — Implementation Report

**Date:** 2026-12-18  
**Phase:** Operations Architecture — Workstream 02  
**Target Environment:** Local development + isolated Neon DB-DEV (`dev-release-verify`, PostgreSQL 18.7)

---

## 1. Exact Files Modified / Created

| File | Change |
|---|---|
| `migrations/062_operating_calendar_capacity_engine.sql` | Forward-only, idempotent migration creating/extending `operating_hours`, `operational_closures`, `slot_reservations`, and `operating_calendar_audit_logs` on DB-DEV. |
| `services/operationalCalendarService.js` | Added `validateWorkingWindows`, `subtractUnavailableWindows`, and `resolveDayWindows` supporting weekly windows, special working days, and partial-day/full-day/date-range closures. |
| `services/slotCapacityService.js` | Added `computeAvailableSlotsFromDb` computing authoritative start times using Workstream 01 `duration_minutes` + `buffer_before_minutes` + `buffer_after_minutes` and remaining capacity. |
| `routes/v1/bookingsRouter.js` | Updated `GET /api/v1/bookings/slots` to compute authoritative availability from PostgreSQL; added `GET /api/v1/bookings/calendar/history` and `POST /api/v1/bookings/calendar/closures/preview`. |
| `tests/test_operating_calendar_qa.js` | Added unit + PostgreSQL DB-DEV integration tests for calendar windows, closures, buffers, capacity, and rollback. |
