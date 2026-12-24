# CWP Admin — Bookings & Calendar Forensic Audit

**Audit Date:** 2026-12-24 (IST)  
**Scope:** `/admin/bookings` (`BookingsPage.jsx`), booking & calendar APIs (`routes/v1/bookingsRouter.js`), PostgreSQL repositories (`bookingCalendarPgRepo.js`, `bookingsRepo.js`), and scheduling engines (`operationalCalendarService.js`, `slotCapacityService.js`, `entitlementEligibilityService.js`).  
**Mode:** Read-only code, API, schema, and browser audit (dev branch `ep-weathered-frost-bi6gwflo`, database `neondb`).

---

## 1. Browser Audit Note

An automated Chromium audit navigated to `http://localhost:3005/admin/bookings` and encountered the **CWP Admin Portal** login gate (`GET /api/v1/auth/session` returned HTTP `401 Unauthorized`). Per security policy, credentials were not guessed or bypassed. The full forensic audit below was completed directly from source code, route handlers, repository SQL, and read-only dev PostgreSQL metadata/aggregates. (No production database was touched.)

---

## 2. Existing Frontend Architecture & Component Inventory

| Layer | File | Size / Role |
|---|---|---|
| Entry & Route | `admin-react/src/shell/routeRegistry.js` | `/bookings`, permission `ops.bookings.manage`, group `Bookings & Operations` |
| Page Component | `admin-react/src/modules/BookingsPage.jsx` | 3,609-line monolith containing list, calendar, unassigned queue, slots config, date overrides, closures, history, detail drawer, edit modal, cancel modal, schedule visit modal, assign modal, reschedule modal, and combined New Booking modal |
| Shared Customer Profile | `admin-react/src/modules/CustomerProfileDrawer.jsx` | 1,433-line drawer used in `/customers` (not reused inside `/bookings` or `/operations`) |
| Shared Entitlements | `admin-react/src/components/EntitlementAssignDialog.jsx`, `EntitlementHistoryModal.jsx` | One-time consumable scheduling & audit history |
| Staff Filter Helper | `admin-react/src/lib/staffFilters.js` | `isStaffActive()`, `staffMatchesCategory()` |
| Date/Time Utils | `admin-react/src/lib/dateTime.js`, `apiClient.js` | Strict IST (`Asia/Kolkata`) date-only vs timestamp handling |
| UI Primitives | `admin-react/src/components/ui/*` | `Card`, `KpiCard`, `Tabs`, `DataTable`, `Dialog`, `Drawer`, `StatusBadge`, `DatePicker`, `TimePicker`, `DateRangePicker` |

### Tabs Currently Exposed (4 tabs)
1. **Bookings List** (`list`)
2. **IST Calendar & Schedule** (`calendar`)
3. **Unassigned Queue** (`unassigned`)
4. **Operational Calendar & Slots** (`slots`) — mixes slot viewing with weekly hours, date overrides, holiday closures, and audit history.

---

## 3. Business Entity Chain (Actual Implementation)

```text
Customer (public.customers)
  → Service Location (public.service_locations)
  → Asset: Vehicle (public.vehicles) OR Solar Installation (public.solar_installations)
  → Catalogue Definition: Package (public.packages / package_versions) OR Service (public.services)
  → Booking / Legacy Purchase (public.bookings + public.booking_addons)
      ├── Booking Consumables (public.booking_consumables)
      └── Linked Contract (public.contracts) & Entitlement Accounts (public.entitlement_accounts)
  → Slot Reservation (public.slot_reservations) [area-level capacity only]
  → Execution Records:
      ├── Recurring DCC → Route Stop (public.route_stops) → Daily Job (public.dcc_daily_jobs)
      └── Non-DCC (Car Wash / Detailing / Solar) → Service Job (public.service_jobs)
  → Staff Assignment:
      ├── DCC: permanent Route (routes.staff_id) + Temp Cover (route_temp_assignments)
      └── Non-DCC: job-level service_jobs.assigned_staff_id
  → Verification & Completion:
      ├── DCC: punch photo + GPS + admin override (ops.work.verify)
      └── Non-DCC: start/complete proofs + verify/reopen/cancel
  → Financial Ledger:
      └── Invoices/Documents (billing_documents) → Payments (payments) → Allocations (payment_allocations)
```

### Critical Distinction Gaps in Existing UI
1. **Package Purchase vs. Scheduling Existing Entitlement:** The "New Booking" dialog combines *New Package*, *Single Service*, *New Solar AMC Purchase*, and *Visit Against Existing Solar AMC* into one modal, making it unclear whether the user is selling something new or scheduling an already-purchased service.
2. **Booking vs. Service Job vs. Route Assignment:** When viewing a booking drawer, the owner cannot see the customer's full active package portfolio, payment history, or record a permitted cash payment without navigating to `/customers` and `/finance`.
3. **Duplicate Entitlement Risk:** Nothing in the New Booking modal warns the user when the selected customer & vehicle already hold an active package/contract for the same service category.

---

## 4. API & Backend Inventory

| Method & Endpoint | Router / Service | Purpose | Issues Found |
|---|---|---|---|
| `GET /api/v1/bookings` | `bookingsRouter.js` | List bookings with customer, asset, route & staff joins | **`?category=` crashes with SQL error** (`column b.service_category does not exist`, verified in dev DB!) |
| `POST /api/v1/bookings/legacy-create` | `bookingLifecycleService.createBooking` | Creates booking, computes server-authoritative price, auto-syncs DCC route if staff specified | Does not accept a slot time or create a `service_jobs` appointment for one-time services |
| `PATCH /api/v1/bookings/:id` | `bookingLifecycleService.updateBooking` | Edit status, frequency, dates, notes, audited price override | Enforces `ROUTE_MANAGED_BOOKING` guard |
| `GET /api/v1/bookings/:id/cancellation-preview` | `bookingService.getBookingCancellationPreview` | Preview cancellation settlement | OK |
| `POST /api/v1/bookings/:id/cancel-and-settle` | `bookingService.cancelAndSettleCentralBooking` | Cancel & settle booking | OK |
| `GET /api/v1/bookings/:id/entitlements` | `entitlementEligibilityService.getBookingEntitlementSummary` | Load eligible `booking_consumables` for a date | OK |
| `POST /api/v1/bookings/:id/visits/schedule` | `entitlementEligibilityService.scheduleServiceVisit` | Reserve entitlement + slot + create `service_jobs` row | OK (area-level capacity check; no staff overlap check) |
| `POST /api/v1/bookings/service-jobs` | `specialJobsService.createServiceJob` | Create standalone / entitlement-linked service job | OK |
| `GET /api/v1/bookings/special-jobs` | `specialJobsService.listSpecialJobs` | List non-DCC service jobs | OK |
| `POST /api/v1/bookings/special-jobs/:id/(assign\|reassign\|reschedule\|...)` | `specialJobsService` | Job lifecycle mutations | No overlap check when assigning/rescheduling timed jobs for the same staff |
| `GET /api/v1/bookings/slots` | `bookingCalendarPgRepo` + `slotCapacityService` | Date-level operating hours, closures, and slot availability | **Critical Bug:** `listSlotReservations` uses `GROUP BY slot_time`, dropping `status`, `duration_minutes`, and buffers — so `computeAvailableSlotsFromDb` ALWAYS filters `activeRes` to `[]` and reports 100% capacity free! |
| `POST /api/v1/bookings/slots/reserve` | `bookingCalendarPgRepo.reserveSlot` | 15-min slot hold | Area-level only (`slot_reservations` has no `staff_id` column) |
| `GET/POST/DELETE /api/v1/bookings/calendar/date-override` | `bookingsRouter.js` | Date-specific operating hours / partial & full closures | OK |
| `POST /api/v1/bookings/calendar/config` | `bookingsRouter.js` | Weekly hours, slot step, hourly capacity | OK |
| `POST /api/v1/bookings/calendar/closures` | `bookingsRouter.js` | Multi-day holiday/closure | OK |
| `POST /api/v1/bookings/calendar/closures/preview` | `bookingsRouter.js` | Preview affected reservations | Frontend passes undefined `closureForm.closureDate` instead of `closureForm.startDate` |
| `GET /api/v1/bookings/calendar/history` | `bookingsRouter.js` | Operating calendar audit log | OK |
| `GET /api/v1/crm/customers/:id/profile` | `crmRouter.js` | Customer 360° profile (addresses, vehicles, solar, bookings, jobs, contracts, consumables) | Reused for Customer Context Drawer |
| `GET /api/v1/catalogue/entitlements/customer/:id` | `catalogueRouter.js` | Entitlement accounts & remaining quantities | Reused for Customer Context Drawer |
| `GET /api/v1/finance/customer/:id/summary` | `financeRouter.js` | Payments, invoices, confirmed/pending/outstanding totals | Reused (gated by `finance.ar.view`) |
| `GET /api/v1/finance/receiving-accounts` | `financeRouter.js` | Receiving accounts for cash/UPI/bank payment recording | Reused (gated by `finance.ar.view`) |
| `POST /api/v1/finance/payments` | `financeRouter.js` | Record payment with `Idempotency-Key` | Reused (gated by `finance.payment.record`) |
| `GET /api/v1/workforce/leave-requests` | `workforceRouter.js` | Staff leave requests (to show unavailable staff on calendar) | Reused (gated by `workforce.staff.read`) |

---

## 5. Calendar & Staff Availability Forensic Findings

1. **Database Schema Reality (verified on dev DB `ep-weathered-frost-bi6gwflo`):**
   - `public.slot_reservations` columns: `id, business_unit_id, city_id, zone_id, booking_id, slot_date, slot_time, duration_minutes, status, idempotency_key, expires_at, confirmed_at, created_at, service_id, buffer_before_minutes, buffer_after_minutes`. **There is NO `staff_id` column.**
   - `public.service_jobs` **does** have `assigned_staff_id`, `scheduled_date`, `scheduled_time`, and `duration_minutes`.
   - `public.operating_hours` defines global/BU/city/zone hours (`open_time`, `close_time`, `slot_step_minutes`, `hourly_capacity`, `working_days`, `weekly_off_days`, `weekly_windows_json`). There is no per-staff custom hours table.
   - Live dev DB currently has `working_days: [0,1,2,3,4,5,6]` **and** `weekly_off_days: [0]` — Sunday is closed in backend `resolveDayWindows()`, yet the existing UI only checks `working_days` and misleadingly displays Sunday as open!
   - Live dev DB has an active holiday closure on **2026-12-25 (IST)** (`start_date` stored as `2026-12-24T18:30:00.000Z` UTC).
2. **Backend Slot Occupancy Bug (`bookingCalendarPgRepo.js`):**
   - `listSlotReservations` returned aggregated `{ slot_time, booked }` without `status`, `duration_minutes`, `buffer_before_minutes`, or `buffer_after_minutes`.
   - `slotCapacityService.computeAvailableSlotsFromDb` checked `r.status === 'reserved' || r.status === 'confirmed'`, silently discarding **every** reservation!
3. **Frontend Fabricated Slot Fallback (`BookingsPage.jsx`):**
   - When `GET /api/v1/bookings/slots` returned `slots: []` (for instance, when no `serviceId` was sent so `SERVICE_DURATION_NOT_CONFIGURED`), `computedSlots` fabricated fake slots assuming `capacity = 8` and matching only exact start timestamps.
4. **Why Staff-Level Calendar Needs Service Job Intervals:**
   - Because `slot_reservations` only models area-level capacity, **true staff occupancy** (`08:00–12:30 Available`, `12:30–13:30 Booked — Customer A`, `13:30–20:00 Available`) must be computed from `service_jobs` (`scheduled_time` + `duration_minutes`) combined with `operating_hours`, `operational_closures`, and approved `leave_requests`.
   - **No schema changes are required** to deliver accurate staff-level occupancy visibility and prevent double-booking overlapping timed appointments.
   - **Remaining backend limitation (documented, no schema migration):** A DB-level `staff_id` foreign key/exclusion constraint on `slot_reservations` and per-staff custom shift overrides on `operating_hours` are not present in the current schema and would require owner-approved migrations if hard cross-device database-level locking per staff is desired later.

---

## 6. Confirmed Bugs & Usability Findings Summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| **BC-01** | **Critical** | Backend API | `GET /api/v1/bookings?category=X` crashes with SQL error because `bookings.service_category` column does not exist. |
| **BC-02** | **Critical** | Backend Slots | `bookingCalendarPgRepo.listSlotReservations` drops `status` & duration/buffers, causing `GET /api/v1/bookings/slots` to always return 0% booked. |
| **BC-03** | **High** | Frontend Slots | `computedSlots` in `BookingsPage.jsx` fabricates fake capacity-8 slots whenever backend returns `slots: []`. |
| **BC-04** | **High** | Frontend Closure Preview | Closure "Preview Impact" button sends `closureForm.closureDate` (`undefined`) instead of `startDate`/`endDate`. |
| **BC-05** | **High** | Frontend Memo Bug | `filteredBookings` `useMemo` in `BookingsPage.jsx` depends on `bookings` instead of `registryBookings` and makes duplicate `/api/v1/bookings` requests. |
| **BC-06** | **High** | UX / Weekly Off | Weekly Schedule editor ignores `weekly_off_days`, showing Sunday as open when backend treats it as closed. |
| **BC-07** | **High** | UX / Booking Flow | New Booking dialog conflates New Package Purchase, One-Time Service Booking, New Solar AMC, and Existing AMC Visit with no duplicate-plan warning. |
| **BC-08** | **High** | UX / Customer Context | Booking Detail Drawer lacks full customer context (active packages, history, payment ledger, Record Cash Payment, inline Assign Staff alerts). |
| **BC-09** | **Medium** | UX / Calendar | Calendar tab only shows a 7-day summary strip and job table — no staff-level timeline, no leave/closure state, no distinction between One-Time vs DCC recurring. |
| **BC-10** | **Medium** | UX / Density | Large KPI cards, 4 prominent tabs, nested card headers, and prominent advanced operating-hours forms consume excessive vertical space. |
| **BC-11** | **Medium** | Backend Validation | `specialJobsService` / `adminService` do not check overlapping timed `service_jobs` when assigning or rescheduling the same staff member. |
| **BC-12** | **Medium** | Business Language | Labels expose internal terms (`legacy_unverified`, `auto_generated`, raw booking UUIDs in subtitles, `consumables ledger`). |

---

## 7. Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Changing `listSlotReservations` return shape breaks `test_phase2_pg_integration.js` | Low | Medium | Keep `listSlotReservations` returning array of active rows (with `booked` count compatible OR add `listActiveSlotReservationRows` specifically for `GET /api/v1/bookings/slots`). |
| Adding overlap guard in `specialJobsService` breaks existing tests creating untimed jobs | Low | High | Only enforce overlap check when **both** jobs have an explicit `scheduled_time` (HH:MM) and non-cancelled/non-completed status. |
| Payment recording bypassing finance verification or RBAC | Low | Critical | Strictly gate **Record Cash Payment** by `finance.payment.record`, require receiving account selection, pass `Idempotency-Key`, and submit to `POST /api/v1/finance/payments` — never mutate booking status directly in frontend. |
| Duplicate booking creation in New Booking wizard | Medium | High | Surface an inline warning banner when customer + vehicle already has an active package/contract for the same service category, and provide a one-click jump to schedule against the existing entitlement. |
