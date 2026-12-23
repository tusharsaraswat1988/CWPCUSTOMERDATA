import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import { useAuth } from '../../lib/authContext';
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
import { CustomerSearchSelector } from '../../components/CustomerSearchSelector';
import { formatCommAuditEntry } from './commLabels';

export default function CommConsentTab({
  scopeBuId,
  scopeCityId,
  businessUnits = [],
  cities = [],
  canWriteConsent = true,
}) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canSearchCustomers = hasPermission('crm.customers.read');
  const [editDialog, setEditDialog] = useState({ open: false, pref: null });
  const [selectedCustomerObj, setSelectedCustomerObj] = useState(null);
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
      toast.success('Customer communication preferences updated.');
      setEditDialog({ open: false, pref: null });
      setSelectedCustomerObj(null);
      queryClient.invalidateQueries({ queryKey: ['comm-consent'] });
      queryClient.invalidateQueries({ queryKey: ['comm-consent-audit'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update preferences.'),
  });

  const preferences = prefsQuery.data?.preferences || [];
  const auditEntries = useMemo(() => {
    const raw = auditQuery.data?.auditLogs || [];
    return raw.map((a) => ({
      id: a.id,
      ...formatCommAuditEntry({ ...a, sourceCategory: 'consent' }),
    }));
  }, [auditQuery.data]);

  const modalCities = cities.filter(
    (c) => !form.businessUnitId || String(c.business_unit_id) === String(form.businessUnitId)
  );

  function openEditor(pref = null) {
    setSelectedCustomerObj(null);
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
        title="Customer Consent & Marketing Preferences"
        subtitle="Marketing opt-outs and email complaints stop promotional messages only. Essential booking, billing, and security messages remain active."
        actions={
          canWriteConsent && (
            <Button size="sm" variant="primary" icon="add" onClick={() => openEditor(null)}>
              Update Preference
            </Button>
          )
        }
      >
        <DataTable
          ariaLabel="Customer consent preferences"
          loading={prefsQuery.isLoading}
          error={prefsQuery.error}
          onRetry={() => prefsQuery.refetch()}
          rows={preferences}
          emptyTitle="No consent overrides recorded yet"
          emptyDescription="Customers default to transactional eligibility. Use Update Preference to manage channel or marketing opt-in/opt-out."
          columns={[
            {
              key: 'party_id',
              label: 'Recipient',
              render: (p) => (
                <div>
                  <div className="font-semibold text-slate-900">
                    {p.customer_name || p.staff_name || (p.party_type === 'staff' ? 'Staff Member' : p.party_type === 'lead' ? 'Lead' : 'Customer')}
                  </div>
                  <div className="text-xs text-slate-500 capitalize">
                    {p.party_type}
                    {p.business_unit_name ? ` · ${p.business_unit_name}` : ''}
                    {p.city_name ? ` / ${p.city_name}` : ''}
                  </div>
                </div>
              ),
            },
            {
              key: 'channels',
              label: 'Channel Consent',
              render: (p) => (
                <div className="flex flex-wrap gap-1.5">
                  <StatusBadge label={`SMS: ${p.sms_opt_in ? 'On' : 'Off'}`} tone={p.sms_opt_in ? 'success' : 'neutral'} />
                  <StatusBadge label={`WhatsApp: ${p.whatsapp_opt_in ? 'On' : 'Off'}`} tone={p.whatsapp_opt_in ? 'success' : 'neutral'} />
                  <StatusBadge label={`Email: ${p.email_opt_in ? 'On' : 'Off'}`} tone={p.email_opt_in ? 'success' : 'neutral'} />
                </div>
              ),
            },
            {
              key: 'marketing',
              label: 'Marketing Preference',
              render: (p) => (
                <div className="space-y-1">
                  <StatusBadge
                    label={p.marketing_opt_out ? 'Opted Out' : p.marketing_opt_in ? 'Opted In' : 'Not Opted In'}
                    tone={p.marketing_opt_out ? 'danger' : p.marketing_opt_in ? 'success' : 'neutral'}
                    dot
                  />
                  <div className="text-[11px] text-slate-500">
                    {p.transactional_eligible ? 'Transactional updates active' : 'Transactional restricted'}
                  </div>
                </div>
              ),
            },
            {
              key: 'complaints',
              label: 'Email Deliverability',
              render: (p) => (
                <div className="flex flex-wrap gap-1.5">
                  {p.email_bounced && <StatusBadge label="Email Bounced" tone="warning" />}
                  {p.email_complaint_recorded && <StatusBadge label="Spam Complaint" tone="danger" />}
                  {!p.email_bounced && !p.email_complaint_recorded && (
                    <StatusBadge label="Healthy" tone="success" />
                  )}
                </div>
              ),
            },
            {
              key: 'preferred_language',
              label: 'Language',
              render: (p) => (
                <span className="text-xs font-medium text-slate-700">
                  {p.preferred_language === 'hi' ? 'Hindi' : 'English'}
                </span>
              ),
            },
            ...(canWriteConsent
              ? [
                  {
                    key: 'actions',
                    label: 'Actions',
                    render: (p) => (
                      <Button size="xs" variant="secondary" onClick={() => openEditor(p)}>
                        Edit
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>

      <Card
        title="Consent & Compliance Evidence History"
        subtitle="Chronological record of opt-in updates, marketing opt-outs, email bounces, and spam complaints."
      >
        <DataTable
          ariaLabel="Consent compliance history"
          loading={auditQuery.isLoading}
          rows={auditEntries}
          pageSize={8}
          emptyTitle="No consent history recorded yet"
          emptyDescription="Changes to marketing consent or provider bounce/complaint events will appear here."
          columns={[
            {
              key: 'summary',
              label: 'Compliance Event',
              render: (a) => (
                <div className="space-y-0.5">
                  <div className="font-medium text-slate-900">{a.summary}</div>
                  {a.detail && <div className="text-xs text-slate-500">Reason: {a.detail}</div>}
                </div>
              ),
            },
            {
              key: 'actor',
              label: 'Updated By',
              render: (a) => <span className="text-xs font-medium text-slate-700">{a.actor}</span>,
            },
            {
              key: 'createdAt',
              label: 'Time (IST)',
              render: (a) => <span className="text-xs text-slate-600">{formatIstDateTime(a.createdAt)}</span>,
            },
          ]}
        />
      </Card>

      <Dialog
        open={editDialog.open}
        onClose={() => setEditDialog({ open: false, pref: null })}
        title="Update Communication Preferences"
        subtitle="Essential transactional updates stay active even if a customer opts out of marketing."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditDialog({ open: false, pref: null })}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={saveMutation.isPending}
              disabled={!form.partyId.trim()}
              onClick={() => saveMutation.mutate(form)}
            >
              Save Preferences
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Recipient Type"
              value={form.partyType}
              disabled={Boolean(editDialog.pref)}
              onChange={(e) => {
                setSelectedCustomerObj(null);
                setForm((f) => ({ ...f, partyType: e.target.value, partyId: '' }));
              }}
              options={[
                { value: 'customer', label: 'Customer' },
                { value: 'staff', label: 'Staff' },
                { value: 'lead', label: 'Lead' },
              ]}
            />
            <Select
              label="Preferred Language"
              value={form.preferredLanguage}
              onChange={(e) => setForm((f) => ({ ...f, preferredLanguage: e.target.value }))}
              options={[
                { value: 'en', label: 'English' },
                { value: 'hi', label: 'Hindi' },
              ]}
            />
          </div>

          {!editDialog.pref && form.partyType === 'customer' && canSearchCustomers ? (
            <CustomerSearchSelector
              label="Select Customer"
              selectedCustomerId={form.partyId}
              selectedCustomer={selectedCustomerObj}
              businessUnitId={scopeBuId || 'all'}
              onSelect={(cust) => {
                setSelectedCustomerObj(cust);
                setForm((f) => ({
                  ...f,
                  partyId: cust?.id || '',
                  businessUnitId: cust?.business_unit_id || cust?.businessUnitId || f.businessUnitId,
                  cityId: cust?.city_id || cust?.cityId || f.cityId,
                }));
              }}
            />
          ) : (
            <Input
              label="Recipient Reference ID"
              required
              disabled={Boolean(editDialog.pref)}
              value={form.partyId}
              onChange={(e) => setForm((f) => ({ ...f, partyId: e.target.value }))}
              placeholder="Enter recipient ID"
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Business Unit"
              value={form.businessUnitId}
              onChange={(e) => setForm((f) => ({ ...f, businessUnitId: e.target.value, cityId: '' }))}
              options={[
                { value: '', label: 'Select Business Unit...' },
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
          </div>

          <fieldset className="p-3.5 rounded-xl border border-slate-200 space-y-3">
            <legend className="text-xs font-semibold text-slate-700 px-1">Channel &amp; Marketing Consent</legend>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-sm">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.smsOptIn}
                  onChange={(e) => setForm((f) => ({ ...f, smsOptIn: e.target.checked }))}
                />
                <span>Allow SMS</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.whatsappOptIn}
                  onChange={(e) => setForm((f) => ({ ...f, whatsappOptIn: e.target.checked }))}
                />
                <span>Allow WhatsApp</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.emailOptIn}
                  onChange={(e) => setForm((f) => ({ ...f, emailOptIn: e.target.checked }))}
                />
                <span>Allow Email</span>
              </label>
            </div>
            <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.marketingOptIn}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      marketingOptIn: e.target.checked,
                      marketingOptOut: e.target.checked ? false : f.marketingOptOut,
                    }))
                  }
                />
                <span>Marketing Opt-In (Promotions allowed)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-rose-700 font-medium">
                <input
                  type="checkbox"
                  checked={form.marketingOptOut}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      marketingOptOut: e.target.checked,
                      marketingOptIn: e.target.checked ? false : f.marketingOptIn,
                    }))
                  }
                />
                <span>Marketing Opt-Out (Stop promotions)</span>
              </label>
            </div>
          </fieldset>

          {form.marketingOptOut && (
            <Textarea
              label="Opt-Out Reason (Optional)"
              rows={2}
              value={form.marketingOptOutReason}
              onChange={(e) => setForm((f) => ({ ...f, marketingOptOutReason: e.target.value }))}
              placeholder="e.g. Customer requested no promotional messages"
            />
          )}
        </div>
      </Dialog>
    </div>
  );
}
