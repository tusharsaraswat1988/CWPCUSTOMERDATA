/**
 * Universal Booking Checkout & Financial Settlement Service
 *
 * Server-authoritative commercial checkout orchestration shared across:
 *   - One-time bookings (/api/v1/bookings/create-one-time)
 *   - Car & DCC packages (/api/v1/bookings/legacy-create)
 *   - Solar AMC / multi-visit contracts (activateSolarContract)
 *   - Customer onboarding wizard (customerOnboardingService)
 *
 * Strictly reuses canonical CWP engines:
 *   - billingEngineService (pricing, pro-rata discount, GST, immutable snapshots, ledger debit)
 *   - paymentsRepo + payment_verification_events (immutable payment recording & receipt numbers)
 *   - creditAndRefundService (receipt projection, payment allocation, customer credit pool)
 *   - orgScopeService (D-17 RBAC & BU/city scoping)
 *
 * Never trusts frontend-supplied finalAmount, paidAmount, outstandingAmount, or paymentStatus.
 */
'use strict';

const crypto = require('crypto');
const defaultDb = require('../db');
const defaultRepos = require('../db/repositories');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');
const { round2 } = require('./financialLedgerService');
const { createBillingSeriesService } = require('./billingSeriesService');
const { createBillingEngineService, computeDocumentTotals } = require('./billingEngineService');
const { createCreditAndRefundService } = require('./creditAndRefundService');

const VALID_DISCOUNT_TYPES = Object.freeze(['none', 'percent', 'fixed']);
const VALID_SETTLEMENT_MODES = Object.freeze([
  'pay_later',
  'paid_full',
  'partial',
  'existing_payment',
  'customer_credit',
]);
const VALID_PAYMENT_MODES = Object.freeze(['cash', 'upi', 'netbanking', 'bank_transfer', 'online']);
const ALLOWED_CHECKOUT_DOC_TYPES = Object.freeze(['standard_service_bill', 'tax_invoice', 'bill_of_supply']);

function isValidUuid(val) {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

function createCheckoutError(message, statusCode = 400, code = 'CHECKOUT_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Normalizes and validates raw checkout payload from API clients.
 * Intentionally ignores client-calculated totals, paidAmount, outstandingAmount, and paymentStatus.
 */
function normalizeCheckoutInput(rawCheckout) {
  if (!rawCheckout || typeof rawCheckout !== 'object') {
    return null;
  }

  const rawDiscount = rawCheckout.discount && typeof rawCheckout.discount === 'object' ? rawCheckout.discount : {};
  const discountType = String(
    rawDiscount.type ?? rawCheckout.discountType ?? rawCheckout.discount_type ?? 'none'
  ).trim().toLowerCase();
  if (!VALID_DISCOUNT_TYPES.includes(discountType)) {
    throw createCheckoutError(
      `Invalid discount type '${discountType}'. Expected one of: ${VALID_DISCOUNT_TYPES.join(', ')}.`,
      400,
      'INVALID_DISCOUNT_TYPE'
    );
  }

  const rawDiscountVal = rawDiscount.value ?? rawCheckout.discountValue ?? rawCheckout.discount_value ?? 0;
  const discountValue = discountType === 'none' ? 0 : Number(rawDiscountVal);
  if (!Number.isFinite(discountValue) || discountValue < 0) {
    throw createCheckoutError('Discount value must be a non-negative number.', 400, 'INVALID_DISCOUNT_VALUE');
  }
  if (discountType === 'percent' && discountValue > 100) {
    throw createCheckoutError('Percentage discount cannot exceed 100%.', 400, 'DISCOUNT_EXCEEDS_LIMIT');
  }

  const discountReason = String(
    rawDiscount.reason ?? rawCheckout.discountReason ?? rawCheckout.discount_reason ?? ''
  ).trim().slice(0, 500);
  if (discountType !== 'none' && discountValue > 0 && !discountReason) {
    throw createCheckoutError('A reason is required when applying a manual discount.', 400, 'DISCOUNT_REASON_REQUIRED');
  }
  const approveDiscountNow = Boolean(rawDiscount.approveNow ?? rawCheckout.approveDiscountNow ?? false);

  const rawSettlement = rawCheckout.settlement && typeof rawCheckout.settlement === 'object' ? rawCheckout.settlement : {};
  const settlementMode = String(
    rawSettlement.mode ?? rawCheckout.settlementMode ?? rawCheckout.settlement_mode ?? 'pay_later'
  ).trim().toLowerCase();
  if (!VALID_SETTLEMENT_MODES.includes(settlementMode)) {
    throw createCheckoutError(
      `Invalid settlement mode '${settlementMode}'. Expected one of: ${VALID_SETTLEMENT_MODES.join(', ')}.`,
      400,
      'INVALID_SETTLEMENT_MODE'
    );
  }

  let amountReceived = null;
  if (settlementMode === 'partial' || settlementMode === 'existing_payment' || settlementMode === 'customer_credit') {
    const rawAmt = rawSettlement.amount ?? rawCheckout.paymentAmount ?? rawCheckout.amountReceived;
    if (rawAmt !== undefined && rawAmt !== null && String(rawAmt).trim() !== '') {
      const parsed = Number(rawAmt);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw createCheckoutError('Payment / allocation amount must be greater than ₹0.', 400, 'INVALID_PAYMENT_AMOUNT');
      }
      amountReceived = round2(parsed);
    } else if (settlementMode === 'partial') {
      throw createCheckoutError('Enter the partial / advance amount received.', 400, 'PAYMENT_AMOUNT_REQUIRED');
    }
  }

  const paymentMode = String(
    rawSettlement.paymentMode ?? rawCheckout.paymentMode ?? 'upi'
  ).trim().toLowerCase();
  if ((settlementMode === 'paid_full' || settlementMode === 'partial') && !VALID_PAYMENT_MODES.includes(paymentMode)) {
    throw createCheckoutError(`Invalid payment mode '${paymentMode}'.`, 400, 'INVALID_PAYMENT_MODE');
  }

  const receivingAccountId = String(
    rawSettlement.receivingAccountId ?? rawCheckout.receivingAccountId ?? ''
  ).trim() || null;

  const paymentDateRaw = String(
    rawSettlement.paymentDate ?? rawCheckout.paymentDate ?? ''
  ).trim().slice(0, 10);
  const paymentDate = paymentDateRaw && /^\d{4}-\d{2}-\d{2}$/.test(paymentDateRaw)
    ? paymentDateRaw
    : operationalCalendarService.formatIstDate();

  const referenceNo = String(
    rawSettlement.referenceNo ?? rawSettlement.referenceNumber ?? rawCheckout.referenceNo ?? ''
  ).trim().slice(0, 100) || null;

  const paymentNotes = String(
    rawSettlement.notes ?? rawCheckout.paymentNotes ?? ''
  ).trim().slice(0, 500) || null;

  const existingPaymentId = String(
    rawSettlement.existingPaymentId ?? rawCheckout.existingPaymentId ?? ''
  ).trim() || null;
  if (settlementMode === 'existing_payment' && !isValidUuid(existingPaymentId)) {
    throw createCheckoutError('Select a valid existing confirmed payment to allocate.', 400, 'EXISTING_PAYMENT_REQUIRED');
  }

  const creditBalanceId = String(
    rawSettlement.creditBalanceId ?? rawCheckout.creditBalanceId ?? ''
  ).trim() || null;
  if (settlementMode === 'customer_credit' && !isValidUuid(creditBalanceId)) {
    throw createCheckoutError('Select a valid customer credit balance to apply.', 400, 'CREDIT_BALANCE_REQUIRED');
  }

  const rawBilling = rawCheckout.billing && typeof rawCheckout.billing === 'object' ? rawCheckout.billing : {};
  const requestedDocType = String(
    rawBilling.docType ?? rawCheckout.docType ?? 'standard_service_bill'
  ).trim().toLowerCase();
  const docType = ALLOWED_CHECKOUT_DOC_TYPES.includes(requestedDocType) ? requestedDocType : 'standard_service_bill';
  const issueNow = rawBilling.issueNow !== undefined ? Boolean(rawBilling.issueNow) : true;
  const skipAutoStatutory = Boolean(rawBilling.skipAutoStatutory ?? rawCheckout.skipAutoStatutory ?? false);
  const dueDateRaw = String(rawBilling.dueDate ?? rawCheckout.dueDate ?? '').trim().slice(0, 10);
  const dueDate = dueDateRaw && /^\d{4}-\d{2}-\d{2}$/.test(dueDateRaw) ? dueDateRaw : null;

  return {
    discount: {
      type: discountType,
      value: round2(discountValue),
      reason: discountReason || null,
      approveNow: approveDiscountNow,
    },
    settlement: {
      mode: settlementMode,
      amount: amountReceived,
      paymentMode,
      receivingAccountId: receivingAccountId && isValidUuid(receivingAccountId) ? receivingAccountId : null,
      rawReceivingAccountId: receivingAccountId,
      paymentDate,
      referenceNo,
      notes: paymentNotes,
      existingPaymentId: existingPaymentId && isValidUuid(existingPaymentId) ? existingPaymentId : null,
      creditBalanceId: creditBalanceId && isValidUuid(creditBalanceId) ? creditBalanceId : null,
    },
    billing: {
      docType,
      issueNow,
      skipAutoStatutory,
      dueDate,
    },
  };
}

/**
 * Pure server-side pricing preview using Billing Engine v2.3 rules.
 */
function computeCheckoutPricing({
  lines = [],
  baseAmount = 0,
  addonsTotal = 0,
  description = 'Service Booking',
  discount = null,
  docType = 'standard_service_bill',
  taxPolicy = null,
  sellerStateCode = null,
  placeOfSupplyStateCode = null,
}) {
  const effectiveLines = Array.isArray(lines) && lines.length > 0
    ? lines
    : [{
        itemName: description,
        description,
        quantity: 1,
        unitPrice: round2(Math.max(0, Number(baseAmount || 0) + Number(addonsTotal || 0))),
      }];

  const discType = String((discount && discount.type) || 'none').toLowerCase();
  const discVal = discType === 'none' ? 0 : Number((discount && discount.value) || 0);

  const subtotal = round2(
    effectiveLines.reduce((s, l) => s + Number(l.quantity ?? 1) * Number(l.unitPrice ?? l.unit_price ?? 0), 0)
  );
  if (discType === 'fixed' && discVal > subtotal + 0.001) {
    throw createCheckoutError(
      `Fixed discount (₹${discVal.toFixed(2)}) cannot exceed eligible subtotal (₹${subtotal.toFixed(2)}).`,
      400,
      'DISCOUNT_EXCEEDS_SUBTOTAL'
    );
  }
  if (discType === 'percent' && (discVal < 0 || discVal > 100)) {
    throw createCheckoutError('Percentage discount must be between 0% and 100%.', 400, 'DISCOUNT_EXCEEDS_LIMIT');
  }

  return computeDocumentTotals({
    docType: ALLOWED_CHECKOUT_DOC_TYPES.includes(docType) ? docType : 'standard_service_bill',
    lines: effectiveLines,
    overallDiscount: discType !== 'none' && discVal > 0 ? { type: discType, value: round2(discVal) } : null,
    taxPolicy,
    sellerStateCode,
    placeOfSupplyStateCode,
  });
}

function hasPerm(scope, perm) {
  if (!scope) return false;
  if (scope.isSuperadmin) return true;
  if (typeof scope.hasPermission === 'function') return scope.hasPermission(perm);
  if (scope.permissions && typeof scope.permissions.has === 'function') return scope.permissions.has(perm);
  try {
    orgScopeService.assertPermission(scope, perm);
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Loads live checkout context for the Booking Checkout UI:
 *   - active receiving accounts for the BU (never hardcoded dummy accounts)
 *   - confirmed unallocated payments for this customer & BU
 *   - available customer credit pools for this customer & BU
 *   - discount approval policy cap for actor role
 *   - actor finance permissions
 */
async function getCheckoutContext({ customerId = null, businessUnitId = null, scope = null, db = defaultDb } = {}) {
  const canApplyDiscount = hasPerm(scope, 'finance.discount.apply') || hasPerm(scope, 'finance.discount.approve');
  const canApproveDiscount = hasPerm(scope, 'finance.discount.approve');
  const canRecordPayment = hasPerm(scope, 'finance.payment.record');
  const canAllocatePayment = hasPerm(scope, 'finance.payment.allocate');
  const canIssueStandardBill = hasPerm(scope, 'finance.bill.standard.issue');
  const canIssueStatutoryInvoice = hasPerm(scope, 'finance.invoice.statutory.issue');

  let resolvedBuId = businessUnitId && isValidUuid(businessUnitId) ? businessUnitId.trim() : null;
  if (!resolvedBuId && customerId && isValidUuid(customerId)) {
    const custRes = await db.query(
      `SELECT id, business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1`,
      [customerId.trim()]
    );
    const cust = custRes.rows[0];
    if (!cust) throw createCheckoutError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
    if (scope && !scope.isSuperadmin && cust.business_unit_id) {
      orgScopeService.assertBusinessUnitAccess(scope, cust.business_unit_id);
    }
    resolvedBuId = cust.business_unit_id || null;
  }

  let receivingAccounts = [];
  if (resolvedBuId) {
    const raRes = await db.query(
      `SELECT id, business_unit_id, name, account_type, account_identifier, ifsc_code, upi_id, is_default, is_active
       FROM public.receiving_accounts
       WHERE business_unit_id = $1 AND is_active = TRUE
       ORDER BY is_default DESC, account_type ASC, name ASC`,
      [resolvedBuId]
    );
    receivingAccounts = raRes.rows;
  } else {
    const raConds = ['is_active = TRUE'];
    const raParams = [];
    if (scope && !scope.isSuperadmin && scope.businessUnitIds?.size > 0) {
      raParams.push(Array.from(scope.businessUnitIds));
      raConds.push(`business_unit_id = ANY($1::uuid[])`);
    }
    const raRes = await db.query(
      `SELECT id, business_unit_id, name, account_type, account_identifier, ifsc_code, upi_id, is_default, is_active
       FROM public.receiving_accounts
       WHERE ${raConds.join(' AND ')}
       ORDER BY is_default DESC, account_type ASC, name ASC`,
      raParams
    );
    receivingAccounts = raRes.rows;
  }

  let unallocatedPayments = [];
  let customerCredits = [];
  if (customerId && isValidUuid(customerId) && resolvedBuId) {
    const [payRes, credRes] = await Promise.all([
      db.query(
        `SELECT p.id, p.receipt_number, p.amount, p.payment_mode, p.receiving_account_id,
                p.payment_date, p.reference_no, p.notes,
                COALESCE(e.unallocated_balance, 0)::numeric(12,2) AS unallocated_balance
         FROM public.payments p
         LEFT JOIN public.v_payments_effective e ON e.id = p.id
         WHERE p.customer_id = $1
           AND p.business_unit_id = $2
           AND p.verification_status = 'confirmed'
           AND COALESCE(e.unallocated_balance, 0) > 0.009
         ORDER BY p.payment_date DESC, p.recorded_at DESC
         LIMIT 50`,
        [customerId.trim(), resolvedBuId]
      ),
      db.query(
        `SELECT ccb.id, ccb.source_credit_document_id, ccb.parent_document_id,
                ccb.excess_credit_generated, ccb.remaining_unapplied_credit,
                bd.document_number AS source_document_number
         FROM public.customer_credit_balances ccb
         LEFT JOIN public.billing_documents bd ON bd.id = ccb.source_credit_document_id
         WHERE ccb.customer_id = $1
           AND ccb.business_unit_id = $2
           AND ccb.remaining_unapplied_credit > 0.009
         ORDER BY ccb.created_at DESC
         LIMIT 50`,
        [customerId.trim(), resolvedBuId]
      ).catch(() => ({ rows: [] })),
    ]);
    unallocatedPayments = payRes.rows;
    customerCredits = credRes.rows;
  }

  let discountPolicy = { configured: false, roleCapPct: 0, requiresApprovalAbovePct: 0 };
  if (resolvedBuId) {
    const polRes = await db.query(
      `SELECT policy_key, is_configured, policy_json
       FROM public.billing_policy_configs
       WHERE policy_key = 'discount_policy'
         AND (business_unit_id = $1 OR business_unit_id IS NULL)
       ORDER BY (business_unit_id = $1) DESC
       LIMIT 1`,
      [resolvedBuId]
    );
    const pol = polRes.rows[0];
    if (pol && pol.is_configured) {
      const caps = (pol.policy_json && pol.policy_json.roleCapsPct) || {};
      const actorRole = (scope && scope.role) || 'superadmin';
      const roleCap = Number(caps[actorRole] ?? 0);
      discountPolicy = {
        configured: true,
        roleCapPct: roleCap,
        requiresApprovalAbovePct: roleCap,
      };
    }
  }

  return {
    businessUnitId: resolvedBuId,
    permissions: {
      canApplyDiscount,
      canApproveDiscount,
      canRecordPayment,
      canAllocatePayment,
      canIssueStandardBill,
      canIssueStatutoryInvoice,
    },
    receivingAccounts,
    unallocatedPayments,
    customerCredits,
    discountPolicy,
    billingPolicy: {
      defaultDocType: 'standard_service_bill',
      statutoryAutoIssueEnabled: false,
    },
  };
}

/**
 * Executes the server-authoritative checkout inside an existing PostgreSQL transaction client.
 *
 * Atomically:
 *   1. Re-validates permissions & discount policy (never trusts frontend amounts/statuses)
 *   2. Computes authoritative subtotal, discount, GST breakdown & final payable amount
 *   3. Creates (and issues if permitted & approved) the canonical billing document via billingEngineService
 *   4. Records/allocates confirmed payment OR reuses existing confirmed payment / customer credit
 *   5. Updates booking payment summary (or keeps pending_approval draft cleanly without faking paid)
 */
async function settleBookingCheckoutInTransaction(client, {
  customer,
  businessUnitId = null,
  cityId = null,
  bookingId = null,
  contractId = null,
  lineItems = [],
  checkoutInput = null,
  actor = 'admin',
  scope = null,
  idempotencyKey = null,
  repos = defaultRepos,
  db = defaultDb,
}) {
  const normalized = normalizeCheckoutInput(checkoutInput);
  if (!normalized) {
    return null;
  }

  const effBuId = businessUnitId || customer?.business_unit_id || null;
  if (!effBuId) {
    throw createCheckoutError(
      'Customer must belong to a business unit before generating a bill or recording a payment.',
      409,
      'BUSINESS_UNIT_REQUIRED'
    );
  }
  if (scope && !scope.isSuperadmin) {
    orgScopeService.assertBusinessUnitAccess(scope, effBuId);
  }

  const actorRole = (scope && scope.role) || 'superadmin';
  const hasDiscount = normalized.discount.type !== 'none' && normalized.discount.value > 0;
  const wantsPaymentRecord = ['paid_full', 'partial'].includes(normalized.settlement.mode);
  const wantsExistingAlloc = ['existing_payment', 'customer_credit'].includes(normalized.settlement.mode);

  // Permission enforcement (never silently bypass)
  if (hasDiscount) {
    const canDisc = hasPerm(scope, 'finance.discount.apply') || hasPerm(scope, 'finance.discount.approve');
    if (!canDisc) {
      throw createCheckoutError(
        `Role '${actorRole}' is not permitted to apply manual discounts (requires finance.discount.apply or finance.discount.approve).`,
        403,
        'DISCOUNT_FORBIDDEN'
      );
    }
  }
  if (wantsPaymentRecord) {
    if (!hasPerm(scope, 'finance.payment.record')) {
      throw createCheckoutError(
        `Role '${actorRole}' is not permitted to record payments (requires finance.payment.record).`,
        403,
        'PAYMENT_RECORD_FORBIDDEN'
      );
    }
    if (!hasPerm(scope, 'finance.payment.allocate')) {
      throw createCheckoutError(
        `Role '${actorRole}' is not permitted to allocate payments (requires finance.payment.allocate).`,
        403,
        'PAYMENT_ALLOCATE_FORBIDDEN'
      );
    }
  }
  if (wantsExistingAlloc && !hasPerm(scope, 'finance.payment.allocate')) {
    throw createCheckoutError(
      `Role '${actorRole}' is not permitted to allocate existing payments or credits (requires finance.payment.allocate).`,
      403,
      'PAYMENT_ALLOCATE_FORBIDDEN'
    );
  }

  // Respect onboarding / policy rule: do not auto-issue statutory GST invoice unless explicitly allowed & requested
  let targetDocType = normalized.billing.docType;
  if (normalized.billing.skipAutoStatutory && targetDocType === 'tax_invoice') {
    targetDocType = 'standard_service_bill';
  }
  if (targetDocType === 'tax_invoice' || targetDocType === 'bill_of_supply') {
    if (!hasPerm(scope, 'finance.invoice.statutory.issue')) {
      throw createCheckoutError(
        `Role '${actorRole}' is not permitted to issue statutory invoices (requires finance.invoice.statutory.issue).`,
        403,
        'STATUTORY_INVOICE_FORBIDDEN'
      );
    }
  } else if (normalized.billing.issueNow && !hasPerm(scope, 'finance.bill.standard.issue')) {
    throw createCheckoutError(
      `Role '${actorRole}' is not permitted to issue standard service bills (requires finance.bill.standard.issue).`,
      403,
      'BILL_ISSUE_FORBIDDEN'
    );
  }

  const seriesSvc = createBillingSeriesService({ db, repos });
  const engineSvc = createBillingEngineService({ db, repos, seriesService: seriesSvc });
  const crSvc = createCreditAndRefundService({ db, repos });

  // 1. Validate discount math against server-authoritative line subtotal before touching billing docs
  const subtotal = round2(
    lineItems.reduce((s, l) => s + Number(l.quantity ?? 1) * Number(l.unitPrice ?? l.unit_price ?? 0), 0)
  );
  if (normalized.discount.type === 'fixed' && normalized.discount.value > subtotal + 0.001) {
    throw createCheckoutError(
      `Fixed discount (₹${normalized.discount.value.toFixed(2)}) cannot exceed eligible subtotal (₹${subtotal.toFixed(2)}).`,
      400,
      'DISCOUNT_EXCEEDS_SUBTOTAL'
    );
  }

  const overallDiscount = hasDiscount
    ? { type: normalized.discount.type, value: normalized.discount.value }
    : null;

  const issueDate = operationalCalendarService.formatIstDate();
  const dueDate = normalized.billing.dueDate || issueDate;
  const warnings = [];

  // 2. Check compliance & discount approval status
  let docMode = normalized.billing.issueNow ? 'issue' : 'draft';
  let pendingDiscountApproval = false;
  let billingDoc = null;

  const docCreateParams = {
    mode: docMode,
    docType: targetDocType,
    businessUnitId: effBuId,
    customerId: customer.id,
    bookingId: bookingId || null,
    contractId: contractId || null,
    lines: lineItems,
    overallDiscount,
    issueDate,
    dueDate,
    customerNotes: normalized.discount.reason
      ? `Discount reason: ${normalized.discount.reason}`
      : null,
    internalNotes: JSON.stringify({
      source: 'universal_booking_checkout',
      discountType: normalized.discount.type,
      discountValue: normalized.discount.value,
      discountReason: normalized.discount.reason,
      settlementMode: normalized.settlement.mode,
      idempotencyKey: idempotencyKey || null,
    }),
    actor,
    actorRole,
  };

  try {
    const created = await engineSvc.createDocument(client, docCreateParams);
    billingDoc = created.document || created;
  } catch (err) {
    if (err && err.code === 'DISCOUNT_APPROVAL_REQUIRED') {
      const canSelfApprove = Boolean(normalized.discount.approveNow && hasPerm(scope, 'finance.discount.approve'));
      if (canSelfApprove) {
        // Explicit, audited approval -> issue -> continue settlement inside SAME transaction!
        // Strictly respects billingEngineService's SELF_APPROVAL_FORBIDDEN separation-of-duties rule.
        const draftCreated = await engineSvc.createDocument(client, {
          ...docCreateParams,
          mode: 'draft',
        });
        const draftDoc = draftCreated.document || draftCreated;
        try {
          const appRes = await engineSvc.handleDiscountApproval(client, {
            documentId: draftDoc.id,
            action: 'approve',
            reason: normalized.discount.reason || 'Approved explicitly during booking checkout',
            actor,
            actorRole,
          });
          const approvedDoc = appRes.document || appRes;
          const issuedRes = await engineSvc.issueDraftDocument(client, {
            documentId: approvedDoc.id,
            expectedVersion: approvedDoc.version,
            issueDate,
            dueDate,
            actor,
            actorRole,
          });
          billingDoc = issuedRes.document || issuedRes;
          pendingDiscountApproval = false;
        } catch (approvalErr) {
          if (approvalErr && approvalErr.code === 'SELF_APPROVAL_FORBIDDEN') {
            pendingDiscountApproval = true;
            billingDoc = draftDoc;
            warnings.push('Separation-of-duties rule: a different authorized approver must approve this discount before issuing the bill and recording payment. Configure your role cap in Finance → Settings if instant discounts are intended.');
          } else {
            throw approvalErr;
          }
        }
      } else {
        // Save as draft pending approval instead of silently bypassing or failing booking!
        pendingDiscountApproval = true;
        warnings.push('Discount exceeds your auto-approval limit. A draft bill has been saved pending finance approval.');
        const draftCreated = await engineSvc.createDocument(client, {
          ...docCreateParams,
          mode: 'draft',
        });
        billingDoc = draftCreated.document || draftCreated;
      }
    } else if (
      err &&
      (err.code === 'SERIES_NOT_CONFIGURED' || err.code === 'BILLING_SERIES_MISSING' || err.code === 'NO_ACTIVE_SERIES') &&
      docMode === 'issue'
    ) {
      // If series is missing in dev/unconfigured BU, save draft explicitly with clear warning
      warnings.push(err.message || 'Billing series is not configured; saved as draft bill.');
      const draftCreated = await engineSvc.createDocument(client, {
        ...docCreateParams,
        mode: 'draft',
      });
      billingDoc = draftCreated.document || draftCreated;
      docMode = 'draft';
    } else {
      throw err;
    }
  }

  const finalAmount = round2(Number(billingDoc?.total_amount ?? 0));
  const discountAmount = round2(Number(billingDoc?.discount_amount ?? 0));
  const taxAmount = round2(
    Number(billingDoc?.cgst_amount ?? 0) + Number(billingDoc?.sgst_amount ?? 0) + Number(billingDoc?.igst_amount ?? 0)
  );

  let paymentRow = null;
  let reusedExistingPayment = false;
  let reusedCustomerCredit = false;
  let paidAmount = 0;
  let outstandingAmount = finalAmount;
  let paymentStatus = finalAmount === 0 ? 'paid' : 'unpaid';
  let settlementOutcome = finalAmount === 0 ? 'zero_value_settled' : 'unpaid';

  // If discount awaits approval or document is still draft, do NOT fabricate issued payment allocation
  if (pendingDiscountApproval) {
    settlementOutcome = 'pending_discount_approval';
    paymentStatus = 'unpaid';
    if (wantsPaymentRecord || wantsExistingAlloc) {
      warnings.push('Payment was not recorded because the discount requires approval before issuing the final bill.');
    }
  } else if (finalAmount === 0) {
    // Zero-value authorized purchase: NO fake payment receipt!
    settlementOutcome = 'zero_value_settled';
    paymentStatus = 'paid';
    paidAmount = 0;
    outstandingAmount = 0;
    if (wantsPaymentRecord || wantsExistingAlloc) {
      warnings.push('Net payable amount is ₹0. No payment receipt was created.');
    }
  } else if (wantsPaymentRecord) {
    const payAmt = normalized.settlement.mode === 'paid_full'
      ? finalAmount
      : round2(Number(normalized.settlement.amount || 0));

    if (!Number.isFinite(payAmt) || payAmt <= 0) {
      throw createCheckoutError('Payment amount must be greater than ₹0.', 400, 'INVALID_PAYMENT_AMOUNT');
    }
    if (payAmt > finalAmount + 0.001) {
      throw createCheckoutError(
        `Payment amount (₹${payAmt.toFixed(2)}) cannot exceed final bill amount (₹${finalAmount.toFixed(2)}).`,
        400,
        'PAYMENT_EXCEEDS_TOTAL'
      );
    }

    const receivingAccountId = normalized.settlement.receivingAccountId;
    if (!receivingAccountId) {
      throw createCheckoutError('Select an active receiving account for this payment.', 400, 'RECEIVING_ACCOUNT_REQUIRED');
    }
    const account = await repos.payments.findReceivingAccountById(receivingAccountId, client);
    if (!account || !account.is_active) {
      throw createCheckoutError('Selected receiving account was not found or is inactive.', 400, 'INVALID_RECEIVING_ACCOUNT');
    }
    if (String(account.business_unit_id) !== String(effBuId)) {
      throw createCheckoutError('Selected receiving account belongs to a different business unit.', 403, 'CROSS_BU_ACCOUNT_DENIED');
    }

    // Deterministic UUID idempotency key for payment derived from checkout idempotencyKey
    const payIdemKey = idempotencyKey
      ? uuidv5FromString(`cwp:checkout-pay:${idempotencyKey}`)
      : null;

    let insertedPayment = null;
    if (payIdemKey) {
      insertedPayment = await repos.payments.findPaymentByIdempotencyKey(payIdemKey, client);
    }
    if (!insertedPayment) {
      const receiptNumber = await repos.payments.allocateDocumentNumber({
        businessUnitId: effBuId,
        docType: 'receipt',
        paymentDate: normalized.settlement.paymentDate,
      }, client);

      insertedPayment = await repos.payments.insertPayment({
        businessUnitId: effBuId,
        receiptNumber,
        customerId: customer.id,
        bookingId: bookingId || null,
        amount: payAmt,
        paymentMode: normalized.settlement.paymentMode,
        receivingAccountId,
        paymentDate: normalized.settlement.paymentDate,
        referenceNo: normalized.settlement.referenceNo,
        verificationStatus: 'confirmed',
        collectedByStaffId: null,
        recordedBy: actor,
        notes: normalized.settlement.notes || 'Recorded during booking checkout',
        idempotencyKey: payIdemKey,
      }, client);

      await repos.payments.insertVerificationEvent({
        paymentId: insertedPayment.id,
        eventType: 'confirmed_by_admin',
        previousStatus: null,
        newStatus: 'confirmed',
        reason: 'Confirmed by admin during booking checkout',
        actor,
      }, client);

      await crSvc.projectPaymentReceipt(client, insertedPayment, actor).catch(() => null);
    }

    // Allocate payment strictly to the issued billing document (+ booking / contract reference)
    if (billingDoc && billingDoc.document_status === 'issued') {
      const allocIdemKey = idempotencyKey
        ? uuidv5FromString(`cwp:checkout-alloc:${idempotencyKey}`)
        : null;
      await crSvc.allocatePaymentToDocuments(client, {
        paymentId: insertedPayment.id,
        allocations: [{
          documentId: billingDoc.id,
          bookingId: bookingId || null,
          contractId: contractId || null,
          amount: payAmt,
        }],
        idempotencyKey: allocIdemKey,
        actor,
        scope,
      });
    } else if (bookingId) {
      await repos.payments.insertAllocation({
        paymentId: insertedPayment.id,
        bookingId,
        allocatedAmount: payAmt,
        allocatedBy: actor,
      }, client);
      await repos.payments.recalculateBookingPaymentSummary(bookingId, client);
    }

    paymentRow = insertedPayment;
    paidAmount = payAmt;
    outstandingAmount = Math.max(0, round2(finalAmount - paidAmount));
    paymentStatus = outstandingAmount <= 0.009 ? 'paid' : 'partial';
    settlementOutcome = outstandingAmount <= 0.009 ? 'settled' : 'partially_paid';
  } else if (normalized.settlement.mode === 'existing_payment') {
    const existingPaymentId = normalized.settlement.existingPaymentId;
    const pRes = await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [existingPaymentId]);
    const existingPay = pRes.rows[0];
    if (!existingPay) {
      throw createCheckoutError('Selected existing payment was not found.', 404, 'PAYMENT_NOT_FOUND');
    }
    if (String(existingPay.customer_id) !== String(customer.id)) {
      throw createCheckoutError('Cannot allocate a payment belonging to a different customer.', 403, 'CROSS_CUSTOMER_DENIED');
    }
    if (String(existingPay.business_unit_id) !== String(effBuId)) {
      throw createCheckoutError('Cannot allocate a payment belonging to a different business unit.', 403, 'CROSS_BU_DENIED');
    }
    if (existingPay.verification_status !== 'confirmed') {
      throw createCheckoutError('Only confirmed payments can be allocated during checkout.', 409, 'PAYMENT_NOT_CONFIRMED');
    }

    const effRes = await client.query(
      `SELECT COALESCE(unallocated_balance, 0)::numeric(12,2) AS unallocated_balance
       FROM public.v_payments_effective WHERE id = $1 LIMIT 1`,
      [existingPaymentId]
    );
    const availableBal = round2(Number(effRes.rows[0]?.unallocated_balance || 0));
    const allocAmt = normalized.settlement.amount
      ? round2(normalized.settlement.amount)
      : round2(Math.min(availableBal, finalAmount));

    if (allocAmt <= 0) {
      throw createCheckoutError('Selected payment has no available unallocated balance.', 409, 'INSUFFICIENT_UNALLOCATED_BALANCE');
    }
    if (allocAmt > availableBal + 0.001) {
      throw createCheckoutError(
        `Requested amount (₹${allocAmt.toFixed(2)}) exceeds available unallocated balance (₹${availableBal.toFixed(2)}).`,
        409,
        'INSUFFICIENT_UNALLOCATED_BALANCE'
      );
    }
    if (allocAmt > finalAmount + 0.001) {
      throw createCheckoutError(
        `Allocation amount (₹${allocAmt.toFixed(2)}) cannot exceed final bill amount (₹${finalAmount.toFixed(2)}).`,
        400,
        'PAYMENT_EXCEEDS_TOTAL'
      );
    }

    if (billingDoc && billingDoc.document_status === 'issued') {
      await crSvc.allocatePaymentToDocuments(client, {
        paymentId: existingPay.id,
        allocations: [{
          documentId: billingDoc.id,
          bookingId: bookingId || null,
          contractId: contractId || null,
          amount: allocAmt,
        }],
        idempotencyKey: idempotencyKey ? uuidv5FromString(`cwp:checkout-exist-alloc:${idempotencyKey}`) : null,
        actor,
        scope,
      });
    } else if (bookingId) {
      await repos.payments.insertAllocation({
        paymentId: existingPay.id,
        bookingId,
        allocatedAmount: allocAmt,
        allocatedBy: actor,
      }, client);
      await repos.payments.recalculateBookingPaymentSummary(bookingId, client);
    }

    paymentRow = existingPay;
    reusedExistingPayment = true;
    paidAmount = allocAmt;
    outstandingAmount = Math.max(0, round2(finalAmount - paidAmount));
    paymentStatus = outstandingAmount <= 0.009 ? 'paid' : 'partial';
    settlementOutcome = outstandingAmount <= 0.009 ? 'settled' : 'partially_paid';
  } else if (normalized.settlement.mode === 'customer_credit') {
    if (!billingDoc || billingDoc.document_status !== 'issued') {
      throw createCheckoutError(
        'Customer credit can only be applied to an issued billing document.',
        409,
        'ISSUED_DOCUMENT_REQUIRED'
      );
    }
    const creditBalanceId = normalized.settlement.creditBalanceId;
    const cRes = await client.query(`SELECT * FROM public.customer_credit_balances WHERE id = $1 LIMIT 1`, [creditBalanceId]);
    const pool = cRes.rows[0];
    if (!pool) {
      throw createCheckoutError('Selected customer credit pool was not found.', 404, 'CREDIT_NOT_FOUND');
    }
    const availCredit = round2(Number(pool.remaining_unapplied_credit || 0));
    const applyAmt = normalized.settlement.amount
      ? round2(normalized.settlement.amount)
      : round2(Math.min(availCredit, finalAmount));

    await crSvc.applyCreditToOtherDoc(client, {
      creditId: creditBalanceId,
      targetDocumentId: billingDoc.id,
      amount: applyAmt,
      idempotencyKey: idempotencyKey ? uuidv5FromString(`cwp:checkout-credit:${idempotencyKey}`) : null,
      actor,
    });

    reusedCustomerCredit = true;
    paidAmount = applyAmt;
    outstandingAmount = Math.max(0, round2(finalAmount - paidAmount));
    paymentStatus = outstandingAmount <= 0.009 ? 'paid' : 'partial';
    settlementOutcome = outstandingAmount <= 0.009 ? 'settled' : 'partially_paid';
  }

  // 3. Synchronize booking totals & payment summary when bookingId is present
  if (bookingId) {
    await client.query(
      `UPDATE public.bookings
       SET total_amount = $2,
           paid_amount = $3,
           due_amount = $4,
           payment_status = $5,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [bookingId, finalAmount, paidAmount, outstandingAmount, paymentStatus]
    );

    // Enrich immutable purchase_snapshot with commercial checkout details
    await client.query(
      `UPDATE public.purchase_snapshots
       SET base_price = $2,
           discount_amount = $3,
           final_price = $4,
           pricing_snapshot = COALESCE(pricing_snapshot, '{}'::jsonb) || $5::jsonb
       WHERE sale_reference = $1`,
      [
        `BOOKING:${bookingId}`,
        subtotal,
        discountAmount,
        finalAmount,
        JSON.stringify({
          checkout: {
            originalAmount: subtotal,
            discountType: normalized.discount.type,
            discountValue: normalized.discount.value,
            discountAmount,
            discountReason: normalized.discount.reason,
            discountApprovalStatus: pendingDiscountApproval ? 'pending_approval' : (hasDiscount ? 'approved' : 'not_required'),
            taxAmount,
            finalAmount,
            paidAmount,
            outstandingAmount,
            paymentStatus,
            settlementMode: normalized.settlement.mode,
            billingDocumentId: billingDoc?.id || null,
            billingDocumentNumber: billingDoc?.document_number || null,
            paymentId: paymentRow?.id || null,
            receiptNumber: paymentRow?.receipt_number || null,
            reusedExistingPayment,
            reusedCustomerCredit,
            actor,
            settledAt: new Date().toISOString(),
          },
        }),
      ]
    ).catch(() => null);
  }

  // Re-fetch updated billing document header for accurate response
  let finalDoc = billingDoc;
  if (billingDoc?.id) {
    const refreshed = await client.query(`SELECT * FROM public.billing_documents WHERE id = $1 LIMIT 1`, [billingDoc.id]);
    if (refreshed.rows[0]) finalDoc = refreshed.rows[0];
  }

  return {
    status: settlementOutcome,
    subtotal,
    discountType: normalized.discount.type,
    discountValue: normalized.discount.value,
    discountAmount,
    discountReason: normalized.discount.reason,
    discountApprovalStatus: pendingDiscountApproval ? 'pending_approval' : (hasDiscount ? 'approved' : 'not_required'),
    taxAmount,
    finalAmount,
    paidAmount,
    outstandingAmount,
    paymentStatus,
    reusedExistingPayment,
    reusedCustomerCredit,
    billingDocument: finalDoc ? {
      id: finalDoc.id,
      documentNumber: finalDoc.document_number || null,
      docType: finalDoc.doc_type,
      documentStatus: finalDoc.document_status,
      settlementStatus: finalDoc.settlement_status,
      totalAmount: Number(finalDoc.total_amount ?? finalAmount),
      outstandingBalance: Number(finalDoc.outstanding_balance ?? outstandingAmount),
    } : null,
    payment: paymentRow ? {
      id: paymentRow.id,
      receiptNumber: paymentRow.receipt_number || null,
      amount: Number(paidAmount),
      paymentMode: paymentRow.payment_mode,
      receivingAccountId: paymentRow.receiving_account_id,
      paymentDate: paymentRow.payment_date,
      referenceNo: paymentRow.reference_no || null,
    } : null,
    warnings,
  };
}

/**
 * Generates a deterministic RFC-4122-shaped UUID from any string seed for idempotency keys.
 */
function uuidv5FromString(seed) {
  const hash = crypto.createHash('sha256').update(String(seed)).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Settles multiple created bookings/contracts with ONE single payment & ONE receipt,
 * allocating deterministically across all issued billing documents (no duplicate receipts).
 */
async function settleConsolidatedMultiItemCheckout({
  customer,
  businessUnitId,
  items = [], // [{ bookingId, contractId, billingDocumentId, finalAmount }]
  checkoutInput = null,
  actor = 'admin',
  scope = null,
  idempotencyKey = null,
  repos = defaultRepos,
  db = defaultDb,
}) {
  const normalized = normalizeCheckoutInput(checkoutInput);
  if (!normalized || normalized.settlement.mode === 'pay_later') {
    return null;
  }
  const effBuId = businessUnitId || customer?.business_unit_id || null;
  if (!effBuId) {
    throw createCheckoutError('Customer must belong to a business unit for payment settlement.', 409, 'BUSINESS_UNIT_REQUIRED');
  }
  const eligible = (items || []).filter((it) => it && it.billingDocumentId && Number(it.finalAmount || 0) > 0);
  if (eligible.length === 0) {
    return { status: 'no_eligible_documents', totalPaidAmount: 0, payment: null, allocations: [] };
  }

  const totalDue = round2(eligible.reduce((s, it) => s + Number(it.finalAmount || 0), 0));
  const mode = normalized.settlement.mode;
  const targetPayAmount = mode === 'paid_full'
    ? totalDue
    : round2(Number(normalized.settlement.amount || 0));

  if (!Number.isFinite(targetPayAmount) || targetPayAmount <= 0) {
    throw createCheckoutError('Payment amount must be greater than ₹0.', 400, 'INVALID_PAYMENT_AMOUNT');
  }
  if (targetPayAmount > totalDue + 0.001) {
    throw createCheckoutError(
      `Payment amount (₹${targetPayAmount.toFixed(2)}) cannot exceed combined payable amount (₹${totalDue.toFixed(2)}).`,
      400,
      'PAYMENT_EXCEEDS_TOTAL'
    );
  }

  if (mode === 'paid_full' || mode === 'partial') {
    if (!hasPerm(scope, 'finance.payment.record') || !hasPerm(scope, 'finance.payment.allocate')) {
      throw createCheckoutError('Insufficient permission to record and allocate payments.', 403, 'PAYMENT_RECORD_FORBIDDEN');
    }
  } else if (mode === 'existing_payment' && !hasPerm(scope, 'finance.payment.allocate')) {
    throw createCheckoutError('Insufficient permission to allocate existing payments.', 403, 'PAYMENT_ALLOCATE_FORBIDDEN');
  }

  const crSvc = createCreditAndRefundService({ db, repos });

  return db.withTransaction(async (client) => {
    let paymentRow = null;
    let reusedExistingPayment = false;

    if (mode === 'existing_payment') {
      const pRes = await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [normalized.settlement.existingPaymentId]);
      paymentRow = pRes.rows[0];
      if (!paymentRow) throw createCheckoutError('Existing payment not found.', 404, 'PAYMENT_NOT_FOUND');
      if (String(paymentRow.customer_id) !== String(customer.id)) throw createCheckoutError('Cross-customer payment denied.', 403, 'CROSS_CUSTOMER_DENIED');
      if (String(paymentRow.business_unit_id) !== String(effBuId)) throw createCheckoutError('Cross-BU payment denied.', 403, 'CROSS_BU_DENIED');
      reusedExistingPayment = true;
    } else {
      const raId = normalized.settlement.receivingAccountId;
      if (!raId) throw createCheckoutError('Receiving account is required.', 400, 'RECEIVING_ACCOUNT_REQUIRED');
      const account = await repos.payments.findReceivingAccountById(raId, client);
      if (!account || !account.is_active) throw createCheckoutError('Active receiving account not found.', 400, 'INVALID_RECEIVING_ACCOUNT');
      if (String(account.business_unit_id) !== String(effBuId)) throw createCheckoutError('Cross-BU receiving account denied.', 403, 'CROSS_BU_ACCOUNT_DENIED');

      const payIdemKey = idempotencyKey ? uuidv5FromString(`cwp:multi-checkout-pay:${idempotencyKey}`) : null;
      if (payIdemKey) {
        paymentRow = await repos.payments.findPaymentByIdempotencyKey(payIdemKey, client);
      }
      if (!paymentRow) {
        const receiptNumber = await repos.payments.allocateDocumentNumber({
          businessUnitId: effBuId,
          docType: 'receipt',
          paymentDate: normalized.settlement.paymentDate,
        }, client);
        paymentRow = await repos.payments.insertPayment({
          businessUnitId: effBuId,
          receiptNumber,
          customerId: customer.id,
          bookingId: null,
          amount: targetPayAmount,
          paymentMode: normalized.settlement.paymentMode,
          receivingAccountId: raId,
          paymentDate: normalized.settlement.paymentDate,
          referenceNo: normalized.settlement.referenceNo,
          verificationStatus: 'confirmed',
          collectedByStaffId: null,
          recordedBy: actor,
          notes: normalized.settlement.notes || `Consolidated payment covering ${eligible.length} bookings`,
          idempotencyKey: payIdemKey,
        }, client);
        await repos.payments.insertVerificationEvent({
          paymentId: paymentRow.id,
          eventType: 'confirmed_by_admin',
          previousStatus: null,
          newStatus: 'confirmed',
          reason: 'Confirmed during multi-item onboarding checkout',
          actor,
        }, client);
        await crSvc.projectPaymentReceipt(client, paymentRow, actor).catch(() => null);
      }
    }

    // Build deterministic allocations across each issued billing document
    let remaining = targetPayAmount;
    const allocations = [];
    for (const it of eligible) {
      if (remaining <= 0.001) break;
      const allocAmt = round2(Math.min(remaining, Number(it.finalAmount)));
      if (allocAmt > 0) {
        allocations.push({
          documentId: it.billingDocumentId,
          bookingId: it.bookingId || null,
          contractId: it.contractId || null,
          amount: allocAmt,
        });
        remaining = round2(remaining - allocAmt);
      }
    }

    const totalAllocated = round2(allocations.reduce((s, a) => s + a.amount, 0));
    if (allocations.length > 0) {
      const allocIdemKey = idempotencyKey ? uuidv5FromString(`cwp:multi-checkout-alloc:${idempotencyKey}`) : null;
      await crSvc.allocatePaymentToDocuments(client, {
        paymentId: paymentRow.id,
        allocations,
        idempotencyKey: allocIdemKey,
        actor,
        scope,
      });
    }

    return {
      status: totalAllocated >= totalDue - 0.009 ? 'settled' : 'partially_paid',
      totalFinalAmount: totalDue,
      totalPaidAmount: totalAllocated,
      totalOutstandingAmount: Math.max(0, round2(totalDue - totalAllocated)),
      reusedExistingPayment,
      payment: {
        id: paymentRow.id,
        receiptNumber: paymentRow.receipt_number,
        amount: targetPayAmount,
        paymentMode: paymentRow.payment_mode,
        receivingAccountId: paymentRow.receiving_account_id,
        paymentDate: paymentRow.payment_date,
        referenceNo: paymentRow.reference_no || null,
      },
      allocations,
    };
  });
}

module.exports = {
  VALID_DISCOUNT_TYPES,
  VALID_SETTLEMENT_MODES,
  VALID_PAYMENT_MODES,
  ALLOWED_CHECKOUT_DOC_TYPES,
  createCheckoutError,
  normalizeCheckoutInput,
  computeCheckoutPricing,
  getCheckoutContext,
  settleBookingCheckoutInTransaction,
  settleConsolidatedMultiItemCheckout,
  uuidv5FromString,
};
