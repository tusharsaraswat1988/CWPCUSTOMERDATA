import React, { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppIcon, DatePicker, Input, Select, StatusBadge } from './ui';
import { formatCurrency, formatIstDate, restRequest } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';

const DISCOUNT_TYPE_OPTIONS = [
  { value: 'none', label: 'No discount' },
  { value: 'percent', label: 'Percentage (%)' },
  { value: 'fixed', label: 'Fixed amount (₹)' },
];

const PAYMENT_MODE_OPTIONS = [
  { value: 'upi', label: 'UPI' },
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank Transfer / NEFT / IMPS' },
  { value: 'netbanking', label: 'Netbanking' },
  { value: 'online', label: 'Online' },
];

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

export function createDefaultCheckoutState() {
  return {
    discountType: 'none',
    discountValue: '',
    discountReason: '',
    approveDiscountNow: false,
    settlementMode: 'pay_later', // 'pay_later' | 'paid_full' | 'partial' | 'existing_payment' | 'customer_credit'
    paymentAmount: '',
    paymentMode: 'upi',
    receivingAccountId: '',
    paymentDate: formatIstDate(),
    referenceNo: '',
    paymentNotes: '',
    existingPaymentId: '',
    creditBalanceId: '',
  };
}

export function computeCheckoutClientEstimate(state, baseAmount = 0, addonsTotal = 0) {
  const subtotal = round2(Math.max(0, Number(baseAmount || 0) + Number(addonsTotal || 0)));
  const discType = state?.discountType || 'none';
  const discValRaw = discType === 'none' ? 0 : Number(state?.discountValue || 0);
  const discVal = Number.isFinite(discValRaw) && discValRaw > 0 ? discValRaw : 0;

  let discountAmount = 0;
  if (discType === 'percent' && discVal > 0) {
    discountAmount = round2(subtotal * Math.min(100, discVal) / 100);
  } else if (discType === 'fixed' && discVal > 0) {
    discountAmount = round2(Math.min(subtotal, discVal));
  }
  const finalAmount = Math.max(0, round2(subtotal - discountAmount));
  return { subtotal, discountAmount, taxAmount: 0, finalAmount };
}

export function validateCheckoutState(state, baseAmount = 0, addonsTotal = 0, checkoutContext = null) {
  if (!state) return null;
  const subtotal = round2(Math.max(0, Number(baseAmount || 0) + Number(addonsTotal || 0)));
  const discType = state.discountType || 'none';
  const discVal = discType === 'none' ? 0 : Number(state.discountValue);

  if (discType !== 'none') {
    if (!Number.isFinite(discVal) || discVal < 0) {
      return 'Discount value cannot be negative.';
    }
    if (discType === 'percent' && discVal > 100) {
      return 'Percentage discount cannot exceed 100%.';
    }
    if (discType === 'fixed' && discVal > subtotal + 0.001) {
      return `Fixed discount cannot exceed subtotal (${formatCurrency(subtotal)}).`;
    }
    if (discVal > 0 && !String(state.discountReason || '').trim()) {
      return 'Enter a reason for applying a manual discount.';
    }
  }

  const est = computeCheckoutClientEstimate(state, baseAmount, addonsTotal);
  const mode = state.settlementMode || 'pay_later';

  if (est.finalAmount === 0) return null;

  if (mode === 'paid_full' || mode === 'partial') {
    if (checkoutContext && checkoutContext.permissions && !checkoutContext.permissions.canRecordPayment) {
      return 'Your role does not have permission to record payments. Choose "Pay later" instead.';
    }
    if (!state.receivingAccountId) {
      return 'Select a receiving account for this payment.';
    }
    if (mode === 'partial') {
      const amt = Number(state.paymentAmount);
      if (!Number.isFinite(amt) || amt <= 0) {
        return 'Enter the partial / advance amount received.';
      }
      if (amt > est.finalAmount + 0.001) {
        return `Partial amount cannot exceed final payable (${formatCurrency(est.finalAmount)}).`;
      }
    }
  }

  if (mode === 'existing_payment') {
    if (!state.existingPaymentId) return 'Select an existing confirmed payment to allocate.';
    const amt = Number(state.paymentAmount);
    if (state.paymentAmount !== '' && (!Number.isFinite(amt) || amt <= 0)) {
      return 'Allocation amount must be greater than ₹0.';
    }
  }

  if (mode === 'customer_credit') {
    if (!state.creditBalanceId) return 'Select a customer credit balance to apply.';
    const amt = Number(state.paymentAmount);
    if (state.paymentAmount !== '' && (!Number.isFinite(amt) || amt <= 0)) {
      return 'Credit amount to apply must be greater than ₹0.';
    }
  }

  return null;
}

export function buildCheckoutPayload(state, { skipAutoStatutory = false, docType = 'standard_service_bill' } = {}) {
  if (!state) return undefined;
  const discType = state.discountType || 'none';
  const discVal = discType === 'none' ? 0 : Number(state.discountValue || 0);
  const mode = state.settlementMode || 'pay_later';

  return {
    discount: {
      type: discType,
      value: Number.isFinite(discVal) && discVal >= 0 ? round2(discVal) : 0,
      reason: discType !== 'none' && discVal > 0 ? String(state.discountReason || '').trim() : undefined,
      approveNow: Boolean(state.approveDiscountNow),
    },
    settlement: {
      mode,
      amount: (mode === 'partial' || mode === 'existing_payment' || mode === 'customer_credit') && state.paymentAmount !== ''
        ? round2(Number(state.paymentAmount))
        : undefined,
      paymentMode: mode === 'paid_full' || mode === 'partial' ? (state.paymentMode || 'upi') : undefined,
      receivingAccountId: mode === 'paid_full' || mode === 'partial' ? (state.receivingAccountId || undefined) : undefined,
      paymentDate: mode === 'paid_full' || mode === 'partial' ? (state.paymentDate || formatIstDate()) : undefined,
      referenceNo: mode === 'paid_full' || mode === 'partial' ? (String(state.referenceNo || '').trim() || undefined) : undefined,
      notes: mode === 'paid_full' || mode === 'partial' ? (String(state.paymentNotes || '').trim() || undefined) : undefined,
      existingPaymentId: mode === 'existing_payment' ? (state.existingPaymentId || undefined) : undefined,
      creditBalanceId: mode === 'customer_credit' ? (state.creditBalanceId || undefined) : undefined,
    },
    billing: {
      docType,
      issueNow: true,
      skipAutoStatutory,
    },
  };
}

export function getCheckoutConfirmLabel(state, baseAmount = 0, addonsTotal = 0) {
  const est = computeCheckoutClientEstimate(state, baseAmount, addonsTotal);
  if (est.finalAmount === 0) return 'Confirm Zero-Value Booking';
  const mode = state?.settlementMode || 'pay_later';
  if (mode === 'paid_full' || mode === 'partial') return 'Confirm Booking & Record Payment';
  if (mode === 'existing_payment') return 'Confirm Booking & Allocate Payment';
  if (mode === 'customer_credit') return 'Confirm Booking & Apply Credit';
  return 'Confirm Booking & Generate Bill';
}

/**
 * Reusable compact Booking Pricing & Payment Checkout Section.
 * Mounts inline inside existing booking dialogs / final review steps.
 */
export function BookingCheckoutSection({
  value,
  onChange,
  customerId = '',
  businessUnitId = '',
  serviceLabel = '',
  assetLabel = '',
  baseAmount = 0,
  addonsTotal = 0,
  docType = 'standard_service_bill',
  onContextLoaded = null,
}) {
  const { hasPermission } = useAuth();
  const state = value || createDefaultCheckoutState();

  const update = (patch) => onChange?.({ ...state, ...patch });

  // Fetch live receiving accounts, unallocated payments, credits, policy & permissions
  const contextQuery = useQuery({
    queryKey: ['booking-checkout-context', customerId || 'none', businessUnitId || 'none'],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (customerId) qs.set('customerId', customerId);
      if (businessUnitId) qs.set('businessUnitId', businessUnitId);
      return restRequest(`/api/v1/bookings/checkout-context?${qs.toString()}`);
    },
    enabled: Boolean(customerId || businessUnitId),
    staleTime: 15_000,
  });

  const ctx = contextQuery.data || null;
  useEffect(() => {
    if (ctx && onContextLoaded) onContextLoaded(ctx);
  }, [ctx, onContextLoaded]);

  const perms = ctx?.permissions || {
    canApplyDiscount: hasPermission('finance.discount.apply') || hasPermission('finance.discount.approve'),
    canApproveDiscount: hasPermission('finance.discount.approve'),
    canRecordPayment: hasPermission('finance.payment.record'),
    canAllocatePayment: hasPermission('finance.payment.allocate'),
  };

  const receivingAccounts = useMemo(() => {
    const raw = Array.isArray(ctx?.receivingAccounts) ? ctx.receivingAccounts : [];
    return raw.filter((a) => a.is_active !== false);
  }, [ctx?.receivingAccounts]);

  const matchingAccounts = useMemo(() => {
    const mode = String(state.paymentMode || '').toLowerCase();
    if (mode === 'cash') {
      const cash = receivingAccounts.filter((a) => String(a.account_type || '').toLowerCase() === 'cash');
      return cash.length > 0 ? cash : receivingAccounts;
    }
    if (mode === 'upi') {
      const upi = receivingAccounts.filter((a) => String(a.account_type || '').toLowerCase() === 'upi');
      return upi.length > 0 ? upi : receivingAccounts;
    }
    if (mode === 'bank_transfer' || mode === 'netbanking') {
      const bank = receivingAccounts.filter((a) => String(a.account_type || '').toLowerCase() === 'bank');
      return bank.length > 0 ? bank : receivingAccounts;
    }
    return receivingAccounts;
  }, [receivingAccounts, state.paymentMode]);

  // Auto-select default matching account when switching payment mode or opening
  useEffect(() => {
    if (!['paid_full', 'partial'].includes(state.settlementMode)) return;
    if (matchingAccounts.length === 0) return;
    const stillValid = state.receivingAccountId && matchingAccounts.some((a) => String(a.id) === String(state.receivingAccountId));
    if (!stillValid) {
      const preferred = matchingAccounts.find((a) => a.is_default) || matchingAccounts[0];
      if (preferred?.id) update({ receivingAccountId: preferred.id });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.settlementMode, state.paymentMode, matchingAccounts.length]);

  const unallocatedPayments = Array.isArray(ctx?.unallocatedPayments) ? ctx.unallocatedPayments : [];
  const customerCredits = Array.isArray(ctx?.customerCredits) ? ctx.customerCredits : [];

  const subtotal = round2(Math.max(0, Number(baseAmount || 0) + Number(addonsTotal || 0)));
  const discType = state.discountType || 'none';
  const discVal = discType === 'none' ? 0 : Number(state.discountValue || 0);
  const clientEst = useMemo(
    () => computeCheckoutClientEstimate(state, baseAmount, addonsTotal),
    [state.discountType, state.discountValue, baseAmount, addonsTotal]
  );

  // Server-authoritative preview (debounced by React Query key)
  const validDiscForPreview = discType === 'none'
    || (Number.isFinite(discVal) && discVal >= 0
      && (discType !== 'percent' || discVal <= 100)
      && (discType !== 'fixed' || discVal <= subtotal + 0.001));

  const previewQuery = useQuery({
    queryKey: ['booking-checkout-preview', customerId, businessUnitId, subtotal, discType, discVal, docType],
    queryFn: () =>
      restRequest('/api/v1/bookings/checkout-preview', {
        method: 'POST',
        body: {
          customerId: customerId || undefined,
          businessUnitId: businessUnitId || undefined,
          baseAmount: Number(baseAmount || 0),
          addonsTotal: Number(addonsTotal || 0),
          description: serviceLabel || 'Service Booking',
          docType,
          discount: { type: discType, value: discType === 'none' ? 0 : discVal },
        },
      }),
    enabled: Boolean(subtotal > 0 && validDiscForPreview),
    staleTime: 10_000,
    retry: false,
  });

  const serverPricing = previewQuery.data?.pricing || null;
  const effSubtotal = serverPricing ? Number(serverPricing.subtotal ?? subtotal) : clientEst.subtotal;
  const effDiscount = serverPricing ? Number(serverPricing.discountAmount ?? clientEst.discountAmount) : clientEst.discountAmount;
  const effCgst = serverPricing ? Number(serverPricing.cgstAmount || 0) : 0;
  const effSgst = serverPricing ? Number(serverPricing.sgstAmount || 0) : 0;
  const effIgst = serverPricing ? Number(serverPricing.igstAmount || 0) : 0;
  const effTax = round2(effCgst + effSgst + effIgst);
  const effFinal = serverPricing ? Number(serverPricing.totalAmount ?? clientEst.finalAmount) : clientEst.finalAmount;
  const discountApprovalStatus = previewQuery.data?.discountApprovalStatus || 'not_required';
  const discountPolicyConfigured = previewQuery.data?.discountPolicyConfigured ?? ctx?.discountPolicy?.configured ?? false;
  const roleCapPct = previewQuery.data?.roleCapPct ?? ctx?.discountPolicy?.roleCapPct ?? 0;

  const isZeroValue = effFinal <= 0.001;
  const mode = isZeroValue ? 'pay_later' : (state.settlementMode || 'pay_later');

  const paidPreview = useMemo(() => {
    if (isZeroValue || mode === 'pay_later') return 0;
    if (mode === 'paid_full') return effFinal;
    if (mode === 'partial' || mode === 'existing_payment' || mode === 'customer_credit') {
      const a = Number(state.paymentAmount || 0);
      return Number.isFinite(a) && a > 0 ? Math.min(effFinal, round2(a)) : 0;
    }
    return 0;
  }, [isZeroValue, mode, effFinal, state.paymentAmount]);

  const outstandingPreview = Math.max(0, round2(effFinal - paidPreview));

  const discountError = (() => {
    if (discType === 'none') return '';
    if (state.discountValue === '' || state.discountValue === null) return '';
    const v = Number(state.discountValue);
    if (!Number.isFinite(v) || v < 0) return 'Discount cannot be negative.';
    if (discType === 'percent' && v > 100) return 'Percentage cannot exceed 100%.';
    if (discType === 'fixed' && v > effSubtotal + 0.001) return `Fixed discount cannot exceed ${formatCurrency(effSubtotal)}.`;
    return '';
  })();

  const selectedExistingPay = unallocatedPayments.find((p) => String(p.id) === String(state.existingPaymentId)) || null;
  const selectedCredit = customerCredits.find((c) => String(c.id) === String(state.creditBalanceId)) || null;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden text-xs">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700">
        <div className="flex items-center gap-1.5 min-w-0">
          <AppIcon name="receipt_long" size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">Pricing &amp; Payment Checkout</span>
        </div>
        <StatusBadge
          label={isZeroValue ? 'Zero-Value' : (mode === 'paid_full' || outstandingPreview === 0 ? 'Paid' : (paidPreview > 0 ? 'Partial' : 'Unpaid'))}
          tone={isZeroValue || outstandingPreview === 0 ? 'success' : (paidPreview > 0 ? 'warning' : 'neutral')}
        />
      </div>

      <div className="p-3 space-y-3">
        {/* Selected item summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pb-2 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0">
            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{serviceLabel || 'Selected Service / Package'}</p>
            {assetLabel && <p className="text-slate-500 dark:text-slate-400 truncate">{assetLabel}</p>}
          </div>
          <div className="text-right tabular-nums shrink-0">
            <p className="text-slate-500 dark:text-slate-400">Catalogue: <span className="font-semibold text-slate-800 dark:text-slate-200">{formatCurrency(baseAmount)}</span></p>
            {Number(addonsTotal || 0) > 0 && (
              <p className="text-slate-500 dark:text-slate-400">Add-ons: <span className="font-medium text-slate-800 dark:text-slate-200">{formatCurrency(addonsTotal)}</span></p>
            )}
          </div>
        </div>

        {/* Discount Row */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700 dark:text-slate-300 text-[11px] uppercase tracking-wider">Discount</span>
            {!perms.canApplyDiscount && (
              <span className="text-[11px] text-amber-700 dark:text-amber-400">Read-only (no discount permission)</span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <div className="sm:col-span-4">
              <Select
                label="Type"
                value={discType}
                disabled={!perms.canApplyDiscount}
                onChange={(e) => {
                  const nextType = e.target.value;
                  update({
                    discountType: nextType,
                    discountValue: nextType === 'none' ? '' : state.discountValue,
                    discountReason: nextType === 'none' ? '' : state.discountReason,
                  });
                }}
                options={DISCOUNT_TYPE_OPTIONS}
              />
            </div>
            {discType !== 'none' && (
              <>
                <div className="sm:col-span-3">
                  <Input
                    label={discType === 'percent' ? 'Percent (%)' : 'Amount (₹)'}
                    type="number"
                    min="0"
                    max={discType === 'percent' ? '100' : String(effSubtotal)}
                    step="0.01"
                    disabled={!perms.canApplyDiscount}
                    placeholder={discType === 'percent' ? 'e.g. 10' : 'e.g. 250'}
                    value={state.discountValue}
                    onChange={(e) => update({ discountValue: e.target.value })}
                  />
                </div>
                <div className="sm:col-span-5">
                  <Input
                    label="Audit Reason"
                    required={discVal > 0}
                    disabled={!perms.canApplyDiscount}
                    placeholder="e.g. Phone negotiation, repeat customer"
                    value={state.discountReason}
                    onChange={(e) => update({ discountReason: e.target.value })}
                  />
                </div>
              </>
            )}
          </div>
          {discountError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400 flex items-center gap-1">
              <AppIcon name="error" size={13} />
              <span>{discountError}</span>
            </p>
          )}
          {!discountError && effDiscount > 0 && discountApprovalStatus === 'pending_approval' && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 px-2.5 py-2 text-[11px] text-amber-900 dark:text-amber-200 space-y-1.5">
              <div className="flex items-start gap-1.5">
                <AppIcon name="approval" size={14} className="shrink-0 mt-0.5" />
                <span>
                  {discountPolicyConfigured
                    ? <>Discount exceeds your auto-approval limit ({roleCapPct}%).</>
                    : <>Discount approval policy is not configured for this business unit (fail-closed).</>
                  }{' '}
                  {state.approveDiscountNow
                    ? <>You are explicitly approving &amp; issuing this discount now (audit-logged).</>
                    : <>Booking will save a <strong>draft bill pending finance approval</strong>; payment will not be recorded until approved.</>
                  }
                </span>
              </div>
              {perms.canApproveDiscount && (
                <label className="flex items-center gap-2 pt-0.5 cursor-pointer font-semibold text-amber-950 dark:text-amber-100">
                  <input
                    type="checkbox"
                    checked={Boolean(state.approveDiscountNow)}
                    onChange={(e) => update({ approveDiscountNow: e.target.checked })}
                    className="rounded border-amber-400"
                  />
                  Approve this discount now &amp; issue bill immediately
                </label>
              )}
            </div>
          )}
        </div>

        {/* Payment Settlement Section */}
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700 dark:text-slate-300 text-[11px] uppercase tracking-wider">Payment Settlement</span>
            {!isZeroValue && !perms.canRecordPayment && !perms.canAllocatePayment && (
              <span className="text-[11px] text-amber-700 dark:text-amber-400">Pay later only (no payment permission)</span>
            )}
          </div>

          {isZeroValue ? (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 px-2.5 py-2 text-[11px] text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
              <AppIcon name="check_circle" size={15} className="shrink-0" />
              <span>Net payable is <strong>₹0</strong> after authorized discount. No payment receipt will be created.</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                {[
                  { id: 'pay_later', label: 'Pay later', desc: 'Bill unpaid (₹0 received)', disabled: false },
                  { id: 'paid_full', label: 'Already paid in full', desc: formatCurrency(effFinal), disabled: !perms.canRecordPayment },
                  { id: 'partial', label: 'Partial / Advance', desc: 'Enter amount received', disabled: !perms.canRecordPayment },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={opt.disabled}
                    onClick={() => update({
                      settlementMode: opt.id,
                      paymentAmount: opt.id === 'paid_full' ? String(effFinal) : (opt.id === 'pay_later' ? '' : state.paymentAmount),
                    })}
                    className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      mode === opt.id
                        ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/40 text-blue-900 dark:text-blue-100'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                    } ${opt.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <p className="font-semibold text-[11px]">{opt.label}</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">{opt.desc}</p>
                  </button>
                ))}
              </div>

              {(unallocatedPayments.length > 0 || customerCredits.length > 0) && perms.canAllocatePayment && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {unallocatedPayments.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const first = unallocatedPayments[0];
                        update({
                          settlementMode: 'existing_payment',
                          existingPaymentId: state.existingPaymentId || first.id,
                          paymentAmount: String(Math.min(Number(first.unallocated_balance || 0), effFinal)),
                        });
                      }}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                        mode === 'existing_payment'
                          ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <AppIcon name="link" size={13} />
                      Allocate existing payment ({unallocatedPayments.length})
                    </button>
                  )}
                  {customerCredits.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const first = customerCredits[0];
                        update({
                          settlementMode: 'customer_credit',
                          creditBalanceId: state.creditBalanceId || first.id,
                          paymentAmount: String(Math.min(Number(first.remaining_unapplied_credit || 0), effFinal)),
                        });
                      }}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                        mode === 'customer_credit'
                          ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <AppIcon name="account_balance_wallet" size={13} />
                      Apply customer credit ({customerCredits.length})
                    </button>
                  )}
                </div>
              )}

              {/* Conditional fields: Record new external payment */}
              {(mode === 'paid_full' || mode === 'partial') && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Input
                      label="Amount Received (₹)"
                      type="number"
                      min="0.01"
                      max={String(effFinal)}
                      step="0.01"
                      required
                      disabled={mode === 'paid_full'}
                      value={mode === 'paid_full' ? String(effFinal) : state.paymentAmount}
                      onChange={(e) => update({ paymentAmount: e.target.value })}
                    />
                    <Select
                      label="Payment Method"
                      value={state.paymentMode}
                      onChange={(e) => update({ paymentMode: e.target.value })}
                      options={PAYMENT_MODE_OPTIONS}
                    />
                    <Select
                      label="Receiving Account"
                      required
                      value={state.receivingAccountId}
                      onChange={(e) => update({ receivingAccountId: e.target.value })}
                      disabled={contextQuery.isLoading || matchingAccounts.length === 0}
                    >
                      <option value="">
                        {contextQuery.isLoading
                          ? 'Loading accounts...'
                          : matchingAccounts.length === 0
                          ? 'No active accounts configured'
                          : 'Select account...'}
                      </option>
                      {matchingAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} ({String(acc.account_type || '').toUpperCase()})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Input
                      label="Payment Date"
                      type="date"
                      value={state.paymentDate}
                      onChange={(e) => update({ paymentDate: e.target.value })}
                    />
                    <Input
                      label="UTR / Reference No."
                      placeholder="Optional transaction ref"
                      value={state.referenceNo}
                      onChange={(e) => update({ referenceNo: e.target.value })}
                    />
                    <Input
                      label="Remarks"
                      placeholder="Optional notes"
                      value={state.paymentNotes}
                      onChange={(e) => update({ paymentNotes: e.target.value })}
                    />
                  </div>
                </div>
              )}

              {/* Conditional fields: Allocate existing confirmed payment */}
              {mode === 'existing_payment' && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-2.5 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-2">
                    <Select
                      label="Existing Confirmed Payment"
                      required
                      value={state.existingPaymentId}
                      onChange={(e) => {
                        const chosen = unallocatedPayments.find((p) => String(p.id) === String(e.target.value));
                        update({
                          existingPaymentId: e.target.value,
                          paymentAmount: chosen ? String(Math.min(Number(chosen.unallocated_balance || 0), effFinal)) : '',
                        });
                      }}
                    >
                      <option value="">Select payment...</option>
                      {unallocatedPayments.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.receipt_number || 'Receipt'} · {formatCurrency(p.unallocated_balance)} available ({String(p.payment_mode || '').toUpperCase()})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Input
                    label="Allocate Amount (₹)"
                    type="number"
                    min="0.01"
                    max={selectedExistingPay ? String(Math.min(Number(selectedExistingPay.unallocated_balance || 0), effFinal)) : String(effFinal)}
                    step="0.01"
                    value={state.paymentAmount}
                    onChange={(e) => update({ paymentAmount: e.target.value })}
                  />
                </div>
              )}

              {/* Conditional fields: Apply customer credit */}
              {mode === 'customer_credit' && (
                <div className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20 p-2.5 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-2">
                    <Select
                      label="Customer Credit Pool"
                      required
                      value={state.creditBalanceId}
                      onChange={(e) => {
                        const chosen = customerCredits.find((c) => String(c.id) === String(e.target.value));
                        update({
                          creditBalanceId: e.target.value,
                          paymentAmount: chosen ? String(Math.min(Number(chosen.remaining_unapplied_credit || 0), effFinal)) : '',
                        });
                      }}
                    >
                      <option value="">Select credit balance...</option>
                      {customerCredits.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.source_document_number || 'Credit Note'} · {formatCurrency(c.remaining_unapplied_credit)} available
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Input
                    label="Apply Amount (₹)"
                    type="number"
                    min="0.01"
                    max={selectedCredit ? String(Math.min(Number(selectedCredit.remaining_unapplied_credit || 0), effFinal)) : String(effFinal)}
                    step="0.01"
                    value={state.paymentAmount}
                    onChange={(e) => update({ paymentAmount: e.target.value })}
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Final Summary Bar */}
        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-2.5 grid grid-cols-2 sm:grid-cols-5 gap-2 tabular-nums text-[11px]">
          <div>
            <p className="text-slate-500 dark:text-slate-400">Original</p>
            <p className="font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(effSubtotal)}</p>
          </div>
          <div>
            <p className="text-slate-500 dark:text-slate-400">Discount</p>
            <p className="font-semibold text-rose-700 dark:text-rose-400">{effDiscount > 0 ? `−${formatCurrency(effDiscount)}` : '₹0'}</p>
          </div>
          <div>
            <p className="text-slate-500 dark:text-slate-400">Tax</p>
            <p className="font-semibold text-slate-800 dark:text-slate-200">{effTax > 0 ? formatCurrency(effTax) : '₹0'}</p>
          </div>
          <div>
            <p className="text-slate-500 dark:text-slate-400">Final Bill</p>
            <p className="font-bold text-slate-950 dark:text-white">{formatCurrency(effFinal)}</p>
          </div>
          <div className="col-span-2 sm:col-span-1 border-t sm:border-t-0 sm:border-l border-slate-200 dark:border-slate-700 pt-1.5 sm:pt-0 sm:pl-2">
            <p className="text-slate-500 dark:text-slate-400">Paid / Due</p>
            <p className="font-semibold text-emerald-700 dark:text-emerald-400">
              {formatCurrency(paidPreview)}
              <span className="text-slate-400 font-normal"> / </span>
              <span className={outstandingPreview > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}>
                {formatCurrency(outstandingPreview)}
              </span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
