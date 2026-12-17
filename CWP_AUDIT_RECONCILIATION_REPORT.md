# CWP Audit Reconciliation Report — Pre-Implementation Gate

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Git HEAD Inspected:** `a2c6b50` (`2026-12-17 08:32:51 +0530`)  
**Mode:** **STRICT READ-ONLY RECONCILIATION — ZERO CODE OR DB MUTATIONS**  

---

## 1. Reconciliation of `GAP-010` and Historical Financial Corrections

### 1.1 Three Distinct Neon Environments Identified

Read-only SQL inspection on `2026-12-17` plus historical cutover logs ([CWP_FINAL_NEON_DATA_DIFFERENCE_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_FINAL_NEON_DATA_DIFFERENCE_REPORT.md), [CWP_FINAL_NEON_FINANCIAL_AND_DATA_RECONCILIATION.md](file:///d:/cwp%20customer%20data%20app/CWP_FINAL_NEON_FINANCIAL_AND_DATA_RECONCILIATION.md), [CWP_FINAL_RAILWAY_CUTOVER_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_FINAL_RAILWAY_CUTOVER_REPORT.md)) reveal **three separate Neon PostgreSQL databases**:

| Database Label | Endpoint Hostname | Where Configured | Schema State (`2026-12-17`) | Verified Data State |
|---|---|---|---|---|
| **DB-A: Original Source Neon** | `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech` | `.env.prod.env` in `d:\cwp customer data app\` | **Verified Live Read-Only SQL (`2026-12-17`):** `48` migrations (`max_ver = '048'`, `financial_ledger_entries` does not exist) | `49` bookings (`total = ₹67,800.00`, `paid = ₹0.00`, `due = ₹68,100.00`, **variance = `-₹300.00`**, `discrepant_rows = 2`, **`null_bu_rows = 49`**); `0` payments; `19` active `subscriptions`; `staff_auth.display_pin = true`. |
| **DB-B: New Development / Live Production Neon (`cwpdetailers.in`)** | `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` | Configured on Railway (`CWP DETAILERS PROD` since `2026-12-16 11:45Z`) and previously in `E:\CWP DATA APP\cwp customer data app\.env` (**NOT** present in `d:\cwp customer data app\.env*`) | Documented post-cutover (`2026-12-16 18:35 IST`): `58` migrations (`001–058`). Corroborated by `2026-12-17` live screenshot `media_1797475688064_f43bbebe.jpg` (`Migrations 001–058`). | Documented (`2026-12-16 18:35 IST`) & corroborated by live screenshot `media_1797475688127_08bcc5c6.jpg` (`49` bookings, `Outstanding ₹66,200.00`, `Rohit Rupani Paid ₹1,600.00`): **variance = `₹0.00`**, `discrepant_rows = 0`, **`null_bu_rows = 0`** (`VNS-HQ` backfill executed, `audit_logs #170`). |
| **DB-C: Stale Workspace Local `.env` DB** | `ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech` | `.env` in `d:\cwp customer data app\` | **Verified Live Read-Only SQL (`2026-12-17`):** `15` migrations (`max_ver = '046'`), NO `financial_ledger_entries`, NO `subscriptions` | `213` old/synthetic bookings (`total = ₹339,776.00`, `paid = ₹400.00`, `due = ₹4,300.00`, `variance = ₹335,076.00`, `210` discrepant, **`null_bu_rows = 213`**); neither `0f1fa1c3` nor `1b38c473` exists. |

### 1.2 Direct Answers to the Six Audit Questions

1. **Which database/environment did the prior audit query?**  
   The prior `2026-12-17` baseline audit did **not** execute SQL against a database for `GAP-010`; it read [CWP_OWNER_DECISION_CLOSURE_REGISTER.md](file:///d:/cwp%20customer%20data%20app/CWP_OWNER_DECISION_CLOSURE_REGISTER.md) (snapshot from `2026-12-16 17:40 IST`, before `17:52` Case A/B execution and `18:35` `VNS-HQ` backfill on DB-B) and [CWP_OWNER_DECISION_STATUS_REGISTER.md](file:///d:/cwp%20customer%20data%20app/CWP_OWNER_DECISION_STATUS_REGISTER.md). As a result, `GAP-010` misclassified DB-B's already-completed corrections as still pending.
2. **Current state of both booking IDs in Original Source (DB-A `ep-gentle-flower-aoym4u09` — live SQL `2026-12-17`):**
   - **Case A (`0f1fa1c3-5ce5-42bc-be42-ca6397527580`):** `status = 'cancelled'`, `payment_status = 'unpaid'`, `total_amount = ₹0.00`, `paid_amount = ₹0.00`, `due_amount = ₹1,900.00`, `business_unit_id = NULL`, `historical_reconciliation_status = NULL`, `notes = "[CANCELLED | Customer asked to stop] [Waived / No Charge]"`.
   - **Case B (`1b38c473-e517-4db9-a7a0-460a1f315234`):** `status = 'active'`, `payment_status = 'unpaid'`, `total_amount = ₹1,600.00`, `paid_amount = ₹0.00`, `due_amount = ₹0.00`, `business_unit_id = NULL`, `historical_reconciliation_status = NULL`, `notes = NULL`.
3. **Current state of both booking IDs in DB-B (`ep-round-glitter-bias6ik4`, live `cwpdetailers.in` target):**
   - Credentials for DB-B are not in `d:\cwp customer data app\.env*` (they live in Railway / `E:\CWP DATA APP\...`), so direct SQL from this directory was not possible.
   - However, [CWP_OWNER_APPROVED_FINANCIAL_CORRECTIONS_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_OWNER_APPROVED_FINANCIAL_CORRECTIONS_REPORT.md), [CWP_FINAL_NEON_FINANCIAL_AND_DATA_RECONCILIATION.md](file:///d:/cwp%20customer%20data%20app/CWP_FINAL_NEON_FINANCIAL_AND_DATA_RECONCILIATION.md), and the `2026-12-17 08:05 IST` live production screenshot (`media_1797475688127_08bcc5c6.jpg`) confirm:
     - **Case A (`0f1fa1c3`):** `due_amount = ₹0.00`, `historical_reconciliation_status = 'reconciled'`, `financial_ledger_entries` `ccea3305` (`write_off`, `₹1,900.00`), `audit_logs #168`.
     - **Case B (`1b38c473`):** `paid_amount = ₹1,600.00`, `due_amount = ₹0.00`, `payment_status = 'paid'` (confirmed directly on `Rohit Rupani` row in `media_1797475688127_08bcc5c6.jpg`), `payments` `c92e4653` (`VNS/RCPT/26-27/0001`), `payment_allocations` `98335b3e`, `financial_ledger_entries` `1f48e678`, `audit_logs #169`.
4. **Does the `-₹300.00` variance still exist?**
   - **Original Source (DB-A `ep-gentle-flower-aoym4u09`):** **YES** (`₹67,800 - ₹0 - ₹68,100 = -₹300.00`, untouched snapshot).
   - **New Neon / Current Production (`cwpdetailers.in`, DB-B `ep-round-glitter-bias6ik4`):** **NO** (`₹67,800 - ₹1,600 - ₹66,200 = ₹0.00`; confirmed in screenshot `media_1797475688127_08bcc5c6.jpg` showing `Outstanding ₹66,200.00`).
   - **Local `.env` (DB-C `ep-wild-wave-b3b9l7xf`):** Completely different stale test DB (`₹335,076.00` synthetic mismatch, missing migrations `047–058`).
5. **Is the 49-booking `null-BU` finding still valid?**
   - **Original Source (DB-A):** **YES** (`49 / 49` rows have `business_unit_id IS NULL`).
   - **DB-B (`ep-round-glitter-bias6ik4`):** **NO — Already Executed** (`null_bu_rows = 0`, `audit_logs #170`, verified in [CWP_FINAL_NEON_FINANCIAL_AND_DATA_RECONCILIATION.md](file:///d:/cwp%20customer%20data%20app/CWP_FINAL_NEON_FINANCIAL_AND_DATA_RECONCILIATION.md) §1 & §4).
   - **Local `.env` (DB-C):** Out-of-sync (`213 / 213` null-BU rows).
6. **Has the approved `VNS-HQ` backfill been executed anywhere?**
   - **YES**, executed atomically on DB-B (`ep-round-glitter-bias6ik4`) on `2026-12-16` (`49` rows assigned to `820ad6c1-a465-48b8-91ff-1cb879deb576` `VNS-HQ`, `audit_logs #170`). It has **not** been executed on DB-A (frozen pre-cutover source) or DB-C (stale local `.env`).

### 1.3 Separated Findings (A, B, C)

- **Finding A — Historical Financial Reconciliation (`Case A ₹1,900` + `Case B ₹1,600`):** **CLOSED on Active Production DB-B (`ep-round-glitter-bias6ik4`)** (`variance = ₹0.00`, `discrepant_rows = 0`). Remaining open only on frozen historical DB-A (`ep-gentle-flower-aoym4u09`) which Railway no longer targets.
- **Finding B — Business-Unit Backfill (`49` bookings -> `VNS-HQ`):** **CLOSED on Active Production DB-B (`ep-round-glitter-bias6ik4`)** (`null_bu = 0`, `audit_logs #170`). Still open on frozen DB-A and stale DB-C. Meanwhile, `19` active `subscriptions` (`OBS-Q1-LEG`) and `staff_auth.display_pin` (`OPS-P1C-PIN`) remain open architectural/schema cleanup items.
- **Finding C — Environment Synchronization Hazard (`.env` Drift — `NEW FINDING`):**
  1. `d:\cwp customer data app\.env` points to **DB-C (`ep-wild-wave-b3b9l7xf`)**, which only has migrations up to `046` and stale synthetic data (`213` bookings), NOT a clone of DB-B (`058`). Any local dev/PG testing run from this workspace without refreshing `.env` against a fresh dev branch of DB-B tests against an incompatible `046` schema!
  2. `d:\cwp customer data app\.env.prod.env` still points to frozen DB-A (`ep-gentle-flower-aoym4u09`), whereas live Railway production runs on DB-B (`ep-round-glitter-bias6ik4`).

---

## 2. Endpoint-Level Dual-Backend Reconciliation (All 9 Modules)

### 2.1 Assessment of Earlier Implementation Claims

| Earlier Claim (Source Report) | Forensic Verdict | Exact Nuance |
|---|---|---|
| *"Five Track B1 PG adapters wired and verified"* ([CWP_DATABASE_INTEGRATION_ACCEPTANCE_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_DATABASE_INTEGRATION_ACCEPTANCE_REPORT.md)) | **OVERSTATED as end-to-end; VALID for specific adapter functions only** | Look at `tests/test_track_b1_pg_adapters.js:3`: *"Uses isolated in-process SQL query mocks. Does NOT connect to any live PostgreSQL database."* And across the 7 `/api/v1/*` routers, PG wiring was implemented **partially per-route**: e.g., `catalogueRouter` (`10/15` PG), `bookingsRouter` (`6/11` PG), `contractsRouter` (`7/15` PG), `financeRouter` (`16/22` PG), `payrollRouter` (`6/18` PG), `workforceRouter` (`0/23` PG), `orgRouter` (`3/3` GETs PG). Worse, **React Admin modules still call legacy `POST /api` (`001–048`)** instead of `/api/v1/*`. |
| *"Command Centre 12/12 widgets Live PG"* ([CWP_COMMAND_CENTRE_LIVE_INTEGRATION_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_COMMAND_CENTRE_LIVE_INTEGRATION_REPORT.md)) | **MOSTLY VALID (Backend PG Read Model Live; 1 Drill-Down Bug + Missing UI Loops)** | `commandCentreService.js` really does query live PG tables (`001–058`) for all 12 widgets with D-17 scoping (`DashboardPage.jsx`). Overstatement is only operational: Widget #9 key mismatch (`solar_amc_scheduled_visits` vs `upcoming_solar_amc_visits`), no SSE auto-refresh, and widgets #7/#8/#9/#10 read tables (`leave_requests`, `operational_closures`, `contracts`, `entitlement_accounts`) whose Admin management UIs are missing or disconnected. |

---

### 2.2 Per-Route Verification Matrix (`routes/v1/*` & `POST /api` Active Production Paths)

#### Module 1: Catalogue (`admin-react` -> `CataloguePage.jsx` + `routes/v1/catalogueRouter.js`)

| Workflow | Frontend Action | Actual API | Backend Handler | Persistence | Transaction | Read-Back | Restart Persistence | Authorization | Result |
|---|---|---|---|---|---|---|---|---|---|
| List Services (Active UI) | `CataloguePage.jsx` `useQuery` | `POST /api` (`getServices`) | `server.js:7792` -> `catalogRepo.getServices` | **PG:** `public.services` (`001–048`) | Read | Same (`getServices`) | Verified (`media_1797475688064_d5149ce8.jpg`) | `ACTION_POLICY`: `admin`, `requiredPermissions: null` | **Legacy Logic** (bypasses `service_versions`) |
| Save Service (Active UI) | `CataloguePage.jsx` `saveSvcMut` | `POST /api` (`saveService`) | `server.js:7803` -> `catalogRepo.saveService` | **PG:** `public.services` | No TX (`catalogRepo`) | `getServices` | Verified | **NONE** (`requiredPermissions: null`, `GAP-001`) | **Legacy Logic** (6 flat fields; overwrites row directly) |
| Delete Service (Active UI) | `CataloguePage.jsx` `delSvcMut` | `POST /api` (`deleteService`) | `server.js:7941` -> `catalogRepo.deleteService` (`130`) | **PG:** hard `DELETE FROM public.services` | No TX | `getServices` | Verified | **NONE** (`GAP-001`) | **Broken Rule** (`GAP-006`: hard delete) |
| Save Add-on (Active UI) | `CataloguePage.jsx` `saveAddonMut` | `POST /api` (`saveAddon`) | `server.js:7890` -> `catalogRepo.saveAddon` (`479`) | **PG:** `public.addons` (drops `code`, `description`, `status='inactive'`) | No TX | `getAddons` | Partial | **NONE** (`GAP-001`) | **Broken** (`GAP-014`) |
| Delete Add-on (Active UI) | `CataloguePage.jsx` `delAddonMut` | `POST /api` (`deleteAddon`) | `server.js:7989` -> `catalogRepo.deleteAddon` (`522`) | **PG:** hard `DELETE FROM public.addons` | No TX | `getAddons` | Verified | **NONE** (`GAP-001`) | **Broken Rule** (`GAP-006`) |
| v1 List Services / Packages / Add-ons | *Unwired in UI* | `GET /api/v1/catalogue/{services,packages,addons}` | `catalogueRouter.js:34,86,138` | **PG** (`usePg=true`): `db.query` joining `*_versions` | Read | Same | PG-backed (UI unused) | `assertPermission('org.read')` + `assertCityAccess` | **Backend Only** |
| v1 Draft Service / Package / Add-on | *Unwired in UI* | `POST /api/v1/catalogue/{services,packages,addons}` | `catalogueRouter.js:54,106,157` | **PG** (`usePg=true`): `catPg.create*Version` | Single INSERT | `GET /api/v1/catalogue/*` | PG-backed (UI unused) | `assertPermission('ops.bookings.manage')` | **Backend Only** |
| v1 Publish Service / Package | *Unwired in UI* | `POST /api/v1/catalogue/{services,packages}/:id/publish` | `catalogueRouter.js:67,119` | **PG** (`usePg=true`): `UPDATE service_versions` / `package_versions` | Single UPDATE | `GET /api/v1/catalogue/*` | PG-backed (UI unused) | `isSuperadmin \|\| role === 'business_unit_admin'` | **Backend Only** |
| v1 Publish Add-on | *Unwired in UI* | `POST /api/v1/catalogue/addons/:versionId/publish` | `catalogueRouter.js:170` | **IN-MEMORY ONLY** (`usePg` omitted -> `cat.publishAddonVersion`) | None | In-memory only | **Lost on restart** | `isSuperadmin \|\| role === 'business_unit_admin'` | **Broken (`usePg` missing)** |

#### Module 2: Pricing (`admin-react` -> `PricingPackagesPage.jsx` + `routes/v1/catalogueRouter.js`)

| Workflow | Frontend Action | Actual API | Backend Handler | Persistence | Transaction | Read-Back | Restart Persistence | Authorization | Result |
|---|---|---|---|---|---|---|---|---|---|
| List / Save Package (Active UI) | `PricingPackagesPage.jsx` `savePkgMut` | `POST /api` (`getPackages`, `savePackage`) | `server.js:8734,7823` -> `catalogRepo.savePackage` (`199`) | **PG:** `packages`, `package_items` — **AND mutates `booking_consumables` & `bookings` (`292-331`)** | No TX | `getPackages` | Verified | **NONE** (`GAP-001`) | **Critical Rule Violation (`GAP-002`)** |
| Pricing Quote Simulator | `PricingPackagesPage.jsx:225` `quoteMut` | `POST /api/v1/catalogue/pricing/quote` | `catalogueRouter.js:181` -> `pricingService.calculateQuote` | **IN-MEMORY ONLY** (`cat.store.packageVersions.get(...)` empty + throws `CLIENT_PRICE_REJECTED`) | None | Returns quote object directly | **Fails in PG mode** | `assertPermission('org.read')` + `assertCityAccess` | **Broken (`GAP-003`)** |
| Solar Pricing Tiers | *No UI in React* | `POST /api` (`getSolarPricingTiers`, `saveSolarPricingTier`) | `server.js:7842,7853` -> `catalogRepo` (`359-458`) | **PG:** `public.solar_pricing_tiers` | Single query | `getSolarPricingTiers` | PG-backed | **NONE** (`GAP-001`) | **Backend Only (`GAP-015`)** |

#### Module 3: Entitlements (`CustomerProfileDrawer.jsx` / `BookingsPage.jsx` / `catalogueRouter.js`)

| Workflow | Frontend Action | Actual API | Backend Handler | Persistence | Transaction | Read-Back | Restart Persistence | Authorization | Result |
|---|---|---|---|---|---|---|---|---|---|
| Customer 360 Entitlements & Ledger | `CustomerProfileDrawer.jsx` `useEffect` | `GET /api/v1/catalogue/entitlements/customer/:id`, `/:accountId/ledger` | `catalogueRouter.js:215,291` | **PG** (`usePg=true`): `entitlement_accounts`, `entitlement_ledger`, `booking_consumables` | Read | Same | PG-backed (only for rows created in `052`) | `crm.customers.read` + BU/city check | **Partial** (`createBooking` never populates `052`) |
| Balances Summary (Referenced in `ContractsPage`) | `ContractsPage.jsx:604` (UI static text only, never called) | `GET /api/v1/catalogue/entitlements/balances` | **DOES NOT EXIST** in `catalogueRouter.js` | N/A | N/A | N/A | N/A | N/A | **Broken Reference (`GAP-018`)** |
| Issue / Consume / Reverse Entitlements | *Unwired in UI* | `POST /api/v1/catalogue/entitlements/{issue,:id/consume,:id/reverse}` | `catalogueRouter.js:336,357,378` | **IN-MEMORY ONLY** (`cat.store` + `ent.*`; `catPg.applyEntitlementEvent` exists in `catalogueEntitlementsPgRepo.js:233` with `BEGIN/FOR UPDATE/COMMIT` but is **not wired**!) | None in router | In-memory | **Lost on restart** | `ops.bookings.manage` / `ops.work.verify` | **Broken (`GAP-008`)** |

#### Module 4: Bookings (`BookingsPage.jsx` + `OperationsPage.jsx` + `routes/v1/bookingsRouter.js`)

| Workflow | Frontend Action | Actual API | Backend Handler | Persistence | Transaction | Read-Back | Restart Persistence | Authorization | Result |
|---|---|---|---|---|---|---|---|---|---|
| Create / Update / Cancel Booking (Active UI) | `BookingsPage.jsx` `createMut`, `updateMut`, `cancelMut` | `POST /api` (`createBooking`, `updateBooking`, `cancelAndSettleBooking`) | `server.js:9152,8796,9382` -> `bookingService` / `bookingsRepo` | **PG:** `bookings`, `service_jobs`, `booking_consumables` (`001–048`; misses `purchase_snapshots`/`entitlement_accounts`) | `cancelAndSettle`: `tx=true`; `createBooking`: `tx=false` | `getBookings` | Verified | `ACTION_POLICY`: `admin`, `requiredPermissions: null` | **Partial (`GAP-008, GAP-021`)** |
| Job Assign / Reassign / Reschedule / Verify (Active UI) | `BookingsPage.jsx` & `OperationsPage.jsx` | `POST /api` (`assignSpecialJob`, `reassignSpecialJob`, `rescheduleServiceJob`, `verifySpecialJob`, `completeSpecialJob`) | `server.js:7406,7558,9924,8691,10793` | **PG:** `service_jobs`, `booking_consumables`, `bookings` | `verify`: check `bookingService`; `reschedule`/`complete`/`fail`: `tx=true` | `getSpecialJobs` | Verified | `admin` (`start/complete/cancel` use `evaluatePermission`; `assign/reassign/verify/reschedule` have `null`) | **Partial (`GAP-001, GAP-012`)** |
| DCC Daily Jobs & Route Temp Cover (Active UI) | `OperationsPage.jsx` | `POST /api` (`generateDccDailyJobs`, `updateDailyCleanReportStatus`, `createTempRouteAssignment`, `endTempRouteAssignment`) | `server.js:8593,6894,8449,8518` | **PG:** `dcc_daily_jobs`, `route_temp_assignments` (`updateDailyCleanReportStatus` skips `audit_logs`!) | Single queries | `getDailyCleanReports`, `getTempRouteAssignments` | Verified | **NONE** (`GAP-001`) | **Partial (`GAP-007, GAP-016`)** |
| v1 List Bookings / Slots / Calendar / Reserve / Occurrence Outcome | *Unwired in UI* (`BookingsPage` shows static notice) | `GET /api/v1/bookings`, `GET /slots`, `POST /calendar/config`, `POST /calendar/closures`, `POST /slots/reserve`, `POST /occurrences/:id/outcome` | `bookingsRouter.js:36,51,72,100,129,142` | **PG** (`usePg=true`): `bookings`, `operating_hours`, `operational_closures`, `slot_reservations`, `work_occurrences` | `reserveSlot` & `recordWorkOccurrenceOutcome`: `BEGIN/FOR UPDATE/COMMIT`; `config`/`closures`: single INSERT | `GET /api/v1/bookings/slots` | Verified in PG via Track B1 live check | `org.read` / `org.zone.manage` / `ops.bookings.manage` / `ops.work.execute` + BU/city checks | **Backend Only (`GAP-017`)** |
| v1 Create / Assign / Start / Complete / Cancel Booking | *Unwired in UI* | `POST /api/v1/bookings`, `/:id/{assign,start,complete,cancel}` | `bookingsRouter.js:154,176,186,195,206` | **IN-MEMORY ONLY** (`usePg` absent -> `unifiedBookingService` `bookings.*`) | None | In-memory | **Lost on restart** | `ops.bookings.manage` / `ops.work.execute` | **Broken (`usePg` missing)** |

#### Module 5: Contracts (`ContractsPage.jsx` + `CustomerProfileDrawer.jsx` + `routes/v1/contractsRouter.js`)

| Workflow | Frontend Action | Actual API | Backend Handler | Persistence | Transaction | Read-Back | Restart Persistence | Authorization | Result |
|---|---|---|---|---|---|---|---|---|---|
| Contracts Overview & Pause/Resume (Active UI) | `ContractsPage.jsx` | `POST /api` (`getBookings`, `getConsumablesWatchlist`, `getDueConsumables`, `updateBooking`) | `server.js:8777,10005,9961,8796` | **PG:** `bookings`, `booking_consumables` (legacy tables, NOT `contracts`) | `updateBooking` single update | `getBookings` | Verified | `ACTION_POLICY` (`requiredPermissions: null`) | **Legacy / Split (`GAP-018`)** |
| v1 List / Detail / Customer Portal Contracts | `CustomerProfileDrawer.jsx` reads `/contracts?customerId=...`; `ContractsPage` does **not** call it | `GET /api/v1/contracts`, `/my`, `/:id` | `contractsRouter.js:49,70,120` | **PG** (`usePg=true`): `contractsPg.listContracts` / `db.query` | Read | Same | PG-backed | `ops.contracts.read` / `portal.self.read` + BU/city check | **Partial (read in drawer only)** |
| v1 Create / Cancel / Amend / Solar Inspection | *Unwired in UI* (`not_integrated` tab is static cards) | `POST /api/v1/contracts`, `/:id/cancel`, `/:id/amend`, `/:id/inspections` | `contractsRouter.js:142,239,292,317` | **PG** (`usePg=true`): `contractsPg.{createContract,appendAmendment,recordSolarInspection}` & `db.withTransaction` | `create`, `cancel`, `amend`: `tx=true`; `inspections`: `tx=false` | `GET /api/v1/contracts/:id` | PG-backed | `ops.contracts.manage` + BU check on create | **Backend Only (`GAP-018`)** |
| v1 Activate / Suspend / Resume / Terminate / Renew / Staff-Assign / Reconcile | *Unwired in UI* | `POST /api/v1/contracts/:id/{activate,suspend,resume,terminate,renewal-quote,renew,staff-assign}`, `GET /:id/reconcile` | `contractsRouter.js:208,219,229,260,271,281,307,332` | **IN-MEMORY ONLY** (`usePg` absent -> `contracts.*` / `dccSvc.*`) | None | In-memory (`404` on PG contract IDs) | **Lost on restart** | `ops.contracts.manage` / `ops.contracts.read` | **Broken (`GAP-018`)** |

#### Module 6: Finance (`FinancePage.jsx` + `CustomerProfileDrawer.jsx` + `routes/v1/financeRouter.js`)

| Workflow | Frontend Action | Actual API | Backend Handler | Persistence | Transaction | Read-Back | Restart Persistence | Authorization | Result |
|---|---|---|---|---|---|---|---|---|---|
| Payment Record / Verify / Allocate / Reverse (Active UI) | `FinancePage.jsx` mutations | `POST /api` (`recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reversePaymentAllocation`) | `server.js:9575,9603,9626,9649` -> `paymentService` | **PG:** `payments`, `payment_allocations`, `payment_verification_events`, `bookings` | `withTransaction` (`tx=true` in `paymentService.js`) | `getPayments`, `getFinanceBootstrap` | Verified (`c92e4653` live) | `checkAdminBusinessUnitAccess` ONLY (**NO D-17 role permission check on `verify`/`allocate`/`correct`, `GAP-001`!**) | **Partial (`GAP-001, GAP-034, GAP-035`)** |
| v1 Read Finance Summary / Invoices / Payments / Ledger / Accounts / Reconcile | `FinancePage.jsx` calls `GET /invoices`, `GET /reconcile`; `CustomerProfileDrawer` calls `GET /customer/:id/summary` | `GET /api/v1/finance/{my,ledger,receiving-accounts,invoices,customer/:id/summary,payments,payments/pending,receivables,reconcile}` | `financeRouter.js:86,121,155,257,354,449,475,683,764` | **PG** (`usePg=true`): `db.query` on `042–055` tables | Read | Same | Verified | `finance.ar.view` / `portal.self.read` + role & BU checks | **Complete (Backend + partial UI)** |
| v1 Create Receiving Account / GST Policy / Invoice / Payment / Verify / Allocate / Refund Request | *Unwired in UI* | `POST /api/v1/finance/{receiving-accounts,gst-policy,invoices,payments,payments/:id/verify,payments/:id/allocate,refunds}` | `financeRouter.js:180,226,286,507,564,613,713` | **PG** (`usePg=true`): `financePg` / `db.withTransaction` (`D-12` fail-closed on `tax_invoice`) | `payments`, `verify`, `allocate`, `issueInvoice`, `createRefund`: `tx=true` | `GET /api/v1/finance/*` | PG-backed | `finance.gst.policy.manage` / `finance.payment.record` (*Bug: `POST /refunds` checks `finance.ar.view`!*) | **Backend Only (`GAP-009, GAP-025`)** |
| v1 Credit Note / Write-off / Reverse Allocation / Approve & Process Refund / Contract Billing | *Unwired in UI* | `POST /api/v1/finance/{invoices/:id/credit-note,invoices/:id/write-off,allocations/:id/reverse,refunds/:id/approve,refunds/:id/process,billing/contract}` | `financeRouter.js:332,343,674,735,747,756` | **IN-MEMORY ONLY** (`usePg` absent -> `invoices.*` / `receivables.*` / `billing.*`) | None | In-memory | **Lost on restart** | `approve` hardcoded `maxRefundThreshold: 0` (`D-13`); *Bug: `write-off` & `process` check `finance.ar.view`!* | **Broken (`GAP-005`)** |

#### Module 7: Workforce (`StaffPage.jsx` + `staff-react/*` + `routes/v1/workforceRouter.js`)

| Workflow | Frontend Action | Actual API | Backend Handler | Persistence | Transaction | Read-Back | Restart Persistence | Authorization | Result |
|---|---|---|---|---|---|---|---|---|---|
| Staff Directory CRUD, PIN, KYC (Active UI) | `StaffPage.jsx`, `StaffFormDialog.jsx` | `POST /api` (`getStaffList`, `saveStaffMember`, `toggleStaffActive`, `resetStaffPin`, `unlockStaff`, `deleteStaffMember`) | `server.js:4485,5149,5596` -> `adminService` / `staffRepo` | **PG:** `staff`, `staff_auth`, `staff_kyc_documents`, `audit_logs` | `adminService` | `getStaffList` | Verified (`cef7e18`) | `enforceStaffAdminAction('staff.manage')` (*Except `deleteStaffMember` lacks it! `GAP-001`*) | **Partial (`GAP-001` on delete)** |
| Admin Attendance View & Override (Active UI) | `StaffPage.jsx:210-216` (`attQuery`) | `POST /api` (`adminGetStaffAttendance`, `adminUpdateAttendanceStatus`) | `server.js:4440,4461` -> `staffAttendanceService` | **PG:** `staff_attendance_logs` (`045`) | Single query (`tx=false`) | Returns `{ logs }` | PG write works; **UI reads `d?.records` so shows empty!** | `ACTION_POLICY`: `requiredPermissions: null` (`GAP-001`) | **Broken in UI (`GAP-011`)** |
| Staff PWA Check-in/Out & Job Execution | `staff-react` (`AttendancePage`, `JobsPage`) | `POST /api` (`submitStaffCheckIn/Out`, `syncCompletions`, `startSpecialJob`, `completeSpecialJob`, `failServiceJob`) | `server.js:4400+,6403,6477,10610,10793,10052` | **PG:** `staff_attendance_logs`, `dcc_daily_jobs`, `service_jobs`, `booking_consumables` | `complete`/`fail`: `tx=true`; attendance: `tx=false` | `getStaffAttendanceStatus`, `getStaffData` | Verified | `staff` session + ownership check | **Partial (`GAP-020, GAP-029`)** |
| All 23 `/api/v1/workforce/*` Routes (incl. `Leave Requests` tab text) | `StaffPage.jsx:706` mentions `/leave-requests` (static card only) | `GET/POST /api/v1/workforce/{me/*,staff*,attendance*,shifts,training-sessions*,leave-requests*,assignments,substitutions,unassigned-alerts,workload}` | `workforceRouter.js:35-270` | **100% IN-MEMORY ONLY** (`0/23` endpoints use PostgreSQL; `wf`, `att`, `ops` stores) | None | Same router | **Lost on restart** | `/me/*` + `GET /attendance`, `/training-sessions`, `/unassigned-alerts` check perms; **16 endpoints (incl. `POST /staff`, `/leave-requests`, `/attendance/override`) lack `assertPermission`!** | **Broken (`GAP-020, GAP-031`)** |

#### Module 8: Payroll (`PayrollPage.jsx` + `routes/v1/payrollRouter.js`)

| Workflow | Frontend Action | Actual API | Backend Handler | Persistence | Transaction | Read-Back | Restart Persistence | Authorization | Result |
|---|---|---|---|---|---|---|---|---|---|
| List & Create Compensation Rules (Active UI) | `PayrollPage.jsx:119,144` | `GET` & `POST /api/v1/payroll/compensation-rules` | `payrollRouter.js:42,84` -> `wfPg.listCompensationConfigs` / `createCompensationConfig` | **PG** (`056` `staff_compensation_configs`) — **BUG 1:** `WHERE business_unit_id = $1` fails/returns 0 when omitted (`listCompensationConfigs:48`). **BUG 2:** `PayrollPage` defaults `tpBuId='VNS-HQ'` string to UUID column. **BUG 3:** `createCompensationConfig` drops D-09 fields! | No TX | `GET /compensation-rules` | Broken for real UI | `GET`: `workforce.payroll.view`. **BUG 4:** `POST` checks `workforce.payroll.manage`, blocking `bu_admin` (`workforce.compensation.manage`)! | **Broken (`GAP-004`)** |
| List / Create / Finalize / Settle Runs | `PayrollPage.jsx:127,153` (missing Create Run modal!) | `GET/POST /api/v1/payroll/runs`, `POST /:id/finalize`, `POST /:id/settle` | `payrollRouter.js:136,151,189,208` -> `wfPg` / `db.query` | **PG** (`056`: `payroll_runs`, `salary_settlements`) | `createPayrollRun`, `recordSalarySettlement`: `tx=true`; `finalize`: single UPDATE | `GET /runs` | PG-backed | **BUG:** `POST` routes check `workforce.payroll.manage` instead of `finance_admin`'s `workforce.payroll.finalize`/`settle`! | **Partial / Blocked (`GAP-004, GAP-019`)** |
| Effective Rules, Rules Audit, Fuel Claims, Run Detail, Calculate, Submit, Approve, Reverse, Run Audit | `PayrollPage.jsx` calls `effective`, `compensation-rules/audit`, `runs/:id/audit`, `runs/:id/{approve,finalize,settle}` | `/api/v1/payroll/{compensation-rules/effective,compensation-rules/audit,fuel-claims*,runs/:id,runs/:id/calculate,submit,approve,reverse,audit}` | `payrollRouter.js:59,76,98,110,121,128,164,170,177,183,201,220` | **100% IN-MEMORY ONLY** (`12/18` routes lack `usePg`, returning `404` on PG `payroll_runs` IDs) | None | In-memory | **Lost / `404` on PG runs** | `effective`/`audit`: `payroll.view`; **Fuel POSTs & `runs/:id/{get,calculate,submit,approve,reverse,audit}` lack `assertPermission`!** | **Broken (`GAP-004`)** |

#### Module 9: Organization Scope (`SecuritySettingsPage.jsx`, `CustomerFormDialog.jsx`, `StaffFormDialog.jsx`, `DashboardPage.jsx` + `routes/v1/orgRouter.js`)

| Workflow | Frontend Action | Actual API | Backend Handler | Persistence | Transaction | Read-Back | Restart Persistence | Authorization | Result |
|---|---|---|---|---|---|---|---|---|---|
| List BUs, Cities, Zones | `SecuritySettingsPage`, `CustomerFormDialog`, `StaffFormDialog`, `DashboardPage` | `GET /api/v1/org/{business-units,cities,zones}` | `orgRouter.js:19,28,43` -> `orgAccessRepo.js` | **PG:** `business_units`, `cities`, `zones` (`050`) | Read | Same | Verified (`media_1797475688180_bebc265e.jpg`) | `org.read` + strict BU/city/zone filtering | **Complete (Read-Only)** |
| Create / Edit / Deactivate BUs, Cities, Zones, Teams | *No UI anywhere* | *No endpoints exist in `orgRouter.js`* | — | `orgAccessRepo.js` only has grant/revoke scope helpers | — | — | Requires SQL migrations | Target: `org.bu.manage`, `org.city.manage`, `org.zone.manage` | **Missing (`GAP-024`)** |

---

## 3. Execution Boundary Classification (Code vs Dev DB vs Production Approval)

Every remediation item is split strictly into three operational buckets:

### Category A — Code-Only Changes (Zero DB Writes, Zero Schema Changes)
1. **D-17 `POST /api` RBAC hardening** (`services/securityPolicyService.js`, `server.js` — `GAP-001`) + **`/api/v1/payroll` & `/api/v1/finance` & `/api/v1/workforce` permission alignment** (`GAP-001, GAP-004, GAP-005`).
2. **Stop historical booking mutation in `catalogRepo.savePackage`** (`db/repositories/catalogRepo.js:292-331` — `GAP-002`) & convert `deleteService`/`deleteAddon` from hard `DELETE` to soft retire (`GAP-006`).
3. **Fix Staff Attendance UI key mismatch (`d?.logs`)** (`admin-react/src/modules/StaffPage.jsx:210-216` — `GAP-011`).
4. **Fix Payroll PG bugs in existing tables (`056` already deployed on DB-B):** optional `businessUnitId` filter + D-09 fields in `workforcePayrollPgRepo.js`, replace hardcoded `'VNS-HQ'` string with BU UUID picker in `PayrollPage.jsx`, add `usePg` handlers to `calculate`/`submit`/`approve`/`reverse`/`audit`/`effective` using existing `056` tables (`GAP-004, GAP-019`).
5. **Fix Pricing Quote Simulator (`GAP-003`):** wire `catalogueRouter.js:181` to query `service_versions`/`package_versions`/`addon_versions` (`052` already exists) and remove `unitPrice` from `PricingPackagesPage.jsx`.
6. **Add missing `usePg` branches onto existing `052`/`054`/`055`/`056` tables:** `catalogueRouter` (`addons/:id/publish`, `entitlements/{issue,consume,reverse}` -> `catPg.applyEntitlementEvent`), `bookingsRouter` (`POST /` + assignments/lifecycle), `contractsRouter` (`activate/suspend/resume/terminate/renewal-quote/renew/staff-assign/reconcile`), `financeRouter` (`credit-note`, `write-off`, `allocations/:id/reverse`, `refunds/:id/{approve,process}`, `billing/contract`), `workforceRouter` (wire existing `045`/`056` tables).
7. **Admin Manual Non-DCC Job Override UI + Mandatory Reason + Audit (`GAP-012`) & DCC Override Mandatory Reason (`GAP-007`):** (`OperationsPage.jsx`, `server.js:6894,10831`, `dccDailyJobsRepo.js`).
8. **Remove compulsory DCC staff on booking creation (`GAP-021`)**, fix `CataloguePage` `saveAddon` inactive status & fields (`GAP-014`), fix Widget #9 drill-down key (`GAP-028`), fix `AdminShell` SSE auto-refresh, link Admin PWA manifest/SW (`GAP-026`), wire `DataTable` props (`GAP-036`), add frontend `hasPermission` gating (`GAP-037`), add `Operations` Reschedule button (`GAP-039`), complete offline `startSpecialJob` & SEE dynamic checklist rendering in Staff PWA (`GAP-029`), strip exposed DB/Migration/UUID jargon (`GAP-033, GAP-034, GAP-035`).

### Category B — Development Database Changes (Dev Neon Only — Requires Resetting Workspace `.env` to a Cloned Branch of DB-B First)
1. **Provision clean Dev Neon branch cloned from DB-B (`ep-round-glitter-bias6ik4`, schema `058`):** replace stale DB-C (`ep-wild-wave-b3b9l7xf`, schema `046`) in local developer configuration before running PG integration tests.
2. **Additive Schema Extensions (Migrations `059+` developed & tested in Dev Neon first):**
   - `admin_notifications` + per-admin read state table (`GAP-023`).
   - `teams` table (if not covered cleanly by `zones` + `routes`) for 6-tier Org CRUD (`GAP-024`).
   - One-time `booking_consumables` <-> `entitlement_accounts` reconciliation/backfill view or script (`GAP-008`) — tested in Dev before Prod approval.

### Category C — Historical Data Corrections / Production Changes Requiring Explicit Separate Owner Approval
1. **Original Source Neon (DB-A `ep-gentle-flower-aoym4u09`):** Leave **frozen/read-only** as pre-cutover archive (do **not** mutate `0f1fa1c3`, `1b38c473`, or the `49` null-BU bookings on DB-A unless an archive patch is explicitly requested).
2. **Live Production Neon (DB-B `ep-round-glitter-bias6ik4` / `cwpdetailers.in`):**
   - `Case A`, `Case B`, and `49`-booking `VNS-HQ` backfill are **already complete** on DB-B (`₹0.00` variance, `0` null-BU rows).
   - Remaining items requiring explicit owner approval before touching live DB-B:
     - `OBS-Q1-LEG`: disposition of `19` active rows in `public.subscriptions` / `subscription_vehicles`.
     - `OPS-P1C-PIN`: dropping legacy `staff_auth.display_pin` column after confirming zero fallback readers.
     - `GAP-027` data backfill: migrating phone-embedded `customers.customer_code` (`CUST_AOM_<phone>_*`) to opaque business codes (`CWP-*`) and populating `city_id`/`business_unit_id` from primary `customer_service_locations` (`Default` label root cause).
     - `D-12` (`gst_tax_policies` + seller `GSTIN`/`state_code`), `D-13` (refund threshold rules), `D-10` (fuel/proration/incentive policy), `D-01/02/11/19/20` (Solar tiers & coupons), `D-03`–`D-07` (DCC/Solar AMC commercial ratification), `D-15` (Live Tracking working hours & retention policy), and any future `059+` migrations / Railway deployments.
