# CWP Admin Panel — Audit Coverage Register

**Companion to:** [CWP_ADMIN_PANEL_UI_UX_MASTER_AUDIT.md](CWP_ADMIN_PANEL_UI_UX_MASTER_AUDIT.md) | **Phase 2 Report:** [CWP_ADMIN_PANEL_PHASE2_IMPLEMENTATION_AND_VERIFICATION_REPORT.md](CWP_ADMIN_PANEL_PHASE2_IMPLEMENTATION_AND_VERIFICATION_REPORT.md)  
**Audit Date:** 30 December 2026 | **Phase 2 Post-Implementation Re-Verified:** 30 December 2026  
**Live Server:** `http://localhost:3005/admin` (DB host verified: `ep-weathered-frost-bi6gwflo`, `neondb`)

> **Phase 3 / 3.1 Verification Update (30 Dec 2026):** Automated strict fail-closed `@axe-core/playwright` WCAG 2.2 AA gate passed **`22/22` scans (`0` critical, `0` serious violations)** across 11 core routes in Light & Dark modes. Full responsive matrix passed **`21/21` Admin routes × all 10 widths (`320, 360, 375, 390, 414, 768, 1024, 1280, 1440, 1920` px) = `210/210` checks (`0px` overflow)** with `h1=1` on all 11 core routes. Populated `ServiceJobReport` & expanded `CustomerContextPanel` verified live in Light & Dark modes via an isolated `DB-DEV` fixture (deleted post-test). Network reliability verified `1:1` (`brandingRequests: 45`, `sseRequests: 45`), `0` 404s, `0` unexpected HTTP errors, offline/online recovery confirmed. Remaining non-automated item: manual NVDA/VoiceOver screen-reader pass before claiming formal WCAG certification.

**Status Legend:**
- ✅ **Verified** — Checked directly (live Chromium or source).
- ⚠️ **Verified w/ Defects** — Checked and confirmed defects logged in Findings Register (`AUD-xx`).
- 🔒 **Not Verified (Read-Only Safeguard)** — Mutating actions intentionally skipped; backend/logic covered by Phase 1 verified tests.
- 🚫 **Not Verified (No UI Toggle / Sandbox)** — Dark mode cannot be toggled in the app UI (no switcher exists; sandbox lacks media-query emulation). Root causes audited directly in CSS source.
- — **Not Live-Tested** — Only `1440×900`, `768×1024` (Dashboard), and `390×844` (selected routes) were screenshot-inspected live; other viewports audited via CSS rules.

---

## Deliverable J — Route & Screen Audit Coverage Matrix

| Module | Route | Screen / Tabs | Desktop (`1440×900`) | Tablet (`768×1024`) | Mobile (`390×844`) | Light Mode | Dark Mode | Functional Test (Read-Only) | Source Verified | Audit Status |
|---|---|---|---|---|---|---|---|---|---|---|
| **Login Gate** | `/admin` | Unauthenticated login form, password toggle, captcha block | ⚠️ (`AUD-26`) | — | ⚠️ (`AUD-09`) | ✅ | 🚫 (source: partial bridge) | ✅ (auth check, 401 expected) | ✅ (`LoginGate.jsx`) | **Audited (Defects)** |
| **Global Shell** | All `/admin/*` | Sidebar, header, search `Ctrl+K`, density toggle, SSE pill, notifications drawer | ⚠️ (`AUD-06`, `AUD-07`, `AUD-28`) | ✅ | ✅ | ✅ | 🚫 (no UI toggle) | ✅ (nav, collapse, drawer) | ✅ (`AdminShell.jsx`, `routeRegistry.js`) | **Audited (Defects)** |
| **Command Centre** | `/admin/dashboard` | 12 real PG widgets, KPI strip, Priority Inbox, charts, scope filters | ⚠️ (`AUD-08`, `AUD-19`, `AUD-25`) | ✅ | ⚠️ (`AUD-25`) | ✅ | 🚫 (source P0: `AUD-02`) | ✅ (read-only load, SSE) | ✅ (`DashboardPage.jsx`, `commandCentre.*`) | **Audited (Defects)** |
| **Customers & Assets** | `/admin/customers` | Directory, KPI strip, filters, split/drawer `CustomerDetailPanel` | ✅ | — | ✅ (cards) | ✅ | 🚫 | ✅ (list, nav) · 🔒 (CRUD) | ✅ (`CustomersPage.jsx`, `CustomerDetailPanel.jsx`) | **Audited** |
| **Leads & Pipeline** | `/admin/leads` | Pipeline KPI strip, filters, leads table, create/convert modal | ⚠️ (`AUD-24`) | — | — | ✅ | 🚫 | ✅ (list) · 🔒 (create/convert) | ✅ (`LeadsPage.jsx`) | **Audited (Defects)** |
| **Bookings & Calendar** | `/admin/bookings` | `Bookings`, `Plans`, `Unified Calendar` tabs, filters, `NewBookingModal` | ⚠️ (`AUD-07`, `AUD-22`, `AUD-23`) | — | ✅ (cards) | ✅ | 🚫 | ✅ (tabs) · 🔒 (booking create/cancel) | ✅ (`BookingsPage.jsx`, `NewBookingModal.jsx`) | **Audited (Defects)** |
| **Operations & Execution** | `/admin/operations` | `Daily Cleaning (DCC)`, `Other Services`, `Attention Required` | ⚠️ (`AUD-21`) | — | ✅ (cards) | ✅ | 🚫 | ✅ (tabs) · 🔒 (verify/complete) | ✅ (`OperationsPage.jsx`, `ServiceJobReport.jsx`) | **Audited (Defects)** |
| **Route Planning** | `/admin/routes` | Route list, stop sequencer, unassigned queue, temp cover | ✅ | — | ✅ | ✅ | 🚫 | ✅ (read-only) · 🔒 (reorder/save) | ✅ (`RoutesPage.jsx`) | **Audited** |
| **Staff & Workforce** | `/admin/staff` | `Directory`, `Attendance`, `Schedule`, `Dispatch`, `Routes & Teams` | ⚠️ **P0** (`AUD-03`, `AUD-08`) | — | — | ✅ | 🚫 | ✅ (all 5 tabs) · 🔒 (PIN/leave) | ✅ (`StaffPage.jsx`, `MonthlyAttendanceReportPanel.jsx`) | **Audited (Critical Defect)** |
| **Staff Live Operations** | `/admin/tracking` | `Live Staff` (Google Map), `Daily Route`, `Stoppages` | ⚠️ (`AUD-07`) | — | ⚠️ (`AUD-12` overflow) | ✅ | 🚫 | ✅ (map loads, tabs) | ✅ (`StaffTrackingPage.jsx`, `TrackingMap.jsx`) | **Audited (Defects)** |
| **Contracts & Entitlements** | `/admin/contracts` | Contracts list, watchlist, due consumables, `Solar Ops`, lifecycle | ⚠️ (`AUD-11`) | — | — | ✅ | 🚫 | ✅ (list, tabs) · 🔒 (renew/cancel) | ✅ (`ContractsPage.jsx`, `EntitlementHistoryModal.jsx`) | **Audited (Defects)** |
| **Solar Cleaning** | `/admin/solar` | `Solar Services`, `Rate Card`, `AMC Plans`, `Quotes/Contracts/Visits` | ⚠️ **P0** (`AUD-01`, `AUD-05`, `AUD-19`) | — | — | ✅ | 🚫 | ✅ (tabs) · 🔒 (save/cancel) | ✅ (`SolarWorkspacePage.jsx`, `SolarContractsVisitsTab.jsx`, `SolarPriceBookPanel.jsx`) | **Audited (Critical Defect)** |
| **Services & Add-ons** | `/admin/catalogue` | Services, Add-ons, versions, city availability | ✅ | — | — | ✅ | 🚫 | ✅ (list) · 🔒 (upsert/retire) | ✅ (`CataloguePage.jsx`) | **Audited** |
| **Pricing & Packages** | `/admin/pricing` | Packages, Solar Tiers (dup), versions, quote simulator | ⚠️ (`AUD-11`, `AUD-30`) | — | — | ✅ | 🚫 | ✅ (list, tabs) · 🔒 (upsert) | ✅ (`PricingPackagesPage.jsx`) | **Audited (Defects)** |
| **Record Payment** | `/admin/record-payment` | Cashier entry (Cash/UPI/Bank/Staff custody), recent snapshot | ✅ | — | — | ✅ | 🚫 | ✅ (render) · 🔒 (payment submit) | ✅ (`RecordPaymentPage.jsx`) | **Audited** |
| **Finance & Billing** | `/admin/finance` | `Bills`, `Payments`, `Verify Queue`, loose `Credits`/`Reconciliation` | ⚠️ (`AUD-08`, `AUD-17`, `AUD-20`) | — | ✅ (cards) | ✅ | 🚫 | ✅ (tabs) · 🔒 (verify/refund/reverse) | ✅ (`FinancePage.jsx`, `billing/*`) | **Audited (Defects)** |
| **Monthly Salaries** | `/admin/payroll` | Runs, compensation rules, advances, fuel claims | ⚠️ (`AUD-08`) | — | — | ✅ | 🚫 | ✅ (tabs) · 🔒 (calc/approve/settle) | ✅ (`PayrollPage.jsx`, `FuelClaimsPanel.jsx`) | **Audited (Defects)** |
| **Reports & Exports** | `/admin/reports` | 14 report definitions, preview table, CSV export | ⚠️ (`AUD-04`, `AUD-21`) | — | — | ✅ | 🚫 | ✅ (report switch) · 🔒 (CSV download) | ✅ (`ReportsPage.jsx`, `reportsExportService.js`) | **Audited (Defects)** |
| **Communication Center** | `/admin/communications` | `Overview`, `Conversations`, `Delivery Activity`, `Settings` | ✅ | — | — | ✅ | 🚫 | ✅ (tabs, scope) · 🔒 (send/retry) | ✅ (`CommunicationsPage.jsx`, `communications/*`) | **Audited** |
| **AI & Product Intelligence** | `/admin/ai-intelligence` | Ops Centre (`Overview`, `Approvals`, `Activity`, `Requests`), AI Settings | ✅ | — | — | ✅ | 🚫 (source: `AUD-06`) | ✅ (render) · 🔒 (approve/lock) | ✅ (`AiProductIntelligencePage.jsx`, `aiWorkspace.css`) | **Audited (Dark Mode Gap)** |
| **CWP Settings** | `/admin/settings` | 12 grouped config panels incl. Branding, Shifts, Geofence, Billing, Payroll | ⚠️ (`AUD-07`, `AUD-08`, `AUD-10`, `AUD-30`) | — | — | ✅ | 🚫 | ✅ (nav, render) · 🔒 (save) | ✅ (`CwpSettingsPage.jsx`) | **Audited (Defects)** |
| **System Administration** | `/admin/security` | Sessions, Trusted Devices, Roles, Audit, Org CRUD + 4 dup tabs | ⚠️ (`AUD-10`) | — | — | ✅ | 🚫 | ✅ (tabs) · 🔒 (revoke/CRUD) | ✅ (`SecuritySettingsPage.jsx`) | **Audited (Defects)** |

---

## Cross-Module & Shared Asset Verification

| Asset / Check | Method | Result |
|---|---|---|
| `AppIcon.jsx` vs all `admin-react/src/` usages | Automated Node static audit (`static_audit.cjs` + `deep_audit.cjs`) | **27 unique missing icons** (`AUD-07`). |
| Permission keys vs `services/orgScopeService.js` | Static grep across `admin-react/src/` | **1 non-existent key** (`'org.manage'` in `SolarWorkspacePage.jsx:26`, `AUD-05`). |
| Unused/orphaned components (`admin-react/src/`) | Static import graph across 124 files | **3 unused files:** `CustomerProfileDrawer.jsx`, `CustomerContextPanel.jsx`, `WorkforceOpsPanel.jsx` (`AUD-13`). |
| `StatusBadge` prop validation | Static grep for `<StatusBadge ... status=` | **3 broken call sites** (`AUD-01`). |
| Production bundle sizes (`public/admin-react/assets/`) | File size scan across 99 built assets | **1,851.2 KB JS** (`309.9 KB` entry), **138.7 KB CSS** (`AUD-18`). |
| `window.confirm` / `alert` / `prompt` scan | Static scan across 124 files | **3 `window.confirm()` calls** (`AUD-16`). |
| `<img>` `alt` & `target="_blank"` `rel` scan | Static scan across 124 files | **8 `<img>` missing `alt`, 10 links missing `rel`** (`AUD-15`). |
| Report preview vs server export parity | `ReportsPage.jsx` vs `services/reportsExportService.js` | **8+ report filter mismatches** (`AUD-04`). |
| Authoritative docs reviewed | Direct read | `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_TARGET_UX_ARCHITECTURE.md`, `CWP_CANONICAL_ARCHITECTURE_MAP.md`, `CWP_PHASE1_FUNCTIONAL_AUDIT_AND_REMEDIATION_REPORT.md`, `CWP_PHASE1_BUSINESS_WORKFLOW_ACCEPTANCE_MATRIX.md`, `CWP_PHASE2_UI_UX_HANDOVER_REGISTER.md`, `AGENTS.md`. |
| **Non-Admin-Panel items out of scope** | Excluded by task scope | Staff PWA (`staff-react/`), Public Website (`public/home.html` / `public/js/home.js` — noted in `UX-05`), backend API mutations, DB migrations, Railway deploy. |
| **Read-only safeguard compliance** | Verified | **0 source edits, 0 DB writes, 0 git mutations, 0 PII exposed.** |

---

## Remaining Unverified Items (For Phase 6 Sign-Off)

1. Live visual verification of **Dark Mode** across all 20 routes once the `AdminShell.jsx` theme switcher (`AUD-06`) is implemented.
2. Live Playwright overflow matrix across intermediate viewport widths (`320px`, `360px`, `375px`, `414px`, `1024px`, `1280px`, `1920px`).
3. Live end-to-end mutating flows (create booking, allocate payment, cancel/refund, leave approval, communication send) on `DB-DEV` after Phase 0–5 fixes.
4. Automated `axe-core` scan and live screen-reader (NVDA/VoiceOver) keyboard audit.
