# CWP Phase 11.7 Source-of-Truth Reconciliation

**Document ID:** `CWP_PHASE_11_7_SOURCE_OF_TRUTH_RECONCILIATION`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## 1. D-08 (`billingIntegrationService.js` Default)
- **Original Issue:** `CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md:22` stated `billingIntegrationService.js:49` defaulted `billContract` to `'periodic_contract'`.
- **Verified Code (`services/billingIntegrationService.js:49`):** `billingTrigger = 'advance'`.
- **Regression Evidence:** `node tests/test_phase6_finance.js` (`9 passed, 0 failed`, specifically `Contract billing defaults to advance and preserves explicit periodic_contract mode`).
- **Reconciled Status:** Technical issue **`TECHNICAL ISSUE RESOLVED`** (Stage 10.1); instalment deferral policy remains **`PENDING OWNER DECISION`**.

## 2. D-17 (`routeRegistry.js` Permission Mismatch)
- **Original Issue:** `CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md:31` noted `routeRegistry.js permission key mismatch must be fixed`.
- **Verified Code (`admin-react/src/shell/routeRegistry.js` & `services/orgScopeService.js`):** All 12 route permissions map to canonical `D17_ROLE_PERMISSIONS` keys.
- **Regression Evidence:** `node tests/test_phase10_stage10_1_command_centre.js` (`6 passed, 0 failed`, tests #1 and #2).
- **Reconciled Status:** Technical issue **`TECHNICAL ISSUE RESOLVED`** (Stage 10.1); policy **`APPROVED`** (`2026-12-16`); DB `admin_role_assignments` seeding (`050`) **`BLOCKED BY DATABASE`**.
