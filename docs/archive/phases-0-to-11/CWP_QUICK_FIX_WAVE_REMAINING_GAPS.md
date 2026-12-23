# CWP — Quick Fix Wave Remaining Gaps

**Date:** 2026-12-18

---

## Fixed and Verified in This Wave

- Customer search dropdown `undefined` names in `Admin → Bookings & Calendar → New Booking` (`BookingsPage.jsx` + `adminService.js`).
- Booking Registry category filtering (`bookingsRepo.js` SQL `resolved_category` + `findAll({ category })` + `BookingsPage.jsx` backend-backed query).
- Booking Registry schedule & assignment action clarity (`Schedule & Assignment` column, `Booking → Visit → Staff Assignment Workflow` guide, inline `Assign Staff` / `Reassign` in `Linked Service Visits`, hybrid booking `Schedule Visit` support).

---

## Observed Outside Scope (Not Modified)

1. **`tests/test_phase8_browser_e2e.js` Test 6:** Timed out waiting for `Migration 053 Pending` in the mocked Command Centre test; unrelated to the 3 Bookings issues.
2. **Database-level `bookings.service_id` on legacy hybrid bookings:** Existing production rows where `bookings.service_id` was populated alongside `package_id` are now handled accurately at query time by `BOOKING_RESOLVED_CATEGORY_SQL`, without modifying any production database data or schema.

---

## Deferred to the Next Architecture & Implementation Phase

Per the Quick Fix Wave specification, the following remain explicitly out of scope and unimplemented:

1. Geofence configuration UI and backend.
2. Admin manual attendance correction.
3. Service-wise duration configuration.
4. Advanced resource-based slot/capacity engine.
5. Weekly operating hours and holiday/partial-closure redesign.
6. Entitlement-aware service selection during scheduling.
7. Complete service consumption history and history modal.
