# CWP Original Phase 10 — Stage 10.3 API Contract
## Staff & Attendance, Finance & Billing, Payroll, and Security & Settings

**Document ID:** `CWP_PHASE_10_STAGE_10_3_API_CONTRACT`  
**Phase / Stage:** Original Source of Truth Phase 10 — Stage 10.3  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`

---

## 1. Module A — Staff & Attendance (`admin-react/src/modules/StaffPage.jsx`)

| Transport & Action / Route | Persistence Status | D-17 Permission / Guard | Notes |
|---|---|---|---|
| `POST /api` `getStaffList` | **PostgreSQL** (`001`–`048`) | Admin session (`sanitizeStaffForAdmin`) | Never returns PIN hashes, tokens, or raw KYC numbers. UI applies defensive `maskSensitiveStaffView`. |
| `POST /api` `toggleStaffActive` | **PostgreSQL** (`001`–`048`) | `staff.manage` | Toggles active/inactive employment status. |
| `POST /api` `adminGetStaffAttendance` | **PostgreSQL** (`001`–`048`) | Admin session | Date window (`Asia/Kolkata`), staff & geofence filters. |
| `POST /api` `adminUpdateAttendanceStatus` | **PostgreSQL** (`001`–`048`) | `ops.attendance.manage` / `workforce.attendance.verify` / `workforce.attendance.override` | Verifies or overrides attendance with audit note. |
| `POST /api` `getStaffServiceHistory` | **PostgreSQL** (`001`–`048`) | Admin or self staff (IDOR enforced) | Displays job history inside Staff Detail Drawer. |
| `POST /api` `getAllRoutes`, `getStaffHierarchy` | **PostgreSQL** (`001`–`048`) | Admin session | Route & team hierarchy visibility. |
| `POST /api/v1/workforce/leave-requests*` | **In-Memory (`Not Integrated`, Migration `056`)** | `workforce.leave.approve` | Explicitly badged as pending Track B Migration `056`. |

---

## 2. Module B — Finance & Billing (`admin-react/src/modules/FinancePage.jsx`)

| Transport & Action / Route | Persistence Status | D-17 Permission / Guard | Notes |
|---|---|---|---|
| `POST /api` `getFinanceBootstrap` | **PostgreSQL** (`001`–`048`) | `finance.ar.view` + BU access | Business units, receiving accounts & separated KPIs. |
| `POST /api` `getPayments` | **PostgreSQL** (`001`–`048`) | `finance.ar.view` + BU access | `pending_verification` remains strictly distinct from confirmed. |
| `POST /api` `getPaymentDetails` | **PostgreSQL** (`001`–`048`) | `finance.ar.view` + BU access | Payment, allocations, events & customer bookings. |
| `POST /api` `recordPayment` | **PostgreSQL** (`001`–`048`) | `finance.payment.record` + BU access | Manual modes only (`upi`, `cash`, `bank_transfer`, `cheque`). No payment gateway. |
| `POST /api` `verifyStaffPayment` | **PostgreSQL** (`001`–`048`) | `finance.payment.record` + BU access | Confirm or reject verification queue item. |
| `POST /api` `allocatePayment` | **PostgreSQL** (`001`–`048`) | `finance.payment.record` + BU access | Rejects unconfirmed payments (UI + backend). |
| `POST /api` `reversePaymentAllocation` | **PostgreSQL** (`001`–`048`) | `finance.allocation.reverse` + BU access | Reverses allocation with required audit reason. |
| `POST /api` `getAuditLogs` (`entityType: 'payment'`) | **PostgreSQL** (`001`–`048`) | Admin session | Immutable payment audit log trail. |
| `/api/v1/finance/invoices`, `/billing/contract`, `/gst-policy`, `/refunds*`, `/reconcile` | **In-Memory (`Not Integrated`, Migration `055`)** | D-17 finance permissions (`finance.refund.approve` threshold-gated) | `billContract` defaults to `advance`; explicit `periodic_contract` supported. No invented GST rates. |

---

## 3. Module C — Payroll (`admin-react/src/modules/PayrollPage.jsx`)

| Transport & Route | Persistence Status | D-17 Permission / Guard | Notes |
|---|---|---|---|
| `GET /api/v1/payroll/compensation-rules` | **In-Memory (`Not Integrated`, Migration `056`)** | `workforce.payroll.view` | Hidden/denied for `supervisor`/`team_lead`, `cleaner`, `customer`. |
| `GET /api/v1/payroll/runs` | **In-Memory (`Not Integrated`, Migration `056`)** | `workforce.payroll.view` | Fuel, proration & incentive formulas NOT invented. |
| `POST /api/v1/payroll/runs/:id/{calculate,submit,approve,finalize,settle,reverse}` | **In-Memory (`Not Integrated`, Migration `056`)** | Granular `workforce.payroll.*` | Server-enforced lifecycle and role guards. |
| `GET /api/v1/payroll/runs/:id/audit` | **In-Memory (`Not Integrated`, Migration `056`)** | `workforce.payroll.view` | Audit events per payroll run. |

---

## 4. Module D — Security & Settings (`admin-react/src/modules/SecuritySettingsPage.jsx`)

| Transport & Action / Route | Persistence Status | D-17 Permission / Guard | Notes |
|---|---|---|---|
| `POST /api` `getAdminSecurityOverview` | **PostgreSQL + Session** | `admin.users.manage` / `org.bu.manage` | Returns opaque `sessionRef` / `deviceRef` only. Never exposes tokens, hashes, passwords, or PINs. |
| `POST /api` `revokeAdminDevice`, `logoutAdminSession`, `logoutOtherAdminSessions` | **PostgreSQL + Session** | `admin.users.manage` | Safe session & device revocation controls. |
| `POST /api` `getAuditLogs` | **PostgreSQL** (`001`–`048`) | Admin session | Operational audit log visibility. |
| `POST /api` `getAdminSettings`, `saveAdminSettings` | **PostgreSQL** (`001`–`048`) | Admin session | Bounded operational setting: `auto_verify_hours` (1–720). |
| `GET /api/v1/org/business-units` | **Conditional (Migration `050`)** | `org.read` | Honest fallback notice when Migration `050` tables are unavailable. |
