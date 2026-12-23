import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  Select,
  StatusBadge,
  useToast,
} from '../../components/ui';

export default function CommConsentTab({ scopeBuId, scopeCityId, businessUnits, cities }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [editDialog, setEditDialog] = useState({ open: false, pref: null });
  const [form, setForm] = useState({
    partyType: 'customer',
    partyId: '',
    businessUnitId: scopeBuId || '',
    cityId: scopeCityId || '',
    preferredLanguage: 'en',
    smsOptIn: true,
    whatsappOptIn: true,
    emailOptIn: true,
    marketingOptIn: false,
    marketingOptOut: false,
    marketingOptOutReason: '',
  });

  const prefsQuery = useQuery({
    queryKey: ['comm-consent', scopeBuId, scopeCityId],
    queryFn: () => {
      const qs = new URLSearchParams({ limit: '50', offset: '0' });
      if (scopeBuId) qs.set('businessUnitId', scopeBuId);
      if (scopeCityId) qs.set('cityId', scopeCityId);
      return restRequest(`/api/v1/communications/consent?${qs.toString()}`);
    },
  });

  const auditQuery = useQuery({
    queryKey: ['comm-consent-audit', scopeBuId, scopeCityId],
    queryFn: () => restRequest('/api/v1/communications/consent/audit?limit=30'),
  });

  const saveMutation = useMutation({
    mutationFn: (payload) =>
      restRequest(
        `/api/v1/communications/consent/${encodeURIComponent(payload.partyType)}/${encodeURIComponent(payload.partyId)}`,
        { method: 'PUT', body: payload }
      ),
    onSuccess: () => {
      toast.success('Communication preferences updated.');
      setEditDialog({ open: false, pref: null });
      queryClient.invalidateQueries({ queryKey: ['comm-consent'] });
      queryClient.invalidateQueries({ queryKey: ['comm-consent-audit'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update preferences.'),
  });

  const preferences = prefsQuery.data?.preferences || [];
  const auditLogs = auditQuery.data?.auditLogs || [];
  const modalCities = cities.filter((c) => !form.businessUnitId || String(c.business_unit_id) === String(form.businessUnitId));

  function openEditor(pref = null) {
    if (pref) {
      setForm({
        partyType: pref.party_type,
        partyId: pref.party_id,
        businessUnitId: pref.business_unit_id || '',
        cityId: pref.city_id || '',
        preferredLanguage: pref.preferred_language || 'en',
        smsOptIn: Boolean(pref.sms_opt_in),
        whatsappOptIn: Boolean(pref.whatsapp_opt_in),
        emailOptIn: Boolean(pref.email_opt_in),
        marketingOptIn: Boolean(pref.marketing_opt_in),
        marketingOptOut: Boolean(pref.marketing_opt_out),
        marketingOptOutReason: pref.marketing_opt_out_reason || '',
      });
    } else {
      setForm({
        partyType: 'customer',
        partyId: '',
        businessUnitId: scopeBuId || '',
        cityId: scopeCityId || '',
        preferredLanguage: 'en',
        smsOptIn: true,
        whatsappOptIn: true,
        emailOptIn: true,
        marketingOptIn: false,
        marketingOptOut: false,
        marketingOptOutReason: '',
      });
    }
    setEditDialog({ open: true, pref });
  }

  return (
    <div className="space-y-5">
      <Card
        title="Consent, Preferences & Email Complaint Evidence (COMM-D26)"
        subtitle="Marketing opt-out or email complaints suppress marketing only — transactional communication remains eligible."
        actions={
          <Button size="sm" variant="primary" icon="add" onClick={() => openEditor(null)}>
            Update Party Preference
          </Button>
        }
      >
        <DataTable
          ariaLabel="Communication consent preferences"
          loading={prefsQuery.isLoading}
          error={prefsQuery.error}
          onRetry={() => prefsQuery.refetch()}
          rows={preferences}
          columns={[
            {
              key: 'party_id',
              label: 'Party',
              render: (p) => (
                <div>
                  <div className="font-semibold text-slate-900">{p.customer_name || p.staff_name || p.party_type}</div>
                  <div className="text-xs font-mono text-slate-500">{p.party_type} · {String(p.party_id).slice(0, 8)}</div>
                </div>
              ),
            },
            {
              key: 'transactional_eligible',
              label: 'Transactional',
              render: (p) => (
                <StatusBadge
                  label={p.transactional_eligible ? 'Eligible' : 'Restricted'}
                  tone={p.transactional_eligible ? 'success' : 'danger'}
                  dot
                />
              ),
            },
            {
              key: 'marketing',
              label: 'Marketing Consent',
              render: (p) => (
                <StatusBadge
                  label={p.marketing_opt_out ? 'Opted Out' : p.marketing_opt_in ? 'Opted In' : 'Not Opted In'}
                  tone={p.marketing_opt_out ? 'danger' : p.marketing_opt_in ? 'success' : 'neutral'}
                  dot
                />
              ),
            },
            {
              key: 'complaints',
              label: 'Bounce / Complaint',
              render: (p) => (
                <div className="flex flex-wrap gap-1.5">
                  {p.email_bounced && <StatusBadge label="Bounced" tone="warning" />}
                  {p.email_complaint_recorded && <StatusBadge label="Complaint Recorded" tone="danger" />}
                  {!p.email_bounced && !p.email_complaint_recorded && <span className="text-xs text-slate-400">Clean</span>}
                </div>
              ),
            },
            {
              key: 'preferred_language',
              label: 'Language',
              render: (p) => <StatusBadge label={String(p.preferred_language || 'en').toUpperCase()} tone="info" />,
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (p) => (
                <Button size="xs" variant="secondary" onClick={() => openEditor(p)}>
                  Edit
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Card title="Consent & Complaint Audit Evidence" subtitle="Immutable audit trail for consent changes, bounces & complaints">
        <DataTable
          ariaLabel="Consent audit evidence"
          loading={auditQuery.isLoading}
          rows={auditLogs}
          pageSize={8}
          columns={[
            { key: 'action', label: 'Event', render: (a) => <StatusBadge label={a.action} tone={a.action.includes('complaint') ? 'danger' : 'info'} /> },
            { key: 'changed_by', label: 'Actor', render: (a) => <span className="font-medium">{a.changed_by}</span> },
            {
              key: 'after_state',
              label: 'Evidence Summary',
              render: (a) => (
                <span className="text-xs font-mono text-slate-600">
                  marketing_opt_out={String(a.after_state?.marketing_opt_out)} · transactional_eligible={String(a.after_state?.transactional_eligible)} · complaint={String(a.after_state?.email_complaint_recorded)}
                </span>
              ),
            },
            { key: 'created_at', label: 'Timestamp (IST)', render: (a) => <span className="text-xs font-mono">{formatIstDateTime(a.created_at)}</span> },
          ]}
        />
      </Card>

      <Dialog
        open={editDialog.open}
        onClose={() => setEditDialog({ open: false, pref: null })}
        title="Communication Preferences"
        subtitle="Transactional eligibility remains preserved independently of marketing opt-out."
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditDialog({ open: false, pref: null })}>Cancel</Button>
            <Button variant="primary" loading={saveMutation.isPending} onClick={() => saveMutation.mutate(form)}>
              Save Preferences
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Party Type"
              value={form.partyType}
              disabled={Boolean(editDialog.pref)}
              onChange={(e) => setForm((f) => ({ ...f, partyType: e.target.value }))}
              options={[
                { value: 'customer', label: 'Customer' },
                { value: 'staff', label: 'Staff' },
                { value: 'lead', label: 'Lead' },
              ]}
            />
            <Input
              label="Party UUID"
              required
              disabled={Boolean(editDialog.pref)}
              value={form.partyId}
              onChange={(e) => setForm((f) => ({ ...f, partyId: e.target.value }))}
              placeholder="UUID of customer / staff / lead"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Business Unit"
              value={form.businessUnitId}
              onChange={(e) => setForm((f) => ({ ...f, businessUnitId: e.target.value, cityId: '' }))}
              options={[
                { value: '', label: 'Select BU...' },
                ...businessUnits.map((bu) => ({ value: bu.id, label: bu.name })),
              ]}
            />
            <Select
              label="City"
              value={form.cityId}
              onChange={(e) => setForm((f) => ({ ...f, cityId: e.target.value }))}
              options={[
                { value: '', label: 'Select City...' },
                ...modalCities.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            <Select
              label="Preferred Language"
              value={form.preferredLanguage}
              onChange={(e) => setForm((f) => ({ ...f, preferredLanguage: e.target.value }))}
              options={[
                { value: 'en', label: 'English (en)' },
                { value: 'hi', label: 'Hindi (hi)' },
              ]}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl border border-slate-200 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.marketingOptIn} onChange={(e) => setForm((f) => ({ ...f, marketingOptIn: e.target.checked, marketingOptOut: e.target.checked ? false : f.marketingOptOut }))} />
              <span>Marketing Opt-In</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-rose-700">
              <input type="checkbox" checked={form.marketingOptOut} onChange={(e) => setForm((f) => ({ ...f, marketingOptOut: e.target.checked, marketingOptIn: e.target.checked ? false : f.marketingOptIn }))} />
              <span>Marketing Opt-Out</span>
            </label>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
