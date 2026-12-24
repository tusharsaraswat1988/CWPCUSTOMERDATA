import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearch } from 'wouter';
import { parseDrillDownSearch } from '../lib/drillDown';
import {
  restRequest,
  formatCurrency,
  formatIstDateTime,
  extractIstDate,
} from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  DatePicker,
  Dialog,
  Drawer,
  Input,
  KpiCard,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui';
import {
  DatabaseUnavailableCard,
  NotIntegratedNotice,
  PersistenceStatusPill,
} from '../components/OperationalStatePanel';
import { CustomerSearchSelector } from '../components/CustomerSearchSelector';
import { BillingDocumentsTab } from './billing/BillingDocumentsTab';
import { CustomerCreditsAndRefundsTab } from './billing/CustomerCreditsAndRefundsTab';
import { BillingSettingsTab } from './billing/BillingSettingsTab';

export function isPaymentConfirmed(payment) {
  const vs = String(payment?.verification_status || payment?.verificationStatus || payment?.status || '')
    .toLowerCase()
    .trim();
  return vs === 'confirmed' || vs === 'verified' || vs === 'approved';
}

export function isPaymentPendingVerification(payment) {
  const vs = String(payment?.verification_status || payment?.verificationStatus || payment?.status || '')
    .toLowerCase()
    .trim();
  return vs === 'pending_verification' || vs === 'pending';
}

export function paymentVerificationTone(status) {
  const s = String(status || '').toLowerCase().trim();
  if (s === 'confirmed' || s === 'verified' || s === 'approved') return 'success';
  if (s === 'pending_verification' || s === 'pending') return 'warning';
  if (s === 'rejected' || s === 'reversed' || s === 'cancelled') return 'danger';
  return 'neutral';
}

/**
 * Computes separated confirmed vs pending totals so unverified payments
 * never reduce confirmed receivables or inflate confirmed collections.
 */
export function summarizePaymentsByVerification(payments = []) {
  let confirmedTotal = 0;
  let pendingTotal = 0;
  let pendingCount = 0;
  let rejectedTotal = 0;
  let unallocatedConfirmed = 0;

  for (const p of payments) {
    const amt = Number(p?.amount || 0);
    if (!Number.isFinite(amt)) continue;
    const vs = String(p?.verification_status || p?.verificationStatus || p?.status || '').toLowerCase().trim();
    if (vs === 'confirmed' || vs === 'verified' || vs === 'approved') {
      confirmedTotal += amt;
      const unalloc = Number(p?.unallocated_amount ?? p?.unallocatedAmount ?? 0);
      if (Number.isFinite(unalloc) && unalloc > 0) unallocatedConfirmed += unalloc;
    } else if (vs === 'pending_verification' || vs === 'pending') {
      pendingTotal += amt;
      pendingCount += 1;
    } else if (vs === 'rejected' || vs === 'reversed') {
      rejectedTotal += amt;
    }
  }

  return {
    confirmedTotal: Math.round(confirmedTotal * 100) / 100,
    pendingTotal: Math.round(pendingTotal * 100) / 100,
    pendingCount,
    rejectedTotal: Math.round(rejectedTotal * 100) / 100,
    unallocatedConfirmed: Math.round(unallocatedConfirmed * 100) / 100,
  };
}

export default function FinancePage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canRecordPayment = hasPermission('finance.payment.record');
  const canReverseAllocation = hasPermission('finance.allocation.reverse');
  const canReversePayment = hasPermission('finance.payment.reverse');
  const canApproveRefund = hasPermission('finance.refund.approve');
  const canManageGst = hasPermission('finance.gst.policy.manage');

  const wouterSearch = useSearch();
  const urlParams = useMemo(() => parseDrillDownSearch(wouterSearch), [wouterSearch]);

  const [activeTab, setActiveTab] = useState(urlParams.tab || 'ledger');
  const [businessUnitId, setBusinessUnitId] = useState('all');
  const [verificationFilter, setVerificationFilter] = useState('all');
  const [search, setSearch] = useState(urlParams.search || '');

  useEffect(() => {
    if (urlParams.tab) setActiveTab(urlParams.tab);
    if (urlParams.search !== undefined) setSearch(urlParams.search);
  }, [urlParams.tab, urlParams.search]);
  const [selectedPaymentId, setSelectedPaymentId] = useState(null);

  // Manual payment form state (no payment gateway)
  const [selectedRecordCustomer, setSelectedRecordCustomer] = useState(null);
  const [recordForm, setRecordForm] = useState({
    customerId: '',
    bookingId: '',
    businessUnitId: '',
    amount: '',
    paymentDate: extractIstDate(new Date()),
    paymentMode: 'upi',
    receivingAccountId: '',
    referenceNumber: '',
    notes: '',
  });
  const [verifyNote, setVerifyNote] = useState('');
  const [allocBookingId, setAllocBookingId] = useState('');
  const [allocInvoiceId, setAllocInvoiceId] = useState('');
  const [allocAmount, setAllocAmount] = useState('');
  const [reverseReason, setReverseReason] = useState('');
  const [payReverseForm, setPayReverseForm] = useState({
    eventType: 'bank_upi_bounce',
    effectiveReceivingAccountId: '',
    effectivePaymentDate: '',
    reason: '',
  });

  // Phase 6 Billing / Credit Note / Write-off / Refund / GST Policy state
  const [creditNoteTarget, setCreditNoteTarget] = useState(null);
  const [creditNoteForm, setCreditNoteForm] = useState({ amount: '', reason: '' });
  const [writeOffTarget, setWriteOffTarget] = useState(null);
  const [writeOffForm, setWriteOffForm] = useState({ amount: '', reason: '' });
  const [billContractOpen, setBillContractOpen] = useState(false);
  const [billContractForm, setBillContractForm] = useState({
    contractId: '',
    billingTrigger: 'advance',
    docType: 'advance_receipt',
    amount: '',
  });
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundForm, setRefundForm] = useState({
    customerId: '',
    businessUnitId: '',
    amount: '',
    refundMode: 'upi',
    paymentId: '',
    invoiceId: '',
    reason: '',
  });
  const [refundLookupCustomerId, setRefundLookupCustomerId] = useState('');
  const [selectedRefundCustomer, setSelectedRefundCustomer] = useState(null);
  const [refundSearchId, setRefundSearchId] = useState('');
  const [sessionRefunds, setSessionRefunds] = useState([]);
  const [processRefundTarget, setProcessRefundTarget] = useState(null);
  const [processPayoutRef, setProcessPayoutRef] = useState('');
  const [gstForm, setGstForm] = useState({
    businessUnitId: '',
    serviceCode: '',
    taxEnabled: 'false',
    ratePct: '',
    sacCode: '',
    hsnCode: '',
    taxMode: 'exclusive',
    roundingMode: 'paise',
  });

  // --- Bootstrap (BUs, Receiving Accounts, KPIs) ---
  const bootstrapQuery = useQuery({
    queryKey: ['admin-finance-bootstrap', businessUnitId],
    queryFn: () =>
      restRequest(
        `/api/v1/finance/bootstrap${businessUnitId !== 'all' ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''}`
      ),
  });

  const persistenceMode = bootstrapQuery.data?.persistenceMode || (bootstrapQuery.isError ? 'unavailable' : 'postgresql');
  const businessUnits = useMemo(() => bootstrapQuery.data?.businessUnits || [], [bootstrapQuery.data]);
  const receivingAccounts = useMemo(() => bootstrapQuery.data?.receivingAccounts || [], [bootstrapQuery.data]);
  const kpis = bootstrapQuery.data?.kpis || {};

  // --- Payments Ledger ---
  const paymentsQuery = useQuery({
    queryKey: ['admin-finance-payments', businessUnitId, verificationFilter, search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (businessUnitId !== 'all') qs.set('businessUnitId', businessUnitId);
      if (verificationFilter !== 'all') qs.set('verificationStatus', verificationFilter);
      if (search.trim()) qs.set('search', search.trim());
      const qStr = qs.toString();
      return restRequest(`/api/v1/finance/payments${qStr ? `?${qStr}` : ''}`);
    },
  });

  const payments = useMemo(() => paymentsQuery.data?.payments || [], [paymentsQuery.data]);
  const pendingQueue = useMemo(() => payments.filter(isPaymentPendingVerification), [payments]);
  const summary = useMemo(() => summarizePaymentsByVerification(payments), [payments]);

  // --- Payment Details Drawer ---
  const detailQuery = useQuery({
    queryKey: ['admin-finance-payment-detail', selectedPaymentId],
    queryFn: () => restRequest(`/api/v1/finance/payments/${encodeURIComponent(selectedPaymentId)}`),
    enabled: Boolean(selectedPaymentId),
  });

  // --- Payment Audit History ---
  const auditQuery = useQuery({
    queryKey: ['admin-finance-audit-logs'],
    queryFn: () => restRequest('/api/v1/org/audit-logs?entityType=payment&limit=60'),
    enabled: activeTab === 'audit',
  });

  // --- GST Invoices & Reconciliation (Phase 6 REST) ---
  const invoicesQuery = useQuery({
    queryKey: ['admin-finance-invoices', businessUnitId],
    queryFn: () =>
      restRequest(
        `/api/v1/finance/invoices${businessUnitId !== 'all' ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''}`
      ),
    enabled: activeTab === 'billing',
  });

  const reconcileQuery = useQuery({
    queryKey: ['admin-finance-reconcile', businessUnitId],
    queryFn: () =>
      restRequest(
        `/api/v1/finance/reconcile${businessUnitId !== 'all' ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''}`
      ),
    enabled: activeTab === 'audit',
  });

  const ledgerEntriesQuery = useQuery({
    queryKey: ['admin-finance-subledger', businessUnitId],
    queryFn: () =>
      restRequest(
        `/api/v1/finance/ledger${businessUnitId !== 'all' ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''}`
      ),
    enabled: activeTab === 'audit',
  });

  const receivablesQuery = useQuery({
    queryKey: ['admin-finance-receivables', businessUnitId],
    queryFn: () =>
      restRequest(
        `/api/v1/finance/receivables${businessUnitId !== 'all' ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''}`
      ),
    enabled: activeTab === 'audit',
  });

  const [newAccountForm, setNewAccountForm] = useState({
    businessUnitId: '',
    name: '',
    accountType: 'bank',
    accountIdentifier: '',
    ifscCode: '',
    upiId: '',
    isDefault: false,
  });

  const createReceivingAccountMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/finance/receiving-accounts', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
      setNewAccountForm({
        businessUnitId: '',
        name: '',
        accountType: 'bank',
        accountIdentifier: '',
        ifscCode: '',
        upiId: '',
        isDefault: false,
      });
      toast.success('Receiving account added.');
    },
    onError: (err) => toast.error(err?.message || 'Failed to add receiving account.'),
  });

  const customerSummaryQuery = useQuery({
    queryKey: ['admin-finance-customer-summary', refundSearchId],
    queryFn: () => restRequest(`/api/v1/finance/customer/${encodeURIComponent(refundSearchId)}/summary`),
    enabled: activeTab === 'billing' && Boolean(refundSearchId),
    retry: false,
  });

  const combinedRefunds = useMemo(() => {
    const byId = new Map();
    for (const r of sessionRefunds) {
      if (r?.id) byId.set(String(r.id), r);
    }
    for (const r of customerSummaryQuery.data?.refunds || []) {
      if (r?.id) byId.set(String(r.id), r);
    }
    return Array.from(byId.values());
  }, [sessionRefunds, customerSummaryQuery.data]);

  const selectedCustomerDuesQuery = useQuery({
    queryKey: ['admin-finance-customer-dues', recordForm.customerId],
    queryFn: () => restRequest(`/api/v1/finance/customers/${encodeURIComponent(recordForm.customerId)}/dues`),
    enabled: Boolean(canRecordPayment && recordForm.customerId),
    staleTime: 30_000,
  });

  const dueItems = useMemo(() => {
    const data = selectedCustomerDuesQuery.data || {};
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
  }, [selectedCustomerDuesQuery.data]);

  const totalCustomerDue = useMemo(
    () => dueItems.reduce((sum, item) => sum + Number(item.dueAmount || 0), 0),
    [dueItems]
  );

  // --- Mutations ---
  const [recordIdempKey, setRecordIdempKey] = useState(() => `fin-pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const recordPaymentMutation = useMutation({
    mutationFn: () => {
      const amt = Number(recordForm.amount);
      const allocations = recordForm.bookingId && amt > 0
        ? [{ bookingId: recordForm.bookingId, amount: amt }]
        : [];
      const refVal = recordForm.referenceNumber.trim() || null;
      return restRequest('/api/v1/finance/payments', {
        method: 'POST',
        body: {
          customerId: recordForm.customerId.trim(),
          businessUnitId: recordForm.businessUnitId || (businessUnitId !== 'all' ? businessUnitId : ''),
          amount: amt,
          paymentDate: recordForm.paymentDate || extractIstDate(new Date()),
          paymentMode: recordForm.paymentMode,
          receivingAccountId: recordForm.receivingAccountId || null,
          referenceNo: refVal,
          referenceNumber: refVal,
          notes: recordForm.notes.trim() || null,
          idempotencyKey: recordIdempKey,
          allocations,
        },
      });
    },
    onSuccess: () => {
      toast.success('Manual payment recorded.');
      setRecordIdempKey(`fin-pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      setSelectedRecordCustomer(null);
      setRecordForm({
        customerId: '',
        bookingId: '',
        businessUnitId: '',
        amount: '',
        paymentDate: extractIstDate(new Date()),
        paymentMode: 'upi',
        receivingAccountId: '',
        referenceNumber: '',
        notes: '',
      });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-customer-dues'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-subledger'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-receivables'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-audit-logs'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to record payment.'),
  });

  const verifyMutation = useMutation({
    mutationFn: ({ paymentId, decision, note }) =>
      restRequest(`/api/v1/finance/payments/${encodeURIComponent(paymentId)}/verify`, {
        method: 'POST',
        body: {
          decision,
          note,
          reason: note || undefined,
          idempotencyKey: `fin-verify-${paymentId}-${decision}-${Date.now()}`,
        },
      }),
    onSuccess: (_res, vars) => {
      toast.success(`Payment ${vars.decision === 'confirm' ? 'confirmed' : 'rejected'}.`);
      setVerifyNote('');
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-subledger'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-receivables'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['billing-v23-docs'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-customer-dues'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-audit-logs'] });
      if (selectedPaymentId) {
        queryClient.invalidateQueries({ queryKey: ['admin-finance-payment-detail', selectedPaymentId] });
      }
    },
    onError: (err) => toast.error(err.message || 'Payment verification failed.'),
  });

  const reversePaymentMutation = useMutation({
    mutationFn: ({ paymentId, ...payload }) =>
      restRequest(`/api/v1/finance/payments/${encodeURIComponent(paymentId)}/reverse`, {
        method: 'POST',
        body: {
          ...payload,
          idempotencyKey: `fin-payrev-${paymentId}-${Date.now()}`,
        },
      }),
    onSuccess: () => {
      toast.success('Payment event recorded cleanly.');
      setPayReverseForm({
        eventType: 'bank_upi_bounce',
        effectiveReceivingAccountId: '',
        effectivePaymentDate: '',
        reason: '',
      });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-receiving-report'] });
      if (selectedPaymentId) {
        queryClient.invalidateQueries({ queryKey: ['admin-finance-payment-detail', selectedPaymentId] });
      }
    },
    onError: (err) => toast.error(err.message || 'Payment correction/reversal blocked.'),
  });

  const accountsReportQuery = useQuery({
    queryKey: ['admin-finance-receiving-report', businessUnitId],
    enabled: activeTab === 'accounts_report',
    queryFn: () =>
      restRequest(`/api/v1/finance/reports/receiving-accounts${businessUnitId !== 'all' ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''}`),
  });

  const allocateMutation = useMutation({
    mutationFn: ({ payment, bookingId, invoiceId, amount }) => {
      if (!isPaymentConfirmed(payment)) {
        return Promise.reject(new Error('Unconfirmed payments cannot be allocated. Confirm verification first.'));
      }
      if (invoiceId) {
        return restRequest(`/api/v1/finance/payments/${encodeURIComponent(payment.id)}/allocate`, {
          method: 'POST',
          body: {
            allocations: [{ invoiceId, ...(bookingId ? { bookingId } : {}), amount: Number(amount) }],
            idempotencyKey: `fin-alloc-${payment.id}-${Date.now()}`,
          },
        });
      }
      return restRequest(`/api/v1/finance/payments/${encodeURIComponent(payment.id)}/allocate`, {
        method: 'POST',
        body: {
          allocations: [{ bookingId, amount: Number(amount) }],
          idempotencyKey: `fin-alloc-${payment.id}-${Date.now()}`,
        },
      });
    },
    onSuccess: () => {
      toast.success('Payment allocated.');
      setAllocBookingId('');
      setAllocInvoiceId('');
      setAllocAmount('');
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payment-detail', selectedPaymentId] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-subledger'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-receivables'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-customer-dues'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-audit-logs'] });
    },
    onError: (err) => toast.error(err.message || 'Allocation failed.'),
  });

  const reverseAllocationMutation = useMutation({
    mutationFn: ({ allocationId, reason }) =>
      restRequest(`/api/v1/finance/allocations/${encodeURIComponent(allocationId)}/reverse`, {
        method: 'POST',
        body: { reason },
      }),
    onSuccess: () => {
      toast.success('Allocation reversed with audit trail.');
      setReverseReason('');
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payment-detail', selectedPaymentId] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-subledger'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-receivables'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-customer-dues'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-audit-logs'] });
    },
    onError: (err) => toast.error(err.message || 'Allocation reversal failed.'),
  });

  const creditNoteMutation = useMutation({
    mutationFn: ({ invoiceId, amount, reason }) =>
      restRequest(`/api/v1/finance/invoices/${encodeURIComponent(invoiceId)}/credit-note`, {
        method: 'POST',
        body: {
          amount: Number(amount),
          reason: reason.trim(),
          idempotencyKey: `cn-${invoiceId}-${Date.now()}`,
        },
      }),
    onSuccess: () => {
      toast.success('Credit note issued.');
      setCreditNoteTarget(null);
      setCreditNoteForm({ amount: '', reason: '' });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to issue credit note.'),
  });

  const writeOffMutation = useMutation({
    mutationFn: ({ invoiceId, amount, reason }) =>
      restRequest(`/api/v1/finance/invoices/${encodeURIComponent(invoiceId)}/write-off`, {
        method: 'POST',
        body: {
          ...(amount !== '' && amount != null ? { amount: Number(amount) } : {}),
          reason: reason.trim(),
          idempotencyKey: `wo-${invoiceId}-${Date.now()}`,
        },
      }),
    onSuccess: () => {
      toast.success('Invoice written off.');
      setWriteOffTarget(null);
      setWriteOffForm({ amount: '', reason: '' });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to write off invoice.'),
  });

  const billContractMutation = useMutation({
    mutationFn: (form) =>
      restRequest('/api/v1/finance/billing/contract', {
        method: 'POST',
        body: {
          contractId: form.contractId.trim(),
          billingTrigger: form.billingTrigger || 'advance',
          docType: form.docType || 'advance_receipt',
          ...(form.amount !== '' ? { amount: Number(form.amount) } : {}),
          idempotencyKey: `bill-${form.contractId.trim()}-${Date.now()}`,
        },
      }),
    onSuccess: () => {
      toast.success('Contract billed successfully.');
      setBillContractOpen(false);
      setBillContractForm({ contractId: '', billingTrigger: 'advance', docType: 'advance_receipt', amount: '' });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
    },
    onError: (err) => toast.error(err.message || 'Contract billing failed.'),
  });

  const requestRefundMutation = useMutation({
    mutationFn: (form) =>
      restRequest('/api/v1/finance/refunds', {
        method: 'POST',
        body: {
          customerId: form.customerId.trim(),
          businessUnitId: form.businessUnitId || (businessUnitId !== 'all' ? businessUnitId : undefined),
          amount: Number(form.amount),
          refundMode: form.refundMode,
          ...(form.paymentId.trim() ? { paymentId: form.paymentId.trim() } : {}),
          ...(form.invoiceId.trim() ? { invoiceId: form.invoiceId.trim() } : {}),
          reason: form.reason.trim(),
          idempotencyKey: `ref-${form.customerId.trim()}-${Date.now()}`,
        },
      }),
    onSuccess: (res) => {
      toast.success('Refund request created.');
      const created = res?.refund || res?.refundRequest || res;
      if (created?.id) {
        setSessionRefunds((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
      }
      if (refundSearchId && refundSearchId === refundForm.customerId.trim()) {
        queryClient.invalidateQueries({ queryKey: ['admin-finance-customer-summary', refundSearchId] });
      }
      setRefundOpen(false);
      setRefundForm({ customerId: '', businessUnitId: '', amount: '', refundMode: 'upi', paymentId: '', invoiceId: '', reason: '' });
    },
    onError: (err) => toast.error(err.message || 'Failed to create refund request.'),
  });

  const approveRefundMutation = useMutation({
    mutationFn: ({ refundId, approved, reason }) =>
      restRequest(`/api/v1/finance/refunds/${encodeURIComponent(refundId)}/approve`, {
        method: 'POST',
        body: { approved, ...(reason ? { reason } : {}) },
      }),
    onSuccess: (res, vars) => {
      toast.success(vars.approved ? 'Refund approved.' : 'Refund rejected.');
      const updated = res?.refund || res?.refundRequest;
      if (updated?.id) {
        setSessionRefunds((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      } else {
        setSessionRefunds((prev) =>
          prev.map((x) => (x.id === vars.refundId ? { ...x, status: vars.approved ? 'approved' : 'rejected' } : x))
        );
      }
      if (refundSearchId) {
        queryClient.invalidateQueries({ queryKey: ['admin-finance-customer-summary', refundSearchId] });
      }
    },
    onError: (err) => toast.error(err.message || 'Refund approval failed.'),
  });

  const processRefundMutation = useMutation({
    mutationFn: ({ refundId, payoutReference }) =>
      restRequest(`/api/v1/finance/refunds/${encodeURIComponent(refundId)}/process`, {
        method: 'POST',
        body: {
          status: 'completed',
          payoutReference: payoutReference.trim() || null,
        },
      }),
    onSuccess: (res, vars) => {
      toast.success('Refund processed.');
      const updated = res?.refund || res?.refundRequest;
      if (updated?.id) {
        setSessionRefunds((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      } else {
        setSessionRefunds((prev) => prev.map((x) => (x.id === vars.refundId ? { ...x, status: 'completed' } : x)));
      }
      setProcessRefundTarget(null);
      setProcessPayoutRef('');
      if (refundSearchId) {
        queryClient.invalidateQueries({ queryKey: ['admin-finance-customer-summary', refundSearchId] });
      }
    },
    onError: (err) => toast.error(err.message || 'Failed to process refund.'),
  });

  const gstPolicyMutation = useMutation({
    mutationFn: (form) =>
      restRequest('/api/v1/finance/gst-policy', {
        method: 'POST',
        body: {
          businessUnitId: form.businessUnitId || (businessUnitId !== 'all' ? businessUnitId : businessUnits[0]?.id),
          serviceCode: form.serviceCode.trim() || null,
          taxEnabled: form.taxEnabled === 'true',
          ratePct: form.ratePct !== '' ? Number(form.ratePct) : null,
          sacCode: form.sacCode.trim() || null,
          hsnCode: form.hsnCode.trim() || null,
          taxMode: form.taxMode,
          roundingMode: form.roundingMode,
        },
      }),
    onSuccess: () => {
      toast.success('GST tax policy saved.');
    },
    onError: (err) => toast.error(err.message || 'Failed to save GST policy.'),
  });

  const paymentColumns = [
    {
      key: 'receipt',
      label: 'Receipt / Date',
      render: (p) => (
        <div>
          <div className="text-xs font-mono font-semibold text-slate-900">{p.receipt_number || p.receiptNumber || p.id}</div>
          <div className="text-[11px] text-slate-500">{formatIstDateDisplay(p.recorded_at || p.payment_date || p.created_at || p.createdAt, { compact: true })}</div>
        </div>
      ),
    },
    {
      key: 'customer',
      label: 'Customer',
      render: (p) => (
        <div>
          <div className="font-medium text-slate-900">{p.customer_name || p.customerName || p.customer_id || '—'}</div>
          <div className="text-[11px] text-slate-500">{p.payment_mode || p.paymentMode || 'manual'} {p.reference_number ? `· ${p.reference_number}` : ''}</div>
        </div>
      ),
    },
    {
      key: 'amount',
      label: 'Amount',
      render: (p) => <span className="font-semibold text-slate-900">{formatCurrency(p.amount)}</span>,
    },
    {
      key: 'verification',
      label: 'Verification Status',
      render: (p) => {
        const vs = p.verification_status || p.verificationStatus || p.status || 'unknown';
        return <StatusBadge label={vs} tone={paymentVerificationTone(vs)} dot />;
      },
    },
    {
      key: 'allocation',
      label: 'Unallocated',
      render: (p) =>
        isPaymentConfirmed(p) ? (
          <span className="text-xs font-medium text-slate-700">
            {formatCurrency(p.unallocated_amount ?? p.unallocatedAmount ?? 0)}
          </span>
        ) : (
          <span className="text-xs text-amber-700 font-medium">Blocked (unverified)</span>
        ),
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (p) => (
        <Button size="sm" variant="secondary" onClick={() => setSelectedPaymentId(p.id)}>
          Inspect
        </Button>
      ),
    },
  ];

  if (bootstrapQuery.isError && bootstrapQuery.error?.status === 503) {
    return <DatabaseUnavailableCard title="Finance & Billing Unavailable" onRetry={() => bootstrapQuery.refetch()} />;
  }

  const activePayment = detailQuery.data?.payment || null;
  const activeAllocations = detailQuery.data?.allocations || [];
  const activeEvents = detailQuery.data?.events || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <PersistenceStatusPill persistenceMode={persistenceMode} />
          <StatusBadge label="Manual Payments Only" tone="info" dot />
        </div>
        <Select
          value={businessUnitId}
          onChange={(e) => setBusinessUnitId(e.target.value)}
          options={[
            { value: 'all', label: 'All Authorized BUs' },
            ...businessUnits.map((bu) => ({ value: bu.id, label: bu.name || bu.code || bu.id })),
          ]}
        />
      </div>

      {/* KPI Strip — Confirmed strictly separated from Pending Verification */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Confirmed Collections"
          value={formatCurrency(kpis.confirmed_collections ?? kpis.confirmedTotal ?? summary.confirmedTotal)}
          hint="Verified payments only"
          icon="verified"
          tone="success"
        />
        <KpiCard
          label="Pending Verification"
          value={formatCurrency(kpis.pending_verification_amount ?? kpis.pendingTotal ?? summary.pendingTotal)}
          hint={`${pendingQueue.length} item(s) — NOT applied to receivables`}
          icon="pending_actions"
          tone={pendingQueue.length > 0 ? 'warning' : 'neutral'}
        />
        <KpiCard
          label="Unallocated Confirmed"
          value={formatCurrency(kpis.unallocated_credit_amount ?? kpis.unallocatedConfirmed ?? summary.unallocatedConfirmed)}
          hint="Available for booking allocation"
          icon="account_balance_wallet"
        />
        <KpiCard
          label="Outstanding Receivables"
          value={
            (kpis.active_dues_amount ?? kpis.outstandingReceivables) !== undefined
              ? formatCurrency(kpis.active_dues_amount ?? kpis.outstandingReceivables)
              : '—'
          }
          hint="Reduced only by confirmed payments"
          icon="receipt_long"
        />
      </div>

      <Tabs
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'ledger', label: 'Payment Ledger', badge: payments.length },
          { id: 'verification', label: 'Verification Queue', badge: pendingQueue.length || null },
          { id: 'record', label: 'Record Payment' },
          { id: 'documents', label: 'Billing Documents' },
          { id: 'credits', label: 'Credits & Refunds' },
          { id: 'accounts_report', label: 'Receiving Accounts' },
          { id: 'settings', label: 'Billing Settings' },
          { id: 'billing', label: 'Contracts & Legacy Invoices' },
          { id: 'audit', label: 'Reconciliation' },
        ]}
      />

      {activeTab === 'ledger' ? (
        <Card title="Payment Ledger" subtitle="Payments pending verification are held separately and do not reduce customer dues until confirmed.">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
            <Input
              label="Search"
              placeholder="Receipt, customer, reference..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              label="Verification Filter"
              value={verificationFilter}
              onChange={(e) => setVerificationFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'confirmed', label: 'Confirmed only' },
                { value: 'pending_verification', label: 'Pending verification' },
                { value: 'rejected', label: 'Rejected / Reversed' },
              ]}
            />
          </div>

          {paymentsQuery.isError ? (
            <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
              Failed to load payment ledger: {paymentsQuery.error?.message || 'Unknown error'}
            </div>
          ) : (
            <DataTable
              columns={paymentColumns}
              rows={payments}
              loading={paymentsQuery.isLoading}
              emptyTitle="No payments recorded for the current filter."
              keyField="id"
            />
          )}
        </Card>
      ) : null}

      {activeTab === 'verification' ? (
        <Card
          title="Payment Verification Queue"
          subtitle="Review staff-collected and unverified manual payments. Confirming unlocks allocation; rejecting excludes them from receivables."
        >
          <div className="mb-3">
            <Input
              label="Verification Note (applied on confirm/reject)"
              placeholder="e.g. Verified in bank statement / Cash handed over..."
              value={verifyNote}
              onChange={(e) => setVerifyNote(e.target.value)}
            />
          </div>
          <DataTable
            columns={[
              ...paymentColumns.slice(0, 4),
              {
                key: 'decision',
                label: 'Decision',
                render: (p) =>
                  canRecordPayment ? (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        disabled={verifyMutation.isPending}
                        onClick={() => verifyMutation.mutate({ paymentId: p.id, decision: 'confirm', note: verifyNote })}
                      >
                        Confirm
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={verifyMutation.isPending}
                        onClick={() => verifyMutation.mutate({ paymentId: p.id, decision: 'reject', note: verifyNote })}
                      >
                        Reject
                      </Button>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400">Restricted</span>
                  ),
              },
            ]}
            rows={pendingQueue}
            loading={paymentsQuery.isLoading}
            emptyTitle="Verification queue is clear — no pending payments."
            keyField="id"
          />
        </Card>
      ) : null}

      {activeTab === 'record' ? (
        <Card
          title="Record Manual Payment"
          subtitle="Manual modes only (Cash, UPI, Bank Transfer, Cheque). Client-side pricing overrides are disallowed; server validates amounts."
        >
          {!canRecordPayment ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
              Restricted: Your role does not have <code>finance.payment.record</code> permission.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <CustomerSearchSelector
                selectedCustomerId={recordForm.customerId}
                selectedCustomer={selectedRecordCustomer}
                businessUnitId={businessUnitId}
                onSelect={(cust) => {
                  setSelectedRecordCustomer(cust);
                  setRecordForm((prev) => ({
                    ...prev,
                    customerId: cust ? String(cust.id) : '',
                    bookingId: '',
                    businessUnitId: cust ? (prev.businessUnitId || cust.business_unit_id || cust.businessUnitId || '') : prev.businessUnitId,
                  }));
                }}
              />
              <div className="md:col-span-2">
                {recordForm.customerId ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs">
                    {selectedCustomerDuesQuery.isFetching ? (
                      <span className="text-amber-800">Checking customer due amount...</span>
                    ) : dueItems.length === 0 ? (
                      <span className="text-emerald-700 font-medium">No pending due amount for this customer.</span>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-amber-900">
                            Total Pending Due: {formatCurrency(totalCustomerDue)} ({dueItems.length} item{dueItems.length > 1 ? 's' : ''})
                          </span>
                          <button
                            type="button"
                            onClick={() => setRecordForm((prev) => ({
                              ...prev,
                              amount: String(totalCustomerDue),
                              bookingId: dueItems.length === 1 ? dueItems[0].bookingId : '',
                            }))}
                            className="text-blue-700 hover:underline font-medium"
                          >
                            Use Total Due ({formatCurrency(totalCustomerDue)})
                          </button>
                        </div>
                        <div className="space-y-1">
                          {dueItems.map((item) => {
                            const dueDate = formatIstDateDisplay(item.dueDate, { compact: true });
                            const isSelectedBooking = item.bookingId && String(recordForm.bookingId) === String(item.bookingId);
                            return (
                              <div key={`${item.kind}-${item.id}`} className={`flex items-center justify-between gap-2 rounded-lg bg-white/80 border px-2.5 py-1.5 ${isSelectedBooking ? 'border-blue-500 ring-1 ring-blue-500' : 'border-amber-200/80'}`}>
                                <div className="text-slate-700">
                                  <span className="font-medium text-slate-900">{item.label}</span>
                                  <span className="ml-2 text-slate-500">Due Date: {dueDate}</span>
                                  {isSelectedBooking ? <span className="ml-2 text-blue-700 font-medium">· Will auto-settle on save</span> : null}
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-amber-900 tabular-nums">{formatCurrency(item.dueAmount)}</span>
                                  <button
                                    type="button"
                                    onClick={() => setRecordForm((prev) => ({ ...prev, bookingId: item.bookingId || '', amount: String(item.dueAmount) }))}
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
              </div>
              <DatePicker
                label="Payment Date (IST)"
                value={recordForm.paymentDate}
                clearable={false}
                onChange={(val) => setRecordForm({ ...recordForm, paymentDate: val })}
              />
              <Select
                label="Business Unit"
                value={recordForm.businessUnitId}
                onChange={(e) => setRecordForm({ ...recordForm, businessUnitId: e.target.value })}
                options={[
                  { value: '', label: 'Select Business Unit...' },
                  ...businessUnits.map((bu) => ({ value: bu.id, label: bu.name || bu.code || bu.id })),
                ]}
              />
              <Input
                label="Amount (INR)"
                type="number"
                min="1"
                step="0.01"
                value={recordForm.amount}
                onChange={(e) => setRecordForm({ ...recordForm, amount: e.target.value })}
              />
              <Select
                label="Manual Payment Mode"
                value={recordForm.paymentMode}
                onChange={(e) => setRecordForm({ ...recordForm, paymentMode: e.target.value })}
                options={[
                  { value: 'upi', label: 'UPI (Manual)' },
                  { value: 'cash', label: 'Cash' },
                  { value: 'bank_transfer', label: 'Bank Transfer / NEFT / IMPS' },
                  { value: 'netbanking', label: 'Netbanking' },
                  { value: 'cheque', label: 'Cheque' },
                ]}
              />
              <Select
                label="Receiving Account"
                value={recordForm.receivingAccountId}
                onChange={(e) => setRecordForm({ ...recordForm, receivingAccountId: e.target.value })}
                options={[
                  { value: '', label: 'Default / Unspecified' },
                  ...receivingAccounts.map((a) => ({ value: a.id, label: `${a.name} (${a.account_type || a.accountType || 'acct'})` })),
                ]}
              />
              <Input
                label="Reference / UTR / Cheque No."
                value={recordForm.referenceNumber}
                onChange={(e) => setRecordForm({ ...recordForm, referenceNumber: e.target.value })}
              />
              <div className="md:col-span-2">
                <Input
                  label="Notes"
                  value={recordForm.notes}
                  onChange={(e) => setRecordForm({ ...recordForm, notes: e.target.value })}
                />
              </div>
              <div className="md:col-span-2">
                <Button
                  disabled={recordPaymentMutation.isPending || !recordForm.customerId.trim() || !recordForm.amount}
                  onClick={() => recordPaymentMutation.mutate()}
                >
                  {recordPaymentMutation.isPending ? 'Recording...' : 'Record Manual Payment'}
                </Button>
              </div>
            </div>
          )}
        </Card>
      ) : null}

      {activeTab === 'documents' ? (
        <BillingDocumentsTab businessUnitId={businessUnitId} businessUnits={businessUnits} />
      ) : null}

      {activeTab === 'credits' ? (
        <CustomerCreditsAndRefundsTab businessUnitId={businessUnitId} businessUnits={businessUnits} />
      ) : null}

      {activeTab === 'accounts_report' ? (
        <Card
          title="Receiving Accounts Collection Report"
          subtitle="Aggregated through v_payments_effective so corrected accounts/dates reflect accurately while preserving payment history"
        >
          <DataTable
            columns={[
              {
                key: 'name',
                label: 'Account Name',
                render: (a) => (
                  <div>
                    <div className="font-semibold text-slate-900">{a.name}</div>
                    <div className="text-[11px] text-slate-500">{a.accountType}</div>
                  </div>
                ),
              },
              {
                key: 'isActive',
                label: 'Status',
                render: (a) => <StatusBadge label={a.isActive ? 'active' : 'inactive'} tone={a.isActive ? 'success' : 'neutral'} />,
              },
              { key: 'confirmedTotal', label: 'Confirmed', align: 'right', render: (a) => <span className="font-semibold text-emerald-700">{formatCurrency(a.confirmedTotal)}</span> },
              { key: 'pendingTotal', label: 'Pending Verification', align: 'right', render: (a) => formatCurrency(a.pendingTotal) },
              { key: 'reversedTotal', label: 'Reversed', align: 'right', render: (a) => formatCurrency(a.reversedTotal) },
              { key: 'transactionCount', label: 'Txns', align: 'right' },
            ]}
            rows={accountsReportQuery.data?.accounts || []}
            loading={accountsReportQuery.isLoading}
            keyField="receivingAccountId"
            emptyTitle="No receiving accounts found"
          />
        </Card>
      ) : null}

      {activeTab === 'settings' ? (
        <BillingSettingsTab businessUnitId={businessUnitId} businessUnits={businessUnits} />
      ) : null}

      {activeTab === 'billing' ? (
        <div className="space-y-4">
          <Card
            title="GST Invoices, Contract Billing & Refunds"
            subtitle="Invoices, credit notes, write-offs, and contract billing"
            actions={
              canRecordPayment ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="tonal" size="sm" icon="receipt_long" onClick={() => setBillContractOpen(true)}>
                    Bill Contract
                  </Button>
                  <Button variant="secondary" size="sm" icon="currency_exchange" onClick={() => setRefundOpen(true)}>
                    Request Refund
                  </Button>
                </div>
              ) : null
            }
          >
            <p className="text-xs text-slate-700 leading-relaxed mb-4">
              Contract billing defaults to advance invoicing, with periodic billing supported. Tax invoicing and delegated refund approvals remain paused until GST and refund policies are configured.
            </p>
            {invoicesQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load invoices: {invoicesQuery.error?.message}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900">
                  Service continues while a renewal invoice is unpaid. Contract invoices are tracked separately from individual booking dues.
                </div>
                <DataTable
                  columns={[
                    {
                      key: 'invoice_number',
                      label: 'Invoice & Contract',
                      render: (inv) => (
                        <div>
                          <div className="font-mono text-xs font-semibold text-slate-900">{inv.invoice_number || inv.id}</div>
                          <div className="text-[11px] text-slate-500">
                            {inv.customer_name || '—'}{inv.contract_number ? ` · ${inv.contract_number}` : ''}
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: 'cycle_number',
                      label: 'Cycle & Period',
                      render: (inv) => (
                        <div className="text-xs">
                          <div className="font-semibold text-slate-800">
                            {inv.cycle_number ? `Cycle #${inv.cycle_number}` : String(inv.doc_type || 'invoice').replace(/_/g, ' ')}
                          </div>
                          {inv.billing_cycle_start ? (
                            <div className="text-[11px] text-slate-500">
                              {formatIstDateDisplay(inv.billing_cycle_start, { compact: true })} → {formatIstDateDisplay(inv.billing_cycle_end, { compact: true })}
                            </div>
                          ) : null}
                        </div>
                      ),
                    },
                    {
                      key: 'dates',
                      label: 'Issue / Due',
                      render: (inv) => (
                        <div className="text-[11px] text-slate-600">
                          <div>Iss: {formatIstDateDisplay(inv.issue_date, { compact: true })}</div>
                          <div>Due: {formatIstDateDisplay(inv.due_date, { compact: true })}</div>
                        </div>
                      ),
                    },
                    {
                      key: 'total_amount',
                      label: 'Total & Tax',
                      render: (inv) => {
                        const tax = Number(inv.cgst_amount || 0) + Number(inv.sgst_amount || 0) + Number(inv.igst_amount || 0);
                        return (
                          <div className="text-xs">
                            <div className="font-semibold">{formatCurrency(inv.total_amount)}</div>
                            <div className="text-[11px] text-slate-500">Tax: {formatCurrency(tax)}</div>
                          </div>
                        );
                      },
                    },
                    {
                      key: 'outstanding_balance',
                      label: 'Outstanding',
                      render: (inv) => <span className="font-semibold text-rose-700">{formatCurrency(inv.outstanding_balance)}</span>,
                    },
                    {
                      key: 'status',
                      label: 'Status',
                      render: (inv) => (
                        <StatusBadge
                          label={String(inv.derived_status || inv.status || 'draft').replace(/_/g, ' ')}
                          tone={inv.derived_status === 'paid' ? 'success' : String(inv.derived_status || '').includes('overdue') ? 'danger' : paymentVerificationTone(inv.status)}
                          dot
                        />
                      ),
                    },
                    {
                    key: 'actions',
                    label: '',
                    render: (inv) => {
                      if (!canRecordPayment) return null;
                      const st = String(inv.status || '').toLowerCase();
                      const docType = String(inv.doc_type || '').toLowerCase();
                      const outstanding = Number(inv.outstanding_balance || 0);
                      const isTerminal = st === 'cancelled' || st === 'written_off' || docType === 'credit_note';
                      if (isTerminal) return null;
                      return (
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setCreditNoteTarget(inv);
                              setCreditNoteForm({
                                amount: String(outstanding > 0 ? outstanding : Number(inv.total_amount || 0)),
                                reason: '',
                              });
                            }}
                          >
                            Credit Note
                          </Button>
                          {outstanding > 0 ? (
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => {
                                setWriteOffTarget(inv);
                                setWriteOffForm({ amount: String(outstanding), reason: '' });
                              }}
                            >
                              Write-off
                            </Button>
                          ) : null}
                        </div>
                      );
                    },
                  },
                ]}
                rows={invoicesQuery.data?.invoices || []}
                loading={invoicesQuery.isLoading}
                emptyTitle="No GST invoices or credit notes issued yet"
                keyField="id"
              />
              </div>
            )}
          </Card>

          <Card
            title="Refund Requests & Approvals"
            subtitle="Search a customer to view or approve refund requests"
            actions={
              canRecordPayment ? (
                <Button variant="tonal" size="sm" icon="add" onClick={() => setRefundOpen(true)}>
                  New Refund Request
                </Button>
              ) : null
            }
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end mb-4">
              <div className="md:col-span-2">
                <CustomerSearchSelector
                  selectedCustomerId={refundLookupCustomerId}
                  selectedCustomer={selectedRefundCustomer}
                  businessUnitId={businessUnitId}
                  onSelect={(cust) => {
                    setSelectedRefundCustomer(cust);
                    const cid = cust ? String(cust.id) : '';
                    setRefundLookupCustomerId(cid);
                    if (cid) setRefundSearchId(cid);
                  }}
                />
              </div>
              <Button
                variant="secondary"
                disabled={!refundLookupCustomerId.trim() || customerSummaryQuery.isFetching}
                onClick={() => setRefundSearchId(refundLookupCustomerId.trim())}
              >
                {customerSummaryQuery.isFetching ? 'Loading...' : 'Refresh Refunds'}
              </Button>
            </div>
            {customerSummaryQuery.isError ? (
              <div className="p-3 mb-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800">
                {customerSummaryQuery.error?.message || 'Failed to load customer refunds.'}
              </div>
            ) : null}
            <DataTable
              columns={[
                { key: 'refund_number', label: 'Refund #', render: (r) => <span className="font-mono text-xs font-semibold">{r.refund_number || r.id}</span> },
                { key: 'customer_id', label: 'Customer', render: (r) => <span className="font-mono text-xs">{r.customer_id || '—'}</span> },
                { key: 'amount', label: 'Amount', render: (r) => <span className="font-semibold">{formatCurrency(r.amount)}</span> },
                { key: 'refund_mode', label: 'Mode', render: (r) => <span className="uppercase text-xs">{r.refund_mode || '—'}</span> },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status || 'requested'} tone={paymentVerificationTone(r.status)} dot /> },
                {
                  key: 'actions',
                  label: '',
                  render: (r) => {
                    const st = String(r.status || 'requested').toLowerCase();
                    return (
                      <div className="flex items-center justify-end gap-1.5">
                        {(st === 'requested' || st === 'pending') && canApproveRefund ? (
                          <>
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={approveRefundMutation.isPending}
                              onClick={() => approveRefundMutation.mutate({ refundId: r.id, approved: true })}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={approveRefundMutation.isPending}
                              onClick={() => approveRefundMutation.mutate({ refundId: r.id, approved: false, reason: 'Rejected by finance' })}
                            >
                              Reject
                            </Button>
                          </>
                        ) : null}
                        {st === 'approved' && canRecordPayment ? (
                          <Button
                            size="sm"
                            variant="tonal"
                            onClick={() => {
                              setProcessRefundTarget(r);
                              setProcessPayoutRef('');
                            }}
                          >
                            Process Payout
                          </Button>
                        ) : null}
                      </div>
                    );
                  },
                },
              ]}
              rows={combinedRefunds}
              loading={customerSummaryQuery.isFetching}
              emptyTitle="No refunds loaded yet. Request a refund or lookup a customer UUID."
              keyField="id"
            />
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {canManageGst ? (
              <Card title="GST Tax Policy Configuration" subtitle="Taxable invoices require configured tax rate, SAC/HSN, and business unit GSTIN">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Select
                    label="Business Unit"
                    value={gstForm.businessUnitId || (businessUnitId !== 'all' ? businessUnitId : businessUnits[0]?.id || '')}
                    onChange={(e) => setGstForm((f) => ({ ...f, businessUnitId: e.target.value }))}
                    options={businessUnits.map((b) => ({ value: b.id, label: b.name || b.code || b.id }))}
                  />
                  <Input
                    label="Service Code (optional)"
                    placeholder="e.g. car_wash, solar"
                    value={gstForm.serviceCode}
                    onChange={(e) => setGstForm((f) => ({ ...f, serviceCode: e.target.value }))}
                  />
                  <Select
                    label="Tax Enabled"
                    value={gstForm.taxEnabled}
                    onChange={(e) => setGstForm((f) => ({ ...f, taxEnabled: e.target.value }))}
                    options={[
                      { value: 'false', label: 'Disabled (Non-Taxable)' },
                      { value: 'true', label: 'Enabled (GST Active)' },
                    ]}
                  />
                  <Input
                    label="GST Rate (%)"
                    type="number"
                    step="0.01"
                    placeholder="e.g. 18"
                    value={gstForm.ratePct}
                    onChange={(e) => setGstForm((f) => ({ ...f, ratePct: e.target.value }))}
                  />
                  <Input
                    label="SAC Code"
                    placeholder="e.g. 998533"
                    value={gstForm.sacCode}
                    onChange={(e) => setGstForm((f) => ({ ...f, sacCode: e.target.value }))}
                  />
                  <Input
                    label="HSN Code"
                    placeholder="Optional"
                    value={gstForm.hsnCode}
                    onChange={(e) => setGstForm((f) => ({ ...f, hsnCode: e.target.value }))}
                  />
                  <Select
                    label="Tax Mode"
                    value={gstForm.taxMode}
                    onChange={(e) => setGstForm((f) => ({ ...f, taxMode: e.target.value }))}
                    options={[
                      { value: 'exclusive', label: 'Exclusive' },
                      { value: 'inclusive', label: 'Inclusive' },
                    ]}
                  />
                  <Select
                    label="Rounding Mode"
                    value={gstForm.roundingMode}
                    onChange={(e) => setGstForm((f) => ({ ...f, roundingMode: e.target.value }))}
                    options={[
                      { value: 'paise', label: 'Paise' },
                      { value: 'rupee', label: 'Rupee' },
                    ]}
                  />
                </div>
                <div className="mt-3">
                  <Button
                    variant="primary"
                    size="sm"
                    loading={gstPolicyMutation.isPending}
                    onClick={() => gstPolicyMutation.mutate(gstForm)}
                  >
                    Save GST Policy
                  </Button>
                </div>
              </Card>
            ) : (
              <Card title="Contract Billing Modes" subtitle="Supported billing timings">
                <ul className="text-xs text-slate-700 space-y-2 list-disc list-inside">
                  <li><strong>Default mode:</strong> Advance billing when contract is activated.</li>
                  <li><strong>Periodic mode:</strong> Scheduled or post-completion cycle billing.</li>
                  <li><strong>Payment channels:</strong> Manual payment recording only.</li>
                </ul>
              </Card>
            )}
            {canManageGst ? (
              <Card title="Receiving Accounts" subtitle="Active cash/bank/UPI accounts used for manual payment recording">
                <div className="space-y-3">
                  <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 px-3">
                    {receivingAccounts.length === 0 ? (
                      <div className="py-3 text-xs text-slate-500">No receiving accounts configured.</div>
                    ) : (
                      receivingAccounts.map((acc) => (
                        <div key={acc.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                          <div>
                            <div className="font-semibold text-slate-900">{acc.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {acc.account_type || acc.accountType} {acc.upi_id || acc.upiId ? `· ${acc.upi_id || acc.upiId}` : ''}
                            </div>
                          </div>
                          {acc.is_default || acc.isDefault ? <StatusBadge label="Default" tone="success" /> : null}
                        </div>
                      ))
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Select
                      label="Business Unit"
                      value={newAccountForm.businessUnitId || (businessUnitId !== 'all' ? businessUnitId : businessUnits[0]?.id || '')}
                      onChange={(e) => setNewAccountForm((f) => ({ ...f, businessUnitId: e.target.value }))}
                      options={businessUnits.map((b) => ({ value: b.id, label: b.name || b.code || b.id }))}
                    />
                    <Input
                      label="Account Name *"
                      placeholder="e.g. HDFC Main UPI"
                      value={newAccountForm.name}
                      onChange={(e) => setNewAccountForm((f) => ({ ...f, name: e.target.value }))}
                    />
                    <Select
                      label="Account Type"
                      value={newAccountForm.accountType}
                      onChange={(e) => setNewAccountForm((f) => ({ ...f, accountType: e.target.value }))}
                      options={[
                        { value: 'bank', label: 'Bank' },
                        { value: 'upi', label: 'UPI' },
                        { value: 'cash', label: 'Cash' },
                        { value: 'card', label: 'Card / POS' },
                        { value: 'wallet', label: 'Wallet' },
                      ]}
                    />
                    <Input
                      label="UPI ID / Account Ref"
                      placeholder="e.g. cwp@hdfcbank"
                      value={newAccountForm.upiId}
                      onChange={(e) => setNewAccountForm((f) => ({ ...f, upiId: e.target.value }))}
                    />
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={createReceivingAccountMutation.isPending}
                    onClick={() => {
                      const buId = newAccountForm.businessUnitId || (businessUnitId !== 'all' ? businessUnitId : businessUnits[0]?.id || '');
                      if (!newAccountForm.name.trim()) {
                        toast.error('Account name is required.');
                        return;
                      }
                      createReceivingAccountMutation.mutate({
                        ...newAccountForm,
                        businessUnitId: buId,
                      });
                    }}
                  >
                    Add Receiving Account
                  </Button>
                </div>
              </Card>
            ) : null}
            <Card title="Finance Permissions" subtitle="Your current access levels">
              <div className="space-y-2 text-xs text-slate-700">
                <div className="flex justify-between">
                  <span>Refund approval</span>
                  <StatusBadge label={canApproveRefund ? 'Authorized' : 'Restricted'} tone={canApproveRefund ? 'warning' : 'danger'} />
                </div>
                <div className="flex justify-between">
                  <span>GST policy setup</span>
                  <StatusBadge label={canManageGst ? 'Authorized' : 'Restricted'} tone={canManageGst ? 'success' : 'danger'} />
                </div>
                <div className="flex justify-between">
                  <span>Payment allocation reversal</span>
                  <StatusBadge label={canReverseAllocation ? 'Authorized' : 'Restricted'} tone={canReverseAllocation ? 'success' : 'danger'} />
                </div>
              </div>
            </Card>
          </div>
        </div>
      ) : null}

      {activeTab === 'audit' ? (
        <div className="space-y-4">
          <Card title="Cross-Ledger Reconciliation" subtitle="Verify bookings, confirmed payments, invoices, and ledger totals">
            {reconcileQuery.isLoading ? (
              <div className="h-20 rounded-xl bg-slate-100 animate-pulse" />
            ) : reconcileQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load reconciliation summary: {reconcileQuery.error?.message}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Bookings ({reconcileQuery.data?.bookings?.count ?? 0})</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">{formatCurrency(reconcileQuery.data?.bookings?.total_amount || 0)}</div>
                    <div className="text-[11px] text-slate-500">Paid {formatCurrency(reconcileQuery.data?.bookings?.paid_amount || 0)} · Due {formatCurrency(reconcileQuery.data?.bookings?.due_amount || 0)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Booking Balance Variance</div>
                    <div className={`text-base font-bold mt-0.5 ${Number(reconcileQuery.data?.bookingBalanceVariance || 0) === 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {formatCurrency(reconcileQuery.data?.bookingBalanceVariance || 0)}
                    </div>
                    <div className="text-[11px] text-slate-500">total - paid - due</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Confirmed Payments ({reconcileQuery.data?.confirmedPayments?.count ?? 0})</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">{formatCurrency(reconcileQuery.data?.confirmedPayments?.total_amount || 0)}</div>
                    <div className="text-[11px] text-slate-500">Verified receipts</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Invoices &amp; Ledger</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">{reconcileQuery.data?.invoices?.count ?? 0} inv / {reconcileQuery.data?.ledgerEntriesCount ?? 0} entries</div>
                    <div className="text-[11px] text-slate-500">Financial ledger</div>
                  </div>
                </div>
              </div>
            )}
          </Card>
          <Card title="Financial Subledger Entries" subtitle="Immutable debit and credit ledger entries">
            <DataTable
              columns={[
                { key: 'time', label: 'Recorded (IST)', render: (e) => <span className="text-xs font-mono">{formatIstDateTime(e.recorded_at || e.created_at)}</span> },
                { key: 'type', label: 'Entry Type', render: (e) => <StatusBadge label={String(e.entry_type || e.entryType || 'entry').replace(/_/g, ' ')} tone="info" /> },
                { key: 'dir', label: 'Direction', render: (e) => <span className="text-xs font-semibold uppercase">{e.direction || e.dc || '—'}</span> },
                { key: 'amt', label: 'Amount', render: (e) => <span className="text-xs font-semibold">{formatCurrency(e.amount)}</span> },
                { key: 'ref', label: 'Reference', render: (e) => <span className="text-xs font-mono text-slate-600">{e.reference_id || e.invoice_id || e.payment_id || '—'}</span> },
              ]}
              rows={Array.isArray(ledgerEntriesQuery.data?.entries) ? ledgerEntriesQuery.data.entries.slice(0, 50) : []}
              loading={ledgerEntriesQuery.isLoading}
              error={ledgerEntriesQuery.isError ? ledgerEntriesQuery.error : null}
              onRetry={() => ledgerEntriesQuery.refetch()}
              emptyTitle="No financial ledger entries recorded yet."
              keyField="id"
            />
          </Card>

          <Card title="Outstanding Receivables" subtitle="Open invoice and booking balances">
            <DataTable
              columns={[
                { key: 'cust', label: 'Customer', render: (r) => <span className="text-xs font-semibold text-slate-900">{r.customer_name || r.customerName || r.customer_id || '—'}</span> },
                { key: 'doc', label: 'Booking / Invoice', render: (r) => <span className="text-xs font-mono">{r.invoice_number || r.booking_id || r.id || '—'}</span> },
                { key: 'total', label: 'Total', render: (r) => <span className="text-xs">{formatCurrency(r.total_amount ?? r.amount ?? 0)}</span> },
                { key: 'due', label: 'Due Amount', render: (r) => <span className="text-xs font-bold text-rose-700">{formatCurrency(r.due_amount ?? r.outstanding_amount ?? 0)}</span> },
              ]}
              rows={Array.isArray(receivablesQuery.data?.receivables) ? receivablesQuery.data.receivables.slice(0, 50) : []}
              loading={receivablesQuery.isLoading}
              error={receivablesQuery.isError ? receivablesQuery.error : null}
              onRetry={() => receivablesQuery.refetch()}
              emptyTitle="No outstanding receivables."
              keyField="id"
            />
          </Card>

          <Card title="Payment Audit Logs" subtitle="History of payment recordings, verifications, and allocations">
            {auditQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load audit logs: {auditQuery.error?.message}
              </div>
            ) : (
              <DataTable
                columns={[
                  { key: 'time', label: 'Time (IST)', render: (l) => <span className="text-xs font-mono">{formatIstDateTime(l.created_at || l.createdAt)}</span> },
                  { key: 'action', label: 'Event', render: (l) => <StatusBadge label={l.action || l.event_type || 'event'} tone="info" /> },
                  { key: 'actor', label: 'Actor', render: (l) => <span className="text-xs font-medium">{l.changed_by || l.actor || l.performed_by || '—'}</span> },
                  { key: 'entity', label: 'Entity ID', render: (l) => <span className="text-xs font-mono">{l.entity_id || l.entityId || '—'}</span> },
                ]}
                rows={auditQuery.data?.logs || []}
                loading={auditQuery.isLoading}
                emptyTitle="No payment audit events recorded."
                keyField="id"
              />
            )}
          </Card>
        </div>
      ) : null}

      {/* Payment Inspection Drawer */}
      <Drawer
        open={Boolean(selectedPaymentId)}
        onClose={() => setSelectedPaymentId(null)}
        title={activePayment ? `Payment ${activePayment.receipt_number || activePayment.id}` : 'Payment Details'}
        subtitle={activePayment ? formatCurrency(activePayment.amount) : ''}
      >
        {detailQuery.isLoading ? (
          <div className="text-xs text-slate-500">Loading payment details...</div>
        ) : detailQuery.isError ? (
          <div className="text-xs text-rose-700">Failed to load payment details: {detailQuery.error?.message}</div>
        ) : activePayment ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge
                label={activePayment.verification_status || activePayment.status || 'unknown'}
                tone={paymentVerificationTone(activePayment.verification_status || activePayment.status)}
                dot
              />
              {!isPaymentConfirmed(activePayment) ? (
                <StatusBadge label="Allocation & Refund Blocked" tone="warning" />
              ) : null}
              {detailQuery.data?.receiptDocument ? (
                <a
                  href={`/api/v1/finance/documents/${encodeURIComponent(detailQuery.data.receiptDocument.id)}/render?format=pdf&paperSize=A5`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-slate-50"
                >
                  Download Receipt ({detailQuery.data.receiptDocument.document_number})
                </a>
              ) : null}
            </div>

            {canReversePayment && String(activePayment.verification_status || '').toLowerCase() === 'confirmed' ? (
              <div className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200 space-y-2.5">
                <h4 className="text-xs font-semibold uppercase text-rose-800">Payment Reversal / Account or Date Correction</h4>
                <p className="text-[11px] text-rose-700">
                  Append-only payment events preserve history. Reversal is blocked if active allocations remain unreversed.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Select
                    label="Event Type"
                    value={payReverseForm.eventType}
                    onChange={(e) => setPayReverseForm((p) => ({ ...p, eventType: e.target.value }))}
                    options={[
                      { value: 'bank_upi_bounce', label: 'Reverse — Bank / UPI Bounce' },
                      { value: 'false_confirmation_reversal', label: 'Reverse — False Confirmation' },
                      { value: 'data_entry_reversal', label: 'Reverse — Data Entry Error' },
                      { value: 'account_reclassification', label: 'Correct Receiving Account' },
                      { value: 'date_correction', label: 'Correct Payment Date' },
                    ]}
                  />
                  {payReverseForm.eventType === 'account_reclassification' ? (
                    <Select
                      label="New Receiving Account"
                      value={payReverseForm.effectiveReceivingAccountId}
                      onChange={(e) => setPayReverseForm((p) => ({ ...p, effectiveReceivingAccountId: e.target.value }))}
                      options={[
                        { value: '', label: 'Select active receiving account...' },
                        ...receivingAccounts.filter((ra) => ra.is_active !== false).map((ra) => ({ value: ra.id, label: ra.name })),
                      ]}
                    />
                  ) : payReverseForm.eventType === 'date_correction' ? (
                    <DatePicker
                      label="Corrected Payment Date (IST)"
                      value={payReverseForm.effectivePaymentDate}
                      onChange={(val) => setPayReverseForm((p) => ({ ...p, effectivePaymentDate: val }))}
                    />
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <Input
                    placeholder="Reason for reversal/correction *"
                    value={payReverseForm.reason}
                    onChange={(e) => setPayReverseForm((p) => ({ ...p, reason: e.target.value }))}
                  />
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={reversePaymentMutation.isPending || !payReverseForm.reason.trim()}
                    onClick={() =>
                      reversePaymentMutation.mutate({
                        paymentId: activePayment.id,
                        eventType: payReverseForm.eventType,
                        effectiveReceivingAccountId: payReverseForm.effectiveReceivingAccountId || undefined,
                        effectivePaymentDate: payReverseForm.effectivePaymentDate || undefined,
                        reason: payReverseForm.reason.trim(),
                      })
                    }
                  >
                    Submit
                  </Button>
                </div>
              </div>
            ) : null}

            {canRecordPayment && isPaymentConfirmed(activePayment) ? (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <h4 className="text-xs font-semibold uppercase text-slate-600">Allocate Confirmed Payment</h4>
                <div className="grid grid-cols-3 gap-2">
                  <Input
                    label="Invoice ID"
                    placeholder="Invoice UUID"
                    value={allocInvoiceId}
                    onChange={(e) => setAllocInvoiceId(e.target.value)}
                  />
                  <Input
                    label="Booking ID (Optional)"
                    placeholder="Booking UUID"
                    value={allocBookingId}
                    onChange={(e) => setAllocBookingId(e.target.value)}
                  />
                  <Input
                    label="Amount (INR)"
                    type="number"
                    min="1"
                    value={allocAmount}
                    onChange={(e) => setAllocAmount(e.target.value)}
                  />
                </div>
                <Button
                  size="sm"
                  disabled={allocateMutation.isPending || (!allocBookingId.trim() && !allocInvoiceId.trim()) || !allocAmount}
                  onClick={() => allocateMutation.mutate({
                    payment: activePayment,
                    bookingId: allocBookingId.trim() || null,
                    invoiceId: allocInvoiceId.trim() || null,
                    amount: allocAmount,
                  })}
                >
                  Allocate
                </Button>
              </div>
            ) : !isPaymentConfirmed(activePayment) ? (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                This payment is not confirmed. Allocation and refund actions are strictly rejected until verification is confirmed.
              </div>
            ) : null}

            <div>
              <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">Allocations ({activeAllocations.length})</h4>
              {activeAllocations.length === 0 ? (
                <div className="text-xs text-slate-500">No allocations yet.</div>
              ) : (
                <div className="space-y-2">
                  {activeAllocations.map((a) => (
                    <div key={a.id} className="p-2.5 rounded-xl border border-slate-200 text-xs space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-mono">{a.booking_id || a.bookingId}</span>
                        <span className="font-semibold">{formatCurrency(a.allocated_amount ?? a.amount)}</span>
                      </div>
                      {a.status === 'reversed' || a.is_reversed ? (
                        <StatusBadge label="Reversed" tone="danger" />
                      ) : canReverseAllocation ? (
                        <div className="flex items-center gap-2">
                          <Input
                            placeholder="Reversal reason..."
                            value={reverseReason}
                            onChange={(e) => setReverseReason(e.target.value)}
                          />
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={reverseAllocationMutation.isPending}
                            onClick={() => reverseAllocationMutation.mutate({ allocationId: a.id, reason: reverseReason })}
                          >
                            Reverse
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">Event History ({activeEvents.length})</h4>
              {activeEvents.length === 0 ? (
                <div className="text-xs text-slate-500">No payment events recorded.</div>
              ) : (
                <div className="space-y-1.5">
                  {activeEvents.map((ev, idx) => (
                    <div key={ev.id || idx} className="text-xs p-2 rounded-lg bg-slate-50 border border-slate-100 flex justify-between">
                      <span>{ev.event_type || ev.action || 'update'}</span>
                      <span className="text-slate-500">{formatIstDateTime(ev.created_at || ev.createdAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Drawer>
      {/* Credit Note Dialog */}
      <Dialog
        open={Boolean(creditNoteTarget)}
        onClose={() => setCreditNoteTarget(null)}
        title={`Issue Credit Note — ${creditNoteTarget?.invoice_number || creditNoteTarget?.id || ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreditNoteTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={creditNoteMutation.isPending}
              disabled={!creditNoteForm.amount || !creditNoteForm.reason.trim()}
              onClick={() =>
                creditNoteMutation.mutate({
                  invoiceId: creditNoteTarget.id,
                  amount: creditNoteForm.amount,
                  reason: creditNoteForm.reason,
                })
              }
            >
              Issue Credit Note
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Credit Amount (INR)"
            type="number"
            min="0.01"
            step="0.01"
            required
            value={creditNoteForm.amount}
            onChange={(e) => setCreditNoteForm((f) => ({ ...f, amount: e.target.value }))}
          />
          <Textarea
            label="Reason"
            required
            value={creditNoteForm.reason}
            onChange={(e) => setCreditNoteForm((f) => ({ ...f, reason: e.target.value }))}
            placeholder="Reason for credit note..."
          />
        </div>
      </Dialog>

      {/* Write-off Invoice Dialog */}
      <Dialog
        open={Boolean(writeOffTarget)}
        onClose={() => setWriteOffTarget(null)}
        title={`Write-off Invoice — ${writeOffTarget?.invoice_number || writeOffTarget?.id || ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setWriteOffTarget(null)}>Cancel</Button>
            <Button
              variant="danger"
              loading={writeOffMutation.isPending}
              disabled={!writeOffForm.reason.trim()}
              onClick={() =>
                writeOffMutation.mutate({
                  invoiceId: writeOffTarget.id,
                  amount: writeOffForm.amount,
                  reason: writeOffForm.reason,
                })
              }
            >
              Confirm Write-off
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Write-off Amount (INR, optional)"
            type="number"
            min="0.01"
            step="0.01"
            value={writeOffForm.amount}
            onChange={(e) => setWriteOffForm((f) => ({ ...f, amount: e.target.value }))}
          />
          <Textarea
            label="Reason"
            required
            value={writeOffForm.reason}
            onChange={(e) => setWriteOffForm((f) => ({ ...f, reason: e.target.value }))}
            placeholder="Bad debt / settlement waiver reason..."
          />
        </div>
      </Dialog>

      {/* Bill Contract Dialog */}
      <Dialog
        open={billContractOpen}
        onClose={() => setBillContractOpen(false)}
        title="Bill Contract"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBillContractOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={billContractMutation.isPending}
              disabled={!billContractForm.contractId.trim()}
              onClick={() => billContractMutation.mutate(billContractForm)}
            >
              Generate Bill
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Contract ID"
            required
            placeholder="Contract UUID or ID"
            value={billContractForm.contractId}
            onChange={(e) => setBillContractForm((f) => ({ ...f, contractId: e.target.value }))}
          />
          <Select
            label="Billing Trigger"
            value={billContractForm.billingTrigger}
            onChange={(e) => setBillContractForm((f) => ({ ...f, billingTrigger: e.target.value }))}
            options={[
              { value: 'advance', label: 'Advance (Default)' },
              { value: 'periodic_contract', label: 'Periodic Contract' },
            ]}
          />
          <Select
            label="Document Type"
            value={billContractForm.docType}
            onChange={(e) => setBillContractForm((f) => ({ ...f, docType: e.target.value }))}
            options={[
              { value: 'advance_receipt', label: 'Advance Receipt' },
              { value: 'tax_invoice', label: 'Tax Invoice (Requires GST Setup)' },
            ]}
          />
          <Input
            label="Amount Override (INR, optional)"
            type="number"
            min="1"
            value={billContractForm.amount}
            onChange={(e) => setBillContractForm((f) => ({ ...f, amount: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Request Refund Dialog */}
      <Dialog
        open={refundOpen}
        onClose={() => setRefundOpen(false)}
        title="Request Customer Refund"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRefundOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={requestRefundMutation.isPending}
              disabled={!refundForm.customerId.trim() || !refundForm.amount || !refundForm.reason.trim()}
              onClick={() => requestRefundMutation.mutate(refundForm)}
            >
              Submit Refund Request
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Customer ID"
            required
            value={refundForm.customerId}
            onChange={(e) => setRefundForm((f) => ({ ...f, customerId: e.target.value }))}
          />
          <Select
            label="Business Unit"
            value={refundForm.businessUnitId}
            onChange={(e) => setRefundForm((f) => ({ ...f, businessUnitId: e.target.value }))}
            options={[
              { value: '', label: 'Default / Auto' },
              ...businessUnits.map((b) => ({ value: b.id, label: b.name || b.code || b.id })),
            ]}
          />
          <Input
            label="Amount (INR)"
            type="number"
            min="1"
            required
            value={refundForm.amount}
            onChange={(e) => setRefundForm((f) => ({ ...f, amount: e.target.value }))}
          />
          <Select
            label="Refund Mode"
            value={refundForm.refundMode}
            onChange={(e) => setRefundForm((f) => ({ ...f, refundMode: e.target.value }))}
            options={[
              { value: 'upi', label: 'UPI' },
              { value: 'bank_transfer', label: 'Bank Transfer' },
              { value: 'cash', label: 'Cash' },
              { value: 'adjustment', label: 'Credit Adjustment' },
            ]}
          />
          <Input
            label="Payment ID (optional)"
            value={refundForm.paymentId}
            onChange={(e) => setRefundForm((f) => ({ ...f, paymentId: e.target.value }))}
          />
          <Input
            label="Invoice ID (optional)"
            value={refundForm.invoiceId}
            onChange={(e) => setRefundForm((f) => ({ ...f, invoiceId: e.target.value }))}
          />
          <Textarea
            label="Reason"
            className="sm:col-span-2"
            required
            value={refundForm.reason}
            onChange={(e) => setRefundForm((f) => ({ ...f, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Process Refund Payout Dialog */}
      <Dialog
        open={Boolean(processRefundTarget)}
        onClose={() => setProcessRefundTarget(null)}
        title={`Process Refund Payout — ${processRefundTarget?.refund_number || processRefundTarget?.id || ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setProcessRefundTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={processRefundMutation.isPending}
              onClick={() =>
                processRefundMutation.mutate({
                  refundId: processRefundTarget.id,
                  payoutReference: processPayoutRef,
                })
              }
            >
              Mark Completed
            </Button>
          </>
        }
      >
        <Input
          label="Payout Reference (UTR / Transaction ID)"
          value={processPayoutRef}
          onChange={(e) => setProcessPayoutRef(e.target.value)}
          placeholder="e.g. UTR123456789"
        />
      </Dialog>
    </div>
  );
}
