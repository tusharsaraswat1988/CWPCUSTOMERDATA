# CWP UAT Data Classification Register

**Document ID:** `CWP_UAT_DATA_CLASSIFICATION_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:50 +05:30`  
**Source Database:** New Neon Dev DB (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`)  
**Clone Cutoff Timestamp (UTC):** `2026-12-16T10:44:09.567707Z`  
**Execution Status:** **READ-ONLY INSPECTION COMPLETE (ZERO RECORDS DELETED)**  

---

## 1. Classification Summary

| Classification | Scope / Summary | Financial Exposure | Action |
|---|---|---|---|
| **`LEGITIMATE_HISTORICAL`** | All pre-cutoff rows (`<= 2026-12-16T10:44:09.567707Z`): `58` customers, `59` vehicles, `4` staff, `47` untouched bookings, `132` audit logs (`#1`–`#133`), `2` `service_versions` | `₹66,200.00` booking dues (after Case A/B) | **PRESERVE** |
| **`OWNER_APPROVED_CORRECTION`** | Case A (`0f1fa1c3` waiver `₹1,900.00`), Case B (`1b38c473` cash `₹1,600.00` / `VNS/RCPT/26-27/0001`), `1` `payment_allocations`, `2` `payment_verification_events`, `2` `financial_ledger_entries`, `2` `audit_logs` (`#168`, `#169`) | `₹1,600.00` confirmed cash + `₹1,900.00` waiver | **PRESERVE & REPLICATE TO PROD** |
| **`SYSTEM_CONFIGURATION`** | `3` seeded `receiving_accounts` (`Business UPI`, `Cash Drawer (Office)`, `Company Bank Current A/c`), `9` `meta.schema_migrations` (`049`–`057`) | `₹0.00` | **PRESERVE** |
| **`UAT_TEST_DATA`** | Post-cutoff records from `WF01`–`WF08` (`verify_workflows_live.mjs`), `Browser UI Test Customer`, and `UAT-20261216-9619` | `₹3,300.00` UAT payments (`6` rows), `₹4,300.00` UAT invoices (`8` rows, `₹1,000.00` outstanding) | **DO NOT COPY TO PROD** |
| **`UNKNOWN_REQUIRES_OWNER_REVIEW`** | `0` rows | `₹0.00` | None |

---

## 2. Record-Level Classification Matrix (Post-Cutoff & Financial Records)

| Record ID / Range | Table | Classification | Reason | Dependencies | Proposed Action |
|---|---|---|---|---|---|
| `0f1fa1c3-5ce5-42bc-be42-ca6397527580` (Case A) | `bookings` | `OWNER_APPROVED_CORRECTION` | Owner-approved `₹1,900.00` waiver (`Dilesh Motwani`, cancelled) | `financial_ledger_entries` `ccea3305`, `audit_logs` `#168` | **PRESERVE** |
| `1b38c473-e517-4db9-a7a0-460a1f315234` (Case B) | `bookings` | `OWNER_APPROVED_CORRECTION` | Owner-approved `₹1,600.00` cash settlement (`Rohit Rupani`) | `payments` `c92e4653`, `payment_allocations` `98335b3e`, `audit_logs` `#169` | **PRESERVE** |
| `c92e4653-5952-454f-a90b-4a2c4456128e` (`VNS/RCPT/26-27/0001`) | `payments` | `OWNER_APPROVED_CORRECTION` | Case B cash payment (`₹1,600.00`, `Cash Drawer (Office)`) | `payment_allocations` `98335b3e`, `payment_verification_events` (2), `financial_ledger_entries` `1f48e678` | **PRESERVE** |
| `98335b3e-3e8e-4585-b657-1ab497774a32` | `payment_allocations` | `OWNER_APPROVED_CORRECTION` | Allocates `₹1,600.00` to booking `1b38c473` | `payments` `c92e4653`, `bookings` `1b38c473` | **PRESERVE** |
| `ccea3305-09c1-4d0c-bc70-e04c01db99f2`, `1f48e678-c80d-4258-9663-3f17b42ad884` | `financial_ledger_entries` | `OWNER_APPROVED_CORRECTION` | Case A `write_off` (`₹1,900.00`) & Case B `manual_payment` (`₹1,600.00`) | `bookings` `0f1fa1c3`, `payments` `c92e4653` | **PRESERVE** |
| `#168`, `#169` | `audit_logs` | `OWNER_APPROVED_CORRECTION` | `WAIVER_ADJUSTMENT` & `CASH_RECONCILED` | `bookings` `0f1fa1c3`, `1b38c473` | **PRESERVE** |
| `ad6ece1b`, `a014d853`, `b38ed64b` | `receiving_accounts` | `SYSTEM_CONFIGURATION` | Seeded `Business UPI`, `Cash Drawer (Office)`, `Company Bank Current A/c` | Referenced by `payments` | **PRESERVE** |
| `cef5a0c9`, `f6ee93ba`, `57916eec`, `c06cde60`, `e04b9c66` (`5 × ₹500.00`) | `payments` | `UAT_TEST_DATA` | `WF07` automated workflow verification (`RCPT-17974196*`) | `customers` (`WF01`), `receiving_accounts` (`WF07`), `financial_ledger_entries` (5) | **EXCLUDE FROM PROD** |
| `eb2d8f7f-15b0-4511-b84e-443a75f77660` (`₹800.00`) | `payments` | `UAT_TEST_DATA` | `UAT-20261216-9619` (`RCPT-1797421297666`) | `customer` `b5865baf`, `Cash Drawer (Office)`, `financial_ledger_entries` `ca8b913d` | **EXCLUDE FROM PROD** |
| `c269aa4d`..`11c0cdc0` (`8` rows, `₹4,300.00`) | `invoices` | `UAT_TEST_DATA` | `WF07` (`7 × ₹500.00`) & `UAT-20261216-9619` (`1 × ₹800.00`) | `customers` (`WF01`/`UAT`) | **EXCLUDE FROM PROD** |
| `6d7ae968`, `dd14bcc1`, `b8d68748`, `02c72b7a`, `7c425f6e`, `ca8b913d` (`6` rows, `₹3,300.00`) | `financial_ledger_entries` | `UAT_TEST_DATA` | `pay-verify-*` entries for the 6 UAT payments | `payments` above | **EXCLUDE FROM PROD** |
| `7be60d91`..`20c27f81` (`7` rows) | `receiving_accounts` | `UAT_TEST_DATA` | `WF07 Test Account *` | `payments` (`5` linked, `2` unlinked) | **EXCLUDE FROM PROD** |
| `c0c0e7e5`..`b5865baf` (`20` rows) | `customers` | `UAT_TEST_DATA` | `18` `WF01 Test Customer`, `1` `Browser UI Test Customer`, `1` `UAT-20261216-9619 Customer` | `vehicles`, `invoices`, `payments`, `contracts` | **EXCLUDE FROM PROD** |
| `19` post-cutoff rows | `vehicles` | `UAT_TEST_DATA` | Linked to `WF01` / `Browser UI` / `UAT-20261216-9619` customers | `customers` above | **EXCLUDE FROM PROD** |
| `bd7eecb9`..`4f4a2b85` (`12` rows) | `staff` | `UAT_TEST_DATA` | `WF04 Test Staff TWF*` | `staff_auth` (`12` rows) | **EXCLUDE FROM PROD** |
| `24` / `24` / `12` post-cutoff rows | `contracts` / `contract_events` / `contract_amendments` | `UAT_TEST_DATA` | `WF05` & `WF06` test contracts | `customers` (`WF01`), `solar_inspection_records` (`12`) | **EXCLUDE FROM PROD** |
| `12` rows | `solar_inspection_records` | `UAT_TEST_DATA` | `WF06` test solar inspections | `contracts` (`WF06`) | **EXCLUDE FROM PROD** |
| `c1dca1b0`, `19991d06` (`2` rows) | `payroll_runs` | `UAT_TEST_DATA` | `WF08` test payroll runs (`finalized`) | `staff_compensation_configs` (`2` rows) | **EXCLUDE FROM PROD** |
| `17` post-cutoff rows | `service_versions` | `UAT_TEST_DATA` | `WF02` test catalogue versions | `service_catalog` | **EXCLUDE FROM PROD** |
| `2` post-cutoff rows | `slot_reservations` | `UAT_TEST_DATA` | `WF03` test slot reservations | `bookings` / calendar | **EXCLUDE FROM PROD** |
| `#134`–`#167` (`33` rows, excl. `#168`, `#169`) | `audit_logs` | `UAT_TEST_DATA` | Audit trail of `WF01`–`WF08` & `UAT-20261216-9619` | Append-only trigger protected | **EXCLUDE FROM PROD** |
