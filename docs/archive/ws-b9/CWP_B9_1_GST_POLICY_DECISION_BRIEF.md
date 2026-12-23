# CWP Phase B9 — WS-B9.1: GST Policy Decision Brief (`D-12`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** **OWNER INPUT REQUIRED** (Launch Blocker for live GST `tax_invoice` issuance)  
**Fail-Closed Guard:** `services/gstInvoiceService.js:56-84` (`409 TAX_POLICY_INCOMPLETE`), `services/dccRenewalService.js:123-124`.

---

## 1. Exact Business Question
What are the CA-verified GST rates (%), HSN/SAC codes, tax-inclusive/exclusive pricing mode, rounding mode, and seller GSTINs / state codes for each Business Unit and service category (`dcc`, `car_wash`, `solar`, `detailing`)?

## 2. Current Architecture & Fail-Closed Implementation
- **Business Unit Tax Fields (`public.business_units`):** Stores `gstin`, `state_code`, `legal_entity_name`.
- **GST Invoice Engine (`services/gstInvoiceService.js:99-180`):**
  - Supports `tax_invoice`, `advance_receipt`, `credit_note`, `debit_note` with FY-scoped sequential numbering (`INV/2026-27/00001`, `CN/...`, `DN/...`, `ADV/...`).
  - Automatically computes **Intra-state** (`CGST + SGST` 50/50 split) vs **Inter-state** (`IGST`) when `placeOfSupplyStateCode !== sellerStateCode`.
  - Supports both `exclusive` (tax added on top of net price) and `inclusive` (tax back-calculated from gross price) modes, plus `paise` vs `nearest_rupee` rounding.
  - Captures immutable invoice snapshots (`invoices.immutable_snapshot`) so later tax policy edits never alter issued invoices or credit notes.
- **Current Fail-Closed State:** Whenever `taxEnabled = true` and any of `ratePct`, `sacCode`/`hsnCode`, `sellerGstin`, or `sellerStateCode` is missing, `validateTaxPolicy()` throws `409 TAX_POLICY_INCOMPLETE` and blocks invoice issuance and taxable DCC renewals.

## 3. Choices & Consequences
- **Option A (Recommended for Full Launch):** Owner/CA supplies the verified GST matrix per BU and service category prior to cutover; configured via `POST /api/v1/finance/gst-policy`.
  - *Consequence:* Enables full statutory GST `tax_invoice` and `credit_note` generation from day one.
- **Option B (Phased Non-GST Launch):** Explicitly defer GST `tax_invoice` issuance post-launch and operate with `taxEnabled: false` (`advance_receipt` / non-tax receipts only) if legally applicable.
  - *Consequence:* Unblocks non-GST operational launch, but `tax_invoice` cannot be issued until CA matrix is loaded.

## 4. Exact Owner Inputs Required
1. Legal Entity Name, Seller GSTIN, and 2-digit State Code per Business Unit (e.g., Varanasi `09...`, Noida `09...`).
2. Applicable GST % and SAC/HSN code per service category (`dcc`, `car_wash`, `solar`, `detailing`).
3. Price display & calculation mode (`exclusive` vs `inclusive`) and rounding mode (`paise` vs `nearest_rupee`).
