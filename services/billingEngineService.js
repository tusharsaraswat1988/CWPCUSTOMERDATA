/**
 * CWP Billing Engine Service v2.3
 *
 * Implements:
 * - Two-level server-side discount engine & pro-rata line allocation
 * - Five-way compliance & D-12 fail-closed checks across all 9 document types
 * - Draft creation, optimistic concurrency editing, void-draft, and atomic issuance
 * - Document cancellation with 5-precondition check & compensating ledger reversal
 * - Linked statutory CN/DN and BU-scoped Commercial Adjustment Notes
 * - Zero-excess vs excess-generating Credit Note pool & two-class event model
 * - Seller/customer/branding immutable snapshots
 */
'use strict';

const crypto = require('crypto');
const defaultDb = require('../db');
const defaultRepos = require('../db/repositories');
const operationalCalendarService = require('./operationalCalendarService');
const { round2 } = require('./financialLedgerService');
const { createBillingSeriesService, getIndianFinancialYear, normalizeIsoDateOnly, isStatutoryDocType, getScopeTypeForDocType } = require('./billingSeriesService');
const { GST_STATE_CODES } = require('./gstinLookupService');

const PRIMARY_REVENUE_TYPES = Object.freeze(['standard_service_bill', 'tax_invoice', 'bill_of_supply']);
const CREATABLE_DOC_TYPES = Object.freeze([
  'standard_service_bill',
  'tax_invoice',
  'bill_of_supply',
  'gst_receipt_voucher',
  'gst_refund_voucher',
]);
const ADJUSTMENT_DOC_TYPES = Object.freeze(['credit_note', 'debit_note', 'commercial_adjustment_note']);

function makeBillingError(message, statusCode = 409, code = 'BILLING_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function toPaise(amount) {
  return Math.round(Number(amount || 0) * 100);
}

function fromPaise(paise) {
  return Number((Number(paise || 0) / 100).toFixed(2));
}

/**
 * Pure server-side two-level discount & tax calculation engine.
 */
function computeDocumentTotals({
  docType,
  lines = [],
  overallDiscount = null,
  taxPolicy = null,
  sellerStateCode = null,
  placeOfSupplyStateCode = null,
}) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw makeBillingError('At least one line item is required', 400, 'VALIDATION_ERROR');
  }

  const isZeroTaxCommercial = docType === 'standard_service_bill'
    || docType === 'commercial_adjustment_note'
    || docType === 'payment_receipt'
    || docType === 'bill_of_supply';

  const taxEnabled = !isZeroTaxCommercial && Boolean(taxPolicy && taxPolicy.taxEnabled);
  const policyRatePct = taxEnabled ? Number(taxPolicy.ratePct || 0) : 0;
  const taxMode = (taxPolicy && taxPolicy.taxMode) || 'exclusive';
  const roundingMode = (taxPolicy && taxPolicy.roundingMode) || 'paise';
  const effectiveTaxTreatment = isZeroTaxCommercial
    ? (docType === 'bill_of_supply' ? ((taxPolicy && taxPolicy.taxTreatment) || 'exempt') : 'not_applicable')
    : (taxEnabled ? 'taxable' : ((taxPolicy && taxPolicy.taxTreatment) || 'non_gst'));

  const isInterState = Boolean(
    taxEnabled &&
    sellerStateCode &&
    placeOfSupplyStateCode &&
    String(sellerStateCode).trim() !== String(placeOfSupplyStateCode).trim()
  );

  // Step 1 & 2: Gross & Level A item-wise discounts
  const staged = lines.map((raw, idx) => {
    const qty = Number(raw.quantity !== undefined ? raw.quantity : 1);
    const unitPrice = round2(raw.unitPrice !== undefined ? raw.unitPrice : raw.unit_price);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw makeBillingError(`Line ${idx + 1}: quantity must be > 0`, 400, 'VALIDATION_ERROR');
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw makeBillingError(`Line ${idx + 1}: unitPrice must be >= 0`, 400, 'VALIDATION_ERROR');
    }
    const gross = round2(qty * unitPrice);

    let discountType = String(raw.discountType || raw.discount_type || '').toLowerCase().trim();
    let discountValue = raw.discountValue !== undefined ? Number(raw.discountValue) : (raw.discount_value !== undefined ? Number(raw.discount_value) : null);
    if (!discountType) {
      const legacyDisc = Number(raw.discountAmount ?? raw.discount_amount ?? 0);
      if (legacyDisc > 0) {
        discountType = 'fixed';
        discountValue = legacyDisc;
      } else {
        discountType = 'none';
        discountValue = 0;
      }
    }
    if (!['none', 'percent', 'fixed'].includes(discountType)) {
      throw makeBillingError(`Line ${idx + 1}: invalid discountType '${discountType}'`, 400, 'VALIDATION_ERROR');
    }
    if (discountValue === null || !Number.isFinite(discountValue) || discountValue < 0) {
      throw makeBillingError(`Line ${idx + 1}: discountValue must be >= 0`, 400, 'VALIDATION_ERROR');
    }

    let itemDiscountAmount = 0;
    if (discountType === 'percent') {
      if (discountValue > 100) {
        throw makeBillingError(`Line ${idx + 1}: item discount percent cannot exceed 100%`, 400, 'VALIDATION_ERROR');
      }
      itemDiscountAmount = round2(gross * (discountValue / 100));
    } else if (discountType === 'fixed') {
      if (discountValue > gross + 0.001) {
        throw makeBillingError(`Line ${idx + 1}: item discount cannot exceed line gross (${gross})`, 400, 'VALIDATION_ERROR');
      }
      itemDiscountAmount = round2(discountValue);
    }

    const netAfterItem = Math.max(0, round2(gross - itemDiscountAmount));
    return {
      id: raw.id || crypto.randomUUID(),
      lineOrder: Number(raw.lineOrder || idx + 1),
      itemCode: raw.itemCode || raw.item_code || null,
      itemName: String(raw.itemName || raw.item_name || raw.description || 'Service Charge').trim(),
      description: String(raw.description || raw.itemName || raw.item_name || 'Service Charge').trim(),
      uom: String(raw.uom || 'unit').trim() || 'unit',
      sacHsnCode: isZeroTaxCommercial && docType !== 'bill_of_supply'
        ? null
        : (raw.sacHsnCode || raw.sac_hsn_code || (taxPolicy && (taxPolicy.sacCode || taxPolicy.hsnCode)) || null),
      quantity: qty,
      unitPrice,
      gross,
      discountType,
      discountValue: round2(discountValue),
      itemDiscountAmount,
      netAfterItem,
      lineRatePct: taxEnabled
        ? (raw.taxRatePct !== undefined && raw.taxRatePct !== null ? Number(raw.taxRatePct) : policyRatePct)
        : 0,
    };
  });

  const subtotal = round2(staged.reduce((s, l) => s + l.gross, 0));
  const itemDiscountTotal = round2(staged.reduce((s, l) => s + l.itemDiscountAmount, 0));
  const netAfterItemTotal = round2(staged.reduce((s, l) => s + l.netAfterItem, 0));

  // Step 3: Level B overall bill discount (pro-rata across lines in exact paise)
  const odType = String((overallDiscount && overallDiscount.type) || 'none').toLowerCase().trim();
  const odVal = Number((overallDiscount && overallDiscount.value) || 0);
  if (!['none', 'percent', 'fixed'].includes(odType)) {
    throw makeBillingError(`Invalid overallDiscount.type '${odType}'`, 400, 'VALIDATION_ERROR');
  }
  if (!Number.isFinite(odVal) || odVal < 0) {
    throw makeBillingError('overallDiscount.value must be >= 0', 400, 'VALIDATION_ERROR');
  }

  let overallDiscountAmount = 0;
  if (odType === 'percent') {
    if (odVal > 100) {
      throw makeBillingError('Overall discount percent cannot exceed 100%', 400, 'VALIDATION_ERROR');
    }
    overallDiscountAmount = round2(netAfterItemTotal * (odVal / 100));
  } else if (odType === 'fixed') {
    if (odVal > netAfterItemTotal + 0.001) {
      throw makeBillingError(`Overall discount (${odVal}) cannot exceed net amount (${netAfterItemTotal})`, 400, 'VALIDATION_ERROR');
    }
    overallDiscountAmount = round2(odVal);
  }

  const totalOverallPaise = toPaise(overallDiscountAmount);
  const netAfterItemTotalPaise = toPaise(netAfterItemTotal);
  const overallSharesPaise = new Array(staged.length).fill(0);

  if (totalOverallPaise > 0 && netAfterItemTotalPaise > 0) {
    let allocatedPaise = 0;
    let largestIdx = -1;
    let largestVal = -1;
    for (let i = 0; i < staged.length; i += 1) {
      const linePaise = toPaise(staged[i].netAfterItem);
      if (linePaise > largestVal) {
        largestVal = linePaise;
        largestIdx = i;
      }
      const share = Math.floor((totalOverallPaise * linePaise) / netAfterItemTotalPaise);
      overallSharesPaise[i] = share;
      allocatedPaise += share;
    }
    if (largestIdx >= 0 && allocatedPaise !== totalOverallPaise) {
      overallSharesPaise[largestIdx] += (totalOverallPaise - allocatedPaise);
    }
  }

  // Step 4 & 5: Line-level GST & totals
  let taxableValue = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  const computedLines = staged.map((ln, idx) => {
    const overallShare = fromPaise(overallSharesPaise[idx]);
    const netAfterAllDiscounts = Math.max(0, round2(ln.netAfterItem - overallShare));
    const totalLineDiscount = round2(ln.itemDiscountAmount + overallShare);

    let lineTaxable = netAfterAllDiscounts;
    let lineTax = 0;
    if (taxEnabled && ln.lineRatePct > 0) {
      if (taxMode === 'inclusive') {
        lineTaxable = round2(netAfterAllDiscounts / (1 + ln.lineRatePct / 100));
        lineTax = round2(netAfterAllDiscounts - lineTaxable);
      } else {
        lineTaxable = netAfterAllDiscounts;
        lineTax = round2(lineTaxable * (ln.lineRatePct / 100));
      }
    }

    const lineIgst = isInterState ? lineTax : 0;
    const lineCgst = isInterState ? 0 : round2(lineTax / 2);
    const lineSgst = isInterState ? 0 : round2(lineTax - lineCgst);
    const lineTotal = round2(lineTaxable + lineCgst + lineSgst + lineIgst);

    taxableValue = round2(taxableValue + lineTaxable);
    cgstAmount = round2(cgstAmount + lineCgst);
    sgstAmount = round2(sgstAmount + lineSgst);
    igstAmount = round2(igstAmount + lineIgst);

    return {
      id: ln.id,
      lineOrder: ln.lineOrder,
      itemCode: ln.itemCode,
      itemName: ln.itemName,
      description: ln.description,
      uom: ln.uom,
      sacHsnCode: ln.sacHsnCode,
      quantity: ln.quantity,
      unitPrice: ln.unitPrice,
      discountType: ln.discountType,
      discountValue: ln.discountValue,
      itemDiscountAmount: ln.itemDiscountAmount,
      overallDiscountShare: overallShare,
      discountAmount: totalLineDiscount,
      taxableValue: lineTaxable,
      taxTreatment: effectiveTaxTreatment,
      taxRatePct: ln.lineRatePct,
      cgstAmount: lineCgst,
      sgstAmount: lineSgst,
      igstAmount: lineIgst,
      lineTotal,
    };
  });

  const discountAmount = round2(itemDiscountTotal + overallDiscountAmount);
  const preRoundTotal = round2(taxableValue + cgstAmount + sgstAmount + igstAmount);
  const totalAmount = roundingMode === 'nearest_rupee' ? Math.round(preRoundTotal) : preRoundTotal;
  const roundOffAmount = round2(totalAmount - preRoundTotal);

  if (totalAmount < 0) {
    throw makeBillingError('Computed document total cannot be negative', 400, 'VALIDATION_ERROR');
  }

  return {
    computedLines,
    subtotal,
    itemDiscountTotal,
    overallDiscountType: odType,
    overallDiscountValue: round2(odVal),
    overallDiscountAmount,
    discountAmount,
    taxableValue,
    cgstAmount,
    sgstAmount,
    igstAmount,
    roundOffAmount,
    totalAmount,
    taxTreatment: effectiveTaxTreatment,
    isInterState,
  };
}

function createBillingEngineService({ db = defaultDb, repos = defaultRepos, seriesService = null, policyOverrides = null } = {}) {
  const seriesSvc = seriesService || createBillingSeriesService({ db, repos });

  async function getPolicyConfig(client, policyKey, businessUnitId = null) {
    if (policyOverrides && policyOverrides[policyKey]) {
      return policyOverrides[policyKey];
    }
    const runner = client || db;
    const res = await runner.query(
      `SELECT * FROM public.billing_policy_configs
       WHERE policy_key = $1
         AND (business_unit_id = $2 OR business_unit_id IS NULL)
       ORDER BY business_unit_id NULLS LAST
       LIMIT 1`,
      [policyKey, businessUnitId]
    );
    return res.rows[0] || null;
  }

  async function resolveBrandingSettings(client, { supplierGstRegistrationId = null, businessUnitId = null }) {
    const runner = client || db;
    if (supplierGstRegistrationId) {
      const supRes = await runner.query(
        `SELECT * FROM public.billing_branding_settings
         WHERE scope_type = 'supplier_gst_registration' AND scope_id = $1
         LIMIT 1`,
        [supplierGstRegistrationId]
      );
      if (supRes.rows[0]) {
        return { settings: supRes.rows[0], source: 'legal_entity' };
      }
    }
    if (businessUnitId) {
      const buRes = await runner.query(
        `SELECT * FROM public.billing_branding_settings
         WHERE scope_type = 'business_unit' AND scope_id = $1
         LIMIT 1`,
        [businessUnitId]
      );
      if (buRes.rows[0]) {
        return { settings: buRes.rows[0], source: 'business_unit' };
      }
    }
    return {
      settings: {
        brand_name: 'CWP Detailers & Motors',
        brand_tagline: 'Professional Car Care & Solar Cleaning',
        logo_asset_url: null,
        contact_info: '',
        footer_notes: 'Thank you for choosing CWP Detailers & Motors.',
        terms_text: '',
        default_paper_size: 'A4',
        supplier_payment_instructions: {},
        branding_version: 0,
      },
      source: 'fallback',
    };
  }

  async function resolveComplianceContext(client, {
    docType,
    businessUnitId,
    customerId,
    customerGstRegistrationId = null,
    serviceCode = null,
    bookingId = null,
    contractId = null,
    paymentId = null,
    refundRequestId = null,
    parentDocumentId = null,
    issueDate = null,
    isDraftOnly = false,
  }) {
    const blockers = [];
    const warnings = [];

    const buRes = await client.query(`SELECT * FROM public.business_units WHERE id = $1 LIMIT 1`, [businessUnitId]);
    const bu = buRes.rows[0];
    if (!bu) throw makeBillingError('Business unit not found', 404, 'NOT_FOUND');

    const custRes = await client.query(`SELECT * FROM public.customers WHERE id = $1 LIMIT 1`, [customerId]);
    const customer = custRes.rows[0];
    if (!customer) throw makeBillingError('Customer not found', 404, 'NOT_FOUND');

    let customerGst = null;
    if (customerGstRegistrationId) {
      const cgRes = await client.query(
        `SELECT * FROM public.customer_gst_registrations WHERE id = $1 AND customer_id = $2 LIMIT 1`,
        [customerGstRegistrationId, customerId]
      );
      customerGst = cgRes.rows[0] || null;
      if (!customerGst) {
        throw makeBillingError('Customer GST registration not found', 404, 'NOT_FOUND');
      }
    } else {
      const defCgRes = await client.query(
        `SELECT * FROM public.customer_gst_registrations
         WHERE customer_id = $1 AND is_active = TRUE AND is_default = TRUE
         LIMIT 1`,
        [customerId]
      );
      customerGst = defCgRes.rows[0] || null;
    }

    if (customerGst && isStatutoryDocType(docType)) {
      if (!customerGst.is_active || ['inactive_cancelled', 'verification_failed'].includes(customerGst.verification_status)) {
        blockers.push({
          code: 'BUYER_GSTIN_INVALID',
          message: `Customer GSTIN ${customerGst.gstin} is ${customerGst.verification_status} and cannot be used for statutory B2B issuance.`,
        });
      } else if (customerGst.verification_status === 'suspended') {
        blockers.push({
          code: 'BUYER_GSTIN_INVALID',
          message: `Customer GSTIN ${customerGst.gstin} is suspended.`,
        });
      } else if (customerGst.verification_status === 'unverified') {
        warnings.push('Customer GSTIN is unverified; verify via GST Portal or GSP before B2B statutory issuance.');
      }
    }

    // Look up active supplier GST registration mapped to BU (if any)
    const supMapRes = await client.query(
      `SELECT sgr.*
       FROM public.business_unit_supplier_gst_mappings m
       JOIN public.supplier_gst_registrations sgr ON sgr.id = m.supplier_gst_registration_id
       WHERE m.business_unit_id = $1 AND m.is_active = TRUE AND sgr.is_active = TRUE
       ORDER BY m.effective_from DESC
       LIMIT 1`,
      [businessUnitId]
    );
    const supplierGst = supMapRes.rows[0] || null;

    // Look up gst_tax_policies for BU (+ optional serviceCode)
    const polRes = await client.query(
      `SELECT * FROM public.gst_tax_policies
       WHERE business_unit_id = $1 AND is_active = TRUE
         AND ($2::text IS NULL OR service_code = $2 OR service_code IS NULL)
       ORDER BY service_code NULLS LAST
       LIMIT 1`,
      [businessUnitId, serviceCode]
    );
    const taxPolicyRow = polRes.rows[0] || null;

    // Cross-cutting D-12 control: Standard Service Bill cannot bypass mandatory statutory invoice
    if (docType === 'standard_service_bill' && supplierGst && taxPolicyRow && taxPolicyRow.statutory_invoice_required) {
      blockers.push({
        code: 'STATUTORY_DOCUMENT_REQUIRED',
        message: 'This Business Unit/service requires a statutory GST invoice; Standard Service Bill cannot be used to bypass statutory billing.',
      });
    }

    let normalizedTaxPolicy = {
      taxEnabled: false,
      ratePct: 0,
      sacCode: null,
      hsnCode: null,
      taxMode: 'exclusive',
      roundingMode: 'paise',
      taxTreatment: 'not_applicable',
    };

    if (docType === 'tax_invoice') {
      if (!supplierGst || !supplierGst.gstin || !supplierGst.state_code) {
        blockers.push({
          code: 'TAX_POLICY_INCOMPLETE',
          message: 'Active Supplier GST Registration (GSTIN & state code) is required for GST Tax Invoice (D-12).',
        });
      }
      const hasRate = taxPolicyRow && taxPolicyRow.rate_pct !== null && taxPolicyRow.rate_pct !== undefined && Number.isFinite(Number(taxPolicyRow.rate_pct));
      const hasCode = taxPolicyRow && Boolean(taxPolicyRow.sac_code || taxPolicyRow.hsn_code);
      if (!taxPolicyRow || !taxPolicyRow.tax_enabled || !hasRate || !hasCode) {
        blockers.push({
          code: 'TAX_POLICY_INCOMPLETE',
          message: 'CA-approved GST tax policy (enabled, rate %, and SAC/HSN code) is incomplete for this Business Unit (D-12).',
        });
      } else {
        normalizedTaxPolicy = {
          taxEnabled: true,
          ratePct: Number(taxPolicyRow.rate_pct),
          sacCode: taxPolicyRow.sac_code || null,
          hsnCode: taxPolicyRow.hsn_code || null,
          taxMode: taxPolicyRow.tax_mode || 'exclusive',
          roundingMode: taxPolicyRow.rounding_mode || 'paise',
          taxTreatment: 'taxable',
        };
      }
    } else if (docType === 'bill_of_supply') {
      if (!supplierGst || !supplierGst.gstin || !supplierGst.state_code) {
        blockers.push({
          code: 'TAX_POLICY_INCOMPLETE',
          message: 'Active Supplier GST Registration is required for Bill of Supply (D-12).',
        });
      }
      const zeroTaxTreatments = ['exempt', 'nil_rated', 'composition_supply', 'other_statutory'];
      if (!taxPolicyRow || !zeroTaxTreatments.includes(taxPolicyRow.tax_treatment)) {
        blockers.push({
          code: 'TAX_POLICY_INCOMPLETE',
          message: 'CA-confirmed zero-tax treatment (exempt / nil_rated / composition_supply) is required for Bill of Supply (D-12).',
        });
      } else {
        normalizedTaxPolicy = {
          taxEnabled: false,
          ratePct: 0,
          sacCode: taxPolicyRow.sac_code || null,
          hsnCode: taxPolicyRow.hsn_code || null,
          taxMode: 'exclusive',
          roundingMode: taxPolicyRow.rounding_mode || 'paise',
          taxTreatment: taxPolicyRow.tax_treatment,
          exemptionNotification: taxPolicyRow.exemption_notification || null,
        };
      }
    } else if (docType === 'gst_receipt_voucher') {
      if (!paymentId) {
        blockers.push({ code: 'PAYMENT_LINK_REQUIRED', message: 'A confirmed paymentId is required for GST Receipt Voucher.' });
      }
      if (!supplierGst || !taxPolicyRow || !taxPolicyRow.advance_voucher_required) {
        blockers.push({
          code: 'STATUTORY_APPLICABILITY_UNCONFIRMED',
          message: 'CA-approved advance payment GST Receipt Voucher applicability is not confirmed/active (D-12).',
        });
      }
    } else if (docType === 'gst_refund_voucher') {
      if (!refundRequestId) {
        blockers.push({ code: 'REFUND_LINK_REQUIRED', message: 'refundRequestId is required for GST Refund Voucher.' });
      }
      if (!paymentId || !parentDocumentId) {
        blockers.push({ code: 'PARENT_DOCUMENT_REQUIRED', message: 'Linked paymentId and gst_receipt_voucher parentDocumentId are required.' });
      }
      if (!supplierGst || !taxPolicyRow || !taxPolicyRow.advance_voucher_required) {
        blockers.push({
          code: 'TAX_POLICY_INCOMPLETE',
          message: 'CA-approved GST Refund Voucher policy is not configured/active (D-12).',
        });
      }
    }

    // Duplicate primary revenue document check for booking
    if (bookingId && PRIMARY_REVENUE_TYPES.includes(docType)) {
      const dupBookingRes = await client.query(
        `SELECT id, document_number, document_status FROM public.billing_documents
         WHERE booking_id = $1
           AND doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply')
           AND document_status IN ('draft', 'issued')
         LIMIT 1`,
        [bookingId]
      );
      if (dupBookingRes.rows[0]) {
        blockers.push({
          code: 'DUPLICATE_REVENUE_DOCUMENT',
          message: `Booking already has an active billing document (${dupBookingRes.rows[0].document_number || 'Draft'}).`,
        });
      }
    }

    // Series eligibility check
    const scopeType = getScopeTypeForDocType(docType);
    const scopeId = scopeType === 'supplier_gst_registration' ? (supplierGst ? supplierGst.id : null) : businessUnitId;
    const effDate = issueDate || operationalCalendarService.formatIstDate();
    const fy = getIndianFinancialYear(effDate);
    let applicableSeries = null;
    if (scopeId) {
      const sRes = await client.query(
        `SELECT * FROM public.billing_number_series
         WHERE doc_type = $1 AND scope_type = $2 AND scope_id = $3 AND financial_year = $4 AND status = 'active'
         LIMIT 1`,
        [docType, scopeType, scopeId, fy]
      );
      applicableSeries = sRes.rows[0] || null;
      if (!applicableSeries && !isDraftOnly) {
        blockers.push({
          code: 'BILLING_SERIES_NOT_CONFIGURED',
          message: `No active billing series configured for ${docType} in FY ${fy}. Configure one in Billing Settings.`,
        });
      } else if (!applicableSeries && isDraftOnly) {
        warnings.push(`No active series for ${docType} in FY ${fy}; draft can be saved, but series must be activated before issuing.`);
      }
    } else if (!isDraftOnly) {
      blockers.push({
        code: 'BILLING_SERIES_NOT_CONFIGURED',
        message: 'Supplier GST Registration is required before statutory series lookup.',
      });
    }

    const sellerStateCode = supplierGst ? supplierGst.state_code : (bu.state_code || null);
    const placeOfSupplyStateCode = (customerGst && customerGst.state_code) || sellerStateCode || null;

    const { settings: branding, source: brandingSource } = await resolveBrandingSettings(client, {
      supplierGstRegistrationId: supplierGst ? supplierGst.id : null,
      businessUnitId,
    });

    const sellerSnapshot = isStatutoryDocType(docType) && supplierGst
      ? {
          legal_business_name: supplierGst.legal_entity_name,
          trade_name: supplierGst.trade_name || supplierGst.legal_entity_name,
          registered_address: supplierGst.registered_address || '',
          gstin: supplierGst.gstin,
          state_name: supplierGst.state_name,
          state_code: supplierGst.state_code,
          registration_type: supplierGst.registration_type,
          contact_phone: supplierGst.contact_phone || null,
          contact_email: supplierGst.contact_email || null,
          payment_instructions: branding.supplier_payment_instructions || {},
        }
      : {
          legal_business_name: bu.legal_entity_name || branding.brand_name || bu.name,
          trade_name: bu.name,
          registered_address: bu.city ? `${bu.city}, ${bu.state_name || ''}` : '',
          gstin: null,
          state_name: bu.state_name || '',
          state_code: bu.state_code || '',
          contact_phone: null,
          contact_email: null,
          payment_instructions: branding.supplier_payment_instructions || {},
        };

    return {
      bu,
      customer,
      customerGst,
      supplierGst,
      taxPolicyRow,
      normalizedTaxPolicy,
      sellerStateCode,
      placeOfSupplyStateCode,
      sellerSnapshot,
      branding,
      brandingSource,
      applicableSeries,
      scopeType,
      scopeId,
      financialYear: fy,
      blockers,
      warnings,
    };
  }

  async function evaluateDiscountApproval(client, { businessUnitId, itemDiscountTotal, overallDiscountAmount, subtotal, actorRole }) {
    const hasDiscount = Number(itemDiscountTotal || 0) > 0 || Number(overallDiscountAmount || 0) > 0;
    if (!hasDiscount) return 'not_required';
    const pol = await getPolicyConfig(client, 'discount_policy', businessUnitId);
    if (!pol || !pol.is_configured) {
      return 'pending_approval';
    }
    const maxPctByRole = (pol.policy_json && pol.policy_json.roleCapsPct) || {};
    const capPct = Number(maxPctByRole[actorRole] ?? 0);
    const totalDisc = Number(itemDiscountTotal || 0) + Number(overallDiscountAmount || 0);
    const effPct = subtotal > 0 ? (totalDisc / subtotal) * 100 : 100;
    if (effPct <= capPct) return 'not_required';
    return 'pending_approval';
  }

  async function previewDocument(client, params) {
    const ctx = await resolveComplianceContext(client, { ...params, isDraftOnly: false });
    const totals = computeDocumentTotals({
      docType: params.docType,
      lines: params.lines || [],
      overallDiscount: params.overallDiscount || null,
      taxPolicy: ctx.normalizedTaxPolicy,
      sellerStateCode: ctx.sellerStateCode,
      placeOfSupplyStateCode: ctx.placeOfSupplyStateCode,
    });
    return {
      eligible: ctx.blockers.length === 0,
      blockers: ctx.blockers,
      warnings: ctx.warnings,
      applicableSeriesId: ctx.applicableSeries ? ctx.applicableSeries.id : null,
      taxTreatment: totals.taxTreatment,
      computedTotals: totals,
      sellerSnapshot: ctx.sellerSnapshot,
      placeOfSupplyStateCode: ctx.placeOfSupplyStateCode,
    };
  }

  async function insertLines(client, documentId, lines) {
    const inserted = [];
    for (const ln of lines) {
      const r = await client.query(
        `INSERT INTO public.invoice_lines (
           id, invoice_id, line_order, item_code, item_name, description, uom, sac_hsn_code,
           quantity, unit_price, discount_type, discount_value, overall_discount_share,
           discount_amount, taxable_value, tax_treatment, tax_rate_pct,
           cgst_amount, sgst_amount, igst_amount, line_total
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           $9, $10, $11, $12, $13,
           $14, $15, $16, $17,
           $18, $19, $20, $21
         ) RETURNING *`,
        [
          ln.id || crypto.randomUUID(),
          documentId,
          ln.lineOrder,
          ln.itemCode,
          ln.itemName,
          ln.description,
          ln.uom,
          ln.sacHsnCode,
          ln.quantity,
          ln.unitPrice,
          ln.discountType,
          ln.discountValue,
          ln.overallDiscountShare,
          ln.discountAmount,
          ln.taxableValue,
          ln.taxTreatment,
          ln.taxRatePct,
          ln.cgstAmount,
          ln.sgstAmount,
          ln.igstAmount,
          ln.lineTotal,
        ]
      );
      inserted.push(r.rows[0]);
    }
    return inserted;
  }

  async function createDocument(client, params) {
    const mode = String(params.mode || 'draft').toLowerCase().trim();
    if (!['draft', 'issue'].includes(mode)) {
      throw makeBillingError("mode must be 'draft' or 'issue'", 400, 'VALIDATION_ERROR');
    }
    const docType = String(params.docType || 'standard_service_bill').trim();
    if (!CREATABLE_DOC_TYPES.includes(docType)) {
      throw makeBillingError(
        `docType '${docType}' cannot be created directly via POST /documents`,
        400,
        'VALIDATION_ERROR'
      );
    }

    const issueDate = params.issueDate || operationalCalendarService.formatIstDate();
    const dueDate = params.dueDate || issueDate;
    const isDraftOnly = mode === 'draft';

    const ctx = await resolveComplianceContext(client, {
      docType,
      businessUnitId: params.businessUnitId,
      customerId: params.customerId,
      customerGstRegistrationId: params.customerGstRegistrationId || null,
      serviceCode: params.serviceCode || null,
      bookingId: params.bookingId || null,
      contractId: params.contractId || null,
      paymentId: params.paymentId || null,
      refundRequestId: params.refundRequestId || null,
      parentDocumentId: params.parentDocumentId || null,
      issueDate,
      isDraftOnly,
    });

    if (mode === 'issue' && ctx.blockers.length > 0) {
      const first = ctx.blockers[0];
      throw makeBillingError(first.message, 409, first.code, { blockers: ctx.blockers });
    }
    // Even for drafts, block duplicate revenue document or statutory bypass
    const hardDraftBlocker = ctx.blockers.find((b) =>
      ['DUPLICATE_REVENUE_DOCUMENT', 'STATUTORY_DOCUMENT_REQUIRED'].includes(b.code)
    );
    if (hardDraftBlocker) {
      throw makeBillingError(hardDraftBlocker.message, 409, hardDraftBlocker.code);
    }

    const totals = computeDocumentTotals({
      docType,
      lines: params.lines || [],
      overallDiscount: params.overallDiscount || null,
      taxPolicy: ctx.normalizedTaxPolicy,
      sellerStateCode: ctx.sellerStateCode,
      placeOfSupplyStateCode: ctx.placeOfSupplyStateCode,
    });

    const discountApprovalStatus = await evaluateDiscountApproval(client, {
      businessUnitId: params.businessUnitId,
      itemDiscountTotal: totals.itemDiscountTotal,
      overallDiscountAmount: totals.overallDiscountAmount,
      subtotal: totals.subtotal,
      actorRole: params.actorRole || 'superadmin',
    });

    if (mode === 'issue' && discountApprovalStatus === 'pending_approval') {
      throw makeBillingError(
        'Discount requires explicit approval before issuing this document.',
        409,
        'DISCOUNT_APPROVAL_REQUIRED'
      );
    }

    const customerNotes = params.customerNotes ? String(params.customerNotes).slice(0, 1000) : null;
    const internalNotes = params.internalNotes ? String(params.internalNotes).slice(0, 2000) : null;
    const paperSize = params.paperSizeDefault === 'A5' ? 'A5' : (ctx.branding.default_paper_size || 'A4');

    let seqAlloc = null;
    if (mode === 'issue') {
      seqAlloc = await seriesSvc.allocateNextSeriesNumber(client, {
        docType,
        scopeType: ctx.scopeType,
        scopeId: ctx.scopeId,
        issueDate,
      });
    }

    const isNonReceivable = ['payment_receipt', 'gst_receipt_voucher', 'gst_refund_voucher'].includes(docType);
    const initialOutstanding = isNonReceivable ? 0 : totals.totalAmount;
    const initialSettlement = isNonReceivable
      ? 'not_applicable'
      : (initialOutstanding === 0 && mode === 'issue' ? 'paid' : 'unpaid');

    const immutableSnapshot = mode === 'issue'
      ? {
          documentNumber: seqAlloc.documentNumber,
          financialYear: seqAlloc.financialYear,
          docType,
          issueDate,
          dueDate,
          sellerSnapshot: ctx.sellerSnapshot,
          brandingSnapshot: ctx.branding,
          buyerSnapshot: {
            customerId: ctx.customer.id,
            customerCode: ctx.customer.customer_code,
            name: ctx.customer.name,
            phone: ctx.customer.phone,
            buyerGstin: ctx.customerGst ? ctx.customerGst.gstin : null,
            buyerLegalName: ctx.customerGst ? ctx.customerGst.legal_name : null,
            placeOfSupplyStateCode: ctx.placeOfSupplyStateCode,
            placeOfSupplyStateName: ctx.placeOfSupplyStateCode ? (GST_STATE_CODES[ctx.placeOfSupplyStateCode] || '') : '',
          },
          lines: totals.computedLines,
          totals: {
            subtotal: totals.subtotal,
            itemDiscountTotal: totals.itemDiscountTotal,
            overallDiscountType: totals.overallDiscountType,
            overallDiscountValue: totals.overallDiscountValue,
            overallDiscountAmount: totals.overallDiscountAmount,
            discountAmount: totals.discountAmount,
            taxableValue: totals.taxableValue,
            cgstAmount: totals.cgstAmount,
            sgstAmount: totals.sgstAmount,
            igstAmount: totals.igstAmount,
            roundOffAmount: totals.roundOffAmount,
            totalAmount: totals.totalAmount,
          },
          taxTreatment: totals.taxTreatment,
          customerNotes,
          issuedAt: new Date().toISOString(),
        }
      : {};

    const docRes = await client.query(
      `INSERT INTO public.billing_documents (
         document_number, financial_year, doc_type, billing_trigger, document_status, settlement_status,
         numbering_scope_id, series_id, business_unit_id, city_id, supplier_gst_registration_id,
         customer_id, customer_gst_registration_id, buyer_gstin, buyer_legal_name,
         seller_gstin, seller_state_code, place_of_supply_state_code,
         booking_id, contract_id, payment_id, refund_request_id, parent_document_id,
         subtotal, item_discount_total, overall_discount_type, overall_discount_value, overall_discount_amount,
         discount_amount, discount_approval_status, discount_requested_by,
         taxable_value, cgst_amount, sgst_amount, igst_amount, round_off_amount, total_amount,
         outstanding_balance, issue_date, due_date,
         customer_notes, internal_notes, seller_snapshot, tax_treatment, tax_policy_snapshot,
         template_key, paper_size_default, immutable_snapshot, version, created_by,
         issued_by, issued_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11,
         $12, $13, $14, $15,
         $16, $17, $18,
         $19, $20, $21, $22, $23,
         $24, $25, $26, $27, $28,
         $29, $30, $31,
         $32, $33, $34, $35, $36, $37,
         $38, $39::date, $40::date,
         $41, $42, $43::jsonb, $44, $45::jsonb,
         $46, $47, $48::jsonb, 1, $49,
         $50, $51::timestamptz
       ) RETURNING *`,
      [
        seqAlloc ? seqAlloc.documentNumber : null,
        seqAlloc ? seqAlloc.financialYear : ctx.financialYear,
        docType,
        params.billingTrigger || 'post_completion',
        mode === 'issue' ? 'issued' : 'draft',
        initialSettlement,
        ctx.scopeId || params.businessUnitId,
        seqAlloc ? seqAlloc.seriesId : null,
        params.businessUnitId,
        params.cityId || ctx.customer.city_id || null,
        ctx.supplierGst ? ctx.supplierGst.id : null,
        params.customerId,
        ctx.customerGst ? ctx.customerGst.id : null,
        ctx.customerGst ? ctx.customerGst.gstin : null,
        ctx.customerGst ? ctx.customerGst.legal_name : null,
        ctx.sellerSnapshot.gstin || null,
        ctx.sellerStateCode || null,
        ctx.placeOfSupplyStateCode || null,
        params.bookingId || null,
        params.contractId || null,
        params.paymentId || null,
        params.refundRequestId || null,
        params.parentDocumentId || null,
        totals.subtotal,
        totals.itemDiscountTotal,
        totals.overallDiscountType,
        totals.overallDiscountValue,
        totals.overallDiscountAmount,
        totals.discountAmount,
        discountApprovalStatus,
        discountApprovalStatus === 'pending_approval' ? params.actor : null,
        totals.taxableValue,
        totals.cgstAmount,
        totals.sgstAmount,
        totals.igstAmount,
        totals.roundOffAmount,
        totals.totalAmount,
        initialOutstanding,
        issueDate,
        dueDate,
        customerNotes,
        internalNotes,
        JSON.stringify(ctx.sellerSnapshot),
        totals.taxTreatment,
        JSON.stringify(ctx.normalizedTaxPolicy),
        params.templateKey || docType,
        paperSize,
        JSON.stringify(immutableSnapshot),
        params.actor || 'admin',
        mode === 'issue' ? (params.actor || 'admin') : null,
        mode === 'issue' ? new Date().toISOString() : null,
      ]
    );
    const doc = docRes.rows[0];
    const insertedLines = await insertLines(client, doc.id, totals.computedLines);

    if (mode === 'issue' && !isNonReceivable && totals.totalAmount > 0) {
      await client.query(
        `INSERT INTO public.financial_ledger_entries (
           transaction_ref, business_unit_id, city_id, customer_id,
           source_document_type, source_document_id, entry_type, direction,
           amount, effective_date, actor, audit_ref, idempotency_key, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'debit', $8, $9::date, $10, $11, $12, $13::jsonb)`,
        [
          `BILL-${doc.id.slice(0, 8)}-${Date.now()}`,
          doc.business_unit_id,
          doc.city_id,
          doc.customer_id,
          docType === 'tax_invoice' ? 'invoice' : docType,
          doc.id,
          params.bookingId ? 'booking_charge' : (params.contractId ? 'contract_charge' : 'customer_charge'),
          totals.totalAmount,
          issueDate,
          params.actor || 'admin',
          doc.document_number,
          `doc-issue-ledger:${doc.id}`,
          JSON.stringify({ documentNumber: doc.document_number, docType }),
        ]
      );
    }

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: doc.id,
        action: mode === 'issue' ? 'BILLING_DOCUMENT_ISSUED' : 'BILLING_DRAFT_CREATED',
        changedBy: params.actor || 'admin',
        afterState: {
          docType,
          documentStatus: doc.document_status,
          documentNumber: doc.document_number,
          totalAmount: doc.total_amount,
          hasInternalNotes: Boolean(internalNotes),
        },
      }, client);
    }

    return { document: doc, lines: insertedLines };
  }

  async function updateDraftDocument(client, { documentId, version, patch = {}, actor = 'admin', actorRole = 'superadmin' }) {
    if (!Number.isInteger(Number(version))) {
      throw makeBillingError('version (integer) is required for optimistic concurrency', 400, 'VALIDATION_ERROR');
    }
    const existingRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`,
      [documentId]
    );
    const existing = existingRes.rows[0];
    if (!existing) throw makeBillingError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    if (existing.document_status !== 'draft') {
      throw makeBillingError(`Cannot edit document in status '${existing.document_status}'`, 409, 'INVALID_DOCUMENT_STATE');
    }
    if (Number(existing.version) !== Number(version)) {
      throw makeBillingError(
        `Draft was modified concurrently (expected version ${version}, current ${existing.version})`,
        409,
        'CONCURRENT_MODIFICATION'
      );
    }

    const existingLinesRes = await client.query(
      `SELECT * FROM public.invoice_lines WHERE invoice_id = $1 ORDER BY line_order ASC`,
      [documentId]
    );

    const nextCustomerId = patch.customerId || existing.customer_id;
    const nextCustomerGstId = patch.customerGstRegistrationId !== undefined
      ? patch.customerGstRegistrationId
      : existing.customer_gst_registration_id;
    const nextDueDate = patch.dueDate || existing.due_date;
    const nextCustomerNotes = patch.customerNotes !== undefined
      ? (patch.customerNotes ? String(patch.customerNotes).slice(0, 1000) : null)
      : existing.customer_notes;
    const nextInternalNotes = patch.internalNotes !== undefined
      ? (patch.internalNotes ? String(patch.internalNotes).slice(0, 2000) : null)
      : existing.internal_notes;
    const nextPaperSize = patch.paperSizeDefault
      ? (patch.paperSizeDefault === 'A5' ? 'A5' : 'A4')
      : existing.paper_size_default;
    const nextTemplateKey = patch.templateKey || existing.template_key;
    const nextOverallDiscount = patch.overallDiscount !== undefined
      ? patch.overallDiscount
      : { type: existing.overall_discount_type, value: Number(existing.overall_discount_value || 0) };

    const linesToCompute = Array.isArray(patch.lines) && patch.lines.length > 0
      ? patch.lines
      : existingLinesRes.rows.map((l) => ({
          id: l.id,
          lineOrder: l.line_order,
          itemCode: l.item_code,
          itemName: l.item_name || l.description,
          description: l.description,
          uom: l.uom,
          sacHsnCode: l.sac_hsn_code,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unit_price),
          discountType: l.discount_type || 'none',
          discountValue: Number(l.discount_value || 0),
          taxRatePct: Number(l.tax_rate_pct || 0),
        }));

    const ctx = await resolveComplianceContext(client, {
      docType: existing.doc_type,
      businessUnitId: existing.business_unit_id,
      customerId: nextCustomerId,
      customerGstRegistrationId: nextCustomerGstId,
      bookingId: null, // skip self-dup check
      contractId: existing.contract_id,
      issueDate: existing.issue_date,
      isDraftOnly: true,
    });

    const totals = computeDocumentTotals({
      docType: existing.doc_type,
      lines: linesToCompute,
      overallDiscount: nextOverallDiscount,
      taxPolicy: ctx.normalizedTaxPolicy,
      sellerStateCode: ctx.sellerStateCode,
      placeOfSupplyStateCode: ctx.placeOfSupplyStateCode,
    });

    // Any line/price/discount edit resets prior discount approval back to pending_approval if discount exists
    const commercialEdited = Boolean(patch.lines || patch.overallDiscount !== undefined);
    let nextDiscountApproval = existing.discount_approval_status;
    if (commercialEdited || existing.discount_approval_status === 'not_required') {
      nextDiscountApproval = await evaluateDiscountApproval(client, {
        businessUnitId: existing.business_unit_id,
        itemDiscountTotal: totals.itemDiscountTotal,
        overallDiscountAmount: totals.overallDiscountAmount,
        subtotal: totals.subtotal,
        actorRole,
      });
    }

    const updRes = await client.query(
      `UPDATE public.billing_documents
       SET customer_id = $2,
           customer_gst_registration_id = $3,
           buyer_gstin = $4,
           buyer_legal_name = $5,
           place_of_supply_state_code = $6,
           due_date = $7::date,
           subtotal = $8,
           item_discount_total = $9,
           overall_discount_type = $10,
           overall_discount_value = $11,
           overall_discount_amount = $12,
           discount_amount = $13,
           discount_approval_status = $14::varchar,
           discount_approved_by = CASE WHEN $14::varchar = 'pending_approval' THEN NULL ELSE discount_approved_by END,
           taxable_value = $15,
           cgst_amount = $16,
           sgst_amount = $17,
           igst_amount = $18,
           round_off_amount = $19,
           total_amount = $20,
           outstanding_balance = $20,
           customer_notes = $21,
           internal_notes = $22,
           paper_size_default = $23,
           template_key = $24,
           seller_snapshot = $25::jsonb,
           tax_treatment = $26,
           tax_policy_snapshot = $27::jsonb,
           version = version + 1
       WHERE id = $1
       RETURNING *`,
      [
        documentId,
        nextCustomerId,
        ctx.customerGst ? ctx.customerGst.id : null,
        ctx.customerGst ? ctx.customerGst.gstin : null,
        ctx.customerGst ? ctx.customerGst.legal_name : null,
        ctx.placeOfSupplyStateCode,
        nextDueDate,
        totals.subtotal,
        totals.itemDiscountTotal,
        totals.overallDiscountType,
        totals.overallDiscountValue,
        totals.overallDiscountAmount,
        totals.discountAmount,
        nextDiscountApproval,
        totals.taxableValue,
        totals.cgstAmount,
        totals.sgstAmount,
        totals.igstAmount,
        totals.roundOffAmount,
        totals.totalAmount,
        nextCustomerNotes,
        nextInternalNotes,
        nextPaperSize,
        nextTemplateKey,
        JSON.stringify(ctx.sellerSnapshot),
        totals.taxTreatment,
        JSON.stringify(ctx.normalizedTaxPolicy),
      ]
    );

    await client.query(`DELETE FROM public.invoice_lines WHERE invoice_id = $1`, [documentId]);
    const insertedLines = await insertLines(client, documentId, totals.computedLines);

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: documentId,
        action: 'BILLING_DRAFT_UPDATED',
        changedBy: actor,
        beforeState: { version: existing.version, totalAmount: existing.total_amount },
        afterState: { version: updRes.rows[0].version, totalAmount: updRes.rows[0].total_amount },
      }, client);
    }

    return { document: updRes.rows[0], lines: insertedLines };
  }

  async function voidDraftDocument(client, { documentId, expectedVersion, reason = null, actor = 'admin' }) {
    if (!Number.isInteger(Number(expectedVersion))) {
      throw makeBillingError('expectedVersion is required', 400, 'VALIDATION_ERROR');
    }
    const existingRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`,
      [documentId]
    );
    const existing = existingRes.rows[0];
    if (!existing) throw makeBillingError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    if (existing.document_status !== 'draft') {
      throw makeBillingError(`Only draft documents can be voided (current: '${existing.document_status}')`, 409, 'INVALID_DOCUMENT_STATE');
    }
    if (Number(existing.version) !== Number(expectedVersion)) {
      throw makeBillingError(
        `Draft version mismatch (expected ${expectedVersion}, current ${existing.version})`,
        409,
        'CONCURRENT_MODIFICATION'
      );
    }

    const updRes = await client.query(
      `UPDATE public.billing_documents
       SET document_status = 'void_draft',
           settlement_status = 'not_applicable',
           cancelled_amount = total_amount,
           outstanding_balance = 0,
           voided_by = $2,
           voided_at = CURRENT_TIMESTAMP,
           void_reason = $3,
           version = version + 1
       WHERE id = $1
       RETURNING *`,
      [documentId, actor, reason ? String(reason).trim() : 'Draft discarded']
    );

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: documentId,
        action: 'BILLING_DRAFT_VOIDED',
        changedBy: actor,
        beforeState: { documentStatus: 'draft', version: existing.version },
        afterState: { documentStatus: 'void_draft', reason },
      }, client);
    }

    return { document: updRes.rows[0] };
  }

  async function handleDiscountApproval(client, { documentId, action, reason = null, actor = 'admin', actorRole = 'superadmin' }) {
    const act = String(action || '').toLowerCase().trim();
    if (!['request', 'approve', 'reject'].includes(act)) {
      throw makeBillingError("action must be 'request', 'approve', or 'reject'", 400, 'VALIDATION_ERROR');
    }
    const existingRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`,
      [documentId]
    );
    const doc = existingRes.rows[0];
    if (!doc) throw makeBillingError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    if (doc.document_status !== 'draft') {
      throw makeBillingError('Discount approval applies only to draft documents', 409, 'INVALID_DOCUMENT_STATE');
    }

    const pol = await getPolicyConfig(client, 'discount_policy', doc.business_unit_id);
    if (!pol || !pol.is_configured) {
      throw makeBillingError(
        'Discount policy/caps are not configured by Owner; discount approval fails closed (OWNER DECISION REQUIRED).',
        409,
        'DISCOUNT_POLICY_NOT_CONFIGURED'
      );
    }

    if (act === 'request') {
      const upd = await client.query(
        `UPDATE public.billing_documents
         SET discount_approval_status = 'pending_approval',
             discount_requested_by = $2,
             discount_approval_reason = $3,
             version = version + 1
         WHERE id = $1 RETURNING *`,
        [documentId, actor, reason || null]
      );
      return { document: upd.rows[0], approvalEvent: { action: 'requested', actor } };
    }

    if (doc.discount_requested_by && String(doc.discount_requested_by) === String(actor)) {
      throw makeBillingError('Self-approval of discounts is strictly forbidden', 403, 'SELF_APPROVAL_FORBIDDEN');
    }
    if (act === 'reject' && (!reason || !String(reason).trim())) {
      throw makeBillingError('Rejection reason is required', 400, 'REASON_REQUIRED');
    }

    const nextStatus = act === 'approve' ? 'approved' : 'rejected';
    const upd = await client.query(
      `UPDATE public.billing_documents
       SET discount_approval_status = $2,
           discount_approved_by = $3,
           discount_approval_reason = COALESCE($4, discount_approval_reason),
           version = version + 1
       WHERE id = $1 RETURNING *`,
      [documentId, nextStatus, actor, reason ? String(reason).trim() : null]
    );

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: documentId,
        action: act === 'approve' ? 'DISCOUNT_APPROVED' : 'DISCOUNT_REJECTED',
        changedBy: actor,
        afterState: { discountApprovalStatus: nextStatus, reason },
      }, client);
    }

    return { document: upd.rows[0], approvalEvent: { action: nextStatus, actor, reason } };
  }

  async function issueDraftDocument(client, { documentId, expectedVersion, issueDate = null, dueDate = null, actor = 'admin', actorRole = 'superadmin' }) {
    if (!Number.isInteger(Number(expectedVersion))) {
      throw makeBillingError('expectedVersion is required when issuing a draft', 400, 'VALIDATION_ERROR');
    }

    const existingRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`,
      [documentId]
    );
    const doc = existingRes.rows[0];
    if (!doc) throw makeBillingError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    if (doc.document_status !== 'draft') {
      throw makeBillingError(`Only draft documents can be issued (current: '${doc.document_status}')`, 409, 'INVALID_DOCUMENT_STATE');
    }
    if (Number(doc.version) !== Number(expectedVersion)) {
      throw makeBillingError(
        `Draft version mismatch (expected ${expectedVersion}, current ${doc.version})`,
        409,
        'CONCURRENT_MODIFICATION'
      );
    }

    if (doc.discount_approval_status === 'pending_approval') {
      throw makeBillingError('Discount approval is required before issuing this draft.', 409, 'DISCOUNT_APPROVAL_REQUIRED');
    }
    if (doc.discount_approval_status === 'rejected') {
      throw makeBillingError('Discount was rejected; revise draft discount before issuing.', 409, 'DISCOUNT_APPROVAL_REJECTED');
    }

    const effIssueDate = issueDate ? normalizeIsoDateOnly(issueDate) : (doc.issue_date ? normalizeIsoDateOnly(doc.issue_date) : operationalCalendarService.formatIstDate());
    const effDueDate = dueDate ? normalizeIsoDateOnly(dueDate) : (doc.due_date ? normalizeIsoDateOnly(doc.due_date) : effIssueDate);

    const ctx = await resolveComplianceContext(client, {
      docType: doc.doc_type,
      businessUnitId: doc.business_unit_id,
      customerId: doc.customer_id,
      customerGstRegistrationId: doc.customer_gst_registration_id,
      bookingId: null, // check excluding self below
      contractId: doc.contract_id,
      paymentId: doc.payment_id,
      refundRequestId: doc.refund_request_id,
      parentDocumentId: doc.parent_document_id,
      issueDate: effIssueDate,
      isDraftOnly: false,
    });

    if (doc.booking_id && PRIMARY_REVENUE_TYPES.includes(doc.doc_type)) {
      const dupRes = await client.query(
        `SELECT id, document_number FROM public.billing_documents
         WHERE booking_id = $1 AND id <> $2
           AND doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply')
           AND document_status IN ('draft', 'issued')
         LIMIT 1`,
        [doc.booking_id, doc.id]
      );
      if (dupRes.rows[0]) {
        throw makeBillingError('Booking already has another active billing document', 409, 'DUPLICATE_REVENUE_DOCUMENT');
      }
    }

    if (ctx.blockers.length > 0) {
      throw makeBillingError(ctx.blockers[0].message, 409, ctx.blockers[0].code, { blockers: ctx.blockers });
    }

    const linesRes = await client.query(
      `SELECT * FROM public.invoice_lines WHERE invoice_id = $1 ORDER BY line_order ASC`,
      [doc.id]
    );

    const seqAlloc = await seriesSvc.allocateNextSeriesNumber(client, {
      docType: doc.doc_type,
      scopeType: ctx.scopeType,
      scopeId: ctx.scopeId,
      issueDate: effIssueDate,
    });

    const isNonReceivable = ['payment_receipt', 'gst_receipt_voucher', 'gst_refund_voucher'].includes(doc.doc_type);
    const outstanding = isNonReceivable ? 0 : Number(doc.total_amount);
    const settlementStatus = isNonReceivable ? 'not_applicable' : (outstanding === 0 ? 'paid' : 'unpaid');

    const immutableSnapshot = {
      documentNumber: seqAlloc.documentNumber,
      financialYear: seqAlloc.financialYear,
      docType: doc.doc_type,
      issueDate: effIssueDate,
      dueDate: effDueDate,
      sellerSnapshot: ctx.sellerSnapshot,
      brandingSnapshot: ctx.branding,
      buyerSnapshot: {
        customerId: ctx.customer.id,
        customerCode: ctx.customer.customer_code,
        name: ctx.customer.name,
        phone: ctx.customer.phone,
        buyerGstin: ctx.customerGst ? ctx.customerGst.gstin : null,
        buyerLegalName: ctx.customerGst ? ctx.customerGst.legal_name : null,
        placeOfSupplyStateCode: ctx.placeOfSupplyStateCode,
        placeOfSupplyStateName: ctx.placeOfSupplyStateCode ? (GST_STATE_CODES[ctx.placeOfSupplyStateCode] || '') : '',
      },
      lines: linesRes.rows,
      totals: {
        subtotal: Number(doc.subtotal),
        itemDiscountTotal: Number(doc.item_discount_total),
        overallDiscountType: doc.overall_discount_type,
        overallDiscountValue: Number(doc.overall_discount_value),
        overallDiscountAmount: Number(doc.overall_discount_amount),
        discountAmount: Number(doc.discount_amount),
        taxableValue: Number(doc.taxable_value),
        cgstAmount: Number(doc.cgst_amount),
        sgstAmount: Number(doc.sgst_amount),
        igstAmount: Number(doc.igst_amount),
        roundOffAmount: Number(doc.round_off_amount),
        totalAmount: Number(doc.total_amount),
      },
      taxTreatment: doc.tax_treatment,
      customerNotes: doc.customer_notes,
      issuedAt: new Date().toISOString(),
    };

    const updRes = await client.query(
      `UPDATE public.billing_documents
       SET document_number = $2,
           financial_year = $3,
           numbering_scope_id = $4,
           series_id = $5,
           document_status = 'issued',
           settlement_status = $6,
           outstanding_balance = $7,
           issue_date = $8::date,
           due_date = $9::date,
           seller_snapshot = $10::jsonb,
           immutable_snapshot = $11::jsonb,
           issued_by = $12,
           issued_at = CURRENT_TIMESTAMP,
           version = version + 1
       WHERE id = $1
       RETURNING *`,
      [
        doc.id,
        seqAlloc.documentNumber,
        seqAlloc.financialYear,
        ctx.scopeId || doc.business_unit_id,
        seqAlloc.seriesId,
        settlementStatus,
        outstanding,
        effIssueDate,
        effDueDate,
        JSON.stringify(ctx.sellerSnapshot),
        JSON.stringify(immutableSnapshot),
        actor,
      ]
    );
    const issuedDoc = updRes.rows[0];

    if (!isNonReceivable && Number(issuedDoc.total_amount) > 0) {
      await client.query(
        `INSERT INTO public.financial_ledger_entries (
           transaction_ref, business_unit_id, city_id, customer_id,
           source_document_type, source_document_id, entry_type, direction,
           amount, effective_date, actor, audit_ref, idempotency_key, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'debit', $8, $9::date, $10, $11, $12, $13::jsonb)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          `BILL-${issuedDoc.id.slice(0, 8)}-${Date.now()}`,
          issuedDoc.business_unit_id,
          issuedDoc.city_id,
          issuedDoc.customer_id,
          issuedDoc.doc_type === 'tax_invoice' ? 'invoice' : issuedDoc.doc_type,
          issuedDoc.id,
          issuedDoc.booking_id ? 'booking_charge' : (issuedDoc.contract_id ? 'contract_charge' : 'customer_charge'),
          Number(issuedDoc.total_amount),
          effIssueDate,
          actor,
          issuedDoc.document_number,
          `doc-issue-ledger:${issuedDoc.id}`,
          JSON.stringify({ documentNumber: issuedDoc.document_number, docType: issuedDoc.doc_type }),
        ]
      );
    }

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: issuedDoc.id,
        action: 'BILLING_DOCUMENT_ISSUED',
        changedBy: actor,
        beforeState: { documentStatus: 'draft', version: doc.version },
        afterState: { documentStatus: 'issued', documentNumber: issuedDoc.document_number, totalAmount: issuedDoc.total_amount },
      }, client);
    }

    return { document: issuedDoc, lines: linesRes.rows };
  }

  async function cancelDocument(client, { documentId, reason, actor = 'admin' }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw makeBillingError('Cancellation reason is required', 400, 'REASON_REQUIRED');
    }

    const docRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`,
      [documentId]
    );
    const doc = docRes.rows[0];
    if (!doc) throw makeBillingError('Document not found', 404, 'DOCUMENT_NOT_FOUND');

    if (doc.document_status === 'cancelled') {
      throw makeBillingError('Document is already cancelled', 409, 'DOCUMENT_ALREADY_CANCELLED');
    }
    if (doc.document_status !== 'issued') {
      throw makeBillingError(`Only issued documents can be cancelled (current: '${doc.document_status}')`, 409, 'INVALID_DOCUMENT_STATE');
    }
    if (Number(doc.allocated_amount) > 0) {
      throw makeBillingError(
        'Cannot cancel document with active payment allocations; reverse allocations first.',
        409,
        'ALLOCATED_PAYMENTS_EXIST'
      );
    }
    if (Number(doc.credited_amount) > 0 || Number(doc.total_credited_issued) > 0 || Number(doc.external_credit_applied_amount) > 0) {
      throw makeBillingError(
        'Cannot cancel document after Credit Notes, credit adjustments, or applied customer credits exist.',
        409,
        'CREDIT_ADJUSTMENTS_EXIST'
      );
    }
    if (Number(doc.written_off_amount) > 0) {
      throw makeBillingError(
        'Cannot cancel document after a write-off has been recorded.',
        409,
        'WRITE_OFF_EXISTS'
      );
    }

    const linkedRes = await client.query(
      `SELECT id FROM public.billing_documents
       WHERE parent_document_id = $1
         AND doc_type IN ('credit_note', 'debit_note', 'commercial_adjustment_note')
         AND document_status = 'issued'
       LIMIT 1`,
      [documentId]
    );
    if (linkedRes.rows[0]) {
      throw makeBillingError(
        'Cannot cancel document while issued linked adjustment documents exist.',
        409,
        'LINKED_ADJUSTMENTS_EXIST'
      );
    }

    // Advance renewals were historically charged to the canonical invoice
    // ledger identity (see dccRenewalService); the ledger's CHECK does not
    // accept 'advance_receipt'. Reverse the same identity, not the display type.
    const ledgerSourceType = ['tax_invoice','advance_receipt'].includes(doc.doc_type) ? 'invoice' : doc.doc_type;
    // audit_ref is VARCHAR(120); keep the full reason in cancellation_reason,
    // ledger metadata and the immutable audit event.
    const ledgerAuditRef = Array.from(cleanReason).slice(0,120).join('');
    const totalAmt = Number(doc.total_amount);
    const updRes = await client.query(
      `UPDATE public.billing_documents
       SET document_status = 'cancelled',
           settlement_status = 'not_applicable',
           cancelled_amount = $2,
           outstanding_balance = 0,
           cancelled_by = $3,
           cancelled_at = CURRENT_TIMESTAMP,
           cancellation_reason = $4
       WHERE id = $1
       RETURNING *`,
      [documentId, totalAmt, actor, cleanReason]
    );
    const cancelled = updRes.rows[0];

    const today = operationalCalendarService.formatIstDate();
    if (totalAmt > 0) {
      await client.query(
        `INSERT INTO public.financial_ledger_entries (
           transaction_ref, business_unit_id, city_id, customer_id,
           source_document_type, source_document_id, entry_type, direction,
           amount, effective_date, actor, audit_ref, idempotency_key, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, 'document_cancellation', 'credit', $7, $8::date, $9, $10, $11, $12::jsonb)`,
        [
          `CANC-${documentId.slice(0, 8)}-${Date.now()}`,
          doc.business_unit_id,
          doc.city_id,
          doc.customer_id,
          ledgerSourceType,
          documentId,
          totalAmt,
          today,
          actor,
          ledgerAuditRef,
          `doc-cancel-ledger:${documentId}`,
          JSON.stringify({ documentNumber: doc.document_number, reason: cleanReason }),
        ]
      );
    }

    const taxTotal = round2(Number(doc.cgst_amount || 0) + Number(doc.sgst_amount || 0) + Number(doc.igst_amount || 0));
    if (taxTotal > 0) {
      await client.query(
        `INSERT INTO public.financial_ledger_entries (
           transaction_ref, business_unit_id, city_id, customer_id,
           source_document_type, source_document_id, entry_type, direction,
           amount, effective_date, actor, audit_ref, idempotency_key, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, 'tax_reversal', 'credit', $7, $8::date, $9, $10, $11, $12::jsonb)`,
        [
          `TREV-${documentId.slice(0, 8)}-${Date.now()}`,
          doc.business_unit_id,
          doc.city_id,
          doc.customer_id,
          ledgerSourceType,
          documentId,
          taxTotal,
          today,
          actor,
          ledgerAuditRef,
          `doc-cancel-tax-ledger:${documentId}`,
          JSON.stringify({ cgst: doc.cgst_amount, sgst: doc.sgst_amount, igst: doc.igst_amount }),
        ]
      );
    }

    let auditEventId = null;
    if (repos?.auditLogs?.logChange) {
      const aRow = await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: documentId,
        action: 'BILLING_DOCUMENT_CANCELLED',
        changedBy: actor,
        beforeState: { documentStatus: 'issued', outstandingBalance: doc.outstanding_balance },
        afterState: { documentStatus: 'cancelled', cancelledAmount: totalAmt, reason: cleanReason },
      }, client);
      auditEventId = aRow?.id || null;
    }

    return { document: cancelled, auditEventId };
  }

  /**
   * Issues linked Credit Note / Debit Note / Commercial Adjustment Note against an issued parent document.
   * Implements v2.3 zero-excess vs excess-generating Credit Pool & Two-Class Credit Event model.
   */
  async function issueLinkedAdjustment(client, {
    parentDocumentId,
    docType, // 'credit_note' | 'debit_note' | 'commercial_adjustment_note'
    direction = null, // required for commercial_adjustment_note ('credit' | 'debit')
    reason,
    lines = [],
    issueDate = null,
    idempotencyKey,
    actor = 'admin',
  }) {
    if (!parentDocumentId) {
      throw makeBillingError('parentDocumentId is required', 409, 'PARENT_DOCUMENT_REQUIRED');
    }
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw makeBillingError('Adjustment reason is required', 400, 'REASON_REQUIRED');
    }

    const effectiveDirection = docType === 'credit_note'
      ? 'credit'
      : (docType === 'debit_note' ? 'debit' : String(direction || '').toLowerCase().trim());

    if (!['credit', 'debit'].includes(effectiveDirection)) {
      throw makeBillingError("direction must be 'credit' or 'debit'", 400, 'VALIDATION_ERROR');
    }

    // Lock parent document FIRST
    const parentRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`,
      [parentDocumentId]
    );
    const parent = parentRes.rows[0];
    if (!parent) throw makeBillingError('Parent document not found', 404, 'DOCUMENT_NOT_FOUND');
    if (parent.document_status !== 'issued') {
      throw makeBillingError(
        `Adjustments can only be issued against issued documents (parent status: '${parent.document_status}')`,
        409,
        'INVALID_DOCUMENT_STATE'
      );
    }

    if (docType === 'commercial_adjustment_note') {
      if (parent.doc_type !== 'standard_service_bill') {
        throw makeBillingError(
          `Commercial Adjustment Notes apply only to Standard Service Bills (parent is '${parent.doc_type}')`,
          409,
          'INVALID_PARENT_DOCUMENT_TYPE'
        );
      }
    } else {
      if (!['tax_invoice', 'bill_of_supply'].includes(parent.doc_type)) {
        throw makeBillingError(
          `Statutory ${docType} applies only to issued Tax Invoice or Bill of Supply (parent is '${parent.doc_type}')`,
          409,
          'INVALID_PARENT_DOCUMENT_TYPE'
        );
      }
      if (!parent.supplier_gst_registration_id) {
        throw makeBillingError('Parent statutory document lacks supplier GST registration', 409, 'TAX_POLICY_INCOMPLETE');
      }
    }

    const parentTaxSnap = parent.tax_policy_snapshot && typeof parent.tax_policy_snapshot === 'object'
      ? parent.tax_policy_snapshot
      : {};
    const inheritedPolicy = docType === 'commercial_adjustment_note'
      ? { taxEnabled: false, ratePct: 0, taxMode: 'exclusive', roundingMode: 'paise', taxTreatment: 'not_applicable' }
      : {
          taxEnabled: Boolean(parentTaxSnap.taxEnabled || (parent.doc_type === 'tax_invoice' && (Number(parent.cgst_amount) + Number(parent.sgst_amount) + Number(parent.igst_amount)) > 0)),
          ratePct: Number(parentTaxSnap.ratePct || 0),
          sacCode: parentTaxSnap.sacCode || null,
          hsnCode: parentTaxSnap.hsnCode || null,
          taxMode: parentTaxSnap.taxMode || 'exclusive',
          roundingMode: parentTaxSnap.roundingMode || 'paise',
          taxTreatment: parent.tax_treatment || parentTaxSnap.taxTreatment || 'taxable',
        };

    const totals = computeDocumentTotals({
      docType,
      lines,
      taxPolicy: inheritedPolicy,
      sellerStateCode: parent.seller_state_code,
      placeOfSupplyStateCode: parent.place_of_supply_state_code,
    });

    if (totals.totalAmount <= 0) {
      throw makeBillingError('Adjustment amount must be greater than zero', 400, 'VALIDATION_ERROR');
    }

    if (effectiveDirection === 'credit') {
      const maxCreditable = round2(Number(parent.total_amount) - Number(parent.written_off_amount));
      if (round2(Number(parent.total_credited_issued) + totals.totalAmount) > maxCreditable + 0.001) {
        throw makeBillingError(
          `Cumulative credit adjustments (${round2(Number(parent.total_credited_issued) + totals.totalAmount)}) exceed parent billable value (${maxCreditable}).`,
          409,
          'CREDIT_EXCEEDS_PARENT_VALUE'
        );
      }
    }

    const effIssueDate = issueDate || operationalCalendarService.formatIstDate();
    const scopeType = getScopeTypeForDocType(docType);
    const scopeId = scopeType === 'supplier_gst_registration' ? parent.supplier_gst_registration_id : parent.business_unit_id;

    const seqAlloc = await seriesSvc.allocateNextSeriesNumber(client, {
      docType,
      scopeType,
      scopeId,
      issueDate: effIssueDate,
    });

    const { settings: branding } = await resolveBrandingSettings(client, {
      supplierGstRegistrationId: parent.supplier_gst_registration_id,
      businessUnitId: parent.business_unit_id,
    });

    const isCredit = effectiveDirection === 'credit';
    const adjSettlement = isCredit ? 'not_applicable' : 'unpaid';
    const adjOutstanding = isCredit ? 0 : totals.totalAmount;

    const adjSnapshot = {
      documentNumber: seqAlloc.documentNumber,
      financialYear: seqAlloc.financialYear,
      docType,
      direction: effectiveDirection,
      parentDocumentId: parent.id,
      parentDocumentNumber: parent.document_number,
      parentIssueDate: parent.issue_date,
      parentTotalAmount: Number(parent.total_amount),
      reason: cleanReason,
      issueDate: effIssueDate,
      sellerSnapshot: parent.seller_snapshot,
      brandingSnapshot: branding,
      buyerSnapshot: (parent.immutable_snapshot && parent.immutable_snapshot.buyerSnapshot) || {
        customerId: parent.customer_id,
        buyerGstin: parent.buyer_gstin,
        buyerLegalName: parent.buyer_legal_name,
        placeOfSupplyStateCode: parent.place_of_supply_state_code,
      },
      lines: totals.computedLines,
      totals,
    };

    const adjRes = await client.query(
      `INSERT INTO public.billing_documents (
         document_number, financial_year, doc_type, billing_trigger, document_status, settlement_status,
         numbering_scope_id, series_id, business_unit_id, city_id, supplier_gst_registration_id,
         customer_id, customer_gst_registration_id, buyer_gstin, buyer_legal_name,
         seller_gstin, seller_state_code, place_of_supply_state_code,
         parent_document_id, adjustment_direction,
         subtotal, item_discount_total, overall_discount_type, overall_discount_value, overall_discount_amount,
         discount_amount, taxable_value, cgst_amount, sgst_amount, igst_amount, round_off_amount, total_amount,
         outstanding_balance, issue_date, due_date,
         customer_notes, seller_snapshot, tax_treatment, tax_policy_snapshot,
         template_key, paper_size_default, immutable_snapshot, version, created_by, issued_by, issued_at
       ) VALUES (
         $1, $2, $3, 'adjustment', 'issued', $4,
         $5, $6, $7, $8, $9,
         $10, $11, $12, $13,
         $14, $15, $16,
         $17, $18,
         $19, $20, $21, $22, $23,
         $24, $25, $26, $27, $28, $29, $30,
         $31, $32::date, $32::date,
         $33, $34::jsonb, $35, $36::jsonb,
         $37, $38, $39::jsonb, 1, $40, $40, CURRENT_TIMESTAMP
       ) RETURNING *`,
      [
        seqAlloc.documentNumber,
        seqAlloc.financialYear,
        docType,
        adjSettlement,
        scopeId,
        seqAlloc.seriesId,
        parent.business_unit_id,
        parent.city_id,
        parent.supplier_gst_registration_id,
        parent.customer_id,
        parent.customer_gst_registration_id,
        parent.buyer_gstin,
        parent.buyer_legal_name,
        parent.seller_gstin,
        parent.seller_state_code,
        parent.place_of_supply_state_code,
        parent.id,
        effectiveDirection,
        totals.subtotal,
        totals.itemDiscountTotal,
        totals.overallDiscountType,
        totals.overallDiscountValue,
        totals.overallDiscountAmount,
        totals.discountAmount,
        totals.taxableValue,
        totals.cgstAmount,
        totals.sgstAmount,
        totals.igstAmount,
        totals.roundOffAmount,
        totals.totalAmount,
        adjOutstanding,
        effIssueDate,
        cleanReason,
        JSON.stringify(parent.seller_snapshot || {}),
        docType === 'commercial_adjustment_note' ? 'not_applicable' : (parent.tax_treatment || 'taxable'),
        JSON.stringify(inheritedPolicy),
        docType,
        parent.paper_size_default || 'A4',
        JSON.stringify(adjSnapshot),
        actor,
      ]
    );
    const adjDoc = adjRes.rows[0];
    await insertLines(client, adjDoc.id, totals.computedLines);

    let creditPool = null;
    let creditAppliedToReceivable = 0;
    let excessCreditGenerated = 0;
    const creditEvents = [];

    if (isCredit) {
      const parentOut = Number(parent.outstanding_balance);
      creditAppliedToReceivable = round2(Math.min(totals.totalAmount, parentOut));
      excessCreditGenerated = round2(totals.totalAmount - creditAppliedToReceivable);

      const newParentOutstanding = round2(parentOut - creditAppliedToReceivable);
      const newParentCredited = round2(Number(parent.credited_amount) + creditAppliedToReceivable);
      const newParentSettlement = newParentOutstanding === 0
        ? (Number(parent.written_off_amount) > 0 && Number(parent.allocated_amount) === 0 && newParentCredited === 0 ? 'written_off' : 'paid')
        : (Number(parent.allocated_amount) > 0 || newParentCredited > 0 || Number(parent.external_credit_applied_amount) > 0 ? 'partially_paid' : 'unpaid');

      const updParentRes = await client.query(
        `UPDATE public.billing_documents
         SET total_credited_issued = total_credited_issued + $2,
             credit_applied_at_issuance = credit_applied_at_issuance + $3,
             credited_amount = credited_amount + $3,
             excess_credit_generated = excess_credit_generated + $4,
             outstanding_balance = $5,
             settlement_status = $6
         WHERE id = $1
         RETURNING *`,
        [
          parent.id,
          totals.totalAmount,
          creditAppliedToReceivable,
          excessCreditGenerated,
          newParentOutstanding,
          newParentSettlement,
        ]
      );

      // Class 1 Event 1: credit_issued (credit_balance_id IS NULL)
      const evIssued = await client.query(
        `INSERT INTO public.customer_credit_events (
           business_unit_id, customer_id, credit_document_id, parent_document_id,
           credit_balance_id, event_type, amount, actor, reason, idempotency_key
         ) VALUES ($1, $2, $3, $4, NULL, 'credit_issued', $5, $6, $7, $8)
         RETURNING *`,
        [
          parent.business_unit_id,
          parent.customer_id,
          adjDoc.id,
          parent.id,
          totals.totalAmount,
          actor,
          cleanReason,
          `${idempotencyKey || adjDoc.id}:issued`,
        ]
      );
      creditEvents.push(evIssued.rows[0]);

      // Class 1 Event 2: credit_applied_to_parent (ONLY if > 0; credit_balance_id IS NULL)
      if (creditAppliedToReceivable > 0) {
        const evApplied = await client.query(
          `INSERT INTO public.customer_credit_events (
             business_unit_id, customer_id, credit_document_id, parent_document_id,
             credit_balance_id, event_type, amount, actor, reason, idempotency_key
           ) VALUES ($1, $2, $3, $4, NULL, 'credit_applied_to_parent', $5, $6, $7, $8)
           RETURNING *`,
          [
            parent.business_unit_id,
            parent.customer_id,
            adjDoc.id,
            parent.id,
            creditAppliedToReceivable,
            actor,
            cleanReason,
            `${idempotencyKey || adjDoc.id}:applied_parent`,
          ]
        );
        creditEvents.push(evApplied.rows[0]);
      }

      // 1:1 Pool ONLY created when excessCreditGenerated > 0 (zero synthetic ₹0 pools!)
      if (excessCreditGenerated > 0) {
        const poolRes = await client.query(
          `INSERT INTO public.customer_credit_balances (
             business_unit_id, customer_id, source_credit_document_id, parent_document_id,
             excess_credit_generated, remaining_unapplied_credit, created_by
           ) VALUES ($1, $2, $3, $4, $5, $5, $6)
           RETURNING *`,
          [parent.business_unit_id, parent.customer_id, adjDoc.id, parent.id, excessCreditGenerated, actor]
        );
        creditPool = poolRes.rows[0];

        const evExcess = await client.query(
          `INSERT INTO public.customer_credit_events (
             business_unit_id, customer_id, credit_document_id, parent_document_id,
             credit_balance_id, event_type, amount, actor, reason, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, 'excess_credit_generated', $6, $7, $8, $9)
           RETURNING *`,
          [
            parent.business_unit_id,
            parent.customer_id,
            adjDoc.id,
            parent.id,
            creditPool.id,
            excessCreditGenerated,
            actor,
            cleanReason,
            `${idempotencyKey || adjDoc.id}:excess`,
          ]
        );
        creditEvents.push(evExcess.rows[0]);
      }

      await client.query(
        `INSERT INTO public.financial_ledger_entries (
           transaction_ref, business_unit_id, city_id, customer_id,
           source_document_type, source_document_id, entry_type, direction,
           amount, effective_date, actor, audit_ref, idempotency_key, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'credit', $8, $9::date, $10, $11, $12, $13::jsonb)`,
        [
          `CR-${adjDoc.id.slice(0, 8)}-${Date.now()}`,
          parent.business_unit_id,
          parent.city_id,
          parent.customer_id,
          docType === 'credit_note' ? 'credit_note' : 'commercial_adjustment_note',
          adjDoc.id,
          docType === 'credit_note' ? 'credit_note' : 'adjustment',
          totals.totalAmount,
          effIssueDate,
          actor,
          adjDoc.document_number,
          `adj-ledger:${adjDoc.id}`,
          JSON.stringify({
            parentDocumentId: parent.id,
            creditAppliedToReceivable,
            excessCreditGenerated,
            creditPoolId: creditPool ? creditPool.id : null,
          }),
        ]
      );

      if (repos?.auditLogs?.logChange) {
        await repos.auditLogs.logChange({
          entityType: 'billing_document',
          entityId: adjDoc.id,
          action: docType === 'credit_note' ? 'CREDIT_NOTE_ISSUED' : 'COMMERCIAL_CREDIT_ISSUED',
          changedBy: actor,
          afterState: {
            parentDocumentId: parent.id,
            documentNumber: adjDoc.document_number,
            totalAmount: totals.totalAmount,
            creditAppliedToReceivable,
            excessCreditGenerated,
            creditPoolId: creditPool ? creditPool.id : null,
          },
        }, client);
      }

      return {
        document: adjDoc,
        parentDocument: updParentRes.rows[0],
        creditPool,
        creditAppliedToReceivable,
        excessCreditGenerated,
        creditEvents,
      };
    }

    // Debit adjustment (debit_note or debit commercial_adjustment_note)
    await client.query(
      `INSERT INTO public.financial_ledger_entries (
         transaction_ref, business_unit_id, city_id, customer_id,
         source_document_type, source_document_id, entry_type, direction,
         amount, effective_date, actor, audit_ref, idempotency_key, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'debit', $8, $9::date, $10, $11, $12, $13::jsonb)`,
      [
        `DR-${adjDoc.id.slice(0, 8)}-${Date.now()}`,
        parent.business_unit_id,
        parent.city_id,
        parent.customer_id,
        docType === 'debit_note' ? 'debit_note' : 'commercial_adjustment_note',
        adjDoc.id,
        docType === 'debit_note' ? 'debit_note' : 'adjustment',
        totals.totalAmount,
        effIssueDate,
        actor,
        adjDoc.document_number,
        `adj-ledger:${adjDoc.id}`,
        JSON.stringify({ parentDocumentId: parent.id, direction: 'debit' }),
      ]
    );

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: adjDoc.id,
        action: docType === 'debit_note' ? 'DEBIT_NOTE_ISSUED' : 'COMMERCIAL_DEBIT_ISSUED',
        changedBy: actor,
        afterState: { parentDocumentId: parent.id, documentNumber: adjDoc.document_number, totalAmount: totals.totalAmount },
      }, client);
    }

    return {
      document: adjDoc,
      parentDocument: parent,
    };
  }

  return {
    computeDocumentTotals,
    getPolicyConfig,
    resolveBrandingSettings,
    resolveComplianceContext,
    previewDocument,
    createDocument,
    updateDraftDocument,
    voidDraftDocument,
    handleDiscountApproval,
    issueDraftDocument,
    cancelDocument,
    issueLinkedAdjustment,
  };
}

module.exports = {
  PRIMARY_REVENUE_TYPES,
  CREATABLE_DOC_TYPES,
  ADJUSTMENT_DOC_TYPES,
  computeDocumentTotals,
  createBillingEngineService,
};
