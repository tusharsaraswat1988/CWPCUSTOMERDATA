import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import { AppIcon, Button, Card, StatusBadge, useToast } from '../../components/ui';
import {
  AiQueryState,
  asArray,
  asObject,
  formatIst,
  getAiErrorMessage,
  useAiQuery,
} from './aiHelpers';

function formatCountdown(totalSec) {
  const sec = Math.max(0, Number(totalSec) || 0);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const DEFAULT_ALLOWED_CATEGORIES = [
  { key: 'internal_notes', label: 'Internal CRM notes' },
  { key: 'customer_name_spelling', label: 'Minor customer display-name corrections' },
  { key: 'routine_lead_stage', label: 'Approved routine lead updates' },
];

export function AiTrustedSessionCard({ agents = [], defaultUnitId = null }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmStart, setConfirmStart] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const sessionQuery = useAiQuery('trusted-session', '/trusted-session', { refetchInterval: 15_000 });
  const data = asObject(sessionQuery.data);
  const active = data.activeSession || null;
  const recentUsage = asArray(data.recentUsage);

  const profileLabel = active?.profileLabel || data.profileLabel || 'Balanced';
  const ttlMinutes = Number(active ? Math.round((new Date(active.expiresAt) - new Date(active.activatedAt)) / 60000) : data.ttlMinutes) || 30;
  const maxOperations = Number(active?.maxOperations || data.maxOperations) || 15;
  const maxBatchSize = Number(data.maxBatchSize) || 10;
  const allowedCategories = asArray(data.allowedActionCategories).length > 0
    ? asArray(data.allowedActionCategories)
    : DEFAULT_ALLOWED_CATEGORIES;

  useEffect(() => {
    if (!active?.expiresAt) return undefined;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active?.expiresAt]);

  const remainingSeconds = active?.expiresAt
    ? Math.max(0, Math.floor((new Date(active.expiresAt).getTime() - nowTick) / 1000))
    : 0;

  const activeAgent = agents.find((a) => a.status === 'active') || agents[0] || null;

  const activateMutation = useMutation({
    mutationFn: async () => {
      const { startAuthentication } = await import('@simplewebauthn/browser');
      const payload = {
        agentId: activeAgent?.id,
        businessUnitId: defaultUnitId,
        confirm: true,
      };
      const start = await restRequest('/api/v1/ai/trusted-session/activate/start', {
        method: 'POST',
        body: payload,
      });
      const response = await startAuthentication({ optionsJSON: start.options });
      return restRequest('/api/v1/ai/trusted-session/activate/finish', {
        method: 'POST',
        body: {
          ...payload,
          oauthGrantId: start.scope?.oauthGrantId,
          challenge: start.challenge,
          response,
        },
      });
    },
    onSuccess: (res) => {
      setConfirmStart(false);
      const mins = res?.ttlMinutes || ttlMinutes;
      const ops = res?.maxOperations || maxOperations;
      toast.success(`${res?.profileLabel || profileLabel} AI Delegation activated (${mins} min / ${ops} low-risk ops max).`);
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to start AI delegation.'));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (sessionId) =>
      restRequest(`/api/v1/ai/trusted-session/${encodeURIComponent(sessionId)}/revoke`, {
        method: 'POST',
        body: { confirm: true },
      }),
    onSuccess: () => {
      toast.info('AI Delegation revoked immediately.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to revoke AI delegation.'));
    },
  });

  return (
    <Card
      title={`${profileLabel} AI Delegation`}
      subtitle={`Duration: ${ttlMinutes} minutes · Max ${maxOperations} low-risk operations · Batch limit: ${maxBatchSize}`}
      actions={
        <StatusBadge
          label={
            !data.enabled
              ? 'Disabled by Policy'
              : active && remainingSeconds > 0
                ? `${profileLabel} Active`
                : 'Inactive'
          }
          tone={active && remainingSeconds > 0 ? 'warning' : 'neutral'}
          dot
        />
      }
    >
      <AiQueryState query={sessionQuery} label="Loading delegation status..." rows={2}>
        {() => (
          <div className="space-y-3 text-xs min-w-0">
            {active && remainingSeconds > 0 ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2.5 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-amber-950 inline-flex items-center gap-1.5">
                    <AppIcon name="timer" size={16} />
                    <span>{profileLabel} Delegation Active</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-sm font-bold text-amber-950">
                    <span data-testid="delegation-remaining-time">{formatCountdown(remainingSeconds)}</span>
                    <span data-testid="delegation-remaining-ops">
                      {active.remainingOperations}/{active.maxOperations} left
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-amber-900 space-y-1 break-words">
                  <div>
                    Agent: <strong>{active.agentName}</strong> · Unit: <strong>{active.businessUnitName}</strong>
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {allowedCategories.map((cat) => (
                      <li key={cat.key}>{cat.label}</li>
                    ))}
                  </ul>
                  <div className="font-medium text-amber-950 pt-0.5">
                    Financial and security operations excluded.
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="xs"
                    variant="danger"
                    icon="stop_circle"
                    loading={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate(active.sessionId)}
                  >
                    Revoke Delegation
                  </Button>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5 min-w-0">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                  <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                    <div className="text-slate-500">Duration</div>
                    <div className="font-semibold text-slate-900">{ttlMinutes} minutes</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                    <div className="text-slate-500">Maximum operations</div>
                    <div className="font-semibold text-slate-900">{maxOperations}</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                    <div className="text-slate-500">Batch limit</div>
                    <div className="font-semibold text-slate-900">{maxBatchSize} items</div>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-slate-700">Allowed operations:</div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-700">
                    {allowedCategories.map((cat) => (
                      <li key={cat.key}>{cat.label}</li>
                    ))}
                  </ul>
                  <p className="text-[11px] font-medium text-slate-800 pt-1">
                    Financial and security operations excluded. No auto-renewal or stacking.
                  </p>
                </div>

                {!data.enabled ? (
                  <p className="text-[11px] text-slate-500 break-words">
                    Enable <code>AI_TRUSTED_SESSIONS_ENABLED=true</code> on the server to allow {profileLabel.toLowerCase()} AI delegation.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <label className="flex items-start gap-2 cursor-pointer text-[11px] text-slate-700">
                      <input
                        type="checkbox"
                        checked={confirmStart}
                        onChange={(e) => setConfirmStart(e.target.checked)}
                        className="mt-0.5 shrink-0"
                      />
                      <span>
                        I authorize {activeAgent?.display_name || 'the connected AI agent'} for the allowed low-risk operations above (max {ttlMinutes} min / {maxOperations} ops).
                      </span>
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        icon="verified_user"
                        disabled={!confirmStart || !activeAgent || data.locked || activateMutation.isPending}
                        loading={activateMutation.isPending}
                        onClick={() => activateMutation.mutate()}
                      >
                        Activate with Passkey
                      </Button>
                      {confirmStart && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={activateMutation.isPending}
                          onClick={() => setConfirmStart(false)}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {recentUsage.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Recent Delegated Activity
                </div>
                <ol className="divide-y divide-slate-100 rounded-md border border-slate-200 px-3">
                  {recentUsage.map((u) => (
                    <li key={u.operation_id} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate text-slate-800">
                        #{u.sequence_number} · {u.business_summary || u.capability_key}
                      </span>
                      <span className="text-slate-500 shrink-0">{formatIst(u.consumed_at)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}
      </AiQueryState>
    </Card>
  );
}
