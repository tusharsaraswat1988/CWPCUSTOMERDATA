import { CustomerCreditsAndRefundsTab } from "./CustomerCreditsAndRefundsTab";
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import {
  AppIcon,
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
import { CustomerSearchSelector } from '../../components/CustomerSearchSelector';
import { extractIstDate, formatCurrency, formatIstDateTime, restRequest } from '../../lib/apiClient';
import { formatBusinessStatus, formatDocTypeLabel, getDocTypeMeta } from '../../lib/businessLanguage';
import { formatIstDateDisplay } from '../../lib/dateTime';
import { useAuth } from '../../lib/authContext';

const DOC_TYPE_OPTIONS = [
  { value: 'all', label: 'All Document Types' },
  { value: 'standard_service_bill', label: formatDocTypeLabel('standard_service_bill') },
  { value: 'commercial_adjustment_note', label: formatDocTypeLabel('commercial_adjustment_note') },
  { value: 'tax_invoice', label: formatDocTypeLabel('tax_invoice') },
  { value: 'bill_of_supply', label: formatDocTypeLabel('bill_of_supply') },
  { value: 'credit_note', label: formatDocTypeLabel('credit_note') },
  { value: 'debit_note', label: formatDocTypeLabel('debit_note') },
  { value: 'payment_receipt', label: formatDocTypeLabel('payment_receipt') },
  { value: 'gst_receipt_voucher', label: formatDocTypeLabel('gst_receipt_voucher') },
  { value: 'gst_refund_voucher', label: formatDocTypeLabel('gst_refund_voucher') },
];

function docTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'paid' || s === 'issued') return 'success';
  if (s === 'partially_paid' || s === 'draft') return 'warning';
  if (s === 'overdue' || s === 'cancelled' || s === 'void_draft') return 'danger';
  if (s === 'written_off') return 'neutral';
  return 'info';
}

function emptyLine(idx = 1) {
  return {
    lineOrder: idx,
    itemName: '',
    description: '',
    quantity: '1',
    uom: 'unit',
    unitPrice: '',
    discountType: 'none',
    discountValue: '0',
    sacHsnCode: '',
  };
}

export function BillingDocumentsTab({ businessUnitId = 'all', businessUnits = [] }) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [, setLocation] = useLocation();

  const canEditDraft = hasPermission('finance.bill.draft.edit');
  const canIssueStandard = hasPermission('finance.bill.standard.issue');
  const canIssueStatutory = hasPermission('finance.invoice.statutory.issue');
  const canRecordPayment = hasPermission('finance.payment.record');
  const canCancelDoc = hasPermission('finance.invoice.cancel');

  const [docTypeFilter, setDocTypeFilter] = useState('all');
  const [docStatusFilter, setDocStatusFilter] = useState('all');
  const [settleFilter, setSettleFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Create/Edit Bill modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [customerGstins, setCustomerGstins] = useState([]);
  const [form, setForm] = useState({
    docType: 'standard_service_bill',
    businessUnitId: '',
    customerId: '',
    customerGstRegistrationId: '',
    issueDate: extractIstDate(new Date()),
    dueDate: extractIstDate(new Date()),
    overallDiscountType: 'none',
    overallDiscountValue: '0',
    customerNotes: '',
    internalNotes: '',
    paperSizeDefault: 'A4',
    lines: [emptyLine(1)],
  });
  const [previewResult, setPreviewResult] = useState(null);
  const [previewError, setPreviewError] = useState('');

  // Detail Drawer + Print/Adjustment/Cancel/Write-off dialogs
  const [selectedDocId, setSelectedDocId] = useState(null);
  const [paperSize, setPaperSize] = useState('A4');
  const [printPreviewUrl, setPrintPreviewUrl] = useState('');
  const [adjDialog, setAdjDialog] = useState({ open: false, kind: 'commercial_adjustment_note', direction: 'credit', reason: '', itemName: '', unitPrice: '' });
  const [cancelDialog, setCancelDialog] = useState({ open: false, reason: '' });
  const [writeOffDialog, setWriteOffDialog] = useState({ open: false, amount: '', reason: '' });
  const [sendDialog, setSendDialog] = useState({ open: false, language: 'en' });

  const sendDocMutation = useMutation({
    mutationFn: ({ docId, language }) =>
      restRequest(`/api/v1/finance/documents/${encodeURIComponent(docId)}/send`, {
        method: 'POST',
        body: {
          language,
          idempotencyKey: `ui-send-${docId}-${language}-${Date.now()}`,
        },
      }),
    onSuccess: (res) => {
      if (res?.suppressed) {
        toast.warning(`Delivery skipped: ${res.reason || 'communication engine disabled or suppressed'}.`);
      } else {
        const count = Array.isArray(res?.messages) ? res.messages.length : 0;
        toast.success(
          count > 0
            ? `Document queued for delivery across ${count} channel${count > 1 ? 's' : ''}.`
            : 'Document send recorded.'
        );
      }
      setSendDialog({ open: false, language: 'en' });
    },
    onError: (err) => toast.error(err?.message || 'Failed to send document.'),
  });

  const docsQuery = useQuery({
    queryKey: ['admin-billing-documents', businessUnitId, docTypeFilter, docStatusFilter, settleFilter, search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (businessUnitId !== 'all') qs.set('businessUnitId', businessUnitId);
      if (docTypeFilter !== 'all') qs.set('docType', docTypeFilter);
      if (docStatusFilter !== 'all') qs.set('documentStatus', docStatusFilter);
      if (settleFilter !== 'all') qs.set('settlementStatus', settleFilter);
      if (search.trim()) qs.set('search', search.trim());
      return restRequest(`/api/v1/finance/documents?${qs.toString()}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: ['admin-billing-document-detail', selectedDocId],
    queryFn: () => restRequest(`/api/v1/finance/documents/${encodeURIComponent(selectedDocId)}`),
    enabled: Boolean(selectedDocId),
  });

  // Load customer GSTINs when customer changes in Create/Edit modal
  useEffect(() => {
    if (!editorOpen || !form.customerId) {
      setCustomerGstins([]);
      return;
    }
    let cancelled = false;
    restRequest(`/api/v1/crm/customers/${encodeURIComponent(form.customerId)}/gst-registrations`)
      .then((res) => {
        if (cancelled) return;
        const activeRegs = (res?.registrations || []).filter((r) => r.is_active);
        setCustomerGstins(activeRegs);
        if (!form.customerGstRegistrationId) {
          const def = activeRegs.find((r) => r.is_default) || null;
          if (def) setForm((f) => ({ ...f, customerGstRegistrationId: def.id }));
        }
      })
      .catch(() => {
        if (!cancelled) setCustomerGstins([]);
      });
    return () => { cancelled = true; };
  }, [editorOpen, form.customerId]);

  const openCreateModal = () => {
    const defaultBu = businessUnitId !== 'all' ? businessUnitId : (businessUnits[0]?.id || '');
    setEditingDoc(null);
    setSelectedCustomer(null);
    setCustomerGstins([]);
    setPreviewResult(null);
    setPreviewError('');
    setForm({
      docType: 'standard_service_bill',
      businessUnitId: defaultBu,
      customerId: '',
      customerGstRegistrationId: '',
      issueDate: extractIstDate(new Date()),
      dueDate: extractIstDate(new Date()),
      overallDiscountType: 'none',
      overallDiscountValue: '0',
      customerNotes: '',
      internalNotes: '',
      paperSizeDefault: 'A4',
      lines: [emptyLine(1)],
    });
    setEditorOpen(true);
  };

  const openEditDraftModal = (docDetail) => {
    const d = docDetail.document;
    const lns = (docDetail.lines || []).map((l, idx) => ({
      id: l.id,
      lineOrder: l.line_order || idx + 1,
      itemName: l.item_name || l.description || '',
      description: l.description || '',
      quantity: String(l.quantity || 1),
      uom: l.uom || 'unit',
      unitPrice: String(l.unit_price ?? ''),
      discountType: l.discount_type || 'none',
      discountValue: String(l.discount_value ?? 0),
      sacHsnCode: l.sac_hsn_code || '',
    }));
    setEditingDoc(d);
    setSelectedCustomer({ id: d.customer_id, name: d.customer_name, phone: d.customer_phone });
    setPreviewResult(null);
    setPreviewError('');
    setForm({
      docType: d.doc_type,
      businessUnitId: d.business_unit_id,
      customerId: d.customer_id,
      customerGstRegistrationId: d.customer_gst_registration_id || '',
      issueDate: extractIstDate(d.issue_date) || extractIstDate(new Date()),
      dueDate: extractIstDate(d.due_date) || extractIstDate(new Date()),
      overallDiscountType: d.overall_discount_type || 'none',
      overallDiscountValue: String(d.overall_discount_value ?? 0),
      customerNotes: d.customer_notes || '',
      internalNotes: d.internal_notes || '',
      paperSizeDefault: d.paper_size_default || 'A4',
      lines: lns.length > 0 ? lns : [emptyLine(1)],
    });
    setEditorOpen(true);
  };

  const buildPayloadLines = () =>
    form.lines.map((l, idx) => ({
      ...(l.id ? { id: l.id } : {}),
      lineOrder: idx + 1,
      itemName: l.itemName.trim() || l.description.trim() || `Item ${idx + 1}`,
      description: l.description.trim() || l.itemName.trim() || `Item ${idx + 1}`,
      quantity: Number(l.quantity || 1),
      uom: l.uom || 'unit',
      unitPrice: Number(l.unitPrice || 0),
      discountType: l.discountType || 'none',
      discountValue: Number(l.discountValue || 0),
      sacHsnCode: l.sacHsnCode.trim() || null,
    }));

  const runPreview = async () => {
    if (!form.businessUnitId || !form.customerId) {
      setPreviewError('Select a Business Unit and Customer first.');
      return;
    }
    setPreviewError('');
    try {
      const res = await restRequest('/api/v1/finance/documents/preview', {
        method: 'POST',
        body: {
          docType: form.docType,
          businessUnitId: form.businessUnitId,
          customerId: form.customerId,
          customerGstRegistrationId: form.customerGstRegistrationId || null,
          issueDate: form.issueDate,
          overallDiscount: {
            type: form.overallDiscountType,
            value: Number(form.overallDiscountValue || 0),
          },
          lines: buildPayloadLines(),
        },
      });
      setPreviewResult(res);
    } catch (err) {
      setPreviewResult(null);
      setPreviewError(err?.message || 'Preview calculation failed.');
    }
  };

  const invalidateAllBilling = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-billing-documents'] });
    queryClient.invalidateQueries({ queryKey: ['admin-billing-document-detail'] });
    queryClient.invalidateQueries({ queryKey: ['admin-finance-invoices'] });
    queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] });
    queryClient.invalidateQueries({ queryKey: ['admin-finance-receivables'] });
    queryClient.invalidateQueries({ queryKey: ['admin-finance-reconcile'] });
    queryClient.invalidateQueries({ queryKey: ['admin-customer-credits'] });
  };

  const saveDocumentMutation = useMutation({
    mutationFn: async ({ mode }) => {
      if (editingDoc) {
        if (mode === 'draft') {
          return restRequest(`/api/v1/finance/documents/${encodeURIComponent(editingDoc.id)}`, {
            method: 'PATCH',
            body: {
              version: editingDoc.version,
              customerId: form.customerId,
              customerGstRegistrationId: form.customerGstRegistrationId || null,
              dueDate: form.dueDate,
              overallDiscount: { type: form.overallDiscountType, value: Number(form.overallDiscountValue || 0) },
              customerNotes: form.customerNotes || null,
              internalNotes: form.internalNotes || null,
              paperSizeDefault: form.paperSizeDefault,
              lines: buildPayloadLines(),
              idempotencyKey: `bill-patch-${editingDoc.id}-${Date.now()}`,
            },
          });
        }
        // Save draft first, then issue with returned version
        const patched = await restRequest(`/api/v1/finance/documents/${encodeURIComponent(editingDoc.id)}`, {
          method: 'PATCH',
          body: {
            version: editingDoc.version,
            customerId: form.customerId,
            customerGstRegistrationId: form.customerGstRegistrationId || null,
            dueDate: form.dueDate,
            overallDiscount: { type: form.overallDiscountType, value: Number(form.overallDiscountValue || 0) },
            customerNotes: form.customerNotes || null,
            internalNotes: form.internalNotes || null,
            paperSizeDefault: form.paperSizeDefault,
            lines: buildPayloadLines(),
            idempotencyKey: `bill-patch-preissue-${editingDoc.id}-${Date.now()}`,
          },
        });
        const newVer = patched?.document?.version ?? editingDoc.version + 1;
        return restRequest(`/api/v1/finance/documents/${encodeURIComponent(editingDoc.id)}/issue`, {
          method: 'POST',
          body: {
            expectedVersion: newVer,
            issueDate: form.issueDate,
            dueDate: form.dueDate,
            idempotencyKey: `bill-issue-${editingDoc.id}-${Date.now()}`,
          },
        });
      }

      return restRequest('/api/v1/finance/documents', {
        method: 'POST',
        body: {
          mode,
          docType: form.docType,
          businessUnitId: form.businessUnitId,
          customerId: form.customerId,
          customerGstRegistrationId: form.customerGstRegistrationId || null,
          issueDate: form.issueDate,
          dueDate: form.dueDate,
          overallDiscount: { type: form.overallDiscountType, value: Number(form.overallDiscountValue || 0) },
          customerNotes: form.customerNotes || null,
          internalNotes: form.internalNotes || null,
          paperSizeDefault: form.paperSizeDefault,
          lines: buildPayloadLines(),
          idempotencyKey: `bill-create-${mode}-${form.customerId}-${Date.now()}`,
        },
      });
    },
    onSuccess: (res, vars) => {
      const doc = res?.document;
      toast.success(vars.mode === 'issue' ? `Issued ${doc?.document_number || 'document'}` : 'Draft saved');
      setEditorOpen(false);
      invalidateAllBilling();
      if (doc?.id) setSelectedDocId(doc.id);
    },
    onError: (err) => toast.error(err?.message || 'Failed to save billing document.'),
  });

  const issueExistingMutation = useMutation({
    mutationFn: (doc) =>
      restRequest(`/api/v1/finance/documents/${encodeURIComponent(doc.id)}/issue`, {
        method: 'POST',
        body: { expectedVersion: doc.version, idempotencyKey: `doc-issue-${doc.id}-${Date.now()}` },
      }),
    onSuccess: (res) => {
      toast.success(`Issued ${res?.document?.document_number || 'document'}.`);
      invalidateAllBilling();
    },
    onError: (err) => toast.error(err?.message || 'Issuance failed.'),
  });

  const voidDraftMutation = useMutation({
    mutationFn: (doc) =>
      restRequest(`/api/v1/finance/documents/${encodeURIComponent(doc.id)}/void-draft`, {
        method: 'POST',
        body: { expectedVersion: doc.version, reason: 'Discarded by admin', idempotencyKey: `doc-void-${doc.id}-${Date.now()}` },
      }),
    onSuccess: () => {
      toast.success('Draft discarded without consuming a serial number.');
      setSelectedDocId(null);
      invalidateAllBilling();
    },
    onError: (err) => toast.error(err?.message || 'Failed to discard draft.'),
  });

  const adjustmentMutation = useMutation({
    mutationFn: () => {
      const doc = detailQuery.data?.document;
      const endpoint = adjDialog.kind === 'commercial_adjustment_note'
        ? `/api/v1/finance/documents/${encodeURIComponent(doc.id)}/commercial-adjustment`
        : (adjDialog.kind === 'credit_note'
          ? `/api/v1/finance/documents/${encodeURIComponent(doc.id)}/credit-note`
          : `/api/v1/finance/documents/${encodeURIComponent(doc.id)}/debit-note`);
      return restRequest(endpoint, {
        method: 'POST',
        body: {
          ...(adjDialog.kind === 'commercial_adjustment_note' ? { direction: adjDialog.direction } : {}),
          reason: adjDialog.reason.trim(),
          lines: [{
            description: adjDialog.itemName.trim() || adjDialog.reason.trim(),
            quantity: 1,
            unitPrice: Number(adjDialog.unitPrice),
          }],
          idempotencyKey: `adj-${doc.id}-${Date.now()}`,
        },
      });
    },
    onSuccess: (res) => {
      const excess = Number(res?.excessCreditGenerated || 0);
      if (excess > 0) {
        toast.success(`Adjustment issued. Excess customer credit pool of ${formatCurrency(excess)} created.`);
      } else {
        toast.success('Adjustment issued and applied cleanly (no excess credit pool created).');
      }
      setAdjDialog({ open: false, kind: 'commercial_adjustment_note', direction: 'credit', reason: '', itemName: '', unitPrice: '' });
      invalidateAllBilling();
    },
    onError: (err) => toast.error(err?.message || 'Failed to issue adjustment.'),
  });

  const cancelMutation = useMutation({
    mutationFn: () => {
      const doc = detailQuery.data?.document;
      return restRequest(`/api/v1/finance/documents/${encodeURIComponent(doc.id)}/cancel`, {
        method: 'POST',
        body: { reason: cancelDialog.reason.trim(), idempotencyKey: `cancel-${doc.id}-${Date.now()}` },
      });
    },
    onSuccess: () => {
      toast.success('Document cancelled and serial permanently retired.');
      setCancelDialog({ open: false, reason: '' });
      invalidateAllBilling();
    },
    onError: (err) => toast.error(err?.message || 'Cancellation blocked.'),
  });

  const writeOffMutation = useMutation({
    mutationFn: () => {
      const doc = detailQuery.data?.document;
      return restRequest(`/api/v1/finance/documents/${encodeURIComponent(doc.id)}/write-off`, {
        method: 'POST',
        body: {
          ...(writeOffDialog.amount ? { amount: Number(writeOffDialog.amount) } : {}),
          reason: writeOffDialog.reason.trim(),
          idempotencyKey: `wo-${doc.id}-${Date.now()}`,
        },
      });
    },
    onSuccess: () => {
      toast.success('Document written off.');
      setWriteOffDialog({ open: false, amount: '', reason: '' });
      invalidateAllBilling();
    },
    onError: (err) => toast.error(err?.message || 'Write-off blocked (Owner policy/RBAC confirmation required).'),
  });

  const documents = useMemo(() => docsQuery.data?.documents || [], [docsQuery.data]);
  const detail = detailQuery.data || null;
  const activeDoc = detail?.document || null;

  return (
    <div className="space-y-4">
      <Card
        title="Billing Document Register"
        subtitle="Central register across Standard Service Bills, Commercial Adjustments, Statutory GST Invoices, Bills of Supply, Credit/Debit Notes, and Payment Receipts."
        actions={
          (canEditDraft || canIssueStandard || canIssueStatutory) ? (
            <Button size="sm" icon="add" onClick={openCreateModal}>
              Create Bill / Invoice
            </Button>
          ) : null
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <Input
            label="Search Number / Customer"
            placeholder="e.g. CWP/SB/1001, name, phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            label="Document Type"
            value={docTypeFilter}
            onChange={(e) => setDocTypeFilter(e.target.value)}
            options={DOC_TYPE_OPTIONS}
          />
          <Select
            label="Document Lifecycle"
            value={docStatusFilter}
            onChange={(e) => setDocStatusFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Document Statuses' },
              { value: 'draft', label: 'Drafts (Unissued)' },
              { value: 'issued', label: 'Issued' },
              { value: 'cancelled', label: 'Cancelled' },
              { value: 'void_draft', label: 'Discarded Drafts' },
            ]}
          />
          <Select
            label="Settlement Status"
            value={settleFilter}
            onChange={(e) => setSettleFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Settlement Statuses' },
              { value: 'unpaid', label: 'Unpaid' },
              { value: 'partially_paid', label: 'Partially Paid' },
              { value: 'paid', label: 'Paid' },
              { value: 'overdue', label: 'Overdue' },
              { value: 'written_off', label: 'Written Off' },
              { value: 'not_applicable', label: 'Not Applicable (Receipts/CN)' },
            ]}
          />
        </div>

        <DataTable
          columns={[
            {
              key: 'doc_num',
              label: 'Document # & Type',
              render: (d) => (
                <div>
                  <div className="font-mono text-xs font-bold text-slate-900">
                    {d.document_number || <span className="italic text-amber-700 font-sans font-semibold">Draft (Not Issued)</span>}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {formatDocTypeLabel(d.doc_type)}
                    {d.adjustment_direction ? ` (${d.adjustment_direction === 'credit' ? 'Reduced' : 'Added'})` : ''}
                  </div>
                </div>
              ),
            },
            {
              key: 'customer',
              label: 'Customer',
              render: (d) => (
                <div>
                  <div className="font-medium text-slate-900">{d.customer_name || d.customer_id}</div>
                  <div className="text-[11px] text-slate-500">{d.business_unit_code || ''} · FY {d.financial_year}</div>
                </div>
              ),
            },
            {
              key: 'dates',
              label: 'Issue / Due',
              render: (d) => (
                <div className="text-[11px] text-slate-600">
                  <div>Iss: {formatIstDateDisplay(d.issue_date, { compact: true })}</div>
                  <div>Due: {formatIstDateDisplay(d.due_date, { compact: true })}</div>
                </div>
              ),
            },
            {
              key: 'total',
              label: 'Total',
              render: (d) => (
                <div className="text-xs">
                  <div className="font-semibold text-slate-900">{formatCurrency(d.total_amount)}</div>
                  {Number(d.discount_amount || 0) > 0 ? (
                    <div className="text-[11px] text-slate-500">Disc: -{formatCurrency(d.discount_amount)}</div>
                  ) : null}
                </div>
              ),
            },
            {
              key: 'outstanding',
              label: 'Balance Due',
              render: (d) => (
                <span className={`text-xs font-semibold ${Number(d.outstanding_balance || 0) > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                  {formatCurrency(d.outstanding_balance)}
                </span>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              render: (d) => (
                <div className="flex flex-wrap items-center gap-1">
                  <StatusBadge label={formatBusinessStatus(d.document_status)} tone={docTone(d.document_status)} />
                  {d.document_status !== 'draft' && d.settlement_status !== 'not_applicable' && String(d.derived_status || d.settlement_status).toLowerCase() !== String(d.document_status).toLowerCase() ? (
                    <StatusBadge label={formatBusinessStatus(d.derived_status || d.settlement_status)} tone={docTone(d.derived_status || d.settlement_status)} dot />
                  ) : null}
                </div>
              ),
            },
            {
              key: 'actions',
              label: '',
              render: (d) => (
                <Button size="sm" variant="secondary" onClick={() => setSelectedDocId(d.id)}>
                  Open
                </Button>
              ),
            },
          ]}
          rows={documents}
          loading={docsQuery.isLoading}
          error={docsQuery.isError ? docsQuery.error : null}
          onRetry={() => docsQuery.refetch()}
          emptyTitle="No billing documents match the current filters."
          keyField="id"
        />
      </Card>

      {/* Create / Edit Draft Dialog */}
      <Dialog
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingDoc ? 'Edit Draft Bill' : 'Create Bill / Invoice'}
        subtitle="Totals, discounts, and GST (if applicable) are calculated automatically."
        size="xl"
        footer={
          <div className="flex flex-wrap items-center justify-between w-full gap-2">
            <Button type="button" variant="secondary" onClick={runPreview}>
              Preview Totals &amp; Compliance
            </Button>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              {canEditDraft ? (
                <Button
                  type="button"
                  variant="tonal"
                  loading={saveDocumentMutation.isPending}
                  disabled={!form.customerId || !form.businessUnitId}
                  onClick={() => saveDocumentMutation.mutate({ mode: 'draft' })}
                >
                  {editingDoc ? 'Save Draft Changes' : 'Save as Draft'}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="primary"
                loading={saveDocumentMutation.isPending}
                disabled={
                  !form.customerId ||
                  !form.businessUnitId ||
                  (form.docType === 'standard_service_bill' ? !canIssueStandard : !canIssueStatutory)
                }
                onClick={() => saveDocumentMutation.mutate({ mode: 'issue' })}
              >
                Issue Document
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <CustomerSearchSelector
              selectedCustomerId={form.customerId}
              selectedCustomer={selectedCustomer}
              businessUnitId={businessUnitId}
              disabled={Boolean(editingDoc)}
              onSelect={(cust) => {
                setSelectedCustomer(cust);
                setForm((f) => ({
                  ...f,
                  customerId: cust ? String(cust.id) : '',
                  customerGstRegistrationId: '',
                  businessUnitId: cust?.business_unit_id || f.businessUnitId,
                }));
                setPreviewResult(null);
              }}
            />
            <Select
              label="Business Unit *"
              disabled={Boolean(editingDoc)}
              value={form.businessUnitId}
              onChange={(e) => {
                setForm((f) => ({ ...f, businessUnitId: e.target.value }));
                setPreviewResult(null);
              }}
              options={[
                { value: '', label: 'Select Business Unit...' },
                ...businessUnits.map((bu) => ({ value: bu.id, label: `${bu.name} (${bu.code})` })),
              ]}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <Select
              label="Document Type *"
              disabled={Boolean(editingDoc)}
              value={form.docType}
              onChange={(e) => {
                setForm((f) => ({ ...f, docType: e.target.value }));
                setPreviewResult(null);
              }}
              options={[
                { value: 'standard_service_bill', label: formatDocTypeLabel('standard_service_bill') },
                { value: 'tax_invoice', label: `${formatDocTypeLabel('tax_invoice')} (Needs Company GSTIN)` },
                { value: 'bill_of_supply', label: formatDocTypeLabel('bill_of_supply') },
              ]}
            />
            <Select
              label="Customer Billing GSTIN"
              value={form.customerGstRegistrationId}
              onChange={(e) => {
                setForm((f) => ({ ...f, customerGstRegistrationId: e.target.value }));
                setPreviewResult(null);
              }}
              options={[
                { value: '', label: 'Unregistered / B2C (No GSTIN)' },
                ...customerGstins.map((g) => ({
                  value: g.id,
                  label: `${g.gstin} — ${g.legal_name} (${g.verification_status})`,
                })),
              ]}
            />
            <Select
              label="Default Paper Size"
              value={form.paperSizeDefault}
              onChange={(e) => setForm((f) => ({ ...f, paperSizeDefault: e.target.value }))}
              options={[
                { value: 'A4', label: 'A4 Portrait' },
                { value: 'A5', label: 'A5 Compact' },
              ]}
            />
          </div>

          {(() => {
            const meta = getDocTypeMeta(form.docType);
            return meta.description ? (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-900">
                <strong>{meta.label}:</strong> {meta.description}
              </div>
            ) : null;
          })()}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <DatePicker
              label="Issue Date (IST)"
              value={form.issueDate}
              clearable={false}
              onChange={(v) => setForm((f) => ({ ...f, issueDate: v }))}
            />
            <DatePicker
              label="Due Date (IST)"
              value={form.dueDate}
              clearable={false}
              onChange={(v) => setForm((f) => ({ ...f, dueDate: v }))}
            />
          </div>

          {/* Line Items */}
          <div className="space-y-2 border border-slate-200 rounded-xl p-3 bg-slate-50/50">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-slate-600">Line Items</span>
              <Button
                type="button"
                size="sm"
                variant="tonal"
                icon="add"
                onClick={() => setForm((f) => ({ ...f, lines: [...f.lines, emptyLine(f.lines.length + 1)] }))}
              >
                Add Line
              </Button>
            </div>
            {form.lines.map((ln, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-white p-2.5 rounded-lg border border-slate-200">
                <div className="sm:col-span-4">
                  <Input
                    label={idx === 0 ? 'Item / Service *' : undefined}
                    placeholder="Service or item description"
                    value={ln.itemName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm((f) => ({
                        ...f,
                        lines: f.lines.map((row, i) => (i === idx ? { ...row, itemName: val, description: val } : row)),
                      }));
                    }}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Input
                    label={idx === 0 ? 'Qty' : undefined}
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={ln.quantity}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm((f) => ({
                        ...f,
                        lines: f.lines.map((row, i) => (i === idx ? { ...row, quantity: val } : row)),
                      }));
                    }}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Input
                    label={idx === 0 ? 'Unit Price (₹)' : undefined}
                    type="number"
                    min="0"
                    step="0.01"
                    value={ln.unitPrice}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm((f) => ({
                        ...f,
                        lines: f.lines.map((row, i) => (i === idx ? { ...row, unitPrice: val } : row)),
                      }));
                    }}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Select
                    label={idx === 0 ? 'Item Disc' : undefined}
                    value={ln.discountType}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm((f) => ({
                        ...f,
                        lines: f.lines.map((row, i) => (i === idx ? { ...row, discountType: val } : row)),
                      }));
                    }}
                    options={[
                      { value: 'none', label: 'None' },
                      { value: 'percent', label: '%' },
                      { value: 'fixed', label: '₹ Fixed' },
                    ]}
                  />
                </div>
                <div className="sm:col-span-1">
                  <Input
                    label={idx === 0 ? 'Val' : undefined}
                    type="number"
                    min="0"
                    step="0.01"
                    disabled={ln.discountType === 'none'}
                    value={ln.discountValue}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm((f) => ({
                        ...f,
                        lines: f.lines.map((row, i) => (i === idx ? { ...row, discountValue: val } : row)),
                      }));
                    }}
                  />
                </div>
                <div className="sm:col-span-1 flex justify-end">
                  {form.lines.length > 1 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      icon="delete"
                      aria-label={`Remove line ${idx + 1}`}
                      onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, i) => i !== idx) }))}
                    />
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          {/* Overall Discount & Two-Tier Notes */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <Select
              label="Overall Bill Discount Type"
              value={form.overallDiscountType}
              onChange={(e) => setForm((f) => ({ ...f, overallDiscountType: e.target.value }))}
              options={[
                { value: 'none', label: 'No Overall Discount' },
                { value: 'percent', label: 'Percentage (%)' },
                { value: 'fixed', label: 'Fixed Amount (₹)' },
              ]}
            />
            <Input
              label="Overall Discount Value"
              type="number"
              min="0"
              step="0.01"
              disabled={form.overallDiscountType === 'none'}
              value={form.overallDiscountValue}
              onChange={(e) => setForm((f) => ({ ...f, overallDiscountValue: e.target.value }))}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <Textarea
              label="Customer-Visible Notes (Printed on Bill & PDF)"
              placeholder="Visible to customer on printed bill and PDF..."
              value={form.customerNotes}
              onChange={(e) => setForm((f) => ({ ...f, customerNotes: e.target.value }))}
            />
            <Textarea
              label="Internal Admin-Only Notes (Never Printed or Shown to Customer)"
              placeholder="Internal team notes — hidden from customer PDF & print..."
              value={form.internalNotes}
              onChange={(e) => setForm((f) => ({ ...f, internalNotes: e.target.value }))}
            />
          </div>

          {previewError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{previewError}</div>
          ) : null}

          {previewResult ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
              {previewResult.blockers?.length > 0 ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900 space-y-1">
                  <div className="font-bold">Compliance / Policy Blockers:</div>
                  {previewResult.blockers.map((b, i) => (
                    <div key={i}>• {b.message}</div>
                  ))}
                </div>
              ) : (
                <div className="text-emerald-700 font-semibold">Eligible for issuance</div>
              )}
              <div className="flex flex-wrap gap-4 pt-1">
                <span>Subtotal: <strong>{formatCurrency(previewResult.computedTotals?.subtotal)}</strong></span>
                <span>Discount: <strong>-{formatCurrency(previewResult.computedTotals?.discountAmount)}</strong></span>
                <span>Taxable: <strong>{formatCurrency(previewResult.computedTotals?.taxableValue)}</strong></span>
                <span>GST: <strong>{formatCurrency((previewResult.computedTotals?.cgstAmount || 0) + (previewResult.computedTotals?.sgstAmount || 0) + (previewResult.computedTotals?.igstAmount || 0))}</strong></span>
                <span className="text-sm">Total: <strong>{formatCurrency(previewResult.computedTotals?.totalAmount)}</strong></span>
              </div>
            </div>
          ) : null}
        </div>
      </Dialog>

      {/* Document Detail & Settlement Timeline Drawer */}
      <Drawer
        open={Boolean(selectedDocId)}
        onClose={() => setSelectedDocId(null)}
        title={activeDoc ? (activeDoc.document_number || 'Draft Bill (Not Issued)') : 'Bill Details'}
        subtitle={
          activeDoc
            ? `${formatDocTypeLabel(activeDoc.doc_type)} · ${activeDoc.customer_name || 'Customer'} · ${formatCurrency(activeDoc.total_amount)}`
            : ''
        }
        widthClass="max-w-3xl"
      >
        {detailQuery.isLoading ? (
          <div className="text-xs text-slate-500 py-8 text-center">Loading document details...</div>
        ) : activeDoc ? (
          <div className="space-y-4 text-xs">
            {/* Customer & Date Context */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl border border-slate-200 bg-white p-3">
              <div>
                <div className="text-[11px] text-slate-500">Customer</div>
                <div className="font-semibold text-slate-900">{activeDoc.customer_name || 'Customer'}</div>
                {activeDoc.customer_phone ? <div className="text-[11px] text-slate-500">{activeDoc.customer_phone}</div> : null}
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Business Unit</div>
                <div className="font-medium text-slate-900">{activeDoc.business_unit_name || activeDoc.business_unit_code || '—'}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Issue Date</div>
                <div className="font-medium text-slate-900">{activeDoc.issue_date ? formatIstDateDisplay(activeDoc.issue_date, { compact: true }) : '—'}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Due Date</div>
                <div className="font-medium text-slate-900">{activeDoc.due_date ? formatIstDateDisplay(activeDoc.due_date, { compact: true }) : '—'}</div>
              </div>
            </div>
            {/* Render / Action Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge label={formatBusinessStatus(activeDoc.document_status)} tone={docTone(activeDoc.document_status)} />
                {activeDoc.settlement_status !== 'not_applicable' ? (
                  <StatusBadge label={formatBusinessStatus(activeDoc.derived_status || activeDoc.settlement_status)} tone={docTone(activeDoc.derived_status || activeDoc.settlement_status)} dot />
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label="Paper Size"
                  value={paperSize}
                  onChange={(e) => setPaperSize(e.target.value)}
                  options={[
                    { value: 'A4', label: 'A4' },
                    { value: 'A5', label: 'A5' },
                  ]}
                  className="w-24"
                />
                {activeDoc.document_status === 'issued' && Number(activeDoc.outstanding_balance || 0) > 0 && canRecordPayment ? (
                  <Button
                    size="sm"
                    variant="primary"
                    icon="payments"
                    onClick={() => {
                      const qs = new URLSearchParams();
                      if (activeDoc.customer_id) qs.set('customerId', String(activeDoc.customer_id));
                      if (activeDoc.customer_name) qs.set('customerName', String(activeDoc.customer_name));
                      if (activeDoc.customer_phone) qs.set('customerPhone', String(activeDoc.customer_phone));
                      if (activeDoc.business_unit_id) qs.set('buId', String(activeDoc.business_unit_id));
                      if (activeDoc.booking_id) qs.set('bookingId', String(activeDoc.booking_id));
                      qs.set('amount', String(activeDoc.outstanding_balance));
                      if (activeDoc.document_number) qs.set('invoiceNumber', String(activeDoc.document_number));
                      setLocation(`/record-payment?${qs.toString()}`);
                    }}
                  >
                    Receive Payment
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  icon="visibility"
                  onClick={() => setPrintPreviewUrl(`/api/v1/finance/documents/${encodeURIComponent(activeDoc.id)}/render?format=html&paper=${paperSize}`)}
                >
                  Preview / Print
                </Button>
                {activeDoc.document_status === 'issued' && (canIssueStandard || canIssueStatutory) ? (
                  <Button
                    size="sm"
                    variant="tonal"
                    icon="send"
                    onClick={() => setSendDialog({ open: true, language: 'en' })}
                  >
                    Send
                  </Button>
                ) : null}
                <a
                  href={`/api/v1/finance/documents/${encodeURIComponent(activeDoc.id)}/render?format=pdf&paper=${paperSize}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0E141B] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                >
                  <AppIcon name="download" size={15} />
                  Download PDF
                </a>
              </div>
            </div>

            {/* Draft & Lifecycle Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {activeDoc.document_status === 'draft' && canEditDraft ? (
                  <>
                    <Button size="sm" variant="tonal" icon="edit" onClick={() => openEditDraftModal(detail)}>
                      Edit Draft
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={issueExistingMutation.isPending}
                      onClick={() => issueExistingMutation.mutate(activeDoc)}
                    >
                      Issue Draft Now
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={voidDraftMutation.isPending}
                      onClick={() => voidDraftMutation.mutate(activeDoc)}
                    >
                      Discard Draft
                    </Button>
                  </>
                ) : null}

                {activeDoc.document_status === 'issued' && activeDoc.doc_type === 'standard_service_bill' && canIssueStandard ? (
                  <>
                    <Button
                      size="sm"
                      variant="tonal"
                      onClick={() => setAdjDialog({ open: true, kind: 'commercial_adjustment_note', direction: 'credit', reason: '', itemName: 'Bill Reduction Adjustment', unitPrice: '' })}
                    >
                      Reduce Bill Amount
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setAdjDialog({ open: true, kind: 'commercial_adjustment_note', direction: 'debit', reason: '', itemName: 'Extra Charge Adjustment', unitPrice: '' })}
                    >
                      Add Extra Charge
                    </Button>
                  </>
                ) : null}

                {activeDoc.document_status === 'issued' && ['tax_invoice', 'bill_of_supply'].includes(activeDoc.doc_type) && canIssueStatutory ? (
                  <>
                    <Button
                      size="sm"
                      variant="tonal"
                      onClick={() => setAdjDialog({ open: true, kind: 'credit_note', direction: 'credit', reason: '', itemName: 'Credit Note Adjustment', unitPrice: '' })}
                    >
                      Issue GST Credit Note
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setAdjDialog({ open: true, kind: 'debit_note', direction: 'debit', reason: '', itemName: 'Debit Note Adjustment', unitPrice: '' })}
                    >
                      Issue GST Debit Note
                    </Button>
                  </>
                ) : null}

                {activeDoc.document_status === 'issued' && Number(activeDoc.outstanding_balance || 0) > 0 ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setWriteOffDialog({ open: true, amount: String(activeDoc.outstanding_balance), reason: '' })}
                  >
                    Write Off Balance
                  </Button>
                ) : null}
              </div>

              {activeDoc.document_status === 'issued' && canCancelDoc ? (
                <Button size="sm" variant="danger" onClick={() => setCancelDialog({ open: true, reason: '' })}>
                  Cancel Bill
                </Button>
              ) : null}
            </div>

            {/* Financial Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="rounded-xl border border-slate-200 p-2.5">
                <div className="text-slate-500">Original Total</div>
                <div className="text-sm font-bold text-slate-900">{formatCurrency(activeDoc.total_amount)}</div>
              </div>
              <div className="rounded-xl border border-slate-200 p-2.5">
                <div className="text-slate-500">Paid So Far</div>
                <div className="text-sm font-bold text-emerald-700">{formatCurrency(activeDoc.allocated_amount)}</div>
              </div>
              <div className="rounded-xl border border-slate-200 p-2.5">
                <div className="text-slate-500">Bill Reduction</div>
                <div className="text-sm font-bold text-sky-700">{formatCurrency(activeDoc.credited_amount)}</div>
              </div>
              <div className="rounded-xl border border-slate-200 p-2.5">
                <div className="text-slate-500">Credit Applied</div>
                <div className="text-sm font-bold text-indigo-700">{formatCurrency(activeDoc.external_credit_applied_amount)}</div>
              </div>
              <div className="rounded-xl border border-slate-200 p-2.5">
                <div className="text-slate-500">Balance Due</div>
                <div className="text-sm font-bold text-rose-700">{formatCurrency(activeDoc.outstanding_balance)}</div>
              </div>
            </div>

            {/* Two-Tier Notes Visibility Check */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Card title="Customer-Visible Notes" padding="p-3">
                <p className="text-slate-700 whitespace-pre-wrap">{activeDoc.customer_notes || 'No customer-visible notes.'}</p>
              </Card>
              <Card title="Internal Team Notes (Private)" padding="p-3">
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 text-amber-950">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800 mb-1">
                    Hidden from customer copy &amp; print
                  </div>
                  <p className="whitespace-pre-wrap">{activeDoc.internal_notes || 'No internal remarks.'}</p>
                </div>
              </Card>
            </div>

            {/* Lines */}
            <Card title={`Line Items (${(detail?.lines || []).length})`} padding="p-3">
              <div className="space-y-1.5">
                {(detail?.lines || []).map((ln, idx) => (
                  <div key={ln.id || idx} className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <div>
                      <span className="font-semibold text-slate-900">{ln.item_name || ln.description}</span>
                      <span className="ml-2 text-slate-500">{ln.quantity} {ln.uom} × {formatCurrency(ln.unit_price)}</span>
                      {Number(ln.discount_amount || 0) > 0 ? (
                        <span className="ml-2 text-amber-700">(-{formatCurrency(ln.discount_amount)} disc)</span>
                      ) : null}
                    </div>
                    <span className="font-semibold text-slate-900">{formatCurrency(ln.line_total)}</span>
                  </div>
                ))}
              </div>
            </Card>

            {/* Allocations & Settlement Timeline */}
            <Card title={`Payment Allocations (${(detail?.allocations || []).length})`} padding="p-3">
              {(detail?.allocations || []).length === 0 ? (
                <p className="text-slate-500">No payments allocated to this document yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {detail.allocations.map((a) => (
                    <div key={a.id} className="flex flex-wrap items-center justify-between border-b border-slate-100 pb-1.5">
                      <div>
                        <span className="font-mono font-semibold">{a.receipt_number}</span>
                        <span className="ml-2 text-slate-500">
                          {formatIstDateDisplay(a.payment_date || a.allocated_at, { compact: true })} · {String(a.payment_mode || 'payment').replace(/_/g, ' ').toUpperCase()} · {a.receiving_account_name || 'Account'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge label={formatBusinessStatus(a.status)} tone={a.status === 'active' ? 'success' : 'danger'} />
                        <span className="font-semibold">{formatCurrency(a.allocated_amount)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Linked Documents & Credit Events (incl. Zero-Excess Credit Notes) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Card title={`Linked Adjustments (${(detail?.linkedDocuments || []).length})`} padding="p-3">
                {(detail?.linkedDocuments || []).length === 0 ? (
                  <p className="text-slate-500">No linked Credit Notes, Debit Notes, or Commercial Adjustments.</p>
                ) : (
                  <div className="space-y-1.5">
                    {detail.linkedDocuments.map((ld) => (
                      <div key={ld.id} className="flex items-center justify-between border-b border-slate-100 pb-1">
                        <div>
                          <button type="button" className="font-mono font-semibold text-blue-700 hover:underline" onClick={() => setSelectedDocId(ld.id)}>
                            {ld.document_number}
                          </button>
                          <div className="text-[11px] text-slate-500">
                            {formatDocTypeLabel(ld.doc_type)}
                            {ld.adjustment_direction ? ` (${ld.adjustment_direction === 'credit' ? 'Reduced' : 'Added'})` : ''}
                          </div>
                        </div>
                        <span className="font-semibold">{formatCurrency(ld.total_amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card title={`Credits & History (${(detail?.creditEvents || []).length})`} padding="p-3">
                {(detail?.creditPools || []).length > 0 ? (
                  <div className="mb-2 space-y-1">
                    {detail.creditPools.map((p) => (
                      <div key={p.id} className="rounded-lg bg-sky-50 border border-sky-200 p-2">
                        <div className="font-semibold text-sky-900">
                          Extra Credit: {formatCurrency(p.excess_credit_generated)} · Remaining: {formatCurrency(p.remaining_unapplied_credit)}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 mb-2">No extra customer credits linked to this bill.</p>
                )}
                {(detail?.creditEvents || []).length === 0 ? (
                  <p className="text-slate-500">No credit activity recorded.</p>
                ) : (
                  <div className="space-y-1">
                    {detail.creditEvents.map((ev) => (
                      <div key={ev.id} className="flex items-center justify-between border-b border-slate-100 pb-1">
                        <div>
                          <span className="font-semibold">{formatBusinessStatus(ev.event_type)}</span>
                          <span className="ml-1.5 text-[11px] text-slate-500">
                            {ev.credit_balance_id ? 'Extra Credit' : 'Bill Adjustment'}
                          </span>
                        </div>
                        <span className="font-semibold">{formatCurrency(ev.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </div>
        ) : null}
        {activeDoc?.customer_id && <details className="mt-4 rounded-xl border border-slate-200 p-3"><summary className="cursor-pointer font-semibold">Customer Credits &amp; Refunds</summary><CustomerCreditsAndRefundsTab key={activeDoc.customer_id} customerId={activeDoc.customer_id} businessUnitId={activeDoc.business_unit_id || businessUnitId} businessUnits={businessUnits} /></details>}
      </Drawer>

      {/* Print Preview Modal */}
      <Dialog
        open={Boolean(printPreviewUrl)}
        onClose={() => setPrintPreviewUrl('')}
        title={`Document Print Preview (${paperSize})`}
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPrintPreviewUrl('')}>Close</Button>
            <Button
              variant="primary"
              icon="print"
              onClick={() => {
                const iframe = document.getElementById('cwp-doc-print-iframe');
                if (iframe && iframe.contentWindow) iframe.contentWindow.print();
              }}
            >
              Browser Print
            </Button>
          </>
        }
      >
        {printPreviewUrl ? (
          <iframe
            id="cwp-doc-print-iframe"
            title="Billing Document Preview"
            src={printPreviewUrl}
            className="w-full h-[65vh] border border-slate-200 rounded-xl bg-white"
          />
        ) : null}
      </Dialog>

      {/* Adjustment / CN / DN Dialog */}
      <Dialog
        open={adjDialog.open}
        onClose={() => setAdjDialog((p) => ({ ...p, open: false }))}
        title={adjDialog.kind === 'commercial_adjustment_note' ? `Commercial Adjustment (${adjDialog.direction})` : (adjDialog.kind === 'credit_note' ? 'Issue Credit Note' : 'Issue Debit Note')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdjDialog((p) => ({ ...p, open: false }))}>Cancel</Button>
            <Button
              variant="primary"
              loading={adjustmentMutation.isPending}
              disabled={!adjDialog.reason.trim() || !adjDialog.unitPrice || Number(adjDialog.unitPrice) <= 0}
              onClick={() => adjustmentMutation.mutate()}
            >
              Issue Adjustment
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Line Item Description *"
            value={adjDialog.itemName}
            onChange={(e) => setAdjDialog((p) => ({ ...p, itemName: e.target.value }))}
          />
          <Input
            label="Adjustment Amount (₹) *"
            type="number"
            min="0.01"
            step="0.01"
            value={adjDialog.unitPrice}
            onChange={(e) => setAdjDialog((p) => ({ ...p, unitPrice: e.target.value }))}
          />
          <Textarea
            label="Reason *"
            required
            placeholder="Reason for credit/debit adjustment..."
            value={adjDialog.reason}
            onChange={(e) => setAdjDialog((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Cancel Document Dialog */}
      <Dialog
        open={cancelDialog.open}
        onClose={() => setCancelDialog({ open: false, reason: '' })}
        title="Cancel Issued Document"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelDialog({ open: false, reason: '' })}>Keep Document</Button>
            <Button
              variant="danger"
              loading={cancelMutation.isPending}
              disabled={!cancelDialog.reason.trim()}
              onClick={() => cancelMutation.mutate()}
            >
              Confirm Cancellation
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-600">
            Cancellation is blocked if active payment allocations, credit adjustments, or write-offs exist. Cancelled serial numbers are permanently retired.
          </p>
          <Textarea
            label="Cancellation Reason *"
            required
            value={cancelDialog.reason}
            onChange={(e) => setCancelDialog((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Write-off Dialog (Fail-closed Owner Policy) */}
      <Dialog
        open={writeOffDialog.open}
        onClose={() => setWriteOffDialog({ open: false, amount: '', reason: '' })}
        title="Write-Off Outstanding Balance"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setWriteOffDialog({ open: false, amount: '', reason: '' })}>Cancel</Button>
            <Button
              variant="danger"
              loading={writeOffMutation.isPending}
              disabled={!writeOffDialog.reason.trim()}
              onClick={() => writeOffMutation.mutate()}
            >
              Attempt Write-Off
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
            <strong>Owner Policy Guard:</strong> Write-offs require Owner/Accountant role &amp; policy authorization (`finance.writeoff.approve`). Unapproved requests fail closed with HTTP 403/409.
          </div>
          <Input
            label="Write-off Amount (₹)"
            type="number"
            min="0.01"
            step="0.01"
            value={writeOffDialog.amount}
            onChange={(e) => setWriteOffDialog((p) => ({ ...p, amount: e.target.value }))}
          />
          <Textarea
            label="Write-Off Reason *"
            required
            value={writeOffDialog.reason}
            onChange={(e) => setWriteOffDialog((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Authorized Send Document Dialog */}
      <Dialog
        open={sendDialog.open}
        onClose={() => setSendDialog({ open: false, language: 'en' })}
        title="Send Issued Document"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSendDialog({ open: false, language: 'en' })}>Cancel</Button>
            <Button
              variant="primary"
              icon="send"
              loading={sendDocMutation.isPending}
              disabled={!activeDoc || activeDoc.document_status !== 'issued'}
              onClick={() => sendDocMutation.mutate({ docId: activeDoc.id, language: sendDialog.language })}
            >
              Send Now
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
            <div><span className="text-slate-500">Document:</span> <strong>{activeDoc?.document_number || activeDoc?.id}</strong></div>
            <div><span className="text-slate-500">Customer:</span> <strong>{activeDoc?.customer_name || '—'}</strong></div>
            <div><span className="text-slate-500">Total:</span> <strong>{formatCurrency(activeDoc?.total_amount)}</strong></div>
          </div>
          <Select
            label="Message Language"
            value={sendDialog.language}
            onChange={(e) => setSendDialog((p) => ({ ...p, language: e.target.value }))}
            options={[
              { value: 'en', label: 'English' },
              { value: 'hi', label: 'Hindi (हिन्दी)' },
            ]}
          />
          <p className="text-[11px] text-slate-600">
            Dispatches through the CWP Communication Engine honoring channel routing, consent rules, and audit logging. No unrestricted public PDF link is created.
          </p>
        </div>
      </Dialog>
    </div>
  );
}
