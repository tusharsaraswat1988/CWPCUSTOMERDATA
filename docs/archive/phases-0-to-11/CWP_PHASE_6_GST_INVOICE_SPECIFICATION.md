# CWP Phase 6 — GST Invoice Engine Specification

## 1. Document Types & Lifecycle

- **Document Types:** `tax_invoice`, `advance_receipt`, `credit_note`, `debit_note`.
- **Billing Triggers:** `post_completion`, `periodic_contract`, `advance`, `one_time`, `cancellation_charge`.
- **Lifecycle:** `draft` -> `issued` -> (`cancelled` via credit note / cancellation audit).
- **Immutability:** Once `issued`, invoice line items, seller/buyer GSTIN, place of supply, taxable value, tax breakdown, and grand total are frozen (`Object.freeze`) and cannot be mutated.

---

## 2. Sequential Numbering

- Reuses `public.document_sequences` semantics scoped to `(businessUnitId / legalEntity, financialYear, docType)`.
- Indian Financial Year (`YYYY-YY`, e.g., `2026-27` for April 2026–March 2027) computed via `paymentsRepo.getCurrentFinancialYear`.
- Concurrent-safe monotonic sequence allocation per `(businessUnitId, financialYear, docType)`.

---

## 3. Configurable GST Policy (No Hardcoded Rates)

- Tax policy is explicitly passed/configured per BU/service (`gstPolicy`: `{ taxEnabled, ratePct, sacCode, hsnCode, taxMode: 'exclusive' | 'inclusive', roundingMode: 'nearest_rupee' | 'paise', sellerGstin, sellerStateCode, legalEntityName }`).
- **Flagging Unresolved Configuration:** If `gstPolicy.taxEnabled === true` and `ratePct`, `sacCode`/`hsnCode`, or `sellerGstin`/`sellerStateCode` is missing, the engine flags `TAX_POLICY_INCOMPLETE` (`409`) for owner/accountant confirmation rather than guessing or hardcoding rates.
- **Intra-State vs Inter-State:**
  - `placeOfSupplyStateCode === sellerStateCode`: splits tax evenly into `cgstAmount` + `sgstAmount` (`igstAmount = 0`).
  - `placeOfSupplyStateCode !== sellerStateCode`: applies `igstAmount` (`cgstAmount = 0, sgstAmount = 0`).
- **Tax-Inclusive vs Tax-Exclusive:**
  - `exclusive`: `taxableValue = subtotal - discount`, `tax = taxableValue * ratePct / 100`.
  - `inclusive`: `taxableValue = net / (1 + ratePct / 100)`, `tax = net - taxableValue`.
- **Rounding:** Supports `paise` (2 decimal places) and `nearest_rupee` (with explicit `roundOffAmount` line).
