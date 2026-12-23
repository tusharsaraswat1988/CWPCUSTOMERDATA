# CWP Staff Historical Attribution Final Report

**Date:** 2026-12-23  
**Reconciliation Status:** **`COMPLETED_AND_RECONCILED`**

---

## 1. Target Staff Directory State

| Staff Code | Name | Target UUID | Source UUID | Status | Auth Rows | Payroll Rows |
|---|---|---|---|---|---:|---:|
| **STF01** | `Gaurav Kumar Gupta` | `66eb4955-510e-4997-8248-ea303877f543` | `d8a68612-f23c-4395-9b5a-ae9c421b1295` | `Active` (`is_active=true`) | 1 | 0 |
| **STF02** | `Danish Arshi` | `79fc0032-4a55-4823-a7e7-35c93894154e` | `e1763c45-5e02-49a2-bd26-01c4c77b90d7` *(STF04)* | `Active` (`is_active=true`) | 1 | 0 |
| **STF03** | `Rahul` | `e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2` | `e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2` | `Inactive` (`is_active=false`, `employment_status='inactive'`) | **0** | **0** |

---

## 2. Historical DCC Job Attribution (`856` Eligible Jobs)

| Assigned Staff | Actual Staff | Status | Job Count |
|---|---|---|---:|
| `STF01` | `STF01` | `completed` | **326** |
| `STF01` | `STF01` | `car_not_available` | **19** |
| `STF01` | `NULL` | `auto_generated` | **37** |
| `STF01` | `NULL` | `missed` | **24** |
| `STF02` *(from STF04)* | `STF02` *(from STF04)* | `completed` | **354** |
| `STF02` *(from STF04)* | `STF02` *(from STF04)* | `car_not_available` | **18** |
| `STF02` *(from STF04)* | `NULL` | `auto_generated` | **24** |
| `STF02` *(from STF04)* | `NULL` | `missed` | **30** |
| `STF03` (`Rahul`) | `NULL` | `auto_generated` | **24** |
| **Total** | — | — | **856** |

- `STF01`: **406** jobs (`412` Source - `6` excluded on `8e682461-...`).
- `STF02` (from `STF04`): **426** jobs (`450` Source - `24` excluded on `0f1fa1c3-...` & `65b7a2c8-...` / `28` total across `0f1fa1c3` + `65b7a2c8`: `24` `STF04` + `4` `STF03` = `28`).
- `STF03`: **24** jobs (`28` Source - `4` excluded on `0f1fa1c3-...` / `65b7a2c8-...`).
- **Zero** `actual_staff_id` values fabricated (`actual_staff_id = NULL` preserved on all `auto_generated` and `missed` jobs).
