# CWP — B7-B Task 2: DB-DEV Environment Remediation Report

**Date:** 2026-12-22  
**Scope:** Local `.env` remediation only (Zero database connections; zero DDL/DML; Production, `.env.prod*`, Railway, and Google Sheets untouched)  
**Verdict:** **ENV REMEDIATION PASS**

---

## 1. Variables Corrected in `.env`

All DB-DEV connection variables in local `.env` were reconstructed from the verified `DATABASE_URL` (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`), preserving existing credentials and `sslmode` query parameter, while removing all references to the retired endpoint `ep-mute-breeze-bi93y919`.

| Variable | Action Taken | Before Host | After Host | Database |
|---|---|---|---|---|
| `DATABASE_URL` | Preserved (already valid pooled) | `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` | `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` |
| `DATABASE_URL_UNPOOLED` | **Added** (derived by removing `-pooler.`) | *(not set)* | `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` | `neondb` |
| `DB_DEV_DATABASE_URL` | **Updated** from retired host to pooled DB-DEV | `ep-mute-breeze-bi93y919-pooler.c-5.ap-southeast-1.aws.neon.tech` | `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` |
| `DB_DEV_DATABASE_URL_UNPOOLED` | **Updated** from retired host to unpooled DB-DEV | `ep-mute-breeze-bi93y919.c-5.ap-southeast-1.aws.neon.tech` | `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` | `neondb` |
| `TEST_DATABASE_URL` | **Updated** from retired host to pooled DB-DEV | `ep-mute-breeze-bi93y919-pooler.c-5.ap-southeast-1.aws.neon.tech` | `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` |

- **Unrelated `.env` variables (`PORT`, `ADMIN_PASSWORD`, `NODE_ENV`, `GOOGLE_MAPS_API_KEY`, comments, blank lines):** Preserved unchanged.
- **Credential Safety:** No credentials, passwords, query parameters, or full connection strings were printed or exposed at any point.
- **Retired Endpoint Removal:** Confirmed `ep-mute-breeze-bi93y919` is completely absent from all 5 DB-DEV variables.

---

## 2. Git Working-Tree Status

- `.env` is gitignored and does not appear as a tracked modification.
- Untracked B7-B documentation artifacts in working tree (`git status --short`):
  - `CWP_B7_B_PREFLIGHT_AUDIT.md`
  - `CWP_B7_B_MIGRATION_READINESS_MATRIX.md`
  - `CWP_B7_B_SEED_DATA_READINESS_MATRIX.md`
  - `CWP_B7_B_EXECUTION_PLAN.md`
  - `CWP_B7_B_ENV_REMEDIATION_REPORT.md`
  - `CWP_B7_B_ENV_VERIFICATION_REPORT.md`
- No tracked source, schema, migration, or seed files were modified.

---

## 3. Staff Authentication Gap — Proposed Admin UI/API PIN Provisioning Procedure

Because `scripts/seed_dev_db.js` intentionally does not populate `public.staff_auth`, the 4 seeded staff accounts (`TST-SUP-01`, `TST-CLN-01`, `TST-CLN-02`, `TST-CLN-03`) will not have PINs immediately after seeding.

**Recommended Procedure (During Task 3+ Rehearsal After DB Initialization & Server Boot):**
1. Authenticate as `test_superadmin` (`TestAdmin@2026!`) via `POST /api/v1/auth/admin/login` (or Admin V2 UI `/admin`).
2. Locate the 4 seeded staff IDs via `GET /api/v1/workforce/staff` (or Admin V2 Workforce → Staff tab):
   - `TST-SUP-01` (`[TEST] Supervisor Vikram`)
   - `TST-CLN-01` (`[TEST] Cleaner Ramesh`)
   - `TST-CLN-02` (`[TEST] Cleaner Suresh`)
   - `TST-CLN-03` (`[TEST] Cleaner Mahesh`)
3. For each staff member, set a deterministic 6-digit test PIN via the Admin V2 Staff PIN Reset control or canonical API:
   - `POST /api/v1/workforce/staff/:staffId/reset-pin` with JSON body `{ "newPin": "<6-digit-pin>" }` (enforces `staff.pin.reset` RBAC permission in `routes/v1/workforceRouter.js`).
4. Verify Staff login via `POST /api/v1/auth/staff/login` (or `/staff` UI).

*(No PINs or database records were created in this task.)*

---

## 4. Remaining Blockers & Next Authorization Requirements

- **Environment Blocker:** **Resolved.** `.env` now consistently targets `ep-weathered-frost-bi6gwflo` / `neondb`.
- **Next Authorization Required:** Explicit owner authorization to begin **B7-B Task 3: DB-DEV Identity Verification & Initialization Execution** (`scripts/reset_dev_db.js`, `migrations/migrate.js`, and `scripts/seed_dev_db.js`).
