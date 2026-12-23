# CWP Phase B8 — WS-B8.3: Open Issues, B8.2 Carry-Forward & Owner Decisions

**Date (`Asia/Kolkata`):** 2026-12-22  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_B8_2_FINAL_ACCEPTANCE_REPORT.md`  
**Scope:** Consolidated register of unresolved owner decisions, new WS-B8.3 findings, and mandatory WS-B8.2 performance/UI carry-forwards.

---

## 1. Open Owner Decisions Requiring Input (`OWNER INPUT REQUIRED`)

### Production-Blocking (If Capability Enabled at Launch)
1. **`D-12` (GST Matrix & Seller GSTINs):** Provide CA-verified GST %, HSN/SAC codes, inclusive/exclusive mode, and seller GSTIN/state code per Business Unit. *Current state: fails closed (`409 TAX_POLICY_INCOMPLETE`).*
2. **`D-13` (Refunds & Cancellation Pro-Rata):** Confirm superadmin-only refunds at launch (`maxThreshold: 0`) OR provide pro-rata formula & per-role ₹ thresholds. *Current state: fails closed.*
3. **`D-01`, `D-02`, `D-19`, `D-20` (Solar Pricing Engine & Rate Card):** Confirm `single_slab` vs `progressive` (`D-01`), minimum billing unit `per_visit` vs `per_contract` (`D-02`), and provide Varanasi/Noida panel brackets & ₹ rates (`D-19`) + ₹ floors (`D-20`). *Blocks Solar AMC quoting; does not block Car Wash/DCC.*
4. **`D-10` (Fuel Allowance Policy):** Confirm km evidence rule and authoritative ₹/km rate per city/role (or disable/govern `ProfilePage.jsx` hardcoded `'5'` ₹/km default).

### Non-Blocking Policy Ratifications (Safe Defaults Implemented)
5. **`D-03`:** Confirm month-end clamping (`28/29/30`) vs fixed `28th` for DCC renewals.
6. **`D-04`:** Confirm `company_missed` carry-forward never auto-expires (manager-only settle).
7. **`D-05`:** Confirm `reschedule` as default action on declared operational closures.
8. **`D-06`:** Confirm `customer_unavailable` / `customer_skipped` forfeiture (unless manager override).
9. **`D-07`:** Confirm strict 6-month expiry on half-yearly solar plans.
10. **`D-11`:** Confirm no coupon stacking + per-role manual discount % caps.
11. **`D-14` & `CUST-P10`:** Confirm deferral of automated WhatsApp/SMS/Email (Phase 12/13) and `/portal` (post-cutover).
12. **`D-15`:** Confirm best-effort GPS + mandatory photo proof on Staff PWA completion (no hard GPS block in basements).
13. **`D-16`:** Formally ratify React 19 + Vite 6 + Tailwind v4 stack ADR.

### Production Data Hygiene (Pre-Cutover Window Only)
14. **`backfill_49_bookings_vns_hq.sql`**, **Case A (`0f1fa1c3`) & Case B (`1b38c473`)** replication, **`OBS-Q1-LEG`** (19 legacy subscriptions disposition), **`OPS-P1C-PIN`** (drop `staff_auth.display_pin`), and **`UX-P1D-COPY`** (homepage copy refresh).

---

## 2. Technical Defects & B8.2 Carry-Forward Items (Assigned to B8.4)

| ID | Severity | Observation / Defect | Root Cause & Evidence | Target Phase | Recommended Fix |
|---|---|---|---|---|---|
| **B83-SEC-01** | **P1** | Legacy `GET /api/customers` and `GET /api/leads` bypass D-17 BU/city scoping | `server.js:2173-2225` authenticates `actor: 'admin'` without calling `orgScopeService.assertPermission` or filtering by BU/city. | **B8.4** (Pre-Cutover) | Gate with `orgScopeService` BU/city filter or retire legacy endpoints in favor of `/api/v1/crm/*`. |
| **B82-UI-01** *(Carry-Forward)* | **P2** | `LoginGate.jsx` hardcodes `username: 'admin'` | `admin-react/src/shell/LoginGate.jsx:30` has no username input field, blocking browser login for named D-17 accounts (`business_unit_admin`, `city_manager`, `finance_admin`). | **B8.4** | Add `username` text input (defaulting to `'admin'` or empty) in `LoginGate.jsx`. |
| **B83-FIN-01** | **P2** | Fuel claim `ratePerKm` client-supplied default `'5'` | `staff-react/src/modules/ProfilePage.jsx:27` defaults `ratePerKm` to `'5'`, and `routes/v1/payrollRouter.js:153` accepts client `ratePerKm`. | **B8.4** | Derive `ratePerKm` server-side from BU/city fuel policy once `D-10` is confirmed. |
| **B83-TEST-01** | **P2** | `test_b8_2_isolation_and_offline.js` failed at line 209 during B8.3 re-run | `AssertionError: Offline badge and 1 queued item must persist across reload while offline` (`tests/test_b8_2_isolation_and_offline.js:209`). Sub-tests 1 & 2 passed; sub-test 3 timed/missed UI badge after 800ms reload wait. | **B8.4** | Investigate IndexedDB hydration timing / `waitForSelector` vs fixed 800ms wait in `TodayPage` / test script. |
| **B82-PERF-01** *(Carry-Forward)* | **P3** | `GET /api/v1/crm/customers` `p95 = 1,930.8 ms` | `adminService.getAllCustomers()` runs ~8 sequential hydration queries over remote DB RTT (`CWP_B8_2_DCC_SCALE_BENCHMARK_REPORT.md:44`). | **B8.4** | Add server-side pagination (`limit=50`) and SQL-level BU/city filtering before hydration. |
| **B82-PERF-02** *(Carry-Forward)* | **P3** | `GET /api/v1/ops/routes` `p95 = 795.5 ms` | `routesRepo.findAll()` executes N+1 `getStopsByRouteId()` loop (`CWP_B8_2_DCC_SCALE_BENCHMARK_REPORT.md:45`). | **B8.4** | Batch-load stops via `WHERE route_id = ANY($1::uuid[])`. |
| **B82-PERF-03** *(Carry-Forward)* | **P3** | `GET /api/v1/command-centre/overview` `p95 = 3,414.3 ms` | 12 widget queries execute sequentially across remote DB RTT (`CWP_B8_2_DCC_SCALE_BENCHMARK_REPORT.md:46`). | **B8.4** | Parallelize independent widget queries via `Promise.all` + short-TTL cache. |
| **B82-PERF-04** *(Carry-Forward)* | **P3** | Authenticated 50-concurrent Staff benchmark incomplete | B8.2 benchmark script failed to capture Staff session cookie (`100%` `401` at `17.3 ms` p50). | **B8.4** | Re-run 50-concurrent Staff burst with valid `cwp_staff_session` cookie. |
