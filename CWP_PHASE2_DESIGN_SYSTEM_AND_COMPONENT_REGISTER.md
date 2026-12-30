# CWP Phase 2 — Design System & Component Register

**Applies To:** `admin-react/`, `staff-react/`, and Public Lead Website (`public/home.html`, `public/css/home.css`)  
**Design Foundation:** Product-grounded Material Design 3 + CWP Identity (Midnight Navy `#0E141B`, Electric Cyan `#05EAF5`, Blue Primary `#1D4ED8` / `#60A5FA` dark, Neutral Slate Surfaces)

---

## 1. Color & Semantic Token Architecture (`admin-react/src/styles/tokens.css`, `staff-react/src/styles/tokens.css`)

Both SPAs share a two-layer token system resolved via `index.html` pre-paint boot script (`localStorage['cwp-color-scheme']` -> `system` | `light` | `dark`) and `themeContext.jsx` (`document.documentElement.dataset.resolvedTheme`, `dataset.themeMode`, and `<meta name="color-scheme">`):

| Token Role | Light Value | Dark Value | Purpose |
|---|---|---|---|
| `--cwp-canvas` / `--cwp-ground` | `#f4f6f9` (Admin) / `#F1F5F7` (Staff) | `#0b1118` | Base page background behind content cards |
| `--cwp-section` | `#eef1f5` (Admin) / `#F8FAFC` (Staff) | `#131c27` (Admin) / `#111A24` (Staff) | Sub-sections, filter containers, grouped wells |
| `--cwp-surface` | `#ffffff` | `#18222f` (Admin) / `#16202C` (Staff) | Cards, tables, dialogs, drawers |
| `--cwp-surface-elevated` | `#ffffff` | `#1e2b3c` | Sticky headers, popovers, dropdown menus |
| `--cwp-text-primary` / `--cwp-ink` | `#0f172a` | `#f1f5f9` | Headings, table primary cells, active text |
| `--cwp-text-secondary` | `#475569` | `#cbd5e1` | Body prose, labels |
| `--cwp-text-muted` | `#64748b` | `#94a3b8` | Hints, secondary metadata |
| `--cwp-border` | `#dbe2ea` | `#2a394b` | Card & table hairline dividers |
| `--cwp-control-border` | `#8d9bad` (`>= 3:1` on white) | `#54667d` (`>= 3:1` on `#18222f`) | Input, select, textarea, outline button borders |
| `--md-sys-color-primary` | `#1d4ed8` | `#60a5fa` | Primary interactive CTA & focus rings |
| `--cwp-status-success-*` | `#ecfdf5` / `#065f46` / `#a7f3d0` | `#0d2b22` / `#6ee7b7` / `#115e46` | Verified, Paid, Completed, Active states |
| `--cwp-status-warning-*` | `#fffbeb` / `#92400e` / `#fde68a` | `#2e200b` / `#fcd34d` / `#784c12` | Awaiting Verification, Pending Approval, Draft |
| `--cwp-status-danger-*` | `#fff5f6` / `#be123c` / `#edb8c2` | `#34161e` / `#fda4af` / `#7f293b` | Failed, Overdue, Missed, Rejected, Cancelled/Reversed warnings |
| `--cwp-status-info-*` | Sky Light tokens | Sky Dark tokens | Assigned, Scheduled, Quote Shared |

- **Tailwind v4 Dark Mode Binding (`staff-react/src/styles/tokens.css`):** Declared `@custom-variant dark (&:where([data-resolved-theme="dark"], [data-resolved-theme="dark"] *));` so `dark:*` utilities follow explicit user theme choice rather than OS media query alone.
- **Density Presets (`admin-react`):** `compact` (`Cmp`), `standard` (`Std`), `comfortable` (`Cmf`) persisted in `cwp_admin_density` controlling header/tab padding, skeleton row heights, and sidebar spacing (`--cwp-d-*`).

---

## 2. Shared Component Registry (`admin-react/src/components/ui/` & Domain Components)

| Component | File | Responsibilities & UX Standards |
|---|---|---|
| `AppIcon` | `ui/AppIcon.jsx` | Bundled `lucide-react` / `@material-symbols` icon mapping so raw Material ligature strings (`chevron_left`, `receipt_long`, etc.) never leak if web fonts fail to load. |
| `Button` | `ui/Button.jsx` | `primary`, `secondary`, `danger`, `ghost`, `action` variants; built-in loading spinner, disabled guard against double submits, visible `:focus-visible` ring. |
| `Card`, `KpiCard` | `ui/Card.jsx` | Semantic surface cards with subtitle & top-right contextual action slot; KPI cards restrict trends to genuine historical metrics (`UX-09`). |
| `Input`, `Select`, `Textarea`, `DateTimeInput` | `ui/Input.jsx` | Paired `<label htmlFor>`, `3:1+` `--cwp-control-border`, inline validation `aria-invalid`, password visibility toggle with `aria-pressed`, autocomplete hints. |
| `DatePicker`, `TimePicker`, `DateRangePicker`, `FormattedDate` | `ui/DateTimeControls.jsx` | Strict `Asia/Kolkata` (`IST`) calendar/time formatting via `dateTime.js` (`YYYY-MM-DD` never shifted by browser UTC offsets). |
| `Dialog`, `Drawer`, `ConfirmDialog` | `ui/Dialog.jsx` | Native/top-layer accessible focus management, `Esc` dismissal, `overscroll-behavior: contain`, scroll lock without viewport jump, destructive confirmation guardrails. |
| `DataTable` | `ui/DataTable.jsx` | Sortable columns with enlarged `min-h-[28px]` header targets, striped rows (`--cwp-table-stripe`), integrated `<LoadingState>`, `<EmptyState>`, `<ErrorState>`, pagination bar, responsive horizontal overflow containment. |
| `StatusBadge`, `statusToneFor` | `ui/StatusBadge.jsx` | Pill status badges always carrying **icon + human text label** (never color-only); delegates enum normalization to `businessLanguage.js`. |
| `SeverityIndicator`, `IssueCountIndicator`, `IssueFilterControl` | `ui/IssueIndicators.jsx` | Unified Critical / High / Medium / Watch urgency pills and clickable issue filter counts across Command Centre, Finance, and Workforce. |
| `Tabs` | `ui/Tabs.jsx` | WAI-ARIA `role="tablist"` with Arrow/Home/End keyboard navigation, horizontal scroll without scrollbar flicker, mobile `max-sm:!px-2.5 max-sm:!text-xs` fit at `390px`. |
| `LoadingState`, `EmptyState`, `ErrorState` | `ui/AsyncStates.jsx` | Accessible `role="status"` skeletons, helpful empty states with recovery CTA, `role="alert"` error states displaying `Records could not be loaded` + `sanitizeBusinessError` + `Retry` button. |
| `ToastProvider` | `ui/Toast.jsx` | Live-region mutation feedback (`Saved`, `Error`, confirmation prompts). |
| `ErrorBoundary` | `ui/ErrorBoundary.jsx` | Chunk-reload recovery (`cwp_admin_chunk_reload_at` 30s loop guard) and crash containment. |
| `CollapsibleFilterBar` | `components/CollapsibleFilterBar.jsx` | Shared collapsible/mobile filter container reducing vertical clutter above tables. |
| `ServiceJobReport` | `components/ServiceJobReport.jsx` | Standardized 6-section Job Completion Report (Header + Sections A–F + Before/After Gallery + Interactive Lightbox + `@media print` sheet). |

---

## 3. Interaction, Responsive & Accessibility Standards

1. **Heading & Landmark Hierarchy:** Every authenticated Admin and Staff route renders exactly **one** `<h1>` (either in `AdminShell` header or visually-hidden `sr-only` heading on compact Staff views), nested `<h2>`/`<h3>` sections, and explicit `<nav aria-label>`.
2. **Touch & Pointer Targets:** Primary mobile interactive buttons, tabs, form fields, modal closes, and mobile sticky actions enforce minimum `44px` height (`min-h-[44px]` / `h-11` / `.modal-close`); dense desktop table action buttons enforce `h-8 w-8` (`32px`) via `.cwp-icon-action`.
3. **Responsive Strategy (`320px–1920px`):**
   - `< 640px` (`320px–430px`): Admin switches to slide-out navigation drawer with in-drawer `Appearance` & `Display Density` controls, mobile `<Drawer>` filter sheets on Bookings & Operations, single-column stacked KPIs and dialogs, and 3-action bottom bar (`Call Now`, `WhatsApp`, `Book Service`) on public `/` with floating `.fab-whatsapp` hidden.
   - `768px–1024px`: Tablet 2-column cards, horizontal table scrolling contained strictly within data table wrappers (`0px` document horizontal overflow).
   - `1280px–1920px`: Full Midnight Navy sidebar (`#0E141B`), desktop header utility controls, multi-column operational tables and side-by-side Before/After photo comparison.
4. **Business Language Standards (`admin-react/src/lib/businessLanguage.js`):**
   - `Entity ID` -> `Customer / Reference`
   - `Entitlement Account` -> `Available Service Balances`
   - `Ledger Events` -> `Usage History`
   - `Work Occurrence` -> `Service visit`
   - `Void Draft` -> `Cancelled Draft`
   - `Legacy Unverified` -> `Payment Records Need Review` (in Customer/Reconciliation guidance) / `Needs Review` (pill)
   - `Unallocated` -> `Not Linked to Invoice` / `Unallocated Credit`
   - Raw `D-*` policy numbers, `OD-*` tags, SQL table/view identifiers, and stack traces never surface to ordinary users.
