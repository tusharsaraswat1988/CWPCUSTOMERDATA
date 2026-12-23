# CWP Phase 11.6 Owner Decision Briefs

**Document ID:** `CWP_PHASE_11_6_OWNER_DECISION_BRIEFS`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Approval Status Across All Briefs Below:** **PENDING OWNER APPROVAL** (No decision below has been assumed or implemented).

---

### Brief 1: `D-12` — GST Rates, HSN/SAC Codes & Business Unit GSTINs
- **Existing Position:** Invoicing engine refuses to issue GST invoices until tax rates, HSN/SAC codes, and seller GSTINs are configured.
- **Why Needed:** Live GST invoicing cannot operate without legally accurate tax configuration.
- **Exact Owner Question:** What are the verified GST %, HSN/SAC codes per service, inclusive/exclusive pricing mode, and seller GSTIN/state code for each Business Unit?
- **Options:** (A) Supply CA-verified GST matrix per BU; (B) Defer live GST invoice generation and keep manual receipts only.
- **Deferral Consequence:** GST invoicing stays disabled (`Not Integrated`).

### Brief 2: `D-13` — Cancellation Fees & Refund Approval Thresholds
- **Existing Position:** Refund engine blocks all refund approvals (`maxThreshold: 0`) until configured.
- **Exact Owner Question:** What cancellation fee / pro-rata rules apply by service, and what rupee refund threshold can managers approve vs owner-only?
- **Deferral Consequence:** Automated refund approvals remain disabled.

### Brief 3: `D-09` & `D-10` — Training-Day Pay & Fuel Allowance Rules
- **Existing Position:** Training days are unpaid unless explicitly enabled; fuel-by-km and fixed fuel allowance formulas do not exist yet.
- **Exact Owner Question:** (1) Should training days be paid, stipend, or unpaid (`D-09`)? (2) How should fuel allowance be calculated—per-km (GPS/odometer) or fixed monthly (`D-10`)?
- **Deferral Consequence:** Payroll run launch remains blocked.

### Brief 4: `D-15` — Staff App Live GPS Ping Telemetry & Offline Rules
- **Existing Position:** New Staff PWA supports offline jobs/attendance; live continuous GPS ping stream exists only in the old Staff portal.
- **Exact Owner Question:** Must live GPS ping telemetry be ported to the new Staff PWA before retiring the old Staff portal, or can it be deprecated?
- **Deferral Consequence:** Old Staff portal (`/staff`) cannot be retired.

### Brief 5: `UX-SEC-01` & `OPS-P1C-PIN` — Legacy Staff Token & `display_pin` Retirement
- **Existing Position:** Old Staff portal still uses browser-stored tokens; database still has `display_pin` column.
- **Exact Owner Question:** After staging cookie tests pass on 4 staff logins, do you approve retiring legacy Staff Bearer tokens and dropping `display_pin`?
- **Deferral Consequence:** Legacy Staff auth fallback remains active.

### Brief 6: `OBS-Q1-LEG` — 19 Legacy `subscriptions` Records
- **Existing Position:** 19 active legacy subscription rows exist, all already represented in `bookings`.
- **Exact Owner Question:** Should we (1) Archive as `'stopped'`, (2) Keep read-only, or (3) Drop after code cleanup?
- **Deferral Consequence:** Legacy table cleanup remains blocked.

### Brief 7: `UX-P1D-COPY` — Public Website Booking & GST Copy
- **Existing Position:** Public homepage booking form mentions unbacked GST invoice/solar expectations.
- **Exact Owner Question:** Do you approve updating the public homepage copy to state that bookings confirm slots/GST quotes via Admin callback?
- **Deferral Consequence:** Public homepage copy mismatch remains.

### Brief 8: `-₹300` Financial Discrepancies (`0f1fa1c3`, `1b38c473`)
- **Existing Position:** Two historical bookings have `-₹300` balance drift (`1900 -> 0` and `0 -> 1600`).
- **Exact Owner Question:** Do you authorize applying both balance adjustments during the future database maintenance window?
- **Deferral Consequence:** Balance integrity constraint (`chk_bookings_balance_eq`) cannot be enabled.

### Brief 9: `D-01`–`D-08`, `D-11`, `D-19`, `D-20` — Solar, DCC & Coupon Policy Defaults
- **Existing Position:** Engines support configurable options; defaults and initial Varanasi/Noida solar rates are not seeded.
- **Exact Owner Question:** Confirm `single_slab` vs `progressive` (`D-01`), min-billing unit (`D-02`), DCC month-end clamping (`D-03`), carry-forward expiry (`D-04`), closure reschedule rule (`D-05`), customer-unavailable forfeiture (`D-06`), half-yearly Solar expiry (`D-07`), instalment deferral (`D-08`), coupon stacking (`D-11`), and initial solar slab/floor rates (`D-19`, `D-20`).
- **Deferral Consequence:** Canonical `052`/`054` policy seeding remains blocked.
