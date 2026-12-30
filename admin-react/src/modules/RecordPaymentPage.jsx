import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from 'wouter';
import {
  Button,
  Card,
  DatePicker,
  Input,
  Select,
  StatusBadge,
  useToast,
} from '../components/ui';
import { CustomerSearchSelector } from '../components/CustomerSearchSelector';
import { DependencyErrorBanner } from '../components/OperationalStatePanel';
import {
  buildRecordPaymentPayload,
  invalidatePaymentQueries,
} from '../lib/paymentFormHelpers';
import {
  restRequest,
  formatCurrency,
  extractIstDate,
} from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { formatBusinessStatus } from '../lib/businessLanguage';
import { useAuth } from '../lib/authContext';

function makeIdempotencyKey() {
  return `fin-pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function verificationTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'confirmed' || s === 'verified' || s === 'approved') return 'success';
  if (s === 'pending_verification' || s === 'pending') return 'warning';
  if (s === 'rejected' || s === 'reversed') return 'danger';
  return 'neutral';
}

export default function RecordPaymentPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canRecordPayment = hasPermission('finance.payment.record');
  const canVerifyPayment = hasPermission('finance.payment.verify');

  const rawSearch = useSearch();
  const queryParams = useMemo(() => new URLSearchParams(rawSearch || ''), [rawSearch]);
  const initialSearch = queryParams.get('search') || '';
  const initialCustomerId = queryParams.get('customerId') || '';
  const initialCustomerName = queryParams.get('customerName') || '';
  const initialCustomerPhone = queryParams.get('customerPhone') || '';
  const initialAmount = queryParams.get('amount') || '';
  const initialBookingId = queryParams.get('bookingId') || '';
  const initialBuId = queryParams.get('buId') || '';
  const initialInvoiceNumber = queryParams.get('invoiceNumber') || '';

  const [selectedCustomer, setSelectedCustomer] = useState(() =>
    initialCustomerId
      ? {
          id: initialCustomerId,
          name: initialCustomerName || 'Customer',
          phone: initialCustomerPhone || '',
          business_unit_id: initialBuId || '',
        }
      : null
  );
  const [searchPrefill, setSearchPrefill] = useState(initialSearch);
  const [receivedBy, setReceivedBy] = useState('office'); // 'office' | 'staff'
  const [recordIdempKey, setRecordIdempKey] = useState(() => makeIdempotencyKey());
  const [lastRecorded, setLastRecorded] = useState(null);

  const [form, setForm] = useState(() => ({
    customerId: initialCustomerId,
    bookingId: initialBookingId,
    businessUnitId: initialBuId,
    amount: initialAmount,
    paymentDate: extractIstDate(new Date()),
    paymentMode: 'cash',
    receivingAccountId: '',
    collectedByStaffId: '',
    staffCollectionChannel: 'cash',
    referenceNumber: '',
    notes: initialInvoiceNumber ? `Payment against ${initialInvoiceNumber}` : '',
  }));

  // Sync URL prefill if navigating here again with query parameters
  useEffect(() => {
    if (initialCustomerId) {
      setSelectedCustomer({
        id: initialCustomerId,
        name: initialCustomerName || 'Customer',
        phone: initialCustomerPhone || '',
        business_unit_id: initialBuId || '',
      });
      setForm((prev) => ({
        ...prev,
        customerId: initialCustomerId,
        bookingId: initialBookingId || '',
        businessUnitId: initialBuId || prev.businessUnitId,
        amount: initialAmount || prev.amount,
        notes: initialInvoiceNumber ? `Payment against ${initialInvoiceNumber}` : prev.notes,
      }));
    } else if (initialSearch) {
      setSearchPrefill(initialSearch);
    }
  }, [initialCustomerId, initialCustomerName, initialCustomerPhone, initialAmount, initialBookingId, initialBuId, initialInvoiceNumber, initialSearch]);

  // --- Bootstrap (BUs & Receiving Accounts) ---
  const bootstrapQuery = useQuery({
    queryKey: ['admin-finance-bootstrap', 'all'],
    queryFn: () => restRequest('/api/v1/finance/bootstrap'),
  });
  const businessUnits = useMemo(() => bootstrapQuery.data?.businessUnits || [], [bootstrapQuery.data]);
  const receivingAccounts = useMemo(() => bootstrapQuery.data?.receivingAccounts || [], [bootstrapQuery.data]);

  const scopedAccounts = useMemo(
    () =>
      receivingAccounts.filter((a) => {
        if (a.is_active === false || a.isActive === false) return false;
        if (form.businessUnitId) {
          return String(a.business_unit_id || a.businessUnitId) === String(form.businessUnitId);
        }
        return true;
      }),
    [receivingAccounts, form.businessUnitId]
  );

  const cashAccounts = useMemo(
    () => scopedAccounts.filter((a) => String(a.account_type || a.accountType || '').toLowerCase() === 'cash'),
    [scopedAccounts]
  );

  const matchingAccounts = useMemo(() => {
    const mode = String(form.paymentMode || '').toLowerCase();
    if (mode === 'cash') return cashAccounts;
    if (mode === 'upi') {
      const upi = scopedAccounts.filter((a) => String(a.account_type || a.accountType || '').toLowerCase() === 'upi');
      return upi.length > 0 ? upi : scopedAccounts;
    }
    if (mode === 'bank_transfer' || mode === 'netbanking') {
      const bank = scopedAccounts.filter((a) => String(a.account_type || a.accountType || '').toLowerCase() === 'bank');
      return bank.length > 0 ? bank : scopedAccounts;
    }
    return scopedAccounts;
  }, [form.paymentMode, scopedAccounts, cashAccounts]);

  // Auto-select best active receiving account when mode/BU changes
  useEffect(() => {
    if (receivedBy === 'staff') return;
    const stillValid =
      form.receivingAccountId &&
      matchingAccounts.some((a) => String(a.id) === String(form.receivingAccountId));
    if (stillValid) return;
    const preferred = matchingAccounts.find((a) => a.is_default || a.isDefault) || matchingAccounts[0] || null;
    const nextId = preferred ? preferred.id : '';
    if (String(form.receivingAccountId) !== String(nextId)) {
      setForm((prev) => ({ ...prev, receivingAccountId: nextId }));
    }
  }, [receivedBy, form.paymentMode, form.businessUnitId, matchingAccounts, form.receivingAccountId]);

  // --- Staff list for Field Staff custody ---
  const staffListQuery = useQuery({
    queryKey: ['admin-finance-staff-list'],
    queryFn: () => restRequest('/api/v1/workforce/staff'),
    staleTime: 60_000,
    enabled: receivedBy === 'staff' && canRecordPayment,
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

  // --- Customer pending dues ---
  const customerDuesQuery = useQuery({
    queryKey: ['admin-finance-customer-dues', form.customerId],
    queryFn: () => restRequest(`/api/v1/finance/customers/${encodeURIComponent(form.customerId)}/dues`),
    enabled: Boolean(canRecordPayment && form.customerId),
    staleTime: 30_000,
  });

  const dueItems = useMemo(() => {
    const data = customerDuesQuery.data || {};
    const invoices = Array.isArray(data.canonicalInvoices)
      ? data.canonicalInvoices.map((inv) => ({
          id: inv.id,
          kind: 'invoice',
          bookingId: inv.booking_id || '',
          label: `${inv.invoice_number || inv.document_number || 'Invoice'}${inv.contract_number ? ` · ${inv.contract_number}` : ''}`,
          dueDate: inv.due_date || inv.issue_date,
          dueAmount: Number(inv.outstanding_balance || 0),
        }))
      : [];
    const bookings = Array.isArray(data.legacyUninvoicedBookings)
      ? data.legacyUninvoicedBookings.map((b) => ({
          id: b.id,
          kind: 'booking',
          bookingId: b.id,
          label: b.package_name || b.service_name || 'Legacy Booking',
          dueDate: b.end_date || b.start_date,
          dueAmount: Number(b.due_amount || 0),
        }))
      : [];
    return [...invoices, ...bookings].filter((item) => item.dueAmount > 0);
  }, [customerDuesQuery.data]);

  const totalCustomerDue = useMemo(
    () => dueItems.reduce((sum, item) => sum + Number(item.dueAmount || 0), 0),
    [dueItems]
  );

  // --- Right-rail snapshots: recent payments + pending staff custody ---
  const recentPaymentsQuery = useQuery({
    queryKey: ['admin-finance-payments-recent'],
    queryFn: () => restRequest('/api/v1/finance/payments?limit=8'),
  });
  const recentPayments = useMemo(() => recentPaymentsQuery.data?.payments || [], [recentPaymentsQuery.data]);

  const staffCustodyQuery = useQuery({
    queryKey: ['admin-finance-staff-custody', 'all'],
    queryFn: () =>
      restRequest('/api/v1/finance/staff-custody'),
  });
  const staffCustodySummary = useMemo(() => staffCustodyQuery.data?.summary || [], [staffCustodyQuery.data]);

  // --- Submit mutation ---
  const recordPaymentMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/finance/payments', {
        method: 'POST',
        body: buildRecordPaymentPayload({
          form,
          receivedBy,
          paymentDateFallback: extractIstDate(new Date()),
          idempotencyKey: recordIdempKey,
          confirmImmediately: canVerifyPayment && form.paymentMode === 'cash',
        }),
      }),
    onSuccess: (res) => {
      const pay = res?.payment || {};
      const isStaff = receivedBy === 'staff' && Boolean(form.collectedByStaffId);
      const isConfirmed = String(pay.verification_status || '').toLowerCase() === 'confirmed';
      toast.success(
        isStaff
          ? `Recorded ${pay.receipt_number || ''} under Staff Pending Handover.`
          : isConfirmed
          ? `Payment ${pay.receipt_number || ''} recorded and confirmed.`
          : `Payment ${pay.receipt_number || ''} recorded (pending verification).`
      );
      setLastRecorded({
        receiptNumber: pay.receipt_number || '',
        amount: pay.amount || form.amount,
        customerName: selectedCustomer?.name || 'Customer',
        isStaff,
        isConfirmed,
      });
      setRecordIdempKey(makeIdempotencyKey());
      setSelectedCustomer(null);
      setSearchPrefill('');
      setReceivedBy('office');
      setForm({
        customerId: '',
        bookingId: '',
        businessUnitId: '',
        amount: '',
        paymentDate: extractIstDate(new Date()),
        paymentMode: 'cash',
        receivingAccountId: '',
        collectedByStaffId: '',
        staffCollectionChannel: 'cash',
        referenceNumber: '',
        notes: '',
      });
      invalidatePaymentQueries(queryClient);
    },
    onError: (err) => toast.error(err?.message || 'Failed to record payment.'),
  });

  if (!canRecordPayment) {
    return (
      <Card title="Record Payment" subtitle="Permission Required">
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
          Your current role does not have permission to record customer payments.
        </div>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Main Focused Cashier Form */}
      <div className="lg:col-span-8 space-y-4">
        {bootstrapQuery.isError ? (
          <DependencyErrorBanner
            title="Payment settings could not be loaded"
            message="Retry to load business units and receiving accounts before recording a payment."
            lastUpdatedAt={bootstrapQuery.dataUpdatedAt || null}
            onRetry={() => bootstrapQuery.refetch()}
          />
        ) : null}
        {receivedBy === 'staff' && staffListQuery.isError ? (
          <DependencyErrorBanner
            title="Staff list could not be loaded"
            message={staffListQuery.error?.message || 'Field staff collection is disabled until staff records load.'}
            lastUpdatedAt={staffListQuery.dataUpdatedAt || null}
            onRetry={() => staffListQuery.refetch()}
          />
        ) : null}
        {lastRecorded ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-950">
            <div>
              <span className="font-semibold">
                {lastRecorded.isStaff
                  ? 'Saved under Staff Pending Handover:'
                  : lastRecorded.isConfirmed
                  ? 'Payment recorded & confirmed:'
                  : 'Payment recorded:'}
              </span>{' '}
              <span className="font-mono font-semibold">{lastRecorded.receiptNumber}</span> ·{' '}
              {formatCurrency(lastRecorded.amount)} from <strong>{lastRecorded.customerName}</strong>
            </div>
            <div className="flex items-center gap-2">
              {lastRecorded.isConfirmed ? (
                <Link href="/finance?tab=ledger" className="text-emerald-900 font-semibold underline">
                  View Payment Ledger
                </Link>
              ) : (
                <Link href="/finance?tab=verification" className="text-emerald-900 font-semibold underline">
                  Open Verify Queue
                </Link>
              )}
              <button
                type="button"
                onClick={() => setLastRecorded(null)}
                className="text-emerald-700 hover:underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        <Card
          title="Record Customer Payment"
          subtitle="Fast entry for Cash, UPI, Bank Transfer, or cash collected by Field Staff."
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <CustomerSearchSelector
                label="Customer *"
                searchOnDemand
                initialQuery={searchPrefill}
                selectedCustomerId={form.customerId}
                selectedCustomer={selectedCustomer}
                onSelect={(cust) => {
                  setSelectedCustomer(cust);
                  setForm((prev) => ({
                    ...prev,
                    customerId: cust ? String(cust.id) : '',
                    bookingId: '',
                    businessUnitId: cust
                      ? prev.businessUnitId || cust.business_unit_id || cust.businessUnitId || ''
                      : prev.businessUnitId,
                  }));
                }}
              />
            </div>

            {form.customerId ? (
              <div className="md:col-span-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs">
                {customerDuesQuery.isError ? (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-amber-950">
                    <span>Customer dues could not be loaded. Retry to check the outstanding balance.</span>
                    <button
                      type="button"
                      disabled={customerDuesQuery.isFetching}
                      onClick={() => customerDuesQuery.refetch()}
                      className="font-semibold underline disabled:opacity-60"
                    >
                      Retry
                    </button>
                  </div>
                ) : customerDuesQuery.isFetching || customerDuesQuery.isPending ? (
                  <span role="status" className="text-amber-800">Checking customer due amount...</span>
                ) : dueItems.length === 0 ? (
                  <span className="text-emerald-700 font-medium">
                    No pending due amount for this customer. You can still record an advance payment.
                  </span>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-amber-900">
                        Total Pending Due: {formatCurrency(totalCustomerDue)} ({dueItems.length} item{dueItems.length > 1 ? 's' : ''})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            amount: String(totalCustomerDue),
                            bookingId: dueItems.length === 1 ? dueItems[0].bookingId : '',
                          }))
                        }
                        className="text-blue-700 hover:underline font-medium"
                      >
                        Use Total Due ({formatCurrency(totalCustomerDue)})
                      </button>
                    </div>
                    <div className="space-y-1">
                      {dueItems.map((item) => {
                        const dueDate = formatIstDateDisplay(item.dueDate, { compact: true });
                        const isSelected = item.bookingId && String(form.bookingId) === String(item.bookingId);
                        return (
                          <div
                            key={`${item.kind}-${item.id}`}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/90 border px-2.5 py-1.5 ${
                              isSelected ? 'border-blue-500 ring-1 ring-blue-500' : 'border-amber-200/80'
                            }`}
                          >
                            <div className="text-slate-700">
                              <span className="font-medium text-slate-900">{item.label}</span>
                              <span className="ml-2 text-slate-500">Due: {dueDate}</span>
                              {isSelected ? (
                                <span className="ml-2 text-blue-700 font-medium">· Linked</span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-amber-900 tabular-nums">
                                {formatCurrency(item.dueAmount)}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setForm((prev) => ({
                                    ...prev,
                                    bookingId: item.bookingId || '',
                                    amount: String(item.dueAmount),
                                  }))
                                }
                                className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-200"
                              >
                                {item.bookingId ? 'Fill & Link' : 'Fill Amount'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            <div className="md:col-span-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 mr-1">Received By:</span>
                <button
                  type="button"
                  onClick={() => {
                    setReceivedBy('office');
                    setForm((p) => ({ ...p, collectedByStaffId: '', staffCollectionChannel: 'cash' }));
                  }}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    receivedBy === 'office'
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Office / Direct
                </button>
                <button
                  type="button"
                  onClick={() => setReceivedBy('staff')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    receivedBy === 'staff'
                      ? 'border-amber-600 bg-amber-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Field Staff (Cash / Staff Acct)
                </button>
              </div>
            </div>

            <DatePicker
              label="Payment Date (IST)"
              value={form.paymentDate}
              clearable={false}
              onChange={(val) => setForm(prev => ({ ...prev, paymentDate: val }))}
            />
            <Select
              label="Business Unit"
              value={form.businessUnitId}
              onChange={(e) => {
                const nextBu = e.target.value;
                setForm((prev) => ({
                  ...prev,
                  businessUnitId: nextBu,
                  receivingAccountId: '',
                }));
              }}
              options={[
                { value: '', label: 'Select Business Unit...' },
                ...businessUnits.map((bu) => ({ value: bu.id, label: bu.name || bu.code || bu.id })),
              ]}
            />

            <Input
              label="Amount (INR) *"
              type="number"
              min="1"
              step="0.01"
              placeholder="e.g. 1600"
              value={form.amount}
              onChange={(e) => setForm(prev => ({ ...prev, amount: e.target.value }))}
            />

            {receivedBy === 'staff' ? (
              <>
                <Select
                  label="Staff Member *"
                  value={form.collectedByStaffId}
                  onChange={(e) => setForm(prev => ({ ...prev, collectedByStaffId: e.target.value }))}
                  options={staffOptions}
                />
                <Select
                  label="How Staff Received It"
                  value={form.staffCollectionChannel}
                  onChange={(e) => setForm(prev => ({ ...prev, staffCollectionChannel: e.target.value }))}
                  options={[
                    { value: 'cash', label: 'Cash with Staff' },
                    { value: 'staff_account', label: 'Staff Personal UPI / Bank Account' },
                  ]}
                />
                <Input
                  label="Receipt / Handover Note (Optional)"
                  placeholder="e.g. Received at customer site"
                  value={form.referenceNumber}
                  onChange={(e) => setForm(prev => ({ ...prev, referenceNumber: e.target.value }))}
                />
                <div className="md:col-span-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950">
                  This payment stays under <strong>Pending Handover</strong> for the selected staff member (and shows on their Staff App).
                  Office Cash/Bank updates only after you <strong>Confirm Handover</strong> or <strong>Convert to Salary Advance</strong> in{' '}
                  <Link href="/finance?tab=verification" className="underline font-semibold">Verify Queue</Link>.
                </div>
              </>
            ) : (
              <>
                <Select
                  label="Payment Mode"
                  value={form.paymentMode}
                  onChange={(e) => setForm(prev => ({ ...prev, paymentMode: e.target.value }))}
                  options={[
                    { value: 'cash', label: 'Cash' },
                    { value: 'upi', label: 'UPI' },
                    { value: 'bank_transfer', label: 'Bank Transfer / NEFT / IMPS' },
                    { value: 'netbanking', label: 'Netbanking' },
                  ]}
                />
                {form.paymentMode === 'cash' ? (
                  cashAccounts.length > 0 ? (
                    <Select
                      label="Cash Drawer / Handover"
                      value={form.receivingAccountId}
                      onChange={(e) => setForm(prev => ({ ...prev, receivingAccountId: e.target.value }))}
                      options={cashAccounts.map((a) => ({
                        value: a.id,
                        label: `${a.name} (Cash${a.is_default || a.isDefault ? ' · Default' : ''})`,
                      }))}
                    />
                  ) : (
                    <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs text-emerald-900">
                      <div>
                        <div className="font-semibold">Cash in Hand (auto-assigned)</div>
                        <div className="text-[11px] text-emerald-800 mt-0.5">
                          No bank or UPI account needed for cash payments.
                        </div>
                      </div>
                    </div>
                  )
                ) : (
                  <Select
                    label="Receiving Account *"
                    value={form.receivingAccountId}
                    onChange={(e) => setForm(prev => ({ ...prev, receivingAccountId: e.target.value }))}
                    options={[
                      ...(matchingAccounts.length === 0
                        ? [{ value: '', label: 'No active receiving accounts for selected BU' }]
                        : []),
                      ...matchingAccounts.map((a) => {
                        const typeTag = String(a.account_type || a.accountType || 'acct').toUpperCase();
                        const defaultTag = a.is_default || a.isDefault ? ' · Default' : '';
                        const buTag = !form.businessUnitId && (a.business_unit_name || a.businessUnitName)
                          ? ` · ${a.business_unit_name || a.businessUnitName}`
                          : '';
                        return { value: a.id, label: `${a.name} (${typeTag}${defaultTag}${buTag})` };
                      }),
                    ]}
                  />
                )}
                <Input
                  label={form.paymentMode === 'cash' ? 'Receipt / Note Ref (Optional)' : 'Reference / UTR No.'}
                  placeholder={form.paymentMode === 'cash' ? 'e.g. Paid at studio counter' : 'e.g. 432198765432'}
                  value={form.referenceNumber}
                  onChange={(e) => setForm(prev => ({ ...prev, referenceNumber: e.target.value }))}
                />
              </>
            )}

            <div className="md:col-span-2">
              <Input
                label="Notes (Optional)"
                placeholder="Any extra context for the finance team..."
                value={form.notes}
                onChange={(e) => setForm(prev => ({ ...prev, notes: e.target.value }))}
              />
            </div>

            <div className="md:col-span-2 flex flex-wrap items-center gap-3 pt-1">
              <Button
                variant="primary"
                loading={recordPaymentMutation.isPending}
                disabled={
                  recordPaymentMutation.isPending || bootstrapQuery.isError || bootstrapQuery.isPending ||
                  (receivedBy === 'staff' && !staffListQuery.isSuccess) ||
                  !form.customerId.trim() ||
                  !form.amount ||
                  Number(form.amount) <= 0 ||
                  (receivedBy === 'staff' && !form.collectedByStaffId) ||
                  (receivedBy === 'office' && form.paymentMode !== 'cash' && !form.receivingAccountId)
                }
                onClick={() => recordPaymentMutation.mutate()}
              >
                {recordPaymentMutation.isPending
                  ? 'Recording...'
                  : receivedBy === 'staff'
                  ? 'Record as Staff Custody'
                  : 'Record Payment'}
              </Button>
              <span className="text-[11px] text-slate-500">
                {receivedBy === 'staff'
                  ? 'Saved under Staff Pending Handover until confirmed in Verify Queue.'
                  : canVerifyPayment && form.paymentMode === 'cash'
                  ? 'Cash is confirmed immediately with receipt and ledger entry.'
                  : form.paymentMode !== 'cash'
                  ? 'Bank and UPI payments wait in the Verify Queue for finance confirmation.'
                  : 'Saved to Verify Queue until confirmed by Finance.'}{' '}
                (Recorded = receipt logged; Verified = money settled; Allocated = applied to bill.)
              </span>
            </div>
          </div>
        </Card>
      </div>

      {/* Right Rail: Staff Pending Handover & Recent Entries */}
      <div className="lg:col-span-4 space-y-4">
        <Card
          title="Cash / UPI Held by Staff"
          subtitle="Pending handover to office"
          actions={
            <Link href="/finance?tab=verification" className="text-xs font-semibold text-blue-700 hover:underline">
              Verify Queue →
            </Link>
          }
        >
          {staffCustodyQuery.isPending ? (
            <div className="text-xs text-slate-500">Loading staff handover summary...</div>
          ) : staffCustodyQuery.isError ? (
            <DependencyErrorBanner
              title="Staff handover data unavailable"
              message={staffCustodyQuery.error?.message || 'Unable to verify pending staff cash handovers.'}
              lastUpdatedAt={staffCustodyQuery.dataUpdatedAt || null}
              onRetry={() => staffCustodyQuery.refetch()}
            />
          ) : staffCustodySummary.length === 0 ? (
            <div className="text-xs text-slate-500">No pending staff cash handovers right now.</div>
          ) : (
            <div className="space-y-2">
              {staffCustodySummary.map((s) => (
                <div
                  key={s.staff_id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">{s.staff_name}</div>
                    <div className="text-[11px] text-slate-600">{s.payment_count} pending payment(s)</div>
                  </div>
                  <div className="font-bold text-amber-900 tabular-nums">{formatCurrency(s.total_amount)}</div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card
          title="Recent Entries"
          subtitle="Latest recorded payments"
          actions={
            <Link href="/finance?tab=ledger" className="text-xs font-semibold text-blue-700 hover:underline">
              Full Ledger →
            </Link>
          }
        >
          {recentPaymentsQuery.isLoading ? (
            <div className="text-xs text-slate-500">Loading recent entries...</div>
          ) : recentPayments.length === 0 ? (
            <div className="text-xs text-slate-500">No payments recorded yet.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentPayments.slice(0, 6).map((p) => {
                const vs = p.verification_status || p.status || 'pending';
                return (
                  <div key={p.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{p.customer_name || 'Customer'}</div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">{p.receipt_number || p.id}</div>
                      {p.custody_status === 'held_by_staff' && vs === 'pending_verification' ? (
                        <div className="text-[11px] text-amber-800 font-medium">
                          Held by {p.collected_by_staff_name || 'Staff'}
                        </div>
                      ) : null}
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <div className="font-semibold text-slate-900 tabular-nums">{formatCurrency(p.amount)}</div>
                      <StatusBadge label={formatBusinessStatus(vs)} tone={verificationTone(vs)} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
