# CWP Track B2A — Owner Authorization Checklist

**Document ID:** `CWP_TRACK_B2A_OWNER_AUTHORIZATION_CHECKLIST`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## 1. Staging Execution Authorization Gates

- [ ] **Gate 1 — Isolated Neon Staging Branch Created:** Confirm a dedicated staging branch (cloned from production) is provisioned and `DATABASE_URL` is NOT pointing to `production` (`br-icy-resonance-aoscu22e`).
- [ ] **Gate 2 — Historical Checksum Drift Acknowledged:** Authorize `allowHistoricalDrift` strictly for historical `001` and `033` drift in `meta.schema_migrations`.
- [ ] **Gate 3 — Migrations `049`–`056` Staging DDL Authorized:** Approve sequential execution of `049` through `056` on the staging branch only.
- [ ] **Gate 4 — Dormant `052` Column Parity Check Approved:** Authorize pre-flight `information_schema.columns` check on `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`.

---

## 2. Pending Business Policy Decisions (Tracked Separately — Do Not Block `049`–`056` Staging DDL)

| Decision ID | Policy Area | Current Safe Behavior | Required Owner Input |
|---|---|---|---|
| **D-09** | Joining-date proration & incentives | Marked `Not Integrated`; zero formulas assumed | Approve proration & incentive calculation formula |
| **D-10** | Fuel allowance (km vs fixed) | Marked `Not Integrated`; zero formulas assumed | Approve km-rate / fixed allowance rules |
| **D-12** | GST rates & tax rules | `gst_tax_policies` defaults `tax_enabled = FALSE`, `rate_pct = NULL` | Approve BU-level GST enablement & SAC/HSN rates |
| **D-17** | Refund approval threshold | Fails closed for non-superadmin until threshold configured | Approve numeric refund threshold for `finance_admin` |
| **Data** | 49 null-BU bookings & `-₹300` diff | Preserved untouched (`053`–`055` allow `NULL`) | Confirm `VNS-HQ` backfill & 2-row ledger reconciliation |

---

## 3. Sign-Off

- **Technical Readiness Verdict:** **`READY FOR OWNER AUTHORIZATION`**
- **Owner Authorization:** `[ ] Approved for Staging (049–056)` | **Date:** `__________` | **Approved By:** `__________`
