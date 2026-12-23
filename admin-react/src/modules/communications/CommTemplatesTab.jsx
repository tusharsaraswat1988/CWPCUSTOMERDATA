import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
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

const APPROVAL_TONE = {
  approved: 'success',
  pending_approval: 'warning',
  draft: 'info',
  rejected: 'danger',
  archived: 'neutral',
};

export default function CommTemplatesTab({ canWriteTemplates }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [filterLang, setFilterLang] = useState('');
  const [filterChannel, setFilterChannel] = useState('');
  const [createDialog, setCreateDialog] = useState(false);
  const [previewDialog, setPreviewDialog] = useState({ open: false, tpl: null, varsJson: '{"customerName":"Aarav","bookingRef":"BK-101","serviceName":"Daily Car Cleaning","serviceDate":"2026-12-24","otp":"482910","expiryMinutes":"5"}', result: null });
  const [form, setForm] = useState({
    templateKey: '',
    messageType: 'booking.confirmed',
    channel: 'whatsapp',
    language: 'en',
    subjectTemplate: '',
    bodyTemplate: '',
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
    mutationFn: (payload) => restRequest('/api/v1/communications/templates', { method: 'POST', body: payload }),
    onSuccess: () => {
      toast.success('New template version created.');
      setCreateDialog(false);
      queryClient.invalidateQueries({ queryKey: ['comm-templates'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to create template.'),
  });

  const approvalMutation = useMutation({
    mutationFn: ({ id, approvalStatus }) =>
      restRequest(`/api/v1/communications/templates/${encodeURIComponent(id)}/approval`, {
        method: 'PATCH',
        body: { approvalStatus },
      }),
    onSuccess: () => {
      toast.success('Template approval status updated.');
      queryClient.invalidateQueries({ queryKey: ['comm-templates'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update template status.'),
  });

  const previewMutation = useMutation({
    mutationFn: (payload) => restRequest('/api/v1/communications/templates/preview', { method: 'POST', body: payload }),
    onSuccess: (data) => {
      setPreviewDialog((p) => ({ ...p, result: data?.preview || null }));
    },
    onError: (err) => toast.error(err?.message || 'Preview failed.'),
  });

  const messageTypes = msgTypesQuery.data?.messageTypes || [];
  const templates = templatesQuery.data?.templates || [];

  return (
    <div className="space-y-4">
      <Card
        title="Bilingual Versioned Templates (English & Hindi)"
        subtitle="Approved template versions are immutable; edits create a new version."
        actions={
          canWriteTemplates && (
            <Button size="sm" variant="primary" icon="add" onClick={() => setCreateDialog(true)}>
              New Template Version
            </Button>
          )
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
          <Select
            label="Filter Language"
            value={filterLang}
            onChange={(e) => setFilterLang(e.target.value)}
            options={[
              { value: '', label: 'All Languages (EN & HI)' },
              { value: 'en', label: 'English (en)' },
              { value: 'hi', label: 'Hindi (hi)' },
            ]}
          />
          <Select
            label="Filter Channel"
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
          ariaLabel="Communication templates"
          loading={templatesQuery.isLoading}
          error={templatesQuery.error}
          onRetry={() => templatesQuery.refetch()}
          rows={templates}
          columns={[
            {
              key: 'template_key',
              label: 'Template',
              render: (t) => (
                <div>
                  <div className="font-semibold text-slate-900">{t.template_key} <span className="text-xs font-mono text-slate-500">v{t.version}</span></div>
                  <div className="text-xs text-slate-500">{t.message_type}</div>
                </div>
              ),
            },
            {
              key: 'channel',
              label: 'Channel / Lang',
              render: (t) => (
                <div className="flex items-center gap-1.5">
                  <StatusBadge label={t.channel.toUpperCase()} tone="cyan" />
                  <StatusBadge label={t.language.toUpperCase()} tone="neutral" />
                </div>
              ),
            },
            {
              key: 'body_template',
              label: 'Template Body',
              render: (t) => (
                <div className="max-w-md text-xs text-slate-700 truncate" title={t.body_template}>
                  {t.subject_template ? <strong>{t.subject_template} — </strong> : null}
                  {t.body_template}
                </div>
              ),
            },
            {
              key: 'approval_status',
              label: 'Approval',
              render: (t) => <StatusBadge label={t.approval_status} tone={APPROVAL_TONE[t.approval_status] || 'neutral'} dot />,
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (t) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    icon="preview"
                    onClick={() => {
                      setPreviewDialog((p) => ({ ...p, open: true, tpl: t, result: null }));
                      previewMutation.mutate({
                        templateId: t.id,
                        variables: JSON.parse(previewDialog.varsJson || '{}'),
                      });
                    }}
                  >
                    Preview
                  </Button>
                  {canWriteTemplates && t.approval_status !== 'approved' && (
                    <Button
                      size="xs"
                      variant="primary"
                      onClick={() => approvalMutation.mutate({ id: t.id, approvalStatus: 'approved' })}
                    >
                      Approve
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>

      <Dialog
        open={createDialog}
        onClose={() => setCreateDialog(false)}
        title="Create New Template Version"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateDialog(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={createMutation.isPending}
              onClick={() => createMutation.mutate(form)}
            >
              Create Version
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Template Key"
            required
            value={form.templateKey}
            onChange={(e) => setForm((f) => ({ ...f, templateKey: e.target.value }))}
            placeholder="e.g. booking_confirmed_wa"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Message Type"
              value={form.messageType}
              onChange={(e) => setForm((f) => ({ ...f, messageType: e.target.value }))}
              options={messageTypes.map((mt) => ({ value: mt.message_type, label: mt.message_type }))}
            />
            <Select
              label="Channel"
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
              value={form.language}
              onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))}
              options={[
                { value: 'en', label: 'English (en)' },
                { value: 'hi', label: 'Hindi (hi)' },
              ]}
            />
          </div>
          {form.channel === 'email' && (
            <Input
              label="Email Subject Template"
              value={form.subjectTemplate}
              onChange={(e) => setForm((f) => ({ ...f, subjectTemplate: e.target.value }))}
              placeholder="CWP Booking Confirmed - {{bookingRef}}"
            />
          )}
          <Textarea
            label="Body Template"
            required
            rows={4}
            value={form.bodyTemplate}
            onChange={(e) => setForm((f) => ({ ...f, bodyTemplate: e.target.value }))}
            placeholder="Hello {{customerName}}, ..."
          />
          {form.channel === 'sms' && (
            <Input
              label="DLT Template ID (Optional until vendor activation)"
              value={form.dltTemplateId}
              onChange={(e) => setForm((f) => ({ ...f, dltTemplateId: e.target.value }))}
            />
          )}
        </div>
      </Dialog>

      <Dialog
        open={previewDialog.open}
        onClose={() => setPreviewDialog((p) => ({ ...p, open: false }))}
        title={`Template Preview — ${previewDialog.tpl?.template_key || ''} (v${previewDialog.tpl?.version || ''})`}
        footer={
          <Button variant="secondary" onClick={() => setPreviewDialog((p) => ({ ...p, open: false }))}>Close</Button>
        }
      >
        <div className="space-y-3">
          <Textarea
            label="Sample Variables (JSON)"
            rows={3}
            value={previewDialog.varsJson}
            onChange={(e) => setPreviewDialog((p) => ({ ...p, varsJson: e.target.value }))}
          />
          <Button
            size="sm"
            variant="primary"
            loading={previewMutation.isPending}
            onClick={() => {
              let vars = {};
              try { vars = JSON.parse(previewDialog.varsJson || '{}'); } catch { toast.error('Invalid JSON'); return; }
              previewMutation.mutate({ templateId: previewDialog.tpl.id, variables: vars });
            }}
          >
            Render Preview
          </Button>
          {previewDialog.result && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-sm">
              {previewDialog.result.subject && (
                <div><strong>Subject:</strong> {previewDialog.result.subject}</div>
              )}
              <div><strong>Body:</strong> {previewDialog.result.body}</div>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
