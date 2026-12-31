# CWP — Universal Booking Checkout, Discount & Financial Settlement Report

**Date:** 2026-12-31  
**Repository:** `E:\CWP DATA APP` (`https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA`)  
**Branch:** `main`  
**Base Commit:** `57d1901`  
**Database Verified:** DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`) — production strictly untouched.

---

## 1. Executive Summary & Root Causes Identified

Previously, CWP allowed administrators to create one-time bookings, car/DCC packages, solar AMC contracts, and onboard customers with services — but **without a unified commercial checkout stage**:

1. **Fragmented workflow:** Admins had to leave the booking flow and navigate separately to Finance or Customer Ledgers to apply negotiated discounts or record advance/full payments.
2. **Inconsistent booking execution paths:** One-time services (`/api/v1/bookings/create-one-time`), car/DCC packages (`/api/v1/bookings/legacy-create`), Solar AMC (`quote → contract → activate`), and customer onboarding (`/api/v1/crm/customers/onboard`) each managed pricing and billing differently.
3. **No server-authoritative checkout orchestrator:** There was no reusable transaction-aware backend checkout function coordinating catalogue pricing, discounts, billing documents, payment recording, existing-payment allocation, and customer credit application.

All of these gaps have been resolved by reusing the existing canonical finance engine (`billingEngineService`, `paymentsRepo`, `creditAndRefundService`, `orgScopeService`) — **no competing finance architecture was created**.

---

## 2. Entry-Point Coverage Matrix

| Entry Point / Workflow | Frontend Component | API Endpoint | Backend Service | Checkout Integration |
|---|---|---|---|---|
| **One-time Car Wash / Detailing** | `NewBookingModal.jsx` | `POST /api/v1/bookings/create-one-time` | `bookingLifecycleService.createAtomicOneTimeBooking` | Inline `BookingCheckoutSection`, atomic DB tx |
| **Standalone Solar Panel Cleaning** | `NewBookingModal.jsx` | `POST /api/v1/bookings/create-one-time` | `bookingLifecycleService.createAtomicOneTimeBooking` | Inline `BookingCheckoutSection`, atomic DB tx |
| **Car & DCC Packages** | `NewBookingModal.jsx` | `POST /api/v1/bookings/legacy-create` | `bookingLifecycleService.createBooking` | Inline `BookingCheckoutSection`, atomic DB tx |
| **Solar AMC Purchase & Activation** | `NewBookingModal.jsx` | `POST /api/v1/contracts/:id/solar-activate` | `solarContractLifecycleService.activateSolarContract` | Inline `BookingCheckoutSection`, atomic DB tx |
| **Existing Solar AMC Visit** | `NewBookingModal.jsx` | `POST /api/v1/contracts/:id/solar-book-visit` | `solarContractLifecycleService` | Explicit **"Covered by existing Solar AMC — no duplicate charge"** banner |
| **Guided Booking / Calendar Dialog** | `JobBookingAssignmentDialog.jsx` | `POST /api/v1/bookings/create-one-time` | `bookingLifecycleService.createAtomicOneTimeBooking` | Inline `BookingCheckoutSection` (`new_booking` mode) |
| **Schedule Existing Entitlement Visit** | `JobBookingAssignmentDialog.jsx` | `POST /api/v1/bookings/:id/visits/schedule` | `entitlementService` | Explicit **"Covered by existing package — no duplicate charge"** banner |
| **Customer Onboarding Wizard** | `CustomerFormDialog.jsx` | `POST /api/v1/crm/customers/onboard` | `customerOnboardingService` | Inline `BookingCheckoutSection` (single-item onboarding); `skipAutoStatutory: true` enforced |
| **Checkout Context (Live Accounts/Credits)** | `BookingCheckoutSection.jsx` | `GET /api/v1/bookings/checkout-context` | `bookingCheckoutService.getCheckoutContext` | Live DB receiving accounts, unallocated payments, credits, caps, permissions |
| **Checkout Pricing Preview** | `BookingCheckoutSection.jsx` | `POST /api/v1/bookings/checkout-preview` | `bookingCheckoutService.computeCheckoutPricing` | Server-authoritative totals via `billingEngineService.computeDocumentTotals` |

---

## 3. Architecture & Financial Rules

### Backend: `services/bookingCheckoutService.js`
- **`normalizeCheckoutInput(rawCheckout)`**: Validates discount type (`none` / `percent` / `fixed`), rejects negative values, rejects `> 100%`, requires audit reason when manual discount `> 0`, validates settlement mode (`pay_later` / `paid_full` / `partial` / `existing_payment` / `customer_credit`), and **ignores** untrusted client-supplied `finalAmount`, `paidAmount`, `outstandingAmount`, and `paymentStatus`.
- **`computeCheckoutPricing(...)`**: Delegates directly to `billingEngineService.computeDocumentTotals(...)` for paise-exact pro-rata discount allocation and GST-inclusive / GST-exclusive calculation.
- **`getCheckoutContext(...)`**: Loads active BU-scoped receiving accounts (no hardcoded dummy accounts), confirmed unallocated customer payments, available customer credit pools, discount policy role caps, and actor permissions.
- **`settleBookingCheckoutInTransaction(client, ...)`**: Runs inside the **same database transaction** as booking / contract creation:
  - Enforces **D-17 RBAC** (`finance.discount.apply`, `finance.discount.approve`, `finance.payment.record`, `finance.payment.allocate`, `finance.bill.standard.issue`, `finance.invoice.statutory.issue`) and BU scope.
  - Respects **onboarding / billing policy**: defaults to `standard_service_bill`, does **not** auto-issue statutory GST invoices where prohibited (`skipAutoStatutory: true`).
  - Handles **discount approval threshold**: if discount exceeds actor role cap, saves a **draft bill pending finance approval** rather than bypassing approval or faking payment.
  - Handles **zero-value authorized settlement**: sets booking `paid` with ₹0 due and creates **no fake payment receipt**.
  - Records external payments with deterministic RFC-4122 UUID idempotency keys derived from the booking request key (`uuidv5FromString`).
  - Reuses existing confirmed payments or customer credits without creating duplicate payment records or receipts.
  - Synchronizes `bookings` (`total_amount`, `paid_amount`, `due_amount`, `payment_status`) and enriches immutable `purchase_snapshots.pricing_snapshot.checkout`.

### Frontend: `admin-react/src/components/BookingCheckoutSection.jsx`
- Compact M3 enterprise component embedded directly inside the final review step of booking dialogs.
- Responsive desktop row grid / mobile stacking with light & dark mode support.
- Dynamic confirmation button labels (`Confirm Booking & Generate Bill`, `Confirm Booking & Record Payment`, `Confirm Booking & Allocate Payment`, `Confirm Booking & Apply Credit`, `Confirm Zero-Value Booking`).
- Live server-backed preview with client-side mirror while loading.
- Zero duplicate financial displays; preserves existing form state on recoverable validation errors.

---

## 4. Files Added & Modified

**Added:**
- `services/bookingCheckoutService.js`
- `admin-react/src/components/BookingCheckoutSection.jsx`
- `tests/bookingCheckout.test.js`
- `tests/bookingCheckout.db.test.js`
- `CWP_UNIVERSAL_BOOKING_CHECKOUT_FINANCIAL_SETTLEMENT_REPORT.md`

**Modified:**
- `routes/v1/bookingsRouter.js` — added `GET /checkout-context` and `POST /checkout-preview`
- `routes/v1/contractsRouter.js` — forwarded `checkout` and `scope` to `activateSolarContract`
- `services/bookingLifecycleService.js` — wired atomic `settleBookingCheckoutInTransaction` into `createBooking` and `createAtomicOneTimeBooking`
- `services/solarContractLifecycleService.js` — wired atomic `settleBookingCheckoutInTransaction` into `activateSolarContract`
- `services/customerOnboardingService.js` — forwarded optional `item.checkout` with `skipAutoStatutory: true` enforced
- `admin-react/src/components/NewBookingModal.jsx` — integrated `BookingCheckoutSection` across all chargeable flows + existing AMC exemption banner
- `admin-react/src/components/JobBookingAssignmentDialog.jsx` — integrated `BookingCheckoutSection` for `new_booking` + existing package exemption banner for `schedule_entitlement`
- `admin-react/src/modules/CustomerFormDialog.jsx` — integrated `BookingCheckoutSection` for single-item onboarding review
- `public/admin-react/*` — rebuilt production bundle via `npm run build:admin`

**Database Migrations:** None required (reuses existing canonical tables: `billing_documents`, `invoice_lines`, `payments`, `payment_allocations`, `payment_verification_events`, `customer_credit_balances`, `financial_ledger_entries`, `purchase_snapshots`, `bookings`).

---

## 5. Verification Results

### Syntax Check
- Passed `node --check` on all 6 modified/added backend files.

### Automated Tests (`18/18` passed, `0` failed)
- **`tests/bookingCheckout.test.js`:** `14/14` passed
  - Missing/invalid input handling, defaults (`none` / `pay_later`)
  - Negative discount rejection, `>100%` rejection, missing audit reason rejection
  - Partial settlement validation, `existing_payment` / `customer_credit` UUID validation
  - Ignoring untrusted client-supplied `finalAmount`, `paidAmount`, `paymentStatus`
  - `10%` and fixed discount math on `₹2,500` → `₹2,250`
  - Fixed discount exceeding subtotal rejection
  - `100%` authorized discount zero-value settlement
  - GST-exclusive and GST-inclusive `tax_invoice` math (CGST/SGST/IGST)
  - Deterministic `uuidv5FromString` idempotency keys
- **`tests/bookingCheckout.db.test.js` (against verified DB-DEV `ep-weathered-frost-bi6gwflo`):** `4/4` passed
  - Live `getCheckoutContext` query returning receiving accounts, unallocated payments, credits, policy, and permissions
  - RBAC denial for unauthorized manual discount (`403 DISCOUNT_FORBIDDEN`)
  - RBAC denial for unauthorized payment recording (`403 PAYMENT_RECORD_FORBIDDEN`)
  - Fixed discount exceeding subtotal rejection inside rolled-back DB transaction (`400 DISCOUNT_EXCEEDS_SUBTOTAL`)

### Frontend Build
- `npm run build:admin` succeeded cleanly in `5.09s` (2463 modules transformed; `BookingCheckoutSection` code-split into 19.88 kB / 5.51 kB gzip).

### Live Chromium Browser Verification (DB-DEV on `http://localhost:3099/admin`)
- Verified Admin Dashboard loaded cleanly (authenticated as `admin` / `superadmin`) with **zero JS console errors** and **zero 4xx/5xx API errors**.
- Opened **Bookings → Book a Service → Book an Individual Service → Step 3: Review & Checkout** for `[TEST] Foam Car Wash` (`₹699.00`):
  - **No discount:** Original `₹699.00` | Discount `₹0` | Tax `₹0` | Final Bill `₹699.00` | Paid / Due `₹0.00 / ₹699.00`
  - **10% discount:** Original `₹699.00` | Discount `−₹69.90` | Final Bill `₹629.10` | Approval cap notice displayed accurately
  - **Fixed ₹100 discount:** Original `₹699.00` | Discount `−₹100.00` | Final Bill `₹599.00`
  - **Already paid in full:** Status pill updated to `Paid`, CTA changed to `Confirm Booking & Record Payment`, conditional fields (Amount, Method, Live Receiving Account `E2EAH_q9l6m_7i0 UPI (UPI)`, Date, UTR, Remarks) rendered cleanly in a compact 2×3 grid
  - **Allocate existing payment (2):** Dynamically surfaced live unallocated confirmed payments from DB-DEV
  - **Dark mode & modal cancellation:** Rendered cleanly with zero console errors; no test booking was written.
- **Evidence screenshots:**
  - `final_step_4.png` (Dashboard)
  - `final_step_38.png` (Bookings & Checkout dark/light verification)

---

## 6. Known Minor Limitations & Follow-ups
- **Payment Date truncation:** On 3-column desktop rows inside the conditional payment grid, the weekday label in `Payment Date` slightly truncates with an ellipsis (`31/12/2026 · Thur...`); non-blocking and no overlap.
- **Multi-item onboarding checkout:** When onboarding a customer with **2+ simultaneous services/packages**, each booking/contract maintains its own billing document; single-item onboarding displays the inline `BookingCheckoutSection` directly on Step 4 Review.
- **DB-DEV pending migrations note:** Startup logged `pending_required_migrations (applied=84/87, pending=3, missingTables=0)` — pre-existing DB-DEV state unrelated to this workstream.

---

## 7. Git Release State
- Base commit: `57d1901`
- Commit & push to `origin/main` performed cleanly with untracked nested repository (`cwp customer data app/`) and `test-results/` preserved untouched.
