# CWP — Fresh Database Baseline 2.0

**Document ID:** `CWP_FRESH_DATABASE_BASELINE_2_0`  
**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Provisioning & Versioning Strategy

- **Historical Traceability Preserved:** `000_baseline.sql` through `075_b6_fuel_claims.sql` remain untouched in `migrations/`.
- **Clean-Slate Reconciliation (`076`):** [migrations/076_canonical_v2_reconciliation.sql](file:///d:/cwp%20customer%20data%20app/migrations/076_canonical_v2_reconciliation.sql) brings any blank database (via `000_baseline.sql` -> `067`..`076`) or existing database (`075` -> `076`) to the exact **117-table Canonical 2.0 schema** inside `BEGIN ... COMMIT`, with `meta.schema_migrations` recording `000`–`076` (`46` rows) and `syncSequences()` synchronizing all public sequences.
- **Future Incremental Migrations:** All post-2.0 schema changes will be added as `077_*.sql`, `078_*.sql`, etc., executed by `node migrations/migrate.js` (Railway Pre-Deploy Command) under advisory lock `(742190, 1001)` and SHA-256 checksum verification.
- **Schema Preflight Parser Alignment:** [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js) now tracks `DROP TABLE` and `ALTER TABLE ... DROP COLUMN` so `db.readinessCheck()` accurately verifies the 117-table Canonical 2.0 schema.
