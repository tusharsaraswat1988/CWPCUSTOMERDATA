# CWP — Billing Architecture & GSTIN Lookup Design Specification

**Document Type:** Architecture & Design Specification (Read-Only Design Exercise)  
**Target Placement:** `docs/architecture/CWP_BILLING_GSTIN_ARCHITECTURE_SPEC.md`  
**Authoritative Baseline:** [`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`](../../CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md) (v1.2), [`CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`](../../CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md)  
**Version:** 2.3  
**Date:** 23 December 2026  
**Status:** `ARCHITECTURE DESIGN COMPLETE — PENDING OWNER & CA APPROVAL` *(No Implementation / No DDL / No Policy Activation)*  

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
| 1.9 | 23 December 2026 | Financial integrity closure: redesigned Credit Adjustment Accounting for unpaid, partially paid, and fully paid parent documents (splitting `credited_amount` applied to receivable vs. `excess_credit_generated` unapplied customer credit/refund liability, preventing negative `outstanding_balance`); completed endpoint-by-endpoint §9.1 GSTIN & §9.2 Billing API RBAC/scope/audit/idempotency mappings; clarified `finance.series.manage` for `commercial_adjustment_note`; added v1.9 proposed tests. |
| 2.0 | 23 December 2026 | Final accounting & API contract audit: modelled Payment Reversal After Credit Issuance (Scenarios A, B, C); added Event-Level Customer Credit Lifecycle; separated refund sources (unapplied credit vs. unallocated payment vs. statutory advance) and split Refund APIs (`request`, `approve`/`reject`, `execute`); introduced `finance.customer_credit.apply` & `finance.refund.*` RBAC; audited §9.1/§9.2 idempotency & GSTIN controls; added worked numerical test matrix. |
| 2.1 | 23 December 2026 | Credit accounting invariant & API idempotency closure: separated immutable historical credit measures (`credit_applied_at_issuance`, `excess_credit_generated`) from current reclassification/disposition balances (`credit_reapplied_to_parent`, `credited_amount`, `credit_applied_to_other_docs`, `credit_reserved_for_refund`, `credit_refunded_amount`, `remaining_unapplied_credit`) to eliminate double-counting; reworked Scenarios A, B, C with fail-closed reapplication policy alternatives; distinguished `excess_credit_reapplied_to_parent` from `credit_application_reversed`; completed per-endpoint mutation idempotency audit across all §9.1/§9.2 mutations. |
| 2.2 | 23 December 2026 | Final self-audit & mathematical/API closure: separated `external_credit_applied_amount` from `credited_amount` so cross-document credit applications never violate Equation 2 or double-count Equation 5; explicitly defined `1:1` `customer_credit_balances` pool cardinality and pool-vs.-parent summation invariants for multiple Credit Notes on one parent (with worked multi-pool Scenario D); added Payment Balance Conservation Invariant (`refund_reserved_amount`, `refunded_amount`, `unallocated_balance`) and reconciled Customer Statement formula (`written_off_amount`, `payment_refund_reserved`, active non-cancelled revenue); corrected §3.2 credit eligibility bound (`total_credited_issued`) and cancellation preconditions (`total_credited_issued = 0`, `external_credit_applied_amount = 0`); added missing `void-draft` and `write-off` API contracts, RBAC rows, and §9.3/§10.1 alignment. |
| 2.3 | 23 December 2026 | Credit event reference model closure: resolved `customer_credit_events` vs. zero-excess Credit Note cardinality mismatch by establishing mandatory `credit_document_id` and `parent_document_id` (`NOT NULL`) on all events and nullable `credit_balance_id` (`NULL` strictly for document-level issuance events `credit_issued` / `credit_applied_to_parent`; `NOT NULL` strictly enforced via DB `CHECK` constraint for all `customer_credit_balances` pool-lifecycle events, with composite FK integrity preventing cross-CN misattribution); updated `GET /documents/:id`, `GET /customer-credits/:id/events`, `/credit-note`, `/commercial-adjustment`, and §11 numerical tests for zero-excess, partial-excess, and mixed multi-CN Scenario E. |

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
- **Financial Snapshot:** `currency_code` (`'INR'`), `subtotal`, `item_discount_total`, `overall_discount_type` (`'none' | 'percent' | 'fixed'`), `overall_discount_value`, `overall_discount_amount`, `discount_amount` (total discount = item + overall), `taxable_value`, `cgst_amount`, `sgst_amount`, `igst_amount`, `round_off_amount`, `total_amount`, `allocated_amount`, `credit_applied_at_issuance` (parent-level aggregate of immutable historical credit applied at CN/credit-adjustment issuance), `credit_reapplied_to_parent` (parent-level aggregate of current net excess credit reclassified/re-applied to this parent from its credit pools after payment allocation reversal), `credited_amount` (effective direct parent credit = `credit_applied_at_issuance + credit_reapplied_to_parent`), `external_credit_applied_amount` (net carry-forward customer credit applied to this document from *other* credit pools via `credit_applied_to_other_doc` minus `credit_application_reversed`), `total_credited_issued` (immutable cumulative credit adjustments issued against this parent), `excess_credit_generated` (immutable aggregate excess credit originally generated across all credit adjustments against this parent = `total_credited_issued - credit_applied_at_issuance`), `written_off_amount`, `cancelled_amount` (`0` unless `document_status = 'cancelled'`, when it equals `total_amount`), `outstanding_balance` (`>= 0` always). *(Per-credit-note excess pool disposition fields reside independently in `customer_credit_balances`, created `1:1` **only** when `excess_credit_generated > 0` with `UNIQUE (source_credit_document_id)` and `CHECK (excess_credit_generated > 0)`.)*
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
| **Settlement Lifecycle** (`settlement_status`) | `unpaid → partially_paid / paid / written_off / not_applicable`<br>`partially_paid → paid / unpaid / written_off`<br>`paid → partially_paid / unpaid` (only on allocation reversal or credit-application reversal)<br>`overdue` (derived from `unpaid`/`partially_paid` when `due_date < current_ist_date`) | `payment_allocations` (confirmed payments only), `credit_note` / `commercial_adjustment_note` adjustments, `customer_credit_events` (cross-doc carry-forward applications), `write_off_records`, and `due_date` vs. current IST date. | **Payment allocation never mutates an issued document's commercial/tax snapshot.** Only `allocated_amount`, `credited_amount`, `external_credit_applied_amount`, `written_off_amount`, `cancelled_amount`, `outstanding_balance`, and `settlement_status` update while preserving the canonical financial invariant: `total_amount = allocated_amount + credited_amount + external_credit_applied_amount + written_off_amount + cancelled_amount + outstanding_balance`. |

**Stored vs. Derived Settlement State & Edge Cases:**
- **Stored vs. Derived:** `unpaid`, `partially_paid`, `paid`, `written_off`, and `not_applicable` are **stored** in `billing_documents.settlement_status` and updated transactionally. `overdue` is **derived** on read/query when `document_status = 'issued'`, `settlement_status IN ('unpaid', 'partially_paid')`, and `due_date < current_ist_date` (`Asia/Kolkata`).
- **Payment Reversal After `paid` / `partially_paid`:** Reversing a payment allocation restores `outstanding_balance` and transitions `paid → partially_paid` (if other allocations/CNs remain) or `unpaid` (and displays `overdue` if `due_date` has passed).
- **`overdue` Followed by Payment:** Partial payment keeps `settlement_status = 'partially_paid'` (still `overdue` while `due_date < current_ist_date` and balance > 0); full payment transitions to `paid`.
- **Write-Off & Reversal:** Approved write-off (`write_off_records`) sets `written_off_amount`, zeros `outstanding_balance`, and sets `settlement_status = 'written_off'`. Any reversal of a write-off requires explicit **Owner / Accountant policy** (`OWNER/ACCOUNTANT DECISION REQUIRED`) and a compensating ledger entry.
- **Cancellation With Outstanding Balance & Strict Preconditions (Accounting Invariant):** Cancellation (`issued → cancelled`) is permitted **only** when all of the following preconditions hold:
  1. `document_status = 'issued'` (if already `'cancelled'`, return idempotent replay for matching `Idempotency-Key`, otherwise `409 DOCUMENT_ALREADY_CANCELLED`).
  2. `allocated_amount = 0` (`409 ALLOCATED_PAYMENTS_EXIST` — active allocations must be reversed first).
  3. `credited_amount = 0`, `total_credited_issued = 0`, and `external_credit_applied_amount = 0` (`409 CREDIT_ADJUSTMENTS_EXIST` — cannot cancel after Credit Notes, credit adjustments, or applied customer credits exist; use further Credit Note / adjustment or reverse cross-document credit application first).
  4. `written_off_amount = 0` (`409 WRITE_OFF_EXISTS` — cannot cancel after write-off is recorded).
  5. Zero `issued` linked adjustment documents (`credit_note`, `debit_note`, `commercial_adjustment_note`) reference this document (`409 LINKED_ADJUSTMENTS_EXIST`).
  When all preconditions pass, cancellation sets `document_status = 'cancelled'`, `cancelled_amount = total_amount`, `outstanding_balance = 0`, `settlement_status = 'not_applicable'`. Because `allocated_amount = credited_amount = external_credit_applied_amount = written_off_amount = 0`, `cancelled_amount` never double-counts credits or write-offs, `credited_amount` remains `0`, and `total_amount = allocated_amount + credited_amount + external_credit_applied_amount + written_off_amount + cancelled_amount + outstanding_balance` holds strictly.
- **Category-Wise Financial Invariants:**
  - **Primary Revenue Documents (`standard_service_bill`, `tax_invoice`, `bill_of_supply`):** Governed by `total_amount = allocated_amount + credited_amount + external_credit_applied_amount + written_off_amount + cancelled_amount + outstanding_balance` and full `settlement_status` (`unpaid | partially_paid | paid | overdue (derived) | written_off | not_applicable`).
  - **Credit Adjustment Documents (`credit_note`, `commercial_adjustment_note` with `direction='credit'`):** Carry `settlement_status = 'not_applicable'`; governed by `parent.document_status = 'issued'` and `parent.total_credited_issued + adjustment_amount <= parent.total_amount - parent.written_off_amount`, updating `parent.total_credited_issued`, `parent.credit_applied_at_issuance`, `parent.credited_amount`, `parent.excess_credit_generated`, and `parent.outstanding_balance`. Always records `credit_issued` (and `credit_applied_to_parent` when `credit_applied_at_issuance > 0`) in `customer_credit_events` keyed by `credit_document_id`, and creates a `1:1` `customer_credit_balances` pool **only** when `excess_credit_generated > 0`.
  - **Debit Adjustment Documents (`debit_note`, `commercial_adjustment_note` with `direction='debit'`):** Increase customer receivable **exactly once** via `financial_ledger_entries` (`debit`); carry `settlement_status` (`unpaid | partially_paid | paid | overdue (derived) | written_off`) if settled directly, or aggregate via parent per CA-confirmed accounting policy (**CA CONFIRMATION PENDING**)—never creating duplicate revenue, duplicate receivables, or duplicate allocations.
  - **Payment Evidence Documents (`payment_receipt`):** Carry `settlement_status = 'not_applicable'`; governed by `document_number = payments.receipt_number`, `total_amount = payments.amount`, and `payment.amount = payment.allocated_amount + payment.refund_reserved_amount + payment.refunded_amount + payment.unallocated_balance` (for confirmed, non-reversed payments).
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
- **Credit Adjustment Accounting Model (Historical Issuance vs. Current-State Balances):**
  - **Eligibility Bound:** Cumulative issued credit adjustments (`parent.total_credited_issued`) against an `issued` parent document cannot exceed `parent.total_amount - parent.written_off_amount` (`409 CREDIT_EXCEEDS_PARENT_VALUE`).
  - **Zero Negative Receivable Rule at Issuance:** When a credit adjustment of amount $C > 0$ is issued against a parent document (under `SELECT ... FOR UPDATE` on the parent row), $C$ is partitioned permanently at issuance into two immutable historical measures:
    1. **Applied Directly at Issuance (`credit_applied_at_issuance`):** $C_{\text{iss\_applied}} = \min(C,\; \text{parent.outstanding\_balance})$. Increments `parent.credit_applied_at_issuance` (and therefore `parent.credited_amount`) by $C_{\text{iss\_applied}}$ and reduces `parent.outstanding_balance` by $C_{\text{iss\_applied}}$.
    2. **Excess Customer Credit Originally Generated (`excess_credit_generated`):** $C_{\text{iss\_excess}} = C - C_{\text{iss\_applied}}$. Never reduces `parent.outstanding_balance` below `₹0`; instead, creates an unapplied customer credit pool (`customer_credit_balances` / `financial_ledger_entries`) tracked independently of historical issuance.
  - **Worked Examples at Issuance (Before Any Subsequent Payment Reversal):**
    - *Unpaid Parent:* Invoice ₹10,000, Allocated ₹0, Outstanding ₹10,000. Credit ₹2,000 → `credit_applied_at_issuance = 2,000`, `excess_credit_generated = 0`, `credited_amount = 2,000`, `outstanding_balance = 8,000`, `remaining_unapplied_credit = 0`.
    - *Partially Paid (Credit > Outstanding):* Invoice ₹10,000, Allocated ₹9,000, Outstanding ₹1,000. Credit ₹2,000 → `credit_applied_at_issuance = 1,000`, `excess_credit_generated = 1,000`, `credited_amount = 1,000`, `outstanding_balance = 0` (`paid`), `remaining_unapplied_credit = 1,000`.
    - *Fully Paid Parent:* Invoice ₹10,000, Allocated ₹10,000, Outstanding ₹0. Credit ₹2,000 → `credit_applied_at_issuance = 0`, `excess_credit_generated = 2,000`, `credited_amount = 0`, `outstanding_balance = 0` (`paid`), `remaining_unapplied_credit = 2,000`.
  - **Independent Pool Cardinality (`customer_credit_balances`):** One parent document may have **multiple** issued Credit Notes / credit adjustments ($\text{CN}_1, \dots, \text{CN}_k$). Each credit adjustment that generates `excess_credit_generated > 0` creates **its own independent credit pool** in `customer_credit_balances` (`1:1` with `UNIQUE (source_credit_document_id)` and `CHECK (excess_credit_generated > 0)`, linked to `parent_document_id`, `customer_id`, `business_unit_id`). A fully applied credit adjustment (`excess_credit_generated = 0`) creates **zero** `customer_credit_balances` rows (no synthetic ₹0 pools). Each pool independently tracks `excess_credit_generated`, `credit_reapplied_to_parent`, `credit_applied_to_other_docs`, `credit_reserved_for_refund`, `credit_refunded_amount`, and `remaining_unapplied_credit`, with `UNIQUE (id, source_credit_document_id, parent_document_id, customer_id, business_unit_id)` and `CHECK (excess_credit_generated = credit_reapplied_to_parent + credit_applied_to_other_docs + credit_reserved_for_refund + credit_refunded_amount + remaining_unapplied_credit)`. Locking (`FOR UPDATE`) and dispositions operate on a specific `credit_balance_id` so one pool can never double-count or consume another pool's balance, and reversals attribute strictly to the originating `credit_balance_id` and event.
  - **Unambiguous Historical vs. Current-State Equations (All Values `>= 0`):**
    1. *Per-Credit-Adjustment Issuance Identity (Immutable):*
       `CN_i.amount = CN_i.credit_applied_at_issuance + pool_i.excess_credit_generated`
    2. *Parent-Level Historical Credit Issuance Invariant (Immutable Aggregate Across $\text{CN}_1, \dots, \text{CN}_k$):*
       `parent.total_credited_issued = parent.credit_applied_at_issuance + parent.excess_credit_generated`
       where `parent.credit_applied_at_issuance = SUM_i(CN_i.credit_applied_at_issuance)` and `parent.excess_credit_generated = SUM_i(pool_i.excess_credit_generated)`. *(Historical issued and excess figures are never overwritten or decremented by later movements.)*
    3. *Effective Direct Parent Credit Identity:*
       `parent.credited_amount = parent.credit_applied_at_issuance + parent.credit_reapplied_to_parent`
       where `parent.credit_reapplied_to_parent = SUM_i(pool_i.credit_reapplied_to_parent)`.
    4. *Current Document Balance Invariant (Any Receivable-Bearing Document):*
       `total_amount = allocated_amount + credited_amount + external_credit_applied_amount + written_off_amount + cancelled_amount + outstanding_balance`
       (`outstanding_balance >= 0`; `external_credit_applied_amount` tracks net carry-forward customer credit applied to this document from *other* credit pools, never mixed into `credited_amount`).
    5. *Current Excess-Credit Disposition Invariant (Per Credit Pool $i$):*
       `pool_i.excess_credit_generated = pool_i.credit_reapplied_to_parent + pool_i.credit_applied_to_other_docs + pool_i.credit_reserved_for_refund + pool_i.credit_refunded_amount + pool_i.remaining_unapplied_credit`
       *(Eliminates double-counting: every rupee of `pool_i.excess_credit_generated` resides in exactly one disposition bucket at any point in time; `available_credit = remaining_unapplied_credit`.)*
    6. *Conservation Check Across Parent $P$ and All Its Pools $i \in \text{Pools}(P)$:*
       `P.total_credited_issued = P.credited_amount + SUM_i(pool_i.credit_applied_to_other_docs + pool_i.credit_reserved_for_refund + pool_i.credit_refunded_amount + pool_i.remaining_unapplied_credit)`
       *(And across a customer's ledger: `SUM_docs(doc.external_credit_applied_amount) = SUM_pools(pool.credit_applied_to_other_docs)`.)*
    7. *Unapplied Credit Refund Invariant (Per Pool $i$):* `refund_amount <= pool_i.remaining_unapplied_credit` (under `FOR UPDATE` on `customer_credit_balances`, `409 REFUND_EXCEEDS_AVAILABLE_CREDIT`).
    8. *Payment Balance Conservation & Unallocated Payment Refund Invariant (Confirmed Non-Reversed Payment):*
       `payment.amount = payment.allocated_amount + payment.refund_reserved_amount + payment.refunded_amount + payment.unallocated_balance` (all `>= 0`, derived/projected without mutating the immutable `payments` row); refund request requires `refund_amount <= payment.unallocated_balance` (under `FOR UPDATE` on `payments`, `409 REFUND_EXCEEDS_UNALLOCATED_PAYMENT`), moving funds `unallocated_balance → refund_reserved_amount → refunded_amount` (or releasing `refund_reserved_amount → unallocated_balance` on rejection).
    9. *Customer Statement & Ledger Reconciliation Identity (All Active `document_status = 'issued'` Receivable Documents):*
       `SUM(active primary revenue) + SUM(active debit adjustments) - SUM(issued credit adjustments) - SUM(written_off_amount) - SUM(net confirmed payments) + SUM(executed refunds) = SUM(outstanding_balance) - SUM(remaining_unapplied_credit + credit_reserved_for_refund) - SUM(payment.unallocated_balance + payment.refund_reserved_amount)`
       *(Where debit adjustments aggregate into parent or settle on their own row per CA confirmation, `SUM(outstanding_balance)` counts each receivable once without duplicating debit adjustment + parent.)*
  - **Separate Refund Sources (Strict Isolation):**
    - **Source 1 — Unapplied Customer Credit (`customer_credit_balances`):** Originates from `excess_credit_generated` on an issued CN/commercial credit. Refunding this moves funds `remaining_unapplied_credit → credit_reserved_for_refund → credit_refunded_amount`.
    - **Source 2 — Unallocated Payment Balance (`payments.unallocated_balance`):** Originates from an overpaid/advance `payments` row not allocated to any invoice. Refunding this reserves/reduces `payments.unallocated_balance` (`unallocated_balance → refund_reserved_amount → refunded_amount`, not `customer_credit_balances`).
    - **Source 3 — Statutory Advance (`gst_receipt_voucher`):** Backed by an unallocated `payment_id` that has an active `gst_receipt_voucher` and no subsequent `tax_invoice`; requested under `sourceType = 'unallocated_payment'` (preserving payment balance reservation) and upon `execute` requires issuing a linked `gst_refund_voucher` per **CA CONFIRMATION PENDING** (fail-closed `409 TAX_POLICY_INCOMPLETE` / `409 STATUTORY_APPLICABILITY_UNCONFIRMED`).
    - **Prohibition:** These three sources **must never** be combined into one pool or fund the same refund twice (`409 REFUND_SOURCE_MISMATCH`). All D-13 refund thresholds remain fail-closed until Owner approval.
  - **Reapplication Policy After Payment Allocation Reversal (`CA CONFIRMATION REQUIRED / OWNER DECISION PENDING`):**
    - When a payment allocation on a parent document that already has `excess_credit_generated > 0` is reversed, two policy alternatives exist and **no silent reapplication** is permitted until approved:
      - *Alternative 1 — Automatic Reapplication:* Upon allocation reversal, any `remaining_unapplied_credit` linked to that parent automatically posts an `excess_credit_reapplied_to_parent` event to offset the reopened parent receivable (`outstanding_balance`), preventing artificial customer-receivable inflation when the customer was never meant to owe both cash and hold an unapplied credit. *Implication:* Simpler net AR balance, but shifts credit from customer liability back to parent receivable automatically; requires CA confirmation on GST credit-note accounting impact.
      - *Alternative 2 — Manual / Authorized Reapplication:* Allocation reversal strictly reopens the parent receivable (`outstanding_balance`) and leaves `remaining_unapplied_credit` untouched in `customer_credit_balances`; an authorized operator must explicitly invoke `POST /api/v1/finance/customer-credits/:id/reapply-to-parent` (`excess_credit_reapplied_to_parent`). *Implication:* Strict separation of cash reversal vs. credit movement with explicit operator intent, but temporarily shows both open AR and open customer credit until re-applied.
    - **Fail-Closed Default:** Until the Owner and CA formally approve Alternative 1 or Alternative 2, the system **fails closed** (`409 REAPPLICATION_POLICY_UNCONFIRMED`) and never silently moves or reapplies excess credit.
  - **Payment Reversal After Credit Issuance — Reworked Scenarios A, B, C:**
    *(All three scenarios preserve `total_credited_issued`, `credit_applied_at_issuance`, and `excess_credit_generated` untouched; reapplication uses an append-only `excess_credit_reapplied_to_parent` event once authorized, never creating duplicate credit or mutating historical issuance.)*
    - **Scenario A (Fully paid ₹10,000 → ₹2,000 credit issued → ₹10,000 allocation reversed):**
      - *Step 1 (After ₹2,000 credit on paid ₹10,000):* `allocated = 10,000`, `credit_applied_at_issuance = 0`, `credit_reapplied_to_parent = 0`, `credited_amount = 0`, `outstanding = 0` (`paid`), `total_credited_issued = 2,000`, `excess_credit_generated = 2,000`, `remaining_unapplied_credit = 2,000`.
      - *Step 2 (Immediately after ₹10,000 allocation reversal — fail-closed / pre-reapplication):* `allocated = 0`, `outstanding = 10,000` (`unpaid` / derived `overdue`), `credited_amount = 0`, `excess_credit_generated = 2,000`, `remaining_unapplied_credit = 2,000`; ledger posts allocation reversal (`+10,000` AR).
      - *Step 3 (After authorized `excess_credit_reapplied_to_parent` of ₹2,000):* `credit_reapplied_to_parent = 2,000`, `credited_amount = 2,000`, `outstanding = 8,000` (`unpaid`), `excess_credit_generated = 2,000` (unchanged), `remaining_unapplied_credit = 0`; ledger reclassifies `₹2,000` from customer credit liability to parent AR (`-2,000` AR), `total_credited_issued = 2,000`.
    - **Scenario B (Partially paid ₹10,000 with ₹9,000 allocated → ₹2,000 credit [₹1,000 applied at issuance, ₹1,000 excess] → ₹9,000 allocation reversed):**
      - *Step 1 (After ₹2,000 credit):* `allocated = 9,000`, `credit_applied_at_issuance = 1,000`, `credit_reapplied_to_parent = 0`, `credited_amount = 1,000`, `outstanding = 0` (`paid`), `total_credited_issued = 2,000`, `excess_credit_generated = 1,000`, `remaining_unapplied_credit = 1,000`.
      - *Step 2 (Immediately after ₹9,000 allocation reversal — fail-closed / pre-reapplication):* `allocated = 0`, `credit_applied_at_issuance = 1,000` (preserved), `credited_amount = 1,000`, `outstanding = 9,000` (`unpaid`), `excess_credit_generated = 1,000`, `remaining_unapplied_credit = 1,000`; ledger reverses ₹9,000 allocation.
      - *Step 3 (After authorized `excess_credit_reapplied_to_parent` of ₹1,000):* `credit_reapplied_to_parent = 1,000`, `credited_amount = 2,000`, `outstanding = 8,000` (`unpaid`), `excess_credit_generated = 1,000` (unchanged), `remaining_unapplied_credit = 0`; `total_credited_issued = 2,000` (`1,000 + 1,000` with zero double-counting).
    - **Scenario C (₹10,000 paid → ₹2,000 credit → ₹1,500 excess applied to Invoice B [or refunded] → original ₹10,000 allocation reversed):**
      - *Step 1 (After ₹1,500 applied to Invoice B or refunded):* `credit_applied_at_issuance = 0`, `excess_credit_generated = 2,000`, `credit_applied_to_other_docs` (or `credit_refunded_amount`) `= 1,500`, `remaining_unapplied_credit = 500`, `outstanding(A) = 0` (`paid`); if applied to Invoice B (`₹5,000` total), `Invoice B.external_credit_applied_amount = 1,500`, `Invoice B.outstanding_balance = 3,500`.
      - *Step 2 (Immediately after ₹10,000 allocation reversal on A — fail-closed / pre-reapplication):* `allocated(A) = 0`, `outstanding(A) = 10,000` (`unpaid`), `remaining_unapplied_credit = 500`, `credit_applied_to_other_docs / refunded = 1,500` (untouched).
      - *Step 3 (After authorized `excess_credit_reapplied_to_parent` of available ₹500):* `credit_reapplied_to_parent = 500`, `credited_amount(A) = 500`, `outstanding(A) = 9,500` (`partially_paid`), `remaining_unapplied_credit = 0`; `excess_credit_generated = 2,000` (`500` re-applied to A + `1,500` on Invoice B/refunded). The `₹1,500` on Invoice B (or executed refund) is **never** silently erased; reversing Invoice B's application (if permitted by `CA CONFIRMATION PENDING`) requires a separate `credit_application_reversed` event.
    - **Scenario D (Multiple Credit Notes on One Parent — `CN-1` ₹2,000 + `CN-2` ₹3,000 on paid `Invoice A` ₹10,000; partial application from Pool 1 + partial refund from Pool 2 + allocation reversal):**
      - *Step 1 (Issue `CN-1` ₹2,000 & `CN-2` ₹3,000 against paid `Invoice A`, `P1 = ₹10,000`; `Invoice B = ₹6,000` unpaid):* `CN-1` creates **Pool 1** (`excess_credit_generated = 2,000`, `remaining = 2,000`); `CN-2` creates **Pool 2** (`excess_credit_generated = 3,000`, `remaining = 3,000`). Parent `Invoice A`: `total_credited_issued = 5,000 <= 10,000`, `credit_applied_at_issuance = 0`, `excess_credit_generated = 5,000`, `credited_amount = 0`, `outstanding(A) = 0`.
      - *Step 2 (Partial application ₹1,200 from Pool 1 → `Invoice B` + partial refund ₹1,800 from Pool 2):* **Pool 1**: `credit_applied_to_other_docs = 1,200`, `remaining = 800` (`1,200 + 800 = 2,000`); `Invoice B`: `external_credit_applied_amount = 1,200`, `outstanding(B) = 4,800`. **Pool 2**: `POST /refunds` reserves `1,800` (`remaining = 1,200`), then `approve` + `execute` sets `credit_reserved_for_refund = 0`, `credit_refunded_amount = 1,800`, `remaining = 1,200` (`1,800 + 1,200 = 3,000`). Neither pool affects the other.
      - *Step 3 (`P1` ₹10,000 allocation on `Invoice A` reversed → fail-closed, then authorized reapplication of `Pool 1` ₹800 + `Pool 2` ₹1,200):* `Invoice A` `allocated = 0`, `credit_reapplied_to_parent = 800 + 1,200 = 2,000`, `credited_amount(A) = 2,000`, `outstanding(A) = 8,000`, `remaining(Pool 1) = 0`, `remaining(Pool 2) = 0`. Parent conservation holds: `total_credited_issued (5,000) = credited_amount (2,000) + applied_to_other (1,200) + reserved (0) + refunded (1,800) + remaining (0)`. Customer statement reconciles identically: `LHS = 16,000 (Rev) - 5,000 (Cred) - 10,000 (Pay) + 1,800 (Ref) = ₹2,800` = `RHS = (8,000 + 4,800) (Outstanding) - 0 (Unapplied/Reserved Credit) - 10,000 (P1 Unallocated) = ₹2,800`.
    - **Scenario E (Mixed Zero-Excess & Excess-Generating Credit Notes on One Parent — `CN-1` ₹2,000 zero-excess + `CN-2` ₹2,500 partial-excess + `CN-3` ₹1,500 full-excess on partially paid `Invoice A` ₹10,000 with `P1 = ₹7,000`):**
      - *Step 1 (`CN-1` ₹2,000 against `Outstanding(A) = 3,000`):* `credit_applied_at_issuance(CN-1) = 2,000`, `excess_credit_generated(CN-1) = 0`; **no pool created**; events: `credit_issued (CN-1, 2,000, credit_balance_id=NULL)` + `credit_applied_to_parent (CN-1, 2,000, credit_balance_id=NULL)`. `Invoice A`: `total_credited_issued = 2,000`, `credited_amount = 2,000`, `outstanding = 1,000`.
      - *Step 2 (`CN-2` ₹2,500 against `Outstanding(A) = 1,000`):* `credit_applied_at_issuance(CN-2) = 1,000`, `excess_credit_generated(CN-2) = 1,500`; creates **Pool 2** (`1,500`); events: `credit_issued (CN-2, 2,500, NULL)` + `credit_applied_to_parent (CN-2, 1,000, NULL)` + `excess_credit_generated (CN-2, 1,500, Pool 2)`. `Invoice A`: `total_credited_issued = 4,500`, `credit_applied_at_issuance = 3,000`, `credited_amount = 3,000`, `excess_credit_generated = 1,500`, `outstanding = 0`.
      - *Step 3 (`CN-3` ₹1,500 against `Outstanding(A) = 0`):* `credit_applied_at_issuance(CN-3) = 0`, `excess_credit_generated(CN-3) = 1,500`; creates **Pool 3** (`1,500`); events: `credit_issued (CN-3, 1,500, NULL)` + `excess_credit_generated (CN-3, 1,500, Pool 3)` (no `credit_applied_to_parent` emitted). `Invoice A`: `total_credited_issued = 6,000 <= 10,000`, `credit_applied_at_issuance = 3,000`, `excess_credit_generated = 3,000`.
      - *Step 4 (Apply ₹1,000 from Pool 2 → `Invoice B` ₹4,000 + Refund ₹900 from Pool 3 + Reverse `P1` ₹7,000 + Authorize reapplication of Pool 2 ₹500 & Pool 3 ₹600):* `Invoice A` `credited_amount = 3,000 + 1,100 = 4,100`, `outstanding(A) = 5,900`; `Invoice B` `external_credit_applied_amount = 1,000`, `outstanding(B) = 3,000`; `Pool 2` (`500 + 1,000 + 0 = 1,500`); `Pool 3` (`600 + 900 + 0 = 1,500`); `CN-1` has zero pool rows and zero pool events. Conservation: `6,000 = 4,100 + 1,000 + 0 + 900 + 0`; Statement: `LHS = (10,000 + 4,000) - 6,000 - 7,000 + 900 = ₹1,900` = `RHS = (5,900 + 3,000) - 0 - 7,000 = ₹1,900`.
  - **Normalized Event-Level Customer Credit Lifecycle (`customer_credit_events` — Append-Only):**
    - **Columns & Mandatory vs. Nullable References:**
      - `id` (`UUID` PK), `business_unit_id` (`NOT NULL` FK → `business_units`), `customer_id` (`NOT NULL` FK → `customers`), `credit_document_id` (`NOT NULL` FK → `billing_documents` — the originating `credit_note` or credit `commercial_adjustment_note`), `parent_document_id` (`NOT NULL` FK → `billing_documents` — the credited parent document), `credit_balance_id` (**`NULL` allowed**; FK → `customer_credit_balances`), `event_type`, `amount` (`NUMERIC(12,2) NOT NULL CHECK (amount > 0)`), `target_document_id` (`NULL` FK → `billing_documents`), `refund_request_id` (`NULL` FK → `refund_requests`), `related_event_id` (`NULL` self-FK → `customer_credit_events`), `actor` (`NOT NULL`), `reason` (`NULL`), `idempotency_key` (`NOT NULL`), `created_at` (`TIMESTAMPTZ NOT NULL`).
    - **Database Foreign Keys, Event-Class Constraints, Uniqueness & Audit Rules:**
      - *Composite Attribution FK (`MATCH SIMPLE`):* `FOREIGN KEY (credit_balance_id, credit_document_id, parent_document_id, customer_id, business_unit_id) REFERENCES customer_credit_balances(id, source_credit_document_id, parent_document_id, customer_id, business_unit_id) ON DELETE RESTRICT`. When `credit_balance_id IS NULL`, single-column `NOT NULL` FKs still enforce valid `credit_document_id`, `parent_document_id`, `customer_id`, and `business_unit_id`; whenever `credit_balance_id IS NOT NULL`, PostgreSQL guarantees the pool belongs to that exact Credit Note, parent, customer, and BU (preventing orphan events or cross-CN misattribution).
      - *Strict Two-Class `CHECK` Constraint:*
        - **Class 1 — Document-Level Issuance Events (`credit_balance_id IS NULL` strictly):**
          1. `credit_issued`: Records `CN_i.amount` on `credit_note` / credit `commercial_adjustment_note` issuance (`UNIQUE (credit_document_id) WHERE event_type = 'credit_issued'`).
          2. `credit_applied_to_parent`: Records `CN_i.credit_applied_at_issuance` applied directly against unpaid parent AR at issuance (`> 0` only; `UNIQUE (credit_document_id) WHERE event_type = 'credit_applied_to_parent'`).
        - **Class 2 — Pool-Level Disposition Events (`credit_balance_id IS NOT NULL` strictly):**
          3. `excess_credit_generated`: Records `pool_i.excess_credit_generated` entering `remaining_unapplied_credit` (`UNIQUE (credit_balance_id) WHERE event_type = 'excess_credit_generated'`).
          4. `excess_credit_reapplied_to_parent`: Distinct reclassification event moving `remaining_unapplied_credit → credit_reapplied_to_parent` on the original parent after payment allocation reversal (never conflated with `credit_application_reversed`).
          5. `excess_credit_reapplication_reversed`: Separate compensating event if `excess_credit_reapplied_to_parent` is ever reversed per CA/Owner rule.
          6. `credit_applied_to_other_doc`: Moves `remaining_unapplied_credit → credit_applied_to_other_docs` (`target_document_id IS NOT NULL AND target_document_id <> parent_document_id`).
          7. `credit_application_reversed`: Strictly reverses a prior `credit_applied_to_other_doc` (if permitted, `CA CONFIRMATION PENDING`); requires `target_document_id IS NOT NULL` and `related_event_id IS NOT NULL` (`UNIQUE (related_event_id) WHERE event_type = 'credit_application_reversed'` prevents double reversal).
          8. `credit_reserved_for_refund`: On `POST /refunds` (`requested`, `refund_request_id IS NOT NULL`); moves `remaining_unapplied_credit → credit_reserved_for_refund` without cash/bank payout.
          9. `refund_approved` / `refund_rejected`: On `POST /refunds/:id/approve` (`refund_request_id IS NOT NULL`); `rejected` releases `credit_reserved_for_refund → remaining_unapplied_credit`.
          10. `refund_executed`: On `POST /refunds/:id/execute` confirmed payout (`refund_request_id IS NOT NULL`); moves `credit_reserved_for_refund → credit_refunded_amount` and posts cash/bank ledger entry.
          11. `refund_execution_reversed`: Compensating event if an executed refund payout fails/bounces or is legally reversed (`refund_request_id IS NOT NULL`, `CA CONFIRMATION PENDING`).
      - *Idempotency & Audit:* `UNIQUE (credit_document_id, event_type, idempotency_key)` deduplicates retries at the event-ledger layer (alongside endpoint `idempotency_keys`); append-only trigger (`fn_prevent_append_only_mutation`) forbids `UPDATE`/`DELETE` on `customer_credit_events`; every event pairs with `audit_logs` (`before_state`, `after_state`, `changed_by`, `reason`). A `refund_requested` (`credit_reserved_for_refund`) event **never** counts as an actual refund, and `SUM(credit_issued) = SUM(credit_applied_to_parent) + SUM(excess_credit_generated)` holds identically across every Credit Note.
  - **Reversal / Correction of an Erroneous Credit Adjustment:** Issued credit adjustments are strictly **immutable**. If erroneous (and its `excess_credit_generated` has not been reapplied, applied elsewhere, reserved, or refunded; `409 CREDIT_ALREADY_CONSUMED`), correction requires a linked compensating `debit_note` / debit `commercial_adjustment_note` (subject to **CA CONFIRMATION PENDING** for statutory reversal rules).
- **Multiple Adjustments & Partial Adjustments:** Multiple `credit_note`, `debit_note`, or `commercial_adjustment_note` documents may be issued against one `issued` parent document; historical `payments` and `payment_allocations` are never mutated or deleted.
- **Commercial Adjustment Settlement & Reporting Model:**
  - **Credit Adjustment (`direction = 'credit'`):** Carries `settlement_status = 'not_applicable'` (never independently allocatable); applies $C_{\text{applied}}$ to parent `outstanding_balance` and routes any $C_{\text{excess}}$ to `remaining_unapplied_credit`, posting a single net accounting entry to `financial_ledger_entries`.
  - **Debit Adjustment (`direction = 'debit'`):** Increases customer receivable **exactly once** via `financial_ledger_entries` (`debit`), linked to `parent_document_id`. Whether a debit adjustment settles directly on its own row (`unpaid | partially_paid | paid`) or aggregates into the parent balance is subject to **CA CONFIRMATION PENDING**; in either case, customer statements and outstanding reports reconcile parent + adjustment totals without duplicate revenue, duplicate receivables, or duplicate payment allocations.
- **Tax Treatment Inheritance:** For `tax_invoice`, Credit/Debit Notes inherit the parent's GST rate, SAC/HSN, and CGST+SGST vs. IGST split. For `bill_of_supply`, statutory adjustment treatment is marked **CA CONFIRMATION PENDING**.
- **Concurrency & Ledger Atomicity:** Issuing an adjustment requires `Idempotency-Key` and acquires `SELECT ... FOR UPDATE` on the parent `billing_documents` row inside `BEGIN ... COMMIT` *before* validating `total_credited_issued` (`409 CREDIT_EXCEEDS_PARENT_VALUE`), preventing concurrent over-crediting or duplicate credits.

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
- **Supplier Payment Instructions (`supplier_payment_instructions`):** Display-only payment instructions shown on issued bills to help customers pay CWP (bank name, account holder name, masked/display account number, IFSC, UPI ID, instructions text, active/inactive status, configured via `PUT /api/v1/finance/branding-settings` / supplier billing settings under `finance.branding.manage` or `finance.gst.policy.manage`, and frozen into `seller_snapshot.payment_instructions` on issuance).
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

All §9.1 endpoints enforce D-17 RBAC, BU/City scope, and `X-CSRF-Token` on mutations. Read-only endpoints use rate limiting and access-audit controls rather than artificial `Idempotency-Key`.

| Method & Path | Purpose | Request / Response, Validation & Errors | Permission, Scope, Reason, Audit & Rate/Idempotency |
|---|---|---|---|
| `POST /api/v1/crm/gstin/lookup` | Validate format/checksum & fetch GSTIN details via provider (preview only; never silently overwrites customer master; `forceRefresh` restricted & rate-limited) | Req: `{ gstin, forceRefresh? }` → `200 { gstin, normalizedStatus, registrationStatusRaw, legalName, tradeName, stateCode, stateName, principalPlaceOfBusiness, constitutionOfBusiness, registrationDate, jurisdictionInfo, providerName, providerRefId, cached }` · Errors: `400 INVALID_GSTIN_FORMAT`, `403 SCOPE_FORBIDDEN` (`forceRefresh` restricted), `429 RATE_LIMITED`, `503 GSTIN_PROVIDER_UNAVAILABLE` (provider errors sanitized; zero credentials/raw provider secrets leaked) | `crm.gstin.lookup` (`superadmin` Global, `finance_admin` BU, `business_unit_admin` BU, `city_manager` City); `forceRefresh` restricted to `superadmin` / `finance_admin` with per-actor & per-BU rate limit; Reason: No; Audit: immutable `gstin_verification_logs` on every attempt (distinguishing `verified` vs. `manual_portal_checked`); Read/Lookup (no `Idempotency-Key` required) |
| `GET /api/v1/crm/customers/:id/gst-registrations` | List all active & historical GSTINs for a customer | `200 { registrations: [...] }` · Errors: `403 SCOPE_FORBIDDEN`, `404 CUSTOMER_NOT_FOUND` | `crm.gstin.lookup` (or `crm.customers.read`); Customer within actor's BU/City scope (or `portal.self.read` + `customer_id === scope.customerId`); Reason: No; Audit: access-audit event logged on read/export; Read-only (no `Idempotency-Key`) |
| `POST /api/v1/crm/customers/:id/gst-registrations` | Save reviewed GSTIN profile for customer (after Admin review; manual portal check remains `manual_portal_checked` with server-derived `checked_by`/`checked_at`) | Req: `{ gstin, legalName, tradeName, stateCode, principalPlaceOfBusiness, isDefault?, verificationLogId?, manualPortalEvidence?: { portalReferenceOrNote, observedRegistrationStatus }, idempotencyKey }` → `201 { registration }` · Errors: `400 INVALID_GSTIN_FORMAT`, `403 SCOPE_FORBIDDEN`, `409 DUPLICATE_ACTIVE_GSTIN` | `crm.gstin.manage` (`superadmin` Global, `finance_admin` BU, `business_unit_admin` BU; `city_manager` denied); Customer within BU scope; Reason: No; Audit: `audit_logs` (`after_state`, `changed_by`); `Idempotency-Key` required (`operation + customerId`) |
| `PATCH /api/v1/crm/customers/:id/gst-registrations/:regId` | Set default billing GSTIN or deactivate (`gstin` immutable; never hard-delete; preserves history) | Req: `{ isDefault?, isActive?, deactivationReason?, idempotencyKey }` → `200 { registration }` · Errors: `400 REASON_REQUIRED` (on deactivation), `403 SCOPE_FORBIDDEN`, `404 REGISTRATION_NOT_FOUND` | `crm.gstin.manage` (`superadmin` Global, `finance_admin` BU, `business_unit_admin` BU); Customer & registration within BU scope; Reason: **Yes** on deactivation (`isActive: false`); Audit: `audit_logs` (`before_state`/`after_state`, `changed_by`); `Idempotency-Key` required (`operation + regId`) |

### 9.2 Billing Documents, Series Setup & Tax Policy (`/api/v1/finance/*`)

**Idempotency, Read-Only & Atomicity Contract:**
- **Mutations vs. Read-Only Operations:** `Idempotency-Key` (header or body `idempotencyKey`) is **mandatory (`400 IDEMPOTENCY_KEY_REQUIRED` if missing)** on **every** state-mutating endpoint across §9.1 and §9.2 (`POST`/`PUT`/`PATCH` mutations, including draft creation/editing, series creation/activation/supersession/closure, supplier registration changes, and branding updates). Genuinely read-only endpoints (`GET` endpoints, `POST /crm/gstin/lookup`, and `POST /finance/documents/preview`) do **not** require `Idempotency-Key` and instead enforce D-17 read permissions, BU/City scope, rate limiting, and access auditing.
- **Key Scoping & Concurrent Duplicate Handling:** Scoped by `(operation_name, scope_id, idempotency_key)` where `scope_id` is `business_unit_id`, `supplier_gst_registration_id`, `customer_id`, or `global` (per §9.3). Backed by a `UNIQUE` database constraint: concurrent requests with the same key serialize *before* acquiring sequence/balance locks and return the original committed response (`200`/`201`, `idempotentReplay: true`) without duplicate side effects. Payload mismatch with the same key fails closed (`409 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH`).
- **Retry & Failure Behaviour:** Transient failures before `COMMIT` roll back all state/sequence/ledger mutations cleanly so the client may safely retry with the same `Idempotency-Key`. Once committed, retries return the cached original response (`idempotentReplay: true`) without re-executing business logic or consuming a second serial number.
- **Atomic Issuance & Payment Receipt Projection:** Sequence allocation, `billing_documents` insert/update, `invoice_lines` insert, and `financial_ledger_entries` posting execute inside one PostgreSQL `BEGIN ... COMMIT` transaction. Likewise, confirming a payment (`POST /api/v1/finance/payments/:id/verify` or direct confirmed payment) atomically projects the 1:1 `payment_receipt` into `billing_documents` in the same transaction; duplicate projection attempts fail closed with `409 DUPLICATE_PAYMENT_RECEIPT`.
- **Series Activation & Supersession Race Handling:** `POST /api/v1/finance/series/:id/activate` and `POST /api/v1/finance/series/:id/supersede` acquire `SELECT ... FOR UPDATE` on existing series for `(doc_type, scope_type, scope_id, financial_year)`. Re-activating the *same* active series returns idempotent `200`; concurrent activation of a *different* series returns `409 ACTIVE_SERIES_ALREADY_EXISTS`; concurrent supersede/activate races return `409 SERIES_RACE_CONFLICT`.

| Method & Path | Purpose | Complete Request / Response & Error Codes |
|---|---|---|
| `POST /api/v1/finance/payments` | Record a new manual payment (mode, `receivingAccountId`, UTR/ref, date, amount; `pending_verification` or `confirmed` per role) | Req: `{ businessUnitId, customerId, bookingId?, contractId?, paymentMode: 'cash'\|'upi'\|'netbanking'\|'bank_transfer', receivingAccountId, amount, paymentDate, referenceNo?, notes?, idempotencyKey }` → `201 { payment, receiptDocument? }` · Errors: `400 VALIDATION_ERROR`, `409 INACTIVE_RECEIVING_ACCOUNT`, `409 DUPLICATE_PAYMENT_RECEIPT`, `403 SCOPE_FORBIDDEN` (requires `finance.payment.record`, BU-scoped) |
| `POST /api/v1/finance/payments/:id/verify` | Confirm or reject a pending payment; atomically projects 1:1 `payment_receipt` on confirmation | Req: `{ decision: 'confirm'\|'reject', reason?, idempotencyKey }` → `200 { payment, receiptDocument?, idempotentReplay? }` · Errors: `409 INVALID_PAYMENT_STATE`, `409 DUPLICATE_PAYMENT_RECEIPT`, `500 RECEIPT_PROJECTION_FAILED` (requires `finance.payment.verify`, BU scope, reason on reject, audited, `Idempotency-Key` required) |
| `POST /api/v1/finance/payments/:id/allocate` | Allocate a confirmed payment (full or partial) to one or multiple eligible documents | Req: `{ allocations: [{ documentId, amount }], idempotencyKey }` → `200 { payment, allocations, updatedDocuments, idempotentReplay? }` · Errors: `400 DUPLICATE_DOCUMENT_IN_REQUEST`, `403 FORBIDDEN` (fail-closed until `OWNER DECISION REQUIRED`), `409 PAYMENT_NOT_CONFIRMED`, `409 INSUFFICIENT_UNALLOCATED_BALANCE`, `409 EXCEEDS_DOCUMENT_OUTSTANDING`, `409 INVALID_DOCUMENT_STATE`, `409 CURRENCY_MISMATCH` (requires `finance.payment.allocate`, BU scope, audited, `Idempotency-Key` required, `FOR UPDATE` on payment & documents ordered by `id ASC`) |
| `POST /api/v1/finance/allocations/:id/reverse` | Reverse an existing payment allocation (preserves original payment & allocation history) | Req: `{ reason, idempotencyKey }` → `200 { reversal, payment, updatedDocument, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `409 ALREADY_REVERSED`, `403 SCOPE_FORBIDDEN` (requires `finance.allocation.reverse`) |
| `POST /api/v1/finance/payments/:id/reverse` | Reverse/correct a confirmed payment via append-only `payment_correction_events` (original `payments` row remains immutable; active allocations must be reversed separately first) | Req: `{ eventType: 'false_confirmation_reversal'\|'bank_upi_bounce'\|'data_entry_reversal'\|'account_reclassification'\|'date_correction', effectiveReceivingAccountId?, effectivePaymentDate?, reason, idempotencyKey }` → `200 { payment, correctionEvent, effectiveProjection, receiptDocument, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `409 ACTIVE_ALLOCATIONS_EXIST`, `409 INVALID_PAYMENT_STATE` (requires `finance.payment.reverse`) |
| `GET /api/v1/finance/payments` | List payment history with receiving account, mode, verification status & allocation summary | Query: `businessUnitId, customerId, receivingAccountId, paymentMode, verificationStatus, fromDate, toDate, limit, offset` → `200 { payments, total }` (requires `finance.ar.view`, BU scope) |
| `GET /api/v1/finance/payments/:id` | Get single payment with verification events, correction events & allocations | `200 { payment, verificationEvents, correctionEvents, allocations, receiptDocument }` · Errors: `404 PAYMENT_NOT_FOUND`, `403 SCOPE_FORBIDDEN` (requires `finance.ar.view`, BU scope) |
| `GET /api/v1/finance/reports/receiving-accounts` | Account-wise payment report (totals by `receiving_account_id`, mode & verification status; includes deactivated accounts with historical payments) | Query: `businessUnitId, fromDate, toDate, includeInactiveAccounts?` → `200 { accounts: [{ receivingAccountId, name, accountType, isActive, confirmedTotal, pendingTotal, reversedTotal, transactionCount }] }` (requires `finance.ar.view`, BU scope) |
| `GET /api/v1/finance/documents` | Search central Document Register | Query: `docType, documentStatus, settlementStatus, businessUnitId, financialYear, customerId, search, limit, offset` → `200 { documents, total, pagination }` (requires `finance.ar.view`, BU/City scope) |
| `GET /api/v1/finance/documents/:id` | Get immutable document detail + allocations + linked notes + credit events | `200 { document, lines, allocations, linkedDocuments, creditPool?, creditEvents }` · Errors: `404 DOCUMENT_NOT_FOUND`, `403 SCOPE_FORBIDDEN` (requires `finance.ar.view`, BU/City scope; returns `credit_document_id` / `parent_document_id` / `target_document_id` events including zero-excess CNs where `credit_balance_id IS NULL`) |
| `POST /api/v1/finance/documents/preview` | Server-side calculation & compliance check (no side effects, no serial consumed) | Req: `{ docType, businessUnitId, customerId, customerGstRegistrationId?, bookingId?, contractId?, lines: [{ description, quantity, unitPrice, discountAmount?, sacHsnCode? }] }` → `200 { eligible, blockers[], warnings[], applicableSeriesId, taxTreatment, computedTotals }` (requires `finance.ar.view`, BU/City scope) |
| `POST /api/v1/finance/documents` | Create draft or directly issue a document (`standard_service_bill`, `tax_invoice`, `bill_of_supply`, `gst_receipt_voucher`, `gst_refund_voucher`; linked adjustments must use `/credit-note`, `/debit-note`, or `/commercial-adjustment`) | Req: `{ mode: 'draft'\|'issue', docType, businessUnitId, cityId?, customerId, customerGstRegistrationId?, bookingId?, contractId?, paymentId?, refundRequestId?, parentDocumentId?, issueDate?, dueDate?, overallDiscount?: { type, value }, customerNotes?, internalNotes?, paperSizeDefault?, lines, idempotencyKey }` → `201 { document, lines, idempotentReplay? }` · Auth: `finance.bill.draft.edit` (`draft`), `finance.bill.standard.issue` (`standard_service_bill`), `finance.invoice.statutory.issue` (statutory), BU/City scope, audited, **`Idempotency-Key` required for both `draft` and `issue`** · Errors: `400 VALIDATION_ERROR`, `400 IDEMPOTENCY_KEY_REQUIRED`, `409 BILLING_SERIES_NOT_CONFIGURED`, `409 BILLING_SERIES_EXHAUSTED`, `409 BILLING_SERIES_FY_MISMATCH`, `409 BILLING_SERIES_FY_CLOSED`, `409 TAX_POLICY_INCOMPLETE`, `409 STATUTORY_DOCUMENT_REQUIRED`, `409 STATUTORY_APPLICABILITY_UNCONFIRMED`, `409 DUPLICATE_REVENUE_DOCUMENT`, `409 BUYER_GSTIN_INVALID`, `409 PAYMENT_LINK_REQUIRED`, `409 REFUND_LINK_REQUIRED` |
| `PATCH /api/v1/finance/documents/:id` | Edit an existing `draft` document (lines, discounts, customer/GSTIN, due date, notes) | Req: `{ version, customerId?, customerGstRegistrationId?, dueDate?, overallDiscount?, customerNotes?, internalNotes?, lines?, idempotencyKey }` → `200 { document, lines, idempotentReplay? }` · Errors: `400 VALIDATION_ERROR`, `400 IDEMPOTENCY_KEY_REQUIRED`, `409 INVALID_DOCUMENT_STATE` (if not `draft`), `409 CONCURRENT_MODIFICATION` (stale `version`) (requires `finance.bill.draft.edit`, BU/City scope, audited, **`Idempotency-Key` required**) |
| `POST /api/v1/finance/documents/:id/void-draft` | Discard an unissued `draft` (`draft → void_draft`) without consuming a serial number | Req: `{ expectedVersion, reason?, idempotencyKey }` → `200 { document, idempotentReplay? }` · Errors: `400 IDEMPOTENCY_KEY_REQUIRED`, `409 INVALID_DOCUMENT_STATE`, `409 CONCURRENT_MODIFICATION` (requires `finance.bill.draft.edit`, BU/City scope, audited, **`Idempotency-Key` required**) |
| `GET /api/v1/finance/documents/:id/render` | Admin print-preview HTML or downloadable PDF in A4/A5 (`internal_notes` excluded on customer output; `Cache-Control: no-store, private`) | Query: `format=pdf\|html`, `paper=A4\|A5` → `200` (`application/pdf` or `text/html`) · Errors: `404 DOCUMENT_NOT_FOUND`, `403 SCOPE_FORBIDDEN`, `410 DOWNLOAD_LINK_EXPIRED` (requires `finance.ar.view` + BU/City scope; audited) |
| `GET /api/v1/finance/my/documents/:id/render` | Customer-scoped PDF/HTML render (`internal_notes` strictly stripped; `Cache-Control: no-store, private`) | Query: `format=pdf\|html`, `paper=A4\|A5` → `200` · Errors: `403 SCOPE_FORBIDDEN` (if `customer_id !== scope.customerId`), `404 DOCUMENT_NOT_FOUND` (requires `portal.self.read`; audited) |
| `POST /api/v1/finance/documents/:id/discount-approval` | Request (`finance.discount.apply`), approve, or reject (`finance.discount.approve`) an exceptional discount on a `draft` (self-approval blocked) | Req: `{ action: 'request'\|'approve'\|'reject', reason?, idempotencyKey }` → `200 { document, approvalEvent }` · Errors: `403 SELF_APPROVAL_FORBIDDEN`, `403 SCOPE_FORBIDDEN`, `409 DISCOUNT_POLICY_NOT_CONFIGURED`, `409 INVALID_DOCUMENT_STATE` |
| `GET /api/v1/finance/branding-settings` | Read canonical `billing_branding_settings` for a Legal Entity or BU (returns fallback defaults or `404 BRANDING_NOT_CONFIGURED` when absent) | Query: `supplierGstRegistrationId?, businessUnitId?` → `200 { settings, source: 'legal_entity'\|'business_unit'\|'fallback' }` · Errors: `404 BRANDING_NOT_CONFIGURED`, `403 SCOPE_FORBIDDEN` (requires `finance.ar.view`) |
| `PUT /api/v1/finance/branding-settings` | Update canonical `billing_branding_settings` (optimistic `expectedVersion`, `Idempotency-Key`, audited `before_state`/`after_state`) | Req: `{ expectedVersion?, supplierGstRegistrationId?, businessUnitId?, logoAssetUrl, brandName, brandTagline?, contactInfo?, footerNotes?, termsText?, defaultPaperSize: 'A4'\|'A5', idempotencyKey }` → `200 { settings }` · Errors: `409 CONCURRENT_MODIFICATION`, `403 SCOPE_FORBIDDEN` (requires `finance.branding.manage`) |
| `POST /api/v1/finance/documents/:id/issue` | Issue an existing `draft` (requires `expectedVersion`; allocates monotonic FY serial & freezes `seller_snapshot` + `branding_snapshot` atomically) | Req: `{ expectedVersion, issueDate?, dueDate?, idempotencyKey }` → `200 { document, idempotentReplay? }` · Auth: `finance.bill.standard.issue` (`standard_service_bill`), `finance.invoice.statutory.issue` (statutory), BU/City scope, audited, `Idempotency-Key` required · Errors: `409 CONCURRENT_MODIFICATION`, `409 DISCOUNT_APPROVAL_REQUIRED`, `409 DISCOUNT_APPROVAL_REJECTED`, `409 INVALID_DOCUMENT_STATE`, `409 BILLING_SERIES_NOT_CONFIGURED`, `409 BILLING_SERIES_EXHAUSTED`, `409 BILLING_SERIES_FY_MISMATCH`, `409 BILLING_SERIES_FY_CLOSED`, `409 TAX_POLICY_INCOMPLETE` |
| `POST /api/v1/finance/documents/:id/cancel` | Cancel an `issued` document (retires serial permanently, reverses unallocated receivable) | Req: `{ reason, idempotencyKey }` → `200 { document, auditEventId, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `409 DOCUMENT_ALREADY_CANCELLED`, `409 ALLOCATED_PAYMENTS_EXIST`, `409 CREDIT_ADJUSTMENTS_EXIST`, `409 WRITE_OFF_EXISTS`, `409 LINKED_ADJUSTMENTS_EXIST`, `409 CANCELLATION_WINDOW_EXPIRED`, `409 INVALID_DOCUMENT_STATE` (requires `finance.invoice.cancel`, BU scope, reason mandatory, audited, `Idempotency-Key` required) |
| `POST /api/v1/finance/documents/:id/write-off` | Write off remaining `outstanding_balance` on an `issued` receivable document (`write_off_records`, sets `settlement_status = 'written_off'`; fail-closed until Owner/Accountant policy approved) | Req: `{ amount, reason, idempotencyKey }` → `201 { writeOffRecord, document, ledgerEntry, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `403 FORBIDDEN` (fail-closed until `OWNER DECISION REQUIRED`), `409 INVALID_DOCUMENT_STATE`, `409 EXCEEDS_DOCUMENT_OUTSTANDING`, `409 WRITE_OFF_POLICY_UNCONFIRMED` (requires `finance.writeoff.approve`, BU scope, reason mandatory, audited, `Idempotency-Key` required, `FOR UPDATE` on document) |
| `POST /api/v1/finance/documents/:id/credit-note` | Issue a linked statutory Credit Note against an `issued` `tax_invoice` or `bill_of_supply` (applies to unpaid receivable first; creates `customer_credit_balances` pool only if `excessCreditGenerated > 0`; always emits `credit_issued` and, if applied > 0, `credit_applied_to_parent` with `credit_balance_id = NULL`) | Req: `{ reason, lines: [{ description, quantity, unitPrice, discountAmount? }], issueDate?, idempotencyKey }` → `201 { creditNote, parentDocument, creditPool: pool \| null, creditAppliedToReceivable, excessCreditGenerated, creditEvents, idempotentReplay? }` · Errors: `409 PARENT_DOCUMENT_REQUIRED`, `409 INVALID_PARENT_DOCUMENT_TYPE`, `409 INVALID_DOCUMENT_STATE`, `409 CREDIT_EXCEEDS_PARENT_VALUE`, `409 BILLING_SERIES_NOT_CONFIGURED`, `409 TAX_POLICY_INCOMPLETE` (requires `finance.invoice.statutory.issue`, BU scope, reason mandatory, audited, `Idempotency-Key` required, `FOR UPDATE` on parent) |
| `POST /api/v1/finance/documents/:id/debit-note` | Issue a linked statutory Debit Note against an `issued` `tax_invoice` or `bill_of_supply` | Req: `{ reason, lines: [{ description, quantity, unitPrice, discountAmount? }], issueDate?, idempotencyKey }` → `201 { debitNote, parentDocument, idempotentReplay? }` · Errors: `409 PARENT_DOCUMENT_REQUIRED`, `409 INVALID_PARENT_DOCUMENT_TYPE`, `409 INVALID_DOCUMENT_STATE`, `409 BILLING_SERIES_NOT_CONFIGURED`, `409 TAX_POLICY_INCOMPLETE` (requires `finance.invoice.statutory.issue`, BU scope, reason mandatory, audited, `Idempotency-Key` required, `FOR UPDATE` on parent) |
| `POST /api/v1/finance/documents/:id/commercial-adjustment` | Issue a BU-scoped `commercial_adjustment_note` against an `issued` `standard_service_bill` (non-statutory, ₹0 GST; creates `customer_credit_balances` pool only when `direction='credit'` and `excessCreditGenerated > 0`) | Req: `{ direction: 'credit'\|'debit', reason, lines: [{ description, quantity, unitPrice }], issueDate?, idempotencyKey }` → `201 { adjustmentDocument, parentDocument, creditPool?: pool \| null, creditAppliedToReceivable?, excessCreditGenerated?, creditEvents?, idempotentReplay? }` · Errors: `409 PARENT_DOCUMENT_REQUIRED`, `409 INVALID_PARENT_DOCUMENT_TYPE`, `409 INVALID_DOCUMENT_STATE`, `409 CREDIT_EXCEEDS_PARENT_VALUE`, `409 BILLING_SERIES_NOT_CONFIGURED` (requires `finance.bill.standard.issue`, BU scope, reason mandatory, audited, `Idempotency-Key` required, `FOR UPDATE` on parent) |
| `GET /api/v1/finance/customer-credits` | List excess customer credit pools (`available`, `reserved`, `applied`, `refunded`) | Query: `customerId, businessUnitId` → `200 { credits: [...] }` (requires `finance.ar.view`, BU scope, read-only; zero-excess CNs appear under `/documents/:id` rather than creating empty ₹0 pools) |
| `GET /api/v1/finance/customer-credits/:id/events` | List append-only `customer_credit_events` history for a credit pool (including originating CN's `credit_issued` / `credit_applied_to_parent` document-level events) | `200 { credit, events: [...] }` · Errors: `404 CREDIT_NOT_FOUND`, `403 SCOPE_FORBIDDEN` (requires `finance.ar.view`, BU scope, read-only) |
| `POST /api/v1/finance/customer-credits/:id/apply` | Apply remaining unapplied customer credit to another open bill/invoice (`targetDocumentId !== parent_document_id`, updates `external_credit_applied_amount`; subject to Owner/CA carry-forward policy) | Req: `{ targetDocumentId, amount, idempotencyKey }` → `200 { creditBalance, targetDocument, idempotentReplay? }` · Errors: `403 FORBIDDEN` (fail-closed until `OWNER DECISION REQUIRED`), `409 INSUFFICIENT_UNAPPLIED_CREDIT`, `409 EXCEEDS_DOCUMENT_OUTSTANDING`, `409 CUSTOMER_MISMATCH`, `409 BU_MISMATCH`, `409 INVALID_DOCUMENT_STATE`, `409 USE_REAPPLY_TO_PARENT`, `409 CARRY_FORWARD_POLICY_UNCONFIRMED` (requires `finance.customer_credit.apply`, BU scope, audited, `Idempotency-Key` required, `FOR UPDATE` on credit & target doc) |
| `POST /api/v1/finance/customer-credits/:id/reapply-to-parent` | Explicitly reclassify/re-apply unapplied excess credit to original parent receivable after payment allocation reversal (Alternative 2; fail-closed until CA/Owner decision) | Req: `{ amount, reason, idempotencyKey }` → `200 { creditBalance, parentDocument, event, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `403 FORBIDDEN` (fail-closed until `OWNER DECISION REQUIRED`), `409 REAPPLICATION_POLICY_UNCONFIRMED`, `409 INSUFFICIENT_UNAPPLIED_CREDIT`, `409 EXCEEDS_DOCUMENT_OUTSTANDING`, `409 INVALID_DOCUMENT_STATE` (requires `finance.customer_credit.apply`, BU scope, reason mandatory, audited, `Idempotency-Key` required, `FOR UPDATE` on credit & parent) |
| `POST /api/v1/finance/customer-credits/:id/reverse-application` | Reverse a prior `credit_applied_to_other_doc` application (if permitted by CA/Owner policy; decrements `external_credit_applied_amount`; never misuses parent reclassification) | Req: `{ applicationEventId, reason, idempotencyKey }` → `200 { creditBalance, targetDocument, reversalEvent, idempotentReplay? }` · Errors: `403 FORBIDDEN` (fail-closed), `400 REASON_REQUIRED`, `409 APPLICATION_REVERSAL_UNCONFIRMED`, `409 ALREADY_REVERSED`, `409 WRITE_OFF_EXISTS` (requires `finance.customer_credit.apply`, BU scope, reason mandatory, audited, `Idempotency-Key` required, `FOR UPDATE` on event, credit & target doc) |
| `POST /api/v1/finance/refunds` | Request a refund from **one** explicit source (`customer_credit` OR `unallocated_payment` [incl. `gst_receipt_voucher` advances], never combined); reserves funds (`requested`) without posting cash/bank payout | Req: `{ sourceType: 'customer_credit'\|'unallocated_payment', sourceId, amount, reason, idempotencyKey }` → `201 { refundRequest, sourceBalance, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `403 FORBIDDEN` (fail-closed), `409 REFUND_SOURCE_MISMATCH`, `409 REFUND_EXCEEDS_AVAILABLE_CREDIT`, `409 REFUND_EXCEEDS_UNALLOCATED_PAYMENT`, `409 D13_REFUND_POLICY_UNCONFIRMED` (requires `finance.refund.request`, BU scope, reason mandatory, audited, `Idempotency-Key` required, `FOR UPDATE` on source, **no cash/bank ledger entry**) |
| `POST /api/v1/finance/refunds/:id/approve` | Approve or reject a `requested` refund (self-approval blocked; D-13 thresholds enforced—fails closed `maxThreshold = 0` until Owner configures; rejected releases reservation) | Req: `{ decision: 'approve'\|'reject', reason?, idempotencyKey }` → `200 { refundRequest, idempotentReplay? }` · Errors: `403 SELF_APPROVAL_FORBIDDEN`, `409 INVALID_REFUND_STATE`, `409 D13_THRESHOLD_EXCEEDED` (requires `finance.refund.approve`, BU scope, reason mandatory on reject, audited, `Idempotency-Key` required, **does not execute payout**) |
| `POST /api/v1/finance/refunds/:id/execute` | Execute and confirm an `approved` refund payout (posts cash/bank ledger entry and issues linked `gst_refund_voucher` if CA-required) | Req: `{ refundMode, payoutReference, executionDate, idempotencyKey }` → `200 { refundRequest, ledgerEntry, gstRefundVoucher?, idempotentReplay? }` · Errors: `403 FORBIDDEN` (fail-closed), `409 INVALID_REFUND_STATE`, `409 TAX_POLICY_INCOMPLETE` (if statutory `gst_refund_voucher` required) (requires `finance.refund.execute`, BU scope, audited, `Idempotency-Key` required, `FOR UPDATE` on `refund_requests` + source) |
| `POST /api/v1/finance/refunds/:id/reverse` | Compensating reversal/correction of a failed or bounced executed refund (if legally/operationally permitted, CA-gated) | Req: `{ reason, payoutFailureReference?, idempotencyKey }` → `200 { refundRequest, compensatingLedgerEntry, sourceBalance, idempotentReplay? }` · Errors: `403 FORBIDDEN` (fail-closed), `400 REASON_REQUIRED`, `409 REFUND_REVERSAL_UNCONFIRMED`, `409 INVALID_REFUND_STATE`, `409 ALREADY_REVERSED` (requires `finance.refund.execute`, BU scope, reason mandatory, audited, `Idempotency-Key` required) |
| `GET /api/v1/finance/series` | List billing number series by scope, FY, and status | Query: `docType, scopeType, scopeId, financialYear, status` → `200 { series: [...] }` (requires `finance.ar.view`, BU scope, read-only) |
| `POST /api/v1/finance/series` | Create `draft` series configuration & preview first generated number | Req: `{ docType, scopeType, scopeId, financialYear, prefix, startingSerial, paddingWidth?, maxSerial?, idempotencyKey }` → `201 { series, firstGeneratedPreview, nextGeneratedPreview, idempotentReplay? }` · Errors: `400 INVALID_SERIES_CONFIG`, `400 IDEMPOTENCY_KEY_REQUIRED`, `409 SERIES_OVERLAP_DETECTED` (requires `finance.series.manage`, BU/global scope, audited, **`Idempotency-Key` required**) |
| `POST /api/v1/finance/series/:id/activate` | Explicitly activate a `draft` series (idempotent for same series; serialized against concurrent activations) | Req: `{ idempotencyKey }` → `200 { series, idempotentReplay? }` · Errors: `400 IDEMPOTENCY_KEY_REQUIRED`, `409 ACTIVE_SERIES_ALREADY_EXISTS`, `409 SERIES_OVERLAP_DETECTED`, `409 BILLING_SERIES_FY_CLOSED`, `409 TAX_POLICY_INCOMPLETE` (requires `finance.series.manage`, BU/global scope, audited, **`Idempotency-Key` required**) |
| `POST /api/v1/finance/series/:id/supersede` | Controlled post-activation replacement of an `active` series (serialized via `FOR UPDATE`) | Req: `{ reason, replacementPrefix, replacementStartingSerial, paddingWidth?, maxSerial?, idempotencyKey }` → `200 { supersededSeries, newSeries, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `400 IDEMPOTENCY_KEY_REQUIRED`, `409 SERIES_OVERLAP_DETECTED`, `409 SERIES_RACE_CONFLICT`, `409 INVALID_SERIES_STATE` (requires `finance.series.manage`, reason mandatory, audited, **`Idempotency-Key` required**) |
| `POST /api/v1/finance/series/:id/close-fy` | Close an `active` (used or unused) series after FY end (`31 March`, `Asia/Kolkata`) into `closed_fy` | Req: `{ reason?, idempotencyKey }` → `200 { series, idempotentReplay? }` · Errors: `400 IDEMPOTENCY_KEY_REQUIRED`, `409 FY_NOT_YET_ENDED`, `409 INVALID_SERIES_STATE` (requires `finance.series.manage`, BU/global scope, audited, **`Idempotency-Key` required**) |
| `GET /api/v1/finance/supplier-registrations` | List supplier legal entities / GSTINs & series status | Query: `businessUnitId?, isActive?` → `200 { registrations: [...] }` (requires `finance.ar.view`, filtered by authorized BU, read-only) |
| `POST /api/v1/finance/supplier-registrations` | Configure supplier legal entity, GSTIN, state code & effective dates | Req: `{ businessUnitIds: [], legalEntityName, gstin, stateCode, registrationType: 'regular'\|'composition', effectiveFrom, effectiveTo?, idempotencyKey }` → `201 { registration, idempotentReplay? }` · Errors: `400 INVALID_GSTIN_FORMAT`, `400 IDEMPOTENCY_KEY_REQUIRED`, `403 SCOPE_FORBIDDEN`, `409 DUPLICATE_SUPPLIER_GSTIN` (requires `finance.gst.policy.manage`, global scope, audited, **`Idempotency-Key` required**) |
| `PATCH /api/v1/finance/supplier-registrations/:id` | Update supplier registration effective end date or active status (never alters past issued `seller_snapshot`) | Req: `{ expectedVersion, isActive?, effectiveTo?, reason, idempotencyKey }` → `200 { registration, idempotentReplay? }` · Errors: `400 REASON_REQUIRED`, `400 IDEMPOTENCY_KEY_REQUIRED`, `409 CONCURRENT_MODIFICATION`, `403 SCOPE_FORBIDDEN` (requires `finance.gst.policy.manage`, global scope, reason mandatory, audited, **`Idempotency-Key` required**) |

### 9.3 Complete State-Mutating Endpoint Idempotency & Security Audit Matrix

Every state-mutating endpoint in §9.1 and §9.2 enforces `X-CSRF-Token` (on cookie-authenticated sessions), `Idempotency-Key` (`400 IDEMPOTENCY_KEY_REQUIRED` if missing; `409 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH` if reused with a different payload), D-17/§10.1 RBAC + BU/City scope, immutable `audit_logs` capture, and transactional row locking (`BEGIN ... COMMIT` with rollback-safe retry):

| Mutation Endpoint | Idempotency Scope | Permission & Scope | Mandatory Reason/Ref | Audit Event | Row Lock (`FOR UPDATE`) & Conflict Codes |
|---|---|---|---|---|---|
| `POST /crm/customers/:id/gst-registrations` | `(op, customerId, key)` | `crm.gstin.manage` · BU | `gstin` (valid mod-36) | `audit_logs` | Lock `customers` row · `409 DUPLICATE_ACTIVE_GSTIN` |
| `PATCH /crm/customers/:id/gst-registrations/:regId` | `(op, regId, key)` | `crm.gstin.manage` · BU | `deactivationReason` if `isActive:false` | `audit_logs` | Lock `customer_gst_registrations` · `400 REASON_REQUIRED`, `404` |
| `POST /finance/payments` | `(op, buId, key)` | `finance.payment.record` · BU | `receivingAccountId`, `paymentMode` | `payments` + `audit_logs` | Lock `receiving_accounts` + `document_sequences` · `409 INACTIVE_RECEIVING_ACCOUNT`, `409 DUPLICATE_PAYMENT_RECEIPT` |
| `POST /finance/payments/:id/verify` | `(op, paymentId, key)` | `finance.payment.verify` · BU | `reason` on reject | `payment_verification_events` | Lock `payments` + `document_sequences` · `409 INVALID_PAYMENT_STATE`, `409 DUPLICATE_PAYMENT_RECEIPT`, `500 RECEIPT_PROJECTION_FAILED` |
| `POST /finance/payments/:id/allocate` | `(op, paymentId, key)` | `finance.payment.allocate` (`OWNER DECISION REQUIRED`) · BU | `allocations[]` | `payment_allocations` + `audit_logs` | Lock `payments` then `billing_documents` (`id ASC`) · `403`, `409 PAYMENT_NOT_CONFIRMED`, `409 INSUFFICIENT_UNALLOCATED_BALANCE`, `409 EXCEEDS_DOCUMENT_OUTSTANDING` |
| `POST /finance/allocations/:id/reverse` | `(op, allocationId, key)` | `finance.allocation.reverse` · BU | `reason` | `audit_logs` + ledger reversal | Lock `payment_allocations` + `payments` + `billing_documents` · `400 REASON_REQUIRED`, `409 ALREADY_REVERSED` |
| `POST /finance/payments/:id/reverse` | `(op, paymentId, key)` | `finance.payment.reverse` · BU | `reason`, `eventType` | `payment_correction_events` + `audit_logs` | Lock `payments` · `400 REASON_REQUIRED`, `409 ACTIVE_ALLOCATIONS_EXIST`, `409 INVALID_PAYMENT_STATE` |
| `POST /finance/documents` (`draft` & `issue`) | `(op, buId, key)` | `draft.edit` / `standard.issue` / `statutory.issue` · BU/City | `lines[]` (+ links if voucher) | `billing_documents` + `audit_logs` | Lock `billing_number_series` (if `issue`) · `409 BILLING_SERIES_NOT_CONFIGURED`, `409 TAX_POLICY_INCOMPLETE`, `409 STATUTORY_DOCUMENT_REQUIRED` |
| `PATCH /finance/documents/:id` | `(op, docId, key)` | `finance.bill.draft.edit` · BU/City | `version` | `audit_logs` | Lock `billing_documents` · `409 INVALID_DOCUMENT_STATE`, `409 CONCURRENT_MODIFICATION` |
| `POST /finance/documents/:id/void-draft` | `(op, docId, key)` | `finance.bill.draft.edit` · BU/City | `expectedVersion` | `audit_logs` | Lock `billing_documents` · `409 INVALID_DOCUMENT_STATE`, `409 CONCURRENT_MODIFICATION` |
| `POST /finance/documents/:id/issue` | `(op, docId, key)` | `standard.issue` / `statutory.issue` · BU/City | `expectedVersion` | `billing_documents` + `audit_logs` | Lock `billing_documents` + `billing_number_series` · `409 CONCURRENT_MODIFICATION`, `409 DISCOUNT_APPROVAL_REQUIRED`, `409 BILLING_SERIES_FY_MISMATCH`, `409 TAX_POLICY_INCOMPLETE` |
| `POST /finance/documents/:id/cancel` | `(op, docId, key)` | `finance.invoice.cancel` · BU | `reason` | `audit_logs` + ledger reversal | Lock `billing_documents` · `409 DOCUMENT_ALREADY_CANCELLED`, `409 ALLOCATED_PAYMENTS_EXIST`, `409 CREDIT_ADJUSTMENTS_EXIST`, `409 WRITE_OFF_EXISTS`, `409 LINKED_ADJUSTMENTS_EXIST` |
| `POST /finance/documents/:id/write-off` | `(op, docId, key)` | `finance.writeoff.approve` (`OWNER DECISION REQUIRED`) · BU | `amount`, `reason` | `write_off_records` + `financial_ledger_entries` | Lock `billing_documents` · `403`, `409 INVALID_DOCUMENT_STATE`, `409 EXCEEDS_DOCUMENT_OUTSTANDING`, `409 WRITE_OFF_POLICY_UNCONFIRMED` |
| `POST /finance/documents/:id/credit-note` | `(op, parentDocId, key)` | `finance.invoice.statutory.issue` · BU | `reason`, `lines[]` | `billing_documents` + `customer_credit_events` (`credit_document_id`, `credit_balance_id` on excess only) + `audit_logs` | Lock parent `billing_documents` + `billing_number_series` · `409 INVALID_PARENT_DOCUMENT_TYPE`, `409 CREDIT_EXCEEDS_PARENT_VALUE`, `409 TAX_POLICY_INCOMPLETE` |
| `POST /finance/documents/:id/debit-note` | `(op, parentDocId, key)` | `finance.invoice.statutory.issue` · BU | `reason`, `lines[]` | `billing_documents` + `audit_logs` | Lock parent `billing_documents` + `billing_number_series` · `409 PARENT_DOCUMENT_REQUIRED`, `409 INVALID_PARENT_DOCUMENT_TYPE`, `409 TAX_POLICY_INCOMPLETE` |
| `POST /finance/documents/:id/commercial-adjustment` | `(op, parentDocId, key)` | `finance.bill.standard.issue` · BU | `direction`, `reason`, `lines[]` | `billing_documents` + `customer_credit_events` (`credit_document_id`, `credit_balance_id` on excess only) + `audit_logs` | Lock parent `billing_documents` + `billing_number_series` · `409 INVALID_PARENT_DOCUMENT_TYPE`, `409 CREDIT_EXCEEDS_PARENT_VALUE`, `409 BILLING_SERIES_NOT_CONFIGURED` |
| `POST /finance/documents/:id/discount-approval` | `(op, docId, key)` | `discount.apply` (`request`, BU/City) / `discount.approve` (BU) | `reason` on reject | `audit_logs` | Lock draft `billing_documents` · `403 SELF_APPROVAL_FORBIDDEN`, `409 DISCOUNT_POLICY_NOT_CONFIGURED` |
| `POST /finance/customer-credits/:id/apply` | `(op, creditId, key)` | `finance.customer_credit.apply` (`OWNER DECISION REQUIRED`) · BU | `targetDocumentId`, `amount` | `customer_credit_events` + `audit_logs` | Lock `customer_credit_balances` + target `billing_documents` · `403`, `409 INSUFFICIENT_UNAPPLIED_CREDIT`, `409 USE_REAPPLY_TO_PARENT`, `409 CARRY_FORWARD_POLICY_UNCONFIRMED` |
| `POST /finance/customer-credits/:id/reapply-to-parent` | `(op, creditId, key)` | `finance.customer_credit.apply` (`OWNER DECISION REQUIRED`) · BU | `reason`, `amount` | `customer_credit_events` (`excess_credit_reapplied_to_parent`) | Lock `customer_credit_balances` + parent `billing_documents` · `400 REASON_REQUIRED`, `403`, `409 REAPPLICATION_POLICY_UNCONFIRMED`, `409 INSUFFICIENT_UNAPPLIED_CREDIT`, `409 EXCEEDS_DOCUMENT_OUTSTANDING` |
| `POST /finance/customer-credits/:id/reverse-application` | `(op, creditId, key)` | `finance.customer_credit.apply` (`OWNER DECISION REQUIRED`) · BU | `reason`, `applicationEventId` | `customer_credit_events` (`credit_application_reversed`) | Lock `customer_credit_events` + `customer_credit_balances` + target `billing_documents` · `403`, `409 APPLICATION_REVERSAL_UNCONFIRMED`, `409 ALREADY_REVERSED`, `409 WRITE_OFF_EXISTS` |
| `POST /finance/refunds` | `(op, sourceId, key)` | `finance.refund.request` (`OWNER DECISION REQUIRED`) · BU | `sourceType`, `sourceId`, `reason` | `refund_requests` + `customer_credit_events` | Lock source (`customer_credit_balances` OR `payments`) · `403`, `409 REFUND_SOURCE_MISMATCH`, `409 REFUND_EXCEEDS_AVAILABLE_CREDIT`, `409 REFUND_EXCEEDS_UNALLOCATED_PAYMENT`, `409 D13_REFUND_POLICY_UNCONFIRMED` |
| `POST /finance/refunds/:id/approve` | `(op, refundId, key)` | `finance.refund.approve` (`D-13`, fail-closed `maxThreshold = 0`) · BU | `reason` on reject | `refund_requests` + `customer_credit_events` | Lock `refund_requests` (+ source on reject) · `403 SELF_APPROVAL_FORBIDDEN`, `409 INVALID_REFUND_STATE`, `409 D13_THRESHOLD_EXCEEDED` |
| `POST /finance/refunds/:id/execute` | `(op, refundId, key)` | `finance.refund.execute` (`OWNER DECISION REQUIRED`) · BU | `refundMode`, `payoutReference` | `financial_ledger_entries` + `customer_credit_events` | Lock `refund_requests` + source + `billing_number_series` (if voucher) · `403`, `409 INVALID_REFUND_STATE`, `409 TAX_POLICY_INCOMPLETE` |
| `POST /finance/refunds/:id/reverse` | `(op, refundId, key)` | `finance.refund.execute` (`OWNER DECISION REQUIRED`) · BU | `reason` | `financial_ledger_entries` + `customer_credit_events` | Lock `refund_requests` + source · `403`, `409 REFUND_REVERSAL_UNCONFIRMED`, `409 INVALID_REFUND_STATE`, `409 ALREADY_REVERSED` |
| `PUT /finance/branding-settings` | `(op, scopeId, key)` | `finance.branding.manage` · BU/Global | `expectedVersion` | `audit_logs` | Lock `billing_branding_settings` · `409 CONCURRENT_MODIFICATION` |
| `POST /finance/series` | `(op, scopeId, key)` | `finance.series.manage` · BU/Global | `prefix`, `startingSerial`, `financialYear` | `audit_logs` | Lock scope key in `billing_number_series` · `409 SERIES_OVERLAP_DETECTED` |
| `POST /finance/series/:id/activate` | `(op, seriesId, key)` | `finance.series.manage` · BU/Global | None | `audit_logs` | Lock series rows for `(doc_type, scope, FY)` · `409 ACTIVE_SERIES_ALREADY_EXISTS`, `409 SERIES_OVERLAP_DETECTED`, `409 TAX_POLICY_INCOMPLETE` |
| `POST /finance/series/:id/supersede` | `(op, seriesId, key)` | `finance.series.manage` · BU/Global | `reason`, replacement serial | `audit_logs` | Lock `billing_number_series` rows · `409 SERIES_RACE_CONFLICT`, `409 SERIES_OVERLAP_DETECTED` |
| `POST /finance/series/:id/close-fy` | `(op, seriesId, key)` | `finance.series.manage` · BU/Global | `reason` (optional) | `audit_logs` | Lock `billing_number_series` row · `409 FY_NOT_YET_ENDED`, `409 INVALID_SERIES_STATE` |
| `POST /finance/supplier-registrations` | `(op, global, key)` | `finance.gst.policy.manage` · Global | `gstin`, `stateCode`, `effectiveFrom` | `audit_logs` | Lock `supplier_gst_registrations` · `409 DUPLICATE_SUPPLIER_GSTIN` |
| `PATCH /finance/supplier-registrations/:id` | `(op, regId, key)` | `finance.gst.policy.manage` · Global | `expectedVersion`, `reason` | `audit_logs` | Lock `supplier_gst_registrations` · `409 CONCURRENT_MODIFICATION` |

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
| `finance.payment.allocate` | None assigned by default (`OWNER DECISION REQUIRED` — fail-closed `403 FORBIDDEN`) | N/A | No | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.customer_credit.apply` | None assigned by default (`OWNER DECISION REQUIRED` — fail-closed `403 FORBIDDEN`) | N/A | No | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.payment.verify` | `superadmin` (Global), `finance_admin` (BU) | No | Yes (on reject) | Yes (`payment_verification_events`) | Proposed (`OWNER DECISION REQUIRED` for non-finance) |
| `finance.payment.reverse` | `superadmin` (Global), `finance_admin` (BU) | N/A | Yes | Yes (`payment_correction_events` + `audit_logs`) | Proposed |
| `finance.allocation.reverse` | `superadmin` (Global), `finance_admin` (BU) | N/A | Yes | Yes | D-17 + Proposed |
| `finance.bill.draft.edit` | `superadmin` (Global), `finance_admin` (BU); `business_unit_admin` / `city_manager` (`OWNER DECISION REQUIRED`) | N/A | No | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.bill.standard.issue` | `superadmin` (Global), `finance_admin` (BU); `business_unit_admin` / `city_manager` (`OWNER DECISION REQUIRED`) | N/A | No | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.discount.apply` | `superadmin` (Global); `finance_admin` / `business_unit_admin` (`OWNER DECISION REQUIRED` for caps) | N/A | No (Yes on override) | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.discount.approve` | `superadmin` (Global), `finance_admin` (BU) (`OWNER DECISION REQUIRED` for hierarchy) | **No** (`403 SELF_APPROVAL_FORBIDDEN`) | Yes (on reject) | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.invoice.statutory.issue` | `superadmin` (Global), `finance_admin` (BU) | N/A | No (Yes for CN/DN) | Yes | Proposed |
| `finance.invoice.cancel` | `superadmin` (Global), `finance_admin` (BU) | N/A | Yes | Yes | Proposed |
| `finance.writeoff.approve` | None assigned by default (`OWNER DECISION REQUIRED` — fail-closed `403 FORBIDDEN`) | No | Yes | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.series.manage` | `superadmin` (Global: Standard + Commercial Adjustment + Statutory), `finance_admin` (BU: `standard_service_bill` and BU-scoped `commercial_adjustment_note` only; Statutory GST series denied) | N/A | Yes (on `supersede`) | Yes | Proposed |
| `finance.refund.approve` | `superadmin` (Global); `finance_admin` (BU, subject to D-13 threshold; fail-closed `maxThreshold = 0` until configured) | No | Yes (on reject) | Yes | D-13 (`OWNER DECISION REQUIRED`) |
| `finance.refund.request` | None assigned by default (`OWNER DECISION REQUIRED` — fail-closed `403 FORBIDDEN`) | N/A | Yes | Yes | Proposed (`OWNER DECISION REQUIRED`) |
| `finance.refund.execute` | None assigned by default (`OWNER DECISION REQUIRED` — fail-closed `403 FORBIDDEN`) | No | No | Yes | Proposed (`OWNER DECISION REQUIRED`) |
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
     - Cancellation accounting invariant: `cancelled_amount = total_amount`, `outstanding_balance = 0`, `credited_amount = 0`, `total_credited_issued = 0`, `external_credit_applied_amount = 0`, `total_amount = allocated_amount + credited_amount + external_credit_applied_amount + written_off_amount + cancelled_amount + outstanding_balance` holds; original `immutable_snapshot` and `document_number` remain unchanged.
     - Cancelled document receivable/revenue/tax ledger reversals post compensating entries atomically without deleting original ledger entries.
     - Cancellation blocked after an existing Credit Note / credit adjustment (`409 CREDIT_ADJUSTMENTS_EXIST` even if fully paid with `credited_amount = 0` and `total_credited_issued > 0`), after cross-document customer credit application (`external_credit_applied_amount > 0`, `409 CREDIT_ADJUSTMENTS_EXIST`), after a write-off (`409 WRITE_OFF_EXISTS`), with active payment allocation (`409 ALLOCATED_PAYMENTS_EXIST`), or when linked adjustment documents exist (`409 LINKED_ADJUSTMENTS_EXIST`).
     - Draft voiding (`POST /documents/:id/void-draft`) discards a `draft` without consuming a serial number (`409 INVALID_DOCUMENT_STATE` if `issued`).
     - Write-off (`POST /documents/:id/write-off`) remains fail-closed (`403`) until `finance.writeoff.approve` and write-off policy are configured, and updates `written_off_amount`, `outstanding_balance = 0`, and `settlement_status = 'written_off'`.
     - Cancellation after payment allocation reversal succeeds atomically, preserving original payment, allocation, and document snapshots.
     - Repeated cancellation request with the same `Idempotency-Key` returns idempotent replay without double-reversing revenue; different key returns `409 DOCUMENT_ALREADY_CANCELLED`.
     - Payment allocation reversal after `paid` transitions `paid → partially_paid` or `unpaid` (or derived `overdue` if past `due_date`).
   - **Credit Note, Debit Note & Commercial Adjustment Tests (Proposed Only):**
     - Commercial credit adjustment (`commercial_adjustment_note`, `direction='credit'`) against a `standard_service_bill` uses BU-scoped numbering (`tax_treatment = 'not_applicable'`, ₹0 GST), reduces parent `outstanding_balance` via `parent.credited_amount`, and never creates a statutory GST Credit Note.
     - Commercial debit adjustment (`commercial_adjustment_note`, `direction='debit'`) increases customer receivable exactly once and reconciles cleanly in customer statements and outstanding balance reports.
     - Commercial adjustment rendering displays `"Commercial Adjustment Note (Non-Statutory)"`, parent reference, direction, original/adjustment amounts, revised balance, and non-statutory disclaimer in A4/A5 PDF/print.
     - Multiple partial Credit Notes against one parent document succeed up to `parent.total_amount - parent.written_off_amount` and block excess (`409 CREDIT_EXCEEDS_PARENT_VALUE`).
     - **Unpaid, Partially Paid & Fully Paid Credit Adjustments (Proposed Only):**
       - *Zero-excess Credit Note (no pool created):* Unpaid parent (₹10,000, ₹0 allocated) → ₹2,000 credit sets `credit_applied_at_issuance = 2,000`, `excess_credit_generated = 0`, `credited_amount = 2,000`, `outstanding_balance = 8,000`; **zero** rows created in `customer_credit_balances`; `customer_credit_events` records `credit_issued (₹2,000, credit_balance_id = NULL)` and `credit_applied_to_parent (₹2,000, credit_balance_id = NULL)` with mandatory `credit_document_id` and `parent_document_id` (inspectable via `GET /documents/:id`). DB constraints reject creating a `₹0` pool row or inserting pool-class events with `credit_balance_id IS NULL`.
       - *Partial-excess Credit Note (pool created):* Partially paid parent (₹10,000, ₹9,000 allocated, ₹1,000 outstanding) → ₹2,500 credit sets `credit_applied_at_issuance = 1,000`, `excess_credit_generated = 1,500`, `credited_amount = 1,000`, `outstanding_balance = 0`; **one** `customer_credit_balances` pool (`Pool 1`, `excess_credit_generated = 1,500`, `remaining_unapplied_credit = 1,500`) is created; `customer_credit_events` records `credit_issued (₹2,500, NULL)`, `credit_applied_to_parent (₹1,000, NULL)`, and `excess_credit_generated (₹1,500, Pool 1)`.
       - *Fully paid parent (₹10,000, ₹10,000 allocated, ₹0 outstanding):* ₹2,000 credit sets `credit_applied_at_issuance = 0`, `excess_credit_generated = 2,000`, `credited_amount = 0`, `outstanding_balance = 0`, `remaining_unapplied_credit = 2,000`; emits `credit_issued (₹2,000, NULL)` and `excess_credit_generated (₹2,000, Pool 1)` (no `credit_applied_to_parent` event since applied = ₹0).
     - **Unapplied Customer Credit, Refund Lifecycle & Payment Reversal After Credit (Proposed Numerical Tests):**
       - *Scenario A (Credit on paid parent → allocation reversal → fail-closed & authorized reapplication):* Invoice ₹10,000, Allocated ₹10,000 → Credit ₹2,000 (`credit_applied_at_issuance = 0`, `excess_credit_generated = 2,000`, `remaining_unapplied_credit = 2,000`) → Allocation reversed → fail-closed before reapplication (`allocated = 0`, `outstanding = 10,000`, `remaining_unapplied_credit = 2,000`; silent reapplication blocked `409 REAPPLICATION_POLICY_UNCONFIRMED`) → after authorized `excess_credit_reapplied_to_parent` (`₹2,000`): `credit_reapplied_to_parent = 2,000`, `credited_amount = 2,000`, `outstanding = 8,000`, `excess_credit_generated = 2,000` (immutable), `remaining_unapplied_credit = 0`, `total_credited_issued = 2,000` (zero double-counting).
       - *Scenario B (Partially paid parent → allocation reversal):* Invoice ₹10,000, Allocated ₹9,000 → Credit ₹2,000 (`credit_applied_at_issuance = 1,000`, `excess_credit_generated = 1,000`) → Allocation reversed → `credit_applied_at_issuance = 1,000` preserved, `outstanding = 9,000`, `remaining_unapplied_credit = 1,000` → after authorized `excess_credit_reapplied_to_parent` (`₹1,000`): `credit_reapplied_to_parent = 1,000`, `credited_amount = 2,000`, `outstanding = 8,000`, `excess_credit_generated = 1,000` (immutable), `total_credited_issued = 2,000`.
       - *Scenario C (Excess credit already applied elsewhere/refunded → allocation reversal):* Invoice A ₹10,000 paid → ₹2,000 credit → ₹1,500 applied to Invoice B (`Invoice B.external_credit_applied_amount = 1,500`, `Invoice B.credited_amount = 0`) or refunded (`credit_applied_to_other_docs / credit_refunded_amount = 1,500`, `remaining_unapplied_credit = 500`) → Invoice A ₹10,000 allocation reversed → only ₹500 available for `excess_credit_reapplied_to_parent` (`credited_amount(A) = 500`, `outstanding(A) = 9,500`, `remaining_unapplied_credit = 0`, `excess_credit_generated = 2,000 = 500 + 1,500`).
       - *Scenario D (Multiple Credit Notes on one parent + partial application + partial refund + allocation reversal):* Paid Invoice A ₹10,000 (`P1 = ₹10,000`) + unpaid Invoice B ₹6,000 → `CN-1` ₹2,000 (Pool 1) & `CN-2` ₹3,000 (Pool 2) (`parent.total_credited_issued = 5,000 <= 10,000`) → ₹1,200 from Pool 1 applied to Invoice B (`Invoice B.external_credit_applied_amount = 1,200`, `outstanding(B) = 4,800`, `Pool 1.remaining = 800`) and ₹1,800 partial refund executed from Pool 2 (`Pool 2.credit_refunded_amount = 1,800`, `Pool 2.remaining = 1,200`) → `P1` allocation on Invoice A reversed → authorized reapplication of `₹800` (Pool 1) + `₹1,200` (Pool 2) sets `credited_amount(A) = 2,000`, `outstanding(A) = 8,000`, `remaining = 0` on both pools, with zero cross-pool contamination and exact customer statement reconciliation (`₹2,800`).
       - *Scenario E (Multiple Credit Notes against one parent — mixture of zero-excess and excess-generating notes):* Invoice A ₹10,000 with `P1 = ₹7,000` (`outstanding = 3,000`) + Invoice B ₹4,000 unpaid → `CN-1` ₹2,000 (`applied = 2,000`, `excess = 0`, **no pool**, `credit_issued` & `credit_applied_to_parent` with `credit_balance_id = NULL`) → `CN-2` ₹2,500 (`applied = 1,000`, `excess = 1,500`, **Pool 2**) → `CN-3` ₹1,500 (`applied = 0`, `excess = 1,500`, **Pool 3**) → apply ₹1,000 (Pool 2) to Invoice B + execute ₹900 refund (Pool 3) + reverse `P1` ₹7,000 + authorize reapplication of ₹500 (Pool 2) and ₹600 (Pool 3) → `Invoice A` `credited_amount = 4,100`, `outstanding(A) = 5,900`; `Invoice B` `external_credit_applied_amount = 1,000`, `outstanding(B) = 3,000`; `Pool 2` & `Pool 3` `remaining = 0`; `CN-1` has zero pool rows; composite FK rejects cross-CN `credit_balance_id` / `credit_document_id` mismatch; conservation (`6,000 = 4,100 + 1,000 + 0 + 900 + 0`) and customer statement reconciliation (`₹1,900`) hold with zero double-counting or orphaned events.
       - *Reapplication event idempotency & duplicate mutation tests:* Retrying `POST /customer-credits/:id/reapply-to-parent` (and every §9.3 mutation: draft create/edit/void-draft, issue, cancel, write-off, payment record/allocate, CN/DN, series create/activate/supersede/close-fy, branding `PUT`, supplier GSTIN create/patch) with the same `Idempotency-Key` returns cached replay (`idempotentReplay: true`) without duplicate events or double-counting; missing key returns `400 IDEMPOTENCY_KEY_REQUIRED`.
       - *Partial refund request, approval & execution:* `remaining_unapplied_credit = ₹2,000` → `POST /refunds` (`₹1,200`) moves `credit_reserved_for_refund = 1,200`, `remaining_unapplied_credit = 800` (cash ledger unchanged) → `POST /refunds/:id/approve` (`approve`) → `POST /refunds/:id/execute` posts ₹1,200 cash/bank payout and sets `credit_refunded_amount = 1,200`, `credit_reserved_for_refund = 0`.
       - *Refund rejection & reservation release:* `POST /refunds/:id/approve` (`reject` with reason) releases `credit_reserved_for_refund = 0` and restores `remaining_unapplied_credit = 2,000`.
       - *Refund execution failure, retry & refund reversal:* Failed payout keeps `refund_requests` non-completed without double-debiting; retry with same `Idempotency-Key` returns idempotent replay; `POST /refunds/:id/reverse` posts compensating cash/bank entry and `refund_execution_reversed` event without mutating original records (`CA CONFIRMATION PENDING`).
       - *Concurrent credit application & refund:* Concurrent `POST /customer-credits/:id/apply` (₹1,500) and `POST /refunds` (₹1,500) on `remaining_unapplied_credit = ₹2,000` serialize via `FOR UPDATE`; one succeeds (`remaining = ₹500`) and the second fails (`409 INSUFFICIENT_UNAPPLIED_CREDIT` / `409 REFUND_EXCEEDS_AVAILABLE_CREDIT`).
       - *Credit application reversal (if CA-permitted):* Reversing ₹1,500 `credit_applied_to_other_doc` via `POST /customer-credits/:id/reverse-application` emits `credit_application_reversed` (distinct from `excess_credit_reapplied_to_parent`), decrementing `Invoice B.external_credit_applied_amount`, restoring Invoice B `outstanding` by ₹1,500, and restoring `remaining_unapplied_credit` by ₹1,500.
       - *Separate unallocated-payment refund source, reservation & mismatch:* Payment ₹5,000 (`unallocated = ₹2,000`) + `remaining_unapplied_credit = ₹1,000` → `POST /refunds` (`sourceType = 'unallocated_payment'`, `₹1,500`) sets `payment.refund_reserved_amount = 1,500`, `payment.unallocated_balance = 500`, blocking a concurrent `₹1,000` allocation (`409 INSUFFICIENT_UNALLOCATED_BALANCE`); `₹2,500` refund fails (`409 REFUND_EXCEEDS_UNALLOCATED_PAYMENT`); cross-source refund fails (`409 REFUND_SOURCE_MISMATCH`).
       - *Customer statement & ledger reconciliation:* Sum of active (`document_status = 'issued'`) primary revenue + active debit adjustments − issued credit adjustments − `SUM(written_off_amount)` − net confirmed payments + executed refunds reconciles identically to `SUM(outstanding_balance) - SUM(remaining_unapplied_credit + credit_reserved_for_refund) - SUM(payment.unallocated_balance + payment.refund_reserved_amount)`.
       - *Credit reversal guard:* Erroneous credit adjustment reversal via compensating Debit Note / debit adjustment is blocked if `excess_credit_generated` has any reapplied, applied, reserved, or refunded portion (`409 CREDIT_ALREADY_CONSUMED`).
     - Debit Note increases receivable and validates parent linkage without mutating parent `immutable_snapshot`.
     - Concurrent credit adjustment requests against the same parent serialize via `FOR UPDATE` without over-crediting, negative receivables, or duplicate ledger entries; duplicate `Idempotency-Key` returns idempotent replay.
   - **Numbering, RBAC & Financial Invariant Tests (Proposed Only):**
     - Document numbering and uniqueness verified across all 9 `doc_type` values (`standard_service_bill`, `commercial_adjustment_note`, `payment_receipt`, `tax_invoice`, `bill_of_supply`, `credit_note`, `debit_note`, `gst_receipt_voucher`, `gst_refund_voucher`).
     - Every API endpoint enforces its mapped RBAC permission (`403 FORBIDDEN` when missing) and denies cross-BU and cross-City access (`403 SCOPE_FORBIDDEN`).
     - Category-wise financial invariant checks pass for revenue documents, credit/debit adjustments, `payment_receipt`, and statutory vouchers; customer statement totals reconcile with outstanding balances.
   - **Payment Architecture, Immutability & Allocation Tests (Proposed Only):**
     - Payment correction (`payment_correction_events`) and receiving-account reclassification update `v_payments_effective` without mutating the original `payments` row or creating a second receipt.
     - Payment reversal with active allocations is blocked (`409 ACTIVE_ALLOCATIONS_EXIST`) until allocations are reversed separately.
     - Duplicate `documentId` in one allocation request is rejected (`400 DUPLICATE_DOCUMENT_IN_REQUEST`); concurrent allocations serialize via `FOR UPDATE` (`payments` then `billing_documents` ordered by `id ASC`); allocation reversal is idempotent (`Idempotency-Key` / `409 ALREADY_REVERSED`).
     - Payments received into different `receiving_accounts` are reported accurately per account; invoice `seller_snapshot.payment_instructions` differing from actual `payments.receiving_account_id` preserves both independently.
     - Deactivated `receiving_accounts` remain visible in historical payments and account-wise reports while blocked for new payment recording (`409 INACTIVE_RECEIVING_ACCOUNT`).
   - **RBAC, GSTIN API Security, Branding, GSTIN Manual Status & Discount Tests (Proposed Only):**
     - Every §9.1 GSTIN endpoint (`lookup`, `GET/POST/PATCH gst-registrations`) enforces `crm.gstin.lookup` / `crm.gstin.manage`, BU/City scope, review-before-save (no silent overwrite), mandatory deactivation reason, and `Idempotency-Key`.
     - Every §9.2 billing endpoint enforces its exact RBAC permission (`403 FORBIDDEN` when missing or `OWNER DECISION REQUIRED` unapproved), BU/City scope, mandatory reason on reversals/cancellations/rejections/supersessions, and audit logging.
     - `commercial_adjustment_note` series creation/activation under `finance.series.manage` succeeds for `finance_admin` (BU scope) while statutory GST series remain denied to `finance_admin`.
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
| **Phase B3: One-Time Series Setup, Standard Bill & Rendering** | Commercial billing activation | `billing_number_series` setup/activation UI & APIs, `standard_service_bill` & `commercial_adjustment_note` workflows, two-level discounts, notes, A4/A5 PDF/print rendering, branding settings, and unified Document Register tab in `FinancePage.jsx`. **CWP becomes independent primary billing system.** |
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

### 15.1 Resolved Design Issues (v1.1–v2.3)
- **Normalized Credit Event & Pool Reference Model (v2.3):** Resolved the schema mismatch where zero-excess Credit Notes had no `customer_credit_balances` pool by defining mandatory `credit_document_id` and `parent_document_id` (`NOT NULL`) on all `customer_credit_events` rows, keeping `credit_balance_id` `NULL` strictly for document-level issuance events (`credit_issued`, `credit_applied_to_parent`) and `NOT NULL` strictly enforced via DB `CHECK` constraints for all pool-lifecycle events, backed by composite FK attribution (`(credit_balance_id, credit_document_id, parent_document_id, customer_id, business_unit_id)`), partial unique indexes, and mixed multi-CN **Scenario E**.
- **Multiple Credit Notes, Isolated Credit Pools & Cross-Document Credit Separation (v2.2):** Defined `1:1` `customer_credit_balances` pool cardinality (`UNIQUE (source_credit_document_id)` when `excess_credit_generated > 0`) and explicit pool-vs.-parent summation equations (`Scenario D`), and separated `external_credit_applied_amount` from `credited_amount` so carry-forward credit applied to another invoice never breaks `credited_amount = credit_applied_at_issuance + credit_reapplied_to_parent` or double-counts conservation totals.
- **Payment Refund Reservation & Statement Reconciliation Closure (v2.2):** Added explicit Payment Balance Conservation Invariant (`amount = allocated_amount + refund_reserved_amount + refunded_amount + unallocated_balance`), reconciled the Customer Statement identity (`written_off_amount`, `payment.refund_reserved_amount`, active non-cancelled revenue), corrected §3.2 credit eligibility/cancellation preconditions, and closed `void-draft` and `write-off` API/RBAC contracts.
- **Historical vs. Current-State Credit Equations & Scenarios A/B/C (v2.1):** Eliminated credit double-counting by separating immutable historical issuance (`total_credited_issued = credit_applied_at_issuance + excess_credit_generated`) from current excess-credit disposition (`excess_credit_generated = credit_reapplied_to_parent + credit_applied_to_other_docs + credit_reserved_for_refund + credit_refunded_amount + remaining_unapplied_credit`) and effective parent credit (`credited_amount = credit_applied_at_issuance + credit_reapplied_to_parent`). Documented Automatic vs. Manual excess-credit reapplication as **CA CONFIRMATION REQUIRED / OWNER DECISION PENDING** (fail-closed `409 REAPPLICATION_POLICY_UNCONFIRMED`).
- **Event-Level Customer Credit & Distinct Reclassification Events (v2.0 & v2.1):** Distinguished `excess_credit_reapplied_to_parent` from `credit_application_reversed` inside append-only `customer_credit_events`.
- **Complete Per-Endpoint Mutation Idempotency & RBAC Audit (v2.0–v2.2):** Audited every §9.1 and §9.2 mutation in §9.3 (`Idempotency-Key` mandatory on all mutations including `draft` creation/edits/`void-draft`, `write-off`, series ops, branding, and supplier GSTIN updates); kept `finance.payment.allocate`, `finance.customer_credit.apply`, `finance.refund.request`, `finance.refund.execute`, and `finance.writeoff.approve` strictly fail-closed (`OWNER DECISION REQUIRED`).
- **Separate Refund Sources & Split Refund APIs (v2.0):** Isolated `customer_credit_balances`, `payments.unallocated_balance`, and `gst_receipt_voucher` advances (`409 REFUND_SOURCE_MISMATCH`), with separate `POST /refunds`, `POST /refunds/:id/approve`, `POST /refunds/:id/execute`, and `POST /refunds/:id/reverse`.

> [!NOTE]
> **Governance Status:** This architecture specification is marked **`ARCHITECTURE DESIGN COMPLETE — PENDING OWNER & CA APPROVAL`**. The design review is complete, and this status does **not** authorize implementation, DDL/migrations, or statutory GST activation until all items in §15.2 and §15.3 are formally approved.

### 15.2 Remaining Owner Decisions
- Confirm **D-12** option (supply CA-verified GST matrix pre-cutover vs. launch with `standard_service_bill` only and defer `tax_invoice`) and **D-13** refund approval thresholds and role separation (`finance.refund.request`, `finance.refund.approve`, `finance.refund.execute`).
- Confirm excess-credit reapplication policy after payment allocation reversal (Alternative 1 Automatic vs. Alternative 2 Manual/Authorized via `POST /customer-credits/:id/reapply-to-parent`), alongside CA confirmation.
- Confirm role assignments for `finance.customer_credit.apply`, `finance.payment.allocate`, and all other `OWNER DECISION REQUIRED` permissions in §10.1.
- Confirm initial Standard Service Bill / Commercial Adjustment Note prefixes and starting serial numbers per BU during Phase B3 setup.
- Confirm role-based item/overall discount % caps, monetary thresholds, approval hierarchy (`finance.discount.approve`), and write-off reversal policy.
- Approve CWP branding defaults (`billing_branding_settings`), `supplier_payment_instructions` display policy, and commercial GSP/API provider selection (manual GST Portal fallback works at zero cost initially).

### 15.3 Remaining CA Confirmations
- Service-wise `tax_treatment`, HSN/SAC codes, GST rates, and effective dates for DCC, one-time wash, subscriptions, detailing, and solar services.
- Supplier legal entity / GSTIN mapping across Varanasi, Noida, and future cities.
- Exact legal triggers for `tax_invoice`, `bill_of_supply`, `gst_receipt_voucher` (advance payments), `gst_refund_voucher`, and `credit_note`/`debit_note`.
- Accounting and GST treatment for excess-credit reapplication after payment allocation reversal (Alternative 1 Automatic vs. Alternative 2 Manual/Authorized), credit-application reversal, refund execution reversal, and erroneous Credit Note reversal.
- CA-approved statutory document serial format and prefixes (complete serial number within the statutory 16-character limit under GST Rule 46 where applicable) and whether each statutory document type requires an independent series.

### 15.4 Schema & API Changes Required in Future Phases
- **Schema (Additive PG Migrations):** `supplier_gst_registrations`, `customer_gst_registrations`, `gstin_verification_logs`, `billing_number_series`, `billing_branding_settings`, `customer_credit_balances`, `customer_credit_events`, evolving `invoices` → `billing_documents` and `invoice_lines`, generalizing `document_sequences`, and adding `fn_prevent_issued_billing_doc_mutation` and `fn_prevent_active_series_mutation` triggers.
- **APIs (`/api/v1/*`):** `/api/v1/crm/gstin/lookup`, `/api/v1/crm/customers/:id/gst-registrations`, `/api/v1/finance/documents*`, `/api/v1/finance/customer-credits*`, `/api/v1/finance/refunds*`, `/api/v1/finance/series*`, `/api/v1/finance/branding-settings`, and `/api/v1/finance/supplier-registrations`.

### 15.5 Unresolved Legal & Accounting Risks
- **Advance Payment GST Trigger Risk:** Under GST law, advances for services can trigger tax liability at receipt (`gst_receipt_voucher`); CWP must not enable advance statutory billing until CA confirms exact voucher rules.
- **Place-of-Supply & B2B/B2C Edge Cases:** Incorrect state-code determination (CGST+SGST vs. IGST) creates return-filing mismatches; server-side rules must remain fail-closed until CA sign-off.
- **Premature Series Activation Risk:** Activating a statutory GST series before CA-approved prefix/tax rules are finalized could cause non-compliant numbering; mitigated by gating statutory series activation behind complete D-12 configuration.
