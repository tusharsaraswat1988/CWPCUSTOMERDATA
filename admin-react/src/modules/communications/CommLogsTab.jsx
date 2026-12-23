import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import { extractIstDate } from '../../lib/dateTime';
import {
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
import {
  describeLifecycleEvent,
  describeProviderVsDelivery,
  describeRetryUnavailability,
  describeSuppressionOrError,
  formatActorLabel,
  getChannelLabel,
  getDeliveryStatusMeta,
  getMessageTypeLabel,
} from './commLabels';

export default function CommLogsTab({
  scopeBuId,
  scopeCityId,
  canManualRetry,
  initialStatusFilter = '',
}) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [filters, setFilters] = useState({
    channel: '',
    status: initialStatusFilter || '',
    messageType: '',
    search: '',
    fromDate: '',
    toDate: '',
  });
  const [selectedMsgId, setSelectedMsgId] = useState(null);
  const [retryModal, setRetryModal] = useState({ open: false, msg: null });
  const [retryReason, setRetryReason] = useState('');
  const [ackDuplicateRisk, setAckDuplicateRisk] = useState(false);

  useEffect(() => {
    if (initialStatusFilter !== undefined && initialStatusFilter !== '') {
      setFilters((f) => ({ ...f, status: initialStatusFilter }));
    }
  }, [initialStatusFilter]);

  const msgTypesQuery = useQuery({
    queryKey: ['comm-message-types'],
    queryFn: () => restRequest('/api/v1/communications/message-types'),
  });

  const logsQuery = useQuery({
    queryKey: [
      'comm-messages',
      scopeBuId,
      scopeCityId,
      filters.channel,
      filters.status,
      filters.messageType,
      filters.search,
    ],
    queryFn: () => {
      const qs = new URLSearchParams({ limit: '100', offset: '0' });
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
    queryFn: () =>
      restRequest(`/api/v1/communications/messages/${encodeURIComponent(selectedMsgId)}`),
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
          ? 'Retry evaluated: stopped because the channel is currently turned off in Delivery Rules.'
          : data?.suppressedByConsent
            ? 'Retry evaluated: stopped by customer consent or opt-out preferences.'
            : 'Manual retry queued. A new delivery attempt will run shortly.'
      );
      setRetryModal({ open: false, msg: null });
      setRetryReason('');
      setAckDuplicateRisk(false);
      queryClient.invalidateQueries({ queryKey: ['comm-messages'] });
      queryClient.invalidateQueries({ queryKey: ['comm-message-detail'] });
      queryClient.invalidateQueries({ queryKey: ['comm-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['comm-overview-recent'] });
    },
    onError: (err) => toast.error(err?.message || 'Unable to queue manual retry.'),
  });

  const messageTypes = useMemo(() => msgTypesQuery.data?.messageTypes || [], [msgTypesQuery.data]);
  const messageTypeMap = useMemo(() => {
    const map = {};
    for (const mt of messageTypes) map[mt.message_type] = mt;
    return map;
  }, [messageTypes]);

  const messages = useMemo(() => {
    const raw = logsQuery.data?.messages || [];
    if (!filters.fromDate && !filters.toDate) return raw;
    return raw.filter((m) => {
      const istDate = extractIstDate(m.created_at);
      if (!istDate) return true;
      if (filters.fromDate && istDate < filters.fromDate) return false;
      if (filters.toDate && istDate > filters.toDate) return false;
      return true;
    });
  }, [logsQuery.data, filters.fromDate, filters.toDate]);

  const detail = detailQuery.data || null;
  const nonWhitespaceLen = retryReason.replace(/\s+/g, '').length;

  function isRetryEligible(msg) {
    return describeRetryUnavailability(msg, canManualRetry) === null;
  }

  function openRetryDialog(msg) {
    setRetryReason('');
    setAckDuplicateRisk(false);
    setRetryModal({ open: true, msg });
  }

  const hasActiveFilters = Boolean(
    filters.channel ||
      filters.status ||
      filters.messageType ||
      filters.search ||
      filters.fromDate ||
      filters.toDate
  );

  return (
    <div className="space-y-4">
      <Card
        title="Delivery Activity & Troubleshooting"
        subtitle="Track every notification sent to customers or staff, see provider vs. confirmed delivery status, and retry eligible failures."
        actions={
          hasActiveFilters ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                setFilters({
                  channel: '',
                  status: '',
                  messageType: '',
                  search: '',
                  fromDate: '',
                  toDate: '',
                })
              }
            >
              Clear Filters
            </Button>
          ) : null
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 mb-4">
          <Input
            label="Search Customer Contact"
            leadingIcon="search"
            value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            placeholder="Masked phone or email..."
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
            label="Delivery Status"
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
            options={[
              { value: '', label: 'All Statuses' },
              { value: 'queued', label: 'Waiting to Send' },
              { value: 'provider_accepted', label: 'Accepted by Provider' },
              { value: 'submitted', label: 'Sent to Provider' },
              { value: 'delivered', label: 'Delivered' },
              { value: 'receipt_unconfirmed', label: 'Delivery Not Confirmed' },
              { value: 'failed', label: 'Failed' },
              { value: 'dead_letter', label: 'Failed — Automatic Processing Stopped' },
              { value: 'suppressed', label: 'Suppressed' },
            ]}
          />
          <Select
            label="Message Type"
            value={filters.messageType}
            onChange={(e) => setFilters((f) => ({ ...f, messageType: e.target.value }))}
            options={[
              { value: '', label: 'All Message Types' },
              ...messageTypes.map((mt) => ({
                value: mt.message_type,
                label: mt.display_name,
              })),
            ]}
          />
          <DatePicker
            label="From Date"
            value={filters.fromDate}
            onChange={(e) => setFilters((f) => ({ ...f, fromDate: e.target.value }))}
          />
          <DatePicker
            label="To Date"
            value={filters.toDate}
            onChange={(e) => setFilters((f) => ({ ...f, toDate: e.target.value }))}
          />
        </div>

        <DataTable
          ariaLabel="Communication delivery activity"
          loading={logsQuery.isLoading}
          error={logsQuery.error}
          onRetry={() => logsQuery.refetch()}
          rows={messages}
          emptyTitle="No matching delivery activity"
          emptyDescription="Messages will appear here after notifications are triggered, or try clearing your filters."
          onRowClick={(m) => setSelectedMsgId(m.id)}
          columns={[
            {
              key: 'message_type',
              label: 'Message',
              render: (m) => (
                <div>
                  <div className="font-semibold text-slate-900">
                    {m.message_type_name || getMessageTypeLabel(m.message_type, messageTypeMap)}
                  </div>
                  {m.is_manual_retry && (
                    <div className="text-[11px] text-blue-700 font-medium mt-0.5">
                      Manual retry attempt #{m.manual_retry_index}
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'recipient_address_masked',
              label: 'Recipient',
              render: (m) => (
                <div>
                  <div className="font-mono text-xs text-slate-800">{m.recipient_address_masked}</div>
                  {m.business_unit_name && (
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {m.business_unit_name}
                      {m.city_name ? ` / ${m.city_name}` : ''}
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'channel',
              label: 'Channel',
              render: (m) => <StatusBadge label={getChannelLabel(m.channel)} tone="cyan" />,
            },
            {
              key: 'status',
              label: 'Delivery Status',
              render: (m) => {
                const st = getDeliveryStatusMeta(m.status);
                const reasonText = describeSuppressionOrError(m);
                return (
                  <div className="space-y-1 max-w-xs">
                    <StatusBadge label={st.label} tone={st.tone} dot />
                    {reasonText && (
                      <div className="text-[11px] text-slate-600 leading-snug">{reasonText}</div>
                    )}
                  </div>
                );
              },
            },
            {
              key: 'provider_vs_delivery',
              label: 'Provider vs. Delivery',
              render: (m) => {
                const pvd = describeProviderVsDelivery(m);
                return (
                  <div className="text-xs">
                    <div className="font-medium text-slate-800">{pvd.label}</div>
                    <div className="text-[11px] text-slate-500 leading-snug max-w-[200px]">
                      {pvd.detail}
                    </div>
                  </div>
                );
              },
            },
            {
              key: 'created_at',
              label: 'Time (IST)',
              render: (m) => (
                <span className="text-xs text-slate-600 whitespace-nowrap">
                  {formatIstDateTime(m.created_at)}
                </span>
              ),
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (m) => {
                const eligible = isRetryEligible(m);
                const unavailReason =
                  m.status === 'failed' || m.status === 'dead_letter'
                    ? describeRetryUnavailability(m, canManualRetry)
                    : null;
                return (
                  <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <Button size="xs" variant="secondary" onClick={() => setSelectedMsgId(m.id)}>
                      Details
                    </Button>
                    {eligible ? (
                      <Button size="xs" variant="primary" icon="replay" onClick={() => openRetryDialog(m)}>
                        Retry
                      </Button>
                    ) : unavailReason ? (
                      <span className="text-[11px] text-slate-500 max-w-[150px] leading-tight">
                        {unavailReason}
                      </span>
                    ) : null}
                  </div>
                );
              },
            },
          ]}
        />
      </Card>

      <Drawer
        open={Boolean(selectedMsgId)}
        onClose={() => setSelectedMsgId(null)}
        title="Delivery Details & History"
        subtitle={
          detail?.message
            ? `${detail.message.message_type_name || getMessageTypeLabel(detail.message.message_type, messageTypeMap)} · ${getChannelLabel(detail.message.channel)}`
            : 'Loading delivery details...'
        }
      >
        {detailQuery.isLoading ? (
          <p className="text-sm text-slate-500">Loading delivery timeline...</p>
        ) : detail?.message ? (
          <div className="space-y-5">
            {(() => {
              const msg = detail.message;
              const st = getDeliveryStatusMeta(msg.status);
              const pvd = describeProviderVsDelivery(msg);
              const explanation = describeSuppressionOrError(msg);
              const retryBlockedReason = describeRetryUnavailability(msg, canManualRetry);

              return (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
                    <div>
                      <div className="text-slate-500">Delivery Status</div>
                      <div className="mt-1">
                        <StatusBadge label={st.label} tone={st.tone} dot />
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Provider Acceptance vs. Delivery</div>
                      <div className="font-semibold text-slate-900 mt-1">{pvd.label}</div>
                      <div className="text-slate-500 mt-0.5">{pvd.detail}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Recipient</div>
                      <div className="font-mono text-slate-900 mt-0.5">{msg.recipient_address_masked}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Business Unit &amp; City</div>
                      <div className="font-medium text-slate-900 mt-0.5">
                        {msg.business_unit_name || 'Global'}
                        {msg.city_name ? ` / ${msg.city_name}` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Sent Time</div>
                      <div className="text-slate-900 mt-0.5">
                        {msg.sent_at ? formatIstDateTime(msg.sent_at) : 'Not handed over yet'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Confirmed Delivery Time</div>
                      <div className="text-slate-900 mt-0.5">
                        {msg.delivered_at ? formatIstDateTime(msg.delivered_at) : 'Pending or unavailable'}
                      </div>
                    </div>
                  </div>

                  {explanation && (
                    <div
                      className={`p-3.5 rounded-xl border text-xs ${
                        msg.status === 'suppressed'
                          ? 'bg-amber-50 border-amber-200 text-amber-950'
                          : 'bg-rose-50 border-rose-200 text-rose-950'
                      }`}
                    >
                      <strong>{msg.status === 'suppressed' ? 'Why it was skipped:' : 'Why delivery stopped:'}</strong>{' '}
                      {explanation}
                    </div>
                  )}

                  {(msg.status === 'failed' || msg.status === 'dead_letter') && (
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-slate-600">
                        {isRetryEligible(msg)
                          ? 'This failed message is eligible for a manual retry.'
                          : retryBlockedReason}
                      </div>
                      {isRetryEligible(msg) && (
                        <Button size="sm" variant="primary" icon="replay" onClick={() => openRetryDialog(msg)}>
                          Retry Message
                        </Button>
                      )}
                    </div>
                  )}

                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                      Channels Sent for This Event
                    </h3>
                    <div className="space-y-2">
                      {(detail.siblings || []).map((sib) => {
                        const sibMeta = getDeliveryStatusMeta(sib.status);
                        return (
                          <div
                            key={sib.id}
                            className="flex items-center justify-between p-3 rounded-xl border border-slate-200 text-xs"
                          >
                            <div>
                              <span className="font-semibold text-slate-900">{getChannelLabel(sib.channel)}</span>
                              <span className="text-slate-500 ml-2 font-mono">{sib.recipient_address_masked}</span>
                              {sib.is_manual_retry && (
                                <span className="ml-2 text-blue-700 font-medium">
                                  (Manual Retry #{sib.manual_retry_index})
                                </span>
                              )}
                            </div>
                            <StatusBadge label={sibMeta.label} tone={sibMeta.tone} dot />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                      Delivery Timeline
                    </h3>
                    <div className="space-y-2">
                      {(detail.events || []).map((ev) => (
                        <div key={ev.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{describeLifecycleEvent(ev)}</span>
                            <span className="text-slate-500 shrink-0">{formatIstDateTime(ev.occurred_at)}</span>
                          </div>
                          <div className="text-slate-500 mt-1">Updated by: {formatActorLabel(ev.actor)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        ) : null}
      </Drawer>

      <Dialog
        open={retryModal.open}
        onClose={() => setRetryModal({ open: false, msg: null })}
        title="Confirm Manual Message Retry"
        subtitle="Creates a fresh retry attempt while keeping the original failed record unchanged."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRetryModal({ open: false, msg: null })}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={retryMutation.isPending}
              disabled={
                nonWhitespaceLen < 10 ||
                (retryModal.msg?.provider_acceptance_state === 'uncertain' && !ackDuplicateRisk)
              }
              onClick={() =>
                retryMutation.mutate({
                  id: retryModal.msg.id,
                  reason: retryReason,
                  duplicateRiskAcknowledged: ackDuplicateRisk,
                })
              }
            >
              Send Retry
            </Button>
          </>
        }
      >
        {retryModal.msg && (
          <div className="space-y-4 text-sm">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1 text-slate-700">
              <div>
                <strong>Message:</strong>{' '}
                {retryModal.msg.message_type_name || getMessageTypeLabel(retryModal.msg.message_type, messageTypeMap)}
              </div>
              <div>
                <strong>Channel:</strong> {getChannelLabel(retryModal.msg.channel)} ·{' '}
                <strong>Recipient:</strong> <span className="font-mono">{retryModal.msg.recipient_address_masked}</span>
              </div>
              <div>
                <strong>Manual retries used:</strong> {Number(retryModal.msg.group_manual_retry_count || 0)} of 3 allowed
              </div>
              <p className="text-slate-500 pt-1">
                Before queuing, the system automatically checks current Delivery Rules and Customer Consent.
              </p>
            </div>

            {retryModal.msg.provider_acceptance_state === 'uncertain' && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ackDuplicateRisk}
                  onChange={(e) => setAckDuplicateRisk(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong>Provider response timed out:</strong> The earlier send may have reached the provider without sending back a receipt. Confirm that you accept the possibility of a duplicate message if the earlier attempt succeeded.
                </span>
              </label>
            )}

            <Textarea
              label="Reason for Manual Retry (minimum 10 characters)"
              required
              value={retryReason}
              onChange={(e) => setRetryReason(e.target.value)}
              hint={`${nonWhitespaceLen} / 10 non-whitespace characters entered`}
              error={
                retryReason.length > 0 && nonWhitespaceLen < 10
                  ? 'Please enter at least 10 characters explaining why you are retrying.'
                  : null
              }
              placeholder="e.g. Customer confirmed phone is now reachable and asked to resend booking update."
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}
