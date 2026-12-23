# CWP Production Data Migration Strategy

**Document ID:** `CWP_PRODUCTION_DATA_MIGRATION_STRATEGY`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## 1. Revalidated Production Baseline (`AUTH-PROD-SCHEMA-READ`)

All baseline facts below are directly sourced from `docs/architecture/CWP_PRODUCTION_SCHEMA_COMPARISON_REPORT.md` (`2026-12-16` read-only production inspection):
- `84` base tables + `1` view (`v_payments_effective`); `meta.schema_migrations` records `001`–`048`.
- `002`–`032` missing from Git; historical checksum/content drift on `001` and `033`.
- `49/49` `bookings` have `business_unit_id IS NULL`.
- `2/49` `bookings` have `total_amount <> paid_amount + due_amount` (`-₹300.00` discrepancy).
- `6/8` `service_jobs` have `booking_id IS NULL` (standalone/legacy jobs).
- `19` active `subscriptions` rows (`0` `subscription_vehicles` rows) with `19/19` customer overlap in `bookings`.
- Dormant SEE tables (`purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`) already exist in production with active immutability triggers.

---

## 2. Minimal-Change Migration Principles

1. **Zero Destructive DDL:** Keep `049`–`056` purely additive (`IF NOT EXISTS`). Preserve `subscriptions` & `subscription_vehicles` until Phase 11 retirement.
2. **Staged Execution on Clone First:** Rehearse everything on `staging/track-b2` (cloned from `br-icy-resonance-aoscu22e`) using `scripts/track-b2/staging-preflight/` before and after `049`–`056`.
3. **Owner-Approved Data Reconciliation Only:**
   - Do NOT auto-adjust the `2` drifted bookings (`-₹300.00`) without owner sign-off.
   - Backfill `49` null-BU bookings to owner-confirmed `VNS-HQ` before enforcing `NOT NULL` or strict BU-only queries.
   - Never force `service_jobs.booking_id NOT NULL` (preserve the `6` standalone jobs).
   - Never migrate `subscriptions` blindly into `bookings` (would double-count all `19` DCC customers).
4. **Dormant Table Parity Gate (`052`):** Inspect `purchase_snapshots`, `entitlement_accounts`, and `entitlement_ledger` columns on `staging/track-b2`; if any `052` column is missing from the pre-existing prod tables, issue an additive `052b` reconciliation script before Track B1 `catalogueEntitlementsPgRepo.js` cutover.
