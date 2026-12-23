# CWP — B7-B Task 3B: Migration Verification Report

**Timestamp (IST):** 2026-12-22 10:43:55 IST  
**Runner:** `migrations/migrate.js` (invoked by `scripts/reset_dev_db.js`, `source=cli_reset_dev_db`)  
**Status:** **PASS**

---

## 1. Execution Summary

- Advisory lock `(742190, 1001)` acquired (`lockAcquired: true`).
- `000_baseline.sql` executed cleanly on blank `public` schema (`durationMs: 6710`, checksum `1346684e6947`).
- Versions `001` and `033`–`066` (35 files) recorded and verified by baseline provisioner (`driftWarnings: []`, `historicalExceptionCount: 0`).
- Migrations `067`–`075` executed sequentially in individual transactions:
  - `067_catalogue_solar_price_book.sql` (`b6ce55669afb`, `429ms`)
  - `068_catalogue_version_unique.sql` (`fa7c10628ab5`, `425ms`)
  - `069_b3_catalogue_versioning_and_archive.sql` (`80e12ab783f2`, `554ms`)
  - `070_b4_payroll_advances_and_hours_policy.sql` (`4d00a9dc4802`, `495ms`)
  - `071_b5_dcc_entitlement_foundation.sql` (`4ad2af9cd8cb`, `501ms`)
  - `072_b5_fix_payment_allocation_trigger.sql` (`8d83e1d1f7e8`, `524ms`)
  - `073_b5_dcc_renewal_engine.sql` (`87a0382dee3a`, `480ms`)
  - `074_b6_solar_contracts_staff_rules.sql` (`44c92137710b`, `502ms`)
  - `075_b6_fuel_claims.sql` (`9ec9a9329e7c`, `470ms`)
- Sequence synchronization completed (`sequencesSynced: true`).

---

## 2. Ledger Verification (`meta.schema_migrations`)

- Total rows: **45** (`appliedCount: 10`, `verifiedCount: 35`)
- `MIN(version)`: `'000'` | `MAX(version)`: `'075'`
- Missing / duplicate versions: **0**
- Checksum drift warnings: **0**
