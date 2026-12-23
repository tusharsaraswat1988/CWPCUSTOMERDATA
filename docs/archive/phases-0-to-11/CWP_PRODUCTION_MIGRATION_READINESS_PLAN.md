# CWP — Production Migration Readiness Plan (`AUTH-PROD-SCHEMA-READ`)

**Prerequisite:** Separate written authorization for any DDL, DML, or production deployment. **Zero DDL/DML executed in this phase.**

---

## 1. Deployment & Execution Sequencing

1. **Phase A — Pre-Flight & Tooling Fixes (Code-Only, No DB Write):**
   - Fix [`lib/schemaPreflight.js`](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js) to skip `REFERENCES` lines and parse multi-column `ALTER TABLE ... ADD COLUMN` clauses.
   - Normalize `036`, `037`, `048` to LF (`.gitattributes` `*.sql text eol=lf`) so raw and normalized SHA-256 match production without touching `meta.schema_migrations`.
   - Remove remaining `repos.subscriptions.*` calls and `staff_auth.display_pin` reads/writes from application code, and deploy application code **before** retiring legacy columns/tables.
2. **Phase B — Neon Snapshot:**
   - Create a Neon restore point / branch snapshot of `production` (`br-icy-resonance-aoscu22e`) and enable Neon branch protection (`protected: true`) after maintenance.
3. **Phase C — Forward-Only Migrations (`049`–`051`):**
   - Execute sequentially via `migrations/migrate.js` with `SET lock_timeout = '5s'` and `SET statement_timeout = '30s'`.
4. **Phase D — Post-Migration Validation:**
   - Run read-only validation queries and `runSchemaPreflight({ client })` to confirm `ok: true` / `COMPATIBLE`.

---

## 2. Proposed DDL & Reconciliation Sequence

| Order | Migration | Proposed Operation | Purpose | Risk & Mitigation |
|---|---|---|---|---|
| **1** | `049_reconcile_repo_baseline_columns.sql` | `ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS scheduled_time VARCHAR(50) NULL;` | Align Git migration baseline with prod (`015`) for fresh DBs | **Low** — No-op on prod (`column` exists); `IF NOT EXISTS` is idempotent |
| **2** | `049_reconcile_repo_baseline_columns.sql` | `ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS source_row_index INTEGER NULL DEFAULT 0;` | Align Git migration baseline with prod for fresh DBs | **Low** — No-op on prod (`58/58` already populated) |
| **3** | `049_reconcile_repo_baseline_columns.sql` | Guard `047` / fresh-DB scripts with `to_regclass('public.subscriptions') IS NOT NULL` | Prevent fresh DB bootstrap crash when `002`–`032` are absent | **Low** — Code/SQL guard only; no prod table mutation |
| **4** | `050_reconcile_bookings_bu_and_ledger.sql` | Backfill `bookings.business_unit_id` (`49` NULL rows -> `VNS-HQ` UUID) | Enable multi-BU/city isolation in `fn_validate_payment_allocation` | **Medium** — Requires owner confirmation of `VNS-HQ` for all `49` rows; reversible via snapshot |
| **5** | `050_reconcile_bookings_bu_and_ledger.sql` | Reconcile `2` drifted `bookings` rows (`-₹300.00` net `due_amount` mismatch) | Restore `total_amount = paid_amount + due_amount` invariant | **Medium** — Financial data update; log exact before/after in `audit_logs` |
| **6** | `050_reconcile_bookings_bu_and_ledger.sql` | `ALTER TABLE public.bookings ADD CONSTRAINT chk_bookings_balance_eq CHECK (total_amount = paid_amount + due_amount) NOT VALID;` then `VALIDATE CONSTRAINT` | Prevent future ledger math drift at DB layer | **Low** — `NOT VALID` + `VALIDATE` avoids `ACCESS EXCLUSIVE` lock during validation; must run after Step 5 |
| **7** | `051_retire_legacy_subscriptions_and_display_pin.sql` | Archive/mark `subscriptions` (`19` rows) stopped or drop `subscriptions`/`subscription_vehicles` after app code removal | Eliminate dual-source-of-truth DCC state | **High if premature** — Must deploy app code without `subscriptions` SQL first; `0/44` `route_stops` depend on it |
| **8** | `051_retire_legacy_subscriptions_and_display_pin.sql` | `ALTER TABLE public.staff_auth DROP COLUMN IF EXISTS display_pin;` | Remove plaintext PIN storage (`4/4` already have `scrypt:` `pin_hash`) | **High if premature** — Requires `OPS-P1C-PIN` SOP sign-off and zero code references |

---

## 3. Locking, Downtime & Rollback Feasibility

- **Locking Risk:** Current production row counts are small (`49` `bookings`, `58` `customers`, `8` `service_jobs`, `4` `staff_auth`, `19` `subscriptions`), so metadata-only `ALTER TABLE` and `UPDATE` operations complete in milliseconds. Using `SET lock_timeout = '5s'` prevents queuing behind long-running queries.
- **Downtime Risk:** Zero downtime expected for `049` and `050`. `051` requires deploying updated application code **before** dropping `subscriptions` or `display_pin`.
- **Rollback Feasibility:**
  - `049`: Safe no-op on prod; reversible on fresh DBs.
  - `050`: Reversible via `audit_logs` / Neon point-in-time branch restore (`history_retention_seconds: 21600`).
  - `051`: `DROP COLUMN display_pin` and `DROP TABLE subscriptions` are destructive; **only** roll back via Neon snapshot/branch restore if needed.

---

## 4. Validation Queries (Read-Only)

```sql
-- 1. Verify zero bookings with NULL business_unit_id after 050
SELECT COUNT(*) AS null_bu_bookings FROM public.bookings WHERE business_unit_id IS NULL;

-- 2. Verify zero bookings ledger math mismatches after 050
SELECT COUNT(*) AS mismatched_bookings
FROM public.bookings
WHERE total_amount <> (paid_amount + due_amount);

-- 3. Verify all staff_auth rows retain scrypt hashes and display_pin is dropped after 051
SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE pin_hash LIKE 'scrypt:%') AS scrypt_count
FROM public.staff_auth;
```
