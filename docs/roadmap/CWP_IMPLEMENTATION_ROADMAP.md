# CWP IMPLEMENTATION ROADMAP, WORK PACKAGES & QUALITY STRATEGY

**Document ID:** `CWP_IMPLEMENTATION_ROADMAP`  
**Version:** 1.2 (Phase 0 Final Sign-Off Baseline — Tasks 07–07C)  
**Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 · Repo `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` · Tasks 01–07B Deliverables  
**Governance:** Formal Phase 0 sign-off (`AUTH-P0-SIGN`) closes planning only and does **NOT** authorize execution. `AUTH-PROD-READ`, `Phase 1A`, `Phase 1B`, `Phase 1C`, and `Phase 1D` are each independently authorized implementation/inspection activities.

---

## 1. Sequencing Rationale & Pre-DDL Safety Rule

1. **Mandatory Pre-DDL Production Schema & Drift Inspection Gate (Before ANY Production DDL):**
   Per `CWP_MIGRATION_AND_BUSINESS_CONTINUITY_PLAN.md` §1, **no production schema migration—including Phase 1C (`049` / conditional `display_pin` drop)—may run before an explicitly authorized Read-Only Production Schema & Drift Inspection outputs a Schema-Difference & Risk Report.** That read-only inspection grants zero DDL, DML, backfill, or deployment authority.
2. **Controlled Phase 1 Work Packages (`Phase 1A`–`1D`):**
   Phase 1 is divided into four independently testable, separately authorized work packages: **1A** Security & Access-Control Containment, **1B** Payment-Ledger & Transaction-Integrity Protection, **1C** Migration-Runner & Schema Compatibility Safety, and **1D** Urgent Admin/Staff/Public Hotfixes.
3. **Security Phase Alignment (`S-01`–`S-14`):**
   `S-01`–`S-05`, `S-08`, `S-10`–`S-12`, and `S-14` close in **Phase 1A**. `S-06`, `S-07`, `S-09`, `UX-SEC-01`, and `OBS-01..04` receive explicit Phase 1A/1B/1C containment with final structural closures in their authoritative phases (`Phase 1C` for `display_pin` drop, `Phase 2` for full RBAC/city scope & `S-13` DB throttling, `Phase 3/6` for Pricing/Invoices, `Phase 9` for Staff Bearer removal).
4. **DCC + Solar Unified in Phase 5 Before Finance Completion (Phase 6) & Workforce/Payroll (Phase 7):**
   Ensures all billable workstreams feed Phase 6 invoicing and verified execution (`Ph4–5`) + attendance (`Ph7`) exist before multi-component payroll runs.
5. **Phases 12–15 Strictly Future Planned Work:** Reserved cleanly via outbox & adapter seams; not built or activated until Phases 1–11 verify stable.

---

## 2. Dependency & Critical Path Matrix

| Work Package / Phase | Depends On | Unlocks |
|---|---|---|
| **Pre-DDL Prod Read-Only Audit** *(`AUTH-PROD-READ`)* | `AUTH-P0-SIGN` + Separate Read-Only Auth | Safe **Phase 1C** (`049`, `display_pin` drop check) & **Phase 2** schema parity (`R-01`, `R-09`) |
| **Phase 1A** *(Security Foundation)* | `AUTH-P0-SIGN` + `ALLOWED_ORIGINS` (`OPS-P1A-CORS`) + **Separate Ph1A Auth** | Closes immediate PII/IDOR/CSRF/CORS/KYC risks (`S-01`–`S-05`, `S-08`, `S-10`–`S-12`, `S-14`); dual-mode Staff cookies |
| **Phase 1B** *(Ledger & Tx Integrity)* | **Verified Phase 1A Security Protections** *(unless explicitly co-authorized under documented policy)* + **Separate Ph1B Auth** | Stops phantom `'paid'` ledger bypasses, swallowed completion deductions, dead crons, broken audit logs |
| **Phase 1C** *(Migration & Schema Safety)* | `AUTH-PROD-READ` Schema-Diff & Risk Report + `OPS-P1C-PIN` + **Separate Ph1C DDL Auth** | Fresh DB `001..049` replay, `pg_advisory_lock`, checksum guard, conditional `display_pin` drop |
| **Phase 1D** *(Urgent UI & Public Hotfixes)* | `AUTH-P0-SIGN` + `UX-P1D-COPY` + `Ph1A` Staff cookie endpoints *(for client switch)* + **Separate Ph1D Auth** | Fixes `saveAddon` crash, `"Mark Leave"` lockout, account modal, dead SW/install claims, public copy, Staff cookie client switch |
| **Phase 2** *(Platform, 6-Tier BU/City/Zone & CRM)* | Ph1A–1D + Pre-DDL Prod Diff + `D-17` | Modular `/api/v1/*`, `S-13` DB rate limits, 6-tier scoping (`Noida`), separated `leads`, multi-asset guards |
| **Phase 3** *(Catalogue, Pricing & Entitlements)* | Ph2 + `D-01, D-02, D-11, D-19, D-20` | Immutable `package_versions` & `purchase_snapshots` (`R-02`), `per_visit` add-ons, coupons, solar slabs |
| **Phase 4** *(Orders, Slots & Work Execution)* | Ph3 + `D-05, D-13` | `Orders -> WorkOccurrences`, operating hours/closures, 15-min locked slots, `work.performed`->`verified` events |
| **Phase 5** *(DCC & Solar Contracts)* | Ph4 + `D-03..D-08` | Anniversary cycles, closures, carry-forward ledger, half-yearly & annual Solar AMCs |
| **Phase 6** *(Finance Completion)* | Ph3–5 + `D-08, D-12, D-13` | Advance/Post-completion/Periodic GST invoices, credit notes, refunds, account snapshots, unified AR |
| **Phase 7** *(Workforce & Payroll)* | Ph2 RBAC + Ph4 Verified Work + `D-09, D-10, D-18` | DB designations, employment history, leave/training/fuel, multi-component payroll (`(work_occurrence_id, staff_id, component_code)`) |
| **Phase 8** *(React Admin V2)* | Ph2–7 APIs + `D-16` + `ADR-09` | Strangler-Fig React + M3 Admin workspace |
| **Phase 9** *(React Staff PWA)* | Ph4 Execution + Ph7 Leave/Fuel + `D-15, D-16` | Offline IndexedDB/Workbox PWA + Staff Bearer/storage removal (`UX-SEC-01` closure) |
| **Phase 10** *(Customer Portal)* | Ph2–6 Customer/Order/Invoice APIs + `CUST-P10` | Authenticated OTP customer self-service |
| **Phase 11** *(Command Centre)* | Ph5 DCC + Ph6 Finance + Ph7 Payroll | True cash/accrual/P&L reconciled executive analytics |
| **Phases 12–15** *(Future Integrations)* | Ph1–11 stable + `domain_outbox_events` + `D-21..D-34` | Comms Platform (`12–13`), Owner Assistant (`14`), Online Payment Gateway (`15`) |

```mermaid
flowchart LR
    P0["Ph0: Architecture Freeze<br/>(AUTH-P0-SIGN Only)"]
    P0 -->|"Separate Auth: Ph1A"| P1A["Ph1A: Security Foundation<br/>(Independent Workstream)"]
    P1A -->|"Verified Ph1A Security<br/>(or Co-Authorized) +<br/>Separate Auth: Ph1B"| P1B["Ph1B: Ledger & TX Integrity"]
    P0 -->|"Separate Read-Only Auth:<br/>AUTH-PROD-READ"| AUDIT["Pre-DDL Prod Schema Audit<br/>(Schema-Diff & Risk Report)"]
    AUDIT -->|"Separate DDL Auth: Ph1C"| P1C["Ph1C: Runner & Additive 049"]
    P0 -->|"Separate Auth: Ph1D"| P1D["Ph1D: Urgent UI & Public Hotfixes"]
    P1A -.->|"Ph1A Staff Cookie<br/>Endpoints"| P1D
    P1A & P1B & P1C & P1D -->|"Separate Auth: Ph2"| P2["Ph2: Platform, BU/City & CRM"]
    P2 --> P3["Ph3: Catalogue & Pricing"]
    P3 --> P4["Ph4: Orders, Slots & Work"]
    P4 --> P5["Ph5: DCC & Solar Contracts"]
    P5 --> P6["Ph6: Invoices, GST & Refunds"]
    P2 & P4 --> P7["Ph7: Workforce & Payroll"]
    P6 & P7 --> P8["Ph8: React Admin"]
    P4 & P7 --> P9["Ph9: React Staff PWA"]
    P6 --> P10["Ph10: Customer Portal"]
    P6 & P7 --> P11["Ph11: Command Centre"]
    P11 --> P12["Ph12-13: Comms"] --> P14["Ph14: Assistant"] & P15["Ph15: Gateway"]
```

> **Authorization & Sequencing Note:** Arrows do **not** grant automatic execution or unconditional parallelism. Each package (`AUTH-PROD-READ`, `Phase 1A`, `Phase 1B`, `Phase 1C`, `Phase 1D`, and `Phase 2+`) remains blocked until both its technical prerequisites **and** its separate explicit owner authorization are satisfied.

---

## 3. Controlled Phase 1 Work Packages (Planning Only — Not Authorized)

### Pre-Phase-1C Gate — Mandatory Read-Only Production Schema & Drift Inspection
- **Scope:** Execute strictly read-only inspection (`pg_catalog`, `information_schema`, read-only table row counts) against production Neon DB (`cwp_customer_db`) and produce the **Production Schema-Difference & Risk Report**.
- **Excluded Work:** Zero DDL, zero DML, zero backfills, zero code/config/deploy changes.
- **Required Verifications:** Existence/row counts of `subscriptions`, `subscription_vehicles`, `service_logs`, `staff_assignments`, `staff_route_sequences`; whether `service_jobs.scheduled_time` and `customers.source_row_index` exist in prod; missing `001` constraints on upgraded `033` DBs (`R-09`); `COUNT(*) WHERE pin_hash IS NULL` on active `staff_auth` (`S-09`); inspection of any KYC records in `local_data.json` (`WF-A7-01`).
- **Authorization:** **Requires separate explicit owner authorization strictly limited to read-only inspection.**

---

### Phase 1A — Security & Access-Control Containment
- **Scope:** Close `S-01`, `S-02`, `S-03`, `S-04`, `S-05`, `S-08/WF-A7-01`, `S-10`, `S-11`, `S-12`, `S-14`; interim finance guards for `S-07` (`saveBusinessUnit`, `saveReceivingAccount`, `reversePaymentAllocation`); code containment for `S-09` (delete `revealStaffPin`, remove `STF01`/`STF02` fallbacks, stop writing `display_pin`); introduce Staff `HttpOnly` session cookies (`cwp_stf_sess`) + CSRF (`cwp_stf_csrf`) while continuing to accept transitional Bearer authentication (`UX-SEC-01` step 1); enforce fail-closed prod `ALLOWED_ORIGINS` & CSRF rules (**no disabling feature flags**).
- **Excluded Work:** NO `DROP COLUMN display_pin` or any DB DDL (deferred to `Ph1C`); NO `auth_rate_limits` DB table (`S-13` -> `Ph2`); NO requiring all existing Staff devices to migrate in `Ph1A`; NO removing browser `localStorage` token storage or transitional Bearer acceptance yet (`Ph9`); NO new RBAC UIs (`Ph8`).
- **Potentially Affected Files:** `server.js`, `services/authService.js`, `services/offlineSyncService.js`, `services/adminService.js` (`saveStaffMember`), `db/repositories/paymentsRepo.js` (BU lookup helper), `public/admin-v2/js/v2-staff.js` (remove reveal pin action).
- **Dependencies:** Phase 0 sign-off + exact `ALLOWED_ORIGINS` env list (`OPS-P1A-CORS`).
- **Tests:** Automated negative HTTP security matrix `T-SEC-S01..S05`, `T-SEC-S07 (finance BU)`, `T-SEC-S08` (anon `/uploads/` -> `401`, fake magic bytes -> `400`, KYC persisted in Postgres), `T-SEC-S09 (API/fallback)`, `T-SEC-S10..S12`, `T-SEC-S14`, plus **Staff cookie + CSRF authentication AND transitional Bearer compatibility tests**.
- **Acceptance Criteria:** `100%` of listed negative security checks return `400`/`401`/`403`; zero plaintext PIN reveals or fallback logins; fail-closed startup/response if `ALLOWED_ORIGINS` invalid/wildcard in prod; KYC uploads persisted cleanly in PostgreSQL; Staff endpoints work cleanly under both new `HttpOnly` cookies (+ CSRF) and transitional Bearer tokens.
- **Rollback Approach *(Security Remediation Policy)*:** **Forward-fix is the default** for security defects—a normal code revert MUST NOT restore closed security vulnerabilities (`S-01`–`S-05`, `S-08`, `S-10`–`S-12`, `S-14`, `S-07` BU guards, or `S-09` reveals). Safe non-weakening config adjustments (e.g., adding a missing HTTPS origin to `ALLOWED_ORIGINS`) and compatibility-preserving fixes between additive cookie & transitional Bearer paths are permitted cleanly. Emergency release rollback is forbidden unless a documented compensating edge/access control is verified active AND explicitly approved in writing by the owner.
- **Authorization:** Requires explicit owner authorization for **Phase 1A**.

---

### Phase 1B — Payment-Ledger & Transaction-Integrity Protection
- **Scope:** Stop `FIN-D1-01` non-ledger mutations (`createBooking`, `updateBooking`, `cancelAndSettleCentralBooking` must NOT accept/fabricate `'paid'`/`'waived'` states bypassing `paymentService`); enforce `S-06` interim guard (ignore/reject client `unitPrice`/`servicePrice`/`paymentStatus`); close `R-06`/`DOM-C-03` transaction integrity bugs (remove `SAVEPOINT` swallow in `bookingService.completeJob`, wrap `completeSpecialJob` + `consumeReservedCredit` in atomic `withTransaction`, remove `.catch(() => null)` in `bookingsRepo`, add `consumeReservedCredit` inside `offlineSyncService` transaction); fix `OBS-01..04` immediate flaws (`getPackages` returns `500` on DB error, fix `cancelSpecialJob` `auditLogs` payload, log `adminSess.username` instead of `'admin'`); repair silent dead crons (`scheduleDCCMissed` -> `dccDailyJobsRepo.sweepMissedForDate`; hourly verify -> `autoVerifyExpiredJobs`).
- **Excluded Work:** NO `invoices`, `credit_notes`, or `refunds` tables (`Ph6`); NO `PackageVersions` or dynamic `PricingService` (`Ph3`); NO DB DDL.
- **Potentially Affected Files:** `server.js`, `services/bookingService.js`, `db/repositories/bookingsRepo.js`, `services/offlineSyncService.js`, `services/adminService.js`.
- **Dependencies:** Phase 1A CSRF & auth protections verified (or co-authorized).
- **Tests:** `T-INV-TXN` (forced deduction error rolls back `completeJob` & `completeSpecialJob` cleanly); `T-SEC-S06` (client `unitPrice: 0` / `paymentStatus: 'paid'` rejected/overridden); `T-OBS-01` (`getPackages` DB error -> HTTP `500`, `cancelSpecialJob` writes real username); cron integration tests invoking missed sweep & auto-verify.
- **Acceptance Criteria:** Zero phantom `'paid'` bookings without payment ledger links; zero committed job completions with failed credit deduction; zero silent `undefined` cron handlers.
- **Rollback Approach *(Integrity Policy)*:** Use forward fixes for ledger, price-authority (`S-06`), and atomic transaction invariants (`R-06`); do NOT execute a revert that re-enables direct client `'paid'`/`unitPrice` overwrites or `SAVEPOINT` credit swallowing without explicit owner approval and documented compensating data safeguards.
- **Authorization:** Requires explicit owner authorization for **Phase 1B**.

---

### Phase 1C — Migration-Runner & Schema Compatibility Safety
- **Scope:** Harden `migrations/migrate.js` (`pg_advisory_lock`, checksum drift comparison on applied versions, disallow startup auto-migrate unless explicitly CLI-invoked); fix `lib/startupSafety.js:91` so `cwp_customer_db` is never classified `DEVELOPMENT`; remove inner `BEGIN/COMMIT` hazard carefully or guard runner transactions (`R-04`); apply **forward additive migration `049`** adding safe `IF EXISTS` / schema guards around `047`/`routesRepo`/`dccDailyJobsRepo`/`bookingService` `subscription_vehicles` queries and ensuring missing `service_jobs.scheduled_time` & `customers.source_row_index` columns exist (`R-01`); backfill any orphaned KYC found in `local_data.json` into Postgres; **conditionally** drop `staff_auth.display_pin` **ONLY IF** the Pre-DDL Production Audit confirms `100%` of active staff have non-null `pin_hash` AND owner gives explicit destructive-DDL sign-off.
- **Excluded Work:** NO dropping `subscriptions`/`service_logs` tables (`Ph2` after parity); NO new domain tables (`cities`, `orders`, `invoices`, `payroll` belong to `Ph2–7`).
- **Potentially Affected Files:** `migrations/migrate.js`, `lib/startupSafety.js`, `Procfile`/startup script, new `migrations/049_*.sql`, `db/repositories/serviceJobsRepo.js`, `dccDailyJobsRepo.js`, `routesRepo.js`, `services/bookingService.js` (`deallocateBookingOperationalState`).
- **Dependencies:** **MANDATORY Pre-DDL Read-Only Production Schema & Drift Inspection Report (`AUTH-PROD-READ`) + `OPS-P1C-PIN` + fresh staging Neon clone.**
- **Tests:** CI ephemeral Postgres replay `001 -> 049` (zero errors) AND prod-snapshot upgrade replay (`033..048 -> 049`); advisory lock concurrent runner test; checksum drift abort test.
- **Acceptance Criteria:** Fresh `001..049` DB boots cleanly and runs `createServiceBooking` / `generateForDate`; prod upgrade completes safely under lock with `0` downtime/data loss; `startupSafety` accurately flags prod DB.
- **Rollback Approach:** Pre-migration Neon PITR branch snapshot; additive `049` is reverse-compatible with Ph1A/1B code (`display_pin` drop executes as final gated step only after burn-in, never bundled blindly).
- **Authorization:** Requires **separate explicit owner DDL authorization** informed by the Pre-DDL Schema-Difference & Risk Report.

---

### Phase 1D — Urgent Admin, Staff & Public-Site Hotfixes
- **Scope:** Hotfix live broken UI/UX flows without waiting for Phases 8–9 React rewrites:
  - **Admin V2 (`UI-ACT-01/02/05/07`, `UX-IA-01`):** Fix `v2-see-addons.js:436` `ReferenceError: price`; strip or label non-persisted phantom fields in Service/Addon modals honestly until `Ph3`; decouple `"Mark Leave"` (`v2-staff.js:888`) from `toggleStaffActive(false)` so cleaners are NEVER deactivated by marking leave; fix `v2-payments.js:379` account reclassification to require explicit destination selection instead of blindly picking index 0; remove `Playground` (`ui-lab`) from prod sidebar.
  - **Staff Portal (`UX-PWA-01` & `UX-SEC-01` step 2):** Update existing `staff-portal.js` client to use cookie credentials (`credentials: 'same-origin'`) + `X-CSRF-Token` headers while **retaining server-side transitional Bearer compatibility** for any un-refreshed active devices; remove broken `triggerPwaInstallPrompt()` onclick (`Index.html:52, 75`), remove dead `/js/app.js` precache in `sw.js`, and remove misleading *"Saved on this device · waiting to sync"* UI until real IndexedDB job queue ships in `Ph9`.
  - **Public Website (`UX-PUB-01`):** Update `home.js:1142` & `#bookingForm` copy cleanly to state booking inquiries confirm slots/GST quotes via Admin callback (replacing unbacked GST-invoice promise & mismatched solar expectation).
  - Bump static `?v=` query parameters in `admin-v2/index.html` per `AGENTS.md`.
- **Excluded Work:** NO React rewrite (`Ph8–9`); NO offline job queue build (`Ph9`); NO new Admin Leave/Solar settings pages (`Ph3/7/8`); NO removal of legacy Bearer acceptance or final `localStorage`/`sessionStorage` token cleanup across legacy clients (`Ph9`).
- **Potentially Affected Files:** `public/admin-v2/index.html`, `public/admin-v2/js/v2-see-addons.js`, `v2-see-services.js`, `v2-staff.js`, `v2-payments.js`, `v2-shell.js`, `Index.html`, `sw.js`, `public/js/staff-portal.js`, `staff-redesign.js`, `public/js/home.js`.
- **Dependencies:** Phase 0 sign-off + `UX-P1D-COPY` owner copy approval (+ Phase 1A Staff cookie endpoints).
- **Tests:** Playwright smoke tests for Save Add-on (`0` console errors), `"Mark Leave"` (`staff.status` remains `'Active'`), Reclassify Account modal selection, and Public form (`0` console errors); **staging device verification confirming updated Staff client executes login, attendance, photo uploads, job completion, SSE, and location workflows via cookies + CSRF**, plus server check confirming transitional Bearer compatibility stays intact.
- **Acceptance Criteria:** Zero `ReferenceError` on Save Add-on; `"Mark Leave"` never revokes staff login; zero false offline sync badges or dead install buttons; honest public booking/GST copy; updated Staff client verified operating via cookies on staging devices without breaking transitional Bearer support.
- **Rollback Approach:** Forward-fix UI issues or revert strictly non-security UI layout tweaks while **NEVER** restoring `"Mark Leave"` -> `toggleStaffActive(false)` staff lockouts or disabling Staff cookie/CSRF protections without compensating controls + owner approval.
- **Authorization:** Requires explicit owner authorization for **Phase 1D**.

---

## 4. Phases 2–15 Overview *(Reconciled)*

### Phase 2 — Canonical Platform Foundation, Multi-City RBAC & CRM
- **Scope:** Modularize `server.js` into `/api/v1/*` + `/api` bridge; implement `cities`, `zones`, `user_city_access`, `user_zone_access`, enforcing 6-tier authorization boundaries (`D-17`); migrate Admin throttling/CAPTCHA (`S-13` PRIMARY CLOSURE) into `auth_rate_limits`; eliminate `local_data.json`/`appState` runtime fallbacks (`R-10`); implement `X-Request-Id`, structured logs & `job_execution_logs` (`OBS-01..04` closure); split `leads` + idempotent `convertLead` + multi-asset delete guards (`DOM-A-01..03`); reconcile missing `001` constraints (`R-09`) & archive verified legacy `subscriptions*` tables; reserve `domain_outbox_events` & `idempotency_keys`.
- **Dependencies:** Phases 1A–1D + Pre-DDL Schema Diff + `D-17` + `OBS-Q1-LEG`.

### Phase 3 — Catalogue, Pricing Policy, Add-ons & Entitlements
- **Scope:** Immutable `service_versions`, `package_versions`, `purchase_snapshots` (`R-02` closure); authoritative `PricingService` (`S-06` pricing closure); `booking_addon_entitlements` (`per_visit`, `DOM-B-03`); `coupons`; `solar_pricing_policies`/`slabs` (`D-01, D-02, D-19, D-20`); soft retire replacing hard `DELETE`; connect `home.js` dynamic pricing to `/api/public/pricing`.

### Phase 4 — Orders, Calendar, Slot Engine & Work Execution
- **Scope:** Commercial `orders` (evolving `bookings`) -> `work_occurrences` split (`DOM-C-01` closure); `operating_hours`, `operational_closures`, atomic 15-min locked slots (`DOM-C-02`); `work_assignments` append-only history (`WF-A3-01`); 7-event Work/Entitlement lifecycle (`work.performed` -> `work.proof_submitted` -> `work.verified` -> idempotent `entitlement.consumed` / `released` / `verification_rejected`, zero `SAVEPOINT`/`.catch` swallowing).

### Phase 5 — DCC Recurring Engine & Solar Contract Operations
- **Scope:** `DccCycleService` anniversary cycles (`D-03`), configurable weekly-off & closures (`D-05`), `carry_forward_obligations` (`D-04`), separated outcomes & cycle reconciliation (`DOM-D-01..04`); `solar_quotes` (immutable snapshots) -> `solar_contracts` (1-time, custom half-yearly `D-07`, all 3 annual AMC methods `D-08`) + verified panel count execution capture (`DOM-E-01..02`).

### Phase 6 — Financial Completion (Invoicing, GST, Refunds & Receivables)
- **Scope:** Canonical independent lifecycles around Phase 1A (`FIN-C1-01`, `FIN-D1-01`, `FIN-D3-01`, `FIN-D5-01`, `FIN-E1-01`): `tax_policies` (HSN/SAC, `CGST/SGST` vs `IGST`, inclusive/exclusive `D-12`), `invoices` (Advance/Post-Completion/Periodic), `credit_notes`, formal `refunds`, `additional_charges`, `payments` receiving-account snapshots, `044:22` NULL-BU hardening, AR ageing & `FIN-F1-01` ledger-derived metrics.

### Phase 7 — Workforce Management, Attendance History, Fuel & Payroll
- **Scope:** `staff_employment_periods`, DB `designations` replacing stub (`WF-A2-01`), `attendance_audit_events`, `leave_types`/`leave_requests`, `staff_weekly_off_schedules`, `training_sessions` (`'training'` status `D-09`), `fuel_claims` (`km` & `fixed` `D-10`), effective-dated `staff_compensation_configs`, `staff_advances`, period-locked `payroll_runs`/`payroll_items` enforced by two PostgreSQL partial unique indexes (`CREATE UNIQUE INDEX uq_payroll_item_occ_component` on `(work_occurrence_id, staff_id, earning_component_code) WHERE work_occurrence_id IS NOT NULL AND status <> 'voided'`, plus `CREATE UNIQUE INDEX uq_payroll_item_occ_base_piece_rate` on `(work_occurrence_id, staff_id) WHERE work_occurrence_id IS NOT NULL AND earning_component_type IN ('per_job_fee', 'per_car_fee') AND status <> 'voided'`) so multi-component earnings (`fixed + incentive`, `per_job + distinct bonuses`) succeed without duplicate payout risk.

### Phase 8 — React Admin V2 Migration
- **Scope:** Strangler-Fig migration (`Vite + React + TanStack Query + M3 tokens`) across CRM, Catalogue, Orders, DCC, Solar, Workforce, Payroll, Finance & Settings; parity & RBAC gates before retiring vanilla `public/admin-v2/`.
- **Stage 10.3 Status (`2026-12-16`):** **12/12 native React Admin routes completed** (`staff`, `finance`, `payroll`, `security` added via `StaffPage.jsx`, `FinancePage.jsx`, `PayrollPage.jsx`, `SecuritySettingsPage.jsx`). Vanilla Admin V2 coexistence preserved.
- **Track B1 Status (`2026-12-16`):** **5 PostgreSQL repository adapters implemented** (`catalogueEntitlementsPgRepo.js`, `bookingCalendarPgRepo.js`, `contractsPgRepo.js`, `financeGstPgRepo.js`, `workforcePayrollPgRepo.js`) for Migrations `052`–`056` with isolated mock tests (**6/6 PASS**). Migrations `049`–`056` remain **NOT EXECUTED** pending Track B2 DDL authorization.
- **Track B2A Status (`2026-12-16`):** Staging migration readiness & authorization gate completed (**`READY FOR OWNER AUTHORIZATION`**). Checksums, dependency matrix, adapter compatibility, staging runbook, and owner authorization checklist published under `docs/roadmap/CWP_TRACK_B2A_*.md`.
- **Track B2B-1 Status (`2026-12-16`):** **`STOPPED — NEON ACCESS OR ISOLATION UNAVAILABLE`** under `OWNER_AUTHORIZATION_SOURCE = ChatGPT conversation, explicit owner instruction, 2026-12-16`. `neon`/`neonctl`/`NEON_API_KEY`/workspace `.env` are absent on this laptop. Owner Console provisioning instructions for `staging/track-b2` (from `br-icy-resonance-aoscu22e`) published in `docs/roadmap/CWP_TRACK_B2B1_STAGING_PROVISIONING_REPORT.md`.
- **Track B2B-1A Status (`2026-12-16`):** **`PREFLIGHT HARNESS READY — WAITING FOR VERIFIED STAGING BRANCH`** — Fail-closed read-only preflight utility implemented under `scripts/track-b2/staging-preflight/` and verified with isolated mock safety tests (**9/9 PASS**).
- **Track B2B-1B Status (`2026-12-16`):** **`ENVIRONMENT ARCHITECTURE ALIGNED — DATA MIGRATION PLAN READY`** — Topology, local-vs-prod comparison, 12-entity data mapping, execution sequence, and migration risk register published (`docs/roadmap/CWP_DATABASE_*.md`, `CWP_PRODUCTION_*.md`, `CWP_TRACK_B2_ENVIRONMENT_EXECUTION_SEQUENCE.md`).
- **Track B2B-2A Status (`2026-12-16`):** **`ON HOLD — NEON ACCOUNT / CONNECTION UNCLEAR`** — All Neon discovery, staging branch provisioning, B2B-1B/2A, Migrations `049`–`056`, and live PG cutover formally placed on hold per owner directive (`docs/roadmap/CWP_DATABASE_WORK_HOLD_AND_RESUMPTION_PLAN.md`).
- **Phases 11.5–11.7 & `D-08` / `D-09` Policy Closure (`2026-12-16`):** Phase 11.5 Final Gate (`ACCEPTED WITH NON-BLOCKING GAPS` / Production `BLOCKED`), Phase 11.6–11.7 Owner Decision Package & SOT Reconciliation, **`D-08` Approved (`Option A — Full Advance Payment`)**, and **`D-09` Approved & Implemented Offline** (`cleaner`: `fixed_stipend` Admin-configurable ₹/day, 4 other categories: `paid`, Monthly/Hybrid replace: `YES`, verified-only training attendance, piece-rate: `BOTH`, forward-only + locked finalized runs; `PayrollPage.jsx` UI + `test_d09_training_pay_policy.js` 3/3 PASS; live PG blocked by `056` & Neon hold).

### Phase 9 — Mobile-First React Staff PWA Migration
- **Scope:** Offline-capable React PWA preserving Today / Jobs / Profile & Morning Check-In Gate (`D-15`, `D-16`, `D-18`), Workbox SW, IndexedDB mutation queue (`clientMutationId`), leave/fuel requests, and final **closure of `UX-SEC-01`** (removing `localStorage`/`sessionStorage` token storage and retiring `Authorization: Bearer` fallback cleanly). Excludes salary settlement UI (`D-18`).

### Phase 10 — Customer Experience & Selective Self-Service
- **Scope:** OTP-authenticated `/portal` (`UX-CUST-01` closure) exposing customer assets, active package/DCC balances, proof photos, GST invoices, payment receipts & dues.

### Phase 11 — Command Centre & Unified Reporting
- **Scope:** Executive multi-city analytics reconciled byte-for-byte against `invoices`, `v_payments_effective`, `payroll_runs`, `fuel_claims`, and `dcc_service_cycles` (`FIN-F1-01`).

### Phases 12–15 — Future Planned Integration Workstreams *(FUTURE PLANNED WORK — NOT CURRENTLY AUTHORIZED)*
- Built strictly behind `domain_outbox_events` & provider adapters post-Phase-11 stability and explicit owner approval (`D-14, D-21..D-34`):
  - **Phase 12:** Centralized Communication & Notification Platform (`CommunicationService`, templates `en`/`hi`, consent/opt-out, retry/DLQ).
  - **Phase 13:** WhatsApp BSP, Resend Email & DLT SMS Integrations.
  - **Phase 14:** Owner Smart Operations Assistant (WhatsApp & Telegram calling `/api/v1/*` only, zero SQL/AI schema access).
  - **Phase 15:** Online Payment Gateway Adapter & Settlement Reconciliation (Razorpay historical audit `D-30` -> provider comparison `D-24` -> sandbox reconciliation -> explicit owner sign-off).

---

## 5. Comprehensive Testing & Quality Gates

Every package/phase passes the SOT §16.3 Closure Gate (`automated tests + DB invariants + negative security checks + audit verification + rollback check`):

| Test Layer | Key Invariant Assertions (`Must Fail If Broken`) |
|---|---|
| **1. Security & RBAC Negative Matrix (`T-SEC-*`)** | Every row of `CWP_SECURITY_AND_GOVERNANCE_BLUEPRINT.md` §2 verified via negative HTTP tests (`401`/`403`/`429`) across anonymous, `staff`, `city_manager` (cross-city denial), `finance_admin` (cross-BU denial), `supervisor`, `customer`. |
| **2. Fresh & Upgraded Migration CI (`T-INV-MIG`)** | Ephemeral Postgres replays `001 -> latest` AND prod-like `033` snapshot upgrade cleanly under `pg_advisory_lock`; fails CI on missing columns, inner `BEGIN/COMMIT`, or checksum drift. |
| **3. Transaction & Event Atomicity (`T-INV-TXN`)** | Forced failure inside `entitlement.consumed` rolls back `work.performed` completely (no `SAVEPOINT` swallow); `work.performed -> proof -> verified` triggers `entitlement.consumed` at most once. |
| **4. Concurrency & Idempotency (`T-INV-CONC`)** | 20 concurrent bookings on capacity-8 15-min slot yield exact `8` fulfilled / `12` rejected; offline sync / lead convert / payment retries with same `Idempotency-Key` produce zero duplicate rows. |
| **5. Financial Ledger Invariants (`T-INV-FIN`)** | Zero non-ledger `payment_status` mutations; Invoice Total - Credit Notes - Confirmed Allocations === Outstanding Receivables across Order/Finance/Dashboard endpoints for Advance, Post-completion & Periodic bills. |
| **6. DCC, Solar & Payroll Invariants (`T-INV-PAY`)** | DCC reconciliation exact (`Expected = Completed + CarryForward + CustUnavail + CustSkipped + Closure`); duplicate `(work_occurrence_id, staff_id, earning_component_code)` rejected while distinct `(per_job_fee + incentive_bonus)` succeeds on same verified occurrence; locked payroll immutable. |
| **7. Frontend, Offline PWA & A11y (`T-INV-UX`)** | Playwright E2E verifies `saveAddon`, `"Mark Leave"` (`status = Active`), cookies-only Staff login (`localStorage` token count === `0`), offline IndexedDB sync recovery, and zero Axe WCAG 2.2 critical errors across `1440px`–`360px`. |

---

## Document Version & Change History

| Version | Task / Milestone | Summary of Preserved Changes | Baseline |
|---|---|---|---|
| **1.0** | Task 07 | Initial implementation roadmap (`Phases 0–15`), dependency matrix, and 8-layer testing strategy. | `SOT v1.2` / `30672866` |
| **1.1** | Task 07A | Partitioned Phase 1 into `1A–1D`, added Pre-DDL `AUTH-PROD-READ` gate, reconciled `S-13` (`Ph2`), removed fail-open flags. | `SOT v1.2` / `30672866` |
| **1.1.1** | Task 07B | Aligned `Ph1A`/`Ph1D`/`Ph9` Staff cookie rollout, updated Ph7 payroll text to two partial unique indexes, enforced forward-fix security rollback policy. | `SOT v1.2` / `30672866` |
| **1.2** | Task 07C | Updated Mermaid dependency diagram & §2 matrix (`Ph1A` security foundation, `Ph1B` verified-`Ph1A` dependency, `Ph1C` `AUTH-PROD-READ` gate, `Ph1D` Staff cookie link, zero implicit parallel execution). | `SOT v1.2` / `30672866` |
| **1.3** | Local Readiness Mission (`2026-12-16`) | Verified full local build (`admin-react` + `staff-react`), 18+ offline/mocked/E2E test suites, and live Chromium browser demonstration against isolated `server.js` (`http://127.0.0.1:3199`); documented `CWP_PROJECT_COMPLETION_AND_READINESS_ASSESSMENT.md` and `CWP_REMAINING_IMPLEMENTATION_BACKLOG.md`. | `handoff/office-laptop-dec-2026` @ `3855f7ea` |
| **1.4** | DB-Independent Completion Sprint (`2026-12-16`) | Completed `WP-01` (fuel by km/fixed, claim approval/locking, joining-date proration, incentive tiers; `test_wp01_payroll_fuel_proration_incentives.js` 4/4 PASS), `WP-02` (Staff `/api/v1/workforce/me/today` auth fix; `test_wp02_staff_me_today_auth.js` 7/7 PASS & live `200 OK`), `WP-03`–`WP-05` audits, and full 16-suite post-edit regression. | `handoff/office-laptop-dec-2026` @ `3855f7ea` |
