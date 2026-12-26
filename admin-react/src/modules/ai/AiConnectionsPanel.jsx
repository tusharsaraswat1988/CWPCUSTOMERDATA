import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import {
  AppIcon,
  Button,
  Card,
  Dialog,
  Input,
  Select,
  StatusBadge,
  useToast,
} from '../../components/ui';
import {
  AiQueryState,
  asArray,
  asObject,
  formatIst,
  getAiErrorMessage,
  getReadinessMeta,
  humanize,
  useAiQuery,
  verifyPasskeyAction,
} from './aiHelpers';

function OAuthConsentCard({ readiness, onComplete }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const rawSearch = typeof window !== 'undefined' ? window.location.search : '';
  const params = useMemo(() => new URLSearchParams(rawSearch), [rawSearch]);

  const consentQuery = useAiQuery(
    ['oauth-consent-context', rawSearch],
    `/oauth/consent-context${rawSearch}`,
    { refetchInterval: false }
  );
  const unitsFallbackQuery = useAiQuery(
    'oauth-units-fallback',
    '/business-preview/customer-records',
    { enabled: consentQuery.isError, refetchInterval: false }
  );

  const ctx = asObject(consentQuery.data);
  const units = useMemo(() => {
    const fromCtx = asArray(ctx.businessUnits);
    if (fromCtx.length > 0) return fromCtx;
    return asArray(unitsFallbackQuery.data?.rows).map((u) => ({
      id: u.business_unit_id,
      name: u.business_unit,
    }));
  }, [ctx.businessUnits, unitsFallbackQuery.data]);

  const [selectedUnitId, setSelectedUnitId] = useState('');
  const [selectedScopes, setSelectedScopes] = useState([]);
  const [confirmed, setConfirmed] = useState(false);

  const availableScopes = useMemo(() => {
    const fromCtx = asArray(ctx.availableScopes);
    if (fromCtx.length > 0) {
      return fromCtx.map((s) => ({
        key: s.capability_key || s.key || s,
        label: s.business_title || s.label || humanize(s.capability_key || s.key || s),
        department: s.department || '',
      }));
    }
    const requested = String(params.get('scope') || '').trim().split(/\s+/).filter(Boolean);
    if (requested.length > 0) return requested.map((key) => ({ key, label: humanize(key), department: '' }));
    return [
      { key: 'crm.records.count', label: 'Customer & lead record counts', department: 'CRM' },
      { key: 'crm.leads.count', label: 'Lead count summary', department: 'CRM' },
      { key: 'ops.bookings.count', label: 'Booking count summary', department: 'Operations' },
      { key: 'ops.jobs.count', label: 'Service job count summary', department: 'Operations' },
      { key: 'ops.staff.count', label: 'Staff count summary', department: 'Operations' },
    ];
  }, [ctx.availableScopes, params]);

  useEffect(() => {
    if (!selectedUnitId) {
      const defUnit = ctx.defaultBusinessUnitId || ctx.configuredUnitId || readiness?.configuredUnitId || units[0]?.id || '';
      if (defUnit) setSelectedUnitId(defUnit);
    }
  }, [ctx.defaultBusinessUnitId, ctx.configuredUnitId, readiness?.configuredUnitId, units, selectedUnitId]);

  useEffect(() => {
    if (selectedScopes.length === 0 && availableScopes.length > 0) {
      const requested = asArray(ctx.request?.requestedScopes).length > 0
        ? asArray(ctx.request?.requestedScopes)
        : String(params.get('scope') || '').trim().split(/\s+/).filter(Boolean);
      const defaults = requested.length > 0
        ? availableScopes.filter((s) => requested.includes(s.key)).map((s) => s.key)
        : availableScopes.map((s) => s.key);
      setSelectedScopes(defaults.length > 0 ? defaults : availableScopes.map((s) => s.key));
    }
  }, [availableScopes, ctx.request?.requestedScopes, params, selectedScopes.length]);

  const authorizeMutation = useMutation({
    mutationFn: async () => {
      const oauthBody = {
        client_id: params.get('client_id') || ctx.request?.clientId || ctx.clientId || '',
        redirect_uri: params.get('redirect_uri') || ctx.request?.redirectUri || ctx.redirectUri || '',
        response_type: params.get('response_type') || 'code',
        state: params.get('state') || ctx.request?.state || '',
        code_challenge: params.get('code_challenge') || ctx.request?.codeChallenge || '',
        code_challenge_method: params.get('code_challenge_method') || 'S256',
        resource: params.get('resource') || ctx.request?.resource || ctx.resource || '',
        businessUnitId: selectedUnitId,
        scopes: selectedScopes,
        scope: selectedScopes.join(' '),
        decision: 'approve',
        confirm: true,
      };
      const needsPasskey = Boolean(ctx.passkeyRequiredForConsent || ctx.passkeyRequired);
      if (needsPasskey) {
        const { startAuthentication } = await import('@simplewebauthn/browser');
        let challenge = ctx.passkeyChallenge;
        let options = ctx.passkeyOptions;
        if (!challenge || !options) {
          const started = await restRequest('/api/v1/ai/oauth/authorize/start', {
            method: 'POST',
            body: oauthBody,
          });
          challenge = started.challenge;
          options = started.options;
        }
        const passkeyResponse = await startAuthentication({ optionsJSON: options });
        oauthBody.challenge = challenge;
        oauthBody.response = passkeyResponse;
      }
      return restRequest('/api/v1/ai-oauth/authorize', {
        method: 'POST',
        body: oauthBody,
      });
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      if (data?.redirectTo && typeof window !== 'undefined') {
        window.location.assign(data.redirectTo);
        return;
      }
      toast.success('OAuth connection authorized.');
      onComplete?.();
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to complete OAuth authorization.'));
    },
  });

  function denyAndReturn() {
    const redirectUri = params.get('redirect_uri') || ctx.request?.redirectUri || ctx.redirectUri;
    const state = params.get('state') || ctx.request?.state || '';
    if (redirectUri) {
      try {
        const target = new URL(redirectUri);
        target.searchParams.set('error', 'access_denied');
        if (state) target.searchParams.set('state', state);
        window.location.assign(target.toString());
        return;
      } catch {
        // fallback to closing consent view
      }
    }
    onComplete?.();
  }

  function toggleScope(scopeKey) {
    setSelectedScopes((prev) =>
      prev.includes(scopeKey) ? prev.filter((k) => k !== scopeKey) : [...prev, scopeKey]
    );
  }

  return (
    <Card
      title="Authorize ChatGPT OAuth 2.1 Access"
      subtitle="Explicit owner consent is required before issuing a scoped MCP grant"
      actions={<StatusBadge label="OAuth Consent" tone="info" dot />}
    >
      <div className="space-y-4">
        {ctx.requestError && (
          <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            OAuth request validation error: {ctx.requestError}
          </div>
        )}
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs rounded-md border border-slate-200 bg-slate-50 p-3">
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Client Application</dt>
            <dd className="mt-0.5 font-semibold text-slate-900 cwp-ai-wrap-text">
              {ctx.request?.clientName || ctx.clientName || params.get('client_id') || 'ChatGPT MCP Connector'}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Target MCP Resource</dt>
            <dd className="mt-0.5 font-mono text-[11px] text-slate-700 cwp-ai-wrap-text">
              {params.get('resource') || ctx.request?.resource || ctx.resource || '/api/v1/ai-gateway/mcp'}
            </dd>
          </div>
        </dl>

        <Select
          label="Authorize for Business Unit"
          required
          value={selectedUnitId}
          onChange={(e) => setSelectedUnitId(e.target.value)}
        >
          <option value="">Choose business unit</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-800">Capability Scopes</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {availableScopes.map((item) => {
              const key = item.key || item;
              const label = item.label || humanize(key);
              const checked = selectedScopes.includes(key);
              return (
                <label
                  key={key}
                  className="flex items-start gap-2 rounded-md border border-slate-200 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleScope(key)}
                    className="mt-0.5"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-slate-900 cwp-ai-wrap-text">{label}</span>
                    <span className="block font-mono text-[10px] text-slate-500">{key}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            I authorize this scoped business-unit connection. CRM write actions still require individual owner passkey approval.
          </span>
        </label>

        {readiness?.locked && (
          <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            Emergency protection is currently active. Restore protection in Owner Security before authorizing OAuth access.
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            icon="verified_user"
            disabled={
              !confirmed ||
              !selectedUnitId ||
              selectedScopes.length === 0 ||
              Boolean(readiness?.locked) ||
              authorizeMutation.isPending
            }
            loading={authorizeMutation.isPending}
            onClick={() => authorizeMutation.mutate()}
          >
            Authorize & Return to ChatGPT
          </Button>
          <Button
            size="sm"
            variant="dangerOutline"
            icon="cancel"
            disabled={authorizeMutation.isPending}
            onClick={denyAndReturn}
          >
            Cancel & Deny
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function AiConnectionsPanel({ oauthAuthorizeMode = false, onClearOAuthMode, onNavigate }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const readinessQuery = useAiQuery('readiness', '/readiness');
  const agentsQuery = useAiQuery('agents', '/agents');

  const readiness = asObject(readinessQuery.data);
  const agents = asArray(agentsQuery.data?.agents);
  const chatGptAgent = agents.find((a) => a?.provider_code === 'openai_chatgpt') || null;
  const readinessMeta = getReadinessMeta(readiness);

  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [connectGuideOpen, setConnectGuideOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);

  // Scopes state for Manage Permissions & Advanced Developer Access
  const [confirmBase, setConfirmBase] = useState(true);
  const [confirmDetailed, setConfirmDetailed] = useState(false);
  const [confirmProposals, setConfirmProposals] = useState(false);
  const [confirmMutations, setConfirmMutations] = useState(false);

  // Temporary developer token state (in-memory only — never localStorage/IndexedDB/URL/console)
  const [devTokenResult, setDevTokenResult] = useState(null);
  const [showDevToken, setShowDevToken] = useState(false);
  const [testOutcome, setTestOutcome] = useState(null);
  const [testError, setTestError] = useState(null);

  const mcpEndpointUrl =
    readiness.mcpEndpoint ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}/api/v1/ai-gateway/mcp`
      : '/api/v1/ai-gateway/mcp');

  const setupPasskeyMutation = useMutation({
    mutationFn: () =>
      verifyPasskeyAction('/connections/chatgpt/passkey', {
        confirm: confirmBase,
        unitId: readiness.configuredUnitId,
        confirmDetailed,
        confirmProposals,
        confirmMutations: confirmProposals && confirmMutations,
      }),
    onSuccess: (data) => {
      setDevTokenResult(data);
      setShowDevToken(false);
      setPermissionsOpen(false);
      toast.success('ChatGPT scoped authorization granted.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Passkey authorization failed or was cancelled.'));
    },
  });

  const testConnectionMutation = useMutation({
    mutationFn: (explicitToken) =>
      restRequest('/api/v1/ai/connections/chatgpt/test', {
        method: 'POST',
        body: explicitToken ? { token: explicitToken } : {},
      }),
    onSuccess: (data) => {
      setTestError(null);
      setTestOutcome(data);
      toast.success('CWP business-read connection test passed.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      setTestOutcome(null);
      setTestError({
        message: getAiErrorMessage(err, 'Connection test failed.'),
        recoveryGuidance:
          err?.data?.error?.details?.recoveryGuidance ||
          err?.data?.error?.recoveryGuidance ||
          err?.data?.details?.recoveryGuidance ||
          err?.data?.recoveryGuidance ||
          'Check that the gateway is unlocked, your authorization has not expired, and base read capabilities are enabled.',
      });
      toast.error(getAiErrorMessage(err, 'Connection test failed.'));
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async () => {
      if (chatGptAgent?.id) {
        await restRequest(`/api/v1/ai/agents/${encodeURIComponent(chatGptAgent.id)}/revoke`, {
          method: 'POST',
          body: { confirm: true },
        });
      }
      if (readiness.connectionMode === 'oauth_2_1') {
        await restRequest('/api/v1/ai-oauth/revoke', {
          method: 'POST',
          body: { confirm: true },
        }).catch(() => {});
      }
    },
    onSuccess: () => {
      setRevokeOpen(false);
      setDevTokenResult(null);
      setTestOutcome(null);
      toast.info('ChatGPT access revoked. Normal CWP operations are unaffected.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to revoke ChatGPT connection.'));
    },
  });

  const lastTest = asObject(readiness.lastTest);
  const canRevoke =
    chatGptAgent && ['active', 'pending', 'suspended'].includes(String(chatGptAgent.status || '').toLowerCase());
  const isExpiredOrRevoked = ['authorization_expired', 'connection_revoked'].includes(readiness.readinessState);

  function copyText(val, label) {
    if (!val || typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(val)
      .then(() => toast.success(`${label} copied to clipboard.`))
      .catch(() => toast.warning('Copy blocked by browser permissions.'));
  }

  return (
    <div className="space-y-4">
      {oauthAuthorizeMode && (
        <OAuthConsentCard readiness={readiness} onComplete={onClearOAuthMode} />
      )}

      {/* Primary Integration: ChatGPT (OAuth 2.1 + MCP) */}
      <Card
        title="ChatGPT Integration (OAuth 2.1 + MCP)"
        subtitle="Connect OpenAI ChatGPT to CWP via scoped OAuth 2.1 authorization and MCP business tools"
        actions={<StatusBadge label={readinessMeta.label} tone={readinessMeta.tone} dot />}
      >
        <AiQueryState query={readinessQuery} label="Checking ChatGPT integration status..." rows={4}>
          {() => (
            <div className="space-y-4">
              {/* MCP Endpoint Box */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    ChatGPT MCP Server URL
                  </div>
                  <div className="text-xs font-mono text-slate-900 cwp-ai-wrap-text mt-0.5">
                    {mcpEndpointUrl}
                  </div>
                </div>
                <Button
                  size="xs"
                  variant="secondary"
                  icon="description"
                  onClick={() => copyText(mcpEndpointUrl, 'MCP Server URL')}
                >
                  Copy MCP URL
                </Button>
              </div>

              {/* Health & State Details */}
              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Connection Mode</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {readiness.connectionMode === 'oauth_2_1'
                      ? 'Persistent OAuth 2.1'
                      : readiness.connectionMode === 'temporary_bearer'
                        ? 'Temporary 15-min Bearer'
                        : readiness.oauthSupported
                          ? 'OAuth 2.1 Ready (Not Authorized)'
                          : 'Not Authorized'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Authorized Business Unit</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {readiness.configuredUnitName || 'Not configured'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Authorized Read Tools</dt>
                  <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">
                    {readiness.authorizedReadTools ?? 0} of {readiness.implementedReadTools ?? 12}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">CWP Gateway Self-Test</dt>
                  <dd className="mt-0.5 text-slate-800">
                    {lastTest.status === 'passed' ? (
                      <span className="text-emerald-700 font-medium">
                        Passed · {formatIst(lastTest.testedAt)}
                      </span>
                    ) : lastTest.status === 'failed' ? (
                      <span className="text-rose-700 font-medium">
                        Failed · {formatIst(lastTest.testedAt)}
                      </span>
                    ) : readiness.lastSuccessfulReadAt ? (
                      formatIst(readiness.lastSuccessfulReadAt)
                    ) : (
                      'Not tested yet'
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">External ChatGPT MCP Traffic</dt>
                  <dd className="mt-0.5 text-slate-800">
                    {readiness.externalConnectionEstablished
                      ? `Verified · ${formatIst(chatGptAgent?.last_used_at)}`
                      : chatGptAgent?.last_used_at
                        ? `Last request ${formatIst(chatGptAgent.last_used_at)}`
                        : 'No external ChatGPT calls recorded yet'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Granted Scopes</dt>
                  <dd className="mt-0.5 text-slate-700 tabular-nums">
                    {asArray(chatGptAgent?.permission_scopes).length} capability scopes
                  </dd>
                </div>
              </dl>

              {/* OAuth Setup Requirements Notice when local / unconfigured */}
              {!readiness.oauthSupported && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold inline-flex items-center gap-1.5">
                    <AppIcon name="info" size={15} />
                    <span>External ChatGPT OAuth 2.1 Setup Requirements</span>
                  </div>
                  <p>
                    Hosted ChatGPT requires a public HTTPS origin (<code>AI_OAUTH_ENABLED=true</code>, HTTPS <code>AI_OWNER_ORIGIN</code> &amp; <code>AI_OAUTH_ISSUER</code>) and registering the MCP Server URL in ChatGPT Connectors. Localhost HTTP origins cannot be reached by OpenAI cloud without an HTTPS tunnel or deployment.
                  </p>
                </div>
              )}

              {readiness.locked && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2">
                  <span>Emergency lockdown is active. Restore protection before authorizing or testing connections.</span>
                  <Button size="xs" variant="dangerOutline" icon="lock" onClick={() => onNavigate?.('security')}>
                    Owner Security
                  </Button>
                </div>
              )}

              {/* Action Controls */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  variant="primary"
                  icon="play_arrow"
                  loading={testConnectionMutation.isPending}
                  disabled={Boolean(readiness.locked)}
                  onClick={() => testConnectionMutation.mutate(devTokenResult?.token)}
                >
                  Test Business Access
                </Button>

                <Button
                  size="sm"
                  variant="secondary"
                  icon={isExpiredOrRevoked ? 'replay' : 'extension'}
                  onClick={() => setConnectGuideOpen(true)}
                >
                  {isExpiredOrRevoked ? 'Reconnect ChatGPT' : 'Connect / OAuth Guide'}
                </Button>

                <Button
                  size="sm"
                  variant="secondary"
                  icon="tune"
                  disabled={Boolean(readiness.locked)}
                  onClick={() => setPermissionsOpen(true)}
                >
                  Manage Permissions
                </Button>

                {canRevoke && (
                  <Button
                    size="sm"
                    variant="dangerOutline"
                    icon="cancel"
                    onClick={() => setRevokeOpen(true)}
                  >
                    Disconnect / Revoke
                  </Button>
                )}
              </div>

              {/* Live Test Result vs External MCP Distinction */}
              {testOutcome && (
                <div
                  role="status"
                  className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1"
                >
                  <div className="font-semibold inline-flex items-center gap-1.5">
                    <AppIcon name="check_circle" size={16} />
                    <span>CWP Scoped Gateway Test Passed</span>
                  </div>
                  <p>
                    Verified scoped business-read adapter (<code>crm.records.count</code>): <strong>{testOutcome.recordCount ?? 0}</strong> records returned
                    {testOutcome.businessUnitName ? ` for ${testOutcome.businessUnitName}` : ''} at {formatIst(testOutcome.checkedAt)}.
                  </p>
                  <p className="text-[11px] opacity-90">
                    Note: This confirms CWP&apos;s internal scoped gateway &amp; database read path. External ChatGPT MCP traffic is verified separately when ChatGPT sends requests to your MCP URL.
                  </p>
                </div>
              )}

              {(testError || (lastTest.status === 'failed' && !testOutcome)) && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 space-y-1"
                >
                  <div className="font-semibold inline-flex items-center gap-1.5">
                    <AppIcon name="error" size={16} />
                    <span>Connection Test Failed</span>
                  </div>
                  <p>{testError?.message || lastTest.message || 'Authorization is missing, expired, or blocked.'}</p>
                  <p className="text-[11px]">
                    <strong>Recovery:</strong>{' '}
                    {testError?.recoveryGuidance ||
                      'Verify owner passkey status, ensure emergency lockdown is off, and authorize a scoped connection.'}
                  </p>
                </div>
              )}
            </div>
          )}
        </AiQueryState>
      </Card>

      {/* Advanced Developer Access (Collapsed by Default) */}
      <details className="cwp-ai-details">
        <summary>
          <span className="inline-flex items-center gap-2">
            <AppIcon name="tune" size={16} />
            <span>Advanced Developer Access (15-Minute Temporary Bearer Token)</span>
          </span>
          <span className="text-xs font-normal text-slate-500">Fallback for local/API testing</span>
        </summary>
        <div className="cwp-ai-details-body space-y-3">
          <p className="text-xs text-slate-600">
            Temporary developer tokens last 15 minutes and require an active owner passkey verification. Tokens are never saved in browser storage or URLs; discard from screen once copied.
          </p>

          {readiness.passkeySetupAvailable && Number(readiness.activePasskeys || 0) > 0 && !readiness.locked ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={confirmBase}
                    onChange={(e) => setConfirmBase(e.target.checked)}
                  />
                  <span>Allow aggregate business reads</span>
                </label>
                {readiness.detailedAvailable && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={confirmDetailed}
                      onChange={(e) => setConfirmDetailed(e.target.checked)}
                    />
                    <span>Allow detailed customer &amp; job reads</span>
                  </label>
                )}
                {readiness.proposalsAvailable && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={confirmProposals}
                      onChange={(e) => setConfirmProposals(e.target.checked)}
                    />
                    <span>Allow CRM create proposals (no direct writes)</span>
                  </label>
                )}
                {readiness.mutationsAvailable && confirmProposals && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={confirmMutations}
                      onChange={(e) => setConfirmMutations(e.target.checked)}
                    />
                    <span>Allow CRM update &amp; conversion proposals</span>
                  </label>
                )}
              </div>

              <Button
                size="sm"
                variant="secondary"
                icon="verified_user"
                disabled={!confirmBase || setupPasskeyMutation.isPending}
                loading={setupPasskeyMutation.isPending}
                onClick={() => setupPasskeyMutation.mutate()}
              >
                Verify Passkey &amp; Generate 15-Min Token
              </Button>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              {readiness.locked
                ? 'Disabled while emergency lockdown is active.'
                : Number(readiness.activePasskeys || 0) === 0
                  ? 'Register an owner passkey in Owner Security first.'
                  : 'Passkey developer setup requires AI_PASSKEY_CONNECTION_ENABLED=true, AI_CONNECTION_OWNER_ID, AI_CONNECTION_UNIT_ID, and HTTPS AI_OWNER_ORIGIN.'}
            </p>
          )}

          {devTokenResult && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">One-Time Temporary Bearer Token</span>
                <span className="text-[11px] text-slate-500">Expires {formatIst(devTokenResult.expiresAt)}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[200px]">
                  <Input
                    aria-label="Temporary bearer token"
                    readOnly
                    type={showDevToken ? 'text' : 'password'}
                    value={devTokenResult.token || ''}
                  />
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={showDevToken ? 'visibility_off' : 'visibility'}
                  onClick={() => setShowDevToken((v) => !v)}
                >
                  {showDevToken ? 'Hide' : 'Reveal'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => copyText(devTokenResult.token, 'Temporary token')}
                >
                  Copy
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  loading={testConnectionMutation.isPending}
                  onClick={() => testConnectionMutation.mutate(devTokenResult.token)}
                >
                  Test with Token
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDevTokenResult(null);
                    setShowDevToken(false);
                  }}
                >
                  Discard
                </Button>
              </div>
            </div>
          )}
        </div>
      </details>

      {/* Planned Integrations (Collapsed by Default, Zero Fake Controls) */}
      <details className="cwp-ai-details">
        <summary>
          <span className="inline-flex items-center gap-2">
            <AppIcon name="layers" size={16} />
            <span>Planned Integrations</span>
          </span>
          <span className="text-xs font-normal text-slate-500">3 future connectors</span>
        </summary>
        <div className="cwp-ai-details-body">
          <div className="divide-y divide-slate-200">
            {[
              {
                name: 'Google Gemini',
                description: 'Planned workspace connector for Google Gemini business workflows.',
              },
              {
                name: 'Meta AI',
                description: 'Planned connector for Meta AI business assistant queries.',
              },
              {
                name: 'WhatsApp Agent',
                description: 'Planned conversational concierge integration via verified WhatsApp business routes.',
              },
            ].map((provider) => (
              <div
                key={provider.name}
                className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">{provider.name}</div>
                  <div className="text-slate-500">{provider.description}</div>
                </div>
                <StatusBadge label="Planned — Not Implemented" tone="neutral" />
              </div>
            ))}
          </div>
        </div>
      </details>

      {/* Connect / OAuth Instructions Dialog */}
      <Dialog
        open={connectGuideOpen}
        onClose={() => setConnectGuideOpen(false)}
        title="Connect ChatGPT via OAuth 2.1 + MCP"
        subtitle="Follow these steps in ChatGPT Apps / Connectors"
        size="md"
        footer={
          <Button size="sm" variant="secondary" onClick={() => setConnectGuideOpen(false)}>
            Close
          </Button>
        }
      >
        <ol className="space-y-2.5 text-xs text-slate-700 list-decimal pl-4">
          <li>
            Ensure your CWP server is reachable over public HTTPS (<code>AI_OAUTH_ENABLED=true</code>, HTTPS <code>AI_OWNER_ORIGIN</code> and <code>AI_OAUTH_ISSUER</code>).
          </li>
          <li>
            In ChatGPT Connector settings, enter the MCP Server URL:{' '}
            <code className="font-mono text-slate-900 cwp-ai-wrap-text">{mcpEndpointUrl}</code>.
          </li>
          <li>
            ChatGPT discovers <code>/.well-known/oauth-protected-resource</code> and <code>/.well-known/oauth-authorization-server</code>, registers dynamically, and redirects you to CWP&apos;s Owner OAuth Consent screen.
          </li>
          <li>
            Select the Business Unit and allowed Capability Scopes, confirm with your owner identity, and return to ChatGPT.
          </li>
        </ol>
      </Dialog>

      {/* Manage Permissions Dialog */}
      <Dialog
        open={permissionsOpen}
        onClose={() => setPermissionsOpen(false)}
        title="Manage ChatGPT Permissions"
        subtitle="Adjust allowed capability scopes and verify with owner passkey"
        size="md"
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setPermissionsOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon="verified_user"
              disabled={
                !confirmBase ||
                !readiness.passkeySetupAvailable ||
                Number(readiness.activePasskeys || 0) === 0 ||
                setupPasskeyMutation.isPending
              }
              loading={setupPasskeyMutation.isPending}
              onClick={() => setupPasskeyMutation.mutate()}
            >
              Verify Passkey &amp; Apply Scopes
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-slate-600">
            Select the scopes permitted for ChatGPT. Applying new scopes issues a fresh passkey-verified authorization for{' '}
            <strong>{readiness.configuredUnitName || 'the configured business unit'}</strong>.
          </p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={confirmBase} onChange={(e) => setConfirmBase(e.target.checked)} />
            <span>Aggregate business reads (customer, lead, booking, job, staff counts)</span>
          </label>
          {readiness.detailedAvailable && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={confirmDetailed} onChange={(e) => setConfirmDetailed(e.target.checked)} />
              <span>Detailed reads (customer search, profile details, lead pipeline, today jobs)</span>
            </label>
          )}
          {readiness.proposalsAvailable && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={confirmProposals} onChange={(e) => setConfirmProposals(e.target.checked)} />
              <span>CRM creation proposals (requires owner approval before saving)</span>
            </label>
          )}
          {readiness.mutationsAvailable && confirmProposals && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={confirmMutations} onChange={(e) => setConfirmMutations(e.target.checked)} />
              <span>CRM update &amp; lead conversion proposals</span>
            </label>
          )}
          {(!readiness.passkeySetupAvailable || Number(readiness.activePasskeys || 0) === 0) && (
            <p className="rounded border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
              Passkey-based scope update requires an active owner passkey and configured <code>AI_PASSKEY_CONNECTION_ENABLED=true</code>. For persistent OAuth 2.1, re-authorize from ChatGPT Connector settings.
            </p>
          )}
        </div>
      </Dialog>

      {/* Disconnect / Revoke Confirmation Dialog */}
      <Dialog
        open={revokeOpen}
        onClose={() => setRevokeOpen(false)}
        title="Revoke ChatGPT Connection?"
        subtitle="Immediately invalidates all active tokens and OAuth grants"
        size="sm"
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setRevokeOpen(false)} disabled={revokeMutation.isPending}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              icon="cancel"
              loading={revokeMutation.isPending}
              onClick={() => revokeMutation.mutate()}
            >
              Confirm Revocation
            </Button>
          </>
        }
      >
        <p className="text-xs text-slate-700">
          This revokes all active ChatGPT access tokens and OAuth refresh tokens immediately. Normal CWP Admin and Staff operations are completely unaffected.
        </p>
      </Dialog>
    </div>
  );
}
