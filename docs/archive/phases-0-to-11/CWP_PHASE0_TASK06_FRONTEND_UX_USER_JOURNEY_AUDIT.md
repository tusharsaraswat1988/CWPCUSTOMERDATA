# CWP PHASE 0 — TASK 06: FRONTEND, UI/UX & USER JOURNEY FORENSIC AUDIT

**Document ID:** `CWP_PHASE0_TASK06_FRONTEND_UX_USER_JOURNEY_AUDIT`  
**Audit Date:** 2026-12-15  
**Scope:** Complete Frontend Architecture, Admin V2, Staff PWA, Customer Experience, Public Website, Navigation/IA, UI Action Integrity, Design System (M3 Alignment), Responsive & Accessibility Source Inspection, Frontend Security, Performance/Maintainability, 15 End-to-End User Journeys, and Future React Architecture Assessment.  
**Governing Baselines:**  
- `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (Version 1.2)  
- Task 01–05 Audit Reports (`docs/audits/CWP_PHASE0_TASK01..05_*.md`)  
**Audit Mode:** Strictly READ-ONLY static source-code inspection. Zero edits to HTML, CSS, JS, manifests, service workers, configuration, or database. Zero browser/Playwright/E2E execution per Section 13 rules; all visual, contrast, computed-layout, and touch-rendering behaviours are explicitly classified as `UNVERIFIED (Requires browser verification)`.

---

## 1. Executive Summary

The CWP frontend spans four distinct surfaces backed by the monolithic `server.js` HTTP dispatcher (`POST /api` and static HTML routers):

1. **Admin V2 (`public/admin-v2/index.html`, `/admin`):** Active operational dashboard with cleanly structured scoped vanilla IIFE modules (`window.CWP_ADMIN_V2.*`), modern HttpOnly cookie + CSRF auth (`v2-auth.js`, `v2-api.js`), self-hosted Material Symbols, accessible focus-trapped overlays (`v2-overlay.js`), and real-time SSE + notifications (`v2-notifications.js`). However, it exhibits **critical UI action bugs and monolith bloat** (an 11,163-line / 743 KB `index.html`, a 237 KB `v2-bookings.js`, an in-production `Playground` prototype view loading 249 KB `v2-playground.js`, a hidden dead `hybridPackages` module calling 404 `/api/see/hybrid/*`, broken `saveAddon` throwing `ReferenceError: price is not defined`, 15+ service/add-on fields discarded before API submission, missing solar tier/settings/invoice/payroll/leave UIs, mislabelled "Mark Leave" toggle deactivating staff, and excessive client-side multi-fetch fan-outs).
2. **Staff Portal (`Index.html`, `/staff`):** Served from root `Index.html` loading `staff-portal.js` (`112 KB`), `staff-attendance.js` (`21.8 KB`), and `staff-redesign.js` (`21.9 KB`) plus legacy `style.css` (`574 KB`). Critical PWA defects make **offline job execution non-functional despite UI claims**: `Index.html` **never registers `sw.js`**, `sw.js` precaches unused legacy `/js/app.js` (`1.14 MB`) instead of `/js/staff-portal.js` and `/js/staff-attendance.js`, `triggerPwaInstallPrompt()` called by `Index.html:52, 75` is **undefined**, and `staff-portal.js` has **zero offline queue for DCC/special jobs** even though `staff-redesign.js:361-391` displays offline-sync status UI! Only `staff-attendance.js` (`cwp_pending_attendance_v1`) truly queues check-in/out punches offline.
3. **Customer Portal (`MISSING` / `NOT IMPLEMENTED`):** Zero authenticated customer dashboard, login, multi-vehicle/solar portal, active package tracker, payment history, or due ledger exists. Non-portal routes (`/`, `/home`) serve only the public marketing homepage.
4. **Public Website & Careers (`public/home.html` + `home.js`, `public/careers.html` + `careers.js`):** Attractive Material Design 3 light-mode landing pages, **but** clicking "Book" only inserts a CRM lead (`POST /api/leads`) and launches WhatsApp (`wa.me/917054007733`), and `home.js` displays hardcoded solar pricing (`₹60/50/45/40`, min `₹800`) that conflicts with `v2-bookings.js:4301-4306` fallback tiers (`₹60/35/50/25/45`, min `₹499/600/800/1199`).

---

## 2. Repository & Commit Verification

Verified read-only prior to writing this report:
- **Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`
- **Local Workspace:** `d:\cwp customer data app`
- **Branch:** `main`
- **HEAD Commit:** `306728666dd46929739b6e2e4cd4b58aa3c7b0d5`
- **Working Tree:** Clean on all tracked files; untracked files limited to `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` and `docs/audits/CWP_PHASE0_TASK01..06_*.md`.

---

## 3. Frontend Inventory

| Surface | Path & Entry Point | Loaded JS / CSS Modules | Unloaded / Orphaned Legacy Modules | Status |
|---|---|---|---|---|
| **Admin V2** | `/admin` (`/admin-v2`, `/admin/v2` redirect 302) -> `public/admin-v2/index.html` (743 KB) | **16 CSS** (`v2-tokens.css` .. `v2-mobile.css`); **25 JS** (`v2-api`, `v2-auth`, `v2-shell`, `v2-overlay`, `v2-payments`, `v2-customers`, `v2-staff`, `v2-staff-attendance`, `v2-bookings`, `v2-leads`, `v2-track-staff`, `v2-clean-reports`, `v2-assign-jobs`, `v2-special-jobs`, `v2-sequence`, `v2-dashboard`, `v2-security`, `v2-see-services`, `v2-see-packages`, `v2-see-addons`, `v2-app`, lazy `v2-playground.js` 249 KB) | `v2-hybrid-packages.js` (22.9 KB) + `v2-hybrid-packages.css` (1.7 KB) sit unused on disk & call dead `/api/see/hybrid/*`; `public/js/app.js` (1.14 MB) & `public/css/style.css` (574 KB) unreferenced by Admin V2 | **Active** |
| **Staff PWA** | `/staff`, `/staff/*` -> root `Index.html` (76.5 KB) | **4 CSS** (`style.css?v=3.6.0`, `m3-tokens.css`, `staff-m3.css`, `staff-redesign.css`); **3 JS** (`staff-portal.js?v=3.7.5`, `staff-attendance.js?v=1.0.2`, `staff-redesign.js?v=1.0.8`); PWA config `manifest.json`, `offline.html` | `sw.js` (9.2 KB) exists at root **but is never registered** in `Index.html`/`staff-portal.js`, and precaches dead `/js/app.js` instead of `staff-portal.js`; `public/js/app.js` legacy monolith unused | **Active (PWA Broken)** |
| **Public Site** | `/`, `/home`, `/terms`, `/privacy`, `/refund` -> `public/home.html` (45 KB) | `public/css/home.css?v=2.2.6`, `public/js/home.js?v=2.2.5`, Google Font `Poppins` | Sw cache invalidation inline script unregisters/updates staff SW cache (`home.html:13-27`) | **Active** |
| **Careers** | `/careers`, `/career`, `/jobs`, `/job` -> `public/careers.html` (13 KB) | `public/css/careers.css?v=1.1.1`, `public/js/careers.js?v=1.1.0` | Same SW cache cleanup snippet (`careers.html:12-26`) | **Active** |
| **Customer Portal** | None (`server.js:10492-10588`) | None | None | **NOT IMPLEMENTED** |

### Required Frontend Inventory Matrix

| Application | Entry point | Active modules | Legacy modules | Styling | API client | Assessment |
|---|---|---|---|---|---|---|
| **Admin V2** | `/admin` (`public/admin-v2/index.html`) | 24 `v2-*.js` + lazy `v2-playground.js` | `v2-hybrid-packages.js` (unused, calls 404 `/api/see/hybrid/*`), `public/js/app.js` (unloaded) | `v2-tokens.css` (`--cwp-v2-*`) + 15 scoped CSS (`v2-mobile.css` <1024px) | `window.CWP_ADMIN_V2.api.request` (`POST /api`, HttpOnly cookie + CSRF) | Feature-rich operational core, over-monolithic HTML/JS, severe action/UX gaps |
| **Staff PWA** | `/staff` (`Index.html`) | `staff-portal.js`, `staff-attendance.js`, `staff-redesign.js` | `sw.js` (unregistered, precaches `app.js`), `style.css` (574 KB legacy bleed) | `m3-tokens.css` + `staff-m3.css` + `staff-redesign.css` + `style.css` | `apiCall` (`POST /api`, Bearer token in `localStorage`/`sessionStorage`) | Daily workflow functional online; PWA offline job queue & SW registration broken |
| **Customer App** | None | None | None | N/A | N/A | `NOT IMPLEMENTED` (zero customer login, portal, or self-service) |
| **Public Website** | `/`, `/home` (`public/home.html`) | `home.js` | None | `home.css` (`--md-sys-color-primary: #00838f` Teal M3) | `fetch('/api/leads')` + `wa.me` links | Lead-capture brochure dressed as slot booking; solar rates diverge from Admin |
| **Careers** | `/careers` (`public/careers.html`) | `careers.js` | None | `careers.css` | `fetch('/api/careers/apply')` | Functional single-page job application form with native `alert()` dialogs |

---

## 4. Admin V2 Audit

### A. Navigation & Information Architecture (`index.html:105-215`, `v2-shell.js:26-236`)
Sidebar divides 14 items into 4 groups (**Operations:** Dashboard, Daily Cleaning Status, Other Cleaning Status, DCC Schedule Assignments, Track Staff, DCC Route Plan; **Management:** Customers [default], Create / Manage Booking, Payments & Credit, Leads, Staff; **Catalogue:** Services, Packages, Add-ons; **Playground:** UI Lab) plus **Account Menu:** Security & Devices (`v2View_security`).

**Architectural & IA Defects:**
- **`UX-IA-01` (`HIGH`):** **Production exposure of `Playground` (`ui-lab`)** in live sidebar (`index.html:211`, `v2-shell.js:158`), embedding ~1,600 lines (`321–1950+`) of prototype HTML and lazy-loading `v2-playground.js` (`249 KB`).
- **`UX-IA-02` (`HIGH`):** **Orphaned & Missing Views:**
  - `v2View_settings` (`index.html:5421`) is an empty `display:none` container unreachable from nav or `TAB_META` (no UI exists for `saveAdminSettings` / `auto_verify_hours` or `saveSolarPricingTier`).
  - `hybridPackages` exists in `v2-shell.js:144-148` with `v2-hybrid-packages.js` on disk, yet has zero HTML `<section>` or script tag and targets deleted `/api/see/hybrid/*` endpoints (`server.js:10476` 404).
- **`UX-IA-03` (`MEDIUM`):** **Implementation-centric Fragmentation:** DCC operations are split across 3 sibling tabs (`cleanReports`, `jobAssignment`, `sequence`) plus `records`, while **Staff Attendance & Geofence Locations** are nested inside `Staff` sub-tabs (`v2-staff-attendance.js`), and **Receiving Accounts / Business Units** have no management screen anywhere in `v2-payments.js` (dropdowns are read-only!).
- **`UX-IA-04` (`MEDIUM`):** **Bilingual Switcher Incomplete:** `v2-shell.js:238-254` hardcodes `meta.title` / `meta.subtitle` (English only) despite defining `titleHi` / `subtitleHi` in `TAB_META`.

### B. Module-by-Module Findings
1. **Dashboard (`v2-dashboard.js`):** Fires 10 parallel requests (`v2-dashboard.js:26-36, 330`). Relies on `getDashboardSummary` which sums full `total_amount` on `'partial'` bookings and lacks BU filtering (`FIN-F1-01`).
2. **Customers (`v2-customers.js`, 191 KB):** Supports multi-vehicle & multi-solar sites, timeline, bookings list, quick booking/redeem/edit/cancel. Uses native `confirm()` / `prompt("Type DELETE...")` (`2753, 2793, 3379, 3536`), and passes client-computed `paymentStatus` on customer creation (`2115, 2168`).
3. **Leads (`v2-leads.js`, 84 KB):** Full Kanban/table lifecycle, phone duplicate lookup (`lookupPhoneMatch`), notes, stage updates, and lead conversion (`convertLead`) enforcing solar panel / car / DCC staff checks (`1447-1460`). *(Task 04 `DOM-A-01`: double-submit / lack of idempotency if button guard bypassed.)*
4. **Bookings (`v2-bookings.js`, 237 KB):** Supports Queue + Customer-Wise views, solar tier lookup (`getSolarPricingTiers`, fallback `4301-4306`), entitlement redemption, pro-rata cancel preview (`getBookingCancellationPreview` -> `cancelAndSettleBooking`), edit modal (`updateBooking`), and due consumables bulk scheduling (`bulkScheduleConsumables`). **Defects:** accepts frontend `paymentStatus` & `servicePrice` (`3141-3142, 4672-4673`), hardcoded fallback solar slabs mismatch `home.js`, and edit/cancel directly mutate `bookings.payment_status`/`total_amount` bypassing the payment subledger (`FIN-D1-01`).
5. **Catalogue — Services / Packages / Add-ons (`v2-see-services.js`, `v2-see-packages.js`, `v2-see-addons.js`):** **Severe UI Action Bugs** (detailed in §9 below): `saveAddon` crashes with `ReferenceError: price is not defined` (`v2-see-addons.js:436`); `saveService` & `saveAddon` discard 15+ UI fields and uploaded base64 images; `v2-see-packages.js` lacks protection against mutating active customer entitlements (`Task 04 DOM-B-02`).
6. **Daily Clean Reports (`v2-clean-reports.js`), Special Jobs (`v2-special-jobs.js`), DCC Assignments (`v2-assign-jobs.js`), Sequence (`v2-sequence.js`), Track Staff (`v2-track-staff.js`):** Well-structured workflows with loading buttons and toast feedback; `v2-track-staff.js:831` calls `getMapsConfig` exposing Google Maps key (`Task 03 S-11`).
7. **Staff & Attendance (`v2-staff.js`, `v2-staff-attendance.js`):** Detail tabs `Performance` & `Leave` silently redirect to `Overview` (`v2-staff.js:762`); Quick Action **"Mark Leave"** calls `toggleStaffStatus()` deactivating login (`888, 1328`); KYC & salary inputs do not exist in Admin V2 add/edit staff modals (`1734-1857`); attendance leave creation relies on 3 consecutive `window.prompt()` calls (`v2-staff-attendance.js:414-418`) and exposes plaintext PIN reveal (`revealStaffPin` at `v2-staff.js:1207`).
8. **Payments (`v2-payments.js`):** Clean ledger viewer, filterable by BU/status/unallocated, record/allocate/verify/reverse/correct modal. **Gaps:** uses `window.prompt()` for reversal reason, rejection reason, and date correction (`347, 368, 383`); `account_reclassification` blindly picks the first alternate account (`379`) instead of letting Admin select which account; **no UI exists to create/edit Business Units or Receiving Accounts**, or view/record refunds.

---

## 5. Staff App Audit (`Index.html`, `staff-portal.js`, `staff-attendance.js`, `staff-redesign.js`)

### A. Navigation & Mobile Architecture
`staff-redesign.js:100-290` transforms legacy `Index.html` containers (`#pillDailyClean`, `#pillOtherJobs`, `#pillStaffSettings`) into a 3-destination mobile bottom nav (**Today / Jobs / Profile**), strips emojis globally via a `MutationObserver` (`43-59`), surfaces "Next stop" card prioritization (`305-359`), and blocks access behind `#staffAttendanceGate` (`staff-attendance.js:136`) until Morning Check-In is submitted.

### B. Job Lifecycle & Completion Flows
- **DCC (`recordDailyCleanWithPhoto`, `staff-portal.js:1632-1700`):** Live camera modal (`startCleaningCamera`) + optional soft GPS (`captureSoftPunchLocation`) + `"Car Not Present"` toggle + reason select -> `recordDailyCleanWithPhoto` -> auto triggers WhatsApp image/caption share (`shareCleaningPhotoToWhatsApp`).
- **Special Jobs (`car_washing`, `solar_cleaning`, `detailing`, `staff-portal.js:1195-1410`):** Supports `enrollJob` -> `startSpecialJob` (before photos) -> `completeSpecialJob` (after photos) -> `failServiceJob` (cancel/unable to complete).
- **Critical Assignment / Security Gaps:** Client sends `staffId: state.activeStaffId`; Task 03 `S-01` & `S-14` verified backend gaps where completions can bypass staff assignment checks; **no staff payment collection UI** exists (`staff-portal.js` never calls `recordPayment`).

### C. Attendance vs Staff Activation
Inside `staff-attendance.js`, staff morning Check-In / Evening Check-Out flows cleanly prompt for live camera selfie + GPS + Haversine geofence outside-location confirmation (`submitStaffCheckIn`/`submitStaffCheckOut`), cleanly separated from account status. Conversely, Admin V2 (`v2-staff.js:888, 1328`) dangerously conflates `"Mark Leave"` with `toggleStaffActive(false)`. Also **staff cannot apply for leave or view past attendance history** anywhere in the Staff app.

### D. PWA & Offline Behaviour (**BROKEN — `UX-PWA-01` CRITICAL**)
Verified by code inspection across `Index.html`, `sw.js`, `manifest.json`, `offline.html`, `staff-portal.js`, `staff-attendance.js`, and `staff-redesign.js`:
1. **Service Worker Never Registered (`Index.html`, `staff-portal.js`, `staff-attendance.js`):** Zero calls to `navigator.serviceWorker.register('/sw.js')` exist anywhere in Staff Portal files! Thus `sw.js` (`cwp-staff-pwa-v1.0.38`) never activates on `/staff`.
2. **Wrong Precache Manifest (`sw.js:21-25`):** `PRECACHE_ASSETS` precaches un-versioned `/js/app.js` (1.14 MB Admin V1 legacy script **not loaded** by `Index.html`) and omits `/js/staff-portal.js`, `/js/staff-attendance.js`, `/js/staff-redesign.js`, and `/css/staff-redesign.css`!
3. **Broken Install Buttons (`Index.html:52, 75`):** Both `#staffPwaInstallBtn` and `.btn-pwa-install` invoke `onclick="triggerPwaInstallPrompt()"`, which is **undefined** across all loaded scripts (`ReferenceError`).
4. **False Offline Job Sync UI (`staff-portal.js` vs `staff-redesign.js:361-391`):** `staff-redesign.js` checks `localStorage.getItem('cwp_daily_clean_completion')` for `pendingSync === true` to show *"Saved on this device · waiting to sync"*, **but `staff-portal.js` does not write to `cwp_daily_clean_completion` and has zero offline queue/retry for DCC or Special Jobs**—calling `confirmAndSaveCleaningPhoto` offline simply throws a network error toast (`staff-portal.js:1694-1698`)! Only `staff-attendance.js:90-134` (`cwp_pending_attendance_v1`) implements a real `localStorage` offline queue for punches.

### E. Staff UX & Security Notes
- Hindi-first with EN toggle (`cwp_lang`), theme toggle (`cwp_theme`), bottom navigation ergonomics, Next Stop reordering, clear progress chips.
- **Security Leak (`UX-SEC-01` `HIGH`):** `staff-portal.js:196-201` duplicates Bearer token `cwp_staff_token` + `cwp_last_staff_id` + `cwp_last_staff_phone` into **both `localStorage` and `sessionStorage`** (Task 03 `S-09` context: XSS-accessible token persistence). Device ID fallback uses `Math.random().toString(36)` (`185`).

---

## 6. Customer App Audit (`NOT IMPLEMENTED`)

No authenticated customer app, login route, customer token/session, or customer dashboard exists in `server.js` or `public/`. Customers **cannot** view online:
- Their vehicles, solar sites, active DCC/car-wash/AMC packages, or remaining visit counts.
- Cleaning proof photos or service history inside a portal (proof sharing relies solely on WhatsApp messages sent manually by staff/admin).
- Invoices, payment receipts, unallocated advance credits, or outstanding dues.
- Self-service rescheduling, vacation pauses (`home.js:1136` promises WhatsApp pause workflow), or online payments.

---

## 7. Public Website Audit (`public/home.html`, `public/js/home.js`, `public/careers.html`, `public/js/careers.js`)

1. **Homepage (`home.html` + `home.js`):** Clean M3 light theme (`--md-sys-color-primary: #00838f`), dual Car Care ↔ Solar Care hero toggle, before/after comparison slider, founder/trust badges, Google review cards, dynamic rates fetched from `/api/public/homepage-config`, promotional coupons (`CWPFIRST300`, `MULTICAR15`, `SOLARDETAIL50`), and T&C / Privacy / Refund modals.
2. **Lead Capture Disguised as Booking (`home.js:1229-1276`):** Submitting `#bookingForm` displays `"Booking..."`, saves a **lead** via `POST /api/leads` (`interestedService`, `notes: Website Booking: ...`), ignores `catch` silently on network error (`1265-1267`), and immediately opens `https://wa.me/917054007733`—no slot check, vehicle creation, or booking creation occurs.
3. **Solar Pricing Drift (`CONFLICTING IMPLEMENTATION`):** `home.js:750-795` renders hardcoded HTML solar matrix (`₹60/panel` 1–30 one-time, min `₹800`; `₹50` 30–100; `₹50/45` 6-month; `₹45/40` 12-month). Meanwhile `v2-bookings.js:4301-4306` fallback brackets use `₹60 (<=15)`, `₹35 (<=30)`, `₹50 (<=50)`, `₹25 (<=100)`, `₹45 (>100)` with minimums `₹499/600/800/1199`. Moreover, `home.js:1142` claims `"Applicable 18% GST is added at billing. Official GST invoices are provided"`, which the backend cannot yet issue (`FIN-C1-01`).
4. **Careers (`public/careers.html` + `careers.js`):** Bilingual Hinglish job application form with 10 MB client-side FileReader upload -> `POST /api/careers/apply` -> success modal + WhatsApp HR chat. Uses blocking browser `alert()` for validation/errors (`21, 61, 104`) and relies on server extension checks (`Task 03 S-08`).

---

## 8. Navigation & Information Architecture Findings

- **`UX-IA-01` (`HIGH`):** Production Admin V2 exposes `Playground` (`v2NavBtnUiLab`, `index.html:211`, `v2-shell.js:158`) and ships ~1,600 lines of prototype HTML inside live `index.html`.
- **`UX-IA-02` (`HIGH`):** Orphaned routes: `v2View_settings` (`index.html:5421`) empty & unreachable; `hybridPackages` (`v2-shell.js:144`) has no HTML view & targets removed `/api/see/hybrid/*` endpoints.
- **`UX-IA-03` (`HIGH`):** Missing Admin screens for **Solar Pricing Tiers** (`saveSolarPricingTier`), **Admin Settings** (`saveAdminSettings`), **Business Units & Receiving Accounts CRUD** (`saveBusinessUnit`, `saveReceivingAccount`), **Payroll/Salary/Fuel**, and **Invoices/Refunds**.
- **`UX-IA-04` (`MEDIUM`):** DCC operations fragmented across 4 tabs (`cleanReports`, `jobAssignment`, `sequence`, `records`); Attendance & Locations hidden inside `Staff` sub-tabs.
- **`UX-IA-05` (`LOW`):** `v2-shell.js:246-248` ignores `currentLang` (`'en'`/`'hi'`) and always outputs English header titles/subtitles despite storing `titleHi`/`subtitleHi` in `TAB_META`.

---

## 9. UI Action Integrity Findings

Verified line-by-line across the 8 required Admin V2 scripts + Staff/Public scripts:

| Finding ID | Severity | Module & Line | Exact Defect | Impact |
|---|---|---|---|---|
| **`UI-ACT-01`** | `CRITICAL` | `v2-see-addons.js:392, 419, 432-440` | `saveAddon()` reads `defaultPrice` & calls `api.request('saveAddon', { addon: { id, name, price, defaultQuantity: 1, is_active: status !== 'retired' } })`. Variable **`price` is UNDEFINED** (`ReferenceError`), `status` reads `window.status` instead of the `#v2SeeProdAddonStatus` value, and `tagline`, `details`, `pricingModel`, `expectedDurationMinutes`, `executionMode`, `validityDays`, `isOptional`, `checklistRequirements`, `proofRequirements`, `applicableServiceIds`, and uploaded images are **discarded**. | Clicking Save Add-on throws runtime `ReferenceError`; rich form fields & compatibility rules are never saved. |
| **`UI-ACT-02`** | `CRITICAL` | `v2-see-services.js:784-872` | `saveService()` builds a rich `payload` (`nameHi`, `serviceModel`, `tagline`, `details`, `executionConfig`, `expectedDurationMinutes`, `checklistRequirements`, `photoRequirements`, `cityZoneApplicability`) and image `mediaSlots`, then **discards all of them** and sends only `{ id, name, category, description, is_active }` (`864-872`), without `price5Seater`/`price5PlusSeater`. | Admins believe photo rules, checklists, zone restrictions & images were saved; backend persists none of them. |
| **`UI-ACT-03`** | `CRITICAL` | `Index.html:52, 75` | `triggerPwaInstallPrompt()` called on click, **but function does not exist** anywhere in Staff Portal JS/HTML. | Install PWA button/banner throws `ReferenceError`. |
| **`UI-ACT-04`** | `CRITICAL` | `staff-portal.js` & `Index.html` vs `staff-redesign.js:361-391` | Zero `serviceWorker.register('/sw.js')` call and zero offline DCC/special job queue in `staff-portal.js`, contradicting `staff-redesign.js` offline sync status UI. | Offline staff work cannot be queued or synced; `/sw.js` never installs. |
| **`UI-ACT-05`** | `CRITICAL` | `v2-staff.js:762, 865-888, 1328` | `Performance` and `Leave` tabs redirect silently to `Overview` (`762`); Quick Action `"Mark Leave"` invokes `toggleStaffStatus()` (`888, 1328`), which **deactivates staff account & revokes session**. | Admins attempting to mark leave accidentally lock staff out of Staff Portal. |
| **`UI-ACT-06`** | `HIGH` | `v2-staff.js:1734-1857` & `server.js:5213-5228` | Active Admin V2 Staff Add/Edit forms lack Salary, Address & KYC inputs (Aadhaar/PAN/DL/Bank uploads), and `email` input (`1737, 1845`) is dropped because `staff` table has no `email` column (`WF-A1-01`, `WF-A7-01`). | Staff KYC/salary cannot be maintained in Admin V2. |
| **`UI-ACT-07`** | `HIGH` | `v2-payments.js:347, 368, 378-386` | `account_reclassification` auto-picks first alternate BU account (`379`) without user choice; reversal, rejection & date correction rely on blocking `window.prompt()` without validation (`return` only if blank). | Risk of misclassifying payments into the wrong receiving account. |
| **`UI-ACT-08`** | `HIGH` | `v2-staff-attendance.js:413-421` | `"Mark Leave"` toolbar button opens 3 sequential raw `window.prompt()` inputs (`staffId`, `date`, `status`) with free-text status entry. | High error rate & missing `adminNote` enforcement. |
| **`UI-ACT-09`** | `HIGH` | `v2-bookings.js:3141-3142, 4672-4673` & `v2-customers.js:2115, 2168` | Frontend directly transmits client-computed `servicePrice` & `paymentStatus` (`'paid'`) during booking/customer creation & edit, creating unverified financial state bypassing `v2-payments.js` ledger (`FIN-D1-01`). | Phantom paid bookings with zero `payments` rows. |
| **`UI-ACT-10`** | `MEDIUM` | `v2-clean-reports.js:799-882` & `v2-assign-jobs.js:883, 1118` | Handlers wire cleanly to `getDailyCleanReports`, `updateDailyCleanReportStatus`, `deleteDailyCleanReport`, `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `saveCustomerLocation`. Note `v2-assign-jobs` cross-calls `v2-customers` / `v2-notifications` via globals without centralized store invalidation across unrelated open tabs. | Minor stale cross-tab counts until manual reload/SSE event. |

---

## 10. Design System Audit

Evaluated against **Material Design 3 / Universal Design System** principles in `.agents/skills/material-design-3` and `universal-design-system`:

1. **Four Fragmented Token Namespaces:**
   - **Admin V2 (`public/admin-v2/css/v2-tokens.css`):** Cobalt Blue primary (`--cwp-v2-sys-primary: #2563eb`), dark navy sidebar (`#0b1a2b`), `'Inter'` declared in `--cwp-v2-font-sans` **without loading an Inter `@font-face` or stylesheet** (`index.html:18-40` preloads only Material Symbols), falling back silently to OS `Segoe UI`/`Roboto`. Note mixed spacing/radii (`28/34/36/40px` buttons vs 48px M3 touch target; legacy alias `--cwp-v2-btn-h-md-legacy: 34px`).
   - **Staff PWA (`public/css/m3-tokens.css`):** DTCG 2025.10 comment, `--color-primitive-*` + `--color-surface-*` Cobalt Blue palette, loaded **on top of** 574 KB legacy `public/css/style.css` + `staff-m3.css` + `staff-redesign.css` (heavy selector collision risk & mixed inline `style="..."` attributes in `Index.html:833-858`).
   - **Public Website (`public/css/home.css`):** Material Design 3 Teal (`--md-sys-color-primary: #00838f`) + Solar Amber (`#d97706`) with `Poppins`. Completely different brand primary hue from Staff/Admin V2!
   - **Careers (`public/css/careers.css`):** Separate CSS sheet (`4.9 KB`).
2. **Inline Styles & Hardcoded Hex Drift:** Even inside Admin V2 (`index.html:5425-5498`), Staff Portal (`Index.html:833-858`), and dynamic JS templates (`v2-bookings.js:1837` `color:#64748b`, `v2-see-services.js:978`), hardcoded hex colors and inline `style=` blocks bypass semantic tokens (`surface-container-*`, `on-surface-variant`).
3. **Reusable Assets:** Self-hosted `material-symbols-outlined.woff2` (`4 MB`), `v2-tokens.css` semantic naming, `v2-components.css` button/input/table/chip primitives, and `home.css` M3 surface container hierarchy provide a clear starting foundation once unified into one token package.

---

## 11. Responsive & Accessibility Findings

*(Static source inspection; runtime visual overflow, contrast ratios, and computed dimensions remain **UNVERIFIED — Requires browser verification**.)*

- **Source-Code Verified Strengths:**
  - Admin V2 `v2-base.css:60` and `v2-components.css` define `:focus-visible` outlines across buttons, checkboxes, radios, switches, dropdowns, and chips; `v2-layout.css:314` includes `@media (prefers-reduced-motion: reduce)`.
  - `v2-app.js:42-112` & `v2-overlay.js` manage focus trapping, `aria-modal="true"`, `role="dialog"`, `inert`, ESC close, and focus restoration on login & modal overlays.
  - `v2-mobile.css` defines clean `<1024px`, `<768px`, `<360px`, and landscape breakpoints (`min-height: 44px` on mobile controls at `v2-layout.css:823-856` & `v2-mobile.css:500`).
- **Source-Code Verified Accessibility & Responsive Defects:**
  - **`A11Y-01` (`HIGH`):** **Missing Touch Target Size (Desktop & Staff):** Admin V2 compact buttons (`--cwp-v2-btn-h-sm: 28px`, `--cwp-v2-btn-h-md: 36px` at `v2-tokens.css:177-190`) and many table icon action buttons are below M3/WCAG 2.2 48×48px (and some below 44px on desktop/touch laptops).
  - **`A11Y-02` (`MEDIUM`):** **Modals Missing Explicit Focus Traps (`Index.html`, `home.html`):** Staff Portal modals (`startSpecialJobModal`, `completeSpecialJobModal`, `cancelSpecialJobModal`, `attendanceCameraModal` at `Index.html:830-870`) and Public booking/legal modals (`home.js:1027, 1221`) use inline `onclick`/`classList.add('open')` without focus trapping or trigger focus restoration.
  - **`A11Y-03` (`MEDIUM`):** **Native Browser `prompt()` / `confirm()` / `alert()` Blocking:** Used heavily in `v2-payments.js`, `v2-staff-attendance.js`, `v2-staff.js`, `v2-customers.js`, `home.js`, and `careers.js`, breaking screen-reader styling, validation, and mobile UX.
  - **`A11Y-04` (`MEDIUM`):** **Landmark / Heading / `tr:has()` Assumptions:** `Index.html:189` injects `#staffJobsHeading` dynamically via `staff-redesign.js:111`; `v2-mobile.css:100` relies on `:has(> td[colspan])` (browser-dependent table rendering); `index.html:73-11155` mixes modal `aria-hidden="true"` initial attributes without `role="dialog"` on several modal shells (`9157-11021`).
  - **Visually Unverified (Browser Deferred):** Table horizontal scroll clipping, drawer z-index stacking on `<640px`, 360px phone layout of `v2ModalCreateBooking`, `home.html` before/after slider touch drag, contrast ratios (`#94a3b8` muted text on white/dark sidebar), and font fallback metrics.

---

## 12. Frontend Security & Data Handling Findings

Cross-referencing Task 03 (`S-01`..`S-14`):
1. **Staff Bearer Token in `localStorage` (`staff-portal.js:196-201`):** Stores `cwp_staff_token` in both `localStorage` and `sessionStorage` alongside phone and ID, vulnerable to persistent XSS exfiltration (unlike Admin V2 HttpOnly cookie `cwp_adm_sess` in `v2-auth.js`).
2. **Client-Side Price & Payment Trust (`v2-bookings.js:3141-3142, 4672-4673`, `v2-customers.js:2115, 2168`):** Sends `servicePrice` and `paymentStatus` directly to backend (`S-06`).
3. **Plaintext Staff PIN Exposure (`v2-staff.js:1207`):** Explicitly provides "Reveal PIN" button calling `revealStaffPin` (`S-09`).
4. **Google Maps API Key Exposure (`v2-track-staff.js:831`):** Fetches `getMapsConfig` publicly exposing `GOOGLE_MAPS_API_KEY` (`S-11`).
5. **Template String `innerHTML` Discipline:** Admin V2 modules generally wrap interpolated dynamic strings in `escapeHtml()`/`esc()` (verified across `v2-bookings.js:80`, `v2-payments.js:32`, `v2-see-services.js:66`, `v2-security.js:19`), **but** heavy `innerHTML` template construction creates ongoing regression risk if any new field omits `esc()` (and `staff-redesign.js:352` uses HTML concatenation).

---

## 13. Performance & Maintainability Findings

1. **Monolithic File Sizes:** `public/admin-v2/index.html` (`743 KB`, 11,163 lines containing all 15+ view markups and 25+ modal markups upfront!), `public/admin-v2/js/v2-bookings.js` (`237 KB`), `v2-customers.js` (`191 KB`), `v2-staff.js` (`102 KB`), `public/js/staff-portal.js` (`112 KB`), `public/css/style.css` (`574 KB`), plus unreferenced legacy `public/js/app.js` (`1.14 MB`) and `public/videos/customer_review_dcc.mp4` (`32.8 MB`).
2. **N+1 Fan-Out API Storms & Missing Shared Store:** Opening `/admin` triggers 12 parallel full-dataset calls in `v2-notifications.js:289-300`, 10 calls in `v2-dashboard.js:330`, 7 in `v2-staff.js:276`, 6 in `v2-bookings.js:402`, 5 in `v2-search.js:54`—**repeatedly fetching unpaginated lists** (`getAllCustomers`, `getStaffList`, `getSpecialJobs`, `getAllRoutes`) client-side with manual event-bus synchronization (`cwp-v2:tab-changed`, `cwp-v2:search-select`).
3. **Global DOM `MutationObserver` Overhead (`staff-redesign.js:43-59`):** Runs a full `document.createTreeWalker` regex pass + `enforceDailyProofActions` / `prioritizeRoute` DOM node reordering on `document.body` mutations.
4. **Missing Base64 Upload Guard (`v2-see-services.js:437`, `v2-see-addons.js:327`):** Holds multi-megabyte data URLs in JS module state that are never persisted.
5. **React Migration Friction Points:** Tightly coupled direct DOM ID mutations (`document.getElementById('v2Modal...')`), imperative `innerHTML` rendering, cross-module global callbacks (`window.CWP_ADMIN_V2.customers`, `window.CWP_ADMIN_V2.bookings`), and inline `onclick="..."` attributes in `Index.html` and `home.html`.

---

## 14. User Journey Maps (15 Required End-to-End Journeys)

### Required User Journey Matrix

| # | Journey | Starting screen | User actions | API workflow | Expected outcome | Current gap |
|---|---|---|---|---|---|---|
| **1** | Admin creates lead & converts to customer | Admin V2 -> `Leads` (`v2-leads.js`) | Open New Lead modal -> fill details (`lookupPhoneMatch`) -> Submit -> Convert modal (`convertLead`) | `saveLead` -> `convertLead` | Canonical lead converted to customer + asset + optional initial booking | Double-submit / non-idempotent conversion risk (`DOM-A-01`); missing source attribution if edited later |
| **2** | Admin creates customer with multiple vehicles | `Customers` (`v2-customers.js`) | Open Add Customer -> add multiple vehicle rows -> Submit -> Edit Customer/Vehicles modal -> Add Vehicle | `saveCustomer` -> `updateCustomer` / `saveVehicle` | 1 customer linked to N independent `vehicles` rows | Wizard requires selecting initial plan or skips smoothly; vehicle deletion/transfer UI lacks asset history protection (`DOM-A-03`) |
| **3** | Admin creates customer with multiple solar sites | `Customers` (`v2-customers.js:3419`) | Add/Edit Customer -> Add Solar Site modal -> enter panel count, capacity & location -> Save | `saveCustomer` / `saveSolarInstallation` | Customer owns multiple `solar_installations` rows | Lead conversion (`v2-leads.js:1447`) forces panel count >0 only on initial conversion; multiple sites cannot be tied to site-level AMC contracts cleanly |
| **4** | Admin configures service & package | `Services` (`v2-see-services.js`) / `Packages` (`v2-see-packages.js`) / `Add-ons` (`v2-see-addons.js`) | Fill service/addon/package modal -> Submit | `saveService`, `savePackage`, `saveAddon` | Service, pricing, proof rules, checklists, compatibilities & package persisted | **BROKEN:** `saveAddon` throws `ReferenceError: price is not defined`; `saveService` & `saveAddon` drop checklists, photos, durations & proof rules; `savePackage` can affect active entitlements (`DOM-B-02`); **no Solar Tier UI** |
| **5** | Admin creates a booking | `Create / Manage Booking` (`v2-bookings.js:2282-3170`) | Select customer -> asset -> service/package -> date/time/addons/staff -> Submit | `getCustomerProfile`, `getAddons`, `getSolarPricingTiers`, `createServiceBooking` | Server-validated booking, slot reservation & job/subscription creation | **UNSAFE/BROKEN:** Client `servicePrice` & `paymentStatus` trusted (`S-06`, `FIN-D1-01`); fallback solar slabs differ from `home.js`; AMC models (fixed/per-visit) partially represented; zero invoice/GST issued (`FIN-C1-01`) |
| **6** | Admin assigns a staff member | `Create / Manage Booking` (`1749-1964`) or `DCC Assignments` (`v2-assign-jobs.js:859`) | Open Assign modal -> pick capability-filtered staff -> Submit | `reassignSpecialJob`, `updateBooking`, `assignDailyCleanCustomer` | Capability-verified assignment recorded with history & notification | Single-column overwrite loses assignment/substitution history (`WF-A3-01`); ignores `staff_attendance_logs` (`on_leave`/`weekly_off`) |
| **7** | Staff completes a job | Staff Portal (`/staff`, `staff-portal.js`) | Punch Check-In -> Today/Jobs tab -> Start Job -> Capture Live Photo -> Confirm | `submitStaffCheckIn` -> `startSpecialJob` / `recordDailyCleanWithPhoto` / `completeSpecialJob` | Authorized proof uploaded, job completed & entitlement consumed | **BROKEN OFFLINE:** `staff-portal.js` cannot queue offline completions (`UX-PWA-01`); `S-01`/`S-14` IDOR risks in backend; entitlement failures silently swallowed (`Task 04`) |
| **8** | Admin verifies work | `Other Cleaning Status` (`v2-special-jobs.js:1157`) or `Bookings` (`3724`) | Filter completed jobs -> inspect before/after photos -> click Verify | `verifySpecialJob` | Job transitions `completed -> verified`; audit logged | No Admin V2 UI to configure `auto_verify_hours` (`v2View_settings` empty); DCC clean reports lack formal verify/reject workflow (`updateDailyCleanReportStatus` mutates status directly) |
| **9** | Admin records a manual payment | `Payments & Credit` (`v2-payments.js:149-245`) | Click Record Payment -> select Customer, BU, Receiving Account, Mode, Date, Amount, Booking -> Submit | `getFinanceBootstrap`, `recordPayment` | Immutable `payments` receipt + optional `payment_allocations` updating `due_amount` | Missing CSRF guard (`S-03`); no payment proof image upload; no UI to manage Business Units or Receiving Accounts |
| **10** | Admin reviews outstanding dues | `Dashboard` (`v2-dashboard.js`) or `Payments` (`v2-payments.js`) | Open Dashboard KPI cards or Payments KPIs / Customer Details | `getDashboardSummary` vs `getFinanceBootstrap` (`getFinanceKpis`) | Accurate BU-scoped outstanding dues matching customer subledger | **CONFLICTING:** Dashboard sums full `total_amount` on `'partial'` bookings while Payments sums `due_amount` (`FIN-F1-01`); no AR ageing report or invoice due screen |
| **11** | Staff checks in & completes attendance | Staff Portal (`staff-attendance.js`) | Morning Check-In gate -> live camera + GPS -> Confirm -> Evening Check-Out modal -> Outside geofence confirm | `getStaffAttendanceStatus`, `submitStaffCheckIn`, `submitStaffCheckOut` | Verified selfie, GPS geofence & device lock logged on `staff_attendance_logs` | Works online & queues offline (`cwp_pending_attendance_v1`), **but** SW isn't registered so cold offline launch fails (`UX-PWA-01`), check-out overwrites previous punch, & admin-marked `weekly_off` conflicts on punch-in (`WF-A4-01`) |
| **12** | Admin handles staff leave | `Staff` (`v2-staff.js`) or `Attendance` sub-tab (`v2-staff-attendance.js`) | Open Staff drawer -> click `"Mark Leave"`, OR Attendance -> click Mark Leave | `toggleStaffActive` (`v2-staff.js:888`) OR `adminUpdateAttendanceStatus` (`v2-staff-attendance.js:421`) | Staff leave recorded with type, balance, audit trail & assignment reassignment check | **BROKEN:** `"Mark Leave"` in Staff drawer **deactivates the staff user** (`toggleStaffStatus`)! Attendance button uses raw `prompt()`s; no leave request/approval/balance/weekly-off roster exists (`WF-A4-01`) |
| **13** | Customer views active package | Public Home (`/`) | Look for customer login or "My Package" | None | Customer logs in & views package entitlements/validity/remaining visits | **BROKEN / NOT IMPLEMENTED:** Zero customer authentication or dashboard exists anywhere |
| **14** | Customer views booking & payment history | Public Home (`/`) | Look for booking history, invoices & payment receipts | None | Customer views bookings, GST invoices, paid receipts & due balance | **BROKEN / NOT IMPLEMENTED:** Zero customer portal, zero invoices (`FIN-C1-01`), zero receipt viewer |
| **15** | Solar customer receives quote & books service | Public Home (`home.js:750-810, 1229`) + Admin `Bookings` | Public visitor inspects Solar Matrix -> submits `"Book"` modal -> WhatsApp -> Admin creates booking | `POST /api/leads` -> `createServiceBooking` (`getSolarPricingTiers`) | Consistent solar slab quote persisted cleanly as quote -> booking/AMC | **CONFLICTING / INCOMPLETE:** Public modal only creates a Lead + WhatsApp chat; public rates (`₹60/50/45/40`, min `₹800`) conflict with `v2-bookings.js` fallback slabs (`₹60/35/50/25/45`); no formal Customer Quote screen exists |

---

## 15. Frontend-to-Backend Traceability Matrix

### Required UI Action Traceability Matrix

| Screen | UI action | Frontend handler | API / Action | Backend handler (`server.js`) | Result | Status |
|---|---|---|---|---|---|---|
| **Admin Services** | Save Service | `v2-see-services.js:saveService` (`777`) | `saveService` | `server.js:7393` -> `catalogRepo.saveService` | Drops 15+ UI fields (checklists, photo rules, zones, images) & omits pricing | `PARTIALLY IMPLEMENTED` |
| **Admin Add-ons** | Save Add-on | `v2-see-addons.js:saveAddon` (`385`) | `saveAddon` | `server.js:7480` -> `catalogRepo.saveAddon` | **Throws `ReferenceError: price is not defined`** (`436`); drops rules & images | `CONFLICTING IMPLEMENTATION` |
| **Admin Packages** | Save Package | `v2-see-packages.js:save` (`310-399`) | `savePackage` | `server.js:7413` -> `catalogRepo.savePackage` | Saves package/items; risks mutating active customer entitlements (`Task 04`) | `PARTIALLY IMPLEMENTED` |
| **Admin Bookings** | Create Booking | `v2-bookings.js` (`3060-3165`) | `createServiceBooking` | `server.js:8545+` -> `bookingService` | Trusts client `servicePrice` & `paymentStatus`; fallback solar rates drift | `PARTIALLY IMPLEMENTED` |
| **Admin Bookings** | Cancel & Settle | `v2-bookings.js:submitCancelModal` (`3314`) | `cancelAndSettleBooking` | `server.js:8759` -> `bookingService.cancelAndSettleCentralBooking` | Updates booking amount/`payment_status` **bypassing payment subledger** | `CONFLICTING IMPLEMENTATION` |
| **Admin Staff** | Save Staff + KYC | `v2-staff.js:submitAddStaff` / `submitEditStaff` (`1725, 1822`) | `saveStaffMember` | `server.js:5020` -> `adminService.saveStaffMember` | UI lacks Salary & KYC inputs; `server.js` drops KYC files/numbers before DB call | `PARTIALLY IMPLEMENTED` |
| **Admin Staff** | Quick Action "Mark Leave" | `v2-staff.js:888` -> `toggleStaffStatus` (`1325`) | `toggleStaffActive` | `server.js:5320` -> `adminService.toggleStaffActive` | **Deactivates staff account & revokes login** instead of logging leave | `CONFLICTING IMPLEMENTATION` |
| **Admin Attendance** | Mark Leave / Status | `v2-staff-attendance.js:413-425` | `adminUpdateAttendanceStatus` | `server.js:4011` -> `staffAttendanceService` | Works via 3 `window.prompt()`s; lacks CSRF (`S-03`) & audit log history | `PARTIALLY IMPLEMENTED` |
| **Admin Payments** | Record / Allocate / Reverse | `v2-payments.js:208, 345-391` | `recordPayment`, `allocatePayment`, `reversePaymentAllocation`, `correctOrReversePayment` | `server.js:8935-9048` -> `paymentService` | Persists ledger events; missing CSRF (`S-03`), BU guard on reverse (`S-07`), prompt UX | `PARTIALLY IMPLEMENTED` |
| **Admin Clean Reports** | Edit / Delete Clean Proof | `v2-clean-reports.js:862, 889` | `updateDailyCleanReportStatus`, `deleteDailyCleanReport` | `server.js:6529, 6610` -> `adminService` | Updates report status / deletes row cleanly | `IMPLEMENTED` |
| **Admin Assignments** | Assign / Unassign DCC | `v2-assign-jobs.js:859, 1118` | `assignDailyCleanCustomer`, `unassignDailyCleanCustomer` | `server.js` -> `adminService` | Assigns DCC vehicle & route stop cleanly | `IMPLEMENTED` |
| **Staff PWA** | Install PWA Banner | `Index.html:52, 75` | *(None)* | *(None)* | **`triggerPwaInstallPrompt` undefined**; SW never registered | `NOT IMPLEMENTED` |
| **Staff PWA** | Complete DCC Offline | `staff-portal.js:1632` | `recordDailyCleanWithPhoto` | `server.js` -> `dccService` | Fails immediately when offline (no offline queue; `staff-redesign.js` shows misleading sync UI) | `NOT IMPLEMENTED` |
| **Staff PWA** | Check-In / Out Offline | `staff-attendance.js:114-134, 478` | `submitStaffCheckIn`, `submitStaffCheckOut` | `server.js:3872, 3898` -> `staffAttendanceService` | Queues in `cwp_pending_attendance_v1` & flushes online (requires cached shell first) | `PARTIALLY IMPLEMENTED` |
| **Public Site** | Quick Book Submit | `home.js:1229-1277` | `POST /api/leads` | `server.js` -> `leadsRepo` | Captures Lead + opens WhatsApp; does **not** book a slot | `CONFLICTING IMPLEMENTATION` |

### Required UI Compliance Matrix

| Requirement | Evidence | Status | Gap | Finding ID |
|---|---|---|---|---|
| Coherent, domain-aligned Admin V2 navigation without prototype/dead screens | `index.html:105-215, 5421`, `v2-shell.js:26-176`, `v2-hybrid-packages.js` | `PARTIALLY IMPLEMENTED` | `ui-lab` in prod nav, empty `v2View_settings`, unused `hybridPackages` calling 404 `/api/see/hybrid/*`, missing finance/workforce/pricing screens | `UX-IA-01..03` |
| End-to-end integrity of Admin UI actions & payloads | `v2-see-addons.js:432`, `v2-see-services.js:864`, `v2-staff.js:888, 1734`, `v2-bookings.js:3141` | `CONFLICTING IMPLEMENTATION` | `saveAddon` ReferenceError crash; discarded fields across SEE & Staff; "Mark Leave" deactivates staff; client paymentStatus bypass | `UI-ACT-01..09` |
| Mobile-first installable offline-capable Staff PWA | `Index.html:52, 75, 927`, `sw.js:14-42`, `staff-portal.js:1632`, `staff-redesign.js:361` | `PARTIALLY IMPLEMENTED` | `sw.js` never registered & precaches dead `app.js`; `triggerPwaInstallPrompt` undefined; offline DCC/special job queue absent in `staff-portal.js` | `UX-PWA-01` |
| Customer self-service portal (assets, packages, bookings, dues, payments) | `server.js:10482-10588`, `public/` file inventory | `NOT IMPLEMENTED` | Zero customer login, dashboard, asset/package tracker, invoices, or payment ledger | `UX-CUST-01` |
| Public website pricing & booking claim accuracy | `home.js:750-795, 1142, 1229-1276` vs `v2-bookings.js:4301` | `CONFLICTING IMPLEMENTATION` | "Book" creates lead + WhatsApp only; hardcoded solar matrix diverges from `v2-bookings.js` fallback; promises GST invoices absent in backend | `UX-PUB-01` |
| Unified M3/Aura design tokens, responsive behavior & WCAG 2.2 accessibility | `v2-tokens.css`, `v2-mobile.css`, `m3-tokens.css`, `home.css`, `style.css`, `Index.html` | `PARTIALLY IMPLEMENTED` | 4 separate token sets (Cobalt vs Teal); omitted `Inter` font load; <48px touch targets; native `prompt()`/`alert()` dialogs; layout rendering `UNVERIFIED` visually | `A11Y-01..04` |
| Secure frontend session, token & input handling | `v2-auth.js`, `v2-api.js`, `staff-portal.js:198-201`, `v2-staff.js:1207` | `PARTIALLY IMPLEMENTED` | Staff Bearer token stored in `localStorage`; `revealStaffPin` UI; Maps key fetch; missing CSRF enforcement on finance/attendance routes backend-side | `UX-SEC-01` |

---

## 16. Existing Components to Retain (Conceptually & Structural Patterns)

- **Admin V2 Auth & API Transport Pattern (`v2-auth.js`, `v2-api.js`):** HttpOnly cookie session model + CSRF header + loading-button width lock (`withLoadingButton`) + 401 lockout interceptor.
- **Accessible Overlay Stack (`v2-overlay.js`) & Toast System (`v2-toast.js`):** Focus trapping, nested dialog stack, ESC/backdrop/popstate lifecycle.
- **Responsive Mobile Shell Rules (`v2-mobile.css`, `v2-layout.css`):** Collapsible rail, `<1024px` drawer, safe-area inset handling, reduced-motion media queries.
- **Staff Attendance Camera + Geofence UX (`staff-attendance.js`):** Live selfie stream, Haversine distance badge, outside-geofence explicit confirmation, `cwp_pending_attendance_v1` offline queue.
- **Public Landing Visual Design (`home.html` / `home.css`):** M3 surface container hierarchy, clear Car/Solar mode toggle, comparison slider & informational layout (once decoupled from misleading slot-booking copy).

---

## 17. Components Requiring Refactoring

- **`v2-see-services.js`, `v2-see-addons.js`, `v2-see-packages.js`:** Fix `price`/`status` ReferenceError in `v2-see-addons.js:436`, eliminate phantom inputs whose fields are discarded, and wire real backend service-version / compatibility / pricing contracts.
- **`v2-staff.js` & `v2-staff-attendance.js`:** Fix `Performance`/`Leave` tab redirect (`762`), decouple `"Mark Leave"` (`888`) from `toggleStaffActive`, replace `window.prompt()` workflows with structured forms, wire KYC & salary, and remove `revealStaffPin`.
- **`v2-payments.js`:** Replace `window.prompt()` dialogs (`347, 368, 383`) with accessible modal forms, add explicit account-selection UI for reclassification, and add Business Units + Receiving Accounts management UI.
- **`v2-bookings.js` (237 KB) & `v2-customers.js` (191 KB):** Split oversized files into composable sub-views, stop sending client `paymentStatus`/`servicePrice`, and unify solar pricing display with `home.js` via `/api/public/homepage-config` / backend quote endpoints.
- **Staff Redesign Adapter (`staff-redesign.js`):** Remove global `body` `MutationObserver` text-scrubbing hack; bake clean semantic layout & language formatting directly into React/component markup.

---

## 18. Components Potentially Requiring Rebuilding

- **Staff PWA Shell, Service Worker & Offline Sync Engine (`Index.html`, `sw.js`, `staff-portal.js`):** Needs clean rebuild as a real offline-first PWA using Workbox/IndexedDB sync queue for job start/complete/photo evidence + idempotency keys + real `sw.js` registration + removal of `localStorage` Bearer tokens in favor of secure cookie/short-lived token exchange.
- **Admin Dashboard (`v2-dashboard.js`), Invoicing, Payroll & Settings Screens (`v2View_settings`):** Requires new domain-driven UI modules backed by canonical ledger/invoice/payroll/solar-tier/settings APIs once backend phases land.
- **Customer Portal (`/app` or `/portal`):** Entirely absent today; must be built cleanly if self-service customer accounts are authorized.

---

## 19. Legacy Modules Requiring Deprecation Assessment

- **`public/js/app.js` (`1.14 MB`) & `public/css/style.css` (`574 KB`):** Dead legacy Admin V1 monolith still referenced in `sw.js:21, 25, 145-156` and still loaded by `Index.html:32` solely for CSS classes—high priority to extract needed styles into `staff-m3.css` and retire both files.
- **`public/admin-v2/js/v2-hybrid-packages.js` & `css/v2-hybrid-packages.css`:** Targets removed `/api/see/hybrid/*` endpoints (`404`); confirm deprecation and remove dead route reference in `v2-shell.js:144-148`.
- **In-Production `ui-lab` (`v2-playground.js` 249 KB & `index.html:321-1950`):** Remove from production `/admin` HTML/nav (move to dev-only Storybook / component showcase).
- **`homepage_settings` Static Solar Table Fallbacks:** Replace hardcoded HTML tables in `home.js:750-795` and `v2-bookings.js:4301-4306` with single canonical backend quote/pricing APIs.

---

## 20. Future Frontend Architecture & React Migration Recommendations

- **Admin (React Admin SPA targeting existing Node.js `/api` or REST adapters):**
  - Replace the 743 KB monolithic `index.html` and imperative DOM `v2-*.js` modules with a Vite + React + TypeScript modular workspace organized by **business domain** (`crm`, `catalogue`, `bookings`, `dcc-ops`, `solar`, `workforce`, `finance`, `settings`).
  - Centralize transport + CSRF + 401 lockout (`v2-api.js` equivalent) with **TanStack Query** to eliminate the 12-request/tab-switch fan-out storms and share cached customer/staff/catalog state cleanly across screens.
  - Adopt one unified **M3 / Aura Design Token & Component Library** (unifying `v2-tokens.css` & `m3-tokens.css` variables, accessible `Dialog`/`Drawer`/`DataGrid`/`Form` primitives—eliminating `window.prompt()`/`confirm()`/`innerHTML`), paired with role/BU-aware route & navigation guards.
- **Staff (Mobile-First React PWA):**
  - Preserve the proven 3-destination bottom navigation (**Today / Jobs / Profile**) + Morning Attendance Gate (`staff-attendance.js`), rebuilt on a Vite React PWA with **IndexedDB (`idb`) mutation queue + Background Sync / Workbox precache** precaching actual Staff bundle assets (not `app.js`).
  - Ensure 48×48px minimum touch targets, explicit offline/queued/synced badges backed by real queue records, idempotency keys on completion/attendance sync, and zero `localStorage` auth secrets.
- **Customer Frontend Assessment:**
  - Do **not** build an over-engineered separate React customer portal during core stabilization. Keep `public/home.html` and `careers.html` lightweight static/server-rendered SEO pages, fix misleading booking/solar pricing copy immediately, and evaluate an incremental customer-portal module (OTP login -> active packages, DCC proof history, GST invoices, dues/receipts) only once core backend Customer Auth, Invoicing, and Ledger APIs are live.

---

## 21. Browser Verification Items Deferred (Unverified Visually)

Per Section 13 read-only instructions, zero browser/Playwright/E2E runs were executed. All items below require dedicated Phase 1 browser QA before sign-off:
1. Responsive visual layout, horizontal scroll, and overflow checks across `1440px`, `1024px`, `768px`, `390px`, and `360px` on Admin V2 (`/admin`), Staff Portal (`/staff`), Home (`/`), and Careers (`/careers`).
2. Admin V2 modal height, nested drawer stacking (`z-index`), and keyboard Tab/ESC traps across `v2ModalCreateBooking`, `v2ModalPaymentDetails`, and `v2ModalEditStaff`.
3. Computed font metrics (`Inter` fallback vs `Segoe UI`/`Roboto`), Material Symbols ligature flash, and WCAG contrast verification (especially muted `#94a3b8` text & sidebar states).
4. Staff Portal real mobile camera permission fallback, GPS prompt handling, WhatsApp Web Share / clipboard behavior, and offline SW cache offline-boot simulation.
5. Public homepage before/after image comparison slider touch/drag interaction and pricing mode toggle reflow.

---

## 22. Test Coverage Gaps

Inspected `tests/` directory (`115+` QA scripts) — relevant UI tests exist (`test_aura_contrast_and_a11y_qa.js`, `test_aura_admin_modal_focus_qa.js`, `test_pwa_staff_qa.js`, `test_see_03_remediation_qa.js`, `test_homepage_and_careers_qa.js`, `test_staff_footer_tabs_modern_qa.js`, etc.), **yet critical source bugs slipped past them**, proving major gaps:
- Static/grep-heavy assertions missed `v2-see-addons.js:436` runtime `ReferenceError: price is not defined` and `v2-see-services.js` payload-discarding bugs.
- `test_pwa_staff_qa.js` missed that `Index.html` never registers `/sw.js`, `triggerPwaInstallPrompt` is undefined, `sw.js` precaches unused `app.js`, and `staff-portal.js` lacks an offline DCC job queue.
- Zero E2E Playwright assertions cover Admin V2 `v2-staff.js` "Mark Leave" deactivating staff, `v2-payments.js` prompts/BU gaps, or end-to-end public-booking-vs-backend pricing parity.

---

## 23. Recommended Remediation Priorities

1. **Immediate Hotfixes (Pre-React Stabilization):**
   - Fix `v2-see-addons.js:436` (`ReferenceError: price`) and align `saveService` / `saveAddon` UI forms cleanly to actual persisted backend fields (remove phantom unpersisted inputs).
   - Fix `v2-staff.js:888` (`v2StaffQaMarkLeave` calling `toggleStaffStatus`) and hide/fix empty `Performance`/`Leave` tabs; expose `triggerPwaInstallPrompt` or remove dead install buttons (`Index.html:52, 75`) and register a fixed `sw.js` precaching `staff-portal.js`/`staff-attendance.js`/`staff-redesign.js` (or remove false offline-sync claims until built).
   - Remove `Playground` (`ui-lab`) and dead `v2-hybrid-packages.js` from production Admin V2 navigation/artifacts; align `home.js` solar pricing & `"Request Callback / Book via Lead"` honesty with backend catalog pricing; replace `v2-payments.js` / `v2-staff-attendance.js` `window.prompt()`s with proper modals.
2. **Design System & Security Alignment:**
   - Move Staff authentication from `localStorage` Bearer tokens to HttpOnly cookies (matching `v2-auth.js`); remove `revealStaffPin` UI; fix backend CSRF/BU checks (`Task 03 S-03, S-07`).
   - Consolidate `--cwp-v2-*` and `--color-*` into one shared M3 semantic token specification + load declared typography cleanly + decouple legacy `style.css` from `Index.html`.
3. **Incremental React Migration:**
   - Introduce React + TypeScript + TanStack Query workspace cleanly domain-by-domain starting with high-bloat/broken areas (`Staff PWA`, `Catalogue`, `Workforce & Leave/Payroll`, `Finance & Invoicing`), keeping Node.js backend `/api` contracts stable.

---

## 24. Open Questions

1. **Brand Primary Color Unification:** Should the unified M3 design system standardize on **Cobalt Blue (`#2563eb`)** (used in Admin V2 & Staff `m3-tokens.css`), **Deep Teal (`#00838f`)** (used on Public `home.css`), or distinct role-mapped primary palettes sharing one neutral surface system?
2. **Staff Offline Scope Priority:** Should Phase 1 Staff PWA implement genuine IndexedDB offline photo/job queuing for DCC & Special Jobs immediately, or require connectivity for photo proof while keeping only attendance punches queued offline?
3. **Customer Self-Service Timeline:** When is Customer Portal (OTP login, active packages, DCC proof feed, GST invoices & payment receipts) targeted on the roadmap relative to React Admin & React Staff PWA?
4. **Admin Hindi Localization:** Is bilingual `EN/HI` support required in the Admin V2 React rewrite (currently `TAB_META` defines Hindi strings unused by `v2-shell.js`), or is Admin strictly English-only (`v2-bookings.js:6` comment says *"English-only Admin UI"*) while Staff & Customer UIs remain bilingual?

---

## 25. Runtime & Visual-Verification Limitations

- **Zero Browser / Playwright Execution:** Per Section 13 read-only constraints, no local dev server was booted and no Playwright/browser session was launched. Layout overflow, CSS cascade collisions between `style.css` and `staff-m3.css` on `/staff`, font rendering, focus ring contrast, and interactive DOM hydration remain `UNVERIFIED`.
- **Static Test Inspection:** Existing `tests/*.js` suites were listed and selectively referenced without execution; pass/fail status at runtime is `UNVERIFIED`.
