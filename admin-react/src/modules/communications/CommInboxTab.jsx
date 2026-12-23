import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';
import {
  formatConversationSender,
  getChannelLabel,
  getConversationStatusMeta,
} from './commLabels';

export default function CommInboxTab({ scopeBuId, scopeCityId, canWriteInbox = true }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [selectedConvId, setSelectedConvId] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [replyText, setReplyText] = useState('');
  const [replyDirection, setReplyDirection] = useState('outbound');

  const convsQuery = useQuery({
    queryKey: ['comm-inbox', scopeBuId, scopeCityId, statusFilter, channelFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (scopeBuId) qs.set('businessUnitId', scopeBuId);
      if (scopeCityId) qs.set('cityId', scopeCityId);
      if (statusFilter) qs.set('status', statusFilter);
      if (channelFilter) qs.set('channel', channelFilter);
      return restRequest(`/api/v1/communications/inbox/conversations?${qs.toString()}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: ['comm-inbox-detail', selectedConvId, scopeBuId, scopeCityId],
    queryFn: () =>
      restRequest(`/api/v1/communications/inbox/conversations/${encodeURIComponent(selectedConvId)}`),
    enabled: Boolean(selectedConvId),
  });

  const updateStatusMutation = useMutation({
    mutationFn: ({ id, status, assignedToUsername }) =>
      restRequest(`/api/v1/communications/inbox/conversations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { status, assignedToUsername },
      }),
    onSuccess: () => {
      toast.success('Conversation status updated.');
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
      toast.success(
        replyDirection === 'internal_note' ? 'Internal note added to thread.' : 'Reply added to conversation.'
      );
      setReplyText('');
      queryClient.invalidateQueries({ queryKey: ['comm-inbox'] });
      queryClient.invalidateQueries({ queryKey: ['comm-inbox-detail'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to send message.'),
  });

  const conversations = useMemo(() => {
    const raw = convsQuery.data?.conversations || [];
    const q = searchTerm.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((c) => {
      const name = String(c.customer_name || '').toLowerCase();
      const contact = String(c.external_address_masked || '').toLowerCase();
      const preview = String(c.last_message_preview || '').toLowerCase();
      return name.includes(q) || contact.includes(q) || preview.includes(q);
    });
  }, [convsQuery.data, searchTerm]);

  const detail = detailQuery.data || null;
  const activeConv = detail?.conversation || null;
  const activeStatusMeta = activeConv ? getConversationStatusMeta(activeConv.status) : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <Card
        title="Customer Conversations"
        subtitle="Select a thread to review message history and send an authorized reply."
        className="lg:col-span-5 xl:col-span-4"
      >
        <div className="space-y-3 mb-4">
          <Input
            label="Search Customer or Contact"
            leadingIcon="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Name, masked phone, or message..."
          />
          <div className="grid grid-cols-2 gap-2.5">
            <Select
              label="Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              options={[
                { value: '', label: 'All Statuses' },
                { value: 'open', label: 'Open' },
                { value: 'assigned', label: 'Assigned' },
                { value: 'pending_customer', label: 'Waiting on Customer' },
                { value: 'resolved', label: 'Resolved' },
                { value: 'closed', label: 'Closed' },
              ]}
            />
            <Select
              label="Channel"
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              options={[
                { value: '', label: 'All Channels' },
                { value: 'whatsapp', label: 'WhatsApp' },
                { value: 'sms', label: 'SMS' },
                { value: 'email', label: 'Email' },
              ]}
            />
          </div>
        </div>

        {convsQuery.isLoading ? (
          <p className="text-xs text-slate-500 py-8 text-center">Loading conversations...</p>
        ) : conversations.length === 0 ? (
          <EmptyState
            icon="inbox"
            title="No conversations in this scope"
            description="Customer replies and ongoing message threads for the selected Business Unit and City will appear here."
          />
        ) : (
          <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
            {conversations.map((c) => {
              const st = getConversationStatusMeta(c.status);
              const isSelected = selectedConvId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedConvId(c.id)}
                  className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50/60'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-900 truncate">
                        {c.customer_name || 'Customer'}
                      </div>
                      <div className="text-xs font-mono text-slate-500 mt-0.5 truncate">
                        {c.external_address_masked}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {Number(c.unread_count || 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-bold">
                          {c.unread_count}
                        </span>
                      )}
                      <StatusBadge label={getChannelLabel(c.channel)} tone="cyan" />
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 mt-2 truncate">
                    {c.last_message_preview || 'No messages yet'}
                  </p>
                  <div className="flex items-center justify-between gap-2 mt-2.5">
                    <StatusBadge label={st.label} tone={st.tone} dot />
                    <span className="text-[11px] text-slate-400">
                      {formatIstDateTime(c.last_message_at)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      <Card
        title={activeConv ? activeConv.customer_name || 'Customer Conversation' : 'Conversation History'}
        subtitle={
          activeConv
            ? `${getChannelLabel(activeConv.channel)} · ${activeConv.external_address_masked}${
                activeConv.business_unit_name ? ` · ${activeConv.business_unit_name}` : ''
              }${activeConv.city_name ? ` / ${activeConv.city_name}` : ''}`
            : 'Choose a customer conversation from the list to view full history and respond.'
        }
        className="lg:col-span-7 xl:col-span-8"
        actions={
          activeConv && (
            <div className="flex items-center gap-2">
              {canWriteInbox ? (
                <Select
                  aria-label="Conversation status"
                  value={activeConv.status}
                  onChange={(e) =>
                    updateStatusMutation.mutate({ id: activeConv.id, status: e.target.value })
                  }
                  options={[
                    { value: 'open', label: 'Open' },
                    { value: 'assigned', label: 'Assigned' },
                    { value: 'pending_customer', label: 'Waiting on Customer' },
                    { value: 'resolved', label: 'Resolved' },
                    { value: 'closed', label: 'Closed' },
                  ]}
                />
              ) : (
                <StatusBadge label={activeStatusMeta.label} tone={activeStatusMeta.tone} dot />
              )}
            </div>
          )
        }
      >
        {!selectedConvId ? (
          <div className="py-16">
            <EmptyState
              icon="contact_mail"
              title="No conversation selected"
              description="Select a thread on the left to read customer messages, check channel context, or send a reply."
            />
          </div>
        ) : detailQuery.isLoading ? (
          <div className="py-16 text-center text-sm text-slate-500">Loading conversation history...</div>
        ) : activeConv ? (
          <div className="space-y-4">
            <div className="space-y-3 max-h-[380px] overflow-y-auto p-4 rounded-2xl bg-slate-50 border border-slate-200">
              {(detail.messages || []).length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">No messages recorded in this thread yet.</p>
              ) : (
                (detail.messages || []).map((m) => {
                  const sender = formatConversationSender(m);
                  const bubbleClass =
                    sender.kind === 'inbound'
                      ? 'bg-white border-slate-200 mr-6'
                      : sender.kind === 'note'
                        ? 'bg-amber-50 border-amber-200 ml-6'
                        : 'bg-blue-50 border-blue-200 ml-6';
                  return (
                    <div key={m.id} className={`p-3.5 rounded-xl text-sm border ${bubbleClass}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mb-1.5">
                        <span className="font-semibold text-slate-800">{sender.label}</span>
                        <span>{formatIstDateTime(m.created_at)}</span>
                      </div>
                      <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">{m.body_text}</p>
                    </div>
                  );
                })
              )}
            </div>

            {canWriteInbox ? (
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/80">
                    <button
                      type="button"
                      onClick={() => setReplyDirection('outbound')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        replyDirection === 'outbound'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Customer Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyDirection('internal_note')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        replyDirection === 'internal_note'
                          ? 'bg-amber-100 text-amber-950 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Internal Team Note
                    </button>
                  </div>
                  <span className="text-xs text-slate-500">
                    {replyDirection === 'internal_note'
                      ? 'Only visible to internal staff — never sent to the customer.'
                      : `Sent via ${getChannelLabel(activeConv.channel)} to ${activeConv.external_address_masked}.`}
                  </span>
                </div>
                <Textarea
                  label={replyDirection === 'internal_note' ? 'Internal Note' : 'Reply Message'}
                  rows={3}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={
                    replyDirection === 'internal_note'
                      ? 'Add context for your team...'
                      : 'Write a clear reply for the customer...'
                  }
                />
                <div className="flex justify-end">
                  <Button
                    variant="primary"
                    icon="schedule_send"
                    disabled={!replyText.trim()}
                    loading={sendMessageMutation.isPending}
                    onClick={() =>
                      sendMessageMutation.mutate({
                        id: activeConv.id,
                        bodyText: replyText,
                        direction: replyDirection,
                      })
                    }
                  >
                    {replyDirection === 'internal_note' ? 'Save Internal Note' : 'Send Reply'}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                View-only access: your role can read conversation history, while replies require inbox write permission.
              </div>
            )}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
