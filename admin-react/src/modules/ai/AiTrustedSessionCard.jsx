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

export function AiTrustedSessionCard({ agents = [], defaultUnitId = null }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmStart, setConfirmStart] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const sessionQuery = useAiQuery('trusted-session', '/trusted-session', { refetchInterval: 15_000 });
  const data = asObject(sessionQuery.data);
  const active = data.activeSession || null;
  const recentUsage = asArray(data.recentUsage);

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
    onSuccess: () => {
      setConfirmStart(false);
      toast.success('Trusted Session activated (10 min / 5 append-only note actions max).');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to start trusted session.'));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (sessionId) =>
      restRequest(`/api/v1/ai/trusted-session/${encodeURIComponent(sessionId)}/revoke`, {
        method: 'POST',
        body: { confirm: true },
      }),
    onSuccess: () => {
      toast.info('Trusted Session ended immediately.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to end trusted session.'));
    },
  });

  return (
    <Card
      title="Trusted Session (Low-Risk Window)"
      subtitle="Allows only append-only customer/lead notes (max 5 actions / 10 min, no renewal)"
      actions={
        <StatusBadge
          label={
            !data.enabled
              ? 'Disabled by Policy'
              : active && remainingSeconds > 0
                ? 'Active Window'
                : 'Inactive'
          }
          tone={active && remainingSeconds > 0 ? 'warning' : 'neutral'}
          dot
        />
      }
    >
      <AiQueryState query={sessionQuery} label="Loading trusted session status..." rows={2}>
        {() => (
          <div className="space-y-3 text-xs">
            {active && remainingSeconds > 0 ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-amber-950 inline-flex items-center gap-1.5">
                    <AppIcon name="timer" size={16} />
                    <span>Trusted Execution Active</span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-sm font-bold text-amber-950">
                    <span>{formatCountdown(remainingSeconds)}</span>
                    <span>
                      {active.remainingOperations}/{active.maxOperations} left
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-amber-900 space-y-0.5">
                  <div>Agent: <strong>{active.agentName}</strong> · Unit: <strong>{active.businessUnitName}</strong></div>
                  <div>Permitted: Append-only notes on active customers &amp; leads only.</div>
                </div>
                <Button
                  size="xs"
                  variant="danger"
                  icon="stop_circle"
                  loading={revokeMutation.isPending}
                  onClick={() => revokeMutation.mutate(active.sessionId)}
                >
                  End Trusted Session
                </Button>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <p className="text-slate-700 leading-relaxed">
                  <strong>Fixed Limits:</strong> 10 minutes max · 5 successful operations max · No auto-renewal or rollover. Identity, phone, email, financial, communication, and lifecycle changes always require separate owner passkey approval.
                </p>
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                  Residual risk notice: Another person using the same authorized AI connection during an active window may perform permitted append-only note updates. End the session immediately if you step away.
                </p>

                {!data.enabled ? (
                  <p className="text-[11px] text-slate-500">
                    Enable <code>AI_TRUSTED_SESSIONS_ENABLED=true</code> on the server after DB-DEV verification to allow trusted sessions.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <label className="flex items-start gap-2 cursor-pointer text-[11px] text-slate-700">
                      <input
                        type="checkbox"
                        checked={confirmStart}
                        onChange={(e) => setConfirmStart(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        I understand this enables append-only notes on active records for up to 10 minutes / 5 operations via {activeAgent?.display_name || 'the connected AI agent'}.
                      </span>
                    </label>
                    <Button
                      size="sm"
                      variant="primary"
                      icon="verified_user"
                      disabled={!confirmStart || !activeAgent || data.locked || activateMutation.isPending}
                      loading={activateMutation.isPending}
                      onClick={() => activateMutation.mutate()}
                    >
                      Start Trusted Session (Passkey)
                    </Button>
                  </div>
                )}
              </div>
            )}

            {recentUsage.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Recent Session Activity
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
