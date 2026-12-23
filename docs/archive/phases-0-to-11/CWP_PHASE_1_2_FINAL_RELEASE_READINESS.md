# CWP Phase 1 & Phase 2 Final Release Readiness

**Date:** 2026-12-17  
**Environment Verified:** Isolated Neon DB-DEV (`dev-release-verify`, `br-noisy-morning-bifzqug4`, schema `060`, PostgreSQL `18.7`)  
**Production / Railway / Git:** Untouched (no deploy, no commit, no push, no production DB changes)

---

## Final Acceptance Verdict

**Phase 1 and Phase 2 have PASSED real PostgreSQL acceptance on the isolated DB-DEV branch.**

| Gate | Status | Evidence |
| --- | --- | --- |
| DB-DEV Environment & Guard Preflight | **PASS** | `lib/testDbGuard.js` permits DB-DEV (`ep-royal-moon-bipdfo5t*`) and blocks DB-A, DB-B, DB-C; SSL `rejectUnauthorized: true` active; PostgreSQL 18.7 verified. |
| Migration Reconciliation (001–060) | **PASS** | 29/29 repo migrations reconciled against 60 rows in `meta.schema_migrations` (14 exact, 13 LF-normalized including `059`, 2 historical `001`/`033`, 0 mismatches, 0 pending). `060` is an exact match. |
| Phase 1 Real PostgreSQL Acceptance | **PASS** | `tests/test_phase1_pg_integration.js` passed (exit 0) after fixing 1 test fixture column (`customers.is_active`) and 2 real PG defects in `db/repositories/catalogueEntitlementsPgRepo.js` (`toIsoDateOnly` + `entitlement_kind`). |
| Phase 2 Real PostgreSQL Acceptance | **PASS** | `tests/test_phase2_pg_integration.js` passed (exit 0): 059/060 idempotency, repo readiness, notification dedupe & per-recipient read state, booking slot reservation. |
| Locks, Constraints, Cross-BU Isolation & Clean State | **PASS** | Verified `55P03` row lock contention, `23514` check constraint enforcement, cross-BU notification isolation, and 0 leftover test rows. |
| Entitlement Unit Regression | **PASS** | `tests/test_phase3_catalogue_pricing_entitlements.js` passed (6/6). |
| Full `npm test` / Playwright Browser E2E | **NOT TESTED** | Not executed in this DB-DEV preflight scope. |

---

## Modified Files (Uncommitted in Working Tree)

- `db/repositories/catalogueEntitlementsPgRepo.js` — Fixed `Date` -> ISO date-only formatting for `TIMESTAMPTZ` parameters and added explicit `entitlement_kind` mapping in `issueEntitlements` and `issueBookingEntitlements`.
- `tests/test_phase1_pg_integration.js` — Fixed test fixture `INSERT INTO public.customers` (`is_active` instead of non-existent `status`).

## Recommended Next Step

1. Review the uncommitted fixes in `db/repositories/catalogueEntitlementsPgRepo.js` and `tests/test_phase1_pg_integration.js`.
2. Run the full unit/E2E suite if desired before committing and promoting to production.
