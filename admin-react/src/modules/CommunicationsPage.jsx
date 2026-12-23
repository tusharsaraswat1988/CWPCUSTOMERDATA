import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/authContext';
import { restRequest } from '../lib/apiClient';
import { useBusinessUnitsQuery, useCitiesQuery } from '../lib/referenceQueries';
import {
  Button,
  Card,
  DataTable,
  KpiCard,
  Select,
  StatusBadge,
  Tabs,
  useToast,
} from '../components/ui';
import { DatabaseUnavailableCard, PersistenceStatusPill } from '../components/OperationalStatePanel';
import CommRoutingTab from './communications/CommRoutingTab';
import CommLogsTab from './communications/CommLogsTab';
import CommTemplatesTab from './communications/CommTemplatesTab';
import CommConsentTab from './communications/CommConsentTab';
import CommInboxTab from './communications/CommInboxTab';
import CommOtpSecurityTab from './communications/CommOtpSecurityTab';

export default function CommunicationsPage() {
  const { user, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState('dashboard');
  const [scopeBuId, setScopeBuId] = useState('');
  const [scopeCityId, setScopeCityId] = useState('');

  const canReadDashboard = hasPermission('comm.dashboard.read');
  const canReadRouting = hasPermission('comm.routing.read');
  const canWriteRouting = Boolean(user?.isSuperadmin || hasPermission('comm.routing.write'));
  const canReadLogs = hasPermission('comm.logs.read');
  const canManualRetry = hasPermission('comm.retry.execute');
  const canReadTemplates = hasPermission('comm.templates.read');
  const canWriteTemplates = Boolean(user?.isSuperadmin || hasPermission('comm.templates.write'));
  const canReadConsent = hasPermission('comm.consent.read');
  const canReadInbox = hasPermission('comm.inbox.read');
  const canReadOtpSecurity = hasPermission('comm.otp.security.read');
  const canManageOtpSecurity = Boolean(user?.isSuperadmin || hasPermission('comm.otp.security.manage'));
  const canManageWorker = Boolean(user?.isSuperadmin || hasPermission('comm.worker.manage'));

  const buQuery = useBusinessUnitsQuery();
  const citiesQuery = useCitiesQuery({ businessUnitId: scopeBuId });
  const businessUnits = useMemo(() => buQuery.data?.businessUnits || [], [buQuery.data]);
  const cities = useMemo(() => citiesQuery.data?.cities || [], [citiesQuery.data]);

  const dashboardQuery = useQuery({
    queryKey: ['comm-dashboard', scopeBuId, scopeCityId],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (scopeBuId) qs.set('businessUnitId', scopeBuId);
      if (scopeCityId) qs.set('cityId', scopeCityId);
      return restRequest(`/api/v1/communications/dashboard?${qs.toString()}`);
    },
    enabled: canReadDashboard,
  });

  const runWorkerMutation = useMutation({
    mutationFn: () => restRequest('/api/v1/communications/worker/run-once', { method: 'POST', body: {} }),
    onSuccess: (data) => {
      const claimed = data?.workerResult?.claimedCount ?? 0;
      const checked = data?.receiptResult?.checkedCount ?? 0;
      toast.success(`Worker cycle completed (${claimed} claimed, ${checked} receipt checks).`);
      queryClient.invalidateQueries({ queryKey: ['comm-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['comm-messages'] });
    },
    onError: (err) => toast.error(err?.message || 'Worker trigger failed.'),
  });

  if (dashboardQuery.isError && dashboardQuery.error?.status === 503) {
    return <DatabaseUnavailableCard title="Communication Center Unavailable" onRetry={() => dashboardQuery.refetch()} />;
  }

  const totals = dashboardQuery.data?.stats?.totals || {};
  const byChannel = dashboardQuery.data?.stats?.byChannel || [];
  const envSummary = dashboardQuery.data?.environment || null;

  const tabs = [
    ...(canReadDashboard ? [{ id: 'dashboard', label: 'Dashboard', icon: 'dashboard' }] : []),
    ...(canReadRouting ? [{ id: 'routing', label: 'Routing Matrix', icon: 'alt_route' }] : []),
    ...(canReadLogs ? [{ id: 'logs', label: 'Message Logs & Retry', icon: 'list_alt' }] : []),
    ...(canReadTemplates ? [{ id: 'templates', label: 'Templates', icon: 'description' }] : []),
    ...(canReadConsent ? [{ id: 'consent', label: 'Consent & Complaints', icon: 'verified_user' }] : []),
    ...(canReadInbox ? [{ id: 'inbox', label: 'Unified Inbox', icon: 'inbox' }] : []),
    ...(canReadOtpSecurity ? [{ id: 'otp_security', label: 'OTP Security', icon: 'security' }] : []),
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <div className="flex flex-wrap items-end gap-3">
          <PersistenceStatusPill persistenceMode={dashboardQuery.isError ? 'unavailable' : 'postgresql'} />
          <Select
            label="Business Unit Scope"
            value={scopeBuId}
            onChange={(e) => {
              setScopeBuId(e.target.value);
              setScopeCityId('');
            }}
            options={[
              { value: '', label: 'All Authorized Business Units' },
              ...businessUnits.map((bu) => ({ value: bu.id, label: `${bu.name} (${bu.code})` })),
            ]}
          />
          <Select
            label="City Scope"
            value={scopeCityId}
            onChange={(e) => setScopeCityId(e.target.value)}
            options={[
              { value: '', label: 'All Authorized Cities' },
              ...cities.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` })),
            ]}
          />
        </div>
        <div className="flex items-center gap-2">
          {canManageWorker && (
            <Button
              size="sm"
              variant="secondary"
              icon="play_arrow"
              loading={runWorkerMutation.isPending}
              onClick={() => runWorkerMutation.mutate()}
            >
              Run Worker Cycle
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            icon="refresh"
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ['comm-dashboard'] });
              queryClient.invalidateQueries({ queryKey: ['comm-messages'] });
              queryClient.invalidateQueries({ queryKey: ['comm-routing-rules'] });
            }}
          >
            Refresh
          </Button>
        </div>
      </div>

      <Tabs activeId={activeTab} onChange={setActiveTab} tabs={tabs} ariaLabel="Communication Center sections" />

      {activeTab === 'dashboard' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            <KpiCard label="Total Messages" value={totals.total ?? 0} icon="inbox" tone="cyan" />
            <KpiCard label="Queued" value={totals.queued ?? 0} icon="schedule" tone="blue" />
            <KpiCard label="Provider Accepted" value={totals.provider_accepted ?? 0} icon="task_alt" tone="blue" />
            <KpiCard label="Submitted" value={totals.submitted ?? 0} icon="schedule_send" tone="blue" />
            <KpiCard label="Delivered" value={totals.delivered ?? 0} icon="verified" tone="emerald" />
            <KpiCard label="Failed" value={totals.failed ?? 0} icon="error" tone="rose" />
            <KpiCard label="Dead Letter" value={totals.dead_letter ?? 0} icon="warning" tone="rose" />
            <KpiCard label="Suppressed" value={totals.suppressed ?? 0} icon="pause_circle" tone="amber" />
            <KpiCard label="Unconfirmed Receipts" value={totals.receipt_unconfirmed ?? 0} icon="pending_actions" tone="amber" />
          </div>

          <Card title="Channel-Wise Delivery Statistics" subtitle="Independent channel outcomes under COMM-D21 Universal Parallel Delivery">
            <DataTable
              ariaLabel="Channel statistics"
              loading={dashboardQuery.isLoading}
              rows={byChannel}
              keyField="channel"
              hidePagination
              emptyTitle="No dispatches recorded in this scope yet."
              columns={[
                { key: 'channel', label: 'Channel', render: (r) => <StatusBadge label={String(r.channel).toUpperCase()} tone="cyan" /> },
                { key: 'total', label: 'Total' },
                { key: 'queued', label: 'Queued' },
                { key: 'provider_accepted', label: 'Accepted' },
                { key: 'submitted', label: 'Submitted' },
                { key: 'delivered', label: 'Delivered' },
                { key: 'failed', label: 'Failed' },
                { key: 'dead_letter', label: 'Dead Letter' },
                { key: 'suppressed', label: 'Suppressed' },
                { key: 'receipt_unconfirmed', label: 'Unconfirmed' },
              ]}
            />
          </Card>

          {envSummary && (
            <Card title="Runtime Adapter & Safety Posture" subtitle="Sanitized environment state — secrets and live credentials are never exposed">
              <div className="flex flex-wrap gap-2">
                <StatusBadge label={`Engine: ${envSummary.core?.engineEnabled ? 'ENABLED' : 'DISABLED'}`} tone={envSummary.core?.engineEnabled ? 'success' : 'neutral'} dot />
                <StatusBadge label={`Mock Mode: ${envSummary.core?.mockMode ? 'ON' : 'OFF'}`} tone={envSummary.core?.mockMode ? 'info' : 'warning'} dot />
                <StatusBadge label={`Email Live: ${envSummary.email?.liveEnabled ? 'ON' : 'DISABLED'}`} tone={envSummary.email?.liveEnabled ? 'warning' : 'success'} />
                <StatusBadge label={`WhatsApp Live: ${envSummary.whatsapp?.liveEnabled ? 'ON' : 'DISABLED'}`} tone={envSummary.whatsapp?.liveEnabled ? 'warning' : 'success'} />
                <StatusBadge label={`SMS Live: ${envSummary.sms?.liveEnabled ? 'ON' : 'DISABLED'}`} tone={envSummary.sms?.liveEnabled ? 'warning' : 'success'} />
                <StatusBadge label="Email Open Tracking: OFF (COMM-D24)" tone="cyan" />
              </div>
            </Card>
          )}
        </div>
      )}

      {activeTab === 'routing' && (
        <CommRoutingTab
          scopeBuId={scopeBuId}
          scopeCityId={scopeCityId}
          businessUnits={businessUnits}
          cities={cities}
          canWriteRouting={canWriteRouting}
        />
      )}

      {activeTab === 'logs' && (
        <CommLogsTab
          scopeBuId={scopeBuId}
          scopeCityId={scopeCityId}
          canManualRetry={canManualRetry}
        />
      )}

      {activeTab === 'templates' && <CommTemplatesTab canWriteTemplates={canWriteTemplates} />}

      {activeTab === 'consent' && (
        <CommConsentTab
          scopeBuId={scopeBuId}
          scopeCityId={scopeCityId}
          businessUnits={businessUnits}
          cities={cities}
        />
      )}

      {activeTab === 'inbox' && <CommInboxTab scopeBuId={scopeBuId} scopeCityId={scopeCityId} />}

      {activeTab === 'otp_security' && <CommOtpSecurityTab canManageOtpSecurity={canManageOtpSecurity} />}
    </div>
  );
}
