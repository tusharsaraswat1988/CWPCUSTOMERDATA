import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../lib/authContext';
import { restRequest } from '../lib/apiClient';
import { useBusinessUnitsQuery, useCitiesQuery } from '../lib/referenceQueries';
import { Select, StatusBadge, Tabs } from '../components/ui';
import { DatabaseUnavailableCard } from '../components/OperationalStatePanel';
import CommOverviewTab from './communications/CommOverviewTab';
import CommInboxTab from './communications/CommInboxTab';
import CommLogsTab from './communications/CommLogsTab';
import CommSettingsWorkspace from './communications/CommSettingsWorkspace';

const WORKSPACE_META = {
  overview: {
    summary: 'See message health, pending deliveries, and configuration readiness at a glance.',
  },
  conversations: {
    summary: 'Read customer conversations and send authorized replies across WhatsApp, SMS, and Email.',
  },
  activity: {
    summary: 'Search individual deliveries, inspect failures, and retry eligible messages.',
  },
  settings: {
    summary: 'Manage channel routing, templates, customer consent, OTP protection, and provider setup.',
  },
};

function readInitialTabAndSection() {
  if (typeof window === 'undefined') return { tab: 'overview', section: 'routing' };
  const sp = new URLSearchParams(window.location.search);
  const rawTab = String(sp.get('tab') || '').toLowerCase();
  const rawSection = String(sp.get('section') || '').toLowerCase();

  // Support deep links cleanly
  if (rawTab === 'conversations' || rawTab === 'inbox') {
    return { tab: 'conversations', section: 'routing' };
  }
  if (rawTab === 'activity' || rawTab === 'logs') {
    return { tab: 'activity', section: 'routing' };
  }
  if (['routing', 'templates', 'consent', 'otp_security'].includes(rawTab)) {
    return { tab: 'settings', section: rawTab };
  }
  if (rawTab === 'settings') {
    return {
      tab: 'settings',
      section: ['routing', 'templates', 'consent', 'otp_security', 'providers', 'audit'].includes(rawSection)
        ? rawSection
        : 'routing',
    };
  }
  return { tab: 'overview', section: 'routing' };
}

export default function CommunicationsPage() {
  const { user, hasPermission } = useAuth();
  const initial = useMemo(() => readInitialTabAndSection(), []);

  const [activeWorkspace, setActiveWorkspace] = useState(initial.tab);
  const [settingsSection, setSettingsSection] = useState(initial.section);
  const [activityStatusPreset, setActivityStatusPreset] = useState('');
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
  const canWriteConsent = Boolean(user?.isSuperadmin || hasPermission('comm.consent.write'));
  const canReadInbox = hasPermission('comm.inbox.read');
  const canWriteInbox = Boolean(user?.isSuperadmin || hasPermission('comm.inbox.write'));
  const canReadOtpSecurity = hasPermission('comm.otp.security.read');
  const canManageOtpSecurity = Boolean(user?.isSuperadmin || hasPermission('comm.otp.security.manage'));
  const canManageWorker = Boolean(user?.isSuperadmin || hasPermission('comm.worker.manage'));

  const canOpenSettings =
    canReadRouting || canReadTemplates || canReadConsent || canReadOtpSecurity || canReadDashboard;

  const buQuery = useBusinessUnitsQuery();
  const citiesQuery = useCitiesQuery({ businessUnitId: scopeBuId });
  const businessUnits = useMemo(() => buQuery.data?.businessUnits || [], [buQuery.data]);
  const cities = useMemo(() => citiesQuery.data?.cities || [], [citiesQuery.data]);

  // Keep global scope valid for D-17 scoped roles
  const effectiveBuId = useMemo(() => {
    if (scopeBuId) return scopeBuId;
    if (!user?.isSuperadmin && businessUnits.length === 1) return businessUnits[0].id;
    return '';
  }, [scopeBuId, user?.isSuperadmin, businessUnits]);

  const effectiveCityId = useMemo(() => {
    if (scopeCityId) return scopeCityId;
    if (!user?.isSuperadmin && cities.length === 1) return cities[0].id;
    return '';
  }, [scopeCityId, user?.isSuperadmin, cities]);

  const dashboardQuery = useQuery({
    queryKey: ['comm-dashboard', effectiveBuId, effectiveCityId],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (effectiveBuId) qs.set('businessUnitId', effectiveBuId);
      if (effectiveCityId) qs.set('cityId', effectiveCityId);
      return restRequest(`/api/v1/communications/dashboard?${qs.toString()}`);
    },
    enabled: canReadDashboard,
  });

  const workspaces = useMemo(
    () => [
      ...(canReadDashboard ? [{ id: 'overview', label: 'Overview', icon: 'dashboard' }] : []),
      ...(canReadInbox ? [{ id: 'conversations', label: 'Conversations', icon: 'inbox' }] : []),
      ...(canReadLogs ? [{ id: 'activity', label: 'Delivery Activity', icon: 'list_alt' }] : []),
      ...(canOpenSettings ? [{ id: 'settings', label: 'Settings', icon: 'tune' }] : []),
    ],
    [canReadDashboard, canReadInbox, canReadLogs, canOpenSettings]
  );

  const resolvedWorkspace = useMemo(() => {
    if (workspaces.some((w) => w.id === activeWorkspace)) return activeWorkspace;
    return workspaces[0]?.id || 'overview';
  }, [workspaces, activeWorkspace]);

  // Sync URL query params for clean bookmarking/deep links without adding history spam
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('tab', resolvedWorkspace);
    if (resolvedWorkspace === 'settings') {
      url.searchParams.set('section', settingsSection);
    } else {
      url.searchParams.delete('section');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
  }, [resolvedWorkspace, settingsSection]);

  const openSettingsSection = useCallback((sectionId) => {
    setSettingsSection(sectionId);
    setActiveWorkspace('settings');
  }, []);

  const openFailedActivity = useCallback(() => {
    setActivityStatusPreset('failed');
    setActiveWorkspace('activity');
  }, []);

  if (dashboardQuery.isError && dashboardQuery.error?.status === 503) {
    return (
      <DatabaseUnavailableCard
        title="Communication Center Unavailable"
        onRetry={() => dashboardQuery.refetch()}
      />
    );
  }

  const envSummary = dashboardQuery.data?.environment || null;
  const activeBuName = businessUnits.find((b) => String(b.id) === String(effectiveBuId))?.name;
  const activeCityName = cities.find((c) => String(c.id) === String(effectiveCityId))?.name;

  return (
    <div className="space-y-5">
      {/* Consolidated Workspace Navigation + Single Global Scope Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            activeId={resolvedWorkspace}
            onChange={(id) => {
              if (id !== 'activity') setActivityStatusPreset('');
              setActiveWorkspace(id);
            }}
            tabs={workspaces}
            ariaLabel="Communication Center workspaces"
          />

          <div className="flex flex-wrap items-end gap-3">
            <Select
              label="Business Unit"
              value={effectiveBuId}
              disabled={!user?.isSuperadmin && businessUnits.length <= 1}
              onChange={(e) => {
                setScopeBuId(e.target.value);
                setScopeCityId('');
              }}
              options={[
                ...(user?.isSuperadmin || businessUnits.length > 1
                  ? [{ value: '', label: 'All Authorized Business Units' }]
                  : []),
                ...businessUnits.map((bu) => ({ value: bu.id, label: bu.name })),
              ]}
            />
            <Select
              label="City"
              value={effectiveCityId}
              disabled={!user?.isSuperadmin && cities.length <= 1}
              onChange={(e) => {
                const nextCityId = e.target.value;
                setScopeCityId(nextCityId);
                if (nextCityId && !effectiveBuId) {
                  const matched = cities.find((c) => String(c.id) === String(nextCityId));
                  if (matched?.business_unit_id) {
                    setScopeBuId(matched.business_unit_id);
                  }
                }
              }}
              options={[
                ...(user?.isSuperadmin || cities.length > 1
                  ? [{ value: '', label: 'All Authorized Cities' }]
                  : []),
                ...cities.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs text-slate-600">
          <span>{WORKSPACE_META[resolvedWorkspace]?.summary}</span>
          <StatusBadge
            label={
              activeCityName
                ? `Scope: ${activeBuName ? `${activeBuName} / ` : ''}${activeCityName}`
                : activeBuName
                  ? `Scope: ${activeBuName}`
                  : 'Scope: All Authorized Locations'
            }
            tone="neutral"
          />
        </div>
      </div>

      {resolvedWorkspace === 'overview' && (
        <CommOverviewTab
          scopeBuId={effectiveBuId}
          scopeCityId={effectiveCityId}
          dashboardData={dashboardQuery.data}
          dashboardLoading={dashboardQuery.isLoading}
          canReadLogs={canReadLogs}
          canReadTemplates={canReadTemplates}
          onNavigateWorkspace={setActiveWorkspace}
          onOpenSettingsSection={openSettingsSection}
          onOpenFailedActivity={openFailedActivity}
        />
      )}

      {resolvedWorkspace === 'conversations' && (
        <CommInboxTab
          scopeBuId={effectiveBuId}
          scopeCityId={effectiveCityId}
          canWriteInbox={canWriteInbox}
        />
      )}

      {resolvedWorkspace === 'activity' && (
        <CommLogsTab
          scopeBuId={effectiveBuId}
          scopeCityId={effectiveCityId}
          canManualRetry={canManualRetry}
          initialStatusFilter={activityStatusPreset}
        />
      )}

      {resolvedWorkspace === 'settings' && (
        <CommSettingsWorkspace
          activeSection={settingsSection}
          onSectionChange={setSettingsSection}
          scopeBuId={effectiveBuId}
          scopeCityId={effectiveCityId}
          businessUnits={businessUnits}
          cities={cities}
          environment={envSummary}
          permissions={{
            isSuperadmin: Boolean(user?.isSuperadmin),
            canReadDashboard,
            canReadRouting,
            canWriteRouting,
            canReadTemplates,
            canWriteTemplates,
            canReadConsent,
            canWriteConsent,
            canReadOtpSecurity,
            canManageOtpSecurity,
            canManageWorker,
          }}
        />
      )}
    </div>
  );
}
