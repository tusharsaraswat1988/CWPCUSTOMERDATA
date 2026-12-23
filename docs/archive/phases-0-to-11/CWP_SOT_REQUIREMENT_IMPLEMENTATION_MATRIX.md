# CWP Source-of-Truth Requirement-to-Implementation Matrix

**Document ID:** `CWP_SOT_REQUIREMENT_IMPLEMENTATION_MATRIX`  
**Date (`Asia/Kolkata`):** `2026-12-16 15:40 +05:30`  
**Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 vs Current Repository (`handoff/office-laptop-dec-2026` @ `3855f7ea`)

---

## Status Legend
- **COMPLETE** — implemented and verified.
- **PARTIAL** — implemented but missing important functionality or PG wiring.
- **IN-MEMORY** — works only through an in-memory store (`createInMemory*Store`).
- **MOCKED** — verified only with mocked APIs/DB in tests.
- **BLOCKED BY NEON** — requires unavailable Neon PostgreSQL access (`049`–`056`).
- **MISSING** — not implemented.
- **OWNER DECISION REQUIRED** — policy not yet approved.

---

## Module-by-Module Matrix

| Module / SOT Domain | Business Req | Frontend | Backend | API | Persistence | Security / RBAC | Validation | Testing | UX / Operator Flow | Overall Status |
|---|---|---|---|---|---|---|---|---|---|---|
| **A. CRM (Leads, Customers, Multi-Asset)** | Approved | COMPLETE (`CustomersPage`, `LeadsPage`) | PARTIAL (`crmService`, `adminService`) | PARTIAL (`POST /api` works; `/api/v1/crm/*` missing root GETs) | BLOCKED BY NEON (`050`–`051` unexecuted; local `local_data.json` fallback) | COMPLETE (`D-17`, CSRF) | COMPLETE | MOCKED (`npm test`, `phase8`) | COMPLETE (with local/PG) | **PARTIAL / BLOCKED BY NEON** |
| **B. Catalogue, Pricing & Packages** | PARTIAL (`D-01,02,11,19,20` open) | COMPLETE (`CataloguePage`, `PricingPackagesPage`) | IN-MEMORY (`catalogueService`, `pricingService`, `entitlementService`) | COMPLETE (`/api/v1/catalogue/*` + `POST /api`) | IN-MEMORY (`052` unexecuted; `catalogueEntitlementsPgRepo.js` ready) | COMPLETE | COMPLETE | MOCKED (`test_track_b1`, `phase8`) | COMPLETE | **IN-MEMORY / BLOCKED BY NEON** |
| **C. Bookings & Scheduling (15-min slots, closures)** | PARTIAL (`D-05,13` open) | COMPLETE (`BookingsPage`) | IN-MEMORY (`unifiedBookingService`, `operationalCalendarService`, `slotCapacityService`) | COMPLETE (`/api/v1/bookings/*` + legacy `POST /api`) | IN-MEMORY (`053` unexecuted; `bookingCalendarPgRepo.js` ready) | COMPLETE | COMPLETE | MOCKED (`test_track_b1`, `phase8`) | COMPLETE | **IN-MEMORY / BLOCKED BY NEON** |
| **D. Daily Car Cleaning (Anniversary, Carry-forward)** | PARTIAL (`D-03,04,05,06` open) | COMPLETE (`OperationsPage`, `ContractsPage`) | IN-MEMORY (`dccRecurrenceService`, `dccContractService`) | COMPLETE (`/api/v1/contracts/*` + legacy `dcc_daily_jobs`) | IN-MEMORY (`054` unexecuted; `contractsPgRepo.js` ready) | COMPLETE | COMPLETE | MOCKED (`phase10_2`, `test_track_b1`) | COMPLETE | **IN-MEMORY / BLOCKED BY NEON** |
| **E. Car Wash & Detailing** | Approved | COMPLETE (`BookingsPage`, `OperationsPage`, `JobsPage`) | PARTIAL (`bookingService` PG + `unifiedBookingService` in-memory) | COMPLETE (`POST /api` + `/api/v1/bookings/*`) | PARTIAL (legacy `service_jobs` PG; v1 in-memory) | COMPLETE (`authorizeJobAccess`) | COMPLETE | MOCKED (`phase8`, `phase9`) | COMPLETE | **PARTIAL** |
| **F. Solar Operations (Quotes, Half-yearly, AMC)** | PARTIAL (`D-01,02,07,19,20` open; `D-08` approved) | COMPLETE (`ContractsPage`, `PricingPackagesPage`) | IN-MEMORY (`solarAmcService`, `contractService`, `pricingService`) | COMPLETE (`/api/v1/contracts/*`) | IN-MEMORY (`054` unexecuted; `contractsPgRepo.js` ready) | COMPLETE | COMPLETE | MOCKED (`phase10_2`, `test_track_b1`) | COMPLETE | **IN-MEMORY / BLOCKED BY NEON** |
| **G. Workforce & Attendance** | PARTIAL (`D-15` open) | COMPLETE (`StaffPage`, `staff-react/`) | PARTIAL (`workforceMasterService`, `attendanceShiftService` in-memory; `staffPortalService` PG) | COMPLETE (`/api/v1/workforce/me/today` `WP-02` fixed -> `200`; `adminGetStaffAttendance` 500 without DB) | BLOCKED BY NEON (`056` unexecuted; `workforcePayrollPgRepo.js` ready) | COMPLETE (`HttpOnly` + CSRF, `D-18` privacy, `WP-02` 7/7) | COMPLETE | COMPLETE offline (`phase9`, `phase10_3`, `wp02`) | PARTIAL (physical Android/iOS pending) | **PARTIAL / BLOCKED BY NEON** |
| **H. Compensation & Payroll** | PARTIAL (`D-09` approved; `D-10` rates open) | COMPLETE (`PayrollPage` with `D-09` & `Not Integrated` guards) | COMPLETE offline (`compensationService`, `payrollEngineService` have `D-09`, `D-10` km/fixed fuel, joining-date proration & incentive tiers) | COMPLETE (`/api/v1/payroll/*` + `/fuel-claims`) | IN-MEMORY (`056` unexecuted; `workforcePayrollPgRepo.js` ready) | COMPLETE (`D-17`) | COMPLETE | COMPLETE offline (`test_d09` 3/3, `test_wp01` 4/4) | COMPLETE offline | **IN-MEMORY / COMPLETE OFFLINE** |
| **I. Finance (Manual Payments, GST Invoices, Refunds)** | PARTIAL (`D-08` approved; `D-12,13` open) | COMPLETE (`FinancePage`) | PARTIAL (`paymentService` PG; `gstInvoiceService`, `receivablesService`, `reconciliationService` in-memory) | PARTIAL (`getFinanceBootstrap`/`getPayments` 403 without PG UUID; `/api/v1/finance/*` in-memory) | PARTIAL (`042`–`044` PG; `055` unexecuted; `financeGstPgRepo.js` ready) | COMPLETE (BU checks) | COMPLETE (fail-closed tax/refund) | MOCKED (`test_phase6_finance`, `test_track_b1`) | COMPLETE (honest DB-unavailable notice) | **PARTIAL / BLOCKED BY NEON** |
| **J. Admin Command Centre (12 Widgets)** | Approved | COMPLETE (`DashboardPage`) | COMPLETE (`commandCentreService`) | COMPLETE (`/api/v1/command-centre/*`) | BLOCKED BY NEON (0/12 live without DB; 10 partial PG + 2 `unavailable` with `001`–`048`) | COMPLETE (`D-17` role scoping) | COMPLETE | COMPLETE (`phase10_1` 6/6, `phase10_4` 4/4) | COMPLETE (honest `Not Integrated` states) | **COMPLETE (App) / BLOCKED BY NEON (Data)** |
| **K. Security, Auth & Settings** | Approved | COMPLETE (`SecuritySettingsPage`, `LoginGate`, `StaffLoginGate`) | COMPLETE (`adminSecurityService`, `securityPolicyService`, `orgScopeService`) | COMPLETE (`POST /api` + `/api/v1/auth/session`) | PARTIAL (session/rate-limit in-memory without `050`) | COMPLETE | COMPLETE | COMPLETE (`test_admin_security_basic_01_qa` 47/47) | COMPLETE | **COMPLETE (App) / PARTIAL (DB)** |
| **L. Boot Safety & Migrations** | Approved | N/A | COMPLETE (`startupSafety.js`, `migrate.js`, `schemaPreflight.js`) | N/A | BLOCKED BY NEON (`049`–`056` unexecuted) | COMPLETE | COMPLETE | COMPLETE (`phase11_4` 7/7, `b2b1a` 9/9) | N/A | **COMPLETE (Code) / BLOCKED BY NEON** |
