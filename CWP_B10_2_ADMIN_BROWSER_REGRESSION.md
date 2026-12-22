# CWP WS-B10.2 — Final Admin Browser Regression Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**URL:** `http://127.0.0.1:3005/admin` (served by `server.js:2982` → `public/admin-react/index.html`)  
**Host-Verified Origins:** `http://127.0.0.1:3005` (`blocked_origins: none`)  
**Viewports:** Desktop `1440×900` and Tablet `768×1024`

---

## 1. Functional & Visual Verification Results

1. **Login & Session Persistence (`PASS`):** Signed in with `test_superadmin`, verified `page.reload()` preserves authenticated session across `/admin/*` routes.
2. **Navigation & Global Search (`PASS`):** All 14 registered Admin routes (`/dashboard`, `/reports`, `/customers`, `/leads`, `/catalogue`, `/pricing`, `/contracts`, `/bookings`, `/routes`, `/operations`, `/staff`, `/finance`, `/payroll`, `/security`) load cleanly; `Ctrl+K` Global Search for `9822` returns named customers + vehicle plates (`B5D_1797922030740_0712_Customer`, `B5C Cust cc4`).
3. **Finance & Customer Selector (`PASS`):** Payment Ledger displays customer names (`13` rows); Verification Queue loads cleanly (`0` pending); Invoices & Refunds renders `CustomerSearchSelector` and returns matching customers on `9822`.
4. **Bookings & Calendar (`PASS`):** Bookings list loads; Create Booking modal excludes `[TEST] Solar AMC B6 E2E` under `Vehicle` and includes it under `Solar Installation`; Operational Calendar & Operating Hours tabs switch cleanly.
5. **Operations & Route Management (`PASS`):** All 4 Operations tabs switch cleanly; `/admin/routes` loads with `GET /api/v1/ops/routes?activeOnly=false` returning `200 OK`.
6. **Staff, Workforce, Payroll & Permissions (`PASS` — 1 Defect Found & Fixed):**
   - `/admin/staff` renders all 7 tabs on 1 horizontal line; Roster & Training loads cleanly.
   - `/admin/payroll` Runs (`5` runs) & Access Matrix load cleanly.
   - **Defect Caught & Fixed:** On `Advances & Policy`, both `Staff Member` dropdowns initially listed `"undefined ()"` due to camelCase `/api/v1/workforce/staff` fields (`fullName`, `staffCode`, `dbId`). Fixed in `PayrollAdvancesPanel.jsx`, rebuilt (`npm run build:admin`), and re-verified in Chromium: all `15` staff members now render as `Name (Code)` with `0` `"undefined ()"` options (`step_223_shot_1_payroll_advances_staff_dropdowns.png`).
   - `/admin/security` Org Scope and Role Matrix load cleanly.
7. **Reports & Export (`PASS`):** Previewed `Customer Directory` (`20` rows), switched to `Bookings Register` (confirmed stale rows cleared immediately to `0`), previewed `Bookings Register` cleanly.
8. **Dialogs, Forms, Empty/Error States (`PASS`):** Catalogue `Retire Service?` `<Dialog>` opens & cancels cleanly; Staff `Discard Unsaved Changes?` `<Dialog>` opens & discards cleanly; Solar Price Book quote tester displays `[SOLAR_TIERS_MISSING] No active solar pricing tiers configured` inline on intentional `400`.
9. **Desktop `1440×900` & Tablet `768×1024` (`PASS`):** Zero page-level horizontal overflow; single-row scrollable tab bars (`uniqueTabRows: 1` on Bookings, Finance, Staff); horizontally scrollable tables (`step_214_shot_1_tablet_dashboard.png` .. `step_214_shot_5_tablet_staff.png`).
10. **Console & Network Errors:** **0** console/uncaught page errors across the entire regression pass; **0** unexpected `4xx`/`5xx` HTTP responses (only expected pre-login `401 /api/v1/auth/session` and intentional negative test `400 SOLAR_TIERS_MISSING`).
