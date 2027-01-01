import React, { useRef, useState } from 'react';
import { Link } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import BrandLogo from '../../lib/BrandLogo';
import { restRequest } from '../../lib/apiClient';
import { AppIcon, Button, StatusBadge, useToast } from '../../components/ui';
import { asArray, getAiErrorMessage, getApprovalStateMeta } from './aiHelpers';
import {
  ApprovalBusinessReview,
  ApprovalReceiptView,
  TechnicalDetailsDisclosure,
  formatExpiryHint,
  formatRelativeAge,
} from './ApprovalBusinessReview';

export function AiMobileApprovalPage({ operationId }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmReject, setConfirmReject] = useState(false);
  const [phase, setPhase] = useState('idle'); // idle | verifying | executing
  const [receipt, setReceipt] = useState(null);
  const [reminderFeedback, setReminderFeedback] = useState(null);
  const inFlightRef = useRef(false);

  const reviewQuery = useQuery({
    queryKey: ['cwp-mobile-approval', operationId],
    queryFn: () => restRequest(`/api/v1/ai/approvals/${encodeURIComponent(operationId)}/review`),
    enabled: Boolean(operationId),
    retry: false,
  });

  const verifyExecuteMutation = useMutation({
    mutationFn: async () => {
      if (inFlightRef.current) return null;
      inFlightRef.current = true;
      setPhase('verifying');
      try {
        const { startAuthentication } = await import('@simplewebauthn/browser');
        const start = await restRequest(`/api/v1/ai/approvals/${encodeURIComponent(operationId)}/start`, {
          method: 'POST',
          body: {},
        });
        const response = await startAuthentication({ optionsJSON: start.options });
        setPhase('executing');
        return await restRequest(`/api/v1/ai/approvals/${encodeURIComponent(operationId)}/verify-and-execute`, {
          method: 'POST',
          body: { challenge: start.challenge, response },
        });
      } finally {
        setPhase('idle');
        inFlightRef.current = false;
      }
    },
    onSuccess: (data) => {
      if (!data) return;
      if (data?.approvedOnly) {
        toast.warning(data.executionError || 'Identity verified, but execution did not complete.');
      } else {
        setReceipt(data);
        toast.success('Verified and executed. Receipt saved.');
      }
      queryClient.invalidateQueries({ queryKey: ['cwp-mobile-approval', operationId] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Verification was cancelled or failed. No business change occurred.'));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/ai/approvals/${encodeURIComponent(operationId)}/reject`, {
        method: 'POST',
        body: { confirm: true },
      }),
    onSuccess: () => {
      setConfirmReject(false);
      toast.info('Request rejected. No business change occurred.');
      queryClient.invalidateQueries({ queryKey: ['cwp-mobile-approval', operationId] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to reject request.'));
    },
  });

  const remindMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/ai/approvals/${encodeURIComponent(operationId)}/remind`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res) => {
      setReminderFeedback({ status: res?.deliveryStatus || res?.status, message: res?.message || 'Reminder requested.' });
      queryClient.invalidateQueries({ queryKey: ['cwp-mobile-approval', operationId] });
    },
    onError: (err) => {
      setReminderFeedback({ status: 'error', message: getAiErrorMessage(err, 'Unable to send reminder.') });
    },
  });

  const data = reviewQuery.data || null;
  const br = data?.businessReview || null;
  const activeBusinessReceipt = data?.businessReceipt || (receipt ? {
    outcome: 'completed',
    outcomeLabel: 'Successfully Completed',
    headline: br?.title || data?.summary || 'Action completed',
    summary: 'Your verified business change has been saved.',
    entityName: br?.entity?.name || null,
    entityCode: receipt.customerCode || br?.entity?.code || null,
    customerId: receipt.customerId || null,
    customerCode: receipt.customerCode || null,
    dataChanged: true,
    nextActionLabel: receipt.customerCode ? `Open Record ${receipt.customerCode}` : 'Open Record',
    changedItems: asArray(br?.changes).filter((c) => c.mode !== 'info').slice(0, 6).map((c) => ({ label: c.label, value: c.after })),
    agentName: br?.requestMeta?.agentName || data?.agentName,
  } : null);

  const isExpired = Boolean(data?.approvalExpired || data?.proposalExpired || br?.status === 'expired');
  const isRejected = br?.status === 'rejected';
  const isBlockedPolicy = Boolean(data?.locked || (data?.status === 'blocked' && !isExpired && !isRejected));
  const isCompleted = Boolean(activeBusinessReceipt?.outcome === 'completed' || data?.status === 'completed');
  const isPendingAction = data?.status === 'pending_approval' && !isExpired && !isCompleted && !data?.locked;

  const statusKey = phase === 'verifying'
    ? 'verifying'
    : phase === 'executing'
      ? 'executing'
      : isCompleted
        ? 'completed'
        : isRejected
          ? 'rejected'
          : isExpired
            ? 'expired'
            : isBlockedPolicy
              ? 'blocked'
              : data?.status || 'pending_approval';

  const statusMeta = statusKey === 'verifying'
    ? { label: 'Verifying identity…', tone: 'info' }
    : statusKey === 'executing'
      ? { label: 'Executing…', tone: 'info' }
      : getApprovalStateMeta(statusKey);

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 flex flex-col overflow-x-clip">
      {/* Compact Brand Header */}
      <header className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-slate-200 px-3 py-2 flex items-center justify-between gap-2 cwp-safe-top">
        <div className="flex items-center gap-2 min-w-0">
          <BrandLogo slot="compactMark" alt="CWP" className="w-7 h-7 rounded-md object-contain shrink-0" />
          <div className="min-w-0">
            <div className="text-[13px] font-bold leading-tight truncate text-slate-900">Owner Approval</div>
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

      <main className="flex-1 w-full max-w-lg mx-auto px-3 py-3 space-y-3 pb-28">
        {reviewQuery.isPending && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600 flex items-center gap-2">
            <AppIcon name="progress_activity" size={16} className="animate-spin text-sky-600" />
            <span>Loading approval request…</span>
          </div>
        )}

        {reviewQuery.isError && (
          <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-2.5 text-xs text-rose-900">
            <div className="font-semibold inline-flex items-center gap-1.5 text-sm">
              <AppIcon name="error" size={17} />
              <span>Approval Request Unavailable</span>
            </div>
            <p className="leading-relaxed">
              {getAiErrorMessage(reviewQuery.error, 'This approval link may have expired, been removed, or belongs to a different account.')}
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
            {/* Action Title + Status Header */}
            <section className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <StatusBadge label={statusMeta.label} tone={statusMeta.tone} dot />
                {br?.riskLabel && (
                  <span className="text-[11px] font-medium text-slate-500">{br.riskLabel}</span>
                )}
              </div>

              <h1 className="text-base font-bold text-slate-900 leading-snug break-words">
                {br?.title || data.summary}
              </h1>

              {/* Request Age & Expiry Compact Metadata */}
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 pt-1.5 border-t border-slate-100">
                <span>
                  By <strong className="font-medium text-slate-700">{br?.requestMeta?.agentName || data.agentName || 'AI Assistant'}</strong>
                </span>
                {br?.requestMeta?.occurredAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeAge(br.requestMeta.occurredAt)}</span>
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

            {/* Security Lockdown / Expired / Rejected Notices */}
            {data.locked && !isCompleted && (
              <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1.5">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="lock" size={16} />
                  <span>Blocked by Emergency Lockdown</span>
                </div>
                <p>AI execution is currently disabled. No business changes can be approved until protection is restored in Owner Security.</p>
                <Link
                  href="/ai-intelligence?tab=security"
                  className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-amber-900 underline"
                >
                  Open Owner Security
                </Link>
              </div>
            )}

            {isExpired && !isCompleted && (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 space-y-1.5">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="timer_off" size={16} />
                  <span>Approval Request Expired</span>
                </div>
                <p>This request is no longer valid and cannot be executed. Ask your AI assistant to submit a fresh request if still needed.</p>
              </div>
            )}

            {isRejected && !isCompleted && (
              <div role="status" className="rounded-xl border border-slate-300 bg-slate-100 p-3 text-xs text-slate-800 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="cancel" size={16} />
                  <span>Rejected by Owner</span>
                </div>
                <p>No business data was changed.</p>
              </div>
            )}

            {/* Permanent Receipt (completed or failed) */}
            {activeBusinessReceipt && (
              <ApprovalReceiptView
                receipt={activeBusinessReceipt}
                backHref="/ai-intelligence?tab=approvals"
              />
            )}

            {/* Full Business-Language Proposal Review */}
            {!isCompleted && (
              <ApprovalBusinessReview
                businessReview={br}
                fallbackChanges={asArray(data.changes)}
              />
            )}

            {/* Reminder Feedback */}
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

            {/* Inline Execution / Verification Error */}
            {verifyExecuteMutation.isError && (
              <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                {getAiErrorMessage(verifyExecuteMutation.error, 'Verification failed or was cancelled. No business change occurred.')}
              </div>
            )}

            {/* Safety Notice for Active Review */}
            {isPendingAction && (
              <p className="text-[11px] text-slate-500 px-1 leading-relaxed">
                Opening this screen or tapping a notification never executes a change. Fresh owner passkey verification is required.
              </p>
            )}

            {/* Collapsed Technical Details */}
            <TechnicalDetailsDisclosure details={data.technicalDetails} />

            {/* Back to Inbox Link for non-receipt terminal states */}
            {(isExpired || isRejected || isBlockedPolicy) && !activeBusinessReceipt && (
              <Link
                href="/ai-intelligence?tab=approvals"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <AppIcon name="inbox" size={15} />
                <span>Back to Approval Inbox</span>
              </Link>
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
                  ? 'Executing…'
                  : data.canExecuteAfterApproval
                    ? 'Verify & Execute'
                    : 'Verify Passkey & Approve'}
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
                  Reject Request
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

export default AiMobileApprovalPage;
