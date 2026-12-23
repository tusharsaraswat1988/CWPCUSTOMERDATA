# CWP WS-B10.4.1 — Solar Contract KPI Remediation

**Date (`Asia/Kolkata`):** 2026-12-23  
**Component:** `admin-react/src/modules/ContractsPage.jsx`

---

## 1. Root Cause Trace

- `/admin/contracts` previously computed `contractKpis` (`Active Contracts`, `Active Solar Plans`, `Expiring Within 7 Days`) exclusively from `bookingsQuery` (`GET /api/v1/bookings`), which has `0` active rows on DB-DEV (`bookings: 0 active: 0`).
- Meanwhile, canonical DCC and Solar AMC contracts live in `public.contracts` via `GET /api/v1/contracts` (`92` rows on DB-DEV, including `9` `solar_amc:active` and `1` `dcc:active`), and `v1ContractsQuery` was gated behind `enabled: activeTab === 'lifecycle'`.
- Because `v1ContractsQuery` did not run on initial load and `contractKpis` ignored `v1_contracts`, top-level KPIs showed `0` while the `Solar Contracts & Visits` tab (`GET /api/v1/contracts?contractType=solar_amc`) displayed active Solar AMC contracts.

## 2. Remediation Implemented

1. Removed `enabled: activeTab === 'lifecycle'` from `v1ContractsQuery` in `ContractsPage.jsx` so canonical `public.contracts` rows load on initial page mount.
2. Updated `contractKpis` to aggregate canonical `v1_contracts` (org-scoped via `matchesOrgScopeParams`) alongside any `bookings` rows:
   - `Active Contracts`: `10` (`9` `solar_amc:active` + `1` `dcc:active` + `0` `bookings`)
   - `Active Solar Plans`: `9` (`solar_amc:active`)
   - `Available Visit Credits`: `0` (non-recurring visit-credit packs)
   - `Expiring Within 7 Days`: `0`
3. Updated `Active Contracts` KPI hint to `"Active DCC, Solar & package plans"`.

## 3. Verification

- Verified in Chromium on `/admin/contracts` (`1440×900`): `Active Contracts` = **`10`**, `Active Solar Plans` = **`9`**, `0` HTTP `>=400` errors.
