import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Drawer,
  Input,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';

const STATUS_TONE = {
  queued: 'info',
  claimed: 'info',
  provider_accepted: 'cyan',
  submitted: 'cyan',
  delivered: 'success',
  read: 'success',
  failed: 'danger',
  dead_letter: 'danger',
  suppressed: 'warning',
  receipt_unconfirmed: 'warning',
  cancelled: 'neutral',
};

export default function CommLogsTab({ scopeBuId, scopeCityId, canManualRetry }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [filters, setFilters] = useState({ channel: '', status: '', messageType: '', search: '' });
  const [selectedMsgId, setSelectedMsgId] = useState(null);
  const [retryModal, setRetryModal] = useState({ open: false, msg: null });
  const [retryReason, setRetryReason] = useState('');
  const [ackDuplicateRisk, setAckDuplicateRisk] = useState(false);

  const logsQuery = useQuery({
    queryKey: ['comm-messages', scopeBuId, scopeCityId, filters],
    queryFn: () => {
      const qs = new URLSearchParams({ limit: '50', offset: '0' });
      if (scopeBuId) qs.set('businessUnitId', scopeBuId);
      if (scopeCityId) qs.set('cityId', scopeCityId);
      if (filters.channel) qs.set('channel', filters.channel);
      if (filters.status) qs.set('status', filters.status);
      if (filters.messageType) qs.set('messageType', filters.messageType);
      if (filters.search.trim()) qs.set('search', filters.search.trim());
      return restRequest(`/api/v1/communications/messages?${qs.toString()}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: ['comm-message-detail', selectedMsgId, scopeBuId, scopeCityId],
    queryFn: () => restRequest(`/api/v1/communications/messages/${encodeURIComponent(selectedMsgId)}`),
    enabled: Boolean(selectedMsgId),
  });

  const retryMutation = useMutation({
    mutationFn: ({ id, reason, duplicateRiskAcknowledged }) =>
      restRequest(`/api/v1/communications/messages/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
        body: { reason, duplicateRiskAcknowledged },
      }),
    onSuccess: (data) => {
      toast.success(
        data?.suppressedByMatrix
          ? 'Retry evaluated: suppressed by live Routing Matrix.'
          : 'Manual retry child message queued.'
      );
      setRetryModal({ open: false, msg: null });
      setRetryReason('');
      setAckDuplicateRisk(false);
      queryClient.invalidateQueries({ queryKey: ['comm-messages'] });
      queryClient.invalidateQueries({ queryKey: ['comm-message-detail'] });
      queryClient.invalidateQueries({ queryKey: ['comm-dashboard'] });
    },
    onError: (err) => toast.error(err?.message || 'Manual retry rejected.'),
  });

  const messages = logsQuery.data?.messages || [];
  const detail = detailQuery.data || null;
  const nonWhitespaceLen = retryReason.replace(/\s+/g, '').length;

  function isRetryEligible(msg) {
    if (!canManualRetry || !msg) return false;
    if (msg.status !== 'failed') return false;
    if (msg.message_category === 'security_otp' || msg.is_security_critical) return false;
    if (msg.has_retry_child) return false;
    if (Number(msg.group_manual_retry_count || 0) >= 3) return false;
    return true;
  }

  function openRetryDialog(msg) {
    setRetryReason('');
    setAckDuplicateRisk(false);
    setRetryModal({ open: true, msg });
  }

  return (
    <div className="space-y-4">
      <Card title="Message Logs & Manual Retry" subtitle="Masked recipients, independent channel lifecycles, dispatch groups & role-gated manual retry">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <Input
            label="Search Masked Recipient / Provider Ref"
            leadingIcon="search"
            value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            placeholder="e.g. ****3210 or mock_sms_"
          />
          <Select
            label="Channel"
            value={filters.channel}
            onChange={(e) => setFilters((f) => ({ ...f, channel: e.target.value }))}
            options={[
              { value: '', label: 'All Channels' },
              { value: 'whatsapp', label: 'WhatsApp' },
              { value: 'sms', label: 'SMS' },
              { value: 'email', label: 'Email' },
            ]}
          />
          <Select
            label="Status"
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
            options={[
              { value: '', label: 'All Statuses' },
              { value: 'queued', label: 'Queued' },
              { value: 'provider_accepted', label: 'Provider Accepted' },
              { value: 'submitted', label: 'Submitted' },
              { value: 'delivered', label: 'Delivered' },
              { value: 'failed', label: 'Failed' },
              { value: 'dead_letter', label: 'Dead Letter' },
              { value: 'suppressed', label: 'Suppressed' },
              { value: 'receipt_unconfirmed', label: 'Unconfirmed Receipt' },
            ]}
          />
          <Input
            label="Message Type"
            value={filters.messageType}
            onChange={(e) => setFilters((f) => ({ ...f, messageType: e.target.value }))}
            placeholder="e.g. booking.confirmed"
          />
        </div>

        <DataTable
          ariaLabel="Communication message logs"
          loading={logsQuery.isLoading}
          error={logsQuery.error}
          onRetry={() => logsQuery.refetch()}
          rows={messages}
          onRowClick={(m) => setSelectedMsgId(m.id)}
          columns={[
            {
              key: 'message_type',
              label: 'Message',
              render: (m) => (
                <div>
                  <div className="font-semibold text-slate-900">{m.message_type_name || m.message_type}</div>
                  <div className="text-xs font-mono text-slate-500">
                    Group: {String(m.dispatch_group_id).slice(0, 8)}
                    {m.is_manual_retry ? ` · Retry #${m.manual_retry_index}` : ''}
                  </div>
                </div>
              ),
            },
            {
              key: 'channel',
              label: 'Channel',
              render: (m) => (
                <div>
                  <StatusBadge label={m.channel.toUpperCase()} tone="cyan" />
                  <div className="text-[11px] text-slate-500 mt-1 font-mono">{m.provider_key}</div>
                </div>
              ),
            },
            {
              key: 'recipient_address_masked',
              label: 'Recipient (Masked)',
              render: (m) => (
                <div>
                  <div className="font-mono text-xs text-slate-800">{m.recipient_address_masked}</div>
                  {m.business_unit_name && (
                    <div className="text-[11px] text-slate-500">
                      {m.business_unit_name}
                      {m.city_name ? ` / ${m.city_name}` : ''}
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              render: (m) => (
                <div className="space-y-1">
                  <StatusBadge label={m.status} tone={STATUS_TONE[m.status] || 'neutral'} dot />
                  {m.error_code && <div className="text-[11px] text-rose-600 font-mono">{m.error_code}</div>}
                  {m.suppression_reason && <div className="text-[11px] text-amber-700">{m.suppression_reason}</div>}
                </div>
              ),
            },
            {
              key: 'created_at',
              label: 'Created (IST)',
              render: (m) => <span className="text-xs font-mono text-slate-600">{formatIstDateTime(m.created_at)}</span>,
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (m) => (
                <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  <Button size="xs" variant="secondary" onClick={() => setSelectedMsgId(m.id)}>
                    Details
                  </Button>
                  {isRetryEligible(m) && (
                    <Button size="xs" variant="primary" icon="replay" onClick={() => openRetryDialog(m)}>
                      Retry ({Number(m.group_manual_retry_count || 0)}/3)
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>

      <Drawer
        open={Boolean(selectedMsgId)}
        onClose={() => setSelectedMsgId(null)}
        title="Message Dispatch & Lifecycle Inspector"
        subtitle={detail?.message ? `ID: ${detail.message.id}` : 'Loading message details...'}
      >
        {detailQuery.isLoading ? (
          <p className="text-sm text-slate-500">Loading lifecycle...</p>
        ) : detail?.message ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <div>
                <div className="text-slate-500">Channel / Provider</div>
                <div className="font-semibold text-slate-900 mt-0.5">{detail.message.channel.toUpperCase()} ({detail.message.provider_key})</div>
              </div>
              <div>
                <div className="text-slate-500">Status</div>
                <div className="mt-0.5"><StatusBadge label={detail.message.status} tone={STATUS_TONE[detail.message.status] || 'neutral'} dot /></div>
              </div>
              <div>
                <div className="text-slate-500">Masked Recipient</div>
                <div className="font-mono text-slate-900 mt-0.5">{detail.message.recipient_address_masked}</div>
              </div>
              <div>
                <div className="text-slate-500">Provider Ref</div>
                <div className="font-mono text-slate-900 mt-0.5">{detail.message.provider_message_id || '—'}</div>
              </div>
              <div>
                <div className="text-slate-500">Acceptance State</div>
                <div className="font-semibold text-slate-900 mt-0.5">{detail.message.provider_acceptance_state}</div>
              </div>
              <div>
                <div className="text-slate-500">Auto Retry Budget</div>
                <div className="font-mono text-slate-900 mt-0.5">{detail.message.retry_count} / {detail.message.retry_budget}</div>
              </div>
            </div>

            {detail.message.error_message && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
                <strong>Error ({detail.message.error_code}):</strong> {detail.message.error_message}
              </div>
            )}

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Sibling Channels in Dispatch Group
              </h3>
              <div className="space-y-2">
                {(detail.siblings || []).map((sib) => (
                  <div key={sib.id} className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 text-xs">
                    <div>
                      <span className="font-semibold">{sib.channel.toUpperCase()}</span>
                      <span className="text-slate-500 ml-2 font-mono">{sib.recipient_address_masked}</span>
                      {sib.is_manual_retry && <span className="ml-2 text-blue-600">(Manual Retry #{sib.manual_retry_index})</span>}
                    </div>
                    <StatusBadge label={sib.status} tone={STATUS_TONE[sib.status] || 'neutral'} dot />
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Lifecycle Events Timeline
              </h3>
              <div className="space-y-2">
                {(detail.events || []).map((ev) => (
                  <div key={ev.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">{ev.event_type} → {ev.status_after}</span>
                      <span className="font-mono text-slate-500">{formatIstDateTime(ev.occurred_at)}</span>
                    </div>
                    <div className="text-slate-500 mt-1">Actor: {ev.actor || 'system'}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>

      <Dialog
        open={retryModal.open}
        onClose={() => setRetryModal({ open: false, msg: null })}
        title="Manual Message Retry (COMM-D23 / COMM-D27)"
        subtitle="Creates a new child message row while preserving the original failed record unchanged."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRetryModal({ open: false, msg: null })}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={retryMutation.isPending}
              disabled={nonWhitespaceLen < 10 || (retryModal.msg?.provider_acceptance_state === 'uncertain' && !ackDuplicateRisk)}
              onClick={() =>
                retryMutation.mutate({
                  id: retryModal.msg.id,
                  reason: retryReason,
                  duplicateRiskAcknowledged: ackDuplicateRisk,
                })
              }
            >
              Confirm Manual Retry
            </Button>
          </>
        }
      >
        {retryModal.msg && (
          <div className="space-y-4 text-sm">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
              <div><strong>Channel:</strong> {retryModal.msg.channel.toUpperCase()} · <strong>Recipient:</strong> {retryModal.msg.recipient_address_masked}</div>
              <div><strong>Group Retries Used:</strong> {Number(retryModal.msg.group_manual_retry_count || 0)} / 3 (60s cooldown &amp; 10/min actor limit apply)</div>
            </div>

            {retryModal.msg.provider_acceptance_state === 'uncertain' && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ackDuplicateRisk}
                  onChange={(e) => setAckDuplicateRisk(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong>Uncertain Provider Acceptance:</strong> Original request timed out before confirmation. I acknowledge the duplicate delivery risk if reconciliation cannot confirm failure.
                </span>
              </label>
            )}

            <Textarea
              label="Mandatory Retry Reason (min 10 non-whitespace characters)"
              required
              value={retryReason}
              onChange={(e) => setRetryReason(e.target.value)}
              hint={`${nonWhitespaceLen} / 10 non-whitespace characters`}
              error={retryReason.length > 0 && nonWhitespaceLen < 10 ? 'Enter at least 10 non-whitespace characters.' : null}
              placeholder="Explain why this failed message needs manual retry..."
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}
