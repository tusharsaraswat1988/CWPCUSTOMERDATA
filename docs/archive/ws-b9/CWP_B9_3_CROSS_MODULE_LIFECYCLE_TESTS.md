# CWP Phase B9 — WS-B9.3: Cross-Module Lifecycle Tests

**Date (`Asia/Kolkata`):** 2026-12-22  
**Suite:** `tests/test_b9_3_integrated_rc.js` + `tests/test_b5_c_dcc_entitlements.js` + `tests/test_b5_d_dcc_renewal.js` + `tests/test_b6_acceptance_audit.js` + `tests/test_b8_2_isolation_and_offline.js`

---

## Scenario Execution Matrix

| # | Cross-Module Scenario | APIs / Services Exercised | Negative / Isolation Checks | Evidence | Verdict |
|---|---|---|---|---|---|
| **1** | **Customer -> Vehicle -> Catalogue -> Booking -> Slot -> Ops Route** | `/api/v1/crm/customers`, `/catalogue/packages`, `/bookings/slots`, `/ops/routes` | Cross-BU/city isolation on `/api/v1/crm/*` & legacy `/api/customers` | `test_b9_3_integrated_rc.js` (Scenario 1), `test_b8_4_remediation.js` | **PASS** |
| **2** | **DCC Lifecycle (Contract -> Entitlement -> Daily Job -> Completion -> Renewal)** | `dccContractService`, `dccEntitlementService`, `dccRenewalService`, `/api/v1/contracts` | Concurrent completion & renewal locking (`C1`–`C4`), dual-date IST window | `test_b5_c_dcc_entitlements.js` (`16/16`), `test_b5_d_dcc_renewal.js` (`15/15`), `test_b9_3_integrated_rc.js` (Scenario 2) | **PASS** |
| **3** | **Solar Lifecycle (Site -> Contract -> Advance Invoice -> Visit -> Completion)** | `solarContractLifecycleService`, `financeGstPgRepo`, `/api/v1/contracts/solar/visits` | `400 SOLAR_TIERS_MISSING` when `solar_pricing_tiers = 0`; atomic rollback on failed activation | `test_b6_acceptance_audit.js` (`3/3`), `test_b9_3_integrated_rc.js` (Scenario 3) | **PASS** |
| **4** | **Workforce Lifecycle (Staff -> Auth -> Roster -> Attendance -> History)** | `workforceRouter`, `staffPortalService`, `staffAttendanceService` | Single-device lock enforced; Staff receives `403` on `/api/v1/payroll/runs` (`D-18`) | `test_b9_3_integrated_rc.js` (Scenario 4), `test_d09_training_pay_policy.js` (`3/3`) | **PASS** |
| **5** | **Finance Lifecycle (Receivables -> Allocation -> Ledger -> Audit)** | `financeRouter`, `financeGstPgRepo`, `paymentAllocationIntegrity` | `403` for `business_unit_admin` on `finance.ar.view`; `403` on missing CSRF; `D-13` refund block | `test_b9_3_integrated_rc.js` (Scenario 5), `test_b5_c` (`C5`), `test_b9_2` | **PASS** |
| **6** | **Offline Lifecycle (Offline Completion -> IndexedDB -> Reload -> 503 Recovery -> Sync)** | `offlineStore.js`, `syncEngine.jsx`, `offlineSyncService.js` | Transient `503` keeps item `waiting_sync` (no duplicate, no premature completion) | `test_b8_2_isolation_and_offline.js` (`4/4`), `test_b9_3_integrated_rc.js` (Scenario 6) | **PASS** |
