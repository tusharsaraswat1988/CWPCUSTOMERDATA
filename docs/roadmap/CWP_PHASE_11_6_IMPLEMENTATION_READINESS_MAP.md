# CWP Phase 11.6 Implementation Readiness Map

**Document ID:** `CWP_PHASE_11_6_IMPLEMENTATION_READINESS_MAP`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

| Work Item | Readiness Classification | Notes / Blocker |
|---|---|---|
| React Admin V2 (`12/12` routes) & Phase 10.4 API contracts | **READY FOR IMPLEMENTATION** *(Completed offline)* | Verified via `phase8_browser_e2e` (6/6) & `phase10_4` (4/4) |
| Deployment Boot Safety (`Procfile`, `npm start`, `.env.example`) | **READY FOR IMPLEMENTATION** *(Completed offline)* | Verified via `test_phase11_4_boot_safety` (7/7) |
| Public Website Interim Copy (`UX-P1D-COPY`) | **READY AFTER OWNER APPROVAL** | Zero DB dependency; awaiting owner wording sign-off |
| Solar & DCC Commercial Defaults (`D-01`–`D-08`, `D-11`, `D-19`, `D-20`) | **READY AFTER OWNER APPROVAL** | Code configurable; awaiting policy values + `052`/`054` |
| GST Invoicing & Refunds (`D-12`, `D-13`) | **READY AFTER OWNER APPROVAL** *(+ DB `055`)* | Engines fail closed; awaiting tax rates/GSTINs & `055` |
| Fuel Allowance (`D-10`), Joining Proration & Incentives (`D-09`) | **REQUIRES TECHNICAL INVESTIGATION** *(+ Owner Approval)* | Fuel-by-km/fixed engine & proration not yet built |
| Migrations `049`–`056`, Track B1 PG Wiring, `49` BU Backfill, `-₹300` | **BLOCKED BY NEON** | Neon account identification & staging branch ON HOLD |
| Physical Android/iOS Staff PWA Acceptance & `UX-SEC-01` | **BLOCKED BY PHYSICAL DEVICE VALIDATION** | Requires HTTPS staging + Android/iOS hardware |
| Customer Portal (`CUST-P10`) & Phases 12–15 | **BLOCKED BY EXTERNAL AUTHORIZATION** | Deferred future scope; uncommissioned |
