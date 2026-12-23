# CWP PHASE 0 — TASK 05: WORKFORCE, ATTENDANCE, COMPENSATION & FINANCE FORENSIC AUDIT

**Document ID:** `CWP_PHASE0_TASK05_WORKFORCE_FINANCE_AUDIT`  
**Audit Date:** 2026-12-15  
**Scope:** Workforce Management (Domains A), Staff Compensation & Payroll (Domain B), Invoicing, GST & Tax (Domain C), Payments, Dues & Financial Ledger (Domain D), Discounts, Coupons & Additional Charges (Domain E), Financial Reporting & Reconciliation (Domain F), and Cross-Domain Transaction & Security Review (Domain G).  
**Governing Baselines:**  
- `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (Version 1.2)  
- `docs/audits/CWP_PHASE0_TASK01_REPOSITORY_BASELINE.md`  
- `docs/audits/CWP_PHASE0_TASK02_DATABASE_AND_DATA_INTEGRITY_AUDIT.md`  
- `docs/audits/CWP_PHASE0_TASK03_API_AUTH_SECURITY_AUDIT.md`  
- `docs/audits/CWP_PHASE0_TASK04_CORE_BUSINESS_DOMAIN_WORKFLOW_AUDIT.md`  
**Audit Mode:** Strictly READ-ONLY forensic code and schema audit. Zero edits to application code, migrations, configuration, dependencies, local JSON, or database records. No payment gateway was implemented or activated. No Playwright/browser tests or mutating integration scripts were executed.

---

## 1. Executive Summary

Across **Workforce (Domains A–B)** and **Finance (Domains C–G)**, the CWP repository exhibits an asymmetric maturity profile:

1. **Strongest Verified Subsystems (Retain & Harden):**
   - **Phase 1A Payment Subledger Core (`migrations/042_phase1a_financial_foundation.sql`, `044_phase1a_closure_fixes.sql`, `db/repositories/paymentsRepo.js`, `services/paymentService.js`, `public/admin-v2/js/v2-payments.js`):** Append-only PostgreSQL payment triggers (`fn_prevent_payments_mutation`, `fn_prevent_append_only_mutation`), effective-facts view (`v_payments_effective`), FY-scoped `document_sequences` receipts, `idempotency_key` deduplication, `FOR UPDATE` allocation locking, and BU validation (`fn_validate_payment_allocation`) establish a genuinely solid manual-payment ledger core.
   - **Staff Attendance Punching & Capabilities Core (`migrations/045_staff_attendance_and_locations.sql`, `services/staffAttendanceService.js`, `db/repositories/staffAttendanceRepo.js`, `services/staffCapabilityService.js`):** Fail-closed 4-capability enforcement (`can_dcc`, `can_car_wash`, `can_solar`, `can_detailing`), live selfie capture, Haversine geofence verification (`evaluateGeofence`), IST date anchoring, and device-mismatch flags are cleanly structured in PostgreSQL.

2. **Critical & High-Risk Architectural Failures:**
   - **Ledger-Bypassing Competing Truths (`DOM-FIN-01`, `DOM-FIN-02`):** Outside `paymentService`, both `cancelAndSettleCentralBooking` (`services/bookingService.js:1637-1778`) and `createBooking`/`updateBooking` (`server.js:8405-8418, 8703`; `db/repositories/bookingsRepo.js:389, 465-472`) mutate `bookings.payment_status` (`'paid'`, `'unpaid'`) and `bookings.total_amount` **without** creating `payments`, `payment_allocations`, credit notes, or refunds—causing `bookings.paid_amount`/`due_amount` and the Phase 1A subledger to diverge permanently.
   - **Complete Absence of Canonical Invoicing, GST, Payroll, Fuel, Advances, Refunds & Coupon Engine (`NOT IMPLEMENTED`):** No `invoices`, `invoice_lines`, `credit_notes`, `tax_policies`, `refunds`, `payroll_runs`, `salary_structures`, `staff_advances`, `fuel_logs`, or `coupons` redemption tables or engines exist anywhere in `migrations/` or `services/`. Coupons/GST live solely as marketing JSON/percentages in `homepage_settings` / `services/homepageConfigService.js`.
   - **Broken Reporting Reconciliation (`DOM-FIN-05`):** `adminService.getDashboardSummary` (`services/adminService.js:4496-4499`) sums full `total_amount` on `'partial'` bookings instead of `due_amount`, while `paymentsRepo.getFinanceKpis` (`db/repositories/paymentsRepo.js:426-429`) sums `due_amount`; neither matches the legacy local fallback (`server.js:7092`).
   - **Silent KYC Persistence Loss (`DOM-WF-03`):** `server.js:5026-5030, 5095-5169, 5213-5228` uploads up to 5 KYC images to Cloudinary/disk and parses Aadhaar/PAN/DL/email, then **drops all of them** before calling `adminService.saveStaffMember(...)` (so `staff.documents` saves `{}` in PostgreSQL), while Active Admin V2 (`public/admin-v2/js/v2-staff.js:1734-1857`) neither collects salary nor KYC fields.
   - **Mocked Designation/Hierarchy Governance & Security/CSRF Gaps (`DOM-WF-02`, `DOM-SEC-01`..`S-09`):** `staffDesignationService` (`services/adminService.js:50-59`) is an inline no-op stub (`validateReportingRelationship` always returns `true`, `saveDesignation` does not persist); `reversePaymentAllocation`, `saveBusinessUnit`, and `saveReceivingAccount` (`server.js:8825-8876, 9009-9025`) omit BU/role authorization (`S-07`) and CSRF verification (`S-03`); staff payment collection (`isStaffCollection: true`) has no UI caller in `public/js/staff-portal.js` (`v_payments_effective` staff submission flow is backend-only / unused by the staff portal UI).

---

## 2. Repository & Commit Verification

Verified read-only on `2026-12-15` prior to creating this report:
- **Repository Root:** `d:\cwp customer data app`
- **Git Remote:** `origin https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`
- **Branch:** `main`
- **HEAD Commit:** `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` (matches Tasks 01–04 baseline exactly)
- **Working Tree Status:** Zero tracked files modified; untracked files limited to `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` and `docs/audits/CWP_PHASE0_TASK01..04_*.md` (plus this Task 05 report upon completion).

---

## 3. Audit Methodology

Each workforce and financial domain was traced end-to-end across:
1. **Frontend UI:** `public/admin-v2/js/v2-staff.js`, `v2-staff-attendance.js`, `v2-payments.js`, `v2-bookings.js`, `v2-customers.js`, `public/js/staff-attendance.js`, `public/js/staff-portal.js`, `public/js/home.js`, `public/js/app.js`.
2. **API Dispatcher & Auth Guards:** `server.js` handlers (`250`, `3855–4033`, `4719–5411`, `7070–7111`, `8380–8543`, `8800–9048`).
3. **Domain Services:** `services/adminService.js`, `services/staffCapabilityService.js`, `services/staffAttendanceService.js`, `services/paymentService.js`, `services/bookingService.js`, `services/homepageConfigService.js`.
4. **Repositories & SQL Schemas:** `db/repositories/staffRepo.js`, `staffAttendanceRepo.js`, `paymentsRepo.js`, `bookingsRepo.js`; migrations `001`, `033`, `036`, `042`, `044`, `045`.
5. **Automated Test Inspection:** Read-only inspection of `tests/test_phase1a_financial_foundation.js`, `tests/test_neon_phase1a.js`, and `tests/test_staff_attendance_qa.js` (not executed against Neon).

Evidence classification strictly distinguishes **Verified source-code finding**, **Inferred risk**, and **Unverified runtime behaviour**.

---

## 4. Workforce Master-Data Findings

- **Finding ID:** `WF-A1-01` | **Severity:** `HIGH` | **Status:** Verified source-code finding
  - **Location:** `migrations/001_brd_schema.sql:150`, `036_add_staff_designation_and_hierarchy.sql:5-16`, `045_staff_attendance_and_locations.sql:7-9`; `db/repositories/staffRepo.js:140-340`; `services/adminService.js:1875-2359`
  - **Current Implementation:** `staff` stores a single mutable `status ('Active'|'Inactive')`, `deleted_at`, `joining_date`, `salary_amount`, `weekly_off`, `address`, `documents JSONB`, `designation_id`, `reports_to_id`, `team_name`, and `primary_device_id`. Phone uniqueness is checked in app code (`staffRepo.findByPhone` / `adminService.saveStaffMember`) and schema.
  - **Expected Behaviour (§4.1, §9.1):** Canonical employee identity with full employment lifecycle history (joining, resignation, termination, rejoining), city/business-unit assignment (`business_unit_id` / `city_id`), and preservation of historical effective attributes.
  - **Gap / Defect:**
    1. **Zero Multi-City / BU Scoping on Staff:** `staff` has no `business_unit_id`, `city_id`, or `zone_id` columns; staff cannot be isolated per city (`Task 02 §10`).
    2. **No Employment History / Rejoining Model:** Only boolean `is_active` + `status ('Active'|'Inactive')` + `deleted_at` exist; resignation/termination reasons, exit dates, and rejoining episodes are unrepresented.
    3. **Missing Salary Field in Admin V2 UI:** Legacy `public/js/app.js:7878, 8012` supported `editStaffSalary`, whereas active Admin V2 (`public/admin-v2/js/v2-staff.js:1734-1857`) sends `email`, `dateOfJoining`, `weeklyOff`, capabilities, hierarchy, and PIN—omitting `salary` and `address` completely. `email` itself is discarded before DB write because `staff` has no `email` column (`staffRepo.createStaff`/`updateStaff` never write `email`).
    4. **Audit Actor Loss:** `server.js:4738, 4786, 4895, 5194, 5334, 5373` pass hardcoded `'admin'` instead of `adminSess.username` to `adminService` staff mutations.

---

## 5. Roles and Permissions Findings

- **Finding ID:** `WF-A2-01` | **Severity:** `HIGH` | **Status:** Verified source-code finding *(Cross-ref Task 03 S-01, S-02, S-05, S-07, S-09)*
  - **Location:** `services/adminService.js:40-59, 4390-4472`; `services/staffCapabilityService.js:1-211`; `db/repositories/paymentsRepo.js:156-178`
  - **Current Implementation:**
    - **Staff Capabilities (`staffCapabilityService.js`):** Clean, fail-closed boolean enforcement for `can_dcc`, `can_car_wash`, `can_solar`, `can_detailing` in canonical assignment/booking paths (`adminService.saveStaffMember` even prevents supervisory promotion if cleaner holds active workload and forces the 4 capabilities to `false` for `'supervisor'`).
    - **Staff Designations & Reporting Stub (`adminService.js:40-59`):** `staffDesignationService` is a hardcoded inline object with only `['cleaner', 'supervisor']`; `validateReportingRelationship` always returns `true`; `saveDesignation` and `deleteDesignation` are no-ops returning success without database persistence!
    - **Admin RBAC:** `paymentsRepo.checkAdminBusinessUnitAccess` checks `user_business_unit_access` only inside `getFinanceBootstrap`, `getPayments`, `getPaymentDetails`, `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `correctOrReversePayment`. Non-finance routes (`saveBusinessUnit`, `saveReceivingAccount`, `reversePaymentAllocation`, staff, bookings, customers, attendance) do not enforce BU or role-level RBAC.
  - **Gap / Defect:** Customer PII (`GET /api/customers` — Task 03 `S-02`) and other vehicles (`offlineSyncService` — Task 03 `S-01`) remain exposed to staff due to missing API resource guards; supervisory staff do not have separate Admin/Supervisor portal RBAC (`isSupervisory` is informational only in Admin V2); designation management UI (`saveDesignation`/`deleteDesignation`) is backed by a stub.

---

## 6. Attendance and Leave Findings

- **Finding ID:** `WF-A4-01` | **Severity:** `HIGH` | **Status:** Verified source-code finding
  - **Location:** `migrations/045_staff_attendance_and_locations.sql:11-76`; `services/staffAttendanceService.js:15-228`; `db/repositories/staffAttendanceRepo.js:13-411`; `server.js:3855-4032`; `public/admin-v2/js/v2-staff-attendance.js:411-455`; `public/admin-v2/js/v2-staff.js:761-763, 865-889, 1325-1330`
  - **Current Implementation:**
    - **Punching (`recordCheckIn`/`recordCheckOut`):** Records live camera selfie URL (`uploadToCloudinary`), GPS lat/lng/accuracy, Haversine geofence status (`inside`/`outside`/`not_configured`), and `primary_device_id` auto-binding / mismatch detection on `UNIQUE (staff_id, attendance_date)` in `staff_attendance_logs`. Staff portal queues offline punches in local storage (`public/js/staff-attendance.js:109-125`).
    - **Admin Status Overrides (`adminUpdateAttendanceStatus`):** Upserts `status` among `'present' | 'half_day' | 'absent' | 'on_leave' | 'weekly_off'` with a single `admin_note` and `updated_by`.
  - **Gap / Defect:**
    1. **Silent Destruction of Leave Tab & Misleading Quick Action (`v2-staff.js:762, 865-888, 1328`):** The header comment promises 5 tabs including `Performance` and `Leave`, yet `switchDetailTab` silently redirects both to `'overview'`. Worse, quick action button `v2StaffQaMarkLeave` ("Mark Leave") calls `toggleStaffStatus(s)`, which deactivates the staff account (`is_active = false`, revoking their portal session!) instead of recording leave!
    2. **No Leave Request/Approval/Balance Workflow:** Staff cannot apply for leave; there is no `leave_requests`, `leave_types` (paid vs unpaid), `leave_balances`, `holidays`, or `weekly_off_roster` table. `staff.weekly_off` is an un-validated text string on the staff profile, never reconciled against `staff_attendance_logs` or `dcc_daily_jobs`.
    3. **Attendance Override Status Conflict (`staffAttendanceRepo.js:242, 309-322`):** If Admin marks a day `'weekly_off'` or `'half_day'` and staff punches in (`recordCheckIn`), `ON CONFLICT` only transitions `'absent'` or `'on_leave'` to `'present'`, leaving `status = 'weekly_off'`/`'half_day'` alongside active `checkin_at`. Conversely, checking out without checking in (`recordCheckOut:304`) inserts `status = 'present'` with `checkin_at = NULL`, and repeated check-outs silently overwrite prior checkout timestamps/photos without audit history.
    4. **Mutable Attendance Corrections Without Audit Trail:** `updateAttendanceStatus` overwrites `status`, `admin_note`, and `updated_by` in place on `staff_attendance_logs` with zero `audit_logs` entry or before/after snapshot; `COALESCE(EXCLUDED.admin_note, public.staff_attendance_logs.admin_note)` retains stale prior notes when none is supplied. Manual attendance status entry in UI uses browser `window.prompt()` (`v2-staff-attendance.js:414-418`).
    5. **Missing Check-In Location Enforcement & CSRF (`server.js:3957-4032`):** Attendance admin mutations sit outside `adminProtectedActions` CSRF check (Task 03 `S-03`), and `staff.joining_date` / `is_active` are never checked when querying or marking attendance.

---

## 7. Assignment Findings

- **Finding ID:** `WF-A3-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Cross-ref Task 04 DOM-C-02, DOM-D-03; Task 03 S-01, S-14)*
  - **Location:** `services/bookingService.js:1781-1835`; `services/adminService.js:2300-2359` (`deleteStaffMember`); `migrations/001_brd_schema.sql` (`service_jobs`, `dcc_daily_jobs`, `routes`)
  - **Current Implementation:** Single-column assignment via `bookings.assigned_dcc_staff_id`, `routes.staff_id`, and `service_jobs.assigned_staff_id`.
  - **Gap / Defect:**
    - Reassigning a booking, route, or pending job overwrites `assigned_staff_id` / `routes.staff_id` without a canonical `staff_assignment_history` or temporary-substitution table (though `dcc_daily_jobs` preserves per-date `staff_id` rows once generated, route/booking-level temporary relief and leave-overlap warnings are absent).
    - `staff_attendance_logs` (`on_leave`, `absent`, `weekly_off`) is never checked when assigning `service_jobs` or DCC routes; leaving-staff `deleteStaffMember` (`adminService.js:2315-2327`) nulls `assigned_staff_id` only for `'assigned','enrolled'` jobs (not `'scheduled'`/`'in_progress'`) and nulls `routes.staff_id` without re-routing alerts.
    - Completed job attribution can still be spoofed in `offlineSyncService` (`S-01`: no `assigned_staff_id`/capability validation on `vehicleId` sync) and unguarded `recordDailyCleanWithPhoto` (`S-14`).

---

## 8. Training and KYC Findings

- **Finding ID:** `WF-A6-01` | **Severity:** `HIGH` | **Status:** Verified source-code finding *(Training absent)*
  - **Location:** `migrations/045_staff_attendance_and_locations.sql:34`, `db/repositories/staffAttendanceRepo.js:395`
  - **Current Implementation:** Zero training tables, services, UI screens, or training attendance statuses exist. `staff_attendance_logs_status_check` allows only `('present', 'half_day', 'absent', 'on_leave', 'weekly_off')`.
  - **Gap / Defect:** Cannot record onboarding/skill training periods, training attendance, training stipends/compensation, or restrict capability eligibility during training.

- **Finding ID:** `WF-A7-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Cross-ref Task 03 S-08)*
  - **Location:** `server.js:2494-2510, 5026-5030, 5086-5169, 5213-5228, 5263-5272`; `services/adminService.js:1950-1965, 2194`; `public/admin-v2/js/v2-staff.js:1734-1857`
  - **Current Implementation:** `server.js` parses `email`, `aadharNumber`, `panNumber`, `drivingLicenseNumber` and uploads 5 KYC document images (`aadharFront`, `aadharBack`, `bankPassbook`, `panCard`, `drivingLicense`) via `uploadToCloudinary(...)` (`5095-5169`).
  - **Gap / Defect:**
    1. **Silent Data Loss in PostgreSQL:** At `server.js:5213-5228`, `adminService.saveStaffMember(...)` is invoked **without** passing `documents`, `aadharNumber`, `panNumber`, `drivingLicenseNumber`, or `email`! PostgreSQL stores `documents = '{}'` (`adminService.js:2194`), while those fields are only written to the legacy local `appState` object (`5263-5272`). Meanwhile, active Admin V2 (`v2-staff.js`) does not collect KYC numbers or upload KYC files at all.
    2. **Security & Validation Gaps:** `uploadToCloudinary` performs zero MIME whitelist, file-size enforcement, or magic-byte check; local fallback writes files to disk and `GET /uploads/:filename` (`server.js:2494-2510`) serves them **unauthenticated**—exposing sensitive staff Aadhaar/PAN/bank passbook images if Cloudinary fallback triggers (`S-08`).

---

## 9. Compensation and Payroll Findings

- **Finding ID:** `WF-B1-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Complete functional absence)*
  - **Location:** Repository-wide (`migrations/001`, `033`, `045`; `db/repositories/staffRepo.js:33, 145-146, 290-293`; `services/staffPortalService.js:321`; `public/admin-v2/js/v2-staff.js`)
  - **Current Implementation:** Only a single mutable scalar column `staff.salary_amount NUMERIC(10,2)` exists in PostgreSQL. It is displayed read-only on `public/js/staff-portal.js:400-403` and legacy `public/js/app.js:5629, 7878`. It is **missing** from `getStaffList` rendering/editing in `v2-staff.js` and has zero computation behind it.
  - **Expected Behaviour (§9.2):** Support for fixed monthly salary, per-completed-job, per-cleaned-car, fixed salary + incentives, deductions, advances, joining-date pro-rata attendance/leave/weekly-off/holiday/training rules, effective-dated rate history, immutable payroll runs, partial/full settlements, and disbursements.
  - **Gap / Defect:**
    - `NOT IMPLEMENTED`: No `staff_compensation_configs` (effective-dated models: monthly, per-job, per-car, hybrid), no `payroll_runs` / `payroll_items`, no double-counting guards on completed `service_jobs` / `dcc_daily_jobs`, no `staff_advances` / `staff_advance_repayments`, no `staff_deductions`, and no salary settlement disbursements. Updating `staff.salary_amount` mutates the sole scalar in place without effective date or audit history of historical salary rates.

---

## 10. Fuel and Expense Findings

- **Finding ID:** `WF-F1-01` | **Severity:** `HIGH` | **Status:** Verified source-code finding *(Complete functional absence)*
  - **Location:** Repository-wide `Select-String` across `server.js`, `services/*.js`, `db/**/*.js`, `migrations/*.sql`, `public/**/*.js`
  - **Current Implementation:** Zero tables, APIs, services, or UI fields exist for fuel allowances (km-based or fixed), odometer/distance capture, travel reimbursements, approval workflows, or company operating expenses.
  - **Gap / Defect:** `NOT IMPLEMENTED` against Version 1.2 requirements for both kilometre-based and fixed fuel/travel allowances and operating expense reporting.

---

## 11. Invoice and GST Findings

- **Finding ID:** `FIN-C1-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Confirms Task 02 §5.H)*
  - **Location:** `migrations/042_phase1a_financial_foundation.sql` (comments/placeholders only); `services/homepageConfigService.js:27-31, 202-206`; `public/js/home.js:1142, 1172`; `db/repositories/paymentsRepo.js:115-132`
  - **Current Implementation:**
    - Public website (`public/js/home.js:1142, 1172`) states *"Applicable 18% GST is added at billing. Official GST invoices are provided"* and `homepage_settings.gst_percent` stores `18`. `payment_allocations` includes a nullable placeholder column `invoice_id UUID NULL` (`042:153`) with **no foreign key** because no `invoices` table exists (`FIN-C1-01`).
    - `document_sequences` (`042:56`) supports `doc_type` sequences (`receipt` implemented at `paymentsRepo.js:115-132`), while `business_units` stores `gstin`, `state_name`, `state_code`, `legal_entity_name` (`042:21-29`).
  - **Gap / Defect:**
    - `NOT IMPLEMENTED`: No `invoices`, `invoice_lines`, `invoice_taxes`, `tax_policies`, `hsn_sac_codes`, `credit_notes`, or `debit_notes` tables exist; zero CGST/SGST vs IGST place-of-supply calculations exist; zero advance vs post-completion vs periodic invoicing engine exists; `invoice_id` in `payment_allocations` is an unlinked nullable UUID; `bookings.total_amount` does not snapshottedly separate taxable value vs GST vs discount.
    - Note alignment nuance: Whereas `public/js/home.js` asserts GST-exclusive pricing (+18% GST), bookings/payments currently collect flat `total_amount` with no GST breakdown or tax invoice document issued.

---

## 12. Payment Ledger Findings

- **Finding ID:** `FIN-D1-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Core ledger strong; bypassed by booking & cancellation mutations)*
  - **Location:** `migrations/042_phase1a_financial_foundation.sql:65-355`; `migrations/044_phase1a_closure_fixes.sql:1-39`; `db/repositories/paymentsRepo.js:1-464`; `services/paymentService.js:1-401`; `services/bookingService.js:1675-1717`; `server.js:8405-8418, 8703, 8825-9048`
  - **What Works Well:**
    - `payments` (`042:65-96`) is protected by BEFORE UPDATE/DELETE trigger `fn_prevent_payments_mutation` allowing ONLY `verification_status` changes via controlled lifecycle transitions (`042:243-267`).
    - `payment_verification_events` & `payment_correction_events` are append-only (`fn_prevent_append_only_mutation`, `042:269-277`).
    - `v_payments_effective` (`042:182-227`) projects latest non-destructive account reclassifications and date corrections cleanly without mutating original payment rows, and computes `allocated_amount` + `unallocated_credit_amount`.
    - `paymentService.recordPayment` supports `idempotencyKey`, validates active BU-matching receiving account, allocates FY receipt numbers (`RCPT`), records `'confirmed'` (admin) or `'pending_verification'` (staff).
  - **Critical Deficiencies & Competing Sources of Truth:**
    1. **Direct Booking Payment Mutations Bypassing Ledger (`server.js:8405-8418, 8703`; `bookingsRepo.js:389, 465-472`; `v2-bookings.js:3072, 4648`; `v2-customers.js:2115`):** `createBooking` and `updateBooking` STILL accept `paymentStatus = 'paid' | 'partial' | 'unpaid'` directly from the frontend! Setting `paymentStatus = 'paid'` via `createBooking`/`updateBooking` updates `bookings.payment_status = 'paid'` **without** touching `payments`, `payment_allocations`, `paid_amount`, or `due_amount`—creating phantom "paid" bookings with zero receipts and `due_amount = total_amount`.
    2. **`cancelAndSettleCentralBooking` Ledger Bypass (`bookingService.js:1679-1717`):** `prorata_paid` sets `bookings.total_amount = parsedSettled` and `bookings.payment_status = 'paid'` **without** inserting a payment/allocation; `waive` sets `totalAmount = 0` and `paymentStatus = 'unpaid'` without updating `paid_amount`/`due_amount`, checking existing confirmed allocations, or generating a credit note/refund!
    3. **Legacy Unverified Recalculation Guard Subtlety (`paymentsRepo.js:376-378`):** If a booking was marked `historical_classification = 'legacy_unverified'` and has 0 confirmed allocations, `recalculateBookingPaymentSummary` returns early; once *any* partial confirmed payment (e.g. Rs 100 on Rs 2,000) arrives, `historical_classification` flips to `'verified'`, wiping the historical legacy exclusion and suddenly treating the balance as fresh collectible `due_amount` without customer credit accounting.
    4. **Staff Collection Path Orphaned in UI:** Although `server.js:8938-8953` permits `staffSess` on `recordPayment` (forcing `isStaffCollection: true`, `verificationStatus: 'pending_verification'`), `public/js/staff-portal.js` has **zero calls** to `recordPayment`, `getFinanceBootstrap`, or any payment submission action, and `paymentService.recordPayment` leaves `customer_id`/`business_unit_id` BU-scoping unchecked for staff (plus `staff` table lacks `business_unit_id`).
    5. **Missing Audit & Payment Proof:** `payments` has no `proof_url` / attachment column despite manual transfer/UPI proof expectations (`D.2`). Also `paymentsRepo.insertPayment` hardcodes `'INR'`.

---

## 13. Payment Allocation & Outstanding Dues Findings

- **Finding ID:** `FIN-D3-01` | **Severity:** `HIGH` | **Status:** Verified source-code finding
  - **Location:** `services/paymentService.js:216-314`; `db/repositories/paymentsRepo.js:244-263, 360-402`; `migrations/042_phase1a_financial_foundation.sql:279-307`; `migrations/044_phase1a_closure_fixes.sql:1-39`; `server.js:9009-9025`
  - **Verified Behaviour:**
    - Supports 1:N payments↔bookings (`payment_allocations`), partial payments, advance/unallocated customer credit (`unallocated_credit_amount`), allocation reversal (`reverseAllocation`), and `correctOrReversePayment` reversing active allocations upon `false_confirmation_reversal`/`bank_upi_bounce`/`data_entry_reversal`.
    - `fn_validate_payment_allocation` (`042` + `044`) atomically locks the `payments` row (`FOR UPDATE`) inside Postgres and rejects cross-customer, cross-BU (`b_rec.business_unit_id <> p_rec.business_unit_id`), non-confirmed, or over-allocated amounts.
  - **Gaps & Defects:**
    1. **Cross-BU Authorization Bypass on `reversePaymentAllocation` (`server.js:9009-9025`):** Unlike `getPaymentDetails`, `allocatePayment`, and `correctOrReversePayment`, `reversePaymentAllocation` does NOT check `repos.payments.checkAdminBusinessUnitAccess(adminSess, ...)`, enabling a BU-restricted admin to reverse allocations of another city/BU (`Task 03 S-07`).
    2. **Zero Allocation Guard When `booking.business_unit_id` Is NULL (`044:22`):** `fn_validate_payment_allocation` only checks `IF b_rec.business_unit_id IS NOT NULL AND b_rec.business_unit_id <> p_rec.business_unit_id`. If a booking was created without `business_unit_id` (`bookings.business_unit_id` is nullable / `bookingsRepo.createBooking:370-375` does not even set `business_unit_id`, relying only on column default!), cross-BU allocation checks can slip if default BU matches or differs.
    3. **Outstanding Dues Divergence & Overpayment Blind Spot:** Customer/booking dues cannot cleanly offset **unallocated customer credit** against open bookings automatically, nor is there an **AR ageing** report (`0-30 / 31-60 / 61+ days`), nor any customer-facing payment/due ledger. When `confirmedPaid > totalAmt`, `recalculateBookingPaymentSummary` sets `payment_status = 'overpaid'` and clamps `due_amount = 0`, leaving excess inside `allocated_amount` without triggering a refund liability or unallocated credit transfer.
    4. **Audit Reversal Error Swallowing (`paymentService.js:135, 208, 277, 308, 387`):** Every `.logChange(...).catch(() => null)` silently ignores audit-insert failures inside financial transactions.

---

## 14. Refund and Receiving-Account Findings

- **Finding ID:** `FIN-D5-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Refunds absent; BU/CSRF gap on accounts)*
  - **Location:** `services/bookingService.js:1637-1778`; `server.js:259, 8825-8876`; `db/repositories/paymentsRepo.js:58-113`
  - **Current Implementation:**
    - `server.js:259` and `public/js/home.js:1203-1209` mention `'refunded'` / `'refund_pending'` / 7-day pro-rata refunds.
    - `receiving_accounts` (`cash`, `bank`, `upi`) is well-modeled per `business_unit_id` (`042:38-54`, `paymentsRepo.js:58-113`).
  - **Gaps & Defects:**
    1. **No Canonical Refund Model (`NOT IMPLEMENTED`):** Zero `refunds` / `refund_requests` / outbound disbursement tables or services exist. A reversed payment (`status = 'reversed'`) only deletes/reverses inbound collection status (`bounce`/`data_entry_reversal`); there is **no way** to record returning money to a customer from a confirmed cash/UPI receipt!
    2. **Unprotected `saveBusinessUnit` & `saveReceivingAccount` (`server.js:8825-8876`):** No `superadmin` role check, no `checkAdminBusinessUnitAccess`, no CSRF validation (`S-03`, `S-07`), and no `audit_logs` record on modifying bank accounts / UPI IDs / `is_active` / `is_default`.
    3. **Receiving-Account Destructive Mutation Risk (`paymentsRepo.js:97-105`):** Editing an existing receiving account updates `name`, `account_type`, `account_identifier`, `ifsc_code`, and `upi_id` **in place**, altering the historical metadata displayed on old receipts/views (`v_payments_effective` joins `receiving_accounts` live by ID at `042:215-216` without snapshotting bank/UPI details onto `payments`!).

---

## 15. Discounts, Coupons and Additional Charges Findings

- **Finding ID:** `FIN-E1-01` | **Severity:** `HIGH` | **Status:** Verified source-code finding
  - **Location:** `services/homepageConfigService.js:104-140, 208-209, 270-274`; `db/repositories/bookingsRepo.js:400-416`; `server.js:8677`; `services/bookingService.js`
  - **Current Implementation:**
    - `homepage_settings` / `homepageConfigService.js` stores `offers_json` and `coupons_json` (`CWPFIRST300`, `MULTICAR15`, `SOLARDETAIL50`) for promotional display on `public/js/home.js:1036` (which simply opens a WhatsApp deep-link).
    - `booking_addons` stores add-on `unit_price` (accepting client-supplied `unitPrice` at `bookingsRepo.js:405`—Task 03 `S-06`).
  - **Gaps & Defects:**
    - `NOT IMPLEMENTED`: Zero backend coupon/discount validation, expiry, usage-limit, customer/service/BU eligibility, stacking rules, `discount_amount` storage, or manual-discount approval workflow exists.
    - `NOT IMPLEMENTED`: Zero structured model for post-booking additional charges (material charges, travel charges, revisit charges, cancellation fee line items, late payment fees). Manual price negotiation/adjustments can only overwrite `bookings.total_amount` directly (`server.js:8410-8418`), destroying original price snapshots.

---

## 16. Financial Reporting Findings

- **Finding ID:** `FIN-F1-01` | **Severity:** `HIGH` | **Status:** Verified source-code finding
  - **Location:** `services/adminService.js:4473-4564` (`getDashboardSummary`); `server.js:7071-7111`; `db/repositories/paymentsRepo.js:404-437` (`getFinanceKpis`); `public/admin-v2/js/v2-payments.js:83-94`
  - **Current Implementation:** Two disconnected KPI paths exist (`getDashboardSummary` vs `getFinanceKpis`), plus a local JSON fallback (`server.js:7079-7105`).
  - **Gaps & Defects:**
    1. **Active Metric Conflict (`unpaidBookingsAmount` vs `active_dues_amount`):** `getDashboardSummary` (`adminService.js:4496-4499`) sums `total_amount` on all active `'unpaid'` and `'partial'` bookings—overstating dues whenever a booking has a partial payment (`due_amount < total_amount`)—while `getFinanceKpis` (`paymentsRepo.js:426`) sums `due_amount`.
    2. **Booked Value Mislabelled as Revenue & Local Fallback Divergence:** `todayBookingsRevenue` and `completedSpecialRevenueToday` (`adminService.js:4511-4538`) sum mutable `bookings.total_amount` (neither invoiced revenue nor collected cash). Local JSON fallback (`server.js:7088-7098`) zeroes out `expiringRenewals7d`, `todayBookingsRevenue`, `completedSpecialRevenueToday`.
    3. **Missing Financial & Workforce Reports:** No GST/tax collected report, no receiving-account-wise collection summary endpoint (`receiving_accounts` totals aren't aggregated in `getFinanceKpis`), no refund summary, no payroll/advance/fuel/expense P&L report, and `getDashboardSummary` ignores BU filtering entirely.

---

## 17. Cross-Domain Transaction and Security Findings

| Cross-Domain Boundary | Verified Finding / Defect | Cross-Ref IDs |
|---|---|---|
| **Staff Completion ↔ Payroll** | Completed `service_jobs`/`dcc_daily_jobs` are never linked to any payroll ledger; furthermore `S-01`/`S-14` allow staff to complete jobs/cars they weren't assigned or capable of, risking fraudulent earnings once per-job/per-car payroll is built. | Task 03 `S-01`, `S-14`; `WF-B1-01` |
| **Booking Completion / Creation ↔ Ledger** | `createBooking` & `updateBooking` accept arbitrary client `paymentStatus` (`'paid'`) without inserting `payments`/`payment_allocations`. `bookings.payment_status` and `v_payments_effective` are competing truths. | Task 03 `S-06`; `FIN-D1-01` |
| **Booking Cancellation ↔ Refunds & Dues** | `cancelAndSettleCentralBooking` (`bookingService.js:1637-1778`) directly edits `bookings.total_amount` & `payment_status` without creating payments, reversing allocations, issuing credit notes, or recording refunds; `auditLogs.logChange` swallows errors (`.catch(() => null)`). | Task 02 §8.3; Task 04 `DOM-C-03`; `FIN-D1-01`, `FIN-D5-01` |
| **Finance/Attendance Admin Endpoints ↔ CSRF & BU Isolation** | `adminSaveAttendanceLocation`, `adminDeleteAttendanceLocation`, `adminUpdateAttendanceStatus`, `saveBusinessUnit`, `saveReceivingAccount`, `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reversePaymentAllocation`, `correctOrReversePayment` ALL sit outside `server.js:4251` CSRF guard; `reversePaymentAllocation`, `saveBusinessUnit`, `saveReceivingAccount` lack BU/role enforcement; `paymentsRepo.checkAdminBusinessUnitAccess` bypasses BU checks for any non-UUID session ID (`env superadmin`). | Task 03 `S-03`, `S-05`, `S-07` |
| **Workforce Attendance ↔ Assignments** | Reassigning or cancelling staff (`deleteStaffMember`, `rescheduleJob`) does not check `staff_attendance_logs` (`on_leave`/`absent`/`weekly_off`); leaving staff `routes.staff_id` is cleared without reassignment tracking. | Task 04 `DOM-D-03`; `WF-A3-01`, `WF-A4-01` |
| **Staff Master KYC ↔ File Security** | `server.js:5095-5228` uploads KYC files without MIME/size checks (storing unauthenticated `/uploads/*` on local fallback) and omits `documents`/KYC numbers from `adminService.saveStaffMember` call on Neon. | Task 03 `S-08`; `WF-A7-01` |

---

## 18. Critical / High-Risk Findings Summary

| Finding ID | Severity | Area | Concise Evidence Summary |
|---|---|---|---|
| `FIN-C1-01` | `CRITICAL` | Invoicing & GST | Zero `invoices`, `invoice_lines`, `credit_notes`, `tax_policies`, or GST computation exist; `payment_allocations.invoice_id` is an unlinked placeholder despite `home.js` promising official 18% GST invoices. |
| `FIN-D1-01` | `CRITICAL` | Payment Ledger vs Booking | `createBooking`/`updateBooking` (`server.js:8405, 8703`) & `cancelAndSettleCentralBooking` (`bookingService.js:1679-1717`) mutate `bookings.payment_status`/`total_amount` bypassing `payments`/`payment_allocations`/`paid_amount`/`due_amount`. |
| `FIN-D5-01` | `CRITICAL` | Refunds & Receiving Accounts | Zero refund workflow/table exists; `saveBusinessUnit`/`saveReceivingAccount` lack superadmin/BU/CSRF/audit guards; editing `receiving_accounts` in place alters historical receipt account names. |
| `WF-B1-01` | `CRITICAL` | Compensation & Payroll | Only unversioned scalar `staff.salary_amount` exists (and is absent from Admin V2 staff modals); zero payroll runs, per-job/per-car rates, incentives, deductions, or advances exist. |
| `WF-A7-01` | `CRITICAL` | Staff KYC & Upload Security | `server.js:5213-5228` drops all 5 uploaded KYC photo URLs & Aadhaar/PAN/DL numbers before `adminService.saveStaffMember`; `/uploads/*` unauthenticated (`S-08`). |
| `WF-A3-01` | `CRITICAL` | Assignment & Attribution | Single-column assignment without history/substitution model; offline sync (`S-01`) & photo clean (`S-14`) can spoof staff completion attribution. |
| `DOM-SEC-FIN` | `HIGH` | Finance & Attendance API Security | `S-03` (missing CSRF on all Phase 1A finance & attendance admin writes), `S-07` (missing BU check on `reversePaymentAllocation`, `saveBusinessUnit`, `saveReceivingAccount`), `S-09` (`display_pin` + hardcoded `STF01`/`STF02`). |
| `WF-A4-01` | `HIGH` | Attendance & Leave | Leave tab redirects to Overview (`v2-staff.js:762`); Quick Action "Mark Leave" deactivates staff (`1328`); check-in/out conflicts preserve `weekly_off` or overwrite timestamps without audit history; no leave approval/balance model. |
| `WF-F1-01` | `HIGH` | Fuel & Operating Expenses | Zero km-based or fixed fuel allowance, travel claim, or operating expense tracking. |
| `FIN-D3-01` | `HIGH` | Allocations & Overpayments | No automatic credit application, AR ageing, or overpayment->credit/refund transition; `bookings.business_unit_id` nullable check gap (`044:22`); `.catch(() => null)` swallows audit failures. |
| `FIN-E1-01` | `HIGH` | Discounts & Extra Charges | Coupons (`homepageConfigService.js:136`) are promotional text only; no backend validation, limits, or extra charge line-items (material/travel/revisit/late fee). |
| `FIN-F1-01` | `HIGH` | Financial Reporting | `getDashboardSummary` sums `total_amount` on `'partial'` bookings instead of `due_amount`, mislabels booking total as revenue, omits BU scoping, and diverges from `getFinanceKpis`. |
| `WF-A1-01` | `HIGH` | Staff Master Data | No `business_unit_id` on `staff`, no resignation/rejoining history, `email` silently dropped, audit actor hardcoded to `'admin'` in `server.js` staff routes. |
| `WF-A2-01` | `HIGH` | Designations & RBAC | `staffDesignationService` (`adminService.js:50-59`) is an inline no-op stub returning `true` on all hierarchy checks and persisting nothing. |
| `WF-A6-01` | `HIGH` | Staff Training | Zero training records, training attendance status, stipend rules, or capability gating during training. |

---

## 19. Existing Functionality to Retain

- **Phase 1A Financial Ledger Tables & Triggers (`042_phase1a_financial_foundation.sql`, `044_phase1a_closure_fixes.sql`):** `business_units`, `user_business_unit_access`, `receiving_accounts`, `document_sequences`, `payments`, `payment_verification_events`, `payment_correction_events`, `payment_allocations`, `v_payments_effective`, `fn_prevent_payments_mutation`, `fn_prevent_append_only_mutation`, `fn_validate_payment_allocation`.
- **`paymentService.js` & `paymentsRepo.js` Core Methods:** Idempotent `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reverseAllocation`, `correctOrReversePayment`, and `recalculateBookingPaymentSummary`.
- **`staffAttendanceRepo.js` & `staffAttendanceService.js` Core Check-In/Out:** `staff_attendance_locations`, `staff_attendance_logs`, `evaluateGeofence` (Haversine), `primary_device_id` mismatch detection, IST date resolution, `resolveMapsUrl` allowlist.
- **`staffCapabilityService.js`:** Fail-closed 4-boolean capability model (`evaluateStaffEligibility`, `isDccEligible`, `hasServiceCapability`).

---

## 20. Functionality Requiring Refactoring

- **`cancelAndSettleCentralBooking` (`bookingService.js:1637-1778`) & `createBooking`/`updateBooking` (`server.js`, `bookingsRepo.js`):** Remove direct `payment_status`/`total_amount` financial writes; enforce ledger-backed invoices/credit notes/allocations/refunds.
- **Finance & Attendance Routes in `server.js` (`3855–4032`, `4719–5411`, `8800–9048`):** Move inside central router with unified CSRF protection (`S-03`), strict role + BU checks (`S-07`), and `adminSess.username` attribution (eliminate hardcoded `'admin'`).
- **`staffAttendanceRepo.updateAttendanceStatus` & `recordCheckIn`/`recordCheckOut`:** Add immutable attendance revision/audit log table, prevent unauthorized checkout overwrite or stale note retention, reconcile `'weekly_off'` against punches.
- **`v2-staff.js` & `server.js:5020-5230`:** Wire `salary`, `address`, and validated KYC uploads directly into `adminService.saveStaffMember` and PostgreSQL; fix broken `Performance`/`Leave` tabs (`v2-staff.js:762`) and mislabelled "Mark Leave" toggle (`888, 1328`).
- **`getDashboardSummary` (`adminService.js:4473-4564`):** Derive dues from `due_amount` / ledger views, distinguish booked vs invoiced vs collected amounts, and enforce `business_unit_id` filtering.
- **`receiving_accounts` Snapshot Semantics:** Snapshot receiving account name/identifier/type onto `payments` (or receipt metadata) so future account edits never rewrite historical receipt presentation.

---

## 21. Functionality Potentially Requiring Rebuilding

- **`staffDesignationService` (`adminService.js:50-59`):** Replace the inline stub with a real `designations` table, hierarchy validation, and RBAC permission mapping.
- **Invoicing, Tax (GST) & Credit Notes Domain:** Build canonical `invoices`, `invoice_lines`, `tax_policies`, `credit_notes` linked to `payment_allocations.invoice_id` and `document_sequences` (`INV`, `CN`).
- **Refunds & Customer Credit Settlement Workflow:** Build formal `refunds` request/approval/disbursement table backed by append-only events and cash/bank outflow reconciliation.
- **Workforce Leave, Roster, Training, Compensation, Payroll, Advances & Fuel Domains:** Build normalized relational tables and deterministic period-locked calculation/settlement engines from scratch (nothing beyond single scalar `salary_amount` and attendance punch table exists today).
- **Coupon, Discount & Additional Charges Engine:** Build backend discount evaluation rules, usage limits, and additional-charge line items tied cleanly to invoicing.

---

## 22. Legacy Functionality Requiring Deprecation Assessment

- **Legacy `public/js/app.js` Staff & Finance UI paths:** Including `editStaffSalary` (`app.js:7878, 8012`) and legacy booking/payment status shortcuts not synced with Admin V2 (`v2-payments.js`, `v2-staff.js`).
- **Local `appState` Fallback Storage for Staff KYC & `getDashboardSummary` (`server.js:5263-5272, 7079-7105`):** Holds KYC fields omitted from PostgreSQL and inconsistent KPI sums when Neon is unavailable.
- **`staff_auth.display_pin` Plaintext Column & Hardcoded `STF01`/`STF02` Fallbacks (`server.js:4868-4877`, `adminService.js:1798-1806`):** Replace `revealStaffPin` with reset-only flows (`S-09`).
- **Promotional-Only `homepage_settings.coupons_json` (`homepageConfigService.js:136-140`):** Either migrate into canonical coupon/offer tables or clearly scope as static marketing copy until the backend discount engine exists.

---

## 23. Test Coverage Gaps

Inspected read-only (NOT executed):
1. **`tests/test_phase1a_financial_foundation.js` (lines 1–285):** Covers 14 integration assertions against a live dev DB (immutability triggers, account reclassification, allocations, idempotency keys, concurrent allocation race, `checkAdminBusinessUnitAccess`, and `audit_logs`).
   - **Critical Gaps:** Does **not** test HTTP endpoints in `server.js` (so it missed missing CSRF `S-03`, missing BU checks on `reversePaymentAllocation`/`saveBusinessUnit`/`saveReceivingAccount` `S-07`), does **not** test `cancelAndSettleCentralBooking` vs subledger consistency, does **not** test `getDashboardSummary` vs `getFinanceKpis`, and covers zero invoice/GST/refund/payroll paths.
2. **`tests/test_neon_phase1a.js` (lines 1–44):** Connectivity and table-count health check only.
3. **`tests/test_staff_attendance_qa.js` (lines 1–124):** Unit tests `evaluateGeofence` (`checkin`/`checkout`), `extractCoordsFromMapsUrl`, and mocked `designation_id` column selection.
   - **Critical Gaps:** Zero HTTP/DB integration tests for `recordCheckIn`/`recordCheckOut`, `adminUpdateAttendanceStatus`, device mismatch locking, KYC upload persistence, `saveStaffMember` drops, or Admin V2 modal submissions.
4. **Zero Tests Exist For:** Payroll, salary, advances, fuel/expenses, leave management, training, invoices, GST, refunds, coupons/discounts, or additional charges.

---

## 24. Recommended Remediation Order

1. **Immediate Security & Integrity Stabilization (Phase 1 Completion):**
   - Put all Phase 1A finance (`server.js:8800-9048`) and attendance (`3925-4032`) mutations behind CSRF verification (`S-03`).
   - Enforce `superadmin`/BU authorization + audit logging on `saveBusinessUnit`, `saveReceivingAccount`, `reversePaymentAllocation` (`S-07`), and `staff.business_unit_id` scoping.
   - Stop trusting frontend `paymentStatus` on `createBooking`/`updateBooking` and make `cancelAndSettleCentralBooking` emit proper credit/adjustment records rather than mutating ledger truth silently.
   - Fix `server.js:5213-5228` KYC drop + `/uploads/*` auth/MIME validation (`S-08`), replace hardcoded `'admin'` actors, remove `display_pin` / hardcoded PINs (`S-09`), and fix `v2-staff.js` Mislabelled "Mark Leave" toggle.
2. **Core Financial Domain Completion (Invoicing, GST, Refunds & Discounts):**
   - Introduce `invoices`, `invoice_lines`, `tax_policies`, `credit_notes`, and link `payment_allocations.invoice_id` cleanly.
   - Implement canonical `refunds` ledger & approval workflow, backend `coupons`/`discounts` engine, and `additional_charges` line items.
   - Unify `getDashboardSummary` and `getFinanceKpis` onto canonical invoice/ledger metrics; wire staff collection UI cleanly if authorized by business policy.
3. **Workforce Operations & Payroll Foundation:**
   - Replace `staffDesignationService` stub with real DB RBAC & BU isolation on `staff`; add `staff_employment_history`, `staff_assignment_history`, `attendance_audit_logs`, `leave_requests`/`balances`, `weekly_off_roster`, and `staff_trainings`.
   - Implement effective-dated compensation configurations, advances/deductions, km/fixed fuel claims, and period-locked payroll runs + settlement disbursements.

---

## 25. Open Business Decisions

1. **Invoicing Timing & GST Applicability:** Confirm GST registration effective state/date, HSN/SAC codes per service (`car_washing`, `dcc`, `solar_cleaning`, `detailing`), whether published consumer prices remain GST-exclusive (+18%) or include GST-inclusive retail plans (`home.js:1142`), and exact trigger rules for advance vs post-completion vs periodic invoicing.
2. **Legacy `'legacy_unverified'` Transition Policy:** Define accounting treatment when a partial payment arrives on a pre-Phase-1A booking marked `'legacy_unverified'`.
3. **Refund Policy & Approval Thresholds:** Confirm pro-rata DCC cancellation formula (`home.js:1203` fixed Rs 100/visit vs `bookingService.computeProRataSettlement` `totalAmount/planDays`), cancellation charges, and refund approval hierarchy.
4. **Staff Cash Collection Empowerment:** Decide whether field staff should actually collect and submit cash/UPI payments in `staff-portal.js` (`pending_verification` flow exists in backend `recordPayment` but is unwired in UI) or whether collections remain Admin-only.
5. **Compensation, Leave & Fuel Policies:** Define paid/unpaid leave quotas, training-day pay rules, weekly-off override incentives, per-car/per-job eligibility criteria, and per-km vs fixed fuel allowance caps.
6. **Payment Gateway (Future Phase 15):** Gateway provider, settlement reconciliation cadence, and fee absorption remain deferred and **not authorized** now.

---

## 26. Runtime Limitations & Unverified Assumptions

- **Live Database Contents (`UNVERIFIED`):** Because read-only rules forbade connecting to or mutating production data, live Neon row counts of `payments`, `payment_allocations`, `bookings.historical_classification = 'legacy_unverified'`, `staff.documents`, or active `staff_attendance_logs` were not inspected.
- **Unexecuted Test Suites (`UNVERIFIED` runtime):** `tests/test_phase1a_financial_foundation.js`, `tests/test_neon_phase1a.js`, and `tests/test_staff_attendance_qa.js` were inspected statically; they were **not** executed so no runtime pass/fail is claimed.
- **Legacy vs Admin V2 UI Runtime Behaviour (`UNVERIFIED`):** Browser/Playwright execution was excluded per Task 05 protocol; UI findings rest on complete JS/HTML source inspection.

---

## Workflow Traceability Matrix

| Workflow | Frontend | API / Action | Handler (`server.js`) | Service | Repository | Tables | Status |
|---|---|---|---|---|---|---|---|
| **Staff Create / Edit & KYC** | `v2-staff.js`: `submitAddStaff`, `submitEditStaff` *(no KYC/salary inputs)* | `POST /api` `saveStaffMember` | `server.js:5020-5318` *(uploads KYC, drops args at `5213`)* | `adminService.saveStaffMember` (`1947-2298`) | `staffRepo.createStaff`/`updateStaff`, `staffAuthRepo` | `staff`, `staff_auth`, `audit_logs` | `PARTIALLY IMPLEMENTED` (KYC lost on Neon; no BU/history) |
| **Staff Designations** | `v2-staff.js` dropdowns | `getDesignationsList`, `saveDesignation`, `deleteDesignation` | Via admin handlers | `adminService.js:50-59, 4390-4465` (`staffDesignationService` stub) | None | None | `NOT IMPLEMENTED` (stub) |
| **Staff Check-In / Check-Out** | `public/js/staff-attendance.js:478` | `submitStaffCheckIn`, `submitStaffCheckOut` | `server.js:3872-3923` | `staffAttendanceService.submitStaffCheckIn`/`Out` (`34-126`) | `staffAttendanceRepo.recordCheckIn`/`Out` (`204-344`) | `staff_attendance_logs`, `staff_attendance_locations`, `staff` | `IMPLEMENTED` *(checkout overwrite & status gaps)* |
| **Admin Attendance & Leave Override** | `v2-staff-attendance.js:411-455`; `v2-staff.js:888` *(miswired toggle)* | `adminUpdateAttendanceStatus`, `toggleStaffActive` | `server.js:4011-4032, 5320-5355` *(no CSRF on attendance)* | `staffAttendanceService.adminUpdateAttendanceStatus` (`210-228`), `adminService.toggleStaffActive` | `staffAttendanceRepo.updateAttendanceStatus` (`385-411`) | `staff_attendance_logs` | `PARTIALLY IMPLEMENTED` *(no leave workflow or audit history)* |
| **Staff Compensation / Payroll / Advances / Fuel** | Legacy `app.js:7878` (`editStaffSalary` only) | None | None | None | `staffRepo` (`salary_amount` scalar only) | `staff.salary_amount` only | `NOT IMPLEMENTED` |
| **Manual Payment Recording** | `v2-payments.js:227` (`recordPayment`); *none in `staff-portal.js`* | `recordPayment` | `server.js:8935-8961` *(no CSRF)* | `paymentService.recordPayment` (`20-145`) | `paymentsRepo.insertPayment`, `allocateDocumentNumber` | `payments`, `payment_verification_events`, `document_sequences`, `audit_logs` | `IMPLEMENTED` *(UI missing for staff collection; CSRF gap)* |
| **Staff Payment Verification** | `v2-payments.js:363, 369` | `verifyStaffPayment` | `server.js:8963-8984` *(no CSRF)* | `paymentService.verifyStaffPayment` (`147-214`) | `paymentsRepo.updatePaymentVerificationStatus`, `insertVerificationEvent` | `payments`, `payment_verification_events`, `payment_correction_events` | `IMPLEMENTED` *(CSRF gap)* |
| **Payment Allocation & Reversal** | `v2-payments.js:348, 358` | `allocatePayment`, `reversePaymentAllocation` | `server.js:8986-9025` *(no BU check on reverse; no CSRF)* | `paymentService.allocatePayment`, `reverseAllocation` (`216-314`) | `paymentsRepo.insertAllocation`, `reverseAllocation`, `recalculateBookingPaymentSummary` | `payment_allocations`, `bookings` | `PARTIALLY IMPLEMENTED` (`S-07` BU bypass on reverse; `S-03`) |
| **Payment Correction / Reversal** | `v2-payments.js:387` | `correctOrReversePayment` | `server.js:9027-9048` *(no CSRF)* | `paymentService.correctOrReversePayment` (`316-393`) | `paymentsRepo.insertCorrectionEvent`, `reverseAllocation` | `payment_correction_events`, `payment_allocations`, `payments`, `bookings` | `IMPLEMENTED` *(no outbound refund; CSRF gap)* |
| **Receiving Accounts & BUs** | Read-only dropdowns in `v2-payments.js` | `getFinanceBootstrap`, `saveBusinessUnit`, `saveReceivingAccount` | `server.js:8800-8876` *(no role/BU/CSRF/audit on saves)* | None (direct repo call) | `paymentsRepo.saveBusinessUnit`, `saveReceivingAccount` | `business_units`, `receiving_accounts` | `PARTIALLY IMPLEMENTED` *(unprotected saves; live edits alter old receipt views)* |
| **Booking Cancel & Pro-Rata Settle** | `v2-bookings.js` cancel modal | `cancelCentralBooking` | `server.js` -> `bookingService` | `bookingService.cancelAndSettleCentralBooking` (`1637-1778`) | `bookingsRepo.updateBooking` | `bookings`, `audit_logs` | `CONFLICTING IMPLEMENTATION` *(bypasses payment ledger)* |
| **Invoicing, GST, Refunds, Coupons** | `home.js` static copy only | None (`getHomepageConfig` only for static rates/coupons) | `server.js:2757-2767` | `homepageConfigService.js` (`gst`, `coupons` static JSON) | None | `homepage_settings` only (`payment_allocations.invoice_id` unused) | `NOT IMPLEMENTED` |
| **Financial KPI Reporting** | `v2-payments.js:83`, Admin Overview | `getFinanceBootstrap`, `getDashboardSummary` | `server.js:7070-7111, 8800-8823` | `adminService.getDashboardSummary` (`4473-4564`) | `paymentsRepo.getFinanceKpis` (`404-437`) | `v_payments_effective`, `bookings`, `service_jobs` | `CONFLICTING IMPLEMENTATION` *(dues/revenue logic diverges)* |

---

## Compliance Matrix

| Requirement (Version 1.2 SOT) | Source of Truth Ref | Implementation Evidence | Status | Gap | Finding ID |
|---|---|---|---|---|---|
| Canonical staff identity, employment lifecycle & city/BU isolation | §4.1, §8.1, §9.1 | `migrations/001`, `036`, `045`; `staffRepo.js` | `PARTIALLY IMPLEMENTED` | Missing `business_unit_id`, resignation/termination/rejoining history, `email` column, real actor audit | `WF-A1-01` |
| Staff roles, designations & capability-gated execution | §4.1, §9.1, §12.6 | `staffCapabilityService.js` (real); `adminService.js:50-59` (`staffDesignationService` stub) | `PARTIALLY IMPLEMENTED` | Designation/reporting validator is an unpersisted stub; supervisor RBAC missing; offline sync IDOR (`S-01`) | `WF-A2-01` |
| Assignment history, temporary substitutions & leave overlap checks | §4.1, §9.1 | `service_jobs.assigned_staff_id`, `routes.staff_id`, `bookings.assigned_dcc_staff_id` | `PARTIALLY IMPLEMENTED` | Overwrites overwrite assignment history; no substitution model; no leave-overlap validation | `WF-A3-01` |
| Daily attendance, geofence, device lock, leave & weekly-off management | §9.1, §9.3 | `045`, `staffAttendanceService.js`, `staffAttendanceRepo.js`, `v2-staff-attendance.js`, `v2-staff.js` | `PARTIALLY IMPLEMENTED` | Leave tab disabled (`v2-staff.js:762`); Quick Action deactivates staff (`888`); no leave/weekly-off engine or attendance audit log | `WF-A4-01` |
| Staff training periods, attendance & eligibility gating | §9.1 | No tables, status (`045:34`), services, or UI found | `NOT IMPLEMENTED` | Complete absence of training module and training attendance classification | `WF-A6-01` |
| Staff KYC & secure document storage | §9.1, §12.6 | `server.js:5095-5228`, `2494-2510`; `v2-staff.js` | `PARTIALLY IMPLEMENTED` | `server.js` drops all KYC uploads/numbers before `saveStaffMember`; no MIME check; `/uploads/*` unauthenticated (`S-08`) | `WF-A7-01` |
| Multi-model compensation (monthly, per-job, per-car, incentives), payroll & advances | §9.2 | Only scalar `staff.salary_amount` exists (`001:150`, `staffRepo.js:33`); omitted in `v2-staff.js` | `NOT IMPLEMENTED` | No compensation configs, effective dating, payroll engine, double-count prevention, advances, or deductions | `WF-B1-01` |
| Fuel & travel allowance (km-based & fixed) & operating expenses | §9.2 | Zero tables, APIs, services, or UI fields | `NOT IMPLEMENTED` | Complete absence of fuel/travel claims, approvals, and expense tracking | `WF-F1-01` |
| Canonical GST invoicing, invoice lines, tax rules & credit notes | §7, §8.3, §10.1 | Placeholder `payment_allocations.invoice_id` (`042:153`); `homepage_settings.gst_percent` (`18`); `home.js:1142` | `NOT IMPLEMENTED` | No `invoices`, `invoice_lines`, `tax_policies`, `credit_notes`, HSN/SAC, CGST/SGST/IGST, or billing workflows | `FIN-C1-01` |
| Immutable manual payment ledger (cash, UPI, bank/online transfer) | §10.2, §10.3 | `042`, `044`, `paymentsRepo.js`, `paymentService.js`, `v2-payments.js` | `CONFLICTING IMPLEMENTATION` | Ledger core is strong, **but** `createBooking`/`updateBooking` & `cancelAndSettleCentralBooking` mutate `payment_status`/`total_amount` directly; CSRF gap (`S-03`) | `FIN-D1-01` |
| Payment allocations, partial/advance credit & customer dues | §10.2, §10.3 | `payment_allocations`, `v_payments_effective`, `recalculateBookingPaymentSummary` | `PARTIALLY IMPLEMENTED` | `reversePaymentAllocation` skips BU check (`S-07`); overpayment lacks credit/refund link; no AR ageing; NULL BU gap (`044:22`) | `FIN-D3-01` |
| Canonical refund lifecycle & BU-scoped receiving accounts | §10.2, §10.3 | `receiving_accounts` (`042:38-54`), `paymentsRepo.saveReceivingAccount` | `PARTIALLY IMPLEMENTED` | Zero refund tables/services; `saveBusinessUnit`/`saveReceivingAccount` lack role/BU/CSRF/audit guards; live account edits rewrite old receipt displays | `FIN-D5-01` |
| Discounts, coupon validation & additional service/material/cancellation charges | §6, §10 | `homepageConfigService.js:136-140` (`coupons_json`); `booking_addons` | `NOT IMPLEMENTED` | Coupons are static UI text only; no backend validation, limits, or structured extra charges (`S-06` client `unitPrice`) | `FIN-E1-01` |
| Financial reporting & KPI reconciliation across Admin views | §10, §11 | `adminService.getDashboardSummary` (`4473-4564`) vs `paymentsRepo.getFinanceKpis` (`404-437`) | `CONFLICTING IMPLEMENTATION` | Dashboard sums full `total_amount` on `'partial'` bookings, ignores BU filter, mislabels booking totals as revenue, diverges from `getFinanceKpis` | `FIN-F1-01` |
