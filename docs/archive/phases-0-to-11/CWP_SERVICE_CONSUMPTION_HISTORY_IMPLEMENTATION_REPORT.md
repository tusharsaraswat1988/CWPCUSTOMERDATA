# CWP Service Consumption History & Entitlement Ledger Detail — Implementation Report

**Date:** 2026-12-19  
**Phase:** Operations Architecture — Workstream 04  
**Status:** IMPLEMENTED

---

## 1. Exact Files Changed / Added

### Backend
- `services/entitlementHistoryService.js` *(new)*
  - Strictly read-only service implementing:
    - `loadAuthorizedBookingAndConsumable`: enforces `booking_consumables.booking_id = booking.id` ownership, customer ownership (`scope.role === 'customer'`), and Business Unit scope (`orgScopeService.assertBusinessUnitAccess`).
    - `buildSummary`: authoritative summary from `booking_consumables`, `bookings`, `packages`, `services`, plus `dccStats` for recurring DCC entitlements. Uses the exact balance formula `Math.max(0, totalQty - reservedQty - consumedQty)`.
    - `assembleNonDccTimeline`: reconciles `entitlement_visit_events`, legacy `service_jobs` (`consumable_id IS NULL`), and `audit_logs`, deduplicating `completed` + `consumed` events for the same `service_job_id` so consumption is never double-counted, flagging legacy records (`isLegacyRecord: true`) and missing timestamps (`timestampFallback: true`), and emitting non-mutating `integrityWarnings` if balances diverge from linked records.
    - `assembleDccTimeline`: queries `dcc_daily_jobs` independently by `booking_id` with `quantityDelta: null` (`Recurring` model), tracking `completed`, `missed`, `car_not_available`, and `auto_generated` statuses.
    - `sortFilterAndPaginateTimeline`: chronological sorting, `eventType`, `startDate`, `endDate`, `search` filtering, and server-side pagination (`page`, `pageSize`).
    - `getConsumableEventDetail`: returns structured drill-down sections (`serviceVisitDetails`, `consumptionDetails`, `cancellationDetails`, `rescheduleDetails`, `dccDetails`) using only verified stored fields and human-readable references (`BK-...`, `EV-...`, `JOB-...`, `DCC-...`, `ENT-...`, `SLOT-...`) without exposing raw UUIDs.
- `routes/v1/bookingsRouter.js` *(modified)*
  - Added read-only endpoints:
    - `GET /api/v1/bookings/:bookingId/consumables/:consumableId/history`
    - `GET /api/v1/bookings/:bookingId/consumables/:consumableId/history/:eventId`
  - Enforces `org.read` D-17 permission, UUID format validation (`400 VALIDATION_ERROR`), booking/consumable ownership (`404`), and BU/customer scope (`403`).
- `services/entitlementEligibilityService.js` *(modified)*
  - Updated `rescheduleServiceVisit` to record `previousDate` (IST `Asia/Kolkata` formatted) and `previousTime` alongside `newDate` and `newTime` in `entitlement_visit_events.metadata`.

### Frontend (React Admin — `/admin`)
- `admin-react/src/components/EntitlementHistoryModal.jsx` *(new)*
  - Read-only modal (`Dialog` `size="xl"`) displaying:
    - Authoritative entitlement summary (Customer, Booking Ref, Package, Service, Category, Purchase Date, Validity, Frequency/Cadence, Status, and Non-DCC Total/Consumed/Reserved/Available OR DCC Recurring Stats).
    - Non-mutating Data Integrity Notice banner when `integrityWarnings` are present.
    - Filters: Event Type (`All`, `Scheduled`, `Completed`, `Cancelled`, `Rescheduled`, `Consumption`, `Reservation` or DCC-specific options), Date Range (`From Date`, `To Date`), Search, and Clear Filters.
    - Chronological event timeline with Legacy & fallback timestamp indicators, server-side pagination, loading/error/retry/empty states, and individual event detail drill-down.
- `admin-react/src/modules/BookingsPage.jsx` *(modified)*
  - Added `[View History]` button to every row in `Package Consumables Ledger` (both DCC and Non-DCC).
  - Updated DCC consumable rows in `Package Consumables Ledger` to display `Recurring · <status>` instead of `0 avail / 0`.
  - Mounted `<EntitlementHistoryModal />`.
- `public/admin-react/*` *(rebuilt via `npm run build:admin`)*

### Tests
- `tests/test_service_consumption_history_qa.js` *(new)* — Unit + DB-DEV PostgreSQL integration suite.
- `tests/test_ws04_history_browser_e2e.js` *(new)* — Playwright headless Chromium E2E suite against `server.js` + DB-DEV.

---

## 2. API Contracts

### `GET /api/v1/bookings/:bookingId/consumables/:consumableId/history`
- **Query Params:** `eventType`, `startDate` (`YYYY-MM-DD`), `endDate` (`YYYY-MM-DD`), `search`, `page` (default `1`), `pageSize` (default `25`, max `100`).
- **Response (`200 OK`):** `{ success: true, data: { summary, events, pagination, integrityWarnings } }`
- **Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`.

### `GET /api/v1/bookings/:bookingId/consumables/:consumableId/history/:eventId`
- **Response (`200 OK`):** `{ success: true, data: { event, bookingRef, consumableRef, serviceName, serviceVisitDetails, consumptionDetails, cancellationDetails, rescheduleDetails, dccDetails } }`
- **Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`.
