# CWP MIGRATION & BUSINESS CONTINUITY PLAN

**Document ID:** `CWP_MIGRATION_AND_BUSINESS_CONTINUITY_PLAN`  
**Version:** 1.2 (Phase 0 Final Sign-Off Baseline — Tasks 07–07C)  
**Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 · Repo `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` · Tasks 01–07B Deliverables

> **Non-Negotiable Constraint:** CWP is a live operational business in Varanasi. A clean database reset or unverified destructive `DROP`/`TRUNCATE` is **strictly unacceptable**. All production changes must follow **Read-Only Audit -> Expand -> Backfill & Reconcile -> Dual-Verify -> Contract**.

---

## 1. Mandatory Pre-DDL Production Verification Gate (Before ANY DDL, Including Phase 1C)

**No production DDL—including Phase 1C forward migration `049` or `DROP COLUMN display_pin`—is permitted until this mandatory read-only step completes:**

1. **Separate Read-Only Production Schema & Drift Inspection (`AUTH-PROD-READ`):**
   - Explicitly authorized as a standalone **read-only** action against Neon production (`cwp_customer_db`) and a non-mutating snapshot/branch (`pg_dump --schema-only` + `SELECT COUNT(*)` telemetry only).
   - **Grants ZERO authority** to run migrations, alter columns, backfill data, modify config, or deploy code.
   - **Mandatory Output — *Schema-Difference & Risk Report*:**
     - Live table existence and row counts for legacy tables (`subscriptions`, `subscription_vehicles`, `service_logs`, `staff_assignments`, `staff_route_sequences`, `hybrid_packages`) vs canonical tables (`R-01`, `R-05`).
     - Verification of whether `service_jobs.scheduled_time`, `customers.source_row_index`, and `001`-only constraints exist in production (`R-09`).
     - Verification of `staff_auth` active rows: `COUNT(*) WHERE pin_hash IS NULL` vs `display_pin IS NOT NULL` (`S-09` pre-condition).
     - Inspection of `local_data.json` / non-DB runtime stores for any unmigrated staff KYC files/numbers (`WF-A7-01`) or orphaned customer/lead records (`R-10`).
2. **Runner Hardening (`Phase 1C`):**
   - Fix `lib/startupSafety.js:91` (so `cwp_customer_db` is never mislabeled `DEVELOPMENT`).
   - Disable implicit `server_startup` auto-migration in production (`AUTO_MIGRATE=false` with explicit pre-deploy release step).
   - Add `pg_advisory_lock`, SHA-256 checksum drift checks, and eliminate inner `BEGIN/COMMIT` hazards in `migrations/migrate.js` (`R-04`).
3. **Destructive Schema Rule:** Zero destructive DDL (`DROP COLUMN`, `DROP TABLE`, constraint tightening) may run until reconciliation parity is verified in staging/report and the owner gives **separate explicit DDL authorization**.

---

## 2. Production Data Preservation & Mapping Matrix

| Live Data Domain | Current Production State | Safe Target Mapping & Preservation Plan | Reconciliation Check Before Cutover |
|---|---|---|---|
| **Customers & Leads** | Unified in `public.customers` (`is_lead` flag) + small fallback risk in `local_data.json` | Backfill `business_unit_id = 'VNS-HQ'`, `city_id = Varanasi`. Copy `is_lead = TRUE` rows into canonical `leads` preserving `id`/timestamps/notes; retain `customers` for `is_lead = FALSE` without altering IDs or phone uniqueness. Rescue any unsynced `local_data.json` rows. | `COUNT(canonical customers) === COUNT(non-lead rows)` + zero phone collisions. |
| **Customer Assets (`vehicles`, `solar_installations`) & `service_locations`** | Multiple vehicles & solar sites linked via composite FKs | Retain IDs intact; backfill null `zone_id` cleanly; repair historical `kw_load IS NULL` solar sites via enrichment report without dropping assets (`DOM-A-03`). | Zero orphan asset rows; 100% existing asset links on active orders preserved. |
| **Catalogue (`services`, `packages`, `addons`)** | Single mutable versions; edits historically mutated active grants (`R-02`) | Seed `package_versions (version = 1)` and `service_versions (version = 1)` from live rows without changing catalog UUIDs referenced by UI/reports. | Every active `package_id` & `service_id` resolves cleanly to its immutable `v1` baseline. |
| **Bookings & Purchase Entitlements (`bookings`, `booking_addons`, `booking_consumables`)** | Combined order + subscription validity (`+30d`) + `remaining_count`; some standalone `service_jobs` lack `bookings` rows (`DOM-C-01`) | Evolve `public.bookings` cleanly into canonical `orders`; synthesize `orders` + `order_lines` backfill for active/paid standalone `service_jobs`; create `purchase_snapshots (v1)`; seed initial `entitlement_events ('migration_baseline')` matching `remaining_qty`. | `SUM(remaining_qty before) === SUM(entitlement balances after)` per customer/package. |
| **Active DCC Customers, Routes & Daily Jobs** | `routes`, `route_stops`, `route_temp_assignments`, `dcc_daily_jobs` (+ possible legacy `subscriptions*`) | Migrate any verified non-zero `subscriptions*` rows into `orders`/`route_stops`. Generate initial `dcc_service_cycles` anchored to existing `bookings.start_date` and `end_date` without resetting renewal dates mid-month! | Active DCC vehicle count on routes === active `dcc_service_cycles` count; zero daily cleans dropped. |
| **Active & Historical Service Jobs (`work_occurrences`)** | `service_jobs` (`scheduled`, `assigned`, `in_progress`, `completed`, `verified`, `cancelled`) | Preserve `service_jobs.id` & photo proof URLs; backfill initial `work_assignments` rows from `assigned_staff_id` & latest audit logs so historical attribution is preserved. | 100% open & completed jobs retain photos, notes, and assigned/completing staff attribution. |
| **Phase 1A Payments & `legacy_unverified` Balances** | Immutable `payments`, `payment_allocations`, `receiving_accounts`, `business_units` (`042`/`044`) + pre-1A `legacy_unverified` bookings | **Zero modification of existing `payments` rows** (triggers stay enforced). Snapshot `receiving_accounts` details onto existing `payments` (`FIN-D5-01`). Preserve `legacy_unverified` segregation explicitly (`paymentsRepo.js:376`) and link invoices cleanly in Phase 6 after reconciliation sign-off. | Total `v_payments_effective.confirmed` & `unallocated_credit_amount` match identically pre- and post-migration. |
| **Staff, Auth, Attendance & KYC** | `staff` (`001`, `036`, `045`), `staff_auth` (`display_pin`), `staff_attendance_logs/locations` (+ KYC possibly in `local_data.json` due to `WF-A7-01`) | Backfill any KYC files/numbers in `local_data.json` into Postgres + private media store (`Ph1A/1C`). Roll out Staff auth in three stages: introduce dual `HttpOnly` cookie + CSRF with transitional Bearer compatibility (`Ph1A`), move `staff-portal.js` to cookies on verified staging devices while retaining Bearer bridge (`Ph1D`), verify `100%` `pin_hash` coverage in Pre-DDL check before dropping `display_pin` (`Ph1C`), then remove `localStorage` tokens & retire Bearer auth permanently (`Ph9`). Seed `staff_employment_periods` & initial compensation rules in `Ph7`. | **Zero mid-shift cleaner lockouts**; 100% selfie attendance logs & KYC records preserved. |
| **Receiving Accounts & Business Units** | Seeded `VNS-HQ` + 3 accounts (`Cash`, `Bank`, `UPI`) in `042` | Retain exact UUIDs & FY receipt sequence numbers (`document_sequences`); enforce `audit_logs` & superadmin/BU scoping (`Ph1A`) + payment snapshots (`Ph6`). | Receipt sequence continuity (`last_seq`) unbroken across FY. |
| **Reports & Public/Portal Links** | Public `/`, `/home`, `/careers`, `/staff`, `/admin`, `/api/leads`, `wa.me` links, `/uploads/*` | Preserve all canonical URL paths (`/admin`, `/staff`, `/`, `/careers`, `/terms`, `/privacy`, `/refund`); keep Cloudinary photo URLs valid; move local uploads behind authenticated `/api/v1/media/*` proxy for authorized Admin/Staff (`S-08`). | Zero broken public QR/WhatsApp links; zero broken authorized proof URLs; zero anonymous `/uploads/*` leaks. |

---

## 3. Expand-and-Contract Rollout & Non-Toggleable Security Controls

1. **Four-Step Expand-and-Contract Rule for Every Breaking Schema Change:**
   - **Step 1 (Expand):** Add new tables/columns nullable or alongside existing tables (`orders`, `invoices`, `work_assignments`, `package_versions`). Never drop or rename old columns prematurely.
   - **Step 2 (Dual-Write / Adapter Bridge):** Canonical domain services write to new structures inside the same ACID transaction while compatibility views/bridges keep legacy reads intact during staged UI rollout *(zero independent dual sources of truth)*.
   - **Step 3 (Backfill & Verify Reconciliation):** Run batched idempotent backfill scripts on cloned staging Neon branch first, then execute reconciliation queries verifying zero row/amount variance.
   - **Step 4 (Contract):** Switch all readers (`v1` & bridged `/api` routes) to canonical tables, monitor for a full operational cycle, rename legacy tables to `legacy_*` for cold retention, and drop only after explicit Phase closure sign-off.
2. **Fail-Closed Security Policy (No Toggleable Production Bypass Flags):**
   - **Mandatory Always-On Guards in Production (`NODE_ENV === 'production'`):** `ALLOWED_ORIGINS` validation (`S-04`), global cookie CSRF verification (`S-03`), RBAC & ownership guards (`S-01`, `S-02`, `S-07`, `S-10`–`S-14`), and ledger-write locks (`FIN-D1-01`) **MUST NOT be placed behind optional disable flags**. Missing `ALLOWED_ORIGINS` fails closed cleanly (aborts startup or denies cross-origin access).
3. **Permitted Operational Rollout Flags (Functionality Only, Never Security):**
   - `DISABLE_JSON_FALLBACK` (Phase 2 fail-closed Postgres assertion once KYC/data verified)
   - `ENABLE_SLOT_CAPACITY_LOCK` (Phase 4 calendar enforcement)
   - `ENABLE_DCC_ANNIVERSARY_AND_CARRYFORWARD` (Phase 5 DCC cycle cutover)
   - `ENABLE_AUTO_INVOICING_GST` (Phase 6 billing activation)
   - `ADMIN_REACT_MODULES_<DOMAIN>` & `STAFF_REACT_PWA_ENABLED` (Phases 8–9 route-by-route Strangler-Fig UI switch)

---

## 4. Rollback & Legacy Retirement Criteria

### Rollback Procedures *(Security-Safe Forward-Fix Policy)*
- **Forward-Fix Default for Security & Integrity Defects:** Normal application `git revert` / release rollbacks MUST NOT restore closed security vulnerabilities (IDOR, PII exposure, CSRF bypasses, wildcard CORS, deactivated/fallback authentication bypasses, unauthenticated or unvalidated file uploads) or non-ledger `'paid'`/`SAVEPOINT` integrity bypasses. Any defect inside `Phase 1A`, `Phase 1B`, or security-sensitive `Phase 1D` changes must be resolved via targeted **forward fixes**.
- **Safe Configuration & Additive Compatibility Rollbacks:** Non-security-weakening configuration updates (e.g., expanding `ALLOWED_ORIGINS` with a verified HTTPS domain) and compatibility-preserving adjustments between additive `HttpOnly` cookies and transitional Bearer support are safe without removing security guards.
- **Emergency Rollback Gate (Exception Only):** Full application tag rollback touching security controls (`Phase 1A/1B` or Phase 1D `"Mark Leave"` lockout fixes) requires: (1) a documented compensating security control active prior to revert (e.g., edge WAF block or endpoint disablement), AND (2) explicit written owner approval.
- **Non-Security Feature Rollback (Expanded Schema):** For non-security additive features in `Phase 1C`/`Phase 2+` (prior to Step 4 Contraction), deploy rollback works cleanly against Expand-first additive columns. Maintain pre-migration Neon PITR branch snapshots immediately before every migration; never run destructive rollbacks on live ledger tables (`payments`, `invoices`, `audit_logs`)—use forward compensating migrations (`050+`).
- **Data Divergence Guard:** Once `DISABLE_JSON_FALLBACK` is enabled and Phase 1B stops direct `payment_status` overwrites, never revert to code paths (`app.js`, old cancel bypasses) that fabricate unbacked financial statuses.

### Legacy Retirement Gate (Must ALL Pass Before Deleting Any Legacy File/Table)
A legacy component (`public/js/app.js`, `public/css/style.css`, `Index.html`, `v2-hybrid-packages.js`, `adminService.js`, or `legacy_subscriptions*`) may be retired **only when**:
1. Zero routes, cron jobs, `<script>`/`<link>` tags, service workers, or tests reference it.
2. Every business workflow owned by it is live in the canonical replacement and has passed automated E2E + negative security + financial/operational reconciliation checks.
3. Production query logs / metrics confirm `0` invocations across at least one full operational verification window (for backend/DB artifacts).
4. Explicit owner approval is recorded in the Phase Closure Report.

---

## Document Version & Change History

| Version | Task / Milestone | Summary of Preserved Changes | Baseline |
|---|---|---|---|
| **1.0** | Task 07 | Initial migration & business continuity plan covering Varanasi data mapping, Expand-and-Contract, and legacy retirement criteria. | `SOT v1.2` / `30672866` |
| **1.1** | Task 07A | Gated all Phase 1C/2+ DDL behind `AUTH-PROD-READ` Schema-Difference & Risk Report; removed `STRICT_CSRF_AND_CORS` toggle in favor of fail-closed prod controls. | `SOT v1.2` / `30672866` |
| **1.1.1** | Task 07B | Synced 3-stage Staff cookie rollout (`Ph1A -> Ph1D -> Ph9`) and established forward-fix security rollback policy replacing blind tag reverts. | `SOT v1.2` / `30672866` |
| **1.2** | Task 07C | Added standard Document Version & Change History and confirmed alignment with Phase 1A–1D independent dependency and authorization rules. | `SOT v1.2` / `30672866` |
