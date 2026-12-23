# CWP Original Phase 10 — Stage 10.2 API Contract

**Document ID:** `CWP_PHASE_10_STAGE_10_2_API_CONTRACT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Applies To:** `BookingsPage`, `OperationsPage`, `ContractsPage`, `DashboardPage` Drill-Downs, `POST /api`, `/api/v1/*`

---

## 1. Security & D-17 Authorization Layer (`POST /api`)

Every `POST /api` action invoked by Stage 10.2 operational modules passes through two backend gates:

1. **`services/securityPolicyService.js` (`enforcePostApiPolicy`)**:
   - Validates `Content-Type`, session transport, and double-submit `X-CSRF-Token`.
   - Enforces `D17_ROLE_PERMISSIONS` via `ACTION_POLICY[action].requiredPermissions` for all non-`superadmin` admin sessions (`403 ROLE_PERMISSION_DENIED`).
2. **`server.js` (`resolvePostApiAdminScope`, `filterRecordsByAdminScope`, `isRecordOutsideAdminScope`)**:
   - Resolves `businessUnitIds`, `cityIds`, `zoneIds`, `routeIds`, `teamIds` via `orgAccessRepo.resolveActorScopeFromDb` + `resolveStaffTeamAndRouteScope`.
   - Filters read collections and rejects out-of-scope record mutations (`403 ORG_SCOPE_DENIED`).

### Permission Mapping Summary

| Endpoint / Action | Required D-17 Permission (Any Of) | Persistence Backend | `persistenceMode` Field |
|---|---|---|---|
| `getBookings`, `getAllBookings` | `ops.bookings.manage`, `ops.contracts.read` | PG `public.bookings` (`001`–`048`) | `'postgresql'` \| `'unavailable'` |
| `createBooking`, `createServiceJob`, `rescheduleServiceJob`, `bulkScheduleConsumables` | `ops.bookings.manage` | PG `bookings`, `booking_consumables`, `service_jobs` | Standard response / `503` if DB off |
| `updateBooking`, `getBookingCancellationPreview`, `cancelAndSettleBooking` | `ops.bookings.manage`, `ops.contracts.manage` | PG `bookings` + atomic deallocation | Standard response / `503` if DB off |
| `getDailyCleanReports`, `getDccDailyJobs`, `getSpecialJobs` | `ops.work.verify`, `ops.routes.manage`, `ops.bookings.manage`, `ops.staff.progress.view` | PG `dcc_daily_jobs`, `service_jobs` | `'postgresql'` \| `'unavailable'` |
| `updateDailyCleanReportStatus`, `verifySpecialJob` | `ops.work.verify` | PG `dcc_daily_jobs`, `service_jobs` | Standard response |
| `generateDccDailyJobs` | `ops.routes.manage`, `ops.bookings.manage` | PG `dcc_daily_jobs` | Standard response |
| `assignSpecialJob`, `reassignSpecialJob` | `workforce.operations.assign`, `ops.bookings.manage` | PG `service_jobs` | Standard response |
| `cancelSpecialJob` | Staff own job OR Admin `ops.bookings.manage` | PG `service_jobs` (+ restore credit) | Standard response |
| `getAllRoutes`, `getRoutes`, `getRouteDetails`, `getUnassignedDccVehicles`, `getTempRouteAssignments` | `ops.routes.manage`, `ops.work.verify`, `ops.bookings.manage` | PG `routes`, `route_stops`, `route_temp_assignments` | `'postgresql'` \| `'unavailable'` |
| `createTempRouteAssignment`, `endTempRouteAssignment` | `ops.routes.manage`, `workforce.operations.substitute` | PG `route_temp_assignments` + today `dcc_daily_jobs` | Standard response |
| `getConsumablesWatchlist`, `getDueConsumables` | `ops.bookings.manage`, `ops.contracts.read` | PG `bookings`, `booking_consumables` | `'postgresql'` \| `'unavailable'` |
| `getCustomerProfile`, `getCustomerTimeline` | `crm.customers.read` | PG `customers`, `vehicles`, `solar_installations`, `bookings`, `booking_consumables`, `service_jobs` | `'postgresql'` \| `'unavailable'` |

---

## 2. Explicit `Not Integrated` `/api/v1/*` Boundaries (Migrations Pending)

React Admin modules query `GET /api/v1/command-centre/overview` for `readiness.pendingMigrations`. When migrations `052`–`054` are pending, React Admin **must not** query in-memory `/api/v1/*` endpoints as authoritative DB state and instead renders explicit `Not Integrated` panels:

| Pending Domain | Pending Endpoint(s) | Required Migration | Authoritative Interim PG Fallback |
|---|---|---|---|
| 15-min Slots, Capacity & Holiday Closures | `GET/POST /api/v1/bookings/slots`, `/closures` | `053_phase4_booking_calendar_slots.sql` | `POST /api` `getSpecialJobs`, `createServiceJob`, `rescheduleServiceJob` |
| Unified Package Entitlement Ledger | `GET/POST /api/v1/catalogue/entitlements/*` | `052_phase3_catalogue_pricing_entitlements.sql` | `POST /api` `booking_consumables` (`getCustomerProfile.profile.consumables`, `getDueConsumables`) |
| Solar AMC Planned Visits & DCC Carry-Forwards | `GET/POST /api/v1/contracts`, `/solar-amc`, `/carry-forwards` | `054_phase5_contract_management.sql` | `POST /api` `getBookings`, `getConsumablesWatchlist`, `getDailyCleanReports` |

---

## 3. Command Centre -> Operational Drill-Down Query Contract (`drillDown.js`)

Query keys supported across `/bookings`, `/operations`, `/contracts`:
- `tab`: Initial active tab (`list | calendar | unassigned | slots` for `/bookings`; `dcc | jobs | exceptions | routes` for `/operations`; `contracts | watchlist | not_integrated` for `/contracts`).
- `date` / `startDate` / `endDate`: ISO `YYYY-MM-DD` evaluated strictly in `Asia/Kolkata`.
- `status`: Distinct operational booking, DCC (`auto_generated | completed | car_not_available | missed | customer_skipped`), or job (`scheduled | assigned | enrolled | in_progress | completed | verified | cancelled | overdue | unassigned`) status.
- `paymentStatus`: Separated booking payment status (`unpaid | partial | paid | overpaid | legacy_unverified`).
- `category`: Service or contract model filter (`dcc | car_wash | solar | detailing | dcc_recurring | visit_credit_pack | solar_amc`).
- `assigned`: `assigned | unassigned`.
- `filter`: Renewal horizon (`expiring | expired`).
- `businessUnitId`, `cityId`, `zoneId`: Preserved organizational scope parameters.
