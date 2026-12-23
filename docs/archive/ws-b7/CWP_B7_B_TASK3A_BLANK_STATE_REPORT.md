# CWP — B7-B Task 3A: DB-DEV Blank-State Verification Report

**Timestamp (IST):** 2026-12-22 10:38:21 IST  
**Classification:** **C. ALREADY INITIALIZED** (Not blank)  
**Verdict:** **VERIFIED BUT NOT BLANK — REMEDIATION REQUIRED**

---

## 1. Catalog & Object Inventory (Read-Only)

| Category | Observed Count / Details |
|---|---|
| User Schemas | 3 (`meta`, `neon_auth`, `public`) |
| Total Tables | 155 (`public`: 145, `neon_auth`: 9, `meta`: 1) |
| `public` Sequences | 6 |
| Views / Materialized Views | 1 |
| User Functions (non-extension) | 7 (in `public`) |
| User Triggers (non-internal) | 8 |
| Extensions | `pgcrypto` (v1.4 in `public`), `plpgsql` (v1.0 in `pg_catalog`) |
| `meta.schema_migrations` | **45 rows** (`MIN(version) = '000'`, `MAX(version) = '075'`) |

---

## 2. Existing Application Data (Approximate Live Tuple Counts)

`pg_stat_user_tables` confirms DB-DEV currently contains populated schema and test/rehearsal data across 60+ tables, including:
- `meta.schema_migrations`: ~45
- `public.business_units`: ~35, `public.cities`: ~25, `public.zones`: ~3
- `public.admin_users`: ~5, `public.staff`: ~30, `public.staff_auth`: ~3
- `public.customers`: ~113, `public.service_locations`: ~150, `public.vehicles`: ~105
- `public.packages`: ~51, `public.package_versions`: ~49, `public.services`: ~18
- `public.contracts`: ~224, `public.entitlement_accounts`: ~184, `public.entitlement_ledger`: ~355
- `public.invoices`: ~79, `public.payments`: ~26, `public.payment_allocations`: ~12
- `public.solar_installations`: ~66, `public.solar_quotes`: ~89, `public.work_occurrences`: ~68
- `public.dcc_daily_jobs`: ~4, `public.routes`: ~11, `public.fuel_claims`: ~1

*(Aggregate counts only; no customer rows or sensitive data inspected or printed.)*

---

## 3. Classification Rationale

DB-DEV (`ep-weathered-frost-bi6gwflo` / `neondb`) is **C. ALREADY INITIALIZED** at schema version `075` with prior test/rehearsal data. It is **not** genuinely blank, so a blank-DB initialization rehearsal requires resetting `public` and `meta` schemas first (via `scripts/reset_dev_db.js`) under explicit owner authorization.
