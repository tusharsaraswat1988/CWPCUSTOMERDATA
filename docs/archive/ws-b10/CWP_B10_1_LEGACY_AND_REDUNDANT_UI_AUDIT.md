# CWP WS-B10.1 — Legacy and Redundant UI Audit

**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Identification of obsolete, redundant, duplicate, or misleading UI elements in `admin-react/src/`.

---

## 1. Summary of Legacy & Redundant Elements Identified

| Location | Element | Classification | Justification & Disposition |
|---|---|---|---|
| `AdminShell.jsx:266` | Footer text `"Admin V2 · IST"` | Legacy label | Refers to retired Vanilla Admin V2 transition; replace with `"CWP Operations · IST"`. |
| `AdminShell.jsx:376-379` | Top-right `"Live Operations"` badge on every route | Redundant noise | Appears on every route including Security Settings and Reports, diluting real status badges; remove from global shell header. |
| `CustomersPage.jsx:394-400`, `ReportsPage.jsx:552-556`, `BookingsPage.jsx:1114-1117`, `ContractsPage.jsx:487-490` | Duplicate `<h1>`/`<h2>` page title & subtitle blocks | Redundant UI | `AdminShell.jsx` already displays the route title and subtitle; collapse into clean action toolbars without duplicating titles. |
| `CustomersPage.jsx:510-576` | Overlapping client-side `DataTable` pagination (`20/page`) + server-side pagination bar (`50/page`) | Duplicate control | Confusing dual pagination bars for one dataset; disable internal `DataTable` pagination when server pagination is active. |
| `LeadsPage.jsx:244-250` | Separate `Status` badge column next to `Stage` dropdown column | Duplicate information | Both columns display the exact same `stage` field; consolidate into one column. |
| `DashboardPage.jsx:544-594`, `701-745` | `"Production Live · PostgreSQL Active (Migrations 001–058)"`, `"Foundation Notice"`, `"Widget #N"`, and backend table footer (`actualSource`) | Internal / debug UI | Exposes internal schema migration state and table names; replace with clean operational readiness summary (`"All modules active"` / `"Partial data available"`) and remove `"Widget #N"` + raw table footers. |
| `PricingPackagesPage.jsx:536-552` | `"B2 Feature Flags (Read-Only): CWP_PRICE_BOOK_ENFORCED / CWP_GST_IN_QUOTES"` | Developer debug panel | Exposes environment flag variable names to business operators; remove banner (keep tax/pricing policy clear in context). |
| `FinancePage.jsx:687-690`, `1382-1397` | `"PostgreSQL (POST /api)"`, `"No Payment Gateway"` badge, `"Authorization Gates"` permission key dump | Redundant / debug UI | Replace with clean `"Manual Payments Only"` operational context and human-readable access descriptions. |
| `PayrollPage.jsx:220-232`, `266-274`, `641-659` | `"PostgreSQL Live — Migrations 056–058"`, `"Not Integrated"` KPI cards, `"D-17 Payroll Permission Visibility"` raw permission keys | Developer / placeholder UI | Replace with clean `"Pending Policy Setup"` notices where owner policy (`D-10` fuel / proration) is intentionally gated, and human-readable permission labels. |
| `SecuritySettingsPage.jsx:213-215`, `348-352` | `"PostgreSQL (POST /api)"`, `"Opaque Refs Only · No Tokens Exposed"`, `"D-17 Matrix: OWNER_APPROVED"`, `.env` & `/api/v1/...` explanation | Internal architecture UI | Remove redundant badges; explain in business language that administrator login credentials are managed centrally by IT/environment policy. |
| `OperationalStatePanel.jsx:4-72` | `PersistenceStatusPill` (`PostgreSQL (...)`), `NotIntegratedNotice` (printing migration numbers and `/api/v1/...` endpoint pills) | Internal dev widget | Refactor to display business-friendly service availability states without migration IDs, table names, or endpoint URLs. |
| `ContractsPage.jsx:765`, `822-828` | `booking_consumables` and `PostgreSQL 503` / `/api/v1/contracts` endpoint badges | Internal architecture UI | Replace with plain-English operational labels and recovery actions. |
| `ReportsPage.jsx:623-624` | Displaying `{activeReport.endpoint}` (`/api/v1/crm/customers`, `/api/v1/reports/export`) | Internal debug UI | Remove raw API paths from the report summary strip; retain human-readable scope & export limit note (`Up to 10,000 rows per export`). |

---

## 2. Preserved Capabilities (Justified Retention)

- **All 14 routes** in `routeRegistry.js` correspond to active, authorized Admin domains and are retained.
- **Solar Pricing Tiers (Legacy)** tab in `PricingPackagesPage.jsx` is retained for backward-compatible inspection until owner approves `D-01`/`D-02`/`D-19`/`D-20` rate card, labeled cleanly as `Solar Slab Tiers (Standard)` vs `Solar Price Book`.
- **Fail-closed notices** (`D-12` GST incomplete, `D-13` refund approvals, `D-10` fuel claims, `D-01/D-19/D-20` solar rate card) are preserved so operators understand why a feature is awaiting policy configuration, without exposing internal decision IDs or developer terminology.
