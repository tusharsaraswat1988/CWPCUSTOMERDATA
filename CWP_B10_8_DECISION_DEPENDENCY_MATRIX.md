# CWP WS-B10.8 — Decision Dependency Matrix

**Date (`Asia/Kolkata`):** 2026-12-23

---

## 1. Decision-to-Workflow & Inter-Decision Dependency Map

| Decision | Depends On | Blocks / Impacts | If Left Pending |
|---|---|---|---|
| **D-19 / D-20** (Solar slabs & floors) | `D-01` (slab mode), `D-02` (min unit) | Catalogue Solar Quote Simulator, new quote-based Solar AMC creation | Quote endpoint fails closed (`400 SOLAR_TIERS_MISSING`); existing seeded Solar AMC contracts/visits continue unaffected. |
| **D-12** (GST matrix & GSTINs) | None | Taxable `tax_invoice` issuance, DCC/Solar GST billing | `gstInvoiceService.js` fails closed (`409 TAX_POLICY_INCOMPLETE`); only non-GST receipts possible. |
| **D-13** (Refund formula & role caps) | Optional `D-12` (GST credit notes) | Non-superadmin refund approvals & automated cancellation-settlement math | `receivablesService.js` keeps `maxThreshold = 0`; non-superadmin refunds blocked. |
| **D-10** (Fuel ₹/km & evidence) | None | Staff Fuel Claim submission, Admin approval payout, Payroll fuel line items | `payrollRouter.js` fails closed (`409 FUEL_POLICY_NOT_CONFIGURED`); `[TEST]` row remains non-payable fixture. |
| **D-03..D-07** (DCC & Solar rules) | None | Edge-case recurrence clamping, carry-forward expiry, holiday closures, solar expiry | Safe defaults remain active (no data loss; may differ from owner preference if unconfirmed). |
| **D-15** (Offline photo/GPS) | None | Staff PWA field completion rules | Best-effort GPS + mandatory photo remains active. |
| **D-16** (React stack ADR) | None | Architecture governance sign-off only | No runtime impact; React 19 + Vite 6 + Tailwind v4 already live. |
| **OPS-P1C-PIN** (`display_pin` drop) | Verify `4` DB-DEV rows & Prod `scrypt:` parity | Physical removal of legacy cleartext column from `public.staff_auth` | Column stays `NULL` for all new/reset PINs; `4` historical rows remain in DB-DEV until DDL approved. |
| **B5.B2 Block 9** (`TEST_DATABASE_URL`) | Disposable test DB authorization | Automated live-PG `billContractPg` single-TX rollback test | Test remains blocked (`exit 2`); TX atomicity verified by code inspection only. |
