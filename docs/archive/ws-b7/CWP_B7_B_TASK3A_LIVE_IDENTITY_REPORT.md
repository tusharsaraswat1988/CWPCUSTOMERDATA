# CWP — B7-B Task 3A: Live DB-DEV Identity Report

**Timestamp (IST):** 2026-12-22 10:38:21 IST  
**Method:** Single read-only `pg.Client` connection via `DB_DEV_DATABASE_URL_UNPOOLED` inside `BEGIN READ ONLY ... ROLLBACK`  
**Verdict:** **IDENTITY VERIFIED (`ep-weathered-frost-bi6gwflo` / `neondb`)**

---

## 1. Pre-Connection Validation

- `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl`) passed on `DB_DEV_DATABASE_URL_UNPOOLED`.
- Parsed host: `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` (contains `ep-weathered-frost-bi6gwflo`, region `ap-southeast-1`, unpooled).
- Parsed database: `neondb`.

---

## 2. Live PostgreSQL & Neon Identity Evidence

| Attribute | Observed Value |
|---|---|
| `current_database()` | `neondb` |
| `current_user` | `neondb_owner` |
| `inet_server_addr()` | `169.254.254.254/32` |
| `version()` | `PostgreSQL 18.7 (70668ff2) on aarch64-unknown-linux-gnu, compiled by gcc (Ubuntu 13.3.0-6ubuntu2~24.04.2) 13.3.0, 64-bit` |
| `current_schema()` | `public` |
| `current_setting('transaction_read_only')` | `on` |
| `neon.branch_id` (from `pg_settings`) | `br-fancy-darkness-bifuledy` |
| `neon.build_tag` (from `pg_settings`) | `release-compute-18783` |
| Sanitized Endpoint | `ep-wea***.c-5.ap-southeast-1.aws.neon.tech` |

- **Limitation:** PostgreSQL `pg_settings` exposes `neon.branch_id` (`br-fancy-darkness-bifuledy`) and `neon.build_tag`, while the Neon endpoint ID (`ep-weathered-frost-bi6gwflo`) is established via the TLS-verified DNS hostname (`ssl: { rejectUnauthorized: true }`).

---

## 3. Non-Mutation Confirmation

- Only DB-DEV (`ep-weathered-frost-bi6gwflo` / `neondb`) was accessed.
- Connection operated strictly in `BEGIN READ ONLY` (`transaction_read_only = on`) and closed after `ROLLBACK`.
- Production, `.env.prod*`, Railway, and Google Sheets remained completely untouched.
