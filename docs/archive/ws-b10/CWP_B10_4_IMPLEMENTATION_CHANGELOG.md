# CWP WS-B10.4 — Implementation Changelog

**Date (`Asia/Kolkata`):** 2026-12-23  
**Files Modified in WS-B10.4:**

1. `services/staffPortalService.js`
   - Added `toIstYmd()` helper (`Asia/Kolkata`) to safely format PostgreSQL `Date` objects and ISO timestamps into `YYYY-MM-DD` without truncating JS `Date.toString()` strings.
   - Applied `toIstYmd()` to `serviceDate` in `getStaffServiceHistory()` for both `service_jobs` and `dcc_daily_jobs`.
2. `admin-react/src/modules/WorkforceRosterTrainingTab.jsx`
   - Imported `formatIstDateDisplay` from `../lib/dateTime`.
   - Formatted Fuel Claim `claim_date` in `Asia/Kolkata` (`formatIstDateDisplay(fc.claim_date, { compact: true })`) to match Staff PWA and rendered `fc.notes` beneath `fc.staff_name`.
3. `admin-react/src/modules/OperationsPage.jsx`
   - Updated all 4 staff `<Select>` option label mappers to read `s.fullName || s.full_name || s.staff_name || s.staffName || s.name || 'Staff'` and `s.staffCode || s.staff_code || s.staffId || ''`.
4. `public/admin-react/`
   - Rebuilt Admin production bundle via `npm run build:admin` (`131 modules transformed`, `index-pWgk8zRz.js`).
