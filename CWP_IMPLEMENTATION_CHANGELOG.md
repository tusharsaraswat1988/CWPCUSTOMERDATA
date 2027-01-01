# CWP Implementation Changelog — Product Architecture V2 & Engineering Audit

## 0G. CWP MCP Owner Approval UX, Notification Branding, Business Presentation & Approval Inbox (01 January 2027)

**Scope:** Resolved all three owner usability defects confirmed during physical Android testing while preserving P0–P6 security, trusted sessions, passkey verification, batch approvals, emergency lockdown, and push deduplication guarantees.

- **Notification Branding (U1):** Confirmed `icons/icon-96x96.png` had 0% transparency (white square in Android status bar alpha mask). Added authentic versioned assets `icons/cwp-notification-badge-v1.png` (96×96 RGBA, 74% transparent white CWP wordmark + swooshes) and `icons/cwp-notification-icon-v1.png` (192×192 RGBA with transparent corners). Updated `services/aiOwnerPushService.js`, `services/adminPushService.js`, and `admin-sw.js` (safe `review` action + non-authorizing `notificationclose` listener).
- **Business-Language Review Presenter (U2 & U7):** Added `services/aiBusinessReviewPresenter.js` (read-only, digest-preserving, BU-scoped entity resolution) covering Customer/Lead Create & Update, Notes (honest Append/Replace/Clear distinction), Lead Conversion, WhatsApp Dispatch (expandable recipients, INR formatting, exclusions), Batch Approvals (`All together` / `One by one`), failure/rollback receipts, and error translations. Stale/missing targets block approval.
- **Mobile Approval Screen, Inbox & Global Indicator (U3–U5):** Added shared `ApprovalBusinessReview.jsx`, redesigned `AiMobileApprovalPage.jsx` (compact 320px–1440px mobile-first UX with sticky safe-area actions and collapsed Technical Details), upgraded `AiApprovalsPanel.jsx` (Pending/History Approval Inbox with cards & Remind Me) and `AiBatchApprovalsPanel.jsx`, added `GET /api/v1/ai/approvals/pending-count` (batch counts as 1), and integrated the owner pending indicator into `AdminShell.jsx` without duplicating the bell icon.
- **Reminder & Recovery (U6):** Added idempotent `migrations/125_ai_owner_push_reminders.sql` (migrations 121–124 frozen; `UNIQUE(operation_id, device_id)` preserved on `ai_owner_push_dispatches`), `queueReminderNotification()`, `dispatchPendingReminders()`, and `POST /api/v1/ai/approvals/:id/remind` (120s cooldown, max 3/op, 10/hr, capped at original expiry, lockdown/revoked checks).
- **Verification:** Added `tests/test_ai_approval_ux_and_inbox.js` (wired into `npm run test:ai`) and `tests/test_ai_approval_ux_browser.cjs` (6 viewports 320px–1440px, 0 overflow, 0 errors). Migration 125 verified idempotently on DB-DEV (`ep-weathered-frost-bi6gwflo`). Physical Android verification remains **pending owner**.
- **Report:** Section 16 of `docs/reports/CWP_MCP_OWNER_SECURITY_P0_P6_IMPLEMENTATION_REPORT.md`.

---

## 0F. CWP MCP Owner Push Notification Failure, Subscription Lifecycle & Device Registration Remediation (01 January 2027)

**Scope:** Investigated and resolved the HTTP `410 Gone` (`push_subscription_gone`) production incident for proposal `53cd4042-583c-4d45-b1bc-959eacc7dc90`. Confirmed primary root cause in `admin-react/src/main.jsx` (commit `c08bf12`) where Admin Portal startup unregistered every non-`/staff` service worker, wiping out `/admin` (`admin-sw.js`) and invalidating FCM subscriptions on page load.

- **Root Cause & SW/VAPID Hardening:** Preserved `/admin` and `/staff` SW scopes in `admin-react/src/main.jsx`; linked `/admin/manifest.json` in `admin-react/index.html`; updated `admin-sw.js` with `OWNER_APPROVAL_TEST` handling and safe same-origin navigation; hardened `services/adminPushService.js` (`DO NOTHING` + re-read, fail-fast on DB/env error, safe `getVapidStatus()` fingerprint readout).
- **Migration 123 (DB-DEV Verified):** Added `migrations/123_ai_owner_push_lifecycle_and_tests.sql` (checksum `14a5bb93f16a...`, migrations `121` & `122` frozen) adding device lifecycle/test diagnostic columns, `error_code` on `ai_owner_push_dispatches`, and `ai_owner_push_tests` for zero-mutation owner test notifications.
- **Recovery & Test Notification Backend:** Updated `services/aiOwnerPushService.js`, `services/aiOwnerSecurityService.js`, and `routes/v1/aiGovernanceRouter.js` with HTTP `2xx`/`404`/`410`/`401`/`403`/`429 Retry-After`/`5xx` classification, owner-only test notification (`POST /devices/:id/test`, `GET /devices/tests/:id`, `POST /devices/tests/:id/ack`, `GET /devices/vapid-config`), verified replacement without duplicates, and safe redispatch of still-valid `pending_approval` ops.
- **15-Step Registration & Recovery UI:** Added `admin-react/src/modules/ai/pushRegistration.js` and updated `admin-react/src/modules/ai/AiOwnerDevicesCard.jsx` to separate passkey verification from delivery readiness, validate existing subscription key/expiry, and expose **Repair Device**, **Send Test Notification**, **Confirm Received**, and blocked-permission guidance.
- **Verification:** Added `tests/test_ai_owner_push_lifecycle.js` (wired into `npm run test:ai`) and `tests/test_ai_owner_devices_ui.cjs` (Playwright `320px`–`1280px` 0 overflow). Rebuilt `public/admin-react/*`. Physical Android acceptance remains **pending owner** after deployment to `CWP DETAILERS PROD` / `Cwpdetailers`.
- **Report:** Section 15 of `docs/reports/CWP_MCP_OWNER_SECURITY_P0_P6_IMPLEMENTATION_REPORT.md`.

---

## 0E. CWP MCP Owner Security, Trusted Sessions, Mobile Approval & Batch Approvals (P0–P6 + Independent Closure — 01 January 2027)

**Scope:** Complete P0–P6 security & authorization hardening PLUS independent security closure (Tasks 1–9) across MCP Gateway, OAuth, WebAuthn Owner Passkey Approvals, Trusted Sessions, Owner-Specific Push Notifications, Batch Approvals, and Owner Security Command Centre. Backed exclusively by DB-DEV (`ep-weathered-frost-bi6gwflo`).

- **Closure Migration:** `migrations/122_ai_security_closure_claims_and_push_worker.sql` (additive; `121` kept frozen, checksum `0c5813b11300...` intact).
- **Tasks 1 & 2 (Batch Auth & Tx Integrity):** Shared `services/aiExecutionAuthGuard.js` reused by batch execution; single-tx atomic verify+claim+execute; per-item `claim_token` + atomic item receipt persistence + fatal-auth halt; single-tx `excludeItems`; `recoverInterruptedBatches()`.
- **Task 3 (Trusted Session Grant Binding & TTL):** Strict `INNER JOIN` on active OAuth grant + client (zero null-grant fallback), exact grant equality in runtime consumption, full UI status revalidation, single `clock_timestamp()` CTE for exact 10-min TTL precision.
- **Task 4 (Durable Push Worker, Passkey Enrollment & DNS SSRF):** `FOR UPDATE SKIP LOCKED` claim leases, backoff, rate limits (20/hr owner, 30/hr agent), append-only `ai_owner_push_attempts`, `startPushWorker` wired into `server.js` `runtimeTimers`, passkey-bound `/devices/enroll/start|finish` (legacy session-only `/enroll` returns `403 PASSKEY_REQUIRED`), cross-owner endpoint takeover blocked, tightened host allowlist + DNS private-IP SSRF check.
- **Tasks 5 & 6 (Mobile UX & Lockdown):** Single-flight duplicate-click guard in `AiMobileApprovalPage.jsx`, lockdown cascade covers `executing` batches & `claimed` push dispatches; wired `test_ai_security_p0_p5.js` & `test_ai_security_closure.js` into `npm run test:ai`.
- **Report:** `docs/reports/CWP_MCP_OWNER_SECURITY_P0_P6_IMPLEMENTATION_REPORT.md` (status: `DEV-VERIFIED`).

---

## 0D. Phase 3 Comprehensive System Regression, Data Integrity & Operational Acceptance (30 December 2026)

**Scope:** Complete CWP Admin Portal, Staff PWA, Public Lead Capture, Node.js backend, Neon PostgreSQL (`DB-DEV`, 83 migrations `000`–`113`). Baseline: `HEAD` = `origin/main` = `2f690c013c0ee7fbf06f63ecb3c053134ea28aae`.

- **Neon Connectivity & Comm Isolation (Batch 1):** Verified all 6 DB-DEV env URLs resolve exclusively to `ep-weathered-frost-bi6gwflo` (`neondb`); DNS, TCP `5432`, and PG `SELECT 1` succeeded on both pooled (`676ms`) and unpooled (`708ms`) hosts. Verified `npm run test:comm` **30/30 PASS (`1m18s`)**.
- **Regression Reconciliation & Fixes (Batch 2):**
  - Updated `tests/test_b6_b_solar_contracts_visits.js` to select same-BU active staff (respecting D-17) and added an explicit negative cross-BU `STAFF_OUTSIDE_BU` rejection check (**6/6 PASS**).
  - Updated `tests/test_booking_cancel_and_settle_qa.js` from retired `POST /api` / `admin-v2` / `subscriptions` assertions to canonical `routes/v1/bookingsRouter.js`, `admin-react/src/modules/BookingsPage.jsx`, `void_draft`, and `booking_consumables` (**PASS**).
  - Updated `tests/test_phase1b_financial_integrity.js` (#11) to pass a real `sharp`-generated JPEG buffer + mocked upload into `offlineSyncService.processCompletionBatch` so rollback & idempotency retry actually execute past the `0c9afbe` external-URL block (**13/13 PASS**).
- **DB-DEV Integrity & Financial Reconciliation (Batches 3–6):** Verified `83` applied migrations (`0` drift), `168` tables (`429` FKs, `89` uniques, `1,990` CHECKs, `537` indexes, `38` triggers), `0` referential orphans, `0` negative entitlement/invoice balances, `0` over-allocated payments, `0` duplicate attendance/payroll, and `0` overlapping leaves. Flagged historical DB-DEV anomaly `FIN-DEV-01` (`13` issued docs with `allocated_amount = ₹9,087.00` vs `pa_active_sum = ₹0.00`).
- **Critical Finding Confirmed (`ENG-02`):** 4 historical DB export JSON files under `data/` remain tracked in Git — escalated for owner-authorized Phase 4 containment (not opened or rewritten).
- **Deliverables Added:** `CWP_PHASE3_COMPREHENSIVE_REGRESSION_AND_ACCEPTANCE_REPORT.md`, `CWP_PHASE3_FULL_SYSTEM_ACCEPTANCE_MATRIX.md`, `CWP_PHASE3_REGRESSION_TEST_REGISTER.md`, `CWP_PHASE3_OWNER_DECISION_REGISTER.md`, `CWP_PHASE3_DATA_INTEGRITY_AND_FINANCIAL_RECONCILIATION_REPORT.md`, `CWP_PHASE4_INFRASTRUCTURE_SECURITY_HANDOVER_REGISTER.md`.

---

## 0C. Phase 3 & 3.1 Regression Closure, WCAG 2.2 AA Gate, 21×10 Responsive Matrix & Performance (30 December 2026)

**Scope:** Admin Portal (`admin-react/`), Staff PWA verification (`staff-react/`), accessibility gate (`tests/test_admin_phase3_a11y_and_responsive.cjs`), and final documentation reconciliation. Baseline: `53551c4` → `58322d7` → `aecef7f`.

- **Accessibility (`AUD-15` — Zero-Violation Automated Gate):** Added `@axe-core/playwright` and `axe-core` as `devDependencies`; implemented strict fail-closed WCAG 2.2 AA gate across 11 core routes × Light & Dark modes (`22/22` scans = **`0` critical, `0` serious violations**). Fixed `--color-slate-500: #4f5e73` in `@theme`, remaining `text-slate-400` → `text-slate-500` across `CustomersPage`, `StaffPage`, `LeadsPage`, `CwpSettingsPage`, `SecuritySettingsPage`, `SolarContractsVisitsTab`, `SolarPriceBookPanel`, and `DateTimeControls`; moved Notifications unread badge outside `<button>` with `aria-hidden="true"`; included visible date/time strings in `DatePicker`/`TimePicker` `aria-label`s; added `role="img"` on `SegmentedProgressBar` and `role="status"` on `DashboardPage` loading skeleton. *(Manual NVDA/VoiceOver pass remains optional prior to formal WCAG certification.)*
- **Responsive Matrix:** Verified **21/21 Admin routes × all 10 widths (`320–1920px`) = `210/210 PASS (0px overflow)`** and `h1=1` on all 11 core routes.
- **Performance (`AUD-18`):** Applied `React.lazy()` + `<Suspense>` on secondary tabs, drawers, and modals across `CustomersPage` (`115.0→26.6 KB`, **−77%**), `StaffPage` (`138.9→57.3 KB`, **−59%**), `OperationsPage` (`92.7→46.4 KB`, **−50%**), and `FinancePage` (`121.2→64.0 KB`, **−47%**).
- **Theme Transitions & SSE Reliability (`AUD-29`):** Added `data-theme-switching="1"` transition suppression during Light/Dark switches (`themeContext.jsx`, `tokens.css`); added 15s cooldown & 5-min poll in `BrandLogo.jsx`; added `1500ms` debounced disconnect indicator, `online`/`offline` listeners, and reconnect query invalidation (`cwp:sse-reconnected`) in `AdminShell.jsx`. Verified exact `1:1` `brandingRequests` (45) & `sseRequests` (45), `0` 404s, `0` unexpected HTTP errors.
- **Customer Context & Job Report (`AUD-31`, `AUD-32`):** Verified live populated `ServiceJobReport` + expanded `CustomerContextPanel` in Light & Dark modes via an isolated `DB-DEV` fixture (cleaned up immediately after test); updated `Section` badge tokens for stronger Dark Mode contrast.
- **Shared Filters (`AUD-23`, `AUD-34`):** Adopted `CollapsibleFilterBar` with removable active chips and `Clear All` in `CustomersPage.jsx`.
- **Report:** `CWP_ADMIN_PANEL_PHASE3_REGRESSION_AND_VERIFICATION_REPORT.md` (evidence-backed weighted score **8.86/10**).

---

## 0B. Phase 2 Comprehensive UI/UX Consolidation, Design System & Cross-Portal Enhancements (30 December 2026)

**Scope:** Complete Admin Portal (`admin-react/`), Staff PWA (`staff-react/`), and Public Lead Capture (`public/home.html`, `public/css/home.css`, `public/js/home.js`). Consolidated onto baseline `7e8453a` plus final entrypoint LF normalization (`admin-react/index.html`, `staff-react/index.html`, `public/admin-react/index.html`, `public/staff-react/index.html`) and UI error copy test alignment (`tests/test_admin_rendering_and_reliability_e2e.js`).

- **Global Design System & Business Language (`admin-react/`, `staff-react/`):**
  - Unified Light/Dark/System theme boot scripts, `themeContext.jsx`, semantic CSS custom properties (`tokens.css`), and Staff Tailwind `@custom-variant dark` binding; defined `--cwp-ink` on Staff tokens so active cyan/emerald bottom-nav icons & labels maintain accessible contrast in both themes.
  - Added `admin-react/src/lib/businessLanguage.js` (`formatBusinessStatus`, `getDomainStatusMeta`, `sanitizeBusinessError`) replacing raw enums, `Entity ID`, `Entitlement Accounts`, `Ledger Events`, `Work occurrence`, `D-10`, and DB table/view identifiers across Admin UI.
  - Standardized `AsyncStates.jsx` (`Records could not be loaded`), `.cwp-icon-action` (`32×32px`), `DataTable.jsx` sort targets (`min-h-[28px]`), and mobile `max-sm` `<Tabs>` spacing (`Tabs.jsx`).
- **Admin Navigation, Command Centre & Core Modules (`UX-01`–`UX-09`):**
  - Removed duplicate `WorkspaceNav` and sidebar group collapsing in `AdminShell.jsx`; scoped duplicate sidebar `Appearance` toggle to `sm:hidden`; enforced single `<h1>` per route (`DashboardPage.jsx`, `CustomersPage.jsx`, `RoutesPage.jsx`) and deleted dead files `CustomerProfileDrawer.jsx` and `WorkforceOpsPanel.jsx`.
  - Updated Command Centre (`commandCentre/`) with immediate backend metrics (`Daily Decision Summary`), semantic dark tokens, dark-safe charts, and human alert contexts.
  - Rebuilt `LeadsPage.jsx` conversion modal into 4 grouped fieldsets with live phone duplicate customer check (`UX-06`); added mobile Filter `<Drawer>` in `BookingsPage.jsx` (`UX-07`) & `OperationsPage.jsx`; redesigned `ServiceJobReport.jsx` with Sections A–F, structured checklist, gallery/lightbox, D-17 redaction & print sheet (`UX-04`).
  - Rewrote `ReportsPage.jsx` to drive previews, numeric INR totals, and CSV exports through unified `/api/v1/reports/export` filters (`UX-01`); added `getLocationFreshnessMeta` in `StaffTrackingPage.jsx`; added `Portal Appearance` selector & fixed `390px` `w-60` overflow in `CwpSettingsPage.jsx`.
- **Staff PWA (`staff-react/`, `services/staffPortalService.js`, `UX-08`):**
  - Attached read-only `service_job_addons` (`addons`) on special jobs; wired tactile add-on checkboxes (`performedAddonIds`); separated `pending_sync` vs server `completed` counts (`TodayPage.jsx`); surfaced `sync_conflict` (`409`) recovery & Refresh/Remove controls (`syncEngine.jsx`, `StaffShell.jsx`); centered Language/Theme `<select>` controls (`ProfilePage.jsx`).
- **Public Lead Capture (`public/home.html`, `public/css/home.css`, `public/js/home.js`, `UX-05`):**
  - Fixed hero `<h1>`, hid `#menuToggleBtn` above `1024px`, fixed Silver/Gold DCC flex wrapping, upgraded `.btn-phone` (`44×44px`), added opaque accessible `#bookingModal` with `aria-invalid` validation focus routing and Maps Pin Preview/Clear controls, and replaced overlapping mobile FAB with a 3-button sticky bottom bar (`Call Now`, `WhatsApp`, `Book Service`).
- **Phase 2 Deliverables Added:** `CWP_PHASE2_COMPREHENSIVE_UI_UX_AUDIT_REPORT.md`, `CWP_PHASE2_DESIGN_SYSTEM_AND_COMPONENT_REGISTER.md`, `CWP_PHASE2_SCREEN_ACCEPTANCE_MATRIX.md`, `CWP_PHASE3_REGRESSION_HANDOVER_REGISTER.md`.

---

## 0. Phase 1 End-to-End Business Functionality Audit & Remediation (30 December 2026)

**Baseline Commit:** `dbb992b` (`origin/main`) | **Environment Used:** Development only (`DB-DEV`, host `ep-weathered-frost-bi6gwflo`, database `neondb`), 82 migrations (`000`–`112` applied cleanly, including `112_ai_whatsapp_dispatch.sql`). Zero production reads/writes, zero Railway changes, zero owner-reserved Git commit/push actions executed (`AGENTS.md`).

- **Leads & CRM (`P1-01`):** Added `utils/leadValidation.js` and aligned `public/home.html`, `public/js/home.js`, `server.js`, `services/adminService.js`, `services/crmService.js`, and `admin-react/src/modules/LeadsPage.jsx` for conditional `car`, `solar`, and `both` validation (removed Boat Care; made email and vehicle registration optional; enforced conditional `seaterType` vs `panelCount` + `kwLoad`; preserved `serviceChoice` fallback in `saveCustomer` so `both` conversion creates both vehicle and solar installation; added `qualified` stage and `Idempotency-Key` support).
- **Catalogue, Add-ons & Entitlements (`P1-04`):** Issued `addon_credit` accounts from `booking_addons` and excluded `addon_credit` from service-account ambiguity checks in `db/repositories/catalogueEntitlementsPgRepo.js`; updated `services/specialJobsService.js` to accept `staffId || assignedStaffId`, consume add-ons using canonical `addons.execution_mode` (`per_main_service`), and restore `service_job_addons.status` to `'pending'` with ledger reversal on reopen.
- **Bookings, Classification & Staff Scheduling (`P1-02`, `P1-03`, `P1-06`):** Exported canonical `BOOKING_RESOLVED_CATEGORY_SQL` + `normalizeBookingCategory` from `db/repositories/bookingsRepo.js` and wired `routes/v1/bookingsRouter.js` + `admin-react/src/modules/BookingsPage.jsx` (removing frontend string heuristics); fixed `staff_attendance_logs (checkin_at, checkout_at)` column mismatch causing PG `25P02` in `services/schedulingPolicyService.js`; synchronized/released `staff_time_reservations` and `slot_reservations` across assignment, unassignment, rescheduling, cancellation, and completion while preserving offline unit mock support in `services/adminService.js`.
- **Job Completion Reports (`P1-05`):** Updated `services/jobReportService.js` and `admin-react/src/components/ServiceJobReport.jsx` to project distinct `purchasedService`, `scheduledService`, `actualExecution`, `entitlementSummary`, and D-17 `finance.ar.view`-gated `financialPosition` sections, excluding `addon_credit` rows from primary service uniqueness checks so add-on credits appear in `consumedByThisJob` without false `conflicting` linkage.
- **Billing, Payments & Cancellation (`P1-07`):** Updated `routes/v1/financeRouter.js` (`GET /api/v1/finance/reconcile`) to sum only `issued` receivable `billing_documents` and exclude `cancelled` bookings; updated `services/bookingService.js` (`cancelAndSettleCentralBooking`) to void open `draft` `billing_documents` (`void_draft`) and reject below-invoice total reductions with `409 ISSUED_INVOICE_ADJUSTMENT_REQUIRED`.
- **Workforce & Communications (`P1-08`, `P1-09`):** Added `FOR UPDATE` overlapping `pending`/`approved` leave check (`409 OVERLAPPING_LEAVE_REQUEST`) in `db/repositories/workforcePgRepo.js` (`requestLeave`) and aligned `communication_messages.next_attempt_at` to database `CURRENT_TIMESTAMP` in `db/repositories/communicationRepo.js`.
- **Frontend Builds & Deliverables:** Rebuilt `public/admin-react/*` and `public/staff-react/*` (`typecheck:staff` clean) and documented audit findings, acceptance matrix, and Phase 2 UI/UX handover items in `CWP_PHASE1_FUNCTIONAL_AUDIT_AND_REMEDIATION_REPORT.md`, `CWP_PHASE1_BUSINESS_WORKFLOW_ACCEPTANCE_MATRIX.md`, and `CWP_PHASE2_UI_UX_HANDOVER_REGISTER.md`.
- **Phase 1 Closure Checkpoint (Before Phase 2 UI/UX):** Verified all Phase 1 working-tree remediation changes intact on top of `dbb992b`; reconciled `P1-03` (`services/adminService.js` unassign reservation + offline unit-mock guard across all service-job lifecycle methods), `P1-08` (transaction-scoped `pg_advisory_xact_lock` in `requestLeave`/`reviewLeave`, verified with two independent DB connections from zero prior rows in `tests/test_phase1_leave_concurrency_pg.js`), `P1-09` (isolated `npm run test:comm` 30/30 pass with competing port-3005 worker stopped), and `P1-10` (updated all four legacy regression suites `test_packages_and_entitlements_qa.js`, `test_staff_tracking_api.js`, `test_b4_payroll_and_hours_classifier.js`, `test_phase1b_financial_integrity.js` to canonical `/api/v1/*` and DB-DEV structures; all passing). Unresolved owner policies (`D-01`–`D-07`, `D-10`, `D-12`, `D-13`, `D-15`, `D-19`, `D-20`) remain fail-closed per master registers.

---

**Date:** 25 December 2026  
**Baseline Commit:** `6df6091` (`Complete customer 360 business workflows and contextual finance navigation`)  
**Environment Used:** Development only (`DB-DEV`, host `ep-weathered-frost-bi6gwflo`, database `neondb`). Zero production reads/writes, zero Railway/deployment changes, zero Git commits/pushes.

---

## 1. Baseline Inspection & Phase 1 Patch Validation

- Inspected working tree against audit baseline commit `6df6091` (untracked files `.cwp-customer-audit.cjs` and `.cwp-customer-preview.cjs` preserved untouched).
- Verified all 6 `.env` database URLs resolve exclusively to `ep-weathered-frost-bi6gwflo` (`/neondb`). `.env.prod*` files were never read or accessed.
- Validated `CWP_Phase1_Implementation.patch` with `git apply --check --verbose` → **EXIT 0** (clean apply across all 13 files).
- Reviewed every hunk line by line before applying; applied cleanly with `git apply`.
- Confirmed `playwright@1.66.0` is installed in `node_modules` and promoted from dev-only to runtime dependencies.

### Read-Only DB-DEV Reconciliation Snapshot (Counts/Aggregates Only)

| Metric | Value | Notes |
|---|---|---|
| Applied migrations | `62` (`max_ver = 092`) | Repo contains migrations `093`–`095` pending on DB-DEV (not executed without authorization) |
| Customers | `80` total (`80` non-lead, `0` leads) | — |
| `billing_documents` negative `outstanding_balance` | `0` | Clean |
| `financial_ledger_entries` | `243` | Populated (prior "zero ledger entries" screenshot was not a missing DB table) |
| `payments` | 37 confirmed, 14 pending_verification, 5 reversed | 1 `converted_to_advance`, 1 `handed_over`, 35 `direct` |
| `contracts` | DCC (1 active, 12 renewal_pending, 37 expired, 16 cancelled, 5 renewed); Solar AMC (22 active, 12 accepted, 6 completed, 8 expired, 6 renewed) | Multi-BU test data confirms ENG-07 applies |
| `staff` | `33` active / `33` total | — |
| `payroll_runs` | 4 draft, 3 calculated, 9 finalized, 5 reversed | — |
| `customer_credit_events` / `refund_requests` | `128` / `4` | — |

---

## 2. Changes Implemented by Phase

### Phase 1 — Security, Runtime Readiness, Fail-Closed Defaults & Baseline Bug Fixes

| Finding / ID | Files Changed | Summary |
|---|---|---|
| **ENG-01** (P0) | `package.json`, `package-lock.json`, `Dockerfile`, `services/documentRenderService.js` | Promoted `playwright@1.66.0` to runtime dependency; added `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright` and `npx --no-install playwright install --with-deps chromium` to `Dockerfile`; reset `sharedBrowserPromise` on launch failure and browser disconnect. Verified valid A4 (`%PDF-`) and A5 (`%PDF-`) PDF generation. |
| **ENG-02** (P0) | `.dockerignore`, `.gitignore` | Excluded `data/brd_export*.json` and `data/legacy_raw_backup*.json` from Docker build context and future untracked Git additions. **Blocker noted below:** 4 files remain tracked in Git. |
| **ENG-03 / ENG-04** (P0/P1) | `admin-react/src/modules/FinancePage.jsx`, `admin-react/src/modules/RecordPaymentPage.jsx`, `admin-react/src/modules/PayrollPage.jsx` | Removed silent `.catch(() => ({ ... }))` fallbacks on staff, staff custody, attendance policy, and fuel claims queries; fixed React hooks ordering in `FinancePage.jsx`; separated loading (`isPending`) vs blocked error states (`isError`) with retry actions and last-updated timestamps. |
| **ENG-07** (P1) | `routes/v1/contractsRouter.js` | Removed arbitrary `LIMIT 1` active BU fallback; now checks `ORDER BY id LIMIT 2` and rejects with `400 BUSINESS_UNIT_REQUIRED` when more than one active BU exists and caller omits `businessUnitId`. |
| **ENG-08** (P1) | `scripts/clone_dev_to_prod.js`, `scripts/purge_test_data_from_prod.js` | Replaced broken unreachable legacy code (syntax errors) with safe `'use strict'` retired stubs exiting with code 1. Both pass `node --check`. |
| **ENG-13** (P1) | `routes/v1/router.js` | Changed production default of `resolveV1PgGuardMode()` from `'warn'` to `'strict'` so unconfigured DB fails closed (`503 PG_REQUIRED`), while still honoring explicit `CWP_V1_PG_GUARD` overrides. |
| **Discovered Baseline Bug** | `services/adminService.js` | Removed orphaned `shiftStartTime: effShiftStart...` and `shiftEndTime: effShiftEnd...` references left behind by commit `1edca50` that caused `ReferenceError` on every new staff creation. Fixed `test_phase1_closure.js` case `3.1`. |
| **Test Harness Fixes** | `tests/test_b9_6_workflow_assurance.js`, `tests/test_b9_7_gap_closure.js`, `tests/test_phase10_stage10_1_command_centre.js` | Updated mock SQL matcher for `training_sessions` (`city_id` column), isolated unit test `submitStaffCheckIn`/`submitStaffCheckOut` with `useWorkforcePgRepo: false`, and collected canonical permissions across all D-17 roles. |

### Phase 2 — Shared UI, CWP Settings & Contracts Pagination

| Finding / ID | Files Changed | Summary |
|---|---|---|
| **Shared Error UI** | `admin-react/src/components/OperationalStatePanel.jsx` | Added reusable `DependencyErrorBanner` with explicit failure message, optional last-updated timestamp, and Retry button. |
| **ENG-18** (P1) | `admin-react/src/modules/CustomersPage.jsx` | Stopped swallowing errors on routes, packages, services, and staff preloads; surfaces explicit `DependencyErrorBanner` with Retry. |
| **ENG-15** (P2) | `admin-react/src/modules/CwpSettingsPage.jsx`, `admin-react/src/shell/routeRegistry.js`, `admin-react/src/App.jsx` | Created dedicated searchable `/settings` **CWP Settings** route reusing `BillingSettingsTab`, `ReceivingAccountsTab`, `ShiftDefinitionsPanel`, `GeofenceConfigTab`, and `CalendarSettingsPanel` with per-section canonical D-17 permission gating. Removed `'/settings': '/security'` redirect; `/security` remains restricted System Administration with zero permission widening. |
| **ENG-06** (P1) | `db/repositories/contractsPgRepo.js`, `routes/v1/contractsRouter.js` | Pushed multi-BU and multi-city scope filters directly into SQL (`ANY($n::uuid[])`), added bounded `page`/`limit` pagination (default `100`, max `500`), deterministic `ORDER BY c.created_at DESC, c.id DESC`, search filter, and matching `total` count in response (`pagination` metadata). |

### Phase 3 — Billing Workspace, Shared Receive Payment & Send Bill

| Finding / ID | Files Changed | Summary |
|---|---|---|
| **F03** (P0) | `admin-react/src/modules/FinancePage.jsx` | Changed `billContractForm.docType` default from `advance_receipt` to `standard_service_bill` (`billingTrigger: 'periodic_contract'`); replaced raw Contract UUID text input with searchable contract dropdown loaded from `/api/v1/contracts?limit=100`. |
| **ENG-10** (P1) | `admin-react/src/lib/paymentFormHelpers.js`, `admin-react/src/modules/RecordPaymentPage.jsx`, `admin-react/src/modules/FinancePage.jsx` | Extracted canonical shared payment payload builder, mode-matching receiving account selectors, and React Query invalidation keys (`FINANCE_PAYMENT_INVALIDATION_KEYS`). Cleaned up loading vs error display in `RecordPaymentPage.jsx`. |
| **ENG-09** (P1) | `admin-react/src/modules/FinancePage.jsx` | Replaced inline fallback banner with `DependencyErrorBanner`; linked Finance Settings tab directly to `/settings?section=billing` while preserving backward compatibility for `?tab=settings`. |
| **ENG-11** (P1) | `routes/v1/billingV23Router.js`, `admin-react/src/modules/billing/BillingDocumentsTab.jsx` | Added authorized `POST /api/v1/finance/documents/:id/send` endpoint (checks `finance.ar.view` + issue permission + BU/city scope, rejects non-issued docs with `400 DOCUMENT_NOT_ISSUED`, rejects missing contact, dispatches through `communicationEngineService` using seeded `invoice.issued`/`payment.received` templates, logs `DOCUMENT_SEND_REQUESTED` audit event, no public PDF URL). Added **Send** button and language-aware modal to issued document toolbar. |

### Phase 4 — Monthly Salaries & Catalogue Consolidation

| Finding / ID | Files Changed | Summary |
|---|---|---|
| **W01 / W02** | `admin-react/src/modules/PayrollPage.jsx` | Clear `LoadingState` vs blocked error card listing exact failed inputs; framed overview as Monthly Salaries & Compensation with link to `/settings?section=staff` for reusable shift/attendance policies. Preserved backend payroll engine and snapshots. |
| **ENG-14** (P1) | `admin-react/src/modules/SolarWorkspacePage.jsx` | Added canonical ownership banner in AMC Plans linking to `/pricing?tab=solar` without breaking existing solar quote/contract/visit workflows. |

### Phase 5 — Public Lead Capture Reliability

| Finding / ID | Files Changed | Summary |
|---|---|---|
| **ENG-05** (P1) | `public/js/home.js` | Replaced blocking `alert()` popups with accessible inline status panel (`role="alert"` / `aria-live`), double-submit guard (`leadSubmitting`), safe non-JSON response parsing, explicit handling for 429/400/500/network errors, form value preservation on failure, and explicit clickable WhatsApp fallback link. Verified in Chromium against simulated HTTP 500. |

---

## 3. Build, Syntax & Verification Results

### Builds & Typecheck
- `npm run build:admin` → **PASS (exit 0)** (2417 modules; Vite code-split `CwpSettingsPage`, `ReceivingAccountsTab`, `CalendarSettingsPanel`).
- `npm run build:staff` → **PASS (exit 0)** (114 modules).
- `npm run typecheck:staff` → **PASS (exit 0)**.
- `node --check` passed on `scripts/clone_dev_to_prod.js`, `scripts/purge_test_data_from_prod.js`, `routes/v1/router.js`, `routes/v1/contractsRouter.js`, `routes/v1/billingV23Router.js`, `db/repositories/contractsPgRepo.js`, `services/adminService.js`, and `public/js/home.js`.

### Test Suites Executed
- **V2 Targeted Verification (`verify_v2_phases.js`)**: **8/8 PASS (exit 0)** — PDF A4/A5 bytes, SQL pagination/scope pushdown, multi-BU explicit requirement, production strict PG guard, document send RBAC & draft rejection, `home.js` contract, `FinancePage` F03 fix, `/settings` route & `PayrollPage` state separation.
- **`tests/test_connection_resolver.js`**: **7/7 PASS**
- **`tests/test_db_guard_security.js`**: **16/16 PASS** (previously blocked in audit due to missing `pg`)
- **`tests/test_startup_safety.js`**: **PASS**
- **`tests/test_phase1c_migration_safety.js`**: **11/11 PASS**
- **`tests/test_phase10_4_integration_contracts.js`**: **5/5 PASS**
- **`tests/test_wp02_staff_me_today_auth.js`**: **7/7 PASS**
- **`tests/test_b9_6_workflow_assurance.js`**: **PASS** (fixed from FAIL; includes live DB-DEV read-only checks)
- **`tests/test_b9_7_gap_closure.js`**: **PASS** (fixed from FAIL; includes live DB-DEV reports/RBAC checks)
- **Chromium Browser Smoke (`browser_smoke_v2.js`)**: Homepage loaded; **ENG-05** simulated 500 preserved form input and displayed inline error + WhatsApp fallback link; `/admin` and `/staff` rendered with **zero JS page errors**.

### Pre-Existing Failures & Stale Assertions (Reported, Not Silently Altered)
1. `tests/test_phase1_closure.js` (**9/10 PASS**, up from 8/10 after fixing `adminService.js`): Test `6.2` asserts literal substring `staff.can_dcc !== false` in `BookingsPage.jsx`.
2. `tests/test_phase10_stage10_1_command_centre.js`: Test 1 now passes; Test 2 uses a hardcoded 16-route list predating `/tracking`, `/record-payment`, and `/settings`.
3. `tests/test_b4_payroll_and_hours_classifier.js`: Test `8c` (`NULL shift_start/end` expects `dayStatus === 'shift not configured'`, `payableFraction === 1.0`, `flaggedForAdmin === true`) failed — pre-existing mismatch following authoritative shift architecture changes.

---

## 4. Remaining Blockers, Owner Decisions & Deviations

1. **ENG-02 — Tracked Sensitive Exports (Owner Action Required):** Four export files remain tracked in Git (`data/brd_export_20261128T134519Z.json`, `data/brd_export_20261128T140701Z.json`, `data/brd_export_latest.json`, `data/legacy_raw_backup_20261128T134519Z.json`). They are now excluded from Docker builds and future untracked commits, but moving them to encrypted storage, running `git rm --cached`, rotating credentials, and deciding on history rewrite require explicit owner approval.
2. **Docker Clean Image Build (ENG-01 Full Acceptance):** `Dockerfile` and `package.json` are updated and local A4/A5 PDF generation is verified, but a clean Linux Docker image build (`docker build`) was not executed in this environment and remains a deployment gate.
3. **Pending DB-DEV Migrations (`093`–`095`):** DB-DEV is at migration `092` (`62` applied); migrations `093` (`solar_site_visit_requests`), `094` (`staff_cash_custody`), and `095` (`authoritative_workforce_shifts_weekly_off`) exist in the repo and were not executed.
4. **ENG-12 — Authenticated Customer Portal:** Out of scope pending owner decision on identity model and self-service boundaries.
5. **Unresolved Owner Policy Decisions (from `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` & Architecture V2 Ch. 12):** Customer settlement vs staff custody timing, direct cashier verification, billing cycle/due date, discount/refund/write-off authority, D-10 fuel rates, D-12 GST, D-13 refunds, and D-19/D-20 solar pricing remain owner-governed and were not overridden.
6. **External Working-Tree File:** `admin-react/src/components/CustomerContextPanel.jsx` appeared modified in `git status` without edits from this session; preserved untouched per Git safety rules.
7. **Unscoped Large-File Refactoring (ENG-17):** Full decomposition of `adminService.js`, `server.js`, `workforcePgRepo.js`, and `FinancePage.jsx` was intentionally deferred beyond cohesive helper extraction (`paymentFormHelpers.js`, `CwpSettingsPage.jsx`, `DependencyErrorBanner`) to keep changes safe and reversible.


---

## 5. Milestone 2 — Product Architecture V2 Redesign & Gap Closure (25 Dec 2026)

- **Foundational Engineering Gaps Closed:**
  - Verified `DB-DEV` (`ep-weathered-frost-bi6gwflo`): **0** NULL `business_unit_id` rows across `financial_ledger_entries` (243), `billing_documents` (221), and `payments` (56); confirmed **125** total contracts (71 DCC, 54 Solar AMC).
  - Audited all 11 consumers of `/api/v1/contracts`; updated `ContractsPage.jsx`, `SolarWorkspacePage.jsx`, `SolarContractsVisitsTab.jsx` to request `limit=500`, and updated `ReportsPage.jsx` exports to loop pagination until `!hasMore`.
  - Discovered out-of-band schema-vs-ledger drift: migrations `093`, `094`, and `095` objects **already exist** on `DB-DEV`, while `meta.schema_migrations` stops at `092`. Documented safe execution plan without mutating DB-DEV.
  - Tightened `admin-react/src/lib/staffFilters.js` DCC check to fail closed (`Boolean(staff.can_dcc)`).
  - Fixed all 3 previously failing regression tests without gaming assertions: `test_phase1_closure.js` (`10/10`), `test_phase10_stage10_1_command_centre.js` (`6/6` matching 19-route D-17 matrix), and aligned `test_b4_payroll_and_hours_classifier.js` unit `8c` to approved `OD-ATT-02` (`0.0` fail-closed).
- **Billing & Collections Redesign (`FinancePage.jsx`, `BillingDocumentsTab.jsx`):**
  - Consolidated 8 crowded tabs into 5 business tabs (`Bills`, `Payments`, `Verify Queue`, `Credits & Refunds`, `Reconciliation`); removed redundant `Accounts` & `Settings` tabs (with redirects to `/settings?section=payments` and `/settings?section=billing`).
  - Separated **Payment Status** and **Cash Custody** into distinct table columns; added contextual **Receive Payment** action inside Finance header and issued document drawer; added `Bill Contract` shortcut beside unified register.
- **CWP Settings Centre (`CwpSettingsPage.jsx`):**
  - Upgraded to **11 grouped, searchable configuration sections** with live DB-DEV summaries (org counts, policy states, catalogue counts), `auto_verify_hours` editor, single canonical ownership, zero double headers, and strict isolation from `/security`.
- **Staff 360 (`Staff360Panels.jsx`, `StaffPage.jsx`):**
  - Added permission-gated drawer tabs: `Overview`, `Work`, `Performance`, `Salary` (`workforce.payroll.view`), `Collections` (`finance.ar.view`), `KYC`, and `Audit`.
- **Monthly Salaries (`PayrollPage.jsx`, `routeRegistry.js`):**
  - Renamed route to **Monthly Salaries**; default tab switched to `Monthly Processing`; added Salary Month picker, Business Unit filter, and live readiness strip; removed `Overview` and `Access Matrix` from daily tabs.
  - Caught & fixed **React error #310** (hook ordering violation on `useMemo` after early returns) via live Chromium screenshot inspection.
- **Services & Packages (`PricingPackagesPage.jsx`, `SolarWorkspacePage.jsx`):**
  - Wired `?tab=solar`/`?tab=versions` deep-linking; documented canonical ownership and empty legacy `solar_pricing_tiers` vs active `SolarPriceBookPanel` slabs.
- **See full report:** [CWP_V2_ACCEPTANCE_AND_TRACEABILITY_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_V2_ACCEPTANCE_AND_TRACEABILITY_REPORT.md)
