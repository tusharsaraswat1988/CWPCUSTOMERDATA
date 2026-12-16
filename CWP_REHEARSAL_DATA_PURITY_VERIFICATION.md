# CWP Rehearsal Data Purity Verification (Phase E)

**Document ID:** `CWP_REHEARSAL_DATA_PURITY_VERIFICATION`  
**Verified At (UTC):** `2026-12-16T12:23:00Z`  
**Target:** `ep-delicate-lab-bilnie07.c-5.ap-southeast-1.aws.neon.tech` / `cwp_rehearsal_staging`  
**Status:** **`PASS`** (Zero UAT records present; 100% of original production & approved replay data preserved)

---

## 1. UAT Exclusion Matrix (Reference Dev UAT vs Rehearsal Target)

| Category | Reference Dev UAT Count | Rehearsal Target Count | Expected Clean Count | Status |
|---|---:|---:|---:|---|
| Customers (`public.customers`) | 20 test | **58** | 58 (original prod) | **PASS** |
| Vehicles (`public.vehicles`) | 19 test | **59** | 59 (original prod) | **PASS** |
| Staff (`public.staff`, WF04) | 12 test | **4** | 4 (original prod) | **PASS** |
| Payments (`public.payments`) | 6 test (₹3,300) | **1** (₹1,600) | 1 (Case B only) | **PASS** |
| Invoices (`public.invoices`) | 8 test (₹4,300) | **0** | 0 | **PASS** |
| Ledger Entries (`public.financial_ledger_entries`) | 6 test (₹3,300) | **2** | 2 (Case A + Case B) | **PASS** |
| Receiving Accounts (`public.receiving_accounts`) | 7 test | **3** | 3 (original prod) | **PASS** |
| Contracts (`public.contracts`) | 24 | **0** | 0 | **PASS** |
| Contract Events (`public.contract_events`) | 24 | **0** | 0 | **PASS** |
| Contract Amendments (`public.contract_amendments`) | 12 | **0** | 0 | **PASS** |
| Solar Inspections (`public.solar_inspection_records`) | 12 | **0** | 0 | **PASS** |
| Payroll Runs (`public.payroll_runs`) | 2 | **0** | 0 | **PASS** |
| Compensation Configs (`public.staff_compensation_configs`) | 2 | **0** | 0 | **PASS** |
| Slot Reservations (`public.slot_reservations`) | 2 | **0** | 0 | **PASS** |
| Service Versions (`public.service_versions`) | UAT-only versions | **2** | 2 (original prod) | **PASS** |
| Audit Logs (`public.audit_logs`) | UAT audit events | **135** | 132 orig + 3 replay | **PASS** |

---

## 2. Marker & Provenance Checks

- `customers` matching `%UAT%` or test phone prefixes (`99999%`, `90000%`): **`0`**
- `staff` matching `WF04%` or `%UAT%`: **`0`**
- `audit_logs` matching `%UAT%`: **`0`**
- All `132` original production `audit_logs` rows preserved untouched.
