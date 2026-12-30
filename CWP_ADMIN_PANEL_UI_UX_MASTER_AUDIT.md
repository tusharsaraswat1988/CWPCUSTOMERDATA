# CWP Admin Panel — Comprehensive UI/UX, Product Design & Functional Experience Master Audit

**Document Status:** Read-Only Comprehensive Audit (No Code, DB, Config, or Git Mutations Performed)  
**Audit Date:** 30 December 2026  
**Target Application:** CWP Admin Portal (`/admin`, source `admin-react/src/`, bundle `public/admin-react/`)  
**Live Environment Inspected:** `http://localhost:3005/admin` backed by `DB-DEV` (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Authoritative Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_TARGET_UX_ARCHITECTURE.md`, `CWP_CANONICAL_ARCHITECTURE_MAP.md`, `CWP_PHASE1_FUNCTIONAL_AUDIT_AND_REMEDIATION_REPORT.md`, `CWP_PHASE1_BUSINESS_WORKFLOW_ACCEPTANCE_MATRIX.md`, `CWP_PHASE2_UI_UX_HANDOVER_REGISTER.md`, `AGENTS.md`

> **Companion Deliverables:**
> - [CWP_ADMIN_PANEL_UI_UX_FINDINGS_REGISTER.md](CWP_ADMIN_PANEL_UI_UX_FINDINGS_REGISTER.md) — Deliverables C, D & F (`AUD-01`–`AUD-36`, UI Consolidation Register, Component Purpose Decisions, Responsive & Accessibility Register)
> - [CWP_ADMIN_PANEL_DESIGN_SYSTEM_RECOMMENDATIONS.md](CWP_ADMIN_PANEL_DESIGN_SYSTEM_RECOMMENDATIONS.md) — Deliverable G (Design System, Semantic Tokens, Theme Architecture, Reusable Component Standards)
> - [CWP_ADMIN_PANEL_UI_UX_IMPLEMENTATION_ROADMAP.md](CWP_ADMIN_PANEL_UI_UX_IMPLEMENTATION_ROADMAP.md) — Deliverable I (Phases 0–6 Execution Roadmap)
> - [CWP_ADMIN_PANEL_AUDIT_COVERAGE_REGISTER.md](CWP_ADMIN_PANEL_AUDIT_COVERAGE_REGISTER.md) — Deliverable J (Complete 20-Route Coverage Matrix & Workflow Verification)

---

## Deliverable A — Executive Summary

### Overall Score: **6.3 / 10** (`6.27` weighted)

| Audit Category | Weight | Score (/10) | Weighted | Evidence Summary |
|---|---:|---:|---:|---|
| Functional usability and reliability | 20% | **6.8** | 1.36 | Core Phase 1 business logic is solid and backed by PostgreSQL; deducted for empty `<StatusBadge status=...>` pills (`AUD-01`), broken `org.manage` permission check (`AUD-05`), disappearing report filters (`AUD-04`), and native `window.confirm()` (`AUD-16`). |
| Operational workflow efficiency | 15% | **6.5** | 0.98 | `NewBookingModal` separates packages vs one-time bookings cleanly, and Record Payment is a dedicated cashier flow; deducted for unused `CustomerContextPanel.jsx` (`AUD-13`, forcing tab/module switching), duplicated settings/solar flows (`AUD-10`, `AUD-11`), and imperative redirects (`AUD-17`). |
| Information architecture and navigation | 15% | **5.8** | 0.87 | 7 logical sidebar groups exist, but `WorkspaceNav` hides `Leads`, `Packages`, and `Solar` from top-level sidebar discovery (`AUD-28`), Solar spans 4 routes (`AUD-11`), Settings & Security duplicate 4 configuration panels (`AUD-10`), and Finance floats 2 loose action buttons outside its tab strip (`AUD-20`). |
| Data presentation and business clarity | 10% | **5.6** | 0.56 | Strong real-data integrity (zero dummy KPIs), but raw SQL/view names (`v_payments_effective`, `public.bookings`, `public.billing_documents`), owner-decision codes (`D-09`, `D-10`, `D-12`, `D-13`, `D-18`, `OD-ATT-02`), `migration 077/078`, `SHIFT_NOT_CONFIGURED`, and `HTTP 403/409` leak directly into business screens (`AUD-08`), plus 5 competing status label formatters (`AUD-14`). |
| Visual design and consistency | 10% | **6.2** | 0.62 | Clean Midnight Navy + Electric Cyan enterprise aesthetic and crisp compact density preset; deducted for 27 missing icons rendering `CircleDot` (`AUD-07`), dark-mode 3-layer CSS conflict (`AUD-02`, `AUD-06`), duplicate `<h1>` headings (`AUD-19`), mixed table header casing (`AUD-22`), and boxed eye icon inside password input (`AUD-26`). |
| Accessibility | 10% | **5.5** | 0.55 | Good foundations: `<dialog>` with `aria-labelledby`, keyboard-navigable `Tabs`, `Skip to content` link, `prefers-reduced-motion`, `forced-colors`. Deducted for empty status pills (`AUD-01`), severe dark-mode contrast break in Command Centre (`AUD-02`), 8 `<img>` missing `alt` (`AUD-15`), `window.confirm()`, `390px` password toggle overflow (`AUD-09`), and misleading empty states (`AUD-21`). |
| Mobile and responsive usability | 10% | **6.7** | 0.67 | `DataTable` converts to mobile cards cleanly on `< 768px` with zero page overflow on Dashboard, Customers, Bookings, Operations, Routes, and Finance. Deducted for `Staff → Attendance` `1440px` horizontal clipping (`AUD-03`), `Tracking → Stoppages` `569.5px` raw table overflow on `390px` (`AUD-12`), and Login `Show password` `44px` protrusion (`AUD-09`). |
| System feedback and error handling | 5% | **6.8** | 0.34 | Consistent `LoadingState` / `EmptyState` / `ErrorState` primitives, toast notifications, and `ErrorBoundary` chunk-reload recovery. Deducted for empty status pills, misleading empty-state copy on filter-less views (`AUD-21`), and raw technical text in alerts (`AUD-08`). |
| Perceived performance | 5% | **6.4** | 0.32 | Lazy route chunks with hover/focus preloading and React Query caching; deducted for `1,851.2 KB` total JS (`309.9 KB` entry chunk, 3 modules > 120 KB), 14 monolithic files > 1,200 lines (`AUD-18`), duplicate `/api/v1/branding/public` fetch on login load, and transient SSE resets (`AUD-29`). |
| **Total** | **100%** | — | **6.27 → 6.3 / 10** | Solid backend-connected operational MVP transitioning toward cohesive enterprise SaaS; needs consolidation, token unification, and defect remediation before scaling across cities and non-technical operators. |

### Three Most Important Findings

1. **Silent UI Correctness & Visibility Defects (`AUD-01`, `AUD-03`, `AUD-05`):** Three live defects actively hide status or controls from operators: `<StatusBadge status=... />` renders empty blank pills across Solar Services, Solar AMC Plans, and Entitlement History; `Staff → Attendance` clips KPIs, `Refresh`, and `Add Staff` off-screen even at `1440×900` due to an unconstrained `<select>` dropdown; and `SolarWorkspacePage` checks a non-existent `'org.manage'` permission key.
2. **Dark Mode Architecture Breakdown & Missing Theme Control (`AUD-02`, `AUD-06`):** `ThemeProvider` is mounted in `App.jsx` with **zero UI switcher**, and three incompatible dark-mode systems collide: `tokens.css` uses `data-resolved-theme="dark"`, `aiWorkspace.css` targets `data-theme="dark"` (never set), and `commandCentre.css` hardcodes `#ffffff` / `#f8fafc` card backgrounds whose inner Tailwind text is inverted to light gray by `tokens.css` — creating unreadable white-on-white cards in dark mode.
3. **Fragmentation, Dead Code & Developer Jargon Leakage (`AUD-08`, `AUD-10`, `AUD-11`, `AUD-13`):** Internal SQL views (`v_payments_effective`), migration numbers (`migration 077/078`), owner-decision codes (`D-09`–`D-18`, `OD-ATT-02`), and `HTTP 403/409` appear on owner-facing screens. Meanwhile, **3,612 lines of code sit duplicated or unused** (`CustomerProfileDrawer.jsx`, `CustomerContextPanel.jsx`, `WorkforceOpsPanel.jsx`), Solar lives across 4 routes, and Settings/Security mount 4 identical configuration panels.

### Product Maturity Assessment

- **Domain & Backend Fidelity:** High (Phase 1 remediated P1-01–P1-10 against canonical Neon PostgreSQL).
- **UI/UX Cohesion:** **Developing / Transitional (Phase 2 Ready)** — visually professional at a glance on light desktop screens, but architecturally uneven due to incremental screen additions, overlapping legacy/v2 tabs, and an incomplete design-token migration.
- **Biggest Business Risks:**
  - Operators misreading or missing status on Solar Services/AMC Plans (`AUD-01`) or missing `Add Staff`/attendance actions at `1440px` (`AUD-03`).
  - Finance/admin confusion from seeing `D-12`/`D-13`/`HTTP 403/409` or mismatched report preview vs CSV export filters (`AUD-04`).
  - Operators jumping across 4 Solar routes, 2 Settings routes, and detached Customer screens, increasing training time and error risk across cities.
  - Dark-mode OS users encountering unreadable Command Centre cards (`AUD-02`).
- **Biggest Opportunities:**
  - Wiring the existing shared `CustomerContextPanel.jsx` (after consolidating label helpers & replacing `window.confirm`) eliminates 3–5 screen hops per booking/job check.
  - One unified design-token + icon fix (`AppIcon.jsx` + `tokens.css` + `StatusBadge` guard + theme switcher) resolves 27 missing icons, dark-mode collisions, and blank pills in a single Phase 1 batch.
  - Removing ~2,000+ lines of orphaned modules and collapsing duplicated Settings/Solar mounts drastically reduces maintenance cost and bundle size.

### Total Findings by Severity

| Severity | Count | Key IDs |
|---|---:|---|
| **P0 — Critical** | **3** | `AUD-01`, `AUD-02`, `AUD-03` |
| **P1 — Major** | **15** | `AUD-04` – `AUD-18` |
| **P2 — Minor** | **12** | `AUD-19` – `AUD-30` |
| **P3 — Enhancement** | **6** | `AUD-31` – `AUD-36` |
| **Total** | **36** | `AUD-01` – `AUD-36` |

### Audit Coverage & Verification Limitations

- **Source-Verified:** All 20 routes, `AdminShell.jsx`, `LoginGate.jsx`, `routeRegistry.js`, `tokens.css`, `commandCentre.css`, `aiWorkspace.css`, `AppIcon.jsx`, shared UI primitives (`components/ui/*`), `businessLanguage.js`, `themeContext.jsx`, `densityContext.jsx`, `reportsExportService.js`, `orgScopeService.js`, and bundle output (`public/admin-react/assets/`).
- **Live Browser Verified (`http://localhost:3005/admin`):** Unauthenticated Login screen (`1440×900`, `390×844`) and authenticated read-only session across all 20 routes at `1440×900` (Light Mode), plus `768×1024` (Dashboard) and `390×844` (Dashboard, Customers, Bookings, Operations, Routes, Tracking, Finance).
  - *Note:* `http://localhost:3000/admin` serves a separate local app (**BidWar**); CWP Admin is served on port `3005`.
- **Explicitly Not Verified:**
  1. **Dark mode live screenshot rendering:** No UI toggle exists in the app, and browser sandbox cannot emulate `prefers-color-scheme: dark`. Root causes are confirmed from source CSS (`tokens.css`, `commandCentre.css`, `aiWorkspace.css`).
  2. **Mutating UI submissions:** Per audit safeguards, no bookings, payments, cancellations, leave approvals, communications, or deletes were executed live; write workflows are evaluated from source code + verified Phase 1 test reports.
  3. **Automated axe-core / Screen Reader traversal:** Manual keyboard/ARIA/contrast evaluation performed from DOM and source inspection; live NVDA/VoiceOver and full WCAG automated sweep remain required in Phase 6.
  4. **Intermediate viewport widths (`320px`, `360px`, `375px`, `414px`, `1024px`, `1280px`, `1920px`):** Assessed via Tailwind/CSS breakpoint audit; live screenshot verification covered `1440×900`, `768×1024`, and `390×844`.

---

## Deliverable B — Module-Wise Scorecard

Scores are out of `10` (evidence-weighted; no inflation for light-desktop cosmetics where functional, jargon, or overflow defects exist).

| Module (`/admin/...`) | Usability | Functionality | Visual Design | Accessibility | Responsiveness | Overall | Priority |
|---|---:|---:|---:|---:|---:|---:|:---:|
| **Login Gate** | 7.0 | 8.5 | 6.2 | 6.0 | 4.5 | **6.4** | **P1** |
| **Global Shell & Header** (`AdminShell`) | 6.5 | 7.5 | 6.5 | 6.5 | 8.0 | **7.0** | **P1** |
| **Command Centre** (`/dashboard`) | 6.5 | 7.5 | 5.8 | 4.0 | 7.5 | **6.3** | **P0** |
| **Customers & Assets** (`/customers`) | 7.5 | 8.0 | 7.2 | 6.5 | 8.0 | **7.4** | **P2** |
| **Leads & Pipeline** (`/leads`) | 6.8 | 7.8 | 6.5 | 6.5 | 7.0 | **6.9** | **P2** |
| **Bookings & Calendar** (`/bookings`) | 6.2 | 7.5 | 6.0 | 6.0 | 7.5 | **6.6** | **P1** |
| **Operations & Execution** (`/operations`) | 7.0 | 7.8 | 6.8 | 6.2 | 7.5 | **7.1** | **P2** |
| **Route Planning** (`/routes`) | 7.5 | 8.0 | 7.2 | 6.5 | 7.8 | **7.4** | **P3** |
| **Staff & Workforce** (`/staff`) | 5.5 | 7.0 | 6.0 | 5.2 | 4.0 | **5.5** | **P0** |
| **Staff Live Operations** (`/tracking`) | 6.5 | 7.5 | 6.5 | 5.8 | 4.8 | **6.2** | **P1** |
| **Contracts & Entitlements** (`/contracts`) | 6.2 | 7.2 | 6.4 | 5.8 | 6.8 | **6.5** | **P1** |
| **Solar Cleaning** (`/solar`) | 5.5 | 4.5 | 5.8 | 4.5 | 6.8 | **5.4** | **P0** |
| **Services & Add-ons** (`/catalogue`) | 7.0 | 7.5 | 6.8 | 6.5 | 7.2 | **7.0** | **P2** |
| **Pricing & Packages** (`/pricing`) | 6.4 | 7.2 | 6.5 | 6.2 | 7.0 | **6.7** | **P1** |
| **Record Payment** (`/record-payment`) | 7.5 | 8.0 | 7.2 | 6.5 | 7.2 | **7.3** | **P2** |
| **Finance & Billing** (`/finance`) | 6.0 | 7.5 | 6.0 | 5.8 | 7.0 | **6.5** | **P1** |
| **Monthly Salaries** (`/payroll`) | 6.0 | 7.2 | 6.4 | 6.0 | 6.8 | **6.5** | **P1** |
| **Reports & Exports** (`/reports`) | 5.2 | 5.5 | 6.5 | 5.5 | 7.0 | **5.9** | **P1** |
| **Communication Center** (`/communications`) | 7.2 | 7.8 | 7.2 | 6.8 | 7.2 | **7.2** | **P2** |
| **AI & Product Intelligence** (`/ai-intelligence`) | 6.8 | 7.5 | 6.5 | 6.2 | 7.2 | **6.8** | **P1** |
| **CWP Settings** (`/settings`) | 5.2 | 6.8 | 5.8 | 5.8 | 6.8 | **6.1** | **P1** |
| **System Administration** (`/security`) | 5.6 | 7.2 | 6.2 | 6.0 | 6.8 | **6.4** | **P1** |

---

## Deliverable E — Workflow Improvement Register

Step counts reflect UI interactions (clicks/navigations/tab switches) required in the current app vs the consolidated target workflow.

| Workflow | Current Steps | Existing Friction | Proposed Steps | Expected Improvement |
|---|---:|---|---:|---|
| **Check customer, active packages & dues from a Booking or Job** | 6–7 | `CustomerContextPanel.jsx` is unused (`AUD-13`); operator must leave `/bookings` or `/operations`, open `/customers`, search customer, switch to Plans/Financial tabs, or navigate to `/finance`. | 1–2 | Slide-over `CustomerContextPanel` drawer directly from row click shows contact, assets, entitlements, assignment alerts, reconciled dues & cash payment button without losing context (~70% faster). |
| **Create Booking → Assign Staff → Verify Payment** | 5–6 | `BookingsPage` mixes 5 header actions + 6 stacked filters; creating a package/booking then switching to Operations or Finance breaks context; no inline quick-assign chip in main row. | 3 | Streamlined `NewBookingModal` with Step 0 type picker + contextual post-save actions (`Assign Staff` / `Record Cash Payment`) in drawer. |
| **Lead → Customer Conversion (with Duplicate Check)** | 4–5 (dense modal) | Single tall vertical form in `LeadsPage.jsx` with no inline duplicate-phone match preview before submit; harder on smaller screens (`UX-06`). | 3 | Visual 3-step drawer (`Customer` → `Assets` → `Location`) with live duplicate-phone lookup prevents duplicate customer creation and lowers cognitive load. |
| **Preview & Export Scoped Report (`bookings_register`, `special_jobs`, etc.)** | Broken / 4+ | `ReportsPage.jsx` hides BU, City, and IST Date Range filters on 8+ reports that `/api/v1/reports/export` supports (`AUD-04`); operator cannot verify what CSV contains before download. | 2 | Fetch filter metadata from `GET /api/v1/reports/definitions` so Preview and Export share identical BU/City/DateRange controls; accurate row counts & scope badge. |
| **Manage Solar Services, Rate Card, AMC Plans & Visits** | 4 routes | Fragmented across `/solar`, `/pricing?tab=solar`, `/contracts?tab=solar_ops`, and `/catalogue` (`AUD-11`); operators guess which screen owns the change; status pills are blank (`AUD-01`). | 1–2 | Consolidate Solar commercial & visit management in `/solar` (authoritative), link `/contracts` directly to `/solar?tab=contracts_visits`, remove duplicate solar pricing tab in `/pricing`. |
| **Configure Shifts, Geofences, Calendar, Billing & Accounts** | 2 routes + embeds | Operators face identical panels in `/settings` AND `/security` (4 duplicated panels) plus `/finance` (`BillingSettingsTab`, `ReceivingAccountsTab`) and embedded `PayrollPage` (`AUD-10`). | 1 | Single canonical home per setting: `/settings` owns business/operational/billing/attendance config; `/security` owns ONLY sessions, trusted devices, roles & org hierarchy CRUD; link cleanly between them. |
| **Record Payment → Verify → Allocate → Check Balance** | 4–5 | `FinancePage` uses imperative redirects (`?tab=record`, `?tab=settings`, `?tab=accounts_report`), hides Refunds & Reconciliation as loose floating buttons outside the tab bar (`AUD-20`), and shows `D-13`/`HTTP 403/409` jargon (`AUD-08`). | 2–3 | All 5 Finance workflows sit as first-class tabs (`Bills`, `Payments`, `Verify Queue`, `Credits & Refunds`, `Reconciliation`) with direct links to `/record-payment` and `/settings?section=billing`. |
| **Review Staff Attendance Exceptions & Add Staff** | Blocked at `1440px` | On `/staff?tab=attendance`, wide `<option>` text in `MonthlyAttendanceReportPanel` pushes right controls (`Refresh`, `Add Staff`, KPI 4) off-screen (`AUD-03`); `SHIFT_NOT_CONFIGURED` raw token shown. | 1 | Constrained `min-w-0 max-w-xs` dropdown + plain-English `No Shift Assigned` badge with inline link to `Staff Schedule`. |

---

## Deliverable H — Top Three Redesigns

### Redesign 1: Unified Settings, Security & Dark-Mode/Design-System Shell

- **Existing Problem:** `AdminShell.jsx` has no theme switcher, 2 sidebar icons fall back to `CircleDot`, `commandCentre.css` breaks dark mode, `aiWorkspace.css` uses a mismatched attribute (`data-theme="dark"`), and `/settings` duplicates 4 panels with `/security` + 2 with `/finance` + embeds all of `PayrollPage`.
- **Proposed Information Hierarchy:**
  - **Header (Single Row):** Breadcrumb | Global Search (`Ctrl+K`) | Global Scope Pill (Active BU/City) | Density (`Cmp/Std/Cmf`) | **Theme Toggle (`System / Light / Dark`)** | Live SSE Pill | Notifications Bell | User Menu + Sign Out.
  - **`/settings` (Business & Operations Config):** Single owner for Branding, Business Summary, Customers, Staff Policies, Attendance & Shifts, Geofences, Calendar & Hours, Billing & Numbering, Receiving Accounts, Communications, Catalogue Policies.
  - **`/security` (Admin Security & Access):** Exclusively Sessions, Trusted Devices, Roles & Permissions Reference, Audit Logs, and Organization Hierarchy CRUD (with deep-links to `/settings`).
- **Component Placement & Interaction:**
  ```text
  [Header] Admin / Settings            [Search] [BU: All v] [Cmp|Std|Cmf] [Theme] [● Live] [Bell] [User]
  ┌─────────────────────┬───────────────────────────────────────────────────────────────┐
  │ Settings Search     │ [Section Title + Plain-English Description + Save Status]     │
  │ • App Branding      │ ───────────────────────────────────────────────────────────── │
  │ • Business Units ↗  │  Authoritative Panel (mounted ONCE, zero duplicate copies)    │
  │ • Customers         │  e.g. ShiftDefinitionsPanel | GeofenceConfigTab |             │
  │ • Attendance/Shifts │       CalendarSettingsPanel | BillingSettingsTab              │
  │ • Billing & GST     │ ───────────────────────────────────────────────────────────── │
  │ • Receiving Accts   │  Contextual Link: "View active payroll runs → /payroll"       │
  └─────────────────────┴───────────────────────────────────────────────────────────────┘
  ```
- **Mobile Layout (`390px`):** Settings category rail collapses into a sticky horizontal chip/dropdown switcher above the active panel; theme toggle sits inside mobile drawer alongside Density Switcher.
- **Before vs After:** Operators stop bouncing between `/settings`, `/security`, `/finance`, and `/payroll` hunting for which copy of a panel is authoritative; dark mode becomes predictable and 100% WCAG-readable across every screen.
- **Acceptance Criteria:**
  1. Single `data-resolved-theme` attribute drives `tokens.css`, `commandCentre.css`, and `aiWorkspace.css` with zero `!important` global hacks.
  2. Theme toggle switches `System / Light / Dark` cleanly and persists in `localStorage` (`cwp-color-scheme`).
  3. Zero configuration panel mounted in more than one top-level route.
  4. Zero `CircleDot` fallback icons anywhere in sidebar or settings rail.
- **Quick Checklist:**
  - [ ] Add theme toggle button (`Sun`/`Moon`/`Monitor`) in `AdminShell.jsx` header & mobile drawer.
  - [ ] Refactor `commandCentre.css` & `aiWorkspace.css` to consume `--cwp-*` semantic tokens exclusively.
  - [ ] Complete all 27 missing entries in `AppIcon.jsx`.
  - [ ] Remove duplicate mounts in `SecuritySettingsPage.jsx`, `FinancePage.jsx`, and `CwpSettingsPage.jsx` (`PayrollPage` → compact policy card + link to `/payroll`).
  - [ ] Strip all `D-xx`, `OD-ATT-02`, `migration 077/078` strings from UI copy.

---

### Redesign 2: Solar Cleaning & Contracts Single Source of Truth (`/solar` + `/contracts`)

- **Existing Problem:** Solar capabilities are split across `/solar`, `/pricing?tab=solar`, `/contracts?tab=solar_ops`, and `/catalogue`; `SolarWorkspacePage` renders duplicate `<h1>` headings, checks non-existent `'org.manage'`, and displays **empty blank status pills** across all Solar Services & Solar AMC Plans rows.
- **Proposed Information Hierarchy:**
  - `/solar` owns the complete Solar business line under **3 crisp tabs** (with AdminShell owning the sole `<h1>`):
    1. **Services & AMC Plans** (Solar services + Solar AMC plan definitions + clear `Active` / `Inactive` badges)
    2. **Rate Card & Slabs** (`SolarPriceBookPanel` — authoritative panel-count slab pricing, replacing `/pricing?tab=solar`)
    3. **Quotations, Contracts & Visits** (`SolarContractsVisitsTab` — single canonical mount with accessible delete/cancel `Dialog`, removing `window.confirm()`)
  - `/contracts` handles **DCC & Visit-Credit Contracts + Renewal Lifecycle + Entitlements**, with a clean summary card + link (`Manage Solar AMC Contracts & Visits → /solar?tab=contracts_visits`) instead of embedding a second copy of `SolarContractsVisitsTab`.
- **Desktop Layout:**
  ```text
  [WorkspaceNav]  Services & add-ons  |  Packages & pricing  |  Solar catalogue (active)
  [Compact KPI Strip]  Solar Services | Active AMC Contracts | Open Visits | Draft Quotes
  [Tabs]  (1) Services & AMC Plans  |  (2) Rate Card & Slabs  |  (3) Quotes, Contracts & Visits
  ───────────────────────────────────────────────────────────────────────────────────────
  Primary DataTable (with explicit <StatusBadge label="Active" tone="success" /> badges)
  ```
- **Mobile Layout (`390px`):** `WorkspaceNav` and tab strip scroll horizontally cleanly; `DataTable` renders structured cards with labeled `Status` badge and `44px` touch action buttons.
- **Before vs After:** Eliminates 4-way navigation confusion, restores visible status pills on every row, fixes permission gating for BU/org admins, and replaces browser `confirm()` alerts with M3 dialogs.
- **Acceptance Criteria:**
  1. Zero blank `StatusBadge` pills on `/solar` and `EntitlementHistoryModal`.
  2. Exactly one `<h1>` per page.
  3. Permission check uses canonical keys (`['org.bu.manage', 'ops.contracts.manage']`) verified against `services/orgScopeService.js`.
  4. `SolarContractsVisitsTab` and Solar pricing tiers live in `/solar` only (linked from `/contracts` and `/pricing`).
- **Quick Checklist:**
  - [ ] Fix `<StatusBadge label={...} tone={...} />` in `SolarWorkspacePage.jsx` (lines 215, 334) and `EntitlementHistoryModal.jsx` (line 158).
  - [ ] Add dev-mode warning or fallback inside `StatusBadge.jsx` if `label` is missing/empty.
  - [ ] Fix `org.manage` → canonical permission key in `SolarWorkspacePage.jsx:26`.
  - [ ] Remove duplicate `<h1>` in `SolarWorkspacePage.jsx:149`.
  - [ ] Replace `window.confirm()` in `SolarContractsVisitsTab.jsx` and `SolarPriceBookPanel.jsx` with `Dialog`.

---

### Redesign 3: Operational Hub Consolidation — Bookings, Operations, Finance & Reports

- **Existing Problem:** `CustomerContextPanel.jsx` (702 lines) exists but is **never imported**, forcing cross-module hops. `ReportsPage.jsx` hides 8+ reports' server-supported filters (`AUD-04`). `FinancePage.jsx` floats 2 workflow buttons outside its tab strip and relies on imperative redirects. `BookingsPage.jsx` stacks 5 buttons + 6 filters with mixed header casing. `Staff → Attendance` overflows at `1440px`.
- **Proposed Information Hierarchy:**
  - **Shared Slide-Over Drawer (`CustomerContextPanel.jsx`):** Embedded in `BookingsPage`, `OperationsPage`, and `ContractsPage` row clicks — displays Identity/Contact, Assets, Active Plans & Entitlement Progress, Staff Assignment Alert, Reconciled Payment Summary (+ `Record Cash Payment` dialog), and expandable Service History.
  - **Finance (`/finance`):** 5 unified tabs (`Bills` | `Payments` | `Verify Queue` | `Credits & Refunds` | `Reconciliation`) + primary `Record Payment` button linking directly to `/record-payment` (no floating loose buttons).
  - **Reports (`/reports`):** Dynamically driven by `GET /api/v1/reports/definitions` so Preview and CSV Export share **100% identical** BU, City, and IST Date Range filters and honest scope indicators.
- **Desktop Layout (Reports Filter Parity):**
  ```text
  [Report Selector: Bookings Register ▼] [BU: All ▼] [City: All ▼] [Date Range (IST)] [Preview] [Export CSV]
  Scope Summary: Business Unit = All · City = All · 01 Dec – 30 Dec 2026 (IST) · Preview cap 250 / Export cap 10,000
  ───────────────────────────────────────────────────────────────────────────────────────
  DataTable (Consistent Title Case sortable headers, mobile card fallback < 768px)
  ```
- **Mobile Layout (`390px`):** Dense filter bars on Bookings, Finance, and Customers collapse behind a `[Filters (N)]` drawer toggle button with active filter chips visible above the cards; sticky footer action bar for primary CTA.
- **Before vs After:** Operators inspect customer context, entitlements, and dues in 1 click without losing table scroll position; Finance loses zero discoverability of Refunds/Reconciliation; Reports Preview always matches exported CSV rows.
- **Acceptance Criteria:**
  1. `CustomerContextPanel.jsx` mounted in `BookingsPage` and `OperationsPage` drawers (with `window.confirm` replaced and status helpers imported from `businessLanguage.js`).
  2. `ReportsPage` reads filter flags from `/api/v1/reports/definitions` — zero disappearing filters on `bookings_register`, `special_jobs`, `dcc_daily_reports`, `solar_visits`, etc.
  3. All 5 Finance sections appear inside `Tabs`; `Record Payment`, `Billing Settings`, and `Receiving Accounts` use direct canonical `<Link>` targets (zero redirects).
  4. `MonthlyAttendanceReportPanel` Staff `<select>` constrained with `min-w-0 max-w-full truncate` — zero horizontal overflow at `1440px` and `390px`.
- **Quick Checklist:**
  - [ ] Fix `MonthlyAttendanceReportPanel.jsx` `<Select>` overflow and verify `/staff?tab=attendance` at `1440×900`.
  - [ ] Convert `ReportsPage.jsx` filter flags to match `services/reportsExportService.js` specs via `/api/v1/reports/definitions`.
  - [ ] Promote `Credits & Refunds` and `Reconciliation` into `FinancePage.jsx` `Tabs`; replace loose buttons.
  - [ ] Wire `CustomerContextPanel.jsx` into `BookingsPage` & `OperationsPage` drawers; remove dead `CustomerProfileDrawer.jsx` and `WorkforceOpsPanel.jsx`.
  - [ ] Normalize `BookingsPage` table headers to Title Case and move secondary filters into a collapsible drawer on mobile.
