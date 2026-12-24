# CWP Admin — Implementation Changelog (Bookings, Customer Context & Daily Operations)

**Date:** 2026-12-24 (IST)  
**Scope:** Bookings & Calendar (`/admin/bookings`), Operations & Execution (`/admin/operations`), Temporary Route Cover Consolidation (`/admin/routes`), Shared Customer Context & Calendar Components, and 3 surgical zero-schema backend fixes.

---

## 1. Backend Fixes (Zero Schema Changes, Zero Migrations)

### `db/repositories/bookingCalendarPgRepo.js`
- Added **`listActiveSlotReservationRows`** returning individual active rows (`id, booking_id, service_id, slot_date, slot_time, duration_minutes, buffer_before_minutes, buffer_after_minutes, status, expires_at`).
  - *Why:* Previously `listSlotReservations` aggregated with `GROUP BY slot_time` and dropped `status` + durations/buffers, causing `slotCapacityService.computeAvailableSlotsFromDb` to discard every reservation and always report 0% booked.
  - Kept existing `listSlotReservations` untouched for backward compatibility with `test_phase2_pg_integration.js`.
- Fixed **`listClosures`** to include global closures (`business_unit_id IS NULL`, `city_id IS NULL`) and filter `COALESCE(status, 'active') = 'active'`.

### `routes/v1/bookingsRouter.js`
- Fixed **`GET /api/v1/bookings?category=...`** to resolve service category via `CASE/EXISTS` over `package_items`, `booking_consumables`, `services`, `packages`, `asset_type`, and `frequency` — removing the broken reference to nonexistent `public.bookings.service_category`.
- Exposed `resolved_category` on `GET /api/v1/bookings` rows so frontend category filtering matches backend resolution.
- Switched **`GET /api/v1/bookings/slots`** to call `bookingPg.listActiveSlotReservationRows` when available, enforcing real overlapping duration/buffer occupancy.

### `services/specialJobsService.js`
- Added **`assertNoStaffTimeOverlap`** guard invoked in `createServiceJob`, `assignSpecialJob`, `reassignSpecialJob`, and `rescheduleServiceJob`.
  - Rejects overlapping timed appointments (`409 STAFF_TIME_CONFLICT`) for the same staff member on the same IST date while preserving full compatibility with untimed/flexible jobs.

---

## 2. New Shared Frontend Components

| Component | File | Purpose |
|---|---|---|
| `CompactKpiStrip` | `admin-react/src/components/CompactKpiStrip.jsx` | Slim, clickable KPI strip replacing oversized stacked KPI cards with semantic tones & `aria-pressed` state. |
| `RecordCashPaymentDialog` | `admin-react/src/components/RecordCashPaymentDialog.jsx` | Permission-gated (`finance.payment.record`) dialog calling `GET /api/v1/finance/receiving-accounts` + `POST /api/v1/finance/payments` with `Idempotency-Key`. Defaults to Cash; never mutates booking status directly in the frontend. |
| `CustomerContextPanel` | `admin-react/src/components/CustomerContextPanel.jsx` | Reusable Customer 360° panel embedded in Booking, DCC Job, and Service Job drawers: contact, primary/additional addresses, vehicles & solar assets, active packages with completed vs remaining counts, staff/route assignment alerts, Finance summary + payment history + **Record Cash Payment**, expandable past package/execution history, and permission-gated quick actions. |
| `StaffCalendarView` | `admin-react/src/components/StaffCalendarView.jsx` | Staff-level calendar (Day Timeline / Week Grid / Agenda) rendering real `Available`, `Booked — Customer`, `On Approved Leave`, and `Closed` intervals from `service_jobs`, `operating_hours` (respecting `weekly_off_days`!), `operational_closures`, and `leave_requests`. Separates one-time appointments from recurring DCC routes (with link to `/routes`). |
| `NewBookingModal` | `admin-react/src/components/NewBookingModal.jsx` | Separated Step 0 workflow: **Flow A — New Package / Subscription** (incl. Solar AMC) vs **Flow B — One-Time Service Booking** (real duration-aware slots + conflict-checked eligible staff). Includes duplicate active-package warning with shortcut to schedule against existing plan. |

---

## 3. Redesigned Module Pages

### `admin-react/src/modules/BookingsPage.jsx` (3,609 → ~1,040 lines)
- Compact toolbar (`Refresh`, `Daily Operations →`, `New Booking`) + slim clickable KPI strip (`Total Bookings`, `Active Plans`, `Payment Due`, `Needs Assignment`).
- Primary 3-tab navigation: **Bookings**, **Calendar**, **Time Slots**.
- Eliminated duplicate `/api/v1/bookings` query and fixed stale `filteredBookings` `useMemo` dependency bug.
- Added full filter set: Search, Booking Type, Category, Status, Payment, Assignment, Date Range (IST).
- Replaced ambiguous New Booking modal with `NewBookingModal`.
- Embedded `CustomerContextPanel` inside Booking Detail Drawer with Edit, Schedule Visit, Assign Staff, Record Cash Payment, Consumables History, and Cancel & Settle.
- Replaced flat 7-day Calendar strip with `StaffCalendarView`.
- Removed fake client-side capacity-8 slot fallback in **Time Slots** tab; displays real backend slots and honest empty/duration-unconfigured notices.
- Fixed Sunday/weekly-off display bug (`working_days` minus `weekly_off_days`).
- Fixed Closure "Preview Impact" bug (`closureForm.startDate` / `endDate` instead of undefined `closureDate`).
- Moved weekly hours, date overrides, holidays, and change history inside a collapsible `<details>` settings section.
- Fixed `DrillDownScopeBanner` so normal Calendar date browsing doesn't render a misleading drill-down filter banner.

### `admin-react/src/modules/OperationsPage.jsx` (1,607 → ~1,000 lines)
- Compact **Daily Operations Command Centre** defaulting to **Today (IST)** with `Prev / Today / Next`, Date Picker, `Refresh`, `Route Planning`, `Bookings`, and `Generate Daily Jobs`.
- Slim clickable KPI strip scoped consistently to selected date (`Scheduled`, `Completed`, `Pending`, `Attention Required`).
- Primary 3-tab navigation: **Daily Cleaning (DCC)**, **Other Services**, **Attention Required**.
- **DCC tab:** clickable distinct status pills (`Scheduled`, `Completed`, `Pending`, `Company Missed`, `Customer Unavailable`), Selected Day / Last 14 Days toggle, GPS/photo/completion time columns, **Customers Requiring Attention** multi-day consecutive missed watchlist (excluding holidays/closures/weekly offs & strictly separating `Company Missed` vs `Customer Unavailable`), read-only Daily Route Progress strip linking to `/routes`, and DCC Detail Drawer embedding `CustomerContextPanel`.
- **Other Services tab:** exclusively non-DCC jobs with inline **Assign Staff** button on unassigned rows, compact `In / Out` IST timestamps, proof badge, `Verify` button, and Service Job Detail Drawer embedding `CustomerContextPanel` plus **Reschedule**, **Verify**, **Manual Complete Override**, **Reopen**, and **Cancel**.
- **Attention Required tab:** consolidated exceptions across both operational streams without duplicating DB records or merging statuses, plus unassigned DCC vehicles link to `/routes`.
- **Removed duplicate Temporary Route Cover management** from Operations.

### `admin-react/src/modules/RoutesPage.jsx` (Minimal Scoped Consolidation)
- Added **Active Temporary Route Cover** card, **Assign Temp Cover** button/dialog, and **End Cover** action reusing existing `/api/v1/ops/routes/temp-assignments` APIs so `/admin/routes` is now the single authoritative source of truth for both permanent routes and temporary cover.
- Updated top navigation link from `/operations?tab=routes` to `/operations` (`Daily Operations →`).

---

## 4. Untouched Modules / Out-of-Scope Confirmation
- Did **not** redesign `DashboardPage`, `CustomersPage`, `StaffPage`, `FinancePage`, `PayrollPage`, `SolarWorkspacePage`, `CataloguePage`, `PricingPackagesPage`, `CommunicationsPage`, `LeadsPage`, `ContractsPage`, `ReportsPage`, or `SecuritySettingsPage`.
- Did **not** modify database schema, migrations, `.env.prod*`, Railway config, or Google Sheets.
