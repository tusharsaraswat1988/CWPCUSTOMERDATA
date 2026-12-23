# CWP Phase 11.5 Requirement Traceability Matrix (Phases 0–11.4)

**Document ID:** `CWP_PHASE_11_5_REQUIREMENT_TRACEABILITY_MATRIX`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Scope:** Independent verification of Phases 0–11.4 against actual codebase, tests, and DB-hold status.

---

| Phase / Req | Description | Actual Implementation | Verification Method | Status | Remaining Dependency / Blocker |
|---|---|---|---|---|---|
| **Ph0 / AUTH-PROD-READ** | Architecture freeze & prod read-only diff | `docs/audits/*`, `CWP_IMPLEMENTATION_ROADMAP.md` | Document audit | **ACCEPTED** | None (Planning closed) |
| **Ph1A** | Security containment (`S-01`–`S-05`, `S-08`, `S-10`–`S-12`, `S-14`, Staff cookies) | `services/securityPolicyService.js`, `mediaSecurityService.js`, `server.js` | `test_admin_security_basic_01_qa` (47/47), `test_phase1a_security` | **ACCEPTED** | `UX-SEC-01` staging check for legacy `/staff` |
| **Ph1B** | Payment-ledger & tx integrity (`FIN-D1-01`, `R-06`, cron fixes) | `services/paymentService.js`, `bookingService.js`, `offlineSyncService.js` | `test_phase1_closure` (10/10), `npm test` | **ACCEPTED** | Live PG verification ON HOLD |
| **Ph1C** | Migration runner lock/checksum & `049` | `migrations/migrate.js`, `lib/startupSafety.js`, `migrations/049_*.sql` | `test_startup_safety.js`, `test_phase11_4_boot_safety.js` (7/7) | **PARTIAL** | `049` DDL execution & `OPS-P1C-PIN` (`display_pin`) **BLOCKED** by Neon hold |
| **Ph1D** | Urgent Admin/Staff/Public UI hotfixes | `public/admin-v2/js/v2-*.js`, `Index.html`, `sw.js` | `npm test`, BRD E2E | **PARTIAL** | `UX-P1D-COPY` (`home.js:1142`) & `UX-SEC-01` staging check |
| **Ph2** | Platform foundation, D-17 7-role RBAC & CRM (`050`, `051`) | `orgScopeService.js`, `crmService.js`, `routes/v1/crmRouter.js`, `orgRouter.js` | `test_phase10_4_integration_contracts`, `test_phase10_stage10_1` | **PARTIAL** | `050`–`051` DDL, 49 BU backfill, `local_data.json` removal **BLOCKED** |
| **Ph3** | Catalogue, pricing & entitlements (`052`) | `catalogueService.js`, `pricingService.js`, `catalogueRouter.js`, `catalogueEntitlementsPgRepo.js` | `test_track_b1_pg_adapters` (mocked) | **BLOCKED** | `052` DDL & PG adapter wiring ON HOLD (`D-01`, `D-02`, `D-11`, `D-19`, `D-20`) |
| **Ph4** | Orders, 15-min slots & closures (`053`) | `unifiedBookingService.js`, `slotCapacityService.js`, `bookingsRouter.js`, `bookingCalendarPgRepo.js` | `test_track_b1_pg_adapters` (mocked) | **BLOCKED** | `053` DDL & PG adapter wiring ON HOLD (`D-05`, `D-13`) |
| **Ph5** | DCC recurring & Solar AMC (`054`) | `dccContractService.js`, `solarAmcService.js`, `contractsRouter.js`, `contractsPgRepo.js` | `test_track_b1_pg_adapters` (mocked) | **BLOCKED** | `054` DDL & PG adapter wiring ON HOLD (`D-03`–`D-08`) |
| **Ph6** | Finance GST invoices, receivables & refunds (`055`) | `gstInvoiceService.js`, `receivablesService.js`, `financeRouter.js`, `financeGstPgRepo.js` | `test_track_b1_pg_adapters` (mocked) | **BLOCKED** | `055` DDL & PG adapter wiring ON HOLD (`D-12`, `D-13`, `-₹300` reconciliation) |
| **Ph7** | Workforce, attendance & payroll (`056`) | `workforceMasterService.js`, `payrollEngineService.js`, `workforceRouter.js`, `payrollRouter.js`, `workforcePayrollPgRepo.js` | `test_track_b1_pg_adapters` (mocked) | **BLOCKED** | `056` DDL & PG adapter wiring ON HOLD (`D-09`, `D-10` fuel missing) |
| **Ph8 / 10.1–10.4** | React Admin V2 (12/12 routes) & API integration | `admin-react/src/*`, `services/commandCentreService.js`, `apiClient.js`, `authContext.jsx` | `build:admin`, `phase8_react_admin` (5/5), `phase8_browser_e2e` (6/6), `stage10_1..10_4` | **ACCEPTED (Offline)** | Live PG integration & widgets #8/#9 **BLOCKED** |
| **Ph9 / 11.2** | React Staff PWA & Mobile Readiness | `staff-react/src/*`, `staff-react/public/sw.js` | `build:staff`, `phase9_staff_pwa` (5/5), `phase9_browser_e2e` (5/5) | **PARTIAL** | Physical Android/iOS acceptance **BLOCKED** pending staging; `D-15` GPS ping |
| **Ph11.1, 11.3, 11.4** | Legacy parity, Release package & Boot safety | `Procfile`, `package.json`, `.env.example`, `lib/startupSafety.js`, `docs/roadmap/CWP_PHASE_11_*` | `test_phase11_4_boot_safety` (7/7), `node -c server.js` | **ACCEPTED (Offline)** | Production deployment **BLOCKED** on P0/P1 blockers |
