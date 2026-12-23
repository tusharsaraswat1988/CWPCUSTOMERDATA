import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import {
  Button,
  Card,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';

export default function CommInboxTab({ scopeBuId, scopeCityId }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [selectedConvId, setSelectedConvId] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [replyText, setReplyText] = useState('');
  const [replyDirection, setReplyDirection] = useState('outbound');

  const convsQuery = useQuery({
    queryKey: ['comm-inbox', scopeBuId, scopeCityId, statusFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (scopeBuId) qs.set('businessUnitId', scopeBuId);
      if (scopeCityId) qs.set('cityId', scopeCityId);
      if (statusFilter) qs.set('status', statusFilter);
      return restRequest(`/api/v1/communications/inbox/conversations?${qs.toString()}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: ['comm-inbox-detail', selectedConvId, scopeBuId, scopeCityId],
    queryFn: () => restRequest(`/api/v1/communications/inbox/conversations/${encodeURIComponent(selectedConvId)}`),
    enabled: Boolean(selectedConvId),
  });

  const updateStatusMutation = useMutation({
    mutationFn: ({ id, status, assignedToUsername }) =>
      restRequest(`/api/v1/communications/inbox/conversations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { status, assignedToUsername },
      }),
    onSuccess: () => {
      toast.success('Conversation updated.');
      queryClient.invalidateQueries({ queryKey: ['comm-inbox'] });
      queryClient.invalidateQueries({ queryKey: ['comm-inbox-detail'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update conversation.'),
  });

  const sendMessageMutation = useMutation({
    mutationFn: ({ id, bodyText, direction }) =>
      restRequest(`/api/v1/communications/inbox/conversations/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        body: { bodyText, direction },
      }),
    onSuccess: () => {
      toast.success('Message added to thread.');
      setReplyText('');
      queryClient.invalidateQueries({ queryKey: ['comm-inbox'] });
      queryClient.invalidateQueries({ queryKey: ['comm-inbox-detail'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to add message.'),
  });

  const conversations = convsQuery.data?.conversations || [];
  const detail = detailQuery.data || null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Card
        title="Unified Inbox"
        subtitle="BU/City-isolated customer conversations"
        className="lg:col-span-1"
      >
        <div className="mb-3">
          <Select
            label="Filter Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: '', label: 'All Statuses' },
              { value: 'open', label: 'Open' },
              { value: 'assigned', label: 'Assigned' },
              { value: 'pending_customer', label: 'Pending Customer' },
              { value: 'resolved', label: 'Resolved' },
              { value: 'closed', label: 'Closed' },
            ]}
          />
        </div>

        {convsQuery.isLoading ? (
          <p className="text-xs text-slate-500 py-6 text-center">Loading conversations...</p>
        ) : conversations.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">No conversations in current BU/City scope.</p>
        ) : (
          <div className="space-y-2">
            {conversations.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedConvId(c.id)}
                className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                  selectedConvId === c.id
                    ? 'border-blue-500 bg-blue-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900 truncate">
                    {c.customer_name || c.external_address_masked}
                  </span>
                  <StatusBadge label={c.channel.toUpperCase()} tone="cyan" />
                </div>
                <div className="text-xs text-slate-500 mt-1 truncate">{c.last_message_preview || 'No messages yet'}</div>
                <div className="flex items-center justify-between mt-2">
                  <StatusBadge label={c.status} tone={c.status === 'resolved' ? 'success' : 'info'} />
                  <span className="text-[11px] font-mono text-slate-400">{formatIstDateTime(c.last_message_at)}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>

      <Card
        title={detail?.conversation ? `${detail.conversation.customer_name || detail.conversation.external_address_masked}` : 'Conversation Details'}
        subtitle={detail?.conversation ? `${detail.conversation.channel.toUpperCase()} · ${detail.conversation.business_unit_name || ''} ${detail.conversation.city_name ? `/ ${detail.conversation.city_name}` : ''}` : 'Select a conversation thread on the left'}
        className="lg:col-span-2"
        actions={
          detail?.conversation && (
            <div className="flex items-center gap-2">
              <Select
                aria-label="Conversation status"
                value={detail.conversation.status}
                onChange={(e) =>
                  updateStatusMutation.mutate({ id: detail.conversation.id, status: e.target.value })
                }
                options={[
                  { value: 'open', label: 'Open' },
                  { value: 'assigned', label: 'Assigned' },
                  { value: 'pending_customer', label: 'Pending Customer' },
                  { value: 'resolved', label: 'Resolved' },
                  { value: 'closed', label: 'Closed' },
                ]}
              />
            </div>
          )
        }
      >
        {!selectedConvId ? (
          <div className="py-12 text-center text-sm text-slate-500">Select a conversation to view history and reply.</div>
        ) : detailQuery.isLoading ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading thread...</div>
        ) : detail?.conversation ? (
          <div className="space-y-4">
            <div className="space-y-2.5 max-h-80 overflow-y-auto p-3 rounded-xl bg-slate-50 border border-slate-200">
              {(detail.messages || []).map((m) => (
                <div
                  key={m.id}
                  className={`p-3 rounded-xl text-sm border ${
                    m.direction === 'inbound'
                      ? 'bg-white border-slate-200'
                      : m.direction === 'internal_note'
                        ? 'bg-amber-50 border-amber-200'
                        : 'bg-blue-50 border-blue-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                    <span className="font-semibold text-slate-800">{m.sender_label || m.sender_type} ({m.direction})</span>
                    <span className="font-mono">{formatIstDateTime(m.created_at)}</span>
                  </div>
                  <p className="text-slate-800 whitespace-pre-wrap">{m.body_text}</p>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <Select
                label="Message Type"
                value={replyDirection}
                onChange={(e) => setReplyDirection(e.target.value)}
                options={[
                  { value: 'outbound', label: 'Outbound Reply' },
                  { value: 'internal_note', label: 'Internal Note' },
                ]}
              />
              <Textarea
                label="Message"
                rows={3}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Write a reply or internal note..."
              />
              <Button
                variant="primary"
                icon="schedule_send"
                disabled={!replyText.trim()}
                loading={sendMessageMutation.isPending}
                onClick={() =>
                  sendMessageMutation.mutate({
                    id: detail.conversation.id,
                    bodyText: replyText,
                    direction: replyDirection,
                  })
                }
              >
                Send to Thread
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
