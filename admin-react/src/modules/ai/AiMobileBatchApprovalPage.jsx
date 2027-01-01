import React, { useRef, useState } from 'react';
import { Link } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import BrandLogo from '../../lib/BrandLogo';
import { restRequest } from '../../lib/apiClient';
import { AppIcon, Button, StatusBadge, useToast } from '../../components/ui';
import { asArray, getAiErrorMessage } from './aiHelpers';
import {
  ApprovalBusinessReview,
  ApprovalReceiptView,
  formatExpiryHint,
  formatRelativeAge,
} from './ApprovalBusinessReview';

function batchStatusMeta(status) {
  switch (status) {
    case 'verifying':
      return { label: 'Verifying identity…', tone: 'info' };
    case 'executing':
      return { label: 'Executing…', tone: 'info' };
    case 'completed':
      return { label: 'Completed', tone: 'success' };
    case 'partial':
      return { label: 'Partially completed', tone: 'warning' };
    case 'rejected':
      return { label: 'Rejected by owner', tone: 'neutral' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral' };
    case 'expired':
      return { label: 'Expired', tone: 'danger' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
    case 'blocked':
      return { label: 'Blocked by policy', tone: 'danger' };
    default:
      return { label: 'Awaiting approval', tone: 'warning' };
  }
}

export function AiMobileBatchApprovalPage({ batchId }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmReject, setConfirmReject] = useState(false);
  const [phase, setPhase] = useState('idle'); // idle | verifying | executing
  const [execResult, setExecResult] = useState(null);
  const [rollbackInfo, setRollbackInfo] = useState(null);
  const [reminderFeedback, setReminderFeedback] = useState(null);
  const inFlightRef = useRef(false);

  const reviewQuery = useQuery({
    queryKey: ['cwp-mobile-batch-approval', batchId],
    queryFn: () => restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/review`),
    enabled: Boolean(batchId),
    retry: false,
  });

  const verifyExecuteMutation = useMutation({
    mutationFn: async () => {
      if (inFlightRef.current) return null;
      inFlightRef.current = true;
      setRollbackInfo(null);
      setPhase('verifying');
      try {
        const { startAuthentication } = await import('@simplewebauthn/browser');
        const start = await restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/approve/start`, {
          method: 'POST',
          body: {},
        });
        const response = await startAuthentication({ optionsJSON: start.options });
        setPhase('executing');
        return await restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/verify-and-execute`, {
          method: 'POST',
          body: { challenge: start.challenge, response },
        });
      } finally {
        setPhase('idle');
        inFlightRef.current = false;
      }
    },
    onSuccess: (res) => {
      if (!res) return;
      setExecResult(res);
      toast.success(
        res.status === 'partial'
          ? `Batch partially completed (${res.completedCount} succeeded, ${res.failedCount} failed).`
          : res.status === 'failed'
            ? 'Batch execution failed. Review individual outcomes below.'
            : `Batch completed (${res.completedCount || 0} operations).`
      );
      queryClient.invalidateQueries({ queryKey: ['cwp-mobile-batch-approval', batchId] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => {
      if (err?.details?.rollbackReceipt) {
        setRollbackInfo(err.details.rollbackReceipt);
      }
      toast.error(getAiErrorMessage(err, 'Verification or execution failed. No unintended database changes occurred.'));
      queryClient.invalidateQueries({ queryKey: ['cwp-mobile-batch-approval', batchId] });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/reject`, {
        method: 'POST',
        body: { confirm: true, reason: 'owner_rejected' },
      }),
    onSuccess: () => {
      setConfirmReject(false);
      toast.info('Batch rejected. No business data was changed.');
      queryClient.invalidateQueries({ queryKey: ['cwp-mobile-batch-approval', batchId] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to reject batch.')),
  });

  const remindMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/remind`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res) => {
      setReminderFeedback({ status: res?.deliveryStatus || res?.status, message: res?.message || 'Reminder requested.' });
      queryClient.invalidateQueries({ queryKey: ['cwp-mobile-batch-approval', batchId] });
    },
    onError: (err) => {
      setReminderFeedback({ status: 'error', message: getAiErrorMessage(err, 'Unable to send reminder.') });
    },
  });

  const data = reviewQuery.data || null;
  const items = asArray(data?.items);
  const isExpired = Boolean(data?.expired || data?.effectiveStatus === 'expired');
  const isRejected = data?.effectiveStatus === 'rejected';
  const isCompleted = data?.effectiveStatus === 'completed' || execResult?.status === 'completed';
  const isPartial = data?.effectiveStatus === 'partial' || execResult?.status === 'partial';
  const isPendingAction = data?.status === 'pending_approval' && !isExpired && !isCompleted && !isPartial && !data?.locked;

  const statusKey =
    phase === 'verifying'
      ? 'verifying'
      : phase === 'executing'
        ? 'executing'
        : execResult?.status || data?.effectiveStatus || data?.status || 'pending_approval';
  const sMeta = batchStatusMeta(statusKey);

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 flex flex-col overflow-x-clip">
      <header className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-slate-200 px-3 py-2 flex items-center justify-between gap-2 cwp-safe-top">
        <div className="flex items-center gap-2 min-w-0">
          <BrandLogo slot="compactMark" alt="CWP" className="w-7 h-7 rounded-md object-contain shrink-0" />
          <div className="min-w-0">
            <div className="text-[13px] font-bold leading-tight truncate text-slate-900">Batch Approval</div>
            <div className="text-[10.5px] text-slate-500 leading-tight truncate">CWP Detailers &amp; Motors</div>
          </div>
        </div>
        <Link
          href="/ai-intelligence?tab=approvals"
          className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-900 shrink-0 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100"
        >
          <AppIcon name="inbox" size={14} />
          <span>Inbox</span>
        </Link>
      </header>

      <main className="flex-1 w-full max-w-lg mx-auto px-3 py-3 space-y-3 pb-32">
        {reviewQuery.isPending && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600 flex items-center gap-2">
            <AppIcon name="progress_activity" size={16} className="animate-spin text-sky-600" />
            <span>Loading batch approval request…</span>
          </div>
        )}

        {reviewQuery.isError && (
          <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-2.5 text-xs text-rose-900">
            <div className="font-semibold inline-flex items-center gap-1.5 text-sm">
              <AppIcon name="error" size={17} />
              <span>Batch Approval Unavailable</span>
            </div>
            <p className="leading-relaxed">
              {getAiErrorMessage(reviewQuery.error, 'This batch link may have expired, been removed, or belongs to a different account.')}
            </p>
            <Link
              href="/ai-intelligence?tab=approvals"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-rose-300 font-semibold text-rose-900"
            >
              <AppIcon name="inbox" size={14} />
              <span>Open Approval Inbox</span>
            </Link>
          </div>
        )}

        {data && (
          <>
            {/* Compact Batch Header */}
            <section className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge label={sMeta.label} tone={sMeta.tone} dot />
                  <StatusBadge label={data.executionModeShort || (data.executionMode === 'atomic' ? 'All together' : 'One by one')} tone="info" />
                </div>
                {data.riskLabel && (
                  <span className="text-[11px] font-medium text-slate-600">{data.riskLabel}</span>
                )}
              </div>

              <h1 className="text-base font-bold text-slate-900 leading-snug break-words">
                Review {data.itemCount} requested update{data.itemCount === 1 ? '' : 's'}
              </h1>

              {data.purpose && (
                <p className="text-xs text-slate-700 leading-relaxed break-words">{data.purpose}</p>
              )}

              <p className="text-[11px] text-slate-500">
                {data.executionModeLabel}
              </p>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 pt-1.5 border-t border-slate-100">
                <span>
                  By <strong className="font-medium text-slate-700">{data.agentName || 'AI Assistant'}</strong>
                </span>
                {data.businessUnitName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{data.businessUnitName}</span>
                  </>
                )}
                {data.createdAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeAge(data.createdAt)}</span>
                  </>
                )}
                {isPendingAction && data.expiresAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-amber-700">{formatExpiryHint(data.expiresAt)}</span>
                  </>
                )}
              </div>
            </section>

            {/* Security / Integrity / Lockdown Notices */}
            {data.locked && !isCompleted && (
              <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="lock" size={16} />
                  <span>Blocked by Emergency Lockdown</span>
                </div>
                <p>AI execution is currently disabled. No changes in this batch can run.</p>
              </div>
            )}

            {(!data.digestValid || !data.epochValid) && isPendingAction && (
              <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="gpp_bad" size={16} />
                  <span>Integrity Verification Failed</span>
                </div>
                <p>This batch no longer matches its original approved manifest or security epoch. Approval is blocked.</p>
              </div>
            )}

            {data.hasBlockedOrStale && isPendingAction && (
              <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="warning" size={16} />
                  <span>Conflict or Stale Record Detected</span>
                </div>
                <p>One or more records changed since this batch was prepared. Prepare a fresh batch before approving.</p>
              </div>
            )}

            {rollbackInfo && (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="undo" size={16} />
                  <span>Atomic Batch Rolled Back</span>
                </div>
                <p>{rollbackInfo.error}</p>
                <p className="font-medium">No database records were changed (0 completed).</p>
              </div>
            )}

            {isExpired && !isCompleted && (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="timer_off" size={16} />
                  <span>Batch Approval Expired</span>
                </div>
                <p>This batch can no longer be approved or executed. Ask your AI assistant to prepare a new batch.</p>
              </div>
            )}

            {isRejected && (
              <div role="status" className="rounded-xl border border-slate-300 bg-slate-100 p-3 text-xs text-slate-800 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="cancel" size={16} />
                  <span>Rejected by Owner</span>
                </div>
                <p>No business data was changed.{data.rejectionReason && data.rejectionReason !== 'owner_rejected' ? ` Reason: ${data.rejectionReason}` : ''}</p>
              </div>
            )}

            {/* Finalized Outcome Summary */}
            {(isCompleted || isPartial || data.effectiveStatus === 'failed') && (
              <div
                role="status"
                className={`rounded-xl border p-3 text-xs space-y-1 ${
                  isCompleted
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                    : isPartial
                      ? 'border-amber-300 bg-amber-50 text-amber-950'
                      : 'border-rose-200 bg-rose-50 text-rose-950'
                }`}
              >
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name={isCompleted ? 'verified' : isPartial ? 'warning' : 'error'} size={17} />
                  <span>{sMeta.label}</span>
                </div>
                <div className="flex flex-wrap gap-3 text-[11.5px] font-medium">
                  <span>{execResult?.completedCount ?? data.completedCount} completed</span>
                  {(execResult?.failedCount ?? data.failedCount) > 0 && (
                    <span>{execResult?.failedCount ?? data.failedCount} failed</span>
                  )}
                  {(data.skippedCount || 0) > 0 && <span>{data.skippedCount} skipped</span>}
                </div>
              </div>
            )}

            {/* Individual Operations */}
            <div className="space-y-2.5">
              {items.map((it) => {
                const br = it.businessReview || {};
                const iStatus = it.itemStatus || 'pending';
                const riskTone = it.riskTier === 'R1' ? 'success' : it.riskTier === 'R2' ? 'warning' : 'danger';
                return (
                  <article key={it.operationId} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-xs font-bold text-slate-900 break-words">
                          #{it.seq} · {br.title || 'Requested Change'}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 shrink-0">
                        <StatusBadge
                          label={it.riskTier === 'R1' ? 'Low' : it.riskTier === 'R2' ? 'Moderate' : 'High'}
                          tone={riskTone}
                        />
                        {iStatus !== 'pending' && (
                          <StatusBadge
                            label={iStatus === 'completed' ? 'Done' : iStatus === 'failed' ? 'Failed' : 'Skipped'}
                            tone={iStatus === 'completed' ? 'success' : iStatus === 'failed' ? 'danger' : 'neutral'}
                          />
                        )}
                      </div>
                    </div>

                    {iStatus === 'completed' && it.businessReceipt ? (
                      <ApprovalReceiptView receipt={it.businessReceipt} backHref={null} />
                    ) : (
                      <ApprovalBusinessReview businessReview={br} />
                    )}

                    {it.errorMessage && (
                      <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11.5px] text-rose-900 break-words">
                        {it.errorMessage}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>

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

            {verifyExecuteMutation.isError && !rollbackInfo && (
              <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                {getAiErrorMessage(verifyExecuteMutation.error, 'Verification failed or was cancelled. No business change occurred.')}
              </div>
            )}

            {isPendingAction && (
              <p className="text-[11px] text-slate-500 px-1 leading-relaxed">
                One fresh owner passkey verification authorizes this exact batch manifest. Any change after verification invalidates the approval.
              </p>
            )}

            {/* Collapsed Technical Details */}
            {data.technicalDetails && (
              <details className="rounded-lg border border-slate-200 bg-white overflow-hidden text-xs">
                <summary className="px-3 py-2 font-medium text-slate-600 cursor-pointer select-none flex items-center justify-between gap-2 hover:bg-slate-50">
                  <span className="inline-flex items-center gap-1.5">
                    <AppIcon name="code" size={14} />
                    <span>Technical Details</span>
                  </span>
                  <span className="text-[11px] text-slate-400">Diagnostics only</span>
                </summary>
                <dl className="px-3 py-2.5 border-t border-slate-100 space-y-1.5 text-[11px] bg-slate-50/50 font-mono">
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-slate-500">Batch ID</dt>
                    <dd className="text-slate-700 break-all">{data.technicalDetails.batchId}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-slate-500">Digest (prefix)</dt>
                    <dd className="text-slate-700">{data.technicalDetails.batchDigestPrefix}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-slate-500">Mode</dt>
                    <dd className="text-slate-700">{data.technicalDetails.executionMode}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-slate-500">Risk Tier</dt>
                    <dd className="text-slate-700">{data.technicalDetails.effectiveRiskTier}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-slate-500">Source</dt>
                    <dd className="text-slate-700">{data.technicalDetails.source}</dd>
                  </div>
                </dl>
              </details>
            )}
          </>
        )}
      </main>

      {/* Sticky Safe-Area Bottom Action Bar */}
      {data && isPendingAction && (
        <div className="fixed bottom-0 inset-x-0 z-10 bg-white/95 backdrop-blur border-t border-slate-200 px-3 pt-2.5 pb-3 cwp-safe-bottom">
          <div className="max-w-lg mx-auto space-y-2">
            <Button
              size="lg"
              variant="primary"
              icon="verified_user"
              className="w-full justify-center min-h-[46px]"
              disabled={!data.approvalEnabled || verifyExecuteMutation.isPending || rejectMutation.isPending}
              loading={verifyExecuteMutation.isPending}
              onClick={() => verifyExecuteMutation.mutate()}
            >
              {phase === 'verifying'
                ? 'Verifying Identity…'
                : phase === 'executing'
                  ? 'Executing Batch…'
                  : 'Verify & Execute'}
            </Button>

            {!confirmReject ? (
              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant="dangerOutline"
                  icon="cancel"
                  className="justify-center min-h-[40px]"
                  disabled={verifyExecuteMutation.isPending || rejectMutation.isPending}
                  onClick={() => setConfirmReject(true)}
                >
                  Reject Batch
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="notifications_active"
                  className="justify-center min-h-[40px]"
                  disabled={!data.reminderMeta?.canRemind || remindMutation.isPending || verifyExecuteMutation.isPending}
                  loading={remindMutation.isPending}
                  onClick={() => remindMutation.mutate()}
                >
                  Remind Me
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant="danger"
                  className="justify-center min-h-[40px]"
                  loading={rejectMutation.isPending}
                  onClick={() => rejectMutation.mutate()}
                >
                  Confirm Reject
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="justify-center min-h-[40px]"
                  onClick={() => setConfirmReject(false)}
                >
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default AiMobileBatchApprovalPage;
