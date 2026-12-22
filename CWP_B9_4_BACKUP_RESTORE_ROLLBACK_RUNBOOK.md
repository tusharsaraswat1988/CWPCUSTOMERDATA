# CWP Phase B9 — WS-B9.4: Backup, Restore & Rollback Runbook

**Date (`Asia/Kolkata`):** 2026-12-22  
**Note:** Procedures marked *(Proposed)* have not been executed against Production.

---

## 1. Backup Requirements *(Proposed)*
- **Database:** Enable Neon Point-in-Time Recovery (PITR) + automated daily snapshots; take a pre-cutover `pg_dump` before any Production migration or cutover window.
- **Media:** Cloudinary assets are referenced by immutable URLs in `vehicles`, `service_jobs`, and `dcc_daily_jobs`; maintain Cloudinary account backup/export policy.

## 2. Restore & PITR Considerations *(Proposed)*
- Restore to a new Neon branch at target PITR timestamp (or `pg_restore` into a clean branch) first; verify row counts and checksums before switching `DATABASE_URL`.
- **Migration Rollback Limitation:** Forward SQL migrations (`000`–`075`) and irreversible DDL (`DROP TABLE`) cannot be automatically rolled back by `migrate.js`; always restore from PITR/snapshot if a schema change fails.

## 3. Application Release Rollback
- Revert Railway deployment to the previous verified Git commit/release image; keep `CWP_V1_PG_GUARD=strict`.

## 4. Post-Restore Verification Checklist
1. `/health` returns `200` and `meta.schema_migrations` matches expected version (`45`).
2. **Admin Auth:** Sign in via `LoginGate.jsx` with `superadmin` and a scoped D-17 account; verify CSRF (`cwp_csrf`).
3. **Staff Auth:** Sign in to `/staff` with test PIN; verify `403` on Admin endpoints (`D-17`/`D-18`).
4. **Financial Integrity:** Verify `invoices` invariant (`total_amount = allocated_amount + credited_amount + written_off_amount + outstanding_balance`) and `financial_ledger_entries` continuity.
5. **Customer & Contract Data:** Verify `customers`, `vehicles`, `contracts`, and `entitlement_accounts` counts match pre-backup snapshot.
