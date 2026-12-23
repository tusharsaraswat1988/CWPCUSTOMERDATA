# CWP Staff Security and RBAC Verification

**Date:** 2026-12-16  
**Policy Baseline:** D-17 Role Matrix (`services/orgScopeService.js`, OWNER_APPROVED 2026-12-16) & D-18 Staff PWA Isolation

---

## 1. Server-Side RBAC & Scope Controls (`server.js` + `orgScopeService.js`)

All Staff Management mutations in `POST /api` now enforce `enforceStaffAdminAction` server-side:

| Action | Required Permission | Scope Enforcement |
|---|---|---|
| `saveStaffMember` | `staff.manage` | Rejects `supervisor`, `finance_admin`, `cleaner`, `customer` with HTTP 403. Enforces BU/City scope against both payload (`businessUnitId`, `cityId`) and existing target staff record. |
| `toggleStaffActive` | `staff.manage` | Rejects unauthorized roles (HTTP 403) and cross-BU/City mutations. Revokes all active Staff PWA sessions on deactivation. |
| `unlockStaff` | `staff.manage` | Rejects unauthorized roles (HTTP 403) and cross-BU/City mutations. |
| `resetStaffPin` | `staff.pin.reset` | **Superadmin only** per D-17. Rejects `business_unit_admin`, `city_manager`, `supervisor`, `finance_admin`, `cleaner` with HTTP 403. Revokes all active Staff PWA sessions on reset. |
| `GET /api/admin/staff-kyc/:staffRef/:docType` | Admin session + BU access | Enforces `repos.payments.checkAdminBusinessUnitAccess`, streams with `Cache-Control: no-store, private`, and logs `kyc_document_viewed` to `audit_logs`. |

---

## 2. Credential & Data Masking Verification

- **PINs:** Initial PINs (4–6 numeric digits) are hashed with per-user salted `crypto.scrypt` (`authService.hashPinScrypt`). `staff_auth.display_pin` is always `NULL`.
- **Directory API (`sanitizeStaffForAdmin`):** Never returns `pin`, `pin_hash`, `salt`, `display_pin`, or raw KYC document numbers.
- **Frontend (`StaffPage.jsx` / `StaffFormDialog.jsx`):**
  - Displays masked phone (`•••••1234`) in the directory and drawer.
  - Never references `revealStaffPin` or `displayPin`.
  - Edit form never edits PIN inline; dedicated Reset PIN dialog requires `staff.pin.reset`.
- **D-18 Isolation:** No payroll/salary settlement UI is exposed in `StaffPage.jsx` or `StaffFormDialog.jsx`, and Staff PWA (`/staff`) remains isolated.

---

## 3. Automated Verification

Executed `node tests/test_staff_crud_lifecycle.js`:
- `PASS: 1. D-17 RBAC & BU/City scope enforcement for staff.manage and staff.pin.reset`
- `PASS: 2. adminService.saveStaffMember rejects missing staff name`
- `PASS: 3. StaffPage.jsx & StaffFormDialog.jsx RBAC, security, and live-data contracts`
- `PASS: 4. server.js enforces D-17 RBAC on all staff mutations`
