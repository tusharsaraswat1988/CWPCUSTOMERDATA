# CWP Service Consumption History & Entitlement Ledger Detail — Remaining Gaps

**Date:** 2026-12-19  
**Phase:** Operations Architecture — Workstream 04

---

## 1. Known Limitations & Remaining Gaps

| Item | Classification | Details |
|---|---|---|
| Pre-Workstream 03 `service_jobs` lack `consumable_id` and `entitlement_visit_events` rows | **PARTIAL (Historical Data)** | All 108 existing `service_jobs` in DB-DEV predate Migration 063 (`consumable_id IS NULL`). The history engine safely links them via `(booking_id, service_id)` / `(booking_id, service_category)` and labels them `Legacy` without fabricating missing timestamps or events. |
| Dormant Phase 3 SEE tables (`entitlement_ledger`, `entitlement_accounts`, `purchase_snapshots`) | **NOT APPLICABLE (Deferred)** | Migration `052` is not applied in DB-DEV; `booking_consumables` + `entitlement_visit_events` are the active authoritative tables. |
| `service_locations` City/Zone columns | **PARTIAL** | `customers` and `service_locations` in DB-DEV do not yet store `city_id`/`zone_id` columns; scope enforcement operates on `bookings.business_unit_id` and `scope.customerId`. |
| `preflight_phase1d.js` endpoint blocklist | **BLOCKED (Legacy Test Harness)** | `test_phase1_pg_integration.js` and `test_phase2_pg_integration.js` exit with `BLOCKED` because `preflight_phase1d.js` has a hardcoded hostname check from before `dev-release-verify` (`br-noisy-morning-bifzqug4`) was provisioned on that Neon host. Left untouched to avoid modifying unrelated test infrastructure. |
