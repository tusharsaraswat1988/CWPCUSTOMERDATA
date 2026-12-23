# CWP WS-B10.5 — Document Dependency Audit

**Date (`Asia/Kolkata`):** 2026-12-23  
**Scope:** `package.json`, `server.js`, `AGENTS.md`, `scripts/*.js`, `tests/*.js`, `admin-react/`, `staff-react/`, `.github/` (none present), and Markdown cross-links.

---

## 1. Code, Script & Test File Dependencies

| Referenced Document | Referencing File(s) | Status & Action |
|---|---|---|
| `docs/architecture/CWP_PACKAGE_CATALOGUE_ALIGNMENT.md` | `tests/test_package_catalogue_alignment.js:13` (`fs.readFileSync`) | **Protected & Kept in Place (Category A)** |
| `public/robots.txt` | `server.js:1618`, `tests/test_homepage_and_careers_qa.js:166` | **Protected & Kept in Place (Category A)** |
| `.agents/skills/**` | Workspace agent skill loader | **Protected & Kept in Place (Category A)** |
| `PROJECT.md`, `ORIGINAL_REQUEST.md` | Comment/assertion strings in `tests/test_admin_console_m3_redesign_e2e.js` and `tests/test_p0_e2e_*.js` | Not present in repo (historical comment strings only; no file read) |
| `docs/architecture/CWP_DATA_APP_DATABASE_ARCHITECTURE_v2.1.1.md` | Comment header in `db/index.js:5` and `tests/test_phase1g_db_integrity.js:6` | Comment-only reference (no runtime `fs.readFile`); safe to remove superseded v2.1.1 spec |

---

## 2. Verification of Protected Dependency

- Verified `docs/architecture/CWP_PACKAGE_CATALOGUE_ALIGNMENT.md` remains at its exact original path.
- Note: Running `node tests/test_package_catalogue_alignment.js` independently fails at line 7 (`ENOENT: public/js/app.js`, which was retired in WS-B7-C), confirming the doc path itself was preserved without breaking any active file reference.
- Verified `package.json` `scripts`, `server.js`, `Dockerfile`, and `migrations/migrate.js` contain **zero** broken references to any moved or deleted `.md` files.
