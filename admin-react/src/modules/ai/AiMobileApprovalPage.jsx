import React, { useRef, useState } from 'react';
import { Link } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import { AppIcon, Button, StatusBadge, useToast } from '../../components/ui';
import {
  asArray,
  customerOverviewHref,
  formatIst,
  getAiErrorMessage,
  getApprovalStateMeta,
} from './aiHelpers';

function parseDiff(change, idx) {
  const label = change?.label || `Field ${idx + 1}`;
  if (change?.before !== undefined || change?.after !== undefined) {
    return { label, before: change.before ?? '—', after: change.after ?? change.value ?? '—' };
  }
  const val = String(change?.value ?? '—');
  if (val.includes('→')) {
    const [before, ...rest] = val.split('→');
    return { label, before: before.trim() || '—', after: rest.join('→').trim() || '—' };
  }
  return { label, before: '—', after: val };
}

function RiskTierBadge({ tier }) {
  if (!tier) return null;
  const tone = tier === 'R4' || tier === 'R3' ? 'danger' : tier === 'R2' ? 'warning' : 'info';
  return <StatusBadge label={`Risk ${tier}`} tone={tone} />;
}

export function AiMobileApprovalPage({ operationId }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmReject, setConfirmReject] = useState(false);
  const [receipt, setReceipt] = useState(null);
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
      try {
        const { startAuthentication } = await import('@simplewebauthn/browser');
        const start = await restRequest(`/api/v1/ai/approvals/${encodeURIComponent(operationId)}/start`, {
          method: 'POST',
          body: {},
        });
        const response = await startAuthentication({ optionsJSON: start.options });
        return await restRequest(`/api/v1/ai/approvals/${encodeURIComponent(operationId)}/verify-and-execute`, {
          method: 'POST',
          body: { challenge: start.challenge, response },
        });
      } finally {
        inFlightRef.current = false;
      }
    },
    onSuccess: (data) => {
      if (!data) return;
      if (data?.approvedOnly) {
        toast.warning(data.executionError || 'Owner passkey verified, but execution did not complete.');
      } else {
        setReceipt(data);
        toast.success('Verified & executed. Receipt recorded.');
      }
      queryClient.invalidateQueries({ queryKey: ['cwp-mobile-approval', operationId] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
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
      toast.info('Action rejected. No business change occurred.');
      queryClient.invalidateQueries({ queryKey: ['cwp-mobile-approval', operationId] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to reject action.'));
    },
  });

  const data = reviewQuery.data || null;
  const activeReceipt = receipt || data?.receipt || null;
  const statusMeta = getApprovalStateMeta(activeReceipt ? 'completed' : data?.approvalExpired ? 'expired' : data?.status);
  const diffRows = asArray(data?.changes).map(parseDiff);
  const sideEffects = asArray(data?.materialSideEffects);

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 flex flex-col">
      {/* Compact Sticky Header */}
      <header className="sticky top-0 z-10 bg-white border-b border-slate-200 px-3 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#0E141B] text-[#05EAF5] flex items-center justify-center shrink-0">
            <AppIcon name="verified_user" size={18} />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold leading-tight truncate">Owner Approval</h1>
            <p className="text-[11px] text-slate-500 truncate">CWP Detailers &amp; Motors</p>
          </div>
        </div>
        <Link
          href="/ai-intelligence?tab=approvals"
          className="text-xs font-medium text-sky-700 hover:text-sky-900 shrink-0 px-2 py-1 rounded-md hover:bg-slate-100"
        >
          Approval Centre
        </Link>
      </header>

      <main className="flex-1 w-full max-w-lg mx-auto px-3 py-4 space-y-3">
        {reviewQuery.isPending && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600 flex items-center gap-2">
            <AppIcon name="progress_activity" size={16} className="animate-spin text-sky-600" />
            <span>Loading authoritative action details...</span>
          </div>
        )}

        {reviewQuery.isError && (
          <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-2 text-xs text-rose-900">
            <div className="font-semibold inline-flex items-center gap-1.5">
              <AppIcon name="error" size={16} />
              <span>Approval Unavailable</span>
            </div>
            <p>{getAiErrorMessage(reviewQuery.error, 'This approval link is invalid, expired, or belongs to another account.')}</p>
            <Link
              href="/ai-intelligence?tab=approvals"
              className="inline-flex items-center gap-1.5 mt-1 px-3 py-1.5 rounded-lg bg-white border border-rose-300 font-medium text-rose-900"
            >
              Open Approval Centre
            </Link>
          </div>
        )}

        {data && (
          <>
            {/* Status & Risk Summary */}
            <section className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusBadge label={statusMeta.label} tone={statusMeta.tone} dot />
                <div className="flex items-center gap-1.5">
                  <RiskTierBadge tier={data.riskTier} />
                  {typeof data.reversible === 'boolean' && (
                    <StatusBadge
                      label={data.reversible ? 'Reversible' : 'Non-reversible'}
                      tone={data.reversible ? 'success' : 'warning'}
                    />
                  )}
                </div>
              </div>

              <h2 className="text-base font-semibold text-slate-900 break-words">{data.summary}</h2>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                <div>
                  <dt className="text-slate-400">Business Unit</dt>
                  <dd className="font-medium text-slate-800 break-words">{data.businessUnitName || '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Requesting AI</dt>
                  <dd className="font-medium text-slate-800 break-words">{data.agentName || 'AI Assistant'}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Requested (IST)</dt>
                  <dd className="text-slate-800">{formatIst(data.occurredAt)}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Expires (IST)</dt>
                  <dd className="text-slate-800">{data.expiresAt ? formatIst(data.expiresAt) : 'Upon approval (2 min)'}</dd>
                </div>
              </dl>
            </section>

            {/* Exact Proposed Changes */}
            {diffRows.length > 0 && (
              <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  Exact Proposed Changes
                </div>
                <div className="divide-y divide-slate-100">
                  {diffRows.map((row) => (
                    <div key={row.label} className="px-3.5 py-2.5 text-xs space-y-1">
                      <div className="font-semibold text-slate-700">{row.label}</div>
                      <div className="grid grid-cols-1 gap-1">
                        {row.before !== '—' && (
                          <div className="rounded bg-slate-50 px-2 py-1 text-slate-500 line-through break-words">
                            {row.before}
                          </div>
                        )}
                        <div className="rounded bg-sky-50 px-2 py-1 text-slate-900 font-medium break-words">
                          {row.after}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Material Side Effects */}
            {sideEffects.length > 0 && (
              <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="info" size={15} />
                  <span>Material Side Effects</span>
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                  {sideEffects.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </section>
            )}

            {/* Completion Receipt */}
            {activeReceipt && (
              <section role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 space-y-2 text-xs text-emerald-950">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="verified" size={18} />
                  <span>Completed — Permanent Receipt</span>
                </div>
                {activeReceipt.customerCode && (
                  <p>
                    Record Code: <strong className="font-mono">{activeReceipt.customerCode}</strong>
                  </p>
                )}
                {activeReceipt.customerId && (
                  <Link
                    href={customerOverviewHref(activeReceipt.customerId)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 text-white font-medium text-xs"
                  >
                    <AppIcon name="folder_shared" size={15} />
                    <span>Open Record</span>
                  </Link>
                )}
              </section>
            )}

            {/* Safety Notice */}
            {!activeReceipt && data.status === 'pending_approval' && (
              <p className="text-[11px] text-slate-500 px-1 leading-relaxed">
                Review only when stationary. Opening this screen or tapping a notification never executes a business change — fresh owner passkey verification is required.
              </p>
            )}

            {/* Error Notice */}
            {verifyExecuteMutation.isError && (
              <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
                {getAiErrorMessage(verifyExecuteMutation.error, 'Verification failed or cancelled. No change occurred.')}
              </div>
            )}

            {/* Primary / Secondary One-Handed Actions */}
            {!activeReceipt && data.status === 'pending_approval' && (
              <div className="sticky bottom-0 bg-slate-50/95 pt-2 pb-4 space-y-2">
                <Button
                  size="lg"
                  variant="primary"
                  icon="verified_user"
                  className="w-full justify-center min-h-[48px]"
                  disabled={!data.approvalEnabled || verifyExecuteMutation.isPending || rejectMutation.isPending}
                  loading={verifyExecuteMutation.isPending}
                  onClick={() => verifyExecuteMutation.mutate()}
                >
                  {data.canExecuteAfterApproval ? 'Verify & Execute' : 'Verify Passkey & Approve'}
                </Button>

                {!confirmReject ? (
                  <Button
                    size="md"
                    variant="dangerOutline"
                    icon="cancel"
                    className="w-full justify-center min-h-[44px]"
                    disabled={verifyExecuteMutation.isPending || rejectMutation.isPending}
                    onClick={() => setConfirmReject(true)}
                  >
                    Reject
                  </Button>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      size="md"
                      variant="danger"
                      className="justify-center min-h-[44px]"
                      loading={rejectMutation.isPending}
                      onClick={() => rejectMutation.mutate()}
                    >
                      Confirm Reject
                    </Button>
                    <Button
                      size="md"
                      variant="secondary"
                      className="justify-center min-h-[44px]"
                      onClick={() => setConfirmReject(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default AiMobileApprovalPage;
