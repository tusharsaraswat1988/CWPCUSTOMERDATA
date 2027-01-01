import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AppIcon,
  Button,
  ErrorBoundary,
  Tabs,
} from '../components/ui';
import {
  asArray,
  asObject,
  readAiUrlState,
  useAiQuery,
  writeAiUrlState,
} from './ai/aiHelpers';
import { AiOverviewPanel } from './ai/AiOverviewPanel';
import { AiApprovalsPanel } from './ai/AiApprovalsPanel';
import { AiActivityPanel } from './ai/AiActivityPanel';
import { AiFeatureRequestsPanel } from './ai/AiFeatureRequestsPanel';
import { AiConnectionsPanel } from './ai/AiConnectionsPanel';
import { AiCapabilitiesPanel } from './ai/AiCapabilitiesPanel';
import { AiOwnerSecurityPanel } from './ai/AiOwnerSecurityPanel';
import './ai/aiWorkspace.css';

const OPERATIONS_TABS = [
  { id: 'overview', label: 'Overview', icon: 'dashboard' },
  { id: 'approvals', label: 'Approvals', icon: 'assignment_turned_in' },
  { id: 'activity', label: 'Activity', icon: 'history' },
  { id: 'requirements', label: 'Feature Requests', icon: 'assignment' },
];

const SETTINGS_TABS = [
  { id: 'agents', label: 'Connections', icon: 'extension' },
  { id: 'capabilities', label: 'Capabilities & Permissions', icon: 'tune' },
  { id: 'security', label: 'Owner Security', icon: 'shield' },
];

const SETTINGS_TAB_IDS = new Set(SETTINGS_TABS.map((t) => t.id));

function AiWorkspaceContent() {
  const queryClient = useQueryClient();
  const initialUrl = useMemo(() => readAiUrlState(), []);

  const [activeTab, setActiveTab] = useState(initialUrl.tab);
  const [approvalStatusFilter, setApprovalStatusFilter] = useState(initialUrl.status || 'all');
  const [oauthAuthorizeMode, setOauthAuthorizeMode] = useState(initialUrl.oauthAuthorize);

  const securityQuery = useAiQuery('security', '/security');
  const overviewQuery = useAiQuery('overview', '/overview');
  const pendingCountQuery = useAiQuery('pending-count', '/approvals/pending-count', { refetchInterval: 30_000 });

  const security = asObject(securityQuery.data);
  const overview = asObject(overviewQuery.data);

  const pendingApprovalsBadge = useMemo(() => {
    const count = Number(pendingCountQuery.data?.pendingCount ?? 0);
    return count > 0 ? count : null;
  }, [pendingCountQuery.data?.pendingCount]);

  const openRequirementsBadge = useMemo(() => {
    const counts = asArray(overview.requirementCounts);
    const open = counts
      .filter((x) => !['verified_resolved', 'rejected'].includes(String(x?.status || '').toLowerCase()))
      .reduce((sum, x) => sum + Number(x?.count || 0), 0);
    return open > 0 ? open : null;
  }, [overview.requirementCounts]);

  const navigateToTab = useCallback((nextTab, opts = {}) => {
    const nextStatus = opts.status !== undefined ? opts.status : nextTab === 'approvals' ? 'all' : undefined;
    setActiveTab(nextTab);
    if (nextTab === 'approvals' && nextStatus !== undefined) {
      setApprovalStatusFilter(nextStatus);
    }
    if (nextTab !== 'agents') {
      setOauthAuthorizeMode(false);
    }
    writeAiUrlState({
      tab: nextTab,
      status: nextTab === 'approvals' ? nextStatus : '',
    });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = readAiUrlState();
      setActiveTab(next.tab);
      setApprovalStatusFilter(next.status || 'all');
      setOauthAuthorizeMode(next.oauthAuthorize);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const isSettingsGroup = SETTINGS_TAB_IDS.has(activeTab);

  const operationsTabsWithBadges = useMemo(
    () =>
      OPERATIONS_TABS.map((t) => {
        if (t.id === 'approvals' && pendingApprovalsBadge !== null) {
          return { ...t, badge: pendingApprovalsBadge };
        }
        if (t.id === 'requirements' && openRequirementsBadge !== null) {
          return { ...t, badge: openRequirementsBadge };
        }
        return t;
      }),
    [pendingApprovalsBadge, openRequirementsBadge]
  );

  const activeGroupTabs = isSettingsGroup ? SETTINGS_TABS : operationsTabsWithBadges;

  return (
    <div className="cwp-ai-workspace min-w-0 space-y-3 pb-8">
      {/* Workspace Group Switcher & Refresh (Single header owned by AdminShell) */}
      <div className="cwp-ai-group-bar">
        <div className="cwp-ai-group-pills" role="group" aria-label="AI Workspace">
          <button
            type="button"
            className="cwp-ai-group-btn"
            aria-pressed={!isSettingsGroup}
            onClick={() => navigateToTab(isSettingsGroup ? 'overview' : activeTab)}
          >
            <AppIcon name="dashboard" size={15} />
            <span>AI Operations Centre</span>
          </button>
          <button
            type="button"
            className="cwp-ai-group-btn"
            aria-pressed={isSettingsGroup}
            onClick={() => navigateToTab(isSettingsGroup ? activeTab : 'agents')}
          >
            <AppIcon name="tune" size={15} />
            <span>AI Settings</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon="refresh"
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
              queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
            }}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Section Sub-Navigation Tabs */}
      <Tabs
        tabs={activeGroupTabs}
        activeId={activeTab}
        onChange={(tabId) => navigateToTab(tabId)}
        ariaLabel={isSettingsGroup ? 'AI Settings sections' : 'AI Operations Centre sections'}
      />

      {/* Global Lockdown Banner inside AI Operations Centre */}
      {!isSettingsGroup && security.locked === true && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <AppIcon name="lock" size={16} />
            <span>Emergency protection is active. External AI reads, proposals, and CRM executions are blocked.</span>
          </span>
          <Button size="xs" variant="dangerOutline" icon="shield" onClick={() => navigateToTab('security')}>
            Review Owner Security
          </Button>
        </div>
      )}

      {/* Active Screen */}
      <div className="min-w-0">
        {activeTab === 'overview' && <AiOverviewPanel onNavigate={navigateToTab} />}
        {activeTab === 'approvals' && (
          <AiApprovalsPanel
            initialStatus={approvalStatusFilter}
            onStatusChange={(nextStatus) => {
              setApprovalStatusFilter(nextStatus);
              writeAiUrlState({ tab: 'approvals', status: nextStatus });
            }}
          />
        )}
        {activeTab === 'activity' && <AiActivityPanel />}
        {activeTab === 'requirements' && (
          <AiFeatureRequestsPanel onNavigateCapabilities={() => navigateToTab('capabilities')} />
        )}
        {activeTab === 'agents' && (
          <AiConnectionsPanel
            oauthAuthorizeMode={oauthAuthorizeMode}
            onClearOAuthMode={() => {
              setOauthAuthorizeMode(false);
              writeAiUrlState({ tab: 'agents', clearOAuth: true });
            }}
            onNavigate={navigateToTab}
          />
        )}
        {activeTab === 'capabilities' && <AiCapabilitiesPanel onNavigate={navigateToTab} />}
        {activeTab === 'security' && <AiOwnerSecurityPanel />}
      </div>

      <p className="text-[11px] text-slate-500 pt-1">
        All dates and times are shown in India Standard Time (IST).
      </p>
    </div>
  );
}

export default function AiProductIntelligencePage() {
  return (
    <ErrorBoundary>
      <AiWorkspaceContent />
    </ErrorBoundary>
  );
}
