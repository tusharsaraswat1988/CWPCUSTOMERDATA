# CWP Staff Add/Edit Implementation Report

**Date:** 2026-12-16  
**Workspace:** `E:\CWP DATA APP\cwp customer data app`  
**Status:** Implemented, built (`build:admin` + `build:staff`), and locally tested. Pending Git push / Railway deploy authorization.

---

## 1. Exact Changed & Added Files

### Backend (Node.js / PostgreSQL)
1. `db/repositories/staffRepo.js`
   - Added support in `normalizeStaffRow`, `createStaff`, and `updateStaff` for Migration 056 columns on `public.staff`:
     - `business_unit_id` (`businessUnitId`)
     - `city_id` (`cityId`)
     - `zone_id` (`zoneId`)
     - `employment_type` (`employmentType`)
     - `employment_status` (`employmentStatus`)
     - `emergency_contact_name` (`emergencyContactName`)
     - `emergency_contact_phone` (`emergencyContactPhone`)
     - `emergency_contact_relation` (`emergencyContactRelation`)
2. `services/adminService.js`
   - `getStaffList`: Resolves and returns `businessUnitId`, `businessUnitName`, `cityId`, `cityName`, `zoneId`, `zoneName`, `routeName`, `employmentType`, `employmentStatus`, and `emergencyContact*`.
   - `saveStaffMember`: Validates `employmentType`, `employmentStatus`, and BU/City/Zone hierarchy consistency in PostgreSQL; records `beforeState` and `afterState` in `audit_logs`.
3. `server.js`
   - `sanitizeStaffForAdmin`: Exposes `address`, `businessUnitId`/`Name`, `cityId`/`Name`, `zoneId`/`Name`, `routeName`, `employmentType`, `employmentStatus`, and `emergencyContact*` without leaking PIN hashes or raw KYC numbers.
   - Added `enforceStaffAdminAction` in `POST /api` enforcing D-17 permissions (`staff.manage` for `saveStaffMember`, `toggleStaffActive`, `unlockStaff`; `staff.pin.reset` for `resetStaffPin`) and BU/City scope checks.

### Frontend (React Admin)
4. `admin-react/src/modules/StaffFormDialog.jsx` *(New)*
   - Material Design 3 multi-section Add/Edit Staff dialog:
     - **1. Basic Info**: Name, 10-digit Indian mobile, Joining Date, Emergency Contact (Name/Phone/Relation), Residential Address.
     - **2. Role & Access**: Live `getDesignationsList`, immutable `staffCode` on Edit, `employmentStatus`, `active` login toggle, required 4–6 digit PIN setup on Add (masked, scrypt-hashed server-side), PIN security notice on Edit.
     - **3. Capabilities**: `can_dcc`, `can_car_wash`, `can_solar`, `can_detailing` (auto-disabled for Supervisors).
     - **4. Assignment**: Live cascaded Business Unit (`/api/v1/org/business-units`), City (`/api/v1/org/cities`), Zone (`/api/v1/org/zones`), Reporting Supervisor, Team Name.
     - **5. Work & KYC**: Employment Type, Weekly Off, Private KYC uploads (Aadhaar/PAN/DL; JPEG/PNG/WEBP/PDF <= 5 MB).
     - **6. Review & Create**: Pre-submit summary on Add.
   - Includes unsaved-change confirmation guard and opens the new Staff's Details drawer on create.
5. `admin-react/src/modules/StaffPage.jsx`
   - Added permission-gated **`Add Staff`** button, row **`Edit`** button, **`Deactivate`** confirmation dialog, **`Reset PIN`** dialog (`staff.pin.reset`), and **`Unlock Account`** action.
   - Upgraded **Details Drawer** with `Overview & Role`, `Assignment & History`, `Documents` (authenticated `/api/admin/staff-kyc/:staffRef/:docType` viewer gated by `workforce.staff.kyc.read`), and `Audit History` (`getAuditLogs`).
   - Fixed `DataTable` props (`keyField`, `emptyTitle`, `error`, `onRetry`) and added masked phone display (`maskPhoneNumber`).

---

## 2. Database & Migration Details

- **Database Tables Touched:** `public.staff`, `public.staff_auth`, `public.audit_logs`, `public.business_units`, `public.cities`, `public.zones`, `public.routes` (read).
- **Migrations:** **None added.** Migrations 001–058 already include all required columns.
