import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import { Button, Card, Dialog, Input, Select, StatusBadge, Textarea, useToast } from '../../components/ui';

function formatProviderName(raw) {
  const s = String(raw || 'mock').trim().toLowerCase();
  if (!s || s === 'mock') return 'Test / Sandbox';
  if (s === 'fast2sms') return 'Fast2SMS (Indian DLT)';
  if (s === 'resend') return 'Resend Email';
  if (s === 'meta_cloud') return 'Meta Cloud API';
  if (s === 'kv_techmedia') return 'KV TechMedia';
  return s.toUpperCase();
}

function ReadinessRow({ ok, label, detail = null }) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs py-1">
      <div className="min-w-0">
        <span className="text-slate-700">{label}</span>
        {detail && <span className="text-slate-400 ml-1.5 font-mono text-[11px]">{detail}</span>}
      </div>
      <StatusBadge label={ok ? 'Ready' : 'Missing'} tone={ok ? 'success' : 'warning'} />
    </div>
  );
}

export default function CommProviderConfigSection({
  environment = null,
  canManageWorker = false,
  isSuperadmin = false,
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);

  const [providerForm, setProviderForm] = useState(null);
  const [identityDialog, setIdentityDialog] = useState({ open: false, editing: null });
  const [identityForm, setIdentityForm] = useState({
    identityCode: '',
    brandName: '',
    providerKey: 'fast2sms',
    dltEntityId: '',
    senderId: '',
    telemarketerName: '',
    telemarketerId: '',
    peTmBindingStatus: 'pending',
    approvalStatus: 'pending',
    isEnabled: false,
    notes: '',
  });

  const providersQuery = useQuery({
    queryKey: ['comm-providers'],
    queryFn: () => restRequest('/api/v1/communications/providers'),
  });

  const providers = useMemo(() => providersQuery.data?.providers || [], [providersQuery.data]);
  const identities = useMemo(() => providersQuery.data?.identities || [], [providersQuery.data]);
  const fast2sms = useMemo(
    () => providers.find((p) => p.provider_code === 'fast2sms') || null,
    [providers]
  );

  const effectiveEnv = providersQuery.data?.environment || environment || {};
  const core = effectiveEnv.core || {};
  const wa = effectiveEnv.whatsapp || {};
  const sms = effectiveEnv.sms || {};
  const email = effectiveEnv.email || {};

  const activeThreshold = providerForm?.lowBalanceThreshold ?? (fast2sms?.low_balance_threshold ?? '100.00');
  const activeMode = providerForm?.mode ?? (fast2sms?.mode || 'sandbox');
  const activeEnabled = providerForm?.isEnabled ?? Boolean(fast2sms?.is_enabled);
  const activeIdentityId = providerForm?.defaultDltIdentityId ?? (fast2sms?.default_dlt_identity_id || '');

  const lowBalanceAlert =
    fast2sms &&
    fast2sms.wallet_balance !== null &&
    Number(fast2sms.wallet_balance) < Number(fast2sms.low_balance_threshold || 0);

  const saveProviderMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/communications/providers/fast2sms', {
        method: 'PUT',
        body: payload,
      }),
    onSuccess: () => {
      toast.success('Fast2SMS provider settings saved.');
      setProviderForm(null);
      queryClient.invalidateQueries({ queryKey: ['comm-providers'] });
      queryClient.invalidateQueries({ queryKey: ['comm-dashboard'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save provider settings.'),
  });

  const walletRefreshMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/communications/providers/fast2sms/wallet-refresh', {
        method: 'POST',
        body: {},
      }),
    onSuccess: (data) => {
      toast.success(`Wallet balance refreshed: INR ${Number(data?.wallet?.balance ?? 0).toFixed(2)}`);
      queryClient.invalidateQueries({ queryKey: ['comm-providers'] });
    },
    onError: (err) => toast.error(err?.message || 'Could not refresh Fast2SMS wallet balance.'),
  });

  const saveIdentityMutation = useMutation({
    mutationFn: (payload) => {
      if (identityDialog.editing) {
        return restRequest(`/api/v1/communications/dlt-identities/${encodeURIComponent(identityDialog.editing.id)}`, {
          method: 'PUT',
          body: payload,
        });
      }
      return restRequest('/api/v1/communications/dlt-identities', {
        method: 'POST',
        body: payload,
      });
    },
    onSuccess: () => {
      toast.success(identityDialog.editing ? 'DLT identity updated.' : 'DLT identity created.');
      setIdentityDialog({ open: false, editing: null });
      queryClient.invalidateQueries({ queryKey: ['comm-providers'] });
      queryClient.invalidateQueries({ queryKey: ['comm-dlt-identities'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save DLT identity.'),
  });

  const runWorkerMutation = useMutation({
    mutationFn: () => restRequest('/api/v1/communications/worker/run-once', { method: 'POST', body: {} }),
    onSuccess: (data) => {
      const claimed = data?.workerResult?.claimedCount ?? 0;
      const checked = data?.receiptResult?.checkedCount ?? 0;
      toast.success(`Queue check finished (${claimed} processed, ${checked} receipt checks).`);
      queryClient.invalidateQueries({ queryKey: ['comm-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['comm-messages'] });
    },
    onError: (err) => toast.error(err?.message || 'Queue processing failed.'),
  });

  function openIdentityModal(item = null) {
    if (item) {
      setIdentityForm({
        identityCode: item.identity_code || '',
        brandName: item.brand_name || '',
        providerKey: item.provider_key || 'fast2sms',
        dltEntityId: item.dlt_entity_id || '',
        senderId: item.sender_id || '',
        telemarketerName: item.telemarketer_name || '',
        telemarketerId: item.telemarketer_id || '',
        peTmBindingStatus: item.pe_tm_binding_status || 'pending',
        approvalStatus: item.approval_status || 'pending',
        isEnabled: Boolean(item.is_enabled),
        notes: item.notes || '',
      });
    } else {
      setIdentityForm({
        identityCode: '',
        brandName: '',
        providerKey: 'fast2sms',
        dltEntityId: '',
        senderId: '',
        telemarketerName: '',
        telemarketerId: '',
        peTmBindingStatus: 'pending',
        approvalStatus: 'pending',
        isEnabled: false,
        notes: '',
      });
    }
    setIdentityDialog({ open: true, editing: item });
  }

  const smsKeyOk = Boolean(sms.apiKeyConfigured);
  const isMetaCloud = String(wa.provider || '').trim().toLowerCase() === 'meta_cloud';
  const waSelected = isMetaCloud || Boolean(wa.providerKeyConfigured);

  return (
    <div className="space-y-4">
      {/* Compact Channel Readiness Grid */}
      <Card
        title="Provider Readiness & Live Mode"
        subtitle="Credentials stay exclusively in server environment variables; non-secret settings live in the database."
        actions={
          <StatusBadge
            label={core.mockMode ? 'Sandbox Mode' : 'Live Mode Allowed'}
            tone={core.mockMode ? 'info' : 'success'}
            dot
          />
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Fast2SMS */}
          <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">SMS — Fast2SMS DLT</span>
              <StatusBadge
                label={sms.liveEnabled ? 'Live Active' : 'Live Off'}
                tone={sms.liveEnabled ? 'success' : 'neutral'}
                dot
              />
            </div>
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-1">
              <ReadinessRow ok={smsKeyOk} label="Secret key" detail={sms.credentialSource || 'SMS_API_KEY'} />
              <ReadinessRow ok={Boolean(fast2sms?.default_sender_id)} label="Default Sender ID" detail={fast2sms?.default_sender_id || null} />
              <ReadinessRow ok={Boolean(fast2sms?.default_dlt_entity_id)} label="DLT Entity ID" detail={fast2sms?.default_dlt_entity_id ? `…${String(fast2sms.default_dlt_entity_id).slice(-6)}` : null} />
            </div>
          </div>

          {/* WhatsApp */}
          <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">WhatsApp</span>
              <StatusBadge
                label={wa.liveEnabled ? 'Live Active' : 'Live Off'}
                tone={wa.liveEnabled ? 'success' : 'neutral'}
                dot
              />
            </div>
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-1">
              <ReadinessRow ok={waSelected} label={formatProviderName(wa.provider)} />
              <ReadinessRow ok={wa.accessTokenConfigured} label="Access token" />
              <ReadinessRow ok={wa.webhookSigningSecretConfigured} label="Webhook secret" />
            </div>
          </div>

          {/* Email */}
          <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">Email</span>
              <StatusBadge
                label={email.liveEnabled ? 'Live Active' : 'Live Off'}
                tone={email.liveEnabled ? 'success' : 'neutral'}
                dot
              />
            </div>
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-1">
              <ReadinessRow ok={email.fromEmailConfigured} label={formatProviderName(email.provider)} />
              <ReadinessRow ok={email.apiKeyConfigured} label="API key" />
              <ReadinessRow ok={email.webhookSecretConfigured} label="Bounce/complaint hook" />
            </div>
          </div>
        </div>
      </Card>

      {/* Fast2SMS DB Settings & Wallet Monitoring */}
      {fast2sms && (
        <Card
          title="Fast2SMS Provider Settings"
          subtitle="POST https://www.fast2sms.com/dev/bulkV2 · route=dlt · flash=0 · Quick SMS disabled"
          actions={
            <div className="flex items-center gap-2">
              <StatusBadge
                label={fast2sms.readiness_status?.replace('_', ' ') || 'incomplete'}
                tone={fast2sms.readiness_status === 'live_ready' ? 'success' : fast2sms.readiness_status === 'sandbox_ready' ? 'info' : 'warning'}
              />
              {isSuperadmin && (
                <Button
                  size="xs"
                  variant="secondary"
                  icon="refresh"
                  loading={walletRefreshMutation.isPending}
                  onClick={() => walletRefreshMutation.mutate()}
                >
                  Refresh Balance
                </Button>
              )}
            </div>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <div>
              <div className="text-slate-500 text-[11px]">Wallet Balance</div>
              <div className={`font-bold ${lowBalanceAlert ? 'text-rose-600' : 'text-slate-900'}`}>
                {fast2sms.wallet_balance !== null
                  ? `INR ${Number(fast2sms.wallet_balance).toFixed(2)}`
                  : 'Not fetched yet'}
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[11px]">Last Refreshed</div>
              <div className="font-medium text-slate-700">
                {fast2sms.wallet_last_refreshed_at ? formatIstDateTime(fast2sms.wallet_last_refreshed_at) : 'Never'}
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[11px]">Last Conn. Test</div>
              <div className="font-medium text-slate-700">
                {fast2sms.last_connection_test_at
                  ? `${fast2sms.last_connection_test_status || 'tested'} · ${formatIstDateTime(fast2sms.last_connection_test_at)}`
                  : 'Untested'}
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[11px]">Credential Ref</div>
              <div className="font-mono text-slate-700">{fast2sms.credential_ref || 'SMS_API_KEY'}</div>
            </div>
          </div>

          {lowBalanceAlert && (
            <div className="mb-3 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              <strong>Low Balance Warning:</strong> Current wallet balance is below your threshold of INR{' '}
              {Number(fast2sms.low_balance_threshold).toFixed(2)}. Recharge directly in Fast2SMS dashboard.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <Select
              label="Mode"
              disabled={!isSuperadmin}
              value={activeMode}
              onChange={(e) => setProviderForm((p) => ({ ...(p || {}), mode: e.target.value }))}
              options={[
                { value: 'sandbox', label: 'Sandbox' },
                { value: 'live', label: 'Live' },
              ]}
            />
            <Select
              label="Provider State"
              disabled={!isSuperadmin}
              value={activeEnabled ? 'enabled' : 'disabled'}
              onChange={(e) => setProviderForm((p) => ({ ...(p || {}), isEnabled: e.target.value === 'enabled' }))}
              options={[
                { value: 'disabled', label: 'Disabled' },
                { value: 'enabled', label: 'Enabled' },
              ]}
            />
            <Select
              label="Default DLT Identity"
              disabled={!isSuperadmin}
              value={activeIdentityId}
              onChange={(e) => setProviderForm((p) => ({ ...(p || {}), defaultDltIdentityId: e.target.value }))}
              options={[
                { value: '', label: 'None selected' },
                ...identities.map((i) => ({ value: i.id, label: `${i.sender_id} — ${i.brand_name}` })),
              ]}
            />
            <Input
              label="Low Balance Alert (INR)"
              type="number"
              disabled={!isSuperadmin}
              value={activeThreshold}
              onChange={(e) => setProviderForm((p) => ({ ...(p || {}), lowBalanceThreshold: e.target.value }))}
            />
          </div>

          {isSuperadmin && (
            <div className="flex justify-end mt-3">
              <Button
                size="sm"
                variant="primary"
                loading={saveProviderMutation.isPending}
                onClick={() =>
                  saveProviderMutation.mutate({
                    mode: activeMode,
                    isEnabled: activeEnabled,
                    defaultDltIdentityId: activeIdentityId || null,
                    lowBalanceThreshold: Number(activeThreshold || 0),
                  })
                }
              >
                Save Fast2SMS Settings
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* Compact DLT Business Identities Table */}
      <Card
        title="DLT Business Identities"
        subtitle="Manage registered Entity IDs, Sender IDs, and PE-TM bindings without source code changes."
        actions={
          isSuperadmin && (
            <Button size="xs" variant="primary" icon="add" onClick={() => openIdentityModal(null)}>
              Add Identity
            </Button>
          )
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-semibold">Brand</th>
                <th className="py-2 pr-3 font-semibold">Sender ID</th>
                <th className="py-2 pr-3 font-semibold">DLT Entity ID</th>
                <th className="py-2 pr-3 font-semibold">Telemarketer ID</th>
                <th className="py-2 pr-3 font-semibold">PE-TM</th>
                <th className="py-2 pr-3 font-semibold">Status</th>
                <th className="py-2 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {identities.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 text-center text-slate-400">
                    No DLT identities configured.
                  </td>
                </tr>
              ) : (
                identities.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="py-2 pr-3">
                      <div className="font-semibold text-slate-900">{item.brand_name}</div>
                      <div className="text-[11px] text-slate-400 font-mono">{item.identity_code}</div>
                    </td>
                    <td className="py-2 pr-3 font-mono font-bold text-slate-800">{item.sender_id}</td>
                    <td className="py-2 pr-3 font-mono text-slate-700">{item.dlt_entity_id}</td>
                    <td className="py-2 pr-3 font-mono text-slate-600">{item.telemarketer_id || '—'}</td>
                    <td className="py-2 pr-3">
                      <StatusBadge
                        label={item.pe_tm_binding_status}
                        tone={item.pe_tm_binding_status === 'approved' ? 'success' : 'warning'}
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <StatusBadge
                        label={item.is_enabled && item.approval_status === 'approved' ? 'Active' : item.approval_status}
                        tone={item.is_enabled && item.approval_status === 'approved' ? 'success' : 'neutral'}
                        dot
                      />
                    </td>
                    <td className="py-2 text-right">
                      {isSuperadmin && (
                        <Button size="xs" variant="secondary" onClick={() => openIdentityModal(item)}>
                          Edit
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {canManageWorker && (
        <Card
          title="Queue Maintenance"
          subtitle="Trigger one immediate pass over waiting messages and receipt checks."
          actions={
            <Button size="xs" variant="secondary" onClick={() => setMaintenanceOpen((v) => !v)}>
              {maintenanceOpen ? 'Hide' : 'Show'}
            </Button>
          }
        >
          {maintenanceOpen && (
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <span className="text-slate-600">Runs worker cycle and receipt wait sweep once.</span>
              <Button
                size="xs"
                variant="secondary"
                icon="play_arrow"
                loading={runWorkerMutation.isPending}
                onClick={() => runWorkerMutation.mutate()}
              >
                Process Queue Now
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* Add/Edit DLT Identity Dialog */}
      <Dialog
        open={identityDialog.open}
        onClose={() => setIdentityDialog({ open: false, editing: null })}
        title={identityDialog.editing ? `Edit DLT Identity — ${identityDialog.editing.sender_id}` : 'Add DLT Business Identity'}
        subtitle="Only activate Sender IDs approved and bound to your DLT Entity."
        footer={
          <>
            <Button variant="secondary" onClick={() => setIdentityDialog({ open: false, editing: null })}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={saveIdentityMutation.isPending}
              onClick={() => saveIdentityMutation.mutate(identityForm)}
            >
              Save Identity
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Identity Code"
              required
              disabled={Boolean(identityDialog.editing)}
              value={identityForm.identityCode}
              onChange={(e) => setIdentityForm((f) => ({ ...f, identityCode: e.target.value }))}
              placeholder="e.g. cwp_motors"
            />
            <Input
              label="Registered Sender ID"
              required
              value={identityForm.senderId}
              onChange={(e) => setIdentityForm((f) => ({ ...f, senderId: e.target.value.toUpperCase() }))}
              placeholder="e.g. CWPDTL"
            />
          </div>
          <Input
            label="Principal Entity / Brand Name"
            required
            value={identityForm.brandName}
            onChange={(e) => setIdentityForm((f) => ({ ...f, brandName: e.target.value }))}
            placeholder="CWP DETAILERS AND MOTORS"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="DLT Entity ID"
              required
              value={identityForm.dltEntityId}
              onChange={(e) => setIdentityForm((f) => ({ ...f, dltEntityId: e.target.value }))}
            />
            <Input
              label="Telemarketer ID"
              value={identityForm.telemarketerId}
              onChange={(e) => setIdentityForm((f) => ({ ...f, telemarketerId: e.target.value }))}
            />
          </div>
          <Input
            label="Telemarketer Name"
            value={identityForm.telemarketerName}
            onChange={(e) => setIdentityForm((f) => ({ ...f, telemarketerName: e.target.value }))}
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="PE-TM Binding"
              value={identityForm.peTmBindingStatus}
              onChange={(e) => setIdentityForm((f) => ({ ...f, peTmBindingStatus: e.target.value }))}
              options={[
                { value: 'pending', label: 'Pending' },
                { value: 'approved', label: 'Approved' },
                { value: 'rejected', label: 'Rejected' },
              ]}
            />
            <Select
              label="Approval Status"
              value={identityForm.approvalStatus}
              onChange={(e) => setIdentityForm((f) => ({ ...f, approvalStatus: e.target.value }))}
              options={[
                { value: 'pending', label: 'Pending' },
                { value: 'approved', label: 'Approved' },
                { value: 'rejected', label: 'Rejected' },
                { value: 'suspended', label: 'Suspended' },
              ]}
            />
            <Select
              label="Enabled"
              value={identityForm.isEnabled ? 'yes' : 'no'}
              onChange={(e) => setIdentityForm((f) => ({ ...f, isEnabled: e.target.value === 'yes' }))}
              options={[
                { value: 'no', label: 'Disabled' },
                { value: 'yes', label: 'Enabled' },
              ]}
            />
          </div>
          <Textarea
            label="Verification Notes"
            rows={2}
            value={identityForm.notes}
            onChange={(e) => setIdentityForm((f) => ({ ...f, notes: e.target.value }))}
          />
        </div>
      </Dialog>
    </div>
  );
}
