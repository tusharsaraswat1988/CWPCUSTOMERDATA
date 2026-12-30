# CWP Phase 2 — UI/UX Consolidation Handover Register

**Prepared At:** Phase 1 Completion (Baseline Commit: `dbb992b`, Head: Working Tree Pre-Commit)
**Authoritative References:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_TARGET_UX_ARCHITECTURE.md`
**Scope:** Non-functional UI/UX, visual design, navigation consolidation, duplication removal, responsiveness, and information-architecture improvements deferred from Phase 1 into Phase 2.

---

## 1. Navigation & Information Architecture Consolidation

| ID | Area | Current Observation | Phase 2 Recommendation |
|---|---|---|---|
| UX-01 | Admin Reports (`admin-react/src/modules/ReportsPage.jsx`) | `bookings_register` and `special_jobs` preview definitions set `supportsBu: false`, `supportsCity: false`, `supportsDateRange: false` while `POST /api/v1/reports/export` supports full BU, City, and IST date-range filters. | Unify report preview filter bars with server-side `/api/v1/reports/export` filter capabilities so preview and CSV export reflect identical filter scopes. |
| UX-02 | Admin Billing Navigation (`admin-react/src/modules/FinancePage.jsx`) | Query parameter deep-links (`?tab=record`, `?tab=settings`, `?tab=accounts_report`) imperatively redirect to `/record-payment` and `/settings?section=...`. | Standardize canonical route targets directly in sidebar links, notifications, and drill-down buttons so redirects are unnecessary. |
| UX-03 | Legacy Portals & Cleanup Check | Vanilla `public/admin-v2/` and retired `POST /api` action scripts are inactive at runtime; all 4 legacy test fixtures (`test_packages_and_entitlements_qa.js`, `test_phase1b_financial_integrity.js`, `test_staff_tracking_api.js`, `test_b4_payroll_and_hours_classifier.js`) have been updated against `/api/v1/*` and canonical Neon PostgreSQL tables (`public.service_jobs`, `public.billing_documents`, `public.shift_definitions`/`staff_shift_assignments`, `services/catalogueService.js` + `services/entitlementService.js`). | **Resolved in Phase 1 Closure** (verify zero residual legacy UI links across Admin & Staff portals during Phase 2 Batch 0/2). |

---

## 2. Screen-Specific Usability & Presentation Improvements

| ID | Module / File | Current Observation | Phase 2 Recommendation |
|---|---|---|---|
| UX-04 | Service Job Report (`admin-react/src/components/ServiceJobReport.jsx`) | Functional Phase 1 projections (`purchasedService`, `scheduledService`, `actualExecution`, `entitlementSummary`, `financialPosition`) render cleanly with accurate backend values, using compact utilitarian tables/cards. | Apply cohesive Material Design 3 visual hierarchy, print-friendly CSS layout, side-by-side Before/After photo comparison lightbox, and inline GPS verification distance badges. |
| UX-05 | Public Homepage Lead Modal (`public/home.html`, `public/js/home.js`) | Functional conditional Car/Solar/Both fields, optional vehicle registration, optional email, and location coordinates capture work end-to-end (`POST /api/leads`), styled within legacy `#bookingModal`. | Redesign modal spacing, multi-step visual grouping (Service -> Asset -> Location), and interactive map pin selector synced cleanly with Google Maps API key availability. |
| UX-06 | Admin Leads (`admin-react/src/modules/LeadsPage.jsx`) | Supports `car`, `solar`, `both`, stage transitions (`qualified` included), and idempotent conversion in Create/Edit/Convert dialogs; dialogs carry dense vertical field lists on smaller viewports. | Split Lead Conversion drawer into visual step panels (Customer -> Asset(s) -> Primary Location) and add inline duplicate phone match preview. |
| UX-07 | Admin Bookings (`admin-react/src/modules/BookingsPage.jsx`) | `getBookingCategory` now trusts canonical backend `resolved_category` / `service_category`; booking filter/badge layout remains dense when mixing Car Wash, Detailing, DCC, and Solar rows. | Introduce dedicated category pill styling, quick status chips, and clearer entitlement balance indicators per booking row. |
| UX-08 | Staff PWA (`staff-react/src/modules/JobsPage.jsx`) | Correctly enforces backend assignment visibility, photo proof, GPS capture, and D-18 payroll isolation; card actions and add-on checkboxes can be tightened for single-thumb mobile use. | Add streamlined per-visit add-on checklist toggles (`performedAddonIds`), offline sync queue indicator, and clearer GPS accuracy feedback banner on 390px viewports. |
| UX-09 | Admin Command Centre (`admin-react/src/modules/DashboardPage.jsx`) | Displays 12 real PostgreSQL widgets cleanly without hardcoded stats; dense multi-card grid across `1280px` and `390px`. | Refine responsive breakpoints, KPI micro-sparklines, and unavailable-dependency explanations for Phase 2 executive polish. |

---

## 3. Cross-Cutting Responsive & Accessibility Priorities for Phase 2

1. **Mobile Admin Experience (`390px`):** Replace wide horizontal filter bars on Finance, Bookings, and Payroll tables with collapsible filter drawers and sticky primary action bars.
2. **Design System Token Alignment:** Audit `public/home.css`, `admin-react`, and `staff-react` color/surface tokens against `.agents/skills/material-design-3` and `material-design-3-icons` standards.
3. **Offline Sync UX (Staff PWA):** Surface clear retry counts and conflict resolution prompts in `staff-react` when queued offline mutations encounter `409` state conflicts upon reconnect.
