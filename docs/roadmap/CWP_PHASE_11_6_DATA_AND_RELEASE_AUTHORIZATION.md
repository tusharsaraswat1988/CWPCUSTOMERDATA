# CWP Phase 11.6 Priority Decision Pack E — Data & Release Governance

**Document ID:** `CWP_PHASE_11_6_DATA_AND_RELEASE_AUTHORIZATION`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Database Status:** **FORMALLY ON HOLD** (`CWP_DATABASE_WORK_HOLD_AND_RESUMPTION_PLAN.md`)

---

## Blocked Database & Release Authorizations

1. **Neon Environment Identity & Staging Provisioning (`Track B2B-1 / B2B-2A`):** Owner confirms Neon account/email/project (`cwp_customer_db`) and provisions `staging/track-b2` + workspace `.env` (`CWP_STAGING_DATABASE_URL`, `NEON_API_KEY`, `CWP_VERIFIED_STAGING_BRANCH_ID`).
2. **Migrations `049`–`056` Execution (`Track B2A`):** Requires explicit owner DDL authorization after Track B2B-1A read-only preflight passes on staging.
3. **Track B1 Live PG Adapter Wiring:** Wiring `db/repositories/*PgRepo.js` into Phases 3–7 `/api/v1/*` routers remains **BLOCKED** until `052`–`056` execute on staging.
4. **49 Booking Business-Unit Backfill (`VNS-HQ`):** Already **Approved** (`CWP_PRODUCTION_RECONCILIATION_OWNER_DECISIONS.md`), **not executed**; awaiting authorized DDL window for `migrations/proposals/backfill_49_bookings_vns_hq.sql`.
5. **Outstanding `-₹300` Financial Reconciliation:** `0f1fa1c3` (`due: 1900 -> 0`) and `1b38c473` (`due: 0 -> 1600`) require explicit owner sign-off prior to `chk_bookings_balance_eq` validation.
