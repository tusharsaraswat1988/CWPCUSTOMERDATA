import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import { AppIcon, Button, Card, EmptyState, StatusBadge, useToast } from '../../components/ui';
import { AiQueryState, asArray, asObject, formatIst, getAiErrorMessage, useAiQuery } from './aiHelpers';

export function AiBatchApprovalsPanel() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const batchesQuery = useAiQuery('batches', '/batches', { refetchInterval: 30_000 });
  const data = asObject(batchesQuery.data);
  const batches = asArray(data.batches);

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

  const cancelMutation = useMutation({
    mutationFn: (batchId) =>
      restRequest(`/api/v1/ai/batches/${encodeURIComponent(batchId)}/cancel`, {
        method: 'POST',
        body: { confirm: true },
      }),
    onSuccess: () => {
      toast.info('Batch cancelled.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to cancel batch.')),
  });

  return (
    <Card
      title="Batch Approvals"
      subtitle={`Group up to ${data.maxBatchSize || 10} pending changes into one verified review. Removing an item creates a fresh batch requiring new verification.`}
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
                const isPending = batch.status === 'pending_approval';
                const modeShort = bp.executionModeShort || (batch.execution_mode === 'atomic' ? 'All together' : 'One by one');
                const modeDesc =
                  bp.executionModeLabel ||
                  (batch.execution_mode === 'atomic'
                    ? 'All changes must succeed together.'
                    : 'Each change is processed separately; some may succeed while others fail.');
                const statusLabel = bp.statusLabel || batch.status;
                const completedCount = bp.completedCount ?? items.filter((i) => i.itemStatus === 'completed').length;
                const failedCount = bp.failedCount ?? items.filter((i) => i.itemStatus === 'failed').length;
                const skippedCount = bp.skippedCount ?? items.filter((i) => i.itemStatus === 'skipped').length;

                return (
                  <div key={batch.id} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">
                            {batch.item_count} Proposed Change{batch.item_count === 1 ? '' : 's'}
                          </span>
                          <StatusBadge
                            label={statusLabel}
                            tone={batch.status === 'completed' ? 'success' : batch.status === 'partial' ? 'warning' : batch.status === 'pending_approval' ? 'warning' : 'neutral'}
                            dot
                          />
                          <StatusBadge label={modeShort} tone="info" />
                        </div>
                        <p className="text-[11px] text-slate-600">{modeDesc}</p>
                        {(batch.status === 'completed' || batch.status === 'partial' || batch.status === 'failed') && (
                          <div className="flex flex-wrap gap-2 text-[11px] font-medium pt-0.5">
                            <span className="text-emerald-700">{completedCount} completed</span>
                            {failedCount > 0 && <span className="text-rose-700">{failedCount} failed</span>}
                            {skippedCount > 0 && <span className="text-slate-600">{skippedCount} skipped</span>}
                          </div>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-500 whitespace-nowrap">{formatIst(batch.created_at)}</span>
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
                          Verify &amp; Execute Batch
                        </Button>
                        <Button
                          size="sm"
                          variant="dangerOutline"
                          loading={cancelMutation.isPending}
                          onClick={() => cancelMutation.mutate(batch.id)}
                        >
                          Cancel Batch
                        </Button>
                      </div>
                    )}

                    <details className="text-[11px] text-slate-500">
                      <summary className="cursor-pointer inline-flex items-center gap-1 hover:text-slate-700">
                        <AppIcon name="code" size={13} />
                        <span>Technical Details</span>
                      </summary>
                      <dl className="mt-1.5 rounded bg-slate-50 border border-slate-200 px-2.5 py-2 space-y-1 font-mono">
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
