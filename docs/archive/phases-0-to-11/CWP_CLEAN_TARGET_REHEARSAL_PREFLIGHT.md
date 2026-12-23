# CWP Clean Target Rehearsal — Phase A Preflight & Target Isolation

**Document ID:** `CWP_CLEAN_TARGET_REHEARSAL_PREFLIGHT`  
**Rehearsal ID:** `CWP-REHEARSAL-20261216-01`  
**Created At (UTC):** `2026-12-16T12:10:51Z` (`2026-12-16 17:40 +05:30` IST)  
**Status:** **`PASS`** (Target isolated; mandatory isolation guard verified)

---

## 1. Repository & Workspace Identity

- **Workspace Path:** `E:\CWP DATA APP\cwp customer data app`
- **Git Branch:** `handoff/office-laptop-dec-2026` (preserved untouched; zero commits/pushes/resets/branch switches)
- **Head Commit:** `3855f7e` (`docs(handoff): record handoff commit hash and push verification`)
- **Working Tree:** Preserved with all existing local modifications and untracked reports intact
- **Local Tooling Verified:**
  - `node`: `C:\Program Files\nodejs\node.exe`
  - `npm` / `pnpm`: Available
  - `pg_dump.exe`, `pg_restore.exe`, `psql.exe`: `C:\Program Files\PostgreSQL\18\bin\` (PostgreSQL 18)
  - `neonctl`: `9.19.2` via `npx` (authenticated to Neon CLI)

---

## 2. Environment Identity Matrix (Credentials Redacted)

| Role | Neon Project ID | Branch ID / Name | Endpoint Host | Database | PG Version | Mutability |
|---|---|---|---|---|---|---|
| **Original Production (Source)** | `tiny-band-64812059` (`CWP DATA PRODUCTION`) | `main` | `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech` | `neondb` | 18.7 (`fc890652`) | **STRICT READ-ONLY** (`BEGIN TRANSACTION READ ONLY`) |
| **Active Development (Reference)** | `muddy-water-04232205` (`CWP MINOR APP PROD DB`) | `br-nameless-sunset-bixv48r9` (`production`) | `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | 18.7 | **UNCHANGED** (never written during rehearsal) |
| **Disposable Rehearsal Target** | `solitary-lab-67784995` (`cwp-clean-rehearsal-20261216`) | `br-royal-frog-bic5y2kw` (`main`) | `ep-delicate-lab-bilnie07.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | 18.7 (`fc890652`) | **ISOLATED REHEARSAL TARGET** (`0` initial base tables) |

- **Source Snapshot Reference:** Live `pg_dump` from Original Production (`ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech`, `2026-12-16T12:12Z`).
- **Target Lifecycle & Expiry Plan:** Disposable Neon project `solitary-lab-67784995` (`cwp-clean-rehearsal-20261216`) created solely for this rehearsal; to be deleted or retained only for post-rehearsal audit after final report sign-off.
- **External Side Effects:** `DISABLE_LIVE_SHEETS=true`; Railway production untouched; no WhatsApp/SMS/push/email dispatches.

---

## 3. Mandatory Isolation Guard Verification

Implemented in `<ArtifactDir>/scratch/rehearsal_guard.js`:
- Rejects `ep-gentle-flower-aoym4u09` (Original Production).
- Rejects `ep-round-glitter-bias6ik4` (Active Development).
- Rejects unknown hosts or databases other than `neondb`.
- Enforces runtime `SELECT current_database(), current_user, version()` check before returning a client.

| Guard Self-Test | Expected | Actual | Result |
|---|---|---|---|
| Reject Original Production host | Throw `ISOLATION_GUARD_FAIL` | Rejected | **PASS** |
| Reject Active Development host | Throw `ISOLATION_GUARD_FAIL` | Rejected | **PASS** |
| Reject unknown host | Throw `ISOLATION_GUARD_FAIL` | Rejected | **PASS** |
| Reject wrong database name | Throw `ISOLATION_GUARD_FAIL` | Rejected | **PASS** |
| Connect to `ep-delicate-lab-bilnie07` | Succeed (`0` base tables) | Connected (`0` base tables, PG 18.7) | **PASS** |
