# CWP CONSOLIDATED TARGET ARCHITECTURE

**Document ID:** `CWP_CONSOLIDATED_TARGET_ARCHITECTURE`  
**Version:** 1.2 (Phase 0 Final Sign-Off Baseline — Tasks 07–07C)  
**Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 · Repo `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` · Tasks 01–07B Deliverables  
**Status:** Reconciled Target Architecture — Pending Formal Phase 0 Sign-Off (`AUTH-P0-SIGN`; authorizes ZERO implementation or DB work)

---

## 1. Consolidated Current-State System Assessment

Verified across Tasks 01–06:

| Layer | Current Verified Reality | Classification | Key Evidence |
|---|---|---|---|
| **HTTP / API Transport** | Single Node.js `http.createServer` monolith handling REST routes, SSE streams, static files, and ~130+ `POST /api` action branches; global CSRF check covers only `adminProtectedActions` (`server.js:4251`), missing 13+ Admin finance/attendance writes (`S-03`), wildcard Railway CORS (`S-04`), and in-memory admin rate limits (`S-13`). | **Competing / Unsafe** | `server.js` (10,827 lines); Task 03 |
| **Domain Services** | Core services (`bookingService`, `paymentService`, `routeService`, `staffCapabilityService`, `staffAttendanceService`) coexist with bloated `adminService.js` (`4,609` lines), inline stubs (`staffDesignationService` `adminService.js:50-59`), broken `dccService.js` referencing deleted repos, and inline SQL in `server.js`. | **Mixed (Canonical + Broken Legacy)** | `services/*.js`; Tasks 03, 04, 05 |
| **Repositories & DB** | `pg` pool (`db/index.js`) with 20 repository files (`db/repositories/`). Strong Phase 1A payment subledger (`042`, `044`) & attendance schema (`045`), **broken fresh-DB install** (`047` references missing `subscription_vehicles`; `serviceJobsRepo:220` inserts missing `scheduled_time`), unguarded `auditLogs.logChange().catch(() => null)`, and `local_data.json` / `appState` fallback (`R-10`). | **Authoritative Core + Drift/Fallback** | `migrations/001`, `033`–`048`; Task 02 |
| **Admin Frontend** | Active **Admin V2** (`public/admin-v2/index.html` 743 KB + 24 IIFE `v2-*.js`) coexists with unloaded legacy `public/js/app.js` (1.14 MB) and dead `v2-hybrid-packages.js`. Broken Save Add-on (`ReferenceError: price`), discarded Service fields, `"Mark Leave"` deactivating staff, `Playground` in prod nav, and 12-request boot storms. | **Active (Needs Hotfix -> Migration)** | `public/admin-v2/*`; Task 06 |
| **Staff Frontend** | Root `Index.html` + `staff-portal.js` + `staff-attendance.js` + `staff-redesign.js` + legacy `style.css` (`574 KB`). `sw.js` **never registered** and precaches unused `/js/app.js`; `triggerPwaInstallPrompt` undefined; zero offline DCC/special-job queue despite sync UI claims; token stored in `localStorage`/`sessionStorage` (`UX-SEC-01`). | **Active (PWA Broken)** | `Index.html`, `sw.js`, `public/js/staff-*`; Task 06 |
| **Customer & Public** | **Zero authenticated Customer Portal** (`UX-CUST-01`). Public `public/home.html` (`home.js`) captures only leads (`POST /api/leads`) via a `"Booking"` modal and hardcodes solar rates conflicting with Admin fallback tiers (`UX-PUB-01`). | **Marketing Only / Portal Missing** | `public/home.*`, `public/careers.*`; Task 06 |
| **Background Schedulers** | In-process `setTimeout`/`setInterval` in `server.js:10700-10763` without distributed lock/outbox. `scheduleDCCMissed` calls undefined `dccService.markMissedJobs` (`10738`) and hourly auto-verify calls undefined `autoVerifyCompleted` (`10752`). | **Defective** | `server.js:10700-10763`; Tasks 03, 04 |
| **Media & External Integrations** | Cloudinary + unauthenticated local `/uploads/*` fallback (`S-08`); no MIME/magic-byte check; browser WhatsApp deep-links (`wa.me`); VAPID Web Push (`adminPushService`); public Google Maps API key exposure (`S-11`). | **Partial / Unsafe** | `server.js:2494, 5086, 6954`; Tasks 03, 05 |

---

## 2. Current-State Architecture Diagrams

### 2.1 Current-State Architecture (Canonical vs Legacy vs Competing vs Missing)

```mermaid
flowchart TB
    subgraph Clients["Frontend Surfaces"]
        AV2["Admin V2 SPA<br/>public/admin-v2/* (Canonical UI, 743KB HTML)<br/>[Bugs: saveAddon crash, Mark Leave=Deactivate]"]
        STF["Staff Portal PWA<br/>Index.html + staff-portal/attendance/redesign<br/>[Broken SW, no job queue, localStorage token]"]
        PUB["Public Site & Careers<br/>home.html + careers.html<br/>[Lead form only; solar rate drift]"]
        CUST["Customer Portal<br/>[MISSING / NOT IMPLEMENTED]"]
        LEG_JS["Legacy Admin V1<br/>public/js/app.js + style.css<br/>[Unloaded by Admin; wrongly precached by sw.js]"]
    end

    subgraph Server["Node.js Monolith (server.js - 10,827 lines)"]
        DISP["POST /api & REST Dispatcher<br/>[Partial CSRF: misses finance/attendance<br/>S-01..S-14 Auth/IDOR/CORS gaps]"]
        CRON["In-Process Schedulers (10700-10763)<br/>[No-ops: markMissedJobs, autoVerifyCompleted]"]
    end

    subgraph Services["Domain Services (Mixed Canonical & Legacy)"]
        PAY_S["paymentService.js [CANONICAL]"]
        ATT_S["staffAttendanceService.js & staffCapabilityService.js [CANONICAL]"]
        BOOK_S["bookingService.js [COMPETING: cancelAndSettle bypasses ledger;<br/>SAVEPOINT swallows entitlement errors]"]
        ADM_S["adminService.js [MONOLITH + STUB staffDesignationService<br/>+ legacy subscription calls]"]
        DCC_S["dccService.js & offlineSyncService.js<br/>[BROKEN repos.subscriptions / S-01 IDOR]"]
    end

    subgraph Data["Persistence Layer (Competing Truths)"]
        PG_CAN[("Neon PostgreSQL Canonical<br/>customers, vehicles, bookings, service_jobs,<br/>dcc_daily_jobs, payments [Phase 1A], attendance")]
        PG_MISS[("MISSING Tables<br/>invoices, tax_policies, refunds, payroll,<br/>operating_hours, closures, leave, coupons")]
        PG_LEG[("Legacy / Drift Risk<br/>subscriptions*, service_logs*,<br/>missing service_jobs.scheduled_time on 001")]
        JSON_MEM[("COMPETING TRUTH<br/>local_data.json + appState[]<br/>+ booking.payment_status direct writes")]
    end

    AV2 --> DISP
    STF --> DISP
    PUB --> DISP
    DISP --> PAY_S & ATT_S & BOOK_S & ADM_S & DCC_S
    CRON --> DCC_S
    PAY_S & ATT_S --> PG_CAN
    BOOK_S --> PG_CAN & PG_LEG
    ADM_S --> PG_CAN & PG_LEG & JSON_MEM
    DISP --> JSON_MEM
```

### 2.2 Current Data-Flow Diagram (Dual-Mode & Ledger Divergence)

```mermaid
flowchart LR
    UI_BK["Admin Booking / Cancel Modal<br/>(v2-bookings.js)"] -->|"paymentStatus='paid'<br/>totalAmount override"| BK_SRV["bookingService / bookingsRepo<br/>Direct UPDATE public.bookings"]
    UI_PAY["Admin Payments Modal<br/>(v2-payments.js)"] -->|"recordPayment / allocate"| PAY_SRV["paymentService (TX + FOR UPDATE)"]
    PAY_SRV -->|"Immutable INSERT"| PAY_TBL[("payments + allocations<br/>+ v_payments_effective")]
    PAY_SRV -->|"recalculateBookingPaymentSummary"| BK_TBL[("public.bookings<br/>paid_amount, due_amount, payment_status")]
    BK_SRV -->|"BYPASSES subledger!<br/>No payment/receipt row"| BK_TBL
    DB_FAIL["Neon Unavailable / Test Env"] -->|"Fallback read/write"| JSON_FB[("local_data.json + appState<br/>Divergent records")]
    ADM_STF["Save Staff KYC (server.js:5213)"] -->|"KYC dropped before<br/>adminService call"| PG_EMPTY[("PostgreSQL staff.documents = '{}'")]
    ADM_STF -->|"KYC written only to fallback"| JSON_FB
```

### 2.3 Current Booking-to-Work-to-Payment Lifecycle

```mermaid
sequenceDiagram
    participant UI as Admin V2 (v2-bookings.js)
    participant API as server.js
    participant SVC as bookingService / paymentService
    participant DB as Neon PostgreSQL

    UI->>API: createServiceBooking(addonIds, servicePrice, paymentStatus)
    Note over API,SVC: Drops addonIds, servicePrice & paymentStatus;<br/>no slot/closure/capacity/idempotency check
    SVC->>DB: INSERT service_jobs (crashes fresh DB: missing scheduled_time)<br/>NO public.bookings order row created!
    Note over UI,DB: Later completion (completeSpecialJob, non-TX)
    API->>DB: service_jobs -> completed
    API->>DB: consumeReservedCredit().catch(null) [Swallowed if fails!]
    Note over UI,DB: Zero invoice generated (invoices table missing)
    UI->>API: cancelAndSettleBooking(prorata_paid / waive)
    SVC->>DB: UPDATE bookings SET total_amount, payment_status [Bypasses payments!]
```

### 2.4 Current Staff Assignment-to-Completion Lifecycle

```mermaid
sequenceDiagram
    participant ADM as Admin V2 (v2-staff / v2-assign-jobs)
    participant STF as Staff Portal (/staff)
    participant API as server.js
    participant DB as PostgreSQL

    ADM->>API: assignDailyCleanCustomer (v2-assign-jobs.js)
    Note over API: adminService calls deleted repos.subscriptions [CRASH on BRD schema]
    STF->>API: submitStaffCheckIn(photo, gps, deviceId)
    API->>DB: Upsert staff_attendance_logs [Allows weekly_off conflict]
    STF->>API: recordDailyCleanWithPhoto(vehicleId, photo)
    Note over API: Skips ownership check if no stop/job today (S-14)<br/>Offline batch sync completions skips assigned_staff_id & can_dcc (S-01)
    Note over STF: Staff clicks offline complete -> FAILS (no job queue, sw.js unregistered)
    ADM->>API: Staff Drawer "Mark Leave" -> toggleStaffActive(false)
    Note over DB: Revokes staff login instead of recording leave!
```

---

## 3. Target Architecture & Core Principles

In strict compliance with Source of Truth v1.2 §1.1 & §12:
1. **Modular Monolith on Node.js + Neon PostgreSQL:** Retain the Node.js runtime and PostgreSQL; decompose `server.js` (`10,827` lines) and `adminService.js` (`4,609` lines) into isolated domain modules (`modules/<domain>/{routes,service,repository,validator,events}.js`).
2. **PostgreSQL Single Source of Truth:** Eliminate `local_data.json` and in-memory `appState` business storage in runtime code; enforce schema parity via a locked, checksum-verified forward migration pipeline strictly **after** read-only production schema inspection precedes any Phase 1C/2+ DDL.
3. **Fail-Closed Central Security & 6-Tier Hierarchy Scope:** Every request passes through fail-closed CORS (`ALLOWED_ORIGINS`), global CSRF validation for cookie auth, identity verification (`Admin` / `Staff` / future `Customer`), RBAC permission checks, and the 6-tier authorization hierarchy (`Business Unit -> City -> Zone -> Team -> Route -> Work Occurrence`)—with zero silent security-weakening feature flags.
4. **Canonical Separation of Independent Operational & Financial Lifecycles:**
   - **Commercial Order (`orders` / evolved `bookings`)** ≠ **Tax Invoice (`invoices`)** ≠ **Manual/Gateway Payment (`payments` Phase 1A)** ≠ **Payment Allocation (`payment_allocations`)** ≠ **Entitlement (`entitlement_accounts`)** ≠ **Scheduled Work (`work_occurrences`)** ≠ **Assignment History (`work_assignments`)** ≠ **Credit Notes / Refunds**. Supports Advance, Post-Completion, and Periodic billing seamlessly.
5. **Immutable Audit, Snapshot & Outbox Infrastructure:** Non-swallowed `audit_logs` within the business transaction; versioned catalogue/quote/tax/receiving-account snapshots; component-aware payroll anti-double-pay locks; transactional `domain_outbox_events` and `idempotency_keys` reserving clean integration seams for Phases 12–15 without premature implementation.

### Target Logical Domain Map (12 Domains: A–L)

| Domain | Canonical Responsibility | Key Backend Modules & Future Seams |
|---|---|---|
| **A. Identity & Access** | Unified Admin/Manager/Supervisor/Staff auth (HttpOnly cookies + Staff dual-mode Ph1A -> cookie-only Ph9 + zero `display_pin`, zero env-admin DB bypass), 6-tier RBAC permission matrix, DB-persisted rate limits (`S-13` Ph2), device revocation, real audit actors. | `auth/`, `rbacMiddleware`, `security/` |
| **B. Organization & Geography** | Multi-city isolation: `business_units -> cities -> zones`, service areas, dynamic `operating_hours`, `operational_closures`, `receiving_accounts`. | `organization/`, `calendarPolicy/` |
| **C. CRM** | Independent `leads`, `lead_followups`, idempotent `lead_conversions`; canonical `customers`, `customer_contacts` (`alt_phone`), `service_locations`, multi-asset `vehicles` & `solar_sites` with ownership/deactivation guards. | `crm/leads`, `crm/customers`, `crm/assets` |
| **D. Catalogue & Commercial Policies** | Immutable `service_versions`, `package_versions`, `package_version_items`, `addons`, `solar_pricing_policies`/`slabs`, `coupons`/`discounts`, `tax_policies`, `purchase_snapshots`. | `catalogue/`, `pricing/` |
| **E. Booking & Order Management** | Commercial `orders` (evolved `bookings`) + `order_lines` (pricing & coupon snapshot), order changes/cancellations, atomic 15-minute duration-aware slot reservation & concurrent capacity locking. | `orders/`, `scheduling/` |
| **F. Entitlement Management** | `entitlement_accounts` created from purchase snapshots, reservations at scheduling, single-trigger atomic consumption (`work.performed` vs `work.verified`), add-on `per_visit` ledger, release/dispute/expiry rules. | `entitlements/` |
| **G. Work Execution** | Unified `work_occurrences` (separating `performed_pending_verification` / `completed` from `verified`), `work_assignments` + history + temp substitutions, photo/panel-count proof verification, rework/failure outcomes. | `execution/`, `assignments/` |
| **H. DCC Operations** | Anniversary cycle engine (`D-03` month-end rule), configurable weekly-offs, per-closure Admin choice (`D-05`), `carry_forward_obligations` (`D-04`), separated outcomes, monthly cycle reconciliation. | `dcc/` |
| **I. Solar Operations** | Solar site panel audit history, server-authoritative slab (`D-01`) + min-billing (`D-02`) quote engine + immutable `solar_quotes`, half-yearly custom visit plans, annual AMC (all 3 pricing methods), fixed negotiated pricing with approval, execution panel-count verification. | `solar/` |
| **J. Workforce** | `staff` scoped by BU/city, `employment_periods` (join/resign/rejoin), `designations` & hierarchy (replacing stub), capabilities, training gating, `attendance_audit_events` + leave requests + weekly-off roster, private KYC storage, km/fixed fuel claims, effective-dated compensation, advances/deductions, multi-component double-pay-safe payroll & settlements. | `workforce/`, `attendance/`, `payroll/` |
| **K. Finance** | Retain Phase 1A append-only `payments` ledger; add `invoices`, `invoice_lines` (CGST/SGST/IGST, HSN/SAC), `credit_notes`, formal `refunds`, cancellation fee & additional charge lines, receiving-account snapshot on payments, AR ageing, unified ledger-derived dashboards. | `finance/invoicing`, `finance/payments`, `finance/refunds`, `finance/reports` |
| **L. Communication, Assistant & Payment Gateway *(Future Phases 12–15)*** | Domain events pushed to transactional outbox -> `CommunicationService` (WhatsApp BSP / Resend / SMS adapters); `AssistantGateway` (owner-verified WhatsApp/Telegram bots calling canonical APIs only); `PaymentGatewayAdapter` (webhooks -> canonical `payments`/`invoices`). Zero direct provider calls from business modules. | **Extension seams only until Phase 12+** |

---

## 4. Target Frontend Architecture & Incremental Migration Strategy

### 4.1 Admin React Workspace
- **Stack Recommendation (feeds `D-16`):** **Vite + React + TypeScript + TanStack Query + React Router + Zod + Material Design 3 / Aura Shared Token Library** (`@cwp/ui` CSS variables unifying `--cwp-v2-*` & `--color-*`, strict 48px minimum interactive touch targets, zero `window.prompt()`/`confirm()`/`innerHTML`).
- **Domain Modules:** `crm/`, `catalogue/`, `orders/`, `dcc-ops/`, `solar/`, `workforce/`, `payroll/`, `finance/`, `settings/` backed by centralized API client (cookie + CSRF + correlation ID) and permission/BU/city-aware UI gating.
- **Anti-Storm Data Layer:** TanStack Query deduplicates requests and caches server-paginated queries, eliminating boot fan-outs (`v2-notifications.js`) and 5-call search scans (`v2-search.js`).

### 4.2 Staff Mobile-First React PWA
- **Navigation Preserved:** Bottom 3-tab structure (**Today / Jobs / Profile**) behind the **Morning Check-In Gate**. Excludes salary settlements initially (`D-18`).
- **Real Offline-First PWA:** Workbox / Vite PWA service worker registered cleanly from entry mount, precaching actual Staff app bundle assets, backed by an **IndexedDB (`idb`) mutation queue** (`clientMutationId` idempotency keys) for configured offline scope (`D-15`), explicit sync status (`Queued / Syncing / Synced / Retry Failed`).
- **Auth Transition (`UX-SEC-01`):** `Phase 1A` introduces `HttpOnly` cookie + CSRF auth alongside transitional Bearer compatibility (without forcing device resets or removing browser storage); `Phase 1D` switches `staff-portal.js` to cookies + CSRF and verifies staging device workflows while preserving Bearer compatibility; `Phase 9` removes `localStorage`/`sessionStorage` token storage and rejects Bearer auth upon React Staff PWA cutover.

### 4.3 Customer Frontend Strategy
- **Incremental, Value-First:** Keep `public/home.html` and `public/careers.html` lightweight SEO pages (honest booking/solar copy aligned in Phase 1D; dynamic catalog rates connected in Phase 3). Build an authenticated `/portal` Customer experience **only in Phase 10**, after canonical Customer Auth, Orders, Entitlements, and Invoices APIs exist.

### 4.4 Migration Strategy: Incremental Strangler Fig (Not Big-Bang)
- Migrate Admin domains incrementally onto `/api/v1/*` and React routes after Phase 1A–1D urgent security/bug fixes and Phase 2–7 backend foundations stabilize—never attempting a simultaneous backend + Admin + Staff big-bang rewrite.

---

## 5. Retain / Refactor / Rebuild / Deprecate Matrix

*(Allowed values strictly: `RETAIN`, `RETAIN & HARDEN`, `REFACTOR`, `REBUILD`, `DEPRECATE`, `INVESTIGATE`)*

| Existing Module / File | Current Responsibility | Evidence / Findings | Decision | Reason | Replacement / Dependency | Retirement Condition |
|---|---|---|---|---|---|---|
| **`server.js`** | Monolithic HTTP server, 130+ action switch, auth, uploads, schedulers | `Task 01 §6`, `S-03..S-08`, `S-11`, `WF-A7-01`, `FIN-D1-01` | **REFACTOR** | Node.js retained, but inline SQL, partial CSRF, wildcard CORS, hardcoded `'admin'` actors, & dead crons must extract into middleware & domain routers. | Global security middleware (Ph1A/1B) -> `src/modules/*/routes.js` (Ph2) | All ~130 actions routed cleanly via modular `/api` compatibility & `/api/v1/*` |
| **`services/paymentService.js` + Phase 1A subledger (`042`, `044`, `paymentsRepo.js`)** | Immutable manual payment receipts, verification, allocations, corrections | `Task 02 §5.H`, `FIN-D1-01`, `FIN-D3-01`, `S-07` | **RETAIN & HARDEN** | Strong append-only triggers & `v_payments_effective`; harden CSRF/BU guards (`reversePaymentAllocation`, `saveReceivingAccount`), snapshot account details, add invoices & refunds. | Ph1A (guards) + Ph1B (ledger bypass stop) + Ph6 (`invoices`, `refunds`, account snapshots) | Never retired—forms canonical financial ledger core |
| **`services/staffCapabilityService.js`** | Fail-closed 4-boolean capability eligibility (`can_dcc`, `can_car_wash`, `can_solar`, `can_detailing`) | `staffCapabilityService.js:1-211`; `WF-A2-01` | **RETAIN** | Clean, deterministic, tested fail-closed logic aligned with domain rules. | Extend in Ph7 for training capability gating | Never retired |
| **`services/staffAttendanceService.js` & `staffAttendanceRepo.js` & `045`** | Selfie check-in/out, Haversine geofence, Google Maps parser, device lock | `WF-A4-01`, `S-03`, `test_staff_attendance_qa.js` | **RETAIN & HARDEN** | Core GPS/photo punching works; fix weekly-off conflicts, checkout overwrite audit trail, CSRF, and integrate with Leave/Roster engine. | Extended in Ph1A (CSRF) & Ph7 (`attendance_audit_events`, leave/weekly-off) | Never retired |
| **`services/bookingService.js`** | Central booking lifecycle, `service_jobs` CRUD, pro-rata cancel, entitlements | `DOM-B-03`, `DOM-C-01..04`, `FIN-D1-01`, `R-06` | **REFACTOR** | Solid domain start, but `createServiceBooking` omits commercial `bookings`, swallows `SAVEPOINT` errors, hardcodes slots, and bypasses payment ledger on cancel. | Ph1B (remove swallowing & payment bypass) -> split into `orders`, `scheduling`, `entitlements`, `execution` (Ph3–4, 6) | Legacy `cancelAndSettle` ledger writes replaced by credit notes/refunds |
| **`services/routeService.js` & `routesRepo.js`** | DCC routes, `route_stops`, temp cover, reconciliation | `DOM-D-03`, `DOM-D-04`, `R-01` | **RETAIN & HARDEN** | Canonical route model works on upgraded DBs; gate/remove legacy `subscription_vehicles` queries (`routesRepo:109`) & add assignment history/closures. | Ph1C (guard) & Ph5 (`dcc/`, `assignments/`) | Legacy `subscription_vehicles` references removed after prod check |
| **`services/adminService.js`** | 4,609-line helper for CRM, staff, KPIs, jobs, stubbed designations | `WF-A1-01`, `WF-A2-01`, `DOM-A-01`, `DOM-D-03`, `FIN-F1-01` | **REFACTOR** | Mixes working CRM queries with removed-repo crashes, stubbed `staffDesignationService`, & broken `getDashboardSummary`. | Split into `crm`, `workforce`, `reporting` services (Ph1A–D, 2, 7, 11) | Zero remaining exported handlers in monolithic file |
| **`services/dccService.js`** | Old DCC subscription lifecycle + 4 local mock arrays + missing `markMissedJobs` | `R-05`, `DOM-D-02..04` | **REBUILD** | Calls removed `repos.subscriptions` & `repos.serviceLogs`; lacks anniversary math, closures, and carry-forward. | Wire `sweepMissedForDate` (Ph1B) -> canonical `DccCycleService` (Ph5) | Legacy `/api` DCC handlers rewired & parity verified |
| **`services/offlineSyncService.js`** | Batch sync for `dcc_daily_jobs` & `service_jobs` | `S-01`, `DOM-C-03`, `DOM-D-03` | **REFACTOR** | Has idempotency key support, **but** lacks ownership, `can_dcc`, and atomic `consumeReservedCredit` transactional coupling. | Hardened sync service in Ph1A/1B + Ph4 + Staff PWA Ph9 | Security/entitlement invariants verified under concurrency tests |
| **`db/repositories/*` (core canonical repos)** | Parameterized SQL repos for customers, vehicles, solar, catalog, bookings, payments, staff | `Task 02`, `R-01`, `R-02` | **RETAIN & HARDEN** | Good SQL parameterization overall; fix missing columns (`scheduled_time`, `source_row_index`), `savePackage` active-entitlement mutation, silent `.catch`. | Extended per phase; enforce thin repository boundary | Inline SQL in `server.js`/`adminService.js` migrated into repos |
| **`public/admin-v2/*` (Production Admin V2)** | Active Admin dashboard & modals (`v2-bookings`, `v2-customers`, `v2-payments`, etc.) | `Task 06 §4, §9, §13` (`UI-ACT-01..10`) | **REFACTOR** (Ph1D hotfix) -> **REBUILD** (Ph8 React) | Immediate Ph1D hotfixes (`saveAddon`, `"Mark Leave"`, payments account modal, remove `Playground`), then Strangler-Fig React Admin in Ph8. | Vite + React Admin Workspace (Phase 8) | Per-domain E2E & operational parity sign-off |
| **`Index.html` + `public/js/staff-portal.js` + `staff-redesign.js`** | Staff UI & presentation adapter (`MutationObserver` hack) | `Task 06 §5`, `UX-PWA-01`, `UX-SEC-01` | **REBUILD** | `Ph1D` removes false sync UI/dead install button and switches client requests to cookies + CSRF (with server Bearer bridge intact); `Ph9` rebuilds cleanly as offline React PWA removing `localStorage` tokens & legacy Bearer fallback permanently. | Mobile-First React Staff PWA (Phase 9) | All daily DCC/special/attendance journeys live & offline-verified |
| **`public/js/staff-attendance.js`** | Selfie check-in/out UX & offline attendance queue | `Task 05 §6`, `Task 06 §5` | **RETAIN & HARDEN** (port pattern to Ph9) | Only working offline queue (`cwp_pending_attendance_v1`); fix weekly-off conflict & preserve logic in React PWA. | React Staff PWA Attendance module (Phase 9) | Replaced on Phase 9 cutover |
| **`sw.js` & `manifest.json`** | Unregistered SW precaching dead `/js/app.js` | `Task 06 §5.D` (`UX-PWA-01`) | **REBUILD** | Remove dead precache/install bug in Ph1D; rebuild clean Workbox precache manifest for Staff PWA in Ph9. | Workbox / Vite PWA SW (Phase 9) | New SW claiming `/staff` scope cleanly |
| **`public/home.html`, `home.js`, `careers.html`, `careers.js`** | Public marketing pages, rates, offers & careers intake | `Task 06 §7` (`UX-PUB-01`) | **RETAIN & HARDEN** | Align solar pricing disclosures & lead-booking copy immediately in Ph1D; connect rates to canonical pricing API in Ph3. | Keep lightweight SEO pages; optional Customer Portal in Ph10 | Pricing parity with DB verified |
| **Legacy `public/js/app.js` (1.14 MB) & `public/css/style.css` (574 KB)** | Retired Admin V1 JS & mixed CSS still referenced by `Index.html`/`sw.js` | `Task 01 §9`, `Task 06 §19` | **DEPRECATE** | `app.js` is dead code; `style.css` leaks V1 CSS rules onto `/staff`. | Extract minimal Staff CSS cleanly, delete `app.js` & `style.css` | Zero HTML/SW references remain |
| **`v2-hybrid-packages.js/.css` & `v2-playground.js` (`ui-lab`)** | Unloaded hybrid module calling 404 `/api/see/hybrid/*`; live prototype showcase | `Task 06 §4, §8` | **DEPRECATE** | Dead endpoints + prototype markup bloating production `index.html`. | Remove `Playground` from prod nav in Ph1D; remove dead files after sign-off | Verified no active routes rely on them |
| **`local_data.json` & in-memory `appState[]` fallback stores** | Fallback persistence when Neon fails (`server.js:1010`, `homepageConfigService`) | `Task 02 §6`, `R-10`, `WF-A7-01` | **DEPRECATE** | Creates split-brain records & bypasses DB constraints; fail closed if Neon unavailable in prod (`test` mocks isolated). | Neon PostgreSQL sole runtime store (Ph1–2) | Zero production fallback paths; pre-cutover KYC/customer JSON checked |
| **Legacy DB tables (`subscriptions`, `subscription_vehicles`, `service_logs`, `staff_assignments`)** | Historical pre-BRD schema tables still queried in places | `Task 02 §11`, `R-01`, `R-05` | **INVESTIGATE -> DEPRECATE** | Read-only production inspection FIRST -> inspect live row counts -> migrate if non-empty -> rename to `legacy_*` -> drop post-parity. | Canonical `bookings`/`routes`/`route_stops`/`dcc_daily_jobs` | 0 unmigrated prod rows & 0 code reads verified |
| **`tests/test_*.js` (115+ existing QA scripts)** | Mix of DB integration (`test_phase1a`), unit (`test_staff_attendance_qa`), and Playwright scripts | `Task 05 §23`, `Task 06 §22` | **RETAIN & HARDEN** | Strong base, but missed CI gates, negative HTTP security matrix, and UI crashes (`saveAddon`). | Automated CI security + invariant + E2E suites (Phase 1A+) | Integrated into automated PR/deploy CI gates |

---

## Document Version & Change History

| Version | Task / Milestone | Summary of Preserved Changes | Baseline |
|---|---|---|---|
| **1.0** | Task 07 | Initial consolidated target architecture, current-state Mermaid diagrams, 12 target domains (A–L), frontend Strangler-Fig plan, and 19-row Retain/Refactor/Rebuild/Deprecate matrix. | `SOT v1.2` / `30672866` |
| **1.1** | Task 07A | Aligned `Ph1A–1D` controls, Pre-DDL inspection gate, independent financial lifecycles, component-level payroll lock, and 6-tier city/zone scope. | `SOT v1.2` / `30672866` |
| **1.1.1** | Task 07B | Corrected Staff authentication rollout wording (`Ph1A` cookie+Bearer -> `Ph1D` client cookies keeping Bearer -> `Ph9` storage/Bearer removal). | `SOT v1.2` / `30672866` |
| **1.2** | Task 07C | Added standard Document Version & Change History and aligned header status to `AUTH-P0-SIGN` (`Tasks 01–07B`). | `SOT v1.2` / `30672866` |
