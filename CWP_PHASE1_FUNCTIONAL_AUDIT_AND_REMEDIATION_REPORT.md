# CWP Phase 1 — Functional Audit & Remediation Report

**Phase:** Phase 1 — Business Functionality, Data Integrity, and Architectural Reconciliation  
**Baseline Git Commit:** `dbb992b` (`origin/main` synchronized at start)  
**Target Environment:** `DB-DEV` (`ep-weathered-frost-bi6gwflo`, database `neondb`), 82 migrations (`000`–`112`) verified/applied cleanly  
**Production Safety:** Active Production (`ep-still-block`) and `.env.prod*` untouched; Railway and Google Sheets untouched per `AGENTS.md`.

---

## 1. Executive Summary

Phase 1 audited all core CWP business domains across database migrations/repositories, `/api/v1/*` routes, backend services, React Admin (`admin-react/`), Staff PWA (`staff-react/`), and Public Website (`public/home.html`, `public/js/home.js`). Ten findings were logged (2 Critical, 5 High, 2 Medium, 1 Low/non-runtime); all 10 findings (`P1-01`–`P1-10`) are now resolved and verified with targeted integration tests, 2-connection concurrency tests (including overlapping leave with zero prior rows), end-to-end Scenarios A–H, isolated communication suite (30/30), updated regression suites, headless Chromium browser workflows (desktop & mobile), and repository release verification.

**Headline Outcomes:**
- **Batches 0–9 completed:** Migration `112_ai_whatsapp_dispatch.sql` applied on `DB-DEV` (82 applied/verified); zero unapplied migrations remain.
- **Public + Admin Lead Lifecycle (`car`, `solar`, `both`):** Restored conditional asset validation, removed invalid vehicle requirements for solar-only leads, fixed combined `both` conversion creating only 1 asset or losing `serviceChoice`, and added `qualified` stage + idempotency key support.
- **Catalogue, Add-ons & Entitlements:** Issued `addon_credit` accounts from `booking_addons`, enabled idempotent `per_main_service` add-on consumption during job completion, and restored credits on job reopen without `service_job_addons_status_check` or `addons_execution_mode_check` constraint failures.
- **Bookings, Classification & Staff Scheduling:** Unified SQL/backend/Admin category classification (`car_wash`, `detailing`, `dcc`, `solar`, `solar_amc`), enforced `staff_time_reservations` sync/release across create/reschedule/reassign/unassign/cancel, and fixed a transaction-poisoning (`25P02`) SQL column mismatch in `schedulingPolicyService.js`.
- **Job Reports & Finance Reconciliation:** Projected structured job report sections (`purchasedService`, `scheduledService`, `actualExecution`, `entitlementSummary`, D-17-gated `financialPosition`), fixed false `conflicting` linkage when add-on ledger rows share a job ID, excluded draft/cancelled/credit documents from `/api/v1/finance/reconcile`, voided open drafts on booking cancellation, and blocked below-invoice total reductions without a credit note.
- **Workforce & Communications:** Added `OVERLAPPING_LEAVE_REQUEST` (`409`) enforcement in `requestLeave` and database-clock alignment (`CURRENT_TIMESTAMP`) for newly queued communication messages.

---

## 2. Authoritative Documents Reviewed

- `AGENTS.md`
- `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)
- `CWP_CANONICAL_ARCHITECTURE_MAP.md`
- `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`, `CWP_B10_8_MASTER_OWNER_DECISION_REGISTER.md`, `CWP_B10_8_OWNER_APPROVAL_SUMMARY.md`
- `CWP_IMPLEMENTATION_CHANGELOG.md`
- `CWP_TARGET_UX_ARCHITECTURE.md`
- `CWP_V2_ACCEPTANCE_AND_TRACEABILITY_REPORT.md`
- `CWP_WORKFORCE_FINAL_RELEASE_ACCEPTANCE_REPORT.md`
- `CWP_SOLAR_FINAL_END_TO_END_ACCEPTANCE_REPORT.md`
- `docs/reports/CWP_FINAL_RELEASE_BLOCKER_REMEDIATION_REPORT.md`
- `docs/reports/CWP_BOOKING_SERVICEABILITY_ASSIGNMENT_IMPLEMENTATION_REPORT.md`
- `docs/reports/CWP_REMAINING_REGRESSION_FAILURES_AUDIT.md`

---

## 3. Module-Wise Implementation Inventory

| Module | Status Classification | Notes |
|---|---|---|
| Migrations & Schema (`migrations/000`–`112`) | **Implemented & Verified** | 82 migrations applied cleanly on `DB-DEV` (169 tables in `public` + `meta`), zero checksum drift. |
| Lead Capture & Conversion (`utils/leadValidation.js`, `crmService.js`, `adminService.js`, `LeadsPage.jsx`, `home.html`/`home.js`) | **Implemented & Verified** | `car`, `solar`, `both` conditional validation aligned across public UI, Admin UI, and backend; no Boat Care. |
| Customer 360, Vehicles, Solar Sites & Locations (`service_locations`, `vehicles`, `solar_installations`) | **Implemented & Verified** | Multi-asset ownership and primary location linkage verified across conversion and bookings. |
| Service Catalogue, Packages, Add-ons & Entitlements (`catalogueEntitlementsPgRepo.js`, `pricingService.js`) | **Implemented & Verified** | Ledger-backed purchase snapshots, service credits, `addon_credit` issuance, and solar slabs verified. |
| Booking Classification, Capacity & Scheduling (`bookingsRepo.js`, `bookingsRouter.js`, `BookingsPage.jsx`, `schedulingPolicyService.js`) | **Implemented & Verified** | Single backend `BOOKING_RESOLVED_CATEGORY_SQL`; 2-connection `btree_gist` concurrency verified. |
| Staff Assignment, PWA Visibility & Execution (`specialJobsService.js`, `staffPortalService.js`, `adminService.js`, `JobsPage.jsx`) | **Implemented & Verified** | Role/capability isolation, enrollment->start->photos/GPS->complete, unassign/cancel reservation releases verified. |
| Job Completion Reports (`jobReportService.js`, `ServiceJobReport.jsx`) | **Implemented & Verified** | Purchased/Scheduled/Actual/Entitlement/Finance breakdown verified; D-17 `finance.ar.view` redaction verified. |
| Billing, Invoicing, Payments & Reconciliation (`billingEngineService.js`, `creditAndRefundService.js`, `financeRouter.js`, `bookingService.js`) | **Implemented & Verified** | Pending vs confirmed AR separation, multi-target locking, reversals, draft voiding on cancellation verified. |
| Workforce, Attendance, Shifts & Leave (`workforcePgRepo.js`, `attendanceDayClassifier.js`, `workforceScheduleResolver.js`) | **Implemented & Verified** | Shift precedence, overnight IST handling, holiday/training/leave classification, overlapping leave guard verified. |
| Payroll & Expenses (`workforcePayrollPgRepo.js`, `payrollEngineService.js`, `payrollRouter.js`) | **Implemented & Verified** | Stale calculation detection, finalized immutability, advance recovery, D-18 isolation verified; D-10 fuel rate remains fail-closed without owner config. |
| Live Tracking, Communications & Reporting (`trackingRouter.js`, `staffTrackingRepo.js`, `communicationRepo.js`, `commandCentreService.js`, `reportsExportService.js`) | **Implemented & Verified** | Freshness tiers separate live vs stale coords; DB-clock alignment applied to comm queue. Note: `test_communication_center.js` requires stopping any local `server.js` polling `DB-DEV`. |

---

## 4. Issue Register (Confirmed Issues Remediated & Residual Audit Notes)

| ID | Module | Severity | Root Cause | Remediation & Evidence | Final Status |
|---|---|---|---|---|---|
| `P1-01` | Leads & CRM (`services/adminService.js`, `services/crmService.js`, `utils/leadValidation.js`, `public/home.html`, `public/js/home.js`, `admin-react/src/modules/LeadsPage.jsx`) | **Critical** | Public form lacked `both`, `email`, solar fields (`panelCount`, `kwLoad`), and maps coords; `saveCustomer` flagged `both` as `isSolarCustomer` (skipping vehicle) and dropped `serviceChoice` fallback (`interestedService = 'None'`), skipping solar installation during `convertLead`. | Added `utils/leadValidation.js`; updated `home.html`/`home.js`, `server.js`, `adminService.js`, `crmService.js`, and `LeadsPage.jsx`. Verified via `tests/test_phase1_lead_both_and_public_validation.js`, `tests/test_phase1_e2e_scenarios_ah.js` (Scenarios A, C, D), and `tests/test_phase1_browser_chromium_e2e.js`. | **Resolved** |
| `P1-02` | Scheduling & TX Safety (`services/schedulingPolicyService.js`) | **Critical** | `evaluateSingleStaffCandidate` queried `staff_attendance_logs (check_in_time, check_out_time)` inside `.catch(() => ...)` during a transaction; actual columns are `checkin_at, checkout_at`, poisoning the PostgreSQL TX (`25P02`) for same-day assignments. | Updated SQL to `SELECT status, checkin_at, checkout_at FROM public.staff_attendance_logs` without swallowing SQL errors inside TX. Verified via `tests/test_phase1_addon_and_reservation_lifecycle.js`. | **Resolved** |
| `P1-03` | Staff Reservations (`services/adminService.js`, `services/specialJobsService.js`, `services/bookingService.js`) | **High** | `createServiceJob` ignored the `assignedStaffId` alias and omitted `staff_time_reservations` sync; `assignSpecialJob` / `reassignSpecialJob` / `rescheduleServiceJob` / `completeSpecialJob` / `cancelSpecialJob` / `failServiceJob` and `bookingService.deallocateBookingOperationalState` did not consistently synchronize or release `staff_time_reservations` and `slot_reservations`; `reassignSpecialJob` unassignment failed to clear `enrolled_at` and lacked an offline unit-mock guard when `DATABASE_URL` was unset. | Accepted `payload.staffId \|\| payload.assignedStaffId` in `createServiceJob` and validated/synced `staff_time_reservations` across `createServiceJob`, `assignSpecialJob`, `reassignSpecialJob`, and `rescheduleServiceJob`; released `staff_time_reservations` (and cleared `enrolled_at` + preserved offline unit-mock fallback on `reassignSpecialJob` unassign/reassign) and freed `slot_reservations` across `completeSpecialJob`, `cancelSpecialJob`, `failServiceJob`, and `deallocateBookingOperationalState`. Verified via `test_staff_booking_visibility_and_assignment_regression.js` (12/12) and `test_phase1_addon_and_reservation_lifecycle.js` (5 test blocks covering all 7 reservation/add-on assertions). | **Resolved** |
| `P1-04` | Add-ons & Entitlements (`db/repositories/catalogueEntitlementsPgRepo.js`, `services/specialJobsService.js`) | **High** | `issueBookingEntitlements` did not issue `addon_credit` rows for `booking_addons`, while `syncBookingEntitlementEvent` threw `ENTITLEMENT_ACCOUNT_AMBIGUOUS`. `completeSpecialJob` wrote `'per_visit'` instead of `addons.execution_mode`, and `reopenSpecialJob` set `service_job_addons.status = 'reversed'` violating `service_job_addons_status_check`. | Added `addon_credit` issuance and exclusion from service lookups; used `addons.execution_mode` on completion; reset `service_job_addons` to `'pending'` alongside compensating ledger reversal on reopen. Verified via `test_phase1_addon_and_reservation_lifecycle.js`. | **Resolved** |
| `P1-05` | Job Completion Reports (`services/jobReportService.js`, `admin-react/src/components/ServiceJobReport.jsx`) | **High** | Lacked canonical distinction of Purchased / Scheduled / Actual / Entitlement / Financial position; `addon_credit` ledger events with matching `work_occurrence_id` made `eventIds.length > 1` trigger false `'conflicting'` linkage. | Excluded `addon_credit` from primary service `serviceEvents` linkage check, enabled `addon_credit` breakdown display (`consumedByThisJob`), and surfaced `purchasedService`, `scheduledService`, `actualExecution`, `entitlementSummary`, and D-17-gated `financialPosition`. Verified via `test_job_report_architecture.cjs` & `test_phase1_addon_and_reservation_lifecycle.js`. | **Resolved** |
| `P1-06` | Booking Classification (`db/repositories/bookingsRepo.js`, `routes/v1/bookingsRouter.js`, `admin-react/src/modules/BookingsPage.jsx`) | **High** | Duplicated SQL expression in `bookingsRouter.js` misordered `frequency` before `package`/`service`, and `BookingsPage.jsx` overrode backend category using string matching. | Exported canonical `BOOKING_RESOLVED_CATEGORY_SQL` + `normalizeBookingCategory` from `bookingsRepo.js`; removed `BookingsPage.jsx` string heuristics. | **Resolved** |
| `P1-07` | Billing Reconciliation & Cancellation (`routes/v1/financeRouter.js`, `services/bookingService.js`) | **High** | `/api/v1/finance/reconcile` summed draft, void_draft, credit-note, and cancelled rows alongside issued invoices and active bookings; cancelling a booking left open `draft` `billing_documents` unvoided and allowed `waive` to diverge from issued invoices. | Filtered `/reconcile` to issued receivable docs and active bookings; voided open `draft` documents (`void_draft`) on `cancelAndSettleCentralBooking` and blocked `nextTotalAmount < netInvoiceTotal` with `ISSUED_INVOICE_ADJUSTMENT_REQUIRED` (`409`). Verified via Scenario E & Finance suites. | **Resolved** |
| `P1-08` | Leave Requests (`db/repositories/workforcePgRepo.js`) | **Medium** | `requestLeave` did not check for overlapping `pending` or `approved` leave dates on the same staff member, and row-level `FOR UPDATE` alone on `leave_requests` could not serialize concurrent inserts when zero prior leave rows existed. | Added `pg_advisory_xact_lock` keyed on `leave_request:<staffId>` + `FOR UPDATE` date-range overlap check raising `409 OVERLAPPING_LEAVE_REQUEST` in `requestLeave` (and approval overlap guard in `reviewLeave`). Verified via Scenario G and real 2-connection `test_phase1_leave_concurrency_pg.js` (including zero prior leave rows). | **Resolved** |
| `P1-09` | Communication Queue Timing (`db/repositories/communicationRepo.js`) | **Medium** | `createMessage` defaulted `next_attempt_at` to Node.js `new Date().toISOString()` while `claimDueMessages` compared against PostgreSQL `CURRENT_TIMESTAMP`, causing immediate claims to miss rows during slight host/DB clock skew. | Defaulted `next_attempt_at` to `COALESCE($31::timestamptz, CURRENT_TIMESTAMP)` in PostgreSQL. Isolated `npm run test:comm` (with competing `DB-DEV` dev worker stopped) passed 30/30 scenarios. | **Resolved** |
| `P1-10` | Superseded Legacy Test Fixtures | **Low / Non-Runtime** | Four older pre-rearchitecture test files targeted retired modules/tables or legacy test fixtures: `test_packages_and_entitlements_qa.js` (`../services/packageService`), `test_phase1b_financial_integrity.js` (`POST /api` `verifyAdminPassword` & `public/admin-v2/`), `test_staff_tracking_api.js` (`service_logs.punch_latitude` & `POST /api`), and `test_b4_payroll_and_hours_classifier.js` (`staff.shift_start_time` & legacy override shape). | Updated all 4 suites against canonical `/api/v1/*` routes, `catalogueService`/`entitlementService`, `service_jobs` GPS columns, and `shift_definitions`/`staff_shift_assignments`, preserving equivalent business regression coverage (all 4 suites passing). | **Resolved** |

---

## 5. Owner Decisions (`D-01`–`D-20`) & Known Constraints

- **Fail-Closed Policy Boundaries Preserved:** Unresolved business rules tracked in `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` and `CWP_B10_8_MASTER_OWNER_DECISION_REGISTER.md` remain fail-closed (`D-01`, `D-02`, `D-10` fuel rate policy, `D-12` GST tax policy & receipts/refund vouchers, `D-13` refund approval thresholds, `D-19`, `D-20`). No rates, percentages, or caps were invented.
- **Railway & Production Release:** Per `AGENTS.md`, production DB (`ep-still-block`), Railway configuration, and `git commit`/`push` require explicit owner action/authorization due to existing user-rule git constraints (`AGENTS.md` owner-reserved git rule supersedes automated push instructions).
- **Communication Worker Isolation:** `npm run test:comm` passes all 30 scenarios when executed with no external `server.js` worker polling `DB-DEV`.

---

## 6. Executed Verification Evidence

| Check / Suite | Outcome | Notes |
|---|---|---|
| `npm run typecheck:staff` | **PASS** (0 errors) | Run after final `staff-react` / frontend changes. |
| `npm run build:staff` & `npm run build:admin` | **PASS** | Built `public/staff-react/` & `public/admin-react/`. |
| `npm test` | **PASS** (exit `0`) | Legal, Phase 1 closure (10/10), Connection resolver (7/7), DB guard (16/16), Startup safety, Migration safety (11/11), Command Centre (6/6), Integration contracts (5/5), WP-02 auth (7/7), WS-B9.6, WS-B9.7, AI governance & MCP suites. |
| `npm run verify:release -- --db-dev` | **PASS** (exit `0`) | All DB-DEV migration checksums (82), Finance/CRM/Payroll/Concurrency PG suites, builds, and responsive Playwright UI checks (`1440/768/390` light/dark) passed. |
| `node tests/test_phase1_lead_both_and_public_validation.js` | **PASS** | Verified public Car/Solar/Both validation + DB conversion. |
| `node tests/test_lead_conversion_concurrency.cjs` & `node tests/test_lead_source_attribution_and_quotation.js` & `node tests/test_batch04_crm_committed.cjs` | **PASS** | Verified lead concurrency, attribution (13/13), committed CRM TX. |
| `node tests/test_staff_booking_visibility_and_assignment_regression.js` | **PASS** (12/12) | Verified after `reassignSpecialJob` offline mock guard. |
| `node tests/test_job_report_architecture.cjs` | **PASS** (9 assertions) | Verified job report ledger summarization & evidence flags. |
| `node tests/test_booking_serviceability_concurrency.js` | **PASS** (11/11) | Real dual-connection `btree_gist` concurrency & serviceability. |
| `node tests/test_solar_consolidated_e2e.js` | **PASS** | Verified solar pricing slabs, AMC & renewal. |
| `node tests/test_phase1_addon_and_reservation_lifecycle.js` | **PASS** (5/5) | Verified add-on credits, `per_main_service` consumption/reopen, job report breakdown, unassign/reschedule/cancel reservation releases. |
| Finance Suites (`test_phase6_finance.js` 10/10, `test_finance_canonical_billing_remediation.js` 6/6, `test_p1_payment_allocation_idor.js` 8/8, `test_batch03_finance_pg.cjs`, `test_batch04_finance_committed.cjs`) | **PASS** | `test_finance_canonical_billing_remediation.js` run with `--env-file=.env`. |
| Workforce Suites (`test_attendance_workflow_fixtures.cjs`, `test_authoritative_workforce_architecture.js` 8/8, `test_od_phc_04_and_od_att_02.js` 9/9, `test_wp02_staff_me_today_auth.js` 7/7) | **PASS** | Verified shift precedence, overnight IST, OD-ATT-02, auth. |
| Payroll Suites (`test_payroll_integrity_remediation.js` 10/10, `test_batch03_payroll_pg.cjs`, `test_batch04_payroll_committed.cjs`, `test_batch04_piece_rate_pg.cjs`) | **PASS** | Verified per-BU locking, finalized immutability, piece-rate attribution. |
| `node tests/test_phase1_e2e_scenarios_ah.js` | **PASS** (8/8) | Mandatory end-to-end Scenarios A–H passed against `DB-DEV`. |
| `node tests/test_phase1_browser_chromium_e2e.js` | **PASS** (3/3) | Live `PORT=3099` server against `DB-DEV` in headless Chromium (`/` Car/Solar/Both modal + POST 201, `/admin` login + 6 modules + mobile, `/staff` PIN login on 390x844 + D-18 check). |

---

## 7. Files Changed

- **Created:** `utils/leadValidation.js`, `tests/test_phase1_lead_both_and_public_validation.js`, `tests/test_phase1_addon_and_reservation_lifecycle.js`, `tests/test_phase1_e2e_scenarios_ah.js`, `tests/test_phase1_browser_chromium_e2e.js`, `CWP_PHASE1_FUNCTIONAL_AUDIT_AND_REMEDIATION_REPORT.md`, `CWP_PHASE1_BUSINESS_WORKFLOW_ACCEPTANCE_MATRIX.md`, `CWP_PHASE2_UI_UX_HANDOVER_REGISTER.md`
- **Modified (Backend / DB):** `server.js`, `services/adminService.js`, `services/crmService.js`, `services/bookingService.js`, `services/specialJobsService.js`, `services/schedulingPolicyService.js`, `services/jobReportService.js`, `routes/v1/bookingsRouter.js`, `routes/v1/financeRouter.js`, `db/repositories/bookingsRepo.js`, `db/repositories/catalogueEntitlementsPgRepo.js`, `db/repositories/communicationRepo.js`, `db/repositories/workforcePgRepo.js`
- **Modified (Frontend & Bundles):** `public/home.html`, `public/js/home.js`, `admin-react/src/modules/LeadsPage.jsx`, `admin-react/src/modules/BookingsPage.jsx`, `admin-react/src/components/ServiceJobReport.jsx`, `public/admin-react/*`, `public/staff-react/*`
- **Updated Docs:** `CWP_IMPLEMENTATION_CHANGELOG.md`
