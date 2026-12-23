# CWP — Production Schema Reconciliation Implementation Plan

**Baseline:** `feat/phase-1b-financial-integrity` (`2fc70e3436100ebd8aa1b8e156500d586635a23c`)  
**Scope:** Local reconciliation design, historical migration recovery, canonical schema convergence, and Phase 1C preflight parser hardening. **Zero SQL executed.**

---

## 1. Historical Migration Recovery Analysis

### 1.1 Missing Migrations `002`–`032` & `001` Historical Source
Git history inspection proved that commit `2efa811b6c83858adc9831e4672c06766395025d` (`feat(brd-v1): M1+M2 partial — BRD schema rebuild`) intentionally deleted `001_initial_cwp_customer_db_schema.sql` through `032_restore_dcc_core_indexes.sql` and replaced them with `001_brd_schema.sql`.

- **Recoverable Byte-for-Byte (`30 / 32`):** At parent commit `2efa811~1` (`a237638`), `001_initial_cwp_customer_db_schema.sql` (`32887c02ef07`) and `29` of the `31` missing files (`002`–`011`, `013`–`030`, `032`) match production `meta.schema_migrations.checksum` **100% byte-for-byte**.
- **Modified Post-Commit (`2 / 32`):** `012_add_homepage_config_and_careers.sql` (prod `4b6cfe0358b2` vs `2efa811~1` `a3a45861ba4e`) and `031_hybrid_renewal_lifecycle.sql` (prod `ac757f93315e` vs `2efa811~1` `26542c7438f8`) were edited between `a237638` and production execution.
- **Migration `033`:** Commit `35d4675` (`fix(migration-033): guard ssc.is_active check`) matches production `5098e6593840` **100% byte-for-byte**; later commit `89e1347` modified `033` in Git after `033` had already been applied to production.
- **Formatting-Only Drift (`036`, `037`, `048`):** Normalized LF (`\n`) SHA-256 matches production (`c5ce2ba602ea`, `53fb485ffcaf`, `a7fe16ee99f4`); raw CRLF mismatch only.

### 1.2 Minimum Safe Baseline Reconstruction Strategy
We **do not** fabricate `012`/`031` or rewrite `001`/`033`–`048` checksums in `meta.schema_migrations`. Instead:
1. Preserve production's historical `001`–`048` records untouched (`allowHistoricalDrift: true` for existing prod `001`/`033` only when explicitly authorized, or keep `001`/`033` immutable and use forward-only `049+` migrations).
2. Normalize `036`, `037`, `048` to LF via `.gitattributes` (`*.sql text eol=lf`) in a dedicated repo hygiene step.
3. Reconcile fresh-install baseline parity via forward-only idempotent migration [`migrations/049_reconcile_baseline_columns.sql`](file:///d:/cwp%20customer%20data%20app/migrations/049_reconcile_baseline_columns.sql) (drafted locally, not executed) and guard [`migrations/047_reconcile_inactive_dcc_operational_state.sql`](file:///d:/cwp%20customer%20data%20app/migrations/047_reconcile_inactive_dcc_operational_state.sql) fresh-DB paths before any clean-DB bootstrap.

---

## 2. Canonical Schema Reconciliation Definitions

| Object / Column | Prod Definition (`neondb`) | Repo Status | Reconciliation Action & Classification |
|---|---|---|---|
| `service_jobs.scheduled_time` | `character varying NULL` (`1/8` rows) | Absent in `001`–`048`; written by `serviceJobsRepo.js:220`, `bookingService.js:594` | **Drafted in `049`:** `ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS scheduled_time VARCHAR(50) NULL;` — **Non-destructive, Data-preserving** |
| `customers.source_row_index` | `integer NULL DEFAULT 0` (`58/58` rows) | Absent in `001`; queried by `adminService.js:532, 1089` | **Drafted in `049`:** `ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS source_row_index INTEGER NULL DEFAULT 0;` — **Non-destructive, Data-preserving** |
| `public.subscriptions` | `18` cols (`19` active rows), FK to `customers`, `hybrid_memberships`, `service_categories` | Absent in `001`–`048`; `repos.subscriptions` removed; raw SQL remains in 6 files + `047` | **Retire in `051` after code cleanup:** Remove app callers & guard `047` first, then archive/drop — **Potentially destructive, Requires owner decision** |
| `public.subscription_vehicles` | `7` cols (`0` rows), FK to `subscriptions`, `vehicles`, `service_locations` | Absent in `001`–`048`; raw SQL remains in `dccDailyJobsRepo.js`, `routesRepo.js`, `047` | **Retire in `051` with `subscriptions`** — **Potentially destructive, Requires owner decision** |
| `bookings.business_unit_id` | `uuid NULL` (`49/49` rows `NULL`) | Defined in `042` | **Backfill in `050`:** Assign `VNS-HQ` UUID — **Data-preserving, Requires backfill, Requires owner decision** |
| `staff_auth.display_pin` | `character varying NULL` (`4/4` non-null; `4/4` also have `scrypt:` `pin_hash`) | Legacy plaintext PIN column | **Drop in `051`:** `ALTER TABLE public.staff_auth DROP COLUMN IF EXISTS display_pin;` after code removal & `OPS-P1C-PIN` — **Potentially destructive, Requires owner decision** |

---

## 3. Schema Preflight Parser Improvements (`lib/schemaPreflight.js`)

Fixed both static parser limitations in [`lib/schemaPreflight.js`](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js):
1. Added `REFERENCES`, `ON DELETE`, and `ON UPDATE` to the `CREATE TABLE` constraint-line skip regex so standalone foreign-key `REFERENCES` lines in `001_brd_schema.sql` no longer emit false-positive `references` columns on `vehicles`, `solar_installations`, `bookings`, and `service_jobs`.
2. Replaced single-column `ALTER TABLE ... ADD` matching with statement-scoped multi-clause `ADD [COLUMN]` extraction so all columns added by `042_phase1a_financial_foundation.sql` (`bookings.paid_amount`, `bookings.due_amount`, `bookings.historical_classification`, `bookings.historical_reconciliation_status`, `service_jobs.is_billable`) are recognized.
3. Added regression test #9 in [`tests/test_phase1c_migration_safety.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase1c_migration_safety.js) (`9/9` passing).
