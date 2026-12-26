import React from 'react';
import {
  AppIcon,
  Button,
  Card,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  StatusBadge,
} from '../../components/ui';
import {
  AiQueryState,
  asArray,
  asObject,
  formatIst,
  formatIstCompact,
  getApprovalStateMeta,
  getAiErrorMessage,
  getReadinessMeta,
  useAiQuery,
} from './aiHelpers';

function sumCounts(rows, filterFn) {
  return asArray(rows)
    .filter(filterFn)
    .reduce((acc, item) => acc + Number(item?.count || 0), 0);
}

export function AiOverviewPanel({ onNavigate }) {
  const readinessQuery = useAiQuery('readiness', '/readiness');
  const overviewQuery = useAiQuery('overview', '/overview');
  const recentQuery = useAiQuery('recent-activity', '/activity?limit=5');
  const previewQuery = useAiQuery('business-preview', '/business-preview/customer-records');

  const readiness = readinessQuery.data ? asObject(readinessQuery.data) : null;
  const overview = overviewQuery.data ? asObject(overviewQuery.data) : null;
  const readinessMeta = readiness ? getReadinessMeta(readiness) : null;

  const awaitingApprovalCount = overview
    ? sumCounts(overview.operationCounts, (x) => x?.status === 'pending_approval')
    : null;
  const approvedAwaitingExecCount = overview
    ? sumCounts(overview.operationCounts, (x) => x?.status === 'approved')
    : null;
  const openRequestsCount = overview
    ? sumCounts(
        overview.requirementCounts,
        (x) => !['verified_resolved', 'rejected'].includes(String(x?.status || '').toLowerCase())
      )
    : null;

  const kpiLoading = readinessQuery.isPending || overviewQuery.isPending;
  const kpiError = readinessQuery.isError && overviewQuery.isError;

  const lastTest = asObject(readiness?.lastTest);
  const hasPassingRead = lastTest.status === 'passed' || Boolean(readiness?.lastSuccessfulReadAt);

  const checklist = readiness
    ? [
        {
          label: 'AI Read Gateway configured',
          ready: Boolean(readiness.gatewayConfigured),
          detail: readiness.gatewayConfigured ? 'Enabled' : 'Disabled in environment',
        },
        {
          label: 'Owner passkey registered',
          ready: Number(readiness.activePasskeys || 0) > 0,
          detail:
            Number(readiness.activePasskeys || 0) > 0
              ? `${readiness.activePasskeys} active`
              : 'None registered',
        },
        {
          label: 'ChatGPT connection authorized',
          ready: Boolean(readiness.connectionAuthorized) && !readiness.locked,
          detail: readiness.locked
            ? 'Emergency locked'
            : readiness.connectionAuthorized
              ? readiness.connectionMode === 'oauth_2_1'
                ? 'OAuth 2.1 active'
                : 'Temporary bearer active'
              : 'Authorization required',
        },
        {
          label: 'CWP business-read test verified',
          ready: hasPassingRead,
          detail:
            lastTest.status === 'failed'
              ? 'Last test failed'
              : hasPassingRead
                ? formatIstCompact(lastTest.testedAt || readiness.lastSuccessfulReadAt)
                : 'Not tested yet',
        },
      ]
    : [];

  let nextAction = {
    label: 'Manage Connections',
    icon: 'extension',
    target: 'agents',
    variant: 'primary',
  };
  if (readiness?.locked) {
    nextAction = {
      label: 'Restore Protected Execution',
      icon: 'lock',
      target: 'security',
      variant: 'danger',
    };
  } else if (readiness && Number(readiness.activePasskeys || 0) === 0) {
    nextAction = {
      label: 'Register Owner Passkey',
      icon: 'verified_user',
      target: 'security',
      variant: 'primary',
    };
  } else if (readiness && !readiness.connectionAuthorized) {
    nextAction = {
      label: 'Authorize ChatGPT Connection',
      icon: 'extension',
      target: 'agents',
      variant: 'primary',
    };
  } else if (readiness && !hasPassingRead) {
    nextAction = {
      label: 'Test Business Access',
      icon: 'play_arrow',
      target: 'agents',
      variant: 'primary',
    };
  }

  const recentActivities = asArray(recentQuery.data?.activities).slice(0, 5);

  return (
    <div className="space-y-4">
      {/* 4 Actionable KPI Tiles (never fabricate 0s on loading/error) */}
      {kpiLoading ? (
        <Card>
          <LoadingState rows={2} label="Loading AI Operations summary..." />
        </Card>
      ) : kpiError ? (
        <Card>
          <ErrorState
            title="AI Operations Metrics Unavailable"
            error={{ message: getAiErrorMessage(readinessQuery.error || overviewQuery.error) }}
            onRetry={() => {
              readinessQuery.refetch();
              overviewQuery.refetch();
            }}
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <button
            type="button"
            className="cwp-ai-kpi-btn"
            onClick={() => onNavigate('agents')}
          >
            <KpiCard
              label="Connection Status"
              value={readinessQuery.isError ? 'Unavailable' : readinessMeta?.label || 'Unknown'}
              hint={
                readiness?.configuredUnitName
                  ? `Unit: ${readiness.configuredUnitName}`
                  : readiness?.oauthSupported
                    ? 'OAuth 2.1 + MCP ready'
                    : 'Manage ChatGPT integration'
              }
              icon="extension"
              tone={
                readinessQuery.isError || readinessMeta?.tone === 'danger'
                  ? 'rose'
                  : readinessMeta?.tone === 'success'
                    ? 'emerald'
                    : readinessMeta?.tone === 'warning'
                      ? 'amber'
                      : 'blue'
              }
            />
          </button>

          <button
            type="button"
            className="cwp-ai-kpi-btn"
            onClick={() => onNavigate('approvals', { status: 'pending_approval' })}
          >
            <KpiCard
              label="Awaiting Approval"
              value={overviewQuery.isError || awaitingApprovalCount === null ? 'Unavailable' : awaitingApprovalCount}
              hint="Proposals waiting for owner passkey"
              icon="pending_actions"
              tone={awaitingApprovalCount > 0 ? 'amber' : 'blue'}
            />
          </button>

          <button
            type="button"
            className="cwp-ai-kpi-btn"
            onClick={() => onNavigate('approvals', { status: 'approved' })}
          >
            <KpiCard
              label="Approved Awaiting Execution"
              value={overviewQuery.isError || approvedAwaitingExecCount === null ? 'Unavailable' : approvedAwaitingExecCount}
              hint="Approved actions pending final execution"
              icon="fact_check"
              tone={approvedAwaitingExecCount > 0 ? 'emerald' : 'blue'}
            />
          </button>

          <button
            type="button"
            className="cwp-ai-kpi-btn"
            onClick={() => onNavigate('requirements')}
          >
            <KpiCard
              label="Open Feature Requests"
              value={overviewQuery.isError || openRequestsCount === null ? 'Unavailable' : openRequestsCount}
              hint="Requested capabilities not yet resolved"
              icon="assignment"
              tone="blue"
            />
          </button>
        </div>
      )}

      {/* Connection Readiness Summary & Contextual Next Action */}
      <Card
        title="Connection Readiness"
        subtitle="Real-time status of gateway configuration, owner passkeys, and active authorization"
        actions={
          readinessMeta ? (
            <StatusBadge
              label={readinessMeta.label}
              tone={readinessMeta.tone}
              dot
            />
          ) : null
        }
      >
        <AiQueryState query={readinessQuery} label="Checking connection readiness..." rows={4}>
          {() => (
            <div className="space-y-3">
              <div className="divide-y divide-slate-200">
                {checklist.map((item) => (
                  <div
                    key={item.label}
                    className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-medium text-slate-800">{item.label}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-500">{item.detail}</span>
                      <StatusBadge
                        label={item.ready ? 'Complete' : 'Required'}
                        tone={item.ready ? 'success' : 'warning'}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {readiness?.externalConnectionEstablished ? (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center gap-2">
                  <AppIcon name="check_circle" size={15} />
                  <span>External ChatGPT MCP traffic has been verified for this OAuth grant.</span>
                </div>
              ) : readiness?.connectionAuthorized ? (
                <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800 flex items-center gap-2">
                  <AppIcon name="info" size={15} />
                  <span>
                    CWP authorization is active ({readiness.authorizedReadTools ?? 0} read tools). External ChatGPT MCP traffic is tracked separately once ChatGPT connects.
                  </span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  variant={nextAction.variant}
                  icon={nextAction.icon}
                  onClick={() => onNavigate(nextAction.target)}
                >
                  {nextAction.label}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="tune"
                  onClick={() => onNavigate('capabilities')}
                >
                  Inspect Capabilities
                </Button>
                {(awaitingApprovalCount || 0) > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="assignment_turned_in"
                    onClick={() => onNavigate('approvals', { status: 'pending_approval' })}
                  >
                    Review {awaitingApprovalCount} Pending Approval{awaitingApprovalCount === 1 ? '' : 's'}
                  </Button>
                )}
              </div>
            </div>
          )}
        </AiQueryState>
      </Card>

      {/* Recent AI Activity (5 rows) */}
      <Card
        title="Recent AI Activity"
        subtitle="Latest 5 recorded AI read or proposal operations"
        actions={
          <Button size="xs" variant="secondary" icon="history" onClick={() => onNavigate('activity')}>
            View all activity
          </Button>
        }
      >
        <AiQueryState query={recentQuery} label="Loading recent AI activity..." rows={3}>
          {() =>
            recentActivities.length === 0 ? (
              <EmptyState
                icon="history"
                title="No AI activity recorded yet"
                description="Authorize and test your ChatGPT connection to record the first verified operation."
                actionLabel="Open Connections"
                onAction={() => onNavigate('agents')}
              />
            ) : (
              <div className="divide-y divide-slate-200">
                {recentActivities.map((item) => {
                  const meta = getApprovalStateMeta(item?.status);
                  return (
                    <div
                      key={item.id}
                      className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 cwp-ai-wrap-text">
                          {item.business_summary || 'AI operation'}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {item.provider_name || 'AI Connector'}
                          {item.business_unit ? ` · ${item.business_unit}` : ''}
                          {' · '}
                          {formatIstCompact(item.occurred_at)}
                        </p>
                      </div>
                      <StatusBadge label={meta.label} tone={meta.tone} />
                    </div>
                  );
                })}
              </div>
            )
          }
        </AiQueryState>
      </Card>

      {/* Collapsible Live Business-Data Preview */}
      <details className="cwp-ai-details">
        <summary>
          <span className="inline-flex items-center gap-2">
            <AppIcon name="preview" size={16} />
            <span>Live Business-Data Preview (Owner Only)</span>
          </span>
          <span className="text-xs font-normal text-slate-500">Expand preview</span>
        </summary>
        <div className="cwp-ai-details-body space-y-2.5">
          <p className="text-xs text-slate-500">
            Owner-only internal database preview. This confirms CWP business unit data directly and does not test external ChatGPT MCP connectivity.
          </p>
          <AiQueryState query={previewQuery} label="Loading business preview..." rows={3}>
            {(data) => (
              <div className="space-y-2">
                {data?.title && <p className="text-xs font-semibold text-slate-900">{data.title}</p>}
                {data?.definition && <p className="text-[11px] text-slate-500">{data.definition}</p>}
                <div className="divide-y divide-slate-200 rounded-md border border-slate-200 px-3">
                  {asArray(data?.rows).length === 0 ? (
                    <p className="py-3 text-xs text-slate-500">No active business units found.</p>
                  ) : (
                    asArray(data?.rows).map((row) => (
                      <div
                        key={row.business_unit_id || row.business_unit}
                        className="py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <span className="text-slate-800 cwp-ai-wrap-text">{row.business_unit || 'Business Unit'}</span>
                        <strong className="tabular-nums text-slate-900">{row.record_count ?? 0}</strong>
                      </div>
                    ))
                  )}
                </div>
                {data?.asOf && (
                  <p className="text-[11px] text-slate-500">As of {formatIst(data.asOf)}</p>
                )}
              </div>
            )}
          </AiQueryState>
        </div>
      </details>
    </div>
  );
}
