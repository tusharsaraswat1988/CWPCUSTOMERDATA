# CWP Remaining Development Work Register

**Document ID:** `CWP_REMAINING_DEVELOPMENT_WORK_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`

---

## Classification Legend

1. **Independently Implementable (No DB):** Application/UI/test work executable without PostgreSQL.
2. **Testable with Mocks / Fixtures:** Verifiable offline using existing local mocks, fixtures, or headless Chromium.
3. **Requires PostgreSQL Connection:** Blocked until Neon staging/production DB access is restored.
4. **Requires Owner Business-Policy Approval:** Blocked on unresolved `D-01`–`D-20` or operational owner decisions.
5. **Requires Staging or Production Access:** Needs live HTTPS staging/prod environment or physical devices.
6. **Requires Future Explicit Authorization:** Deferred future scope (`CUST-P10`, Phases 12–15).

---

## 1. Completed in This Database-Independent Program

| Item | Classification | Status |
|---|---|---|
| React Staff PWA targeted UX/safety fixes (`StaffLoginGate.jsx`, `TodayPage.jsx`, `JobsPage.jsx`) | 1 & 2 | **Done & Verified** (`test_phase9_staff_pwa.js` 5/5, `test_phase9_browser_e2e.js` 5/5) |
| React Admin V2 Phase 8 E2E regression fix (`tests/test_phase8_browser_e2e.js` `/finance` native React check) | 1 & 2 | **Done & Verified** (6/6 PASS) |
| Security Contract Review (`tests/test_admin_security_basic_01_qa.js`: `/admin-v2` 302, `updateAdminPassword` 403, Staff token 403) | 1 & 2 | **Done & Verified** (47/47 PASS) |

---

## 2. Remaining Work Register

### A. Requires PostgreSQL Connection (Category 3 — ON HOLD)
- **Migrations `049`–`056` execution** on staging & production Neon DB.
- **Track B1 PG adapter wiring** into Phases 3–7 services (`/api/v1/{catalogue,bookings,contracts,finance,workforce,payroll}/*`), replacing `createInMemory*Store()` runtime fallbacks.
- **`050_phase2_platform_foundation.sql` org-scope columns** (`city_id`, `zone_id`, `business_unit_id`) so Command Centre widgets #8/#9 and non-global `city_manager` / `supervisor` scopes move from `unavailable` to live PG.
- **49 null-BU `bookings` backfill** (`backfill_49_bookings_vns_hq.sql`) and **2 drifted `bookings` rows (`-₹300`)** reconciliation.
- **Legacy `local_data.json` fallback removal** (`R-10`) after PostgreSQL cutover.

### B. Requires Owner Business-Policy Approval (Category 4)
- **Finance & Tax (`D-12`, `D-13`, `D-08`):** Verified GST rates %, HSN/SAC codes, BU seller GSTINs, cancellation fees, and refund approval thresholds.
- **Payroll & Workforce (`D-09`, `D-10`):** Training-day default pay treatment, fuel-by-km / fixed fuel allowance formula, mid-period joining-date proration, and incentive formulas.
- **Solar & DCC Commercial Rules (`D-01`–`D-07`, `D-11`, `D-19`, `D-20`):** Solar slab mode (`single_slab` vs `progressive`), minimum billing unit, DCC month-end clamping, carry-forward expiry, closure reschedule target, coupon stacking.
- **Operational & Copy Approvals:** `UX-P1D-COPY` (public homepage copy), `OPS-P1C-PIN` (`display_pin` drop after 4 `scrypt:` logins tested), `OBS-Q1-LEG` (19 legacy `subscriptions` disposition), `D-15` (live GPS ping telemetry retention in React Staff PWA vs Vanilla).

### C. Requires Staging / Production Access or Physical Devices (Category 5)
- **Track B2B-1A / B2B-2A Staging Preflight & Provisioning** (`staging/track-b2`, `CWP_STAGING_DATABASE_URL`, `OPS-P1A-CORS`).
- **Physical Android Chrome & iOS Safari Staff PWA Acceptance** (`CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST.md` Sections A–D: HTTPS `Secure` cookies, iOS HEIC camera output, real Airplane-mode IndexedDB cold boot, safe-area ergonomics, live Cloudinary upload).
- **Vanilla `/staff` `UX-SEC-01` cookie switch staging check** (or retirement of Vanilla `/staff` in favour of `/staff/react`).
- **Legacy Retirement & Production Cutover (Original Phase 11).**

### D. Requires Future Explicit Authorization (Category 6)
- **Customer Portal (`CUST-P10`):** Authenticated `/portal` self-service.
- **Phases 12–15:** Comms Platform (WhatsApp BSP, Resend, DLT SMS), Owner Smart Assistant, Online Payment Gateway (Razorpay/Cashfree).
