import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { AppIcon, Button, DatePicker, Dialog, Input, Select, Textarea, useToast } from './ui';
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
 * Supports both Office/Direct payments (with Cash auto-assign) and 2-stage Field Staff Custody
 * (Cash with Staff / Staff Personal UPI or Bank Account -> Verify Queue Handover / Advance).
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
  const canVerify = hasPermission('finance.payment.verify');
  const canViewAccounts = hasPermission('finance.ar.view') || canRecord;

  const [receivedBy, setReceivedBy] = useState('office'); // 'office' | 'staff'
  const [form, setForm] = useState({
    amount: '',
    paymentMode: defaultMode,
    receivingAccountId: '',
    collectedByStaffId: '',
    staffCollectionChannel: 'cash',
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
    staleTime: 10_000,
    refetchOnMount: 'always',
  });

  const staffListQuery = useQuery({
    queryKey: ['admin-finance-staff-list'],
    queryFn: () => restRequest('/api/v1/workforce/staff').catch(() => ({ staff: [] })),
    enabled: Boolean(open && canRecord),
    staleTime: 60_000,
  });

  const staffOptions = useMemo(() => {
    const list = staffListQuery.data?.staff || [];
    return [
      { value: '', label: 'Select staff member...' },
      ...list.map((s) => {
        const name = s.fullName || s.name || s.staffName || 'Staff Member';
        const code = s.staffCode || s.staff_code || '';
        return { value: s.dbId || s.id, label: code ? `${name} (${code})` : name };
      }),
    ];
  }, [staffListQuery.data]);

  const receivingAccounts = useMemo(() => {
    const raw = accountsQuery.data?.receivingAccounts || accountsQuery.data?.accounts || [];
    return Array.isArray(raw) ? raw.filter((a) => a.isActive !== false && a.is_active !== false) : [];
  }, [accountsQuery.data]);

  const cashAccounts = useMemo(
    () => receivingAccounts.filter((a) => String(a.accountType || a.account_type || '').toLowerCase() === 'cash'),
    [receivingAccounts]
  );

  const matchingAccounts = useMemo(() => {
    const mode = String(form.paymentMode || '').toLowerCase();
    if (mode === 'cash') return cashAccounts;
    if (mode === 'upi') {
      const upi = receivingAccounts.filter((a) => String(a.accountType || a.account_type || '').toLowerCase() === 'upi');
      return upi.length > 0 ? upi : receivingAccounts;
    }
    if (mode === 'bank_transfer' || mode === 'netbanking') {
      const bank = receivingAccounts.filter((a) => String(a.accountType || a.account_type || '').toLowerCase() === 'bank');
      return bank.length > 0 ? bank : receivingAccounts;
    }
    return receivingAccounts;
  }, [form.paymentMode, receivingAccounts, cashAccounts]);

  const noNonCashAccountsConfigured =
    canRecord
    && receivedBy === 'office'
    && form.paymentMode !== 'cash'
    && !accountsQuery.isLoading
    && !accountsQuery.isError
    && matchingAccounts.length === 0;

  useEffect(() => {
    if (!open) return;
    setError('');
    setReceivedBy('office');
    setIdempotencyKey(makeIdempotencyKey(customerId, bookingId));
    setForm({
      amount: suggestedAmount !== '' && suggestedAmount !== null && Number(suggestedAmount) > 0
        ? String(suggestedAmount)
        : '',
      paymentMode: defaultMode || 'cash',
      receivingAccountId: '',
      collectedByStaffId: '',
      staffCollectionChannel: 'cash',
      paymentDate: formatIstDate(),
      referenceNo: '',
      notes: '',
    });
  }, [open, customerId, bookingId, suggestedAmount, defaultMode]);

  useEffect(() => {
    if (!open || receivedBy === 'staff') return;
    const stillValid = form.receivingAccountId
      && matchingAccounts.some((a) => String(a.id) === String(form.receivingAccountId));
    if (stillValid) return;
    const preferred = matchingAccounts.find((a) => a.isDefault || a.is_default) || matchingAccounts[0] || null;
    const nextId = preferred?.id || '';
    if (String(form.receivingAccountId) !== String(nextId)) {
      setForm((f) => ({ ...f, receivingAccountId: nextId }));
    }
  }, [open, receivedBy, matchingAccounts, form.receivingAccountId, form.paymentMode]);

  const recordMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/finance/payments', {
        method: 'POST',
        body: { ...payload, idempotencyKey },
      }),
    onSuccess: (res) => {
      const isStaff = receivedBy === 'staff' && Boolean(form.collectedByStaffId);
      const isConfirmed = String(res?.payment?.verification_status || '').toLowerCase() === 'confirmed';
      toast.success(
        isStaff
          ? `Recorded ${res?.payment?.receipt_number || ''} under Staff Pending Handover.`
          : isConfirmed
          ? `Payment recorded and confirmed (${res?.payment?.receipt_number || 'receipt generated'}).`
          : `Payment recorded (${res?.payment?.receipt_number || 'receipt generated'}). Pending finance verification.`
      );
      queryClient.invalidateQueries({ queryKey: ['customer-finance-summary', customerId] });
      queryClient.invalidateQueries({ queryKey: ['customer-profile', customerId] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-customer-dues', customerId] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments-recent'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-staff-custody'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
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
    const isStaff = receivedBy === 'staff';
    if (isStaff && !form.collectedByStaffId) {
      setError('Select the field staff member who collected this payment.');
      return;
    }
    if (!isStaff && form.paymentMode !== 'cash' && !form.receivingAccountId) {
      setError('Select an active receiving account for non-cash payments.');
      return;
    }
    setError('');
    const effectiveMode = isStaff
      ? (form.staffCollectionChannel === 'staff_account' ? 'upi' : 'cash')
      : form.paymentMode;
    recordMutation.mutate({
      customerId,
      bookingId: bookingId || undefined,
      businessUnitId: businessUnitId || undefined,
      amount: amt,
      paymentMode: effectiveMode,
      receivingAccountId: isStaff ? null : (form.receivingAccountId || null),
      collectedByStaffId: isStaff ? form.collectedByStaffId : null,
      staffCollectionChannel: isStaff ? form.staffCollectionChannel : null,
      confirmImmediately: !isStaff && canVerify && effectiveMode === 'cash',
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
          ? `${customerName}${suggestedAmount > 0 ? ` · Outstanding ${formatCurrency(suggestedAmount)}` : ''}`
          : 'Creates an audited receipt entry in Finance'
      }
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={recordMutation.isPending}>
            {noNonCashAccountsConfigured ? 'Close' : 'Cancel'}
          </Button>
          {noNonCashAccountsConfigured ? (
            <Link href="/finance?tab=accounts_report" onClick={() => onClose?.()}>
              <Button variant="primary" icon="open_in_new">
                Open Receiving Accounts
              </Button>
            </Link>
          ) : (
            <Button
              type="submit"
              form="record-payment-form"
              variant="primary"
              loading={recordMutation.isPending}
              disabled={
                !canRecord
                || (receivedBy === 'office' && form.paymentMode !== 'cash' && (accountsQuery.isLoading || accountsQuery.isError || !form.receivingAccountId))
                || (receivedBy === 'staff' && !form.collectedByStaffId)
              }
            >
              {receivedBy === 'staff' ? 'Record as Staff Custody' : 'Record Payment'}
            </Button>
          )}
        </>
      }
    >
      {!canRecord ? (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          Your role does not have permission to record payments (<code>finance.payment.record</code>).
        </div>
      ) : (
        <form id="record-payment-form" onSubmit={handleSubmit} className="space-y-3">
          {error ? (
            <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {error}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 mr-1">Received By:</span>
            <button
              type="button"
              onClick={() => {
                setReceivedBy('office');
                setError('');
                setForm((f) => ({ ...f, collectedByStaffId: '', staffCollectionChannel: 'cash' }));
              }}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                receivedBy === 'office'
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Office / Direct
            </button>
            <button
              type="button"
              onClick={() => {
                setReceivedBy('staff');
                setError('');
              }}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                receivedBy === 'staff'
                  ? 'border-amber-600 bg-amber-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Field Staff (Cash / Staff Acct)
            </button>
          </div>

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
            {receivedBy === 'staff' ? (
              <Select
                label="How Staff Received It"
                value={form.staffCollectionChannel}
                options={[
                  { value: 'cash', label: 'Cash with Staff' },
                  { value: 'staff_account', label: 'Staff Personal UPI / Bank' },
                ]}
                onChange={(e) => setForm((f) => ({ ...f, staffCollectionChannel: e.target.value }))}
              />
            ) : (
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
            )}
          </div>

          {receivedBy === 'staff' ? (
            <>
              <Select
                label="Staff Member *"
                required
                value={form.collectedByStaffId}
                options={staffOptions}
                onChange={(e) => setForm((f) => ({ ...f, collectedByStaffId: e.target.value }))}
              />
              <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-950">
                Tracked under <strong>Pending Handover</strong> for the selected staff member (and shown on their Staff App).
                Office Cash/Bank updates only after you <strong>Confirm Handover</strong> or <strong>Convert to Advance</strong> in Verify Queue.
              </div>
            </>
          ) : form.paymentMode === 'cash' ? (
            cashAccounts.length > 0 ? (
              <Select
                label="Cash Drawer / Handover"
                value={form.receivingAccountId}
                options={cashAccounts.map((a) => ({
                  value: a.id,
                  label: `${a.name} (Cash${a.isDefault || a.is_default ? ' · Default' : ''})`,
                }))}
                onChange={(e) => setForm((f) => ({ ...f, receivingAccountId: e.target.value }))}
              />
            ) : (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                <div className="font-semibold">Cash in Hand (auto-assigned)</div>
                <div className="text-[11px] text-emerald-800 mt-0.5">
                  No bank or UPI account needed for cash payments.
                </div>
              </div>
            )
          ) : accountsQuery.isLoading ? (
            <p className="py-2 text-xs text-slate-500">Checking configured receiving accounts…</p>
          ) : accountsQuery.isError ? (
            <div className="space-y-1.5 rounded-md border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
              <p className="font-medium">Unable to load Finance receiving accounts.</p>
              <Button size="xs" variant="secondary" onClick={() => accountsQuery.refetch()}>
                Retry
              </Button>
            </div>
          ) : noNonCashAccountsConfigured ? (
            <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <AppIcon name="account_balance" size={16} className="text-slate-500 shrink-0 mt-0.5" />
              <p>
                No active {String(form.paymentMode).toUpperCase()} receiving account configured. Add one in{' '}
                <strong>Finance &rarr; Accounts</strong>, or switch to <strong>Cash</strong> / <strong>Field Staff</strong>.
              </p>
            </div>
          ) : (
            <Select
              label="Receiving Account *"
              required
              value={form.receivingAccountId}
              options={[
                ...matchingAccounts.map((a) => {
                  const typeTag = String(a.accountType || a.account_type || 'account').toUpperCase();
                  const defaultTag = a.isDefault || a.is_default ? ' · Default' : '';
                  const buTag = !businessUnitId && (a.businessUnitName || a.business_unit_name)
                    ? ` · ${a.businessUnitName || a.business_unit_name}`
                    : '';
                  return {
                    value: a.id,
                    label: `${a.name} (${typeTag}${defaultTag}${buTag})`,
                  };
                }),
              ]}
              onChange={(e) => setForm((f) => ({ ...f, receivingAccountId: e.target.value }))}
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="Payment Date (IST)"
              value={form.paymentDate}
              clearable={false}
              onChange={(val) => setForm((f) => ({ ...f, paymentDate: val }))}
            />
            <Input
              label={receivedBy === 'staff' || form.paymentMode === 'cash' ? 'Handover Ref (Optional)' : 'Reference / UTR #'}
              placeholder={receivedBy === 'staff' || form.paymentMode === 'cash' ? 'Optional hand-receipt #' : 'UPI / UTR #'}
              value={form.referenceNo}
              onChange={(e) => setForm((f) => ({ ...f, referenceNo: e.target.value }))}
            />
          </div>

          <Textarea
            label="Notes (Optional)"
            rows={2}
            placeholder="Any extra context for the finance team..."
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          />

          <p className="text-[11px] text-slate-500 border-t border-slate-200 pt-2">
            {receivedBy === 'staff' ? (
              <>Saved under <strong>Pending Verification</strong> until staff handover is confirmed in Finance <strong>Verify Queue</strong>.</>
            ) : canVerify && form.paymentMode === 'cash' ? (
              <>Auto-confirmed immediately with an automatic receipt number and ledger entry.</>
            ) : (
              <>Saved to Finance <strong>Verify Queue</strong> as <strong>Pending Verification</strong> with an automatic receipt number.</>
            )}
          </p>
        </form>
      )}
    </Dialog>
  );
}
