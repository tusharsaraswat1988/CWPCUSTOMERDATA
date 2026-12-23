# CWP D-09 Security & API Report

**Document ID:** `CWP_D09_SECURITY_AND_API_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

- **Endpoints (`routes/v1/payrollRouter.js`, `routes/v1/workforceRouter.js`):**
  - `GET /api/v1/payroll/compensation-rules` (`workforce.payroll.view` + BU scope)
  - `GET /api/v1/payroll/compensation-rules/effective` (`workforce.payroll.view` + BU scope)
  - `GET /api/v1/payroll/compensation-rules/audit` (`workforce.payroll.view` + BU scope)
  - `POST /api/v1/payroll/compensation-rules` (`workforce.compensation.manage` — `superadmin` global + `business_unit_admin` BU-scoped)
  - `GET /api/v1/workforce/training-sessions`, `POST /api/v1/workforce/training-sessions`, `POST /api/v1/workforce/training-sessions/:id/cancel` (`ops.attendance.manage` + BU scope)
- **Security Controls:** Server-side RBAC + BU isolation enforced on every read/write (`403` on cross-BU or unauthorized roles like `city_manager`); `AdminShell`/UI hiding is strictly defense-in-depth.
