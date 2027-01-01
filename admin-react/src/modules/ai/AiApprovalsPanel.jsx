import React, { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import {
  AppIcon,
  Button,
  Card,
  DataTable,
  Drawer,
  IssueFilterControl,
  SeverityIndicator,
  StatusBadge,
  useToast,
} from '../../components/ui';
import {
  AiQueryState,
  asArray,
  asObject,
  customerOverviewHref,
  formatIst,
  formatIstCompact,
  getAiErrorMessage,
  getApprovalStateMeta,
  humanize,
  useAiQuery,
  verifyPasskeyAction,
} from './aiHelpers';
import { AiBatchApprovalsPanel } from './AiBatchApprovalsPanel';

function deriveApprovalState(row) {
  const status = String(row?.status || '').toLowerCase();
  if (status === 'approved' && row?.approval_valid === false) return 'expired';
  if (status === 'blocked' && row?.latest_event_kind === 'approval_expired') return 'expired';
  if (status === 'blocked' && (row?.latest_event_kind === 'owner_rejected' || row?.rejection_reason)) return 'rejected';
  return status || 'unknown';
}

function normalizeDiffRow(change, idx) {
  const item = asObject(change);
  const label = item.label || `Field ${idx + 1}`;
  if (item.before !== undefined || item.after !== undefined) {
    return {
      label,
      before: item.before ?? '—',
      proposed: item.after ?? item.value ?? '—',
    };
  }
  if (item.currentValue !== undefined || item.proposedValue !== undefined) {
    return {
      label,
      before: item.currentValue ?? '—',
      proposed: item.proposedValue ?? item.value ?? '—',
    };
  }
  const valStr = String(item.value ?? '—');
  if (valStr.includes('→')) {
    const [before, ...rest] = valStr.split('→');
    return { label, before: before.trim() || '—', proposed: rest.join('→').trim() || '—' };
  }
  if (valStr.includes('->')) {
    const [before, ...rest] = valStr.split('->');
    return { label, before: before.trim() || '—', proposed: rest.join('->').trim() || '—' };
  }
  return {
    label,
    before: 'New / Unset',
    proposed: valStr,
  };
}

function ApprovalDetailDrawer({ item, onClose }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmReject, setConfirmReject] = useState(false);
  const [localReceipt, setLocalReceipt] = useState(null);

  const id = item?.id;
  const effectiveState = deriveApprovalState(item);
  const isReviewable = item && ['pending_approval', 'approved'].includes(item.status) && effectiveState !== 'expired';

  const reviewQuery = useQuery({
    queryKey: ['cwp-ai-governance', 'approval-review', id],
    queryFn: () => restRequest(`/api/v1/ai/approvals/${encodeURIComponent(id)}/review`),
    enabled: Boolean(id && isReviewable),
    retry: false,
  });

  const eventsQuery = useQuery({
    queryKey: ['cwp-ai-governance', 'events', id],
    queryFn: () => restRequest(`/api/v1/ai/activity/${encodeURIComponent(id)}/events`),
    enabled: Boolean(id),
    retry: false,
  });

  const approveMutation = useMutation({
    mutationFn: async () => {
      const { startAuthentication } = await import('@simplewebauthn/browser');
      const start = await restRequest(`/api/v1/ai/approvals/${encodeURIComponent(id)}/start`, {
        method: 'POST',
        body: {},
      });
      const response = await startAuthentication({ optionsJSON: start.options });
      return restRequest(`/api/v1/ai/approvals/${encodeURIComponent(id)}/verify-and-execute`, {
        method: 'POST',
        body: { challenge: start.challenge, response },
      });
    },
    onSuccess: (data) => {
      if (data?.approvedOnly) {
        toast.warning(data.executionError || 'Owner passkey verified. Execution is currently unavailable.');
      } else {
        setLocalReceipt(data);
        toast.success('Owner passkey verified and action executed. Receipt saved.');
      }
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Approval or execution did not complete. Check the recorded status before retrying.'));
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/ai/approvals/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body: { confirm: true },
      }),
    onSuccess: () => {
      setConfirmReject(false);
      toast.info('Proposal rejected and closed.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to reject proposal.'));
    },
  });

  const executeMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/ai/approvals/${encodeURIComponent(id)}/execute`, {
        method: 'POST',
        body: { confirm: true },
      }),
    onSuccess: (data) => {
      setLocalReceipt(data);
      toast.success('Approved CRM action executed and receipt saved.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'CRM execution failed or was denied.'));
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
  });

  const expireMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/ai/approvals/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
        body: { confirm: true },
      }),
    onSuccess: () => {
      toast.info('Expired approval request closed.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to close expired request.'));
    },
  });

  const events = asArray(eventsQuery.data?.events);
  const executedEvent = events.find((e) => e?.event_kind === 'crm_executed' && e?.change_summary);
  const failedEvent = [...events]
    .reverse()
    .find((e) => ['crm_execution_failed', 'owner_rejected', 'approval_expired'].includes(e?.event_kind));

  const persistedReceipt =
    localReceipt ||
    reviewQuery.data?.receipt ||
    item?.receipt ||
    (executedEvent
      ? {
          ...asObject(executedEvent.change_summary),
          customerId: executedEvent.change_summary?.customerId || executedEvent.affected_entity_id,
          completedAt: executedEvent.recorded_at,
        }
      : null);

  const review = reviewQuery.data ? asObject(reviewQuery.data) : null;
  const diffRows = asArray(review?.changes).map(normalizeDiffRow);
  const statusMeta = getApprovalStateMeta(persistedReceipt ? 'completed' : effectiveState);

  return (
    <Drawer
      open={Boolean(item)}
      onClose={() => {
        setConfirmReject(false);
        setLocalReceipt(null);
        onClose();
      }}
      title={item?.business_summary || 'Approval Review'}
      subtitle={`${item?.business_unit || 'Business Unit'} · ${item?.provider_name || 'ChatGPT'}`}
      widthClass="max-w-2xl"
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      {item && (
        <div className="space-y-4">
          {/* Header Metadata */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 text-xs">
              <div className="font-semibold text-slate-900">
                Status: <StatusBadge label={statusMeta.label} tone={statusMeta.tone} dot />
              </div>
              <div className="text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>Requested {formatIst(item.occurred_at)}</span>
                <span aria-hidden="true">·</span>
                <SeverityIndicator level={item.risk_level || 'medium'} prefix="Risk" size="sm" />
                {review?.riskTier && (
                  <StatusBadge
                    label={`Tier ${review.riskTier}`}
                    tone={review.riskTier === 'R3' || review.riskTier === 'R4' ? 'danger' : review.riskTier === 'R2' ? 'warning' : 'info'}
                  />
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {id && isReviewable && (
                <Link
                  href={`/approve/${encodeURIComponent(id)}`}
                  className="text-[11px] font-medium text-sky-700 hover:underline px-2 py-1 rounded border border-sky-200 bg-sky-50"
                >
                  Mobile View
                </Link>
              )}
              {review?.targetRecordLabel && (
                <span className="text-xs font-medium text-slate-700">{review.targetRecordLabel}</span>
              )}
            </div>
          </div>

          {/* Persistent Completion Receipt (survives refresh) */}
          {persistedReceipt && (
            <div
              role="status"
              className="rounded-lg border border-emerald-300 bg-emerald-50 p-3.5 space-y-2 text-xs text-emerald-900"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="verified" size={16} />
                  Execution Completed — Permanent Receipt
                </span>
                <StatusBadge label="Completed" tone="success" />
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {persistedReceipt.customerCode && (
                  <div>
                    <dt className="text-[11px] opacity-80">Customer / Lead Code</dt>
                    <dd className="font-mono font-semibold">{persistedReceipt.customerCode}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-[11px] opacity-80">Record Type</dt>
                  <dd className="font-semibold">
                    {persistedReceipt.isLead === true
                      ? 'Lead'
                      : persistedReceipt.isLead === false
                        ? 'Customer'
                        : 'CRM Record'}
                  </dd>
                </div>
                {(persistedReceipt.completedAt || item.finished_at) && (
                  <div>
                    <dt className="text-[11px] opacity-80">Completed (IST)</dt>
                    <dd>{formatIst(persistedReceipt.completedAt || item.finished_at)}</dd>
                  </div>
                )}
              </dl>
              {persistedReceipt.customerId && (
                <div className="pt-1">
                  <Link
                    href={customerOverviewHref(persistedReceipt.customerId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-700 text-white font-medium hover:bg-emerald-800"
                  >
                    <AppIcon name="folder_shared" size={15} />
                    <span>Open Customer Record {persistedReceipt.customerCode || ''}</span>
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Expired Approval Explanation & Close Action */}
          {(effectiveState === 'expired' || review?.approvalExpired) && !persistedReceipt && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 p-3.5 space-y-2.5 text-xs text-rose-900">
              <div className="font-semibold inline-flex items-center gap-1.5">
                <AppIcon name="timer" size={16} />
                Approval Window Expired or Invalidated
              </div>
              <p>
                This approval is no longer valid because its approval window expired or owner security was locked/restored. Execution is strictly blocked.
              </p>
              {item.status === 'approved' ? (
                <Button
                  size="sm"
                  variant="dangerOutline"
                  icon="close"
                  loading={expireMutation.isPending}
                  onClick={() => expireMutation.mutate()}
                >
                  Close Expired Request
                </Button>
              ) : (
                <p className="font-medium">
                  This expired request has already been closed. Ask the AI connector to submit a fresh proposal if still needed.
                </p>
              )}
            </div>
          )}

          {/* Failure / Rejection Reason */}
          {(failedEvent || item?.latest_event_description) && !persistedReceipt && effectiveState !== 'expired' && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
              <div className="font-semibold">
                {humanize(failedEvent?.event_kind || item?.latest_event_kind || 'Outcome Details')}
              </div>
              <p className="cwp-ai-wrap-text">
                {failedEvent?.business_description || item?.latest_event_description}
              </p>
            </div>
          )}

          {/* Review Proposal & Before -> Proposed Field Diff */}
          {isReviewable && !persistedReceipt && (
            <Card
              title="Proposed Business Changes"
              subtitle="Verify every field before approving or executing"
            >
              <AiQueryState query={reviewQuery} label="Loading validated proposal..." rows={3}>
                {() => (
                  <div className="space-y-4">
                    <p className="text-xs font-medium text-slate-900 cwp-ai-wrap-text">
                      {review?.summary || item.business_summary}
                    </p>

                    {diffRows.length > 0 && (
                      <div className="overflow-x-auto rounded-md border border-slate-200">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500">
                              <th className="px-3 py-2 font-semibold">Field</th>
                              <th className="px-3 py-2 font-semibold">Before</th>
                              <th className="px-3 py-2 font-semibold">Proposed</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {diffRows.map((row) => (
                              <tr key={row.label}>
                                <td className="px-3 py-2 font-medium text-slate-700">{row.label}</td>
                                <td className="px-3 py-2 text-slate-500 cwp-ai-wrap-text">{row.before}</td>
                                <td className="px-3 py-2 font-medium text-slate-900 cwp-ai-wrap-text">{row.proposed}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Two-step workflow separation */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      {/* Step 1: Verify & Approve */}
                      <div
                        className={`rounded-lg border p-3 space-y-2 ${
                          review?.status === 'approved'
                            ? 'border-emerald-200 bg-emerald-50/70'
                            : 'border-slate-200 bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">Step 1: Verify & Approve</span>
                          <StatusBadge
                            label={review?.status === 'approved' ? 'Approved' : 'Pending'}
                            tone={review?.status === 'approved' ? 'success' : 'warning'}
                          />
                        </div>
                        <p className="text-[11px] text-slate-600">
                          {review?.canExecuteAfterApproval ? 'Review the exact changes above. Your passkey verification authorizes and immediately executes this action.' : 'Confirm with your owner passkey. No execution is currently available.'}
                        </p>
                        {review?.status !== 'approved' && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            <Button
                              size="sm"
                              variant="primary"
                              icon="verified_user"
                              disabled={!review?.approvalEnabled || approveMutation.isPending}
                              loading={approveMutation.isPending}
                              onClick={() => approveMutation.mutate()}
                            >
                              {review?.canExecuteAfterApproval ? 'Verify & Execute' : 'Verify Passkey & Approve'}
                            </Button>
                            {!confirmReject ? (
                              <Button
                                size="sm"
                                variant="dangerOutline"
                                icon="cancel"
                                disabled={rejectMutation.isPending || approveMutation.isPending}
                                onClick={() => setConfirmReject(true)}
                              >
                                Reject
                              </Button>
                            ) : (
                              <>
                                <Button
                                  size="sm"
                                  variant="danger"
                                  loading={rejectMutation.isPending}
                                  onClick={() => rejectMutation.mutate()}
                                >
                                  Confirm Reject
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => setConfirmReject(false)}
                                >
                                  Cancel
                                </Button>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Step 2: Execute Approved Action */}
                      <div
                        className={`rounded-lg border p-3 space-y-2 ${
                          review?.executionEnabled
                            ? 'border-blue-200 bg-blue-50/70'
                            : 'border-slate-200 bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">Step 2: Execute Approved Action</span>
                          <StatusBadge
                            label={review?.executionEnabled ? 'Ready' : 'Locked'}
                            tone={review?.executionEnabled ? 'info' : 'neutral'}
                          />
                        </div>
                        <p className="text-[11px] text-slate-600">
                          {review?.executionEnabled
                            ? 'Runs the canonical CRM service transaction and generates a permanent receipt.'
                            : 'Available only after Step 1 passkey approval and while execution policy is unlocked.'}
                        </p>
                        <Button
                          size="sm"
                          variant="primary"
                          icon="play_arrow"
                          disabled={!review?.executionEnabled || executeMutation.isPending || approveMutation.isPending}
                          loading={executeMutation.isPending}
                          onClick={() => executeMutation.mutate()}
                        >
                          Execute Approved Action
                        </Button>
                      </div>
                    </div>

                    {executeMutation.isError && (
                      <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                        {getAiErrorMessage(executeMutation.error, 'Execution failed. No completion confirmed.')}
                      </div>
                    )}
                    {approveMutation.isError && (
                      <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                        {getAiErrorMessage(approveMutation.error, 'Passkey approval failed.')}
                      </div>
                    )}
                  </div>
                )}
              </AiQueryState>
            </Card>
          )}

          {/* Audit Timeline */}
          <Card title="Audit & Execution Events" subtitle="Chronological log recorded for this operation">
            <AiQueryState query={eventsQuery} label="Loading operation timeline..." rows={2}>
              {() =>
                events.length === 0 ? (
                  <p className="text-xs text-slate-500">No detailed audit events recorded yet.</p>
                ) : (
                  <ol className="space-y-2.5 border-l-2 border-slate-200 pl-3.5">
                    {events.map((evt) => (
                      <li key={evt.id} className="space-y-0.5 text-xs">
                        <p className="font-medium text-slate-900 cwp-ai-wrap-text">
                          {evt.business_description || humanize(evt.event_kind)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {humanize(evt.event_kind)} · {formatIst(evt.recorded_at)}
                        </p>
                      </li>
                    ))}
                  </ol>
                )
              }
            </AiQueryState>
          </Card>
        </div>
      )}
    </Drawer>
  );
}

const FILTER_TABS = [
  { key: 'all', label: 'All' },
  { key: 'pending_approval', label: 'Awaiting approval' },
  { key: 'approved', label: 'Approved' },
  { key: 'expired', label: 'Expired' },
  { key: 'completed', label: 'Completed' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'failed_closed', label: 'Failed / Closed' },
];

function matchesFilter(row, filterKey) {
  if (filterKey === 'all') return true;
  const st = deriveApprovalState(row);
  if (filterKey === 'failed_closed') {
    return st === 'failed' || st === 'blocked';
  }
  return st === filterKey;
}

export function AiApprovalsPanel({ initialStatus = 'all', onStatusChange }) {
  const [filter, setFilter] = useState(
    FILTER_TABS.some((t) => t.key === initialStatus) ? initialStatus : 'all'
  );
  const [selectedItem, setSelectedItem] = useState(null);

  React.useEffect(() => {
    const normalized = FILTER_TABS.some((t) => t.key === initialStatus) ? initialStatus : 'all';
    setFilter(normalized);
  }, [initialStatus]);

  const approvalsQuery = useAiQuery('approvals', '/approvals?limit=100');
  const rows = asArray(approvalsQuery.data?.approvals);

  const filteredRows = useMemo(
    () => rows.filter((r) => matchesFilter(r, filter)),
    [rows, filter]
  );

  const activeItem = useMemo(() => {
    if (!selectedItem) return null;
    return rows.find((r) => r.id === selectedItem.id) || selectedItem;
  }, [rows, selectedItem]);

  const columns = [
    {
      key: 'business_summary',
      label: 'Business Action',
      render: (r) => (
        <div className="min-w-0">
          <div className="font-medium text-slate-900 cwp-ai-wrap-text">{r.business_summary || 'AI proposal'}</div>
          {r.risk_level && (
            <div className="mt-0.5">
              <SeverityIndicator level={r.risk_level} prefix="Risk" size="sm" />
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'business_unit',
      label: 'Business Unit / Provider',
      render: (r) => (
        <div>
          <div className="text-slate-800">{r.business_unit || '—'}</div>
          <div className="text-[11px] text-slate-500">{r.provider_name || 'ChatGPT'}</div>
        </div>
      ),
    },
    {
      key: 'occurred_at',
      label: 'Requested (IST)',
      render: (r) => <span className="whitespace-nowrap">{formatIstCompact(r.occurred_at)}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        const meta = getApprovalStateMeta(deriveApprovalState(r));
        return <StatusBadge label={meta.label} tone={meta.tone} dot />;
      },
    },
    {
      key: 'actions',
      label: 'Action',
      render: (r) => {
        const st = deriveApprovalState(r);
        const btnLabel = st === 'completed' ? 'Receipt' : ['pending_approval', 'approved', 'expired'].includes(st) ? 'Review' : 'View';
        return (
          <Button
            size="xs"
            variant={['pending_approval', 'approved'].includes(st) ? 'primary' : 'secondary'}
            onClick={() => setSelectedItem(r)}
          >
            {btnLabel}
          </Button>
        );
      },
    },
  ];

  function selectFilter(nextKey) {
    setFilter(nextKey);
    onStatusChange?.(nextKey);
  }

  return (
    <div className="space-y-3">
      <Card
        title="Approval Queue"
        subtitle="Two-step owner verification: Step 1 verifies and approves exact changes; Step 2 executes the canonical CRM transaction."
      >
        <IssueFilterControl
          ariaLabel="Approval status filters"
          value={filter}
          onChange={selectFilter}
          size="sm"
          options={FILTER_TABS.map((tab) => ({
            value: tab.key,
            label: tab.label,
            count: rows.filter((r) => matchesFilter(r, tab.key)).length,
            tone:
              tab.key === 'pending_approval'
                ? 'warning'
                : tab.key === 'expired' || tab.key === 'rejected'
                  ? 'danger'
                  : tab.key === 'completed'
                    ? 'success'
                    : undefined,
          }))}
        />
      </Card>

      <Card padding="p-0">
        <AiQueryState query={approvalsQuery} label="Loading approval requests..." rows={4}>
          {() => (
            <DataTable
              ariaLabel="AI approval requests"
              columns={columns}
              rows={filteredRows}
              keyField="id"
              pageSize={20}
              onRowClick={(r) => setSelectedItem(r)}
              emptyTitle={`No ${filter === 'all' ? 'approval' : FILTER_TABS.find((t) => t.key === filter)?.label.toLowerCase()} requests`}
              emptyDescription="Proposals submitted by connected AI assistants appear here for owner review."
            />
          )}
        </AiQueryState>
      </Card>

      <ApprovalDetailDrawer item={activeItem} onClose={() => setSelectedItem(null)} />

      {/* P3 Immutable Batch Approvals */}
      <AiBatchApprovalsPanel />
    </div>
  );
}
