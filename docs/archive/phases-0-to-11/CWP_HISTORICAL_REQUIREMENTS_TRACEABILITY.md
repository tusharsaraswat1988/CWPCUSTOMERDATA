# CWP Historical Requirements Traceability Matrix

**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Mode:** Read-Only Forensic Audit  
**Authoritative Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_OWNER_DECISION_CLOSURE_REGISTER.md`, `CWP_OWNER_DECISION_STATUS_REGISTER.md`, `docs/architecture/CWP_PHASE_3..9_*.md`, `docs/architecture/CWP_SERVICE_ENTITLEMENT_ENGINE.md`, `docs/reports/CWP_SEE_12_4_SERVICE_SPECIFICATION_GAP_AUDIT.md`, `CWP_SEE_14_REMAINING_GAPS.md`, `CWP_CUSTOMER_CRUD_IMPLEMENTATION_REPORT.md`, `CWP_STAFF_ADD_EDIT_IMPLEMENTATION_REPORT.md`, `CWP_ADMIN_STAFF_ROOT_ROUTE_MIGRATION_REPORT.md`.

> **Unavailable Historical Document Notice:**  
> `docs/product/CWP_NOIDA_MULTI_CITY_PRD.md` (and its version history) was searched on disk and across `git log --all` (`*PRD*`, `*NOIDA*`, `docs/product/*`). Neither the directory `docs/product/` nor the file exists in the repository or git history. Per audit rules, it is recorded as **Unavailable** and no contents have been invented. Multi-city Noida requirements referenced below are sourced directly from `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (§2.1–§2.2) and `docs/architecture/CWP_PHASE_3_CATALOGUE_ARCHITECTURE.md` (§2).

---

## Status Classification Legend

| Status | Meaning |
|---|---|
| `VERIFIED COMPLETE` | Requirement and complete workflow verified end to end |
| `IMPLEMENTED — NOT VERIFIED` | Code exists, but end-to-end production/device evidence is missing |
| `PARTIAL` | Only some required functionality exists |
| `LEGACY LOGIC` | Existing implementation conflicts with approved current rules |
| `MISSING` | Required capability is absent |
| `BACKEND ONLY` | Backend exists but usable frontend workflow is missing |
| `UI ONLY` | UI exists without complete business/API integration |
| `BLOCKED` | Explicit dependency or owner decision prevents completion |
| `NOT APPLICABLE` | Requirement is no longer part of the approved core scope (explicitly deferred) |

---

## 1. Traceability Summary Counts (78 Requirements)

| Status | Count | Requirement IDs |
|---|---:|---|
| `VERIFIED COMPLETE` | 10 | `REQ-003, REQ-004, REQ-025, REQ-027, REQ-031, REQ-045, REQ-048, REQ-059, REQ-068, REQ-069` |
| `IMPLEMENTED — NOT VERIFIED` | 4 | `REQ-007, REQ-008, REQ-033, REQ-047` |
| `PARTIAL` | 32 | `REQ-001, REQ-002, REQ-005, REQ-010, REQ-012, REQ-015, REQ-018, REQ-019, REQ-021, REQ-026, REQ-028, REQ-029, REQ-030, REQ-034, REQ-035, REQ-036, REQ-037, REQ-039, REQ-040, REQ-041, REQ-049, REQ-054, REQ-055, REQ-056, REQ-057, REQ-058, REQ-060, REQ-061, REQ-066, REQ-067, REQ-070, REQ-071` |
| `LEGACY LOGIC` | 6 | `REQ-006, REQ-009, REQ-011, REQ-013, REQ-014, REQ-020` |
| `MISSING` | 10 | `REQ-032, REQ-044, REQ-046, REQ-051, REQ-062, REQ-063, REQ-064, REQ-065, REQ-077, REQ-078` |
| `BACKEND ONLY` | 3 | `REQ-022, REQ-038, REQ-053` |
| `UI ONLY` | 0 | — |
| `BLOCKED` | 9 | `REQ-016, REQ-017, REQ-023, REQ-024, REQ-042, REQ-043, REQ-050, REQ-052, REQ-072` |
| `NOT APPLICABLE` | 4 | `REQ-073, REQ-074, REQ-075, REQ-076` |
| **Total** | **78** | **`REQ-001`–`REQ-078`** |

---

## 2. Detailed Requirements Traceability

### A. CRM: Leads, Customers & Assets (`REQ-001`–`REQ-008`)

| Req ID | Historical Source | Requirement | Current Frontend | Current Backend / DB | Status | Linked Gaps |
|---|---|---|---|---|---|---|
| `REQ-001` | SOT §4.1 | Create, view, search, filter, edit leads; follow-up date, owner/assignee, notes history, loss reason | `admin-react/src/modules/LeadsPage.jsx` | `server.js` (`getLeads`, `saveLead`, `updateLead`, `updateLeadStage`, `addLeadNote`) | `PARTIAL` | `GAP-001, GAP-030` |
| `REQ-002` | SOT §4.1 | Convert lead to customer without duplicate; preserve notes/attribution; support multi-asset & quote | `LeadsPage.jsx` (`convertMutation`) | `server.js` (`convertLead`), `routes/v1/crmRouter.js` | `PARTIAL` | `GAP-001, GAP-030` |
| `REQ-003` | SOT §4.2, Customer Rules | Customer create/edit must not silently create bookings, jobs, packages, payments, or staff assignments | `CustomerFormDialog.jsx` (`profileOnly: true`) | `services/adminService.js` (`saveCustomer`, `updateCustomer` reject `agreedPrice` with `400 CLIENT_PRICE_REJECTED`) | `VERIFIED COMPLETE` | — |
| `REQ-004` | SOT §4.3 | One customer owns multiple vehicles and multiple solar installations; editable with audit history | `CustomerProfileDrawer.jsx` (`Assets` tab) | `vehiclesRepo.js`, `solarInstallationsRepo.js`, `server.js` (`saveVehicle`, `saveSolarInstallation`, `kwLoad`) | `VERIFIED COMPLETE` | — |
| `REQ-005` | SOT §4.2, §4.3 | Multi-location CRUD and display of actual primary address + city instead of generic `Default` | `CustomersPage.jsx:216`, `CustomerProfileDrawer.jsx` (`Locations` tab) | `serviceLocationsRepo.js`, `adminService.js:564-567` | `PARTIAL` | `GAP-027` |
| `REQ-006` | Audit §6.3, §M | Display human-readable customer codes; never expose internal UUIDs or phone-embedded import keys (`CUST_AOM_<phone>_*`) | `CustomersPage.jsx:198` | `adminService.js:712-718`, `customers.customer_code` | `LEGACY LOGIC` | `GAP-027, GAP-034` |
| `REQ-007` | SOT §4.2, §4.4 | Customer 360 profile (Assets, Locations, SEE Entitlements, Contracts, Service History, Finance AR, Audit) | `CustomerProfileDrawer.jsx` (8 tabs) | `/api/v1/catalogue/entitlements/customer/:id`, `/api/v1/contracts`, `/api/v1/finance/customer/:id/summary` | `IMPLEMENTED — NOT VERIFIED` | — |
| `REQ-008` | SOT §4.2 | Prevent deletion where financial/service history exists; guarded archive/deactivate | `CustomerArchiveDialog.jsx` | `adminService.js` (`setCustomerActiveStatus`, `archiveCustomer` returns `409 CUSTOMER_HAS_ACTIVE_OBLIGATIONS`) | `IMPLEMENTED — NOT VERIFIED` | — |

### B. Service Catalogue, Add-ons, Pricing, Packages & Entitlements (`REQ-009`–`REQ-018`)

| Req ID | Historical Source | Requirement | Current Frontend | Current Backend / DB | Status | Linked Gaps |
|---|---|---|---|---|---|---|
| `REQ-009` | SOT §5.1, SEE-01, SEE-12.4, Phase 3 | Versioned SEE services (`service_code`, `service_model`, `asset_type`, checklists, photo proof, duration, media 1:1/4:3, marketing tags, `service_versions`) | `CataloguePage.jsx` (flat 6-field modal via `POST /api`) | `catalogRepo.js` (`saveService` mutates `services` directly); `catalogueRouter.js` (`service_versions`) unused by UI | `LEGACY LOGIC` | `GAP-013` |
| `REQ-010` | SOT §2.2, Phase 3 §2 | City/zone/BU availability & pricing isolation (e.g., Varanasi vs Noida) | None in `CataloguePage.jsx` / `PricingPackagesPage.jsx` | `service_versions`, `package_versions` (`052`), `catalogueService.js` (`isAvailableInLocation`) | `PARTIAL` | `GAP-013, GAP-015, GAP-024` |
| `REQ-011` | SOT §5.4, SEE-01 | Add-on definitions, service/package compatibility, execution modes, min/max qty, `addon_versions` | `CataloguePage.jsx` (flat 5-field modal; broken `status` vs `is_active`) | `catalogRepo.js:479` (ignores `code`/`description`); `addon_versions` (`052`) unused; `publish` lacks `usePg` | `LEGACY LOGIC` | `GAP-014` |
| `REQ-012` | SOT §5.2 | Packages with multi-service items, independent per-item frequency & validity, included add-ons | `PricingPackagesPage.jsx` (single service on Create only; items uneditable on Edit) | `catalogRepo.js` (`package_items`), `package_versions` (`052`) | `PARTIAL` | `GAP-015` |
| `REQ-013` | SOT §5.2, Phase 3 §3 | Immutable versions & `purchase_snapshots` protecting historical bookings from package edits | `PricingPackagesPage.jsx` (`savePackage`) | `catalogRepo.js:292-331` explicitly mutates `booking_consumables` & `bookings` on package edit | `LEGACY LOGIC` | `GAP-002` |
| `REQ-014` | SOT §5.2, §12.4 | Soft retirement/archive for referenced services, packages & add-ons (never hard delete) | `CataloguePage.jsx:167,218`; no delete UI in `PricingPackagesPage.jsx` | `catalogRepo.js:130,522` executes `DELETE FROM public.services` / `addons` | `LEGACY LOGIC` | `GAP-006` |
| `REQ-015` | SOT §5, Phase 3 §B | Server-authoritative Pricing Quote Engine | `PricingPackagesPage.jsx:225-229` sends `packages.id` + `unitPrice` | `catalogueRouter.js:187` uses empty `cat.store` + throws `400 CLIENT_PRICE_REJECTED` | `PARTIAL` | `GAP-003` |
| `REQ-016` | SOT §6, `D-01/02/19/20` | Solar slab pricing (`single_slab` vs `progressive`), min billing floor & admin Solar Tiers CRUD | Missing from `CataloguePage.jsx` & `PricingPackagesPage.jsx` | `pricingService.js`, `catalogRepo.js` (`solar_pricing_tiers` API exists) | `BLOCKED` | `GAP-015` |
| `REQ-017` | SOT §5.5, `D-11` | Coupon codes, validity/redemption limits, stacking policy, role-capped manual discounts | None in Admin UI | `pricingService.js:197-221` (in-memory coupon/override logic) | `BLOCKED` | `GAP-015` |
| `REQ-018` | SOT §5.3, SEE-01, Phase 3 | Entitlement issuance, reserve/consume/release & append-only `entitlement_ledger` | `CustomerProfileDrawer.jsx` reads `entitlement_accounts`; `BookingsPage`/`ContractsPage` read `bookings.remaining_count` | `catalogueRouter.js:336-395` (`issue`/`consume`/`reverse`) has NO `usePg`; split with `booking_consumables` | `PARTIAL` | `GAP-008` |

### C. Bookings, Scheduling, DCC & Operations (`REQ-019`–`REQ-032`)

| Req ID | Historical Source | Requirement | Current Frontend | Current Backend / DB | Status | Linked Gaps |
|---|---|---|---|---|---|---|
| `REQ-019` | SOT §3 | Strict separation: Package ≠ Booking ≠ Work Occurrence ≠ Assignment ≠ Execution ≠ Invoice ≠ Payment | `BookingsPage.jsx`, `OperationsPage.jsx`, `ContractsPage.jsx` | `bookings` + `service_jobs` + `dcc_daily_jobs` (`001–048`) vs `work_occurrences` + `contracts` (`053–054`) | `PARTIAL` | `GAP-008, GAP-018` |
| `REQ-020` | SOT §7.1 | Booking creation must not require compulsory staff assignment | `BookingsPage.jsx:1740-1748` sets `Assigned DCC Staff` `required` | `server.js:9241-9243` rejects DCC booking creation without active `can_dcc` staff | `LEGACY LOGIC` | `GAP-021` |
| `REQ-021` | SOT §7.2 | Edit booking (incl. route/staff), reschedule, cancel & settle preserving audit & payments | `BookingsPage.jsx` (`editForm` lacks `route_id`/`staff_id`; `cancelAndSettleBooking` works) | `server.js` (`updateBooking`, `cancelAndSettleBooking`, `rescheduleServiceJob`) | `PARTIAL` | `GAP-021` |
| `REQ-022` | SOT §7.6, Phase 4 | 15-min slot engine, configurable operating hours, atomic slot locks & Asia/Kolkata TZ | `BookingsPage.jsx:1072-1097` (`15-Min Slots & Closures` is static text cards) | `routes/v1/bookingsRouter.js`, `bookingCalendarPgRepo.js`, `slotCapacityService.js` (`053`) | `BACKEND ONLY` | `GAP-017` |
| `REQ-023` | SOT §7.4.3, `D-05` | Per-closure holiday/closure policy (`exclude` vs `reschedule`) | Static notice in `BookingsPage.jsx:1072` | `bookingsRouter.js:100`, `operational_closures` (`053`) | `BLOCKED` | `GAP-017` |
| `REQ-024` | SOT §7.4.1, `D-03` | DCC anniversary cycle & 29/30/31 month-end clamping | `ContractsPage.jsx` / `OperationsPage.jsx` | `dccRecurrenceService.js` (in-memory only; `dccDailyJobsRepo.js` runs daily generation) | `BLOCKED` | `GAP-018` |
| `REQ-025` | SOT §7.5 | Non-DCC visit credits/car washes never auto-generate daily recurring jobs | `BookingsPage.jsx`, `ContractsPage.jsx` | `46ddb5a`, `catalogRepo.js:275`, `server.js:9231`, `bookingsRepo.js` | `VERIFIED COMPLETE` | — |
| `REQ-026` | Audit §C | DCC route planning, stop ordering & assigning un-routed active DCC vehicles | `OperationsPage.jsx` (`routes` tab read-only except temp cover); `v2-sequence.js` not migrated | `routeService.js` (`createRoute`, `updateRoute`, `reorderRouteStops`, `addStopToRoute`) | `PARTIAL` | `GAP-016` |
| `REQ-027` | SOT §7.4.6 | Temporary route cover / staff substitution preserving history | `OperationsPage.jsx:925-1037` | `routeService.js` (`createTempRouteAssignment`, `endTempRouteAssignment`) | `VERIFIED COMPLETE` | — |
| `REQ-028` | SOT §7.4.4–7.4.5, `D-04/06` | Separate DCC outcomes (`completed`, `car_not_available`, `customer_skipped`, `missed`) & carry-forward | `OperationsPage.jsx` separates them in `classifyDccStatus`; `customer_skipped` missing from Admin Verify dropdown (`1111`) | `dcc_daily_jobs` (`001–048`), `carry_forward_obligations` (`053` not wired to `OperationsPage`) | `PARTIAL` | `GAP-018` |
| `REQ-029` | Audit §C | Direct one-time non-DCC job dispatch, reassignment & rescheduling | `OperationsPage.jsx` (`Assign`/`Reassign` yes; `Reschedule` missing from drawer) & `BookingsPage.jsx` (`Reschedule` on calendar tab) | `server.js` (`assignSpecialJob`, `reassignSpecialJob`, `rescheduleServiceJob`) | `PARTIAL` | `GAP-039` |
| `REQ-030` | Audit §D | Admin manual job completion override (when staff phone/app fails) with mandatory reason, actual performer & audit | Missing in `OperationsPage.jsx` for Non-DCC jobs; DCC drawer allows optional reason | `server.js:10831` (`adminManualOverride` exists, reason optional); `server.js:6936` (`updateDailyCleanReportStatus` lacks `audit_logs`!) | `PARTIAL` | `GAP-007, GAP-012` |
| `REQ-031` | SOT §10.1 | Staff completion -> Admin verification (`completed` -> `verified`) with before/after photo inspection | `OperationsPage.jsx:1168-1178` | `server.js:8691` (`verifySpecialJob`), `service_jobs` | `VERIFIED COMPLETE` | — |
| `REQ-032` | Audit §F, `D-15` | Live Staff Tracking map, freshness indicator, current job, working-hours & retention controls | Removed from React Admin (`OperationsPage.jsx`) & `staff-react/` | `v2-track-staff.js` (retired); `/api/staff-ping-stream`, `staffTrackingRepo.js` exist on backend | `MISSING` | `GAP-022` |

### D. Workforce, Staff PWA, Attendance & Payroll (`REQ-033`–`REQ-047`)

| Req ID | Historical Source | Requirement | Current Frontend | Current Backend / DB | Status | Linked Gaps |
|---|---|---|---|---|---|---|
| `REQ-033` | SOT §8.1 | Staff CRUD, designations, capabilities, BU/city/zone assignment, KYC masking & PIN reset/unlock | `StaffPage.jsx`, `StaffFormDialog.jsx` (`cef7e18`) | `staffRepo.js`, `adminService.js`, `server.js` | `IMPLEMENTED — NOT VERIFIED` | `GAP-001` (`deleteStaffMember`) |
| `REQ-034` | SOT §8.3, Phase 9 | Staff PWA Today, Jobs, Offline IndexedDB queue, `clientMutationId` idempotency | `staff-react/` (`TodayPage.jsx`, `JobsPage.jsx`, `syncEngine.jsx`, `offlineStore.js`) | `offlineSyncService.js`, `staffPortalService.js` (missing dynamic SEE checklists & offline job start) | `PARTIAL` | `GAP-029` |
| `REQ-035` | SOT §8.4, `D-15` | Staff Check-in / Check-out with selfie photo, device ID & best-effort GPS/geofence | `staff-react/src/modules/AttendancePage.jsx` | `staffAttendanceService.js`, `staff_attendance_logs` (`045`) | `PARTIAL` | `GAP-020` |
| `REQ-036` | SOT §8.4 | Admin Attendance & Exceptions view, geofence filter & audited override | `StaffPage.jsx:210-216` reads `d?.records/attendance/rows` (misses `d?.logs` -> always empty!) | `staffAttendanceService.js:204` returns `{ logs }`; `adminUpdateAttendanceStatus` | `PARTIAL` | `GAP-011` |
| `REQ-037` | SOT §8.4, Audit §E | Attendance independent of job completion; clear lifecycle reconciliation | `TodayPage.jsx` shows advisory check-in banner only | Staff can complete jobs without check-in; `staff_attendance_logs` (`045`) disconnected from `056` payroll | `PARTIAL` | `GAP-020` |
| `REQ-038` | SOT §8.4, Phase 7 | Leave requests, weekly offs & supervisor approval | `StaffPage.jsx:706-719` is a static informational card; missing in `staff-react/` | `workforceRouter.js:225-236` (in-memory only; no `GET /leave-requests` route or PG adapter) | `BACKEND ONLY` | `GAP-020, GAP-031` |
| `REQ-039` | SOT §8.5, `D-09` | Training-day pay policy & stipend configuration (`cleaner` `fixed_stipend`, 4 roles `paid`) | `PayrollPage.jsx:52,214-377` defaults `tpBuId` to `'VNS-HQ'` (UUID failure) | `workforcePayrollPgRepo.js` drops `trainingPayMode`/`rate`; `effective`/`audit` lack `usePg` | `PARTIAL` | `GAP-004` |
| `REQ-040` | SOT §8.6 | Fixed monthly, per-job, per-car, hybrid compensation rules | `PayrollPage.jsx` (`Compensation Structures` tab) | `workforcePayrollPgRepo.js:48` (`business_unit_id = $1` NULL bug returns 0 rows) | `PARTIAL` | `GAP-004` |
| `REQ-041` | SOT §8.6, Phase 7 | Payroll run lifecycle (`draft -> calculate -> submit -> approve -> finalize -> settle -> reverse`) | `PayrollPage.jsx` lacks Create Run & Submit UI, ignores status gating, wrong `DataTable` props | `payrollRouter.js` (`calculate`/`submit`/`approve`/`reverse`/`audit` lack `usePg`; checks wrong permission `workforce.payroll.manage`) | `PARTIAL` | `GAP-004, GAP-019` |
| `REQ-042` | SOT §8.6.1, `D-10` | Fuel allowance (km-based & fixed) with evidence & approval | Marked `Not Integrated` in `PayrollPage.jsx:179` | `payrollEngineService.js` (unit-tested in `test_wp01`, not PG-wired, blocked on `D-10`) | `BLOCKED` | `GAP-019` |
| `REQ-043` | SOT §8.6 | Attendance proration, joining date proration & incentive tier formulas | Marked `Not Integrated` in `PayrollPage.jsx:180` | `payrollEngineService.js` (unit-tested in `test_wp01`, pending owner policy) | `BLOCKED` | `GAP-019` |
| `REQ-044` | Audit §I | Payslip generation & payroll settlement report | None | None | `MISSING` | `GAP-019` |
| `REQ-045` | SOT §8.3, `D-18` | Zero salary/payroll visibility in Staff App | `staff-react/src/modules/ProfilePage.jsx` strictly omits salary/payroll | `workforceRouter.js` `/me/*` & `staffPortalService.js` omit salary | `VERIFIED COMPLETE` | — |
| `REQ-046` | Audit §H | Admin PWA installability (manifest, icons, SW, background push subscription) | `admin-react/index.html` & `main.jsx` omit manifest & SW registration | `admin-manifest.json`, `admin-sw.js`, `adminPushService.js`, `server.js:2358-2383` exist on server | `MISSING` | `GAP-026` |
| `REQ-047` | Audit §H, Phase 9 | Staff PWA installability, scoped SW (`/staff/sw.js`), offline shell, Android/iOS UAT | `staff-react/index.html`, `manifest.json`, `public/sw.js`, `main.jsx` | `server.js:2385-2425` (`test_phase9_staff_pwa.js` passes; physical device UAT unverified) | `IMPLEMENTED — NOT VERIFIED` | `GAP-029` |

### E. Finance, GST, Contracts, Command Centre, Security & System-Wide (`REQ-048`–`REQ-078`)

| Req ID | Historical Source | Requirement | Current Frontend | Current Backend / DB | Status | Linked Gaps |
|---|---|---|---|---|---|---|
| `REQ-048` | SOT §9.1, §9.4 | Manual payment recording & verification separation (`pending_verification` vs `confirmed`) | `FinancePage.jsx` (`Payment Ledger`, `Verification Queue`, `Record Manual Payment`) | `paymentService.js`, `paymentsRepo.js` (`042`/`044`) | `VERIFIED COMPLETE` | — |
| `REQ-049` | SOT §9.4 | Payment allocation to bookings/invoices, unallocated credit & audited reversal | `FinancePage.jsx` (raw UUID inputs, shared `reverseReason` state) | `paymentService.js`; `financeRouter.js:674` (`allocations/:id/reverse` lacks `usePg`) | `PARTIAL` | `GAP-005, GAP-034, GAP-035` |
| `REQ-050` | SOT §9.2–9.3, `D-12` | GST policy configuration (GSTIN, SAC/HSN, CGST/SGST/IGST) & GST invoice issuance (fail-closed) | `FinancePage.jsx:554` (read-only invoice list; no GST config or invoice creation UI) | `financeRouter.js:226,286`, `gstInvoiceService.js`, `financeGstPgRepo.js` (`055`, fail-closed `TAX_POLICY_INCOMPLETE`) | `BLOCKED` | `GAP-009, GAP-025` |
| `REQ-051` | SOT §9.2, Audit §J | Credit notes, write-offs, invoice PDF generation & GST tax reports | None in `FinancePage.jsx` | `financeRouter.js:331,342` (`credit-note`, `write-off` lack `usePg`); no PDF generator or GST report endpoint | `MISSING` | `GAP-005, GAP-025` |
| `REQ-052` | SOT §9.4, `D-13` | Threshold-gated refund requests & approval workflow | None in `FinancePage.jsx` | `financeRouter.js:713-753` (`approve`/`process` lack `usePg`, fail closed at threshold 0) | `BLOCKED` | `GAP-005, GAP-009, GAP-025` |
| `REQ-053` | SOT §9.2, `D-08` | Full Advance Payment default contract billing + explicit `periodic_contract` support | No contract billing action in `FinancePage.jsx` / `ContractsPage.jsx` | `billingIntegrationService.js:49` (`billingTrigger = 'advance'`); `financeRouter.js:756` lacks `usePg` | `BACKEND ONLY` | `GAP-005` |
| `REQ-054` | SOT §9.4, Audit §J | Cross-ledger financial reconciliation & receivables ageing | `FinancePage.jsx:608-645` (`reconcile` summary) | `financeRouter.js:764`; dev/prod `-₹300` variance on 2 bookings (`0f1fa1c3`, `1b38c473`) | `PARTIAL` | `GAP-010` |
| `REQ-055` | Phase 5, Audit §N | Canonical contracts CRUD, 11-state lifecycle, amendments, renewals & ledger view | `ContractsPage.jsx` reads `POST /api` `getBookings`; `not_integrated` tab is static cards | `contractsRouter.js` (`activate`/`suspend`/`resume`/`terminate`/`renew`/`reconcile` lack `usePg`) | `PARTIAL` | `GAP-018` |
| `REQ-056` | SOT §6, Phase 5, `D-07` | Solar AMC inspection schedules & `solar_inspection_records` | Static card in `ContractsPage.jsx:608` (mentions non-existent `solar_amc_schedules`) | `contractsPgRepo.js` (`recordSolarInspection`), `solar_inspection_records` (`054`) | `PARTIAL` | `GAP-018` |
| `REQ-057` | SOT §2.2, `D-17`, Audit §K | 6-tier Org Hierarchy CRUD (BU -> City -> Zone -> Team -> Route -> Work) | `SecuritySettingsPage.jsx:281-303` (read-only BU table only) | `orgRouter.js` has only 3 read-only `GET` routes; no `POST`/`PATCH`/deactivate or Teams API | `PARTIAL` | `GAP-024` |
| `REQ-058` | SOT §12.6, `D-17` | 7-role RBAC & BU/City/Zone scope enforcement across all backend endpoints | `authContext.jsx`, `App.jsx` (missing `hasPermission` in 3 modules) | `/api/v1/*` enforces D-17; `securityPolicyService.js:262-328` & `server.js` leave ~50 `POST /api` actions unguarded | `PARTIAL` | `GAP-001, GAP-037` |
| `REQ-059` | SOT §12.6, Phase 1A | Admin HttpOnly session/device cookies, CSRF, rotation, adaptive CAPTCHA, rate limits, `.env` password | `LoginGate.jsx`, `SecuritySettingsPage.jsx` | `adminSecurityService.js`, `securityPolicyService.js` (`test_admin_security_basic_01_qa.js` 47/47 PASS) | `VERIFIED COMPLETE` | — |
| `REQ-060` | SOT §10, Audit §L | Command Centre 12-widget operational overview, alerts & drill-downs | `DashboardPage.jsx` (widget #9 drill-down bug, no auto-refresh, missing staff tracking/payroll/complaints) | `commandCentreService.js` (`commandCentreRouter.js`) | `PARTIAL` | `GAP-028` |
| `REQ-061` | SOT §10.1 | Domain reports (DCC monthly expected vs completed, Bookings, Solar, Workforce, Finance GST) | Partial metrics across pages; no dedicated monthly DCC/Solar/GST/Payroll report exports | Partial SQL queries only | `PARTIAL` | `GAP-019, GAP-025, GAP-028` |
| `REQ-062` | SOT §12.8, Audit §G | Admin Notification Centre (SSE stream, persisted notifications, unread badge, role/BU filter, dedup) | `AdminShell.jsx:25-42` opens SSE only for `Live` dot; `v2-notifications.js` not ported | `server.js:2708` (`/api/admin-realtime-stream`), `adminPushService.js` | `MISSING` | `GAP-023` |
| `REQ-063` | Audit §G | Natural Indian-accent voice alerts (Web Speech `en-IN`/`hi-IN`, PII-safe, mute/prefs) | None | None | `MISSING` | `GAP-023, GAP-040` |
| `REQ-064` | Audit §6.1–6.2 | Remove infrastructure (`PostgreSQL`, `Migrations`, table names) & `REACT` jargon from business UI | `DashboardPage`, `ContractsPage`, `BookingsPage`, `OperationsPage`, `FinancePage`, `PayrollPage`, `OperationalStatePanel` | — | `MISSING` | `GAP-033` |
| `REQ-065` | Audit §6.3 | Hide raw UUIDs & technical IDs from business UI | `FinancePage`, `ContractsPage`, `BookingsPage`, `OperationsPage`, `CustomersPage` | — | `MISSING` | `GAP-027, GAP-034` |
| `REQ-066` | Audit §6.4 | Standardized domain terminology across Admin & Staff | Mixed terms (`Special Jobs` vs `Other Service Jobs` vs `Central Bookings`) | Mixed API/schema names (`specialJobs` vs `service_jobs`) | `PARTIAL` | `GAP-033, GAP-038` |
| `REQ-067` | Audit §6.5 | Navigation completeness & discoverability (incl. Route Planning) | `routeRegistry.js` has 12 routes; Route Planning missing; `Operations` subtitle claims removed tracking | `v2-sequence.js` retired without React page | `PARTIAL` | `GAP-016, GAP-039` |
| `REQ-068` | SOT §12.7 | Validated media upload (Cloudinary/local fallback) & private KYC document serving | `StaffFormDialog.jsx`, `StaffPage.jsx`, `staff-react/src/lib/imageUpload.js` | `mediaSecurityService.js`, `server.js:2659` (`/uploads/` + `/api/admin/staff-kyc/*`) | `VERIFIED COMPLETE` | — |
| `REQ-069` | Prior Baseline | Bilingual Hindi/English search & transliteration | `CustomersPage.jsx`, `AdminShell.jsx` | `bilingualSearchService.js`, `indicTransliterateService.js`, `/api/indic/*` | `VERIFIED COMPLETE` | — |
| `REQ-070` | SOT §1.2(10) | Immutable audit trail on all critical mutations | `CustomerProfileDrawer`, `StaffPage`, `FinancePage`, `SecuritySettingsPage`, `PayrollPage` | `auditLogsRepo.js` (`058` widened `action`); missing on `updateDailyCleanReportStatus` & manual override flag | `PARTIAL` | `GAP-007, GAP-012` |
| `REQ-071` | Audit §5 | Global search (`Ctrl+K`) across Customers, Leads, Bookings, Staff & Routes | `AdminShell.jsx:62-103` searches only Customers & Leads | `getAllCustomers`, `getLeads` | `PARTIAL` | — |
| `REQ-072` | Closure Register §1–2 | Production data hygiene (49 null-BU bookings backfill, -₹300 reconciliation, 19 legacy `subscriptions`, `display_pin`) | — | `backfill_49_bookings_vns_hq.sql`, `OBS-Q1-LEG`, `OPS-P1C-PIN` | `BLOCKED` | `GAP-010` |
| `REQ-073` | Decision `CUST-P10` | Authenticated Customer Portal (`/portal`) | Deferred (`public/home.html` is public marketing + lead form) | `/api/v1/contracts/my`, `/api/v1/finance/my` exist as backend seams | `NOT APPLICABLE` | `GAP-032` |
| `REQ-074` | SOT §19.1, `D-14` | Automated WhatsApp / Email / SMS notifications (Phases 12–13) | Deferred | `services/outboxService.js` scaffold only | `NOT APPLICABLE` | `GAP-032` |
| `REQ-075` | SOT §19.2 | Smart Operations Assistant for WhatsApp & Telegram (Phase 14) | Deferred | None (reserved seam) | `NOT APPLICABLE` | — |
| `REQ-076` | SOT §9.1, §19.3 | Online Payment Gateway (Phase 15) | Explicitly excluded (manual payments only) | None | `NOT APPLICABLE` | — |
| `REQ-077` | Audit §5 | Error monitoring & production telemetry UI | `ErrorBoundary.jsx` catches React crashes locally only | `lib/logger.js` structured JSON logs; no monitoring UI or alert sink | `MISSING` | `GAP-041` |
| `REQ-078` | Audit §5, SOT §12.3 | Server-side pagination, sorting & filtering on large datasets | Client-side pagination in `DataTable.jsx` | `getAllCustomers` (500), `getBookings` (250), `getDailyCleanReports` (400), `getPayments` (200) | `MISSING` | `GAP-042` |
