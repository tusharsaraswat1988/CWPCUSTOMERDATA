import React, { useCallback, useEffect, useState } from 'react';
import { AppIcon, Button, Card, Dialog, Input, Select, StatusBadge, Textarea, useToast } from './ui';
import { restRequest } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';

function gstStatusTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'verified') return 'success';
  if (s === 'manual_portal_checked') return 'info';
  if (s === 'lookup_unavailable' || s === 'unverified') return 'warning';
  if (s === 'inactive_cancelled' || s === 'verification_failed' || s === 'suspended') return 'danger';
  return 'neutral';
}

function gstStatusLabel(status) {
  const map = {
    verified: 'Verified (GSP)',
    manual_portal_checked: 'Manual GST Portal Checked',
    unverified: 'Unverified',
    verification_failed: 'Verification Failed',
    inactive_cancelled: 'Inactive / Cancelled',
    suspended: 'Suspended',
    lookup_unavailable: 'Lookup Unavailable',
  };
  return map[status] || status || 'Unverified';
}

export function CustomerGstPanel({ customerId, customerName = '', onChanged }) {
  const toast = useToast();
  const { hasPermission } = useAuth();
  const canLookup = hasPermission('crm.gstin.lookup');
  const canManage = hasPermission('crm.gstin.manage');

  const [showGstSection, setShowGstSection] = useState(false);
  const [registrations, setRegistrations] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Lookup & Review-before-save state
  const [gstinInput, setGstinInput] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [reviewForm, setReviewForm] = useState({
    legalName: '',
    tradeName: '',
    principalPlaceOfBusiness: '',
    isDefault: true,
    useManualPortal: false,
    portalReferenceOrNote: '',
    observedRegistrationStatus: 'Active',
  });
  const [saving, setSaving] = useState(false);

  // Deactivate dialog
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [deactivateReason, setDeactivateReason] = useState('');
  const [deactivating, setDeactivating] = useState(false);

  const loadRegistrations = useCallback(async () => {
    if (!customerId) return;
    setLoading(true);
    setError('');
    try {
      const res = await restRequest(`/api/v1/crm/customers/${encodeURIComponent(customerId)}/gst-registrations`);
      setRegistrations(Array.isArray(res?.registrations) ? res.registrations : []);
    } catch (err) {
      setError(err?.message || 'Unable to load GST registrations.');
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    setShowGstSection(false);
    setPreview(null);
    setGstinInput('');
  }, [customerId]);

  useEffect(() => {
    loadRegistrations();
  }, [loadRegistrations]);

  const handleLookup = async () => {
    const clean = gstinInput.trim().toUpperCase();
    if (!clean) {
      toast.error('Please enter a 15-character GSTIN.');
      return;
    }
    setLookupLoading(true);
    setPreview(null);
    try {
      const res = await restRequest('/api/v1/crm/gstin/lookup', {
        method: 'POST',
        body: { gstin: clean, customerId },
      });
      setPreview(res);
      const isUnavailable = res.normalizedStatus === 'lookup_unavailable';
      setReviewForm({
        legalName: res.legalName || customerName || '',
        tradeName: res.tradeName || '',
        principalPlaceOfBusiness: res.principalPlaceOfBusiness || '',
        isDefault: registrations.filter((r) => r.is_active).length === 0,
        useManualPortal: isUnavailable,
        portalReferenceOrNote: '',
        observedRegistrationStatus: 'Active',
      });
    } catch (err) {
      toast.error(err?.message || 'GSTIN validation failed.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleConfirmSave = async () => {
    if (!preview) return;
    if (!reviewForm.legalName.trim()) {
      toast.error('Legal Business Name is required before saving.');
      return;
    }
    if (reviewForm.useManualPortal && !reviewForm.portalReferenceOrNote.trim()) {
      toast.error('Enter your GST Portal check reference or observation note.');
      return;
    }
    setSaving(true);
    try {
      const body = {
        gstin: preview.gstin,
        legalName: reviewForm.legalName.trim(),
        tradeName: reviewForm.tradeName.trim() || null,
        stateCode: preview.stateCode,
        principalPlaceOfBusiness: reviewForm.principalPlaceOfBusiness.trim() || null,
        constitutionOfBusiness: preview.constitutionOfBusiness || null,
        registrationDate: preview.registrationDate || null,
        jurisdictionInfo: preview.jurisdictionInfo || {},
        isDefault: Boolean(reviewForm.isDefault),
        verificationLogId: preview.verificationLogId || null,
        manualPortalEvidence: reviewForm.useManualPortal
          ? {
              portalReferenceOrNote: reviewForm.portalReferenceOrNote.trim(),
              observedRegistrationStatus: reviewForm.observedRegistrationStatus,
            }
          : null,
        idempotencyKey: `gst-save-${customerId}-${preview.gstin}-${Date.now()}`,
      };
      await restRequest(`/api/v1/crm/customers/${encodeURIComponent(customerId)}/gst-registrations`, {
        method: 'POST',
        body,
      });
      toast.success(`GSTIN ${preview.gstin} saved to customer tax profile (customer master unchanged).`);
      setPreview(null);
      setGstinInput('');
      await loadRegistrations();
      onChanged?.();
    } catch (err) {
      toast.error(err?.message || 'Failed to save GSTIN registration.');
    } finally {
      setSaving(false);
    }
  };

  const handleSetDefault = async (reg) => {
    try {
      await restRequest(
        `/api/v1/crm/customers/${encodeURIComponent(customerId)}/gst-registrations/${encodeURIComponent(reg.id)}`,
        {
          method: 'PATCH',
          body: {
            isDefault: true,
            idempotencyKey: `gst-def-${reg.id}-${Date.now()}`,
          },
        }
      );
      toast.success(`${reg.gstin} set as default billing GSTIN.`);
      await loadRegistrations();
      onChanged?.();
    } catch (err) {
      toast.error(err?.message || 'Failed to update default GSTIN.');
    }
  };

  const handleDeactivate = async () => {
    if (!deactivateTarget || !deactivateReason.trim()) return;
    setDeactivating(true);
    try {
      await restRequest(
        `/api/v1/crm/customers/${encodeURIComponent(customerId)}/gst-registrations/${encodeURIComponent(deactivateTarget.id)}`,
        {
          method: 'PATCH',
          body: {
            isActive: false,
            deactivationReason: deactivateReason.trim(),
            idempotencyKey: `gst-deact-${deactivateTarget.id}-${Date.now()}`,
          },
        }
      );
      toast.success(`GSTIN ${deactivateTarget.gstin} deactivated (historical bills preserved).`);
      setDeactivateTarget(null);
      setDeactivateReason('');
      await loadRegistrations();
      onChanged?.();
    } catch (err) {
      toast.error(err?.message || 'Failed to deactivate GSTIN.');
    } finally {
      setDeactivating(false);
    }
  };

  return (
    <Card
      title={`Business / GST Registrations (${registrations.filter((r) => r.is_active).length} active)`}
      subtitle="GSTIN verification confirms registration status only — not service taxability. Customer master name and phone are never overwritten."
      padding={showGstSection ? 'p-4' : 'p-0'}
      actions={
        <button
          type="button"
          role="switch"
          aria-checked={showGstSection}
          aria-label="Toggle GSTIN details"
          onClick={() => setShowGstSection((prev) => !prev)}
          className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 transition-colors cursor-pointer"
        >
          <span>{showGstSection ? 'On' : 'Off'}</span>
          <span
            className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
              showGstSection ? 'bg-blue-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                showGstSection ? 'translate-x-3.5' : 'translate-x-0.5'
              }`}
            />
          </span>
        </button>
      }
    >
      {showGstSection ? (
      <div className="space-y-4">
        {canLookup ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[220px]">
                <Input
                  label="Verify & Add GSTIN (15 characters)"
                  placeholder="e.g. 09AAACW1234F1Z5"
                  maxLength={15}
                  value={gstinInput}
                  onChange={(e) => setGstinInput(e.target.value.toUpperCase())}
                />
              </div>
              <Button
                type="button"
                size="sm"
                icon="verified_user"
                loading={lookupLoading}
                onClick={handleLookup}
              >
                Verify GSTIN
              </Button>
            </div>

            {preview ? (
              <div className="rounded-xl border border-blue-200 bg-white p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-500 uppercase">Review Before Saving</div>
                    <div className="text-sm font-bold font-mono text-slate-900">
                      {preview.gstin} · {preview.stateName} ({preview.stateCode})
                    </div>
                  </div>
                  <StatusBadge label={gstStatusLabel(preview.normalizedStatus)} tone={gstStatusTone(preview.normalizedStatus)} dot />
                </div>

                {preview.normalizedStatus === 'lookup_unavailable' ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1.5">
                    <p>
                      <strong>Automatic GSP Lookup Unavailable:</strong> {preview.message || 'Verify this GSTIN manually on the official GST Portal before saving.'}
                    </p>
                    <a
                      href={preview.manualFallbackUrl || 'https://services.gst.gov.in/services/searchtp'}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                    >
                      <AppIcon name="open_in_new" size={15} />
                      Open Official GST Portal Taxpayer Search
                    </a>
                  </div>
                ) : null}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[11px] font-semibold text-slate-500 uppercase">Existing Customer Master (Unchanged)</div>
                    <div className="font-semibold text-slate-900 mt-1">{customerName || '—'}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Operational customer name &amp; service locations stay separate.</div>
                  </div>
                  <div className="rounded-lg bg-blue-50/50 border border-blue-200 p-2.5">
                    <div className="text-[11px] font-semibold text-blue-800 uppercase">GST Profile Summary</div>
                    <div className="mt-1">Provider: <strong>{preview.providerName}</strong></div>
                    <div>Raw Status: <strong>{preview.registrationStatusRaw || '—'}</strong></div>
                  </div>
                </div>

                {canManage ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Input
                        label="Legal Business Name *"
                        required
                        value={reviewForm.legalName}
                        onChange={(e) => setReviewForm((f) => ({ ...f, legalName: e.target.value }))}
                      />
                      <Input
                        label="Trade Name (optional)"
                        value={reviewForm.tradeName}
                        onChange={(e) => setReviewForm((f) => ({ ...f, tradeName: e.target.value }))}
                      />
                    </div>
                    <Input
                      label="Principal Place of Business"
                      value={reviewForm.principalPlaceOfBusiness}
                      onChange={(e) => setReviewForm((f) => ({ ...f, principalPlaceOfBusiness: e.target.value }))}
                    />

                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={reviewForm.isDefault}
                          onChange={(e) => setReviewForm((f) => ({ ...f, isDefault: e.target.checked }))}
                        />
                        <span>Set as Default Billing GSTIN</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={reviewForm.useManualPortal}
                          onChange={(e) => setReviewForm((f) => ({ ...f, useManualPortal: e.target.checked }))}
                        />
                        <span>Record Manual GST Portal Verification Evidence</span>
                      </label>
                    </div>

                    {reviewForm.useManualPortal ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg bg-slate-50 border border-slate-200 p-3">
                        <Select
                          label="Observed Portal Status"
                          value={reviewForm.observedRegistrationStatus}
                          onChange={(e) => setReviewForm((f) => ({ ...f, observedRegistrationStatus: e.target.value }))}
                          options={[
                            { value: 'Active', label: 'Active (Portal Checked)' },
                            { value: 'Suspended', label: 'Suspended' },
                            { value: 'Cancelled', label: 'Cancelled / Inactive' },
                          ]}
                        />
                        <Input
                          label="Portal Check Reference / Note *"
                          placeholder="e.g. Checked on services.gst.gov.in"
                          value={reviewForm.portalReferenceOrNote}
                          onChange={(e) => setReviewForm((f) => ({ ...f, portalReferenceOrNote: e.target.value }))}
                        />
                      </div>
                    ) : null}

                    <div className="flex items-center justify-end gap-2">
                      <Button type="button" size="sm" variant="secondary" onClick={() => setPreview(null)}>
                        Discard Preview
                      </Button>
                      <Button type="button" size="sm" variant="primary" loading={saving} onClick={handleConfirmSave}>
                        Save GST Profile
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-amber-800">
                    Your role can look up GSTIN details but lacks <code>crm.gstin.manage</code> permission to save customer GST profiles.
                  </p>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {loading ? (
          <p className="text-xs text-slate-500">Loading GST registrations...</p>
        ) : error ? (
          <p className="text-xs text-rose-700">{error}</p>
        ) : registrations.length === 0 ? (
          <p className="text-xs text-slate-500">No GSTIN registrations saved (Customer billed as Unregistered / B2C).</p>
        ) : (
          <div className="space-y-2">
            {registrations.map((reg) => (
              <div
                key={reg.id}
                className={`rounded-xl border p-3 flex flex-wrap items-start justify-between gap-2 text-xs ${
                  reg.is_active ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-75'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-sm text-slate-900">{reg.gstin}</span>
                    <StatusBadge label={gstStatusLabel(reg.verification_status)} tone={gstStatusTone(reg.verification_status)} dot />
                    {reg.is_default && reg.is_active ? <StatusBadge label="Default Billing" tone="success" /> : null}
                    {!reg.is_active ? <StatusBadge label="Inactive" tone="danger" /> : null}
                  </div>
                  <div className="font-medium text-slate-800">
                    {reg.legal_name} {reg.trade_name ? `(${reg.trade_name})` : ''} · {reg.state_name} ({reg.state_code})
                  </div>
                  {reg.principal_place_of_business ? (
                    <div className="text-slate-500">{reg.principal_place_of_business}</div>
                  ) : null}
                  {reg.manual_portal_reference ? (
                    <div className="text-slate-500">Portal Note: {reg.manual_portal_reference}</div>
                  ) : null}
                  {!reg.is_active && reg.deactivation_reason ? (
                    <div className="text-rose-700">Deactivated: {reg.deactivation_reason}</div>
                  ) : null}
                </div>
                {canManage && reg.is_active ? (
                  <div className="flex items-center gap-1.5">
                    {!reg.is_default ? (
                      <Button type="button" size="sm" variant="tonal" onClick={() => handleSetDefault(reg)}>
                        Set Default
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setDeactivateTarget(reg);
                        setDeactivateReason('');
                      }}
                    >
                      Deactivate
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
      ) : null}

      <Dialog
        open={Boolean(deactivateTarget)}
        onClose={() => setDeactivateTarget(null)}
        title={`Deactivate GSTIN — ${deactivateTarget?.gstin || ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeactivateTarget(null)}>Cancel</Button>
            <Button
              variant="danger"
              loading={deactivating}
              disabled={!deactivateReason.trim()}
              onClick={handleDeactivate}
            >
              Deactivate GSTIN
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-600">
            Deactivating preserves all historical invoices and bills issued with this GSTIN.
          </p>
          <Textarea
            label="Deactivation Reason *"
            required
            placeholder="e.g. GSTIN cancelled / migrated to new state registration"
            value={deactivateReason}
            onChange={(e) => setDeactivateReason(e.target.value)}
          />
        </div>
      </Dialog>
    </Card>
  );
}
