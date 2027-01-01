/**
 * CWP Canonical DCC Cancellation Billing Settlement Service
 *
 * Single authoritative settlement & preview engine shared by:
 *   - Contracts & Entitlements DCC Lifecycle (/api/v1/contracts/:id/cancel-preview & /cancel & /settle-billing)
 *   - Standalone legacy DCC Bookings (/api/v1/bookings/:id/cancellation-preview & /cancel-and-settle)
 *
 * STRICTLY reuses:
 *   - services/billingEngineService.js (cancelDocument, createDocument, issueLinkedAdjustment)
 *   - services/billingSeriesService.js (FY & active series prerequisite checks)
 *   - services/orgScopeService.js (D-17 Finance RBAC enforcement)
 *
 * Never creates a parallel Finance engine, never mutates issued document amounts directly,
 * never reverses/refunds actual payments automatically, and never invents proration for bundled/taxed plans.
 */
'use strict';

const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const { round2 } = require('./financialLedgerService');
const { createBillingEngineService } = require('./billingEngineService');
const { getIndianFinancialYear, getScopeTypeForDocType } = require('./billingSeriesService');
const operationalCalendarService = require('./operationalCalendarService');

const SETTLEMENT_DECISIONS = Object.freeze([
  'cancel_full',
  'charge_used',
  'custom_amount',
  'keep_bill',
  'defer_review',
]);

const PRIMARY_REVENUE_TYPES = Object.freeze(['standard_service_bill', 'tax_invoice', 'bill_of_supply']);
const STATUTORY_TYPES = Object.freeze(['tax_invoice', 'bill_of_supply']);

function makeSettlementError(message, statusCode = 409, code = 'SETTLEMENT_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function toYmd(val) {
  if (!val) return null;
  if (val instanceof Date) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(val);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function isValidMoney(val) {
  if (val === null || val === undefined || val === '') return false;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return false;
  // Reject values with more than 2 decimal places
  return Math.abs(num * 100 - Math.round(num * 100)) < 1e-6;
}

function computeDocFinancialPosition(doc, { linkedBookingPaid = 0 } = {}) {
  const originalAmount = round2(Math.max(0, Number(doc.total_amount || 0)));
  const allocatedOnDoc = round2(Math.max(0, Number(doc.allocated_amount || 0)));
  const alreadyPaid = round2(Math.max(allocatedOnDoc, Number(linkedBookingPaid || 0)));
  const totalCreditedIssued = round2(Math.max(0, Number(doc.total_credited_issued || doc.credited_amount || 0)));
  const creditedAmount = round2(Math.max(0, Number(doc.credited_amount || 0)));
  const externalCreditApplied = round2(Math.max(0, Number(doc.external_credit_applied_amount || 0)));
  const writtenOff = round2(Math.max(0, Number(doc.written_off_amount || 0)));
  const taxAmount = round2(
    Math.max(0, Number(doc.cgst_amount || 0)) +
    Math.max(0, Number(doc.sgst_amount || 0)) +
    Math.max(0, Number(doc.igst_amount || 0))
  );
  // Maximum billable remaining after prior issued credits and write-offs (does not subtract payments).
  const netBillable = round2(Math.max(0, originalAmount - totalCreditedIssued - writtenOff));
  const currentOutstanding = round2(
    doc.outstanding_balance !== undefined && doc.outstanding_balance !== null
      ? Math.max(0, Number(doc.outstanding_balance))
      : Math.max(0, originalAmount - allocatedOnDoc - creditedAmount - externalCreditApplied - writtenOff)
  );
  return {
    originalAmount,
    allocatedOnDoc,
    alreadyPaid,
    totalCreditedIssued,
    creditedAmount,
    externalCreditApplied,
    writtenOff,
    taxAmount,
    netBillable,
    currentOutstanding,
    hasAllocatedPayment: allocatedOnDoc > 0 || Number(linkedBookingPaid || 0) > 0,
    hasPriorCredits: totalCreditedIssued > 0 || creditedAmount > 0 || externalCreditApplied > 0,
    hasWriteOff: writtenOff > 0,
    hasIssuedAdjustment: Boolean(doc.has_issued_adjustment),
    hasReplacementBill: Boolean(doc.has_replacement_bill),
  };
}

function calculateSettlementBreakdown({
  originalAmount,
  netBillable,
  alreadyPaid,
  alreadyCredited = 0,
  externalCreditApplied = 0,
  writtenOff = 0,
  finalCharge,
}) {
  const orig = round2(Math.max(0, Number(originalAmount || 0)));
  const net = round2(Math.max(0, Number(netBillable ?? orig)));
  const paid = round2(Math.max(0, Number(alreadyPaid || 0)));
  const priorCredits = round2(Math.max(0, Number(alreadyCredited || 0)) + Math.max(0, Number(externalCreditApplied || 0)));
  const wo = round2(Math.max(0, Number(writtenOff || 0)));
  const target = round2(Math.max(0, Number(finalCharge || 0)));

  const adjustmentAmount = round2(Math.max(0, net - target));
  const settledValue = round2(paid + Math.max(0, Number(externalCreditApplied || 0)));
  const remainingDue = round2(Math.max(0, target - settledValue));
  const excessPayment = round2(Math.max(0, paid - target));

  return {
    originalBill: orig,
    netBillableBeforeChange: net,
    finalCharge: target,
    alreadyPaid: paid,
    priorCredits,
    writtenOff: wo,
    adjustmentAmount,
    remainingDue,
    excessPayment,
  };
}

/**
 * Pure bundled-package check + accurate per-cleaning suggested amount.
 * Never blindly divides bundled packages containing washes, add-ons, or taxes.
 */
function computeSuggestedCharge({
  originalAmount,
  purchasedQty,
  usedQty,
  hasTax = false,
  isBundled = false,
  hasAddons = false,
  hasPriorCredits = false,
  hasWriteOff = false,
}) {
  const orig = round2(Math.max(0, Number(originalAmount || 0)));
  const totalUnits = Number(purchasedQty || 0);
  const used = Number(usedQty || 0);

  if (hasPriorCredits || hasWriteOff) {
    return {
      suggestedCharge: null,
      unitRate: null,
      suggestedChargeUnavailableReason: 'This bill already has credits or write-offs. Enter the final total charge manually or keep for Finance review.',
    };
  }
  if (isBundled || hasAddons) {
    return {
      suggestedCharge: null,
      unitRate: null,
      suggestedChargeUnavailableReason: 'This package includes car washes or add-ons alongside daily cleaning. Automatic per-day splitting is disabled — enter the final total charge manually.',
    };
  }
  if (hasTax) {
    return {
      suggestedCharge: null,
      unitRate: null,
      suggestedChargeUnavailableReason: 'This bill includes GST/taxes. Enter the final total charge manually or review with Finance.',
    };
  }
  if (!Number.isFinite(totalUnits) || totalUnits <= 0 || orig <= 0) {
    return {
      suggestedCharge: null,
      unitRate: null,
      suggestedChargeUnavailableReason: 'Package cleaning count is unavailable from the purchase snapshot. Enter the final total charge manually.',
    };
  }
  if (!Number.isFinite(used) || used < 0 || used > totalUnits) {
    return {
      suggestedCharge: null,
      unitRate: null,
      suggestedChargeUnavailableReason: 'Completed cleaning count exceeds package quota. Review with Finance before charging.',
    };
  }

  const unitRate = round2(orig / totalUnits);
  const suggestedCharge = round2((orig * used) / totalUnits);
  return {
    suggestedCharge,
    unitRate,
    suggestedChargeUnavailableReason: null,
  };
}

function detectBundledComponents(impact) {
  const nonDccAccounts = Array.isArray(impact.nonDccAccounts) ? impact.nonDccAccounts : [];
  const pkgItems = Array.isArray(impact.packageItems) ? impact.packageItems : [];
  const nonDccPkgItems = pkgItems.filter((it) => it.category && String(it.category).toLowerCase() !== 'dcc');
  const linkedAddons = Array.isArray(impact.linkedAddons) ? impact.linkedAddons : [];
  const isBundled = nonDccAccounts.length > 0 || nonDccPkgItems.length > 0 || linkedAddons.length > 0;
  const hasAddons = linkedAddons.length > 0 || nonDccAccounts.some((a) => Boolean(a.addon_id));

  const includedComponents = [];
  if (impact.dccPurchasedQty > 0 || impact.dccConsumedQty > 0) {
    includedComponents.push({
      kind: 'dcc_daily',
      label: 'Daily Car Cleaning',
      purchasedQty: Number(impact.dccPurchasedQty || 0),
      consumedQty: Number(impact.dccConsumedQty || 0),
      remainingQty: Number(impact.dccRemainingQty || 0),
    });
  }
  for (const acc of nonDccAccounts) {
    includedComponents.push({
      kind: acc.entitlement_kind || 'included_service',
      label: acc.service_name || (acc.entitlement_kind === 'wash_credit' ? 'Included Car Wash' : String(acc.entitlement_kind || 'Included Service').replace(/_/g, ' ')),
      purchasedQty: Number(acc.purchased_qty || 0),
      consumedQty: Number(acc.consumed_qty || 0),
      remainingQty: Number(acc.remaining_qty || 0),
    });
  }
  if (nonDccAccounts.length === 0 && nonDccPkgItems.length > 0) {
    for (const it of nonDccPkgItems) {
      includedComponents.push({
        kind: it.category || 'included_service',
        label: it.name || 'Included Service',
        purchasedQty: null,
        consumedQty: Number(impact.completedServices || 0),
        remainingQty: null,
      });
    }
  }
  if (linkedAddons.length > 0) {
    for (const ad of linkedAddons) {
      includedComponents.push({
        kind: 'addon',
        label: ad.addon_name || 'Add-on',
        purchasedQty: Number(ad.quantity || 1),
        consumedQty: null,
        remainingQty: null,
      });
    }
  }

  return { isBundled, hasAddons, includedComponents };
}

/**
 * Deterministic concurrency token from the locked contract + usage + billing snapshot.
 * If consumption, payment allocation, credits, or document status change after preview,
 * the hash changes and confirmation returns 409 CANCELLATION_PREVIEW_STALE.
 */
function computePreviewVersion(contract, impact) {
  const payload = {
    contractId: String(contract.id),
    status: String(contract.status),
    autoRenew: Boolean(contract.auto_renew !== false),
    usedQty: Number(impact.usedQty || 0),
    dccConsumedQty: Number(impact.dccConsumedQty || 0),
    nonDccConsumedQty: Number(impact.nonDccConsumedQty || 0),
    remainingCredits: Number(impact.remainingCredits || 0),
    reservedCredits: Number(impact.reservedCredits || 0),
    pendingChildIds: [...(impact.pendingChildIds || [])].map(String).sort(),
    linkedBookingPaid: round2(Number(impact.totalLinkedBookingPaid || 0)),
    documents: [...(impact.documents || [])]
      .map((d) => ({
        id: String(d.id),
        status: String(d.document_status),
        total: round2(Number(d.total_amount || 0)),
        allocated: round2(Number(d.allocated_amount || 0)),
        credited: round2(Number(d.credited_amount || 0)),
        totalCreditedIssued: round2(Number(d.total_credited_issued || 0)),
        extCredit: round2(Number(d.external_credit_applied_amount || 0)),
        writtenOff: round2(Number(d.written_off_amount || 0)),
        outstanding: round2(Number(d.outstanding_balance || 0)),
        hasAdj: Boolean(d.has_issued_adjustment),
        hasRep: Boolean(d.has_replacement_bill),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 24);
}

function checkPermissionBool(scope, permission, context = {}) {
  if (!scope) return false;
  try {
    return orgScopeService.evaluatePermission(scope, permission, context).allowed;
  } catch (_) {
    return false;
  }
}

async function hasActiveSeriesForDocType(client, { docType, businessUnitId, supplierGstRegistrationId, issueDate }) {
  try {
    const scopeType = getScopeTypeForDocType(docType);
    const scopeId = scopeType === 'supplier_gst_registration' ? supplierGstRegistrationId : businessUnitId;
    if (!scopeId) return false;
    const fy = getIndianFinancialYear(issueDate || operationalCalendarService.formatIstDate());
    const r = await client.query(
      `SELECT id FROM public.billing_number_series
       WHERE doc_type = $1 AND scope_type = $2 AND scope_id = $3 AND financial_year = $4 AND status = 'active'
       LIMIT 1`,
      [docType, scopeType, scopeId, fy]
    );
    return Boolean(r.rows[0]);
  } catch (_) {
    return false;
  }
}

function evaluateDocumentPermissionsAndActions(doc, pos, actorScope, seriesReady) {
  const ctx = { businessUnitId: doc.business_unit_id || null, cityId: doc.city_id || null };
  const canCancelDoc = checkPermissionBool(actorScope, 'finance.invoice.cancel', ctx);
  const canIssueStandard = checkPermissionBool(actorScope, 'finance.bill.standard.issue', ctx);
  const canIssueStatutory = checkPermissionBool(actorScope, 'finance.invoice.statutory.issue', ctx);
  const canReverseAlloc = checkPermissionBool(actorScope, 'finance.allocation.reverse', ctx);
  const canApproveRefund = checkPermissionBool(actorScope, 'finance.refund.approve', ctx);

  const isCleanUnpaid = !pos.hasAllocatedPayment && !pos.hasPriorCredits && !pos.hasWriteOff && !pos.hasIssuedAdjustment;
  const isAdvance = doc.doc_type === 'advance_receipt';
  const isStandard = doc.doc_type === 'standard_service_bill';
  const isStatutory = STATUTORY_TYPES.includes(doc.doc_type);

  const allowed = [];
  const restricted = [];

  const allow = (id) => { if (!allowed.includes(id)) allowed.push(id); };
  const restrict = (id, reason, code = 'RESTRICTED') => {
    if (!allowed.includes(id)) restricted.push({ decision: id, reason, code });
  };

  // Option A: Cancel full bill (charge ₹0)
  if (isAdvance) {
    if (!isCleanUnpaid) {
      restrict(
        'cancel_full',
        pos.hasAllocatedPayment
          ? 'Payment is already allocated to this advance receipt. Send to Finance for allocation reversal / refund review — payments are never automatically reversed.'
          : 'This advance receipt already has adjustments or write-offs. Send to Finance for review.',
        'ALLOCATION_RESOLUTION_REQUIRED'
      );
    } else if (!canCancelDoc) {
      restrict('cancel_full', 'Finance permission (invoice cancellation) is required to waive this bill.', 'FINANCE_PERMISSION_DENIED');
    } else {
      allow('cancel_full');
    }
  } else if (isStandard) {
    if (isCleanUnpaid && canCancelDoc) {
      allow('cancel_full');
    } else if (pos.netBillable <= 0) {
      restrict('cancel_full', 'This bill has already been fully credited or written off.', 'ALREADY_SETTLED');
    } else if (!canIssueStandard && !canCancelDoc) {
      restrict('cancel_full', 'Finance permission is required to cancel or credit this bill.', 'FINANCE_PERMISSION_DENIED');
    } else if (!seriesReady.commercial_adjustment_note) {
      restrict('cancel_full', 'An active Commercial Adjustment Note numbering series is required in Billing Settings before crediting this bill.', 'BILLING_SERIES_NOT_CONFIGURED');
    } else if (!canIssueStandard) {
      restrict('cancel_full', 'Finance permission (standard billing) is required to issue a credit adjustment.', 'FINANCE_PERMISSION_DENIED');
    } else {
      allow('cancel_full');
    }
  } else if (isStatutory) {
    if (isCleanUnpaid && canCancelDoc) {
      allow('cancel_full');
    } else if (pos.netBillable <= 0) {
      restrict('cancel_full', 'This invoice has already been fully credited or written off.', 'ALREADY_SETTLED');
    } else if (!canIssueStatutory && !canCancelDoc) {
      restrict('cancel_full', 'Finance permission (statutory invoicing) is required to cancel or credit this invoice.', 'FINANCE_PERMISSION_DENIED');
    } else if (!seriesReady.credit_note) {
      restrict('cancel_full', 'An active Credit Note numbering series is required in Billing Settings before crediting this invoice.', 'BILLING_SERIES_NOT_CONFIGURED');
    } else if (!canIssueStatutory) {
      restrict('cancel_full', 'Finance permission (statutory invoicing) is required to issue a Credit Note.', 'FINANCE_PERMISSION_DENIED');
    } else {
      allow('cancel_full');
    }
  } else {
    restrict('cancel_full', `Document type '${doc.doc_type}' requires direct Finance review.`, 'FINANCE_REVIEW_REQUIRED');
  }

  // Options B & C: Partial / custom final charge
  const checkPartial = (decisionId) => {
    if (pos.netBillable <= 0) {
      restrict(decisionId, 'This bill has no remaining billable balance to adjust.', 'ALREADY_SETTLED');
      return;
    }
    if (isAdvance) {
      if (!isCleanUnpaid) {
        restrict(
          decisionId,
          'Payment or prior adjustment exists on this advance receipt. Send to Finance to reverse allocation or issue refund safely.',
          'ALLOCATION_RESOLUTION_REQUIRED'
        );
      } else if (!canCancelDoc || !canIssueStandard) {
        restrict(decisionId, 'Finance permission (cancel invoice & issue standard bill) is required to change this amount.', 'FINANCE_PERMISSION_DENIED');
      } else if (!seriesReady.standard_service_bill) {
        restrict(decisionId, 'An active Standard Service Bill numbering series is required in Billing Settings to issue the adjusted bill.', 'BILLING_SERIES_NOT_CONFIGURED');
      } else {
        allow(decisionId);
      }
    } else if (isStandard) {
      if (!canIssueStandard) {
        restrict(decisionId, 'Finance permission (standard billing) is required to adjust this bill.', 'FINANCE_PERMISSION_DENIED');
      } else if (!seriesReady.commercial_adjustment_note) {
        restrict(decisionId, 'An active Commercial Adjustment Note numbering series is required in Billing Settings.', 'BILLING_SERIES_NOT_CONFIGURED');
      } else {
        allow(decisionId);
      }
    } else if (isStatutory) {
      if (!canIssueStatutory) {
        restrict(decisionId, 'Finance permission (statutory invoicing) is required to issue a Credit Note.', 'FINANCE_PERMISSION_DENIED');
      } else if (!seriesReady.credit_note) {
        restrict(decisionId, 'An active Credit Note numbering series is required in Billing Settings.', 'BILLING_SERIES_NOT_CONFIGURED');
      } else {
        allow(decisionId);
      }
    } else {
      restrict(decisionId, `Document type '${doc.doc_type}' requires direct Finance review.`, 'FINANCE_REVIEW_REQUIRED');
    }
  };

  checkPartial('charge_used');
  checkPartial('custom_amount');

  // Options D & E: permitted only for operators with contract management OR Finance write authority.
  // Read-only Finance (finance.ar.view alone) never receives write/settlement authority.
  const canManageOps = checkPermissionBool(actorScope, 'ops.contracts.manage', ctx);
  const canWriteAny = canManageOps || canCancelDoc || canIssueStandard || canIssueStatutory || Boolean(actorScope?.isSuperadmin);
  if (canWriteAny) {
    allow('keep_bill');
    allow('defer_review');
  } else {
    restrict('keep_bill', 'Read-only access cannot submit settlement decisions.', 'FINANCE_WRITE_PERMISSION_DENIED');
    restrict('defer_review', 'Read-only access cannot submit settlement decisions.', 'FINANCE_WRITE_PERMISSION_DENIED');
  }

  return {
    allowedDecisions: allowed,
    restrictedDecisions: restricted,
    permissions: {
      canCancelDoc,
      canIssueStandard,
      canIssueStatutory,
      canReverseAlloc,
      canApproveRefund,
    },
  };
}

async function buildDocumentSettlementPreview(client, { doc, contract, impact, actorScope, todayIst }) {
  const isCurrentCycle = doc.cycleRole === 'current_cycle' || String(doc.contract_id) === String(contract.id);
  const linkedBookingPaid = isCurrentCycle ? Number(impact.totalLinkedBookingPaid || 0) : 0;
  const pos = computeDocFinancialPosition(doc, { linkedBookingPaid: doc.allocated_amount > 0 ? 0 : linkedBookingPaid });
  const { isBundled, hasAddons, includedComponents } = detectBundledComponents(impact);

  const issueDate = todayIst || operationalCalendarService.formatIstDate();
  const [stdSeries, canSeries, cnSeries] = await Promise.all([
    hasActiveSeriesForDocType(client, { docType: 'standard_service_bill', businessUnitId: doc.business_unit_id, issueDate }),
    hasActiveSeriesForDocType(client, { docType: 'commercial_adjustment_note', businessUnitId: doc.business_unit_id, issueDate }),
    doc.supplier_gst_registration_id
      ? hasActiveSeriesForDocType(client, { docType: 'credit_note', businessUnitId: doc.business_unit_id, supplierGstRegistrationId: doc.supplier_gst_registration_id, issueDate })
      : Promise.resolve(false),
  ]);
  const seriesReady = {
    standard_service_bill: stdSeries,
    commercial_adjustment_note: canSeries,
    credit_note: cnSeries,
  };

  const suggestion = isCurrentCycle
    ? computeSuggestedCharge({
        originalAmount: pos.originalAmount,
        purchasedQty: impact.dccPurchasedQty || 0,
        usedQty: impact.dccConsumedQty || 0,
        hasTax: pos.taxAmount > 0,
        isBundled,
        hasAddons,
        hasPriorCredits: pos.hasPriorCredits,
        hasWriteOff: pos.hasWriteOff,
      })
    : { suggestedCharge: 0, unitRate: null, suggestedChargeUnavailableReason: null };

  const perms = evaluateDocumentPermissionsAndActions(doc, pos, actorScope, seriesReady);
  // If charge_used is allowed structurally but suggestedCharge cannot be derived accurately, mark it unavailable
  if (isCurrentCycle && suggestion.suggestedCharge === null && perms.allowedDecisions.includes('charge_used')) {
    perms.allowedDecisions = perms.allowedDecisions.filter((d) => d !== 'charge_used');
    perms.restrictedDecisions.push({
      decision: 'charge_used',
      reason: suggestion.suggestedChargeUnavailableReason,
      code: 'SUGGESTION_UNAVAILABLE',
    });
  }

  return {
    id: doc.id,
    documentNumber: doc.document_number,
    docType: doc.doc_type,
    documentStatus: doc.document_status,
    settlementStatus: doc.settlement_status,
    cycleRole: isCurrentCycle ? 'current_cycle' : 'upcoming_renewal',
    cycleNumber: doc.cycle_number || (isCurrentCycle ? impact.cycleNumber : null),
    billingCycleStart: toYmd(doc.billing_cycle_start || (isCurrentCycle ? contract.start_date : null)),
    billingCycleEnd: toYmd(doc.billing_cycle_end || (isCurrentCycle ? contract.end_date : null)),
    billingTrigger: doc.billing_trigger || null,
    parentDocumentId: doc.parent_document_id || null,
    originalAmount: pos.originalAmount,
    netBillable: pos.netBillable,
    alreadyPaid: pos.alreadyPaid,
    allocatedOnDoc: pos.allocatedOnDoc,
    alreadyCredited: pos.totalCreditedIssued,
    externalCreditApplied: pos.externalCreditApplied,
    writtenOff: pos.writtenOff,
    outstandingBalance: pos.currentOutstanding,
    taxAmount: pos.taxAmount,
    hasAllocatedPayment: pos.hasAllocatedPayment,
    hasPriorCredits: pos.hasPriorCredits,
    hasWriteOff: pos.hasWriteOff,
    hasIssuedAdjustment: pos.hasIssuedAdjustment,
    hasReplacementBill: pos.hasReplacementBill,
    suggestedCharge: suggestion.suggestedCharge,
    unitRate: suggestion.unitRate,
    suggestedChargeUnavailableReason: suggestion.suggestedChargeUnavailableReason,
    includedComponents,
    isBundled,
    hasAddons,
    seriesReady,
    allowedDecisions: perms.allowedDecisions,
    restrictedDecisions: perms.restrictedDecisions,
    permissions: perms.permissions,
    disposition: doc.disposition,
  };
}

async function enrichCancellationPreview(client, { contract, impact, actorScope, todayIst }) {
  const { isBundled, hasAddons, includedComponents } = detectBundledComponents(impact);
  const previewVersion = computePreviewVersion(contract, impact);

  const enrichedDocs = [];
  for (const doc of impact.documents || []) {
    enrichedDocs.push(await buildDocumentSettlementPreview(client, { doc, contract, impact, actorScope, todayIst }));
  }

  const currentCycleDocuments = enrichedDocs.filter((d) => d.cycleRole === 'current_cycle');
  const upcomingRenewalDocuments = enrichedDocs.filter((d) => d.cycleRole === 'upcoming_renewal');

  const alreadyCancelled = contract.status === 'cancelled';
  const totals = currentCycleDocuments.reduce(
    (acc, d) => ({
      originalBill: round2(acc.originalBill + d.originalAmount),
      alreadyPaid: round2(acc.alreadyPaid + d.alreadyPaid),
      alreadyCredited: round2(acc.alreadyCredited + d.alreadyCredited + d.externalCreditApplied),
      writtenOff: round2(acc.writtenOff + d.writtenOff),
      currentOutstanding: round2(acc.currentOutstanding + d.outstandingBalance),
    }),
    { originalBill: 0, alreadyPaid: 0, alreadyCredited: 0, writtenOff: 0, currentOutstanding: 0 }
  );

  return {
    previewVersion,
    effectiveDate: todayIst || operationalCalendarService.formatIstDate(),
    alreadyCancelled,
    mode: alreadyCancelled ? 'settle_remaining_bill' : 'cancel_and_settle',
    contract: {
      id: contract.id,
      contractNumber: contract.contract_number,
      contractType: contract.contract_type,
      status: contract.status,
      autoRenew: contract.auto_renew !== false,
      cycleNumber: contract.cycle_number || impact.cycleNumber || 1,
      startDate: toYmd(contract.start_date),
      endDate: toYmd(contract.end_date),
      packageName: impact.packageName || null,
    },
    customer: {
      id: contract.customer_id,
      name: impact.customerName || null,
      phone: impact.customerPhone || null,
    },
    vehicle: {
      id: contract.asset_id,
      registrationNo: impact.vehicleRegistration || null,
    },
    usage: {
      usedQty: Number(impact.usedQty || 0),
      dccPurchasedQty: Number(impact.dccPurchasedQty || 0),
      dccConsumedQty: Number(impact.dccConsumedQty || 0),
      dccRemainingQty: Number(impact.dccRemainingQty || 0),
      nonDccConsumedQty: Number(impact.nonDccConsumedQty || 0),
      completedCleanings: Number(impact.completedCleanings || 0),
      completedServices: Number(impact.completedServices || 0),
      remainingCredits: Number(impact.remainingCredits || 0),
      reservedCredits: Number(impact.reservedCredits || 0),
      isBundled,
      hasAddons,
      includedComponents,
    },
    operations: {
      bookingCount: (impact.bookingIds || []).length,
      pendingJobsCount: (impact.pendingJobIds || []).length,
      pendingServiceJobsCount: (impact.pendingServiceJobIds || []).length,
      routeStopsCount: (impact.routeStops || []).length,
      independentCoverage: Boolean(impact.independentCoverage),
      upcomingRenewalsCount: (impact.pendingChildIds || []).length,
      upcomingRenewals: (impact.pendingChildren || []).map((c) => ({
        id: c.id,
        contractNumber: c.contract_number,
        cycleNumber: c.cycle_number,
        startDate: toYmd(c.start_date),
        endDate: toYmd(c.end_date),
      })),
    },
    financialSummary: totals,
    currentCycleDocuments,
    upcomingRenewalDocuments,
    documents: enrichedDocs,
  };
}

/**
 * Helper to build a single adjustment line matching the exact tax-inclusive delta requested.
 */
function buildCreditAdjustmentLines({ doc, delta, description }) {
  const taxAmt = round2(
    Number(doc.cgst_amount || 0) + Number(doc.sgst_amount || 0) + Number(doc.igst_amount || 0)
  );
  const taxSnap = doc.tax_policy_snapshot && typeof doc.tax_policy_snapshot === 'object' ? doc.tax_policy_snapshot : {};
  const hasTax = taxAmt > 0 && STATUTORY_TYPES.includes(doc.doc_type) && Number(taxSnap.ratePct || 0) > 0;

  if (!hasTax) {
    return [{
      itemName: 'DCC Cancellation Adjustment',
      description,
      quantity: 1,
      unitPrice: round2(delta),
      taxRatePct: 0,
    }];
  }

  const ratePct = Number(taxSnap.ratePct || 0);
  const taxMode = taxSnap.taxMode || 'exclusive';
  if (taxMode === 'inclusive') {
    return [{
      itemName: 'DCC Cancellation Adjustment',
      description,
      quantity: 1,
      unitPrice: round2(delta),
      taxRatePct: ratePct,
    }];
  }
  // For exclusive tax invoices, back out base price so base + GST equals delta as closely as possible.
  const unitPrice = round2(delta / (1 + ratePct / 100));
  return [{
    itemName: 'DCC Cancellation Adjustment',
    description,
    quantity: 1,
    unitPrice,
    taxRatePct: ratePct,
  }];
}

/**
 * Validates and applies explicit per-document billing settlement decisions inside caller's locked transaction.
 * Strictly reuses billingEngineService — never modifies issued document commercial amounts directly.
 */
async function applyDocumentSettlements(client, {
  contract,
  impact,
  settlements,
  actor,
  actorScope,
  reason,
  effectiveDate,
  idempotencyKey = null,
  db = null,
}) {
  const billingEngine = createBillingEngineService({ db: db || client });
  const effDate = toYmd(effectiveDate) || operationalCalendarService.formatIstDate();
  const cleanReason = String(reason || '').trim();
  const docMap = new Map((impact.documents || []).map((d) => [String(d.id), d]));
  const normalizedList = Array.isArray(settlements) ? settlements : [];

  // Map decisions by documentId
  const decisionByDoc = new Map();
  for (const item of normalizedList) {
    const docId = String(item?.documentId || '').trim();
    if (!docId) throw makeSettlementError('Each settlement entry requires a documentId', 400, 'VALIDATION_ERROR');
    if (!docMap.has(docId)) {
      throw makeSettlementError(`Billing document '${docId}' is not part of this contract cancellation scope`, 400, 'DOCUMENT_OUT_OF_SCOPE');
    }
    const decision = String(item.decision || '').trim().toLowerCase();
    if (!SETTLEMENT_DECISIONS.includes(decision)) {
      throw makeSettlementError(`Invalid settlement decision '${item.decision}'`, 400, 'INVALID_SETTLEMENT_DECISION');
    }
    decisionByDoc.set(docId, {
      documentId: docId,
      decision,
      finalCharge: item.finalCharge,
      reason: String(item.reason || cleanReason || '').trim(),
    });
  }

  // Every issued document in scope MUST have an explicit decision when settlements mode is used
  for (const doc of impact.documents || []) {
    if (!decisionByDoc.has(String(doc.id))) {
      throw makeSettlementError(
        `Select a billing decision for ${doc.document_number || doc.id} before confirming.`,
        400,
        'SETTLEMENT_DECISION_REQUIRED',
        { documentId: doc.id, documentNumber: doc.document_number }
      );
    }
  }

  const cancelledDocuments = [];
  const financeReview = [];
  const adjustedDocuments = [];
  const replacementDocuments = [];
  const settlementRecords = [];

  for (const doc of impact.documents || []) {
    const sel = decisionByDoc.get(String(doc.id));
    const isCurrentCycle = doc.cycleRole === 'current_cycle' || String(doc.contract_id) === String(contract.id);
    const linkedBookingPaid = isCurrentCycle && !(Number(doc.allocated_amount || 0) > 0)
      ? Number(impact.totalLinkedBookingPaid || 0)
      : 0;
    const pos = computeDocFinancialPosition(doc, { linkedBookingPaid });
    const docReason = sel.reason || cleanReason;

    const { isBundled, hasAddons } = detectBundledComponents(impact);
    const suggestion = isCurrentCycle
      ? computeSuggestedCharge({
          originalAmount: pos.originalAmount,
          purchasedQty: impact.dccPurchasedQty || 0,
          usedQty: impact.dccConsumedQty || 0,
          hasTax: pos.taxAmount > 0,
          isBundled,
          hasAddons,
          hasPriorCredits: pos.hasPriorCredits,
          hasWriteOff: pos.hasWriteOff,
        })
      : { suggestedCharge: 0 };

    const issueDate = effDate;
    const [stdSeries, canSeries, cnSeries] = await Promise.all([
      hasActiveSeriesForDocType(client, { docType: 'standard_service_bill', businessUnitId: doc.business_unit_id, issueDate }),
      hasActiveSeriesForDocType(client, { docType: 'commercial_adjustment_note', businessUnitId: doc.business_unit_id, issueDate }),
      doc.supplier_gst_registration_id
        ? hasActiveSeriesForDocType(client, { docType: 'credit_note', businessUnitId: doc.business_unit_id, supplierGstRegistrationId: doc.supplier_gst_registration_id, issueDate })
        : Promise.resolve(false),
    ]);
    const seriesReady = {
      standard_service_bill: stdSeries,
      commercial_adjustment_note: canSeries,
      credit_note: cnSeries,
    };

    const perms = evaluateDocumentPermissionsAndActions(doc, pos, actorScope, seriesReady);
    const beforeState = {
      documentStatus: doc.document_status,
      totalAmount: pos.originalAmount,
      allocatedAmount: pos.allocatedOnDoc,
      alreadyPaid: pos.alreadyPaid,
      creditedAmount: pos.totalCreditedIssued,
      externalCreditApplied: pos.externalCreditApplied,
      writtenOffAmount: pos.writtenOff,
      outstandingBalance: pos.currentOutstanding,
      netBillable: pos.netBillable,
    };

    // Enforce reason for waiver, manual adjustment, or deferred settlement
    if (['cancel_full', 'charge_used', 'custom_amount', 'defer_review'].includes(sel.decision) && !docReason) {
      throw makeSettlementError('Reason is required for waiver, billing adjustment, or deferred settlement.', 400, 'REASON_REQUIRED');
    }

    // Enforce write authority even for defer_review and keep_bill (read-only finance.ar.view alone cannot mutate).
    if (!perms.allowedDecisions.includes(sel.decision) && ['defer_review', 'keep_bill'].includes(sel.decision)) {
      const restriction = perms.restrictedDecisions.find((r) => r.decision === sel.decision);
      throw makeSettlementError(
        restriction?.reason || 'Read-only Finance access cannot submit billing settlements.',
        403,
        restriction?.code || 'FINANCE_WRITE_PERMISSION_DENIED',
        { documentId: doc.id, documentNumber: doc.document_number, decision: sel.decision }
      );
    }

    // 1. Explicit Defer for Finance Review
    if (sel.decision === 'defer_review') {
      const calc = calculateSettlementBreakdown({
        originalAmount: pos.originalAmount,
        netBillable: pos.netBillable,
        alreadyPaid: pos.alreadyPaid,
        alreadyCredited: pos.totalCreditedIssued,
        externalCreditApplied: pos.externalCreditApplied,
        writtenOff: pos.writtenOff,
        finalCharge: pos.netBillable,
      });
      financeReview.push({
        documentId: doc.id,
        documentNumber: doc.document_number,
        reason: docReason || 'Deferred for Finance review by operator',
        decision: 'defer_review',
        alreadyPaid: pos.alreadyPaid,
        outstandingBalance: pos.currentOutstanding,
      });
      settlementRecords.push({
        documentId: doc.id,
        documentNumber: doc.document_number,
        docType: doc.doc_type,
        cycleRole: isCurrentCycle ? 'current_cycle' : 'upcoming_renewal',
        decision: 'defer_review',
        outcome: 'deferred_finance_review',
        operator: actor,
        reason: docReason,
        effectiveDate: effDate,
        before: beforeState,
        after: { ...calc, documentStatus: doc.document_status },
        linkedDocumentId: null,
        linkedDocumentNumber: null,
        creditPoolId: null,
      });
      continue;
    }

    // 2. Keep existing bill unchanged
    if (sel.decision === 'keep_bill') {
      const calc = calculateSettlementBreakdown({
        originalAmount: pos.originalAmount,
        netBillable: pos.netBillable,
        alreadyPaid: pos.alreadyPaid,
        alreadyCredited: pos.totalCreditedIssued,
        externalCreditApplied: pos.externalCreditApplied,
        writtenOff: pos.writtenOff,
        finalCharge: pos.netBillable,
      });
      settlementRecords.push({
        documentId: doc.id,
        documentNumber: doc.document_number,
        docType: doc.doc_type,
        cycleRole: isCurrentCycle ? 'current_cycle' : 'upcoming_renewal',
        decision: 'keep_bill',
        outcome: 'kept_unchanged',
        operator: actor,
        reason: docReason,
        effectiveDate: effDate,
        before: beforeState,
        after: { ...calc, documentStatus: doc.document_status },
        linkedDocumentId: null,
        linkedDocumentNumber: null,
        creditPoolId: null,
      });
      continue;
    }

    // Check permission & prerequisites for destructive/adjusting decisions
    if (!perms.allowedDecisions.includes(sel.decision)) {
      const restriction = perms.restrictedDecisions.find((r) => r.decision === sel.decision);
      const statusCode = restriction?.code === 'FINANCE_PERMISSION_DENIED' ? 403 : 409;
      throw makeSettlementError(
        restriction?.reason || `Settlement decision '${sel.decision}' is not allowed for ${doc.document_number}.`,
        statusCode,
        restriction?.code || 'SETTLEMENT_DECISION_NOT_ALLOWED',
        { documentId: doc.id, documentNumber: doc.document_number, decision: sel.decision }
      );
    }

    // Determine and strictly validate target finalCharge
    let targetFinalCharge;
    if (sel.decision === 'cancel_full') {
      targetFinalCharge = 0;
    } else if (sel.decision === 'charge_used') {
      if (suggestion.suggestedCharge === null || suggestion.suggestedCharge === undefined) {
        throw makeSettlementError(
          suggestion.suggestedChargeUnavailableReason || 'Suggested amount is not available for this package. Enter a manual final amount.',
          400,
          'SUGGESTION_UNAVAILABLE'
        );
      }
      // If user edited the suggested value, accept only valid explicit final charge
      targetFinalCharge = sel.finalCharge !== undefined && sel.finalCharge !== null && sel.finalCharge !== ''
        ? sel.finalCharge
        : suggestion.suggestedCharge;
    } else {
      // custom_amount
      targetFinalCharge = sel.finalCharge;
    }

    if (!isValidMoney(targetFinalCharge)) {
      throw makeSettlementError(
        'Enter a valid non-negative final charge amount (maximum 2 decimal places).',
        400,
        'INVALID_FINAL_CHARGE'
      );
    }
    const finalCharge = round2(Number(targetFinalCharge));
    if (finalCharge > pos.netBillable + 0.001) {
      throw makeSettlementError(
        `Final charge (₹${finalCharge.toFixed(2)}) cannot exceed the current billable amount (₹${pos.netBillable.toFixed(2)}).`,
        400,
        'FINAL_CHARGE_EXCEEDS_BILL'
      );
    }

    const calc = calculateSettlementBreakdown({
      originalAmount: pos.originalAmount,
      netBillable: pos.netBillable,
      alreadyPaid: pos.alreadyPaid,
      alreadyCredited: pos.totalCreditedIssued,
      externalCreditApplied: pos.externalCreditApplied,
      writtenOff: pos.writtenOff,
      finalCharge,
    });

    // If finalCharge equals netBillable, no financial mutation needed
    if (calc.adjustmentAmount <= 0.001) {
      settlementRecords.push({
        documentId: doc.id,
        documentNumber: doc.document_number,
        docType: doc.doc_type,
        cycleRole: isCurrentCycle ? 'current_cycle' : 'upcoming_renewal',
        decision: sel.decision,
        outcome: 'no_adjustment_needed',
        operator: actor,
        reason: docReason,
        effectiveDate: effDate,
        before: beforeState,
        after: { ...calc, documentStatus: doc.document_status },
        linkedDocumentId: null,
        linkedDocumentNumber: null,
        creditPoolId: null,
      });
      continue;
    }

    const isCleanUnpaid = !pos.hasAllocatedPayment && !pos.hasPriorCredits && !pos.hasWriteOff && !pos.hasIssuedAdjustment;
    const isAdvance = doc.doc_type === 'advance_receipt';
    const isStandard = doc.doc_type === 'standard_service_bill';
    const isStatutory = STATUTORY_TYPES.includes(doc.doc_type);

    // 3A. Full cancellation (charge ₹0) on clean unpaid doc -> canonical cancelDocument
    if (finalCharge === 0 && isCleanUnpaid) {
      const cancelRes = await billingEngine.cancelDocument(client, {
        documentId: doc.id,
        reason: `DCC cancellation (${sel.decision}): ${docReason}`,
        actor,
      });
      cancelledDocuments.push({ documentId: doc.id, documentNumber: doc.document_number });
      settlementRecords.push({
        documentId: doc.id,
        documentNumber: doc.document_number,
        docType: doc.doc_type,
        cycleRole: isCurrentCycle ? 'current_cycle' : 'upcoming_renewal',
        decision: sel.decision,
        outcome: 'document_cancelled',
        operator: actor,
        reason: docReason,
        effectiveDate: effDate,
        before: beforeState,
        after: { ...calc, documentStatus: cancelRes.document.document_status },
        linkedDocumentId: null,
        linkedDocumentNumber: null,
        creditPoolId: null,
      });
      continue;
    }

    // 3B. Partial charge on clean unpaid advance_receipt -> cancel original + issue replacement standard_service_bill
    if (isAdvance && isCleanUnpaid && finalCharge > 0) {
      // Idempotency guard against duplicate replacement bill
      const existingRep = (await client.query(
        `SELECT id, document_number, total_amount, outstanding_balance
         FROM public.billing_documents
         WHERE parent_document_id = $1
           AND billing_trigger = 'cancellation_charge'
           AND document_status = 'issued'
         LIMIT 1`,
        [doc.id]
      )).rows[0];
      if (existingRep) {
        replacementDocuments.push({ documentId: existingRep.id, documentNumber: existingRep.document_number, amount: Number(existingRep.total_amount) });
        settlementRecords.push({
          documentId: doc.id,
          documentNumber: doc.document_number,
          docType: doc.doc_type,
          cycleRole: isCurrentCycle ? 'current_cycle' : 'upcoming_renewal',
          decision: sel.decision,
          outcome: 'idempotent_existing_replacement',
          operator: actor,
          reason: docReason,
          effectiveDate: effDate,
          before: beforeState,
          after: { ...calc, documentStatus: 'cancelled' },
          linkedDocumentId: existingRep.id,
          linkedDocumentNumber: existingRep.document_number,
          creditPoolId: null,
        });
        continue;
      }

      if (!seriesReady.standard_service_bill) {
        throw makeSettlementError(
          'An active Standard Service Bill numbering series is required in Billing Settings to issue the adjusted bill.',
          409,
          'BILLING_SERIES_NOT_CONFIGURED'
        );
      }

      await billingEngine.cancelDocument(client, {
        documentId: doc.id,
        reason: `DCC cancellation — replaced with final charge ₹${finalCharge.toFixed(2)}: ${docReason}`,
        actor,
      });
      cancelledDocuments.push({ documentId: doc.id, documentNumber: doc.document_number });

      // Link replacement bill to bookingId only if no active primary revenue doc exists on that booking
      let attachBookingId = doc.booking_id || null;
      if (attachBookingId) {
        const dupBooking = (await client.query(
          `SELECT id FROM public.billing_documents
           WHERE booking_id = $1
             AND doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply')
             AND document_status IN ('draft', 'issued')
           LIMIT 1`,
          [attachBookingId]
        )).rows[0];
        if (dupBooking) attachBookingId = null;
      }

      const cycleLabel = `Cycle #${doc.cycle_number || contract.cycle_number || 1}`;
      const pkgLabel = impact.packageName || 'Daily Car Cleaning';
      const usedLabel = `${Number(impact.dccConsumedQty || impact.usedQty || 0)}/${Number(impact.dccPurchasedQty || 26)} cleanings used`;
      const created = await billingEngine.createDocument(client, {
        mode: 'issue',
        docType: 'standard_service_bill',
        billingTrigger: 'cancellation_charge',
        businessUnitId: doc.business_unit_id,
        cityId: doc.city_id || null,
        customerId: doc.customer_id,
        contractId: doc.contract_id,
        bookingId: attachBookingId,
        parentDocumentId: doc.id,
        issueDate: effDate,
        dueDate: effDate,
        lines: [{
          itemName: `${pkgLabel} — Cancellation Settlement`,
          description: `${pkgLabel} (${cycleLabel}, ${usedLabel}) — replaces ${doc.document_number}`,
          quantity: 1,
          unitPrice: finalCharge,
        }],
        customerNotes: `Final settlement charge for ${cycleLabel} (${usedLabel}) upon DCC cancellation. Original bill ${doc.document_number} (₹${pos.originalAmount.toFixed(2)}) cancelled.`,
        internalNotes: `DCC cancellation settlement (${sel.decision}) by ${actor}. Reason: ${docReason}`,
        actor,
        actorRole: actorScope?.role || 'superadmin',
      });

      // Preserve cycle metadata on the replacement bill
      await client.query(
        `UPDATE public.billing_documents
         SET cycle_number = COALESCE(cycle_number, $2),
             billing_cycle_start = COALESCE(billing_cycle_start, $3::date),
             billing_cycle_end = COALESCE(billing_cycle_end, $4::date)
         WHERE id = $1`,
        [
          created.document.id,
          doc.cycle_number || contract.cycle_number || 1,
          toYmd(doc.billing_cycle_start || contract.start_date),
          toYmd(doc.billing_cycle_end || contract.end_date),
        ]
      );

      replacementDocuments.push({
        documentId: created.document.id,
        documentNumber: created.document.document_number,
        amount: Number(created.document.total_amount),
      });
      settlementRecords.push({
        documentId: doc.id,
        documentNumber: doc.document_number,
        docType: doc.doc_type,
        cycleRole: isCurrentCycle ? 'current_cycle' : 'upcoming_renewal',
        decision: sel.decision,
        outcome: 'cancelled_and_replaced',
        operator: actor,
        reason: docReason,
        effectiveDate: effDate,
        before: beforeState,
        after: { ...calc, documentStatus: 'cancelled', replacementStatus: 'issued' },
        linkedDocumentId: created.document.id,
        linkedDocumentNumber: created.document.document_number,
        creditPoolId: null,
      });
      continue;
    }

    // 3C. Standard Service Bill / Tax Invoice / Bill of Supply -> linked Credit Note or Commercial Adjustment Note
    if (isStandard || isStatutory) {
      const adjDocType = isStandard ? 'commercial_adjustment_note' : 'credit_note';
      const adjLines = buildCreditAdjustmentLines({
        doc,
        delta: calc.adjustmentAmount,
        description: `DCC cancellation adjustment for ${doc.document_number}: ${docReason}`,
      });
      const adjRes = await billingEngine.issueLinkedAdjustment(client, {
        parentDocumentId: doc.id,
        docType: adjDocType,
        direction: 'credit',
        reason: `DCC cancellation (${sel.decision}): ${docReason}`,
        lines: adjLines,
        issueDate: effDate,
        idempotencyKey: `dcc-settle-adj:${contract.id}:${doc.id}:${idempotencyKey || effDate}`,
        actor,
      });
      adjustedDocuments.push({
        parentDocumentId: doc.id,
        parentDocumentNumber: doc.document_number,
        adjustmentDocumentId: adjRes.document.id,
        adjustmentDocumentNumber: adjRes.document.document_number,
        adjustmentDocType: adjDocType,
        amount: Number(adjRes.document.total_amount),
        creditAppliedToReceivable: Number(adjRes.creditAppliedToReceivable || 0),
        excessCreditGenerated: Number(adjRes.excessCreditGenerated || 0),
        creditPoolId: adjRes.creditPool?.id || null,
      });
      settlementRecords.push({
        documentId: doc.id,
        documentNumber: doc.document_number,
        docType: doc.doc_type,
        cycleRole: isCurrentCycle ? 'current_cycle' : 'upcoming_renewal',
        decision: sel.decision,
        outcome: adjDocType === 'credit_note' ? 'credit_note_issued' : 'commercial_credit_issued',
        operator: actor,
        reason: docReason,
        effectiveDate: effDate,
        before: beforeState,
        after: {
          ...calc,
          documentStatus: adjRes.parentDocument.document_status,
          parentOutstandingAfter: Number(adjRes.parentDocument.outstanding_balance),
          excessCreditGenerated: Number(adjRes.excessCreditGenerated || 0),
        },
        linkedDocumentId: adjRes.document.id,
        linkedDocumentNumber: adjRes.document.document_number,
        creditPoolId: adjRes.creditPool?.id || null,
      });
      continue;
    }

    throw makeSettlementError(
      `Document ${doc.document_number} (${doc.doc_type}) cannot be automatically settled. Choose 'Review billing later' for Finance handling.`,
      409,
      'FINANCE_REVIEW_REQUIRED'
    );
  }

  return {
    cancelledDocuments,
    adjustedDocuments,
    replacementDocuments,
    financeReview,
    settlementRecords,
  };
}

/**
 * Evaluates permission & settlement rules for standalone legacy DCC bookings
 * (without a linked canonical contract).
 */
function evaluateBookingSettlementOptions({ booking, confirmedPaid, isBundled, suggestedCharge, actorScope }) {
  const ctx = { businessUnitId: booking.business_unit_id || null, cityId: booking.city_id || null };
  const canWaiveOrAdjust =
    !actorScope ||
    actorScope.isSuperadmin ||
    checkPermissionBool(actorScope, 'finance.invoice.cancel', ctx) ||
    checkPermissionBool(actorScope, 'finance.bill.standard.issue', ctx) ||
    checkPermissionBool(actorScope, 'finance.invoice.statutory.issue', ctx);

  const allowed = [];
  const restricted = [];
  const allow = (id) => allowed.push(id);
  const restrict = (id, reason, code) => restricted.push({ decision: id, reason, code });

  if (!canWaiveOrAdjust) {
    restrict('cancel_full', 'Finance permission is required to waive or reduce this booking bill.', 'FINANCE_PERMISSION_DENIED');
    restrict('charge_used', 'Finance permission is required to adjust this booking bill.', 'FINANCE_PERMISSION_DENIED');
    restrict('custom_amount', 'Finance permission is required to adjust this booking bill.', 'FINANCE_PERMISSION_DENIED');
  } else {
    if (confirmedPaid > 0) {
      allow('cancel_full');
      if (!isBundled && suggestedCharge !== null) {
        allow('charge_used');
      } else {
        restrict('charge_used', 'This package includes extra services or add-ons. Enter the final charge manually.', 'SUGGESTION_UNAVAILABLE');
      }
      allow('custom_amount');
    } else {
      allow('cancel_full');
      if (!isBundled && suggestedCharge !== null) {
        allow('charge_used');
      } else {
        restrict('charge_used', 'This package includes extra services or add-ons. Enter the final charge manually.', 'SUGGESTION_UNAVAILABLE');
      }
      allow('custom_amount');
    }
  }
  allow('keep_bill');
  allow('defer_review');

  return { allowedDecisions: allowed, restrictedDecisions: restricted, canWaiveOrAdjust };
}

module.exports = {
  SETTLEMENT_DECISIONS,
  PRIMARY_REVENUE_TYPES,
  STATUTORY_TYPES,
  makeSettlementError,
  isValidMoney,
  computeDocFinancialPosition,
  calculateSettlementBreakdown,
  computeSuggestedCharge,
  detectBundledComponents,
  computePreviewVersion,
  buildDocumentSettlementPreview,
  enrichCancellationPreview,
  applyDocumentSettlements,
  evaluateBookingSettlementOptions,
};
