# CWP Phase 11.6 Priority Decision Pack D — UX & Observability

**Document ID:** `CWP_PHASE_11_6_UX_AND_OBSERVABILITY_DECISIONS`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## Scope & Dependencies
- **UX-P1D-COPY (Public Homepage Copy):** `public/home.html:720` and `public/js/home.js:1142,1172` contain interim booking/GST wording that does not match current backend capabilities. Owner must approve honest interim callback/quote copy before Phase 1D closure.
- **OBS-Q1-LEG (19 Active Legacy `subscriptions` Rows):** All 19 rows already have canonical `bookings`. Owner must choose Option 1 (Archive `'stopped'`), Option 2 (Read-only), or Option 3 (`DROP` after JS/`047` cleanup).
- **D-16 (React Stack ADR):** React 19 + Vite 6 + Tailwind v4 + Wouter + TanStack Query v5 (`admin-react/` & `staff-react/`) is implemented de facto; formal ADR ratification requested.
- **Monitoring Gaps (Phase 11.3):** External APM alerting and Staff PWA `sync_failed` server-side telemetry beacon remain optional post-release decisions.
