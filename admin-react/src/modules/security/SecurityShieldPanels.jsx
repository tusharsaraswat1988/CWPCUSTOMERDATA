import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { startRegistration } from '@simplewebauthn/browser';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import { useAuth } from '../../lib/authContext';
import { Button, Card, DataTable, Dialog, Input, Select, StatusBadge, useToast } from '../../components/ui';
import { StepUpDialog } from '../../components/StepUpDialog';

export function SecurityShieldPanels({ overview = {}, onRefresh }) {
  const { user, logout } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const acct = overview.accountSecurity || {};
  const passkeys = overview.passkeys || [];
  const lockdown = overview.lockdownStatus || {};
  const isOwner = user?.isSuperadmin === true && String(user?.role || '').toLowerCase() === 'superadmin';

  // Passkey enrollment state
  const [pkName, setPkName] = useState('');
  const [pkBackup, setPkBackup] = useState(false);
  const [pkBusy, setPkBusy] = useState(false);

  // TOTP enrollment state
  const [totpSetup, setTotpSetup] = useState(null);
  const [totpConfirmCode, setTotpConfirmCode] = useState('');

  // Recovery codes (shown ONCE only)
  const [newRecoveryCodes, setNewRecoveryCodes] = useState(null);

  // Password change state
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');

  // Security events filter & pagination
  const [evtSeverity, setEvtSeverity] = useState('');
  const [evtSearch, setEvtSearch] = useState('');
  const [evtPage, setEvtPage] = useState(0);

  // Emergency lockdown modal & once-only nonce display
  const [lockdownOpen, setLockdownOpen] = useState(false);
  const [lockdownReason, setLockdownReason] = useState('');
  const [issuedNonce, setIssuedNonce] = useState('');

  // Step-up dialog state
  const [stepUpState, setStepUpState] = useState(null);

  const eventsQuery = useQuery({
    queryKey: ['admin-security-events', evtSeverity, evtSearch, evtPage],
    queryFn: () => {
      const qs = new URLSearchParams({ limit: '20', offset: String(evtPage * 20) });
      if (evtSeverity) qs.set('severity', evtSeverity);
      if (evtSearch.trim()) qs.set('search', evtSearch.trim());
      return restRequest(`/api/v1/auth/admin/security-events?${qs.toString()}`);
    },
  });

  const refreshAll = () => {
    onRefresh?.();
    queryClient.invalidateQueries({ queryKey: ['admin-security-events'] });
  };

  async function handleAddPasskey(stepUpToken = '') {
    setPkBusy(true);
    try {
      const enrollPayload = { credentialName: pkName.trim() || 'Admin Passkey', isBackup: pkBackup };
      const opt = await restRequest('/api/v1/auth/admin/passkeys/enroll/options', {
        method: 'POST',
        body: enrollPayload,
        stepUpToken,
      });
      const regResp = await startRegistration({ optionsJSON: opt.options });
      await restRequest('/api/v1/auth/admin/passkeys/enroll/verify', {
        method: 'POST',
        body: {
          challenge: opt.challenge,
          response: regResp,
          credentialName: enrollPayload.credentialName,
          isBackup: enrollPayload.isBackup,
        },
      });
      toast.success('Passkey enrolled successfully.');
      setPkName('');
      setPkBackup(false);
      refreshAll();
    } catch (err) {
      if (err?.code === 'STEP_UP_REQUIRED') {
        setStepUpState({
          actionKey: 'security.mfa.modify',
          targetResourceId: 'passkey_enroll',
          payload: { credentialName: pkName.trim() || 'Admin Passkey', isBackup: pkBackup },
          title: 'Authorize New Passkey Enrollment',
          consequences: 'Verify your existing strong factor before adding a new passkey to this protected account.',
          onDone: (tok) => handleAddPasskey(tok),
        });
      } else {
        toast.error(err?.name === 'NotAllowedError' ? 'Passkey setup cancelled.' : (err?.message || 'Passkey enrollment failed.'));
      }
    } finally {
      setPkBusy(false);
    }
  }

  const revokePasskeyMut = useMutation({
    mutationFn: ({ id, stepUpToken = '' }) => restRequest(`/api/v1/auth/admin/passkeys/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      body: {},
      stepUpToken,
    }),
    onSuccess: () => { toast.success('Passkey revoked.'); refreshAll(); },
    onError: (err, vars) => {
      if (err?.code === 'STEP_UP_REQUIRED') {
        setStepUpState({
          actionKey: 'security.mfa.modify',
          targetResourceId: vars.id,
          payload: {},
          title: 'Revoke Passkey',
          consequences: 'Revoking a passkey immediately disables sign-in with that credential.',
          onDone: (tok) => revokePasskeyMut.mutate({ id: vars.id, stepUpToken: tok }),
        });
      } else {
        toast.error(err?.message || 'Could not revoke passkey.');
      }
    },
  });

  const startTotpMut = useMutation({
    mutationFn: (stepUpToken = '') => restRequest('/api/v1/auth/admin/totp/enroll/start', {
      method: 'POST',
      body: {},
      stepUpToken,
    }),
    onSuccess: (data) => { setTotpSetup(data); setTotpConfirmCode(''); },
    onError: (err) => {
      if (err?.code === 'STEP_UP_REQUIRED') {
        setStepUpState({
          actionKey: 'security.mfa.modify',
          targetResourceId: 'totp_enroll',
          payload: {},
          title: 'Authorize Authenticator Setup',
          consequences: 'Verify your existing strong factor before configuring or replacing TOTP.',
          onDone: (tok) => startTotpMut.mutate(tok),
        });
      } else {
        toast.error(err?.message || 'Could not start authenticator setup.');
      }
    },
  });

  const confirmTotpMut = useMutation({
    mutationFn: () => restRequest('/api/v1/auth/admin/totp/enroll/confirm', {
      method: 'POST',
      body: { factorId: totpSetup?.factorId, code: totpConfirmCode.trim() },
    }),
    onSuccess: () => {
      toast.success('Authenticator app enabled.');
      setTotpSetup(null);
      setTotpConfirmCode('');
      refreshAll();
    },
    onError: (err) => toast.error(err?.message || 'Invalid authenticator code.'),
  });

  const disableTotpMut = useMutation({
    mutationFn: (stepUpToken = '') => restRequest('/api/v1/auth/admin/totp/disable', {
      method: 'POST',
      body: {},
      stepUpToken,
    }),
    onSuccess: () => { toast.success('Authenticator disabled.'); refreshAll(); },
    onError: (err) => {
      if (err?.code === 'STEP_UP_REQUIRED') {
        setStepUpState({
          actionKey: 'security.mfa.modify',
          targetResourceId: 'totp',
          payload: {},
          title: 'Disable Authenticator App',
          consequences: 'Disabling TOTP removes your authenticator second factor.',
          onDone: (tok) => disableTotpMut.mutate(tok),
        });
      } else {
        toast.error(err?.message || 'Could not disable authenticator.');
      }
    },
  });

  const regenRecoveryMut = useMutation({
    mutationFn: (stepUpToken = '') => restRequest('/api/v1/auth/admin/recovery-codes/regenerate', {
      method: 'POST',
      body: {},
      stepUpToken,
    }),
    onSuccess: (data) => {
      setNewRecoveryCodes(data.codes || []);
      toast.success(`Generated ${data.count} new single-use recovery codes.`);
      refreshAll();
    },
    onError: (err) => {
      if (err?.code === 'STEP_UP_REQUIRED') {
        setStepUpState({
          actionKey: 'security.recovery.regenerate',
          targetResourceId: acct.adminId || 'self',
          payload: {},
          title: 'Regenerate Recovery Codes',
          consequences: 'All previous unused recovery codes will be permanently invalidated.',
          onDone: (tok) => regenRecoveryMut.mutate(tok),
        });
      } else {
        toast.error(err?.message || 'Failed to regenerate recovery codes.');
      }
    },
  });

  const changePasswordMut = useMutation({
    mutationFn: () => restRequest('/api/v1/auth/admin/password/change', {
      method: 'POST',
      body: { currentPassword: curPass, newPassword: newPass },
    }),
    onSuccess: () => {
      toast.success('Password updated and other sessions revoked.');
      setCurPass('');
      setNewPass('');
      refreshAll();
    },
    onError: (err) => toast.error(err?.message || 'Password change failed.'),
  });

  const activateLockdownMut = useMutation({
    mutationFn: (stepUpToken = '') => restRequest('/api/v1/auth/admin/lockdown/activate', {
      method: 'POST',
      body: { reason: lockdownReason.trim() || 'Owner-initiated emergency security lockdown' },
      stepUpToken,
    }),
    onSuccess: (data) => {
      setIssuedNonce(data.recoveryNonce || '');
      toast.success('Emergency lockdown activated. Save the recovery nonce immediately.');
    },
    onError: (err) => {
      if (err?.code === 'STEP_UP_REQUIRED') {
        setStepUpState({
          actionKey: 'security.emergency_lockdown',
          targetResourceId: 'platform',
          payload: { reason: lockdownReason.trim() || 'Owner-initiated emergency security lockdown' },
          title: 'Confirm Emergency Lockdown',
          consequences: 'All active admin sessions, trusted devices, and AI write access will be immediately revoked.',
          onDone: (tok) => activateLockdownMut.mutate(tok),
        });
      } else {
        toast.error(err?.message || 'Failed to activate emergency lockdown.');
      }
    },
  });

  const evts = eventsQuery.data?.events || [];
  const evtTotal = eventsQuery.data?.total || 0;

  return (
    <div className="space-y-4">
      {/* Account Protection Readiness */}
      <Card
        title="Account Protection Status"
        subtitle="Live database-backed security posture — zero simulated scores."
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-slate-500">Strong Auth Policy</div>
            <div className="mt-1 flex items-center gap-2">
              <StatusBadge label={acct.mfaEnforcementMode === 'required_all' ? 'Enforced' : acct.mfaEnforcementMode === 'required_superadmin' ? 'Owner Enforced' : 'Optional (Ready)'} tone={acct.mfaEnforcementMode === 'optional' ? 'info' : 'success'} dot />
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Session auth: {acct.currentSessionAuthMethod || 'password'}</div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-slate-500">Passkeys Enrolled</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5">{acct.passkeyCount ?? 0}</div>
            <div className="text-[11px] text-slate-500">{acct.hasBackupPasskey ? 'Backup ready' : 'Add a backup passkey'}</div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-slate-500">Authenticator (TOTP)</div>
            <div className="mt-1">
              <StatusBadge label={acct.totpEnrolled ? 'Enabled' : 'Not Enrolled'} tone={acct.totpEnrolled ? 'success' : 'warning'} dot />
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Recovery codes: {acct.recoveryCodesRemaining ?? 0} left</div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-slate-500">Bot Protection</div>
            <div className="mt-1">
              <StatusBadge
                label={acct.botProtection?.statusLabel || 'Unknown'}
                tone={
                  acct.botProtection?.status === 'adaptive_enabled' || acct.botProtection?.status === 'always_enabled'
                    ? 'success'
                    : acct.botProtection?.status === 'config_invalid' || acct.botProtection?.status === 'unavailable'
                      ? 'danger'
                      : 'warning'
                }
                dot
              />
            </div>
            <div className="text-[11px] text-slate-700 mt-1 space-y-0.5">
              <div>Provider: <strong>{acct.botProtection?.providerLabel || 'Not Configured'}</strong></div>
              <div>Mode: <strong>{acct.botProtection?.modeLabel || 'Off'}</strong></div>
              <div>Configuration: <strong>{acct.botProtection?.configurationLabel || 'Not Configured'}</strong></div>
              <div>Proxy trust: <strong>{acct.proxyTrustMode || 'off'}</strong> · Global step-up: <strong>{acct.stepUpEnforcement || 'optional'}</strong></div>
              <div>Financial strong-auth: <strong>Always Required</strong> (3 D-17 actions / 7 routes)</div>
              <div>AI delegation: <strong>Balanced</strong> (30 min / 15 ops max)</div>
            </div>
          </div>
        </div>
      </Card>

      {/* Passkeys */}
      <Card title="Passkeys (WebAuthn)" subtitle="Primary passwordless login using Windows Hello, Apple/Android passkeys, or FIDO2 keys.">
        <div className="flex flex-wrap items-end gap-2 mb-3">
          <div className="flex-1 min-w-[200px]">
            <Input
              label="Passkey Label"
              value={pkName}
              onChange={(e) => setPkName(e.target.value)}
              placeholder="e.g., Owner Laptop Windows Hello"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 pb-2 cursor-pointer">
            <input type="checkbox" checked={pkBackup} onChange={(e) => setPkBackup(e.target.checked)} className="rounded border-slate-300" />
            Backup key
          </label>
          <Button size="sm" variant="primary" icon="passkey" loading={pkBusy} onClick={() => handleAddPasskey('')}>
            Add Passkey
          </Button>
        </div>
        <DataTable
          columns={[
            { key: 'name', label: 'Label', render: (p) => (
              <div className="font-medium text-slate-900">
                {p.credential_name} {p.is_backup && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 ml-1">Backup</span>}
              </div>
            )},
            { key: 'type', label: 'Device Type', render: (p) => <span className="text-xs text-slate-600">{p.device_type || 'platform'}{p.backed_up ? ' (synced)' : ''}</span> },
            { key: 'used', label: 'Last Used (IST)', render: (p) => <span className="text-xs font-mono">{p.last_used_at ? formatIstDateTime(p.last_used_at) : 'Never'}</span> },
            { key: 'actions', label: 'Action', render: (p) => (
              <Button size="xs" variant="danger" disabled={revokePasskeyMut.isPending} onClick={() => revokePasskeyMut.mutate({ id: p.id })}>
                Revoke
              </Button>
            )},
          ]}
          rows={passkeys}
          emptyTitle="No passkeys enrolled yet."
          keyField="id"
        />
      </Card>

      {/* Authenticator & Recovery Codes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Authenticator App (TOTP)" subtitle="Google Authenticator / Microsoft Authenticator 6-digit codes.">
          {totpSetup ? (
            <div className="space-y-2.5 text-xs">
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                <p className="font-semibold">Add this key to your authenticator app (shown once):</p>
                <p className="font-mono text-sm font-bold tracking-wider mt-1 select-all break-all">{totpSetup.secretManualEntry}</p>
                <p className="mt-1 text-[11px] break-all text-amber-800">{totpSetup.otpauthUri}</p>
              </div>
              <Input
                label="Enter 6-digit code to confirm"
                value={totpConfirmCode}
                onChange={(e) => setTotpConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                inputMode="numeric"
              />
              <div className="flex gap-2">
                <Button size="sm" variant="primary" loading={confirmTotpMut.isPending} onClick={() => confirmTotpMut.mutate()}>
                  Confirm &amp; Activate
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setTotpSetup(null)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge label={acct.totpEnrolled ? 'Active & Protecting Account' : 'Not Configured'} tone={acct.totpEnrolled ? 'success' : 'warning'} dot />
              <div className="flex gap-2">
                <Button size="sm" variant="primary" loading={startTotpMut.isPending} onClick={() => startTotpMut.mutate('')}>
                  {acct.totpEnrolled ? 'Replace Authenticator' : 'Configure Authenticator'}
                </Button>
                {acct.totpEnrolled && (
                  <Button size="sm" variant="danger" loading={disableTotpMut.isPending} onClick={() => disableTotpMut.mutate('')}>
                    Disable
                  </Button>
                )}
              </div>
            </div>
          )}
        </Card>

        <Card title="Emergency Recovery Codes" subtitle="Single-use offline codes for account recovery. Stored SHA-256 hashed.">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-700">
              Remaining unused codes: <strong>{acct.recoveryCodesRemaining ?? 0}</strong>
            </span>
            <Button size="sm" variant="secondary" loading={regenRecoveryMut.isPending} onClick={() => regenRecoveryMut.mutate('')}>
              {acct.recoveryCodesRemaining > 0 ? 'Regenerate Codes' : 'Generate Codes'}
            </Button>
          </div>
          {newRecoveryCodes && (
            <div className="mt-3 p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
              <p className="text-xs font-semibold text-amber-900">Save these codes now — they will NOT be shown again:</p>
              <div className="grid grid-cols-2 gap-1.5 font-mono text-xs font-bold text-slate-900 select-all">
                {newRecoveryCodes.map((c) => (
                  <div key={c} className="px-2 py-1 rounded bg-white border border-amber-200">{c}</div>
                ))}
              </div>
              <Button size="xs" variant="secondary" onClick={() => setNewRecoveryCodes(null)}>I have saved these codes</Button>
            </div>
          )}
        </Card>
      </div>

      {/* Password Change */}
      <Card title="Change Administrator Password" subtitle="NIST SP 800-63B policy: minimum 15 characters, Argon2id hashing, revokes all other sessions.">
        <form
          className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end"
          onSubmit={(e) => { e.preventDefault(); changePasswordMut.mutate(); }}
        >
          <Input
            label="Current Password"
            type="password"
            value={curPass}
            onChange={(e) => setCurPass(e.target.value)}
            autoComplete="current-password"
            required
          />
          <Input
            label="New Password (15+ chars)"
            type="password"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            autoComplete="new-password"
            minLength={15}
            required
          />
          <Button type="submit" size="sm" variant="primary" loading={changePasswordMut.isPending}>
            Update Password
          </Button>
        </form>
      </Card>

      {/* Sensitive-Action Step-Up Policy Registry (Live Backend-Derived) */}
      <Card
        title="Sensitive-Action Policy Registry"
        subtitle={`${(overview.sensitiveActions || []).length} registered operations · Step-up mode: ${acct.stepUpEnforcement || 'optional'} · Zero simulated scores.`}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
          {(overview.sensitiveActions || []).map((act) => (
            <div key={act.actionKey} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold text-slate-900 truncate">{act.actionKey}</span>
                <StatusBadge
                  label={act.riskTier || (act.severity === 'critical' ? 'R4' : 'R3')}
                  tone={(act.riskTier || (act.severity === 'critical' ? 'R4' : 'R3')) === 'R4' ? 'danger' : 'warning'}
                />
              </div>
              <div className="text-[11px] text-slate-600 line-clamp-2">{act.title}</div>
              <div className="text-[10px] text-slate-500">
                {act.singleUse ? 'Single-use' : 'Time-bounded'} · {Math.round((act.ttlSeconds || 300) / 60)}m TTL
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Filterable & Paginated Security Activity */}
      <Card
        title="Security Activity Log"
        subtitle={`Database-backed events (${evtTotal} total, ${acct.auditRetentionDays ?? 365}-day retention).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={evtSeverity}
              onChange={(e) => { setEvtSeverity(e.target.value); setEvtPage(0); }}
              options={[
                { value: '', label: 'All Severities' },
                { value: 'info', label: 'Info' },
                { value: 'warning', label: 'Warning' },
                { value: 'high', label: 'High' },
                { value: 'critical', label: 'Critical' },
              ]}
            />
            <Input
              placeholder="Filter summary / actor..."
              value={evtSearch}
              onChange={(e) => { setEvtSearch(e.target.value); setEvtPage(0); }}
            />
          </div>
        }
      >
        <DataTable
          columns={[
            { key: 'time', label: 'Time (IST)', render: (e) => <span className="font-mono text-[11px]">{formatIstDateTime(e.createdAt)}</span> },
            { key: 'sev', label: 'Severity', render: (e) => <StatusBadge label={e.severity || 'info'} tone={e.severity === 'critical' || e.severity === 'high' ? 'danger' : e.severity === 'warning' ? 'warning' : 'info'} /> },
            { key: 'actor', label: 'Actor', render: (e) => <span className="text-xs font-medium">{e.actor}</span> },
            { key: 'summary', label: 'Event', render: (e) => (
              <div className="text-xs text-slate-700">
                <div className="font-medium text-slate-900">{e.summary}</div>
                <div className="text-[11px] text-slate-500">{e.ipMasked || '—'}{e.approximateLocation ? ` · ${e.approximateLocation}` : ''} · {e.browser || '—'}</div>
              </div>
            )},
          ]}
          rows={evts}
          loading={eventsQuery.isLoading}
          emptyTitle="No security events match this filter."
          keyField="id"
        />
        <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
          <span>Page {evtPage + 1} · {Math.min((evtPage + 1) * 20, evtTotal)} of {evtTotal}</span>
          <div className="flex gap-1.5">
            <Button size="xs" variant="secondary" disabled={evtPage === 0} onClick={() => setEvtPage((p) => Math.max(0, p - 1))}>Previous</Button>
            <Button size="xs" variant="secondary" disabled={(evtPage + 1) * 20 >= evtTotal} onClick={() => setEvtPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      </Card>

      {/* Owner-only Emergency Lockdown */}
      {isOwner && (
        <Card
          title="Emergency Security Lockdown (Owner Only)"
          subtitle="Immediately revokes all admin sessions, trusted devices, and AI write execution. Staff execution & public site remain online."
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <StatusBadge
              label={lockdown.lockdownActive ? 'LOCKDOWN ACTIVE' : 'Normal Operations'}
              tone={lockdown.lockdownActive ? 'danger' : 'success'}
              dot
            />
            <Button size="sm" variant="danger" onClick={() => setLockdownOpen(true)}>
              Activate Emergency Lockdown
            </Button>
          </div>
        </Card>
      )}

      <Dialog open={lockdownOpen} onClose={() => { if (!issuedNonce) setLockdownOpen(false); }} title="Emergency Security Lockdown" size="sm">
        {issuedNonce ? (
          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900">
              <p className="font-bold">LOCKDOWN ACTIVE — Save this single-use recovery nonce NOW:</p>
              <p className="font-mono text-sm font-bold mt-2 select-all break-all bg-white p-2 rounded border border-rose-200">{issuedNonce}</p>
              <p className="mt-2">Without this nonce, recovery requires database administrator intervention. It will NOT be displayed again.</p>
            </div>
            <Button variant="primary" size="sm" className="w-full" onClick={() => { setIssuedNonce(''); setLockdownOpen(false); logout(); }}>
              I Have Saved the Nonce — Sign Out
            </Button>
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <p className="text-slate-700">
              All active administrator sessions, trusted device tokens, and privileged AI/MCP write access will be revoked immediately.
            </p>
            <Input
              label="Incident Reason"
              value={lockdownReason}
              onChange={(e) => setLockdownReason(e.target.value)}
              placeholder="e.g., Suspected compromised admin credential"
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setLockdownOpen(false)}>Cancel</Button>
              <Button variant="danger" size="sm" loading={activateLockdownMut.isPending} onClick={() => activateLockdownMut.mutate('')}>
                Lock Platform Now
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {stepUpState && (
        <StepUpDialog
          open={Boolean(stepUpState)}
          onClose={() => setStepUpState(null)}
          actionKey={stepUpState.actionKey}
          targetResourceId={stepUpState.targetResourceId}
          payload={stepUpState.payload}
          title={stepUpState.title}
          consequences={stepUpState.consequences}
          hasPasskey={(acct.passkeyCount || 0) > 0}
          hasTotp={Boolean(acct.totpEnrolled)}
          onVerified={(tok) => {
            const cb = stepUpState.onDone;
            setStepUpState(null);
            cb?.(tok);
          }}
        />
      )}
    </div>
  );
}
