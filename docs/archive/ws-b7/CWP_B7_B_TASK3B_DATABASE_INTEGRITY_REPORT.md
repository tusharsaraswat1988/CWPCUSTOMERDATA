# CWP — B7-B Task 3B: Database Integrity Report (Gate E & F)

**Timestamp (IST):** 2026-12-22 10:44:37 IST  
**Target:** `ep-weathered-frost-bi6gwflo` / `neondb` (`br-fancy-darkness-bifuledy`)  
**Status:** **PASS**

---

## 1. Schema & Object Verification

| Check | Observed Result |
|---|---|
| Final Identity | `db = neondb`, `usr = neondb_owner`, `neon.branch_id = br-fancy-darkness-bifuledy` |
| `public` Schema | 145 tables |
| `meta` Schema | 1 table (`meta.schema_migrations`: 45 rows, `min_v='000'`, `max_v='075'`) |
| `neon_auth` Schema | 9 tables (preserved intact) |
| Seeded Fixtures | 33/33 tables populated with deterministic UUIDs, 0 duplicates |
| Payment Allocation Trigger | `fn_validate_payment_allocation()` passed on all 3 seeded allocations |
| Startup Safety (`server.js`) | `Migration Startup: DISABLED BY DEFAULT` (`[Bootstrap] Auto-migration skipped (DISABLED_BY_DEFAULT).`) |
| `/health` (`http://localhost:3005/health`) | HTTP `200`: `{"status":"ok","database":"neondb","provider":"neon_postgresql","databaseHealthy":true,"adminConfigured":true,"dataSource":"neon_postgresql"}` |
| `catchUpDCCGeneration()` | `succeeded` (`recordsProcessed: 4`, `generated=3` IST jobs for `2026-12-22`, `stageA=1/1fail` as expected for retired package fixture) |
