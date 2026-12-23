# CWP WS-B10.6 — Prioritized Remediation & Pre-Release Roadmap

**Date (`Asia/Kolkata`):** 2026-12-23  
*(Assessment-only roadmap; no implementation started.)*

---

## P0 — Security, Data Integrity & Critical Pre-Release Gates

1. **Unblock & Execute `test_b5_b2_security_and_tx_remediation.js` Block 9**
   - *Problem:* `billContractPg` single-TX atomicity rollback test is blocked without `TEST_DATABASE_URL`.
   - *Business Impact:* Unverified live Postgres transaction rollback coverage on contract billing.
   - *Technical Scope:* Export authorized `TEST_DATABASE_URL` pointing to disposable DB-DEV (`ep-weathered-frost-bi6gwflo`) and run Block 9.
   - *Dependencies:* Owner authorization for DB-writing test run.
   - *Acceptance Criteria:* `node tests/test_b5_b2_security_and_tx_remediation.js` exits `0` with Block 9 passing.
   - *Owner Approval Required:* Yes (test DB authorization).
2. **Resolve Launch-Blocking Owner Policies (`D-12` GST, `D-13` Refunds, `D-19/D-20` Solar Tiers, `D-10` Fuel)**
   - *Problem:* 4 financial/pricing workflows fail closed pending owner policy rates.
   - *Business Impact:* Taxable invoicing, delegated refunds, catalogue solar quoting, and live fuel claims cannot be used until configured.
   - *Technical Scope:* Seed approved rates/config into DB-DEV and verify via `test_b9_2_approved_and_fail_closed.js`.
   - *Dependencies:* Owner policy sign-off.
   - *Acceptance Criteria:* Approved workflows succeed; deferred ones remain fail-closed.
   - *Owner Approval Required:* Yes.

## P1 — Required Functionality, Operational Reliability & Governance

1. **Co-located `ap-southeast-1` Staging Latency Benchmark**
   - *Problem:* Local-to-Singapore RTT (`111–270 ms`) obscures true production API latency (`CWP_B9_5_COLOCATION_ASSESSMENT.md`).
   - *Business Impact:* Cannot validate `< 500 ms` / `< 1,000 ms` p95 SLA under burst load.
   - *Technical Scope:* Run `CWP_B9_5` & `CWP_B8_4` 50-staff benchmarks from an `ap-southeast-1` host and tune `PG_POOL_MAX`.
   - *Acceptance Criteria:* p95 `< 500 ms` on CRUD/roster and `< 1,000 ms` on Command Centre.
   - *Owner Approval Required:* Yes (staging/deployment window).
2. **Reconcile Category D Documentation (`AGENTS.md`, `docs/services-catalog-and-workflow.md`, `docs/templates/CWP_CUSTOMER_IMPORT_GUIDE.md`, `docs/design-system/*`) & `README.md`**
   - *Problem:* Category D docs still reference retired `public/admin-v2/`, `subscriptions`, 3-tab Hindi Staff UI, and Aura Vanilla CSS.
   - *Technical Scope:* Update `AGENTS.md` UI Ownership table to `admin-react/` & `staff-react/`, update `README.md:38,53`, update/archive the remaining 9 Category D docs.
   - *Acceptance Criteria:* Zero conflicting instructions across active root/docs files.
   - *Owner Approval Required:* Yes (owner sign-off on Category D disposition).
3. **Complete Automated Carry-Forward Ledger (`054`) & Post-Cutover Hygiene (`OPS-P1C-PIN`, `B8.5 Cleanup SQL`)**
   - *Problem:* `054` carry-forward is partial (`OperationsPage.jsx`), `4` rows retain `display_pin`, and `12` 0-row tables await `B8.5` cleanup.
   - *Acceptance Criteria:* Carry-forward verified end-to-end; `display_pin` and 0-row tables cleanly retired at cutover.
   - *Owner Approval Required:* Yes.

## P2 — Performance & Scalability

1. **Server-Side Pagination for `GET /api/v1/contracts`**
   - *Problem:* Returns full contract list in one payload (`~110 KB` at `92` rows).
   - *Technical Scope:* Add `page`/`limit` pagination matching `/api/v1/crm/customers`.
   - *Owner Approval Required:* No.
2. **Add `typecheck:admin` (`admin-react/jsconfig.json`)**
   - *Problem:* `admin-react/` lacks a static JSConfig typecheck script (unlike `staff-react/`).
   - *Owner Approval Required:* No.

## P3 — Product Refinement & Non-Critical Improvements

1. **Localize/Unify Pre-Login `401` Wording & Single-Device `409` Lock Language (`authSessionService.js`)**
   - *Problem:* Pre-login `/me/attendance` returns `"Valid Admin session required"` and `409` lock message is Hindi-only on an English login screen.
   - *Owner Approval Required:* No.
2. **Reconcile `OperationsPage.jsx` `Generate Daily Jobs ({startDate})` Button Label**
   - *Problem:* Shows filter `startDate` (`2026-12-01`) rather than Operational Date (`2026-12-23`).
   - *Owner Approval Required:* No.
