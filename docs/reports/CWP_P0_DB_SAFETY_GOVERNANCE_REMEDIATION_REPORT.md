# CWP P0 Database Safety & Repository Governance Remediation Report

**Date:** 2026-12-24  
**Scope:** P0 DB safety guard hardening, canonical Neon/Railway environment mapping, stale endpoint & credential remediation, and skill/test-quarantine restoration.  
**Boundaries Observed:** Zero production DB connections/mutations, zero migrations, zero `.env.prod*` reads, zero commits/pushes/deploys.

---

## 1. Canonical Neon & Railway Environment Mapping

Verified via read-only `neon` CLI metadata and `railway_mcp` (`list-projects`, `get-status` — no credentials read):

| Classification | Neon Project (`id`) | Branch (`id`) | Canonical Endpoint (`neondb`) | Policy |
|---|---|---|---|---|
| **Active Production** | `CWP MINOR APP NEW PROD` (`dawn-lab-73463951`) | `production` (`br-icy-cloud-biw470v6`) | `ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech` | **OFFLINE / NO-TOUCH** |
| **Prod Pre-Mig090 Backup** | `CWP MINOR APP NEW PROD` (`dawn-lab-73463951`) | `backup-pre-mig090-20261224` (`br-late-meadow-birb4sr9`) | `ep-quiet-fire-bitwk7kr.c-5.ap-southeast-1.aws.neon.tech` | **OFFLINE / NO-TOUCH** |
| **Development (`DB-DEV`, `.env`)** | `CWP MINOR APP PROD DB` (`muddy-water-04232205`) | `development db` (`br-fancy-darkness-bifuledy`) | `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` | **Approved Dev/Test** |
| **Legacy Production (`DB-B`)** | `CWP MINOR APP PROD DB` (`muddy-water-04232205`) | `production` (`br-nameless-sunset-bixv48r9`) | `ep-round-glitter-bias6ik4.c-5.ap-southeast-1.aws.neon.tech` | **NO-TOUCH (superseded source)** |
| **Legacy Prod Backup** | `CWP MINOR APP PROD DB` (`muddy-water-04232205`) | `backup-pre-dcc-backfill-20261221` (`br-empty-credit-biw6fl4y`) | `ep-rough-king-bijvp846.c-5.ap-southeast-1.aws.neon.tech` | **NO-TOUCH** |
| **Archived / Frozen `DB-A`** | `CWP DATA PRODUCTION` (`tiny-band-64812059`) | `production` (`br-icy-resonance-aoscu22e`) | `ep-gentle-flower-aoym4u09.c-2.ap-southeast-1.aws.neon.tech` | **NO-TOUCH (archived)** |
| **Stale `DB-C`** | `CWP Customer Data` (`royal-river-43863980`) | `br-holy-paper-b3dsx8nf` | `ep-wild-wave-b3b9l7xf.c-4.ap-southeast-1.aws.neon.tech` | **NO-TOUCH (stale)** |

- **Railway Production Metadata:** Project `CWP DETAILERS PROD` (`b235e7c0-a6bf-4940-9196-fbade39540c4`), environment `production` (`4d991359-9924-4529-a523-bd8de7e6bdb4`), service `Cwpdetailers` (`52075d79-293f-49f5-8a3c-ac5fcccd8136`, latest deployment `22285005-f33e-4b47-b78f-7f0b06a60f08` `[SUCCESS]` at `2026-12-24T17:54:54.211Z`, no pending staged work).

---

## 2. Files Changed

### Governance, Skills & Documentation
- [AGENTS.md](file:///d:/cwp%20customer%20data%20app/AGENTS.md) — Updated Database Safety & Environment Rules with the canonical Neon table and expanded `STOP` host list.
- [tests/legacy_quarantine/README.md](file:///d:/cwp%20customer%20data%20app/tests/legacy_quarantine/README.md) — Restored from pre-regression commit `0267aad~1`.
- [.env.development.example](file:///d:/cwp%20customer%20data%20app/.env.development.example) — Updated production host warning comment to include `ep-still-block` and `ep-round-glitter`.
- Preserved all four restored design skill files:
  - [.agents/skills/material-design-3/SKILL.md](file:///d:/cwp%20customer%20data%20app/.agents/skills/material-design-3/SKILL.md)
  - [.agents/skills/material-design-3-icons/SKILL.md](file:///d:/cwp%20customer%20data%20app/.agents/skills/material-design-3-icons/SKILL.md)
  - [.agents/skills/universal-design-system/SKILL.md](file:///d:/cwp%20customer%20data%20app/.agents/skills/universal-design-system/SKILL.md)
  - [.agents/skills/universal-design-system/README.md](file:///d:/cwp%20customer%20data%20app/.agents/skills/universal-design-system/README.md)

### Database Safety Guards
- [lib/testDbGuard.js](file:///d:/cwp%20customer%20data%20app/lib/testDbGuard.js) — Added `ep-still-block-bifdmum1`, `ep-quiet-fire-bitwk7kr`, and `ep-rough-king-bijvp846` to `FORBIDDEN_HOST_PREFIXES`; normalized `-pooler.` in `classifyProtectedHost`; enforced exact canonical host `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` in `resolveVerifiedTestDatabaseUrl`, `resolveVerifiedMigrationDatabaseUrl`, and `assertSafeTestServerEnv` (blocking spoofed domains).
- [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js) — Updated `CANONICAL_LEGACY_PROD_HOSTS` with `ep-still-block-bifdmum1.c-5`, `ep-quiet-fire-bitwk7kr.c-5`, `ep-round-glitter-bias6ik4.c-5` (retaining `.c-2.` for existing mock test compatibility), and `ep-rough-king-bijvp846.c-5`. Preserves Railway production runtime (`PRODUCTION_CLI` / `PRODUCTION_STARTUP`) while blocking local/dev runs against any production or backup host.
- [tests/e2e/helpers/db-guard.js](file:///d:/cwp%20customer%20data%20app/tests/e2e/helpers/db-guard.js) — Fixed prefix/substring matching bug in `isProductionDatabaseUrl` (now normalizes `-pooler.` and matches `hostname === prodHost || hostname.startsWith(prodHost + '.') || hostname.endsWith('.' + prodHost)`), added all protected/retired endpoints and `cwpdetailers.in`, allowed verified `DB-DEV` (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech/neondb`), and added fail-closed rejection for unknown `.neon.tech` hosts in `validateTestDatabaseIsolation`.

### Scripts & Tests Hardened
- [scripts/clone_dev_to_prod.js](file:///d:/cwp%20customer%20data%20app/scripts/clone_dev_to_prod.js) — Removed hardcoded plaintext Neon credentials (`ep-wild-wave` / `ep-gentle-flower`) and made the script fail closed as permanently retired.
- [scripts/purge_test_data_from_prod.js](file:///d:/cwp%20customer%20data%20app/scripts/purge_test_data_from_prod.js) — Removed hardcoded plaintext Neon credentials (`ep-gentle-flower`) and made the script fail closed as permanently retired.
- [scripts/dcc_dec_backfill.js](file:///d:/cwp%20customer%20data%20app/scripts/dcc_dec_backfill.js) — Updated `assertAllowedHost` to normalize `-pooler.`, block all backup/retired/archived hosts, and recognize `ep-still-block-bifdmum1` as production.
- [tests/test_attendance_reminder_pg_dev.js](file:///d:/cwp%20customer%20data%20app/tests/test_attendance_reminder_pg_dev.js) — Added `ep-still-block`, `ep-quiet-fire`, and `ep-rough-king` to its forbidden host regex.
- [tests/test_db_guard_security.js](file:///d:/cwp%20customer%20data%20app/tests/test_db_guard_security.js) — Added synthetic tests 14–16 covering `ep-still-block-bifdmum1` (pooled/unpooled), `ep-quiet-fire-bitwk7kr`, `ep-rough-king-bijvp846`, spoofed DB-DEV domains, unknown Neon hosts, and `tests/e2e/helpers/db-guard.js`.
- [tests/test_startup_safety.js](file:///d:/cwp%20customer%20data%20app/tests/test_startup_safety.js) — Added synthetic tests verifying `ep-still-block-bifdmum1` and backup hosts are blocked locally and preserved on Railway production runtime.

---

## 3. Synthetic Verification Results (Zero Real DB Connections)

- `node tests/test_connection_resolver.js` — **7 passed, 0 failed**
- `node tests/test_db_guard_security.js` — **16 passed, 0 failed**
- `node tests/test_startup_safety.js` — **All checks passed (exit 0)**
- `node tests/test_phase1c_migration_safety.js` — **11 passed, 0 failed**

---

## 4. Remaining Risks & Notes

1. **Pre-existing dirty file:** `services/staffPortalService.js` had an unrelated uncommitted change prior to this task and was preserved untouched.
2. **Historical credential rotation:** `scripts/clone_dev_to_prod.js` and `scripts/purge_test_data_from_prod.js` previously contained hardcoded credentials for `ep-wild-wave-b3b9l7xf` and `ep-gentle-flower-aoym4u09` in git history; both scripts are now disabled and stripped of credentials in the working tree, and those legacy roles should be rotated/revoked in Neon if still active.
3. **One-off migration scripts:** `scripts/execute_stage1..3_*.js`, `scripts/migrate_legacy_customers_phase7.js`, `scripts/verify_legacy_customers_phase7.js`, and `scripts/issue_december_dcc_invoices.js` still reference `ep-still-block-bifdmum1` / `ep-round-glitter-bias6ik4` by design as historical one-off cutover scripts; they were left untouched.
4. **Git diff summary (before adding this report):** 14 tracked files modified (`422 insertions(+), 249 deletions(-)`), plus untracked restored files (`tests/legacy_quarantine/README.md`, `.agents/skills/material-design-3/SKILL.md`, `.agents/skills/universal-design-system/SKILL.md`).
