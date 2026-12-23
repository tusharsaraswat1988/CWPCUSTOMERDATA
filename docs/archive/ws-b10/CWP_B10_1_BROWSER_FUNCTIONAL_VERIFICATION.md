# CWP WS-B10.1 — Browser Functional Verification Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Target URL:** `http://127.0.0.1:3005/admin` (served by `server.js:2982` → `public/admin-react/index.html`)  
**Database Target Verified:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, DB-DEV)  
**Test Account Used:** `test_superadmin`  
**Viewports Tested:** Desktop `1440×900` and Tablet `768×1024`  
**Test Policy:** Strictly non-destructive (confirmation dialogs inspected and cancelled/discarded without mutating financial or customer records)

---

## 1. Test Passes Summary

| Pass | Scope | Host-Verified Origins | Result |
|---|---|---|---|
| **Pass 1 (Pre-Fix Audit)** | Login, Shell, all 14 routes (`1440×900`) + 5 routes (`768×1024`) | `http://127.0.0.1:3005` | Identified 3 uncaught JS `ReferenceError` crashes (`DashboardPage`, `CustomerProfileDrawer`, `RoutesPage`), duplicate pagination (`CustomersPage`), raw UUIDs (`FinancePage`), Vehicle modal leaking Solar AMC (`BookingsPage`), blank status pills (`PayrollAdvancesPanel`), native `window.confirm`/`prompt`, overflow & technical copy leaks. |
| **Pass 2 (Post-Fix Full QA)** | Fresh verification across Login, Shell, Global Search, Notifications, all 14 routes (`1440×900`) + 5 routes (`768×1024`) | `http://127.0.0.1:3005` | Confirmed all crashes, duplicate pagination, Customer names in Finance Ledger, Refunds `CustomerSearchSelector`, Vehicle package filtering, Catalogue/Staff/Payroll React `<Dialog>` confirmations, Reports state reset, and tablet responsive layout fixed. Flagged 4 residual polish items (Global Search customer field mapping, `sanitizeDashboardCopy` closing `)` strip, Solar Price Book subtitle `/api/v1/` text, and intermittent HTTP 500 on `/api/v1/ops/routes`). |
| **Pass 3 (Final Polish Verification)** | Hard reload at `1440×900` after final frontend edits, rebuild (`npm run build:admin`), and clean server restart (`task-437`) | `http://127.0.0.1:3005` | **0 console/page errors**, **0 HTTP ≥400 errors**, Global Search displays real names + plates, Dashboard subtitles preserve `)` & readable labels, Solar Price Book subtitle clean, skip-to-content focusable, `GET /api/v1/ops/routes?activeOnly=false` returns **200 OK**. |

---

## 2. Screen-by-Screen Verification Matrix (Post-Remediation)

| Screen / Route | Loads Cleanly | Primary & Secondary Controls Verified | Classification | Evidence Screenshot(s) |
|---|---|---|---|---|
| **Login Gate** (`/admin`) | Pass (200) | Username placeholder (`Enter your username`), password reveal toggle, dynamic math security challenge (`POST /api/v1/auth/admin/captcha`), `Sign In` submit, `Public Website` link | **Working** | `step_114_shot_3_login_1440.png` |
| **Global Shell** | Pass | Skip-to-content (`a[href="#main-content"]` visible on `Tab` focus at `x:12, y:12`), collapsible sidebar, Global Search (`Ctrl+K`, query `9822` resolves `B5D_1797922030740_0712_Customer · 9822032051 · UP652289, UP662410, UP672518` & `B5C Cust cc4 · 9822539760 · UP16B5CCC487`), Notifications Drawer (`Mark Read`, `Mark All Read`, `Refresh`), footer (`CWP Operations · IST`, `Public Site`) | **Working** | `step_150_shot_1_polish_dashboard_1440.png`, `step_152_shot_1_polish_global_search_9822.png` |
| **Dashboard** (`/admin/dashboard`) | Pass (0 crashes) | 12 live operational cards load cleanly; readable subtitles with intact parentheses `(IST)`, `(non-DCC)`, `(exclude vs reschedule)`, `(7/14/30d)` and `customer unavailable vs customer skipped`; date/scope filters work | **Working** | `step_114_shot_1_dashboard_1440.png`, `step_160_shot_1_polish_dashboard_clean_1440.png`, `step_110_shot_1_tablet_dashboard.png` |
| **Customers** (`/admin/customers`) | Pass | Single H1 (`Customers & Assets`), single pagination bar (`Showing page 1 of 1 · 40 total customer(s)`), search/filters work, **Customer Profile Drawer** opens cleanly across all 8 tabs with 0 crashes; horizontal scroll container works at `1440×900` & `768×1024` (note: with sidebar expanded at `1440px`, `Archive` uses horizontal table scroll) | **Working** | `step_114_shot_2_customers_1440.png`, `step_132_shot_1_customer_profile_drawer_loaded_1440.png`, `step_110_shot_2_tablet_customers.png` |
| **Leads** (`/admin/leads`) | Pass | Loads pipeline table, merged Stage/Status filter (`New`, `Contacted`, `Quoted`, `Follow-up`, `Won`, `Lost`), accessible icon button `aria-label`s | **Working** | `step_106_shot_1_leads_page.png` |
| **Catalogue** (`/admin/catalogue`) | Pass | Services/Add-ons & Versions tabs load; `Retire` opens styled React `<Dialog>` (`Retire Service?`, cancelled safely) | **Working** | `step_100_shot_3_catalogue_retire_dialog.png` |
| **Pricing & Packages** (`/admin/pricing`) | Pass | Single-row tabs; Packages Quote Calculator computes `[TEST] DCC Monthly Standard` (`Base Amount · ₹1,200.00 · Total Payable · ₹1,200.00`); Solar Price Book tester renders inline server message when solar tiers are unconfigured (`No active solar pricing tiers configured`, `SOLAR_TIERS_MISSING`); zero `B2 Feature Flags` or `/api/v1/` text | **Working** (Solar quote tiers **Blocked by business policy** `D-01/D-02/D-19/D-20`) | `step_100_shot_2_pricing_loaded.png` |
| **Contracts** (`/admin/contracts`) | Pass | All 4 tabs load cleanly; zero `/api/v1/` or `canonical` or `booking_consumables` copy leaks | **Working** | `step_100_shot_1_contracts_loaded.png` |
| **Bookings** (`/admin/bookings`) | Pass | Create Booking modal excludes Solar AMC (`[TEST] Solar AMC B6 E2E`) when `Vehicle` is selected and includes it when `Solar Installation` is selected; Operational Calendar & Operating Hours tabs load with clean copy | **Working** | `step_96_shot_1_bookings_list.png`, `step_96_shot_2_bookings_calendar_hours.png`, `step_96_shot_3_bookings_create_modal.png`, `step_110_shot_3_tablet_bookings.png` |
| **Routes** (`/admin/routes`) | Pass | Zero `restRequest` errors; `GET /api/v1/ops/routes?activeOnly=false` returns **200 OK** with routes data (`[{"id":"7f2e2ecd-9eda-4767-829b-44a61bd2ac58",...}]`) and `/unassigned-vehicles` returns **200 OK** | **Working** | `step_94_shot_1_routes_clean.png`, `step_156_shot_1_polish_routes_1440.png` |
| **Operations** (`/admin/operations`) | Pass | All 4 tabs load cleanly; zero `dcc_daily_jobs` or schema jargon | **Working** | `step_106_shot_2_operations_page.png` |
| **Staff** (`/admin/staff`) | Pass | All 7 tabs fit on 1 horizontal row (`y=444` desktop, `allTabsSameY: true` on tablet); editing a field in `Add New Staff Member` & closing triggers styled `Discard Unsaved Changes?` React `<Dialog>` (discarded cleanly); Roster & Training uses readable labels | **Working** | `step_104_shot_2_staff_main.png`, `step_104_shot_3_staff_unsaved_dialog.png`, `step_110_shot_5_tablet_staff.png` |
| **Finance** (`/admin/finance`) | Pass | Payment Ledger & Verification Queue show resolved `customer_name` instead of raw UUIDs; `Invoices & Refunds` uses `CustomerSearchSelector` (`Search by name, phone, code, vehicle reg, or Hindi name...`); zero `v_payments_effective` / policy codes | **Working** (Taxable GST & Non-superadmin Refunds **Blocked by business policy** `D-12`/`D-13`) | `step_104_shot_1_finance_ledger.png`, `step_102_shot_1_finance_refunds.png`, `step_110_shot_4_tablet_finance.png` |
| **Payroll** (`/admin/payroll`) | Pass | Runs tab shows 5 runs; `Reverse` opens styled React `<Dialog>` (`Reverse Payroll Run`, cancelled cleanly). Advances tab loads cleanly (`0` advance rows in DB-DEV fixture; status pill fix verified in JSX & empty state) | **Working** (`0` DB-DEV advance fixtures; Fuel Claims **Blocked by business policy** `D-10`) | `step_102_shot_2_payroll_runs.png`, `step_102_shot_3_payroll_advances.png` |
| **Security & Settings** (`/admin/security`) | Pass | All 5 tabs load cleanly; opaque session/device refs work; zero `D-17`/`Opaque Refs`/`.env`/`/api/v1/` jargon | **Working** (Admin user CRUD **Not applicable / .env-managed by design**) | `step_106_shot_3_security_page.png` |
| **Reports** (`/admin/reports`) | Pass | Single H1 (`Reports & Exports`); empty state aligns with `Preview Report` button; switching reports (`Customer Directory` → `Bookings Register`) clears stale rows and export banner cleanly | **Working** | `step_106_shot_4_reports_preview1.png`, `step_106_shot_5_reports_after_switch.png` |

---

## 3. Console & Network Diagnostics (Final Verification State)

- **Console / Page Errors (`Pass 2` & `Pass 3`):** `0` uncaught JS exceptions or React render crashes across all 14 routes and 5 tablet checks.
- **Network Responses (`Pass 3` Final Clean Pass):** `0` failed requests (`HTTP >= 400`).
- **Intentional Policy / Pre-Auth Responses Seen During Exploratory Tests (`Pass 2`):**
  - `GET /api/v1/auth/session` → `401` (expected initial check on Login Gate prior to authentication).
  - `POST /api/v1/catalogue/pricing/quote` → `400 SOLAR_TIERS_MISSING` (`No active solar pricing tiers configured`, intentional fail-closed `D-01/D-02/D-19/D-20` guard tested via Solar Price Book quote tester).
  - `GET /api/admin-realtime-stream` → `net::ERR_ABORTED` on route reload (standard SSE teardown on navigation).

---

## 4. Artifact Evidence Directory

Screenshots stored in:  
`C:\Users\ishit\.gemini\antigravity\brain\47cea96c-b788-4b83-8008-b7ad66fb46ca\browser_sandbox\screenshots\`

Key post-remediation & final-polish captures:
- Login (`1440×900`): `step_114_shot_3_login_1440.png`
- Skip link & Dashboard (`1440×900`): `step_150_shot_1_polish_dashboard_1440.png`, `step_160_shot_1_polish_dashboard_clean_1440.png`
- Global Search (`1440×900`): `step_152_shot_1_polish_global_search_9822.png`
- Customers & Profile Drawer (`1440×900`): `step_114_shot_2_customers_1440.png`, `step_132_shot_1_customer_profile_drawer_loaded_1440.png`
- Routes (`1440×900`): `step_156_shot_1_polish_routes_1440.png`
- Bookings (`1440×900`): `step_96_shot_1_bookings_list.png`, `step_96_shot_2_bookings_calendar_hours.png`, `step_96_shot_3_bookings_create_modal.png`
- Pricing, Catalogue, Contracts (`1440×900`): `step_100_shot_1_contracts_loaded.png`, `step_100_shot_2_pricing_loaded.png`, `step_100_shot_3_catalogue_retire_dialog.png`
- Finance & Payroll (`1440×900`): `step_104_shot_1_finance_ledger.png`, `step_102_shot_1_finance_refunds.png`, `step_102_shot_2_payroll_runs.png`, `step_102_shot_3_payroll_advances.png`
- Staff, Leads, Operations, Security, Reports (`1440×900`): `step_104_shot_2_staff_main.png`, `step_104_shot_3_staff_unsaved_dialog.png`, `step_106_shot_1_leads_page.png`, `step_106_shot_2_operations_page.png`, `step_106_shot_3_security_page.png`, `step_106_shot_4_reports_preview1.png`, `step_106_shot_5_reports_after_switch.png`
- Tablet (`768×1024`): `step_110_shot_1_tablet_dashboard.png`, `step_110_shot_2_tablet_customers.png`, `step_110_shot_3_tablet_bookings.png`, `step_110_shot_4_tablet_finance.png`, `step_110_shot_5_tablet_staff.png`
