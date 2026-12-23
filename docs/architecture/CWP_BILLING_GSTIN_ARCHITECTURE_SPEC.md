# CWP — Billing Architecture & GSTIN Lookup Design Specification

**Document Type:** Architecture & Design Specification (Read-Only Design Exercise)  
**Target Placement:** `docs/architecture/CWP_BILLING_GSTIN_ARCHITECTURE_SPEC.md`  
**Authoritative Baseline:** [`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`](../../CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md) (v1.2), [`CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`](../../CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md)  
**Version:** 1.8  
**Date:** 23 December 2026  
**Status:** Proposed Architecture Specification — **Pending Owner & CA Review (No Implementation / No DDL / No Policy Activation)**  

### Revision History

| Version | Date | Summary of Changes |
|---|---|---|
| 1.0 | 23 December 2026 | Initial Billing Architecture & GSTIN Lookup specification based on repository audit. |
| 1.1 | 23 December 2026 | Specification review & correction pass: separated Document vs. Settlement lifecycles; separated Ordinary Payment Receipt from GST Receipt/Refund Vouchers; refined numbering & rollback accountability; modelled distinct zero-tax/Bill of Supply categories; added `Implementation Readiness Review`. |
| 1.2 | 23 December 2026 | Removed all BillBook integration, historical external billing, and cutover/reconciliation scope (CWP is independent primary billing system; legacy BillBook data remains in BillBook). Added One-Time Billing Series Setup, FY rollover, Legal Supplier vs. BU numbering scope, and Admin Billing Settings UX. |
| 1.3 | 23 December 2026 | Consistency & completeness pass: removed `issued → corrected` mutation contradiction (immutable issued docs adjusted via linked CN/DN); unified `payment_receipt` numbering on `payments.receipt_number` (`series_id` nullable); completed `billing_number_series` state machine & collision rules; added document-specific GST validation matrix (incl. vouchers); completed §9.2 API & idempotency contracts; refined GST Rule 46 wording. |
| 1.4 | 23 December 2026 | Financial integrity & edge-case closure: scoped `document_number` uniqueness & 1:1 atomic `payment_receipt` projection; defined full cancellation & ledger reversal order; clarified stored vs. derived settlement states & reversal edge cases; added CN/DN concurrency & parent-balance integrity rules; completed FY series closure matrix; added API concurrency/race contracts & §11 test scenarios. |
| 1.5 | 23 December 2026 | Complete billing experience: added A4/A5 PDF rendering & print preview, CWP branding configuration, 8 document-type templates, seller snapshot, draft editing rules, two-level discount engine, customer-visible vs. internal notes, reusable line-item model, partial settlement & receiving-account UX, and 18-step Admin workflow. |
| 1.6 | 23 December 2026 | Consistency & API contract closure: separated Supplier Payment Instructions from Actual Receiving Accounts; completed payment, allocation, reversal, and reporting API contracts; added discount approval & self-approval workflow; defined rendering authorization, IDOR protection, cache-control & URL expiry; expanded draft optimistic concurrency (`expectedVersion` on issue); designated `billing_branding_settings` as canonical branding source. |
| 1.7 | 23 December 2026 | Final consistency corrections: added `cancelled_amount` to preserve the cancellation accounting invariant; enforced strict payment row immutability (`v_payments_effective` projection) & sequential allocation-before-payment reversal; completed full RBAC matrix with owner-pending flags; split Branding `GET`/`PUT` APIs; reconciled `manual_portal_checked` GSTIN status; separated `commercial_adjustment_note` (BU-scoped) from statutory CN/DN; defined payment allocation locking & invariants. |
| 1.8 | 23 December 2026 | Final integrity closure: closed all cancellation preconditions (`allocated = 0`, `credited = 0`, `written_off = 0`, no linked adjustments); elevated `commercial_adjustment_note` to first-class status across all sections & 9 templates; defined category-wise financial invariants; audited all 9 document types for numbering/uniqueness; completed 1:1 API-to-RBAC mapping (`finance.payment.allocate`); added 14 v1.8 proposed tests. |

> [!IMPORTANT]
> **Governance & D-12 Notice:** Decision **D-12** (GST rates, HSN/SAC applicability, supplier GSTIN mapping, exemptions, and statutory invoice triggers) remains **`OWNER INPUT REQUIRED`**. This specification **does not invent or assume** any tax rates, HSN/SAC classifications, service taxability, or statutory thresholds. All statutory GST issuance remains **fail-closed** (`409 TAX_POLICY_INCOMPLETE`) until CA-approved configuration is supplied and explicitly activated.

---

## 1. Current-State Audit & Implementation Gaps

Based on direct inspection of the current repository, the following billing, finance, CRM, numbering, RBAC, and UI components exist today:

### 1.1 Existing Capabilities Verified in Codebase

| Area | Current Implementation | Observed Behaviour & Constraints |
|---|---|---|
| **Financial Subledger & Payments** | [`migrations/042_phase1a_financial_foundation.sql`](../../migrations/042_phase1a_financial_foundation.sql), [`db/repositories/paymentsRepo.js`](../../db/repositories/paymentsRepo.js) | Immutable `payments` table (protected by `fn_prevent_payments_mutation` trigger), `payment_verification_events`, `payment_correction_events`, `payment_allocations`, `receiving_accounts`, and `business_units`. Monotonic FY-scoped `document_sequences` table (`receipt`, `invoice`, `credit_note`, `refund`, `estimate`). |
| **GST Invoice & Ledger Schema** | [`migrations/055_phase6_financial_gst_receivables.sql`](../../migrations/055_phase6_financial_gst_receivables.sql), [`db/repositories/financeGstPgRepo.js`](../../db/repositories/financeGstPgRepo.js) | `financial_ledger_entries` (append-only), `gst_tax_policies`, `invoices`, `invoice_lines`, `refund_requests`, `write_off_records`. Enforces receivable invariant `total_amount = allocated_amount + credited_amount + written_off_amount + outstanding_balance`. |
| **GST Invoice & Billing Services** | [`services/gstInvoiceService.js`](../../services/gstInvoiceService.js), [`services/billingIntegrationService.js`](../../services/billingIntegrationService.js), [`services/dccRenewalService.js`](../../services/dccRenewalService.js) | Supports `tax_invoice`, `advance_receipt`, `credit_note`, `debit_note`. Fail-closed `409 TAX_POLICY_INCOMPLETE` when `taxEnabled` is true without `ratePct`, `sacCode`/`hsnCode`, `sellerGstin`, and `sellerStateCode`. |
| **Finance REST API** | [`routes/v1/financeRouter.js`](../../routes/v1/financeRouter.js), [`routes/v1/router.js`](../../routes/v1/router.js) | Canonical `/api/v1/finance/*` routes with CSRF enforcement, `idempotency_key` deduplication, BU isolation, and customer self-scope (`/my`). |
| **Customer Master & CRM** | [`db/repositories/customersRepo.js`](../../db/repositories/customersRepo.js), [`routes/v1/crmRouter.js`](../../routes/v1/crmRouter.js), [`migrations/051_phase2_crm_and_constraints.sql`](../../migrations/051_phase2_crm_and_constraints.sql) | Stores `customers`, `leads`, `vehicles`, `solar_installations`, `service_locations`. |
| **RBAC & Audit** | [`services/orgScopeService.js`](../../services/orgScopeService.js), [`db/repositories/auditLogsRepo.js`](../../db/repositories/auditLogsRepo.js) | D-17 7-role RBAC + 6-tier containment (`BU -> City -> Zone -> Team -> Route -> Work Occurrence`). Immutable `audit_logs` table (`prevent_audit_logs_mutation` trigger). |
| **Admin & Staff Portals** | [`admin-react/src/modules/FinancePage.jsx`](../../admin-react/src/modules/FinancePage.jsx), [`admin-react/src/modules/CustomerFormDialog.jsx`](../../admin-react/src/modules/CustomerFormDialog.jsx), [`staff-react/src/modules/`](../../staff-react/src/modules/) | Admin `FinancePage.jsx` provides Payment Ledger, Verification Queue, Record Payment, and Invoices & Refunds. Staff PWA has zero billing/payroll exposure (D-18 compliant). |

### 1.2 Identified Architectural Gaps

1. **Missing Document Types for Independent CWP Billing:**
   - `public.invoices.doc_type` (`055`, line 69) only permits `'tax_invoice'`, `'advance_receipt'`, `'credit_note'`, `'debit_note'`.
   - There is **no `standard_service_bill`** (non-GST commercial bill), **no `bill_of_supply`**, **no `gst_receipt_voucher`**, and **no `gst_refund_voucher`**.
   - `Payment Receipt` (`payments.receipt_number`) lives outside a unified central Document Register.
2. **Numbering Fragmentation & City vs. Legal Entity Coupling:**
   - `paymentsRepo.allocateDocumentNumber()` allocates `receipt_number` in PostgreSQL via `document_sequences`, whereas `gstInvoiceService.allocateInvoiceNumber()` allocates invoice numbers in an **in-memory `Map`** (`store.sequences`) and `financeGstPgRepo.issueInvoice()` expects a pre-allocated `invoiceNumber` string.
   - `document_sequences` is keyed by `business_unit_id` (city/branch), which conflates operational branches with **Legal Supplier / GST Registration** entities. Under GST law, invoice serial numbers belong to a GSTIN/legal registration, not necessarily each city.
3. **Incomplete Document Lifecycle States:**
   - `invoices.status` only allows `'draft' | 'issued' | 'cancelled'`. Settlement states (`partially_paid`, `paid`, `overdue`) and correction states (`corrected` / `credited`) are not unified in a central register.
4. **Tax Policy Model Gaps:**
   - `gst_tax_policies` (`055`, line 50) is keyed only by `(business_unit_id, service_code)`. It lacks effective date ranges (`effective_from`, `effective_to`), `supplier_gst_registration_id`, exemption/nil-rated/Bill-of-Supply flags, and rules distinguishing when a statutory document is legally mandatory vs. when a commercial Standard Service Bill is permitted.
5. **Zero Customer GSTIN / Lookup Infrastructure:**
   - `customers` has no `gstin` fields, no `customer_gst_registrations` table for multi-state GSTINs, no GSTIN checksum validator, no verification status lifecycle, and no GSP/API lookup abstraction.
6. **RBAC Granularity for Finance & Customer Tax Profiles:**
   - In `orgScopeService.js`, `finance_admin` lacks `crm.customers.write` (cannot update customer billing/GST profiles) and lacks `finance.gst.policy.manage` (currently `superadmin`-only). Separate granular permissions are needed for GSTIN lookup/verification vs. tax policy approval vs. statutory document issuance.
7. **Admin UI & One-Time Numbering Setup Gaps:**
   - `CustomerFormDialog.jsx` has no GSTIN entry, lookup, review-before-save, or multi-GSTIN management.
   - `FinancePage.jsx` has no document-type selector, compliance warning banner, unified Document Register view, or Admin **Billing Series Configuration** setup experience.

---

## 2. Proposed Independent CWP Billing Domain Model

CWP becomes the **independent primary billing system and single source of truth** for all new transactions from its billing activation date. Historical billing data from prior temporary systems remains maintained separately outside CWP; CWP does not import, display, link, or reconcile external historical bills.

### 2.1 Distinct Document Types

| Document Type | Code | Purpose & Commercial/Legal Role | Tax Breakup | Independent Series? |
|---|---|---|---|---|
| **Standard Service Bill** | `standard_service_bill` | Default commercial billing document for non-GST / pre-GST-activation transactions where a statutory GST document is not legally required. Must **never** be labelled "Tax Invoice" or used to bypass a mandatory statutory document. | None (no GST calculation/breakup) | Yes (per Operational BU, FY-wise) |
| **Commercial Adjustment Note** | `commercial_adjustment_note` | Non-statutory credit or debit adjustment linked to a `parent_document_id` (`standard_service_bill`). **Must never** be presented as a statutory GST Credit Note or Debit Note (CA confirmation pending on any alternative treatment). | None (₹0 GST; `not_applicable`) | Yes (per Operational BU, FY-wise) |
| **GST Tax Invoice** | `tax_invoice` | Statutory tax invoice under GST law. Issued **only** when CA-approved tax configuration, supplier GSTIN, SAC/HSN, rate, and place-of-supply rules are complete and active. | Full CGST+SGST or IGST breakup | Yes (per **Supplier GST Registration**, FY-wise) |
| **Bill of Supply** | `bill_of_supply` | Statutory document issued where legally applicable for non-taxable/exempt/nil-rated/composition supplies (subject to CA confirmation; see §7.3). | ₹0 tax (explicitly states statutory category) | Yes (per **Supplier GST Registration**, FY-wise) |
| **Credit Note / Debit Note** | `credit_note` / `debit_note` | Statutory post-issuance adjustments linked to a `parent_document_id` (`tax_invoice` or `bill_of_supply`), preserving original invoice immutability. | Mirrors/adjusts parent tax basis | Yes (per **Supplier GST Registration**, FY-wise) |
| **Ordinary Payment Receipt** | `payment_receipt` | Commercial evidence of money received (cash, UPI, bank transfer, netbanking). Linked to `payments` and `payment_allocations`. **Not** a tax invoice and **must not** substitute for a statutory GST Receipt Voucher. | None (payment evidence only) | Yes (existing `payments.receipt_number` series) |
| **GST Receipt Voucher** | `gst_receipt_voucher` | Statutory voucher issued **only** when required under GST law for qualifying advance payments (per CA-approved applicability rules; not every payment triggers one). Linked to `payment_id` and `booking_id`/`contract_id`. | Tax breakup on advance where required by CA config | Yes (per **Supplier GST Registration**, FY-wise) |
| **GST Refund Voucher** | `gst_refund_voucher` | Statutory voucher issued **only** when required under GST law upon refunding an advance for which a `gst_receipt_voucher` was issued and no `tax_invoice` was raised. Linked to `refund_request_id` and `parent_document_id`. | Mirrors `gst_receipt_voucher` tax basis | Yes (per **Supplier GST Registration**, FY-wise) |

**Payment Receipt vs. Statutory Receipt/Refund Voucher Rules:**
- **Do not assume every payment requires a statutory receipt voucher.** Ordinary `payment_receipt` (`payments.receipt_number`) is generated for every confirmed payment as operational evidence and allocated to invoices/bills via `payment_allocations`.
- **CA-approved applicability rules** determine when an advance payment also requires a `gst_receipt_voucher` (and when a subsequent refund requires a `gst_refund_voucher`). Where a `gst_receipt_voucher` is issued, it links to the underlying `payment_id` without duplicating the cash/bank ledger entry.

### 2.2 Transaction → Documents → Payment Relationship

```mermaid
erDiagram
    CUSTOMER ||--o{ CUSTOMER_GST_REGISTRATIONS : "has 0..N"
    CUSTOMER ||--o{ COMMERCIAL_TRANSACTION : "purchases (Booking / Contract)"
    COMMERCIAL_TRANSACTION ||--o{ BILLING_DOCUMENT : "generates 0..N"
    SUPPLIER_GST_REGISTRATION ||--o{ BILLING_DOCUMENT : "issues statutory"
    CUSTOMER_GST_REGISTRATIONS ||--o{ BILLING_DOCUMENT : "billed to (optional)"
    BILLING_DOCUMENT ||--o{ BILLING_DOCUMENT : "adjusted by (CN / DN / Later Statutory)"
    CUSTOMER ||--o{ PAYMENT : "pays"
    PAYMENT ||--o{ PAYMENT_ALLOCATION : "allocated via"
    BILLING_DOCUMENT ||--o{ PAYMENT_ALLOCATION : "settled by"
    BILLING_DOCUMENT ||--o{ FINANCIAL_LEDGER_ENTRY : "posts to"
    PAYMENT ||--o{ FINANCIAL_LEDGER_ENTRY : "posts to"
```

**Key Invariants:**
- A single `COMMERCIAL_TRANSACTION` (a `booking` or `contract` billing milestone) may have **at most one active primary revenue document** (`standard_service_bill`, `tax_invoice`, or `bill_of_supply`).
- Attempting to issue a second primary revenue document for an already-billed milestone is blocked unless the prior document is `cancelled` or explicitly superseded via a legally permissible linked transition.
- **Later Statutory Document Linkage:** Where legally permissible (e.g., an advance/commercial record later followed by a statutory document, or a correction), the new `billing_document` stores `origin_transaction_id` and `supersedes_document_id` / `parent_document_id`, and ledger entries reverse/reclassify rather than duplicating revenue.

---

## 3. Document Lifecycle & Numbering Architecture

### 3.1 Central Document Register (`billing_documents`)

A central `billing_documents` register (evolving `public.invoices` + unifying metadata across all document types) tracks:

- **Identity & Classification:** `id` (UUID), `doc_type` (`standard_service_bill`, `commercial_adjustment_note`, `tax_invoice`, `bill_of_supply`, `credit_note`, `debit_note`, `payment_receipt`, `gst_receipt_voucher`, `gst_refund_voucher`), `document_number` (unique within `(doc_type, numbering_scope_id, financial_year)`), `numbering_scope_id` (`business_unit_id` for `payment_receipt` / `standard_service_bill` / `commercial_adjustment_note`; `supplier_gst_registration_id` for statutory GST docs), `series_id` (nullable UUID FK to `billing_number_series`; **required** for all `billing_number_series`-managed types, **NULL** for `payment_receipt`), `financial_year` (`YYYY-YY`, Apr–Mar IST).
- **Issuing Context:** `business_unit_id`, `city_id`, `supplier_gst_registration_id` (nullable for non-statutory `standard_service_bill`/`commercial_adjustment_note`/`payment_receipt`; required for statutory GST docs).
- **Party & Transaction Links:** `customer_id`, `customer_gst_registration_id`, `buyer_gstin` (snapshot), `place_of_supply_state_code`, `booking_id`, `contract_id`, `payment_id` (for `payment_receipt` / `gst_receipt_voucher`), `refund_request_id` (for `gst_refund_voucher`), `parent_document_id`, `supersedes_document_id`.
- **Financial Snapshot:** `currency_code` (`'INR'`), `subtotal`, `item_discount_total`, `overall_discount_type` (`'none' | 'percent' | 'fixed'`), `overall_discount_value`, `overall_discount_amount`, `discount_amount` (total discount = item + overall), `taxable_value`, `cgst_amount`, `sgst_amount`, `igst_amount`, `round_off_amount`, `total_amount`, `allocated_amount`, `credited_amount`, `written_off_amount`, `cancelled_amount` (`0` unless `document_status = 'cancelled'`, when it equals `total_amount`), `outstanding_balance`.
- **Notes, Branding & Concurrency:** `customer_notes` (nullable text, max 1000 chars), `internal_notes` (nullable text, max 2000 chars, Admin-only), `seller_snapshot` (JSONB), `template_key`, `paper_size_default` (`'A4' | 'A5'`), `version` (integer optimistic lock for draft edits).
- **Independent State Dimensions:**
  - `document_status`: `'draft' | 'void_draft' | 'issued' | 'cancelled'`. (Issued documents are never mutated to a "corrected" state; adjustments are recorded as separate linked `credit_note` / `debit_note` / replacement documents.)
  - `settlement_status`: `'unpaid' | 'partially_paid' | 'paid' | 'overdue' | 'written_off' | 'not_applicable'` (e.g., `'not_applicable'` for `payment_receipt`, `gst_receipt_voucher`, `gst_refund_voucher`).
- **Compliance & Audit:** `tax_treatment` (`'taxable' | 'exempt' | 'nil_rated' | 'non_gst' | 'composition_supply' | 'other_statutory' | 'not_applicable'`), `tax_policy_snapshot` (JSONB), `immutable_snapshot` (JSONB), `issue_date`, `due_date`, `created_by`, `approved_by`, `issued_by`, `issued_at`, `cancelled_by`, `cancelled_at`, `cancellation_reason`, `idempotency_key`.

### 3.2 Independent Document Lifecycle & Settlement Lifecycle

Document validity and payment settlement are **independent state dimensions** with separate sources of truth:

```mermaid
stateDiagram-v2
    state "Document Lifecycle (document_status)" as DocLifecycle {
        [*] --> draft : Create Draft (no final serial)
        draft --> void_draft : Discard Draft
        draft --> issued : Issue (allocates FY serial)
        issued --> cancelled : Cancel with Reason (serial retired)
        issued --> issued : Adjusted via Separate Linked CN / DN
    }

    state "Settlement Lifecycle (settlement_status)" as SettleLifecycle {
        [*] --> unpaid : Issued with Balance > 0
        unpaid --> partially_paid : Partial Payment / CN Allocated
        unpaid --> paid : Full Payment / CN Allocated
        unpaid --> overdue : Due Date Passed with Balance > 0
        unpaid --> written_off : Approved Write-Off
        partially_paid --> paid : Remaining Balance Settled
        partially_paid --> overdue : Due Date Passed
        partially_paid --> written_off : Approved Write-Off
        overdue --> partially_paid : Partial Payment / CN Allocated
        overdue --> paid : Full Balance Settled
        overdue --> written_off : Approved Write-Off
    }
```

| Dimension | Permitted States & Transitions | Source of Truth | Audit & Immutability Rules |
|---|---|---|---|
| **Document Lifecycle** (`document_status`) | `draft → void_draft`<br>`draft → issued`<br>`issued → cancelled` | Document issuance and cancellation events in `billing_documents`. | Drafts may be edited/discarded without consuming serial numbers. Once `issued`, commercial/tax fields (`document_number`, `issue_date`, party details, line items, `tax_policy_snapshot`, `immutable_snapshot`, `total_amount`) are **strictly immutable**. |
| **Settlement Lifecycle** (`settlement_status`) | `unpaid → partially_paid / paid / written_off / not_applicable`<br>`partially_paid → paid / unpaid / written_off`<br>`paid → partially_paid / unpaid` (only on allocation reversal)<br>`overdue` (derived from `unpaid`/`partially_paid` when `due_date < current_ist_date`) | `payment_allocations` (confirmed payments only), `credit_note` adjustments, `write_off_records`, and `due_date` vs. current IST date. | **Payment allocation never mutates an issued document's commercial/tax snapshot.** Only `allocated_amount`, `credited_amount`, `written_off_amount`, `cancelled_amount`, `outstanding_balance`, and `settlement_status` update while preserving the canonical financial invariant: `total_amount = allocated_amount + credited_amount + written_off_amount + cancelled_amount + outstanding_balance`. |

**Stored vs. Derived Settlement State & Edge Cases:**
- **Stored vs. Derived:** `unpaid`, `partially_paid`, `paid`, `written_off`, and `not_applicable` are **stored** in `billing_documents.settlement_status` and updated transactionally. `overdue` is **derived** on read/query when `document_status = 'issued'`, `settlement_status IN ('unpaid', 'partially_paid')`, and `due_date < current_ist_date` (`Asia/Kolkata`).
- **Payment Reversal After `paid` / `partially_paid`:** Reversing a payment allocation restores `outstanding_balance` and transitions `paid → partially_paid` (if other allocations/CNs remain) or `unpaid` (and displays `overdue` if `due_date` has passed).
- **`overdue` Followed by Payment:** Partial payment keeps `settlement_status = 'partially_paid'` (still `overdue` while `due_date < current_ist_date` and balance > 0); full payment transitions to `paid`.
- **Write-Off & Reversal:** Approved write-off (`write_off_records`) sets `written_off_amount`, zeros `outstanding_balance`, and sets `settlement_status = 'written_off'`. Any reversal of a write-off requires explicit **Owner / Accountant policy** (`OWNER/ACCOUNTANT DECISION REQUIRED`) and a compensating ledger entry.
- **Cancellation With Outstanding Balance & Strict Preconditions (Accounting Invariant):** Cancellation (`issued → cancelled`) is permitted **only** when all of the following preconditions hold:
  1. `document_status = 'issued'` (if already `'cancelled'`, return idempotent replay for matching `Idempotency-Key`, otherwise `409 DOCUMENT_ALREADY_CANCELLED`).
  2. `allocated_amount = 0` (`409 ALLOCATED_PAYMENTS_EXIST` — active allocations must be reversed first).
  3. `credited_amount = 0` (`409 CREDIT_ADJUSTMENTS_EXIST` — cannot cancel after Credit Notes or credit adjustments exist; use further Credit Note / adjustment workflow).
  4. `written_off_amount = 0` (`409 WRITE_OFF_EXISTS` — cannot cancel after write-off is recorded).
  5. Zero `issued` linked adjustment documents (`credit_note`, `debit_note`, `commercial_adjustment_note`) reference this document (`409 LINKED_ADJUSTMENTS_EXIST`).
  When all preconditions pass, cancellation sets `document_status = 'cancelled'`, `cancelled_amount = total_amount`, `outstanding_balance = 0`, `settlement_status = 'not_applicable'`. Because `allocated_amount = credited_amount = written_off_amount = 0`, `cancelled_amount` never double-counts credits or write-offs, `credited_amount` remains `0`, and `total_amount = allocated_amount + credited_amount + written_off_amount + cancelled_amount + outstanding_balance` holds strictly.
- **Category-Wise Financial Invariants:**
  - **Primary Revenue Documents (`standard_service_bill`, `tax_invoice`, `bill_of_supply`):** Governed by `total_amount = allocated_amount + credited_amount + written_off_amount + cancelled_amount + outstanding_balance` and full `settlement_status` (`unpaid | partially_paid | paid | overdue (derived) | written_off | not_applicable`).
  - **Credit Adjustment Documents (`credit_note`, `commercial_adjustment_note` with `direction='credit'`):** Carry `settlement_status = 'not_applicable'`; governed by `adjustment_amount <= parent.total_amount - parent.credited_amount` and adjust the parent's `credited_amount` and `outstanding_balance`.
  - **Debit Adjustment Documents (`debit_note`, `commercial_adjustment_note` with `direction='debit'`):** Increase customer receivable **exactly once** via `financial_ledger_entries` (`debit`); carry `settlement_status` (`unpaid | partially_paid | paid | overdue (derived) | written_off`) if settled directly, or aggregate via parent per CA-confirmed accounting policy (**CA CONFIRMATION PENDING**)—never creating duplicate revenue or duplicate allocations.
  - **Payment Evidence Documents (`payment_receipt`):** Carry `settlement_status = 'not_applicable'`; governed by `document_number = payments.receipt_number`, `total_amount = payments.amount`, and `SUM(active payment_allocations.amount) <= payments.amount`.
  - **Statutory Payment Vouchers (`gst_receipt_voucher`, `gst_refund_voucher`):** Carry `settlement_status = 'not_applicable'`; linked 1:1 to qualifying `payment_id` or `refund_request_id` with no independent receivable balance.

**Cancellation vs. Correction & Accounting Reversal Workflow:**
- **Cancellation (`issued → cancelled`):** Subject to CA-approved statutory cancellation-window and eligibility rules (**CA CONFIRMATION PENDING** for statutory vs. commercial cancellation eligibility). **Required order & transaction boundaries:**
  1. **Payment Allocation Reversal (Precondition):** If any confirmed `payment_allocations` exist (`allocated_amount > 0`), cancellation **must fail closed** (`409 ALLOCATED_PAYMENTS_EXIST`). An authorized user must first execute allocation reversal events, which preserve the original `payments` and `payment_allocations` records and restore the payment's unallocated balance.
  2. **Atomic Cancellation Transaction (`BEGIN ... COMMIT`):** Once `allocated_amount = 0` (and idempotency key is verified so revenue reversals are never double-counted), cancellation executes atomically:
     - **Document Transition:** Set `document_status = 'cancelled'`, `settlement_status = 'not_applicable'`, `cancelled_amount = total_amount`, `outstanding_balance = 0`, preserving `document_number` and `immutable_snapshot` untouched.
     - **Receivable & Revenue Ledger Reversal:** Append compensating `financial_ledger_entries` reversal entry (never delete original charge entries).
     - **Tax Ledger Reversal:** Where applicable for GST documents, append compensating CGST/SGST/IGST reversal entry (CA confirmation pending on statutory cancellation vs. Credit Note treatment).
     - **Audit History Preservation:** Write `cancelled_by`, `cancelled_at`, `cancellation_reason` to `audit_logs`.
- **Correction (Separate Linked Document):** When an issued document cannot be cancelled or requires value/tax adjustment, the original document remains `issued` and **unmodified**. Corrections are issued as separate, linked `credit_note` / `debit_note` (for statutory GST docs) or `commercial_adjustment_note` (for `standard_service_bill`) documents (see §3.5).

### 3.3 Numbering & Concurrency Architecture

**Required Numbering Properties:**
1. **Atomic Allocation Inside Issuance Transaction:** Serial numbers are allocated in the exact same PostgreSQL `BEGIN ... COMMIT` transaction that inserts/issues the `billing_documents` row.
2. **Zero Consumption on Rollback:** If any validation, ledger insert, or constraint fails during issuance, PostgreSQL rolls back the sequence increment so failed attempts never consume numbers.
3. **No Reuse & Permanent Cancellation Accountability:** Issued numbers can never be deleted or reused; cancelled numbers remain permanently recorded in `billing_documents` with `document_status = 'cancelled'` so every issued and cancelled serial is auditable and accounted for.
4. **Concurrency Safety & Idempotent Retries:** Concurrent issuance requests cannot produce duplicate serial numbers; retries with the same `idempotency_key` return the original document *before* touching sequence counters.

**Series Ownership, Numbering Uniqueness & Ordinary Payment Receipt Decision:**
- **Scope Distinction:** *Numbering scope* (`numbering_scope_id`) defines the uniqueness boundary in `billing_documents`; *Series scope* (`scope_type`, `scope_id`) defines ownership in `billing_number_series`; *Document type* (`doc_type`) and *Financial year* (`YYYY-YY`, Apr–Mar IST) partition independent sequences.

| `doc_type` | Numbering Scope (`numbering_scope_id`) | Series Authority (`series_id`) | Uniqueness Key in `billing_documents` |
|---|---|---|---|
| `standard_service_bill` | `business_unit_id` | `billing_number_series` (`business_unit`) | `(doc_type, numbering_scope_id, financial_year, document_number)` |
| `commercial_adjustment_note` | `business_unit_id` | `billing_number_series` (`business_unit`) | `(doc_type, numbering_scope_id, financial_year, document_number)` |
| `payment_receipt` | `business_unit_id` | `NULL` (`payments.receipt_number` via `document_sequences`) | `(doc_type, numbering_scope_id, financial_year, document_number)` + `UNIQUE (payment_id)` |
| `tax_invoice` | `supplier_gst_registration_id` | `billing_number_series` (`supplier_gst_registration`) | `(doc_type, numbering_scope_id, financial_year, document_number)` |
| `bill_of_supply` | `supplier_gst_registration_id` | `billing_number_series` (`supplier_gst_registration`) | `(doc_type, numbering_scope_id, financial_year, document_number)` |
| `credit_note` | `supplier_gst_registration_id` | `billing_number_series` (`supplier_gst_registration`) | `(doc_type, numbering_scope_id, financial_year, document_number)` |
| `debit_note` | `supplier_gst_registration_id` | `billing_number_series` (`supplier_gst_registration`) | `(doc_type, numbering_scope_id, financial_year, document_number)` |
| `gst_receipt_voucher` | `supplier_gst_registration_id` | `billing_number_series` (`supplier_gst_registration`) | `(doc_type, numbering_scope_id, financial_year, document_number)` |
| `gst_refund_voucher` | `supplier_gst_registration_id` | `billing_number_series` (`supplier_gst_registration`) | `(doc_type, numbering_scope_id, financial_year, document_number)` |

- **Operational BU vs. Legal Supplier vs. Supplier GST Registration:** CWP explicitly separates operational Business Units/Cities from Legal Suppliers and Supplier GST Registrations. Where multiple cities share one GST registration, they share a common statutory sequence unless a legally compliant, CA-approved series arrangement specifies otherwise. Do **not** assume all statutory document types can share one series; separate numbering per statutory document type is supported and subject to CA confirmation.
- **Ordinary Payment Receipt Numbering & Register Integrity (Single-Authority Model):**
  - `payments.receipt_number` (allocated atomically by `paymentsRepo.allocateDocumentNumber()` via `document_sequences` for `(business_unit_id, financial_year, 'receipt')`) remains the **sole numbering authority** for `payment_receipt` (`VNS/RCPT/26-27/0001`). CWP does **not** create a competing receipt series in `billing_number_series`.
  - Payment confirmation (`pending_verification → confirmed`, or direct confirmed payment) and `payment_receipt` projection into `billing_documents` (`series_id = NULL`, `document_number = payments.receipt_number`) execute **synchronously inside one PostgreSQL `BEGIN ... COMMIT` transaction**. If an asynchronous/backfill projection path is ever needed, it must use `outbox_events` with idempotent `ON CONFLICT (payment_id) WHERE doc_type = 'payment_receipt' DO NOTHING` retry and reconciliation checks.
  - **Payment Corrections & Reversals (`payment_correction_events`, `v_payments_effective`):** The `payments` table is strictly immutable (`fn_prevent_payments_mutation`). Correction details (`effective_receiving_account_id`, `effective_payment_date`) live **only** in append-only `payment_correction_events` and are surfaced through the derived `v_payments_effective` projection—never by mutating the original `payments` row. Historical reports distinguish original `payments` values from `v_payments_effective` corrected reporting values. Reversing a payment (`confirmed → reversed`) preserves `payments.receipt_number` and its `payment_receipt` history; account/date reclassification **never** creates a second cash/bank receipt. **Strict Sequence:** Any active `payment_allocations` must be reversed separately (`POST /api/v1/finance/allocations/:id/reverse`) *before* calling `POST /api/v1/finance/payments/:id/reverse`, which fails closed with `409 ACTIVE_ALLOCATIONS_EXIST` if unreversed allocations remain.
  - **Statutory Vouchers Separate:** `gst_receipt_voucher` and `gst_refund_voucher` remain completely separate in `billing_number_series` under `supplier_gst_registration_id`.
- **PostgreSQL Row-Locking Assessment:** Replacing `gstInvoiceService.js` in-memory `Map` allocation with row-locked sequence increment on `billing_number_series` / `document_sequences` inside the issuance transaction **satisfies all required numbering properties** (atomicity, rollback safety, row-level mutual exclusion against concurrent duplicates, and zero reuse). Because concurrent issuances on the same series serialize on that row lock, all slow pre-checks (GSTIN lookup, tax policy validation, idempotency lookup) must execute **before** acquiring the sequence lock so lock hold time stays sub-millisecond.

### 3.4 One-Time Billing Series Setup, State Machine & Financial Year Rollover

Before CWP issues any `billing_number_series`-managed document for a given `(doc_type, scope_type, scope_id, financial_year)`, an authorized Admin must configure and activate a series in `billing_number_series`:

| Canonical Field | Type & Rules |
|---|---|
| `id` | `UUID` primary key |
| `doc_type` | `'standard_service_bill' \| 'commercial_adjustment_note' \| 'tax_invoice' \| 'bill_of_supply' \| 'credit_note' \| 'debit_note' \| 'gst_receipt_voucher' \| 'gst_refund_voucher'` |
| `scope_type` | `'business_unit'` (for `standard_service_bill`, `commercial_adjustment_note`) or `'supplier_gst_registration'` (for statutory GST documents) |
| `scope_id` | `business_unit_id` or `supplier_gst_registration_id` |
| `financial_year` | Indian FY (`1 April – 31 March` in `Asia/Kolkata`, e.g., `'2026-27'`) |
| `prefix` | Configured prefix (illustrative Standard Service Bill: `CWP/SB/`; illustrative GST Tax Invoice: `CWP/GST/`). For statutory documents, the **complete document serial number** (`prefix` + formatted serial) must comply with the statutory 16-character limit under GST Rule 46 where applicable (exact format/prefix policy subject to CA confirmation). |
| `starting_serial` | Configurable positive integer (`>= 1`). Does not assume every series restarts at `1` (e.g., `1001` → `CWP/SB/1001`, next `CWP/SB/1002`). |
| `last_issued_seq` | Nullable integer (`NULL` until first issuance; set to `starting_serial` on first issue, incremented atomically thereafter). |
| `padding_width` | Integer (`>= 0`; `0` for unpadded `1001`, or e.g. `5` for `00001`). |
| `max_serial` | Nullable positive integer (`>= starting_serial`); optional range cap. |
| `status` | `'draft' \| 'active' \| 'exhausted' \| 'closed_fy' \| 'superseded'`. |
| `activated_by` / `activated_at` | Actor and timestamp when series transitioned `draft → active`. Distinct from `first_issued_at`. |
| `first_issued_at` | Nullable timestamp set on first document issuance. Once non-null, `prefix`, `starting_serial`, `padding_width`, `scope_type`, `scope_id`, `financial_year`, and `doc_type` are **strictly immutable**. |
| `superseded_by_series_id` / `superseded_reason` | Populated when `active → superseded`. |

**Series State Machine & Transition Rules:**

| Transition | Trigger & Guard Conditions |
|---|---|
| `[*] → draft` | Admin creates series configuration and previews first generated number. |
| `draft → active` | Explicit Admin activation. **Guards:** (1) `UNIQUE (doc_type, scope_type, scope_id, financial_year) WHERE status = 'active'` — at most one active series per scope/type/FY; (2) no overlap with existing issued numbers (if a prior/superseded series exists with the same `prefix`, `starting_serial > MAX(last_issued_seq)` across prior series for that key); (3) for statutory types, D-12 and CA-approved supplier/tax config must be complete. |
| `active → exhausted` | Automatic in-transaction transition when `last_issued_seq` reaches `max_serial`. Subsequent issuance fails closed (`409 BILLING_SERIES_EXHAUSTED`) until a new non-overlapping series is activated. |
| `active → closed_fy` | FY rollover transition after `31 March` (`Asia/Kolkata`). Prior FY series and all its documents remain permanently immutable. |
| `active → superseded` | Controlled Admin replacement (`POST /api/v1/finance/series/:id/supersede`) with mandatory `superseded_reason`. Old series and all issued/cancelled numbers remain permanently auditable via `series_id` and `audit_logs`. |

**Activation vs. First Issuance & Pre-Issuance Configurability:**
- `activated_at` records when Admin activates the series; `first_issued_at` remains `NULL` until the first document is actually issued.
- While `status = 'active'` and `first_issued_at IS NULL`, no serial has been consumed; if a correction is needed before first issuance, Admin may either edit in `draft` (if not yet activated) or execute a controlled `supersede` before first issuance. Once `first_issued_at IS NOT NULL`, `starting_serial` and `prefix` are permanently locked; any correction requires `supersede` + a new series starting strictly above `last_issued_seq` (when sharing a prefix) or using a distinct non-colliding prefix.

**Complete Financial Year (FY) Series Lifecycle Matrix:**

| Series State at FY Closure (`31 March`, `Asia/Kolkata`) | Transition / Disposition | Issuance & Rollover Behaviour |
|---|---|---|
| **Active series** (`first_issued_at IS NOT NULL`) | Transitions `active → closed_fy` | Permanently immutable; cannot issue documents with `issue_date` in the new FY (`409 BILLING_SERIES_FY_MISMATCH` / `409 BILLING_SERIES_FY_CLOSED`). |
| **Unused active series** (`first_issued_at IS NULL`) | Transitions `active → closed_fy` | Retained as unused FY history; never carried over or reused into the new FY. |
| **Exhausted series** | Remains `exhausted` (terminal) | Permanently immutable; never reopened. |
| **Superseded series** | Remains `superseded` (terminal) | Permanently immutable; preserves `superseded_by_series_id` and audit history. |
| **Draft series belonging to past FY** | Remains `draft` (or archived read-only) | Cannot be activated once the FY has closed (`409 BILLING_SERIES_FY_CLOSED`). |
| **New FY setup (even when prior FY series was unused)** | Admin creates & activates a fresh series for the new FY | `starting_serial` is independently configurable for the new FY (does not inherit or mutate any prior FY series). |

### 3.5 Credit Note, Debit Note & Commercial Adjustment Integrity Rules

- **Statutory CN/DN (`credit_note` / `debit_note`) vs. Commercial Adjustment (`commercial_adjustment_note`):**
  - Statutory `credit_note` / `debit_note` apply to `tax_invoice` (and `bill_of_supply` where CA-approved) and are numbered under `supplier_gst_registration_id`.
  - Adjustments against a `standard_service_bill` use **`commercial_adjustment_note`** (BU-scoped numbering under `(business_unit_id, financial_year, 'commercial_adjustment_note')`, `tax_treatment = 'not_applicable'`, ₹0 GST, non-statutory commercial receivable adjustment)—or another CA-approved treatment (**CA CONFIRMATION PENDING**). Commercial adjustments are **never** classified as statutory GST Credit/Debit Notes.
- **Multiple Adjustments & Partial Adjustments:** Multiple `credit_note`, `debit_note`, or `commercial_adjustment_note` documents may be issued against one `issued` parent document.
- **Remaining Adjustable Parent Balance:** Cumulative credit adjustments against a parent document cannot exceed `parent.total_amount - parent.credited_amount` (`409 CREDIT_EXCEEDS_PARENT_BALANCE`).
- **Commercial Adjustment Settlement & Reporting Model:**
  - **Credit Adjustment (`direction = 'credit'`):** Carries `settlement_status = 'not_applicable'` (never independently allocatable); reduces parent `outstanding_balance` by increasing `parent.credited_amount` (capped at `parent.total_amount - parent.credited_amount`) and posts a single credit adjustment to `financial_ledger_entries`.
  - **Debit Adjustment (`direction = 'debit'`):** Increases customer receivable **exactly once** via `financial_ledger_entries` (`debit`), linked to `parent_document_id`. Whether a debit adjustment settles directly on its own row (`unpaid | partially_paid | paid`) or aggregates into the parent balance is subject to **CA CONFIRMATION PENDING**; in either case, customer statements and outstanding reports reconcile parent + adjustment totals without duplicate revenue, duplicate receivables, or duplicate payment allocations.
- **Tax Treatment Inheritance:** For `tax_invoice`, Credit/Debit Notes inherit the parent's GST rate, SAC/HSN, and CGST+SGST vs. IGST split. For `bill_of_supply`, statutory adjustment treatment is marked **CA CONFIRMATION PENDING**.
- **Concurrency & Ledger Atomicity:** Issuing an adjustment acquires a `SELECT ... FOR UPDATE` row lock on the parent `billing_documents` row inside the issuance transaction *before* validating remaining adjustable balance (`409 CREDIT_EXCEEDS_PARENT_BALANCE`). Ledger posting and parent balance updates (`credited_amount`, `outstanding_balance`, `settlement_status`) execute atomically in the same transaction.

**Payment Allocation Integrity Invariants (`POST /api/v1/finance/payments/:id/allocate`):**
1. **Sum & Balance Bounds:** Sum of new allocations `<= payment.unallocated_balance`; each allocation `> 0` and `<= document.outstanding_balance`.
2. **Party, Scope & Currency Match:** Payment and every target document must share `customer_id`, compatible `business_unit_id` (within actor's authorized BU/City scope), and `currency_code = 'INR'`.
3. **No Duplicate Documents in Request:** Reject requests containing duplicate `documentId` entries (`400 DUPLICATE_DOCUMENT_IN_REQUEST`).
4. **Deterministic Deadlock-Free Locking:** Acquire `SELECT ... FOR UPDATE` on `payments` row first, then lock target `billing_documents` rows ordered by `id ASC` before validating balances and inserting `payment_allocations`.
5. **Reversal Preservation & Idempotency:** Allocation reversals (`POST /api/v1/finance/allocations/:id/reverse`) require `Idempotency-Key`, reject already-reversed allocations (`409 ALREADY_REVERSED`), preserve original `payment_allocations` rows, and must complete before any `POST /api/v1/finance/payments/:id/reverse` (`409 ACTIVE_ALLOCATIONS_EXIST`).

### 3.6 Supplier Snapshot, Payment Instructions vs. Receiving Accounts & Draft Concurrency

**A. Supplier Business Details (`seller_snapshot`):**
- Every issued document freezes a `seller_snapshot` JSONB sourced from `supplier_gst_registrations` (for statutory documents) or `business_units` (for `standard_service_bill`)—**never hardcoded** in frontend components.
- **Fields Supported:** `legal_business_name`, `trade_name`, `registered_address`, `gstin` (mandatory for statutory GST docs; omitted on non-GST bills), `state_name`, `state_code`, `contact_phone`, `contact_email`, and other legally required supplier particulars. Mandatory statutory vs. optional commercial fields remain **CA CONFIRMATION PENDING**.

**B. Supplier Payment Instructions vs. Actual Payment Receiving Accounts (Strict Separation):**
- **Supplier Payment Instructions (`supplier_payment_instructions`):** Display-only payment instructions shown on issued bills to help customers pay CWP (bank name, account holder name, masked/display account number, IFSC, UPI ID, instructions text, active/inactive status, managed by authorized Admins and frozen into `seller_snapshot.payment_instructions` on issuance).
- **Actual Payment Receiving Account (`receiving_accounts` + `payments.receiving_account_id`):** Represents the actual account into which a specific customer payment was received (receiving account ID, account/bank name, payment mode, UTR/reference, payment date, amount, verification status, verified by). Selected when recording the actual payment.
- **Critical Rule:** The account printed on an invoice (`seller_snapshot.payment_instructions`) is **not** necessarily the account into which the payment was actually received (`payments.receiving_account_id`). Deactivating a `receiving_account` or payment instruction blocks new selections while preserving all historical `payments`, `seller_snapshot`, and account-wise reports untouched.

**C. Draft Editing & Optimistic Concurrency Rules:**
- **Document-Level Editable Fields (`draft` only):** `customer_id`, `customer_gst_registration_id`, `booking_id`/`contract_id`, `due_date`, `overall_discount` (`type`, `value`), `customer_notes`, `internal_notes`, `paper_size_default`, `template_key`.
- **Line-Item-Level Editable Fields (`draft` only, with stable line-item UUIDs `id`):** `item_code`, `item_name`, `description`, `quantity`, `uom`, `unit_price`, `discount_type`/`discount_value`, `sac_hsn_code` (where applicable), `line_order`.
- **Optimistic Concurrency & Issuance Guard:** Every `draft` carries an integer `version` (incremented on every `PATCH /documents/:id`). Stale updates fail closed with `409 CONCURRENT_MODIFICATION`. `POST /documents/:id/issue` requires `expectedVersion` (and locks the draft row `FOR UPDATE`), ensuring issuance **never** uses stale or partially updated draft data. Drafts can be discarded (`draft → void_draft`) without consuming a serial number; `issued` and `cancelled` documents remain strictly immutable.

### 3.7 Line-Item Model, Two-Level Discount Engine, Approvals & Notes

**Reusable Line-Item Model (`invoice_lines`):**
- Reuses existing `invoice_lines` with stable `id` (UUID) and minimal additive columns: `line_order`, `item_code` (nullable; linked to service/package catalogue or null for permitted manual entries), `item_name`, `description`, `quantity`, `uom`, `unit_price`, `discount_type` (`'none' | 'percent' | 'fixed'`), `discount_value`, `discount_amount`, `taxable_value`, `sac_hsn_code` (only where applicable), `tax_treatment`, `tax_rate_pct`, `cgst_amount`, `sgst_amount`, `igst_amount`, `line_total`.
- **Standard Service Bill Guard:** `standard_service_bill` lines carry `tax_rate_pct = 0`, `cgst_amount = 0`, `sgst_amount = 0`, `igst_amount = 0`, and **never** display GST tax columns or Tax Invoice wording.

**Two-Level Discount Engine & Approval Workflow (Backend Single Source of Truth):**
1. **Levels & Calculation Order:** Supports Level A (item-wise % or fixed) and Level B (overall bill % or fixed). Calculation order: (1) line gross → (2) item-wise discount → (3) pro-rata overall discount allocation across lines (remainder paise to largest/last line) → (4) line-level GST (eligible statutory docs) → (5) configured rounding. Rejects negative totals, `discount > gross`, and percentages outside `[0, 100]`.
2. **Fail-Closed Policy & Owner Decisions:** Role-based discount % caps, ₹ thresholds, and override rules are **OWNER DECISION REQUIRED** (never invented). If discount policy/limits are not configured, exceptional/override discounts fail closed (`409 DISCOUNT_POLICY_NOT_CONFIGURED`).
3. **Approval Linkage & Self-Approval Ban:** When a draft discount (item-wise, overall, or override) exceeds the actor's configured limit, it enters `discount_approval_status = 'pending_approval'` linked to the draft and specific discount parameters. An approver (`finance.discount.approve`) **cannot approve their own discount** (`403 SELF_APPROVAL_FORBIDDEN`). Rejected discounts block issuance (`409 DISCOUNT_APPROVAL_REJECTED`).
4. **Draft Edit Invalidation & Audit:** Modifying any line item, price, or discount on a `draft` after discount approval automatically resets `discount_approval_status` to `pending_approval` (requiring re-approval before issuance). All discount applications, overrides, approvals, and rejections are logged in `audit_logs`.

**Two-Tier Notes & Remarks:**
- **Customer-Visible Notes (`customer_notes`, max 1000 chars):** Printed on the bill and customer PDF; editable while `draft`, frozen on `issued`.
- **Internal Admin-Only Notes (`internal_notes`, max 2000 chars):** Strictly Admin-only; **never** printed or exposed in customer HTML, customer PDFs, customer print output, customer APIs (`/my`), public links, or `payment_receipt` output; all edits audited in `audit_logs`.

### 3.8 Canonical Branding Configuration, Rendering Authorization & A4/A5 Templates

**Canonical Branding Source (`billing_branding_settings`):**
- **`billing_branding_settings`** is the **single canonical configuration source** for billing presentation (CWP logo asset, brand name/tagline, contact info, footer text, terms & conditions, default A4/A5 paper size, and template defaults). It does **not** duplicate `organization_settings` or `supplier_payment_instructions`.
- **Ownership, Inheritance & Snapshots:** Scoped by Legal Entity (`supplier_gst_registration_id`) with Business Unit (`business_unit_id`) override/fallback; versioned (`branding_version`); managed by authorized Admins (`finance.branding.manage`)—never hardcoded in React. Issued documents freeze `branding_snapshot` inside `immutable_snapshot` so future logo/branding changes never alter previously issued documents; document-level `paper_size_default` overrides BU/Legal Entity A4/A5 default.

**Rendering Authorization & Information Security:**
- **Backend-Enforced Authorization (No IDOR):** Possession of a document UUID never grants access.
  - Admin preview/PDF/print (`GET /api/v1/finance/documents/:id/render`) requires `finance.ar.view` + BU/City scope verification before rendering.
  - Customer access (`GET /api/v1/finance/my/documents/:id/render`) requires `portal.self.read` + strict `document.customer_id === scope.customerId` ownership verification (`403 SCOPE_FORBIDDEN` otherwise).
- **Secure PDF Delivery, Cache-Control & Audit:** Temporary download URLs (if used) carry short TTL (e.g., 5 minutes) bound to actor/session (`403`/`410` on expiry). All sensitive document responses set `Cache-Control: no-store, private` and `Pragma: no-cache`. Every preview and PDF download writes an access audit event (`document_rendered` / `document_downloaded`).
- **Cancelled & Superseded Display:** Cancelled documents render with a prominent `"CANCELLED"` watermark and cancellation metadata; adjusted documents remain readable with links to their Credit/Debit Notes.

**Unified Rendering & 9 Dedicated Templates:**
- Single server-rendered HTML/CSS engine (`Preview = PDF = Print`) supporting **A4** (`210mm × 297mm`) and **A5** (`148mm × 210mm`), repeated table headers (`thead { display: table-header-group; }`), and `break-inside: avoid` on totals/footers across 9 dedicated templates: (1) `standard_service_bill`, (2) `commercial_adjustment_note`, (3) `tax_invoice`, (4) `bill_of_supply`, (5) `payment_receipt`, (6) `credit_note`, (7) `debit_note`, (8) `gst_receipt_voucher`, and (9) `gst_refund_voucher`.
- **`commercial_adjustment_note` Rendering Rules:** Displays customer-facing title **"Commercial Adjustment Note (Non-Statutory)"** (never "GST Credit Note" or "GST Debit Note"), parent `standard_service_bill` number & date, credit/debit direction, original parent amount, adjustment amount, revised balance presentation, and explicit non-statutory ₹0 GST disclaimer (subject to CA confirmation), with full A4/A5 PDF and print support.

---

## 4. GSTIN Lookup Service Architecture

A reusable `gstinLookupService` shared by **Customer Master** and **Billing/Invoicing**.

### 4.1 Lookup Behaviour & Guardrails

1. **Format & Checksum Validation (Local, Instant, Zero-Cost):**
   - Validate 15-character Indian GSTIN structure: `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$`.
   - Validate state code (`01`–`38`, `97`, `99`) against Indian GST state master.
   - Verify the 15th character **mod-36 check digit** locally before making any external provider call. Invalid format/checksum returns `400 INVALID_GSTIN_FORMAT` immediately.
2. **Provider Lookup & Cache Check:**
   - Check short-lived verification cache (e.g., 24h TTL for `Verified` profiles, configurable; bypassable with explicit `forceRefresh` by authorized role).
   - Call the configured `GstinProviderAdapter` with timeout, retry, and circuit-breaker protection.
3. **Review-Before-Save (No Silent Overwrite):**
   - Lookup returns a **preview payload** (`lookupSessionId` + fetched registration attributes + diff against any existing customer record).
   - Admin explicitly reviews and confirms before saving to `customer_gst_registrations`. Existing customer master fields (`name`, `phone`, `email`, `service_locations`) are **never silently overwritten**.
4. **Verification Audit Trail:**
   - Every lookup attempt (success, failure, timeout, or manual portal entry) writes an immutable record to `gstin_verification_logs` with `gstin`, `provider_name`, `provider_ref_id`, `raw_status`, `normalized_status`, `response_summary`, `requested_by`, `requested_at`, and `customer_id` (if linked).

### 4.2 GSTIN Lookup Flow

```mermaid
flowchart TD
    A["Admin enters 15-char GSTIN"] --> B{"Local Format & Mod-36 Checksum Valid?"}
    B -- No --> C["Return 400 INVALID_GSTIN_FORMAT"]
    B -- Yes --> D{"Fresh Cache Hit & Not Force Refresh?"}
    D -- Yes --> G["Return Fetched Profile + Verification Status"]
    D -- No --> E["Call Active GstinProviderAdapter"]
    E --> F{"Provider Response"}
    F -- "200 Found" --> H["Normalize Status: Verified / Inactive / Cancelled / Suspended"]
    F -- "404 Not Found" --> I["Set Status: Verification Failed"]
    F -- "Timeout / 5xx / No Provider" --> J["Set Status: Lookup Unavailable + Offer GST Portal Manual Fallback"]
    H --> K["Write Immutable gstin_verification_logs"]
    I --> K
    J --> K
    K --> G
    G --> L["Admin Reviews Fetched Details & Diffs in UI"]
    L --> M{"Admin Confirms Save?"}
    M -- No --> N["Discard Preview (Audit Log Retained)"]
    M -- Yes --> O["Save/Update customer_gst_registrations + Audit Event"]
```

### 4.3 Supported Fields & Verification Statuses

**Fields Supported:**
- `gstin` (15-char uppercase)
- `legal_name` (Legal Business Name)
- `trade_name` (Trade Name)
- `registration_status` (Provider raw status, e.g., `Active`, `Cancelled`, `Suspended`)
- `registration_date` (Date of registration)
- `constitution_of_business` (e.g., Proprietorship, Partnership, Private Limited)
- `principal_place_of_business` (Structured/formatted address)
- `state_code` (2-digit GST state code) & `state_name`
- `jurisdiction_info` (Centre / State jurisdiction, where returned by provider)
- `provider_name` & `provider_reference_id`

**Minimum Verification Statuses:**

| Status | Meaning | Issuance Control Behaviour |
|---|---|---|
| `verified` | Confirmed `Active` by approved GSP/API provider | Permitted for B2B billing (subject to tax policy completeness) |
| `manual_portal_checked` | Admin manually checked GSTIN on official GST Portal when API was unavailable/unconfigured. **Never** represented as API-verified; does **not** guarantee continuing validity. | Permitted only with recorded manual evidence (`checked_by`, `checked_at`, `portal_reference_or_note`, `gstin`, `observed_registration_status`, `verification_method = 'manual_gst_portal'`) and subject to CA/owner rule |
| `unverified` | Entered manually and not yet checked via API or portal | Warning shown; statutory B2B GSTIN display/issuance gated by CA/owner rule |
| `verification_failed` | Provider returned invalid/non-existent GSTIN | Block saving as verified; warn/block B2B statutory issuance |
| `inactive_cancelled` | Provider or manual check observed `Cancelled` or `Inactive` | Hard warning; block new B2B statutory issuance with this GSTIN (historical retention preserved) |
| `suspended` | Provider or manual check observed `Suspended` | Hard warning; block or require superadmin/CA-policy override per compliance rule |
| `lookup_unavailable` | Provider unconfigured, timed out, or rate-limited | Prompt Admin to perform **GST Portal manual fallback** (transitions to `manual_portal_checked` if recorded) without faking `verified` API status |

> [!WARNING]
> **Critical Compliance Distinction:** A `verified` GSTIN status confirms only that the GSTIN is active on the GST network at lookup time. It is **not** tax applicability verification and does **not** confirm that a specific invoice rate, SAC/HSN, or place-of-supply treatment is legally compliant.

---

## 5. Customer GST Registration Data Model Proposal

One customer may hold **multiple GSTINs across different states** (e.g., corporate/fleet customers with branches in UP and Delhi) and may change/retire GSTINs over time.

```mermaid
erDiagram
    CUSTOMERS ||--o{ CUSTOMER_GST_REGISTRATIONS : "owns"
    CUSTOMER_GST_REGISTRATIONS ||--o{ GSTIN_VERIFICATION_LOGS : "verified via"
    CUSTOMER_GST_REGISTRATIONS ||--o{ BILLING_DOCUMENTS : "referenced on"

    CUSTOMERS {
        uuid id PK
        varchar customer_code
        varchar name
        varchar phone
        uuid business_unit_id FK
    }

    CUSTOMER_GST_REGISTRATIONS {
        uuid id PK
        uuid customer_id FK
        varchar gstin "15-char, unique per customer"
        varchar legal_name
        varchar trade_name
        char2 state_code
        varchar state_name
        varchar constitution_of_business
        date registration_date
        text principal_place_of_business
        jsonb jurisdiction_info
        varchar verification_status
        varchar registration_status_raw
        timestamptz last_verified_at
        varchar last_verified_provider
        varchar last_provider_ref
        boolean is_default
        boolean is_active
        timestamptz deactivated_at
        varchar created_by
        timestamptz created_at
    }

    GSTIN_VERIFICATION_LOGS {
        uuid id PK
        uuid customer_gst_registration_id FK
        varchar gstin
        varchar provider_name
        varchar provider_ref_id
        varchar verification_status
        jsonb response_payload
        varchar requested_by
        timestamptz created_at
    }
```

**Data Integrity Rules:**
- **Partial Unique Default:** `UNIQUE (customer_id) WHERE is_default = TRUE AND is_active = TRUE` ensures at most one active default billing GSTIN per customer.
- **Unique Active GSTIN per Customer:** `UNIQUE (customer_id, gstin) WHERE is_active = TRUE`.
- **Historical Retention:** Deactivating a GSTIN sets `is_active = FALSE`, `is_default = FALSE`, `deactivated_at = NOW()`. Historical `billing_documents` retain both `customer_gst_registration_id` and immutable snapshot fields (`buyer_gstin`, `buyer_legal_name`, `place_of_supply_state_code`) so past invoices never change if a customer later updates or deactivates a GSTIN.

---

## 6. Provider Integration Abstraction

### 6.1 Provider-Independent Adapter Contract

Business logic (`gstinLookupService`) interacts solely with a `GstinProviderAdapter` interface:

```text
interface GstinProviderAdapter {
  readonly providerId: string;        // e.g., 'manual_portal', 'gsp_cleartax', 'gsp_mastergst', 'sandbox_co_in'
  lookupGstin(gstin: string, opts: { requestId: string, timeoutMs: number }): Promise<NormalizedGstinResult>
  healthCheck(): Promise<{ ok: boolean, latencyMs: number }>
}
```

- **No hardcoded provider in domain/UI code.** Active provider is selected via server environment configuration (`GSTIN_PROVIDER_MODE=disabled|manual_fallback|gsp`).
- **Prohibited approaches:** Unofficial GST Portal scraping, headless browser automation, or CAPTCHA bypassing are **strictly prohibited**.
- **Documented Manual Fallback:** When no paid GSP/API subscription is active (`disabled` / `manual_fallback`) or when the API is unavailable, the UI provides a direct link to the official GST Portal Taxpayer Search (`services.gst.gov.in/services/searchtp`) for manual verification by Admin, recording an explicit `manual_portal_reference` and timestamp (status remains `unverified` or `manual_portal_checked`, never `api_verified`).

### 6.2 Operational & Commercial Controls (Deferred Selection)

- **Selection Criteria:** Approved GSP/authorized API provider, SLA uptime, transparent per-call pricing, JSON schema completeness (legal name, trade name, PPOB, jurisdiction, status, filing status), and India data-residency/security posture.
- **Credentials Management:** API keys/client secrets stored exclusively in server-side environment variables / secret manager; **never** exposed to `admin-react` or `staff-react` bundles, logs, or `/api/v1/*` responses.
- **Rate Limits, Retries & Timeouts:** Strict `3000–5000 ms` HTTP timeout; max 1–2 exponential-backoff retries only on transient `5xx`/network errors (never on `4xx` or rate-limit `429`); per-user and per-BU rate limiting on `/api/v1/crm/gstin/lookup` to prevent quota exhaustion.
- **Caching:** Cache successful lookups by `gstin` for a configurable TTL (e.g., 24 hours) in PostgreSQL (`gstin_lookup_cache` or latest log) to minimize paid API calls while allowing `forceRefresh` for compliance checks.

---

## 7. GST Compliance & Fail-Closed Rules (D-12)

### 7.1 Five-Way Separation of Concerns

The backend must explicitly separate and evaluate five distinct inputs before issuing any billing document:

1. **Commercial Billing Preference:** What the operator/customer wants to bill (e.g., advance vs. post-completion, Standard Service Bill vs. Tax Invoice).
2. **Statutory Document Requirement:** Whether applicable GST law (as configured in CA-approved rules) mandates a `tax_invoice` or `bill_of_supply` for this supplier + service + transaction.
3. **Supplier GST Registration (`supplier_gst_registrations`):** Legal entity name, GSTIN, state code, effective registration dates, and statutory series configuration.
4. **Customer GST Registration (`customer_gst_registrations`):** B2B vs. B2C classification, buyer GSTIN, verification status, and state code.
5. **Actual Service Tax Treatment (`gst_tax_policies`):** CA-approved SAC/HSN code, `tax_treatment` category, GST rate %, inclusive/exclusive mode, and effective dates.

### 7.2 Distinct Zero-Tax & Bill of Supply Categories

Zero-tax transactions are **not** all the same under GST law. `gst_tax_policies` must model distinct CA-approved `tax_treatment` reasons without inventing classifications:

| `tax_treatment` | Legal Meaning (CA-Confirmed) | Statutory Document Requirement | Tax Display Behaviour | Configuration Dependency |
|---|---|---|---|---|
| `taxable` | Standard taxable supply under GST | `tax_invoice` (or `gst_receipt_voucher` for qualifying advances) | Full CGST+SGST or IGST rate & breakup | CA-approved rate %, SAC/HSN, `supplier_gst_registration` |
| `exempt` | Supply exempt by GST notification | `bill_of_supply` (if supplier is GST-registered; CA to confirm) | ₹0 tax; explicit "Exempt Supply" basis | CA-confirmed exemption notification & SAC/HSN |
| `nil_rated` | Supply attracting 0% GST rate in tariff | `bill_of_supply` (CA to confirm) | ₹0 tax; explicit "Nil-Rated Supply" basis | CA-confirmed tariff classification & SAC/HSN |
| `non_gst` | Supply outside GST ambit | Commercial `standard_service_bill` or non-GST note per CA rule | No GST breakup; explicit "Non-GST" basis | CA confirmation of non-GST applicability |
| `composition_supply` | Supplier registered under Composition Scheme | `bill_of_supply` (mandatory legend: "Composition taxable person, not eligible to collect tax") | ₹0 tax; no tax collection | Supplier registration type = `composition` (CA-confirmed) |
| `other_statutory` | Other CA-specified statutory treatment | As configured in CA-approved rule | As configured in CA-approved rule | Explicit CA policy entry |

> [!NOTE]
> **Technical Proposal vs. Legal Requirement:** The five-way separation, schema columns, and fail-closed `409` guards are **technical design proposals**. Which `tax_treatment` applies to DCC, car washing, detailing, or solar services, and whether a specific scenario requires a `tax_invoice`, `bill_of_supply`, `gst_receipt_voucher`, or `standard_service_bill`, are **legal requirements that require explicit CA confirmation**.

### 7.3 Document-Specific GST Validation Matrix & Fail-Closed Rules

Each statutory document type is validated against its own specific requirements rather than a single generic taxable-invoice checklist:

| Statutory Document Type | Supplier Registration Data | Customer / Recipient Data | Tax-Policy Fields & Rate Treatment | Parent / Payment / Refund Linkage | CA-Approved Applicability & Fail-Closed Behaviour |
|---|---|---|---|---|---|
| `tax_invoice` | Active `supplier_gst_registration_id` (GSTIN, legal name, state code) | B2C allowed; if B2B, active/valid `customer_gst_registration_id` (`409 BUYER_GSTIN_INVALID` if `inactive_cancelled` or `verification_failed`), `place_of_supply_state_code` | `tax_treatment = 'taxable'`, SAC/HSN, **rate % required**, inclusive/exclusive mode, effective dates | Booking/contract milestone (`409 DUPLICATE_REVENUE_DOCUMENT` if already billed) | Requires active D-12 taxable policy + active series (`409 TAX_POLICY_INCOMPLETE`, `409 BILLING_SERIES_NOT_CONFIGURED`) |
| `bill_of_supply` | Active `supplier_gst_registration_id` (GSTIN/composition status, state code) | Customer ID; optional buyer GSTIN/state code | `tax_treatment` in (`exempt`, `nil_rated`, `composition_supply`, `other_statutory`), SAC/HSN if required by CA rule; **tax rate explicitly ₹0 / zero-tax** (never blocked for lacking a taxable rate %) | Booking/contract milestone (`409 DUPLICATE_REVENUE_DOCUMENT` if already billed) | Requires CA-confirmed zero-tax `tax_treatment` policy + active series (`409 TAX_POLICY_INCOMPLETE`, `409 BILLING_SERIES_NOT_CONFIGURED`) |
| `credit_note` | Inherited/verified from `parent_document_id` `supplier_gst_registration_id` | Inherited from parent document | **Inherited from parent document** (`taxable` rate or ₹0 `bill_of_supply` basis); cannot exceed remaining uncredited parent value | **Required:** `parent_document_id` (`tax_invoice` or `bill_of_supply` in `issued` status) (`409 PARENT_DOCUMENT_REQUIRED`) | Requires CA-approved CN rules & active CN series (`409 TAX_POLICY_INCOMPLETE`, `409 BILLING_SERIES_NOT_CONFIGURED`) |
| `debit_note` | Inherited/verified from `parent_document_id` `supplier_gst_registration_id` | Inherited from parent document | **Inherited or CA-approved adjustment rate** matching parent document basis | **Required:** `parent_document_id` (`tax_invoice` or `bill_of_supply` in `issued` status) (`409 PARENT_DOCUMENT_REQUIRED`) | Requires CA-approved DN rules & active DN series (`409 TAX_POLICY_INCOMPLETE`, `409 BILLING_SERIES_NOT_CONFIGURED`) |
| `gst_receipt_voucher` | Active `supplier_gst_registration_id` | Customer ID, `place_of_supply_state_code`, optional buyer GSTIN | CA-approved advance tax policy (`tax_treatment`, SAC/HSN, rate % if taxable advance, or ₹0 if exempt—CA confirmation pending) | **Required:** confirmed `payment_id` (`409 PAYMENT_LINK_REQUIRED`) + booking/contract reference | **Fail-closed** unless CA-approved advance-payment statutory trigger is active (`409 TAX_POLICY_INCOMPLETE`, `409 STATUTORY_APPLICABILITY_UNCONFIRMED`) |
| `gst_refund_voucher` | Inherited from `parent_document_id` (`gst_receipt_voucher`) | Inherited from original `gst_receipt_voucher` | **Inherited from linked `gst_receipt_voucher`** | **Required:** `refund_request_id` (`409 REFUND_LINK_REQUIRED`), `payment_id`, and `parent_document_id` (`gst_receipt_voucher` with no subsequent `tax_invoice`) | **Fail-closed** unless CA-approved refund-voucher rule & active series are configured (`409 TAX_POLICY_INCOMPLETE`, `409 BILLING_SERIES_NOT_CONFIGURED`) |

**Cross-Cutting Fail-Closed Controls:**
- **Standard Service Bill Cannot Bypass Mandatory Statutory Documents:** Once a Business Unit / Supplier is configured as GST-registered and a service/transaction is marked `statutory_invoice_required = true` in CA-approved config, attempting to issue a `standard_service_bill` **must be rejected** with `409 STATUTORY_DOCUMENT_REQUIRED`.
- **Ordinary Payment Receipt Never Substitutes for Statutory Vouchers:** `payment_receipt` (`payments.receipt_number`) is strictly payment evidence and never satisfies a legal requirement for `gst_receipt_voucher` or `gst_refund_voucher`.
- **Server-Side Calculation Only:** Frontend never computes or submits authoritative tax amounts, rates, or totals; backend computes all line taxes, CGST/SGST vs. IGST split, and round-off from persisted policies.

---

## 8. Admin User Journeys & Screen-Level Requirements

Design principle: **Simple, business-friendly language; zero technical/GST-jargon overload.**

1. **Customer Master — GSTIN Entry, Lookup & Multi-GSTIN Management (`CustomerFormDialog.jsx` & `CustomerProfileDrawer.jsx`):**
   - Optional "Business / GST Details" section in Customer Create/Edit and a dedicated **GST Registrations** card in Customer Profile.
   - Operator enters 15-character GSTIN → clicks **"Verify GSTIN"**.
   - System displays a side-by-side **Review Card** (Legal Name, Trade Name, State, Principal Place of Business, Status badge) with a **"Save GST Profile"** action. Never silently overwrites existing customer name/address.
   - If provider is unavailable, show clear message + **"Open GST Portal"** external link + optional manual check note.
   - Support adding multiple GSTINs (e.g., UP, Delhi), marking one as **Default for Billing**, and deactivating old GSTINs without losing history.
2. **Billing / Invoice Creation (`FinancePage.jsx` & Booking/Contract Billing Modal):**
   - Operator selects **Document Type** (`Standard Service Bill` vs. `GST Tax Invoice` vs. `Bill of Supply`) with clear plain-English helper text.
   - If statutory GST config is incomplete (D-12), show a clear **Amber/Red Compliance Banner** ("GST billing is not yet configured for this Business Unit — contact Finance/CA") and disable `GST Tax Invoice` issuance.
   - If customer has multiple GSTINs, show a **Billing GSTIN Selector** (defaulting to the customer's default active GSTIN, or "Unregistered / B2C").
   - Show live server-calculated preview (Taxable Value, CGST/SGST or IGST, Total) before confirming **Issue Document**.
3. **Document Register & History (`FinancePage.jsx` → "Billing Documents" Tab):**
   - Unified searchable register across Standard Service Bills, Commercial Adjustment Notes, GST Tax Invoices, Bills of Supply, Credit/Debit Notes, Ordinary Payment Receipts, GST Receipt Vouchers, and GST Refund Vouchers.
   - Filters: Document Type, Document Status, Settlement Status, Business Unit, Financial Year, Customer, Date Range, Search by Number.
   - **Document Detail Drawer & Partial Settlement Timeline:** Shows immutable `seller_snapshot` and buyer snapshot, line items with item/overall discounts, customer-visible notes, Admin-only internal notes (separated visually), original bill amount, total discounts, amount paid, outstanding balance, settlement status, each partial payment entry separately with dates, payment reversals/corrections, linked Credit/Debit Notes and Commercial Adjustment Notes, write-offs, and a chronological settlement timeline. Auto-refreshes via query invalidation (`documents`, `payments`, `receivables`) immediately after payment verification or allocation.
   - **Receiving Account & Payment Mode Attribution:** Every confirmed payment records and displays **payment mode** (`Cash`, `UPI`, `Bank Transfer`, `Netbanking`) separately from **receiving account** (`receiving_accounts`: account/bank name, UTR/reference number, payment date, amount, verification status, verified by), supporting multiple receiving accounts and account-wise payment reports (without any payment gateway).
   - **Print Preview & PDF Download:** Toolbar offers A4 / A5 selector, Print Preview modal, Download PDF, and Browser Print—all powered by the same server-rendered template.
4. **One-Time Billing Series Setup & Branding (`FinancePage.jsx` → "Billing Settings" Tab):**
   - **Billing Branding Configuration:** Authorized Admins configure CWP logo, business contact/footer text, and default A4/A5 paper size (never hardcoded in frontend).
   - **One-Time Billing Series Setup:** Plain-English guided setup for authorized Admins (no raw database terminology):
     1. Open **Billing Settings**.
     2. Select **Document Type** (`Standard Service Bill`, `Commercial Adjustment Note`, `GST Tax Invoice`, `Bill of Supply`, `Credit Note`, `Debit Note`, `GST Receipt Voucher`, `GST Refund Voucher`).
     3. Select applicable **Business Unit** (for Standard Service Bills) or **Supplier GST Registration** (for statutory GST documents).
     4. Enter **Prefix** (e.g., `CWP/SB/`) and **Starting Serial** (e.g., `1001`) + optional padding/range.
     5. Preview the **First Generated Number** (e.g., `CWP/SB/1001`) and next expected number (`CWP/SB/1002`).
     6. Review series scope and **Financial Year** (`1 April – 31 March`).
     7. **Confirm and Activate** (statutory series remain blocked until D-12 and CA-approved configuration are complete).
     8. View **Read-Only Active Series Details** and next expected serial once active.
   - UI clearly distinguishes six status badges: `Not configured`, `Draft configuration`, `Active`, `Exhausted`, `Closed financial year`, and `Superseded configuration`.
5. **End-to-End 18-Step Admin Billing Workflow:**
   1. Select customer → 2. Select booking, contract, or billing reference → 3. Select document type → 4. Add products/services (or permitted manual items) → 5. Enter quantity & unit price → 6. Apply item-wise and/or overall discount → 7. Add customer-visible notes → 8. Add internal Admin-only notes → 9. Review server-calculated totals & compliance warnings → 10. Preview bill (A4/A5) → 11. Save draft (editable) or issue document (immutable) → 12. Print or download PDF → 13. Record payment → 14. Select payment mode & receiving account separately → 15. Verify payment (atomically projects 1:1 `payment_receipt`) → 16. Allocate payment to the bill → 17. View partial/full settlement & updated outstanding balance → 18. View complete document, settlement, and audit history.

---

## 9. API Contract Proposals (`/api/v1/*`)

All endpoints enforce D-17 RBAC, BU/City scope, `X-CSRF-Token` on mutations, and `Idempotency-Key` on financial writes.

### 9.1 GSTIN Lookup & Customer GST Profile (`/api/v1/crm/*`)

| Method & Path | Purpose | Key Request / Response & Error Codes |
|---|---|---|
| `POST /api/v1/crm/gstin/lookup` | Validate format/checksum & fetch GSTIN details via provider | Req: `{ gstin, forceRefresh? }` → Res: `{ gstin, normalizedStatus, registrationStatusRaw, legalName, tradeName, stateCode, stateName, principalPlaceOfBusiness, constitutionOfBusiness, registrationDate, jurisdictionInfo, providerName, providerRefId, cached }` · Errors: `400 INVALID_GSTIN_FORMAT`, `429 RATE_LIMITED`, `503 GSTIN_PROVIDER_UNAVAILABLE` |
| `GET /api/v1/crm/customers/:id/gst-registrations` | List all active & historical GSTINs for a customer | Res: `{ registrations: [...] }` |
| `POST /api/v1/crm/customers/:id/gst-registrations` | Save reviewed GSTIN profile for customer | Req: `{ gstin, legalName, tradeName, stateCode, principalPlaceOfBusiness, isDefault?, verificationLogId? }` → `201` / `409 DUPLICATE_ACTIVE_GSTIN` |
| `PATCH /api/v1/crm/customers/:id/gst-registrations/:regId` | Set default or deactivate (never hard-delete) | Req: `{ isDefault?, isActive?, deactivationReason? }` |

### 9.2 Billing Documents, Series Setup & Tax Policy (`/api/v1/finance/*`)

**Idempotency & Atomicity Contract:**
- **Required Header/Field:** `Idempotency-Key` (header or body `idempotencyKey`) is **mandatory** on all state-mutating issuance, cancellation, adjustment, and series-supersession endpoints (`POST /documents` when `mode='issue'`, `POST /documents/:id/issue`, `POST /documents/:id/cancel`, `POST /documents/:id/credit-note`, `POST /documents/:id/debit-note`, `POST /series/:id/supersede`).
- **Key Scoping:** Scoped by `(operation_name, scope_id, idempotency_key)` where `scope_id` is `business_unit_id` (or `supplier_gst_registration_id` for statutory series ops).
- **Concurrent Duplicate Handling:** Backed by a `UNIQUE` database constraint on the scoped key. Concurrent requests with the same key serialize on the key check/insert *before* acquiring the sequence lock; the second request returns the original committed response (`200`/`201`, `idempotentReplay: true`) **without** touching `billing_number_series` or consuming a second serial number.
- **Atomic Issuance & Payment Receipt Projection:** Sequence allocation, `billing_documents` insert/update, `invoice_lines` insert, and `financial_ledger_entries` posting execute inside one PostgreSQL `BEGIN ... COMMIT` transaction. Likewise, confirming a payment (`POST /api/v1/finance/payments/:id/verify` or direct confirmed payment) atomically projects the 1:1 `payment_receipt` into `billing_documents` in the same transaction; duplicate projection attempts fail closed with `409 DUPLICATE_PAYMENT_RECEIPT` (or return idempotent replay if same `Idempotency-Key`).
- **Series Activation & Supersession Race Handling:** `POST /api/v1/finance/series/:id/activate` and `POST /api/v1/finance/series/:id/supersede` acquire row locks (`SELECT ... FOR UPDATE`) on existing series for `(doc_type, scope_type, scope_id, financial_year)`. Re-activating the *same* already-active series returns idempotent `200 { series, idempotentReplay: true }`; concurrent activation of a *different* series for the same key returns `409 ACTIVE_SERIES_ALREADY_EXISTS`; concurrent supersede/activate races return `409 SERIES_RACE_CONFLICT` / `409 INVALID_SERIES_STATE`.

| Method & Path | Purpose | Complete Request / Response & Error Codes |
|---|---|---|
| `POST /api/v1/finance/payments` | Record a new manual payment (mode, `receivingAccountId`, UTR/ref, date, amount; `pending_verification` or `confirmed` per role) | Req: `{ businessUnitId, customerId, bookingId?, contractId?, paymentMode: 'cash'\|'upi'\|'netbanking'\|'bank_transfer', receivingAccountId, amount, paymentDate, referenceNo?, notes?, idempotencyKey }` → `201 { payment, receiptDocument? }` · Errors: `400 VALIDATION_ERROR`, `409 INACTIVE_RECEIVING_ACCOUNT`, `409 DUPLICATE_PAYMENT_RECEIPT`, `403 SCOPE_FORBIDDEN` (requires `finance.payment.record`, BU-scoped) |
| `POST /api/v1/finance/payments/:id/verify` | Confirm or reject a pending payment; atomically projects 1:1 `payment_receipt` on confirmation | Req: `{ decision: 'confirm'\|'reject', reason?, idempotencyKey }` → `200 { payment, receiptDocument?, idempotentReplay? }` · Errors: `409 INVALID_PAYMENT_STATE`, `409 DUPLICATE_PAYMENT_RECEIPT`, `500 RECEIPT_PROJECTION_FAILED` (rolls back confirmation) |
| `POST /api/v1/finance/payments/:id/allocate` | Allocate a confirmed payment (full or partial) to one or multiple eligible documents | Req: `{ allocations: [{ documentId, amount }], idempotencyKey }` → `200 { payment, allocations, updatedDocuments, idempotentReplay? }` · Errors: `400 DUPLICATE_DOCUMENT_IN_REQUEST`, `409 PAYMENT_NOT_CONFIRMED`, `409 INSUFFICIENT_UNALLOCATED_BALANCE`, `409 EXCEEDS_DOCUMENT_OUTSTANDING`, `409 INVALID_DOCUMENT_STATE`, `409 CURRENCY_MISMATCH` (requires `finance.payment.record`, `FOR UPDATE` on payment & documents ordered by `id ASC`) |
| `POST /api/v1/finance/allocations/:id/reverse` | Reverse an existing payment allocation (preserves original payment & allocation history) | Req: `{ reason, idempotencyKey }` → `200 { reversal, payment, updatedDocument, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `409 ALREADY_REVERSED`, `403 SCOPE_FORBIDDEN` (requires `finance.allocation.reverse`) |
| `POST /api/v1/finance/payments/:id/reverse` | Reverse/correct a confirmed payment via append-only `payment_correction_events` (original `payments` row remains immutable; active allocations must be reversed separately first) | Req: `{ eventType: 'false_confirmation_reversal'\|'bank_upi_bounce'\|'data_entry_reversal'\|'account_reclassification'\|'date_correction', effectiveReceivingAccountId?, effectivePaymentDate?, reason, idempotencyKey }` → `200 { payment, correctionEvent, effectiveProjection, receiptDocument, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `409 ACTIVE_ALLOCATIONS_EXIST`, `409 INVALID_PAYMENT_STATE` (requires `finance.payment.reverse`) |
| `GET /api/v1/finance/payments` | List payment history with receiving account, mode, verification status & allocation summary | Query: `businessUnitId, customerId, receivingAccountId, paymentMode, verificationStatus, fromDate, toDate, limit, offset` → `200 { payments, total }` (requires `finance.ar.view`, BU-scoped) |
| `GET /api/v1/finance/payments/:id` | Get single payment with verification events, correction events & allocations | `200 { payment, verificationEvents, correctionEvents, allocations, receiptDocument }` · Errors: `404 PAYMENT_NOT_FOUND`, `403 SCOPE_FORBIDDEN` |
| `GET /api/v1/finance/reports/receiving-accounts` | Account-wise payment report (totals by `receiving_account_id`, mode & verification status; includes deactivated accounts with historical payments) | Query: `businessUnitId, fromDate, toDate, includeInactiveAccounts?` → `200 { accounts: [{ receivingAccountId, name, accountType, isActive, confirmedTotal, pendingTotal, reversedTotal, transactionCount }] }` (requires `finance.ar.view`) |
| `GET /api/v1/finance/documents` | Search central Document Register | Query: `docType, documentStatus, settlementStatus, businessUnitId, financialYear, customerId, search, limit, offset` → `200 { documents, total, pagination }` |
| `GET /api/v1/finance/documents/:id` | Get immutable document detail + allocations + linked notes | `200 { document, lines, allocations, linkedDocuments }` · Errors: `404 DOCUMENT_NOT_FOUND`, `403 SCOPE_FORBIDDEN` |
| `POST /api/v1/finance/documents/preview` | Server-side calculation & compliance check (no side effects, no serial consumed) | Req: `{ docType, businessUnitId, customerId, customerGstRegistrationId?, bookingId?, contractId?, lines: [{ description, quantity, unitPrice, discountAmount?, sacHsnCode? }] }` → `200 { eligible, blockers[], warnings[], applicableSeriesId, taxTreatment, computedTotals }` |
| `POST /api/v1/finance/documents` | Create draft or directly issue a document (`standard_service_bill`, `tax_invoice`, `bill_of_supply`, `gst_receipt_voucher`, `gst_refund_voucher`) | Req: `{ mode: 'draft'\|'issue', docType, businessUnitId, cityId?, customerId, customerGstRegistrationId?, bookingId?, contractId?, paymentId?, refundRequestId?, parentDocumentId?, issueDate?, dueDate?, overallDiscount?: { type, value }, customerNotes?, internalNotes?, paperSizeDefault?, lines, idempotencyKey? }` (key required if `mode='issue'`) → `201 { document, lines, idempotentReplay? }` · Errors: `400 VALIDATION_ERROR`, `409 BILLING_SERIES_NOT_CONFIGURED`, `409 BILLING_SERIES_EXHAUSTED`, `409 TAX_POLICY_INCOMPLETE`, `409 STATUTORY_DOCUMENT_REQUIRED`, `409 STATUTORY_APPLICABILITY_UNCONFIRMED`, `409 DUPLICATE_REVENUE_DOCUMENT`, `409 BUYER_GSTIN_INVALID`, `409 PAYMENT_LINK_REQUIRED`, `409 REFUND_LINK_REQUIRED` |
| `PATCH /api/v1/finance/documents/:id` | Edit an existing `draft` document (lines, discounts, customer/GSTIN, due date, notes) | Req: `{ version, customerId?, customerGstRegistrationId?, dueDate?, overallDiscount?, customerNotes?, internalNotes?, lines? }` → `200 { document, lines }` · Errors: `409 INVALID_DOCUMENT_STATE` (if not `draft`), `409 CONCURRENT_MODIFICATION` (stale `version`), `400 VALIDATION_ERROR` |
| `GET /api/v1/finance/documents/:id/render` | Admin print-preview HTML or downloadable PDF in A4/A5 (`internal_notes` excluded on customer output; `Cache-Control: no-store, private`) | Query: `format=pdf\|html`, `paper=A4\|A5` → `200` (`application/pdf` or `text/html`) · Errors: `404 DOCUMENT_NOT_FOUND`, `403 SCOPE_FORBIDDEN`, `410 DOWNLOAD_LINK_EXPIRED` (requires `finance.ar.view` + BU/City scope; audited) |
| `GET /api/v1/finance/my/documents/:id/render` | Customer-scoped PDF/HTML render (`internal_notes` strictly stripped; `Cache-Control: no-store, private`) | Query: `format=pdf\|html`, `paper=A4\|A5` → `200` · Errors: `403 SCOPE_FORBIDDEN` (if `customer_id !== scope.customerId`), `404 DOCUMENT_NOT_FOUND` (requires `portal.self.read`; audited) |
| `POST /api/v1/finance/documents/:id/discount-approval` | Request (`finance.discount.apply`), approve, or reject (`finance.discount.approve`) an exceptional discount on a `draft` (self-approval blocked) | Req: `{ action: 'request'\|'approve'\|'reject', reason?, idempotencyKey }` → `200 { document, approvalEvent }` · Errors: `403 SELF_APPROVAL_FORBIDDEN`, `403 SCOPE_FORBIDDEN`, `409 DISCOUNT_POLICY_NOT_CONFIGURED`, `409 INVALID_DOCUMENT_STATE` |
| `GET /api/v1/finance/branding-settings` | Read canonical `billing_branding_settings` for a Legal Entity or BU (returns fallback defaults or `404 BRANDING_NOT_CONFIGURED` when absent) | Query: `supplierGstRegistrationId?, businessUnitId?` → `200 { settings, source: 'legal_entity'\|'business_unit'\|'fallback' }` · Errors: `404 BRANDING_NOT_CONFIGURED`, `403 SCOPE_FORBIDDEN` (requires `finance.ar.view`) |
| `PUT /api/v1/finance/branding-settings` | Update canonical `billing_branding_settings` (optimistic `expectedVersion`, `Idempotency-Key`, audited `before_state`/`after_state`) | Req: `{ expectedVersion?, supplierGstRegistrationId?, businessUnitId?, logoAssetUrl, brandName, brandTagline?, contactInfo?, footerNotes?, termsText?, defaultPaperSize: 'A4'\|'A5', idempotencyKey }` → `200 { settings }` · Errors: `409 CONCURRENT_MODIFICATION`, `403 SCOPE_FORBIDDEN` (requires `finance.branding.manage`) |
| `POST /api/v1/finance/documents/:id/issue` | Issue an existing `draft` (requires `expectedVersion`; allocates monotonic FY serial & freezes `seller_snapshot` + `branding_snapshot` atomically) | Req: `{ expectedVersion, issueDate?, dueDate?, idempotencyKey }` → `200 { document, idempotentReplay? }` · Errors: `409 CONCURRENT_MODIFICATION` (stale `expectedVersion`), `409 DISCOUNT_APPROVAL_REQUIRED`, `409 DISCOUNT_APPROVAL_REJECTED`, `409 INVALID_DOCUMENT_STATE`, `409 BILLING_SERIES_NOT_CONFIGURED`, `409 BILLING_SERIES_EXHAUSTED`, `409 TAX_POLICY_INCOMPLETE` |
| `POST /api/v1/finance/documents/:id/cancel` | Cancel an `issued` document (retires serial permanently, reverses unallocated receivable) | Req: `{ reason, idempotencyKey }` → `200 { document, auditEventId, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `409 ALLOCATED_PAYMENTS_EXIST`, `409 CANCELLATION_WINDOW_EXPIRED`, `409 INVALID_DOCUMENT_STATE` |
| `POST /api/v1/finance/documents/:id/credit-note` | Issue a linked statutory Credit Note against an `issued` `tax_invoice` or `bill_of_supply` | Req: `{ reason, lines: [{ description, quantity, unitPrice, discountAmount? }], issueDate?, idempotencyKey }` → `201 { creditNote, parentDocument, idempotentReplay? }` · Errors: `409 PARENT_DOCUMENT_REQUIRED`, `409 CREDIT_EXCEEDS_PARENT_BALANCE`, `409 BILLING_SERIES_NOT_CONFIGURED`, `409 TAX_POLICY_INCOMPLETE` (requires `finance.invoice.statutory.issue`) |
| `POST /api/v1/finance/documents/:id/debit-note` | Issue a linked statutory Debit Note against an `issued` `tax_invoice` or `bill_of_supply` | Req: `{ reason, lines: [{ description, quantity, unitPrice, discountAmount? }], issueDate?, idempotencyKey }` → `201 { debitNote, parentDocument, idempotentReplay? }` · Errors: `409 PARENT_DOCUMENT_REQUIRED`, `409 BILLING_SERIES_NOT_CONFIGURED`, `409 TAX_POLICY_INCOMPLETE` (requires `finance.invoice.statutory.issue`) |
| `POST /api/v1/finance/documents/:id/commercial-adjustment` | Issue a BU-scoped `commercial_adjustment_note` against an `issued` `standard_service_bill` (non-statutory, ₹0 GST) | Req: `{ direction: 'credit'\|'debit', reason, lines: [{ description, quantity, unitPrice }], issueDate?, idempotencyKey }` → `201 { adjustmentDocument, parentDocument, idempotentReplay? }` · Errors: `409 PARENT_DOCUMENT_REQUIRED`, `409 CREDIT_EXCEEDS_PARENT_BALANCE`, `409 BILLING_SERIES_NOT_CONFIGURED` (requires `finance.bill.standard.issue`) |
| `GET /api/v1/finance/series` | List billing number series by scope, FY, and status | Query: `docType, scopeType, scopeId, financialYear, status` → `200 { series: [...] }` |
| `POST /api/v1/finance/series` | Create `draft` series configuration & preview first generated number | Req: `{ docType, scopeType, scopeId, financialYear, prefix, startingSerial, paddingWidth?, maxSerial? }` → `201 { series, firstGeneratedPreview, nextGeneratedPreview }` · Errors: `400 INVALID_SERIES_CONFIG`, `409 SERIES_OVERLAP_DETECTED` |
| `POST /api/v1/finance/series/:id/activate` | Explicitly activate a `draft` series (idempotent for same series; serialized against concurrent activations) | Req: `{}` → `200 { series, idempotentReplay? }` · Errors: `409 ACTIVE_SERIES_ALREADY_EXISTS`, `409 SERIES_OVERLAP_DETECTED`, `409 BILLING_SERIES_FY_CLOSED`, `409 TAX_POLICY_INCOMPLETE` (for statutory series) |
| `POST /api/v1/finance/series/:id/supersede` | Controlled post-activation replacement of an `active` series (serialized via `FOR UPDATE`) | Req: `{ reason, replacementPrefix, replacementStartingSerial, paddingWidth?, maxSerial?, idempotencyKey }` → `200 { supersededSeries, newSeries, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `409 SERIES_OVERLAP_DETECTED`, `409 SERIES_RACE_CONFLICT`, `409 INVALID_SERIES_STATE` |
| `GET /api/v1/finance/supplier-registrations` | List supplier legal entities / GSTINs & series status | Query: `businessUnitId?, isActive?` → `200 { registrations: [...] }` (filtered by authorized BU) |
| `POST /api/v1/finance/supplier-registrations` | Configure supplier legal entity, GSTIN, state code & effective dates | Req: `{ businessUnitIds: [], legalEntityName, gstin, stateCode, registrationType: 'regular'\|'composition', effectiveFrom, effectiveTo? }` → `201 { registration }` · Errors: `400 INVALID_GSTIN_FORMAT`, `403 SCOPE_FORBIDDEN` (requires `finance.gst.policy.manage`) |

---

## 10. RBAC & Audit Requirements

### 10.1 Complete Role Permissions Matrix (Extending D-17 in `orgScopeService.js`)

Unresolved role expansions beyond `superadmin` / existing D-17 assignments are marked **`OWNER DECISION REQUIRED`** and **fail closed (`403 FORBIDDEN`)** until explicitly approved by the Owner.

| Permission | Authorized Roles & Scope | Self-Approval Allowed? | Reason Mandatory? | Audit Event Mandatory? | Governance Status |
|---|---|---|---|---|---|
| `crm.gstin.lookup` | `superadmin` (Global), `finance_admin` (BU), `business_unit_admin` (BU), `city_manager` (City) | N/A | No | Yes (`gstin_verification_logs`) | Proposed |
| `crm.gstin.manage` | `superadmin` (Global), `finance_admin` (BU), `business_unit_admin` (BU) | N/A | Yes (on deactivation) | Yes | Proposed |
| `finance.ar.view` | `superadmin` (Global), `finance_admin` (BU); `business_unit_admin` / `city_manager` (`OWNER DECISION REQUIRED`) | N/A | No | Yes (on render/download) | D-17 + Proposed |
| `finance.payment.record` | `superadmin` (Global), `finance_admin` (BU); other roles `OWNER DECISION REQUIRED` | N/A | No | Yes | D-17 (`payments`) |
| `finance.payment.verify` | `superadmin` (Global), `finance_admin` (BU) | No | Yes (on reject) | Yes (`payment_verification_events`) | Proposed (`OWNER DECISION REQUIRED` for non-finance) |
| `finance.payment.reverse` | `superadmin` (Global), `finance_admin` (BU) | N/A | Yes | Yes (`payment_correction_events` + `audit_logs`) | Proposed |
| `finance.allocation.reverse` | `superadmin` (Global), `finance_admin` (BU) | N/A | Yes | Yes | D-17 + Proposed |
| `finance.bill.draft.edit` | `superadmin` (Global), `finance_admin` (BU); `business_unit_admin` / `city_manager` (`OWNER DECISION REQUIRED`) | N/A | No | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.bill.standard.issue` | `superadmin` (Global), `finance_admin` (BU); `business_unit_admin` / `city_manager` (`OWNER DECISION REQUIRED`) | N/A | No | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.discount.apply` | `superadmin` (Global); `finance_admin` / `business_unit_admin` (`OWNER DECISION REQUIRED` for caps) | N/A | No (Yes on override) | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.discount.approve` | `superadmin` (Global), `finance_admin` (BU) (`OWNER DECISION REQUIRED` for hierarchy) | **No** (`403 SELF_APPROVAL_FORBIDDEN`) | Yes (on reject) | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.invoice.statutory.issue` | `superadmin` (Global), `finance_admin` (BU) | N/A | No (Yes for CN/DN) | Yes | Proposed |
| `finance.invoice.cancel` | `superadmin` (Global), `finance_admin` (BU) | N/A | Yes | Yes | Proposed |
| `finance.series.manage` | `superadmin` (Global: Standard + Statutory), `finance_admin` (BU: Standard Bill only; Statutory denied) | N/A | Yes (on `supersede`) | Yes | Proposed |
| `finance.branding.manage` | `superadmin` (Global); `finance_admin` (`OWNER DECISION REQUIRED`) | N/A | No | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.gst.policy.manage` | `superadmin` (Global); `finance_admin` view-only | N/A | No | Yes | D-17 |

- **BU/City/Zone Isolation:** Every query and mutation validates `scope` via `orgScopeService.assertBusinessUnitAccess()` / `assertCityAccess()`.
- **Immutability & Audit:** DB triggers (`fn_prevent_payments_mutation`, `prevent_audit_logs_mutation`, plus new `fn_prevent_issued_billing_doc_mutation` and `fn_prevent_active_series_mutation`) enforce immutability at the database layer. Every lookup, GSTIN save/deactivation, series creation/activation/supersession, draft issuance, and cancellation writes to `audit_logs` with `before_state`, `after_state`, `changed_by`, and `ip_address`.
- **Idempotency:** All write endpoints require/support `idempotency_key` (unique constraint in PG) to prevent duplicate invoices or duplicate serial numbers on network retries.

---

## 11. Testing Strategy

1. **Unit & Domain Logic Tests:**
   - GSTIN format + mod-36 checksum validation (valid, bad length, bad state code, bad check digit).
   - GST calculation engine: CGST+SGST (intra-state) vs. IGST (inter-state), inclusive vs. exclusive, paise vs. nearest-rupee rounding.
   - Fail-closed D-12 checks: `409 TAX_POLICY_INCOMPLETE` when any required field is missing; `409 STATUTORY_DOCUMENT_REQUIRED` when Standard Bill attempts to bypass mandatory statutory doc.
2. **PostgreSQL Integration & Concurrency Tests:**
   - Concurrent `issue` calls under `Promise.all` verify **sequential allocation and number accountability**: strictly monotonic allocation, zero duplicates under concurrency, zero number consumption on failed or rolled-back issuance, and permanent accountability of all issued and cancelled numbers in `billing_documents` per `supplier_gst_registration_id` (statutory) and `business_unit_id` (standard bill).
   - Concurrent duplicate `Idempotency-Key` requests return the original document (`idempotentReplay: true`) without touching `billing_number_series` or consuming a second serial number.
   - Independent lifecycle tests: verify `payment_allocations` transition `settlement_status` (`unpaid` → `partially_paid` → `paid`) without mutating `immutable_snapshot`, `total_amount`, or `document_status`; verify `issued` documents never transition to a mutated `corrected` state, and corrections issue separate linked `credit_note` / `debit_note` documents.
   - Document-specific GST validation & voucher separation tests: verify `bill_of_supply` is validated on its `tax_treatment` (never blocked for lacking a taxable rate %); verify `payment_receipt` (`series_id IS NULL`, numbered via `payments.receipt_number`) never substitutes for `gst_receipt_voucher`; verify `gst_receipt_voucher` / `gst_refund_voucher` fail closed without CA-approved rules and required payment/refund/parent linkages.
   - **Payment Receipt & Scoped Uniqueness Tests:**
     - Same `payments.receipt_number` across two separate Business Units succeeds without `billing_documents` collision (`(doc_type, numbering_scope_id, financial_year, document_number)`).
     - Duplicate `payment_receipt` projection for the same `payment_id` is blocked (`409 DUPLICATE_PAYMENT_RECEIPT`).
     - Simulated `payment_receipt` projection failure rolls back payment confirmation atomically (no confirmed payment without a register receipt).
   - **Cancellation & Settlement Edge-Case Tests (Proposed Only):**
     - Cancellation accounting invariant: `cancelled_amount = total_amount`, `outstanding_balance = 0`, `credited_amount = 0`, `total_amount = allocated_amount + credited_amount + written_off_amount + cancelled_amount + outstanding_balance` holds; original `immutable_snapshot` and `document_number` remain unchanged.
     - Cancelled document receivable/revenue/tax ledger reversals post compensating entries atomically without deleting original ledger entries.
     - Cancellation with active confirmed `payment_allocations` is blocked (`409 ALLOCATED_PAYMENTS_EXIST`).
     - Cancellation after payment allocation reversal succeeds atomically, preserving original payment, allocation, and document snapshots.
     - Payment allocation reversal after `paid` transitions `paid → partially_paid` or `unpaid` (or derived `overdue` if past `due_date`).
   - **Credit Note, Debit Note & Commercial Adjustment Tests (Proposed Only):**
     - Commercial adjustment (`commercial_adjustment_note`) against a `standard_service_bill` uses BU-scoped numbering (`tax_treatment = 'not_applicable'`, ₹0 GST) and never creates a statutory GST Credit/Debit Note.
     - Multiple partial Credit Notes against one parent document succeed up to remaining adjustable balance and block excess (`409 CREDIT_EXCEEDS_PARENT_BALANCE`).
     - Debit Note increases receivable and validates parent linkage without mutating parent `immutable_snapshot`.
     - Concurrent adjustment requests against the same parent serialize via `FOR UPDATE` without over-crediting.
   - **Payment Architecture, Immutability & Allocation Tests (Proposed Only):**
     - Payment correction (`payment_correction_events`) and receiving-account reclassification update `v_payments_effective` without mutating the original `payments` row or creating a second receipt.
     - Payment reversal with active allocations is blocked (`409 ACTIVE_ALLOCATIONS_EXIST`) until allocations are reversed separately.
     - Duplicate `documentId` in one allocation request is rejected (`400 DUPLICATE_DOCUMENT_IN_REQUEST`); concurrent allocations serialize via `FOR UPDATE` (`payments` then `billing_documents` ordered by `id ASC`); allocation reversal is idempotent (`Idempotency-Key` / `409 ALREADY_REVERSED`).
     - Payments received into different `receiving_accounts` are reported accurately per account; invoice `seller_snapshot.payment_instructions` differing from actual `payments.receiving_account_id` preserves both independently.
     - Deactivated `receiving_accounts` remain visible in historical payments and account-wise reports while blocked for new payment recording (`409 INACTIVE_RECEIVING_ACCOUNT`).
   - **RBAC, Branding, GSTIN Manual Status & Discount Tests (Proposed Only):**
     - RBAC denial (`403 FORBIDDEN`) for missing or unapproved (`OWNER DECISION REQUIRED`) permissions; `GET` (`finance.ar.view`) vs. `PUT` (`finance.branding.manage`) branding authorization and optimistic concurrency.
     - Manual GST Portal verification records `manual_portal_checked` with required evidence and is never represented as API-verified.
     - Discount approval permission separation (`finance.discount.apply` vs. `finance.discount.approve`), self-approval blocked (`403 SELF_APPROVAL_FORBIDDEN`), fail-closed `409 DISCOUNT_POLICY_NOT_CONFIGURED`, and draft modification invalidating prior approval.
   - **Rendering Security & Authorization Tests (Proposed Only):**
     - Customer cannot access another customer's document (`403 SCOPE_FORBIDDEN`); cross-BU Admin access denied (`403 SCOPE_FORBIDDEN`); possession of UUID alone never grants access.
     - `internal_notes` never appear in customer HTML, PDFs, print output, or `/api/v1/finance/my`; expired temporary download URLs denied (`403`/`410`); responses include `Cache-Control: no-store, private`.
   - **Draft Editing, Optimistic Concurrency & Branding Tests (Proposed Only):**
     - Two Admins editing the same draft: stale `version` rejected (`409 CONCURRENT_MODIFICATION`); concurrent line-item modifications preserve stable line IDs; preview reflects latest saved draft; `POST /documents/:id/issue` with stale `expectedVersion` rejected; issued document edits rejected (`409 INVALID_DOCUMENT_STATE`).
     - `billing_branding_settings` resolves Legal Entity → BU inheritance and missing-config fallback; A4/A5 selection and logo replacement work; updated branding never alters previously issued documents (`branding_snapshot` frozen).
     - Item-wise and overall discounts (fixed & percentage) allocate pro-rata without negative totals, excessive discounts, or GST rounding drift; multi-page PDFs repeat table headers and match Print Preview / Browser Print.
   - **Series Concurrency & Complete FY Rollover Tests:**
     - Concurrent activation of two draft series for the same `(doc_type, scope_type, scope_id, financial_year)` allows exactly one and rejects the other (`409 ACTIVE_SERIES_ALREADY_EXISTS`).
     - FY rollover tests cover active, exhausted, superseded, unused active, and past-FY draft series, plus new FY setup after an unused prior FY series (`409 BILLING_SERIES_FY_CLOSED` / `409 BILLING_SERIES_FY_MISMATCH`).
   - DB trigger rejects `UPDATE`/`DELETE` on immutable fields of `issued` documents.
   - Duplicate primary revenue document guard (`409 DUPLICATE_REVENUE_DOCUMENT`) on same booking/contract milestone.
3. **Provider & Failure Scenario Tests:**
   - Mocked GSP adapter: `Verified`, `Cancelled`, `Suspended`, `Verification Failed`, `429 Rate Limited`, `Timeout` → fallback to `lookup_unavailable` + manual portal guidance.
   - Verify no provider credentials leak in responses or logs.
4. **RBAC & Scope Isolation Tests:**
   - `city_manager` / `cleaner` / `customer` denied `finance.invoice.statutory.issue` and `finance.gst.policy.manage` (`403`).
   - Cross-BU access denied (`403 SCOPE_FORBIDDEN`).
5. **Browser E2E Tests (Playwright):**
   - Admin Customer GSTIN lookup → review card → save without overwriting customer name → set default GSTIN.
   - Admin Finance billing flow: One-Time Billing Series Setup (`CWP/SB/` + `1001` → `CWP/SB/1001`), Standard Bill issuance, and D-12 incomplete warning banner on GST Tax Invoice.

---

## 12. Phased Implementation Roadmap

| Phase | Scope | Key Deliverables |
|---|---|---|
| **Phase B1: Schema & Central Document Register** | Additive PG migrations | `supplier_gst_registrations`, `customer_gst_registrations`, `gstin_verification_logs`, `billing_documents` (or non-breaking evolution of `invoices`), unified `document_sequences` scope, immutability triggers. |
| **Phase B2: GSTIN Lookup & Customer Profile** | Backend + Admin CRM UI | Local checksum validator, `GstinProviderAdapter` (`manual_fallback` mode initially), `/api/v1/crm/gstin/*`, Customer GSTIN review/save & multi-GSTIN UI. |
| **Phase B3: One-Time Series Setup, Standard Bill & Rendering** | Commercial billing activation | `billing_number_series` setup/activation UI & APIs, `standard_service_bill` workflow, two-level discounts, notes, A4/A5 PDF/print rendering, branding settings, and unified Document Register tab in `FinancePage.jsx`. **CWP becomes independent primary billing system.** |
| **Phase B4: CA-Approved Tax Policy & Statutory GST Activation** | D-12 resolution + GSP integration | Seed CA-approved `gst_tax_policies` & `supplier_gst_registrations`, activate `tax_invoice` / `bill_of_supply` / `credit_note` / `debit_note`, connect paid GSP provider adapter. |

---

## 13. Dependencies on Owner & CA Decisions

Implementation of **Phase B4 (Statutory GST Issuance)** is blocked until the following decisions are confirmed in writing:

1. **D-12 (Tax Matrix):** Exact GST rate %, HSN/SAC codes, and taxability/exemption status for each CWP service line (DCC, one-time car wash, wash subscriptions, detailing/workshop, solar cleaning, solar AMC).
2. **Supplier GSTIN Structure:** Legal entity name(s), registered GSTIN(s), state code(s), and effective registration dates; confirmation of whether Varanasi and Noida share one legal entity/GSTIN or have separate registrations.
3. **Statutory Trigger Policy:** When a `tax_invoice` vs. `bill_of_supply` vs. `standard_service_bill` is legally required (e.g., B2B vs. B2C thresholds, advance receipt voucher rules under GST).
4. **Document Serial & Prefix Policy:** CA-approved complete document serial format (prefix + serial, within the statutory 16-character limit under GST Rule 46 where applicable; exact format and prefix policy subject to CA confirmation) per legal registration and document type.
5. **GSP Provider Selection:** Commercial approval of a GSP/API vendor for live GSTIN verification (deferred until needed).
6. **Statutory Series & Prefix Policy:** CA confirmation on whether `bill_of_supply`, `credit_note`, `debit_note`, `gst_receipt_voucher`, and `gst_refund_voucher` require separate statutory series or can share configured series per legal registration.

---

## 14. Risks, Unresolved Questions & Explicit Assumptions

- **Risks:**
  - *Premature GST activation:* Issuing `tax_invoice` with unverified rates or SAC codes creates statutory non-compliance; mitigated by keeping fail-closed `409 TAX_POLICY_INCOMPLETE` active until Phase B4 sign-off.
  - *Serial number gaps:* In-memory sequence allocation (currently in `gstInvoiceService.js`) risks duplicates/gaps on restart; mitigated by moving all sequence allocation into PostgreSQL transactions.
  - *Customer master corruption:* Blindly overwriting customer names/addresses from GSTIN lookup could corrupt operational contact/service-location data; mitigated by mandatory review-before-save into separate `customer_gst_registrations`.
- **Unresolved Questions:**
  - Should `city_manager` be permitted to issue `standard_service_bill` for their own city, or should all billing issuance remain restricted to `finance_admin` and `business_unit_admin`?
  - What default `padding_width` (e.g., `0` vs. `4`/`5`) should CWP recommend for `standard_service_bill` during one-time series setup?
- **Explicit Assumptions:**
  - All monetary values are in `INR` (`NUMERIC(12, 2)`), Indian Financial Year (`April 1 – March 31` in `Asia/Kolkata`).
  - Existing Node.js modular monolith (`server.js` + `routes/v1/*`) and Neon PostgreSQL remain the sole backend and database.
  - No payment gateway is included in this scope (remains in future Phase 15 / Workstream C).

---

## 15. Implementation Readiness Review

### 15.1 Resolved Design Issues (v1.1–v1.7)
- **Lifecycle Separation & Cancellation Invariant (v1.1, v1.3, v1.7):** Document validity (`draft`, `void_draft`, `issued`, `cancelled`) is strictly separated from payment settlement (`unpaid`, `partially_paid`, `paid`, `overdue` derived, `written_off`, `not_applicable`). Added `cancelled_amount` so `total_amount = allocated_amount + credited_amount + written_off_amount + cancelled_amount + outstanding_balance` holds on cancellation without mutating `immutable_snapshot` or falsifying `credited_amount`.
- **Payment Immutability, Allocation & Receipt Atomicity (v1.3–v1.7):** `payments` rows are strictly immutable; `effectiveReceivingAccountId` / `effectivePaymentDate` live only in `payment_correction_events` (`v_payments_effective`). Active allocations must be reversed separately before payment reversal (`409 ACTIVE_ALLOCATIONS_EXIST`), and concurrent allocations lock `payments` then `billing_documents` ordered by `id ASC`.
- **RBAC, Branding, GSTIN Manual Status & Commercial Adjustments (v1.6 & v1.7):** Completed full 16-permission RBAC matrix with fail-closed `OWNER DECISION REQUIRED` markers; split `GET` and `PUT /api/v1/finance/branding-settings` on `billing_branding_settings`; reconciled `manual_portal_checked` GSTIN status with required evidence; separated BU-scoped `commercial_adjustment_note` from statutory GST `credit_note`/`debit_note`.

> [!NOTE]
> **Governance Status:** This architecture specification remains **Proposed — Pending Owner & CA Review**. It must not be treated as authorization for implementation, DDL/migrations, or statutory GST activation until all items in §15.2 and §15.3 are signed off.

### 15.2 Remaining Owner Decisions
- Confirm **D-12** option (supply CA-verified GST matrix pre-cutover vs. launch with `standard_service_bill` only and defer `tax_invoice`).
- Confirm initial Standard Service Bill prefix and starting serial number for each Business Unit during Phase B3 setup.
- Confirm whether `city_manager` may issue `standard_service_bill` or if billing remains restricted to `finance_admin` and `business_unit_admin`.
- Confirm role-based item/overall discount % caps, monetary thresholds, approval hierarchy (`finance.discount.approve`), and write-off reversal policy.
- Approve CWP branding defaults (`billing_branding_settings`: logo asset, tagline, footer text, default A4/A5 paper size), `supplier_payment_instructions` display policy, and commercial GSP/API provider selection (manual GST Portal fallback works at zero cost initially).

### 15.3 Remaining CA Confirmations
- Service-wise `tax_treatment`, HSN/SAC codes, GST rates, and effective dates for DCC, one-time wash, subscriptions, detailing, and solar services.
- Supplier legal entity / GSTIN mapping across Varanasi, Noida, and future cities.
- Exact legal triggers for `tax_invoice`, `bill_of_supply`, `gst_receipt_voucher` (advance payments), `gst_refund_voucher`, and `credit_note`/`debit_note`.
- CA-approved statutory document serial format and prefixes (complete serial number within the statutory 16-character limit under GST Rule 46 where applicable) and whether each statutory document type requires an independent series.

### 15.4 Schema & API Changes Required in Future Phases
- **Schema (Additive PG Migrations):** `supplier_gst_registrations`, `customer_gst_registrations`, `gstin_verification_logs`, `billing_number_series`, `billing_branding_settings` (or extension of org settings), evolving `invoices` → `billing_documents` (adding nullable `series_id`, `document_status`, `settlement_status`, `tax_treatment`, `overall_discount_*`, `customer_notes`, `internal_notes`, `seller_snapshot`, `template_key`, `paper_size_default`, `version`) and `invoice_lines` (adding `item_code`, `uom`, `discount_*`, `tax_treatment`), generalizing `document_sequences` to support `supplier_gst_registration_id` scope, and adding `fn_prevent_issued_billing_doc_mutation` and `fn_prevent_active_series_mutation` triggers.
- **APIs (`/api/v1/*`):** `/api/v1/crm/gstin/lookup`, `/api/v1/crm/customers/:id/gst-registrations`, `/api/v1/finance/documents*` (incl. `PATCH /:id` draft edit and `GET /:id/render`), `/api/v1/finance/series*`, `/api/v1/finance/branding-settings`, and `/api/v1/finance/supplier-registrations`.

### 15.5 Unresolved Legal & Accounting Risks
- **Advance Payment GST Trigger Risk:** Under GST law, advances for services can trigger tax liability at receipt (`gst_receipt_voucher`); CWP must not enable advance statutory billing until CA confirms exact voucher rules.
- **Place-of-Supply & B2B/B2C Edge Cases:** Incorrect state-code determination (CGST+SGST vs. IGST) creates return-filing mismatches; server-side rules must remain fail-closed until CA sign-off.
- **Premature Series Activation Risk:** Activating a statutory GST series before CA-approved prefix/tax rules are finalized could cause non-compliant numbering; mitigated by gating statutory series activation behind complete D-12 configuration.
