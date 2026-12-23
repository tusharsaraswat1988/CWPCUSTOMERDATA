# CWP Original Phase 10 — Stage 10.2 Implementation Report
## Complete Core Operational React Admin Modules

**Document ID:** `CWP_PHASE_10_STAGE_10_2_IMPLEMENTATION_REPORT`  
**Phase / Stage:** Original Source of Truth Phase 10 — Stage 10.2  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA`  
**Branch / HEAD:** `feat/phase-1b-financial-integrity` @ `2fc70e3436100ebd8aa1b8e156500d586635a23c`

---

## 1. Executive Summary

Stage 10.2 delivered functional React Admin V2 implementations for the three core operational modules defined in the Phase 10 roadmap, along with Command Centre drill-down query routing and strict backend D-17 role/organizational-scope hardening on `POST /api`:

1. **Bookings & Calendar** (`admin-react/src/modules/BookingsPage.jsx`, route `/bookings`)
2. **Operations & DCC** (`admin-react/src/modules/OperationsPage.jsx`, route `/operations`)
3. **Contracts & Entitlements** (`admin-react/src/modules/ContractsPage.jsx`, route `/contracts`)
4. **Command Centre Drill-Downs** (`admin-react/src/modules/DashboardPage.jsx` + `admin-react/src/lib/drillDown.js`)

With Stage 10.2 complete, **8 of 12** routes in `admin-react/src/shell/routeRegistry.js` now execute natively in React (`dashboard`, `customers`, `leads`, `catalogue`, `pricing`, `bookings`, `operations`, `contracts`), while the remaining 4 modules (`staff`, `finance`, `payroll`, `security`) continue to bridge cleanly to Vanilla Admin V2 without breaking existing operations.

---

## 2. Classification Matrix (Honest Implementation & Persistence Status)

| Feature / Capability | Implementation Classification | Backend Path | Actual Persistence Status |
|---|---|---|---|
| Bookings list, search, status/payment separation, Create/Edit/Pause, Cancel & Settle, Schedule Visit | **Implemented & Locally Verified** | `POST /api` (`getBookings`, `createBooking`, `updateBooking`, `getBookingCancellationPreview`, `cancelAndSettleBooking`, `createServiceJob`, `rescheduleServiceJob`) | **PostgreSQL-backed** (`public.bookings`, `public.booking_addons`, `public.booking_consumables`, `public.service_jobs` on migrations `001`–`048`) |
| Unassigned service job & unassigned DCC vehicle queues | **Implemented & Locally Verified** | `POST /api` (`getSpecialJobs`, `assignSpecialJob`, `getUnassignedDccVehicles`) | **PostgreSQL-backed** (`service_jobs`, `bookings`, `route_stops`) |
| Daily Cleaning (DCC) job list, verification override & job generation | **Implemented & Locally Verified** | `POST /api` (`getDailyCleanReports`, `getDccDailyJobs`, `updateDailyCleanReportStatus`, `generateDccDailyJobs`) | **PostgreSQL-backed** (`public.dcc_daily_jobs`) |
| Non-DCC service jobs (`car_wash`, `solar`, `detailing`), before/after photos, assign/reassign, verify, overdue filter & cancel | **Implemented & Locally Verified** | `POST /api` (`getSpecialJobs`, `assignSpecialJob`, `reassignSpecialJob`, `verifySpecialJob`, `rescheduleServiceJob`, `cancelSpecialJob`) | **PostgreSQL-backed** (`public.service_jobs`) |
| DCC routes & temporary route cover windows | **Implemented & Locally Verified** | `POST /api` (`getAllRoutes`, `getTempRouteAssignments`, `createTempRouteAssignment`, `endTempRouteAssignment`) | **PostgreSQL-backed** (`public.routes`, `public.route_stops`, `public.route_temp_assignments`) |
| Contracts overview, visit-credit balance tracking, watchlist, due consumables, Pause/Resume & customer history | **Implemented & Locally Verified** | `POST /api` (`getBookings`, `getConsumablesWatchlist`, `getDueConsumables`, `getCustomerProfile`, `getCustomerTimeline`, `updateBooking`) | **PostgreSQL-backed** (`public.bookings`, `public.booking_consumables`, `public.booking_addons`) |
| Backend `POST /api` D-17 role + BU/city/zone/route scope enforcement | **Implemented & Locally Verified** | `services/securityPolicyService.js` + `server.js` (`resolvePostApiAdminScope`, `filterRecordsByAdminScope`, `isRecordOutsideAdminScope`) | **PostgreSQL + Session-backed** (`orgAccessRepo.resolveActorScopeFromDb`, `orgScopeService.D17_ROLE_PERMISSIONS`) |
| Command Centre 12-widget filtered drill-downs + BU/City/Zone selector | **Implemented & Locally Verified** | `GET /api/v1/command-centre/*` + `/api/v1/org/*` + `drillDown.js` | **Mixed / Honest** (`001`–`048` PG partial; `/api/v1/org` conditional on `050` tables) |
| React UI end-to-end flows (`LoginGate`, navigation, status badges, drill-downs, `Not Integrated` banners, D-17 guards) | **Implemented & Verified via Mocked Browser E2E** | Headless Chromium against compiled `public/admin-react` + mocked `/api` | **Mocked API in headless browser E2E** (live staging PG integration pending Track B) |
| 15-min slot lock calendar & holiday closures | **Not Integrated (Honest Guard UI)** | `routes/v1/bookingsRouter.js` (`/api/v1/bookings/slots`, `/closures`) | **In-memory only** — **Blocked by Migration `053` DDL & PG repo wiring** |
| Unified `entitlement_accounts` / `entitlement_ledgers` engine | **Not Integrated (Honest Guard UI)** | `routes/v1/catalogueRouter.js` (`/api/v1/catalogue/entitlements/*`) | **In-memory only** — **Blocked by Migration `052` DDL & PG repo wiring** |
| Scheduled Solar AMC visit-tree engine & `dcc_carry_forwards` ledger | **Not Integrated (Honest Guard UI)** | `routes/v1/contractsRouter.js` (`/api/v1/contracts/*`) | **In-memory only** — **Blocked by Migration `054` DDL & PG repo wiring** |

---

## 3. Domain & Policy Preservation Confirmed

- **Bookings vs Payment Status:** `BookingsPage.jsx` displays `status` (`active`, `paused`, `completed`, `cancelled`, `expired`) separately from `payment_status` (`unpaid`, `partial`, `paid`, `overpaid`, `legacy_unverified`) and `total_amount` / `paid_amount` / `due_amount`. Client-side pricing overrides are never submitted on `createBooking`.
- **Distinct Operational Job Statuses:** `OperationsPage.jsx` preserves `auto_generated` (Work Pending), `completed` (Work Completed), `car_not_available` (Customer Unavailable, including legacy `car nhi hai` / `car_not_present` notes), `missed` (Company Missed Work), and `customer_skipped` as distinct states; Non-DCC `service_jobs` keep `completed` (Awaiting Verification), `verified` (Work Verified), `in_progress`, `scheduled`/`assigned`/`enrolled`, and computed `overdue` (`scheduled_date < todayIst` in `Asia/Kolkata`) strictly separated.
- **Contracts & Entitlements (SOT v1.2):** `ContractsPage.jsx` supports multiple assets and multiple active contracts per customer, displays `purchased / consumed / remaining`, separates independent frequency vs validity window (`start_date` -> `end_date`), classifies Car Wash packs as `Visit-Credit Pack (Non-Recurring)` rather than recurring daily subscriptions, and flags add-ons as consumed only when performed and confirmed.
- **IST Timezone Correctness:** All calendar navigation, 7-day rolling strips, overdue comparisons, and date filters use `Asia/Kolkata` (`formatIstDate`, `extractIstDate`, `shiftIstDate`).

---

## 4. Files Created & Modified

### Created
- [`admin-react/src/lib/drillDown.js`](file:///d:/cwp%20customer%20data%20app/admin-react/src/lib/drillDown.js)
- [`admin-react/src/components/OperationalStatePanel.jsx`](file:///d:/cwp%20customer%20data%20app/admin-react/src/components/OperationalStatePanel.jsx)
- [`admin-react/src/modules/BookingsPage.jsx`](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/BookingsPage.jsx)
- [`admin-react/src/modules/OperationsPage.jsx`](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/OperationsPage.jsx)
- [`admin-react/src/modules/ContractsPage.jsx`](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/ContractsPage.jsx)
- [`tests/test_phase10_stage10_2_operational_modules.js`](file:///d:\cwp%20customer%20data%20app\tests\test_phase10_stage10_2_operational_modules.js)
- `docs/roadmap/CWP_PHASE_10_STAGE_10_2_{IMPLEMENTATION_REPORT,TEST_REPORT,API_CONTRACT,IMPLEMENTATION_TIMELINE}.md`

### Modified
- [`services/securityPolicyService.js`](file:///d:/cwp%20customer%20data%20app/services/securityPolicyService.js) — Added D-17 `requiredPermissions` enforcement in `ACTION_POLICY` & `enforcePostApiPolicy`.
- [`server.js`](file:///d:/cwp%20customer%20data%20app/server.js) — Added `resolvePostApiAdminScope`, `filterRecordsByAdminScope`, `isRecordOutsideAdminScope`, explicit `persistenceMode` responses, and `consumables` enrichment in `getCustomerProfile`.
- [`admin-react/src/lib/apiClient.js`](file:///d:/cwp%20customer%20data%20app/admin-react/src/lib/apiClient.js) — Added `extractIstDate`, `shiftIstDate`, `formatIstDateTime`.
- [`admin-react/src/shell/routeRegistry.js`](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/routeRegistry.js) — Switched `bookings`, `operations`, `contracts` to `engine: 'react'` lazy chunks.
- [`admin-react/src/modules/DashboardPage.jsx`](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/DashboardPage.jsx) — Added organizational scope filters and rich query-string drill-downs across all 12 widgets & Manager Alerts.
- [`tests/test_phase8_react_admin.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase8_react_admin.js) & [`tests/test_phase8_browser_e2e.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase8_browser_e2e.js) — Added lazy-chunk, route, drill-down, distinct status, and role restriction assertions.
- Rebuilt Vite production bundle under `public/admin-react/`.

---

## 5. Remaining Dependencies & Exact Next Implementation Task

- **Track B (Separate Workstream — Not Executed Here):** Owner DDL authorization and execution of migrations `049`–`056` plus repository adapter wiring for `/api/v1/catalogue/entitlements/*`, `/api/v1/bookings/slots`, `/api/v1/contracts/*`, `/api/v1/finance/*`, `/api/v1/workforce/*`, `/api/v1/payroll/*`.
- **Vanilla Admin Coexistence:** Preserved 100% (`public/admin-v2/*`, `/admin` unaffected).
- **Exact Next Implementation Task:** **Original Phase 10, Stage 10.3** — Migrate the remaining 4 Admin modules (`Staff & Attendance`, `Finance & Billing`, `Payroll`, `Security & Settings`) to React Admin V2 once corresponding Track B persistence & policy decisions are cleared.
