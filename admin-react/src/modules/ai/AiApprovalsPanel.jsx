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
  EmptyState,
  IssueFilterControl,
  StatusBadge,
  useToast,
} from '../../components/ui';
import {
  AiQueryState,
  asArray,
  asObject,
  formatIst,
  formatIstCompact,
  getAiErrorMessage,
  getApprovalStateMeta,
  humanize,
  useAiQuery,
} from './aiHelpers';
import {
  ApprovalBusinessReview,
  ApprovalReceiptView,
  TechnicalDetailsDisclosure,
  formatExpiryHint,
  formatRelativeAge,
} from './ApprovalBusinessReview';
import { AiBatchApprovalsPanel } from './AiBatchApprovalsPanel';

function deriveApprovalState(row) {
  if (row?.effective_status) return row.effective_status;
  const status = String(row?.status || '').toLowerCase();
  if (status === 'approved' && row?.approval_valid === false) return 'expired';
  if (row?.proposal_expired === true) return 'expired';
  if (status === 'blocked' && row?.latest_event_kind === 'approval_expired') return 'expired';
  if (status === 'blocked' && (row?.latest_event_kind === 'owner_rejected' || row?.rejection_reason)) return 'rejected';
  return status || 'unknown';
}

function ApprovalDetailDrawer({ item, onClose }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmReject, setConfirmReject] = useState(false);
  const [localReceipt, setLocalReceipt] = useState(null);
  const [reminderFeedback, setReminderFeedback] = useState(null);

  const id = item?.id;
  const effectiveState = deriveApprovalState(item);
  const isReviewable = item && ['pending_approval', 'approved'].includes(item.status) && effectiveState !== 'expired';

  const reviewQuery = useQuery({
    queryKey: ['cwp-ai-governance', 'approval-review', id],
    queryFn: () => restRequest(`/api/v1/ai/approvals/${encodeURIComponent(id)}/review`),
    enabled: Boolean(id),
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
        toast.warning(data.executionError || 'Identity verified, but execution did not complete.');
      } else {
        setLocalReceipt(data);
        toast.success('Verified and executed. Receipt saved.');
      }
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Approval or execution did not complete. Check the status before retrying.'));
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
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
      toast.info('Request rejected. No business data changed.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to reject request.')),
  });

  const remindMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/ai/approvals/${encodeURIComponent(id)}/remind`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res) => {
      setReminderFeedback({ status: res?.deliveryStatus || res?.status, message: res?.message || 'Reminder requested.' });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      setReminderFeedback({ status: 'error', message: getAiErrorMessage(err, 'Unable to send reminder.') });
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
      toast.success('Approved action executed and receipt saved.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Execution failed or was denied.'));
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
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
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to close expired request.')),
  });

  const review = reviewQuery.data ? asObject(reviewQuery.data) : null;
  const br = review?.businessReview || null;
  const events = asArray(eventsQuery.data?.events);

  const activeReceipt =
    review?.businessReceipt ||
    item?.business_receipt ||
    (localReceipt
      ? {
          outcome: 'completed',
          outcomeLabel: 'Successfully Completed',
          headline: br?.title || item?.business_title || 'Action completed',
          summary: 'The verified change has been saved.',
          entityName: br?.entity?.name || item?.entity_name || null,
          entityCode: localReceipt.customerCode || br?.entity?.code || item?.entity_code || null,
          customerId: localReceipt.customerId || null,
          customerCode: localReceipt.customerCode || null,
          dataChanged: true,
          nextActionLabel: localReceipt.customerCode ? `Open Record ${localReceipt.customerCode}` : 'Open Record',
          agentName: br?.requestMeta?.agentName || item?.provider_name,
        }
      : null);

  const statusMeta = getApprovalStateMeta(activeReceipt?.outcome === 'completed' ? 'completed' : effectiveState);

  return (
    <Drawer
      open={Boolean(item)}
      onClose={() => {
        setConfirmReject(false);
        setLocalReceipt(null);
        setReminderFeedback(null);
        onClose();
      }}
      title={br?.title || item?.business_title || item?.business_summary || 'Approval Review'}
      subtitle={`${br?.businessUnitName || item?.business_unit || 'CWP'} · ${br?.requestMeta?.agentName || item?.provider_name || 'Connected AI Assistant'}`}
      widthClass="max-w-xl"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          {id && isReviewable ? (
            <Link
              href={`/approve/${encodeURIComponent(id)}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline"
            >
              <AppIcon name="smartphone" size={14} />
              <span>Open Mobile Approval View</span>
            </Link>
          ) : <span />}
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {item && (
        <div className="space-y-3.5">
          {/* Status Header */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} dot />
              {br?.riskLabel && <span className="text-[11px] text-slate-600 font-medium">{br.riskLabel}</span>}
            </div>
            <div className="text-[11px] text-slate-500">
              Requested {formatIst(item.occurred_at)}
            </div>
          </div>

          {/* Permanent Receipt (completed or failed) */}
          {activeReceipt && (
            <ApprovalReceiptView receipt={activeReceipt} backHref={null} />
          )}

          {/* Expired Approval Notice */}
          {(effectiveState === 'expired' || review?.approvalExpired || review?.proposalExpired) && activeReceipt?.outcome !== 'completed' && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 space-y-2 text-xs text-rose-900">
              <div className="font-semibold inline-flex items-center gap-1.5">
                <AppIcon name="timer_off" size={16} />
                <span>Approval Request Expired</span>
              </div>
              <p>This request is no longer valid and cannot be executed. Ask the AI assistant to submit a fresh request if needed.</p>
              {item.status === 'approved' && (
                <Button size="xs" variant="dangerOutline" icon="close" loading={expireMutation.isPending} onClick={() => expireMutation.mutate()}>
                  Close Expired Request
                </Button>
              )}
            </div>
          )}

          {/* Business-Language Review Details */}
          {activeReceipt?.outcome !== 'completed' && (
            <AiQueryState query={reviewQuery} label="Loading validated proposal…" rows={3}>
              {() => (
                <div className="space-y-3">
                  <ApprovalBusinessReview businessReview={br} fallbackChanges={asArray(review?.changes)} />

                  {reminderFeedback && (
                    <div
                      role="status"
                      className={`rounded-lg border px-3 py-2 text-xs ${
                        reminderFeedback.status === 'provider_accepted' || reminderFeedback.status === 'queued'
                          ? 'border-sky-200 bg-sky-50 text-sky-900'
                          : 'border-amber-200 bg-amber-50 text-amber-900'
                      }`}
                    >
                      {reminderFeedback.message}
                    </div>
                  )}

                  {/* Action Controls */}
                  {isReviewable && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5 text-xs">
                      {review?.status === 'pending_approval' && (
                        <>
                          <Button
                            size="md"
                            variant="primary"
                            icon="verified_user"
                            className="w-full justify-center"
                            disabled={!review?.approvalEnabled || approveMutation.isPending}
                            loading={approveMutation.isPending}
                            onClick={() => approveMutation.mutate()}
                          >
                            {review?.canExecuteAfterApproval ? 'Verify & Execute' : 'Verify Passkey & Approve'}
                          </Button>
                          {!confirmReject ? (
                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                size="sm"
                                variant="dangerOutline"
                                icon="cancel"
                                className="justify-center"
                                disabled={rejectMutation.isPending || approveMutation.isPending}
                                onClick={() => setConfirmReject(true)}
                              >
                                Reject Request
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                icon="notifications_active"
                                className="justify-center"
                                disabled={!review?.reminderMeta?.canRemind || remindMutation.isPending}
                                loading={remindMutation.isPending}
                                onClick={() => remindMutation.mutate()}
                              >
                                Remind Me
                              </Button>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2">
                              <Button size="sm" variant="danger" className="justify-center" loading={rejectMutation.isPending} onClick={() => rejectMutation.mutate()}>
                                Confirm Reject
                              </Button>
                              <Button size="sm" variant="secondary" className="justify-center" onClick={() => setConfirmReject(false)}>
                                Cancel
                              </Button>
                            </div>
                          )}
                        </>
                      )}

                      {review?.status === 'approved' && (
                        <Button
                          size="md"
                          variant="primary"
                          icon="play_arrow"
                          className="w-full justify-center"
                          disabled={!review?.executionEnabled || executeMutation.isPending}
                          loading={executeMutation.isPending}
                          onClick={() => executeMutation.mutate()}
                        >
                          Execute Approved Action
                        </Button>
                      )}

                      {approveMutation.isError && (
                        <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-rose-800">
                          {getAiErrorMessage(approveMutation.error, 'Verification failed.')}
                        </div>
                      )}
                      {executeMutation.isError && (
                        <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-rose-800">
                          {getAiErrorMessage(executeMutation.error, 'Execution failed. No completion confirmed.')}
                        </div>
                      )}
                    </div>
                  )}

                  <TechnicalDetailsDisclosure details={review?.technicalDetails} />
                </div>
              )}
            </AiQueryState>
          )}

          {/* Compact Activity Timeline (collapsed by default so main review stays uncluttered) */}
          <details className="rounded-lg border border-slate-200 bg-white overflow-hidden text-xs">
            <summary className="px-3 py-2 font-medium text-slate-700 cursor-pointer hover:bg-slate-50 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <AppIcon name="history" size={14} />
                <span>Activity Timeline ({events.length})</span>
              </span>
              <span className="text-[11px] text-slate-400">View log</span>
            </summary>
            <div className="px-3 py-2.5 border-t border-slate-100">
              {events.length === 0 ? (
                <p className="text-slate-500">No events recorded yet.</p>
              ) : (
                <ol className="space-y-2 border-l-2 border-slate-200 pl-3">
                  {events.map((evt) => (
                    <li key={evt.id} className="space-y-0.5">
                      <p className="font-medium text-slate-900 cwp-ai-wrap-text">
                        {evt.business_description || humanize(evt.event_kind)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {humanize(evt.event_kind)} · {formatIst(evt.recorded_at)}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </details>
        </div>
      )}
    </Drawer>
  );
}

const HISTORY_FILTERS = [
  { key: 'all', label: 'All History' },
  { key: 'completed', label: 'Completed' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'expired', label: 'Expired' },
  { key: 'failed_closed', label: 'Failed / Blocked' },
];

export function AiApprovalsPanel({ initialStatus = 'all', onStatusChange }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const initialIsHistory = ['completed', 'rejected', 'expired', 'failed_closed', 'history'].includes(initialStatus);
  const [section, setSection] = useState(initialIsHistory ? 'history' : 'pending');
  const [historyFilter, setHistoryFilter] = useState(
    HISTORY_FILTERS.some((t) => t.key === initialStatus) ? initialStatus : 'all'
  );
  const [selectedItem, setSelectedItem] = useState(null);
  const [remindingId, setRemindingId] = useState(null);

  React.useEffect(() => {
    if (['completed', 'rejected', 'expired', 'failed_closed', 'history'].includes(initialStatus)) {
      setSection('history');
      if (HISTORY_FILTERS.some((t) => t.key === initialStatus)) setHistoryFilter(initialStatus);
    } else if (initialStatus === 'pending_approval' || initialStatus === 'approved') {
      setSection('pending');
    }
  }, [initialStatus]);

  const approvalsQuery = useAiQuery('approvals', '/approvals?limit=100', { refetchInterval: 30_000 });
  const batchesQuery = useAiQuery('batches', '/batches', { refetchInterval: 30_000 });
  const rows = asArray(approvalsQuery.data?.approvals);
  const allBatches = asArray(batchesQuery.data?.batches);

  const pendingBatchesCount = useMemo(
    () => allBatches.filter((b) => (b.effective_status || b.status) === 'pending_approval').length,
    [allBatches]
  );

  // Exclude standalone ops that are already grouped inside an active pending batch so badge count never double-counts
  const pendingRows = useMemo(
    () => rows.filter((r) => ['pending_approval', 'approved'].includes(deriveApprovalState(r)) && !r.active_batch_id),
    [rows]
  );
  const pendingTotalCount = pendingRows.length + pendingBatchesCount;

  const historyRows = useMemo(() => {
    const nonPending = rows.filter((r) => !['pending_approval', 'approved'].includes(deriveApprovalState(r)));
    if (historyFilter === 'all') return nonPending;
    return nonPending.filter((r) => {
      const st = deriveApprovalState(r);
      if (historyFilter === 'failed_closed') return st === 'failed' || st === 'blocked';
      return st === historyFilter;
    });
  }, [rows, historyFilter]);

  const remindCardMutation = useMutation({
    mutationFn: (operationId) => {
      setRemindingId(operationId);
      return restRequest(`/api/v1/ai/approvals/${encodeURIComponent(operationId)}/remind`, {
        method: 'POST',
        body: {},
      });
    },
    onSuccess: (res) => {
      setRemindingId(null);
      const st = res?.deliveryStatus || res?.status;
      if (st === 'provider_accepted' || st === 'queued') {
        toast.info(res.message || 'Reminder notification sent to your registered device.');
      } else {
        toast.warning(res?.message || 'Unable to deliver reminder notification.');
      }
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      setRemindingId(null);
      toast.error(getAiErrorMessage(err, 'Unable to send reminder notification.'));
    },
  });

  const activeItem = useMemo(() => {
    if (!selectedItem) return null;
    return rows.find((r) => r.id === selectedItem.id) || selectedItem;
  }, [rows, selectedItem]);

  const historyColumns = [
    {
      key: 'business_title',
      label: 'Action & Record',
      render: (r) => (
        <div className="min-w-0 space-y-0.5">
          <div className="font-semibold text-slate-900 cwp-ai-wrap-text">
            {r.business_title || r.business_summary || 'AI Request'}
          </div>
          {(r.entity_name || r.entity_code) && (
            <div className="text-[11px] text-slate-600">
              {r.entity_name || ''}
              {r.entity_code ? `${r.entity_name ? ' · ' : ''}${r.entity_code}` : ''}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'provider_name',
      label: 'Requested By',
      render: (r) => (
        <div className="text-xs">
          <div className="text-slate-800">{r.provider_name || 'AI Assistant'}</div>
          <div className="text-[11px] text-slate-500">{r.business_unit || '—'}</div>
        </div>
      ),
    },
    {
      key: 'occurred_at',
      label: 'Date (IST)',
      render: (r) => <span className="whitespace-nowrap">{formatIstCompact(r.finished_at || r.occurred_at)}</span>,
    },
    {
      key: 'status',
      label: 'Outcome',
      render: (r) => {
        const meta = getApprovalStateMeta(deriveApprovalState(r));
        return <StatusBadge label={meta.label} tone={meta.tone} dot />;
      },
    },
    {
      key: 'actions',
      label: 'Details',
      render: (r) => {
        const st = deriveApprovalState(r);
        return (
          <Button size="xs" variant="secondary" onClick={() => setSelectedItem(r)}>
            {st === 'completed' ? 'Receipt' : 'View'}
          </Button>
        );
      },
    },
  ];

  function switchSection(next) {
    setSection(next);
    onStatusChange?.(next === 'pending' ? 'pending_approval' : historyFilter);
  }

  return (
    <div className="space-y-3">
      {/* Compact Approval Inbox Header & Pending / History Switcher */}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 leading-tight">Approval Inbox</h2>
            <p className="text-[11.5px] text-slate-500 mt-0.5 leading-snug">
              Pending requests remain available here even if a notification is swiped away or dismissed.
            </p>
          </div>
          <div role="tablist" aria-label="Approval inbox views" className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs shrink-0">
            <button
              type="button"
              role="tab"
              aria-selected={section === 'pending'}
              onClick={() => switchSection('pending')}
              className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
                section === 'pending' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Pending</span>
              {pendingTotalCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold tabular-nums">
                  {pendingTotalCount}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === 'history'}
              onClick={() => switchSection('history')}
              className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                section === 'history' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              History
            </button>
          </div>
        </div>

        {section === 'history' && (
          <div className="pt-2 border-t border-slate-100">
            <IssueFilterControl
              ariaLabel="History status filters"
              value={historyFilter}
              onChange={(val) => {
                setHistoryFilter(val);
                onStatusChange?.(val);
              }}
              size="sm"
              options={HISTORY_FILTERS.map((tab) => {
                const base = rows.filter((r) => !['pending_approval', 'approved'].includes(deriveApprovalState(r)));
                const count = tab.key === 'all'
                  ? base.length
                  : base.filter((r) => {
                      const st = deriveApprovalState(r);
                      return tab.key === 'failed_closed' ? st === 'failed' || st === 'blocked' : st === tab.key;
                    }).length;
                return {
                  value: tab.key,
                  label: tab.label,
                  count,
                  tone: tab.key === 'completed' ? 'success' : tab.key === 'expired' || tab.key === 'rejected' ? 'danger' : undefined,
                };
              })}
            />
          </div>
        )}
      </div>

      {/* Pending Batch Approvals (1 batch counts as 1 pending approval) */}
      {section === 'pending' && pendingBatchesCount > 0 && (
        <AiBatchApprovalsPanel mode="pending" batchesQuery={batchesQuery} />
      )}

      {/* Pending Approval Cards */}
      {section === 'pending' && (
        <AiQueryState query={approvalsQuery} label="Loading pending approvals…" rows={3}>
          {() =>
            pendingRows.length === 0 ? (
              pendingBatchesCount === 0 ? (
                <Card>
                  <EmptyState
                    icon="inbox"
                    title="No pending approvals"
                    description="When a connected AI assistant prepares a business change for your review, it will appear here permanently until you approve, reject, or it expires."
                  />
                </Card>
              ) : null
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {pendingRows.map((r) => {
                  const st = deriveApprovalState(r);
                  const meta = getApprovalStateMeta(st);
                  const canRemind = r.can_remind !== false && st === 'pending_approval';
                  const age = formatRelativeAge(r.occurred_at);
                  const expiry = formatExpiryHint(r.expires_at);
                  return (
                    <article
                      key={r.id}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <StatusBadge label={meta.label} tone={meta.tone} dot />
                          {expiry && (
                            <span className="text-[11px] font-medium text-amber-700">{expiry}</span>
                          )}
                        </div>

                        <h3 className="text-sm font-bold text-slate-900 leading-snug break-words">
                          {r.business_title || r.business_summary || 'Business Action'}
                        </h3>

                        {(r.entity_name || r.entity_code) && (
                          <div className="text-xs font-medium text-slate-800 break-words">
                            {r.entity_name || ''}
                            {r.entity_code && (
                              <span className="text-slate-500 font-mono text-[11px]">
                                {r.entity_name ? ' · ' : ''}{r.entity_code}
                              </span>
                            )}
                          </div>
                        )}

                        {r.change_preview && (
                          <p className="text-xs text-slate-600 break-words">{r.change_preview}</p>
                        )}

                        <p className="text-[11px] text-slate-500 pt-0.5">
                          Requested by {r.provider_name || 'AI Assistant'}
                          {age ? ` · ${age}` : ''}
                          {r.active_batch_id ? ' · Grouped in batch' : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                        <Button
                          size="sm"
                          variant="primary"
                          icon="open_in_new"
                          onClick={() => setSelectedItem(r)}
                        >
                          Open Review
                        </Button>
                        {st === 'pending_approval' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            icon="notifications_active"
                            disabled={!canRemind || remindingId === r.id}
                            loading={remindingId === r.id}
                            onClick={() => remindCardMutation.mutate(r.id)}
                          >
                            {r.reminder_cooldown_until
                              ? 'Reminder Sent'
                              : (r.reminder_count || 0) >= (r.max_reminders || 3)
                                ? 'Limit Reached'
                                : 'Remind Me'}
                          </Button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          }
        </AiQueryState>
      )}

      {/* History Table */}
      {section === 'history' && (
        <>
          <AiBatchApprovalsPanel mode="history" batchesQuery={batchesQuery} />
          <Card padding="p-0">
            <AiQueryState query={approvalsQuery} label="Loading approval history…" rows={4}>
              {() => (
                <DataTable
                  ariaLabel="AI approval history"
                  columns={historyColumns}
                  rows={historyRows}
                  keyField="id"
                  pageSize={20}
                  onRowClick={(r) => setSelectedItem(r)}
                  emptyTitle="No matching history records"
                  emptyDescription="Completed, rejected, expired, and failed requests appear here with permanent business receipts."
                />
              )}
            </AiQueryState>
          </Card>
        </>
      )}

      <ApprovalDetailDrawer item={activeItem} onClose={() => setSelectedItem(null)} />
    </div>
  );
}
