# CWP Remaining Implementation Backlog

**Document ID:** `CWP_REMAINING_IMPLEMENTATION_BACKLOG`  
**Date (`Asia/Kolkata`):** `2026-12-16 15:40 +05:30`

---

## P0 — Database & Staging Cutover (Blocked on Neon Hold)
1. Provision Neon staging branch (`staging/track-b2`) and execute Track B2B-1A read-only preflight.
2. Execute Migrations `049`–`056` on staging, run `backfill_49_bookings_vns_hq.sql`, and resolve `-₹300` discrepancies (`0f1fa1c3`, `1b38c473`) + `19` legacy `subscriptions` (`OBS-Q1-LEG`).
3. Wire the 5 Track B1 PostgreSQL adapters (`catalogueEntitlementsPgRepo.js`, `bookingCalendarPgRepo.js`, `contractsPgRepo.js`, `financeGstPgRepo.js`, `workforcePayrollPgRepo.js`) into Phase 3–7 services, replacing `createInMemory*Store()`.
4. Seed `admin_role_assignments` (`D-17`) and `tax_policies` (`D-12`).

## P1 — Database-Independent Code & Policy Gaps
5. **Fuel Allowance Engine (`D-10`):** **COMPLETED OFFLINE (`WP-01`)** — km-based (`km * ratePerKm`) & fixed fuel allowance (`per_period` / `per_day`), fuel claim submit/approve/reject with idempotency & duplicate guards, and finalized-run locking implemented in `compensationService.js`, `payrollEngineService.js`, `payrollRouter.js` (`test_wp01_payroll_fuel_proration_incentives.js` 4/4 PASS). *Awaits owner `D-10` rate/evidence policy values and `056` DB persistence.*
6. **Payroll Proration & Incentive Tiers:** **COMPLETED OFFLINE (`WP-01`)** — Mid-period joining-date proration (`joiningDate`/`dateOfJoining`) and configurable `flat`/`per_unit` incentive tiers implemented in `payrollEngineService.js` (`test_wp01_payroll_fuel_proration_incentives.js` 4/4 PASS). *Awaits `056` DB persistence.*
7. **Staff `/api/v1/workforce/me/today` Auth Fix:** **COMPLETED (`WP-02`)** — Fixed `orgScopeService.buildActorScope` staff role normalization (`userType === 'staff'` -> `'cleaner'`) and enforced server-authoritative `staffId` in `workforceRouter.js` (`test_wp02_staff_me_today_auth.js` 7/7 PASS; live browser verified `200 OK`).
8. **Public Copy & Legacy Cleanup (`Phase 1D` / `UX-SEC-01`):** `public/js/staff-portal.js` Bearer/storage dependencies mapped (`UX-SEC-01`); transitional Bearer support preserved until physical device UAT. `UX-P1D-COPY` (`public/home.html:720`, `public/js/home.js:1142,1172`) remains unmodified pending explicit owner copy approval.

## P2 — Owner Policy Decisions & Physical Device UAT
9. Collect remaining owner policy decisions: `D-01`–`D-07`, `D-10`–`D-15`, `D-19`, `D-20`, `CUST-P10`.
10. Execute physical Android Chrome & iOS Safari Staff PWA UAT (`CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST.md`).
