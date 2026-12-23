# CWP WS-B9.6 — Security and Scope Audit

**Timestamp (`Asia/Kolkata`):** 2026-12-22 17:50 IST  
**Scope:** D-17 RBAC, BU/City/Zone containment, Staff IDOR, D-18 payroll isolation, CSRF, session expiry, and export security.

---

## 1. Security & Scope Controls Verified

| Control | Implementation | Verification Evidence |
|---|---|---|
| **D-17 7-Role RBAC Matrix** | `services/orgScopeService.js` (`D17_ROLE_PERMISSIONS`, `assertPermission`) | `test_d09_training_pay_policy.js`, `test_b9_2_approved_and_fail_closed.js`, `test_b9_5_closure.js`, `test_b9_6_workflow_assurance.js` |
| **CSRF Protection** | `routes/v1/router.js` (`verifyCsrf` on all non-GET/HEAD/OPTIONS cookie-authenticated requests) | `test_b9_3_integrated_rc.js`, `test_b9_5_closure.js` |
| **Privilege Escalation Stripping** | `orgScopeService.stripEscalationFields` across `/crm`, `/bookings`, `/contracts`, `/finance`, `/workforce`, `/org`, `/notifications` | Code inspection + `test_b9_3_integrated_rc.js` |
| **D-18 Staff Payroll Isolation** | `cleaner` blocked (`403 ROLE_PERMISSION_DENIED`) from `/api/v1/payroll/runs`, `/compensation-rules`, `/advances`, `/finance/*`, and `/admin/payroll` | `test_b9_2_approved_and_fail_closed.js`, `test_b9_6_workflow_assurance.js` |
| **Staff Ownership & IDOR** | `workforceRouter.js` `/me/*` derives `staffId` from authenticated session; `offlineSyncService.js` & `solarContractLifecycleService.js` verify `assigned_staff_id === staff.id` | `test_b8_2_isolation_and_offline.js`, `test_b9_3_integrated_rc.js` |
| **CSV Formula Neutralization** | `ReportsPage.jsx` (`sanitizeCsvCell` prefixes `=`, `+`, `-`, `@`, `\t`, `\r` with `'`; `buildSafeCsvFilename`) | `test_b9_5_closure.js` |
| **Fail-Closed Pending Policies** | `D-12` GST (`409 TAX_POLICY_INCOMPLETE`), `D-13` Refunds (`403`), `D-01`/`D-02`/`D-19`/`D-20` Solar (`400 SOLAR_TIERS_MISSING`), `D-10` Fuel (`409 FUEL_POLICY_NOT_CONFIGURED`) | `test_b9_2_approved_and_fail_closed.js` |

---

## 2. Scope Leakage Defects Discovered & Remediated in WS-B9.6

Direct backend API auditing uncovered 5 missing organizational scope checks when query parameters were omitted or cross-BU IDs were supplied directly to `/api/v1/*`:

1. **`GET /api/v1/finance/payments/pending` (`routes/v1/financeRouter.js`):**
   - *Before:* Only filtered by `business_unit_id` when `?businessUnitId=` was explicitly passed.
   - *After:* Enforces `business_unit_id = ANY($n::uuid[])` for non-superadmins and `403 SCOPE_FORBIDDEN` if no BUs are assigned.
2. **`GET/POST /api/v1/payroll/fuel-claims` & `POST /fuel-claims/:id/approve|reject` (`routes/v1/payrollRouter.js`):**
   - *Before:* `GET` omitted BU/City filter when `?businessUnitId=` was absent; `POST` did not validate `businessUnitId` against staff/actor BU; `/approve` and `/reject` did not check target claim's BU/City.
   - *After:* Enforces BU/City scope on list, submit, approve, and reject.
3. **`POST /api/v1/payroll/runs/:id/calculate|submit|approve|finalize|reverse|settle` & `GET /runs/:id/audit` (`routes/v1/payrollRouter.js`):**
   - *Before:* Only `GET /runs/:id` checked `assertBusinessUnitAccess`; mutation endpoints did not verify the target run's `business_unit_id`.
   - *After:* All run mutation & audit endpoints verify `assertBusinessUnitAccess(scope, existingRun.businessUnitId)` for non-superadmins.
4. **`POST /api/v1/workforce/staff/:id/unlock` & `GET /api/v1/workforce/staff/:id/history` (`routes/v1/workforceRouter.js`):**
   - *Before:* Checked role permission (`staff.manage` / `workforce.staff.read`) without checking target staff's BU/City/Zone.
   - *After:* Looks up target staff's `business_unit_id`, `city_id`, `zone_id` and enforces `assertBusinessUnitAccess` / `assertCityAccess` / `assertZoneAccess`.
5. **`GET/POST /api/v1/workforce/weekly-off-substitutions` & `GET/POST /api/v1/workforce/training-sessions-v2` (`routes/v1/workforceRouter.js`):**
   - *Before:* Missing BU/City pushdown on `GET` and missing BU/City check on `POST` `/weekly-off-substitutions` and `/training-sessions-v2/:id/attendance`.
   - *After:* All 4 endpoints enforce BU/City containment.
