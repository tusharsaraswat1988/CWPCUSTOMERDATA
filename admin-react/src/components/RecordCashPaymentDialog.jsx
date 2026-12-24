import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Dialog, Input, Select, Textarea, useToast } from './ui';
import { restRequest, formatCurrency, formatIstDate } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';

function makeIdempotencyKey(customerId, bookingId) {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `pay-${customerId || 'cust'}-${bookingId || 'acct'}-${rand}`.slice(0, 120);
}

/**
 * Authorized payment recording dialog using canonical POST /api/v1/finance/payments.
 * Never mutates booking payment status directly in the frontend.
 */
export function RecordCashPaymentDialog({
  open,
  onClose,
  customerId,
  customerName = '',
  bookingId = null,
  businessUnitId = null,
  suggestedAmount = '',
  defaultMode = 'cash',
  onSuccess,
}) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canRecord = hasPermission('finance.payment.record');
  const canViewAccounts = hasPermission('finance.ar.view') || canRecord;

  const [form, setForm] = useState({
    amount: '',
    paymentMode: defaultMode,
    receivingAccountId: '',
    paymentDate: formatIstDate(),
    referenceNo: '',
    notes: '',
  });
  const [error, setError] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');

  const accountsQuery = useQuery({
    queryKey: ['finance', 'receiving-accounts', businessUnitId || 'all'],
    queryFn: () =>
      restRequest(
        `/api/v1/finance/receiving-accounts${
          businessUnitId ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''
        }`
      ),
    enabled: Boolean(open && canViewAccounts),
    staleTime: 60_000,
  });

  const receivingAccounts = useMemo(() => {
    const raw = accountsQuery.data?.receivingAccounts || accountsQuery.data?.accounts || [];
    return Array.isArray(raw) ? raw.filter((a) => a.isActive !== false && a.is_active !== false) : [];
  }, [accountsQuery.data]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setIdempotencyKey(makeIdempotencyKey(customerId, bookingId));
    setForm({
      amount: suggestedAmount !== '' && suggestedAmount !== null && Number(suggestedAmount) > 0
        ? String(suggestedAmount)
        : '',
      paymentMode: defaultMode || 'cash',
      receivingAccountId: '',
      paymentDate: formatIstDate(),
      referenceNo: '',
      notes: '',
    });
  }, [open, customerId, bookingId, suggestedAmount, defaultMode]);

  useEffect(() => {
    if (!open || form.receivingAccountId || receivingAccounts.length === 0) return;
    const preferred =
      receivingAccounts.find((a) => String(a.accountType || a.account_type || '').toLowerCase() === form.paymentMode) ||
      receivingAccounts.find((a) => a.isDefault || a.is_default) ||
      receivingAccounts[0];
    if (preferred?.id) {
      setForm((f) => ({ ...f, receivingAccountId: preferred.id }));
    }
  }, [open, receivingAccounts, form.receivingAccountId, form.paymentMode]);

  const recordMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/finance/payments', {
        method: 'POST',
        body: { ...payload, idempotencyKey },
      }),
    onSuccess: (res) => {
      toast.success(
        `Payment recorded (${res?.payment?.receipt_number || 'receipt generated'}). Pending finance verification per policy.`
      );
      queryClient.invalidateQueries({ queryKey: ['customer-finance-summary', customerId] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      onSuccess?.(res);
      onClose?.();
    },
    onError: (err) => {
      const msg = err?.message || 'Unable to record payment.';
      setError(msg);
      toast.error(msg);
    },
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!canRecord) {
      setError('Your role does not have permission to record payments.');
      return;
    }
    const amt = Number(form.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a valid amount greater than ₹0.');
      return;
    }
    if (!form.receivingAccountId) {
      setError('Select an active receiving account.');
      return;
    }
    setError('');
    recordMutation.mutate({
      customerId,
      bookingId: bookingId || undefined,
      businessUnitId: businessUnitId || undefined,
      amount: amt,
      paymentMode: form.paymentMode,
      receivingAccountId: form.receivingAccountId,
      paymentDate: form.paymentDate || formatIstDate(),
      referenceNo: form.referenceNo.trim() || undefined,
      notes: form.notes.trim() || undefined,
    });
  };

  return (
    <Dialog
      open={Boolean(open && customerId)}
      onClose={() => !recordMutation.isPending && onClose?.()}
      title="Record Payment"
      subtitle={
        customerName
          ? `${customerName}${suggestedAmount > 0 ? ` · Suggested due ${formatCurrency(suggestedAmount)}` : ''}`
          : 'Creates an audited receipt entry in Finance'
      }
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={recordMutation.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="record-payment-form"
            variant="primary"
            icon="payments"
            loading={recordMutation.isPending}
            disabled={!canRecord || receivingAccounts.length === 0}
          >
            Record Payment
          </Button>
        </>
      }
    >
      {!canRecord ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          Your role does not have permission to record payments (`finance.payment.record`).
        </div>
      ) : (
        <form id="record-payment-form" onSubmit={handleSubmit} className="space-y-3">
          {error ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {error}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Amount (₹)"
              type="number"
              min="1"
              step="0.01"
              required
              placeholder="0.00"
              value={form.amount}
              onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
            />
            <Select
              label="Payment Method"
              value={form.paymentMode}
              options={[
                { value: 'cash', label: 'Cash' },
                { value: 'upi', label: 'UPI' },
                { value: 'bank_transfer', label: 'Bank Transfer' },
                { value: 'netbanking', label: 'Net Banking' },
              ]}
              onChange={(e) => setForm((f) => ({ ...f, paymentMode: e.target.value }))}
            />
          </div>

          <Select
            label="Receiving Account"
            required
            value={form.receivingAccountId}
            options={[
              {
                value: '',
                label: accountsQuery.isLoading
                  ? 'Loading accounts…'
                  : receivingAccounts.length === 0
                    ? 'No active receiving accounts configured'
                    : 'Select receiving account…',
              },
              ...receivingAccounts.map((a) => ({
                value: a.id,
                label: `${a.name} (${String(a.accountType || a.account_type || 'account').toUpperCase()})`,
              })),
            ]}
            onChange={(e) => setForm((f) => ({ ...f, receivingAccountId: e.target.value }))}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="Payment Date (IST)"
              value={form.paymentDate}
              clearable={false}
              onChange={(val) => setForm((f) => ({ ...f, paymentDate: val }))}
            />
            <Input
              label="Reference / Receipt Ref"
              placeholder={form.paymentMode === 'cash' ? 'Optional hand-receipt #' : 'UPI / UTR #'}
              value={form.referenceNo}
              onChange={(e) => setForm((f) => ({ ...f, referenceNo: e.target.value }))}
            />
          </div>

          <Textarea
            label="Notes (Optional)"
            rows={2}
            placeholder="Collection remarks, collected by staff name, etc."
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          />

          <p className="text-[11px] text-slate-500 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2">
            Payments are saved to the Finance ledger as <strong>Pending Verification</strong> and audited with an automatic receipt number. Invoices and bookings are settled only through Finance verification and allocation.
          </p>
        </form>
      )}
    </Dialog>
  );
}
