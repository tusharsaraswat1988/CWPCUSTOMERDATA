# CWP WS-B10.5 — Legacy Conflict Register

**Date (`Asia/Kolkata`):** 2026-12-23  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)

---

## 1. Detected Legacy Conflicts & Dispositions

| # | Document / Group | Obsolete Instruction / Terminology | Authoritative Replacement | Disposition |
|---|---|---|---|---|
| 1 | `docs/admin-v2/*` (6 files), `CWP_ADMIN_V2_COMPLETE_UI_UX_AUDIT.md`, `CWP_ADMIN_STAFF_ROOT_ROUTE_MIGRATION_REPORT.md` | Retired Admin V2 (`public/admin-v2/`) architecture, DOM IDs, and migration roadmaps | `admin-react/` served at `/admin` (`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` §1.1) | **Removed (Category C)** |
| 2 | `docs/SECURITY_AUTH_QA_GUIDE.md` | Google Apps Script (`Code.gs`), `APPS_SCRIPT_URL`, `local_data.json` persistence, `test_hardening_qa.js` | Neon PostgreSQL + `/api/v1/*` modular routers (`CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md`) | **Removed (Category C)** |
| 3 | `docs/architecture/CWP_DATA_APP_DATABASE_ARCHITECTURE*.md` (4 files) | Pre-rearchitecture `cwp_customer_db` / `subscriptions` schema specifications | Canonical PostgreSQL schema (`migrations/000_baseline.sql`–`076+`) & `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` | **Removed (Category C)** |
| 4 | `docs/architecture/CWP_SEE_*.md`, `CUSTOMER_MASTER_TARGET_ARCHITECTURE.md`, `CWP_DDL_EXECUTION_RUNBOOK.md`, `CWP_SERVICE_ENTITLEMENT_ENGINE.md` | Early pre-modular-monolith SEE API/schema drafts | `/api/v1/*` domain routers & `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 | **Removed (Category C)** |
| 5 | `docs/architecture/CWP_PHASE_*_IMPLEMENTATION_PLAN.md`, `*_TIMELINE.md`, `docs/roadmap/*_TIMELINE.md` | Completed phase execution plans & timelines referencing `POST /api` and `admin-v2` | Completed & superseded; historical outcomes preserved in `*_IMPLEMENTATION_REPORT.md` | **Removed (Category C)** |
| 6 | `docs/roadmap/CWP_PHASE_11_6_MASTER_OWNER_DECISION_REGISTER.md` | Stale 2026-12-16 decision register | `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` (2026-12-22) | **Removed (Category C)** |
| 7 | `README.md` | Referenced `Code.gs`, `?admin=1`, `npm run test:neon`, and old env table | Updated to reference `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2, `/admin`, `/staff`, `npm test`, and `CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md` | **Updated in Place (Category A)** |
| 8 | `AGENTS.md` | Active DB-DEV safety rules alongside retired `public/admin-v2/` UI Ownership Protocol and `POST /api` `updateCustomer` example | Active React Admin (`admin-react/`) + `/api/v1/*` routers | **Preserved & Flagged (Category D)** — requires owner sign-off to update agent rule text |
| 9 | `docs/services-catalog-and-workflow.md` | Current 5-category service taxonomy alongside obsolete "Strictly 3 Tabs" Staff Mobile Navigation | 4-tab React Staff PWA (`/today`, `/jobs`, `/attendance`, `/profile`) | **Preserved & Flagged (Category D)** |
| 10 | `docs/templates/CWP_CUSTOMER_IMPORT_GUIDE.md` | References `subscriptions` table and 3 service categories (`daily_car_cleaning`, `car_washing`, `solar_cleaning`) | Accompanies `CWP_CUSTOMER_IMPORT_TEMPLATE.csv`; canonical model has 5 categories & `contracts`/`entitlement_accounts` | **Preserved & Flagged (Category D)** |
| 11 | `docs/design-system/*` (7 `.md` files) | Aura Design System specs originally authored during Admin V2 / Staff PWA transition | `admin-react/src/styles/tokens.css` & `staff-react/src/styles/tokens.css` (Material Design 3) | **Preserved & Flagged (Category D)** |
| 12 | `docs/archive/**` (627 files) | Historical reports mentioning `setDataFile`, `local_data.json`, `POST /api`, `admin-v2`, old `cwp_customer_db` | Separated into `docs/archive/` with explicit non-authoritative notice (`docs/archive/README.md`) | **Archived (Category B)** |
