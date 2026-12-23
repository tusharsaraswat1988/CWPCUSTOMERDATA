# CWP DCC Legacy Historical Forensic Audit (2026-12-01 to 2026-12-20)

**Mode:** STRICTLY READ-ONLY FORENSIC AUDIT (`BEGIN READ ONLY`)  
**Source Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Date Range:** `2026-12-01` through `2026-12-20` inclusive  
**Security Note:** Zero credentials, connection strings, or raw customer PII are included.

---

## 1. Executive Summary

Between **2026-12-01** and **2026-12-20**, the Legacy Source Database contains **890** Daily Car Cleaning (DCC) job records in `public.dcc_daily_jobs`:
- **Distinct Customers:** `39` (100% match to the `60` migrated customers in Target)
- **Distinct Vehicles:** `46` (100% match to the `59` migrated vehicles in Target; `7` customers have `2` DCC vehicles/bookings each)
- **Distinct Bookings:** `46` (`1` booking per vehicle; `44` `active`, `2` `cancelled`)
- **Duplicate `(vehicle_id, job_date)` Groups:** `0`
- **All-Time `dcc_daily_jobs` in Source:** `1,048` rows (Dec 1–20 accounts for `890` of `1,048`)

---

## 2. Status Distribution (Dec 1–20, 2026)

| Status | Job Count | With Photo (`photo_url`) | With `completed_at` | Operational Meaning |
|---|---:|---:|---:|---|
| `completed` | **684** | 397 | 684 | Daily clean executed & completed |
| `auto_generated` | **113** | 0 | 0 | Scheduler-generated, never executed |
| `missed` | **56** | 0 | 0 | Explicitly marked missed |
| `car_not_available` | **37** | 37 | 37 | Staff visited; car not present (proof photo captured) |
| `customer_skipped` | **0** | 0 | 0 | — |
| `cancelled` | **0** | 0 | 0 | — |
| **Total** | **890** | **434** | **721** | — |

- **Notes:** `428` jobs have non-empty `notes`; `0` have `admin_notes`; `112` have `gps_lat`/`gps_lng`.

---

## 3. Customer, Vehicle, Location & Staff Cross-Reference

1. **Customers (`39`):** `0` unmatched against Target `public.customers`. `7` customers have `2` DCC vehicles & `2` bookings each (`CUST_DC_R04_8687333335`, `CUST_DC_R16_8808825588`, `CUST_DC_R21_8299029887`, `CUST_DC_R23_9838204066`, `CUST_DC_R26_8400099996`, `CUST_DC_R37_7607552265`, `CUST_DC_R48_9161230009`).
2. **Vehicles (`46`):** `0` unmatched against Target `public.vehicles`.
3. **Service Locations (`43` distinct in jobs):** `32` jobs reference `3` soft-deleted `location_id`s (`51777327-...`, `8acb2ebc-...`, `51679488-...`) that were excluded from Target; all `32` can be deterministically remapped to the customer's active primary `service_location` in Target.
4. **Staff Attribution (`assigned_staff_id` / `actual_staff_id`):**
   - `STF04`: **450** jobs (`372` completed with `actual_staff = STF04`, `78` `actual_staff = NONE`) — **NOT IN TARGET**
   - `STF01`: **412** jobs (`349` completed with `actual_staff = STF01`, `63` `actual_staff = NONE`) — **IN TARGET WITH DIFFERENT UUID** (`66eb4955-...` vs Source `d8a68612-...`)
   - `STF03`: **28** jobs (`28` `actual_staff = NONE`) — **NOT IN TARGET**
   - `STF02`: **0** jobs in Dec 1–20.

---

## 4. Legacy DCC Bookings Inventory (`46` Bookings)

| Legacy Package | Booking Status | Start Date | End Date | Payment Status | Count |
|---|---|---|---|---|---:|
| `Daily Car Cleaning + 2 Wash` | `active` | `2026-12-01` | `NULL` | `unpaid` | **29** |
| `Daily Car Cleaning + 1 Wash` | `active` | `2026-12-01` | `NULL` | `unpaid` | **7** |
| `Daily Car Cleaning Only` | `active` | `2026-12-01` | `NULL` | `unpaid` | **6** |
| `Daily Car Cleaning + 2 Wash` | `active` | `2026-12-05` | `NULL` | `unpaid` | **1** |
| `(NO PACKAGE - Daily Car Cleaning)` | `active` | `2026-12-15` | `NULL` | `unpaid` | **1** |
| `Daily Car Cleaning + 2 Wash` | `cancelled` | `2026-11-30` | `2026-12-15` | `unpaid` | **1** |
| `(NO PACKAGE - Daily Car Cleaning)` | `cancelled` | `2026-11-29` | `2026-12-15` | `unpaid` | **1** |
| **Total** | — | — | — | — | **46** |

- **Car Foam Wash Consumption Check (`service_jobs` Dec 1–20):** `6` `verified`, `1` `cancelled`, `1` `scheduled` in Source (`remaining_count = 1` on `2` bookings).
