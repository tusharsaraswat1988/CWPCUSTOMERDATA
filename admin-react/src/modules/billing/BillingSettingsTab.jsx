import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';
import { formatIstDateTime, restRequest } from '../../lib/apiClient';
import { formatBusinessStatus, formatDocTypeLabel } from '../../lib/businessLanguage';
import { useAuth } from '../../lib/authContext';

const SERIES_DOC_TYPES = [
  { value: 'standard_service_bill', label: 'Service Bill (Non-GST) — Per Business Unit' },
  { value: 'commercial_adjustment_note', label: 'Bill Adjustment Note (Non-GST) — Per Business Unit' },
  { value: 'tax_invoice', label: 'GST Tax Invoice — Per Company GSTIN' },
  { value: 'bill_of_supply', label: 'Bill of Supply (GST-Exempt) — Per Company GSTIN' },
  { value: 'credit_note', label: 'GST Credit Note — Per Company GSTIN' },
  { value: 'debit_note', label: 'GST Debit Note — Per Company GSTIN' },
  { value: 'gst_receipt_voucher', label: 'GST Advance Receipt — Per Company GSTIN' },
  { value: 'gst_refund_voucher', label: 'GST Refund Voucher — Per Company GSTIN' },
];

const STATUTORY_TYPES = new Set([
  'tax_invoice',
  'bill_of_supply',
  'credit_note',
  'debit_note',
  'gst_receipt_voucher',
  'gst_refund_voucher',
]);

function seriesTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'active') return 'success';
  if (s === 'draft') return 'warning';
  if (s === 'superseded' || s === 'closed_fy' || s === 'retired') return 'neutral';
  if (s === 'locked') return 'danger';
  return 'info';
}

function makeKey(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function computeIstFinancialYear() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function BillingSettingsTab({ businessUnitId = 'all', businessUnits = [] }) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canManageSeries = hasPermission('finance.series.manage');
  const canManageBranding = hasPermission('finance.branding.manage');
  const canManageGst = hasPermission('finance.gst.policy.manage');

  const activeBuId = businessUnitId !== 'all' ? businessUnitId : (businessUnits[0]?.id || '');

  // One-Time Series Setup Wizard State (8 steps visible clearly in modal)
  const [setupOpen, setSetupOpen] = useState(false);
  const [editingSeries, setEditingSeries] = useState(null);
  const [discardDialog, setDiscardDialog] = useState({ series: null, reason: '' });
  const [seriesForm, setSeriesForm] = useState({
    docType: 'standard_service_bill',
    scopeId: activeBuId,
    financialYear: computeIstFinancialYear(),
    prefix: 'BILL/',
    startingSerial: '1',
    paddingWidth: '4',
    maxSerial: '',
    confirmedPermanent: false,
  });

  // Supersede / Close-FY Dialogs
  const [supersedeDialog, setSupersedeDialog] = useState({
    open: false,
    series: null,
    reason: '',
    replacementPrefix: '',
    replacementStartingSerial: '1',
    paddingWidth: '4',
  });
  const [closeFyDialog, setCloseFyDialog] = useState({ open: false, series: null, reason: '' });

  // Branding target
  const [brandingBuId, setBrandingBuId] = useState(activeBuId);
  const [brandingForm, setBrandingForm] = useState({
    brandName: '',
    brandTagline: '',
    logoAssetUrl: '',
    contactInfo: '',
    footerNotes: '',
    termsText: '',
    defaultPaperSize: 'A4',
    bankName: '',
    accountName: '',
    accountNumber: '',
    ifsc: '',
    upiId: '',
    paymentNote: '',
    expectedVersion: undefined,
  });

  // Discount Approval Policy (Superadmin only)
  const [discCaps, setDiscCaps] = useState({
    superadmin: '100',
    finance_admin: '25',
    business_unit_admin: '0',
    city_manager: '0',
  });
  const discPolicyQuery = useQuery({
    queryKey: ['finance', 'discount-policy', activeBuId],
    queryFn: () => restRequest(`/api/v1/finance/policies/discount${activeBuId ? `?businessUnitId=${encodeURIComponent(activeBuId)}` : ''}`),
    enabled: Boolean(canManageGst || hasPermission('finance.discount.approve')),
  });
  useEffect(() => {
    const pol = discPolicyQuery.data?.policies?.[0];
    if (pol?.policy_json?.roleCapsPct) {
      const c = pol.policy_json.roleCapsPct;
      setDiscCaps({
        superadmin: String(c.superadmin ?? 100),
        finance_admin: String(c.finance_admin ?? 25),
        business_unit_admin: String(c.business_unit_admin ?? 0),
        city_manager: String(c.city_manager ?? 0),
      });
    }
  }, [discPolicyQuery.data]);
  const saveDiscPolicyMutation = useMutation({
    mutationFn: () => restRequest('/api/v1/finance/policies/discount', {
      method: 'PUT',
      body: {
        businessUnitId: activeBuId || null,
        isConfigured: true,
        roleCapsPct: {
          superadmin: Number(discCaps.superadmin || 0),
          finance_admin: Number(discCaps.finance_admin || 0),
          business_unit_admin: Number(discCaps.business_unit_admin || 0),
          city_manager: Number(discCaps.city_manager || 0),
        },
      },
    }),
    onSuccess: () => {
      toast.success('Discount approval policy saved.');
      queryClient.invalidateQueries({ queryKey: ['finance', 'discount-policy'] });
      queryClient.invalidateQueries({ queryKey: ['booking-checkout-context'] });
      queryClient.invalidateQueries({ queryKey: ['booking-checkout-preview'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save discount policy.'),
  });

  // Supplier GST Registration modal
  const [supDialog, setSupDialog] = useState({
    open: false,
    legalEntityName: '',
    tradeName: '',
    gstin: '',
    registrationType: 'regular',
    registeredAddress: '',
    contactPhone: '',
    contactEmail: '',
    businessUnitId: activeBuId,
  });

  useEffect(() => {
    if (activeBuId) {
      setBrandingBuId((prev) => prev || activeBuId);
      setSeriesForm((prev) => ({ ...prev, scopeId: prev.scopeId || activeBuId }));
      setSupDialog((prev) => ({ ...prev, businessUnitId: prev.businessUnitId || activeBuId }));
    }
  }, [activeBuId]);

  const seriesQuery = useQuery({
    queryKey: ['billing-v23-series', businessUnitId],
    queryFn: () => restRequest('/api/v1/finance/series'),
  });

  const suppliersQuery = useQuery({
    queryKey: ['billing-v23-suppliers', businessUnitId],
    queryFn: () => restRequest(`/api/v1/finance/supplier-registrations${businessUnitId !== 'all' ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''}`),
  });

  const brandingQuery = useQuery({
    queryKey: ['billing-v23-branding', brandingBuId],
    enabled: Boolean(brandingBuId),
    queryFn: () => restRequest(`/api/v1/finance/branding-settings?businessUnitId=${encodeURIComponent(brandingBuId)}`),
  });

  useEffect(() => {
    const s = brandingQuery.data?.settings;
    if (s) {
      const pi = s.supplier_payment_instructions || {};
      setBrandingForm({
        brandName: s.brand_name || '',
        brandTagline: s.brand_tagline || '',
        logoAssetUrl: s.logo_asset_url || '',
        contactInfo: s.contact_info || '',
        footerNotes: s.footer_notes || '',
        termsText: s.terms_text || '',
        defaultPaperSize: s.default_paper_size === 'A5' ? 'A5' : 'A4',
        bankName: pi.bankName || pi.bank_name || '',
        accountName: pi.accountName || pi.account_name || '',
        accountNumber: pi.accountNumber || pi.account_number || '',
        ifsc: pi.ifsc || '',
        upiId: pi.upiId || pi.upi_id || '',
        paymentNote: pi.note || '',
        expectedVersion: s.branding_version !== undefined ? Number(s.branding_version) : undefined,
      });
    }
  }, [brandingQuery.data]);

  const seriesRows = seriesQuery.data?.series || [];
  const suppliers = suppliersQuery.data?.registrations || [];

  const isStatutorySelection = STATUTORY_TYPES.has(seriesForm.docType);
  const startNum = Math.max(1, Number(seriesForm.startingSerial || 1));
  const padNum = Math.max(0, Math.min(8, Number(seriesForm.paddingWidth || 0)));
  const previewFirst = `${seriesForm.prefix}${padNum > 0 ? String(startNum).padStart(padNum, '0') : String(startNum)}`;
  const previewNext = `${seriesForm.prefix}${padNum > 0 ? String(startNum + 1).padStart(padNum, '0') : String(startNum + 1)}`;
  const rule46TooLong = isStatutorySelection && previewFirst.length > 16;

  const createSeriesMutation = useMutation({
    mutationFn: () =>
      restRequest(editingSeries ? `/api/v1/finance/series/${encodeURIComponent(editingSeries.id)}/edit-draft` : '/api/v1/finance/series', {
        method: 'POST',
        body: {
          docType: seriesForm.docType,
          scopeId: seriesForm.scopeId,
          financialYear: seriesForm.financialYear.trim(),
          prefix: seriesForm.prefix,
          startingSerial: Number(seriesForm.startingSerial),
          paddingWidth: Number(seriesForm.paddingWidth || 0),
          maxSerial: seriesForm.maxSerial ? Number(seriesForm.maxSerial) : null,
          expectedUpdatedAt: editingSeries?.updated_at || undefined,
          idempotencyKey: makeKey(editingSeries ? 'series-edit' : 'series-create'),
        },
      }),
    onSuccess: (res) => {
      toast.success(editingSeries ? 'Draft series updated. Review it before activation.' : `Draft series ${res?.series?.prefix || ''} created. Activate it to start issuing.`);
      setSetupOpen(false);
      setEditingSeries(null);
      queryClient.invalidateQueries({ queryKey: ['billing-v23-series'] });
    },
    onError: (err) => {
      toast.error(err?.message || 'Could not save billing series');
      if (err?.code === 'SERIES_DRAFT_STALE' || err?.code === 'INVALID_SERIES_STATE') {
        setSetupOpen(false); setEditingSeries(null);
        queryClient.invalidateQueries({ queryKey: ['billing-v23-series'] });
      }
    },
  });

  const activateSeriesMutation = useMutation({
    mutationFn: (series) =>
      restRequest(`/api/v1/finance/series/${encodeURIComponent(series.id)}/activate`, {
        method: 'POST',
        body: { idempotencyKey: makeKey('series-activate'), expectedUpdatedAt: series.updated_at },
      }),
    onSuccess: () => {
      toast.success('Billing series activated');
      queryClient.invalidateQueries({ queryKey: ['billing-v23-series'] });
    },
    onError: (err) => { toast.error(err?.message || 'Activation blocked'); queryClient.invalidateQueries({ queryKey: ['billing-v23-series'] }); },
  });

  const discardDraftMutation = useMutation({
    mutationFn: () => restRequest(`/api/v1/finance/series/${encodeURIComponent(discardDialog.series.id)}/discard-draft`, {
      method: 'POST',
      body: { reason: discardDialog.reason.trim(), expectedUpdatedAt: discardDialog.series.updated_at, idempotencyKey: makeKey('series-discard') },
    }),
    onSuccess: () => {
      toast.success('Unused draft discarded. Audit history retained.');
      setDiscardDialog({ series: null, reason: '' });
      queryClient.invalidateQueries({ queryKey: ['billing-v23-series'] });
    },
    onError: (err) => {
      toast.error(err?.message || 'Could not discard draft');
      if (err?.code === 'SERIES_DRAFT_STALE' || err?.code === 'INVALID_SERIES_STATE') {
        setDiscardDialog({ series: null, reason: '' });
        queryClient.invalidateQueries({ queryKey: ['billing-v23-series'] });
      }
    },
  });

  const supersedeMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/finance/series/${encodeURIComponent(supersedeDialog.series.id)}/supersede`, {
        method: 'POST',
        body: {
          reason: supersedeDialog.reason.trim(),
          replacementPrefix: supersedeDialog.replacementPrefix,
          replacementStartingSerial: Number(supersedeDialog.replacementStartingSerial),
          paddingWidth: Number(supersedeDialog.paddingWidth || 4),
          idempotencyKey: makeKey('series-supersede'),
        },
      }),
    onSuccess: () => {
      toast.success('Series superseded cleanly and replacement activated');
      setSupersedeDialog({ open: false, series: null, reason: '', replacementPrefix: '', replacementStartingSerial: '1', paddingWidth: '4' });
      queryClient.invalidateQueries({ queryKey: ['billing-v23-series'] });
    },
    onError: (err) => toast.error(err?.message || 'Supersede failed'),
  });

  const closeFyMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/finance/series/${encodeURIComponent(closeFyDialog.series.id)}/close-fy`, {
        method: 'POST',
        body: {
          reason: closeFyDialog.reason.trim() || undefined,
          idempotencyKey: makeKey('series-close-fy'),
        },
      }),
    onSuccess: () => {
      toast.success('Series closed for FY');
      setCloseFyDialog({ open: false, series: null, reason: '' });
      queryClient.invalidateQueries({ queryKey: ['billing-v23-series'] });
    },
    onError: (err) => toast.error(err?.message || 'FY closure blocked'),
  });

  const saveBrandingMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/finance/branding-settings', {
        method: 'PUT',
        body: {
          businessUnitId: brandingBuId,
          expectedVersion: brandingForm.expectedVersion,
          brandName: brandingForm.brandName.trim() || 'CWP Detailers & Motors',
          brandTagline: brandingForm.brandTagline.trim() || null,
          logoAssetUrl: brandingForm.logoAssetUrl.trim() || null,
          contactInfo: brandingForm.contactInfo.trim() || null,
          footerNotes: brandingForm.footerNotes.trim() || null,
          termsText: brandingForm.termsText.trim() || null,
          defaultPaperSize: brandingForm.defaultPaperSize,
          supplierPaymentInstructions: {
            bankName: brandingForm.bankName.trim() || undefined,
            accountName: brandingForm.accountName.trim() || undefined,
            accountNumber: brandingForm.accountNumber.trim() || undefined,
            ifsc: brandingForm.ifsc.trim() || undefined,
            upiId: brandingForm.upiId.trim() || undefined,
            note: brandingForm.paymentNote.trim() || undefined,
          },
          idempotencyKey: makeKey('branding-save'),
        },
      }),
    onSuccess: () => {
      toast.success('Canonical branding & payment instructions saved');
      queryClient.invalidateQueries({ queryKey: ['billing-v23-branding', brandingBuId] });
    },
    onError: (err) => toast.error(err?.message || 'Could not save branding settings'),
  });

  const createSupplierMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/finance/supplier-registrations', {
        method: 'POST',
        body: {
          legalEntityName: supDialog.legalEntityName.trim(),
          tradeName: supDialog.tradeName.trim() || null,
          gstin: supDialog.gstin.trim().toUpperCase(),
          registrationType: supDialog.registrationType,
          registeredAddress: supDialog.registeredAddress.trim(),
          contactPhone: supDialog.contactPhone.trim() || null,
          contactEmail: supDialog.contactEmail.trim() || null,
          businessUnitIds: supDialog.businessUnitId ? [supDialog.businessUnitId] : [],
          idempotencyKey: makeKey('supplier-gstin'),
        },
      }),
    onSuccess: () => {
      toast.success('Supplier GST registration saved');
      setSupDialog({
        open: false,
        legalEntityName: '',
        tradeName: '',
        gstin: '',
        registrationType: 'regular',
        registeredAddress: '',
        contactPhone: '',
        contactEmail: '',
        businessUnitId: activeBuId,
      });
      queryClient.invalidateQueries({ queryKey: ['billing-v23-suppliers'] });
    },
    onError: (err) => toast.error(err?.message || 'Could not save supplier GST registration'),
  });

  const seriesColumns = [
    {
      key: 'doc_type',
      label: 'Document Type',
      render: (r) => {
        const buMatch = businessUnits.find((b) => String(b.id) === String(r.scope_id));
        const supMatch = suppliers.find((s) => String(s.id) === String(r.scope_id));
        const scopeLabel = buMatch?.name || supMatch?.legal_entity_name || (r.scope_type === 'supplier_gst_registration' ? 'Company GSTIN' : 'Business Unit');
        return (
          <div>
            <p className="font-medium text-slate-900">{formatDocTypeLabel(r.doc_type)}</p>
            <p className="text-[11px] text-slate-500">{scopeLabel}</p>
          </div>
        );
      },
    },
    {
      key: 'financial_year',
      label: 'FY',
      render: (r) => <span className="whitespace-nowrap font-medium text-slate-700">{r.financial_year}</span>,
    },
    {
      key: 'prefix',
      label: 'Prefix & Range',
      render: (r) => (
        <div className="text-xs">
          <span className="font-mono font-semibold text-slate-900">{r.prefix}</span>
          <span className="ml-1 text-slate-500">
            (Start: {r.starting_serial}, Last: {r.last_issued_seq ?? 'None'}{r.max_serial ? `, Max: ${r.max_serial}` : ''})
          </span>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        const discarded = r.status === 'superseded' && !r.activated_at && String(r.superseded_reason || '').startsWith('Draft discarded: ');
        return <StatusBadge label={discarded ? 'Discarded' : formatBusinessStatus(r.status)} tone={seriesTone(r.status)} />;
      },
    },
    {
      key: 'activated_at',
      label: 'Activated',
      render: (r) => (r.activated_at ? formatIstDateTime(r.activated_at) : 'Draft'),
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (r) => (
        <div className="flex flex-wrap gap-1.5">
          {r.status === 'draft' && !r.activated_at && (
            <>
            <Button size="sm" variant="secondary" disabled={!canManageSeries} onClick={() => {
              setEditingSeries(r);
              setSeriesForm({docType:r.doc_type, scopeId:r.scope_id, financialYear:r.financial_year, prefix:r.prefix, startingSerial:String(r.starting_serial), paddingWidth:String(r.padding_width), maxSerial:r.max_serial == null ? '' : String(r.max_serial), confirmedPermanent:false});
              setSetupOpen(true);
            }}>Edit Draft</Button>
            <Button size="sm" variant="secondary" disabled={!canManageSeries} onClick={() => setDiscardDialog({series:r,reason:''})}>Discard Draft</Button>
            <Button
              size="sm"
              disabled={!canManageSeries || activateSeriesMutation.isPending}
              onClick={() => activateSeriesMutation.mutate(r)}
            >
              Activate
            </Button>
            </>
          )}
          {r.status === 'active' && (
            <>
              <Button
                size="sm"
                variant="secondary"
                disabled={!canManageSeries}
                onClick={() =>
                  setSupersedeDialog({
                    open: true,
                    series: r,
                    reason: '',
                    replacementPrefix: `${r.prefix.replace(/\/$/, '')}-B/`,
                    replacementStartingSerial: '1',
                    paddingWidth: String(r.padding_width ?? 4),
                  })
                }
              >
                Supersede
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!canManageSeries}
                onClick={() => setCloseFyDialog({ open: true, series: r, reason: '' })}
              >
                Close FY
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const supplierColumns = [
    { key: 'gstin', label: 'GSTIN', render: (r) => <span className="font-mono font-semibold text-slate-900">{r.gstin}</span> },
    {
      key: 'legal_entity_name',
      label: 'Legal Entity',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900">{r.legal_entity_name}</p>
          <p className="text-[11px] text-slate-500">{r.state_code} — {r.state_name} ({r.registration_type})</p>
        </div>
      ),
    },
    { key: 'is_active', label: 'Status', render: (r) => <StatusBadge label={r.is_active ? 'active' : 'inactive'} tone={r.is_active ? 'success' : 'neutral'} /> },
  ];

  return (
    <div className="space-y-4">
      {/* One-Time Billing Number Series Setup */}
      <Card
        title="Billing Number Series & FY Rollover (Apr 1 – Mar 31 IST)"
        subtitle="Edit or discard unused drafts before activation. Active series cannot be edited in place."
        actions={
          <Button
            size="sm"
            disabled={!canManageSeries}
            onClick={() => {
              setEditingSeries(null);
              setSeriesForm({docType:'standard_service_bill', scopeId:activeBuId, financialYear:computeIstFinancialYear(), prefix:'', startingSerial:'1', paddingWidth:'4', maxSerial:'', confirmedPermanent:false});
              setSetupOpen(true);
            }}
          >
            New Billing Series
          </Button>
        }
      >
        <DataTable
          columns={seriesColumns}
          rows={seriesRows}
          loading={seriesQuery.isLoading}
          emptyTitle="No billing number series configured"
          emptyDescription="Create and activate a draft series for Standard Service Bills or statutory documents."
        />
      </Card>

      {/* Canonical Branding Settings */}
      <Card
        title="Document Branding & Payment Details"
        subtitle="Displayed on customer bill previews, PDF downloads, and printed copies."
        actions={
          <Button
            size="sm"
            disabled={!canManageBranding || !brandingBuId || saveBrandingMutation.isPending}
            loading={saveBrandingMutation.isPending}
            onClick={() => saveBrandingMutation.mutate()}
          >
            Save Branding
          </Button>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-3">
            <Select
              label="Business Unit"
              value={brandingBuId}
              onChange={(e) => setBrandingBuId(e.target.value)}
              options={businessUnits.map((b) => ({ value: b.id, label: b.name }))}
            />
            <Input
              label="Display Brand Name *"
              value={brandingForm.brandName}
              onChange={(e) => setBrandingForm((p) => ({ ...p, brandName: e.target.value }))}
            />
            <Select
              label="Default Paper Size"
              value={brandingForm.defaultPaperSize}
              onChange={(e) => setBrandingForm((p) => ({ ...p, defaultPaperSize: e.target.value }))}
              options={[
                { value: 'A4', label: 'A4 (210 × 297 mm)' },
                { value: 'A5', label: 'A5 (148 × 210 mm)' },
              ]}
            />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <Input
              label="Brand Tagline"
              value={brandingForm.brandTagline}
              onChange={(e) => setBrandingForm((p) => ({ ...p, brandTagline: e.target.value }))}
            />
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Company Logo (shown on Bills &amp; Receipts)</label>
              <div className="flex items-center gap-3">
                <div className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden">
                  {brandingForm.logoAssetUrl ? (
                    <img src={brandingForm.logoAssetUrl} alt="Company logo preview" className="h-full w-full object-contain" />
                  ) : (
                    <span className="text-[10px] text-slate-400">No logo</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (file.size > 512 * 1024) {
                          toast.error('Please upload a logo smaller than 512 KB.');
                          return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === 'string') {
                            setBrandingForm((p) => ({ ...p, logoAssetUrl: reader.result }));
                          }
                        };
                        reader.readAsDataURL(file);
                        e.target.value = '';
                      }}
                    />
                    {brandingForm.logoAssetUrl ? 'Change Logo' : 'Upload Logo'}
                  </label>
                  {brandingForm.logoAssetUrl ? (
                    <>
                      <a
                        href={brandingForm.logoAssetUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50"
                      >
                        View
                      </a>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setBrandingForm((p) => ({ ...p, logoAssetUrl: '' }))}
                      >
                        Remove
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
              <p className="text-[11px] text-slate-500">PNG, JPG, WebP, or SVG (max 512 KB). Click Save Branding after uploading.</p>
            </div>
            <Input
              label="Support Contact Info"
              value={brandingForm.contactInfo}
              onChange={(e) => setBrandingForm((p) => ({ ...p, contactInfo: e.target.value }))}
            />
            <Input
              label="Footer Notes"
              value={brandingForm.footerNotes}
              onChange={(e) => setBrandingForm((p) => ({ ...p, footerNotes: e.target.value }))}
            />
          </div>

          <Textarea
            label="Terms & Conditions (printed on customer bills)"
            value={brandingForm.termsText}
            onChange={(e) => setBrandingForm((p) => ({ ...p, termsText: e.target.value }))}
          />

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
            <p className="text-xs font-semibold text-slate-700">Bank &amp; UPI Details (Printed on Customer Bills)</p>
            <div className="grid gap-2 md:grid-cols-3">
              <Input label="Bank Name" value={brandingForm.bankName} onChange={(e) => setBrandingForm((p) => ({ ...p, bankName: e.target.value }))} />
              <Input label="Account Name" value={brandingForm.accountName} onChange={(e) => setBrandingForm((p) => ({ ...p, accountName: e.target.value }))} />
              <Input label="Account Number" value={brandingForm.accountNumber} onChange={(e) => setBrandingForm((p) => ({ ...p, accountNumber: e.target.value }))} />
              <Input label="IFSC" value={brandingForm.ifsc} onChange={(e) => setBrandingForm((p) => ({ ...p, ifsc: e.target.value }))} />
              <Input label="UPI ID" value={brandingForm.upiId} onChange={(e) => setBrandingForm((p) => ({ ...p, upiId: e.target.value }))} />
              <Input label="Payment Note" value={brandingForm.paymentNote} onChange={(e) => setBrandingForm((p) => ({ ...p, paymentNote: e.target.value }))} />
            </div>
          </div>
        </div>
      </Card>

      {/* Our Company GST Registrations */}
      <Card
        title="Our Company GST Registrations (CWP)"
        subtitle="Add CWP's own branch/state GSTIN here so you can issue official GST Tax Invoices. (Customer GSTINs are saved on each customer's profile, not here.)"
        actions={
          <Button
            size="sm"
            variant="secondary"
            disabled={!canManageGst}
            onClick={() => setSupDialog((p) => ({ ...p, open: true }))}
          >
            Add Company GSTIN
          </Button>
        }
      >
        <DataTable
          columns={supplierColumns}
          rows={suppliers}
          loading={suppliersQuery.isLoading}
          emptyTitle="No company GST registration added yet"
          emptyDescription="Add our company GSTIN when you are ready to issue official GST Tax Invoices."
        />
      </Card>

      {/* 8-Step One-Time Series Setup Modal */}
      <Dialog
        open={setupOpen}
        onClose={() => setSetupOpen(false)}
        title={editingSeries ? "Edit Billing Series Draft" : "One-Time Billing Number Series Setup"}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSetupOpen(false)}>Cancel</Button>
            <Button
              loading={createSeriesMutation.isPending}
              disabled={!seriesForm.scopeId || !seriesForm.prefix || !seriesForm.confirmedPermanent || rule46TooLong}
              onClick={() => createSeriesMutation.mutate()}
            >
              {editingSeries ? 'Save Draft Changes' : 'Create Draft Series'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
            <strong>Permanent Numbering Rule:</strong> Once activated, the prefix, financial year, starting number, and scope cannot be edited in place. Start a replacement series or new financial year to change numbering later.
          </div>

          <Select
            label="1. Document Type *"
            disabled={Boolean(editingSeries)}
            value={seriesForm.docType}
            onChange={(e) => {
              const dt = e.target.value;
              const isStat = STATUTORY_TYPES.has(dt);
              setSeriesForm((p) => ({
                ...p,
                docType: dt,
                prefix: '', confirmedPermanent: false,
                scopeId: isStat ? (suppliers[0]?.id || '') : activeBuId,
              }));
            }}
            options={SERIES_DOC_TYPES}
          />

          <Select
            label={isStatutorySelection ? '2. Supplier GST Registration Scope *' : '2. Business Unit Scope *'}
            value={seriesForm.scopeId}
            disabled={Boolean(editingSeries)}
            onChange={(e) => setSeriesForm((p) => ({ ...p, scopeId: e.target.value }))}
            options={
              isStatutorySelection
                ? [
                    { value: '', label: suppliers.length ? 'Select supplier GSTIN...' : 'No supplier GSTIN configured (fail-closed)' },
                    ...suppliers.map((s) => ({ value: s.id, label: `${s.legal_entity_name} (${s.gstin})` })),
                  ]
                : businessUnits.map((b) => ({ value: b.id, label: b.name }))
            }
          />

          <div className="grid gap-3 md:grid-cols-2">
            <Input
              label="3. Financial Year (YYYY-YY) *"
              value={seriesForm.financialYear}
              onChange={(e) => setSeriesForm((p) => ({ ...p, financialYear: e.target.value, confirmedPermanent:false }))}
            />
            <Input
              label="4. Series Prefix *"
              value={seriesForm.prefix}
              onChange={(e) => setSeriesForm((p) => ({ ...p, prefix: e.target.value, confirmedPermanent:false }))}
              hint={isStatutorySelection ? 'Rule 46 cap: formatted invoice number max 16 chars' : 'Example: BLR/26-27/'}
            />
            <Input
              label="5. Starting Serial *"
              type="number"
              min="1"
              value={seriesForm.startingSerial}
              onChange={(e) => setSeriesForm((p) => ({ ...p, startingSerial: e.target.value }))}
            />
            <Input
              label="6. Zero Padding (0–8)"
              type="number"
              min="0"
              max="8"
              value={seriesForm.paddingWidth}
              onChange={(e) => setSeriesForm((p) => ({ ...p, paddingWidth: e.target.value }))}
            />
          </div>

          <Input
            label="7. Optional Max Serial Limit"
            type="number"
            min="1"
            placeholder="Leave blank for unlimited"
            value={seriesForm.maxSerial}
            onChange={(e) => setSeriesForm((p) => ({ ...p, maxSerial: e.target.value }))}
          />

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <p className="font-semibold text-slate-700">Live Generated Number Preview:</p>
            <p className="mt-1 font-mono text-sm text-slate-900">First: <strong>{previewFirst}</strong> · Next: <strong>{previewNext}</strong></p>
            {rule46TooLong && (
              <p className="mt-1 text-red-700 font-medium">Statutory Rule 46 violation: {previewFirst.length} characters exceeds the 16-character ceiling.</p>
            )}
          </div>

          <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-2.5 text-slate-700">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={seriesForm.confirmedPermanent}
              onChange={(e) => setSeriesForm((p) => ({ ...p, confirmedPermanent: e.target.checked }))}
            />
            <span>8. I confirm this prefix and starting serial are permanent after activation.</span>
          </label>
        </div>
      </Dialog>

      <Dialog open={Boolean(discardDialog.series)} onClose={() => setDiscardDialog({series:null,reason:''})}
        title="Discard unused billing series draft" size="sm"
        footer={<><Button variant="secondary" onClick={() => setDiscardDialog({series:null,reason:''})}>Keep Draft</Button>
          <Button variant="danger" loading={discardDraftMutation.isPending} disabled={!discardDialog.reason.trim() || discardDialog.reason.trim().length > 500}
            onClick={() => discardDraftMutation.mutate()}>Discard Draft</Button></>}>
        <p className="text-sm mb-3">This unused draft ({discardDialog.series?.financial_year} · {discardDialog.series?.prefix}) will no longer be eligible for activation. No bills or issued numbers are changed.</p>
        <Textarea label="Reason" value={discardDialog.reason} onChange={(e) => setDiscardDialog(p => ({...p,reason:e.target.value}))} />
      </Dialog>

      {/* Supersede Series Dialog */}
      <Dialog
        open={supersedeDialog.open}
        onClose={() => setSupersedeDialog({ open: false, series: null, reason: '', replacementPrefix: '', replacementStartingSerial: '1', paddingWidth: '4' })}
        title="Supersede Active Series"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSupersedeDialog({ open: false, series: null, reason: '', replacementPrefix: '', replacementStartingSerial: '1', paddingWidth: '4' })}>Cancel</Button>
            <Button
              loading={supersedeMutation.isPending}
              disabled={!supersedeDialog.reason.trim() || !supersedeDialog.replacementPrefix.trim()}
              onClick={() => supersedeMutation.mutate()}
            >
              Supersede &amp; Activate Replacement
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Replacement Prefix *"
            value={supersedeDialog.replacementPrefix}
            onChange={(e) => setSupersedeDialog((p) => ({ ...p, replacementPrefix: e.target.value }))}
          />
          <Input
            label="Replacement Starting Serial *"
            type="number"
            min="1"
            value={supersedeDialog.replacementStartingSerial}
            onChange={(e) => setSupersedeDialog((p) => ({ ...p, replacementStartingSerial: e.target.value }))}
          />
          <Textarea
            label="Supersession Reason *"
            required
            value={supersedeDialog.reason}
            onChange={(e) => setSupersedeDialog((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Close FY Dialog */}
      <Dialog
        open={closeFyDialog.open}
        onClose={() => setCloseFyDialog({ open: false, series: null, reason: '' })}
        title="Close Series for Financial Year"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCloseFyDialog({ open: false, series: null, reason: '' })}>Cancel</Button>
            <Button
              variant="danger"
              loading={closeFyMutation.isPending}
              onClick={() => closeFyMutation.mutate()}
            >
              Attempt FY Closure
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-600">
            Series for FY <strong>{closeFyDialog.series?.financial_year}</strong> can only be closed after March 31 of that financial year.
          </p>
          <Textarea
            label="Closure Note"
            value={closeFyDialog.reason}
            onChange={(e) => setCloseFyDialog((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Discount Approval Policy Card */}
      <Card
        title="Discount Approval Policy (Role Caps)"
        subtitle="Percentage discount thresholds above which bills require explicit finance approval before issuance & payment."
        actions={
          <StatusBadge
            label={discPolicyQuery.data?.policies?.[0]?.is_configured ? 'Saved & Active' : 'Default Preview (Not Saved Yet)'}
            tone={discPolicyQuery.data?.policies?.[0]?.is_configured ? 'success' : 'warning'}
          />
        }
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <Input
            label="Superadmin Cap (%)"
            type="number" min="0" max="100" step="0.5"
            disabled={!canManageGst}
            value={discCaps.superadmin}
            onChange={(e) => setDiscCaps((p) => ({ ...p, superadmin: e.target.value }))}
          />
          <Input
            label="Finance Admin Cap (%)"
            type="number" min="0" max="100" step="0.5"
            disabled={!canManageGst}
            value={discCaps.finance_admin}
            onChange={(e) => setDiscCaps((p) => ({ ...p, finance_admin: e.target.value }))}
          />
          <Input
            label="BU Admin Cap (%)"
            type="number" min="0" max="100" step="0.5"
            disabled={!canManageGst}
            value={discCaps.business_unit_admin}
            onChange={(e) => setDiscCaps((p) => ({ ...p, business_unit_admin: e.target.value }))}
          />
          <Input
            label="City Manager Cap (%)"
            type="number" min="0" max="100" step="0.5"
            disabled={!canManageGst}
            value={discCaps.city_manager}
            onChange={(e) => setDiscCaps((p) => ({ ...p, city_manager: e.target.value }))}
          />
        </div>
        {canManageGst && (
          <div className="flex justify-end mt-3">
            <Button size="sm" loading={saveDiscPolicyMutation.isPending} onClick={() => saveDiscPolicyMutation.mutate()}>
              Save Discount Policy
            </Button>
          </div>
        )}
      </Card>

      {/* Add Our Company GSTIN Dialog */}
      <Dialog
        open={supDialog.open}
        onClose={() => setSupDialog((p) => ({ ...p, open: false }))}
        title="Add Our Company GSTIN (CWP)"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSupDialog((p) => ({ ...p, open: false }))}>Cancel</Button>
            <Button
              loading={createSupplierMutation.isPending}
              disabled={!supDialog.legalEntityName.trim() || supDialog.gstin.trim().length !== 15}
              onClick={() => createSupplierMutation.mutate()}
            >
              Save Company GSTIN
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-xs text-blue-900">
            In GST terms, CWP is the service supplier. Enter <strong>our own company/branch GSTIN</strong> here — customer GSTINs belong on each customer&apos;s profile.
          </div>
          <Input
            label="Legal Entity Name *"
            value={supDialog.legalEntityName}
            onChange={(e) => setSupDialog((p) => ({ ...p, legalEntityName: e.target.value }))}
          />
          <div className="grid gap-3 md:grid-cols-2">
            <Input
              label="Company GSTIN (15 characters) *"
              placeholder="e.g. 09ABCDE1234F1Z5"
              maxLength={15}
              value={supDialog.gstin}
              onChange={(e) => setSupDialog((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
            />
            <Select
              label="Registration Type"
              value={supDialog.registrationType}
              onChange={(e) => setSupDialog((p) => ({ ...p, registrationType: e.target.value }))}
              options={[
                { value: 'regular', label: 'Regular' },
                { value: 'composition', label: 'Composition' },
              ]}
            />
          </div>
          <Select
            label="Mapped Business Unit"
            value={supDialog.businessUnitId}
            onChange={(e) => setSupDialog((p) => ({ ...p, businessUnitId: e.target.value }))}
            options={businessUnits.map((b) => ({ value: b.id, label: b.name }))}
          />
          <Textarea
            label="Registered Address"
            value={supDialog.registeredAddress}
            onChange={(e) => setSupDialog((p) => ({ ...p, registeredAddress: e.target.value }))}
          />
        </div>
      </Dialog>
    </div>
  );
}
