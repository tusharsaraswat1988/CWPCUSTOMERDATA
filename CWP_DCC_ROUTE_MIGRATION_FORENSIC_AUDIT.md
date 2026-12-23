# CWP DCC Route & Sequence Migration — Forensic Audit & Dry-Run (Stages A–E)

**Mode:** READ-ONLY FORENSIC AUDIT & DRY-RUN  
**Source Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Target Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Date:** 2026-12-23

---

## 1. Legacy vs. Target Route Architecture (Stage A)

- **Legacy Source (`ep-round-glitter`):**
  - `public.routes` (**2** rows): `ROUTE 1` (`Naria to Kamachha`) and `ROUTE 2` (`Manduwadih to Maldhiya`).
  - `public.route_stops` (**44** rows): `21` active stops on `ROUTE 1` (`seq 1..21`), `23` active stops on `ROUTE 2` (`seq 1..23`). Note: `customer_id` and `location_id` were `NULL` on all `44` Source `route_stops` rows (only `vehicle_id` was populated).
  - `public.staff_assignments` (`19` rows) and `public.staff_route_sequences` (`6` rows) are legacy pre-route tables superseded by `routes` + `route_stops`.
- **Target Production (`ep-still-block`):**
  - Uses the canonical `public.routes` (**0** rows pre-migration) and `public.route_stops` (**0** rows pre-migration). `staff_assignments` and `staff_route_sequences` do **not** exist in Target.
  - Both Admin Portal (`/admin/routes`, `routesRepo.js`) and Staff PWA (`staffPortalService.js`, `dccDailyJobsRepo.generateForDate`) read `public.routes` (`staff_id`) and `public.route_stops` (`route_id`, `vehicle_id`, `customer_id`, `location_id`, `sequence_order`, `is_active`).

---

## 2. Staff Mapping & Route Attribution (Stage C)

| Route | Legacy `route_id` | Legacy `assigned_staff_id` | Legacy `staff_id` | Approved Target Staff |
|---|---|---|---|---|
| **ROUTE 1** (`Naria to Kamachha`) | `35208eb4-095b-4b0f-b0ed-330e003fd030` | `STF01` (`d8a68612-...`) | `STF01` (`d8a68612-...`) | **`STF01` — Gaurav Kumar Gupta** (`66eb4955-510e-4997-8248-ea303877f543`) |
| **ROUTE 2** (`Manduwadih to Maldhiya`) | `d12e0236-3ba7-485a-b17f-ade5c2f8e6d3` | `STF03` (`e1e84bdc-...`, stale) | `STF04` (`e1763c45-...`, Danish Arshi) | **`STF02` — Danish Arshi** (`79fc0032-4a55-4823-a7e7-35c93894154e`) |

- `STF03` (`Rahul`) remains **inactive** (`is_active = false`) with **0** active route assignments.

---

## 3. Dry-Run & Crosswalk Summary (Stages B, D, E)

| Route | Legacy Staff | Target Staff | Legacy Stops | Target Stops | Target Active Contracts | Sequence Match |
|---|---|---|---:|---:|---:|---|
| `ROUTE 1` (`Naria to Kamachha`) | `STF01` | `STF01` | **21** | **21** | 20 *(stop #21 `CUST-014` has no contract)* | `1..21` **EXACT** |
| `ROUTE 2` (`Manduwadih to Maldhiya`) | `STF04` | `STF02` | **23** | **23** | 23 | `1..23` **EXACT** |
| **Total** | — | — | **44** | **44** | **43 / 43 (100%)** | **100% MATCH** |

- **Missing Customer Mappings:** `0` | **Missing Vehicle Mappings:** `0` | **Missing Staff Mappings:** `0`
- **Duplicate Active Stops:** `0` | **Duplicate Sequence Numbers:** `0` | **Unassigned Target DCC Contract Vehicles:** `0`
- **Rotation / Operating-Day Metadata:** None present on Source `routes` or `route_stops` (`0` Aaj/Kal or day restrictions); all `44` stops are `is_active = true` daily stops.
- **Stop Enrichment:** Populate `customer_id` and `location_id` on all `44` Target `route_stops` from Target's verified `public.vehicles` (`customer_id`, `default_location_id`) so Admin Portal and Staff PWA resolve customer & location cleanly.
