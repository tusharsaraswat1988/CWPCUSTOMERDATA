# CWP Admin — Target UX Architecture

**Modules Covered:**
1. **Bookings & Calendar** (`/admin/bookings`)
2. **Operations & Execution** (`/admin/operations`)
3. **Minimal Route Cover Consolidation** (`/admin/routes` — adds Temporary Cover management removed from Operations)
4. **Shared Components:** `CustomerContextDrawer.jsx`, `CompactUi.jsx` (compact KPI strip / toolbar / status pills), `NewBookingModal.jsx`, `StaffCalendarView.jsx`, `RecordCashPaymentDialog.jsx`

---

## 1. Design Principles

- **Business-owner first:** Plain English business terms (`Customer`, `Vehicle`, `Package`, `Payment Due`, `Staff Assigned`, `Work Completed`, `Pending Cleaning`, `Customer Unavailable`, `Company Missed`, `Needs Attention`). Technical IDs only inside collapsible "Technical Details".
- **High information density above the fold:** Compact header toolbar, slim clickable KPI strip (`~56px` tall instead of `110px`), single-row tabs, compact filter bars, tighter card padding — bringing the primary table and first 5–8 rows clearly above the fold on 1280×720 / 1440×900 desktop screens.
- **Consistent semantic colour language:**
  - **Green (`success`):** Completed, Verified, Paid, Available
  - **Amber (`warning`):** Pending, Partial Payment, Awaiting Verification, Customer Unavailable, Needs Assignment
  - **Red (`danger`):** Company Missed, Overdue, Unpaid Due, Full/Blocked, Repeated Miss
  - **Blue (`info`):** Scheduled, Active Plan, In Progress, Informational
  - **Grey (`neutral`):** Inactive, Cancelled, Closed, Exhausted
- **Single source of truth:**
  - Customer profile, assets, packages, entitlements, payments → existing `/api/v1/crm/*`, `/api/v1/catalogue/entitlements/*`, `/api/v1/finance/*`.
  - Route & temp cover management → `/admin/routes` (Operations only displays read-only daily route progress + links).
  - Cash payment recording → `POST /api/v1/finance/payments` (with `Idempotency-Key`, receiving account, and `finance.payment.record` permission check).

---

## 2. Before vs. After Workflow Comparison

| Workflow | Before | After |
|---|---|---|
| **Bookings & Calendar Navigation** | 4 tabs (`Bookings List`, `IST Calendar & Schedule`, `Unassigned Queue`, `Operational Calendar & Slots`) + tall KPI cards + always-visible hours/closures forms | 3 crisp tabs: **Bookings**, **Calendar**, **Time Slots** + compact action bar (`New Booking`, `Daily Operations →`) |
| **Creating a Booking** | Single ambiguous modal mixing New Package, Single Service, New Solar AMC, and Existing Solar AMC Visit | Explicit Step 0 Booking-Type Picker: **New Package / Subscription** vs **One-Time Service Booking** (plus quick link for **Schedule from Active Plan / AMC** so active packages are never resold by mistake!) |
| **Duplicate Package Guard** | None | Inline warning banner when selected customer + vehicle already has an active plan/contract for matching category, with shortcut to schedule existing entitlement |
| **Checking Customer Context** | Leave `/bookings` or `/operations`, open `/customers`, search customer, switch across 5 tabs, then go to `/finance` | Slide-over **Customer Context Drawer** directly from any Booking row, DCC job row, or Service Job row — showing contact, address/locations, vehicles/solar, active packages & remaining vs completed counts, staff assignment alerts, payment summary + **Record Cash Payment**, expandable history, and permitted quick actions |
| **Calendar View** | 7-day summary strip + flat list of jobs; no staff occupancy; fabricated capacity-8 slots | **Staff-Level Time-Slot Calendar** (Day / Week / Agenda views) rendering real `Available` / `Booked — Customer` / `On Leave` / `Closed` intervals from `service_jobs` + `operating_hours` + `operational_closures` + `leave_requests`, with explicit separation of **One-Time Appointments** vs **Recurring DCC Routes** |
| **Time Slots & Operating Settings** | Backend bug returned 0% booked; fake client-side slots; broken Sunday toggle; closure preview sent `undefined` date | Fixed real occupancy from `slot_reservations`, zero fake fallback slots, accurate `weekly_off_days` rendering, fixed closure preview, and collapsible **Operating Hours & Holiday Settings** section |
| **Operations Landing View** | Monthly date range default, tall non-clickable 5-card KPI row, 4 tabs including duplicate Route/Cover editor | **Daily Operations Command Centre** defaulting to **Today (IST)** with `Prev / Today / Next` date picker, `Refresh`, slim **clickable KPI strip** (`Scheduled`, `Completed`, `Pending`, `Attention Required`), and 3 tabs: **Daily Cleaning (DCC)**, **Other Services**, **Attention Required** |
| **Repeated Missed Cleaning** | Not detectable without manual scanning | **Customers Requiring Attention** watchlist computing consecutive applicable missed days (strictly excluding holidays/closures/weekly offs & keeping `Company Missed` distinct from `Customer Unavailable`) |
| **Route & Temp Cover Ownership** | Split backwards (Permanent routes in `/routes`, Temp Cover in `/operations`) | **Single source of truth in `/admin/routes`** (Operations shows read-only route progress strip with direct link to Route Planning) |

---

## 3. Target Page Hierarchy — Bookings & Calendar (`/admin/bookings`)

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [Compact Toolbar]  Active summary / sync pill     [Daily Operations →] [+ New Booking] │
├────────────────────────────────────────────────────────────────────────────┤
│ [Slim Clickable KPI Strip — 4 compact cards in 1 row]                      │
│  Total Bookings | Active | Payment Due (₹) | Needs Assignment              │
├────────────────────────────────────────────────────────────────────────────┤
│ [Tabs]  (1) Bookings (count)   (2) Calendar (jobs)   (3) Time Slots        │
├────────────────────────────────────────────────────────────────────────────┤
│ Tab 1 — Bookings:                                                          │
│   Compact Filter Bar: Search | Type | Category | Status | Payment |        │
│                       Assignment | Date Range | [Clear]                    │
│   Compact DataTable: Customer · Vehicle/Asset · Service/Package · Type ·   │
│                      Dates · Booking Status · Payment · Assignment · Next  │
│   Row click → Booking + Full Customer Context Drawer                       │
│                                                                            │
│ Tab 2 — Calendar:                                                          │
│   Mode Toggle: Day Timeline | Week Grid | Agenda                           │
│   Filters: Date (Prev/Today/Next) | Service | Staff | Status | Scope note  │
│   Section A: One-Time Staff Schedule Matrix (real intervals per staff)     │
│     e.g., 08:00–12:30 Available | 12:30–13:30 Booked — Customer A | ...    │
│     On Leave / Partial Closure / Holiday clearly shaded                    │
│   Section B: Recurring DCC Route Summary (read-only, links to /routes)     │
│                                                                            │
│ Tab 3 — Time Slots:                                                        │
│   Date Picker (Prev/Today/Next) + Service Selector (duration-aware!)       │
│   Real Area-Level Capacity Grid (no fabricated fallback slots!)            │
│   Honest Banner if service duration missing or day closed                  │
│   <details> Collapsible: Operating Hours, Date Overrides, Holidays & Log   │
└────────────────────────────────────────────────────────────────────────────┘
```

### New Booking Modal — Separated Explicit Workflows
- **Step 0: Choose Booking Type** (2 clear visual cards + 1 helper callout):
  - **New Package / Subscription** — sell a recurring DCC plan, combo package, or Solar AMC.
  - **One-Time Service Booking** — schedule a single Car Wash, Detailing, or Solar Cleaning appointment with real date, slot & eligible staff selection.
  - *Helper callout:* "Already have an active package or AMC?" → jump straight to selecting the customer's active booking/entitlement instead of selling it again.
- **Flow A (New Package / Subscription):**
  1. Search & select Customer (shows active plans/vehicles inline; warns if matching active plan exists).
  2. Select Vehicle or Solar asset + Service Location.
  3. Select Service category / Package from catalogue (or Published Solar Plan).
  4. Review server-authoritative package summary (included services, validity, start date → auto-calculated end date, price notice; optional DCC staff).
  5. Confirm & Create (`POST /api/v1/bookings/legacy-create` or Solar quote→contract→activate flow).
- **Flow B (One-Time Service Booking):**
  1. Search & select Customer → Vehicle / Solar asset → Service Location.
  2. Select non-DCC single service (Car Wash / Detailing / Solar).
  3. Pick operational Date (IST) → load **real available slots** (duration-aware from `/api/v1/bookings/slots?serviceId=...`) and **eligible staff** (capability-filtered & conflict-checked against `service_jobs` & approved leave).
  4. Show server catalogue price, duration, selected slot & staff.
  5. Confirm & Create (atomic booking or Solar one-time flow + linked `service_jobs` appointment when scheduled).

---

## 4. Target Page Hierarchy — Operations & Execution (`/admin/operations`)

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [Compact Date Toolbar]                                                     │
│  [‹ Prev] [Today] [Next ›] [Date Picker: 24 Dec 2026]  [Refresh] [+ Gen DCC]│
│  Links: [Bookings & Calendar] [Route Planning →]                           │
├────────────────────────────────────────────────────────────────────────────┤
│ [Slim Clickable KPI Strip — consistent selected-date scope]                │
│  Scheduled | Completed | Pending | Attention Required                      │
│  (Clicking any KPI activates the matching tab & status filter)             │
├────────────────────────────────────────────────────────────────────────────┤
│ [Tabs] (1) Daily Cleaning (DCC)  (2) Other Services  (3) Attention Required│
├────────────────────────────────────────────────────────────────────────────┤
│ Tab 1 — Daily Cleaning (DCC):                                              │
│   Compact DCC Metric Pills (clickable):                                    │
│     Scheduled · Completed · Pending · Company Missed · Customer Unavailable│
│   Compact Read-Only Route Progress Strip (links to /routes to edit)        │
│   Filter Bar: Route | Staff | Status | Search | Date Range toggle (Day/14d)│
│   DCC DataTable: Vehicle · Customer · Route · Assigned/Actual Staff ·      │
│                  Status · Proof/GPS · Completed Time · Next Action         │
│   Row click → DCC Job + Customer Context Drawer (photo, GPS, override)     │
│   Expandable Watchlist: "Customers Requiring Attention" (2+ consec missed) │
│                                                                            │
│ Tab 2 — Other Services:                                                    │
│   Filter Bar: Category | Status | Assignment | Search | Scope (All/Day)    │
│   Jobs DataTable: Customer · Asset · Service · Date & Time · Staff (inline │
│                   Assign button if unassigned!) · Status · Start/End ·     │
│                   Proof/Verify · Quick Action                              │
│   Row click → Service Job + Customer Context Drawer                        │
│   Actions: Assign/Reassign | Reschedule | Verify | Manual Complete |       │
│            Reopen | Cancel (all gated by existing RBAC permissions)        │
│                                                                            │
│ Tab 3 — Attention Required:                                                │
│   Consolidated exception view (NO duplicated DB records, distinct badges): │
│     1. Company Missed DCC Work (click → DCC Drawer)                        │
│     2. Customer Unavailable DCC (strictly separate from Company Missed)    │
│     3. Repeated Missed Cleaning Watchlist (2+ consecutive applicable days) │
│     4. Unassigned DCC Vehicles (read-only count + link to /routes)         │
│     5. Unassigned One-Time Service Jobs (inline Assign Staff button)       │
│     6. Overdue One-Time Service Jobs (past IST date, non-terminal)         │
│     7. Completed Jobs Awaiting Verification (inline Review/Verify)         │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## 5. Shared Customer Context Component (`CustomerContextPanel.jsx`)

Embedded inside **Booking Detail Drawer**, **DCC Job Detail Drawer**, and **Service Job Detail Drawer** (and supports opening the full Customer Profile in `/customers` if needed).

Sections:
1. **Identity & Contact:** Name, primary phone, email, customer code, status badge, primary address + expandable additional service locations.
2. **Registered Assets:** Vehicles (reg no, model, seater, linked location) + Solar sites (panel count, kW, linked location).
3. **Active Packages & Services:** Service/package name, purchase/start/expiry dates, value, total entitlements, completed count, remaining count, contract status — clearly separating recurring DCC cycles from consumable wash/detailing credits.
4. **Assignment Alerts:** `Staff Assigned` (green) | `Assignment Required` (amber) | `Route Not Assigned` (amber) with contextual **Assign Staff** or **Open Route Planning →** action.
5. **Payment Summary & Cash Collection** (gated by `finance.ar.view` / `finance.payment.record`):
   - Total payable / invoiced, amount received (confirmed + pending), outstanding balance, status badge, expandable payment history with method & reference.
   - Contextual **Record Cash Payment** button opening `RecordCashPaymentDialog` (selects authorized active receiving account, payment mode defaulting to Cash, amount, date, reference, notes; submits via `POST /api/v1/finance/payments` with `Idempotency-Key` and never alters booking status client-side).
6. **Expandable History (`<details>`):** Previous/expired packages, previous bookings, service execution history, missed & customer-unavailable events, staff history where recorded.
7. **Contextual Quick Actions (permission-gated):** New Package, Book One-Time Service, Record Payment, Assign Staff, View Full Profile (`/customers?customerId=...`).

---

## 6. Minimal Shared Backend Fixes (Zero Schema Changes, Zero Migrations)

1. **`routes/v1/bookingsRouter.js`**: Fix `GET /api/v1/bookings?category=...` to resolve category using the exact same SQL logic as `bookingsRepo.BOOKING_RESOLVED_CATEGORY_SQL` instead of nonexistent `b.service_category`.
2. **`db/repositories/bookingCalendarPgRepo.js`**: Add `listActiveSlotReservationRows` returning individual active reservation rows (`id, booking_id, slot_time, duration_minutes, buffer_before_minutes, buffer_after_minutes, status, service_id`) and use it in `GET /api/v1/bookings/slots` (leaving existing `listSlotReservations` intact for backwards compatibility with `test_phase2_pg_integration.js`).
3. **`routes/v1/bookingsRouter.js` + `services/specialJobsService.js`**: Guard against **overlapping timed `service_jobs`** for the same staff member when assigning, reassigning, or rescheduling (strictly only when both jobs have concrete `scheduled_time` values and are active/open, preserving compatibility with untimed/flexible jobs).
4. **Read-only Calendar Data (`bookingsRouter.js`)**: Ensure `GET /api/v1/bookings/slots` accepts `staffId` optionally? Actually, `BookingsPage` already fetches `GET /api/v1/bookings/special-jobs`, `GET /api/v1/workforce/staff?status=active`, and `GET /api/v1/workforce/leave-requests?status=approved` — so we can render the complete Staff-Level Calendar with zero new schema or risky endpoints! And we can also expose `closures` in `GET /api/v1/bookings/calendar/date-override` (already exposed!) and fix `closureForm.startDate` in the frontend preview call.
