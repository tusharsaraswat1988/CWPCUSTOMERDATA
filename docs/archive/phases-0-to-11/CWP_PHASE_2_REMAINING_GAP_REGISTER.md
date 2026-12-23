# CWP Phase 2 — Remaining Gap & Defect Register

**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Post-Remediation Baseline:** Reconciled after Phase 2 Defect Remediation Sprint (`P2-DEF-001`–`P2-DEF-005`).

---

## 1. Phase 2 Integration & Security Defects (`P2-DEF-001`–`P2-DEF-005`)

| Gap ID | Severity | Exact File & Line References | Status | Verification & Remaining Dependency |
|---|---|---|---|---|
| `P2-DEF-001` | **P1 (High)** | [BookingsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/BookingsPage.jsx#L1176), [apiClient.js](file:///d:/cwp%20customer%20data%20app/admin-react/src/lib/apiClient.js#L174-L202) | **`VERIFIED` (UI Contract)** | `formatIstDate` handles string/Date/null/invalid inputs without day-shift; `test_phase2_browser_workflows_e2e.js` Step 2 **PASS** in Chromium. |
| `P2-DEF-002` | **P1 (High)** | [StaffPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/StaffPage.jsx#L246-L253), [workforceRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/workforceRouter.js#L333-L352), [workforcePgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/workforcePgRepo.js#L1398-L1490) | **`FIXED`** *(Mock PG; `DB-DEV` pending)* | `GET /api/v1/workforce/leave-requests` implemented with D-17 scope; silent `404` swallow removed. Verified in `test_phase2_defect_remediations_qa.js`. |
| `P2-DEF-003` | **P1 (High)** | [JobsPage.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/JobsPage.jsx#L437), [syncEngine.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/syncEngine.jsx#L53-L135), [server.js](file:///d:/cwp%20customer%20data%20app/server.js#L10815-L10828) | **`FIXED`** *(Device UAT pending)* | `special_start: 'startSpecialJob'` added and ordered before `batchItems`; idempotent replay added in `server.js`. |
| `P2-DEF-004` | **P1 (High — Security)** | [financeRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L69-L80), [orgRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/orgRouter.js#L73-L140), [orgAccessRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/orgAccessRepo.js#L39-L58) | **`FIXED`** *(Mock PG; `DB-DEV` pending)* | Target BU checks on all 5 finance mutations, `business_unit_id` SQL filter on `/reconcile`, and BU-scoped `/org/zones` verified in `test_phase2_defect_remediations_qa.js`. |
| `P2-DEF-005` | **P2 (Medium)** | [059_admin_notifications.sql](file:///d:/cwp%20customer%20data%20app/migrations/059_admin_notifications.sql#L52-L67), [notificationsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/notificationsRepo.js#L40-L345), [bookingsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/bookingsRouter.js#L64-L125), [bookingCalendarPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingCalendarPgRepo.js#L73-L105) | **`FIXED`** *(Mock PG; `059` & `DB-DEV` pending)* | Per-recipient `admin_notification_reads` table & BU/City/Zone-scoped `slot_reservations` verified in `test_phase2_defect_remediations_qa.js`. |

---

## 2. Reconciliation of Existing Gaps (`GAP-001`–`GAP-042`)

| Gap Group | Current Verified Status | Notes |
|---|---|---|
| `GAP-001`–`GAP-008`, `GAP-011`, `GAP-012`, `GAP-016`, `GAP-017`, `GAP-020`, `GAP-021`, `GAP-023`, `GAP-024`, `GAP-025`, `GAP-029`, `GAP-031`, `GAP-037` | **`FIXED` / `BLOCKED` on `DB-DEV`** | All Phase 2 defects (`P2-DEF-001`–`P2-DEF-005`) remediated in code + builds + mocked PG/browser tests; live PostgreSQL (`DB-DEV` `058` + `059`) verification remains `BLOCKED` pending `P1-01`. |
| `GAP-018` (Contracts & Solar) | **`FIXED` (Backend) / `OPEN` (UI Create/Activate)** | `contractsPgRepo.js` supports all 15 routes; `ContractsPage.jsx` UI covers suspend/resume/cancel/renew/inspections/events, while Create/Activate/Reconcile UI remain unbuilt. |
| `GAP-009` (`D-12`/`D-13`), `GAP-010` (`DB-DEV`), `GAP-019` (`D-10`), `GAP-022` (`D-15`), `GAP-032` (`D-14`) | **`BLOCKED` / `DEFERRED`** | Intentionally fail-closed pending owner policy decisions (`D-10`, `D-12`, `D-13`, `D-15`) and `DB-DEV` provisioning (`P1-01`). |
| `GAP-013`–`GAP-015`, `GAP-026`–`GAP-028`, `GAP-030`, `GAP-033`–`GAP-036`, `GAP-038`–`GAP-042` | **`OPEN`** | Remaining Phase 3–4 backlog items unchanged. |
