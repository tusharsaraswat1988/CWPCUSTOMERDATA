import React, { useState } from 'react';
import { Link } from 'wouter';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import {
  AppIcon,
  Button,
  Card,
  Dialog,
  EmptyState,
  Input,
  StatusBadge,
  useToast,
} from '../../components/ui';
import {
  AiQueryState,
  asArray,
  asObject,
  formatIst,
  getAiErrorMessage,
  humanize,
  registerPasskeyAction,
  useAiQuery,
  verifyPasskeyAction,
} from './aiHelpers';
import { AiTrustedSessionCard } from './AiTrustedSessionCard';
import { AiOwnerDevicesCard } from './AiOwnerDevicesCard';

function SinglePasskeyRevokeRow({ reference }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [proof, setProof] = useState('');

  const revokeOneMutation = useMutation({
    mutationFn: (value) =>
      restRequest('/api/v1/ai/security/recovery/revoke-one', {
        method: 'POST',
        body: { reference, proof: value, confirm: true },
      }),
    onSuccess: () => {
      setOpen(false);
      setProof('');
      toast.info('Passkey revoked and previous AI approvals invalidated.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      setProof('');
      toast.error(getAiErrorMessage(err, 'Passkey revocation denied. Check recovery authorization.'));
    },
  });

  if (!open) {
    return (
      <Button size="xs" variant="dangerOutline" onClick={() => setOpen(true)}>
        Revoke Passkey
      </Button>
    );
  }

  return (
    <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 p-3 space-y-2 text-xs">
      <p className="text-rose-900">
        Revoking this passkey locks AI access and invalidates previous approvals. Other active passkeys remain registered.
      </p>
      <Input
        label="Independent Recovery Authorization"
        type="password"
        autoComplete="off"
        value={proof}
        onChange={(e) => setProof(e.target.value)}
        placeholder="43-character recovery code"
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="xs"
          variant="danger"
          disabled={proof.length !== 43 || revokeOneMutation.isPending}
          loading={revokeOneMutation.isPending}
          onClick={() => {
            const val = proof;
            setProof('');
            revokeOneMutation.mutate(val);
          }}
        >
          Confirm Revocation
        </Button>
        <Button
          size="xs"
          variant="secondary"
          disabled={revokeOneMutation.isPending}
          onClick={() => {
            setProof('');
            setOpen(false);
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function AiOwnerSecurityPanel() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const securityQuery = useAiQuery('security', '/security');
  const readinessQuery = useAiQuery('readiness', '/readiness');
  const credentialsQuery = useAiQuery('credentials', '/security/credentials');
  const historyQuery = useAiQuery('security-history', '/security/history?limit=100');
  const commandQuery = useAiQuery('command-centre', '/security/command-centre', { refetchInterval: 30_000 });

  const security = asObject(securityQuery.data);
  const readiness = asObject(readinessQuery.data);
  const credData = asObject(credentialsQuery.data);
  const cmdData = asObject(commandQuery.data);

  const credentials = asArray(credData.credentials);
  const activeCredentials = credentials.filter((c) => c?.status === 'active');
  const hasActivePasskey = activeCredentials.length > 0;
  const isLocked = Boolean(security.locked ?? readiness.locked);

  const [lockDialogOpen, setLockDialogOpen] = useState(false);
  const [restoreConfirm, setRestoreConfirm] = useState(false);
  const [addPasskeyExpanded, setAddPasskeyExpanded] = useState(false);
  const [enrollProof, setEnrollProof] = useState('');
  const [revokeAllProof, setRevokeAllProof] = useState('');
  const [revokeAllConfirm, setRevokeAllConfirm] = useState(false);

  const lockdownMutation = useMutation({
    mutationFn: () => restRequest('/api/v1/ai/security/lockdown', { method: 'POST', body: {} }),
    onSuccess: () => {
      setLockDialogOpen(false);
      toast.warning('Emergency AI lockdown activated. All active AI tokens and grants invalidated.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to activate emergency lockdown.'));
    },
  });

  const restoreMutation = useMutation({
    mutationFn: () => verifyPasskeyAction('/security/restore', { confirm: true }),
    onSuccess: () => {
      setRestoreConfirm(false);
      toast.success('Protected execution restored. Connections must be explicitly reauthorized.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Passkey restoration failed. Emergency lock remains active.'));
    },
  });

  const enrollMutation = useMutation({
    mutationFn: (proofVal) => registerPasskeyAction(proofVal),
    onSuccess: () => {
      setEnrollProof('');
      setAddPasskeyExpanded(false);
      toast.success('Owner passkey registered successfully.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      setEnrollProof('');
      toast.error(getAiErrorMessage(err, 'Passkey registration failed. Request a fresh setup code if needed.'));
    },
  });

  const revokeAllMutation = useMutation({
    mutationFn: (proofVal) =>
      restRequest('/api/v1/ai/security/recovery/revoke-all', {
        method: 'POST',
        body: { proof: proofVal, confirm: true },
      }),
    onSuccess: () => {
      setRevokeAllConfirm(false);
      setRevokeAllProof('');
      toast.warning('All AI owner passkeys revoked and AI gateway locked.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      setRevokeAllProof('');
      toast.error(getAiErrorMessage(err, 'Recovery revocation denied.'));
    },
  });

  // Hide expired AI_ENROLLMENT_* setup alerts when active passkeys exist unless user actively opens Add Passkey
  const enrollmentIssues = asArray(credData.enrollmentIssues);
  const showEnrollmentSection = !hasActivePasskey || addPasskeyExpanded;
  const visibleEnrollmentIssues = showEnrollmentSection ? enrollmentIssues : [];

  return (
    <div className="space-y-4">
      {/* P4 Compact Command Centre Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-[11px] text-slate-500">Security State</div>
          <div className={`font-semibold mt-0.5 ${isLocked ? 'text-rose-700' : 'text-emerald-700'}`}>
            {isLocked ? 'Locked' : 'Unlocked'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-[11px] text-slate-500">Active Passkeys</div>
          <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">{activeCredentials.length}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-[11px] text-slate-500">Push Devices</div>
          <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">{cmdData.activeApprovalDevices ?? 0}</div>
        </div>
        <Link
          href="/ai-intelligence?tab=approvals"
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 hover:border-amber-300 hover:bg-amber-50/40 transition-colors"
        >
          <div className="text-[11px] text-slate-500">Pending Approvals</div>
          <div className="font-semibold text-slate-900 mt-0.5 tabular-nums flex items-center justify-between">
            <span>{cmdData.pendingApprovals ?? 0}</span>
            <span className="text-[10.5px] text-sky-700 font-medium">Inbox →</span>
          </div>
        </Link>
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-[11px] text-slate-500">Pending Batches</div>
          <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">{cmdData.pendingBatches ?? 0}</div>
        </div>
      </div>

      {/* P1 Trusted Session Control Card */}
      <AiTrustedSessionCard
        agents={asArray(cmdData.agents)}
        defaultUnitId={readiness.configuredUnitId || null}
      />

      {/* P2 Owner-Specific Private Push Approval Devices */}
      <AiOwnerDevicesCard />

      {/* 1. Protection Status & Emergency Lockdown / Passkey Restoration */}
      <Card
        title="Protection Status & Emergency Controls"
        subtitle="Hardware-verified owner identity controls all external AI access and sensitive CRM executions"
        actions={
          <StatusBadge
            label={isLocked ? 'Emergency Lockdown Active' : 'Protection Ready'}
            tone={isLocked ? 'danger' : 'success'}
            dot
          />
        }
      >
        <AiQueryState query={securityQuery} label="Loading security policy..." rows={3}>
          {() => (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Gateway Protection
                  </div>
                  <div className="mt-1 font-semibold text-slate-900">
                    {isLocked
                      ? 'Locked — All external AI reads, proposals, and executions are blocked'
                      : 'Unlocked — Individual passkey approvals still required per CRM write'}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    CRM Execution Policy
                  </div>
                  <div className="mt-1 font-semibold text-slate-900">
                    {security.executionEnabled
                      ? 'Enabled (requires Step 1 Passkey Approval + Step 2 Execute)'
                      : 'Proposal & Approval only — Direct CRM execution disabled'}
                  </div>
                </div>
              </div>

              {isLocked && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 space-y-2.5 text-xs text-amber-950">
                  <div className="font-semibold inline-flex items-center gap-1.5">
                    <AppIcon name="lock" size={16} />
                    <span>Restore Protected Execution with Owner Passkey</span>
                  </div>
                  <p>
                    Restoring removes the emergency lock and invalidates any pre-lockdown tokens, OAuth grants, or pending approvals. No AI connection or mutation is auto-authorized.
                  </p>
                  {readiness.restoreAvailable && hasActivePasskey ? (
                    <div className="space-y-2">
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={restoreConfirm}
                          onChange={(e) => setRestoreConfirm(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>I confirm restoration and understand connections must be explicitly reauthorized.</span>
                      </label>
                      <Button
                        size="sm"
                        variant="primary"
                        icon="verified_user"
                        disabled={!restoreConfirm || restoreMutation.isPending}
                        loading={restoreMutation.isPending}
                        onClick={() => restoreMutation.mutate()}
                      >
                        Verify Passkey &amp; Restore
                      </Button>
                    </div>
                  ) : (
                    <p className="font-medium">
                      {!hasActivePasskey
                        ? 'An active owner passkey is required before restoring execution.'
                        : 'Passkey restoration requires AI_OWNER_RESTORE_ENABLED=true, AI_CONNECTION_OWNER_ID, and HTTPS AI_OWNER_ORIGIN.'}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-500">
                  Policy updated: {formatIst(security.updated_at)}
                </span>
                <Button
                  size="sm"
                  variant="dangerOutline"
                  icon="lock"
                  disabled={lockdownMutation.isPending}
                  onClick={() => setLockDialogOpen(true)}
                >
                  {isLocked ? 'Invalidate All Grants Again' : 'Activate Emergency Lockdown'}
                </Button>
              </div>
            </div>
          )}
        </AiQueryState>
      </Card>

      {/* 2. Active Passkeys & Add Passkey */}
      <Card
        title="Active Owner Passkeys"
        subtitle="Passkeys remain reusable across connection authorization, approvals, and emergency restoration"
        actions={
          hasActivePasskey ? (
            <Button
              size="xs"
              variant="secondary"
              icon={addPasskeyExpanded ? 'close' : 'add'}
              onClick={() => setAddPasskeyExpanded((v) => !v)}
            >
              {addPasskeyExpanded ? 'Hide Add Passkey' : 'Add Passkey'}
            </Button>
          ) : null
        }
      >
        <AiQueryState query={credentialsQuery} label="Loading registered passkeys..." rows={3}>
          {() => (
            <div className="space-y-4">
              {credentials.length === 0 ? (
                <EmptyState
                  icon="verified_user"
                  title="No owner passkeys registered"
                  description="Register an owner passkey using a one-time setup authorization to enable ChatGPT connection and approval verification."
                />
              ) : (
                <div className="divide-y divide-slate-200 rounded-md border border-slate-200 px-3">
                  {credentials.map((cred, idx) => (
                    <div key={cred.reference || idx} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">Owner Passkey #{idx + 1}</span>
                          <StatusBadge
                            label={humanize(cred.status)}
                            tone={cred.status === 'active' ? 'success' : 'neutral'}
                            dot
                          />
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Registered: {formatIst(cred.registeredAt)}
                          {cred.revokedAt ? ` · Revoked: ${formatIst(cred.revokedAt)}` : ''}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Add Passkey Enrollment Form (shown when activePasskeys === 0 OR user clicks "Add Passkey") */}
              {showEnrollmentSection && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3 text-xs">
                  <h3 className="font-semibold text-slate-900">Register an Owner Passkey</h3>
                  {credData.enrollmentEnabled === true ? (
                    <>
                      <p className="text-slate-600">
                        Enter your separately issued 43-character one-time enrollment authorization, then verify on your device.
                      </p>
                      <Input
                        label="One-Time Enrollment Authorization"
                        type="password"
                        autoComplete="off"
                        value={enrollProof}
                        onChange={(e) => setEnrollProof(e.target.value)}
                        placeholder="43-character enrollment authorization"
                      />
                      <Button
                        size="sm"
                        variant="primary"
                        icon="verified_user"
                        disabled={enrollProof.length !== 43 || enrollMutation.isPending}
                        loading={enrollMutation.isPending}
                        onClick={() => {
                          const val = enrollProof;
                          setEnrollProof('');
                          enrollMutation.mutate(val);
                        }}
                      >
                        Verify &amp; Register Passkey
                      </Button>
                    </>
                  ) : visibleEnrollmentIssues.length > 0 ? (
                    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900 space-y-1">
                      <div className="font-semibold">Passkey Enrollment Setup Needs Attention</div>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {visibleEnrollmentIssues.map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="text-slate-500">
                      Additional passkey enrollment is currently closed. Generate a fresh enrollment authorization in environment config when registering a backup passkey.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </AiQueryState>
      </Card>

      {/* 3. Advanced Recovery (Collapsed by Default) */}
      <details className="cwp-ai-details">
        <summary>
          <span className="inline-flex items-center gap-2">
            <AppIcon name="security" size={16} />
            <span>Advanced Passkey Recovery</span>
          </span>
          <span className="text-xs font-normal text-slate-500">Revoke single or all passkeys</span>
        </summary>
        <div className="cwp-ai-details-body space-y-4 text-xs">
          {credData.revocationEnabled !== true ? (
            <p className="text-slate-500">
              Emergency passkey recovery requires a separately issued recovery authorization configured on the server (<code>AI_RECOVERY_*</code>). Normal CWP admin login and staff access are unaffected.
            </p>
          ) : (
            <>
              {activeCredentials.length > 1 && (
                <div className="space-y-2">
                  <h4 className="font-semibold text-slate-900">Revoke an Individual Passkey</h4>
                  <div className="divide-y divide-slate-200 rounded-md border border-slate-200 px-3">
                    {activeCredentials.map((cred, idx) => (
                      <div key={cred.reference || idx} className="py-2.5 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-slate-800">
                            Active Passkey #{idx + 1} · Registered {formatIst(cred.registeredAt)}
                          </span>
                          <SinglePasskeyRevokeRow reference={cred.reference} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2.5 border-t border-slate-200 pt-3">
                <h4 className="font-semibold text-rose-800">Emergency Revoke All Owner Passkeys</h4>
                <p className="text-slate-600">
                  Revokes every AI owner passkey and invalidates all approvals and connections. Normal Admin &amp; Staff login remain unaffected.
                </p>
                <Input
                  label="Recovery Authorization"
                  type="password"
                  autoComplete="off"
                  value={revokeAllProof}
                  onChange={(e) => setRevokeAllProof(e.target.value)}
                  placeholder="43-character recovery authorization"
                />
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={revokeAllConfirm}
                    onChange={(e) => setRevokeAllConfirm(e.target.checked)}
                  />
                  <span>I confirm revoking all my AI owner passkeys</span>
                </label>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={!revokeAllConfirm || revokeAllProof.length !== 43 || revokeAllMutation.isPending}
                  loading={revokeAllMutation.isPending}
                  onClick={() => {
                    const val = revokeAllProof;
                    setRevokeAllProof('');
                    revokeAllMutation.mutate(val);
                  }}
                >
                  Revoke All AI Passkeys
                </Button>
              </div>
            </>
          )}
        </div>
      </details>

      {/* 4. Security Activity History */}
      <Card title="Security Activity History" subtitle="Immutable audit trail of owner passkey, lockdown, and OAuth security events (IST)">
        <AiQueryState query={historyQuery} label="Loading security activity history..." rows={3}>
          {(data) => {
            const events = asArray(data?.events);
            if (events.length === 0) {
              return (
                <EmptyState
                  icon="history"
                  title="No security events recorded"
                  description="Passkey registrations, emergency lockdowns, restorations, and revocations appear here."
                />
              );
            }
            return (
              <ol className="divide-y divide-slate-200">
                {events.map((evt) => (
                  <li key={evt.id} className="py-2.5 first:pt-0 last:pb-0 text-xs space-y-0.5">
                    <p className="font-medium text-slate-900 cwp-ai-wrap-text">{evt.business_description}</p>
                    <p className="text-[11px] text-slate-500">
                      {humanize(evt.event_kind)} · {formatIst(evt.recorded_at)}
                    </p>
                  </li>
                ))}
              </ol>
            );
          }}
        </AiQueryState>
      </Card>

      {/* Emergency Lockdown Confirmation Dialog */}
      <Dialog
        open={lockDialogOpen}
        onClose={() => setLockDialogOpen(false)}
        title="Activate Emergency AI Lockdown?"
        subtitle="Immediately invalidates all external AI tokens, OAuth grants, and pending approvals"
        size="sm"
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setLockDialogOpen(false)} disabled={lockdownMutation.isPending}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              icon="lock"
              loading={lockdownMutation.isPending}
              onClick={() => lockdownMutation.mutate()}
            >
              Confirm Lockdown
            </Button>
          </>
        }
      >
        <p className="text-xs text-slate-700 leading-relaxed">
          All external AI reads, CRM proposals, and OAuth refresh tokens will stop immediately. Normal CWP Admin Portal and Staff PWA operations are completely unaffected. Removing the lock requires a separate verified owner passkey action.
        </p>
      </Dialog>
    </div>
  );
}
