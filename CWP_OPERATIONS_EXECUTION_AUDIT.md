# CWP Admin — Operations & Execution Forensic Audit

**Audit Date:** 2026-12-24 (IST)  
**Scope:** `/admin/operations` (`OperationsPage.jsx`), `/admin/routes` (`RoutesPage.jsx`), DCC APIs (`routes/v1/opsRouter.js`, `db/repositories/dccDailyJobsRepo.js`), and non-DCC Service Job APIs (`routes/v1/bookingsRouter.js`, `services/specialJobsService.js`, `db/repositories/serviceJobsRepo.js`).  
**Mode:** Read-only code, API, schema, and dev database aggregate audit.

---

## 1. Browser Audit Note

Headless browser navigation to `http://localhost:3005/admin/operations` and `/admin/routes` stopped at the **CWP Admin Portal** login screen (`401 Unauthorized` on `/api/v1/auth/session`). Full forensic analysis was completed from source code, route handlers, repository queries, and read-only dev DB metadata/aggregates (`ep-weathered-frost-bi6gwflo`).

---

## 2. Existing Frontend Architecture & Component Inventory

| Module | File | Current Role |
|---|---|---|
| Operations & Execution | `admin-react/src/modules/OperationsPage.jsx` (1,607 lines) | 4 tabs: `Daily Cleaning (DCC)`, `Other Service Jobs`, `Exceptions & Overdue`, `Routes & Temp Cover` |
| Route Planning | `admin-react/src/modules/RoutesPage.jsx` (762 lines) | Permanent DCC routes, primary cleaner assignment, stop sequencer, unassigned DCC vehicles queue — **links back to Operations for Temporary Cover!** |
| Shared Route Queries | `admin-react/src/lib/useOpsRoutesQueries.js` | Shared hooks for `/api/v1/ops/routes` and `/api/v1/ops/routes/unassigned-vehicles` |

### Live Dev DB Snapshot (Aggregates Only)
- `dcc_daily_jobs`: 4 records across `2026-12-20` to `2026-12-21` (`completed`: 1, `auto_generated`: 1, `car_not_available`: 1, `missed`: 1)
- `service_jobs`: 0 records currently in dev DB
- `routes`: 8 active routes
- `operational_closures`: 1 active holiday (`2026-12-25` IST)

---

## 3. Workflow & Execution Model Audit

### A. Daily Cleaning (DCC)
- **Canonical statuses (`dcc_daily_jobs.status`):**
  - `auto_generated` → Work Pending
  - `completed` → Work Completed
  - `car_not_available` → Customer Unavailable (Car Not Present)
  - `customer_skipped` → Customer Skipped
  - `missed` → Company Missed Work
  - `cancelled` → Cancelled
- **Key strengths preserved:** Backend strictly keeps `missed` (company fault) distinct from `car_not_available` (customer fault). `updateStatusByAdmin` requires mandatory reason for cancellation/overrides.
- **Gaps identified:**
  1. **Default date window is entire month (`YYYY-MM-01` to today)** instead of **Today (IST)** — makes it hard to immediately answer "What work is scheduled today?"!
  2. **No Previous / Today / Next day toolbar** at the top of the dashboard.
  3. **KPI cards are not clickable** — cannot click "Company Missed" or "Pending" to immediately filter down to the corresponding rows.
  4. **No multi-day consecutive missed cleaning watchlist ("Customers Requiring Attention")** — owner has no way to spot vehicles missing 2+ consecutive applicable service days without manually scanning rows.
  5. **DCC Detail Drawer lacks Customer Context** — shows only basic registration, route, staff, photo, GPS, and override form; no customer phone, address, active package, completed vs remaining entitlements, cleaning history, or payment status.
  6. **Missing GPS & Punch clarity** — table doesn't clearly show GPS verification badge alongside photo proof and completion time.
  7. **No inline daily route progress summary** — owner can't see how each route is progressing today (e.g., 12/15 completed, 2 pending, 1 missed).

### B. Other Services (Non-DCC Jobs)
- **Canonical statuses (`service_jobs.status`):** `scheduled` → `assigned` → `enrolled` → `in_progress` → `completed` (awaiting verification) → `verified` | `cancelled`.
- **Strengths preserved:** Uses a completely separate execution model from DCC (no DCC auto-generation mixed in), supports assign, reassign, reschedule, manual complete override (with mandatory reason), verify, reopen, and cancel.
- **Gaps identified:**
  1. **No inline contextual `Assign Staff` button** on unassigned job rows — owner must click the row, open drawer, then click another button to open a modal!
  2. **Missing Start / Completion timestamps & proof indicators** in the table — table only shows Customer, Category & Date, Status, Staff.
  3. **Service Job Detail Drawer lacks Customer Context** (no active package, entitlements, payment status, or customer service history).
  4. **No Reschedule action** inside the Operations Service Job Detail Drawer (exists in `BookingsPage` only!).
  5. **Status labels use technical phrasing** (e.g., `enrolled` shown raw; `scheduled` labeled `Work Pending (Unassigned)` even if a staff member is assigned).

### C. Exceptions & Overdue (`Attention Required`)
- Currently separates `Company Missed`, `Customer Unavailable`, and `Overdue Non-DCC`, **but omits:**
  - Repeated missed DCC service (multi-day consecutive watchlist)
  - Unassigned DCC vehicles (referencing `/admin/routes`)
  - Unassigned one-time service jobs
  - Completed one-time jobs awaiting owner verification
- Clicking a KPI at the top does not jump to the relevant filtered list.

---

## 4. Duplicate Route Planning Findings

| Capability | `/admin/operations?tab=routes` | `/admin/routes` | Authoritative Owner |
|---|---|---|---|
| Create / edit permanent route | No | Yes | `/admin/routes` |
| Assign primary cleaner | Read-only | Yes | `/admin/routes` |
| Sequence / remove vehicle stops | No | Yes | `/admin/routes` |
| Unassigned DCC vehicles queue | Read-only badge | Yes (Add Stop) | `/admin/routes` |
| **Temporary Route Cover** | **Yes (Create & End cover!)** | **No (links back to Operations!)** | **Should be `/admin/routes`** |

**Conclusion:** Route Management responsibilities are split backwards between Operations and Route Planning! Per Section 8 of the mandate, **Temporary Route Cover management must live in `/admin/routes`**, and Operations should show only **read-only daily route progress** with a direct link to `/admin/routes` for any route/cover changes.

---

## 5. UI Usability & Whitespace Audit

1. **Top vertical stack before data table:** AdminShell header (`56px`) + page title block (`~68px`) + persistence/action row (`~44px`) + 5 tall `KpiCard`s (`~110px` with `p-4`, `text-2xl`, `w-10 h-10` icon) + `Tabs` (`~46px`) + `Card` header (`~72px`) + 2-row filter grid (`~136px`) = **`~532px` consumed before row 1 of the data table appears!** On a `768px` laptop screen, only ~2–3 table rows fit above the fold.
2. **Inconsistent status terminology & colors:** `auto_generated` vs `Work Pending`, `enrolled` shown untranslated, mixed `danger`/`warning`/`neutral` tones without uniform business semantics.
3. **Oversized empty states & redundant subtitles** inside nested `Card` containers.
4. **No quick refresh button** on the Operations header toolbar.

---

## 6. Consecutive Missed Cleaning Calculation Rules

To compute **Customers Requiring Attention** accurately without inventing fake misses:
1. Fetch a rolling lookback window (e.g., 14–21 days ending at `selectedDate` IST) of `dcc_daily_jobs` per vehicle.
2. Exclude non-applicable dates:
   - Dates where a full-day `operational_closure` applies (excluding `is_special_working_day`).
   - Days marked as `weekly_off_days` (or not in `working_days`) from `operating_hours`.
   - Jobs with status `cancelled`.
   - For `alternate` frequency jobs, only dates with an actual generated job record count.
3. Walk backwards from `selectedDate` through the vehicle's chronological applicable service days:
   - Count consecutive `missed` (**Company Missed**) days separately from `car_not_available` (**Customer Unavailable**) days.
   - **Stop** the streak as soon as a `completed` day is encountered.
   - **Never merge** `missed` with `car_not_available` or `customer_skipped`.
4. Surface any vehicle with **≥ 2 consecutive missed days** (or ≥ 2 consecutive customer-unavailable days tagged separately) with: Customer, Vehicle, Route, Assigned Staff, Last Completed Date, Consecutive Applicable Missed Days, Reason/Notes, and Recommended Action (`Follow Up / Reassign via Route Planning`).
5. **Backend data limitation:** Because `GET /api/v1/ops/dcc/reports` defaults to a date range passed by the caller, fetching a 14-day lookback window via `GET /api/v1/ops/dcc/reports?startDate=<selected-14d>&endDate=<selected>&limit=2000` works cleanly with zero backend changes, while noting that at very large fleet scale (>2,000 rows/14d) a dedicated server-side SQL aggregation endpoint would be preferable.
