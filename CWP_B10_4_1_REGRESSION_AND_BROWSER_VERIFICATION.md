# CWP WS-B10.4.1 — Regression & Browser Verification Report

**Date (`Asia/Kolkata`):** 2026-12-23

---

## 1. Build, Typecheck & Automated Suites

| Check / Suite | Result | Exit Code | Notes |
|---|---|---|---|
| `npm run build:admin` | **PASS** (`131 modules transformed`, `1.17s`) | `0` | Rebuilt `public/admin-react/` (`ContractsPage-DZbrejF7.js`, `StaffPage-D9DUx9Nn.js`). |
| `npm run typecheck:staff` | **PASS** | `0` | Zero TypeScript/JSConfig errors across `staff-react/`. |
| `npm run build:staff` | **PASS** (`106 modules transformed`, `1.51s`) | `0` | Rebuilt `public/staff-react/` (`ProfilePage-Cxu2S0AG.js`). |
| `npm test` (10-suite baseline) | **PASS** | `0` | All 10 current-architecture suites passed cleanly. |
| `node --env-file=.env tests/test_b9_3_integrated_rc.js` | **PASS** (`Scenarios 1–6` + `migCntAfter === migCntBefore`) | `0` | Reconciled migration ledger invariant (`migCntBefore >= 45 && migCntAfter === migCntBefore`). |
| `node --env-file=.env tests/test_b9_2_approved_and_fail_closed.js` | **PASS** (`3/3`) | `0` | Verified fail-closed D-12/D-13/D-01/D-19/D-20/D-10 guards + D-17/D-18 isolation. |
| `tests/test_b5_b2_security_and_tx_remediation.js` Block 9 | **BLOCKED** | `2` | Intentionally gated on `TEST_DATABASE_URL` per no-DML safety policy. |

## 2. Chromium Browser Verification (`http://127.0.0.1:3005`, `0` HTTP `>=400` Errors)

1. **Admin `/admin/contracts` (`1440×900`):**
   - `Active Contracts`: **`10`** (`Active DCC, Solar & package plans`)
   - `Active Solar Plans`: **`9`** (`Solar cleaning / AMC contracts`)
   - Screenshot: `42cc631d-df7b-40e6-bf67-41f8404426db/browser_sandbox/screenshots/step_125_shot_1_ws_b10_4_1_admin_contracts.png`
2. **Admin `/admin/staff` → `Roster & Training` → `Fuel Claims` (`1440×900`):**
   - Card title: `Fuel Claims (Pending D-10 Policy)`
   - Subtitle: `Fuel per-km policy is pending owner setup (new claim submissions fail closed). Any seeded/test rows below are not approved payable entitlements.`
   - Row: `[TEST] Cleaner Ramesh` / `[TEST] B7-B 3B1 claim` | `22 Dec 2026` | `12.50 km × ₹5.00 · Seeded test rate (unapproved)` | `₹62.50 · Non-payable fixture` | `pending`.
   - Screenshot: `42cc631d-df7b-40e6-bf67-41f8404426db/browser_sandbox/screenshots/step_127_shot_1_ws_b10_4_1_admin_staff_fuel_claims.png`
3. **Staff `/staff/profile` (`390×844`):**
   - Fuel Claims note: `"Fuel reimbursement policy is pending management setup. New claims cannot be submitted until your branch rate is active."`
   - Screenshot: `42cc631d-df7b-40e6-bf67-41f8404426db/browser_sandbox/screenshots/step_131_shot_1_ws_b10_4_1_staff_profile_fuel_note_visible.png`
