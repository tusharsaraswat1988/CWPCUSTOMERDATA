import React, { useState } from 'react';
import { Link } from 'wouter';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import { AppIcon, Button, Card, EmptyState, StatusBadge, useToast } from '../../components/ui';
import { AiQueryState, asArray, asObject, formatIst, getAiErrorMessage, useAiQuery } from './aiHelpers';
import { formatExpiryHint, formatRelativeAge } from './ApprovalBusinessReview';

export function AiBatchApprovalsPanel({ mode = 'all', batchesQuery: externalQuery = null }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [remindingBatchId, setRemindingBatchId] = useState(null);
  const internalQuery = useAiQuery('batches', '/batches', {
    refetchInterval: 30_000,
    enabled: !externalQuery,
  });
  const batchesQuery = externalQuery || internalQuery;
  const data = asObject(batchesQuery.data);
  const allBatches = asArray(data.batches);

  const batches =
    mode === 'pending'
      ? allBatches.filter((b) => (b.effective_status || b.status) === 'pending_approval')
      : mode === 'history'
        ? allBatches.filter((b) => (b.effective_status || b.status) !== 'pending_approval')
        : allBatches;

  const approveBatchMutation = useMutation({
    mutationFn: async (batchId) => {
      const { startAuthentication } = await import('@simplewebauthn/browser');
      const start = await restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/approve/start`, {
        method: 'POST',
        body: {},
      });
      const response = await startAuthentication({ optionsJSON: start.options });
      return restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/verify-and-execute`, {
        method: 'POST',
        body: { challenge: start.challenge, response },
      });
    },
    onSuccess: (res) => {
      toast.success(
        res?.status === 'partial'
          ? `Batch partially completed (${res.completedCount} succeeded, ${res.failedCount} failed).`
          : `Batch completed (${res?.completedCount || 0} operations).`
      );
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Batch verification or execution failed.')),
  });

  const excludeMutation = useMutation({
    mutationFn: ({ batchId, operationId }) =>
      restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/exclude`, {
        method: 'POST',
        body: { excludeOperationIds: [operationId] },
      }),
    onSuccess: () => {
      toast.info('Updated batch created. Fresh owner verification is required for the updated batch.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to exclude item from batch.')),
  });

  const rejectMutation = useMutation({
    mutationFn: (batchId) =>
      restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/reject`, {
        method: 'POST',
        body: { confirm: true, reason: 'owner_rejected' },
      }),
    onSuccess: () => {
      toast.info('Batch rejected. No business data was changed.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to reject batch.')),
  });

  const remindMutation = useMutation({
    mutationFn: (batchId) => {
      setRemindingBatchId(batchId);
      return restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/remind`, {
        method: 'POST',
        body: {},
      });
    },
    onSuccess: (res) => {
      setRemindingBatchId(null);
      const st = res?.deliveryStatus || res?.status;
      if (st === 'provider_accepted' || st === 'queued') {
        toast.info(res.message || 'Batch reminder notification sent.');
      } else {
        toast.warning(res?.message || 'Unable to deliver reminder notification.');
      }
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      setRemindingBatchId(null);
      toast.error(getAiErrorMessage(err, 'Unable to send batch reminder.'));
    },
  });

  if (mode !== 'all' && batches.length === 0) return null;

  return (
    <Card
      title={mode === 'pending' ? 'Pending Batch Approvals' : mode === 'history' ? 'Batch Approval History' : 'Batch Approvals'}
      subtitle={
        mode === 'pending'
          ? 'Each batch counts as 1 pending approval and opens a single passkey verification.'
          : mode === 'history'
            ? 'Completed, partial, rejected, expired, and failed batches with individual operation receipts.'
            : `Group up to ${data.maxBatchSize || 10} pending changes into one verified review. Removing an item creates a fresh batch requiring new verification.`
      }
      actions={
        <StatusBadge
          label={data.enabled ? 'Enabled' : 'Disabled by Policy'}
          tone={data.enabled ? 'success' : 'neutral'}
        />
      }
    >
      <AiQueryState query={batchesQuery} label="Loading batch proposals…" rows={2}>
        {() =>
          batches.length === 0 ? (
            <EmptyState
              icon="layers"
              title="No batch proposals"
              description={
                data.enabled
                  ? 'Grouped approval requests appear here for single passkey verification.'
                  : 'Batch approval is currently disabled by server policy.'
              }
            />
          ) : (
            <div className="space-y-3">
              {batches.map((batch) => {
                const bp = asObject(batch.businessPresentation);
                const items = asArray(bp.items).length > 0 ? asArray(bp.items) : asArray(batch.items);
                const effStatus = batch.effective_status || batch.status;
                const isPending = effStatus === 'pending_approval';
                const modeShort = bp.executionModeShort || (batch.execution_mode === 'atomic' ? 'All together' : 'One by one');
                const modeDesc =
                  bp.executionModeLabel ||
                  (batch.execution_mode === 'atomic'
                    ? 'All changes must succeed together.'
                    : 'Each change is processed separately; some may succeed while others fail.');
                const statusLabel = bp.statusLabel || effStatus;
                const completedCount = bp.completedCount ?? items.filter((i) => i.itemStatus === 'completed').length;
                const failedCount = bp.failedCount ?? items.filter((i) => i.itemStatus === 'failed').length;
                const skippedCount = bp.skippedCount ?? items.filter((i) => i.itemStatus === 'skipped').length;
                const expiry = isPending ? formatExpiryHint(batch.expires_at) : '';
                const age = formatRelativeAge(batch.created_at);

                return (
                  <div key={batch.id} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">
                            {batch.item_count} Operation{batch.item_count === 1 ? '' : 's'}
                          </span>
                          <StatusBadge
                            label={statusLabel}
                            tone={effStatus === 'completed' ? 'success' : effStatus === 'partial' || isPending ? 'warning' : effStatus === 'expired' || effStatus === 'failed' ? 'danger' : 'neutral'}
                            dot
                          />
                          <StatusBadge label={modeShort} tone="info" />
                          {batch.source === 'mcp' && <StatusBadge label="MCP" tone="neutral" />}
                        </div>
                        {(batch.purpose || bp.purpose) && (
                          <p className="text-xs font-medium text-slate-800 break-words">{batch.purpose || bp.purpose}</p>
                        )}
                        <p className="text-[11px] text-slate-600">{modeDesc}</p>
                        {(batch.rejection_reason || bp.rejectionReason) && (
                          <p className="text-[11px] text-slate-600">
                            Reason: {batch.rejection_reason || bp.rejectionReason}
                          </p>
                        )}
                        {(effStatus === 'completed' || effStatus === 'partial' || effStatus === 'failed') && (
                          <div className="flex flex-wrap gap-2 text-[11px] font-medium pt-0.5">
                            <span className="text-emerald-700">{completedCount} completed</span>
                            {failedCount > 0 && <span className="text-rose-700">{failedCount} failed</span>}
                            {skippedCount > 0 && <span className="text-slate-600">{skippedCount} skipped</span>}
                          </div>
                        )}
                      </div>
                      <div className="text-right shrink-0 space-y-0.5">
                        <div className="text-[11px] text-slate-500 whitespace-nowrap">{formatIst(batch.created_at)}</div>
                        {expiry && <div className="text-[11px] font-medium text-amber-700">{expiry}</div>}
                        {!expiry && age && <div className="text-[11px] text-slate-400">{age}</div>}
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden">
                      {items.map((it) => (
                        <div key={it.operationId} className="px-3 py-2 flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-medium text-slate-900 break-words">
                              #{it.seq} · {it.title || it.summary || 'Business change'}
                            </div>
                            <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-2 gap-y-0.5">
                              {it.entityName && <span className="font-medium">{it.entityName}</span>}
                              {it.entityCode && <span className="font-mono">{it.entityCode}</span>}
                              <span>{it.statusLabel || it.itemStatus}</span>
                              {it.receiptCode && (
                                <span className="text-emerald-700 font-medium">Receipt: {it.receiptCode}</span>
                              )}
                            </div>
                            {it.errorMessage && (
                              <div className="text-[11px] text-rose-700 break-words">{it.errorMessage}</div>
                            )}
                          </div>
                          {isPending && (
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={() => excludeMutation.mutate({ batchId: batch.id, operationId: it.operationId })}
                            >
                              Exclude
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>

                    {isPending && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          icon="verified_user"
                          disabled={!data.enabled || approveBatchMutation.isPending}
                          loading={approveBatchMutation.isPending}
                          onClick={() => approveBatchMutation.mutate(batch.id)}
                        >
                          Verify &amp; Execute
                        </Button>
                        <Link
                          href={`/approve-batch/${encodeURIComponent(batch.id)}`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50"
                        >
                          <AppIcon name="smartphone" size={14} />
                          <span>Open Review</span>
                        </Link>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon="notifications_active"
                          disabled={!batch.can_remind || remindingBatchId === batch.id}
                          loading={remindingBatchId === batch.id}
                          onClick={() => remindMutation.mutate(batch.id)}
                        >
                          {batch.reminder_cooldown_until
                            ? 'Reminder Sent'
                            : (batch.reminder_count || 0) >= (batch.max_reminders || 3)
                              ? 'Limit Reached'
                              : 'Remind Me'}
                        </Button>
                        <Button
                          size="sm"
                          variant="dangerOutline"
                          loading={rejectMutation.isPending}
                          onClick={() => rejectMutation.mutate(batch.id)}
                        >
                          Reject Batch
                        </Button>
                      </div>
                    )}

                    <details className="text-[11px] text-slate-500">
                      <summary className="cursor-pointer inline-flex items-center gap-1 hover:text-slate-700">
                        <AppIcon name="code" size={13} />
                        <span>Technical Details</span>
                      </summary>
                      <dl className="mt-1.5 rounded bg-slate-50 border border-slate-200 px-2.5 py-2 space-y-1 font-mono break-all">
                        <div>Batch ID: {batch.id}</div>
                        <div>Mode: {batch.execution_mode}</div>
                        <div>Risk Tier: {batch.effective_risk_tier}</div>
                        {batch.batch_digest && <div>Manifest Digest: {String(batch.batch_digest).slice(0, 12)}</div>}
                      </dl>
                    </details>
                  </div>
                );
              })}
            </div>
          )
        }
      </AiQueryState>
    </Card>
  );
}
