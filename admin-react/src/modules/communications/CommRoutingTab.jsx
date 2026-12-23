import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';

export default function CommRoutingTab({
  scopeBuId,
  scopeCityId,
  businessUnits,
  cities,
  canWriteRouting,
}) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [selectedMessageType, setSelectedMessageType] = useState('booking.confirmed');
  const [editScopeLevel, setEditScopeLevel] = useState('global');
  const [editBuId, setEditBuId] = useState(scopeBuId || '');
  const [editCityId, setEditCityId] = useState(scopeCityId || '');
  const [editDialog, setEditDialog] = useState({ open: false, rule: null });
  const [formState, setFormState] = useState({
    smsEnabled: false,
    whatsappEnabled: true,
    emailEnabled: false,
    globalMandatoryDeny: false,
    reason: '',
  });

  useEffect(() => {
    setEditBuId(scopeBuId || '');
    setEditCityId(scopeCityId || '');
  }, [scopeBuId, scopeCityId]);

  const msgTypesQuery = useQuery({
    queryKey: ['comm-message-types'],
    queryFn: () => restRequest('/api/v1/communications/message-types'),
  });

  const rulesQuery = useQuery({
    queryKey: ['comm-routing-rules', scopeBuId, scopeCityId],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (scopeBuId) qs.set('businessUnitId', scopeBuId);
      if (scopeCityId) qs.set('cityId', scopeCityId);
      return restRequest(`/api/v1/communications/routing/rules?${qs.toString()}`);
    },
  });

  const effectiveQuery = useQuery({
    queryKey: ['comm-routing-effective', selectedMessageType, scopeBuId, scopeCityId],
    queryFn: () => {
      const qs = new URLSearchParams({ messageType: selectedMessageType });
      if (scopeBuId) qs.set('businessUnitId', scopeBuId);
      if (scopeCityId) qs.set('cityId', scopeCityId);
      return restRequest(`/api/v1/communications/routing/effective?${qs.toString()}`);
    },
    enabled: Boolean(selectedMessageType),
  });

  const auditQuery = useQuery({
    queryKey: ['comm-routing-audit'],
    queryFn: () => restRequest('/api/v1/communications/routing/audit?limit=30'),
  });

  const saveRuleMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/communications/routing/rules', { method: 'PUT', body: payload }),
    onSuccess: () => {
      toast.success('Routing rule saved (Universal Parallel Delivery).');
      setEditDialog({ open: false, rule: null });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-rules'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-effective'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-audit'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save routing rule.'),
  });

  const denyMutation = useMutation({
    mutationFn: ({ messageType, deny, reason }) =>
      restRequest('/api/v1/communications/routing/global-mandatory-deny', {
        method: 'POST',
        body: { messageType, deny, reason },
      }),
    onSuccess: (_, vars) => {
      toast.success(vars.deny ? 'Global Mandatory Deny enabled.' : 'Global Mandatory Deny lifted.');
      queryClient.invalidateQueries({ queryKey: ['comm-routing-rules'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-effective'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-audit'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update Global Mandatory Deny.'),
  });

  const deactivateMutation = useMutation({
    mutationFn: (id) =>
      restRequest(`/api/v1/communications/routing/rules/${encodeURIComponent(id)}/deactivate`, {
        method: 'POST',
        body: { reason: 'Deactivated via Admin Communication Center' },
      }),
    onSuccess: () => {
      toast.success('Override rule deactivated.');
      queryClient.invalidateQueries({ queryKey: ['comm-routing-rules'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-effective'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-audit'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to deactivate rule.'),
  });

  const messageTypes = msgTypesQuery.data?.messageTypes || [];
  const rules = rulesQuery.data?.rules || [];
  const effective = effectiveQuery.data?.effective || null;
  const auditLogs = auditQuery.data?.auditLogs || [];

  const editCities = cities.filter((c) => !editBuId || String(c.business_unit_id) === String(editBuId));

  function openRuleEditor(existingRule = null) {
    if (existingRule) {
      setSelectedMessageType(existingRule.message_type);
      setEditScopeLevel(existingRule.scope_level);
      setEditBuId(existingRule.business_unit_id || '');
      setEditCityId(existingRule.city_id || '');
      setFormState({
        smsEnabled: Boolean(existingRule.sms_enabled),
        whatsappEnabled: Boolean(existingRule.whatsapp_enabled),
        emailEnabled: Boolean(existingRule.email_enabled),
        globalMandatoryDeny: Boolean(existingRule.global_mandatory_deny),
        reason: '',
      });
    } else {
      setFormState({
        smsEnabled: Boolean(effective?.channels?.sms),
        whatsappEnabled: Boolean(effective?.channels?.whatsapp),
        emailEnabled: Boolean(effective?.channels?.email),
        globalMandatoryDeny: Boolean(effective?.globalMandatoryDeny),
        reason: '',
      });
    }
    setEditDialog({ open: true, rule: existingRule });
  }

  return (
    <div className="space-y-5">
      <Card
        title="Effective Policy Preview (Universal Parallel Delivery)"
        subtitle="COMM-D21: All enabled channels dispatch independently and concurrently. Sequential fallback is disabled."
        actions={
          canWriteRouting ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="primary" icon="edit" onClick={() => openRuleEditor(null)}>
                Configure Override / Rule
              </Button>
              {effective && (
                <Button
                  size="sm"
                  variant={effective.globalMandatoryDeny ? 'secondary' : 'danger'}
                  icon="lock"
                  loading={denyMutation.isPending}
                  onClick={() =>
                    denyMutation.mutate({
                      messageType: selectedMessageType,
                      deny: !effective.globalMandatoryDeny,
                      reason: effective.globalMandatoryDeny
                        ? 'Superadmin lifted Global Mandatory Deny'
                        : 'Superadmin activated Global Mandatory Deny',
                    })
                  }
                >
                  {effective.globalMandatoryDeny ? 'Lift Mandatory Deny' : 'Global Mandatory Deny'}
                </Button>
              )}
            </div>
          ) : (
            <StatusBadge label="Read-Only Scope (COMM-D22)" tone="info" />
          )
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <Select
            label="Message Type"
            value={selectedMessageType}
            onChange={(e) => setSelectedMessageType(e.target.value)}
            options={messageTypes.map((mt) => ({
              value: mt.message_type,
              label: `${mt.display_name} (${mt.message_type})`,
            }))}
          />
          <div className="md:col-span-2 flex flex-wrap items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-500 font-medium">Effective Channels:</div>
            {effectiveQuery.isLoading ? (
              <span className="text-xs text-slate-500">Resolving...</span>
            ) : effective ? (
              <>
                <StatusBadge
                  label={`SMS: ${effective.channels?.sms ? 'ENABLED' : 'OFF'}`}
                  tone={effective.channels?.sms ? 'success' : 'neutral'}
                  dot
                />
                <StatusBadge
                  label={`WhatsApp: ${effective.channels?.whatsapp ? 'ENABLED' : 'OFF'}`}
                  tone={effective.channels?.whatsapp ? 'success' : 'neutral'}
                  dot
                />
                <StatusBadge
                  label={`Email: ${effective.channels?.email ? 'ENABLED' : 'OFF'}`}
                  tone={effective.channels?.email ? 'success' : 'neutral'}
                  dot
                />
                <StatusBadge
                  label={
                    effective.globalMandatoryDeny
                      ? 'GLOBAL MANDATORY DENY ACTIVE'
                      : `Source: ${effective.effectiveSource} (v${effective.policyVersion || 0})`
                  }
                  tone={effective.globalMandatoryDeny ? 'danger' : 'cyan'}
                />
              </>
            ) : (
              <span className="text-xs text-slate-500">Select a message type</span>
            )}
          </div>
        </div>
      </Card>

      <Card
        title="Routing Matrix Rules"
        subtitle="Global baseline, Business Unit, and City policies. Only Superadmin can modify rules."
      >
        <DataTable
          ariaLabel="Communication routing rules"
          loading={rulesQuery.isLoading}
          error={rulesQuery.error}
          onRetry={() => rulesQuery.refetch()}
          rows={rules}
          columns={[
            {
              key: 'message_type',
              label: 'Message Type',
              sortable: true,
              render: (r) => (
                <div>
                  <div className="font-semibold text-slate-900">{r.display_name}</div>
                  <div className="text-xs font-mono text-slate-500">{r.message_type}</div>
                </div>
              ),
            },
            {
              key: 'scope_level',
              label: 'Scope',
              sortable: true,
              render: (r) => (
                <div>
                  <StatusBadge label={r.scope_level.toUpperCase()} tone={r.scope_level === 'global' ? 'cyan' : 'info'} />
                  {r.business_unit_name && (
                    <div className="text-xs text-slate-600 mt-1">
                      {r.business_unit_name}
                      {r.city_name ? ` / ${r.city_name}` : ''}
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'channels',
              label: 'Parallel Channels',
              render: (r) => (
                <div className="flex flex-wrap gap-1.5">
                  <StatusBadge label={`SMS ${r.sms_enabled ? 'ON' : 'OFF'}`} tone={r.sms_enabled ? 'success' : 'neutral'} />
                  <StatusBadge label={`WA ${r.whatsapp_enabled ? 'ON' : 'OFF'}`} tone={r.whatsapp_enabled ? 'success' : 'neutral'} />
                  <StatusBadge label={`Email ${r.email_enabled ? 'ON' : 'OFF'}`} tone={r.email_enabled ? 'success' : 'neutral'} />
                </div>
              ),
            },
            {
              key: 'global_mandatory_deny',
              label: 'Policy',
              render: (r) => (
                <div className="space-y-1">
                  <div className="text-xs font-mono text-slate-600">v{r.policy_version} · retry_budget={r.retry_budget}</div>
                  {r.global_mandatory_deny && <StatusBadge label="Mandatory Deny" tone="danger" dot />}
                </div>
              ),
            },
            {
              key: 'updated_at',
              label: 'Updated',
              render: (r) => (
                <div className="text-xs text-slate-600">
                  <div>{r.updated_by || 'system'}</div>
                  <div className="font-mono">{formatIstDateTime(r.updated_at)}</div>
                </div>
              ),
            },
            ...(canWriteRouting
              ? [
                  {
                    key: 'actions',
                    label: 'Actions',
                    render: (r) => (
                      <div className="flex items-center gap-1.5">
                        <Button size="xs" variant="secondary" onClick={() => openRuleEditor(r)}>
                          Edit
                        </Button>
                        {r.scope_level !== 'global' && (
                          <Button
                            size="xs"
                            variant="danger"
                            disabled={deactivateMutation.isPending}
                            onClick={() => deactivateMutation.mutate(r.id)}
                          >
                            Deactivate
                          </Button>
                        )}
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>

      <Card title="Routing Policy Audit History" subtitle="Immutable history of Routing Matrix changes">
        <DataTable
          ariaLabel="Routing audit history"
          loading={auditQuery.isLoading}
          rows={auditLogs}
          pageSize={8}
          columns={[
            { key: 'action', label: 'Action', render: (a) => <StatusBadge label={a.action} tone="info" /> },
            { key: 'changed_by', label: 'Actor', render: (a) => <span className="font-medium">{a.changed_by}</span> },
            {
              key: 'after_state',
              label: 'Policy Snapshot',
              render: (a) => (
                <span className="text-xs font-mono text-slate-600">
                  {a.after_state?.message_type} ({a.after_state?.scope_level}) v{a.after_state?.policy_version} · SMS:{String(a.after_state?.sms_enabled)} WA:{String(a.after_state?.whatsapp_enabled)} Email:{String(a.after_state?.email_enabled)}
                </span>
              ),
            },
            { key: 'created_at', label: 'Timestamp (IST)', render: (a) => <span className="text-xs font-mono">{formatIstDateTime(a.created_at)}</span> },
          ]}
        />
      </Card>

      <Dialog
        open={editDialog.open}
        onClose={() => setEditDialog({ open: false, rule: null })}
        title="Configure Routing Rule"
        subtitle="Universal Parallel Delivery: every toggled-on channel dispatches concurrently."
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditDialog({ open: false, rule: null })}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={saveRuleMutation.isPending}
              onClick={() => {
                saveRuleMutation.mutate({
                  messageType: selectedMessageType,
                  scopeLevel: editScopeLevel,
                  businessUnitId: editScopeLevel === 'global' ? null : editBuId || null,
                  cityId: editScopeLevel === 'city' ? editCityId || null : null,
                  smsEnabled: formState.smsEnabled,
                  whatsappEnabled: formState.whatsappEnabled,
                  emailEnabled: formState.emailEnabled,
                  globalMandatoryDeny: editScopeLevel === 'global' ? formState.globalMandatoryDeny : false,
                  reason: formState.reason,
                });
              }}
            >
              Save Rule
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Message Type"
            value={selectedMessageType}
            onChange={(e) => setSelectedMessageType(e.target.value)}
            options={messageTypes.map((mt) => ({ value: mt.message_type, label: `${mt.display_name} (${mt.message_type})` }))}
          />
          <Select
            label="Scope Level"
            value={editScopeLevel}
            onChange={(e) => setEditScopeLevel(e.target.value)}
            options={[
              { value: 'global', label: 'Global Baseline' },
              { value: 'business_unit', label: 'Business Unit Override' },
              { value: 'city', label: 'City Override' },
            ]}
          />
          {editScopeLevel !== 'global' && (
            <Select
              label="Business Unit"
              required
              value={editBuId}
              onChange={(e) => {
                setEditBuId(e.target.value);
                setEditCityId('');
              }}
              options={[
                { value: '', label: 'Select Business Unit...' },
                ...businessUnits.map((bu) => ({ value: bu.id, label: `${bu.name} (${bu.code})` })),
              ]}
            />
          )}
          {editScopeLevel === 'city' && (
            <Select
              label="City"
              required
              value={editCityId}
              onChange={(e) => setEditCityId(e.target.value)}
              options={[
                { value: '', label: 'Select City...' },
                ...editCities.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` })),
              ]}
            />
          )}

          <fieldset className="p-3.5 rounded-xl border border-slate-200 space-y-2.5">
            <legend className="text-xs font-semibold text-slate-700 px-1">Channel Toggles</legend>
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={formState.smsEnabled}
                onChange={(e) => setFormState((s) => ({ ...s, smsEnabled: e.target.checked }))}
              />
              <span>SMS Enabled</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={formState.whatsappEnabled}
                onChange={(e) => setFormState((s) => ({ ...s, whatsappEnabled: e.target.checked }))}
              />
              <span>WhatsApp Enabled</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={formState.emailEnabled}
                onChange={(e) => setFormState((s) => ({ ...s, emailEnabled: e.target.checked }))}
              />
              <span>Email Enabled</span>
            </label>
            {editScopeLevel === 'global' && (
              <label className="flex items-center gap-2.5 text-sm text-rose-700 font-medium pt-1 border-t border-slate-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formState.globalMandatoryDeny}
                  onChange={(e) => setFormState((s) => ({ ...s, globalMandatoryDeny: e.target.checked }))}
                />
                <span>Global Mandatory Deny (blocks all channels everywhere)</span>
              </label>
            )}
          </fieldset>

          <Textarea
            label="Change Reason"
            value={formState.reason}
            onChange={(e) => setFormState((s) => ({ ...s, reason: e.target.value }))}
            placeholder="Explain why this routing change is being applied..."
          />
        </div>
      </Dialog>
    </div>
  );
}
