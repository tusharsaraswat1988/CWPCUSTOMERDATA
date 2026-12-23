# CWP DCC Staff Attribution Re-Audit (Including STF03 Preservation)

**Mode:** STRICTLY READ-ONLY FORENSIC RE-AUDIT (`BEGIN READ ONLY`)  
**Source:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Target:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Date:** 2026-12-23

---

## 1. Source vs. Target Staff Directory Comparison

| Staff Code | Source UUID (`ep-round-glitter`) | Source Name & Status | Target UUID (`ep-still-block`) | Target Name & Status | Dec 1–20 Jobs |
|---|---|---|---|---|---:|
| **STF01** | `d8a68612-f23c-4395-9b5a-ae9c421b1295` | `Gaurav Kr Gupta` (`is_active=true`, `status='Active'`) | `66eb4955-510e-4997-8248-ea303877f543` | `Gaurav Kumar Gupta` (`is_active=true`, `can_dcc=true`, created `2026-12-23T07:28:27Z`) | **412** |
| **STF02** | `1b8793e3-c4c3-4ba3-ba93-5444370e1733` | `Tushar Testing` (`is_active=true`, `status='Active'`) | `79fc0032-4a55-4823-a7e7-35c93894154e` | `Danish Arshi` (`is_active=true`, `can_dcc=true`, created `2026-12-23T13:48:43Z`) | **0** *(Source STF02)* |
| **STF03** | `e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2` | `Rahul` (`is_active=true`, `status='Inactive'`, `work_type='dcc_only'`, `designation_id='cleaner'`) | **ABSENT** | — | **28** |
| **STF04** | `e1763c45-5e02-49a2-bd26-01c4c77b90d7` | `Danish Arshi` (`is_active=true`, `status='Active'`) | **ABSENT** *(see Identity Warning below)* | — | **450** |

### Critical Identity Discovery (`STF02` vs `STF04`)
- In **Legacy Source**, `Danish Arshi` was **`STF04`** (`e1763c45-...`, **450** jobs), whereas `STF02` was `Tushar Testing` (`0` jobs).
- In **New Target**, `Danish Arshi` was newly created as **`STF02`** (`79fc0032-...`) on `2026-12-23T13:48:43Z`.
- Per Owner instruction: **Do NOT automatically map `STF04` to `STF02` (Danish Arshi).** `STF04` (`450` jobs) remains **EXCLUDED** from attribution pending explicit Owner confirmation (`D-STF-01`).

---

## 2. Historical Job Attribution Breakdown (Dec 1–20, 2026)

| Assigned Staff (Source) | Actual Staff (Source) | Job Count | Statuses | Eligible Under Approved Scope |
|---|---|---:|---|---|
| `STF01` (`d8a68612-...`) | `STF01` (`d8a68612-...`) | **349** | `completed` / `car_not_available` | **YES** (Remap UUID -> `66eb4955-...`) |
| `STF01` (`d8a68612-...`) | `NULL` | **63** | `auto_generated` / `missed` | **YES** (Remap `assigned_staff_id` -> `66eb4955-...`, `actual_staff_id = NULL`) |
| `STF03` (`e1e84bdc-...`) | `NULL` | **28** | `28` `auto_generated` (across 21 customers) | **YES** (Owner-approved historical `STF03` stub; `actual_staff_id = NULL`) |
| `STF04` (`e1763c45-...`) | `STF04` (`e1763c45-...`) | **372** | `completed` / `car_not_available` | **EXCLUDED** pending `D-STF-01` |
| `STF04` (`e1763c45-...`) | `NULL` | **78** | `auto_generated` / `missed` | **EXCLUDED** pending `D-STF-01` |
| **Total** | — | **890** | — | **440 eligible (`412` STF01 + `28` STF03) / 450 excluded (`STF04`)** |

---

## 3. STF03 ("Rahul") Historical Preservation Architecture

Target `public.staff` constraints allow preserving `STF03` cleanly **without** schema changes, **without** active employment, and **without** payroll/auth side effects:
- **Preserve Source UUID:** `id = 'e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2'` (0 collisions in Target).
- **Identity Fields:** `staff_code = 'STF03'`, `name = 'Rahul'`, `phone` (preserved from Source — `NOT NULL`), `work_type = 'dcc_only'`, `designation_id = 'cleaner'`, `business_unit_id = '7b3aec58-...'`, `city_id = '9c147d82-...'`.
- **Inactive / Non-Operational Flags (Verified against `staff` CHECK constraints):**
  - `is_active = false`
  - `status = 'Inactive'`
  - `employment_status = 'inactive'` (allowed by `staff_employment_status_check`)
  - `can_dcc = true` (historical capability only; `is_active = false` prevents scheduling/assignment)
- **Strict Isolation:** **0** `staff_auth` rows (no PIN/login), **0** `staff_compensation_configs` / `payroll_items`, **0** `staff_attendance_logs`, **0** fabricated `date_of_joining` / `salary`.
- **Staff Attribution Mapping for `STF03` (`28` jobs):** All 28 jobs preserve `assigned_staff_id = 'e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2'` and `actual_staff_id = NULL`.
