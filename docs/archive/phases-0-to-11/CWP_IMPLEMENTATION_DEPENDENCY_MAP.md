# CWP Implementation Dependency Map & Execution Boundaries

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Scope:** Architectural dependency graph, owner-decision unblockers, and strict execution-boundary separation (`Category A: Code-Only`, `Category B: Dev DB`, `Category C: Explicit Prod Approval`).

---

## 1. Execution Dependency Flow (Topological Order)

```mermaid
flowchart TD
    ENV["Env Gate (GAP-010 Env Sync)<br/>Point local .env from DB-C (046) to fresh Dev Neon branch of DB-B (058)"]
    P1A["Code-Only Security & Integrity<br/>GAP-001 D-17 RBAC · GAP-002 Snapshot Immutability · GAP-006 Soft Retire · GAP-007/012 Audited Overrides"]
    P1B["Code-Only Core Unblockers<br/>GAP-011 Attendance d?.logs · GAP-003 Quote Engine · GAP-004 Payroll PG Fixes · GAP-005 Finance usePg"]
    P1C["Gate 1 Verification<br/>Local Dev PG Integration + E2E Suite"]

    D_SEE["Owner Decisions D-01/02/11/19/20<br/>Solar Slabs & Coupon Rules"]
    D_OPS["Owner Decisions D-03..D-07<br/>DCC & Solar AMC Rules"]
    D_TAX["Owner Decisions D-12 & D-13<br/>GST Policy & Refund Thresholds"]
    D_PAY["Owner Decision D-10<br/>Fuel, Proration & Incentives"]
    D_TRK["Owner Decision D-15<br/>Working-Hours GPS & Retention"]

    ORG["GAP-024 Org Scope CRUD<br/>(BUs, Cities, Zones, Teams)"]
    CAT["GAP-013/014/015 SEE Catalogue & Packages UI<br/>(Draft -> Publish -> Versions)"]
    ENT["GAP-008 Canonical Entitlement Ledger<br/>(purchase_snapshots + entitlement_accounts)"]
    BKG["GAP-016 Routes · GAP-017 Slots/Closures · GAP-021 Unassigned Bookings"]
    CON["GAP-018 Canonical Contracts & Solar AMC UI"]
    FIN["GAP-025 GST Invoice, Credit Notes, Refunds & PDF UI"]
    WF["GAP-031 workforceRouter PG · GAP-020 Leave/Geofence · GAP-019 Payroll Run UI"]
    OPS["GAP-026 Admin PWA · GAP-023/040 Notifications & Voice · GAP-022 Tracking Map · GAP-028 Dashboard"]
    UX["GAP-027/029/030/033..039/041/042 Polish, Terminology, Staff Remaining Parity & Device UAT"]

    ENV --> P1C
    P1A --> P1C
    P1B --> P1C

    P1C --> ORG
    ORG --> CAT
    D_SEE --> CAT
    P1A --> CAT
    CAT --> ENT
    P1C --> BKG
    D_OPS --> CON
    ENT --> CON
    ORG --> BKG
    BKG --> CON
    D_TAX --> FIN
    P1B --> FIN
    P1B --> WF
    D_PAY --> WF
    P1C --> OPS
    D_TRK --> OPS
    OPS --> UX
    FIN --> UX
    CON --> UX
    WF --> UX
```

---

## 2. Critical Blocking Chains

| Chain | Blocking Node | Downstream Unblocked Gaps | Why Order Matters |
|---|---|---|---|
| **Env Chain** | Re-point workspace `.env` from stale DB-C (`046`) to fresh Dev branch of DB-B (`058`) | All Dev PG tests (`GAP-003, GAP-004, GAP-005, GAP-008, GAP-018, GAP-031`) | Running local tests against `ep-wild-wave-b3b9l7xf` (`046`) fails on missing `049–058` tables |
| **Security Chain** | `GAP-001` (`POST /api` + `/api/v1/payroll` + `/api/v1/finance` permissions) | `GAP-037` (UI permission gating), `GAP-012` (override authority), `GAP-030` (Leads RBAC) | Frontend button hiding (`GAP-037`) without server `403` enforcement (`GAP-001`) creates security theatre |
| **Catalogue Chain** | `GAP-006` (Soft Retire) + `GAP-002` (Stop mutating bookings) + `GAP-024` (City/Zone IDs) -> `GAP-013/014` (`service_versions` / `addon_versions` UI) -> `GAP-003` (PG Quote) | `GAP-008` (Canonical `purchase_snapshots` & `entitlement_accounts`), `GAP-015` (Packages/Solar UI), `GAP-018` (Contracts) | `entitlement_accounts` references `package_version_id` & `purchase_snapshots`, which depend on versioned SEE UI |
| **Dispatch Chain** | `GAP-016` (DCC Route Planning & Stop Sequencing UI) | `GAP-021` (Remove compulsory DCC staff on booking creation), `GAP-039` (Navigation completeness) | Allowing unassigned DCC booking creation before an interactive Route Placement UI exists strands cars in queue |
| **Finance Chain** | `GAP-005` (`usePg` for credit-note, write-off, reverse, refunds, billing) + **`D-12` / `D-13`** | `GAP-009` (Taxable invoice & refund enablement), `GAP-025` (Finance billing/refunds UI) | Building GST UI without PG credit-note/refund handlers or CA-verified `D-12` rules violates fail-closed policy |
| **Workforce Chain** | `GAP-011` (`d?.logs` UI fix) + `GAP-031` (`workforceRouter` PG) + `GAP-004` (Payroll PG repo & router) | `GAP-020` (Leave Requests & Geofence CRUD), `GAP-019` (Payroll Create/Submit/Payslip UI), `GAP-029` (Staff Leave/Fuel forms) | Payroll calculation (`GAP-019`) requires real PG attendance & leave rows (`GAP-031`), not in-memory stubs |
| **Alert & PWA Chain** | `GAP-026` (Admin PWA manifest & `/admin/sw.js`) + Dev/Prod Migration `059` (`admin_notifications`) | `GAP-023` (Persisted Admin Notification Centre & Web Push), `GAP-040` (Indian-accent Voice Alerts), `GAP-028` (SSE Dashboard refresh) | Background Web Push notifications require `/admin/sw.js` registration (`GAP-026`) |

---

## 3. Complete Execution Boundary Split (Categories A, B, C)

### Category A — Pure Application Code Changes (`0` DB Writes Required)

Can be developed, code-reviewed, and unit/Playwright tested immediately once workspace code edits are authorized:
- **Security & Authority (`GAP-001, GAP-037`):** `services/securityPolicyService.js`, `server.js`, `routes/v1/payrollRouter.js`, `routes/v1/financeRouter.js`, `routes/v1/workforceRouter.js`, `CataloguePage.jsx`, `PricingPackagesPage.jsx`, `LeadsPage.jsx`.
- **Historical Integrity (`GAP-002, GAP-006, GAP-007, GAP-012`):** `db/repositories/catalogRepo.js`, `db/repositories/dccDailyJobsRepo.js`, `server.js`, `OperationsPage.jsx`.
- **Existing `045–058` PG Wiring (`GAP-003, GAP-004, GAP-005, GAP-008 [code part], GAP-011, GAP-013..021, GAP-024 [BU/City/Zone], GAP-026, GAP-028, GAP-029 [code part], GAP-030, GAP-031, GAP-033..036, GAP-039..042`):**
  - All `052`, `053`, `054`, `055`, `056`, `058` PostgreSQL tables **already exist** on live DB-B (`ep-round-glitter-bias6ik4`). Wiring `usePg` routes and React UI screens to those existing tables requires **application code only** (zero DDL migrations).
  - Fixing `CustomersPage.jsx` `'Default'` fallback from `customer_service_locations` / address display (`GAP-027` UI part) is also code-only.

### Category B — Development Neon Database Actions (Non-Production Only)

1. **Workspace Dev DB Synchronization (Prerequisite):** Point local `d:\cwp customer data app\.env` away from stale `ep-wild-wave-b3b9l7xf` (`046`) to an isolated Neon **Development Branch** cloned from DB-B (`ep-round-glitter-bias6ik4`, `058`).
2. **New Additive Schema Migrations (`059+`, Dev-tested before any Prod approval):**
   - `059_admin_notifications.sql` (`admin_notifications`, per-admin read/dismiss state for `GAP-023`).
   - `060_org_teams.sql` (if dedicated `teams` table is added beneath `zones` for `GAP-024`).
   - Dev-only test verification of entitlement backfill reconciliation (`booking_consumables` -> `entitlement_accounts` / `entitlement_ledger`, `GAP-008`).

### Category C — Production DB Changes, Historical Corrections & Owner Policies Requiring Separate Explicit Approval

**Strict Hold Until Explicit Owner Authorization & Cutover Window:**
1. **Original Source DB-A (`ep-gentle-flower-aoym4u09`):** **DO NOT MODIFY** (frozen pre-cutover snapshot; Case A/B & 49 null-BU rows remain intentionally preserved there as historical baseline).
2. **Production DB-B (`ep-round-glitter-bias6ik4` / `cwpdetailers.in`) Remaining Data Hygiene (`GAP-010` residual + `GAP-027` code backfill):**
   - `OBS-Q1-LEG`: Archival/migration of `19` active `public.subscriptions` rows.
   - `OPS-P1C-PIN`: Dropping `staff_auth.display_pin`.
   - `GAP-027`: One-time data migration replacing phone-embedded `customers.customer_code` (`CUST_AOM_<phone>_*`) with clean `CWP-*` codes and populating `customers.city_id`/`business_unit_id` from verified service locations.
   - `GAP-008`: One-time migration linking legacy `booking_consumables` balances into `entitlement_accounts` (if migrating historical active contracts to `052`).
3. **Production Policy & Migration Approvals:**
   - `D-12` GST rate, SAC/HSN, seller GSTIN/state code (`gst_tax_policies` / `business_units` rows on DB-B).
   - `D-13` Cancellation fees & refund approval thresholds.
   - `D-01/02/11/19/20` Solar slab mode, floors, rate card & coupon rules.
   - `D-03`–`D-07` DCC & Solar AMC commercial rule ratification.
   - `D-10` Fuel allowance & payroll proration/incentives.
   - `D-15` Live staff tracking hours (`06:00–21:00` IST) & location retention limits.
   - `UX-P1D-COPY` Public homepage copy approval.
   - Production execution of any new `059+` migrations and Railway deployments.
