# CWP Admin Panel — Prioritised UI/UX Implementation Roadmap

**Companion to:** [CWP_ADMIN_PANEL_UI_UX_MASTER_AUDIT.md](CWP_ADMIN_PANEL_UI_UX_MASTER_AUDIT.md) | [CWP_ADMIN_PANEL_UI_UX_FINDINGS_REGISTER.md](CWP_ADMIN_PANEL_UI_UX_FINDINGS_REGISTER.md)  
**Safeguard Reminder:** After every `admin-react/src/` batch, rebuild with `npm run build:admin`, run relevant tests, and verify changed screens in Chromium (desktop `1440×900`, tablet `768×1024`, mobile `390×844`, Light & Dark modes). Never modify production DB (`ep-still-block`) or `.env.prod*`.

---

## Roadmap Overview

```mermaid
flowchart LR
    P0["Phase 0: Critical Defects<br/>(0.5–1 day)"] --> P1["Phase 1: Design System & Tokens<br/>(1.5–2 days)"]
    P1 --> P2["Phase 2: IA & Navigation Consolidation<br/>(2–3 days)"]
    P2 --> P3["Phase 3: Module UI/UX Fixes<br/>(2–3 days)"]
    P3 --> P4["Phase 4: Workflows & Dead Code<br/>(2–3 days)"]
    P4 --> P5["Phase 5: Mobile & A11y Polish<br/>(1.5–2 days)"]
    P5 --> P6["Phase 6: Regression & Sign-Off<br/>(1 day)"]
```

---

## Phase 0 — Critical Business & Functional Defects

- **Estimated Effort:** 0.5–1 day
- **Dependencies:** None (immediate hotfix batch; zero schema/API changes)
- **Scope (`AUD-01`, `AUD-03`, `AUD-05`, `AUD-09`, `AUD-16`):**
  1. **Fix empty `<StatusBadge>` pills (`AUD-01`):**
     - `admin-react/src/modules/SolarWorkspacePage.jsx` lines 215 & 334
     - `admin-react/src/components/EntitlementHistoryModal.jsx` line 158
     - Add dev warning / fallback inside `admin-react/src/components/ui/StatusBadge.jsx`.
  2. **Fix `1440×900` horizontal clipping on Staff Attendance (`AUD-03`):**
     - `admin-react/src/modules/MonthlyAttendanceReportPanel.jsx` line 134 (`<Select>` width constraints + truncated option text + `min-w-0` parent wrapper).
  3. **Fix non-existent permission key `'org.manage'` (`AUD-05`):**
     - `admin-react/src/modules/SolarWorkspacePage.jsx` line 26 → canonical permission check matching `services/orgScopeService.js`.
  4. **Fix mobile `Show password` overflow & desktop box border (`AUD-09`, `AUD-26`):**
     - `admin-react/src/components/ui/Input.jsx` (`trailingAction` right padding & `44px` mobile height)
     - `admin-react/src/shell/LoginGate.jsx` (borderless adornment + `Public Website` link affordance).
  5. **Replace 3 native `window.confirm()` calls with `<ConfirmDialog>` (`AUD-16`):**
     - `admin-react/src/components/ui/Dialog.jsx` (add reusable `ConfirmDialog`)
     - `CustomerContextPanel.jsx`, `SolarContractsVisitsTab.jsx`, `SolarPriceBookPanel.jsx`.
- **Acceptance Criteria:**
  - Every Solar Service & AMC Plan row shows a readable colored status badge (`Active` / `Inactive`).
  - `/admin/staff?tab=attendance` shows all 4 KPI cards, `Refresh`, and `Add Staff` with zero horizontal scroll at `1440×900` and `1280×720`.
  - Login `Show password` sits cleanly inside the password input at `390×844` and `1440×900`.
  - Zero `window.confirm` occurrences remain in `admin-react/src/`.
- **Regression Risks:** Low. Targeted UI props & CSS constraints only.

---

## Phase 1 — Global Design System, Icons & Unified Dark Mode

- **Estimated Effort:** 1.5–2 days
- **Dependencies:** Phase 0 complete
- **Scope (`AUD-02`, `AUD-06`, `AUD-07`, `AUD-14`, `AUD-27`, `AUD-29`):**
  1. **Unified Dark Mode & Theme Toggle (`AUD-02`, `AUD-06`):**
     - Add `System / Light / Dark` switcher button to `AdminShell.jsx` header and mobile drawer using existing `useTheme()`.
     - Rewrite `admin-react/src/modules/commandCentre/commandCentre.css` to use `--cwp-surface`, `--cwp-section`, `--cwp-border`, `--cwp-interactive` instead of `#ffffff` / `#f8fafc`.
     - Align `admin-react/src/modules/ai/aiWorkspace.css` from `data-theme="dark"` to `data-resolved-theme="dark"` and remove `!important` global overrides on `body`, `.cwp-admin-shell`, `header`, and `dialog`.
  2. **Complete all 27 missing icons (`AUD-07`):**
     - Map all 27 icons listed in Design System Recommendations Section 5 inside `admin-react/src/components/ui/AppIcon.jsx`.
     - Add lightweight check script ensuring zero missing `AppIcon` names.
  3. **Centralize status label & tone dictionary (`AUD-14`):**
     - Promote `admin-react/src/lib/businessLanguage.js` as the single source of truth; remove duplicate helpers from `BookingsPage.jsx`, `OperationsPage.jsx`, and `CustomerContextPanel.jsx`.
  4. **Button `danger` token + chart/map token file (`AUD-27`):**
     - Add `[data-cwp-variant="danger"]` rule in `tokens.css`; create `admin-react/src/lib/chartTokens.js` for `CommandCentreCharts.jsx` & `TrackingMap.jsx`.
  5. **Login network & SSE hygiene (`AUD-29`):**
     - Avoid abort-storm duplicate fetches of `/api/v1/branding/public` in `BrandLogo.jsx`.
     - Soften transient SSE disconnect pill behavior in `AdminShell.jsx`.
- **Acceptance Criteria:**
  - Live Dark Mode verified readable (`≥ 4.5:1` text contrast) across Dashboard, AI Workspace, Bookings, Operations, Finance, Staff, Reports, Settings, and Dialogs.
  - Zero `CircleDot` fallback icons visible anywhere in sidebar, Settings rail, Bookings, or Tracking.
  - Single consistent status terminology (`Awaiting Verification`, `Verified`, `Company Missed`, `Customer Unavailable`, `Unpaid / Due`) across all modules.
- **Regression Risks:** Medium (CSS token updates touch all modules — verify screenshots in both Light & Dark modes).

---

## Phase 2 — Navigation & Information Architecture Consolidation

- **Estimated Effort:** 2–3 days
- **Dependencies:** Phase 1 complete
- **Scope (`AUD-10`, `AUD-11`, `AUD-17`, `AUD-20`, `AUD-28`, `AUD-30`):**
  1. **Single Owner for Settings vs Security (`AUD-10`):**
     - Remove `GeofenceConfigTab`, `ShiftDefinitionsPanel`, `CalendarSettingsPanel`, and `auto_verify_hours` from `SecuritySettingsPage.jsx`; replace with direct links to `/settings?section=...`.
     - Remove `BillingSettingsTab` and `ReceivingAccountsTab` mounts from `FinancePage.jsx`; link cleanly to `/settings?section=billing` and `/settings?section=payments`.
     - Extract compact `CompensationPolicyPanel.jsx` from `PayrollPage.jsx` for `/settings?section=salary` so Settings no longer mounts all 1,476 lines of `PayrollPage`.
     - Fix `CwpSettingsPage.jsx:169` `useMemo` dependency array (`AUD-30`).
  2. **Consolidate Solar Workspace (`AUD-11`):**
     - Keep `/solar` authoritative for Solar Services, Rate Card (`SolarPriceBookPanel`), AMC Plans, Quotes, Contracts & Visits.
     - Replace duplicate `SolarContractsVisitsTab` in `ContractsPage.jsx` and duplicate `solar` tab in `PricingPackagesPage.jsx` with concise summary links to `/solar`.
     - Remove redundant `Solar Rate Card & AMC Plans →` button on `/pricing` (`AUD-30`).
  3. **Promote Finance tabs & standardize SPA routing (`AUD-17`, `AUD-20`):**
     - Move `Credits & Refunds` and `Reconciliation` into `FinancePage.jsx` `Tabs` bar (`Bills | Payments | Verify Queue | Credits & Refunds | Reconciliation`).
     - Replace imperative redirects (`?tab=record`, `?tab=settings`, `?tab=accounts_report`) and migrate `window.location.search` readers across 6 modules to Wouter `useSearch()`.
  4. **Improve child-route discoverability (`AUD-28`, `AUD-35`):**
     - Add page/action quick-jumps inside `Ctrl+K` global search (`AdminShell.jsx`) and optional expandable sub-links for `Customers & CRM` (`Customers`, `Leads`) and `Service Catalogue` (`Services`, `Packages`, `Solar`).
- **Acceptance Criteria:**
  - Zero configuration panels mounted in more than one route.
  - Zero duplicate Solar tabs.
  - Browser Back/Forward works cleanly across every tab/section query param without imperative redirects.
- **Regression Risks:** Medium — update any internal links, drill-downs, or Playwright tests referencing removed `?tab=` URLs (`?tab=solar`, `?tab=record`, `?tab=settings`).

---

## Phase 3 — Module-Level UI/UX & Business Language Improvements

- **Estimated Effort:** 2–3 days
- **Dependencies:** Phase 2 complete
- **Scope (`AUD-04`, `AUD-08`, `AUD-19`, `AUD-21`, `AUD-22`, `AUD-23`, `AUD-24`, `AUD-25`):**
  1. **Unify Reports Preview & CSV Export Filters (`AUD-04`, UX-01):**
     - Fetch `GET /api/v1/reports/definitions` in `ReportsPage.jsx` and pass identical BU, City, and IST Date Range params to preview queries & `/api/v1/reports/export`.
     - Add honest scope badge showing active filters and preview vs export row caps.
  2. **Sanitize all exposed technical jargon (`AUD-08`):**
     - Strip/hide `v_payments_effective`, `public.bookings`, `public.billing_documents` from visible `commandCentreService.js` / `CommandCentreSections.jsx` cards (superadmin collapsible "Source Details" only).
     - Replace `D-09`, `D-10`, `D-12`, `D-13`, `D-18`, `OD-ATT-02`, `migration 077/078`, `SHIFT_NOT_CONFIGURED`, and `HTTP 403/409` with plain business copy across `CwpSettingsPage`, `PayrollPage`, `FuelClaimsPanel`, `BillingDocumentsTab`, `CustomerCreditsAndRefundsTab`, and `StaffPage`.
  3. **Targeted screen polish (`AUD-19`, `AUD-21`, `AUD-22`, `AUD-23`, `AUD-24`, `AUD-25`):**
     - Demote duplicate `<h1>` headings on `/dashboard` and `/solar` (`AUD-19`).
     - Add accurate empty-state copy on `/operations?tab=attention` and `/reports` (`AUD-21`).
     - Fix mixed `<th>` casing on `/bookings` (`AUD-22`).
     - Tighten `/bookings` filter bar (`More Filters` progressive disclosure) (`AUD-23`).
     - Balance `/leads` 8-tile KPI strip (zero orphan `Lost` tile) (`AUD-24`).
     - Soften `/dashboard` icon badges, fix truncated `Confirmed Collections` hint & wrapping middle dots (`AUD-25`).
- **Acceptance Criteria:**
  - Zero SQL table/view names, migration IDs, `D-xx` decision codes, or `HTTP xxx` codes visible on standard business screens.
  - `bookings_register` and `special_jobs` preview tables honor BU, City, and IST Date Range filters matching exported CSV counts.
  - Exactly one `<h1>` on every route.
- **Regression Risks:** Low-to-Medium (verify `test_b9_7_gap_closure.js` and report export tests after changing `ReportsPage.jsx` / `commandCentreService.js`).

---

## Phase 4 — Workflow Optimisation, Duplication Removal & Bundle Splitting

- **Estimated Effort:** 2–3 days
- **Dependencies:** Phase 3 complete
- **Scope (`AUD-13`, `AUD-18`, `AUD-31`, `AUD-32`, `AUD-33`, `AUD-36`):**
  1. **Wire `CustomerContextPanel.jsx` & retire dead code (`AUD-13`, `AUD-31`):**
     - Mount `CustomerContextPanel.jsx` inside `BookingsPage` & `OperationsPage` drawers.
     - Remove unused `CustomerProfileDrawer.jsx` (1,438L) and `WorkforceOpsPanel.jsx` (491L) after verifying zero references.
  2. **Code-split monolithic pages (`AUD-18`):**
     - Split `FinancePage.jsx` (2,463L), `BookingsPage.jsx` (2,125L), `StaffPage.jsx` (1,864L), `ContractsPage.jsx` (1,797L), and `OperationsPage.jsx` (1,702L) into lazy-loaded tab components.
     - Audit `index-*.js` (`309.9 KB`) to ensure optimal vendor chunk splitting.
  3. **Targeted high-value UX upgrades (`AUD-32`, `AUD-33`, `AUD-36`):**
     - Upgrade `ServiceJobReport.jsx` with side-by-side Before/After lightbox, GPS verification distance pill, and dedicated `@media print` layout (`UX-04`).
     - Split Lead Conversion modal into 3-step drawer with duplicate-phone match preview (`UX-06`).
     - Optional Command Centre micro-sparklines & unavailable-dependency explanations (`UX-09`).
- **Acceptance Criteria:**
  - Single click from Bookings/Operations opens full customer context without page navigation.
  - Total dead code reduced by ~1,929 lines; largest route JS chunk reduced below `100 KB` uncompressed (or documented rationale).
- **Regression Risks:** Medium — verify Booking/Operations drawers and CRM modals thoroughly.

---

## Phase 5 — Mobile Responsiveness & WCAG 2.2 AA Accessibility

- **Estimated Effort:** 1.5–2 days
- **Dependencies:** Phase 4 complete
- **Scope (`AUD-12`, `AUD-15`, `AUD-34`):**
  1. **Convert `StoppagesTable` to `DataTable` (`AUD-12`)** so `/tracking?tab=stoppages` renders cards cleanly on `390px`.
  2. **Fix all `alt` and `rel="noopener noreferrer"` defects (`AUD-15`):**
     - All 8 `<img>` elements + 10 `target="_blank"` links across `AttendanceVerificationPanel`, `StaffPage`, `DCCJobDetailDrawer`, `BrandLogo`, `AddressMapPicker`, `CustomerGstPanel`, `BillingDocumentsTab`, `CustomerDetailPanel`, `FinancePage`, `StaffKycPanel`.
  3. **Adopt shared `<CollapsibleFilterBar>` (`AUD-34`)** across Bookings, Finance, Payroll, and Customers on `< 640px`.
  4. **Touch targets, zoom & keyboard pass:**
     - Verify `44×44px` mobile touch targets on critical controls, `200%` text zoom, landscape orientation, and full keyboard `Tab`/`Shift+Tab`/`Esc`/arrow navigation across dialogs, drawers, tabs, and menus.
- **Acceptance Criteria:**
  - Zero horizontal overflow (`scrollWidth <= innerWidth`) across all 20 routes at `320`, `360`, `375`, `390`, `414`, `768`, `1024`, `1280`, `1440`, and `1920px`.
  - Zero axe-core critical/serious violations across representative screens in both Light and Dark modes.
- **Regression Risks:** Low.

---

## Phase 6 — Regression Testing & Final Verification

- **Estimated Effort:** 1 day
- **Dependencies:** Phases 0–5 complete
- **Verification Checklist:**
  - [ ] `npm run build:admin` (0 errors; check bundle size report)
  - [ ] `npm run test` (all unit/integration/security suites pass)
  - [ ] `node tests/test_phase1_browser_chromium_e2e.js` (against `DB-DEV` `ep-weathered-frost-bi6gwflo` only)
  - [ ] Automated Playwright matrix across `320px`–`1920px`, **both Light & Dark modes** (via new theme toggle), checking zero `console.error`, zero 5xx, zero empty `.cwp-status`, single `<h1>`, and zero overflow.
  - [ ] Manual keyboard-only + screen-reader smoke check (NVDA/VoiceOver) on Login, Dashboard, Bookings Drawer, Record Payment, and `ConfirmDialog`.
  - [ ] Re-verify `CWP_ADMIN_PANEL_AUDIT_COVERAGE_REGISTER.md` — mark every cell verified and update scores.
- **Exit Criteria:** Zero P0/P1 findings remaining open; documented sign-off before any production release consideration.
