# CWP Repository Agent Instructions

## Active UI Ownership Protocol

This repository contains both **Legacy** (`public/js/app.js`, `public/css/style.css`, etc.) and **Admin V2** (`public/admin-v2/`) implementations that share similar feature names, modals, controls, and business concepts.

### Mandatory Rule

**Never modify a UI implementation merely because its filename, function name, or DOM ID appears relevant.**

First establish that it owns the active runtime screen.

Before any UI modification, you MUST document:

1. **Active application entry point** (e.g., `server.js` route handler for `/admin`, `/staff`, `/`)
2. **Active page/route** (e.g., `/admin` -> `public/admin-v2/index.html`, default tab `records`)
3. **Active UI generation** (Legacy, Admin V2, Staff, Customer, etc.)
4. **Target DOM element/ID** (e.g., `v2ModalEditCustomer`, `v2EditCustCategory`, `v2EditCustPackage`)
5. **Owning JavaScript module/file** (e.g., `public/admin-v2/js/v2-customers.js`)
6. **Owning CSS file(s)** (e.g., `public/admin-v2/css/v2-customers.css`)
7. **API endpoint(s) involved** (e.g., `POST /api` with `action: 'updateCustomer'`)
8. **Evidence establishing that the target code controls the actual UI** (route trace, loaded `<script>`/`<link>` tags, event handler binding, or browser/runtime DOM inspection)

### Multiple Implementations Rule

If there are multiple implementations of the same feature:

- Identify each implementation.
- Identify which one is active at the target URL.
- Identify whether the others are legacy, fallback, mobile, or alternate versions.
- Modify only the intended active implementation unless cross-version parity is explicitly required.

### Stop-on-Uncertainty Rule

If ownership cannot be verified:

- Stop before editing.
- Report the uncertainty.
- Ask for clarification only if needed.
- Do not claim the UI fix is complete.

### Asset Cache-Busting & Post-Change Verification

- Static `.js` and `.css` assets in `server.js` are served with `Cache-Control: public, max-age=86400`. Whenever modifying any Admin V2 JS or CSS file, bump its `?v=` query parameter in `public/admin-v2/index.html`.
- After every UI change, run syntax/unit/contract tests AND perform browser/visual verification of the active route and component where browser access is available.

### Verified Active Portal Map (Reference — Re-verify Before Editing)

- `/admin` and `/admin/*` (and 302 redirects from `/admin-v2`, `/admin/v2`): served by `server.js` -> `public/admin-v2/index.html` (**Admin V2**).
- `public/js/app.js` and `public/css/style.css`: **Legacy** portal scripts/styles (not loaded by `public/admin-v2/index.html`).

## Database Safety & Environment Rules

- `.env` is the **DEVELOPMENT** environment (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, `TEST_DATABASE_URL_UNPOOLED`), pointing to the owner-approved Neon development branch (`ep-weathered-frost-bi6gwflo`, database `neondb`). Load them from `.env` for DB-DEV work.
- **DB-DEV is disposable**: Old DB-DEV operational data is NOT required to be preserved, migrated, or reconciled, and must not block implementation. No legacy data migration is required for DB-DEV.
- **Antigravity owns all database operations**: Resetting the verified DB-DEV database, rebuilding its canonical schema (`migrations/migrate.js`), and seeding deterministic dummy test data (`scripts/seed_dev_db.js`) are explicitly authorized on verified DB-DEV (`ep-weathered-frost-bi6gwflo`).
- **Reproducible canonical schema**: Schema initialization (`000_baseline.sql` + `067+` via `migrations/migrate.js`) must remain clean and reproducible from a blank database for a future blank Production launch.
- `.env.prod.env` (and `.env.prod*`) is **PRODUCTION** (`ep-round-glitter-bias6ik4`). Never read, open, print, or use it. Production is strictly **OFFLINE / NO-TOUCH** until separate owner authorization — never run migrations, writes, or tests against production.
- Never deploy or modify Railway configuration or Google Sheets without separate owner authorization.
- Before EVERY DB run (migrations, tests, scripts, local server): resolve the DB URL from env, print only the host, and assert it contains `ep-weathered-frost-bi6gwflo`. If the host contains `ep-round-glitter` (production), `ep-gentle-flower` (frozen DB-A), `ep-wild-wave` (stale DB-C), retired dev hosts (`ep-mute-breeze`, `ep-royal-moon`), or anything else, STOP and report; do not fall back to another variable.
- Migrations run **only** via `DB_DEV_DATABASE_URL_UNPOOLED`. If it is missing in `.env`, stop and report instead of using the pooled URL.
- Never print credentials or sensitive customer rows (use counts/aggregates only).
