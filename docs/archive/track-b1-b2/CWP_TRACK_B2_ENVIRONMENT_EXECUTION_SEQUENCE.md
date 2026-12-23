# CWP Track B2 — Environment Execution Sequence

**Document ID:** `CWP_TRACK_B2_ENVIRONMENT_EXECUTION_SEQUENCE`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

1. **Provision Isolated Staging Branch:** Owner creates `staging/track-b2` from `br-icy-resonance-aoscu22e` in Neon Console and sets `CWP_STAGING_DATABASE_URL` + `CWP_VERIFIED_STAGING_BRANCH_ID` (or `NEON_API_KEY`).
2. **Run Read-Only Preflight (Track B2B-1A Harness):** Execute `node scripts/track-b2/staging-preflight/index.js` to capture baseline identity, `001`/`033` drift, and `052` dormant table columns.
3. **Author `052b` If Needed:** Only if `dormant052Inspector` reports missing columns on `purchase_snapshots`/`entitlement_accounts`/`entitlement_ledger`.
4. **Execute Migrations `049`–`056` on `staging/track-b2`:** Sequential run with owner-authorized `MIGRATION_ALLOW_HISTORICAL_DRIFT=true` for `001`/`033`.
5. **Reconcile `49` Null-BU & `2` Drifted Bookings on Staging:** Apply owner-approved `VNS-HQ` backfill and `-₹300` adjustment.
6. **Live Track B1 Adapter Integration Tests:** Verify all 5 adapters (`catalogueEntitlementsPgRepo`..`workforcePayrollPgRepo`) against `staging/track-b2`.
7. **Router DI Cutover & Staging E2E:** Switch `/api/v1/*` routers from in-memory defaults to Track B1 PG adapters and run full verification.
