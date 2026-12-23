# CWP Owner Decisions & Dependencies Register

**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Authoritative Sources:** `CWP_OWNER_DECISION_CLOSURE_REGISTER.md`, `CWP_OWNER_DECISION_STATUS_REGISTER.md`, `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (§20).

---

## 1. Preserved Approved Owner Decisions (Do Not Reopen)

| ID | Policy | Approved Rule | Current Implementation Compliance |
|---|---|---|---|
| **D-08** | Contract Billing Mode | Full Advance Payment (`billingTrigger = 'advance'`) is default; `periodic_contract` explicitly supported | Compliant in `billingIntegrationService.js:49` & `financeGstPgRepo.js`; UI trigger missing (`GAP-005`) |
| **D-09** | Training-Day Pay & Attendance | `cleaner` = `fixed_stipend` (₹/day); `supervisor`/`city_manager`/`bu_admin`/`finance_admin` = `paid`; replaces base on training days; `workforce.compensation.manage` | `PayrollPage` UI exists, **broken in PG** due to `'VNS-HQ'` UUID bug, dropped fields in `workforcePayrollPgRepo.js`, & `workforce.payroll.manage` router check (`GAP-004`) |
| **D-17** | 7-Role RBAC & Org Scope | 7 roles (`superadmin`, `business_unit_admin`, `city_manager`, `finance_admin`, `supervisor`, `cleaner`, `customer`) enforced server-side | Enforced on `/api/v1/*` & `Command Centre`; **incomplete on `POST /api`** (`GAP-001`) |
| **D-18** | Staff App Salary Visibility | Staff App must never display salary, rates, or payroll | **Verified Complete** (`ProfilePage.jsx`, `workforceRouter.js`, `test_phase9_staff_pwa.js`) |
| **No Gateway** | Manual Payment Only | No online payment gateway; manual Cash/UPI/Bank/Cheque recorded & verified | **Verified Complete** (`FinancePage.jsx`, `paymentService.js`) |
| **Customer Rule** | No Silent Side-Effects | Customer creation must not silently create bookings, jobs, packages, payments, or staff assignments | **Verified Complete** (`CustomerFormDialog.jsx`, `adminService.js`) |
| **SEE Canonical** | Catalogue & Ledger Authority | SEE must remain canonical source of eligibility, pricing versions & entitlement ledger | **Violated by React UI & `catalogRepo.js`** (`GAP-002, GAP-003, GAP-008, GAP-013, GAP-014`) |

---

## 2. Pending Owner Decisions Blocking Specific Capabilities

| Decision ID | Topic | Exact Decision Needed | Modules / Gaps Blocked | Current Fail-Closed / Default State |
|---|---|---|---|---|
| **D-12** | **GST Policy & Tax Matrix** | CA-verified GST %, HSN/SAC codes (e.g., `998533`), inclusive/exclusive mode, seller GSTINs & state codes per BU | Finance (`GAP-009, GAP-025`), Pricing tax breakdown | **Fails closed:** `TAX_POLICY_INCOMPLETE` blocks `tax_invoice` issuance |
| **D-13** | **Cancellation Fees, Pro-Rata & Refund Thresholds** | Confirm superadmin-only refunds at launch OR define pro-rata formula & per-role ₹ approval thresholds | Finance (`GAP-009, GAP-025`), Bookings cancellation settlement | **Fails closed:** `maxRefundThreshold = 0` for non-superadmin |
| **D-10** | **Fuel Allowance Policy** | Define km evidence source (odometer photo vs GPS vs supervisor claim) and ₹/km or fixed ₹ rates, or defer post-launch | Payroll (`GAP-019`), Staff PWA (`GAP-029`) | Marked `Not Integrated` in `PayrollPage.jsx`; `0` auto-calculated |
| **Proration & Incentives** | **Payroll Proration & Incentives** | Approve mid-period joining proration formula & per-job/attendance incentive tiers | Payroll (`GAP-019`) | Marked `Not Integrated` in `PayrollPage.jsx` |
| **D-01, D-02, D-19, D-20** | **Solar Slab Mode, Floor & Rate Card** | Confirm `single_slab` vs `progressive` (`D-01`), min floor granularity (`per_visit`/`per_contract`, `D-02`), Varanasi/Noida panel brackets & ₹ rates (`D-19`), and ₹ floors (`D-20`) | Pricing & Packages (`GAP-015`), Solar Quotes & Contracts | Defaults to `single_slab`, no PG solar tiers seeded or editable in React UI |
| **D-11** | **Coupon Stacking & Discount Caps** | Confirm no-stacking rule and max manual discount % per role | Pricing & Packages (`GAP-015`), Bookings | No UI; `pricingService.js` restricts overrides to `superadmin` |
| **D-03, D-04, D-05, D-06, D-07** | **DCC & Solar AMC Commercial Rules** | Month-end clamping `28/29/30` (`D-03`), `company_missed` carry-forward expiry (`D-04`), closure default `reschedule` vs `exclude` (`D-05`), `customer_unavailable`/`skipped` forfeiture (`D-06`), half-yearly solar grace (`D-07`) | Contracts (`GAP-018`), Closures (`GAP-017`), DCC Engine | Safe defaults in `dccRecurrenceService` / `solarAmcService` (in-memory); not ratified for PG cutover |
| **D-15** | **Live Staff Tracking & GPS Rules** | Decide whether to restore Live Staff Tracking (`v2-track-staff` + `staff-react` heartbeat) with working-hours (`06:00–21:00` IST) & retention policy, and confirm best-effort GPS vs strict GPS on job proof | Live Tracking (`GAP-022`), Attendance/Jobs (`GAP-029`) | Omitted in `staff-react/` & React Admin; best-effort GPS on attendance/proof |
| **Production Data Hygiene** | **49 BU Backfill, `-₹300` Variance, `OBS-Q1-LEG`, `OPS-P1C-PIN`** | Authorize cutover window for `backfill_49_bookings_vns_hq.sql`, prod replication of Cases A & B (`0f1fa1c3`, `1b38c473`), legacy `19` `subscriptions` disposition, and `display_pin` drop | Finance Reconciliation (`GAP-010`), Org Isolation | Preserved untouched (`GAP-010`) |
| **D-14, CUST-P10, D-16** | **Scope Deferrals & Stack Ratification** | Confirm deferral of automated WhatsApp/Email/SMS (`D-14`), `/portal` (`CUST-P10`), and ratify React 19 + Vite 6 + Tailwind v4 ADR (`D-16`) | Public Portal, Comms (`GAP-032`) | Deferred / Live |
