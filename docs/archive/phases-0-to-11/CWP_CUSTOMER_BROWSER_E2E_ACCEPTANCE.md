# CWP Customer Management — Browser E2E Acceptance Report

**Project:** CWP Customer Data App  
**Target Route:** `/admin/customers` (`public/admin-react/index.html`)  
**Browser Engine:** Playwright Chromium (headless)  
**Backend & Database:** Real `server.js` connected to isolated local PostgreSQL 17.10 (`cwp_customer_test_db`, migrations `001`–`058`)  
**Date:** 2026-12-16  

---

## 1. End-to-End Acceptance Checklist (`tests/test_customer_crud_browser_e2e.js`)

| Step | Scenario | Result | Scope |
| :--- | :--- | :--- | :--- |
| 1 | Open `/admin/customers` as `superadmin`; verify legacy `Agreed Price`, `Service Category`, `Assign Staff / Route` labels are absent | **PASS** | Tested against isolated PostgreSQL |
| 2 | Create basic customer (`Priya Nair`, `9844440001`, `21 Mahmoorganj, Varanasi`) without vehicles | **PASS** | Tested against isolated PostgreSQL |
| 3 | Verify Customer Profile drawer opens and displays Overview | **PASS** | Tested against isolated PostgreSQL |
| 4 | Add two vehicles (`UP 65 ZZ 1001`, `UP 65 ZZ 1002`) via Assets tab | **PASS** | Tested against isolated PostgreSQL |
| 5 | Add second service location (`45 Sigra Crossing, Varanasi`) via Locations tab | **PASS** | Tested against isolated PostgreSQL |
| 6 | Edit customer contact details (`Priya Nair-Sharma`, `priya.sharma@example.com`, `VIP morning window`) | **PASS** | Tested against isolated PostgreSQL |
| 7 | Reload browser (`page.reload()`) | **PASS** | Tested against isolated PostgreSQL |
| 8 | Verify saved customer name, email, 2 vehicles, and 2 locations persist after reload | **PASS** | Tested against isolated PostgreSQL |
| 9 | Open seeded rich customer (`Vikramaditya Rao`): verify SEE Entitlement (`Foam Wash 4-Pack`) + Ledger modal (`ISSUE (4 units)`), Contract (`CNT-SOLAR-001`), and Financial Overview (`₹3,000` confirmed) | **PASS** | Tested against isolated PostgreSQL |
| 10 | Verify Service History tab is read-only (zero `Create Booking` controls) | **PASS** | Tested against isolated PostgreSQL |
| 11 | Verify `business_unit_admin` sees BU-A only (hides BU-B `Siddharth Mishra` and hides Financial Overview tab) and `supervisor` sees D-17 `Access Restricted` | **PASS** | Tested against isolated PostgreSQL |

**Runtime Errors Observed (`pageerror`):** `0`  
**Total Result:** `11/11` Browser E2E Acceptance Steps Passed.

---

## 2. Portal-Wide Regression Browser Suite (`tests/test_phase8_browser_e2e.js`)

- **Result:** `6 passed, 0 failed` (Tested locally with Playwright Chromium + mocked API).
- Verified `LoginGate`, `Customers & Assets` validation & creation, lazy-loaded `Leads`, `Catalogue`, `Pricing`, `Finance`, responsive mobile drawer (`390x844`), D-17 non-superadmin route guard, and `Bookings`/`Operations`/`Contracts` navigation.

---

## 3. Defects Caught & Fixed During Browser E2E

1. **`useToast` API mismatch (`addToast` vs `toast.success`/`toast.error`):**
   - **Severity:** High (blocked post-save toast and directory refresh in browser).
   - **Root Cause:** `CustomersPage.jsx` and `CustomerProfileDrawer.jsx` destructured `addToast` from `useToast()`, whereas `Toast.jsx` exports `{ show, success, error, warning, info, dismiss }`.
   - **Fix:** Updated both modules to call `toast.success(...)` and `toast.error(...)`, rebuilt via `npm run build:admin`, and re-ran both browser E2E suites to 100% pass.
2. **Array vs `{ customers }` response shape compatibility:**
   - **Severity:** Low (test harness compatibility).
   - **Root Cause:** `server.js` returns an array for `getAllCustomers`, while `tests/test_phase8_browser_e2e.js` mocked `{ success: true, customers }`.
   - **Fix:** Updated `CustomersPage.jsx` to accept both array and `{ customers }` payloads.
