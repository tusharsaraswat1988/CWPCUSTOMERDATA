# CWP Local vs. Railway Production Database Comparison

**Document ID:** `CWP_LOCAL_VS_PRODUCTION_DATABASE_COMPARISON`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

| Dimension | Local Repo Workspace (`cwp customer data app`) | Railway Production Neon (`AUTH-PROD-SCHEMA-READ`) |
|---|---|---|
| **Neon Project** | Not configured in workspace (`.env` & `local.env` absent; parent `E:\CWP DATA APP\.env` unverified) | `CWP DATA PRODUCTION` (`tiny-band-64812059`) — **Verified** |
| **Branch** | N/A (local tests use mocks/in-memory fixtures) | `production` (`br-icy-resonance-aoscu22e`) — **Verified** |
| **Database** | N/A | `neondb` — **Verified** |
| **PostgreSQL Version** | N/A | `PostgreSQL 18.7` (aarch64) — **Verified** |
| **Schema Version** | Target `001`, `033`–`056` in Git (`049`–`056` unexecuted) | `84` base tables, `1` view (`v_payments_effective`), `meta.schema_migrations` `001`–`048` — **Verified** |
| **Migration History** | `17` base files (`001`, `033`–`048`) + `8` pending (`049`–`056`); `002`–`032` absent | `48` applied rows (`001`–`048`); checksum drift on `001` & `033` — **Verified** |
| **Data Purpose** | Local unit, contract, and mocked Playwright E2E testing | Live customer, booking, DCC route, and payment operations — **Verified** |
| **Application Consumers** | `npm test` (19 steps), Stage 10.3, Track B1 & B2B-1A tests (mocked/local) | Railway `cwpdata.up.railway.app` (`server.js` + `migrate.js`) |
| **Data Volume** | Mocked/fixture only (`local_data.json` untouched) | `58` customers, `49` bookings, `19` subscriptions, `8` service_jobs, `4` staff_auth, `0` payments — **Verified** |
| **Known Differences** | `049`–`056` exist in Git; `002`–`032` missing; no `local.env` | `40` extra/dormant tables from `002`–`032` (incl. `subscriptions`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`); `49` null-BU bookings; `2` drifted bookings (`-₹300`) |
