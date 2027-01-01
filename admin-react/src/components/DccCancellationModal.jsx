import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatCurrency } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { AppIcon, Button, Dialog, Input, StatusBadge, Textarea } from './ui';

const DECISION_META = {
  cancel_full: {
    key: 'A',
    title: 'Cancel the full bill',
    subtitle: 'Charge ₹0 for this cycle',
    icon: 'money_off',
  },
  charge_used: {
    key: 'B',
    title: 'Charge for work already done',
    subtitle: 'Based on completed cleanings in this package',
    icon: 'calculate',
  },
  custom_amount: {
    key: 'C',
    title: 'Enter a different final amount',
    subtitle: 'Enter the final total charge (not the discount or due)',
    icon: 'edit_note',
  },
  keep_bill: {
    key: 'D',
    title: 'Keep the existing bill unchanged',
    subtitle: 'No billing adjustment will be made right now',
    icon: 'receipt_long',
  },
  defer_review: {
    key: 'E',
    title: 'Stop cleaning now and review billing later',
    subtitle: 'Send this bill to Finance for manual settlement later',
    icon: 'pending_actions',
  },
};

const EMPTY_CHOICES = Object.freeze({});

const DECISION_ORDER = ['cancel_full', 'charge_used', 'custom_amount', 'keep_bill', 'defer_review'];

function formatDocLabel(doc) {
  if (!doc) return 'Bill';
  const typeLabel =
    doc.docType === 'advance_receipt'
      ? 'Advance Bill'
      : doc.docType === 'standard_service_bill'
        ? 'Service Bill'
        : doc.docType === 'tax_invoice'
          ? 'Tax Invoice'
          : doc.docType === 'bill_of_supply'
            ? 'Bill of Supply'
            : doc.docType === 'legacy_booking'
              ? 'Package Bill'
              : 'Bill';
  return `${doc.documentNumber || typeLabel} (${typeLabel})`;
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function computeLiveCalc(doc, choice) {
  const orig = round2(doc.originalAmount || 0);
  const net = round2(doc.netBillable ?? orig);
  const paid = round2(doc.alreadyPaid || 0);
  const priorCredits = round2((doc.alreadyCredited || 0) + (doc.externalCreditApplied || 0));
  const writtenOff = round2(doc.writtenOff || 0);

  let finalCharge = net;
  if (choice?.decision === 'cancel_full') {
    finalCharge = 0;
  } else if (choice?.decision === 'charge_used') {
    const edited = choice.finalChargeInput !== '' && choice.finalChargeInput !== undefined && choice.finalChargeInput !== null;
    finalCharge = edited ? Number(choice.finalChargeInput) : Number(doc.suggestedCharge ?? net);
  } else if (choice?.decision === 'custom_amount') {
    const raw = choice.finalChargeInput;
    finalCharge = raw === '' || raw === undefined || raw === null ? NaN : Number(raw);
  }

  const valid = Number.isFinite(finalCharge) && finalCharge >= 0 && finalCharge <= net + 0.001;
  const safeFinal = valid ? round2(finalCharge) : null;
  const adjustment = safeFinal !== null ? round2(Math.max(0, net - safeFinal)) : null;
  const settledValue = round2(paid + Number(doc.externalCreditApplied || 0));
  const remainingDue = safeFinal !== null ? round2(Math.max(0, safeFinal - settledValue)) : null;
  const excessPayment = safeFinal !== null ? round2(Math.max(0, paid - safeFinal)) : null;

  return {
    originalBill: orig,
    netBillable: net,
    alreadyPaid: paid,
    priorCredits,
    writtenOff,
    finalCharge: safeFinal,
    adjustment,
    remainingDue,
    excessPayment,
    valid,
    exceedsBill: Number.isFinite(finalCharge) && finalCharge > net + 0.001,
    negative: Number.isFinite(finalCharge) && finalCharge < 0,
  };
}

function DocumentSettlementCard({
  doc,
  choice,
  onChange,
  alreadyCancelled,
  isUpcomingRenewal = false,
  canEditSuggested = true,
}) {
  const allowedSet = new Set(doc.allowedDecisions || []);
  const restrictedByDecision = useMemo(() => {
    const map = new Map();
    for (const r of doc.restrictedDecisions || []) map.set(r.decision, r);
    return map;
  }, [doc.restrictedDecisions]);

  const calc = useMemo(() => computeLiveCalc(doc, choice), [doc, choice]);
  const selected = choice?.decision || '';

  const radioGroupId = `dcc-settle-${doc.id}`;
  const order = isUpcomingRenewal
    ? ['cancel_full', 'keep_bill', 'defer_review']
    : DECISION_ORDER;

  const handleRadioKeyDown = (e, idx) => {
    const enabled = order.filter((id) => allowedSet.has(id));
    if (enabled.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      const curPos = enabled.indexOf(order[idx]);
      const nextId = enabled[(curPos + 1) % enabled.length];
      onChange({
        decision: nextId,
        finalChargeInput: nextId === 'charge_used' ? String(doc.suggestedCharge ?? '') : nextId === 'custom_amount' ? (choice?.finalChargeInput ?? '') : '',
      });
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const curPos = enabled.indexOf(order[idx]);
      const prevId = enabled[(curPos - 1 + enabled.length) % enabled.length];
      onChange({
        decision: prevId,
        finalChargeInput: prevId === 'charge_used' ? String(doc.suggestedCharge ?? '') : prevId === 'custom_amount' ? (choice?.finalChargeInput ?? '') : '',
      });
    }
  };

  return (
    <section
      className={`rounded-xl border p-3.5 space-y-3 ${
        isUpcomingRenewal
          ? 'border-amber-200 bg-amber-50/40'
          : 'border-slate-200 bg-white'
      }`}
      aria-labelledby={`${radioGroupId}-heading`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id={`${radioGroupId}-heading`} className="text-xs font-semibold text-slate-900">
            {isUpcomingRenewal ? 'Upcoming Renewal Bill' : 'Current Cycle Bill'} — {formatDocLabel(doc)}
          </h3>
          {(doc.billingCycleStart || doc.billingCycleEnd) ? (
            <p className="text-[11px] text-slate-500">
              {doc.cycleNumber ? `Cycle #${doc.cycleNumber} · ` : ''}
              {doc.billingCycleStart ? formatIstDateDisplay(doc.billingCycleStart, { compact: true }) : ''}
              {doc.billingCycleEnd ? ` → ${formatIstDateDisplay(doc.billingCycleEnd, { compact: true })}` : ''}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          {doc.alreadyPaid > 0 ? <StatusBadge label={`Paid ${formatCurrency(doc.alreadyPaid)}`} tone="success" /> : <StatusBadge label="Unpaid" tone="neutral" />}
          {(doc.alreadyCredited || 0) > 0 ? <StatusBadge label={`Credited ${formatCurrency(doc.alreadyCredited)}`} tone="info" /> : null}
        </div>
      </div>

      {!isUpcomingRenewal ? (
        <p className="text-xs font-semibold text-slate-800">
          What should we charge the customer for this package?
        </p>
      ) : (
        <p className="text-xs font-medium text-amber-900">
          Choose how to handle this next-cycle renewal bill separately from the current package.
        </p>
      )}

      <div role="radiogroup" aria-labelledby={`${radioGroupId}-heading`} className="space-y-2">
        {order.map((decisionId, idx) => {
          const meta = DECISION_META[decisionId];
          const isAllowed = allowedSet.has(decisionId);
          const restriction = restrictedByDecision.get(decisionId);
          const isChecked = selected === decisionId;
          const labelTitle =
            decisionId === 'defer_review' && alreadyCancelled
              ? 'Keep open for Finance review'
              : decisionId === 'cancel_full' && isUpcomingRenewal
                ? 'Cancel this upcoming renewal bill'
                : meta.title;
          const labelSubtitle =
            decisionId === 'charge_used' && doc.suggestedCharge !== null && doc.suggestedCharge !== undefined
              ? `${meta.subtitle} — suggested ${formatCurrency(doc.suggestedCharge)}${doc.unitRate ? ` (${formatCurrency(doc.unitRate)}/cleaning)` : ''}`
              : meta.subtitle;

          return (
            <div
              key={decisionId}
              className={`rounded-xl border transition-colors ${
                !isAllowed
                  ? 'border-slate-200 bg-slate-50 opacity-75'
                  : isChecked
                    ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-600'
                    : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <label
                className={`flex items-start gap-2.5 p-2.5 ${isAllowed ? 'cursor-pointer' : 'cursor-not-allowed'}`}
              >
                <input
                  type="radio"
                  name={radioGroupId}
                  value={decisionId}
                  checked={isChecked}
                  disabled={!isAllowed}
                  onKeyDown={(e) => handleRadioKeyDown(e, idx)}
                  onChange={() =>
                    onChange({
                      decision: decisionId,
                      finalChargeInput:
                        decisionId === 'charge_used'
                          ? String(doc.suggestedCharge ?? '')
                          : decisionId === 'custom_amount'
                            ? choice?.finalChargeInput ?? ''
                            : '',
                    })
                  }
                  className="mt-0.5 h-4 w-4 accent-indigo-600 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-700">
                      {meta.key}
                    </span>
                    <span className="text-xs font-semibold text-slate-900">{labelTitle}</span>
                    {decisionId === 'charge_used' && doc.suggestedCharge !== null && doc.suggestedCharge !== undefined ? (
                      <span className="ml-auto text-xs font-bold text-indigo-700 tabular-nums">
                        {formatCurrency(doc.suggestedCharge)}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-slate-600">{labelSubtitle}</p>
                  {!isAllowed && restriction?.reason ? (
                    <p className="text-[11px] font-medium text-amber-800 flex items-center gap-1 pt-0.5">
                      <AppIcon name="info" size={13} />
                      <span>{restriction.reason}</span>
                    </p>
                  ) : null}
                </div>
              </label>

              {isChecked && decisionId === 'charge_used' && canEditSuggested ? (
                <div className="px-3 pb-3 pt-0.5 sm:pl-9 max-w-xs">
                  <Input
                    label="Final total charge (₹)"
                    type="number"
                    min="0"
                    max={String(doc.netBillable ?? doc.originalAmount)}
                    step="0.01"
                    value={choice?.finalChargeInput ?? String(doc.suggestedCharge ?? '')}
                    onChange={(e) => onChange({ decision: 'charge_used', finalChargeInput: e.target.value })}
                    helperText="Editable with Finance permission. Enter total cycle charge."
                  />
                </div>
              ) : null}

              {isChecked && decisionId === 'custom_amount' ? (
                <div className="px-3 pb-3 pt-0.5 sm:pl-9 max-w-xs">
                  <Input
                    label="Final total charge for this cycle (₹) *"
                    type="number"
                    min="0"
                    max={String(doc.netBillable ?? doc.originalAmount)}
                    step="0.01"
                    placeholder="e.g. 50"
                    value={choice?.finalChargeInput ?? ''}
                    onChange={(e) => onChange({ decision: 'custom_amount', finalChargeInput: e.target.value })}
                    error={
                      calc.negative
                        ? 'Amount cannot be negative.'
                        : calc.exceedsBill
                          ? `Cannot exceed current billable amount (${formatCurrency(doc.netBillable)}).`
                          : ''
                    }
                    helperText={`Enter the final total charge (₹0 to ${formatCurrency(doc.netBillable)}), not the discount.`}
                  />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Live Calculation Strip */}
      <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px] tabular-nums">
        <div>
          <div className="text-slate-500">Original bill</div>
          <div className="font-semibold text-slate-900">{formatCurrency(calc.originalBill)}</div>
        </div>
        <div>
          <div className="text-slate-500">Final charge</div>
          <div className="font-semibold text-indigo-700">
            {selected && calc.finalCharge !== null ? formatCurrency(calc.finalCharge) : '—'}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Already paid</div>
          <div className="font-semibold text-emerald-700">{formatCurrency(calc.alreadyPaid)}</div>
        </div>
        <div>
          <div className="text-slate-500">Adjustment</div>
          <div className="font-semibold text-slate-900">
            {selected && calc.adjustment !== null ? formatCurrency(calc.adjustment) : '—'}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Remaining due</div>
          <div className="font-semibold text-slate-900">
            {selected && calc.remainingDue !== null ? formatCurrency(calc.remainingDue) : formatCurrency(doc.outstandingBalance)}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Excess / credit</div>
          <div className={`font-semibold ${calc.excessPayment > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
            {selected && calc.excessPayment !== null ? formatCurrency(calc.excessPayment) : '₹0.00'}
          </div>
        </div>
      </div>

      {selected && calc.excessPayment > 0 ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2">
          <AppIcon name="warning" size={15} className="mt-0.5 shrink-0" />
          <span>
            <strong>{formatCurrency(calc.excessPayment)} excess payment</strong> will be preserved for approved Finance credit or refund review. No payment will be automatically reversed or refunded.
          </span>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Single reusable Material Design 3 DCC Cancellation & Billing Settlement Modal.
 * Used identically for Contracts & Entitlements (active + already cancelled) and standalone legacy DCC bookings.
 */
export default function DccCancellationModal({
  open,
  onClose,
  preview,
  loading = false,
  error = null,
  staleConflict = null,
  staleRevision = 0,
  submitting = false,
  onRetryPreview,
  onSubmit,
}) {
  const [selection, setSelection] = useState({ context: '', choices: EMPTY_CHOICES });
  const [reason, setReason] = useState('');
  const idemKeyRef = useRef(null);
  const previousTargetRef = useRef('');

  const alreadyCancelled = Boolean(preview?.alreadyCancelled);
  const currentDocs = useMemo(() => preview?.currentCycleDocuments || [], [preview]);
  const upcomingDocs = useMemo(() => preview?.upcomingRenewalDocuments || [], [preview]);
  const allDocs = useMemo(() => [...currentDocs, ...upcomingDocs], [currentDocs, upcomingDocs]);

  // Financial decisions are valid only for the exact reviewed preview. Derive
  // usable choices synchronously from its version and conflict generation so
  // old amounts cannot briefly be submitted before an effect runs.
  const targetKey = preview?.contract?.id || preview?.bookingId || '';
  const selectionContext = JSON.stringify([targetKey, preview?.previewVersion || '', staleRevision]);
  const choices = selection.context === selectionContext ? selection.choices : EMPTY_CHOICES;
  useEffect(() => {
    if (!open) {
      setSelection({ context: '', choices: EMPTY_CHOICES });
      setReason('');
      idemKeyRef.current = null;
      previousTargetRef.current = '';
    } else if (targetKey && previousTargetRef.current !== targetKey) {
      previousTargetRef.current = targetKey;
      setReason('');
      idemKeyRef.current = null;
    }
  }, [open, targetKey]);

  const setDocChoice = (docId, val) => {
    setSelection(prev => ({
      context: selectionContext,
      choices: { ...(prev.context === selectionContext ? prev.choices : EMPTY_CHOICES), [docId]: val },
    }));
  };

  const validation = useMemo(() => {
    if (!preview?.previewVersion || loading || error) return { ready: false, missingReason: false, missingDecision: false };
    let missingDecision = false;
    let invalidAmount = false;
    let hasDeferredOnly = allDocs.length > 0;

    for (const d of allDocs) {
      const c = choices[d.id];
      if (!c || !c.decision || !(d.allowedDecisions || []).includes(c.decision)) {
        missingDecision = true;
        hasDeferredOnly = false;
        continue;
      }
      if (c.decision !== 'defer_review') hasDeferredOnly = false;
      const calc = computeLiveCalc(d, c);
      if ((c.decision === 'charge_used' || c.decision === 'custom_amount') && !calc.valid) {
        invalidAmount = true;
      }
    }
    const cleanReason = reason.trim();
    const requiresReason = true;
    const missingReason = requiresReason && !cleanReason;

    return {
      ready: !missingDecision && !invalidAmount && !missingReason,
      missingDecision,
      invalidAmount,
      missingReason,
      hasDeferredOnly: allDocs.length > 0 && hasDeferredOnly,
    };
  }, [preview, loading, error, allDocs, choices, reason]);

  const confirmLabel = alreadyCancelled
    ? validation.hasDeferredOnly
      ? 'Keep open for Finance review'
      : 'Review / settle remaining bill'
    : validation.hasDeferredOnly
      ? 'Cancel service & review billing later'
      : 'Cancel service & apply billing change';

  const handleConfirm = () => {
    if (!validation.ready || submitting) return;
    const settlements = allDocs.map((d) => {
      const c = choices[d.id];
      const payload = {
        documentId: d.id,
        decision: c.decision,
        reason: reason.trim(),
      };
      if (c.decision === 'charge_used') {
        const edited = c.finalChargeInput !== '' && c.finalChargeInput !== undefined && c.finalChargeInput !== null;
        payload.finalCharge = edited ? round2(Number(c.finalChargeInput)) : round2(Number(d.suggestedCharge ?? 0));
      } else if (c.decision === 'custom_amount') {
        payload.finalCharge = round2(Number(c.finalChargeInput));
      } else if (c.decision === 'cancel_full') {
        payload.finalCharge = 0;
      }
      return payload;
    });

    const payload = {
      settlements,
      decision: settlements[0]?.decision || null,
      finalCharge: settlements[0]?.finalCharge,
      reason: reason.trim(),
      effectiveDate: preview.effectiveDate,
      previewVersion: preview.previewVersion,
    };
    // An identical submission (e.g. network retry) keeps its key. A newly
    // reviewed preview, different choice, amount or reason is a new attempt.
    const signature = JSON.stringify([selectionContext, payload]);
    if (idemKeyRef.current?.signature !== signature) {
      idemKeyRef.current = {
        signature,
        key: `dcc-cancel-${globalThis.crypto?.randomUUID?.() || (Date.now() + '-' + Math.random().toString(36).slice(2, 10))}`,
      };
    }
    onSubmit?.({ ...payload, idempotencyKey: idemKeyRef.current.key });
  };

  const pkgDatesText = preview?.contract
    ? `${preview.contract.startDate ? formatIstDateDisplay(preview.contract.startDate, { compact: true }) : '—'} → ${preview.contract.endDate ? formatIstDateDisplay(preview.contract.endDate, { compact: true }) : 'Open'}`
    : '';

  const bodyTopRef = useRef(null);
  useEffect(() => {
    if (staleConflict && bodyTopRef.current) {
      bodyTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [staleConflict]);

  return (
    <Dialog
      open={open}
      onClose={() => !submitting && onClose?.()}
      size="lg"
      title={alreadyCancelled ? 'Review / settle remaining bill' : 'Cancel Daily Car Cleaning'}
      subtitle={
        preview
          ? [preview.customer?.name, preview.vehicle?.registrationNo].filter(Boolean).join(' · ')
          : 'Loading package and billing summary…'
      }
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 w-full">
          <Button
            variant="secondary"
            className="w-full sm:w-auto"
            disabled={submitting}
            onClick={() => onClose?.()}
          >
            {alreadyCancelled ? 'Close' : 'Keep Service Active'}
          </Button>
          <Button
            variant={validation.hasDeferredOnly ? 'primary' : 'danger'}
            className="w-full sm:w-auto whitespace-normal text-center"
            loading={submitting}
            disabled={!validation.ready || submitting}
            onClick={handleConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div ref={bodyTopRef} className="space-y-4">
        {staleConflict ? (
          <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
            <AppIcon name="warning" size={16} className="mt-0.5 shrink-0" />
            <div>
              <div className="font-semibold">Summary updated</div>
              <p>{staleConflict} Please review the updated summary and select your billing choices again.</p>
            </div>
          </div>
        ) : null}

        {loading ? (
          <div role="status" className="py-8 text-center text-xs text-slate-600">
            Checking latest cleanings, payments, and bills…
          </div>
        ) : error ? (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 space-y-2">
            <div className="font-semibold">Unable to load cancellation summary</div>
            <p>{error}</p>
            {onRetryPreview ? (
              <Button size="sm" variant="secondary" onClick={onRetryPreview}>
                Retry
              </Button>
            ) : null}
          </div>
        ) : preview ? (
          <>
            {/* Package & Financial Summary */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <div className="text-[11px] text-slate-500">Customer & Vehicle</div>
                  <div className="font-semibold text-slate-900">{preview.customer?.name || 'Customer'}</div>
                  <div className="text-slate-600">{preview.vehicle?.registrationNo || '—'}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Package Dates</div>
                  <div className="font-semibold text-slate-900">{pkgDatesText || 'Current package'}</div>
                  <div className="text-slate-600">
                    Effective: {preview.effectiveDate ? formatIstDateDisplay(preview.effectiveDate, { compact: true }) : 'Today'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Service Usage</div>
                  <div className="font-semibold text-slate-900 tabular-nums">
                    {preview.usage?.dccConsumedQty ?? preview.usage?.usedQty ?? 0}
                    {preview.usage?.dccPurchasedQty > 0 ? ` / ${preview.usage.dccPurchasedQty}` : ''} cleanings done
                  </div>
                  <div className="text-slate-600 tabular-nums">
                    {preview.usage?.dccRemainingQty ?? 0} remaining
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Original Package Bill</div>
                  <div className="font-semibold text-slate-900 tabular-nums">
                    {formatCurrency(preview.financialSummary?.originalBill ?? 0)}
                  </div>
                  <div className="text-slate-600 tabular-nums">
                    Received: {formatCurrency(preview.financialSummary?.alreadyPaid ?? 0)} · Due: {formatCurrency(preview.financialSummary?.currentOutstanding ?? 0)}
                  </div>
                </div>
              </div>

              {(preview.usage?.includedComponents || []).length > 1 ? (
                <div className="border-t border-slate-200 pt-2.5 flex flex-wrap gap-2">
                  {preview.usage.includedComponents.map((comp, idx) => (
                    <span key={idx} className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-200 px-2.5 py-1 text-[11px] text-slate-700">
                      <span className="font-semibold">{comp.label}:</span>
                      {comp.purchasedQty !== null ? `${comp.consumedQty ?? 0}/${comp.purchasedQty} used` : `${comp.consumedQty ?? 0} completed`}
                    </span>
                  ))}
                </div>
              ) : null}

              {(preview.financialSummary?.alreadyCredited > 0 || preview.financialSummary?.writtenOff > 0) ? (
                <div className="border-t border-slate-200 pt-2 text-[11px] text-slate-700 flex flex-wrap gap-4 tabular-nums">
                  <span>Credits / adjustments already applied: <strong>{formatCurrency(preview.financialSummary.alreadyCredited)}</strong></span>
                  {preview.financialSummary.writtenOff > 0 ? (
                    <span>Written off: <strong>{formatCurrency(preview.financialSummary.writtenOff)}</strong></span>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* Operational Effect */}
            {!alreadyCancelled ? (
              <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-700 flex items-start gap-2.5">
                <AppIcon name="info" size={16} className="text-indigo-600 mt-0.5 shrink-0" />
                <div className="space-y-1">
                  <p>
                    {preview.operations?.independentCoverage
                      ? 'Another active package covers this vehicle, so the cleaning route will stay active for that package.'
                      : `Upcoming cleanings will stop (${preview.operations?.pendingJobsCount ?? 0} scheduled), the vehicle will be removed from the staff route with a 3-working-day "Do Not Clean" notice, and all completed cleanings, photos, and GPS history will remain saved.`}
                  </p>
                  {preview.operations?.upcomingRenewalsCount > 0 ? (
                    <p className="text-amber-800 font-medium">
                      {preview.operations.upcomingRenewalsCount} upcoming renewal cycle will also be stopped.
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-900">
                This service is already cancelled. Choosing a billing option below will update only the remaining bill — no duplicate cancellation notice will be sent to staff.
              </div>
            )}

            {/* Current Cycle Billing Documents */}
            {currentDocs.length > 0 ? (
              <div className="space-y-3">
                {currentDocs.map((doc) => (
                  <DocumentSettlementCard
                    key={doc.id}
                    doc={doc}
                    choice={choices[doc.id]}
                    onChange={(val) => setDocChoice(doc.id, val)}
                    alreadyCancelled={alreadyCancelled}
                    canEditSuggested={Boolean(doc.permissions?.canIssueStandard || doc.permissions?.canIssueStatutory || doc.docType === 'legacy_booking')}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
                No open billing document remains for the current cycle.
              </div>
            )}

            {/* Upcoming Renewal Documents (always separate!) */}
            {upcomingDocs.length > 0 ? (
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                  <AppIcon name="event_upcoming" size={16} />
                  <span>Upcoming Renewal (Next Cycle — Handled Separately)</span>
                </div>
                {upcomingDocs.map((doc) => (
                  <DocumentSettlementCard
                    key={doc.id}
                    doc={doc}
                    choice={choices[doc.id]}
                    onChange={(val) => setDocChoice(doc.id, val)}
                    alreadyCancelled={alreadyCancelled}
                    isUpcomingRenewal
                  />
                ))}
              </div>
            ) : null}

            {/* Mandatory Reason */}
            <Textarea
              label="Reason *"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                alreadyCancelled
                  ? 'Why is this billing decision being applied? (Saved in audit history)'
                  : 'Why is this service being cancelled? (Required for waivers, adjustments, or deferred review)'
              }
            />
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
