import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import { Button, Card, EmptyState, StatusBadge, useToast } from '../../components/ui';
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
      toast.info('Updated batch manifest created. Fresh approval applies to the exact new manifest.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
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
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to cancel batch.')),
  });

  return (
    <Card
      title="Batch Approvals"
      subtitle={`Immutable manifests (max ${data.maxBatchSize || 10} operations). Excluding an item creates a new manifest requiring fresh verification.`}
      actions={
        <StatusBadge
          label={data.enabled ? 'Enabled' : 'Disabled by Policy'}
          tone={data.enabled ? 'success' : 'neutral'}
        />
      }
    >
      <AiQueryState query={batchesQuery} label="Loading batch proposals..." rows={2}>
        {() =>
          batches.length === 0 ? (
            <EmptyState
              icon="layers"
              title="No batch proposals"
              description={
                data.enabled
                  ? 'Select eligible pending approvals to group them into a single verified batch.'
                  : 'Batch approval is disabled until AI_BATCH_APPROVAL_ENABLED=true is configured after verification.'
              }
            />
          ) : (
            <div className="space-y-3">
              {batches.map((batch) => {
                const items = asArray(batch.items);
                const isPending = batch.status === 'pending_approval';
                return (
                  <div key={batch.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {batch.item_count} Operation{batch.item_count === 1 ? '' : 's'}
                        </span>
                        <StatusBadge label={`Risk ${batch.effective_risk_tier}`} tone={batch.effective_risk_tier === 'R3' ? 'danger' : 'warning'} />
                        <StatusBadge label={batch.execution_mode === 'atomic' ? 'All-or-nothing' : 'Per-item'} tone="info" />
                        <StatusBadge label={batch.status} tone={batch.status === 'completed' ? 'success' : batch.status === 'partial' ? 'warning' : 'neutral'} />
                      </div>
                      <span className="text-[11px] text-slate-500">{formatIst(batch.created_at)}</span>
                    </div>

                    <div className="divide-y divide-slate-100 rounded border border-slate-100">
                      {items.map((it) => (
                        <div key={it.operationId} className="px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-slate-800 truncate">
                              #{it.seq} · {it.summary || it.capabilityKey}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Risk {it.riskTier} · Status: {it.itemStatus}
                              {it.errorMessage ? ` · ${it.errorMessage}` : ''}
                            </div>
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
