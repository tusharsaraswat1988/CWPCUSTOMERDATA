/**
 * Server-Controlled Document Rendering & PDF Engine (Billing v2.3 §3.8)
 *
 * - Single HTML/CSS source of truth: Preview = PDF = Print
 * - Supports 9 templates:
 *     standard_service_bill, commercial_adjustment_note, tax_invoice,
 *     bill_of_supply, payment_receipt, credit_note, debit_note,
 *     gst_receipt_voucher, gst_refund_voucher
 * - Supports A4 & A5 paper sizes, multi-page repeated thead, break-inside: avoid
 * - Strictly excludes internal_notes from ALL HTML/PDF/Print output
 * - Prominent CANCELLED watermark on cancelled documents
 * - Generates binary PDF via Playwright Chromium with clean lifecycle
 */
'use strict';

const fs = require('fs');

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtInr(amount) {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(val) {
  if (!val) return '—';
  const s = String(val).slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return escapeHtml(s);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

const TEMPLATE_TITLES = Object.freeze({
  standard_service_bill: 'Standard Service Bill',
  commercial_adjustment_note: 'Commercial Adjustment Note (Non-Statutory)',
  tax_invoice: 'Tax Invoice',
  bill_of_supply: 'Bill of Supply',
  payment_receipt: 'Payment Receipt',
  credit_note: 'Credit Note',
  debit_note: 'Debit Note',
  gst_receipt_voucher: 'GST Receipt Voucher',
  gst_refund_voucher: 'GST Refund Voucher',
  advance_receipt: 'Advance Receipt',
});

function renderDocumentHtml({ document: doc, lines = [], allocations = [], parentDocument = null, paper = 'A4' }) {
  const paperSize = paper === 'A5' ? 'A5' : 'A4';
  const snap = doc.immutable_snapshot && typeof doc.immutable_snapshot === 'object' && Object.keys(doc.immutable_snapshot).length > 0
    ? doc.immutable_snapshot
    : null;

  const docType = doc.doc_type || 'standard_service_bill';
  const title = TEMPLATE_TITLES[docType] || 'Billing Document';
  const isDraft = doc.document_status === 'draft';
  const isCancelled = doc.document_status === 'cancelled';
  const isStatutory = ['tax_invoice', 'bill_of_supply', 'credit_note', 'debit_note', 'gst_receipt_voucher', 'gst_refund_voucher'].includes(docType);
  const showTaxCols = isStatutory && docType !== 'bill_of_supply' && (
    Number(doc.cgst_amount || 0) + Number(doc.sgst_amount || 0) + Number(doc.igst_amount || 0) > 0
    || docType === 'tax_invoice'
  );

  const seller = (snap && snap.sellerSnapshot) || doc.seller_snapshot || {};
  const branding = (snap && snap.brandingSnapshot) || {};
  const buyer = (snap && snap.buyerSnapshot) || {
    name: doc.customer_name || 'Customer',
    phone: doc.customer_phone || '',
    buyerGstin: doc.buyer_gstin || null,
    buyerLegalName: doc.buyer_legal_name || null,
    placeOfSupplyStateCode: doc.place_of_supply_state_code || null,
  };

  const displayLines = (snap && Array.isArray(snap.lines) && snap.lines.length > 0 ? snap.lines : lines) || [];
  const docNumberDisplay = doc.document_number || (isDraft ? 'DRAFT (UNISSUED)' : doc.id);
  const customerNotes = (snap && snap.customerNotes !== undefined) ? snap.customerNotes : doc.customer_notes;
  const paymentInstructions = seller.payment_instructions && typeof seller.payment_instructions === 'object'
    ? seller.payment_instructions
    : {};

  const lineRowsHtml = docType === 'payment_receipt'
    ? `
      <tr>
        <td>1</td>
        <td>
          <strong>Payment Received</strong><br>
          <span class="muted">Mode: ${escapeHtml(String((snap && snap.paymentMode) || 'Manual').toUpperCase())} · Account: ${escapeHtml((snap && snap.receivingAccountName) || 'Authorized Account')}${snap && snap.referenceNo ? ` · Ref: ${escapeHtml(snap.referenceNo)}` : ''}</span>
        </td>
        <td class="num">1</td>
        <td class="num">${fmtInr(doc.total_amount)}</td>
        <td class="num">${fmtInr(doc.total_amount)}</td>
      </tr>
    `
    : displayLines.map((ln, idx) => {
        const qty = Number(ln.quantity || 1);
        const rate = Number(ln.unitPrice ?? ln.unit_price ?? 0);
        const disc = Number(ln.discountAmount ?? ln.discount_amount ?? 0);
        const taxable = Number(ln.taxableValue ?? ln.taxable_value ?? (qty * rate - disc));
        const cgst = Number(ln.cgstAmount ?? ln.cgst_amount ?? 0);
        const sgst = Number(ln.sgstAmount ?? ln.sgst_amount ?? 0);
        const igst = Number(ln.igstAmount ?? ln.igst_amount ?? 0);
        const total = Number(ln.lineTotal ?? ln.line_total ?? taxable + cgst + sgst + igst);
        const itemTitle = ln.itemName || ln.item_name || ln.description || 'Service';
        const desc = ln.description && ln.description !== itemTitle ? ln.description : '';
        return `
          <tr>
            <td>${idx + 1}</td>
            <td>
              <strong>${escapeHtml(itemTitle)}</strong>
              ${desc ? `<div class="muted">${escapeHtml(desc)}</div>` : ''}
              ${isStatutory && (ln.sacHsnCode || ln.sac_hsn_code) ? `<div class="muted">SAC/HSN: ${escapeHtml(ln.sacHsnCode || ln.sac_hsn_code)}</div>` : ''}
            </td>
            <td class="num">${qty} ${escapeHtml(ln.uom || '')}</td>
            <td class="num">${fmtInr(rate)}</td>
            <td class="num">${disc > 0 ? fmtInr(disc) : '—'}</td>
            ${showTaxCols ? `
              <td class="num">${fmtInr(taxable)}</td>
              <td class="num">${Number(ln.taxRatePct ?? ln.tax_rate_pct ?? 0)}%</td>
              <td class="num">${fmtInr(cgst + sgst + igst)}</td>
            ` : ''}
            <td class="num"><strong>${fmtInr(total)}</strong></td>
          </tr>
        `;
      }).join('');

  const pageSizeCss = paperSize === 'A5' ? 'A5 portrait' : 'A4 portrait';
  const fontScale = paperSize === 'A5' ? '10.5px' : '12px';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)} — ${escapeHtml(docNumberDisplay)}</title>
<style>
  @page {
    size: ${pageSizeCss};
    margin: ${paperSize === 'A5' ? '10mm' : '12mm'};
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    font-size: ${fontScale};
    color: #0f172a;
    margin: 0;
    padding: 0;
    background: #ffffff;
    line-height: 1.4;
  }
  .sheet {
    position: relative;
    width: 100%;
    max-width: ${paperSize === 'A5' ? '128mm' : '186mm'};
    margin: 0 auto;
    padding: 4px;
  }
  .watermark {
    position: fixed;
    top: 42%;
    left: 50%;
    transform: translate(-50%, -50%) rotate(-32deg);
    font-size: ${paperSize === 'A5' ? '44px' : '64px'};
    font-weight: 800;
    letter-spacing: 6px;
    color: ${isCancelled ? 'rgba(220, 38, 38, 0.16)' : 'rgba(100, 116, 139, 0.14)'};
    border: 4px solid ${isCancelled ? 'rgba(220, 38, 38, 0.22)' : 'rgba(100, 116, 139, 0.18)'};
    padding: 8px 24px;
    pointer-events: none;
    z-index: 999;
    text-transform: uppercase;
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    border-bottom: 2px solid #0f172a;
    padding-bottom: 10px;
    margin-bottom: 12px;
  }
  .brand-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .brand-logo {
    max-height: 44px;
    max-width: 120px;
    object-fit: contain;
  }
  .brand-name { font-size: 1.25em; font-weight: 700; color: #0f172a; margin: 0; }
  .doc-title-box { text-align: right; }
  .doc-title { font-size: 1.2em; font-weight: 800; text-transform: uppercase; margin: 0; color: #0f172a; }
  .doc-meta { font-size: 0.9em; color: #334155; margin-top: 4px; }
  .grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-bottom: 12px;
  }
  .box {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 8px 10px;
    break-inside: avoid;
  }
  .box-label {
    font-size: 0.78em;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #475569;
    margin-bottom: 4px;
  }
  .muted { color: #64748b; font-size: 0.88em; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 12px;
  }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th {
    background: #f1f5f9;
    color: #0f172a;
    font-weight: 700;
    text-align: left;
    padding: 6px 8px;
    border-top: 1px solid #94a3b8;
    border-bottom: 1px solid #94a3b8;
    font-size: 0.86em;
  }
  td {
    padding: 6px 8px;
    border-bottom: 1px solid #e2e8f0;
    vertical-align: top;
  }
  .num { text-align: right; white-space: nowrap; }
  .totals-wrap {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    align-items: flex-start;
    break-inside: avoid;
  }
  .totals-table {
    width: ${paperSize === 'A5' ? '55%' : '44%'};
    margin-left: auto;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
  }
  .totals-table td { border-bottom: 1px solid #e2e8f0; padding: 5px 8px; }
  .totals-table tr.grand td {
    font-weight: 800;
    font-size: 1.08em;
    background: #f8fafc;
    border-top: 2px solid #0f172a;
    border-bottom: none;
  }
  .notice {
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    border-radius: 6px;
    padding: 8px 10px;
    margin-bottom: 10px;
    font-size: 0.9em;
    break-inside: avoid;
  }
  .footer {
    margin-top: 14px;
    padding-top: 8px;
    border-top: 1px solid #cbd5e1;
    font-size: 0.85em;
    color: #475569;
    break-inside: avoid;
  }
  @media print {
    .no-print { display: none !important; }
    body { background: #ffffff; }
  }
</style>
</head>
<body>
  ${isCancelled ? `<div class="watermark">CANCELLED</div>` : (isDraft ? `<div class="watermark">DRAFT</div>` : '')}
  <div class="sheet">
    <header class="header">
      <div>
        <div class="brand-row">
          ${branding.logo_asset_url ? `<img src="${escapeHtml(branding.logo_asset_url)}" alt="Logo" class="brand-logo">` : ''}
          <div>
            <h1 class="brand-name">${escapeHtml(seller.legal_business_name || branding.brand_name || 'CWP Detailers & Motors')}</h1>
            ${branding.brand_tagline ? `<div class="muted">${escapeHtml(branding.brand_tagline)}</div>` : ''}
          </div>
        </div>
        <div class="muted" style="margin-top:4px;">
          ${seller.registered_address ? `${escapeHtml(seller.registered_address)}<br>` : ''}
          ${isStatutory && seller.gstin ? `<strong>GSTIN:</strong> ${escapeHtml(seller.gstin)} · ` : ''}
          ${seller.state_name ? `State: ${escapeHtml(seller.state_name)} (${escapeHtml(seller.state_code || '')})` : ''}
          ${branding.contact_info ? `<br>${escapeHtml(branding.contact_info)}` : ''}
        </div>
      </div>
      <div class="doc-title-box">
        <h2 class="doc-title">${escapeHtml(title)}</h2>
        <div class="doc-meta">
          <div><strong>Number:</strong> ${escapeHtml(docNumberDisplay)}</div>
          <div><strong>Issue Date:</strong> ${fmtDate(doc.issue_date)}</div>
          ${doc.due_date && docType !== 'payment_receipt' ? `<div><strong>Due Date:</strong> ${fmtDate(doc.due_date)}</div>` : ''}
          <div><strong>FY:</strong> ${escapeHtml(doc.financial_year || '—')}</div>
        </div>
      </div>
    </header>

    ${isCancelled ? `
      <div class="notice" style="border-color:#fca5a5;background:#fef2f2;color:#991b1b;">
        <strong>Document Cancelled</strong> on ${fmtDate(doc.cancelled_at)} · Reason: ${escapeHtml(doc.cancellation_reason || 'Cancelled')}
      </div>
    ` : ''}

    ${docType === 'commercial_adjustment_note' ? `
      <div class="notice">
        <strong>Non-Statutory Commercial Adjustment (${escapeHtml(String(doc.adjustment_direction || 'credit').toUpperCase())})</strong> —
        Linked to Standard Service Bill <strong>${escapeHtml((parentDocument && parentDocument.document_number) || (snap && snap.parentDocumentNumber) || doc.parent_document_id)}</strong>
        ${parentDocument ? ` (Original Date: ${fmtDate(parentDocument.issue_date)}, Original Amount: ${fmtInr(parentDocument.total_amount)})` : ''}.
        This is a non-statutory commercial note (₹0 GST) and is not a GST Credit/Debit Note.
      </div>
    ` : ''}

    ${docType === 'bill_of_supply' ? `
      <div class="notice">
        <strong>Bill of Supply (${escapeHtml(String(doc.tax_treatment || 'exempt').replace(/_/g, ' ').toUpperCase())})</strong> — ₹0 GST.
        ${doc.tax_treatment === 'composition_supply' ? 'Composition taxable person, not eligible to collect tax on supplies.' : ''}
      </div>
    ` : ''}

    <section class="grid-2">
      <div class="box">
        <div class="box-label">Billed To / Customer</div>
        <div><strong>${escapeHtml(buyer.buyerLegalName || buyer.name || 'Customer')}</strong></div>
        ${buyer.phone ? `<div class="muted">Phone: ${escapeHtml(buyer.phone)}</div>` : ''}
        ${buyer.buyerGstin ? `<div><strong>Buyer GSTIN:</strong> ${escapeHtml(buyer.buyerGstin)}</div>` : ''}
        ${buyer.placeOfSupplyStateCode ? `<div class="muted">Place of Supply: ${escapeHtml(buyer.placeOfSupplyStateCode)} ${buyer.placeOfSupplyStateName ? `(${escapeHtml(buyer.placeOfSupplyStateName)})` : ''}</div>` : ''}
      </div>
      <div class="box">
        <div class="box-label">Document Summary</div>
        <div><strong>Status:</strong> ${escapeHtml(String(doc.document_status || 'issued').toUpperCase())}</div>
        ${doc.settlement_status && doc.settlement_status !== 'not_applicable' ? `
          <div><strong>Settlement:</strong> ${escapeHtml(String(doc.derived_status || doc.settlement_status).replace(/_/g, ' ').toUpperCase())}</div>
          <div><strong>Balance Due:</strong> ${fmtInr(doc.outstanding_balance)}</div>
        ` : ''}
        ${parentDocument && docType !== 'commercial_adjustment_note' ? `
          <div class="muted">Parent Doc: ${escapeHtml(parentDocument.document_number)} (${fmtDate(parentDocument.issue_date)})</div>
        ` : ''}
      </div>
    </section>

    <table>
      <thead>
        <tr>
          <th style="width:28px;">#</th>
          <th>Description</th>
          <th class="num">Qty</th>
          <th class="num">Rate</th>
          ${docType === 'payment_receipt' ? '<th class="num">Amount</th>' : '<th class="num">Discount</th>'}
          ${docType !== 'payment_receipt' && showTaxCols ? '<th class="num">Taxable</th><th class="num">GST %</th><th class="num">Tax</th>' : ''}
          ${docType !== 'payment_receipt' ? '<th class="num">Total</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${lineRowsHtml}
      </tbody>
    </table>

    <section class="totals-wrap">
      <div style="flex:1;">
        ${customerNotes ? `
          <div class="box" style="margin-bottom:8px;">
            <div class="box-label">Customer Notes</div>
            <div>${escapeHtml(customerNotes)}</div>
          </div>
        ` : ''}
        ${(paymentInstructions.bankName || paymentInstructions.upiId || paymentInstructions.instructions || paymentInstructions.note || paymentInstructions.accountNumber || paymentInstructions.accountNumberMasked) ? `
          <div class="box">
            <div class="box-label">Supplier Payment Instructions</div>
            <div class="muted">
              ${paymentInstructions.bankName ? `Bank: ${escapeHtml(paymentInstructions.bankName)}<br>` : ''}
              ${(paymentInstructions.accountHolder || paymentInstructions.accountName) ? `A/c Name: ${escapeHtml(paymentInstructions.accountHolder || paymentInstructions.accountName)}<br>` : ''}
              ${(paymentInstructions.accountNumberMasked || paymentInstructions.accountNumber) ? `A/c No: ${escapeHtml(paymentInstructions.accountNumberMasked || paymentInstructions.accountNumber)} ` : ''}
              ${paymentInstructions.ifsc ? `IFSC: ${escapeHtml(paymentInstructions.ifsc)}<br>` : ''}
              ${paymentInstructions.upiId ? `UPI ID: ${escapeHtml(paymentInstructions.upiId)}<br>` : ''}
              ${(paymentInstructions.instructions || paymentInstructions.note) ? escapeHtml(paymentInstructions.instructions || paymentInstructions.note) : ''}
            </div>
          </div>
        ` : ''}
      </div>
      <table class="totals-table">
        <tr><td>Subtotal</td><td class="num">${fmtInr(doc.subtotal)}</td></tr>
        ${Number(doc.discount_amount || 0) > 0 ? `<tr><td>Total Discount</td><td class="num">-${fmtInr(doc.discount_amount)}</td></tr>` : ''}
        ${showTaxCols ? `
          <tr><td>Taxable Value</td><td class="num">${fmtInr(doc.taxable_value)}</td></tr>
          ${Number(doc.cgst_amount || 0) > 0 ? `<tr><td>CGST</td><td class="num">${fmtInr(doc.cgst_amount)}</td></tr>` : ''}
          ${Number(doc.sgst_amount || 0) > 0 ? `<tr><td>SGST</td><td class="num">${fmtInr(doc.sgst_amount)}</td></tr>` : ''}
          ${Number(doc.igst_amount || 0) > 0 ? `<tr><td>IGST</td><td class="num">${fmtInr(doc.igst_amount)}</td></tr>` : ''}
        ` : ''}
        ${Number(doc.round_off_amount || 0) !== 0 ? `<tr><td>Round Off</td><td class="num">${fmtInr(doc.round_off_amount)}</td></tr>` : ''}
        <tr class="grand"><td>Total</td><td class="num">${fmtInr(doc.total_amount)}</td></tr>
        ${Number(doc.allocated_amount || 0) > 0 ? `<tr><td>Paid / Allocated</td><td class="num">${fmtInr(doc.allocated_amount)}</td></tr>` : ''}
        ${Number(doc.credited_amount || 0) > 0 ? `<tr><td>Credit Applied</td><td class="num">${fmtInr(doc.credited_amount)}</td></tr>` : ''}
        ${Number(doc.external_credit_applied_amount || 0) > 0 ? `<tr><td>Carry-Forward Credit</td><td class="num">${fmtInr(doc.external_credit_applied_amount)}</td></tr>` : ''}
        ${doc.settlement_status && doc.settlement_status !== 'not_applicable' ? `
          <tr><td><strong>Outstanding Balance</strong></td><td class="num"><strong>${fmtInr(doc.outstanding_balance)}</strong></td></tr>
        ` : ''}
      </table>
    </section>

    ${Array.isArray(allocations) && allocations.length > 0 ? `
      <div class="box" style="margin-top:10px;">
        <div class="box-label">Payment &amp; Settlement History</div>
        <div class="muted">
          ${allocations.map((a) => `${escapeHtml(a.receipt_number || 'Payment')} · ${fmtDate(a.payment_date || a.allocated_at)} · ${fmtInr(a.allocated_amount)} (${escapeHtml(a.status)})`).join('<br>')}
        </div>
      </div>
    ` : ''}

    <footer class="footer">
      ${branding.terms_text ? `<div><strong>Terms:</strong> ${escapeHtml(branding.terms_text)}</div>` : ''}
      <div>${escapeHtml(branding.footer_notes || 'This is a computer-generated document from CWP Detailers & Motors.')}</div>
    </footer>
  </div>
</body>
</html>`;
}

let sharedBrowserPromise = null;

async function getPdfBrowser() {
  if (!sharedBrowserPromise) {
    sharedBrowserPromise = (async () => {
      const { chromium } = require('playwright');
      const exePath = chromium.executablePath();
      if (!exePath || !fs.existsSync(exePath)) {
        throw new Error('Playwright Chromium executable not found for server-side PDF rendering');
      }
      const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
      browser.once('disconnected', () => { if (sharedBrowserPromise === attempt) sharedBrowserPromise = null; });
      return browser;
    })();
    const attempt = sharedBrowserPromise;
    attempt.catch(() => { if (sharedBrowserPromise === attempt) sharedBrowserPromise = null; });
  }
  return sharedBrowserPromise;
}

async function renderDocumentPdfBuffer({ document, lines = [], allocations = [], parentDocument = null, paper = 'A4' }) {
  const html = renderDocumentHtml({ document, lines, allocations, parentDocument, paper });
  const paperSize = paper === 'A5' ? 'A5' : 'A4';
  const browser = await getPdfBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    const buf = await page.pdf({
      format: paperSize,
      printBackground: true,
      preferCSSPageSize: true,
    });
    return Buffer.from(buf);
  } finally {
    await page.close();
  }
}

async function closePdfBrowser() {
  if (sharedBrowserPromise) {
    try {
      const b = await sharedBrowserPromise;
      await b.close();
    } catch (_) {}
    sharedBrowserPromise = null;
  }
}

module.exports = {
  TEMPLATE_TITLES,
  renderDocumentHtml,
  renderDocumentPdfBuffer,
  closePdfBrowser,
};
