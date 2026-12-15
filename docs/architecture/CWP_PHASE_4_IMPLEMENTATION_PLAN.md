# CWP Phase 4 — Implementation Plan

**Phase:** Phase 4 — Booking, Scheduling, Operational Calendar & Work Execution  
**Starting Baseline:** Phase 3 Complete (`catalogueService`, `pricingService`, `entitlementService`, `/api/v1/catalogue/*`, Phase 2 `D-17` RBAC & `orgScopeService`).

---

## 1. Architecture & Consolidation

- **Preserve & Reuse:** Keep [`services/bookingService.js`](file:///d:/cwp%20customer%20data%20app/services/bookingService.js) (`completeJob`, `completeSpecialJob`, `cancelAndSettleCentralBooking`, `offlineSyncService`) operational and extend with modular Phase 4 engines:
  1. `services/operationalCalendarService.js` — BU/city/zone working hours, configurable weekly off, special working days, holidays/closures (`exclude` | `reschedule` | `carry_forward`), temporary capacity overrides, `Asia/Kolkata` date/time utilities.
  2. `services/slotCapacityService.js` — Configurable slot step (default 15 min), service-duration-aware slot generation, concurrent capacity (default 8/hr, configurable), atomic reservation/release, TTL expiry, idempotent confirmation.
  3. `services/unifiedBookingService.js` — Canonical booking lifecycle (`draft` -> `quote_generated` -> `pending_confirmation` -> `confirmed` -> `scheduled` -> `assigned` -> `in_progress` -> `completed` | `cancelled` | `failed`), server-authoritative pricing via `pricingService`, entitlement reserve/consume/release via `entitlementService`, distinct booking/job/entitlement/payment/invoice statuses, transactional outbox events.
  4. `services/dccRecurrenceService.js` — Anniversary-based DCC occurrence generation (`Asia/Kolkata`), configurable weekly off, closure policy integration, company-missed vs customer-unavailable separation, carry-forward tracking, concurrent cron idempotency.
  5. `routes/v1/bookingsRouter.js` — Modular `/api/v1/bookings/*`, `/api/v1/calendar/*`, `/api/v1/slots/*`, `/api/v1/work/*` endpoints enforced by `D-17` RBAC.
  6. `public/admin-v2/js/v2-bookings.js` — Phase 4 slot preview & calendar availability helpers + `?v=2.3.36` bump in `public/admin-v2/index.html`.
  7. `migrations/053_phase4_booking_calendar_slots.sql` — Local schema-only migration draft (NOT executed).
