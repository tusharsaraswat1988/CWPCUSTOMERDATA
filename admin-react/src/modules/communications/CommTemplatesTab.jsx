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
  customerName: 'Aarav Sharma',
  bookingRef: 'BK-2026-104',
  serviceName: 'Daily Car Cleaning',
  serviceDate: '24 Dec 2026',
  amount: '1,499',
  invoiceNo: 'INV-2026-088',
  receiptNo: 'RCPT-2026-041',
  offerTitle: 'Monsoon Ceramic Care Offer',
  otp: '482910',
  expiryMinutes: '5',
};

function extractVariableNames(tpl) {
  if (!tpl) return [];
  if (Array.isArray(tpl.variables_schema) && tpl.variables_schema.length > 0) {
    return tpl.variables_schema.map(String);
  }
  const matches = new Set();
  const text = `${tpl.subject_template || ''} ${tpl.body_template || ''}`;
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let m;
  while ((m = re.exec(text)) !== null) matches.add(m[1]);
  return Array.from(matches);
}

export default function CommTemplatesTab({ canWriteTemplates, environment = null }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [filterLang, setFilterLang] = useState('');
  const [filterChannel, setFilterChannel] = useState('');
  const [createDialog, setCreateDialog] = useState({ open: false, baseTemplate: null });
  const [historyGroup, setHistoryGroup] = useState(null);
  const [previewDialog, setPreviewDialog] = useState({
    open: false,
    tpl: null,
    vars: { ...SAMPLE_DEFAULTS },
    result: null,
  });

  const [form, setForm] = useState({
    templateKey: '',
    messageType: 'booking.confirmed',
    channel: 'whatsapp',
    language: 'en',
    subjectTemplate: '',
    bodyTemplate: '',
    providerTemplateId: '',
    dltTemplateId: '',
  });

  const msgTypesQuery = useQuery({
    queryKey: ['comm-message-types'],
    queryFn: () => restRequest('/api/v1/communications/message-types'),
  });

  const templatesQuery = useQuery({
    queryKey: ['comm-templates', filterLang, filterChannel],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (filterLang) qs.set('language', filterLang);
      if (filterChannel) qs.set('channel', filterChannel);
      return restRequest(`/api/v1/communications/templates?${qs.toString()}`);
    },
  });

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
      toast.success('New template version created as Draft for review.');
      setCreateDialog({ open: false, baseTemplate: null });
      queryClient.invalidateQueries({ queryKey: ['comm-templates'] });
      queryClient.invalidateQueries({ queryKey: ['comm-templates-overview'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save template version.'),
  });

  const approvalMutation = useMutation({
    mutationFn: ({ id, approvalStatus }) =>
      restRequest(`/api/v1/communications/templates/${encodeURIComponent(id)}/approval`, {
        method: 'PATCH',
        body: { approvalStatus },
      }),
    onSuccess: (_, vars) => {
      toast.success(
        vars.approvalStatus === 'approved'
          ? 'CWP internal approval recorded.'
          : 'Template internal status updated.'
      );
      queryClient.invalidateQueries({ queryKey: ['comm-templates'] });
      queryClient.invalidateQueries({ queryKey: ['comm-templates-overview'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update internal approval status.'),
  });

  const previewMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/communications/templates/preview', { method: 'POST', body: payload }),
    onSuccess: (data) => {
      setPreviewDialog((p) => ({ ...p, result: data?.preview || null }));
    },
    onError: (err) => toast.error(err?.message || 'Preview failed.'),
  });

  const messageTypes = useMemo(() => msgTypesQuery.data?.messageTypes || [], [msgTypesQuery.data]);
  const messageTypeMap = useMemo(() => {
    const map = {};
    for (const mt of messageTypes) map[mt.message_type] = mt;
    return map;
  }, [messageTypes]);

  const templates = useMemo(() => templatesQuery.data?.templates || [], [templatesQuery.data]);

  // Group versions by (template_key, channel, language) so Version History is clear and latest appears first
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

  function openNewTemplateModal(base = null) {
    if (base) {
      setForm({
        templateKey: base.template_key,
        messageType: base.message_type,
        channel: base.channel,
        language: base.language,
        subjectTemplate: base.subject_template || '',
        bodyTemplate: base.body_template || '',
        providerTemplateId: base.provider_template_id || '',
        dltTemplateId: base.dlt_template_id || '',
      });
    } else {
      setForm({
        templateKey: '',
        messageType: 'booking.confirmed',
        channel: 'whatsapp',
        language: 'en',
        subjectTemplate: '',
        bodyTemplate: '',
        providerTemplateId: '',
        dltTemplateId: '',
      });
    }
    setCreateDialog({ open: true, baseTemplate: base });
  }

  function openPreview(t) {
    const vars = { ...SAMPLE_DEFAULTS };
    setPreviewDialog({ open: true, tpl: t, vars, result: null });
    previewMutation.mutate({ templateId: t.id, variables: vars });
  }

  const previewVarNames = useMemo(
    () => extractVariableNames(previewDialog.tpl),
    [previewDialog.tpl]
  );

  return (
    <div className="space-y-5">
      <Card
        title="Message Templates & Approval Status"
        subtitle="Internal CWP approval does not grant external WhatsApp BSP or Indian DLT approval. Approved versions are locked; edits always create a new version."
        actions={
          canWriteTemplates && (
            <Button size="sm" variant="primary" icon="add" onClick={() => openNewTemplateModal(null)}>
              New Template
            </Button>
          )
        }
      >
        <div className="mb-4 p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-950">
          <strong>Compliance Notice:</strong> WhatsApp messages require external WhatsApp Business provider approval and SMS messages require Indian DLT template registration before live customer dispatch.
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
          <Select
            label="Language"
            value={filterLang}
            onChange={(e) => setFilterLang(e.target.value)}
            options={[
              { value: '', label: 'All Languages (English & Hindi)' },
              { value: 'en', label: 'English' },
              { value: 'hi', label: 'Hindi' },
            ]}
          />
          <Select
            label="Channel"
            value={filterChannel}
            onChange={(e) => setFilterChannel(e.target.value)}
            options={[
              { value: '', label: 'All Channels' },
              { value: 'whatsapp', label: 'WhatsApp' },
              { value: 'sms', label: 'SMS' },
              { value: 'email', label: 'Email' },
            ]}
          />
        </div>

        <DataTable
          ariaLabel="Communication templates and approvals"
          loading={templatesQuery.isLoading}
          error={templatesQuery.error}
          onRetry={() => templatesQuery.refetch()}
          rows={templates}
          columns={[
            {
              key: 'message_type',
              label: 'Template & Message',
              render: (t) => {
                const versionCount =
                  groupedVersionsMap.get(`${t.template_key}::${t.channel}::${t.language}`)?.length || 1;
                return (
                  <div className="min-w-[180px]">
                    <div className="font-semibold text-slate-900">
                      {getMessageTypeLabel(t.message_type, messageTypeMap)}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span>{getChannelLabel(t.channel)}</span>
                      <span>·</span>
                      <span>{t.language === 'hi' ? 'Hindi' : 'English'}</span>
                      <span>·</span>
                      <span className="font-medium text-slate-700">Version {t.version}</span>
                      {versionCount > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setHistoryGroup(
                              groupedVersionsMap.get(`${t.template_key}::${t.channel}::${t.language}`) || [t]
                            );
                          }}
                          className="text-blue-600 hover:underline font-medium cursor-pointer"
                        >
                          ({versionCount} versions)
                        </button>
                      )}
                    </div>
                  </div>
                );
              },
            },
            {
              key: 'body_template',
              label: 'Message Content',
              render: (t) => (
                <div className="max-w-xs text-xs text-slate-700 line-clamp-2">
                  {t.subject_template ? <strong>{t.subject_template} — </strong> : null}
                  {t.body_template}
                </div>
              ),
            },
            {
              key: 'internal_approval',
              label: 'CWP Internal Approval',
              render: (t) => {
                const b = getTemplateApprovalBreakdown(t, environment);
                return <StatusBadge label={b.internal.label} tone={b.internal.tone} dot />;
              },
            },
            {
              key: 'whatsapp_approval',
              label: 'WhatsApp BSP Approval',
              render: (t) => {
                const b = getTemplateApprovalBreakdown(t, environment);
                return (
                  <div className="space-y-1">
                    <StatusBadge label={b.whatsapp.label} tone={b.whatsapp.tone} />
                    {b.whatsapp.ref && (
                      <div className="text-[11px] font-mono text-slate-500">ID: {b.whatsapp.ref}</div>
                    )}
                  </div>
                );
              },
            },
            {
              key: 'dlt_approval',
              label: 'Indian DLT Approval',
              render: (t) => {
                const b = getTemplateApprovalBreakdown(t, environment);
                return (
                  <div className="space-y-1">
                    <StatusBadge label={b.dlt.label} tone={b.dlt.tone} />
                    {b.dlt.ref && (
                      <div className="text-[11px] font-mono text-slate-500">DLT: {b.dlt.ref}</div>
                    )}
                  </div>
                );
              },
            },
            {
              key: 'live_dispatch',
              label: 'Live Dispatch Readiness',
              render: (t) => {
                const b = getTemplateApprovalBreakdown(t, environment);
                return (
                  <div className="space-y-1 max-w-[190px]">
                    <StatusBadge
                      label={b.liveDispatchReady ? 'Ready for Live' : b.liveDispatchLabel}
                      tone={b.liveDispatchReady ? 'success' : 'neutral'}
                      dot
                    />
                    <div className="text-[11px] text-slate-500 leading-snug">{b.liveDispatchReason}</div>
                  </div>
                );
              },
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (t) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="xs" variant="secondary" icon="preview" onClick={() => openPreview(t)}>
                    Preview
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    icon="history"
                    onClick={() =>
                      setHistoryGroup(
                        groupedVersionsMap.get(`${t.template_key}::${t.channel}::${t.language}`) || [t]
                      )
                    }
                  >
                    History
                  </Button>
                  {canWriteTemplates && t.approval_status !== 'approved' && (
                    <Button
                      size="xs"
                      variant="primary"
                      loading={approvalMutation.isPending}
                      onClick={() => approvalMutation.mutate({ id: t.id, approvalStatus: 'approved' })}
                    >
                      Approve Internally
                    </Button>
                  )}
                  {canWriteTemplates && t.approval_status === 'approved' && (
                    <Button size="xs" variant="secondary" icon="add" onClick={() => openNewTemplateModal(t)}>
                      New Version
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>

      {/* Create New Template / New Version */}
      <Dialog
        open={createDialog.open}
        onClose={() => setCreateDialog({ open: false, baseTemplate: null })}
        title={
          createDialog.baseTemplate
            ? `Create Version ${Number(createDialog.baseTemplate.version) + 1}`
            : 'Create New Message Template'
        }
        subtitle="Approved template versions remain locked. New versions start as Draft for internal and external review."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateDialog({ open: false, baseTemplate: null })}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createMutation.isPending}
              onClick={() => createMutation.mutate(form)}
            >
              Save Draft Version
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          {!createDialog.baseTemplate && (
            <Input
              label="Template Name / Identifier"
              required
              value={form.templateKey}
              onChange={(e) => setForm((f) => ({ ...f, templateKey: e.target.value }))}
              placeholder="e.g. booking_confirmed_wa"
            />
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Message Type"
              disabled={Boolean(createDialog.baseTemplate)}
              value={form.messageType}
              onChange={(e) => setForm((f) => ({ ...f, messageType: e.target.value }))}
              options={messageTypes.map((mt) => ({
                value: mt.message_type,
                label: mt.display_name,
              }))}
            />
            <Select
              label="Channel"
              disabled={Boolean(createDialog.baseTemplate)}
              value={form.channel}
              onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value }))}
              options={[
                { value: 'whatsapp', label: 'WhatsApp' },
                { value: 'sms', label: 'SMS' },
                { value: 'email', label: 'Email' },
              ]}
            />
            <Select
              label="Language"
              disabled={Boolean(createDialog.baseTemplate)}
              value={form.language}
              onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))}
              options={[
                { value: 'en', label: 'English' },
                { value: 'hi', label: 'Hindi' },
              ]}
            />
          </div>
          {form.channel === 'email' && (
            <Input
              label="Email Subject Line"
              value={form.subjectTemplate}
              onChange={(e) => setForm((f) => ({ ...f, subjectTemplate: e.target.value }))}
              placeholder="CWP Booking Confirmed - {{bookingRef}}"
            />
          )}
          <Textarea
            label="Message Content"
            required
            rows={4}
            value={form.bodyTemplate}
            onChange={(e) => setForm((f) => ({ ...f, bodyTemplate: e.target.value }))}
            placeholder="Hello {{customerName}}, ..."
            hint="Keep dynamic placeholders such as {{customerName}} or {{bookingRef}} intact."
          />
          {form.channel === 'whatsapp' && (
            <Input
              label="Meta WhatsApp Template Name (Optional)"
              value={form.providerTemplateId}
              onChange={(e) => setForm((f) => ({ ...f, providerTemplateId: e.target.value }))}
              hint="After Meta shows this template as Active, enter its exact Meta template name here. This records external approval in CWP; internal approval remains separate."
            />
          )}
          {form.channel === 'sms' && (
            <Input
              label="Registered Indian DLT Template ID (Optional)"
              value={form.dltTemplateId}
              onChange={(e) => setForm((f) => ({ ...f, dltTemplateId: e.target.value }))}
              hint="Leave blank until approved on your DLT portal."
            />
          )}
        </div>
      </Dialog>

      {/* Content Preview Dialog */}
      <Dialog
        open={previewDialog.open}
        onClose={() => setPreviewDialog((p) => ({ ...p, open: false }))}
        title={
          previewDialog.tpl
            ? `Template Preview — ${getMessageTypeLabel(previewDialog.tpl.message_type, messageTypeMap)} (${getChannelLabel(previewDialog.tpl.channel)})`
            : 'Template Preview'
        }
        subtitle={
          previewDialog.tpl
            ? `${previewDialog.tpl.language === 'hi' ? 'Hindi' : 'English'} · Version ${previewDialog.tpl.version}`
            : ''
        }
        footer={
          <Button variant="secondary" onClick={() => setPreviewDialog((p) => ({ ...p, open: false }))}>
            Close
          </Button>
        }
      >
        <div className="space-y-4">
          {previewVarNames.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {previewVarNames.map((vName) => (
                <Input
                  key={vName}
                  label={vName}
                  value={previewDialog.vars[vName] ?? ''}
                  onChange={(e) =>
                    setPreviewDialog((p) => ({
                      ...p,
                      vars: { ...p.vars, [vName]: e.target.value },
                    }))
                  }
                />
              ))}
            </div>
          )}
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="primary"
              loading={previewMutation.isPending}
              onClick={() =>
                previewMutation.mutate({
                  templateId: previewDialog.tpl.id,
                  variables: previewDialog.vars,
                })
              }
            >
              Update Preview
            </Button>
          </div>
          {previewDialog.result && (
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-sm">
              {previewDialog.result.subject && (
                <div>
                  <div className="text-xs font-semibold text-slate-500">Email Subject</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{previewDialog.result.subject}</div>
                </div>
              )}
              <div>
                <div className="text-xs font-semibold text-slate-500">Customer Message Preview</div>
                <p className="text-slate-800 whitespace-pre-wrap mt-1 leading-relaxed">
                  {previewDialog.result.body}
                </p>
              </div>
            </div>
          )}
        </div>
      </Dialog>

      {/* Version History Dialog */}
      <Dialog
        open={Boolean(historyGroup)}
        onClose={() => setHistoryGroup(null)}
        title="Template Version History"
        subtitle={
          historyGroup?.[0]
            ? `${getMessageTypeLabel(historyGroup[0].message_type, messageTypeMap)} · ${getChannelLabel(historyGroup[0].channel)} · ${historyGroup[0].language === 'hi' ? 'Hindi' : 'English'}`
            : ''
        }
        size="lg"
        footer={
          <Button variant="secondary" onClick={() => setHistoryGroup(null)}>
            Close
          </Button>
        }
      >
        <div className="space-y-3">
          {(historyGroup || []).map((ver) => {
            const b = getTemplateApprovalBreakdown(ver, environment);
            return (
              <div key={ver.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-slate-900">Version {ver.version}</span>
                    <StatusBadge label={b.internal.label} tone={b.internal.tone} dot />
                    {b.whatsapp.applicable && <StatusBadge label={`WA: ${b.whatsapp.label}`} tone={b.whatsapp.tone} />}
                    {b.dlt.applicable && <StatusBadge label={`DLT: ${b.dlt.label}`} tone={b.dlt.tone} />}
                  </div>
                  <span className="text-slate-500">
                    {ver.approved_at ? `Approved ${formatIstDateTime(ver.approved_at)}` : `Created ${formatIstDateTime(ver.created_at)}`}
                    {ver.approved_by ? ` · ${formatActorLabel(ver.approved_by)}` : ''}
                  </span>
                </div>
                {ver.subject_template && (
                  <div className="font-medium text-slate-800">Subject: {ver.subject_template}</div>
                )}
                <p className="text-slate-700 whitespace-pre-wrap">{ver.body_template}</p>
              </div>
            );
          })}
        </div>
      </Dialog>
    </div>
  );
}
