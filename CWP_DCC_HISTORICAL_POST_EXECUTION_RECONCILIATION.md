# CWP DCC Historical Post-Execution Reconciliation (Stage 6)

**Reconciliation Status:** **`COMPLETED_AND_RECONCILED`**  
**Verification Script:** `verify_stage2_dcc_reconciliation.js` (`BEGIN READ ONLY` on Source & Target)  
**Date:** 2026-12-23

---

## 1. Record-Level Job & Status Reconciliation (`856` Eligible Jobs)

| Check | Source Eligible | Target Migrated | Mismatches / Missing |
|---|---:|---:|---:|
| Total Eligible `dcc_daily_jobs` | **856** | **856** | **0** |
| `completed` | **680** | **680** | **0** |
| `auto_generated` | **85** | **85** | **0** |
| `missed` | **54** | **54** | **0** |
| `car_not_available` | **37** | **37** | **0** |
| Original `job_date` & `photo_url` SHA-12 | **856** | **856** | **0** |
| Orphan FKs (`customer_id`, `vehicle_id`, `location_id`) | — | **0** | **0** |

---

## 2. Entitlement & Financial Reconciliation

| Entitlement Kind | Accounts | Purchased | Consumed | Remaining | Ledger Integrity |
|---|---:|---:|---:|---:|---|
| `dcc_daily` (`Only Daily Clean`) | **43** | **1,333** | **680** | **653** | `0` non-completed consumed; `0` completed unconsumed |
| `wash_credit` (`Foam Wash`) | **37** | **67** | **2** | **65** | Reconciled against Source `total_count - remaining_count` (`1` on `CUST-008`, `1` on `CUST-007`) |

- **Payment State:** `payments = 0`, `billing_documents = 0` — all `43` contracts remain unpaid (`₹0` confirmed, `0` fabricated payments).
