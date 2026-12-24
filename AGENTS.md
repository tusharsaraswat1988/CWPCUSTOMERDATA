# CWP Repository Agent Instructions

## Primary Source of Truth

- **`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)** is the authoritative product, domain, and architecture baseline.
- Historical phase and workstream reports in `docs/archive/` are **non-authoritative** archival records only.
- Unresolved business rules (`D-01`–`D-20`) are tracked in `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` — never invent or silently override owner policies.

## Active Application Architecture & UI Ownership

The repository uses a **Node.js modular monolith** (`server.js` + `routes/v1/*`) backed exclusively by **Neon PostgreSQL**, serving two **React 19 + Vite 6 + Tailwind v4** frontends:

| Portal | Entry Route (`server.js`) | Source Directory | Built Static Bundle | API Contract |
|---|---|---|---|---|
| **Admin Portal** | `/admin` and `/admin/*` | `admin-react/src/` | `public/admin-react/index.html` | Canonical `/api/v1/*` (`restRequest` in `admin-react/src/lib/apiClient.js`) |
| **Staff PWA** | `/staff` and `/staff/*` | `staff-react/src/` | `public/staff-react/index.html` | Canonical `/api/v1/*` (`restStaffRequest` in `staff-react/src/lib/apiClient.js`) |

- Legacy Vanilla portals (`public/admin-v2/`, `public/js/app.js`, `public/js/staff-portal.js`) and legacy `POST /api` action switches have been retired. Do **not** restore legacy code or add `POST /api` action handlers.
- Whenever modifying `admin-react/src/` or `staff-react/src/`, rebuild the corresponding bundle (`npm run build:admin` / `npm run build:staff`, plus `npm run typecheck:staff` for Staff PWA) and verify in Chromium.

## Security & Authorization Requirements

- **D-17 RBAC & Org Containment:** Enforce role permissions and Business Unit / City / Zone / Self scoping server-side via `services/orgScopeService.js` on all `/api/v1/*` routes.
- **D-18 Staff Payroll Isolation:** Staff PWA (`staff-react/`) and `/api/v1/workforce/me/*` must never expose salary, compensation, or payroll data.
- **Credential & PIN Hygiene:** Staff PINs are hashed with `scrypt:` (`display_pin = NULL` in `staffAuthRepo.setPin`). Never expose `display_pin`, `pin_hash`, tokens, or raw KYC numbers in API responses, frontend code, or logs.
- **CSRF & Sessions:** Cookie-authenticated mutations require `X-CSRF-Token`. HttpOnly session cookies are never stored in `localStorage` or `IndexedDB`.

## Database Safety & Environment Rules

Canonical Neon project, branch, and endpoint mapping (verified against Neon control plane on 2026-12-24):

| Classification | Neon Project (`id`) | Branch (`id`) | Endpoint Host (`neondb`) | Policy |
|---|---|---|---|---|
| **Active Production** | `CWP MINOR APP NEW PROD` (`dawn-lab-73463951`) | `production` (`br-icy-cloud-biw470v6`) | `ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech` | **OFFLINE / NO-TOUCH** |
| **Prod Pre-Mig090 Backup** | `CWP MINOR APP NEW PROD` (`dawn-lab-73463951`) | `backup-pre-mig090-20261224` (`br-late-meadow-birb4sr9`) | `ep-quiet-fire-bitwk7kr.c-5.ap-southeast-1.aws.neon.tech` | **OFFLINE / NO-TOUCH** |
| **Development (`DB-DEV`, `.env`)** | `CWP MINOR APP PROD DB` (`muddy-water-04232205`) | `development db` (`br-fancy-darkness-bifuledy`) | `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` | **Approved Dev/Test** |
| **Legacy Production (`DB-B`)** | `CWP MINOR APP PROD DB` (`muddy-water-04232205`) | `production` (`br-nameless-sunset-bixv48r9`) | `ep-round-glitter-bias6ik4.c-5.ap-southeast-1.aws.neon.tech` | **NO-TOUCH (superseded source)** |
| **Legacy Prod Backup** | `CWP MINOR APP PROD DB` (`muddy-water-04232205`) | `backup-pre-dcc-backfill-20261221` (`br-empty-credit-biw6fl4y`) | `ep-rough-king-bijvp846.c-5.ap-southeast-1.aws.neon.tech` | **NO-TOUCH** |
| **Archived / Frozen `DB-A`** | `CWP DATA PRODUCTION` (`tiny-band-64812059`) | `production` (`br-icy-resonance-aoscu22e`) | `ep-gentle-flower-aoym4u09.c-2.ap-southeast-1.aws.neon.tech` | **NO-TOUCH (archived)** |
| **Stale `DB-C`** | `CWP Customer Data` (`royal-river-43863980`) | `br-holy-paper-b3dsx8nf` | `ep-wild-wave-b3b9l7xf.c-4.ap-southeast-1.aws.neon.tech` | **NO-TOUCH (stale)** |

- `.env` is the **DEVELOPMENT** environment (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, `TEST_DATABASE_URL_UNPOOLED`), pointing to the owner-approved Neon development branch (`ep-weathered-frost-bi6gwflo`, database `neondb`).
- **DB-DEV is disposable**: Old DB-DEV operational data is NOT required to be preserved, migrated, or reconciled, and must not block implementation.
- **Reproducible canonical schema**: Schema initialization (`migrations/000_baseline.sql` + `001`–`076+` via `migrations/migrate.js`) must remain clean and reproducible from a blank database.
- `.env.prod.env` (and `.env.prod*`) is **PRODUCTION** (`ep-still-block-bifdmum1` / legacy `ep-round-glitter-bias6ik4`). Never read, open, print, or use it. Production is strictly **OFFLINE / NO-TOUCH** until separate owner authorization — never run migrations, writes, or tests against production.
- Never deploy or modify Railway configuration or Google Sheets without separate owner authorization.
- Before EVERY DB run (migrations, tests, scripts, local server): resolve the DB URL from env, print only the host, and assert it contains `ep-weathered-frost-bi6gwflo`. If the host contains `ep-still-block` (active production), `ep-quiet-fire` (prod backup), `ep-round-glitter` (legacy prod `DB-B`), `ep-rough-king` (legacy prod backup), `ep-gentle-flower` (archived `DB-A`), `ep-wild-wave` (stale `DB-C`), retired dev hosts (`ep-mute-breeze`, `ep-royal-moon`), or anything else, STOP and report; do not fall back to another variable.
- Migrations run **only** via `DB_DEV_DATABASE_URL_UNPOOLED`. If it is missing in `.env`, stop and report instead of using the pooled URL.
- Never print credentials or sensitive customer rows (use counts/aggregates only).

## Git Safety Rules

- `git commit`, `git push`, `git tag`, `git stash`, `git reset`, and `git checkout --` / `git restore` are **owner-reserved** unless explicitly instructed by the user. Always preserve existing uncommitted working-tree changes.
