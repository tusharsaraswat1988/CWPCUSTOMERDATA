# CWP — Production Provisioning Readiness

**Document ID:** `CWP_PRODUCTION_PROVISIONING_READINESS`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Readiness of the new blank Neon Production database (`ep-sti***.c-5.ap-southeast-1.aws.neon.tech`, `neondb`) to receive `000`–`075` (without connecting to Neon).

---

## 1. Schema Provisioning Readiness

**Ready.** Based on static inspection of `migrations/migrate.js` and `migrations/000_baseline.sql` through `075_b6_fuel_claims.sql`:
- Executing `node migrations/migrate.js` against the blank database will:
  1. Acquire advisory lock `(742190, 1001)`.
  2. Create `meta.schema_migrations`.
  3. Execute `000_baseline.sql` (schema through `066`) and record `000`–`066` in `meta.schema_migrations`.
  4. Execute `067` through `075` sequentially in individual transactions.
  5. Run `syncSequences()` once (`appliedCount > 0`).
- Zero migrations assume pre-existing customer/operational rows or perform destructive table drops/truncates.

---

## 2. Prerequisites & Ordering Dependencies

| Order | Prerequisite | Owner / Location | Required For |
|---|---|---|---|
| 1 | Exact unmasked Production Neon hostname (`ep-sti...`) | Neon Console / Railway `DATABASE_URL` | `PROD_DB_HOSTS` allowlist authorization |
| 2 | `PROD_DB_HOSTS=<exact-prod-host>` (and `NODE_ENV=production`, `DATABASE_URL`, `ADMIN_PASSWORD`, `ALLOWED_ORIGINS`) | Railway `Cwpdetailers` (`production`) | Passing `evaluateMigrationPolicy()` (`PRODUCTION_CLI`) & `validateStartupConfig()` |
| 3 | Automated schema provisioning (`node migrations/migrate.js`) | Railway startup / Pre-Deploy | Creating `meta.schema_migrations` + all `public.*` tables (`000`–`075`) |
| 4 | Post-provisioning manual/operational bootstrap (per [CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md#L14-L21)) | Owner / Admin API | `business_units`, `cities`/`zones`, `admin_users` (`scrypt:`), `staff`/`staff_auth`, `services`/`packages`/`solar_plan_slabs`, `operating_hours`, `receiving_accounts`, `gst_policy` |

**Note on Step 4:** Because `000`–`075` contain **zero** hardcoded business/admin/catalogue seed rows, the application server will boot and `/health` will return `200`, but operational workflows (admin DB login, bookings, GST invoicing) require the post-init configuration documented in [CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md#L14-L21).
