import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  IssueCountIndicator,
  IssueIndicator,
  KpiCard,
  StatusBadge,
} from '../../components/ui';
import {
  getChannelLabel,
  getDeliveryStatusMeta,
  getMessageTypeLabel,
  getTemplateApprovalBreakdown,
} from './commLabels';

function computeChannelHealth(row) {
  const total = Number(row?.total || 0);
  const failed = Number(row?.failed || 0) + Number(row?.dead_letter || 0);
  const unconfirmed = Number(row?.receipt_unconfirmed || 0);
  if (total === 0) return { label: 'No Activity', tone: 'neutral' };
  if (failed > 0) return { label: 'Attention Needed', tone: 'danger' };
  if (unconfirmed > 0) return { label: 'Pending Confirmation', tone: 'warning' };
  return { label: 'Healthy', tone: 'success' };
}

export default function CommOverviewTab({
  scopeBuId,
  scopeCityId,
  dashboardData,
  dashboardLoading,
  canReadLogs,
  canReadTemplates,
  onNavigateWorkspace,
  onOpenSettingsSection,
  onOpenFailedActivity,
}) {
  const totals = dashboardData?.stats?.totals || {};
  const byChannel = dashboardData?.stats?.byChannel || [];
  const environment = dashboardData?.environment || null;
  const securityState = dashboardData?.securityState || null;

  const recentMessagesQuery = useQuery({
    queryKey: ['comm-overview-recent', scopeBuId, scopeCityId],
    queryFn: () => {
      const qs = new URLSearchParams({ limit: '8', offset: '0' });
      if (scopeBuId) qs.set('businessUnitId', scopeBuId);
      if (scopeCityId) qs.set('cityId', scopeCityId);
      return restRequest(`/api/v1/communications/messages?${qs.toString()}`);
    },
    enabled: canReadLogs,
  });

  const templatesQuery = useQuery({
    queryKey: ['comm-templates-overview'],
    queryFn: () => restRequest('/api/v1/communications/templates'),
    enabled: canReadTemplates,
  });

  const totalProcessed = Number(totals.total || 0);
  const awaitingDelivery =
    Number(totals.queued || 0) +
    Number(totals.claimed || 0) +
    Number(totals.provider_accepted || 0) +
    Number(totals.submitted || 0);
  const deliveredCount = Number(totals.delivered || 0) + Number(totals.read || 0);
  const failedAttentionCount = Number(totals.failed || 0) + Number(totals.dead_letter || 0);
  const unconfirmedCount = Number(totals.receipt_unconfirmed || 0);
  const suppressedCount = Number(totals.suppressed || 0);

  const recentMessages = useMemo(() => {
    const list = recentMessagesQuery.data?.messages || [];
    const prioritized = [
      ...list.filter((m) => m.status === 'failed' || m.status === 'dead_letter' || m.status === 'receipt_unconfirmed'),
      ...list.filter((m) => m.status !== 'failed' && m.status !== 'dead_letter' && m.status !== 'receipt_unconfirmed'),
    ];
    return prioritized.slice(0, 6);
  }, [recentMessagesQuery.data]);

  const templateAttention = useMemo(() => {
    const templates = templatesQuery.data?.templates || [];
    let pendingInternal = 0;
    let pendingExternal = 0;
    for (const t of templates) {
      const b = getTemplateApprovalBreakdown(t, environment);
      if (t.approval_status === 'pending_approval' || t.approval_status === 'draft') {
        pendingInternal += 1;
      }
      if (
        (t.channel === 'whatsapp' && b.whatsapp.label === 'External Approval Pending') ||
        (t.channel === 'sms' && b.dlt.label === 'External Approval Pending')
      ) {
        pendingExternal += 1;
      }
    }
    return { total: templates.length, pendingInternal, pendingExternal };
  }, [templatesQuery.data, environment]);

  const providerAttention = useMemo(() => {
    if (!environment) return [];
    const issues = [];
    if (securityState?.otp_emergency_shutdown) {
      issues.push({
        id: 'otp-shutdown',
        tone: 'danger',
        title: 'OTP Emergency Protection is Active',
        description: 'All new verification code requests are temporarily paused.',
        actionLabel: 'Review OTP Settings',
        onClick: () => onOpenSettingsSection('otp_security'),
      });
    }
    const allLiveOff =
      !environment.whatsapp?.liveEnabled &&
      !environment.sms?.liveEnabled &&
      !environment.email?.liveEnabled;
    if (allLiveOff) {
      issues.push({
        id: 'sandbox-mode',
        tone: 'info',
        title: 'Test Mode Active (Live Sending Disabled)',
        description: 'WhatsApp, SMS, and Email are safely running in test mode with no live customer sends.',
        actionLabel: 'View Provider Setup',
        onClick: () => onOpenSettingsSection('providers'),
      });
    } else {
      if (environment.whatsapp?.liveEnabled && !environment.whatsapp?.accessTokenConfigured) {
        issues.push({
          id: 'wa-missing',
          tone: 'warning',
          title: 'WhatsApp Live Configuration Incomplete',
          description: 'Live WhatsApp is enabled, but required provider credentials are missing.',
          actionLabel: 'Check Setup',
          onClick: () => onOpenSettingsSection('providers'),
        });
      }
      if (environment.sms?.liveEnabled && (!environment.sms?.senderIdConfigured || !environment.sms?.dltEntityIdConfigured)) {
        issues.push({
          id: 'sms-missing',
          tone: 'warning',
          title: 'SMS DLT Configuration Incomplete',
          description: 'Sender ID or Indian DLT entity registration is missing for live SMS.',
          actionLabel: 'Check Setup',
          onClick: () => onOpenSettingsSection('providers'),
        });
      }
      if (environment.email?.liveEnabled && (!environment.email?.apiKeyConfigured || !environment.email?.fromEmailConfigured)) {
        issues.push({
          id: 'email-missing',
          tone: 'warning',
          title: 'Email Sender Configuration Incomplete',
          description: 'Sender address or provider connection is missing for live emails.',
          actionLabel: 'Check Setup',
          onClick: () => onOpenSettingsSection('providers'),
        });
      }
    }
    return issues;
  }, [environment, securityState, onOpenSettingsSection]);

  const channelRows = useMemo(() => {
    const byKey = new Map(byChannel.map((r) => [String(r.channel).toLowerCase(), r]));
    return ['whatsapp', 'sms', 'email'].map((ch) => {
      const r = byKey.get(ch) || {};
      return {
        channel: ch,
        total: Number(r.total || 0),
        awaiting:
          Number(r.queued || 0) +
          Number(r.provider_accepted || 0) +
          Number(r.submitted || 0),
        delivered: Number(r.delivered || 0),
        unconfirmed: Number(r.receipt_unconfirmed || 0),
        failed: Number(r.failed || 0) + Number(r.dead_letter || 0),
        suppressed: Number(r.suppressed || 0),
      };
    });
  }, [byChannel]);

  return (
    <div className="space-y-5">
      {securityState?.otp_emergency_shutdown && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900"
        >
          <div className="space-y-0.5">
            <div className="text-sm font-semibold">OTP Emergency Protection is Active</div>
            <p className="text-xs text-rose-800">
              Verification code requests are blocked until an authorized administrator resumes the service.
            </p>
          </div>
          <Button size="sm" variant="danger" onClick={() => onOpenSettingsSection('otp_security')}>
            Manage OTP Protection
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <KpiCard
          label="Messages Processed"
          value={totalProcessed}
          hint={suppressedCount > 0 ? `${suppressedCount} skipped by rules or opt-out` : 'All eligible events in scope'}
          icon="inbox"
          tone="cyan"
        />
        <KpiCard
          label="Awaiting Delivery"
          value={awaitingDelivery}
          hint="Queued or with provider awaiting confirmation"
          icon="schedule"
          tone="blue"
        />
        <KpiCard
          label="Successfully Delivered"
          value={deliveredCount}
          hint="Confirmed delivered to recipients"
          icon="verified"
          tone="emerald"
        />
        <KpiCard
          label="Failed — Needs Attention"
          value={failedAttentionCount}
          hint="Review failures and retry where eligible"
          icon="error"
          tone="rose"
        />
        <KpiCard
          label="Delivery Not Confirmed"
          value={unconfirmedCount}
          hint="Sent to provider without final receipt"
          icon="pending_actions"
          tone="amber"
        />
      </div>

      {!dashboardLoading && totalProcessed === 0 ? (
        <Card
          title="Communication Health"
          subtitle="Track message delivery across WhatsApp, SMS, and Email once customer events run."
        >
          <EmptyState
            icon="notifications_active"
            title="No communication activity yet"
            description="Communication activity will appear here automatically after the system processes eligible booking, payment, work assignment, or OTP events."
            actionLabel="Review Delivery Channels"
            onAction={() => onOpenSettingsSection('routing')}
          />
        </Card>
      ) : (
        <Card
          title="Channel-Wise Delivery Health"
          subtitle="Independent delivery outcomes across WhatsApp, SMS, and Email."
          actions={
            failedAttentionCount > 0 && canReadLogs ? (
              <Button size="sm" variant="secondary" icon="error" onClick={onOpenFailedActivity}>
                Review Failed ({failedAttentionCount})
              </Button>
            ) : null
          }
        >
          <DataTable
            ariaLabel="Channel-wise delivery health"
            loading={dashboardLoading}
            rows={channelRows}
            keyField="channel"
            hidePagination
            columns={[
              {
                key: 'channel',
                label: 'Channel',
                render: (r) => <span className="font-semibold text-slate-900">{getChannelLabel(r.channel)}</span>,
              },
              {
                key: 'health',
                label: 'Health',
                render: (r) => {
                  const h = computeChannelHealth(r);
                  return <StatusBadge label={h.label} tone={h.tone} dot />;
                },
              },
              { key: 'total', label: 'Processed' },
              { key: 'awaiting', label: 'Awaiting Delivery' },
              { key: 'delivered', label: 'Delivered' },
              { key: 'unconfirmed', label: 'Not Confirmed' },
              { key: 'failed', label: 'Failed' },
              { key: 'suppressed', label: 'Suppressed' },
            ]}
          />
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {canReadLogs && (
          <Card
            title="Recent Important Activity"
            subtitle="Latest notifications and exceptions requiring review"
            className="lg:col-span-2"
            actions={
              <Button size="sm" variant="secondary" onClick={() => onNavigateWorkspace('activity')}>
                Open Delivery Activity
              </Button>
            }
          >
            {recentMessagesQuery.isLoading ? (
              <p className="text-xs text-slate-500 py-6 text-center">Loading recent activity...</p>
            ) : recentMessages.length === 0 ? (
              <EmptyState
                icon="schedule_send"
                title="No recent dispatches"
                description="Notifications sent for bookings, invoices, or work updates will appear here."
              />
            ) : (
              <div className="divide-y divide-slate-100">
                {recentMessages.map((msg) => {
                  const st = getDeliveryStatusMeta(msg.status);
                  return (
                    <div key={msg.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">
                            {msg.message_type_name || getMessageTypeLabel(msg.message_type)}
                          </span>
                          <span className="text-xs text-slate-500">· {getChannelLabel(msg.channel)}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Recipient: <span className="font-mono text-slate-700">{msg.recipient_address_masked}</span>
                          {msg.business_unit_name ? ` · ${msg.business_unit_name}` : ''}
                          {msg.city_name ? ` / ${msg.city_name}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <StatusBadge label={st.label} tone={st.tone} dot />
                        <span className="text-xs text-slate-400 hidden sm:inline">
                          {formatIstDateTime(msg.created_at)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        <Card
          title="Approvals & Configuration Attention"
          subtitle="Items that affect live message readiness"
          className={canReadLogs ? 'lg:col-span-1' : 'lg:col-span-3'}
        >
          <div className="space-y-3">
            {canReadTemplates && (
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">Template Approvals</span>
                  {templateAttention.pendingInternal > 0 ? (
                    <IssueCountIndicator
                      count={templateAttention.pendingInternal}
                      singular="internal pending"
                      plural="internal pending"
                      tone="warning"
                      size="sm"
                    />
                  ) : templateAttention.pendingExternal > 0 ? (
                    <IssueCountIndicator
                      count={templateAttention.pendingExternal}
                      singular="external pending"
                      plural="external pending"
                      tone="warning"
                      size="sm"
                    />
                  ) : (
                    <IssueIndicator label="Internally approved" tone="success" size="sm" />
                  )}
                </div>
                <p className="text-xs text-slate-600">
                  {templateAttention.pendingExternal > 0
                    ? `${templateAttention.pendingExternal} WhatsApp or SMS templates are awaiting external provider / Indian DLT approval before live dispatch.`
                    : `${templateAttention.total} templates configured. Review internal and external approvals in Settings.`}
                </p>
                <Button size="xs" variant="secondary" onClick={() => onOpenSettingsSection('templates')}>
                  Manage Templates
                </Button>
              </div>
            )}

            {providerAttention.map((item) => (
              <div key={item.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">{item.title}</span>
                  <IssueIndicator
                    label={item.tone === 'danger' ? 'Blocked' : item.tone === 'warning' ? 'Action needed' : 'Test mode'}
                    tone={item.tone}
                    size="sm"
                  />
                </div>
                <p className="text-xs text-slate-600">{item.description}</p>
                <Button size="xs" variant="secondary" onClick={item.onClick}>
                  {item.actionLabel}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
