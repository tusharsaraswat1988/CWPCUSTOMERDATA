# CWP Staff Management Functional Gap Audit

**Date:** 2026-12-16  
**Target Route:** `https://cwpdetailers.in/admin/staff` (`cwp customer data app/admin-react/src/modules/StaffPage.jsx`)  
**Database Baseline:** Active Neon PostgreSQL (migrations 001–058)  
**Baseline Deployment:** `8e03f3c8-3675-42e1-949f-97387bb8af78`

---

## 1. Executive Summary & Root Cause

The live React Admin Staff & Attendance page (`admin-react/src/modules/StaffPage.jsx`) was built during Stage 10.3 with **read-only directory listing**, a **read-only Details drawer**, and an **Activate/Deactivate** toggle (`toggleStaffActive`).

**Exact Root Cause:**
1. **Frontend Migration Gap (`StaffPage.jsx`):** The 5-step Add Staff wizard (`v2ModalAddStaff`), 4-tab Edit Staff modal (`v2ModalEditStaff`), PIN Reset modal (`v2ModalStaffResetPin`), Account Unlock (`unlockStaff`), KYC Upload/Viewer, and Audit History were present in legacy Admin V2 (`public/admin-v2/js/v2-staff.js`) but were **never implemented** in `admin-react/src/modules/StaffPage.jsx`.
2. **Backend Contract Gap (`server.js`, `adminService.js`, `staffRepo.js`):**
   - `POST /api` actions `saveStaffMember`, `toggleStaffActive`, `resetStaffPin`, `unlockStaff`, `getDesignationsList`, and `GET /api/admin/staff-kyc/:staffRef/:docType` already exist and are PostgreSQL-backed.
   - However, `public.staff` columns added in Migration 056 (`business_unit_id`, `city_id`, `zone_id`, `employment_type`, `employment_status`, `emergency_contact_name`, `emergency_contact_phone`, `emergency_contact_relation`) were **not wired** through `staffRepo.js` (`createStaff`/`updateStaff`), `adminService.saveStaffMember`, `server.js` (`saveStaffMember`), or `sanitizeStaffForAdmin`.
   - `server.js` `POST /api` staff mutations checked only `actor: 'admin'` without enforcing **D-17 granular permissions** (`staff.manage`, `staff.pin.reset`) or **BU/City scope** (`orgScopeService`).
3. **UI/Component Bugs in `StaffPage.jsx`:**
   - `DataTable` was called with invalid props `emptyMessage` and `rowKey` instead of `emptyTitle` and `keyField`.
   - `Leave Requests` tab rendered a static notice instead of operational leave workflow or accurate status.
   - `Details` drawer omitted Edit trigger, PIN Reset, Unlock, KYC document viewer (via authenticated `/api/admin/staff-kyc/:staffRef/:docType`), and Staff Audit History (`getAuditLogs`).

---

## 2. Historical Requirements vs. Current Live Implementation

| Capability | Source of Truth / Blueprint Requirement | Legacy Admin V2 (`v2-staff.js`) | Current React Admin (`StaffPage.jsx`) | Gap / Remediation |
|---|---|---|---|---|
| **Staff Directory Table** | Name, Staff ID, Designation, Masked Contact, Capabilities, City/Zone/Route, Joining Date, Status, Actions | Present | Partial (missing masked phone, joining date, Edit action) | Enhance columns + fix `DataTable` props (`keyField`, `emptyTitle`) |
| **Add Staff Onboarding** | Lightweight multi-section form: Basic Info, Role & Access, Capabilities, BU/City/Zone/Route, Work Details, KYC, Review & Create | 5-step wizard (`v2ModalAddStaff`) | **Missing** | Implement accessible multi-section Add Staff dialog with Review step |
| **Edit Staff Profile** | Pre-filled existing values, preserve unrelated fields, distinguish immutable/sensitive fields, no silent blank overwrites | 4-tab modal (`v2ModalEditStaff`) | **Missing** | Implement Edit Staff dialog with section tabs + unsaved-change protection |
| **Operational Assignment** | BU, City, Zone, Route, Supervisor, Team from live backend data (no hardcoded Varanasi/Noida) | Partial (no BU/City/Zone) | **Missing** | Wire `/api/v1/org/business-units`, `/cities`, `/zones` + `getAllRoutes` + active supervisors |
| **Role & Capabilities** | Canonical roles (`cleaner`, `supervisor`), 4 capabilities (`can_dcc`, `can_car_wash`, `can_solar`, `can_detailing`), workload guards | Present (`getDesignationsList`) | Read-only display | Wire `getDesignationsList` + server-validated 4 capabilities |
| **PIN Setup & Reset** | Required 4–6 digit PIN on create, scrypt hash, never return/display existing PIN, dedicated `resetStaffPin` (`staff.pin.reset`), `unlockStaff` | Present (`resetStaffPin`, `unlockStaff`) | **Missing** | Implement dedicated Reset PIN dialog (`staff.pin.reset`) & Unlock button |
| **Private KYC Documents** | Authenticated `/api/admin/staff-kyc/:staffRef/:docType` proxy, masked summary, upload on create/edit | Partial | Masked badge only, no upload/view | Add KYC upload inputs (Aadhaar/PAN/DL) + authenticated inline viewer |
| **Staff Details Drawer** | Overview, Role & Capabilities, Assignment & Route, Attendance, Work History, Documents, Audit History | Multi-tab modal | Read-only summary + job history | Upgrade Drawer with Edit/PIN/Unlock actions, KYC viewer, and Audit History |
| **Server-Side D-17 RBAC** | `staff.manage` for create/edit/toggle/unlock, `staff.pin.reset` (Superadmin only) for PIN reset, BU/City scope checks | Admin cookie only | Frontend `canManageStaff` only | Enforce `orgScopeService.assertPermission` & BU/City scope in `server.js` |

---

## 3. Database & Schema Verification (Migrations 001–058)

Verified in `migrations/001_brd_schema.sql`, `migrations/036_add_staff_designation_and_hierarchy.sql`, and `migrations/056_phase7_workforce_attendance_payroll.sql`:
- `public.staff` **already contains** all required columns (`id`, `staff_code`, `name`, `phone`, `can_dcc`, `can_car_wash`, `can_solar`, `can_detailing`, `status`, `photo_url`, `weekly_off`, `salary_amount`, `joining_date`, `address`, `documents`, `designation_id`, `reports_to_id`, `team_name`, `business_unit_id`, `city_id`, `zone_id`, `employment_type`, `employment_status`, `exit_date`, `emergency_contact_name`, `emergency_contact_phone`, `emergency_contact_relation`, `deleted_at`).
- `public.staff_auth` stores `pin_hash`, `pin_length`, `salt`, `failed_attempts`, `locked_until`, `last_login_at` (`display_pin` is always nulled).
- **Conclusion:** **No database migration is required.**
