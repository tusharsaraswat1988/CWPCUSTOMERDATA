# CWP Phase B8 — WS-B8.5: Migration & Baseline Audit

**Date (`Asia/Kolkata`):** 2026-12-22  
**Target:** `migrations/migrate.js`, `000_baseline.sql` through `075_b6_fuel_claims.sql`, and `meta.schema_migrations` on DB-DEV.

---

## 1. Ledger & Ordering Verification

- **Migration Runner (`migrations/migrate.js`):** Enforces strict `^\d{3,}_[a-z0-9_]+\.sql$` naming, advisory lock (`742190, 1001`), SHA-256 checksum drift verification, and explicit `KNOWN_HISTORICAL_CHECKSUM_EXCEPTIONS` for `001` and `033` only.
- **SQL Files on Disk (`migrations/`):** **45** files (`000_baseline.sql`, `001_brd_schema.sql`, `033`–`075_b6_fuel_claims.sql`).
- **DB-DEV `meta.schema_migrations` Rows:** **45** rows (`000` through `075`), applied cleanly on `2026-12-22` during B7.B blank-DB initialization.
- **Drift / Mismatches:** `missingInDb = []`, `extraInDb = []` (**0** mismatches).

---

## 2. Blank Database Reproducibility Assessment

- **Can `000`–`075` provision a blank Production database?** **YES** — verified by B7.B blank-DB rehearsal and exact 45/45 parity in `meta.schema_migrations` on DB-DEV.
- **Note on Legacy Tables in `000`/`001`:** Because `000_baseline.sql` and `001_brd_schema.sql` are immutable historical baseline scripts, the 12 `LEGACY_UNUSED_CANDIDATE` tables are created during `000`/`001` and remain empty (`0` rows). Any future retirement must be applied via an additive forward migration (`076+`) rather than editing `000_baseline.sql` or `001_brd_schema.sql`.
- **Constraint Highlights:** `050`–`056` (org scope, CRM, catalogue, calendar, contracts, GST/finance, workforce/payroll), `067`–`075` (solar price book, versioning, advances, DCC entitlements, allocation trigger fix, DCC renewal engine, solar contracts, fuel claims) are all active and verified.
