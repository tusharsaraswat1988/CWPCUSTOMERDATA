# CWP Phase 6 — Canonical Financial Ledger Specification

## 1. Design Principles

- **Single Source of Truth:** Extends Phase 1A/1B `payments`, `payment_allocations`, `receiving_accounts`, `document_sequences`, and `audit_logs` rather than creating a competing ledger.
- **Append-Only History:** Historical ledger entries are never updated or deleted. Corrections, reversals, credit notes, adjustments, and write-offs append compensating entries with explicit linkage (`parentEntryId` / `sourceDocumentId`).
- **Transactional Atomicity:** Ledger posting and audit/outbox emission occur together; if ledger or audit persistence fails, the operation rolls back cleanly.

---

## 2. Supported Entry Types

- `customer_charge`
- `booking_charge`
- `contract_charge`
- `manual_payment`
- `payment_allocation`
- `allocation_reversal`
- `advance_receipt`
- `advance_adjustment`
- `refund`
- `credit_note`
- `debit_note`
- `adjustment`
- `write_off`

---

## 3. Canonical Record Schema

Every ledger entry carries:
- `id` (UUID) & `transactionRef` (`TXN-YYYYMM-XXXXXX`, unique)
- `businessUnitId` (required BU ownership)
- `cityId` (optional/explicit city scope)
- `customerId` (required)
- `sourceDocumentType` (`'booking'` | `'contract'` | `'invoice'` | `'payment'` | `'refund'` | `'credit_note'` | `'write_off'`)
- `sourceDocumentId`
- `entryType` & `direction` (`'debit'` | `'credit'`)
- `amount` (positive `NUMERIC(12,2)`) & `currency` (`'INR'`)
- `effectiveDate` (`YYYY-MM-DD`) & `recordedAt` (ISO timestamp)
- `actor` & `auditRef`
- `idempotencyKey` (unique when supplied)
- `metadata` (frozen snapshot)
