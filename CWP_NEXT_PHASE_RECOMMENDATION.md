# CWP — Next Phase Recommendation

**Audit Date:** 2026-12-22 (IST)  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Recommended Phase:** **Phase B8 — Pre-Production Stabilization, Admin/Staff Completeness & Cutover Readiness**  
*(Strictly core stabilization & completeness; Phases 12–15 / Workstreams A, B, C remain Future Planned Work)*

---

## 1. Phase Structure: Mandatory Stabilization vs. Optional Enhancements

### Tier 1 — Mandatory Stabilization (Must Complete Before Production Cutover)

1. **WS-B8.1 — Repository Hygiene, D-17 Seed Role Alignment & Full Regression Lock**
2. **WS-B8.2 — Multi-City Isolation, Offline Sync E2E & Load/Concurrency Verification**
3. **WS-B8.3 — Owner Policy Confirmation (`D-01`..`D-20`) & Production Cutover/Backup Rehearsal**

### Tier 2 — Optional / High-Value Core Enhancements (Can Run in Parallel or Before Launch)

4. **WS-B8.4 — Admin UI Completeness (Workforce Sub-Panels, Contract Reconciliation & Unified Reports Hub)**
5. **WS-B8.5 — B7-C Step 5 Legacy DB Table Cleanup (Requires Separate Explicit Owner DDL Authorization)**

---

## 2. Detailed Workstream Specifications

### Workstream B8.1 (Mandatory): Repository Hygiene, D-17 Seed Role Alignment & Regression Lock
- **Business Objective:** Commit verified Task 3B.1 auth fixes, align seeded test accounts with D-17 canonical roles so all 7 RBAC roles can be UAT-tested, and eliminate misleading `legacy-create` naming.
- **User Workflows Affected:** Admin login (`test_admin`, `test_ops_mgr`, `test_finance`), Staff PIN reset/unlock, Booking creation.
- **Admin UI Requirements:** Update `BookingsPage.jsx` to call canonical `POST /api/v1/bookings` alias (while preserving backward compatibility if needed).
- **Staff UI Requirements:** None.
- **Backend APIs & Services:** `routes/v1/workforceRouter.js` (commit Task 3B.1 fix), `routes/v1/bookingsRouter.js` (add canonical `POST /` alias for `/legacy-create`), `scripts/seed_dev_db.js` (update `test_admin` → `business_unit_admin`, `test_ops_mgr` → `city_manager`, `test_finance` → `finance_admin`).
- **Database Dependencies:** DB-DEV only (`ep-weathered-frost-bi6gwflo`); no schema change.
- **Security Requirements:** Verify all 4 seeded Admin accounts receive exact D-17 permission sets (no privilege escalation, `finance_admin` blocked from `staff.pin.reset`).
- **Acceptance Criteria:** Clean `git status`; all 7 D-17 roles tested end-to-end; 13/13+ sequential regression suites pass.
- **Testing Strategy:** Re-run `test_b7_b_task3b1_auth_remediation.js` + full 13-suite sequential regression.
- **Dependencies & Blockers:** Owner approval to commit working-tree changes.
- **Schema Change Required?** **No.**

---

### Workstream B8.2 (Mandatory): Multi-City Isolation, Offline Sync E2E & Scale Verification
- **Business Objective:** Prove Varanasi + Noida multi-city isolation, flaky-network Staff offline sync reliability, and 500+ vehicle DCC generation performance prior to pilot launch.
- **User Workflows Affected:** Multi-city Admin scoping, Staff offline DCC/Special Job/Attendance sync, morning `catchUpDCCGeneration()`.
- **Admin UI Requirements:** Verify BU/City/Zone scope selectors across Dashboard, Bookings, Contracts, Staff, and Finance.
- **Staff UI Requirements:** Verify `syncEngine.jsx` retry/dismiss/conflict UX under offline-to-online transitions with photo payloads.
- **Backend APIs & Services:** `orgScopeService.js`, `offlineSyncService.js`, `dccRecurrenceService.js`, `slotCapacityService.js`.
- **Database Dependencies:** DB-DEV synthetic scale fixture (disposable).
- **Security Requirements:** Cross-city IDOR test (Noida manager cannot read/mutate Varanasi customers, bookings, staff, or invoices).
- **Acceptance Criteria:** 0 cross-city data leaks; 100% offline queue recovery in Playwright offline-emulation test; `catchUpDCCGeneration()` completes within acceptable latency for 500+ vehicles.
- **Testing Strategy:** New Playwright E2E specs (`test_b8_multicity_idor.js`, `test_b8_staff_offline_e2e.js`) + synthetic DB-DEV benchmark script.
- **Dependencies & Blockers:** WS-B8.1.
- **Schema Change Required?** **No** (unless benchmark reveals a missing index, which would require separate migration approval).

---

### Workstream B8.3 (Mandatory): Owner Policy Sign-Off (`D-01`..`D-20`) & Production Clone Rehearsal
- **Business Objective:** Lock all open business policy decisions (`D-01`..`D-20`) and rehearse Production database backup, schema migration, and rollback on a disposable clone of Production before live cutover.
- **User Workflows Affected:** All commercial, DCC, Solar, Workforce, and Finance workflows in Production.
- **Admin UI Requirements:** Configure approved GST/HSN/SAC, Solar slabs/minimums, operating hours, and closures in Admin Settings/Catalogue.
- **Staff UI Requirements:** Confirm geofence & photo evidence policies (`D-15`).
- **Backend APIs & Services:** `pricingService.js`, `gstInvoiceService.js`, `dccRenewalService.js`, `solarContractLifecycleService.js`.
- **Database Dependencies:** Disposable Neon clone of Production (NOT live Production; requires explicit owner authorization).
- **Security Requirements:** Credential rotation check (`CWP_CREDENTIAL_ROTATION_AND_SECURITY_PLAN.md`), `CWP_V1_PG_GUARD=strict` in production env.
- **Acceptance Criteria:** Signed decision register for `D-01`..`D-20`; successful clone migration + data reconciliation + rollback drill.
- **Testing Strategy:** Clone migration verification, financial reconciliation script, smoke E2E.
- **Dependencies & Blockers:** Explicit owner policy answers (`D-01`..`D-20`) and explicit owner authorization to clone/rehearse Production.
- **Schema Change Required?** **No** (canonical migrations `000`–`075` applied to clone).

---

### Workstream B8.4 (Optional Enhancement): Admin UI Completeness & Unified Reports Hub
- **Business Objective:** Surface remaining backend-implemented capabilities in React Admin so operators have zero blind spots.
- **User Workflows Affected:** Workforce KYC/transfers/shifts/substitutions, Contract credit reconciliation, Admin financial/operational reporting & CSV export.
- **Admin UI Requirements:**
  - `StaffPage.jsx`: Add KYC, Transfer, Shift, Substitution, Unassigned Alerts, and Workload sub-panels.
  - `ContractsPage.jsx`: Wire `GET /api/v1/contracts/:id/reconciliation` and manual entitlement issuance into Contract drawer.
  - New `ReportsPage.jsx` (`/reports`): Unified AR aging, GST summary, DCC expected vs completed reconciliation, and CSV export.
- **Staff UI Requirements:** Optional self-service PIN change (`ProfilePage.jsx`) and odometer photo attachment for fuel claims.
- **Backend APIs & Services:** Existing `/api/v1/workforce/*`, `/api/v1/contracts/:id/reconciliation`, `/api/v1/finance/receivables`, `/api/v1/finance/reconcile`.
- **Database Dependencies:** Existing schema `075`.
- **Security Requirements:** Enforce D-17 `workforce.staff.kyc.read`, `workforce.staff.transfer`, `finance.ar.view` permissions on new UI routes/tabs.
- **Acceptance Criteria:** All new panels render with 0 console/HTTP errors on desktop & mobile viewports; RBAC tests pass.
- **Testing Strategy:** Contract tests + Playwright browser E2E for new Admin panels.
- **Dependencies & Blockers:** None (can proceed independently on DB-DEV).
- **Schema Change Required?** **No.**

---

### Workstream B8.5 (Optional / Separate Gate): B7-C Step 5 Legacy Database Table Drops
- **Business Objective:** Remove the 14 verified 0-row `SAFE_TO_DROP` legacy tables from DB-DEV and canonical migrations.
- **User Workflows Affected:** None (zero runtime reads/writes).
- **Admin / Staff UI Requirements:** None.
- **Backend APIs & Services:** Verify `catalogRepo` (`solar_pricing_tiers`) before any future tier-table drop.
- **Database Dependencies:** Forward migration `076_b7c_drop_unused_legacy_tables.sql` dropping only the 14 `SAFE_TO_DROP` tables (`leads`, `holiday_blackouts`, `legacy_service_mapping`, `service_logs`, `service_executions`, `staff_route_sequences`, `solar_verifications`, `package_benefits`, `package_addons`, `package_pricing_rules`, `addon_service_applicability`, `package_redemption_logs`, `entity_marketing_tags`, `marketing_tags`).
- **Security Requirements:** Zero impact on active tables or `neon_auth`.
- **Acceptance Criteria:** Blank DB-DEV reset + 46 migrations + seed + full 13-suite regression pass.
- **Testing Strategy:** Blank DB-DEV migration rehearsal.
- **Dependencies & Blockers:** **Requires separate explicit owner DDL authorization.** Do NOT execute automatically.
- **Schema Change Required?** **Yes** (`076_b7c_drop_unused_legacy_tables.sql`).
