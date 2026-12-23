# CWP — B7-B Task 3A.1: Reset Blast-Radius Audit

**Script Audited:** `scripts/reset_dev_db.js`  
**Mode:** Read-Only Analysis (Zero `DROP` statements executed)

---

## 1. What `scripts/reset_dev_db.js` Destroys

Executing `scripts/reset_dev_db.js` runs:
1. `DROP SCHEMA IF EXISTS public CASCADE;`
2. `DROP SCHEMA IF EXISTS meta CASCADE;`
3. `CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO public;`

### Objects & Data Destroyed
- **`public` schema (145 tables, 6 sequences, 1 view/matview, 7 user functions, 8 user triggers):**
  - All existing DB-DEV operational/test rows across 60+ populated tables (including ~113 customers, ~224 contracts, ~79 invoices, ~26 payments, ~30 staff, ~3 `staff_auth` rows, ~5 `admin_users`, ~99 `auth_sessions`, ~66 solar sites, ~89 solar quotes, ~68 `work_occurrences`, etc.).
- **`meta` schema (1 table):**
  - `meta.schema_migrations` (45 rows).
- **Extension in `public`:**
  - `pgcrypto` (v1.4, owned by `neondb_owner`). Immediately recreated by `000_baseline.sql` line 4 (`CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA public;`).

---

## 2. What Survives & Cross-Schema Dependency Audit

| Object / Schema | Owner | Survives Reset? | Cross-Schema FKs / Deps | Safe to Preserve? |
|---|---|---|---|---|
| `neon_auth` (9 tables) | `neondb_owner` | **Yes** | **0** cross-schema FKs (`CROSS_SCHEMA_FKS = []`) | **Yes** |
| `plpgsql` (in `pg_catalog`) | `cloud_admin` | **Yes** | Standard system procedural language | **Yes** |
| `public` schema ownership/ACL | `neondb_owner` (`{neondb_owner=UC/neondb_owner,=UC/neondb_owner}`) | Recreated by `neondb_owner` | N/A | **Yes** |

- **Codebase Dependency Check:** `Select-String` across `server.js`, `services/*.js`, `routes/v1/*.js`, and `db/**/*.js` confirmed **0 references** to `neon_auth`.
- **Application Identity & Auth Isolation:** Application authentication uses `public.admin_users`, `public.staff`, `public.staff_auth`, `public.auth_sessions`, `public.admin_security_events`, and `public.admin_trusted_devices`. Preserving `neon_auth` while resetting `public` and `meta` leaves zero orphaned or inconsistent application objects.
