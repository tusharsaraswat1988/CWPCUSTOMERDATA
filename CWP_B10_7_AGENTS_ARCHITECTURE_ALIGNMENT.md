# CWP WS-B10.7 — `AGENTS.md` Architecture Alignment

**Date (`Asia/Kolkata`):** 2026-12-23  
**File Updated:** `AGENTS.md`

---

## 1. Changes Applied

1. **Primary Source of Truth:** Established `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2) as authoritative, marked `docs/archive/` as non-authoritative historical records, and linked `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` (`D-01`–`D-20`).
2. **Active Application Architecture & UI Ownership:** Replaced retired `public/admin-v2/`, `public/js/app.js`, `public/js/staff-portal.js`, and `POST /api` instructions with the current **Node.js modular monolith** (`server.js` + `routes/v1/*`) + **Neon PostgreSQL** + **React 19 / Vite 6 / Tailwind v4** portals (`admin-react/src/` → `public/admin-react/index.html` and `staff-react/src/` → `public/staff-react/index.html`), requiring `npm run build:admin` / `npm run build:staff` + `npm run typecheck:staff` and Chromium verification.
3. **Security & Authorization:** Documented `D-17` RBAC (`services/orgScopeService.js`), `D-18` Staff payroll isolation, `scrypt:` PIN hashing (`display_pin = NULL`), and `X-CSRF-Token` + HttpOnly cookie rules.
4. **Database & Git Safety Preserved:** Retained all `.env` DB-DEV (`ep-weathered-frost-bi6gwflo`) verification rules, `DB_DEV_DATABASE_URL_UNPOOLED` migration rule, Production `.env.prod*` (`ep-round-glitter`) OFFLINE / NO-TOUCH boundary, and owner-reserved Git rules (`commit`, `push`, `tag`, `stash`, `reset`, `checkout --`/`restore`).
