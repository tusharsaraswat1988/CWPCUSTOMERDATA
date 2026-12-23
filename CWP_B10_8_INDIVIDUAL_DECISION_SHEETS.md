# CWP WS-B10.8 — Individual Owner Decision Sheets

**Date (`Asia/Kolkata`):** 2026-12-23  
**Rule:** Each decision is presented independently with exact evidence, options, implications, and required owner input. No historical default is treated as approved.

---

### Decision Sheet: `D-12` — GST Rate %, HSN/SAC & Seller GSTIN Applicability
- **Question Requiring Approval:** Which services and Business Units are GST-taxable, at what GST %, under which HSN/SAC code, and with what seller GSTIN?
- **Why Necessary:** Statutory tax compliance for `tax_invoice` issuance and DCC/Solar advance billing.
- **Affected Workflows:** Admin Finance (`/admin/finance`), DCC renewal invoicing, Solar AMC advance invoicing.
- **Current Implementation & Fail-Closed Guard:** `gstInvoiceService.js` & `dccRenewalService.js` fail closed with `409 TAX_POLICY_INCOMPLETE`.
- **Dependencies:** Independent; blocks taxable invoicing (`D-08` Solar advance billing can issue non-GST receipts only until `D-12` is configured).
- **Options:** (A) Supply CA-verified GST matrix & BU GSTINs pre-cutover; (B) Defer GST `tax_invoice` post-launch (non-GST receipts only).
- **Recommended Option:** **Option A** (if GST-registered invoicing is required at launch).
- **Exact Owner Input Required:** Written CA-verified GST % + HSN/SAC per service category + GSTIN per Business Unit (or explicit confirmation to defer taxable invoicing).

### Decision Sheet: `D-13` — Cancellation Fees, Pro-Rata Refund Formula & Role Caps
- **Question Requiring Approval:** What cancellation fee / pro-rata refund formula applies, and what ₹ refund approval caps apply to each Admin role?
- **Why Necessary:** Prevents unauthorized cash/UPI refunds and defines customer settlement math.
- **Affected Workflows:** Admin Finance Refunds (`/admin/finance`), Booking/Contract cancellation & settlement (`/admin/bookings`, `/admin/contracts`).
- **Current Implementation & Fail-Closed Guard:** `receivablesService.js` sets `refundThresholdConfigured = false` and `maxThreshold = 0` for non-superadmin roles.
- **Dependencies:** Interacts with `D-12` if credit-note GST reversal is required.
- **Options:** (A) Superadmin-only refunds at launch; (B) Define pro-rata formula + per-role ₹ caps (`bu_admin`, `finance_admin`, `city_manager`).
- **Recommended Option:** **Option A** for initial launch control.
- **Exact Owner Input Required:** Confirm Superadmin-only refunds at launch OR specify pro-rata formula + ₹ limits by role.

### Decision Sheet: `D-10` — Fuel Reimbursement Evidence & ₹/km Rate
- **Question Requiring Approval:** What ₹/km rate(s) per Business Unit / role and what distance evidence (odometer/route log) are approved?
- **Why Necessary:** Prevents unverified client-supplied reimbursement claims; DB-DEV currently contains 1 seeded `[TEST]` row (`₹5.00/km`) which is **not** an approved policy.
- **Affected Workflows:** Staff `/staff/profile` Fuel Claims submission, Admin `/admin/staff` Fuel Claims approval, Payroll runs.
- **Current Implementation & Fail-Closed Guard:** `routes/v1/payrollRouter.js` returns `409 FUEL_POLICY_NOT_CONFIGURED`; Admin & Staff UI explicitly mark the policy as pending setup and `[TEST]` rows as non-payable.
- **Dependencies:** Independent.
- **Options:** (A) Approve ₹/km rate per BU + evidence rule; (B) Defer automated fuel claims post-launch (handle manually).
- **Recommended Option:** **Option B** at launch (or **A** once rates are signed off).
- **Exact Owner Input Required:** Approved ₹/km rate(s) per BU/role + required evidence, OR confirmation to defer.

### Decision Sheet: `D-01`, `D-02`, `D-19`, `D-20` — Solar Pricing Model, Floors & City Rate Card
- **Question Requiring Approval:**
  - `D-01`: `single_slab` (whole panel count at matching slab rate) vs `progressive` (tiered bracket accumulation)?
  - `D-02`: Minimum billing unit (`per_visit`, `per_contract`, `per_site`, or `per_tier`)?
  - `D-19` & `D-20`: Exact panel slab brackets, ₹/panel rates, and minimum ₹ floors per city (Varanasi, Noida)?
- **Why Necessary:** Catalogue Solar quoting cannot compute a price without an owner-approved rate card.
- **Affected Workflows:** Admin `/admin/pricing` (Quote Simulator & Solar Price Book), Solar quote-to-contract flow (`/admin/contracts`).
- **Current Implementation & Fail-Closed Guard:** `public.solar_pricing_tiers` has `0` rows; quote endpoint returns `400 SOLAR_TIERS_MISSING`.
- **Dependencies:** `D-01` & `D-02` define the pricing math; `D-19` & `D-20` supply the city rupee data. `D-08` (Full Advance) is already approved.
- **Options:** `D-01` Option A (`single_slab`) / B (`progressive`); `D-02` Option A (`per_visit`) / B (`per_contract`); `D-19`/`D-20` supply city rate table.
- **Recommended Option:** `D-01` Option A (`single_slab`), `D-02` Option A (`per_visit`), plus Varanasi/Noida rate table. *(Evidence insufficient to infer rupee values — owner must supply.)*
- **Exact Owner Input Required:** Signed-off calculation mode + minimum unit + city-wise panel brackets, ₹ rates, and ₹ floors.

### Decision Sheet: `D-03` through `D-07` — Recurring DCC & Solar Operational Rules
- **Questions Requiring Approval:**
  - `D-03`: Confirm month-end clamping (`28/29/30`) for DCC contracts starting on 29th–31st.
  - `D-04`: Confirm `company_missed` carry-forward never auto-expires and requires manager settlement.
  - `D-05`: Confirm holiday closures default to `reschedule` (with per-closure override).
  - `D-06`: Confirm `customer_unavailable` / `customer_skipped` is forfeited unless manager overrides.
  - `D-07`: Confirm strict `end_date` expiry on half-yearly Solar AMC plans (with manual extension).
- **Current Implementation:** Safe defaults are active in `dccRecurrenceService.js`, `operationalCalendarService.js`, and `solarAmcService.js`.
- **Exact Owner Input Required:** Confirm each safe default or specify desired alternative.

### Decision Sheet: `D-15` & `D-16` — Staff Offline Proof/GPS & Stack ADR
- **Questions Requiring Approval:**
  - `D-15`: Confirm mandatory photo proof + best-effort GPS (never blocking basement/low-signal jobs on GPS timeout).
  - `D-16`: Ratify React 19 + Vite 6 + Tailwind v4 + Wouter + TanStack Query v5 architecture.
- **Recommended Option:** Confirm both (already live and verified in B10.3/B10.4).

### Decision Sheet: Technical & Governance Items (`OPS-P1C-PIN`, `Cat-D Docs`, `OBS-Q1-LEG`, `B7-C DDL`, `B5.B2 Block 9`)
- **Questions Requiring Approval:**
  - `OPS-P1C-PIN`: Authorize `ALTER TABLE public.staff_auth DROP COLUMN display_pin` (see `CWP_B10_8_DISPLAY_PIN_COLUMN_RETIREMENT_PROPOSAL.md`).
  - `Cat-D Docs`: Approve archiving `docs/templates/CWP_CUSTOMER_IMPORT_GUIDE.md` & `docs/design-system/*`.
  - `OBS-Q1-LEG` & `B7-C DDL`: Approve cutover disposition of `19` legacy Prod `subscriptions` rows and `12` 0-row tables (`CWP_B8_5_CLEANUP_EXECUTION_PLAN.sql`).
  - `B5.B2 Block 9`: Authorize dedicated disposable `TEST_DATABASE_URL` to run the live Postgres TX atomicity test.
