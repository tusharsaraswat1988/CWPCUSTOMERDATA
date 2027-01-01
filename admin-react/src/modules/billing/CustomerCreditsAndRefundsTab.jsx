import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  DataTable,
  DatePicker,
  Dialog,
  Drawer,
  Input,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';
import { extractIstDate, formatCurrency, formatIstDateTime, restRequest } from '../../lib/apiClient';
import { formatBusinessStatus } from '../../lib/businessLanguage';
import { useAuth } from '../../lib/authContext';

function creditTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'open' || s === 'partially_used') return 'info';
  if (s === 'exhausted') return 'neutral';
  if (s === 'refunded') return 'success';
  return 'warning';
}

function refundTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'completed' || s === 'executed' || s === 'approved') return 'success';
  if (s === 'pending') return 'warning';
  if (s === 'rejected' || s === 'reversed') return 'danger';
  return 'neutral';
}

function makeKey(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function CustomerCreditsAndRefundsTab({ businessUnitId = 'all', businessUnits = [], customerId = null }) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canApplyCredit = hasPermission('finance.customer_credit.apply');
  const canRequestRefund = hasPermission('finance.refund.request');
  const canApproveRefund = hasPermission('finance.refund.approve');
  const canExecuteRefund = hasPermission('finance.refund.execute');

  // Event Ledger Drawer
  const [selectedCreditId, setSelectedCreditId] = useState(null);
  const [reverseAppDialog, setReverseAppDialog] = useState({ open: false, eventId: '', amount: '', reason: '' });

  // Apply Credit to Other Doc / Reapply to Parent Dialogs
  const [applyDialog, setApplyDialog] = useState({ open: false, credit: null, targetDocumentId: '', amount: '' });
  const [reapplyDialog, setReapplyDialog] = useState({ open: false, credit: null, amount: '', reason: '' });

  // Request / Approve / Execute / Reverse Refund Dialogs
  const [requestRefundDialog, setRequestRefundDialog] = useState({
    open: false,
    sourceType: 'customer_credit',
    sourceId: '',
    amount: '',
    reason: '',
  });
  const [approveDialog, setApproveDialog] = useState({ open: false, refund: null, decision: 'approve', reason: '' });
  const [executeDialog, setExecuteDialog] = useState({
    open: false,
    refund: null,
    refundMode: 'bank_transfer',
    payoutReference: '',
    executionDate: extractIstDate(new Date()),
  });
  const [reverseRefundDialog, setReverseRefundDialog] = useState({
    open: false,
    refund: null,
    reason: '',
    payoutFailureReference: '',
  });
  const [policyBlockBanner, setPolicyBlockBanner] = useState('');

  const buQuery = businessUnitId && businessUnitId !== 'all'
    ? `?businessUnitId=${encodeURIComponent(businessUnitId)}`
    : '';

  const creditsQuery = useQuery({
    queryKey: ['billing-v23-credits', businessUnitId],
    queryFn: () => restRequest(`/api/v1/finance/customer-credits${buQuery}`),
  });

  const eventsQuery = useQuery({
    queryKey: ['billing-v23-credit-events', selectedCreditId],
    enabled: Boolean(selectedCreditId),
    queryFn: () => restRequest(`/api/v1/finance/customer-credits/${encodeURIComponent(selectedCreditId)}/events`),
  });

  const refundsQuery = useQuery({
    queryKey: ['billing-v23-refunds', businessUnitId],
    queryFn: () => restRequest(`/api/v1/finance/refunds${buQuery}`),
  });

  const openBillsQuery = useQuery({
    queryKey: ['billing-v23-open-bills', businessUnitId],
    enabled: applyDialog.open,
    queryFn: () => restRequest(`/api/v1/finance/documents${buQuery ? `${buQuery}&` : '?'}documentStatus=issued`),
  });

  const paymentsQuery = useQuery({
    queryKey: ['billing-v23-payments-for-refund', businessUnitId],
    enabled: requestRefundDialog.open && requestRefundDialog.sourceType === 'unallocated_payment',
    queryFn: () => restRequest(`/api/v1/finance/payments${buQuery ? `${buQuery}&` : '?'}verificationStatus=confirmed&limit=250`),
  });

  const credits = (creditsQuery.data?.credits || []).filter(c => !customerId || String(c.customer_id) === String(customerId));
  const refunds = (refundsQuery.data?.refunds || []).filter(r => !customerId || String(r.customer_id) === String(customerId));

  const eligibleTargetBills = useMemo(() => {
    const docs = openBillsQuery.data?.documents || [];
    const creditCustomer = applyDialog.credit?.customer_id;
    const creditBu = applyDialog.credit?.business_unit_id;
    return docs.filter((d) =>
      d.document_status === 'issued'
      && Number(d.outstanding_balance || 0) > 0
      && (!creditCustomer || d.customer_id === creditCustomer)
      && (!creditBu || d.business_unit_id === creditBu)
      && ['standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note'].includes(d.doc_type)
    );
  }, [openBillsQuery.data, applyDialog.credit]);

  const unallocatedPayments = useMemo(() => {
    const rows = paymentsQuery.data?.payments || [];
    return rows.filter((p) =>
      (!customerId || String(p.customer_id) === String(customerId)) && String(p.verification_status || '').toLowerCase() === 'confirmed'
      && Number(p.unallocated_credit_amount ?? p.unallocated_amount ?? p.amount ?? 0) > 0
    );
  }, [paymentsQuery.data, customerId]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['billing-v23-credits'] });
    queryClient.invalidateQueries({ queryKey: ['billing-v23-credit-events'] });
    queryClient.invalidateQueries({ queryKey: ['billing-v23-refunds'] });
    queryClient.invalidateQueries({ queryKey: ['billing-v23-docs'] });
    queryClient.invalidateQueries({ queryKey: ['finance-bootstrap'] });
  };

  function handlePolicyError(err, fallbackTitle) {
    const msg = err?.message || fallbackTitle;
    if (err?.status === 403 || err?.status === 409) {
      setPolicyBlockBanner(msg);
    }
    toast.error(msg, { title: fallbackTitle });
  }

  const applyMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/finance/customer-credits/${encodeURIComponent(applyDialog.credit.id)}/apply`, {
        method: 'POST',
        body: {
          targetDocumentId: applyDialog.targetDocumentId,
          amount: Number(applyDialog.amount),
          idempotencyKey: makeKey('credit-apply'),
        },
      }),
    onSuccess: () => {
      toast.success('Customer credit applied to target document');
      setPolicyBlockBanner('');
      setApplyDialog({ open: false, credit: null, targetDocumentId: '', amount: '' });
      invalidateAll();
    },
    onError: (err) => handlePolicyError(err, 'Credit Application Blocked'),
  });

  const reapplyMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/finance/customer-credits/${encodeURIComponent(reapplyDialog.credit.id)}/reapply-to-parent`, {
        method: 'POST',
        body: {
          amount: Number(reapplyDialog.amount),
          reason: reapplyDialog.reason.trim(),
          idempotencyKey: makeKey('credit-reapply'),
        },
      }),
    onSuccess: () => {
      toast.success('Excess credit reapplied to parent document');
      setPolicyBlockBanner('');
      setReapplyDialog({ open: false, credit: null, amount: '', reason: '' });
      invalidateAll();
    },
    onError: (err) => handlePolicyError(err, 'Reapply Blocked by Policy'),
  });

  const reverseAppMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/finance/customer-credits/${encodeURIComponent(selectedCreditId)}/reverse-application`, {
        method: 'POST',
        body: {
          applicationEventId: reverseAppDialog.eventId,
          reason: reverseAppDialog.reason.trim(),
          idempotencyKey: makeKey('credit-rev-app'),
        },
      }),
    onSuccess: () => {
      toast.success('Credit application reversed');
      setPolicyBlockBanner('');
      setReverseAppDialog({ open: false, eventId: '', amount: '', reason: '' });
      invalidateAll();
    },
    onError: (err) => handlePolicyError(err, 'Reversal Failed'),
  });

  const requestRefundMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/finance/refunds', {
        method: 'POST',
        body: {
          sourceType: requestRefundDialog.sourceType,
          sourceId: requestRefundDialog.sourceId,
          amount: Number(requestRefundDialog.amount),
          reason: requestRefundDialog.reason.trim(),
          idempotencyKey: makeKey('refund-req'),
        },
      }),
    onSuccess: () => {
      toast.success('Refund request created');
      setPolicyBlockBanner('');
      setRequestRefundDialog({ open: false, sourceType: 'customer_credit', sourceId: '', amount: '', reason: '' });
      invalidateAll();
    },
    onError: (err) => handlePolicyError(err, 'Refund Request Blocked'),
  });

  const approveRefundMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/finance/refunds/${encodeURIComponent(approveDialog.refund.id)}/approve`, {
        method: 'POST',
        body: {
          decision: approveDialog.decision,
          reason: approveDialog.reason.trim() || undefined,
          idempotencyKey: makeKey('refund-app'),
        },
      }),
    onSuccess: () => {
      toast.success(`Refund ${approveDialog.decision}d`);
      setPolicyBlockBanner('');
      setApproveDialog({ open: false, refund: null, decision: 'approve', reason: '' });
      invalidateAll();
    },
    onError: (err) => handlePolicyError(err, 'Refund Decision Blocked'),
  });

  const executeRefundMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/finance/refunds/${encodeURIComponent(executeDialog.refund.id)}/execute`, {
        method: 'POST',
        body: {
          refundMode: executeDialog.refundMode,
          payoutReference: executeDialog.payoutReference.trim(),
          executionDate: executeDialog.executionDate,
          idempotencyKey: makeKey('refund-exec'),
        },
      }),
    onSuccess: () => {
      toast.success('Refund payout executed');
      setPolicyBlockBanner('');
      setExecuteDialog({
        open: false,
        refund: null,
        refundMode: 'bank_transfer',
        payoutReference: '',
        executionDate: extractIstDate(new Date()),
      });
      invalidateAll();
    },
    onError: (err) => handlePolicyError(err, 'Refund Execution Blocked'),
  });

  const reverseRefundMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/finance/refunds/${encodeURIComponent(reverseRefundDialog.refund.id)}/reverse`, {
        method: 'POST',
        body: {
          reason: reverseRefundDialog.reason.trim(),
          payoutFailureReference: reverseRefundDialog.payoutFailureReference.trim() || undefined,
          idempotencyKey: makeKey('refund-rev'),
        },
      }),
    onSuccess: () => {
      toast.success('Refund reversed');
      setPolicyBlockBanner('');
      setReverseRefundDialog({ open: false, refund: null, reason: '', payoutFailureReference: '' });
      invalidateAll();
    },
    onError: (err) => handlePolicyError(err, 'Refund Reversal Blocked'),
  });

  const creditColumns = [
    {
      key: 'source_credit_document_number',
      label: 'Source Credit Doc',
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900">{r.source_credit_document_number}</p>
          <p className="text-[11px] text-slate-500">Parent: {r.parent_document_number}</p>
        </div>
      ),
    },
    {
      key: 'customer_name',
      label: 'Customer',
      render: (r) => (
        <div>
          <p className="text-slate-800">{r.customer_name}</p>
          <p className="text-[11px] text-slate-500">{r.customer_phone}</p>
        </div>
      ),
    },
    {
      key: 'excess_credit_generated',
      label: 'Excess Pool',
      align: 'right',
      render: (r) => formatCurrency(r.excess_credit_generated),
    },
    {
      key: 'credit_applied_to_other_docs',
      label: 'Applied / Reapplied',
      align: 'right',
      render: (r) => (
        <span className="text-xs text-slate-700">
          {formatCurrency(Number(r.credit_applied_to_other_docs || 0) + Number(r.credit_reapplied_to_parent || 0))}
        </span>
      ),
    },
    {
      key: 'credit_refunded_amount',
      label: 'Refunded / Reserved',
      align: 'right',
      render: (r) => formatCurrency(Number(r.credit_refunded_amount || 0) + Number(r.credit_reserved_for_refund || 0)),
    },
    {
      key: 'remaining_unapplied_credit',
      label: 'Available Balance',
      align: 'right',
      render: (r) => (
        <span className="font-semibold text-emerald-700">{formatCurrency(r.remaining_unapplied_credit)}</span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        const rem = Number(r.remaining_unapplied_credit || 0);
        const raw = r.status ? String(r.status).trim() : '';
        const derived = raw || (rem <= 0 ? 'exhausted' : 'active');
        return <StatusBadge label={formatBusinessStatus(derived, rem <= 0 ? 'Fully Used' : 'Available')} tone={creditTone(derived)} />;
      },
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (r) => (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => setSelectedCreditId(r.id)}>
            Events
          </Button>
          {Number(r.remaining_unapplied_credit || 0) > 0 && (
            <>
              <Button
                size="sm"
                variant="secondary"
                disabled={!canApplyCredit}
                title={canApplyCredit ? 'Apply excess credit to another bill' : 'Blocked until Owner activates finance.customer_credit.apply'}
                onClick={() => setApplyDialog({ open: true, credit: r, targetDocumentId: '', amount: String(r.remaining_unapplied_credit) })}
              >
                Apply
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!canApplyCredit}
                title={canApplyCredit ? 'Reapply excess credit to parent bill after reversal' : 'Blocked by fail-closed policy'}
                onClick={() => setReapplyDialog({ open: true, credit: r, amount: String(r.remaining_unapplied_credit), reason: '' })}
              >
                Reapply
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setRequestRefundDialog({
                  open: true,
                  sourceType: 'customer_credit',
                  sourceId: r.id,
                  amount: String(r.remaining_unapplied_credit),
                  reason: '',
                })}
              >
                Refund
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const refundColumns = [
    {
      key: 'customer_name',
      label: 'Customer',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900">{r.customer_name || 'Customer'}</p>
          {r.customer_phone ? <p className="text-[11px] text-slate-500">{r.customer_phone}</p> : null}
        </div>
      ),
    },
    {
      key: 'source_type',
      label: 'Refund From',
      render: (r) => (
        <div>
          <StatusBadge
            label={r.source_type === 'customer_credit' ? 'Extra Credit' : 'Advance Payment'}
            tone={r.source_type === 'customer_credit' ? 'info' : 'neutral'}
          />
          {r.source_document_number || r.receipt_number ? (
            <p className="mt-0.5 text-[11px] font-mono text-slate-500">
              {r.source_document_number || r.receipt_number}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'amount',
      label: 'Amount',
      align: 'right',
      render: (r) => <span className="font-semibold text-slate-900">{formatCurrency(r.amount)}</span>,
    },
    {
      key: 'reason',
      label: 'Reason',
      render: (r) => <span className="text-xs text-slate-700">{r.reason || '—'}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <StatusBadge label={formatBusinessStatus(r.status)} tone={refundTone(r.status)} />,
    },
    {
      key: 'payout_reference',
      label: 'Payout Ref',
      render: (r) => <span className="text-xs text-slate-600">{r.payout_reference || '—'}</span>,
    },
    {
      key: 'actions',
      label: 'Workflow Actions',
      render: (r) => (
        <div className="flex flex-wrap gap-1.5">
          {r.status === 'pending' && (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setApproveDialog({ open: true, refund: r, decision: 'approve', reason: '' })}
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => setApproveDialog({ open: true, refund: r, decision: 'reject', reason: '' })}
              >
                Reject
              </Button>
            </>
          )}
          {r.status === 'approved' && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => setExecuteDialog({
                open: true,
                refund: r,
                refundMode: 'bank_transfer',
                payoutReference: '',
                executionDate: extractIstDate(new Date()),
              })}
            >
              Execute Payout
            </Button>
          )}
          {(r.status === 'completed' || r.status === 'executed') && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => setReverseRefundDialog({ open: true, refund: r, reason: '', payoutFailureReference: '' })}
            >
              Reverse
            </Button>
          )}
        </div>
      ),
    },
  ];

  const ledgerData = eventsQuery.data;

  return (
    <div className="space-y-4">
      {(creditsQuery.isError || refundsQuery.isError) && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">Credit or refund records could not be loaded. Do not interpret missing records as zero balances. <Button size="xs" onClick={() => { creditsQuery.refetch(); refundsQuery.refetch(); }}>Retry</Button></div>}
      {policyBlockBanner && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex items-start justify-between gap-3">
          <div>
            <strong className="font-semibold">Fail-Closed Owner / CA Policy Guard:</strong> {policyBlockBanner}
          </div>
          <Button size="sm" variant="secondary" onClick={() => setPolicyBlockBanner('')}>Dismiss</Button>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
        <strong>How Customer Credits work:</strong> Credits appear below only when an adjustment or cancellation leaves extra money for the customer (for example, adjusting an already-paid bill). Normal bill discounts simply reduce the unpaid bill directly.
      </div>

      <Card
        title="Extra Customer Credits"
        subtitle="Unused credit balances that can be adjusted against another bill or refunded."
      >
        <DataTable
          columns={creditColumns}
          rows={credits}
          loading={creditsQuery.isLoading}
          emptyTitle="No extra customer credits"
          emptyDescription="When an adjustment creates extra balance above a bill's due amount, it will appear here."
        />
      </Card>

      <Card
        title="Refund Requests & Payout Queue"
        subtitle="Track refund requests, approvals, and payouts from customer credits or unallocated payments."
        actions={
          <Button
            size="sm"
            onClick={() =>
              setRequestRefundDialog({
                open: true,
                sourceType: credits.some((c) => Number(c.remaining_unapplied_credit || 0) > 0) ? 'customer_credit' : 'unallocated_payment',
                sourceId: '',
                amount: '',
                reason: '',
              })
            }
          >
            Request Refund
          </Button>
        }
      >
        <div className="mb-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          Your refund access — Request: <strong>{canRequestRefund ? 'Allowed' : 'Restricted'}</strong> ·
          Approve: <strong>{canApproveRefund ? 'Allowed' : 'Restricted'}</strong> ·
          Payout: <strong>{canExecuteRefund ? 'Allowed' : 'Restricted'}</strong> ·
          Apply Credit: <strong>{canApplyCredit ? 'Allowed' : 'Restricted'}</strong>
        </div>

        <DataTable
          columns={refundColumns}
          rows={refunds}
          loading={refundsQuery.isLoading}
          emptyTitle="No refund requests"
          emptyDescription="Initiate a refund from an excess credit pool or an unallocated confirmed payment."
        />
      </Card>

      {/* Credit Event Ledger Drawer */}
      <Drawer
        open={Boolean(selectedCreditId)}
        onClose={() => setSelectedCreditId(null)}
        title={ledgerData?.credit ? `Credit Pool Ledger — ${ledgerData.credit.source_credit_document_number}` : 'Credit Event Ledger'}
        widthClass="max-w-2xl"
      >
        {eventsQuery.isLoading && <p className="text-sm text-slate-500">Loading credit events...</p>}
        {ledgerData?.credit && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <div><span className="text-slate-500">Source Credit Doc:</span> <strong>{ledgerData.credit.source_credit_document_number}</strong></div>
              <div><span className="text-slate-500">Parent Doc:</span> <strong>{ledgerData.credit.parent_document_number}</strong></div>
              <div><span className="text-slate-500">Excess Generated:</span> <strong>{formatCurrency(ledgerData.credit.excess_credit_generated)}</strong></div>
              <div><span className="text-slate-500">Remaining Unapplied:</span> <strong className="text-emerald-700">{formatCurrency(ledgerData.credit.remaining_unapplied_credit)}</strong></div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Append-Only Two-Class Event Log</h4>
              {(ledgerData.events || []).map((ev) => (
                <div key={ev.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <StatusBadge label={ev.event_type} tone={ev.credit_balance_id ? 'info' : 'neutral'} />
                      <span className="font-semibold text-slate-900">{formatCurrency(ev.amount)}</span>
                      <span className="text-[11px] text-slate-500">
                        {ev.credit_balance_id ? 'Extra Credit' : 'Direct Bill Adjustment'}
                      </span>
                    </div>
                    {ev.target_document_number && (
                      <p className="text-slate-600">Target Doc: <strong>{ev.target_document_number}</strong></p>
                    )}
                    <p className="text-slate-500">{ev.reason || '—'} · By {ev.actor} at {formatIstDateTime(ev.created_at)}</p>
                  </div>
                  {ev.event_type === 'credit_applied_to_other_doc' && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setReverseAppDialog({ open: true, eventId: ev.id, amount: String(ev.amount), reason: '' })}
                    >
                      Reverse
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </Drawer>

      {/* Apply Credit Dialog */}
      <Dialog
        open={applyDialog.open}
        onClose={() => setApplyDialog({ open: false, credit: null, targetDocumentId: '', amount: '' })}
        title="Apply Excess Credit to Another Bill"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setApplyDialog({ open: false, credit: null, targetDocumentId: '', amount: '' })}>Cancel</Button>
            <Button
              loading={applyMutation.isPending}
              disabled={!applyDialog.targetDocumentId || Number(applyDialog.amount) <= 0}
              onClick={() => applyMutation.mutate()}
            >
              Apply Credit
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Select
            label="Target Unpaid / Partially Paid Bill *"
            value={applyDialog.targetDocumentId}
            onChange={(e) => setApplyDialog((p) => ({ ...p, targetDocumentId: e.target.value }))}
            options={[
              { value: '', label: 'Select target document...' },
              ...eligibleTargetBills.map((d) => ({
                value: d.id,
                label: `${d.document_number} (Due: ${formatCurrency(d.outstanding_balance)})`,
              })),
            ]}
          />
          <Input
            label="Amount to Apply (₹) *"
            type="number"
            min="0.01"
            step="0.01"
            value={applyDialog.amount}
            onChange={(e) => setApplyDialog((p) => ({ ...p, amount: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Reapply to Parent Dialog */}
      <Dialog
        open={reapplyDialog.open}
        onClose={() => setReapplyDialog({ open: false, credit: null, amount: '', reason: '' })}
        title="Reapply Excess Credit to Parent Bill"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReapplyDialog({ open: false, credit: null, amount: '', reason: '' })}>Cancel</Button>
            <Button
              loading={reapplyMutation.isPending}
              disabled={!reapplyDialog.reason.trim() || Number(reapplyDialog.amount) <= 0}
              onClick={() => reapplyMutation.mutate()}
            >
              Reapply
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
            Reapplying excess credit to a reopened parent bill requires an authorized excess-credit reapplication policy.
          </div>
          <Input
            label="Amount (₹) *"
            type="number"
            min="0.01"
            step="0.01"
            value={reapplyDialog.amount}
            onChange={(e) => setReapplyDialog((p) => ({ ...p, amount: e.target.value }))}
          />
          <Textarea
            label="Reason *"
            required
            value={reapplyDialog.reason}
            onChange={(e) => setReapplyDialog((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Reverse Application Dialog */}
      <Dialog
        open={reverseAppDialog.open}
        onClose={() => setReverseAppDialog({ open: false, eventId: '', amount: '', reason: '' })}
        title="Reverse Credit Application"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReverseAppDialog({ open: false, eventId: '', amount: '', reason: '' })}>Cancel</Button>
            <Button
              variant="danger"
              loading={reverseAppMutation.isPending}
              disabled={!reverseAppDialog.reason.trim()}
              onClick={() => reverseAppMutation.mutate()}
            >
              Confirm Reversal
            </Button>
          </>
        }
      >
        <Textarea
          label={`Reason to reverse ${formatCurrency(reverseAppDialog.amount)} application *`}
          required
          value={reverseAppDialog.reason}
          onChange={(e) => setReverseAppDialog((p) => ({ ...p, reason: e.target.value }))}
        />
      </Dialog>

      {/* Request Refund Dialog (Strictly Separated Source) */}
      <Dialog
        open={requestRefundDialog.open}
        onClose={() => setRequestRefundDialog({ open: false, sourceType: 'customer_credit', sourceId: '', amount: '', reason: '' })}
        title="Request Refund"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRequestRefundDialog({ open: false, sourceType: 'customer_credit', sourceId: '', amount: '', reason: '' })}>Cancel</Button>
            <Button
              loading={requestRefundMutation.isPending}
              disabled={!requestRefundDialog.sourceId || Number(requestRefundDialog.amount) <= 0 || !requestRefundDialog.reason.trim()}
              onClick={() => requestRefundMutation.mutate()}
            >
              Submit Refund Request
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
            <strong>Refund Policy Control:</strong> Refund requests and payouts remain locked until the business owner configures refund thresholds, approval roles, and GST refund rules.
          </div>

          <Select
            label="Refund From *"
            value={requestRefundDialog.sourceType}
            onChange={(e) => setRequestRefundDialog((p) => ({ ...p, sourceType: e.target.value, sourceId: '', amount: '' }))}
            options={[
              { value: 'customer_credit', label: 'Extra Customer Credit' },
              { value: 'unallocated_payment', label: 'Customer Advance Payment' },
            ]}
          />

          {requestRefundDialog.sourceType === 'customer_credit' ? (
            <Select
              label="Select Extra Credit *"
              value={requestRefundDialog.sourceId}
              onChange={(e) => {
                const match = credits.find((c) => c.id === e.target.value);
                setRequestRefundDialog((p) => ({
                  ...p,
                  sourceId: e.target.value,
                  amount: match ? String(match.remaining_unapplied_credit) : p.amount,
                }));
              }}
              options={[
                { value: '', label: 'Select available extra credit...' },
                ...credits
                  .filter((c) => Number(c.remaining_unapplied_credit || 0) > 0)
                  .map((c) => ({
                    value: c.id,
                    label: `${c.source_credit_document_number} — ${c.customer_name} (Available: ${formatCurrency(c.remaining_unapplied_credit)})`,
                  })),
              ]}
            />
          ) : (
            <Select
              label="Select Advance Payment *"
              value={requestRefundDialog.sourceId}
              onChange={(e) => {
                const match = unallocatedPayments.find((pay) => pay.id === e.target.value);
                setRequestRefundDialog((p) => ({
                  ...p,
                  sourceId: e.target.value,
                  amount: match ? String(match.unallocated_credit_amount ?? match.unallocated_amount ?? match.amount) : p.amount,
                }));
              }}
              options={[
                {
                  value: '',
                  label: paymentsQuery.isLoading
                    ? 'Loading advance payments...'
                    : unallocatedPayments.length === 0
                      ? 'No confirmed advance payments available'
                      : 'Select advance payment...',
                },
                ...unallocatedPayments.map((pay) => ({
                  value: pay.id,
                  label: `${pay.receipt_number || 'Advance Payment'} — ${pay.customer_name || 'Customer'} (Available: ${formatCurrency(pay.unallocated_credit_amount ?? pay.unallocated_amount ?? pay.amount)})`,
                })),
              ]}
            />
          )}

          <Input
            label="Refund Amount (₹) *"
            type="number"
            min="0.01"
            step="0.01"
            value={requestRefundDialog.amount}
            onChange={(e) => setRequestRefundDialog((p) => ({ ...p, amount: e.target.value }))}
          />
          <Textarea
            label="Refund Reason"
            required
            placeholder="Reason for refund..."
            value={requestRefundDialog.reason}
            onChange={(e) => setRequestRefundDialog((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Approve / Reject Refund Dialog */}
      <Dialog
        open={approveDialog.open}
        onClose={() => setApproveDialog({ open: false, refund: null, decision: 'approve', reason: '' })}
        title={approveDialog.decision === 'approve' ? 'Approve Refund Request' : 'Reject Refund Request'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setApproveDialog({ open: false, refund: null, decision: 'approve', reason: '' })}>Cancel</Button>
            <Button
              variant={approveDialog.decision === 'approve' ? 'primary' : 'danger'}
              loading={approveRefundMutation.isPending}
              disabled={approveDialog.decision === 'reject' && !approveDialog.reason.trim()}
              onClick={() => approveRefundMutation.mutate()}
            >
              Confirm {approveDialog.decision === 'approve' ? 'Approval' : 'Rejection'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-600">
            Refund of <strong>{formatCurrency(approveDialog.refund?.amount)}</strong> ({approveDialog.refund?.source_type}).
          </p>
          <Textarea
            label={approveDialog.decision === 'reject' ? 'Rejection Reason *' : 'Approval Note (optional)'}
            required={approveDialog.decision === 'reject'}
            value={approveDialog.reason}
            onChange={(e) => setApproveDialog((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Execute Refund Dialog */}
      <Dialog
        open={executeDialog.open}
        onClose={() => setExecuteDialog({ open: false, refund: null, refundMode: 'bank_transfer', payoutReference: '', executionDate: extractIstDate(new Date()) })}
        title="Execute Approved Refund Payout"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setExecuteDialog({ open: false, refund: null, refundMode: 'bank_transfer', payoutReference: '', executionDate: extractIstDate(new Date()) })}>Cancel</Button>
            <Button
              loading={executeRefundMutation.isPending}
              disabled={!executeDialog.payoutReference.trim()}
              onClick={() => executeRefundMutation.mutate()}
            >
              Record Payout
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Select
            label="Refund Mode *"
            value={executeDialog.refundMode}
            onChange={(e) => setExecuteDialog((p) => ({ ...p, refundMode: e.target.value }))}
            options={[
              { value: 'bank_transfer', label: 'Bank Transfer / NEFT / IMPS' },
              { value: 'upi', label: 'UPI Manual Payout' },
              { value: 'cheque', label: 'Cheque' },
              { value: 'cash', label: 'Cash' },
            ]}
          />
          <Input
            label="Payout Reference / UTR *"
            required
            placeholder="Bank UTR or transaction ref"
            value={executeDialog.payoutReference}
            onChange={(e) => setExecuteDialog((p) => ({ ...p, payoutReference: e.target.value }))}
          />
          <DatePicker
            label="Execution Date (IST)"
            value={executeDialog.executionDate}
            onChange={(e) => setExecuteDialog((p) => ({ ...p, executionDate: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Reverse Refund Dialog */}
      <Dialog
        open={reverseRefundDialog.open}
        onClose={() => setReverseRefundDialog({ open: false, refund: null, reason: '', payoutFailureReference: '' })}
        title="Reverse Executed Refund"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReverseRefundDialog({ open: false, refund: null, reason: '', payoutFailureReference: '' })}>Cancel</Button>
            <Button
              variant="danger"
              loading={reverseRefundMutation.isPending}
              disabled={!reverseRefundDialog.reason.trim()}
              onClick={() => reverseRefundMutation.mutate()}
            >
              Reverse Refund
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Bank Return / Failure Ref"
            placeholder="Optional bank bounce ref"
            value={reverseRefundDialog.payoutFailureReference}
            onChange={(e) => setReverseRefundDialog((p) => ({ ...p, payoutFailureReference: e.target.value }))}
          />
          <Textarea
            label="Reversal Reason *"
            required
            value={reverseRefundDialog.reason}
            onChange={(e) => setReverseRefundDialog((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>
    </div>
  );
}
