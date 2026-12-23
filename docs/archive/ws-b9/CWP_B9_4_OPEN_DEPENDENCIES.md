# CWP Phase B9 — WS-B9.4: Open Dependencies & Unresolved Items

**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Owner Business Decisions (`OWNER INPUT REQUIRED`)
- **`D-12` (GST Matrix & BU GSTINs):** CA-verified GST %, HSN/SAC, inclusive/exclusive mode, seller GSTINs (`409 TAX_POLICY_INCOMPLETE`).
- **`D-13` (Refund Thresholds):** Confirm Superadmin-only at launch (`maxThreshold: 0`) OR define pro-rata formula & role caps.
- **`D-01`, `D-02`, `D-19`, `D-20` (Solar Pricing & Rate Card):** Slab mode, min floor unit, Varanasi/Noida brackets & ₹ floors (`400 SOLAR_TIERS_MISSING`).
- **`D-10` (Fuel Claims):** Confirm deferral at launch OR provide km evidence & ₹/km rate (`409 FUEL_POLICY_NOT_CONFIGURED`).
- **`D-03`–`D-07`, `D-15`, `D-16`:** Operational policy ratifications & React stack ADR.
- **Cutover Hygiene:** `backfill_49_bookings_vns_hq.sql`, Case A/B replication (`0f1fa1c3`, `1b38c473`), `OPS-P1C-PIN`, `OBS-Q1-LEG`, `B7-C Step 5 DDL` (`CWP_B8_5_CLEANUP_EXECUTION_PLAN.sql`).
- **Deferred (`DEFERRED`):** `D-11` Coupons, `D-14` Automated Comms, `CUST-P10` Customer Portal.

## 2. Technical & Release Observations
- **Release Immutability (`P2`):** `165` working-tree entries on `main` must be committed before cutting an immutable release tag.
- **Performance (`P3`):** `GET /api/v1/crm/customers` (`1,798.4 ms` p95) and `GET /api/v1/command-centre/overview` (`3,306.6 ms` p95 at 10c) over remote Singapore RTT; requires `ap-southeast-1` co-location + server-side pagination (`limit=50`) / `PG_POOL_MAX` tuning.
- **UI Deferral (`P3`):** Dedicated `/reports` export hub.
