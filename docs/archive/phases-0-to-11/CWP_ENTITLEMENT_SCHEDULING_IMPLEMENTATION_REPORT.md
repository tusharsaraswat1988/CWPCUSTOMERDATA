# CWP Entitlement-Aware Service Visit Scheduling — Implementation Report

**Date:** 2026-12-18  
**Phase:** Operations Architecture — Workstream 03  
**Target Environment:** Local development + isolated Neon DB-DEV (`dev-release-verify`, PostgreSQL 18.7)

---

## 1. Exact Files Modified / Created

| File | Change |
|---|---|
| `migrations/063_entitlement_service_visit_scheduling.sql` | Forward-only, idempotent migration linking `public.service_jobs` to `booking_consumables.id` (`consumable_id`), `slot_reservations.id` (`slot_reservation_id`), `scheduled_time`, `duration_minutes`, `idempotency_key`, and adding `entitlement_visit_events`. |
| `services/entitlementEligibilityService.js` | Implemented `evaluateEntitlementEligibility`, `getBookingEntitlementSummary`, `scheduleServiceVisit`, `startServiceVisit`, `completeServiceVisit`, `cancelServiceVisit`, and `rescheduleServiceVisit` with PostgreSQL `FOR UPDATE` + `pg_advisory_xact_lock` transaction boundaries. |
| `routes/v1/bookingsRouter.js` | Added `/api/v1/bookings/:bookingId/entitlements`, `/:bookingId/visits/schedule`, `/visits/:visitId/start`, `/visits/:visitId/complete`, `/visits/:visitId/cancel`, and `/visits/:visitId/reschedule`. |
| `admin-react/src/modules/BookingsPage.jsx` | Upgraded `Schedule Service Visit` modal to load purchased entitlements, display Total/Consumed/Reserved/Available/Frequency/Duration/Eligibility, fetch Workstream 02 backend-authorized slots, filter capable staff, and reserve entitlement + slot atomically. |
| `public/admin-react/*` | Rebuilt production React Admin bundle via `npm run build:admin`. |
| `tests/test_entitlement_scheduling_qa.js` | Added unit + PostgreSQL DB-DEV lifecycle integration tests. |
