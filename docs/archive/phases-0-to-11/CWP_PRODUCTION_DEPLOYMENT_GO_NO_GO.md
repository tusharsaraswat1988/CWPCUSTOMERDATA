# CWP — Production Deployment Go / No-Go

**Document ID:** `CWP_PRODUCTION_DEPLOYMENT_GO_NO_GO`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Final Verdict:** **`CODE REMEDIATION REQUIRED`**

---

## 1. Go / No-Go Decision Basis

Although the canonical host normalization, `Dockerfile` startup separation, and baseline table/column equivalence are in place and all 4 offline test suites pass, **two explicit acceptance criteria** from the Final Architecture Acceptance Audit are not yet satisfied:

1. **Workstream 1 Gap (`lib/startupSafety.js`):**  
   `hasProdToken` (lines 139–149) still allows a database with `prod` or `production` in `dbName` or `host` to be classified as `PRODUCTION` without `PROD_DB_HOSTS` canonical hostname authorization.
2. **Workstream 3 Gap (`db/index.js`):**  
   `db.readinessCheck()` only checks `SELECT COUNT(*) > 0` in `meta.schema_migrations`; it does not yet verify complete migration history (`000`–`075`), zero pending migrations, checksum integrity, or required schema table compatibility.

---

## 2. Repository Integrity Verification (Workstream 5)

- **Changed/Added Architecture Files:** `.env.example`, `CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md`, `Dockerfile`, `db/index.js`, `lib/schemaPreflight.js`, `lib/startupSafety.js`, `server.js`, `tests/test_startup_safety.js`, `tests/test_phase1c_migration_safety.js`, `tests/test_baseline_and_readiness.js`, plus the audit/remediation markdown reports.
- **Pre-existing Working-Tree Changes:** All pre-existing edits (`admin-react/`, `staff-react/`, `public/`, `routes/v1/`, `services/`, `CWP_B9_6_*`, `CWP_B9_7_*`) preserved intact.
- **Zero Unauthorized Actions:** No secrets exposed, no database operations executed, no Railway changes made, and no Git commits/pushes performed.

---

## 3. Targeted Remediations Required Before `APPROVED FOR PRODUCTION CONFIGURATION`

1. Remove `hasProdToken` promotion in `lib/startupSafety.js` so `PRODUCTION` classification requires explicit canonical hostname authorization (`PROD_DB_HOSTS` / `CANONICAL_LEGACY_PROD_HOSTS`), and add a unit test confirming `prod`-named unapproved hosts classify as `UNKNOWN`.
2. Upgrade `db.readinessCheck()` in `db/index.js` to verify complete migration history, zero pending migrations, checksum integrity, and required schema table presence, and add unit tests for partial-migration, checksum-mismatch, and healthy-recovery `/ready` states.
3. *(Non-blocking, recommended)*: Track the `3` missing `001` partial unique indexes (`uq_locations_one_primary`, `uq_vehicles_cust_reg`, `uq_route_stops_active_vehicle`) and `001`/`050` constraints for a future additive reconciliation migration.
