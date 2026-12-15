# CWP Phase 5 — Implementation Plan

**Phase:** 5 — DCC & Solar Contract Management Engine  
**Baseline:** Phase 4 (`PHASE 4 IMPLEMENTATION COMPLETE — READY FOR INTEGRATION`)  
**Scope:** Local implementation, unexecuted migration draft (`054`), tests, Admin V2 & customer-surface integration, and documentation.  
**Guardrails:** No production/staging DB access, no DDL/DML execution (`049`–`054`), no legacy `subscriptions` archival, no git commit/push/merge/deploy.

---

## 1. Objectives & Deliverables Mapping

| Objective | Scope | Target Artifacts |
|---|---|---|
| **A — Canonical Contract Lifecycle** | 11-state lifecycle (`draft`, `quoted`, `pending_confirmation`, `active`, `suspended`, `on_hold`, `expired`, `renewal_pending`, `renewed`, `cancelled`, `terminated`), contract numbering, BU/city/zone & customer/asset linkage, immutable commercial snapshot, audit & outbox | `services/contractService.js`, `migrations/054_phase5_contract_management.sql`, `CWP_PHASE_5_CONTRACT_ARCHITECTURE.md` |
| **B — Daily Car Cleaning Contracts** | Reuses `dccRecurrenceService` + `operationalCalendarService`; dynamic cycle occurrence calculation (never hardcodes 26), configurable weekly off, cycle anniversary, customer-unavailable vs company-missed, carry-forward, closures, staff substitution history, pause/resume | `services/dccContractService.js`, `CWP_PHASE_5_DCC_SPECIFICATION.md` |
| **C — Solar AMC Contracts** | Reuses `pricingService` + `catalogueService`; one-time, periodic, annual, custom frequency; `single_slab` & `progressive` slab pricing; minimum billing floor; panel-count pricing; multi-installation isolation; inspection & service history | `services/solarAmcService.js`, `CWP_PHASE_5_SOLAR_AMC_SPECIFICATION.md` |
| **D — Contract Renewal & Amendments** | Renewal reminders & offers, renewal quote from current published catalogue version, immutable prior snapshot, new version/contract on renewal, upgrades/downgrades, add-on attachment, suspend/reactivate, expiry handling | `services/contractService.js`, `CWP_PHASE_5_RENEWAL_AND_AMENDMENT_SPECIFICATION.md` |
| **E — Contract & Entitlement Reconciliation** | Reuses `entitlementService` + `unifiedBookingService`; issue on activation, consume on execution, block reservation when suspended, release/reverse on cancellation, isolated renewal validity, reconciliation anomaly detector (no negative balances or duplicate issuance) | `services/contractService.js` |
| **F — Admin V2 & Customer Integration** | Admin V2 Contracts tab (`v2-contracts.js`, `v2-contracts.css`, `index.html` cache-busted) + customer-scoped `/api/v1/contracts/my` & Customer Quick View integration (no React portal migration) | `public/admin-v2/index.html`, `public/admin-v2/js/v2-contracts.js`, `public/admin-v2/css/v2-contracts.css`, `public/admin-v2/js/v2-customers.js` |
| **G — APIs, Security & Observability** | `/api/v1/contracts/*` router with D-17 RBAC, explicit BU/city/zone & customer/asset ownership checks, server-authoritative pricing, idempotency, transactional entitlement issuance, outbox events, audit logs | `routes/v1/contractsRouter.js`, `routes/v1/router.js`, `services/orgScopeService.js` |

---

## 2. Execution Sequence

1. Author Phase 5 architecture, DCC, Solar AMC, renewal/amendment, and schema proposal documents.
2. Draft `migrations/054_phase5_contract_management.sql` (schema-only, additive, preserves legacy `subscriptions`).
3. Implement `services/contractService.js`, `services/dccContractService.js`, and `services/solarAmcService.js`.
4. Implement `routes/v1/contractsRouter.js`, register in `routes/v1/router.js`, and update `D17_ROLE_PERMISSIONS` in `services/orgScopeService.js`.
5. Integrate Admin V2 Contracts module (`public/admin-v2/`) and customer-facing contract summary surfaces.
6. Implement and run `tests/test_phase5_contracts.js` plus Phase 1–4 regression suites.
7. Publish `CWP_PHASE_5_TEST_REPORT.md`, `CWP_PHASE_5_IMPLEMENTATION_REPORT.md`, and `CWP_PHASE_5_IMPLEMENTATION_TIMELINE.md` with verified IST (+05:30) timestamps.
