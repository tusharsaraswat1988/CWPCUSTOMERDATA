# CWP Admin — UX & QA Verification Report

**Verification Date:** 2026-12-24 (IST)  
**Environment:** Authorized development workspace (`ep-weathered-frost-bi6gwflo`, `neondb`) — **no production access, deployment, migration, commit, or push performed.**

---

## 1. Build Verification

- **`npm run build:admin`** (`vite build --config vite.config.js`): **PASS** (`3.11s`, 2,399 modules transformed, zero errors).
  - Clean code-split output under `public/admin-react/assets/` including shared `CustomerContextPanel`, `BookingsPage`, `OperationsPage`, and `RoutesPage` chunks.

---

## 2. Backend & Unit Test Verification

| Test Suite | Result | Notes |
|---|---|---|
| `node tests/test_phase4_booking_calendar_slots.js` | **PASS (5/5)** | Calendar, slot capacity (8), unified booking lifecycle, DCC recurrence, BU/city isolation. |
| `node tests/test_global_operating_hours_0600_2000_qa.js` | **PASS (14/14)** | Mon–Sun 06:00–20:00 default, overrides, full/partial closures, duration/buffers, scope isolation, interval overlap. |
| `node tests/test_b7_b1_canonical_decoupling.js` | **PASS (7/7)** | Zero `opsBridge`/`authBridge`, canonical `/api/v1/*` bookings & special jobs endpoints, RBAC/BU scope. |
| `node tests/test_operating_calendar_qa.js` | **PASS (4/4 unit)** / DB skipped | Pure unit checks passed; DB-writing section safely blocked without explicit `TEST_DATABASE_URL` env override. |
| Targeted Backend Fix Verification (`verify_backend_fixes.js`) | **PASS (3/3)** | (1) `listActiveSlotReservationRows` + `computeAvailableSlotsFromDb` marks overlapping `12:00`, `12:30`, `13:00` unavailable while keeping `13:30` free; (2) `GET /api/v1/bookings?category=dcc` never queries nonexistent `b.service_category`; (3) `assignSpecialJob` rejects overlapping timed assignment with `409 STAFF_TIME_CONFLICT`. |
| `node tests/test_phase10_stage10_2_operational_modules.js` | **PARTIAL (1–2 PASS, 3 pre-existing FAIL)** | Assertions 1 & 2 (drill-down utils, IST math, `classifyDccStatus`, `classifyServiceJobStatus`) **PASS**. Assertion 3 fails on retired legacy `POST /api` action `getDailyCleanReports` (pre-existing B7-C retirement test; untouched). |

---

## 3. Chromium Visual & Interactive QA (Playwright against `public/admin-react`)

**Note on Live Authenticated Browser Pane:** An initial live browser subagent audit hit the Admin Portal login gate (`GET /api/v1/auth/session` returned HTTP `401 Unauthorized`). Per credential-hygiene policy, credentials were not guessed or bypassed. Visual and interactive verification below ran in headless Chromium against the **compiled production bundle (`public/admin-react`)** served with realistic `/api/v1/*` fixtures matching canonical response shapes.

| # | Check | Status |
|---|---|---|
| 1 | Bookings Registry loads cleanly with compact header, clickable KPI strip, filters & table | **PASS** |
| 2 | Booking row opens Detail Drawer with complete `CustomerContextPanel` (contact, addresses, assets, active packages, payment summary, single **Record Cash Payment** button, expandable history) | **PASS** |
| 3 | New Booking Modal separates **Flow A: New Package / Subscription** and **Flow B: One-Time Service Booking** with duplicate-plan guidance | **PASS** |
| 4 | Calendar tab renders staff-level Day Timeline showing `Available`, `Booked: Neha Verma (12:30–13:30)`, `On Approved Leave`, unassigned appointment alert, and read-only Recurring DCC Routes strip | **PASS** |
| 5 | Time Slots tab renders real slot availability (including `Full` slot at 12:30 PM), zero fabricated slots, no misleading drill-down date banner, and collapsible Operating Hours/Holidays settings | **PASS** |
| 6 | Operations DCC tab renders compact Today toolbar, clickable KPI strip, distinct status pills, GPS/proof columns, **Customers Requiring Attention** 2-day missed watchlist (strictly separate from Customer Unavailable), read-only route progress strip, and zero duplicate Temp Cover button | **PASS** |
| 7 | Operations Other Services tab renders inline **Assign Staff** button on unassigned jobs, compact `In / Out` IST timestamps, and `Verify` button | **PASS** |
| 8 | Operations Attention Required tab consolidates Company Missed, Customer Unavailable, Repeated Missed Watchlist, Unassigned One-Time Jobs, Overdue/Awaiting Verification, and Unassigned DCC Vehicles link to `/routes` | **PASS** |
| 9 | Routes Page owns **Active Temporary Route Cover** card and **Assign Temp Cover** action | **PASS** |
| 10 | **RBAC check:** `supervisor` role (without `finance.payment.record`) cannot see **Record Cash Payment** button | **PASS** |
| 11 | Zero browser console errors and zero uncaught page errors | **PASS** |

### Screenshots Captured & Visually Inspected
All screenshots were generated under the conversation artifact folder (`qa_shots/`):
- `01_bookings_registry.png` — Bookings Registry
- `02_booking_customer_context_drawer.png` — Booking Detail + Customer Context Drawer
- `03_new_booking_step0.png` — New Booking Step 0 workflow picker
- `04_new_booking_onetime.png` — One-Time Service booking flow
- `05_calendar_staff_day.png` — Staff-level Day Timeline Calendar
- `06_time_slots.png` — Real Time Slots + collapsed Operating Settings
- `07_time_slots_settings_expanded.png` — Expanded Operating Settings
- `08_operations_dcc.png` — Daily Cleaning (DCC) + Watchlist
- `09_operations_other_services.png` — Other Services with inline Assign/Verify
- `10_operations_attention.png` — Attention Required exceptions view
- `11_routes_temp_cover.png` — Route Planning with Temporary Route Cover

---

## 4. Visual Polish Tweaks Applied After First Screenshot Review
1. Removed duplicate `Record Cash Payment` button in `CustomerContextPanel` (kept one crisp primary button in Payment Summary when `canViewFinance` is true, or in Quick Actions if finance summary isn't visible).
2. Capitalized booking status badge in the Booking Detail Drawer.
3. Scoped `DrillDownScopeBanner` to real drill-down filters (removed Calendar's own current `date` from triggering a filter banner on Time Slots).
4. Added `whitespace-nowrap` to status badges and action buttons in Bookings and Operations tables.
5. Shortened `Start / Finish` timestamps in Operations Other Services (`In: 23 Dec 2026 · 10:05 AM` / `Out: 23 Dec 2026 · 11:00 AM`) and shortened `Review & Verify` button to `Verify` so every column fits crisply at 1440×900.
6. Added minimum bar width (`58px`) on short timed appointment blocks inside `StaffCalendarView` so `12:30` displays cleanly without awkward ellipsis.

---

## 5. Known Backend / Test Limitations (Explicitly Documented)
1. **Live Authenticated DB Testing Pending User Sign-In:** The dev database (`ep-weathered-frost-bi6gwflo`) currently has `0` bookings and `0` `service_jobs` (`4` `dcc_daily_jobs`, `8` active routes, `78` customers, `31` active staff, `54` payments). Full live end-to-end mutation QA (creating bookings, recording cash payments, verifying real DB slot reservation conflicts) should be run in the authenticated Admin Portal against dev data once signed in.
2. **Per-Staff DB Slot Table:** `public.slot_reservations` has **no `staff_id` column** and no per-staff custom hours table exists. Area-level capacity is enforced by `slot_reservations`; staff-level time occupancy is rendered from `service_jobs` + `leave_requests` + `operating_hours`/`operational_closures` and guarded by `assertNoStaffTimeOverlap` in `specialJobsService.js`. A future owner-approved migration would be required if DB-level exclusion constraints per staff member are desired.
3. **14-Day Missed Watchlist Scaling:** `computeRepeatedMissedWatchlist` reads a 14-day window via `GET /api/v1/ops/dcc/reports?limit=2000`. At very large daily fleet volumes (>140 active vehicles/day), a dedicated server-side SQL aggregation endpoint is recommended.
4. **Pre-existing Legacy Test Failure:** `tests/test_phase10_stage10_2_operational_modules.js` fails assertion 3 because it still exercises the retired legacy `POST /api` action `getDailyCleanReports`.
5. **Minor Filter Select Width on 1440px:** In `01_bookings_registry.png`, the compact `Staff` filter inside the 2-column sub-grid slightly truncates `"All Assignments"` to `"All Assignme"` at 1440px; functionality is unaffected.

---

## 6. Safety Confirmation
- **Production DB (`.env.prod*`):** Never opened, read, or touched.
- **Railway / Google Sheets:** Never deployed or modified.
- **Migrations / Schema:** Zero migrations created or executed; zero schema changes.
- **Git:** No `commit`, `push`, `tag`, `stash`, `reset`, or `checkout --` executed.
