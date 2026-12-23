# CWP — Quick Fix Wave Implementation Report

**Date:** 2026-12-18  
**Scope:** Strictly the 3 isolated issues in the active React Admin Portal (`/admin/bookings`, built from `admin-react/`) and its PostgreSQL backend (`db/repositories/bookingsRepo.js`, `services/adminService.js`).

---

## Active UI Ownership Verification

1. **Active entry point:** `server.js` (`isAdminRoute` serves `public/admin-react/index.html`; `/admin-v2` and `/admin/v2` redirect 302 to `/admin`).
2. **Active route:** `/admin/bookings` -> `admin-react/src/App.jsx` -> `admin-react/src/modules/BookingsPage.jsx`.
3. **API endpoints:** `POST /api` (`getAllCustomers`, `getBookings`, `getSpecialJobs`, `createServiceJob`, `assignServiceJob`, `createBooking`).

---

## Issue 1: Customer Search Dropdown — `undefined` Customer Names

- **Observed defect:** In `Admin → Bookings & Calendar → New Booking`, the Customer dropdown rendered entries like `undefined (9311138637)`.
- **Root cause:** `services/adminService.js` (`getAllCustomers`) serializes customer objects using `customerName`, `customerCode`, `customerNumber`, `phone`, `vehicle`, and `vehicles`. `admin-react/src/modules/BookingsPage.jsx` read `c.name` and `c.customer_code`, which were `undefined` on the returned objects. Additionally, the modal had no search input for filtering customers by name, phone number, or vehicle registration.
- **Changes made:**
  - `services/adminService.js`: Sanitized `customerName` in `getAllCustomers` (`safeCustomerName`, guarding against `null`, `undefined`, and `[object Object]`).
  - `admin-react/src/modules/BookingsPage.jsx`:
    - Added `sanitizeCustomerField`, `getCustomerVehicleRegs`, `formatCustomerOptionLabel`, and `customerMatchesSearch`.
    - Formatted options to display `Customer Name (Phone · Vehicle Reg)` (with `'Unnamed Customer'` fallback when name is empty/null).
    - Added a `Search Customer` input above the Customer `<Select>` in the `Create Central Booking` modal filtering by name, phone number, customer code, and vehicle registration.

---

## Issue 2: Booking Registry — Category Filter Incorrect

- **Observed defect:** Selecting `Car Wash` in the Booking Registry Category filter also displayed `Daily Car Cleaning` (e.g., `Daily Car Cleaning + 2 Wash`) records.
- **Root cause:**
  1. `db/repositories/bookingsRepo.js` (`BOOKING_SELECT_BASE`) computed `resolved_category` with `COALESCE(svc.category, (...package_items...))`. When a hybrid/DCC package booking (such as `Daily Car Cleaning + 2 Wash`) had `b.service_id` pointing to a `car_wash` service, `COALESCE` short-circuited to `car_wash` before checking `package_items`, `booking_consumables`, or DCC package naming.
  2. `repos.bookings.findAll()` did not accept or filter by `category` in SQL; `BookingsPage.jsx` only filtered in-memory on the client.
- **Changes made:**
  - `db/repositories/bookingsRepo.js`:
    - Added `normalizeBookingCategory` and `BOOKING_RESOLVED_CATEGORY_SQL`, checking `asset_type = 'solar'`, `package_items` DCC services, `booking_consumables` DCC/`dcc_recurring` rows, `svc.category`, and DCC package/service naming before falling back to primary item/consumable category and `frequency`.
    - Added `category` parameter support to `repos.bookings.findAll()` using `(${BOOKING_RESOLVED_CATEGORY_SQL}) = $N`.
  - `admin-react/src/modules/BookingsPage.jsx`:
    - Added `bookingsRegistryQuery` passing `{ category: categoryFilter }` to `POST /api` (`getBookings`) when `categoryFilter !== 'all'`.
    - Aligned `CATEGORY_OPTIONS` and `CATEGORY_LABELS` (`All Categories`, `Daily Car Cleaning`, `Car Wash`, `Solar Cleaning`, `Detailing`).

---

## Issue 3: Booking Registry — Schedule / Assignment Action Clarity

- **Observed defect:** Admins could not clearly see how an existing booking is scheduled and assigned to capable staff, nor assign/reassign an existing visit directly from the Booking Detail Drawer.
- **Root cause:**
  1. The `Route / Assignment` column in the Bookings Registry did not surface scheduled visit counts or visit assignment status for non-DCC bookings.
  2. The Booking Detail Drawer's `Linked Service Visits` list displayed `Unassigned` visits without an inline `Assign Staff` / `Reassign` action, even though `Assign Staff to Service Job` modal (`assignJobTarget`) already existed.
  3. Hybrid `Daily Car Cleaning + 2 Wash` bookings (now accurately categorized as `dcc`) would lose the `Schedule Visit` button if gated strictly on `getBookingCategory(selectedBooking) !== 'dcc'`.
- **Changes made:**
  - `admin-react/src/modules/BookingsPage.jsx`:
    - Updated the table column to `Schedule & Assignment`, displaying route/DCC assignment or scheduled visit counts & assignment status from `jobsByBookingId`.
    - Added a `Booking → Visit → Staff Assignment Workflow` guide card in the Booking Detail Drawer with a direct link to the `Unassigned Queue` tab.
    - Added inline `Assign Staff` / `Reassign` buttons on open rows in `Linked Service Visits` wired to the existing `assignJobTarget` modal.
    - Added `hasSchedulableConsumable`, `canScheduleSelectedBooking`, and `scheduleTargetCategory` so hybrid DCC+Wash bookings with non-DCC consumables can still schedule visits with capable staff filtering.
    - Clarified subtitles and helper labels in `Create Central Booking` and `Schedule Service Visit` modals.

---

## Exact Files Changed

- `services/adminService.js`
- `db/repositories/bookingsRepo.js`
- `admin-react/src/modules/BookingsPage.jsx`
- `public/admin-react/*` (rebuilt Admin production bundle via `npm run build:admin`)
- `tests/test_quick_fix_wave_qa.js` (new regression test)
- `tests/test_quick_fix_wave_browser_e2e.js` (new live browser E2E test)
