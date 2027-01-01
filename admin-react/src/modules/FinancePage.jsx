import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useSearch } from 'wouter';
import { parseDrillDownSearch } from '../lib/drillDown';
import {
  restRequest,
  formatCurrency,
  formatIstDateTime,
  extractIstDate,
} from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { formatBusinessStatus, formatDocTypeLabel } from '../lib/businessLanguage';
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
  LoadingState,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui';
import {
  DatabaseUnavailableCard,
  DependencyErrorBanner,
  NotIntegratedNotice,
  PersistenceStatusPill,
} from '../components/OperationalStatePanel';
import {
  buildRecordPaymentPayload,
  invalidatePaymentQueries,
} from '../lib/paymentFormHelpers';
import { CustomerSearchSelector } from '../components/CustomerSearchSelector';
const BillingDocumentsTab = lazy(() =>
  import('./billing/BillingDocumentsTab').then((m) => ({ default: m.BillingDocumentsTab }))
);
const CustomerCreditsAndRefundsTab = lazy(() =>
  import('./billing/CustomerCreditsAndRefundsTab').then((m) => ({ default: m.CustomerCreditsAndRefundsTab }))
);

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
      const unalloc = Number(p?.unallocated_credit_amount ?? p?.unallocated_amount ?? p?.unallocatedAmount ?? 0);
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
  const canAllocatePayment = hasPermission('finance.payment.allocate');
  const canVerifyPayment = hasPermission('finance.payment.verify');
  const canReverseAllocation = hasPermission('finance.allocation.reverse');
  const canReversePayment = hasPermission('finance.payment.reverse');
  const canApproveRefund = hasPermission('finance.refund.approve');
  const canManageGst = hasPermission('finance.gst.policy.manage');

  const [, setLocation] = useLocation();
  const wouterSearch = useSearch();
  const urlParams = useMemo(() => parseDrillDownSearch(wouterSearch), [wouterSearch]);

  const normalizeTab = (t) => {
    if (!t || t === 'bills' || t === 'documents' || t === 'invoices') return 'documents';
    if (t === 'billing') return 'documents';
    if (t === 'record') return 'ledger';
    if (t === 'settings' || t === 'accounts_report') return 'documents';
    return t;
  };

  const [activeTab, setActiveTab] = useState(normalizeTab(urlParams.tab));
  const [businessUnitId, setBusinessUnitId] = useState('all');
  const [verificationFilter, setVerificationFilter] = useState('all');
  const [search, setSearch] = useState(urlParams.search || '');
  const [invoiceSearch, setInvoiceSearch] = useState(urlParams.search || '');

  useEffect(() => {
    if (urlParams.tab === 'record') {
      const qs = urlParams.search ? `?search=${encodeURIComponent(urlParams.search)}` : '';
      setLocation(`/record-payment${qs}`, { replace: true });
      return;
    }
    if (urlParams.tab === 'settings') {
      setLocation('/settings?section=billing', { replace: true });
      return;
    }
    if (urlParams.tab === 'accounts_report') {
      setLocation('/settings?section=payments', { replace: true });
      return;
    }
    if (urlParams.tab) setActiveTab(normalizeTab(urlParams.tab));
    if (urlParams.search !== undefined) {
      setSearch(urlParams.search);
      if (urlParams.tab === 'billing') setInvoiceSearch(urlParams.search);
    }
  }, [urlParams.tab, urlParams.search, setLocation]);
  const [selectedPaymentId, setSelectedPaymentId] = useState(null);

  // Manual payment form state (no payment gateway)
  const [selectedRecordCustomer, setSelectedRecordCustomer] = useState(null);
  const [receivedBy, setReceivedBy] = useState('office'); // 'office' | 'staff'
  const [recordForm, setRecordForm] = useState({
    customerId: '',
    bookingId: '',
    businessUnitId: '',
    amount: '',
    paymentDate: extractIstDate(new Date()),
    paymentMode: 'upi',
    receivingAccountId: '',
    collectedByStaffId: '',
    staffCollectionChannel: 'cash',
    referenceNumber: '',
    notes: '',
  });
  const [verifyNote, setVerifyNote] = useState('');
  const [verifyStaffFilter, setVerifyStaffFilter] = useState('all');
  const [handoverTarget, setHandoverTarget] = useState(null);
  const [reviewTarget, setReviewTarget] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [leaveUnallocated, setLeaveUnallocated] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [handoverAccountId, setHandoverAccountId] = useState('');
  const [convertAdvTarget, setConvertAdvTarget] = useState(null);
  const [convertAdvForm, setConvertAdvForm] = useState({ recoveryPerPeriod: '', reason: '' });
  const [allocBookingId, setAllocBookingId] = useState('');
  const [allocInvoiceId, setAllocInvoiceId] = useState('');
  const [allocAmount, setAllocAmount] = useState('');
  const [allocManualMode, setAllocManualMode] = useState(false);
  const [downloadingReceiptId, setDownloadingReceiptId] = useState(null);

  const handleDownloadReceipt = async (receiptDoc) => {
    if (!receiptDoc?.id) return;
    setDownloadingReceiptId(receiptDoc.id);
    try {
      const url = `/api/v1/finance/documents/${encodeURIComponent(receiptDoc.id)}/render?format=pdf&paperSize=A5`;
      const resp = await fetch(url, { credentials: 'include' });
      if (!resp.ok) {
        let errMsg = `Receipt download failed (HTTP ${resp.status})`;
        try {
          const payload = await resp.json();
          if (payload?.error?.message) errMsg = payload.error.message;
        } catch {
          // keep default HTTP status message
        }
        toast.error(errMsg);
        return;
      }
      const blob = await resp.blob();
      const safeName = String(receiptDoc.document_number || receiptDoc.id).replace(/[^a-zA-Z0-9._-]+/g, '_');
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `${safeName}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5_000);
    } catch (err) {
      toast.error(err?.message || 'Unable to download receipt PDF.');
    } finally {
      setDownloadingReceiptId(null);
    }
  };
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
  const [billContractSearch, setBillContractSearch] = useState('');
  const [billContractForm, setBillContractForm] = useState({
    contractId: '',
    billingTrigger: 'periodic_contract',
    docType: 'standard_service_bill',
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

  // --- Staff list & Staff Custody summary (2-stage handover / advance) ---
  const staffListQuery = useQuery({
    queryKey: ['admin-finance-staff-list'],
    queryFn: () => restRequest('/api/v1/workforce/staff'),
    staleTime: 60_000,
  });
  const staffOptions = useMemo(() => {
    const list = staffListQuery.data?.staff || [];
    return [
      { value: '', label: 'Select staff member...' },
      ...list.map((s) => {
        const name = s.fullName || s.name || s.staffName || 'Staff Member';
        const code = s.staffCode || s.staff_code || '';
        return {
          value: s.dbId || s.id,
          label: code ? `${name} (${code})` : name,
        };
      }),
    ];
  }, [staffListQuery.data]);

  const staffCustodyQuery = useQuery({
    queryKey: ['admin-finance-staff-custody', businessUnitId],
    queryFn: () =>
      restRequest(
        `/api/v1/finance/staff-custody${businessUnitId !== 'all' ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''}`
      ),
  });
  const staffCustodySummary = useMemo(() => staffCustodyQuery.data?.summary || [], [staffCustodyQuery.data]);

  const persistenceMode = bootstrapQuery.data?.persistenceMode || (bootstrapQuery.isError ? 'unavailable' : 'postgresql');
  const businessUnits = useMemo(() => bootstrapQuery.data?.businessUnits || [], [bootstrapQuery.data]);
  const receivingAccounts = useMemo(() => bootstrapQuery.data?.receivingAccounts || [], [bootstrapQuery.data]);
  const recordFormReceivingAccounts = useMemo(() => {
    return receivingAccounts.filter((a) => {
      if (a.is_active === false || a.isActive === false) return false;
      if (recordForm.businessUnitId) {
        return String(a.business_unit_id || a.businessUnitId) === String(recordForm.businessUnitId);
      }
      return true;
    });
  }, [receivingAccounts, recordForm.businessUnitId]);

  const recordFormCashAccounts = useMemo(
    () => recordFormReceivingAccounts.filter((a) => String(a.account_type || a.accountType || '').toLowerCase() === 'cash'),
    [recordFormReceivingAccounts]
  );

  const recordFormMatchingAccounts = useMemo(() => {
    const mode = String(recordForm.paymentMode || '').toLowerCase();
    if (mode === 'cash') return recordFormCashAccounts;
    if (mode === 'upi') {
      const upi = recordFormReceivingAccounts.filter((a) => String(a.account_type || a.accountType || '').toLowerCase() === 'upi');
      return upi.length > 0 ? upi : recordFormReceivingAccounts;
    }
    if (mode === 'bank_transfer' || mode === 'netbanking') {
      const bank = recordFormReceivingAccounts.filter((a) => String(a.account_type || a.accountType || '').toLowerCase() === 'bank');
      return bank.length > 0 ? bank : recordFormReceivingAccounts;
    }
    return recordFormReceivingAccounts;
  }, [recordForm.paymentMode, recordFormReceivingAccounts, recordFormCashAccounts]);

  // Auto-select the best receiving account when mode or BU changes so admins never hit avoidable validation errors
  useEffect(() => {
    const mode = String(recordForm.paymentMode || '').toLowerCase();
    const candidates = recordFormMatchingAccounts;
    const stillValid = recordForm.receivingAccountId
      && candidates.some((a) => String(a.id) === String(recordForm.receivingAccountId));
    if (stillValid) return;
    if (mode === 'cash') {
      const defCash = candidates.find((a) => a.is_default || a.isDefault) || candidates[0] || null;
      const nextId = defCash ? defCash.id : '';
      if (String(recordForm.receivingAccountId) !== String(nextId)) {
        setRecordForm((prev) => ({ ...prev, receivingAccountId: nextId }));
      }
      return;
    }
    const defAcct = candidates.find((a) => a.is_default || a.isDefault) || candidates[0] || null;
    if (defAcct && String(recordForm.receivingAccountId) !== String(defAcct.id)) {
      setRecordForm((prev) => ({ ...prev, receivingAccountId: defAcct.id }));
    }
  }, [recordForm.paymentMode, recordForm.businessUnitId, recordFormMatchingAccounts, recordForm.receivingAccountId]);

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

  // --- Contracts lookup for Bill Contract dialog (no raw UUID entry) ---
  const billableContractsQuery = useQuery({
    queryKey: ['admin-finance-billable-contracts', businessUnitId, billContractSearch],
    queryFn: () => {
      const qs = new URLSearchParams();
      qs.set('limit', '100');
      if (businessUnitId !== 'all') qs.set('businessUnitId', businessUnitId);
      if (billContractSearch.trim()) qs.set('search', billContractSearch.trim());
      return restRequest(`/api/v1/contracts?${qs.toString()}`);
    },
    enabled: Boolean(billContractOpen),
    staleTime: 30_000,
  });
  const billableContractOptions = useMemo(() => {
    const list = billableContractsQuery.data?.contracts || [];
    return [
      { value: '', label: list.length ? 'Select a contract...' : 'No matching contracts found' },
      ...list.map((c) => {
        const cust = c.customer_name || c.customerName || 'Customer';
        const num = c.contract_number || c.contractNumber || 'Contract';
        const type = String(c.contract_type || '').toUpperCase();
        const status = formatBusinessStatus(c.status || '');
        return {
          value: c.id,
          label: `${num} · ${cust}${type ? ` (${type})` : ''}${status ? ` [${status}]` : ''}`,
        };
      }),
    ];
  }, [billableContractsQuery.data]);

  // --- Mutations ---
  const [recordIdempKey, setRecordIdempKey] = useState(() => `fin-pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const recordPaymentMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/finance/payments', {
        method: 'POST',
        body: buildRecordPaymentPayload({
          form: recordForm,
          receivedBy,
          defaultBusinessUnitId: businessUnitId !== 'all' ? businessUnitId : '',
          paymentDateFallback: extractIstDate(new Date()),
          idempotencyKey: recordIdempKey,
          confirmImmediately: canVerifyPayment,
        }),
      }),
    onSuccess: (res) => {
      const isStaff = receivedBy === 'staff' && Boolean(recordForm.collectedByStaffId);
      const isConfirmed = String(res?.payment?.verification_status || '').toLowerCase() === 'confirmed';
      toast.success(
        isStaff
          ? 'Payment recorded under Staff Pending Handover.'
          : isConfirmed
          ? 'Payment recorded and confirmed.'
          : 'Manual payment recorded (pending verification).'
      );
      setRecordIdempKey(`fin-pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      setSelectedRecordCustomer(null);
      setReceivedBy('office');
      setRecordForm({
        customerId: '',
        bookingId: '',
        businessUnitId: '',
        amount: '',
        paymentDate: extractIstDate(new Date()),
        paymentMode: 'upi',
        receivingAccountId: '',
        collectedByStaffId: '',
        staffCollectionChannel: 'cash',
        referenceNumber: '',
        notes: '',
      });
      invalidatePaymentQueries(queryClient);
    },
    onError: (err) => toast.error(err.message || 'Failed to record payment.'),
  });

  const verifyMutation = useMutation({
    mutationFn: ({ paymentId, decision, note, receivingAccountId, allocations }) =>
      restRequest(`/api/v1/finance/payments/${encodeURIComponent(paymentId)}/verify`, {
        method: 'POST',
        body: {
          decision,
          note,
          reason: note || undefined,
          ...(receivingAccountId ? { receivingAccountId } : {}),
          ...(allocations !== undefined ? { allocations } : {}),
          idempotencyKey: `fin-verify-${paymentId}-${decision}-${Date.now()}`,
        },
      }),
    onSuccess: (_res, vars) => {
      toast.success(
        vars.decision === 'confirm'
          ? (vars.receivingAccountId ? 'Staff handover confirmed.' : 'Payment confirmed.')
          : 'Payment rejected.'
      );
      setVerifyNote('');
      setHandoverTarget(null);
      setReviewTarget(null);
      setRejectTarget(null);
      setRejectReason('');
      setReviewError('');
      setHandoverAccountId('');
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-staff-custody'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-subledger'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-receivables'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['billing-v23-docs'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-customer-dues'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-audit-logs'] });
      queryClient.invalidateQueries({ queryKey: ['customer-finance-summary'] });
      queryClient.invalidateQueries({ queryKey: ['customer-profile'] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      if (selectedPaymentId) {
        queryClient.invalidateQueries({ queryKey: ['admin-finance-payment-detail', selectedPaymentId] });
      }
    },
    onError: (err) => {
      setReviewError(err.message || 'Payment verification failed.');
      toast.error(err.message || 'Payment verification failed.');
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments'] });
    },
  });

  function rejectPayment(payment) {
    if (!payment || typeof payment !== 'object') return;
    setRejectReason(verifyNote.trim() || '');
    setRejectTarget(payment);
  }

  const convertToAdvanceMutation = useMutation({
    mutationFn: ({ paymentId, recoveryPerPeriod, reason }) =>
      restRequest(`/api/v1/finance/payments/${encodeURIComponent(paymentId)}/convert-to-advance`, {
        method: 'POST',
        body: {
          recoveryPerPeriod: recoveryPerPeriod === '' ? 0 : Number(recoveryPerPeriod),
          reason: reason.trim(),
        },
      }),
    onSuccess: () => {
      toast.success('Converted to staff salary advance and confirmed customer payment.');
      setConvertAdvTarget(null);
      setConvertAdvForm({ recoveryPerPeriod: '', reason: '' });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-payments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-staff-custody'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-subledger'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-receivables'] });
      queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
      queryClient.invalidateQueries({ queryKey: ['v1-payroll-advances'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to convert to staff advance.'),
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
      queryClient.invalidateQueries({ queryKey: ['customer-finance-summary'] });
      queryClient.invalidateQueries({ queryKey: ['customer-profile'] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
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
      queryClient.invalidateQueries({ queryKey: ['customer-finance-summary'] });
      queryClient.invalidateQueries({ queryKey: ['customer-profile'] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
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
      setBillContractSearch('');
      setBillContractForm({ contractId: '', billingTrigger: 'periodic_contract', docType: 'standard_service_bill', amount: '' });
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
          <div className="text-[11px] text-slate-500">{String(p.payment_mode || p.paymentMode || 'manual').replace(/_/g, ' ').toUpperCase()} {p.reference_number ? `· ${p.reference_number}` : ''}</div>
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
      label: 'Payment Status',
      render: (p) => {
        const vs = p.verification_status || p.verificationStatus || p.status || 'unknown';
        return <StatusBadge label={formatBusinessStatus(vs)} tone={paymentVerificationTone(vs)} dot />;
      },
    },
    {
      key: 'custody',
      label: 'Cash Custody',
      render: (p) => {
        const vs = p.verification_status || p.verificationStatus || p.status || 'unknown';
        const staffName = p.collected_by_staff_name || p.collected_by_staff_code || 'Staff';
        if (p.custody_status === 'held_by_staff' && vs === 'pending_verification') {
          return (
            <div className="text-[11px] font-medium text-amber-800">
              <StatusBadge label="Held by Staff" tone="warning" dot />
              <div className="mt-0.5">{staffName}{p.staff_collection_channel === 'staff_account' ? ' · UPI/Acct' : ' · Cash'}</div>
            </div>
          );
        }
        if (p.custody_status === 'converted_to_advance') {
          return (
            <div className="text-[11px] font-medium text-indigo-700">
              <StatusBadge label="Staff Advance" tone="info" />
              <div className="mt-0.5">{staffName}</div>
            </div>
          );
        }
        if (p.custody_status === 'handed_over') {
          return (
            <div className="text-[11px] font-medium text-emerald-700">
              <StatusBadge label="Handed Over" tone="success" />
              <div className="mt-0.5">{staffName}</div>
            </div>
          );
        }
        return <span className="text-[11px] text-slate-500">Direct / Office</span>;
      },
    },
    {
      key: 'allocation',
      label: 'Advance Balance',
      render: (p) => {
        const vs = String(p.verification_status || p.status || '').toLowerCase();
        if (isPaymentConfirmed(p)) {
          return (
            <span className="text-xs font-medium text-slate-700 tabular-nums">
              {formatCurrency(p.unallocated_credit_amount ?? p.unallocated_amount ?? p.unallocatedAmount ?? 0)}
            </span>
          );
        }
        if (vs === 'reversed' || vs === 'rejected') {
          return <span className="text-xs text-slate-500 font-medium">Not applicable</span>;
        }
        return <span className="text-xs text-amber-700 font-medium">Pending verification</span>;
      },
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (p) => {
        const unalloc = Number(p.unallocated_credit_amount ?? p.unallocated_amount ?? p.unallocatedAmount ?? 0);
        return (
          <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-[140px]">
            {isPaymentConfirmed(p) && unalloc > 0 && canAllocatePayment ? (
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setAllocBookingId('');
                  setAllocInvoiceId('');
                  setAllocAmount(String(unalloc));
                  setSelectedPaymentId(p.id);
                }}
              >
                Adjust to Bill
              </Button>
            ) : null}
            <Button size="sm" variant="secondary" onClick={() => setSelectedPaymentId(p.id)}>
              View
            </Button>
          </div>
        );
      },
    },
  ];


  const filteredInvoices = useMemo(() => {
    const NON_BILL_DOC_TYPES = new Set([
      'payment_receipt',
      'credit_note',
      'commercial_adjustment_note',
      'gst_receipt_voucher',
      'gst_refund_voucher',
    ]);
    const rows = (invoicesQuery.data?.invoices || []).filter((inv) => {
      const dt = String(inv.doc_type || '').toLowerCase();
      return !NON_BILL_DOC_TYPES.has(dt);
    });
    const q = invoiceSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((inv) => {
      const haystack = [
        inv.invoice_number,
        inv.customer_name,
        inv.customer_phone,
        inv.contract_number,
        inv.doc_type,
        inv.status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [invoicesQuery.data, invoiceSearch]);

  const openCollectPaymentForInvoice = (inv) => {
    const qs = new URLSearchParams();
    if (inv.customer_id) qs.set('customerId', String(inv.customer_id));
    if (inv.customer_name) qs.set('customerName', String(inv.customer_name));
    if (inv.customer_phone) qs.set('customerPhone', String(inv.customer_phone));
    if (inv.business_unit_id) qs.set('buId', String(inv.business_unit_id));
    if (inv.booking_id) qs.set('bookingId', String(inv.booking_id));
    const dueAmt = Number(inv.outstanding_balance || 0) > 0 ? inv.outstanding_balance : inv.total_amount;
    if (dueAmt) qs.set('amount', String(dueAmt));
    if (inv.invoice_number) qs.set('invoiceNumber', String(inv.invoice_number));
    setLocation(`/record-payment?${qs.toString()}`);
  };

  const activePayment = detailQuery.data?.payment || null;
  const activePaymentDuesQuery = useQuery({
    queryKey: ['admin-finance-customer-dues', activePayment?.customer_id],
    queryFn: () => restRequest(`/api/v1/finance/customers/${encodeURIComponent(activePayment.customer_id)}/dues`),
    enabled: Boolean(selectedPaymentId && activePayment?.customer_id && isPaymentConfirmed(activePayment)),
    staleTime: 15_000,
  });
  const activePaymentDueItems = useMemo(() => {
    const data = activePaymentDuesQuery.data || {};
    const invs = Array.isArray(data.canonicalInvoices)
      ? data.canonicalInvoices.map((inv) => ({
          id: inv.id,
          kind: 'invoice',
          label: `${inv.invoice_number || inv.document_number || 'Invoice'}${inv.contract_number ? ` · ${inv.contract_number}` : ''}`,
          dueDate: inv.due_date || inv.issue_date,
          dueAmount: Number(inv.outstanding_balance || 0),
        }))
      : [];
    const books = Array.isArray(data.legacyUninvoicedBookings)
      ? data.legacyUninvoicedBookings.map((b) => ({
          id: b.id,
          kind: 'booking',
          label: b.package_name || b.service_name || 'Unbilled Booking',
          dueDate: b.end_date || b.start_date,
          dueAmount: Number(b.due_amount || 0),
        }))
      : [];
    return [...invs, ...books].filter((item) => item.dueAmount > 0);
  }, [activePaymentDuesQuery.data]);
  const activeAllocations = detailQuery.data?.allocations || [];
  const activeEvents = detailQuery.data?.events || [];

  if (bootstrapQuery.isError) return <DatabaseUnavailableCard title="Finance & Billing Unavailable" onRetry={() => bootstrapQuery.refetch()} />;
  return (
    <div className="space-y-5">
      {(staffListQuery.isError || staffCustodyQuery.isError) ? (
        <DependencyErrorBanner
          title="Staff or collection custody data unavailable"
          message={[
            staffListQuery.isError ? `Staff list: ${staffListQuery.error?.message || 'Unavailable'}` : null,
            staffCustodyQuery.isError ? `Staff custody: ${staffCustodyQuery.error?.message || 'Unavailable'}` : null,
          ].filter(Boolean).join(' · ') + ' — Totals cannot be verified.'}
          lastUpdatedAt={Math.max(staffListQuery.dataUpdatedAt || 0, staffCustodyQuery.dataUpdatedAt || 0) || null}
          onRetry={() => {
            if (staffListQuery.isError) staffListQuery.refetch();
            if (staffCustodyQuery.isError) staffCustodyQuery.refetch();
          }}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <PersistenceStatusPill persistenceMode={persistenceMode} />
          <StatusBadge label="Manual Payments Only" tone="info" dot />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Filter by Business Unit"
            value={businessUnitId}
            onChange={(e) => setBusinessUnitId(e.target.value)}
            options={[
              { value: 'all', label: 'All Business Units' },
              ...businessUnits.map((bu) => ({ value: bu.id, label: bu.name || bu.code || bu.id })),
            ]}
          />
          {canRecordPayment ? (
            <Button
              variant="primary"
              size="sm"
              icon="payments"
              onClick={() => setLocation('/record-payment')}
            >
              Receive Payment
            </Button>
          ) : null}
          <Link href="/settings?section=billing">
            <Button variant="secondary" size="sm" icon="settings">
              Billing Settings
            </Button>
          </Link>
        </div>
      </div>

      {/* KPI Strip — Confirmed strictly separated from Pending Approvals */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Confirmed Collections"
          value={formatCurrency(kpis.confirmed_collections ?? kpis.confirmedTotal ?? summary.confirmedTotal)}
          hint="Verified payments received"
          icon="verified"
          tone="success"
        />
        <KpiCard
          label="Pending Approvals"
          value={formatCurrency(kpis.pending_verification_amount ?? kpis.pendingTotal ?? summary.pendingTotal)}
          hint={`${pendingQueue.length} waiting · not yet in dues`}
          icon="pending_actions"
          tone={pendingQueue.length > 0 ? 'warning' : 'neutral'}
        />
        <KpiCard
          label="Customer Advance Balance"
          value={formatCurrency(kpis.unallocated_credit_amount ?? kpis.unallocatedConfirmed ?? summary.unallocatedConfirmed)}
          hint="Verified, not yet linked to a bill"
          icon="account_balance_wallet"
        />
        <KpiCard
          label="Total Pending Dues"
          value={
            (kpis.total_receivables_amount ?? kpis.active_dues_amount ?? kpis.outstandingReceivables) !== undefined
              ? formatCurrency(kpis.total_receivables_amount ?? kpis.active_dues_amount ?? kpis.outstandingReceivables)
              : '—'
          }
          hint={
            kpis.invoice_open_amount !== undefined || kpis.open_booking_dues_amount !== undefined
              ? `Bills ${formatCurrency(kpis.invoice_open_amount || 0)} · Bookings ${formatCurrency(kpis.open_booking_dues_amount || 0)}`
              : 'Reduced only by verified payments'
          }
          icon="receipt_long"
          tone={Number(kpis.total_receivables_amount ?? kpis.active_dues_amount ?? 0) > 0 ? 'danger' : 'neutral'}
        />
      </div>

      <Tabs
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'documents', label: 'Bills' },
          { id: 'ledger', label: 'Payments', badge: payments.length },
          { id: 'verification', label: 'Pending Approvals', badge: pendingQueue.length || null },
          { id: 'credits', label: 'Credits & Refunds' },
          { id: 'audit', label: 'Payment Matching' },        ]}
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
            <div className="space-y-3">
              {!paymentsQuery.isLoading && payments.length === 0 && search.trim() ? (
                <div className="rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-950">
                  <div>
                    <p className="font-semibold">No payments recorded yet for &ldquo;{search.trim()}&rdquo;.</p>
                    <p className="text-blue-800 mt-0.5">
                      If this customer has a pending due and just paid, record it now — their dues will load automatically.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setInvoiceSearch(search.trim());
                        setActiveTab('billing');
                      }}
                    >
                      View Pending Bills
                    </Button>
                    {canRecordPayment ? (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          setLocation(`/record-payment?search=${encodeURIComponent(search.trim())}`);
                        }}
                      >
                        Record Payment
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <DataTable
                columns={paymentColumns}
                rows={payments}
                loading={paymentsQuery.isLoading}
                emptyTitle="No payments recorded for the current filter."
                keyField="id"
              />
            </div>
          )}
        </Card>
      ) : null}

      {activeTab === 'verification' ? (
        <Card
          title="Payment Verification Queue"
          subtitle="Review staff-collected cash and unverified payments. Confirm handover once money reaches office/bank, or convert to a staff salary advance."
        >
          {staffCustodySummary.length > 0 ? (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-amber-950">
                  Cash / UPI Held by Staff ({staffCustodyQuery.data?.totalHeldCount || 0} pending · {formatCurrency(staffCustodyQuery.data?.totalHeldAmount || 0)})
                </span>
                {verifyStaffFilter !== 'all' ? (
                  <button
                    type="button"
                    onClick={() => setVerifyStaffFilter('all')}
                    className="text-blue-700 hover:underline font-medium"
                  >
                    Show All Pending
                  </button>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {staffCustodySummary.map((s) => {
                  const active = verifyStaffFilter === String(s.staff_id);
                  return (
                    <button
                      key={s.staff_id}
                      type="button"
                      onClick={() => setVerifyStaffFilter(active ? 'all' : String(s.staff_id))}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        active
                          ? 'border-amber-600 bg-amber-600 text-white'
                          : 'border-amber-300 bg-white text-amber-950 hover:bg-amber-100'
                      }`}
                    >
                      {s.staff_name}: <span className="tabular-nums font-semibold">{formatCurrency(s.total_amount)}</span> ({s.payment_count})
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <div className="mb-3">
            <Input
              label="Default Verification Note (pre-fills Review & Reject popups)"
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
                render: (p) => {
                  if (!canRecordPayment) return <span className="text-xs text-slate-400">Restricted</span>;
                  const isHeldByStaff = p.custody_status === 'held_by_staff' && Boolean(p.collected_by_staff_id);
                  if (isHeldByStaff) {
                    return (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={verifyMutation.isPending}
                          onClick={() => {
                            setHandoverTarget(p);
                            setHandoverAccountId(p.receiving_account_id || '');
                          }}
                        >
                          Confirm Handover
                        </Button>
                        <Button
                          size="sm"
                          variant="tonal"
                          disabled={convertToAdvanceMutation.isPending}
                          onClick={() => {
                            setConvertAdvTarget(p);
                            setConvertAdvForm({ recoveryPerPeriod: '', reason: '' });
                          }}
                        >
                          Convert to Advance
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={verifyMutation.isPending}
                          onClick={() => rejectPayment(p)}
                        >
                          Reject
                        </Button>
                      </div>
                    );
                  }
                  return (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        disabled={verifyMutation.isPending}
                        onClick={() => {
                          setReviewTarget(p);
                          setReviewError('');
                          setLeaveUnallocated(false);
                        }}
                      >
                        Review &amp; Confirm
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={verifyMutation.isPending}
                        onClick={() => rejectPayment(p)}
                      >
                        Reject
                      </Button>
                    </div>
                  );
                },
              },
            ]}
            rows={
              verifyStaffFilter === 'all'
                ? pendingQueue
                : pendingQueue.filter((p) => String(p.collected_by_staff_id || '') === verifyStaffFilter)
            }
            loading={paymentsQuery.isLoading}
            emptyTitle="Verification queue is clear — no pending payments."
            keyField="id"
          />
        </Card>
      ) : null}

      {activeTab === 'documents' ? (
        <div className="space-y-4">
          {canRecordPayment ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
              <span>Unified bill register across contracts, bookings, and manual bills. Open any row to view, send, print, adjust, credit, write off, or cancel.</span>
              <Button variant="tonal" size="sm" icon="receipt_long" onClick={() => setBillContractOpen(true)}>
                Bill Contract
              </Button>
            </div>
          ) : null}
          <Suspense fallback={<LoadingState message="Loading billing documents..." rows={5} />}>
            <BillingDocumentsTab businessUnitId={businessUnitId} businessUnits={businessUnits} />
          </Suspense>
        </div>
      ) : null}

      {activeTab === 'credits' ? (
        <Suspense fallback={<LoadingState message="Loading credits and refunds..." rows={4} />}>
          <CustomerCreditsAndRefundsTab businessUnitId={businessUnitId} businessUnits={businessUnits} />
        </Suspense>
      ) : null}

      {activeTab === 'billing' ? (
        <div className="space-y-4">
          <Card
            title="Contract Bills & Dues"
            subtitle="Monthly and periodic bills generated for customer contracts. Use Collect Payment when a customer pays."
            actions={
              canRecordPayment ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="tonal" size="sm" icon="receipt_long" onClick={() => setBillContractOpen(true)}>
                    Bill Contract
                  </Button>
                </div>
              ) : null
            }
          >
            <div className="flex flex-wrap items-center gap-3 mb-3">
              <div className="w-full sm:w-80">
                <Input
                  placeholder="Search customer, bill #, contract #..."
                  value={invoiceSearch}
                  onChange={(e) => setInvoiceSearch(e.target.value)}
                />
              </div>
              <div className="text-xs text-slate-600">
                Showing <strong>{filteredInvoices.length}</strong> bill{filteredInvoices.length === 1 ? '' : 's'}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 mb-4 text-[11px] text-slate-700">
              <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2">
                <span className="font-semibold text-blue-900">Collect Payment:</span>{' '}
                Customer paid Cash / UPI / Bank. Opens Record Payment pre-filled with this bill&rsquo;s amount.
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="font-semibold text-slate-900">Credit Note:</span>{' '}
                Reduces the bill value (discount, overcharge, or cancelled service). No cash received.
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2">
                <span className="font-semibold text-amber-900">Write-off:</span>{' '}
                Closes unpaid bad debt / approved waiver as a loss. Use only when money won&rsquo;t be collected.
              </div>
            </div>

            {invoicesQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load bills: {invoicesQuery.error?.message}
              </div>
            ) : (
              <DataTable
                columns={[
                  {
                    key: 'invoice_number',
                    label: 'Customer & Bill #',
                    render: (inv) => (
                      <div>
                        <div className="font-semibold text-slate-900">{inv.customer_name || '—'}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {inv.invoice_number || <span className="font-sans italic text-amber-700">Draft</span>}
                          {inv.contract_number ? ` · ${inv.contract_number}` : ''}
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: 'cycle_number',
                    label: 'Billing Period',
                    render: (inv) => (
                      <div className="text-xs text-slate-700">
                        {inv.billing_cycle_start ? (
                          <div className="font-medium">
                            {formatIstDateDisplay(inv.billing_cycle_start, { compact: true })} → {formatIstDateDisplay(inv.billing_cycle_end, { compact: true })}
                          </div>
                        ) : (
                          <div className="font-medium capitalize">{String(inv.doc_type || 'bill').replace(/_/g, ' ')}</div>
                        )}
                        {inv.cycle_number ? (
                          <div className="text-[11px] text-slate-500">Cycle {inv.cycle_number}</div>
                        ) : null}
                      </div>
                    ),
                  },
                  {
                    key: 'dates',
                    label: 'Due Date',
                    render: (inv) => (
                      <div className="text-xs text-slate-700">
                        {formatIstDateDisplay(inv.due_date || inv.issue_date, { compact: true })}
                      </div>
                    ),
                  },
                  {
                    key: 'total_amount',
                    label: 'Bill Amount',
                    render: (inv) => {
                      const tax = Number(inv.cgst_amount || 0) + Number(inv.sgst_amount || 0) + Number(inv.igst_amount || 0);
                      return (
                        <div className="text-xs">
                          <div className="font-semibold text-slate-900 tabular-nums">{formatCurrency(inv.total_amount)}</div>
                          {tax > 0 ? <div className="text-[11px] text-slate-500">Incl. tax {formatCurrency(tax)}</div> : null}
                        </div>
                      );
                    },
                  },
                  {
                    key: 'outstanding_balance',
                    label: 'Balance Due',
                    render: (inv) => {
                      const bal = Number(inv.outstanding_balance || 0);
                      return (
                        <span className={`font-semibold tabular-nums ${bal > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {bal > 0 ? formatCurrency(bal) : 'Paid'}
                        </span>
                      );
                    },
                  },
                  {
                    key: 'status',
                    label: 'Status',
                    render: (inv) => (
                      <StatusBadge
                        label={formatBusinessStatus(inv.derived_status || inv.status || 'draft')}
                        tone={inv.derived_status === 'paid' ? 'success' : String(inv.derived_status || '').includes('overdue') ? 'danger' : paymentVerificationTone(inv.status)}
                        dot
                      />
                    ),
                  },
                  {
                    key: 'actions',
                    label: 'Actions',
                    render: (inv) => {
                      if (!canRecordPayment) return null;
                      const st = String(inv.status || '').toLowerCase();
                      const docType = String(inv.doc_type || '').toLowerCase();
                      const outstanding = Number(inv.outstanding_balance || 0);
                      const isTerminal = st === 'cancelled' || st === 'written_off' || docType === 'credit_note';
                      if (isTerminal) return null;
                      return (
                        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                          {outstanding > 0 ? (
                            <Button
                              size="sm"
                              variant="primary"
                              title="Record Cash, UPI, or Bank Transfer payment for this bill"
                              onClick={() => openCollectPaymentForInvoice(inv)}
                            >
                              Collect Payment
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="secondary"
                            title="Reduce this bill due to discount, overcharge, or cancelled service"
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
                              variant="ghost"
                              title="Close unpaid balance as uncollectible bad debt / approved waiver (no cash received)"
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
                rows={filteredInvoices}
                loading={invoicesQuery.isLoading}
                emptyTitle={invoiceSearch.trim() ? 'No bills match your search.' : 'No contract bills generated yet.'}
                keyField="id"
              />
            )}
          </Card>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <span>Looking for refunds, GST settings, or receiving accounts? Use their dedicated tabs:</span>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="xs" variant="secondary" onClick={() => setActiveTab('credits')}>
                Credits &amp; Refunds
              </Button>
              <Button size="xs" variant="secondary" onClick={() => setActiveTab('accounts_report')}>
                Receiving Accounts
              </Button>
              <Button size="xs" variant="secondary" onClick={() => setActiveTab('settings')}>
                Billing Settings
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {activeTab === 'audit' ? (
        <div className="space-y-4">
          <Card title="Payment & Bill Matching Summary" subtitle="Compare bookings, confirmed payments, bills, and ledger totals">
            {reconcileQuery.isLoading ? (
              <div className="h-20 rounded-xl bg-slate-100 animate-pulse" />
            ) : reconcileQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load matching summary: {reconcileQuery.error?.message}
              </div>
            ) : (
              <div className="space-y-3">
                {(Math.abs(Number(reconcileQuery.data?.bookingBalanceVariance || 0)) > 0.01 ||
                  Number(staffCustodyQuery.data?.totalHeldCount || 0) > 0) ? (
                  <div role="status" className="rounded-xl border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                    <div>
                      <strong>Items needing review:</strong>{' '}
                      {Math.abs(Number(reconcileQuery.data?.bookingBalanceVariance || 0)) > 0.01
                        ? `Booking total vs (Paid + Due) difference is ${formatCurrency(reconcileQuery.data?.bookingBalanceVariance || 0)}. Check bookings with recent edits, discounts, or cancellations. `
                        : ''}
                      {Number(staffCustodyQuery.data?.totalHeldCount || 0) > 0
                        ? `${staffCustodyQuery.data?.totalHeldCount} staff handover payment(s) (${formatCurrency(staffCustodyQuery.data?.totalHeldAmount || 0)}) waiting for approval.`
                        : ''}
                    </div>
                    {Number(staffCustodyQuery.data?.totalHeldCount || 0) > 0 ? (
                      <Button size="xs" variant="secondary" onClick={() => setActiveTab('verification')}>
                        Open Pending Approvals
                      </Button>
                    ) : (
                      <Button size="xs" variant="secondary" onClick={() => setActiveTab('ledger')}>
                        Check Payments
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-900">
                    All booking totals match Paid + Due in the selected scope.
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Bookings ({reconcileQuery.data?.bookings?.count ?? 0})</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">{formatCurrency(reconcileQuery.data?.bookings?.total_amount || 0)}</div>
                    <div className="text-[11px] text-slate-500">Paid {formatCurrency(reconcileQuery.data?.bookings?.paid_amount || 0)} · Due {formatCurrency(reconcileQuery.data?.bookings?.due_amount || 0)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Booking Difference</div>
                    <div className={`text-base font-bold mt-0.5 ${Math.abs(Number(reconcileQuery.data?.bookingBalanceVariance || 0)) < 0.01 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {formatCurrency(reconcileQuery.data?.bookingBalanceVariance || 0)}
                    </div>
                    <div className="text-[11px] text-slate-500">Should be ₹0.00 normally</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Confirmed Payments ({reconcileQuery.data?.confirmedPayments?.count ?? 0})</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">{formatCurrency(reconcileQuery.data?.confirmedPayments?.total_amount || 0)}</div>
                    <div className="text-[11px] text-slate-500">Verified collections</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Bills &amp; History</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">{reconcileQuery.data?.invoices?.count ?? 0} bills / {reconcileQuery.data?.ledgerEntriesCount ?? 0} entries</div>
                    <div className="text-[11px] text-slate-500">Complete transaction log</div>
                  </div>
                </div>
              </div>
            )}
          </Card>

          <Card title="Open Pending Dues (Bills & Bookings)" subtitle="Top pending amounts across issued bills and unbilled bookings">
            <DataTable
              columns={[
                {
                  key: 'cust',
                  label: 'Customer',
                  render: (r) => (
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{r.customer_name || r.customerName || 'Customer'}</div>
                      {r.customer_phone ? <div className="text-[11px] text-slate-500">{r.customer_phone}</div> : null}
                    </div>
                  ),
                },
                {
                  key: 'doc',
                  label: 'Bill / Booking',
                  render: (r) => {
                    if (r.item_kind === 'invoice' || r.kind === 'invoice' || r.invoice_number) {
                      return (
                        <div>
                          <div className="text-xs font-mono font-semibold text-slate-900">{r.invoice_number || 'Bill'}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatDocTypeLabel(r.doc_type, { short: true })}
                            {r.due_date ? ` · Due ${formatIstDateDisplay(r.due_date, { compact: true })}` : ''}
                          </div>
                        </div>
                      );
                    }
                    const range = r.start_date
                      ? `${formatIstDateDisplay(r.start_date, { compact: true })}${r.end_date ? ` – ${formatIstDateDisplay(r.end_date, { compact: true })}` : ''}`
                      : 'Unbilled Booking';
                    return (
                      <div>
                        <div className="text-xs font-semibold text-slate-900">Booking</div>
                        <div className="text-[11px] text-slate-500">{range}</div>
                      </div>
                    );
                  },
                },
                { key: 'total', label: 'Total', render: (r) => <span className="text-xs tabular-nums">{formatCurrency(r.total_amount ?? r.amount ?? 0)}</span> },
                { key: 'due', label: 'Due Amount', render: (r) => <span className="text-xs font-bold text-rose-700 tabular-nums">{formatCurrency(r.due_amount ?? r.outstanding_amount ?? 0)}</span> },
              ]}
              rows={Array.isArray(receivablesQuery.data?.receivables) ? receivablesQuery.data.receivables.slice(0, 50) : []}
              loading={receivablesQuery.isLoading}
              error={receivablesQuery.isError ? receivablesQuery.error : null}
              onRetry={() => receivablesQuery.refetch()}
              emptyTitle="All bills and bookings are settled — no pending dues."
              keyField="id"
            />
          </Card>

          <Card title="Payment & Bill History" subtitle="Every debit and credit recorded (cannot be edited or deleted)">
            <DataTable
              columns={[
                { key: 'time', label: 'Recorded (IST)', render: (e) => <span className="text-xs font-mono whitespace-nowrap">{formatIstDateTime(e.recorded_at || e.created_at)}</span> },
                { key: 'type', label: 'Type', render: (e) => <StatusBadge label={formatBusinessStatus(e.entry_type || e.entryType || 'entry')} tone="info" /> },
                { key: 'dir', label: 'In / Out', render: (e) => <span className="text-xs font-semibold uppercase">{String(e.direction || e.dc || '').toLowerCase() === 'credit' ? 'Credit (+)' : String(e.direction || e.dc || '').toLowerCase() === 'debit' ? 'Debit (−)' : '—'}</span> },
                { key: 'amt', label: 'Amount', render: (e) => <span className="text-xs font-semibold tabular-nums">{formatCurrency(e.amount)}</span> },
                {
                  key: 'ref',
                  label: 'Customer & Reference',
                  render: (e) => (
                    <div>
                      <div className="text-xs font-medium text-slate-900">{e.customer_name || 'Customer'}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {(() => {
                          const raw = e.payment_receipt_number || e.bill_document_number || e.source_ref_label || '';
                          if (!raw || /^[A-Z][A-Z0-9-]*-[0-9a-f]{8}-\d{10,}/i.test(raw)) {
                            return formatBusinessStatus(e.source_document_type || 'transaction');
                          }
                          return raw;
                        })()}
                      </div>
                    </div>
                  ),
                },
              ]}
              rows={Array.isArray(ledgerEntriesQuery.data?.entries) ? ledgerEntriesQuery.data.entries.slice(0, 50) : []}
              loading={ledgerEntriesQuery.isLoading}
              error={ledgerEntriesQuery.isError ? ledgerEntriesQuery.error : null}
              onRetry={() => ledgerEntriesQuery.refetch()}
              emptyTitle="No payment or bill history recorded yet."
              keyField="id"
            />
          </Card>

          <Card title="Payment Activity History" subtitle="Who recorded, verified, adjusted, or reversed each payment">
            {auditQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load activity history: {auditQuery.error?.message}
              </div>
            ) : (
              <DataTable
                columns={[
                  { key: 'time', label: 'Time (IST)', render: (l) => <span className="text-xs font-mono whitespace-nowrap">{formatIstDateTime(l.created_at || l.createdAt)}</span> },
                  { key: 'action', label: 'Action', render: (l) => <StatusBadge label={formatBusinessStatus(String(l.action || l.event_type || 'event').toLowerCase())} tone="info" /> },
                  { key: 'actor', label: 'Done By', render: (l) => <span className="text-xs font-medium">{l.changed_by || l.actor || l.performed_by || 'System'}</span> },
                  {
                    key: 'entity',
                    label: 'Customer & Receipt',
                    render: (l) => (
                      <div>
                        <div className="text-xs font-medium text-slate-900">{l.customer_name || 'Payment'}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {l.receipt_number || 'Payment record'}
                          {l.payment_amount !== undefined ? ` · ${formatCurrency(l.payment_amount)}` : ''}
                        </div>
                      </div>
                    ),
                  },
                ]}
                rows={auditQuery.data?.logs || []}
                loading={auditQuery.isLoading}
                emptyTitle="No payment activity recorded yet."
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
        subtitle={
          activePayment
            ? `${activePayment.customer_name || 'Customer'} · ${formatCurrency(activePayment.amount)} · ${String(activePayment.payment_mode || 'payment').toUpperCase()}${activePayment.effective_payment_date || activePayment.payment_date ? ` · ${formatIstDateDisplay(activePayment.effective_payment_date || activePayment.payment_date, { compact: true })}` : ''}`
            : ''
        }
      >
        {detailQuery.isLoading ? (
          <div className="text-xs text-slate-500">Loading payment details...</div>
        ) : detailQuery.isError ? (
          <div className="text-xs text-rose-700">Failed to load payment details: {detailQuery.error?.message}</div>
        ) : activePayment ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  label={formatBusinessStatus(activePayment.verification_status || activePayment.status || 'unknown')}
                  tone={paymentVerificationTone(activePayment.verification_status || activePayment.status)}
                  dot
                />
                {!isPaymentConfirmed(activePayment) ? (
                  <StatusBadge label="Allocation & Refund Blocked" tone="warning" />
                ) : null}
              </div>
              {detailQuery.data?.receiptDocument ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    icon="download"
                    loading={downloadingReceiptId === detailQuery.data.receiptDocument.id}
                    onClick={() => handleDownloadReceipt(detailQuery.data.receiptDocument)}
                  >
                    Download PDF
                  </Button>
                  <a
                    href={`/api/v1/finance/documents/${encodeURIComponent(detailQuery.data.receiptDocument.id)}/render?format=html&paperSize=A5`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Preview
                  </a>
                </div>
              ) : null}
            </div>

            {canReversePayment && String(activePayment.verification_status || '').toLowerCase() === 'confirmed' ? (
              <div className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200 space-y-2.5">
                <h4 className="text-xs font-semibold uppercase text-rose-800">Reverse Payment or Fix Account / Date</h4>
                <p className="text-[11px] text-rose-700">
                  Full change history is always kept for audit. If this payment is already linked to a bill or booking, unlink it first before reversing.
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
                <div className="flex items-end gap-2">
                  <div className="flex-1 min-w-0">
                    <Input
                      placeholder="Reason for reversal / correction *"
                      value={payReverseForm.reason}
                      onChange={(e) => setPayReverseForm((p) => ({ ...p, reason: e.target.value }))}
                    />
                  </div>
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

            {canAllocatePayment && isPaymentConfirmed(activePayment) ? (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold uppercase text-slate-600">Adjust Against a Bill or Booking</h4>
                  <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                    Available: {formatCurrency(activePayment.unallocated_credit_amount ?? activePayment.unallocated_amount ?? activePayment.unallocatedAmount ?? 0)}
                  </span>
                </div>
                {activePaymentDueItems.length > 0 ? (
                  <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                    <p className="text-[11px] font-semibold text-amber-900">Select an open bill or booking for {activePayment.customer_name || 'this customer'}</p>
                    {activePaymentDueItems.map((item) => {
                      const avail = Number(activePayment.unallocated_credit_amount ?? activePayment.unallocated_amount ?? activePayment.unallocatedAmount ?? 0);
                      const fillAmt = avail > 0 ? Math.min(avail, item.dueAmount) : item.dueAmount;
                      const isSelected = (item.kind === 'invoice' && allocInvoiceId === item.id) || (item.kind === 'booking' && allocBookingId === item.id);
                      return (
                        <div
                          key={`${item.kind}-${item.id}`}
                          className={`flex items-center justify-between gap-2 text-[11px] rounded-md px-2.5 py-2 border transition ${
                            isSelected ? 'bg-blue-50 border-blue-400' : 'bg-white border-amber-200'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-slate-900">{item.label}</span>
                            <span className="ml-1.5 text-[10px] uppercase text-slate-500">({item.kind === 'invoice' ? 'Bill' : 'Booking'})</span>
                            {item.dueDate ? <div className="text-slate-500">Date: {formatIstDateDisplay(item.dueDate, { compact: true })}</div> : null}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-bold text-slate-900 tabular-nums">{formatCurrency(item.dueAmount)}</span>
                            <Button
                              size="xs"
                              variant={isSelected ? 'primary' : 'secondary'}
                              onClick={() => {
                                if (item.kind === 'invoice') {
                                  setAllocInvoiceId(item.id);
                                  setAllocBookingId('');
                                } else {
                                  setAllocBookingId(item.id);
                                  setAllocInvoiceId('');
                                }
                                setAllocAmount(String(fillAmt));
                              }}
                            >
                              {isSelected ? 'Selected' : 'Select'}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : activePaymentDuesQuery.isLoading ? (
                  <p className="text-[11px] text-slate-500">Checking pending dues for this customer...</p>
                ) : (
                  <p className="text-[11px] text-slate-600 rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                    No open bills or bookings found for this customer. You can keep this amount in Customer Advance Balance or refund it.
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
                  <Input
                    label="Amount to Adjust (₹)"
                    type="number"
                    min="1"
                    value={allocAmount}
                    onChange={(e) => setAllocAmount(e.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={allocateMutation.isPending || (!allocBookingId.trim() && !allocInvoiceId.trim()) || !allocAmount}
                    onClick={() => allocateMutation.mutate({
                      payment: activePayment,
                      bookingId: allocBookingId.trim() || null,
                      invoiceId: allocInvoiceId.trim() || null,
                      amount: allocAmount,
                    })}
                  >
                    Adjust to Bill
                  </Button>
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    className="text-[11px] text-slate-500 hover:text-slate-800 underline"
                    onClick={() => setAllocManualMode((v) => !v)}
                  >
                    {allocManualMode ? 'Hide manual ID entry' : 'Need to enter a bill/booking ID manually?'}
                  </button>
                  {allocManualMode ? (
                    <div className="grid grid-cols-2 gap-2 mt-2">
                      <Input
                        label="Invoice / Bill ID"
                        placeholder="Paste ID"
                        value={allocInvoiceId}
                        onChange={(e) => { setAllocInvoiceId(e.target.value); if (e.target.value) setAllocBookingId(''); }}
                      />
                      <Input
                        label="Booking ID"
                        placeholder="Paste ID"
                        value={allocBookingId}
                        onChange={(e) => { setAllocBookingId(e.target.value); if (e.target.value) setAllocInvoiceId(''); }}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            ) : !isPaymentConfirmed(activePayment) ? (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Verify this payment first before linking it to a bill or requesting a refund.
              </div>
            ) : null}

            <div>
              <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">Linked Bills &amp; Bookings ({activeAllocations.length})</h4>
              {activeAllocations.length === 0 ? (
                <div className="text-xs text-slate-500">Not linked to any bill or booking yet.</div>
              ) : (
                <div className="space-y-2">
                  {activeAllocations.map((a) => (
                    <div key={a.id} className="p-2.5 rounded-xl border border-slate-200 text-xs space-y-1.5">
                      <div className="flex justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-medium text-slate-800 block">
                            {a.invoice_number || a.document_number
                              ? `${formatDocTypeLabel(a.invoice_doc_type || 'standard_service_bill', { short: true })} · ${a.invoice_number || a.document_number}`
                              : a.package_name || a.service_name
                                ? `${a.package_name || a.service_name}${a.booking_start_date ? ` (${formatIstDateDisplay(a.booking_start_date, { compact: true })}${a.booking_end_date ? ` – ${formatIstDateDisplay(a.booking_end_date, { compact: true })}` : ''})` : ''}`
                                : a.booking_start_date
                                  ? `Booking (${formatIstDateDisplay(a.booking_start_date, { compact: true })}${a.booking_end_date ? ` – ${formatIstDateDisplay(a.booking_end_date, { compact: true })}` : ''})`
                                  : a.contract_number
                                    ? `Contract ${a.contract_number}`
                                    : 'Bill Adjustment'}
                          </span>
                          {a.allocated_at ? (
                            <span className="text-[11px] text-slate-500">
                              Linked {formatIstDateDisplay(a.allocated_at, { compact: true })}
                            </span>
                          ) : null}
                        </div>
                        <span className="font-semibold tabular-nums shrink-0">{formatCurrency(a.allocated_amount ?? a.amount)}</span>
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
                      <span>{formatBusinessStatus(ev.event_type || ev.action || 'update')}</span>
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
          <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-950 space-y-1">
            <div className="font-semibold">What is a Credit Note?</div>
            <p className="text-blue-900">
              Use this when the customer&rsquo;s bill should be reduced because of a <strong>discount, billing mistake, overcharge, or cancelled service</strong>.
              If the customer already paid you cash/UPI, use <strong>Collect Payment</strong> instead.
            </p>
          </div>
          {creditNoteTarget ? (
            <div className="flex items-center justify-between text-xs rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
              <span className="text-slate-600">{creditNoteTarget.customer_name || 'Customer'} · Current Balance Due</span>
              <span className="font-semibold text-slate-900 tabular-nums">{formatCurrency(creditNoteTarget.outstanding_balance || creditNoteTarget.total_amount || 0)}</span>
            </div>
          ) : null}
          <Input
            label="Credit Amount (INR)"
            type="number"
            min="0.01"
            step="0.01"
            required
            value={creditNoteForm.amount}
            onChange={(e) => setCreditNoteForm((f) => ({ ...f, amount: e.target.value }))}
          />
          {creditNoteTarget && Number(creditNoteForm.amount) > 0 ? (
            <div className="text-[11px] text-slate-600">
              Estimated balance after credit:{' '}
              <strong className="text-slate-900 tabular-nums">
                {formatCurrency(Math.max(0, Number(creditNoteTarget.outstanding_balance || 0) - Number(creditNoteForm.amount || 0)))}
              </strong>
            </div>
          ) : null}
          <Textarea
            label="Reason"
            required
            value={creditNoteForm.reason}
            onChange={(e) => setCreditNoteForm((f) => ({ ...f, reason: e.target.value }))}
            placeholder="e.g. Discount agreed, duplicate charge, missed wash days..."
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
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 space-y-1">
            <div className="font-semibold">What is a Write-off?</div>
            <p className="text-amber-900">
              Use this <strong>only when unpaid money cannot be collected</strong> (bad debt or owner-approved waiver).
              It closes the remaining balance as an accounting loss and <strong>does NOT record any cash received</strong>.
            </p>
          </div>
          {writeOffTarget ? (
            <div className="flex items-center justify-between text-xs rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
              <span className="text-slate-600">{writeOffTarget.customer_name || 'Customer'} · Current Balance Due</span>
              <span className="font-semibold text-rose-700 tabular-nums">{formatCurrency(writeOffTarget.outstanding_balance || 0)}</span>
            </div>
          ) : null}
          <Input
            label="Write-off Amount (INR, optional)"
            type="number"
            min="0.01"
            step="0.01"
            value={writeOffForm.amount}
            onChange={(e) => setWriteOffForm((f) => ({ ...f, amount: e.target.value }))}
          />
          {writeOffTarget ? (
            <div className="text-[11px] text-slate-600">
              Estimated balance after write-off:{' '}
              <strong className="text-slate-900 tabular-nums">
                {formatCurrency(
                  writeOffForm.amount === ''
                    ? 0
                    : Math.max(0, Number(writeOffTarget.outstanding_balance || 0) - Number(writeOffForm.amount || 0))
                )}
              </strong>
            </div>
          ) : null}
          <Textarea
            label="Reason (required for audit)"
            required
            value={writeOffForm.reason}
            onChange={(e) => setWriteOffForm((f) => ({ ...f, reason: e.target.value }))}
            placeholder="e.g. Owner approved waiver / uncollectible bad debt..."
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
            label="Search Contract"
            leadingIcon="search"
            placeholder="Filter by customer name, phone, or contract #..."
            value={billContractSearch}
            onChange={(e) => setBillContractSearch(e.target.value)}
          />
          {billableContractsQuery.isError ? (
            <DependencyErrorBanner
              title="Contracts could not be loaded"
              message={billableContractsQuery.error?.message || 'Unable to load authorized contracts.'}
              onRetry={() => billableContractsQuery.refetch()}
            />
          ) : (
            <Select
              label="Contract *"
              required
              disabled={billableContractsQuery.isLoading}
              value={billContractForm.contractId}
              onChange={(e) => setBillContractForm((f) => ({ ...f, contractId: e.target.value }))}
              options={billableContractOptions}
            />
          )}
          <Select
            label="Billing Trigger"
            value={billContractForm.billingTrigger}
            onChange={(e) => setBillContractForm((f) => ({ ...f, billingTrigger: e.target.value }))}
            options={[
              { value: 'periodic_contract', label: 'Periodic Contract Bill (Default)' },
              { value: 'advance', label: 'Advance Billing' },
            ]}
          />
          <Select
            label="Document Type"
            value={billContractForm.docType}
            onChange={(e) => setBillContractForm((f) => ({ ...f, docType: e.target.value }))}
            options={[
              { value: 'standard_service_bill', label: 'Standard Service Bill (Default)' },
              { value: 'tax_invoice', label: 'Tax Invoice (Requires GST Setup)' },
              { value: 'advance_receipt', label: 'Advance Receipt' },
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

      <Dialog
        open={Boolean(reviewTarget)}
        onClose={() => setReviewTarget(null)}
        title={`Review Payment — ${reviewTarget?.receipt_number || ''}`}
        subtitle={
          reviewTarget
            ? `${reviewTarget.customer_name || 'Customer'}${reviewTarget.customer_phone ? ` (${reviewTarget.customer_phone})` : ''} · ${formatCurrency(reviewTarget.amount)} · ${String(reviewTarget.payment_mode || '').toUpperCase()}`
            : ''
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReviewTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={verifyMutation.isPending}
              onClick={() => verifyMutation.mutate({
                paymentId: reviewTarget.id,
                decision: 'confirm',
                note: verifyNote,
                ...(leaveUnallocated ? { allocations: [] } : {}),
              })}
            >
              Confirm Payment
            </Button>
          </>
        }
      >
        {reviewTarget ? (() => {
          const resolvedAllocs = Array.isArray(reviewTarget.resolved_requested_allocations)
            ? reviewTarget.resolved_requested_allocations
            : [];
          const rawReqAllocs = Array.isArray(reviewTarget.requested_allocations) ? reviewTarget.requested_allocations : [];
          const reqAllocs = resolvedAllocs.length > 0
            ? resolvedAllocs
            : rawReqAllocs.map((a) => ({
                kind: a.invoiceId || a.invoice_id ? 'invoice' : 'booking',
                amount: Number(a.amount ?? a.allocatedAmount ?? 0),
                found: false,
              }));
          const hasExplicitAllocs = reqAllocs.length > 0;
          const hasLinkedBooking = Boolean(reviewTarget.booking_id);
          const isLinkedBookingCancelled = String(reviewTarget.booking_status || '').toLowerCase() === 'cancelled';
          const linkedServiceName = reviewTarget.booking_package_name || reviewTarget.booking_service_name || '';
          const bookingRange = reviewTarget.booking_start_date
            ? `${formatIstDateDisplay(reviewTarget.booking_start_date, { compact: true })}${reviewTarget.booking_end_date ? ` – ${formatIstDateDisplay(reviewTarget.booking_end_date, { compact: true })}` : ''}`
            : '';

          return (
            <div className="space-y-3 text-sm">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Customer</span>
                  <span className="font-semibold text-slate-900">{reviewTarget.customer_name || 'Customer'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Amount &amp; Mode</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {formatCurrency(reviewTarget.amount)} · {String(reviewTarget.payment_mode || 'payment').toUpperCase()}
                  </span>
                </div>
                {reviewTarget.payment_date ? (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Payment Date</span>
                    <span className="font-medium text-slate-800">{formatIstDateDisplay(reviewTarget.payment_date, { compact: true })}</span>
                  </div>
                ) : null}
              </div>

              {hasExplicitAllocs ? (
                <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950">
                  <p className="font-semibold">Will adjust against:</p>
                  <div className="space-y-2">
                    {reqAllocs.map((a, i) => {
                      const period = a.booking_start_date
                        ? `${formatIstDateDisplay(a.booking_start_date, { compact: true })}${a.booking_end_date ? ` – ${formatIstDateDisplay(a.booking_end_date, { compact: true })}` : ''}`
                        : '';
                      const isTargetCancelled = String(a.status || '').toLowerCase() === 'cancelled' || String(a.booking_status || '').toLowerCase() === 'cancelled';
                      const targetDue = a.due_amount !== undefined && a.due_amount !== null ? Number(a.due_amount) : null;
                      const dueMismatch = a.found && targetDue !== null && targetDue + 0.01 < Number(a.amount || 0);
                      const title = a.kind === 'invoice'
                        ? (a.document_number
                            ? `${formatDocTypeLabel(a.doc_type || 'standard_service_bill', { short: true })} · ${a.document_number}`
                            : a.found
                              ? formatDocTypeLabel(a.doc_type || 'standard_service_bill')
                              : 'Bill details unavailable')
                        : (a.package_name || 'Customer Booking');

                      return (
                        <div
                          key={i}
                          className={`rounded-lg border p-2.5 space-y-1 ${
                            !a.found || isTargetCancelled || dueMismatch
                              ? 'border-amber-300 bg-amber-50 text-amber-950'
                              : 'border-blue-200 bg-white text-slate-900'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold">{title}</div>
                              {a.kind === 'invoice' && a.package_name ? (
                                <div className="text-[11px] text-slate-600">{a.package_name}</div>
                              ) : null}
                              {period ? (
                                <div className="text-[11px] text-slate-600">Service period: <strong>{period}</strong></div>
                              ) : a.issue_date ? (
                                <div className="text-[11px] text-slate-600">Bill date: <strong>{formatIstDateDisplay(a.issue_date, { compact: true })}</strong></div>
                              ) : null}
                              {a.found && targetDue !== null ? (
                                <div className="text-[11px] text-slate-600">
                                  Current due: <strong>{formatCurrency(targetDue)}</strong>
                                  {a.total_amount !== undefined && a.total_amount !== null ? ` of ${formatCurrency(a.total_amount)}` : ''}
                                  {a.status ? ` · ${formatBusinessStatus(a.status)}` : ''}
                                </div>
                              ) : !a.found ? (
                                <div className="text-[11px] text-amber-900">
                                  We could not load details for this linked {a.kind === 'invoice' ? 'bill' : 'booking'}. Check the <strong>Customer Advance Balance</strong> option below or verify in the Bills tab before confirming.
                                </div>
                              ) : null}
                              {isTargetCancelled ? (
                                <div className="text-[11px] font-medium text-rose-700">
                                  This {a.kind === 'invoice' ? 'bill' : 'booking'} is Cancelled — this payment will not be applied to it.
                                </div>
                              ) : dueMismatch ? (
                                <div className="text-[11px] font-medium text-amber-900">
                                  Pending due ({formatCurrency(targetDue)}) is less than {formatCurrency(a.amount)}.
                                </div>
                              ) : null}
                            </div>
                            <span className="font-bold tabular-nums shrink-0">{formatCurrency(a.amount)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <label className="mt-2 flex items-start gap-2 pt-2 border-t border-blue-200 cursor-pointer">
                    <input type="checkbox" checked={leaveUnallocated} onChange={(e) => setLeaveUnallocated(e.target.checked)} className="mt-0.5" />
                    <span>
                      Do not adjust against this bill yet — keep the full {formatCurrency(reviewTarget.amount)} in Customer Advance Balance instead.
                      <span className="block text-[11px] text-blue-800/80 mt-0.5">
                        Leave unchecked to apply this payment right away. Tick only if you want to keep it as advance for a different bill or booking.
                      </span>
                    </span>
                  </label>
                </div>
              ) : hasLinkedBooking && isLinkedBookingCancelled ? (
                <div className="space-y-1.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-950">
                  <p className="font-semibold">
                    Linked booking is Cancelled{linkedServiceName ? ` — ${linkedServiceName}` : ''}{bookingRange ? ` (${bookingRange})` : ''}
                  </p>
                  <p>
                    Confirming will <strong>not</strong> apply this payment to the cancelled booking. The full <strong>{formatCurrency(reviewTarget.amount)}</strong> will be saved in <strong>Customer Advance Balance</strong> so you can adjust it against another bill/booking (e.g., an earlier period&apos;s due) or issue a refund from the <strong>Payments</strong> tab.
                  </p>
                </div>
              ) : hasLinkedBooking ? (
                <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
                  <p className="font-semibold">
                    Linked to active booking{linkedServiceName ? ` — ${linkedServiceName}` : ''}{bookingRange ? ` (${bookingRange})` : ''}
                  </p>
                  <p>
                    Confirming will automatically reduce the pending due on this booking{reviewTarget.booking_due_amount !== undefined && reviewTarget.booking_due_amount !== null ? ` (current due: ${formatCurrency(reviewTarget.booking_due_amount)})` : ''}.
                  </p>
                  <label className="mt-1 flex items-start gap-2 pt-2 border-t border-emerald-200 cursor-pointer">
                    <input type="checkbox" checked={leaveUnallocated} onChange={(e) => setLeaveUnallocated(e.target.checked)} className="mt-0.5" />
                    <span>Do not adjust this booking yet — keep the full {formatCurrency(reviewTarget.amount)} in Customer Advance Balance instead.</span>
                  </label>
                </div>
              ) : (
                <div className="space-y-1.5 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950">
                  <p className="font-semibold">Not linked to a specific bill or booking yet</p>
                  <p>
                    Confirming will record <strong>{formatCurrency(reviewTarget.amount)}</strong> in <strong>Customer Advance Balance</strong> for <strong>{reviewTarget.customer_name || 'this customer'}</strong>. Existing pending dues will not change yet — right after confirming, open this payment in the <strong>Payments</strong> tab and click <strong>Adjust to Bill</strong> to link it to the exact bill or booking.
                  </p>
                </div>
              )}

              <Input
                label="Verification Note (optional)"
                placeholder="e.g. Verified in bank statement / UPI ref matched..."
                value={verifyNote}
                onChange={(e) => setVerifyNote(e.target.value)}
              />

              {reviewError ? (
                <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                  {reviewError}
                </p>
              ) : null}
            </div>
          );
        })() : null}
      </Dialog>

      {/* Reject Payment Confirmation Dialog (with clear impact explanation) */}
      <Dialog
        open={Boolean(rejectTarget)}
        onClose={() => { setRejectTarget(null); setRejectReason(''); }}
        title={`Reject Payment — ${rejectTarget?.receipt_number || ''}`}
        subtitle={
          rejectTarget
            ? `${rejectTarget.customer_name || 'Customer'} · ${formatCurrency(rejectTarget.amount)} · ${String(rejectTarget.payment_mode || '').toUpperCase()}`
            : ''
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setRejectTarget(null); setRejectReason(''); }}>
              Cancel (Keep Pending)
            </Button>
            <Button
              variant="danger"
              loading={verifyMutation.isPending}
              disabled={!rejectReason.trim()}
              onClick={() =>
                verifyMutation.mutate({
                  paymentId: rejectTarget.id,
                  decision: 'reject',
                  note: rejectReason.trim(),
                })
              }
            >
              Confirm Rejection
            </Button>
          </>
        }
      >
        {rejectTarget ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-950 space-y-1.5">
              <p className="font-semibold text-sm">What happens if you reject this payment?</p>
              <ul className="list-disc pl-4 space-y-1">
                <li><strong>{formatCurrency(rejectTarget.amount)}</strong> will <strong>NOT</strong> be added to Confirmed Collections.</li>
                <li>No payment receipt will be generated or sent to <strong>{rejectTarget.customer_name || 'the customer'}</strong>.</li>
                <li>Pending dues on any bill or booking will remain <strong>unpaid / unchanged</strong>.</li>
                <li>This action is saved permanently in audit history (you would need to record a new payment if the money actually arrived).</li>
              </ul>
            </div>
            <Textarea
              label="Reason for Rejection *"
              placeholder="e.g. Payment did not reflect in bank statement, duplicate entry, wrong amount..."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </div>
        ) : null}
      </Dialog>

      {/* Confirm Staff Handover Dialog */}
      <Dialog
        open={Boolean(handoverTarget)}
        onClose={() => setHandoverTarget(null)}
        title={`Confirm Handover — ${handoverTarget?.receipt_number || ''}`}
        subtitle={
          handoverTarget
            ? `${formatCurrency(handoverTarget.amount)} collected by ${handoverTarget.collected_by_staff_name || 'Staff'}`
            : ''
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setHandoverTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={verifyMutation.isPending}
              onClick={() =>
                verifyMutation.mutate({
                  paymentId: handoverTarget.id,
                  decision: 'confirm',
                  note: verifyNote || `Handover received from ${handoverTarget.collected_by_staff_name || 'staff'}`,
                  receivingAccountId: handoverAccountId || undefined,
                })
              }
            >
              Confirm Handover
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-950">
            Confirming marks this payment as <strong>Confirmed</strong> and adds it to the selected Office Cash or Bank/UPI account.
          </div>
          <Select
            label="Received Into Account"
            value={handoverAccountId}
            onChange={(e) => setHandoverAccountId(e.target.value)}
            options={[
              { value: '', label: 'Keep Default (Cash in Hand)' },
              ...receivingAccounts
                .filter((a) => {
                  if (a.is_active === false || a.isActive === false) return false;
                  if (handoverTarget?.business_unit_id) {
                    return String(a.business_unit_id || a.businessUnitId) === String(handoverTarget.business_unit_id);
                  }
                  return true;
                })
                .map((a) => ({
                  value: a.id,
                  label: `${a.name} (${String(a.account_type || a.accountType || '').toUpperCase()})`,
                })),
            ]}
          />
          <Input
            label="Handover Note (optional)"
            placeholder="e.g. Received cash from Gaurav at office"
            value={verifyNote}
            onChange={(e) => setVerifyNote(e.target.value)}
          />
        </div>
      </Dialog>

      {/* Convert Customer Cash to Staff Salary Advance Dialog */}
      <Dialog
        open={Boolean(convertAdvTarget)}
        onClose={() => setConvertAdvTarget(null)}
        title={`Convert to Staff Advance — ${convertAdvTarget?.receipt_number || ''}`}
        subtitle={
          convertAdvTarget
            ? `${formatCurrency(convertAdvTarget.amount)} held by ${convertAdvTarget.collected_by_staff_name || 'Staff'}`
            : ''
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConvertAdvTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={convertToAdvanceMutation.isPending}
              disabled={!convertAdvForm.reason.trim()}
              onClick={() =>
                convertToAdvanceMutation.mutate({
                  paymentId: convertAdvTarget.id,
                  recoveryPerPeriod: convertAdvForm.recoveryPerPeriod,
                  reason: convertAdvForm.reason,
                })
              }
            >
              Convert to Advance
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950">
            This will atomically:
            <ul className="mt-1 list-disc list-inside space-y-0.5 text-amber-900">
              <li>Confirm <strong>{convertAdvTarget?.customer_name || 'customer'}</strong>&rsquo;s payment ({formatCurrency(convertAdvTarget?.amount || 0)})</li>
              <li>Create a linked <strong>Staff Advance</strong> in Payroll to deduct from {convertAdvTarget?.collected_by_staff_name || 'staff'}&rsquo;s salary</li>
            </ul>
          </div>
          <Input
            label="Recovery per Payroll Period (₹, 0 = full balance)"
            type="number"
            min="0"
            step="1"
            value={convertAdvForm.recoveryPerPeriod}
            onChange={(e) => setConvertAdvForm((f) => ({ ...f, recoveryPerPeriod: e.target.value }))}
            placeholder="0"
          />
          <Textarea
            label="Reason (required for audit)"
            required
            value={convertAdvForm.reason}
            onChange={(e) => setConvertAdvForm((f) => ({ ...f, reason: e.target.value }))}
            placeholder="e.g. Staff kept cash — adjust in next salary"
          />
        </div>
      </Dialog>
    </div>
  );
}
