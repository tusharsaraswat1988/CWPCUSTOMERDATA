import React, { useMemo, useState } from 'react';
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
  Textarea,
  useToast,
} from '../../components/ui';
import {
  formatActorLabel,
  getChannelLabel,
  getMessageTypeLabel,
  getTemplateApprovalBreakdown,
} from './commLabels';

const SAMPLE_DEFAULTS = {
  recipientName: 'Tushar',
  customerName: 'Aarav Sharma',
  bookingRef: 'BK-2026-104',
  serviceName: 'Daily Car Cleaning',
  serviceDate: '24 Dec 2026',
  amount: '1,499',
  invoiceNo: 'INV-2026-088',
  receiptNo: 'RCPT-2026-041',
  offerTitle: 'Monsoon Ceramic Care Offer',
  otp: '123456',
  expiryMinutes: '5',
  'recipient.name': 'Tushar',
  'otp.code': '123456',
  'otp.expiry_minutes': '5',
  'customer.name': 'Aarav Sharma',
  'booking.ref': 'BK-2026-104',
  'booking.service_name': 'Daily Car Cleaning',
  'booking.date': '24 Dec 2026',
  'invoice.ref': 'INV-2026-088',
  'invoice.amount': '1499',
  'payment.amount': '1499',
  'payment.receipt_no': 'RCPT-2026-041',
  'payment.outstanding_balance': '500',
  'package.name': 'Monthly Care',
  'package.remaining_count': '12',
  'package.expiry_date': '31 Jan 2027',
  'business.support_contact': '9876543210',
  'offer.title': 'Seasonal Shine',
};

function extractVariableNames(tpl) {
  if (!tpl) return [];
  if (tpl.channel === 'sms' && Array.isArray(tpl.variable_mappings) && tpl.variable_mappings.length > 0) {
    return tpl.variable_mappings.map((m) => m.source);
  }
  if (Array.isArray(tpl.variables_schema) && tpl.variables_schema.length > 0) {
    return tpl.variables_schema.map(String);
  }
  const matches = new Set();
  const text = `${tpl.subject_template || ''} ${tpl.body_template || ''}`;
  const re = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  let m;
  while ((m = re.exec(text)) !== null) matches.add(m[1]);
  return Array.from(matches);
}

function estimateSegmentsClient(text = '') {
  const s = String(text || '');
  const len = s.length;
  const gsm = /^[\x20-\x7E\r\n]*$/.test(s);
  const single = gsm ? 160 : 70;
  const multi = gsm ? 153 : 67;
  const segments = len === 0 ? 0 : len <= single ? 1 : Math.ceil(len / multi);
  return { len, encoding: gsm ? 'GSM-7' : 'Unicode', segments };
}

const DLT_PLACEHOLDER_RE = /\{#(var|alphanumeric|number|numeric|url|urlott|cbn|email)#\}/gi;

const DLT_TAG_MAX_LEN = {
  var: 30,
  alphanumeric: 40,
  number: 40,
  numeric: 40,
  url: 120,
  urlott: 120,
  cbn: 14,
  email: 40,
};

function countDltVars(text = '') {
  const m = String(text || '').match(new RegExp(DLT_PLACEHOLDER_RE.source, 'gi'));
  return m ? m.length : 0;
}

function hasUrlPlaceholder(text = '') {
  return /\{#(url|urlott)#\}/i.test(String(text || ''));
}

export default function CommTemplatesTab({ canWriteTemplates, environment = null }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [searchText, setSearchText] = useState('');
  const [filterLang, setFilterLang] = useState('');
  const [filterChannel, setFilterChannel] = useState('');
  const [createDialog, setCreateDialog] = useState({ open: false, baseTemplate: null });
  const [dltMetaDialog, setDltMetaDialog] = useState({ open: false, tpl: null, dltTemplateId: '', templateCategory: 'service', localEnabled: true, dltVerificationStatus: 'unverified' });
  const [historyGroup, setHistoryGroup] = useState(null);
  const [previewDialog, setPreviewDialog] = useState({
    open: false,
    tpl: null,
    vars: { ...SAMPLE_DEFAULTS },
    result: null,
  });
  const [testDialog, setTestDialog] = useState({
    open: false,
    tpl: null,
    recipientMobile: '',
    vars: {},
    liveMode: false,
    confirmed: false,
    result: null,
  });

  const [form, setForm] = useState({
    templateKey: '',
    messageType: 'booking.confirmed',
    channel: 'sms',
    language: 'en',
    providerKey: 'fast2sms',
    dltIdentityId: '',
    templateCategory: 'service',
    description: '',
    subjectTemplate: '',
    bodyTemplate: '',
    providerTemplateId: '',
    dltTemplateId: '',
    variableMappings: [],
  });

  const msgTypesQuery = useQuery({
    queryKey: ['comm-message-types'],
    queryFn: () => restRequest('/api/v1/communications/message-types'),
  });

  const identitiesQuery = useQuery({
    queryKey: ['comm-dlt-identities'],
    queryFn: () => restRequest('/api/v1/communications/dlt-identities'),
  });

  const variableSourcesQuery = useQuery({
    queryKey: ['comm-variable-sources'],
    queryFn: () => restRequest('/api/v1/communications/variable-sources'),
  });

  const templatesQuery = useQuery({
    queryKey: ['comm-templates', filterLang, filterChannel, searchText],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (filterLang) qs.set('language', filterLang);
      if (filterChannel) qs.set('channel', filterChannel);
      if (searchText.trim()) qs.set('search', searchText.trim());
      return restRequest(`/api/v1/communications/templates?${qs.toString()}`);
    },
  });

  const identities = useMemo(() => identitiesQuery.data?.identities || [], [identitiesQuery.data]);
  const variableSources = useMemo(() => variableSourcesQuery.data?.sources || [], [variableSourcesQuery.data]);
  const messageTypes = useMemo(() => msgTypesQuery.data?.messageTypes || [], [msgTypesQuery.data]);
  const messageTypeMap = useMemo(() => {
    const map = {};
    for (const mt of messageTypes) map[mt.message_type] = mt;
    return map;
  }, [messageTypes]);

  const templates = useMemo(() => templatesQuery.data?.templates || [], [templatesQuery.data]);

  const groupedVersionsMap = useMemo(() => {
    const map = new Map();
    for (const t of templates) {
      const k = `${t.template_key}::${t.channel}::${t.language}`;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(t);
    }
    for (const list of map.values()) {
      list.sort((a, b) => Number(b.version) - Number(a.version));
    }
    return map;
  }, [templates]);

  const createMutation = useMutation({
    mutationFn: (payload) => {
      if (createDialog.baseTemplate) {
        return restRequest(
          `/api/v1/communications/templates/${encodeURIComponent(createDialog.baseTemplate.id)}/version`,
          { method: 'POST', body: payload }
        );
      }
      return restRequest('/api/v1/communications/templates', { method: 'POST', body: payload });
    },
    onSuccess: () => {
      toast.success('Template draft saved.');
      setCreateDialog({ open: false, baseTemplate: null });
      queryClient.invalidateQueries({ queryKey: ['comm-templates'] });
      queryClient.invalidateQueries({ queryKey: ['comm-templates-overview'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save template.'),
  });

  const approvalMutation = useMutation({
    mutationFn: ({ id, approvalStatus }) =>
      restRequest(`/api/v1/communications/templates/${encodeURIComponent(id)}/approval`, {
        method: 'PATCH',
        body: { approvalStatus },
      }),
    onSuccess: (_, vars) => {
      toast.success(`Template status updated to ${vars.approvalStatus}.`);
      queryClient.invalidateQueries({ queryKey: ['comm-templates'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update status.'),
  });

  const dltMetaMutation = useMutation({
    mutationFn: ({ id, payload }) =>
      restRequest(`/api/v1/communications/templates/${encodeURIComponent(id)}/dlt-metadata`, {
        method: 'PATCH',
        body: payload,
      }),
    onSuccess: () => {
      toast.success('Template DLT settings updated.');
      setDltMetaDialog((d) => ({ ...d, open: false, tpl: null }));
      queryClient.invalidateQueries({ queryKey: ['comm-templates'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update DLT metadata.'),
  });

  const duplicateMutation = useMutation({
    mutationFn: (tpl) =>
      restRequest(`/api/v1/communications/templates/${encodeURIComponent(tpl.id)}/duplicate`, {
        method: 'POST',
        body: { templateKey: `${tpl.template_key}_COPY_${Date.now().toString().slice(-4)}` },
      }),
    onSuccess: () => {
      toast.success('Duplicated into a new Draft template.');
      queryClient.invalidateQueries({ queryKey: ['comm-templates'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to duplicate template.'),
  });

  const previewMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/communications/templates/preview', { method: 'POST', body: payload }),
    onSuccess: (data) => {
      setPreviewDialog((p) => ({ ...p, result: data?.preview || null }));
    },
    onError: (err) => toast.error(err?.message || 'Preview failed.'),
  });

  const testSendMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/communications/sms/test-send', { method: 'POST', body: payload }),
    onSuccess: (data) => {
      setTestDialog((p) => ({ ...p, result: data }));
      if (data?.outcome === 'provider_accepted' || data?.outcome === 'delivered') {
        toast.success(`Test SMS (${data.testMode}) accepted: ${data.providerMessageId || 'ok'}`);
      } else {
        toast.error(data?.errorMessage || `Test SMS failed: ${data?.outcome}`);
      }
      queryClient.invalidateQueries({ queryKey: ['comm-templates'] });
      queryClient.invalidateQueries({ queryKey: ['comm-providers'] });
    },
    onError: (err) => toast.error(err?.message || 'Test SMS failed.'),
  });

  function openNewTemplateModal(base = null) {
    if (base) {
      setForm({
        templateKey: base.template_key,
        messageType: base.message_type,
        channel: base.channel,
        language: base.language,
        providerKey: base.provider_key || (base.channel === 'sms' ? 'fast2sms' : ''),
        dltIdentityId: base.dlt_identity_id || '',
        templateCategory: base.template_category || 'service',
        description: base.description || '',
        subjectTemplate: base.subject_template || '',
        bodyTemplate: base.body_template || '',
        providerTemplateId: base.provider_template_id || '',
        dltTemplateId: base.dlt_template_id || '',
        variableMappings: Array.isArray(base.variable_mappings) ? base.variable_mappings : [],
      });
    } else {
      setForm({
        templateKey: '',
        messageType: 'booking.confirmed',
        channel: 'sms',
        language: 'en',
        providerKey: 'fast2sms',
        dltIdentityId: identities[0]?.id || '',
        templateCategory: 'service',
        description: '',
        subjectTemplate: '',
        bodyTemplate: '',
        providerTemplateId: '',
        dltTemplateId: '',
        variableMappings: [],
      });
    }
    setCreateDialog({ open: true, baseTemplate: base });
  }

  function addVariableMappingRow() {
    setForm((f) => {
      const nextPos = (f.variableMappings?.length || 0) + 1;
      return {
        ...f,
        variableMappings: [
          ...(f.variableMappings || []),
          {
            position: nextPos,
            label: `Variable ${nextPos}`,
            source: variableSources[0]?.source || 'recipient.name',
            required: true,
            maxLength: 30,
            fallback: '',
            sensitive: false,
          },
        ],
      };
    });
  }

  function updateMappingRow(idx, patch) {
    setForm((f) => {
      const next = [...(f.variableMappings || [])];
      next[idx] = { ...next[idx], ...patch };
      return { ...f, variableMappings: next };
    });
  }

  function removeMappingRow(idx) {
    setForm((f) => {
      const next = (f.variableMappings || []).filter((_, i) => i !== idx).map((m, i) => ({ ...m, position: i + 1 }));
      return { ...f, variableMappings: next };
    });
  }

  function openPreview(t) {
    const vars = { ...SAMPLE_DEFAULTS };
    setPreviewDialog({ open: true, tpl: t, vars, result: null });
    previewMutation.mutate({ templateId: t.id, variables: vars });
  }

  function openTestCenter(t) {
    const vars = {};
    for (const v of extractVariableNames(t)) {
      vars[v] = SAMPLE_DEFAULTS[v] || '';
    }
    setTestDialog({
      open: true,
      tpl: t,
      recipientMobile: '',
      vars,
      liveMode: false,
      confirmed: false,
      result: null,
    });
  }

  const previewVarNames = useMemo(() => extractVariableNames(previewDialog.tpl), [previewDialog.tpl]);
  const bodyStats = useMemo(() => estimateSegmentsClient(form.bodyTemplate), [form.bodyTemplate]);
  const placeholderCount = useMemo(() => countDltVars(form.bodyTemplate), [form.bodyTemplate]);

  const renderedTestPreview = useMemo(() => {
    const t = testDialog.tpl;
    if (!t) return '';
    let idx = 0;
    const mappings = Array.isArray(t.variable_mappings) ? t.variable_mappings : [];
    return String(t.body_template || '').replace(new RegExp(DLT_PLACEHOLDER_RE.source, 'gi'), (match) => {
      const m = mappings[idx++];
      if (!m) return match;
      const val = testDialog.vars[m.source] || '';
      return m.sensitive ? (val ? '******' : match) : (val || match);
    });
  }, [testDialog.tpl, testDialog.vars]);

  const smsLiveKillSwitchActive = !(environment?.sms?.liveEnabled);

  return (
    <div className="space-y-4">
      <Card
        title="Template Registry & DLT Management"
        subtitle="Manage SMS, WhatsApp, and Email templates directly from the Admin Panel without code changes or redeployment."
        actions={
          canWriteTemplates && (
            <Button size="sm" variant="primary" icon="add" onClick={() => openNewTemplateModal(null)}>
              Add Template
            </Button>
          )
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-3">
          <Input
            label="Search"
            placeholder="Code, Sender ID, Msg ID, DLT ID..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          <Select
            label="Channel"
            value={filterChannel}
            onChange={(e) => setFilterChannel(e.target.value)}
            options={[
              { value: '', label: 'All Channels' },
              { value: 'sms', label: 'SMS (DLT)' },
              { value: 'whatsapp', label: 'WhatsApp' },
              { value: 'email', label: 'Email' },
            ]}
          />
          <Select
            label="Language"
            value={filterLang}
            onChange={(e) => setFilterLang(e.target.value)}
            options={[
              { value: '', label: 'All Languages' },
              { value: 'en', label: 'English' },
              { value: 'hi', label: 'Hindi' },
            ]}
          />
        </div>

        <DataTable
          ariaLabel="Communication templates registry"
          loading={templatesQuery.isLoading}
          error={templatesQuery.error}
          onRetry={() => templatesQuery.refetch()}
          rows={templates}
          columns={[
            {
              key: 'template_key',
              label: 'Template & Event',
              render: (t) => {
                const versionCount = groupedVersionsMap.get(`${t.template_key}::${t.channel}::${t.language}`)?.length || 1;
                return (
                  <div className="min-w-[170px]">
                    <div className="font-semibold text-slate-900 text-xs">{t.template_key}</div>
                    <div className="text-[11px] text-slate-500">
                      {getMessageTypeLabel(t.message_type, messageTypeMap)} · {getChannelLabel(t.channel)} · v{t.version}
                      {versionCount > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setHistoryGroup(groupedVersionsMap.get(`${t.template_key}::${t.channel}::${t.language}`) || [t]);
                          }}
                          className="ml-1 text-blue-600 hover:underline cursor-pointer"
                        >
                          ({versionCount})
                        </button>
                      )}
                    </div>
                  </div>
                );
              },
            },
            {
              key: 'dlt_sender_id',
              label: 'Sender / Msg ID',
              render: (t) => (
                <div className="text-xs font-mono">
                  <div className="text-slate-800 font-semibold">{t.dlt_sender_id || '—'}</div>
                  <div className="text-[11px] text-slate-500">
                    {t.provider_template_id ? `#${t.provider_template_id}` : 'No Msg ID'}
                  </div>
                </div>
              ),
            },
            {
              key: 'category',
              label: 'Category',
              render: (t) => (
                <span className="text-[11px] text-slate-600 capitalize">{t.template_category || '—'}</span>
              ),
            },
            {
              key: 'approval',
              label: 'Approval',
              render: (t) => {
                const b = getTemplateApprovalBreakdown(t, environment);
                return (
                  <div className="space-y-1">
                    <StatusBadge label={b.internal.label} tone={b.internal.tone} dot />
                    {t.channel === 'sms' && <StatusBadge label={b.dlt.label} tone={b.dlt.tone} />}
                    {t.channel === 'whatsapp' && <StatusBadge label={b.whatsapp.label} tone={b.whatsapp.tone} />}
                  </div>
                );
              },
            },
            {
              key: 'local_enabled',
              label: 'Active',
              render: (t) => (
                <StatusBadge
                  label={t.local_enabled !== false ? 'Enabled' : 'Disabled'}
                  tone={t.local_enabled !== false ? 'success' : 'neutral'}
                />
              ),
            },
            {
              key: 'last_test_status',
              label: 'Last Test',
              render: (t) => {
                const st = t.last_test_status || 'untested';
                const tone = st === 'delivered' ? 'success' : st === 'accepted' ? 'cyan' : st === 'failed' ? 'danger' : 'neutral';
                return (
                  <div className="text-[11px]">
                    <StatusBadge label={st} tone={tone} />
                    {t.last_test_at && <div className="text-slate-400 mt-0.5">{formatIstDateTime(t.last_test_at)}</div>}
                  </div>
                );
              },
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (t) => (
                <div className="flex flex-wrap items-center gap-1">
                  <Button size="xs" variant="secondary" onClick={() => openPreview(t)}>
                    Preview
                  </Button>
                  {canWriteTemplates && t.channel === 'sms' && t.approval_status === 'approved' && t.provider_template_id && (
                    <Button size="xs" variant="primary" onClick={() => openTestCenter(t)}>
                      Test SMS
                    </Button>
                  )}
                  {canWriteTemplates && t.channel === 'sms' && (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() =>
                        setDltMetaDialog({
                          open: true,
                          tpl: t,
                          dltTemplateId: t.dlt_template_id || '',
                          templateCategory: t.template_category || 'service',
                          localEnabled: t.local_enabled !== false,
                          dltVerificationStatus: t.dlt_verification_status || 'unverified',
                        })
                      }
                    >
                      DLT ID
                    </Button>
                  )}
                  {canWriteTemplates && t.approval_status !== 'approved' && (
                    <Button
                      size="xs"
                      variant="primary"
                      onClick={() => approvalMutation.mutate({ id: t.id, approvalStatus: 'approved' })}
                    >
                      Approve
                    </Button>
                  )}
                  {canWriteTemplates && (
                    <Button size="xs" variant="secondary" onClick={() => duplicateMutation.mutate(t)}>
                      Copy
                    </Button>
                  )}
                  {canWriteTemplates && t.approval_status === 'approved' && (
                    <Button size="xs" variant="secondary" onClick={() => openNewTemplateModal(t)}>
                      New Ver
                    </Button>
                  )}
                  {canWriteTemplates && (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() =>
                        dltMetaMutation.mutate({
                          id: t.id,
                          payload: { localEnabled: t.local_enabled === false },
                        })
                      }
                    >
                      {t.local_enabled !== false ? 'Disable' : 'Enable'}
                    </Button>
                  )}
                  {canWriteTemplates && (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => approvalMutation.mutate({ id: t.id, approvalStatus: 'archived' })}
                    >
                      Archive
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>

      {/* Template Editor Dialog */}
      <Dialog
        open={createDialog.open}
        onClose={() => setCreateDialog({ open: false, baseTemplate: null })}
        title={createDialog.baseTemplate ? `New Version (${createDialog.baseTemplate.template_key} v${Number(createDialog.baseTemplate.version) + 1})` : 'Add Communication Template'}
        subtitle="Approved templates are immutable; edits create a new draft version."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateDialog({ open: false, baseTemplate: null })}>
              Cancel
            </Button>
            <Button variant="primary" loading={createMutation.isPending} onClick={() => createMutation.mutate(form)}>
              Save Draft
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {!createDialog.baseTemplate && (
              <Input
                label="Template Code"
                required
                value={form.templateKey}
                onChange={(e) => setForm((f) => ({ ...f, templateKey: e.target.value.toUpperCase() }))}
                placeholder="e.g. CWP_BOOKING_CONFIRMED"
              />
            )}
            <Select
              label="Business Event"
              disabled={Boolean(createDialog.baseTemplate)}
              value={form.messageType}
              onChange={(e) => setForm((f) => ({ ...f, messageType: e.target.value }))}
              options={messageTypes.map((mt) => ({ value: mt.message_type, label: mt.display_name }))}
            />
            <Select
              label="Channel"
              disabled={Boolean(createDialog.baseTemplate)}
              value={form.channel}
              onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value }))}
              options={[
                { value: 'sms', label: 'SMS (DLT)' },
                { value: 'whatsapp', label: 'WhatsApp' },
                { value: 'email', label: 'Email' },
              ]}
            />
          </div>

          {form.channel === 'sms' && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <Select
                label="DLT Identity (Sender)"
                value={form.dltIdentityId}
                onChange={(e) => setForm((f) => ({ ...f, dltIdentityId: e.target.value }))}
                options={[
                  { value: '', label: 'Select Sender ID' },
                  ...identities.map((i) => ({ value: i.id, label: `${i.sender_id} (${i.brand_name})` })),
                ]}
              />
              <Input
                label="Fast2SMS Message ID"
                value={form.providerTemplateId}
                onChange={(e) => setForm((f) => ({ ...f, providerTemplateId: e.target.value }))}
                placeholder="e.g. 219740"
              />
              <Input
                label="DLT Template ID (Opt.)"
                value={form.dltTemplateId}
                onChange={(e) => setForm((f) => ({ ...f, dltTemplateId: e.target.value }))}
                placeholder="Populate when known"
              />
              <Select
                label="Category"
                value={form.templateCategory}
                onChange={(e) => setForm((f) => ({ ...f, templateCategory: e.target.value }))}
                options={[
                  { value: 'service', label: 'Service' },
                  { value: 'transactional', label: 'Transactional' },
                  { value: 'promotional', label: 'Promotional' },
                ]}
              />
            </div>
          )}

          {form.channel === 'email' && (
            <Input
              label="Email Subject"
              value={form.subjectTemplate}
              onChange={(e) => setForm((f) => ({ ...f, subjectTemplate: e.target.value }))}
            />
          )}

          <div>
            <Textarea
              label="Approved Message Content"
              required
              rows={4}
              value={form.bodyTemplate}
              onChange={(e) => setForm((f) => ({ ...f, bodyTemplate: e.target.value }))}
              placeholder={form.channel === 'sms' ? 'Hey {#VAR#},\n\nYour booking {#VAR#} is confirmed.\n\nCWP DETAILERS AND MOTORS' : 'Hello {{customerName}}, ...'}
            />
            {form.channel === 'sms' && (
              <div className="space-y-1.5 mt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    {bodyStats.len} chars · {bodyStats.encoding} · ~{bodyStats.segments} SMS segment(s)
                  </span>
                  <span className={placeholderCount !== form.variableMappings.length && placeholderCount > 0 ? 'text-amber-600 font-semibold' : ''}>
                    {placeholderCount} DLT placeholder(s) · {form.variableMappings.length} mapping(s)
                  </span>
                </div>
                {placeholderCount >= 3 && (
                  <div className="px-2.5 py-1.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                    <strong>Advisory:</strong> Jio TrueConnect DLT may reject templates containing 3 or more variables.
                  </div>
                )}
                {hasUrlPlaceholder(form.bodyTemplate) && (
                  <div className="px-2.5 py-1.5 rounded-md bg-blue-50 border border-blue-200 text-[11px] text-blue-900">
                    <strong>CTA Reminder:</strong> URL / OTT link placeholders must be pre-registered and whitelisted as a CTA on your DLT portal.
                  </div>
                )}
              </div>
            )}
          </div>

          {form.channel === 'sms' && (
            <div className="space-y-2 p-2.5 rounded-lg border border-slate-200 bg-white">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Dynamic Variable Mapping (Allowlisted Sources)</span>
                <Button size="xs" variant="secondary" icon="add" onClick={addVariableMappingRow}>
                  Add Variable
                </Button>
              </div>
              {form.variableMappings.length === 0 ? (
                <div className="text-[11px] text-slate-400">
                  No variable mappings defined yet. Add one per {'{#VAR#}'} placeholder in exact order.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {form.variableMappings.map((m, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5 items-center text-xs">
                      <div className="col-span-1 text-center font-mono font-bold text-slate-500">#{m.position}</div>
                      <div className="col-span-3">
                        <input
                          className="w-full px-2 py-1 border border-slate-200 rounded-md text-xs"
                          placeholder="Label"
                          value={m.label || ''}
                          onChange={(e) => updateMappingRow(idx, { label: e.target.value })}
                        />
                      </div>
                      <div className="col-span-4">
                        <select
                          className="w-full px-2 py-1 border border-slate-200 rounded-md text-xs bg-white"
                          value={m.source || ''}
                          onChange={(e) => {
                            const spec = variableSources.find((s) => s.source === e.target.value);
                            updateMappingRow(idx, {
                              source: e.target.value,
                              label: spec?.label || m.label,
                              sensitive: Boolean(spec?.sensitive),
                            });
                          }}
                        >
                          {variableSources.map((s) => (
                            <option key={s.source} value={s.source}>
                              {s.label} ({s.source})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <input
                          type="number"
                          min={1}
                          max={DLT_TAG_MAX_LEN[m.variableType] || 40}
                          className="w-full px-2 py-1 border border-slate-200 rounded-md text-xs"
                          value={m.maxLength ?? (DLT_TAG_MAX_LEN[m.variableType] || 30)}
                          onChange={(e) => {
                            const cap = DLT_TAG_MAX_LEN[m.variableType] || 40;
                            updateMappingRow(idx, { maxLength: Math.min(cap, Math.max(1, Number(e.target.value || cap))) });
                          }}
                        />
                      </div>
                      <div className="col-span-2 flex items-center justify-end gap-1">
                        <label className="text-[10px] text-slate-500 flex items-center gap-0.5">
                          <input
                            type="checkbox"
                            checked={Boolean(m.sensitive)}
                            onChange={(e) => updateMappingRow(idx, { sensitive: e.target.checked })}
                          />
                          Hide
                        </label>
                        <button
                          type="button"
                          onClick={() => removeMappingRow(idx)}
                          className="text-rose-600 hover:underline text-[11px] px-1 cursor-pointer"
                        >
                          Del
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </Dialog>

      {/* Update DLT Metadata Dialog (without altering locked approved body) */}
      <Dialog
        open={dltMetaDialog.open}
        onClose={() => setDltMetaDialog((d) => ({ ...d, open: false, tpl: null }))}
        title={`DLT Settings — ${dltMetaDialog.tpl?.template_key || ''}`}
        subtitle="Populate the full DLT Content Template ID or toggle local availability without mutating locked message content."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDltMetaDialog((d) => ({ ...d, open: false, tpl: null }))}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={dltMetaMutation.isPending}
              onClick={() =>
                dltMetaMutation.mutate({
                  id: dltMetaDialog.tpl.id,
                  payload: {
                    dltTemplateId: dltMetaDialog.dltTemplateId || null,
                    templateCategory: dltMetaDialog.templateCategory,
                    localEnabled: dltMetaDialog.localEnabled,
                    dltVerificationStatus: dltMetaDialog.dltVerificationStatus,
                  },
                })
              }
            >
              Save DLT Settings
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Full DLT Content Template ID"
            value={dltMetaDialog.dltTemplateId}
            onChange={(e) => setDltMetaDialog((d) => ({ ...d, dltTemplateId: e.target.value }))}
            placeholder="e.g. 120716..."
            hint="Leave blank if still masked in dashboard. Fast2SMS Message ID is stored separately."
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <Select
              label="Category"
              value={dltMetaDialog.templateCategory}
              onChange={(e) => setDltMetaDialog((d) => ({ ...d, templateCategory: e.target.value }))}
              options={[
                { value: 'service', label: 'Service' },
                { value: 'transactional', label: 'Transactional' },
                { value: 'promotional', label: 'Promotional' },
              ]}
            />
            <Select
              label="DLT Verification"
              value={dltMetaDialog.dltVerificationStatus}
              onChange={(e) => setDltMetaDialog((d) => ({ ...d, dltVerificationStatus: e.target.value }))}
              options={[
                { value: 'unverified', label: 'Unverified' },
                { value: 'pending', label: 'Pending' },
                { value: 'verified', label: 'Verified' },
                { value: 'rejected', label: 'Rejected' },
              ]}
            />
            <Select
              label="Local Status"
              value={dltMetaDialog.localEnabled ? 'yes' : 'no'}
              onChange={(e) => setDltMetaDialog((d) => ({ ...d, localEnabled: e.target.value === 'yes' }))}
              options={[
                { value: 'yes', label: 'Enabled' },
                { value: 'no', label: 'Disabled' },
              ]}
            />
          </div>
        </div>
      </Dialog>

      {/* SMS Test Center Dialog */}
      <Dialog
        open={testDialog.open}
        onClose={() => setTestDialog((d) => ({ ...d, open: false, tpl: null, result: null }))}
        title={`SMS Test Center — ${testDialog.tpl?.template_key || ''}`}
        subtitle={`Sender: ${testDialog.tpl?.dlt_sender_id || '—'} · Fast2SMS Msg ID: ${testDialog.tpl?.provider_template_id || '—'}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setTestDialog((d) => ({ ...d, open: false, tpl: null, result: null }))}>
              Close
            </Button>
            <Button
              variant="primary"
              loading={testSendMutation.isPending}
              disabled={!testDialog.recipientMobile || (testDialog.liveMode && !testDialog.confirmed)}
              onClick={() =>
                testSendMutation.mutate({
                  templateId: testDialog.tpl.id,
                  recipientMobile: testDialog.recipientMobile,
                  variables: testDialog.vars,
                  liveMode: testDialog.liveMode,
                  confirmed: testDialog.confirmed,
                })
              }
            >
              {testDialog.liveMode ? 'Send Live Test SMS' : 'Run Sandbox Test'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              label="Test Recipient Mobile (10-digit)"
              required
              placeholder="e.g. 9876543210"
              value={testDialog.recipientMobile}
              onChange={(e) => setTestDialog((d) => ({ ...d, recipientMobile: e.target.value }))}
            />
            <Select
              label="Test Mode"
              value={testDialog.liveMode ? 'live' : 'sandbox'}
              onChange={(e) => setTestDialog((d) => ({ ...d, liveMode: e.target.value === 'live', confirmed: false }))}
              options={[
                { value: 'sandbox', label: 'Sandbox (Simulated, No Cost)' },
                {
                  value: 'live',
                  label: smsLiveKillSwitchActive
                    ? 'Live Fast2SMS (Blocked by Server Kill Switch)'
                    : 'Live Fast2SMS (Consumes Wallet)',
                  disabled: smsLiveKillSwitchActive,
                },
              ]}
            />
          </div>

          {extractVariableNames(testDialog.tpl).length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {extractVariableNames(testDialog.tpl).map((vName) => (
                <Input
                  key={vName}
                  label={vName}
                  value={testDialog.vars[vName] ?? ''}
                  onChange={(e) =>
                    setTestDialog((d) => ({ ...d, vars: { ...d.vars, [vName]: e.target.value } }))
                  }
                />
              ))}
            </div>
          )}

          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-slate-500 text-[11px] mb-1">Sample Preview (Sensitive values redacted)</div>
            <pre className="whitespace-pre-wrap font-sans text-slate-800 leading-relaxed">{renderedTestPreview}</pre>
          </div>

          {testDialog.liveMode && (
            <label className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 cursor-pointer">
              <input
                type="checkbox"
                checked={testDialog.confirmed}
                onChange={(e) => setTestDialog((d) => ({ ...d, confirmed: e.target.checked }))}
                className="mt-0.5"
              />
              <span>
                I confirm this live test SMS will be sent via Fast2SMS, <strong>consume wallet balance</strong>, and is NOT a real authentication challenge.
              </span>
            </label>
          )}

          {testDialog.result && (
            <div className={`p-2.5 rounded-lg border text-xs ${testDialog.result.outcome === 'failed' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
              <div><strong>Outcome:</strong> {testDialog.result.outcome} ({testDialog.result.testMode})</div>
              {testDialog.result.providerMessageId && (
                <div><strong>Provider Ref:</strong> <span className="font-mono">{testDialog.result.providerMessageId}</span></div>
              )}
              {testDialog.result.errorMessage && <div><strong>Error:</strong> {testDialog.result.errorMessage}</div>}
            </div>
          )}
        </div>
      </Dialog>

      {/* Preview Dialog */}
      <Dialog
        open={previewDialog.open}
        onClose={() => setPreviewDialog((p) => ({ ...p, open: false }))}
        title={previewDialog.tpl ? `Preview — ${previewDialog.tpl.template_key}` : 'Preview'}
        footer={<Button variant="secondary" onClick={() => setPreviewDialog((p) => ({ ...p, open: false }))}>Close</Button>}
      >
        <div className="space-y-3">
          {previewVarNames.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {previewVarNames.map((vName) => (
                <Input
                  key={vName}
                  label={vName}
                  value={previewDialog.vars[vName] ?? ''}
                  onChange={(e) => setPreviewDialog((p) => ({ ...p, vars: { ...p.vars, [vName]: e.target.value } }))}
                />
              ))}
            </div>
          )}
          <div className="flex justify-end">
            <Button
              size="xs"
              variant="primary"
              loading={previewMutation.isPending}
              onClick={() => previewMutation.mutate({ templateId: previewDialog.tpl.id, variables: previewDialog.vars })}
            >
              Refresh Preview
            </Button>
          </div>
          {previewDialog.result && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
              {previewDialog.result.subject && <div className="font-bold text-slate-900">{previewDialog.result.subject}</div>}
              <p className="whitespace-pre-wrap text-slate-800">{previewDialog.result.body}</p>
              {previewDialog.result.smsStats && (
                <div className="text-[11px] text-slate-500 pt-1 border-t border-slate-200">
                  {previewDialog.result.smsStats.charCount} chars · {previewDialog.result.smsStats.encoding} · ~{previewDialog.result.smsStats.segments} segment(s)
                </div>
              )}
            </div>
          )}
        </div>
      </Dialog>

      {/* Version History Dialog */}
      <Dialog
        open={Boolean(historyGroup)}
        onClose={() => setHistoryGroup(null)}
        title="Template Version History"
        size="lg"
        footer={<Button variant="secondary" onClick={() => setHistoryGroup(null)}>Close</Button>}
      >
        <div className="space-y-2.5">
          {(historyGroup || []).map((ver) => (
            <div key={ver.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">v{ver.version} · {ver.approval_status}</span>
                <span className="text-slate-500">{formatIstDateTime(ver.created_at)} · {formatActorLabel(ver.approved_by || ver.created_by)}</span>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-slate-700">{ver.body_template}</pre>
            </div>
          ))}
        </div>
      </Dialog>
    </div>
  );
}
