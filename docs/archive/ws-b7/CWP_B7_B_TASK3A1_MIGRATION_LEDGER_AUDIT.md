# CWP — B7-B Task 3A.1: Migration Ledger Integrity Audit

**Timestamp (IST):** 2026-12-22 10:40:21 IST  
**Target:** `ep-weathered-frost-bi6gwflo` / `neondb` (`br-fancy-darkness-bifuledy`) — Read-Only  
**Verdict:** **LEDGER INTEGRITY VERIFIED (45/45)**

---

## 1. Why `meta.schema_migrations` Has 45 Rows (Not 76)

Inspection of `migrations/` via `discoverMigrations()` confirms there are **exactly 45 `.sql` files**:
- `000_baseline.sql` (1 file)
- `001_brd_schema.sql` (1 file)
- `033_upgrade_legacy_to_brd_v1.sql` through `075_b6_fuel_claims.sql` (43 files)
- **Gap `002`–`032`:** Versions `002` through `032` (31 numbers) do not exist as separate files in `migrations/` (pre-`033` schema was consolidated).

Therefore, both the live DB-DEV ledger (**45 rows**) and a fresh blank initialization via `migrations/migrate.js` (`000` + `001` + `033`–`066` recorded by the baseline provisioner + `067`–`075` executed) produce **45 rows** in `meta.schema_migrations`.

---

## 2. Live Ledger vs Local Files Comparison

| Check | Result |
|---|---|
| Local `.sql` files in `migrations/` | 45 (`000`, `001`, `033`–`075`) |
| Rows in `meta.schema_migrations` | 45 (`000`, `001`, `033`–`075`) |
| Missing in DB | `[]` (0) |
| Extra in DB | `[]` (0) |
| Duplicate versions | 0 (`version` is `PRIMARY KEY`) |
| Exact SHA-256 matches | 9 |
| Normalized SHA-256 matches (CRLF/LF only) | 36 |
| Checksum mismatches | **0** |

The live migration ledger is 100% consistent with the repository's `migrations/` directory and `migrations/migrate.js` baseline provisioning logic.
