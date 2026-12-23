# CWP DCC Route & Sequence Migration — Execution Report (Stage F)

**Execution Status:** **`ROUTE_MIGRATION_COMMITTED`**  
**Execution Timestamp (UTC):** `2026-12-23T14:39:35.165Z`  
**Source Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, strictly `BEGIN READ ONLY`)  
**Target Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Execution Script:** [execute_stage3_dcc_route_migration.js](file:///d:/cwp%20customer%20data%20app/scripts/execute_stage3_dcc_route_migration.js)

---

## 1. Migrated Routes & Stop Counts

| Route Code | Route Name | Target Route UUID | Target Staff | Stops Migrated | Sequence Range |
|---|---|---|---|---:|---|
| `ROUTE 1` | `Naria to Kamachha` | `35208eb4-095b-4b0f-b0ed-330e003fd030` | `STF01` (`Gaurav Kumar Gupta`, `66eb4955-...`) | **21** | `1..21` |
| `ROUTE 2` | `Manduwadih to Maldhiya` | `d12e0236-3ba7-485a-b17f-ade5c2f8e6d3` | `STF02` (`Danish Arshi`, `79fc0032-...`) | **23** | `1..23` |
| **Total** | — | — | — | **44** | — |

- `STF03` (`Rahul`) remains **inactive** (`is_active = false`) with **0** active routes.
- All `44` `route_stops` were enriched with `customer_id` and `location_id` from Target's verified `public.vehicles` (`customer_id`, `default_location_id`).
- Zero changes were made to `customers`, `vehicles`, `contracts`, `entitlement_accounts`, `dcc_daily_jobs`, or `payments`.
