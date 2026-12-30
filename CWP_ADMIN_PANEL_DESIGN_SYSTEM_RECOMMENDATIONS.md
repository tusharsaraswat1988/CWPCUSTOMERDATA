# CWP Admin Panel — Design System & Shared Component Recommendations

**Companion to:** [CWP_ADMIN_PANEL_UI_UX_MASTER_AUDIT.md](CWP_ADMIN_PANEL_UI_UX_MASTER_AUDIT.md)  
**Target Stack:** React 19 + Vite 6 + Tailwind v4 + `admin-react/src/styles/tokens.css` (aligned with `.agents/skills/material-design-3` & `material-design-3-icons` / `lucide-react` inline SVG standard)  
**Design Identity:** Midnight Navy (`#0E141B`), Electric Cyan (`#05EAF5`), Crisp Slate Neutrality — compact, high-clarity enterprise SaaS operations console.

---

## 1. Unified Theme & Color Token Architecture

### Current Problem
Three incompatible theming layers coexist (`AUD-02`, `AUD-06`, `AUD-27`):
1. `tokens.css` uses `data-resolved-theme="dark"` and a partial Tailwind utility bridge.
2. `aiWorkspace.css` uses `data-theme="dark"` (never set by `ThemeProvider`) and `!important` global overrides.
3. `commandCentre.css` hardcodes `#ffffff` / `#f8fafc` while inner text inverts to light gray.
4. `ThemeProvider` has **zero UI toggle** in `AdminShell.jsx`.

### Target Semantic Token Standard
1. **Single Theme Attribute:** `html[data-resolved-theme="light" | "dark"]` + `html[data-theme-mode="system" | "light" | "dark"]` (already emitted by `themeContext.jsx`).
   - Retire `data-theme` selectors in `aiWorkspace.css` and remove all `!important` overrides targeting `body`, `.cwp-admin-shell`, `header`, and `dialog`.
2. **Add UI Theme Switcher:** Place a crisp 3-state control (`System` / `Light` / `Dark`) in `AdminShell.jsx` header (`sm+`) and inside the mobile drawer (`< sm`) right beside the Density Switcher (`Cmp | Std | Cmf`).
3. **Rule: Zero Raw Surface/Text Hexes in Module CSS or JSX:**
   - Canvas: `var(--cwp-canvas)` (`#f4f6f9` light / `#0b1118` dark)
   - Section / header / zebra: `var(--cwp-section)` (`#eef1f5` light / `#131c27` dark)
   - Card / surface: `var(--cwp-surface)` (`#ffffff` light / `#18222f` dark)
   - Elevated / hover menu: `var(--cwp-surface-elevated)` (`#ffffff` light / `#1e2b3c` dark)
   - Borders: `var(--cwp-border)` (structural) & `var(--cwp-control-border)` (≥ 3:1 input/control outline)
   - Text: `var(--cwp-text-primary)`, `var(--cwp-text-secondary)`, `var(--cwp-text-muted)` (all ≥ 4.5:1 against surface)
   - Interactive accent: `var(--cwp-interactive)`, `var(--cwp-interactive-ink)`, `var(--cwp-interactive-border)`, `var(--md-sys-color-primary)`
   - Status pairs: `--cwp-status-{success,warning,danger,info,neutral}-{bg,ink,border}` (all ≥ 4.5:1 text contrast & ≥ 3:1 border)
   - **Chart & Map Series Palette:** Create `admin-react/src/lib/chartTokens.js` defining theme-aware colors for `CommandCentreCharts.jsx` and `TrackingMap.jsx` markers instead of 46–48 inline hex literals per file.
4. **Add Missing `danger` Button Rule:** Add explicit `[data-cwp-variant="danger"]` token styling in `tokens.css` (currently only `dangerOutline` is styled).

---

## 2. Typography & Information Hierarchy

| Element | Standard Role | Compact Default | Standard Preset | Rule |
|---|---|---:|---:|---|
| Page Title (`<h1>`) | **Exactly 1 per page** (owned by `AdminShell.jsx`) | `16px` (`22px` in service workspace) bold | `20px` bold | Modules MUST NOT render a second `<h1>`; use `<h2>` for section headers. |
| Page Subtitle | Concise 1-line business purpose | `11px` (`13px` service) muted | `12px` muted | Avoid raw system terminology (`D-xx`, SQL, API routes). |
| Card Title (`<h2>`) | Logical section heading | `12px` semibold | `13px` semibold | Pair with concise subtitle only when adding actionable context. |
| Table Header (`<th>`) | Column label | `10px`–`11px` semibold | `11px` semibold | **Consistent casing** across sortable AND non-sortable columns (`AUD-22`). Pick Title Case OR Uppercase globally in `DataTable.jsx`. |
| Table Body / Input | Operational text | `12px` (`16px` `< 640px` to prevent iOS zoom) | `13px` | Use `tabular-nums` for currency (`₹`), counts, dates, IDs, and times. |
| Monospace IDs | Order/Invoice/Contract codes only | `11px` `font-mono` | `12px` `font-mono` | Hide raw UUIDs inside collapsible Technical Details only. |

---

## 3. Spacing, Density & Page Composition

- Keep the 3-mode global density system (`Compact`, `Standard`, `Comfortable`) in `tokens.css` — it is a genuine strength of the portal.
- **Standard Page Blueprint (top → bottom):**
  1. `AdminShell` Header (`<h1>` + subtitle + optional right-side page-level primary CTA slot — avoid floating buttons outside card/tab rhythm).
  2. Optional `WorkspaceNav` (when part of a multi-page group).
  3. **Slim Clickable KPI Strip** (`CompactKpiStrip`, 4–6 balanced items; never leave an orphan tile like `Lost` on row 2 in `/leads`).
  4. **Single Primary `Tabs` Bar** — all peer views belong inside `Tabs` (never loose floating buttons as in `FinancePage.jsx`).
  5. **Compact Filter Bar** (1 primary row inline on desktop; collapsible `Filters (N)` drawer on `< 768px` or when > 3 filters).
  6. **Primary `DataTable` Card** (`padding="p-0"` so table stretches edge-to-edge cleanly).
- **Avoid Card-Inside-Card Nesting:** Do not wrap a white `Card` inside another white bordered container with duplicate padding/shadows; separate inner sections with `border-t border-slate-100` / `var(--cwp-border)` dividers.

---

## 4. Shell, Sidebar & Header Standards

- **Sidebar (`AdminShell.jsx`):**
  - Keep Midnight Navy (`--cwp-nav-surface`) + Electric Cyan (`--cwp-nav-accent`) identity consistently in both themes.
  - Complete all missing sidebar icons (`smart_toy`, `settings`) immediately (`AUD-07`).
  - Improve discoverability of grouped children (`Leads`, `Packages`, `Solar`) via expandable mini sub-links or explicit labels/search quick-jumps (`AUD-28`, `AUD-35`).
- **Top Header:**
  - Single-row sticky bar with Breadcrumb, `Ctrl+K` Global Search (extended to support quick route/action jumping!), **Global BU/City Context Chip** (when scoped or filtered), Density (`Cmp|Std|Cmf`), **Theme (`System|Light|Dark`)**, SSE Live pill (calm `"Reconnecting"` state only after >5s outage), Notifications Bell, and User/Sign Out.
  - Keep mobile `< 640px` header to 4 crisp targets (`Menu`, `Logo + Title`, `Search`, `Bell`) — all ≥ `40–44px`.

---

## 5. Icon Standard (`AppIcon.jsx` — Complete All 27 Missing Entries)

Every icon name passed to `<AppIcon>` or `icon=` must exist in `ICON_MAP` in `admin-react/src/components/ui/AppIcon.jsx`. Add these **27 missing mappings** (plus fix ternary checks via CI check):

| Missing Icon Name | Recommended `lucide-react` Component | Seen In |
|---|---|---|
| `account_balance` | `Landmark` | `RecordCashPaymentDialog`, `ReceivingAccountsTab`, `CwpSettingsPage` |
| `add_card` | `CreditCard` | `CustomerDetailPanel`, `CustomerQuickModals` |
| `build` | `Wrench` | `AdminShell` (global search) |
| `call` | `Phone` | `CustomerContextPanel`, `CustomerDetailPanel` |
| `chat` | `MessageSquare` | `CustomerDetailPanel` |
| `checklist` | `ListChecks` | `CommandCentreSections` |
| `domain` | `Building2` | `ReceivingAccountsTab`, `CwpSettingsPage` |
| `edit_location_alt` | `MapPin` | `AddressMapPicker` |
| `expand_less` | `ChevronUp` | `CustomersPage` |
| `filter_alt_off` | `FilterX` | `BookingsPage` |
| `gpp_bad` | `ShieldAlert` | `LoginGate` |
| `gps_not_fixed` | `Crosshair` | `AttendanceVerificationPanel` |
| `image` | `Image` | `CwpSettingsPage` |
| `location_off` | `MapPinOff` | `AttendanceVerificationPanel` |
| `location_searching` | `Locate` | `AttendanceVerificationPanel` |
| `mail` | `Mail` | `CustomerContextPanel`, `CustomerDetailPanel` |
| `my_location` | `LocateFixed` | `AddressMapPicker` |
| `person_search` | `UserSearch` | `BookingsPage`, `CustomerDetailPanel` |
| `photo_camera` | `Camera` | `DCCJobDetailDrawer`, `StaffPage` |
| `route` | `Route` | `CustomerFormDialog` |
| `school` | `GraduationCap` | `CwpSettingsPage` |
| `send` | `Send` | `BillingDocumentsTab` |
| `settings` | `Settings` | `routeRegistry.js`, `BookingsPage` |
| `smart_toy` | `Bot` | `routeRegistry.js` |
| `upload` | `Upload` | `PhotoCropDialog`, `AppBrandingPanel` |
| `wb_sunny` | `Sun` | `CommandCentreSections` |
| `wrong_location` | `MapPinXInside` / `MapPinOff` | `AttendanceVerificationPanel` |

> **Governance Recommendation:** Add a lightweight npm check script (`node scripts/check-icons.cjs`) or test assertion ensuring zero `AppIcon` names fall back to `CircleDot`.

---

## 6. Form Controls, Inputs, Buttons & Adornments

- **Buttons (`Button.jsx`):**
  - Clear visual hierarchy: **1 `primary`** per form/header zone; `secondary` / `outline` for alternative actions; `tonal` for subtle inline triggers; `danger` / `dangerOutline` for destructive actions (add explicit `[data-cwp-variant="danger"]` token rule in `tokens.css`).
  - Keep standalone icon buttons ≥ `28×28px` on desktop (`44×44px` on `< 640px`).
- **Inputs & Adornments (`Input.jsx`):**
  - **Fix `AUD-09` & `AUD-26`:** When `trailingAction` is rendered (e.g., password visibility eye button):
    - Do **not** apply `.cwp-icon-action` (which adds a 1px border & `44px` box on mobile).
    - Render a dedicated borderless `.cwp-input-adornment` (`min-w-9 h-full` inside `right-0 inset-y-0`), ensure mobile `<input>` has `min-height: 44px`, and set `paddingRight: '2.75rem'`.
  - Constrain `<Select>` inside flex/grid rows with `min-w-0 w-full` so long `<option>` strings never trigger horizontal overflow (`AUD-03`).
- **Required Field Indicators & Validation:**
  - Always associate `<label htmlFor>`, `aria-invalid`, `aria-describedby` (already good in `FieldShell`!).
  - Replace all remaining native `window.confirm()` calls (`AUD-16`) with a reusable `<ConfirmDialog>` built on top of `Dialog.jsx`.

---

## 7. Tables, Filters & Data Visualization

- **Mandatory `DataTable` Adoption:** Retire raw `<table>` markup in operational views (starting with `StoppagesTable` in `StaffTrackingPage.jsx`, `AUD-12`) so every table gains automatic `< 768px` mobile card rendering, keyboard focus region, sort indicators, and consistent padding.
- **Filter Bars:**
  - Maximum 3–4 inline controls per row on desktop; group secondary filters inside a `<CollapsibleFilterBar>` (`Filters (N)` button + removable applied-filter chips + `Clear all`).
  - On `ReportsPage`, bind filter visibility strictly to server `/api/v1/reports/definitions` metadata (`AUD-04`).
- **Status Badges (`StatusBadge.jsx`):**
  - **Strict Contract:** Require `label` (string) and `tone` (`success | warning | danger | info | neutral | cyan`). Add a console warning in dev mode if `label` is empty/undefined or deprecated `status` prop is passed (`AUD-01`).
  - **Single Dictionary:** Move all status-label & tone logic into `admin-react/src/lib/businessLanguage.js` (`formatBusinessStatus`, `statusToneFor`) and remove local copies in `BookingsPage`, `OperationsPage`, and `CustomerContextPanel` (`AUD-14`).
  - Always pair semantic color with **text** (and optional icon when `dot={true}`) — never rely on color alone (WCAG 1.4.1).

---

## 8. Dialogs, Drawers & System States

- **Dialogs & Drawers (`Dialog.jsx` / `Drawer.jsx`):**
  - Keep native `<dialog>` top-layer behavior, Escape handling, and mobile bottom-sheet conversion.
  - Standardize `Drawer` header: currently hardcoded `bg-[#0E141B] text-white` (good contrast in both themes, matching sidebar identity). Document this explicitly so light/dark audits treat it as intentional.
  - Add reusable `<ConfirmDialog open title description confirmLabel tone="danger|primary" loading onConfirm onCancel />`.
- **Empty, Loading & Error States (`AsyncStates.jsx`):**
  - Always pass context-specific `emptyTitle` and `emptyDescription` — never default to `"Try adjusting your search or filter criteria"` when a screen has no search/filter controls (`AUD-21`).
  - Always sanitize error text via `sanitizeBusinessError()` so stack traces, SQL errors, or `HTTP 403/409` codes never leak (`AUD-08`).
  - Match loading skeleton heights to real KPI/table sections to prevent CLS layout shifts.
- **Print Styles (`@media print`):**
  - Expand `tokens.css` Section 6 print rules specifically for `ServiceJobReport.jsx` (`AUD-32`), Invoices/Bills, and Monthly Attendance Reports (clean page breaks, force light ink on white paper, hide drawers/filters/pagination).

---

## 9. Standard Reusable Components Registry

| Component | Status | Purpose |
|---|---|---|
| `components/ui/AppIcon.jsx` | Standard (fix 27 icons) | Deterministic inline SVG icon system |
| `components/ui/Button.jsx` | Standard (add `danger` token) | Primary/secondary/tonal/outline/danger/ghost actions |
| `components/ui/Input.jsx` | Standard (fix adornment) | Accessible `Input`, `Select`, `Textarea`, `DateTimeInput` |
| `components/ui/DataTable.jsx` | Standard (fix `<th>` casing) | Responsive table (`≥ 768px`) ↔ card list (`< 768px`) |
| `components/ui/Dialog.jsx` | Standard (+ new `ConfirmDialog`) | Accessible native `<dialog>`, `Drawer`, bottom sheet |
| `components/ui/StatusBadge.jsx` | Standard (guard empty `label`) | Tokenized semantic status pill |
| `components/ui/Tabs.jsx` | Standard | Keyboard-navigable horizontal tab bar |
| `components/ui/AsyncStates.jsx` | Standard | `LoadingState`, `EmptyState`, `ErrorState` |
| `components/CompactKpiStrip.jsx` | Standard (fix 8-col wrap) | Slim clickable KPI summary bar |
| `components/CollapsibleFilterBar.jsx` | **Recommended New** | Progressive disclosure filter bar + mobile filter drawer + active chips |
| `components/CustomerContextPanel.jsx` | Standard (wire up!) | Reusable slide-over customer 360 drawer for Bookings & Operations |
| `lib/businessLanguage.js` | Standard (single dictionary) | Canonical status labels, tones & jargon sanitizer |
| `lib/chartTokens.js` | **Recommended New** | Theme-aware palette for charts & tracking map markers |
