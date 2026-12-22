# CWP WS-B10.1 — UI/UX Enterprise Product Audit

**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Visual hierarchy, layout density, typography, color/badges, interaction design, and WCAG 2.2 AA accessibility across all 14 React Admin screens.

---

## 1. Visual Hierarchy & Information Clarity

1. **Duplicate Page Titles (`CustomersPage.jsx`, `ReportsPage.jsx`, `BookingsPage.jsx`, `ContractsPage.jsx`):**
   - `AdminShell.jsx` already renders an `<h1>` title and subtitle at the top of `<main>`. Several pages rendered a second `<h1>` or `<h2>` overview banner immediately underneath (`Customer Management` below `Customers & Assets`; `Reports & Export Hub` below `Reports & Exports`), pushing primary filters and data tables below the fold.
2. **Command Centre Developer Framing (`DashboardPage.jsx`):**
   - Widget cards displayed `"Widget #1"` through `"Widget #12"` above the title and raw backend table strings (`postgresql:public.dcc_daily_jobs`) in the card footer, obscuring the operational metrics that matter to managers.
3. **Excessive Status Badges:**
   - Every single Admin screen displayed `"Live Operations"` in the top-right corner of `AdminShell`, plus 1–3 implementation badges (`PostgreSQL (POST /api)`, `Manual Payment Modes Only`, `No Payment Gateway`, `D-17 Matrix: OWNER_APPROVED`, `Opaque Refs Only`) inside the page body. This creates visual fatigue and hides genuine warning badges (e.g. overdue alerts, pending verification).

---

## 2. Layout, Tables & Responsive Behaviour

1. **Horizontal Table Overflow on Desktop & Tablet:**
   - **Customers (`/admin/customers`)**: 9 columns with `whitespace-nowrap` on every `<th>` caused `1417px` table width inside `1176px` desktop / `752px` tablet viewports, pushing `Edit` and `Archive` offscreen.
   - **Staff (`/admin/staff`)**: 8 columns (`1202px` wide) clipped `Joining Date`, `PIN / KYC`, `Status`, and `Actions` (`Details`, `Edit`, `Deactivate`) offscreen on tablet and narrow desktop windows.
   - **Finance (`/admin/finance`)**: Unresolved customer UUIDs (`36 chars` monospace/unwrapped) forced awkward multi-line wrapping in the Customer column.
2. **Duplicate Pagination in `CustomersPage.jsx`:**
   - `DataTable` defaulted to `pageSize = 20` and rendered client-side pagination (`1–20 of 40`), while `CustomersPage.jsx` rendered a second server-side pagination bar (`Showing page 1 of 1 · 50 / page`) directly beneath it.
3. **KPI Card Text Truncation (`Card.jsx`):**
   - `KpiCard` applied `truncate` to both `label` and `hint`, cutting off labels on 4-column grids (`"Unallocated Confirm..."`, `"Outstanding Receiva..."`, `"Fixed monthly & per-j..."`).
4. **Multi-Tab Bar Wrapping:**
   - Verbose tab labels on `StaffPage` (7 tabs), `PricingPackagesPage`, `ContractsPage`, `FinancePage`, `PayrollPage`, and `SecuritySettingsPage` wrapped onto 2 lines on standard desktop and tablet screens.
5. **Raw JSON & Raw UUID Inputs:**
   - Customer merge dry-run preview dumped raw `JSON.stringify(mergePreview, null, 2)` inside `<pre>`.
   - Finance refund lookup required typing a raw 36-character Customer UUID instead of searching by customer name/phone.

---

## 3. Interaction Design & Feedback Defects

1. **Unhandled Runtime Crashes:**
   - `DashboardPage.jsx` crashed on load (`ReferenceError: alertsQuery is not defined`).
   - `CustomerProfileDrawer.jsx` crashed on open (`ReferenceError: restRequest is not defined`).
   - `RoutesPage.jsx` failed all queries/mutations (`restRequest is not defined`).
2. **Native Browser Popups (`window.confirm` / `window.prompt`):**
   - Used in `CataloguePage.jsx` (retire service/add-on), `BookingsPage.jsx` (replace date override), `StaffFormDialog.jsx` (unsaved changes), and `PayrollPage.jsx` (payroll reversal reason), breaking M3 visual consistency and keyboard focus-return guarantees.
3. **Broken Component Props:**
   - `PayrollAdvancesPanel.jsx` passed `status={...}` instead of `label={...}` to `StatusBadge`, rendering blank badges.
   - `WorkforceRosterTrainingTab.jsx` and `SolarContractsVisitsTab.jsx` used `size="xs"` and `variant="outline"` on `Button`, silently falling back to medium/primary styling.
4. **Incomplete Quote Error Feedback & Asset Filtering:**
   - `PricingPackagesPage.jsx` Quote Simulator swallowed error context into a transient toast instead of displaying an inline message inside the simulator card.
   - `BookingsPage.jsx` Create Booking modal allowed Solar AMC packages when `Asset Type = Vehicle`.
   - `ReportsPage.jsx` button said `Preview Report` while empty state said `click Run Report`, and switching reports did not reset table pagination/export state cleanly.

---

## 4. Accessibility Findings (WCAG 2.2 AA & Modern Web Guidance)

1. **Missing Skip Link:** `AdminShell.jsx` lacked a skip-to-content link before the multi-group sidebar navigation.
2. **Table Scroll Region & `aria-sort` (`DataTable.jsx`):** Scrollable table container lacked `tabIndex={0}` and `role="region"` / `aria-label` for keyboard horizontal scrolling, and sortable `<th>` elements lacked `aria-sort`.
3. **Icon-Only Buttons Without `aria-label`:** `LeadsPage.jsx` rendered icon-only `Add note` and `Edit lead` buttons using `title` instead of `aria-label`.
4. **Empty Placeholder Contrast / Validation:** `Input.jsx` / `tokens.css` already implement `:user-invalid` and `aria-invalid`, and `Dialog.jsx` / `Drawer.jsx` use native `<dialog>.showModal()` with `overscroll-behavior: contain` — preserved and strengthened.
