# CWP Database Migration Risk Register

**Document ID:** `CWP_DATABASE_MIGRATION_RISK_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

| Risk ID | Risk Description | Severity | Mitigation |
|---|---|---|---|
| **R-B2-01** | Historical checksum drift on `001` & `033` blocks `migrate.js` | **High** | Explicitly authorize `MIGRATION_ALLOW_HISTORICAL_DRIFT=true` on `staging/track-b2` only. |
| **R-B2-02** | Dormant prod SEE tables (`052`) cause `CREATE TABLE IF NOT EXISTS` no-op with missing columns | **High** | Run `dormant052Inspector.js` first; author additive `052b` if any expected column is missing. |
| **R-B2-03** | `49/49` bookings have `business_unit_id IS NULL` | **Medium** | `053`–`055` do not enforce `NOT NULL`; backfill `VNS-HQ` with owner approval before strict BU scoping. |
| **R-B2-04** | `2/49` bookings have `-₹300.00` balance discrepancy | **Medium** | Preserve until owner-approved ledger adjustment; do not invent balancing entries. |
| **R-B2-05** | `19` legacy `subscriptions` overlap `bookings` (`19/19`) | **High** | Never migrate `subscriptions` into `bookings`; keep read-only until Phase 11 retirement. |
| **R-B2-06** | `6/8` `service_jobs` have `booking_id IS NULL` | **Low** | Keep `service_jobs.booking_id` nullable. |
| **R-B2-07** | Accidental connection to production `br-icy-resonance-aoscu22e` | **Critical** | Track B2B-1A preflight harness enforces `CWP_PREFLIGHT_MODE=staging_read_only`, forbids `DATABASE_URL` fallback, and rejects `br-icy-resonance-aoscu22e`. |
