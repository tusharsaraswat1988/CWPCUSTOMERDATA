# CWP Original Phase 10 — Stage 10.1 API Contract

**Document ID:** `CWP_PHASE_10_STAGE_10_1_API_CONTRACT`  
**Date:** 2026-12-16 (Asia/Kolkata `+05:30`)  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2, `docs/roadmap/CWP_PHASE_10_COMMAND_CENTRE_IMPLEMENTATION_PLAN.md`  
**Status:** Implemented (Stage 10.1 Foundation; PostgreSQL partial on `001`–`048`, Phase 3–7 canonical tables `050`–`056` unexecuted)

---

## 1. Common Transport, Auth & Security Invariants (`/api/v1/*`)

- **Router:** `routes/v1/router.js` (`handleApiV1Request`)
- **Authentication:** Server-side session via HttpOnly cookie (`cwp_adm_sess`) or Bearer token (`Authorization`), resolved exclusively via `securityPolicyService.authenticateRequest`.
- **CSRF:** Mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) using cookie authentication require valid `X-CSRF-Token`.
- **Privilege Escalation Prevention:** Client-supplied `role`, `adminRole`, `isSuperadmin`, `authorizedBusinessUnitIds`, `authorizedCityIds`, `authorizedZoneIds` are stripped via `orgScopeService.stripEscalationFields`.
- **Response Envelope:**
  - Success: `{ "success": true, "data": { ... }, "requestId": "..." }`
  - Error: `{ "success": false, "error": { "code": "...", "message": "..." }, "requestId": "..." }`

---

## 2. Command Centre Endpoints (`routes/v1/commandCentreRouter.js`)

### 2.1 `GET /api/v1/command-centre/overview`

Returns the 12-widget Command Centre payload scoped strictly to the authenticated admin's D-17 role and organizational boundaries (`businessUnitIds`, `cityIds`, `zoneIds`, `routeIds`).

- **Permissions:**
  - Actor type must be `'admin'` (`403 FORBIDDEN` otherwise).
  - Requires `org.read` (`403 ROLE_PERMISSION_DENIED` for `cleaner`/`field_staff` and `customer`).
  - Optional query filters `businessUnitId`, `cityId`, `zoneId` are validated against actor's D-17 scope (`403 CROSS_BU_DENIED`, `403 CROSS_CITY_DENIED`, `403 UNAUTHORIZED_ZONE_DENIED`).
- **Query Parameters:**
  - `date` (optional, `YYYY-MM-DD`, defaults to current `Asia/Kolkata` date; invalid format returns `400 INVALID_DATE`).
  - `businessUnitId` (optional UUID)
  - `cityId` (optional UUID)
  - `zoneId` (optional UUID)
- **Response `data`:**
  - `operationalDate` (`YYYY-MM-DD`)
  - `timezone` (`"Asia/Kolkata"`)
  - `generatedAt` (ISO-8601 UTC timestamp)
  - `actor`: `{ role, isSuperadmin }`
  - `scopeApplied`: `{ businessUnitIds, cityIds, zoneIds, routeIds }`
  - `readiness`: `{ overallStatus: "foundation_partial" | "database_unavailable", productionReady: false, pgConfigured, totalWidgets: 12, availableWidgets, partialWidgets, unavailableWidgets, restrictedWidgets, pendingMigrations }`
  - `widgets`: Array of 12 widget objects, each with:
    - `number` (`1..12`), `key`, `title`, `description`
    - `canonicalSource`, `actualSource` (`null` if unavailable/restricted)
    - `visibility`: `"visible" | "restricted"`
    - `status`: `"available" | "partial" | "unavailable" | "restricted"`
    - `unavailableReason`: string or `null`
    - `missingDependencies`: `string[]`
    - `drillDown`: `{ label, route, vanillaTab }`
    - `metrics`: object or `null` (`null` whenever `status` is `"unavailable"` or `"restricted"` — never fake zeroes)

#### 12-Widget Canonical Data Source & Stage 10.1 Status Matrix

| # | Key | Canonical Target Source | Current Stage 10.1 Source | Stage 10.1 Status | Role Visibility |
|---:|---|---|---|---|---|
| 1 | `todays_dcc_expected_work` | `dccRecurrenceService` / `work_occurrences` (`053`/`054`) | `postgresql:public.dcc_daily_jobs` | `partial` (or `unavailable` if `050` scope cols missing for city/zone/BU) | `superadmin`, `bu_admin`, `city_manager`, `supervisor`/`team_lead` |
| 2 | `todays_other_bookings` | `unifiedBookingService` / `work_occurrences` (`053`) | `postgresql:public.service_jobs` | `partial` | `superadmin`, `bu_admin`, `city_manager`, `supervisor`/`team_lead` |
| 3 | `unassigned_work_queue` | `staffOperationsService` (`053`/`056`) + `routesRepo` | `postgresql:public.service_jobs + bookings + route_stops` | `partial` | `superadmin`, `bu_admin`, `city_manager`, `supervisor`/`team_lead` |
| 4 | `overdue_and_carry_forward` | `dcc_carry_forwards` (`054`) + `service_jobs` | `postgresql:public.service_jobs` (`carryForwardStatus: 'unavailable'`) | `partial` | `superadmin`, `bu_admin`, `city_manager`, `supervisor`/`team_lead` |
| 5 | `wip_and_completed_work` | `work_occurrences` (`053`) + `service_jobs` + `dcc_daily_jobs` | `postgresql:public.service_jobs + dcc_daily_jobs` | `partial` | `superadmin`, `bu_admin`, `city_manager`, `supervisor`/`team_lead` |
| 6 | `customer_unavailable_and_skipped` | `dccRecurrenceService` (`054`) | `postgresql:public.dcc_daily_jobs` (`customerSkippedStatus: 'unavailable'`) | `partial` | `superadmin`, `bu_admin`, `city_manager`, `supervisor`/`team_lead` |
| 7 | `staff_attendance_and_availability` | `attendanceShiftService` (`056`) + `staff_attendance_logs` (`045`) | `postgresql:public.staff + staff_attendance_logs` | `partial` | `superadmin`, `bu_admin`, `city_manager`, `supervisor`/`team_lead` |
| 8 | `closures_and_schedule_conflicts` | `operationalCalendarService` + `slotCapacityService` (`053`) | None (`053` unexecuted; in-memory excluded) | `unavailable` | `superadmin`, `bu_admin`, `city_manager` |
| 9 | `upcoming_solar_amc_visits` | `solarAmcService` / `contracts` + `contract_visits` (`054`) | None (`054` unexecuted; in-memory excluded) | `unavailable` | `superadmin`, `bu_admin`, `city_manager` |
| 10 | `expiring_packages_and_entitlements` | `contractService` (`054`) + `entitlement_accounts` (`052`) + `bookings` | `postgresql:public.bookings` (`052`/`054` `unavailable`) | `partial` | `superadmin`, `bu_admin`, `city_manager`, `finance_admin` |
| 11 | `unpaid_and_overdue_invoices` | `receivablesService` / `gstInvoiceService` (`055`) + `paymentsRepo` (`042`/`044`) | `postgresql:public.v_payments_effective + bookings` (`055` `unavailable`) | `partial` | `superadmin`, `finance_admin` (`restricted` for `bu_admin`, `city_manager`, `supervisor`) |
| 12 | `alerts_requiring_manager_action` | Aggregated from visible PG signals #1–#11 | Derived strictly from role-visible PG widgets | `partial` | `superadmin`, `bu_admin`, `city_manager`, `finance_admin`, `supervisor`/`team_lead` |

---

### 2.2 `GET /api/v1/command-centre/alerts`

Returns the actionable priority alert inbox derived strictly from the actor's role-visible PostgreSQL-backed widgets, plus `unavailableAlertSources` listing unintegrated (`052`–`056`) domains.

- **Permissions & Query Parameters:** Identical to `GET /api/v1/command-centre/overview`.
- **Response `data`:**
  - `operationalDate`, `timezone`, `generatedAt`, `actor`, `scopeApplied`, `readiness`, `status`
  - `alerts`: Array of `{ id, widgetKey, severity, title, count, amount, actionLabel, targetRoute, vanillaTab, source }`
  - `unavailableAlertSources`: Array of `{ widgetKey, title, reason, missingDependencies }`

---

## 3. Finance Verification & Contract Billing Endpoints (`routes/v1/financeRouter.js`)

*(Note: Phase 6 `/api/v1/finance/*` router currently operates over `createInMemory*Store()` pending `055` PostgreSQL repository wiring; Phase 1A/1B PostgreSQL manual payment verification continues via `POST /api` `verifyStaffPayment`.)*

### 3.1 `POST /api/v1/finance/billing/contract`
- **Permission:** `finance.payment.record` (+ BU scope).
- **Updated Default (`services/billingIntegrationService.js`):**
  - `billingTrigger` now defaults to `'advance'` when omitted (matching SOT §9.2).
  - Explicit `'periodic_contract'` (or other valid triggers in `BILLING_TRIGGERS`) is preserved when supplied.

### 3.2 `POST /api/v1/finance/payments`
- **Permission:** `finance.payment.record` (+ BU scope).
- **Updated Behaviour (`services/receivablesService.js`):**
  - Always creates manual payments in `verificationStatus: 'pending_verification'`, `unallocatedAmount: 0`, `pendingAmount: amount` (ignores any spoofed `verificationStatus: 'confirmed'`).
  - Does **not** post a confirmed ledger credit or reduce confirmed receivables until verified.
  - Allocation (`POST /api/v1/finance/payments/:id/allocate`) and refund requests (`POST /api/v1/finance/refunds`) reject non-confirmed payments with `409 PAYMENT_NOT_CONFIRMED`.

### 3.3 `GET /api/v1/finance/payments`
- **Permission:** `finance.ar.view` (+ BU scope).
- **Query Params:** `businessUnitId`, `customerId`, `verificationStatus` (`pending_verification` | `confirmed` | `rejected` | `reversed` | `all`).

### 3.4 `GET /api/v1/finance/payments/pending`
- **Permission:** `finance.ar.view` (+ BU scope).
- **Response `data`:** `{ payments, count, totalAmount }`.

### 3.5 `POST /api/v1/finance/payments/:id/verify`
- **Permission:** `finance.payment.record` (+ BU scope).
- **Headers / Body:** Optional `Idempotency-Key` header or `idempotencyKey` body field.
- **Body:**
  - `action`: `'confirm' | 'reject'` (required; `400 INVALID_VERIFICATION_ACTION` otherwise)
  - `reason`: required for `'reject'` (`400 REJECTION_REASON_REQUIRED`), optional for `'confirm'`
  - `receivingAccountId`, `paymentDate`, `referenceNo`: optional adjustments during `'confirm'` (validated within same BU & unique UTR check)
- **Invariants:**
  - Only transitions from `pending_verification` (`409 INVALID_PAYMENT_STATE` otherwise).
  - `'confirm'` sets `verificationStatus = 'confirmed'`, `unallocatedAmount = amount`, posts idempotent credit entry to `ledgerEngine`, and logs a `confirmed_by_finance` verification event.
  - `'reject'` sets `verificationStatus = 'rejected'`, keeps `unallocatedAmount = 0`, releases reference key, and logs a `rejected_by_finance` verification event.
