# CWP Post-Deployment Production Verification Report (Phase L)

**Document ID:** `CWP_POST_DEPLOYMENT_VERIFICATION`  
**Verified At (`Asia/Kolkata`):** `2026-12-16 19:23 +05:30` (`2026-12-16T13:53:18Z`)  
**Production URL:** `https://cwpdetailers.in`  
**Active Railway Deployment:** `8e03f3c8-3675-42e1-949f-97387bb8af78` (`SUCCESS`)  
**Preserved Rollback Target:** `ca290b64-a4cf-4315-8b13-018a922d11d5` (`REMOVED` / `can roll back` in Railway)  
**Production Database:** New Neon PostgreSQL (`neondb`, `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`, Migrations `001`–`058`)  
**Verification Method:** HTTP endpoint/redirect header checks + Authenticated Read-Only Browser Audit (`browser` subagent `f37c2230-b37b-407d-8ef0-077af5ca27d0`, zero database mutations)

---

## 1. Railway Deployment & Startup Verification

From `railway_mcp` (`get-status`, `list-deployments`, `get-logs` for `8e03f3c8-3675-42e1-949f-97387bb8af78`):
- Image build & container startup completed with status **`SUCCESS`**; pending staged work: `0`.
- Startup logs verified:
  - Migrations `001`–`058` verified (`ALL MIGRATIONS COMPLETED SUCCESSFULLY`).
  - `[OK] Environment: PRODUCTION`, `[OK] Database: neondb (NEON_POOLED | PRODUCTION)`.
  - `[OK] Cloudinary Status: Connected`, `[OK] Admin Password: Configured`.
  - `[Scheduler] DCC startup catch-up complete (expired=0, reconciledStops=0, purgedJobs=0, generated=8)`.

---

## 2. HTTP Route, Redirect, Manifest & Service Worker Checks (`https://cwpdetailers.in`)

| Route / Path | HTTP Status | Observed Headers / Response | Outcome |
|---|---|---|---|
| `/health` | `200` | Healthy | **PASS** |
| `/admin`, `/admin/` | `200` | Opens React Admin (`CWP Admin — Operations Portal` -> `/admin/dashboard`) | **PASS** |
| `/admin/react/dashboard` | `302` | `Location: /admin/dashboard` | **PASS** |
| `/admin-v2/index.html`, `/admin-v2/js/v2-auth.js` | `302` | `Location: /admin` (legacy static HTML/JS blocked) | **PASS** |
| `/admin/does-not-exist-check` | `200` (SPA) | Renders explicit `404 — Admin Page Not Found` view | **PASS** |
| `/staff`, `/staff/` | `200` | Opens React Staff PWA (`CWP Staff Login`) cleanly | **PASS** |
| `/staff/react/today` | `302` | `Location: /staff/today` | **PASS** |
| `/staff/manifest.json` | `200` | Served from `public/staff-react/manifest.json` (`start_url: "/staff"`, `scope: "/staff"`) | **PASS** |
| `/staff/sw.js` | `200` | `Service-Worker-Allowed: /staff` | **PASS** |
| `/non-existent-postdeploy-check` | `404` | Explicit `404 — Page Not Found` HTML (no `Index.html` fallback) | **PASS** |
| `/api/does-not-exist-check` | `404` | Unshadowed JSON `404` | **PASS** |
| `/` | `200` | Public customer homepage renders cleanly | **PASS** |

---

## 3. Authenticated Admin V2 Browser Verification (Zero Mutations)

All 12 Admin routes loaded cleanly after browser `reload()` with **0 console errors** and **0 HTTP `5xx` responses**:

- **Command Centre (`/admin/dashboard`):**
  - Shell branding shows `CWP Detailers · Operations Portal` and `Live Operations`; zero `REACT` badge, zero `Classic Admin V2` footer switch, zero stale `Stage 10.2` notice.
  - Readiness banner: **`Production Live · PostgreSQL Active (Migrations 001–058)`** — `12 Live · 0 Partial · 0 Not Integrated · 0 Restricted`.
  - Priority Manager Action Inbox: `3 Active Alert(s)` (`2` unassigned jobs, `2` overdue non-DCC jobs before `2026-12-16`, `1` vehicle `Car Not Available >= 2 days`).
  - Widget #1 (`Today's DCC Expected Work`): `44` scheduled, `32` completed, `8` pending, `4 / 0` car not avail / missed.
  - Widget #7 (`Staff Attendance`): `4` crew, `2 / 1` checked in / out, `2 / 0` unlogged / outside GPS.
  - Widget #8 (`Closures & Schedule Conflicts`) & Widget #9 (`Upcoming Solar AMC Visits`): Metric tiles render cleanly (`0` closures/working days/reserved slots; `0` active solar contracts/visits).
  - Widget #10 (`Expiring Packages, Contracts & Entitlements`): Active Bookings `47`, Low-Credit Entitlements `0` (`Active (<=1 credit)` — no `052/054 pending` label).
  - Widget #11 (`Unpaid Dues & Payment Verification`): Pending Verification `₹0.00`, Active Booking Dues `₹66,200.00` (`44 booking(s)`), Confirmed Collections `₹1,600.00`, Overdue GST Invoices `0` (no `055 pending` label).
  - Global Search dialog opened cleanly from `Open global search` and closed on `Escape`.
- **Customers (`/admin/customers`):** Reload OK. Customer directory loads cleanly (`Price` column shows `—` for top visible rows where customer directory summary omits booking price totals; exact totals display under Contracts/Bookings).
- **Leads (`/admin/leads`):** Reload OK, clean empty state (`No leads found`).
- **Catalogue (`/admin/catalogue`) & Pricing (`/admin/pricing`):** Reload OK. Displays `7` services (`5 / 5+ Seater` rates populated for Car Wash `₹600 / ₹700`, Interior/Exterior Detailing `₹1,499 / ₹1,799`, Ceramic Coating `₹11,999 / ₹13,999`) and `6` packages (`Car Care`, `DCC`, `Solar` categories + `5 / 5+` prices).
- **Contracts (`/admin/contracts`):** Reload OK (`49` contracts, `47` active, `72` available visit credits, `1` active solar plan). Tab 2 (`Due Credits & Renewals`, `79`) displays real customer & plan names cleanly; Tab 3 shows `PostgreSQL Live (Migrations 052 & 054 Active)`.
- **Bookings (`/admin/bookings`):** Reload OK (`49` total, `47` active, `48` unpaid/partial, `₹66,200.00` due, `2` unassigned special jobs). `15-Min Slots & Closures` tab shows PostgreSQL Live status.
- **Operations (`/admin/operations`):** Reload OK (`44` DCC jobs, `9` special jobs, `6` exceptions, `2` routes). `15` Cloudinary proof `<img>` thumbnails (`40x40px`) render directly in the DCC table. `Exceptions & Overdue` renders without false `Migration 054 Pending` warning.
- **Staff (`/admin/staff`):** Reload OK (`4` staff: `3` active, `1` inactive). Leave Requests tab shows PostgreSQL workflow + `workforce.leave.approve` (`Authorized`) without `056 pending` notice; Routes & Teams shows both active routes (`23` and `21` stops) with no raw `<pre>[]</pre>`. *(Minor observation for follow-up: `Attendance & Exceptions` tab for `2026-12-16` displayed `No records found` while Command Centre Widget #7 displayed `Checked In / Out: 2 / 1`.)*
- **Finance (`/admin/finance`):** Reload OK. Confirmed Collections **`₹1,600.00`**, Pending Verification **`₹0.00`**, Unallocated Confirmed **`₹0.00`**, Outstanding Receivables **`₹66,200.00`**. Ledger preserves `VNS/RCPT/26-27/0001` (`Rohit Rupani`, `cash`, `₹1,600.00`, `confirmed`). `No Payment Gateway` & `Manual Payment Modes Only` pills active. `Invoices, GST & Refunds` tab renders D-12 empty fail-closed message. `Audit & Reconciliation` tab displays live `/api/v1/finance/reconcile`: Bookings (`49`) **`₹67,800.00`**, Paid **`₹1,600.00`**, Due **`₹66,200.00`**, Booking Balance Variance **`₹0.00`**. *(Minor observation: `Payment Audit Logs` for `entityType: 'payment'` showed `No payment audit events recorded` while `2` ledger entries exist.)*
- **Payroll (`/admin/payroll`):** Reload OK. Engine card shows **`Migrations 056–058`** and **`PostgreSQL`**, while D-10 `Fuel Allowance Policy` and `Proration & Incentives` remain `Not Integrated`.
- **Security (`/admin/security`):** Reload OK. `2` active sessions, `20` trusted devices with populated `Last Seen (IST)` timestamps, `40` security events, and full `D-17 Role Matrix` without `Migration 050` warning.

---

## 4. Staff PWA Dual-Cookie & Viewport Verification (Read-Only)

- With `cwp_adm_sess` active in the same browser context, `/staff/react/today` redirected (`302`) to `/staff/today` and rendered **`CWP Staff Login`** cleanly (`0` error banners, `0` false admin takeover, `0` `Classic Staff App` link).
- `/staff` at `360x780` rendered with exact `360px` width and **zero horizontal overflow**.
- Only the expected initial unauthenticated `401` on `POST /api` (`getStaffAttendanceStatus`) occurred while unauthenticated on Staff LoginGate; **zero `5xx`** errors and **zero console errors**.

---

## 5. Final Phase L Verdict

**PASS — PRODUCTION CUTOVER TO `/admin` AND `/staff` REACT PORTALS VERIFIED.**  
System is handed over to T+0 of the **72-hour owner-operated stability test** (`CWP_72_HOUR_PRODUCTION_STABILITY_CHECKLIST.md`).
