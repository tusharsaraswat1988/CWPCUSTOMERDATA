# CWP DCC Final Package & Entitlement Mapping (Dec 01–20, 2026)

**Date:** 2026-12-23  
**Confirmed Owner Rules:** `DCC-01` (preserve dates & statuses), `DCC-02` (exact package map; exclude 2 `package_id = NULL` bookings), `DCC-03` (canonical entitlement engine; no invented formulas; only `completed` consumes), `DCC-04` (all bookings remain `unpaid`).

---

## 1. Approved Package Mapping (`44` Packaged Bookings; `2` `NULL` Excluded)

| Legacy Source Package | Target CWP Package (`package_id` / `published_version_id`) | Total Bookings | Active Bookings | Cancelled Bookings | Status |
|---|---|---:|---:|---:|---|
| `Daily Car Cleaning + 2 Wash` | **DCC Gold** (`c1c80a7c-...` / `1cbd6d13-...` v4) | **31** | 30 | 1 (`end_date = 2026-12-15`) | **APPROVED (`DCC-02`)** |
| `Daily Car Cleaning + 1 Wash` | **DCC Silver** (`17a4cb07-...` / `e2780f79-...` v2) | **7** | 7 | 0 | **APPROVED (`DCC-02`)** |
| `Daily Car Cleaning Only` | **DCC Only** (`4f498793-...` / `7f7b9282-...` v2) | **6** | 6 | 0 | **APPROVED (`DCC-02`)** |
| *(No Package — `package_id = NULL`)* | *(Excluded per `DCC-02`)* | **2** | 1 | 1 | **EXCLUDED (`DCC-02`)** |
| **Total** | — | **46** | **44** | **2** | — |

---

## 2. Canonical Entitlement Engine & Unpaid Financial Compatibility (`DCC-03`, `DCC-04`)

1. **Unpaid Status Compatibility:** In Target, `contracts`, `entitlement_accounts`, `entitlement_ledger`, and `dcc_daily_jobs` operate independently of `payments` and `billing_documents`. Leaving `paid_amount = 0` / `payment_status = 'unpaid'` on `purchase_snapshots` (or omitting `payments` rows entirely) does **not** hide or invalidate `dcc_daily_jobs` or `entitlement_accounts`. Admin can record verified payments later via the financial workflow.
2. **Canonical Entitlement Accounting (`dccEntitlementService.js`):**
   - Each eligible vehicle receives 1 `purchase_snapshots` row (`status = 'confirmed'` or `'unpaid'`), 1 `contracts` row (`contract_type = 'dcc'`, `start_date` from Source booking, `end_date` computed by `cycleCalendarService`), and `entitlement_accounts` rows (`Only Daily Clean` + `Foam Wash` where applicable).
   - **Consumption Rule (`DCC-03`):**
     - `completed` jobs -> `1` `consume` entry in `entitlement_ledger` (`idempotency_key = 'mig-dcc-consume:<job_id>'`).
     - `auto_generated`, `missed`, `car_not_available` -> **0** consumption.
   - **Impact of Excluded Scope (`DCC-02` + `STF04`):**
     - Excluding the `2` `package_id = NULL` bookings removes their associated jobs from canonical entitlement consumption.
     - Excluding `STF04`'s `450` jobs pending `D-STF-01` means **only `STF01` (`412` jobs) + `STF03` (`28` jobs) = `440` jobs** (minus any belonging to the 2 `package_id = NULL` bookings) are currently eligible until `D-STF-01` is resolved!
