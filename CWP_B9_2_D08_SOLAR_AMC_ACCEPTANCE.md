# CWP Phase B9 — WS-B9.2: `D-08` Solar AMC Full Advance Payment Acceptance

**Date (`Asia/Kolkata`):** 2026-12-22  
**Approved Rule:** Option A — Full Advance Payment (`billingTrigger = 'advance'`).

---

## End-to-End Trace & Verification
- **Frontend:** `admin-react/src/modules/SolarContractsVisitsTab.jsx:47-50` calls `POST /api/v1/contracts/:id/solar-activate` with `{ issueAdvanceInvoice: true }`.
- **API & Service:** `routes/v1/contractsRouter.js` -> `services/solarContractLifecycleService.js:104, 439-525` defaults `billingModel = 'advance'` and invokes `financeGstPgRepo.issueInvoice({ docType: 'tax_invoice', billingTrigger: 'advance', ... })` + `financial_ledger_entries` inside the same transaction.
- **Contract Billing Helper:** `services/billingIntegrationService.js:49` defaults `billingTrigger = 'advance'`.
- **Regression Evidence:** `tests/test_b6_acceptance_audit.js` (`3/3` PASS) verifies atomic rollback on failed activation and advance invoice + ledger issuance on activation; `tests/test_b9_2_approved_and_fail_closed.js` verifies UI contract.
- **Mismatches Found:** None.
