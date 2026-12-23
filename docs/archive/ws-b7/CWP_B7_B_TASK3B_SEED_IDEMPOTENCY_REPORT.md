# CWP — B7-B Task 3B: Seed Idempotency Report

**Timestamp (IST):** 2026-12-22 10:44:37 IST  
**Script:** `node scripts/seed_dev_db.js` (executed twice consecutively)  
**Target:** `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` / `neondb`  
**Status:** **PASS (100% Idempotent Across All 33 Tables)**

---

## 1. Row Counts After Run 1 vs Run 2

| Table | Run 1 | Run 2 | Delta |
|---|---:|---:|---:|
| `business_units` | 2 | 2 | 0 |
| `cities` | 2 | 2 | 0 |
| `zones` | 3 | 3 | 0 |
| `admin_users` | 4 | 4 | 0 |
| `staff_designations` | 4 | 4 | 0 |
| `designations` | 2 | 2 | 0 |
| `leave_types` | 3 | 3 | 0 |
| `staff` | 4 | 4 | 0 |
| `customers` | 6 | 6 | 0 |
| `service_locations` | 6 | 6 | 0 |
| `vehicles` | 8 | 8 | 0 |
| `solar_installations` | 2 | 2 | 0 |
| `service_categories` | 3 | 3 | 0 |
| `service_frequencies` | 3 | 3 | 0 |
| `services` | 3 | 3 | 0 |
| `packages` | 3 | 3 | 0 |
| `package_versions` | 4 | 4 | 0 |
| `addons` | 2 | 2 | 0 |
| `addon_versions` | 2 | 2 | 0 |
| `gst_tax_policies` | 2 | 2 | 0 |
| `receiving_accounts` | 2 | 2 | 0 |
| `purchase_snapshots` | 7 | 7 | 0 |
| `contracts` | 8 | 8 | 0 |
| `entitlement_accounts` | 7 | 7 | 0 |
| `invoices` | 3 | 3 | 0 |
| `contract_renewal_runs` | 2 | 2 | 0 |
| `payments` | 3 | 3 | 0 |
| `payment_allocations` | 3 | 3 | 0 |
| `operating_hours` | 2 | 2 | 0 |
| `operational_closures` | 1 | 1 | 0 |
| `routes` | 2 | 2 | 0 |
| `route_stops` | 3 | 3 | 0 |
| `dcc_daily_jobs` | 4 | 4 | 0 |

---

## 2. Application-Generated Mutations (Post-Server Boot, Gate F)

After `node server.js` booted against DB-DEV (`10:44:53 IST`), `catchUpDCCGeneration()` intentionally generated:
- `dcc_daily_jobs`: `+3` `auto_generated` jobs for `2026-12-22` (total `7`)
- `contracts`: `+1` renewal child contract (total `9`)
- `contract_renewal_runs`: `+1` Stage-A run (total `3`)
- `invoices`: `+1` renewal invoice (total `4`)
- `job_execution_logs`: `2` scheduler execution records (`dcc_startup_catchup`, `auto_verify_expired_jobs`)
- `admin_users`: `+1` (`admin` auto-bootstrapped on login via `ADMIN_PASSWORD`, total `5`)
