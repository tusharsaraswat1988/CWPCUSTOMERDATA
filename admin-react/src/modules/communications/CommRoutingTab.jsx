import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';
import {
  CATEGORY_LABELS,
  formatActorLabel,
  getMessageTypeLabel,
} from './commLabels';

const CHANNELS = [
  { key: 'sms', label: 'SMS' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: 'Email' },
];

function formatChannelList(channels) {
  const active = [];
  if (channels?.sms) active.push('SMS');
  if (channels?.whatsapp) active.push('WhatsApp');
  if (channels?.email) active.push('Email');
  return active.length > 0 ? active.join(', ') : 'No channels enabled';
}

export default function CommRoutingTab({
  scopeBuId,
  scopeCityId,
  businessUnits = [],
  cities = [],
  canWriteRouting,
}) {
  const queryClient = useQueryClient();
  const toast = useToast();

  // Staged checkbox edits keyed by message_type -> { sms, whatsapp, email }
  const [pendingChanges, setPendingChanges] = useState({});
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [saveReason, setSaveReason] = useState('');
  const [resetTarget, setResetTarget] = useState(null);

  // Separate protected Global Mandatory Deny control state
  const [denyMessageType, setDenyMessageType] = useState('booking.confirmed');
  const [denyReason, setDenyReason] = useState('');
  const [denyConfirmOpen, setDenyConfirmOpen] = useState(false);

  // Clear staged edits whenever scope changes so rules are never saved to the wrong BU/City
  useEffect(() => {
    setPendingChanges({});
  }, [scopeBuId, scopeCityId]);

  const msgTypesQuery = useQuery({
    queryKey: ['comm-message-types'],
    queryFn: () => restRequest('/api/v1/communications/message-types'),
  });

  // Fetch all authorized rules (without narrowing query params) so Global -> BU -> City inheritance resolves completely
  const rulesQuery = useQuery({
    queryKey: ['comm-routing-rules'],
    queryFn: () => restRequest('/api/v1/communications/routing/rules'),
  });

  const saveBatchMutation = useMutation({
    mutationFn: async ({ items, reason }) => {
      for (const item of items) {
        await restRequest('/api/v1/communications/routing/rules', {
          method: 'PUT',
          body: {
            messageType: item.messageType,
            scopeLevel: item.scopeLevel,
            businessUnitId: item.businessUnitId || null,
            cityId: item.cityId || null,
            smsEnabled: Boolean(item.channels.sms),
            whatsappEnabled: Boolean(item.channels.whatsapp),
            emailEnabled: Boolean(item.channels.email),
            globalMandatoryDeny: item.scopeLevel === 'global' ? Boolean(item.globalMandatoryDeny) : false,
            reason: reason || null,
          },
        });
      }
    },
    onSuccess: (_, vars) => {
      toast.success(`Saved ${vars.items.length} delivery routing rule${vars.items.length > 1 ? 's' : ''}.`);
      setPendingChanges({});
      setSaveReason('');
      setConfirmSaveOpen(false);
      queryClient.invalidateQueries({ queryKey: ['comm-routing-rules'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-effective'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-audit'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save routing changes.'),
  });

  const deactivateMutation = useMutation({
    mutationFn: ({ id, reason }) =>
      restRequest(`/api/v1/communications/routing/rules/${encodeURIComponent(id)}/deactivate`, {
        method: 'POST',
        body: { reason: reason || 'Reverted to inherited delivery rule' },
      }),
    onSuccess: () => {
      toast.success('Local override removed. Reverted to inherited rule.');
      setResetTarget(null);
      queryClient.invalidateQueries({ queryKey: ['comm-routing-rules'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-effective'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-audit'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to remove override.'),
  });

  const denyMutation = useMutation({
    mutationFn: ({ messageType, deny, reason }) =>
      restRequest('/api/v1/communications/routing/global-mandatory-deny', {
        method: 'POST',
        body: { messageType, deny, reason },
      }),
    onSuccess: (_, vars) => {
      toast.success(vars.deny ? 'Global emergency block activated.' : 'Global emergency block lifted.');
      setDenyConfirmOpen(false);
      setDenyReason('');
      queryClient.invalidateQueries({ queryKey: ['comm-routing-rules'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-effective'] });
      queryClient.invalidateQueries({ queryKey: ['comm-routing-audit'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update global emergency block.'),
  });

  const messageTypes = useMemo(() => msgTypesQuery.data?.messageTypes || [], [msgTypesQuery.data]);
  const rules = useMemo(() => rulesQuery.data?.rules || [], [rulesQuery.data]);

  const activeBu = useMemo(
    () => businessUnits.find((b) => String(b.id) === String(scopeBuId)) || null,
    [businessUnits, scopeBuId]
  );
  const activeCity = useMemo(
    () => cities.find((c) => String(c.id) === String(scopeCityId)) || null,
    [cities, scopeCityId]
  );

  // Resolve target scope cleanly from global scope selector
  const targetScope = useMemo(() => {
    if (scopeCityId && (scopeBuId || activeCity?.business_unit_id)) {
      return {
        level: 'city',
        businessUnitId: scopeBuId || activeCity?.business_unit_id || null,
        cityId: scopeCityId,
        label: `City Override: ${activeCity?.name || 'Selected City'}`,
        description:
          'Changes made here override Business Unit and Global defaults for this city only.',
      };
    }
    if (scopeBuId) {
      return {
        level: 'business_unit',
        businessUnitId: scopeBuId,
        cityId: null,
        label: `Business Unit Override: ${activeBu?.name || 'Selected Business Unit'}`,
        description:
          'Changes made here override Global defaults for this Business Unit (unless a City override exists).',
      };
    }
    return {
      level: 'global',
      businessUnitId: null,
      cityId: null,
      label: 'Global Default Rules',
      description:
        'Baseline delivery rules for all Business Units and Cities unless overridden at a narrower scope.',
    };
  }, [scopeBuId, scopeCityId, activeBu, activeCity]);

  const matrixRows = useMemo(() => {
    return messageTypes.map((mt) => {
      const mtRules = rules.filter((r) => r.message_type === mt.message_type);
      const globalRule = mtRules.find((r) => r.scope_level === 'global') || null;
      const buRule = targetScope.businessUnitId
        ? mtRules.find(
            (r) =>
              r.scope_level === 'business_unit' &&
              String(r.business_unit_id) === String(targetScope.businessUnitId)
          ) || null
        : null;
      const cityRule =
        targetScope.level === 'city' && targetScope.cityId
          ? mtRules.find(
              (r) =>
                r.scope_level === 'city' &&
                String(r.city_id) === String(targetScope.cityId)
            ) || null
          : null;

      const isGlobalDenied = Boolean(globalRule?.global_mandatory_deny);
      const localRule =
        targetScope.level === 'city'
          ? cityRule
          : targetScope.level === 'business_unit'
            ? buRule
            : globalRule;
      const inheritedRule =
        targetScope.level === 'city'
          ? buRule || globalRule
          : targetScope.level === 'business_unit'
            ? globalRule
            : null;
      const winningRule = localRule || inheritedRule;

      const savedChannels = isGlobalDenied
        ? { sms: false, whatsapp: false, email: false }
        : {
            sms: Boolean(winningRule?.sms_enabled),
            whatsapp: Boolean(winningRule?.whatsapp_enabled),
            email: Boolean(winningRule?.email_enabled),
          };

      const staged = pendingChanges[mt.message_type] || null;
      const currentChannels = staged || savedChannels;
      const isDirty = Boolean(
        staged &&
          (staged.sms !== savedChannels.sms ||
            staged.whatsapp !== savedChannels.whatsapp ||
            staged.email !== savedChannels.email)
      );

      let sourceLabel = 'Global Default';
      let sourceTone = 'cyan';
      let isOverride = false;
      if (isGlobalDenied) {
        sourceLabel = 'Blocked Globally';
        sourceTone = 'danger';
      } else if (targetScope.level === 'city') {
        if (cityRule) {
          sourceLabel = 'Local City Override';
          sourceTone = 'info';
          isOverride = true;
        } else if (buRule) {
          sourceLabel = 'Inherited from Business Unit';
          sourceTone = 'neutral';
        } else {
          sourceLabel = 'Inherited from Global';
          sourceTone = 'neutral';
        }
      } else if (targetScope.level === 'business_unit') {
        if (buRule) {
          sourceLabel = 'Local Business Unit Override';
          sourceTone = 'info';
          isOverride = true;
        } else {
          sourceLabel = 'Inherited from Global';
          sourceTone = 'neutral';
        }
      }

      return {
        messageType: mt.message_type,
        displayName: mt.display_name || getMessageTypeLabel(mt.message_type),
        category: CATEGORY_LABELS[mt.message_category] || 'Notifications',
        description: mt.description || '',
        isGlobalDenied,
        globalRule,
        localRule,
        inheritedRule,
        savedChannels,
        currentChannels,
        isDirty,
        sourceLabel,
        sourceTone,
        isOverride,
        updatedBy: winningRule?.updated_by ? formatActorLabel(winningRule.updated_by) : null,
        updatedAt: winningRule?.updated_at || null,
      };
    });
  }, [messageTypes, rules, targetScope, pendingChanges]);

  const dirtyItems = useMemo(
    () =>
      matrixRows
        .filter((r) => r.isDirty)
        .map((r) => ({
          messageType: r.messageType,
          displayName: r.displayName,
          scopeLevel: targetScope.level,
          businessUnitId: targetScope.businessUnitId,
          cityId: targetScope.cityId,
          beforeChannels: r.savedChannels,
          channels: r.currentChannels,
          isNewOverride: targetScope.level !== 'global' && !r.localRule,
          globalMandatoryDeny: Boolean(r.globalRule?.global_mandatory_deny),
        })),
    [matrixRows, targetScope]
  );

  const selectedDenyRow = useMemo(
    () => matrixRows.find((r) => r.messageType === denyMessageType) || matrixRows[0] || null,
    [matrixRows, denyMessageType]
  );

  function toggleChannel(row, channelKey) {
    if (!canWriteRouting || row.isGlobalDenied) return;
    setPendingChanges((prev) => {
      const base = prev[row.messageType] || row.savedChannels;
      const next = { ...base, [channelKey]: !base[channelKey] };
      if (
        next.sms === row.savedChannels.sms &&
        next.whatsapp === row.savedChannels.whatsapp &&
        next.email === row.savedChannels.email
      ) {
        const copy = { ...prev };
        delete copy[row.messageType];
        return copy;
      }
      return { ...prev, [row.messageType]: next };
    });
  }

  return (
    <div className="space-y-5">
      <Card
        title="Delivery Channels & Routing Matrix"
        subtitle="Select which channels send for each message type. All checked channels dispatch independently at the same time — there is no sequential fallback."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge label={targetScope.label} tone={targetScope.level === 'global' ? 'cyan' : 'info'} />
            {!canWriteRouting && <StatusBadge label="View Only" tone="neutral" />}
          </div>
        }
      >
        <div className="mb-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            <strong className="text-slate-900">Active Scope:</strong> {targetScope.description}{' '}
            <span className="text-slate-500">
              Change Business Unit or City in the scope bar above to inspect or override a specific location.
            </span>
          </div>
          {dirtyItems.length > 0 && canWriteRouting && (
            <div className="flex items-center gap-2 shrink-0">
              <Button size="sm" variant="secondary" onClick={() => setPendingChanges({})}>
                Discard ({dirtyItems.length})
              </Button>
              <Button size="sm" variant="primary" icon="save" onClick={() => setConfirmSaveOpen(true)}>
                Review &amp; Save ({dirtyItems.length})
              </Button>
            </div>
          )}
        </div>

        {msgTypesQuery.isLoading || rulesQuery.isLoading ? (
          <p className="text-xs text-slate-500 py-8 text-center">Loading delivery rules...</p>
        ) : matrixRows.length === 0 ? (
          <EmptyState
            icon="alt_route"
            title="No message types configured"
            description="Supported notification types will appear here once loaded."
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label="Delivery channel routing matrix"
            className="overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th scope="col" className="px-4 py-3 min-w-[240px]">
                    Message Type
                  </th>
                  {CHANNELS.map((ch) => (
                    <th key={ch.key} scope="col" className="px-4 py-3 text-center w-28">
                      {ch.label}
                    </th>
                  ))}
                  <th scope="col" className="px-4 py-3 min-w-[210px]">
                    Rule Source
                  </th>
                  {canWriteRouting && targetScope.level !== 'global' && (
                    <th scope="col" className="px-4 py-3 text-right w-36">
                      Override
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {matrixRows.map((row) => (
                  <tr
                    key={row.messageType}
                    className={
                      row.isGlobalDenied
                        ? 'bg-rose-50/40'
                        : row.isDirty
                          ? 'bg-blue-50/50'
                          : 'hover:bg-slate-50/60'
                    }
                  >
                    <td className="px-4 py-3.5 align-middle">
                      <div className="font-semibold text-slate-900">{row.displayName}</div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {row.category}
                        {row.description ? ` · ${row.description}` : ''}
                      </div>
                    </td>

                    {CHANNELS.map((ch) => {
                      const checked = Boolean(row.currentChannels[ch.key]);
                      const disabled = !canWriteRouting || row.isGlobalDenied;
                      return (
                        <td key={ch.key} className="px-4 py-3.5 text-center align-middle">
                          <label className="inline-flex items-center justify-center min-w-10 min-h-10 rounded-lg hover:bg-slate-100 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              aria-label={`${row.displayName} — ${ch.label}`}
                              onChange={() => toggleChannel(row, ch.key)}
                              className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                            />
                          </label>
                        </td>
                      );
                    })}

                    <td className="px-4 py-3.5 align-middle">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge label={row.sourceLabel} tone={row.sourceTone} dot={row.isOverride || row.isGlobalDenied} />
                        {row.isDirty && <StatusBadge label="Unsaved" tone="warning" />}
                      </div>
                      {row.updatedAt && (
                        <div className="text-[11px] text-slate-400 mt-1">
                          Updated {formatIstDateTime(row.updatedAt)}
                          {row.updatedBy ? ` by ${row.updatedBy}` : ''}
                        </div>
                      )}
                    </td>

                    {canWriteRouting && targetScope.level !== 'global' && (
                      <td className="px-4 py-3.5 text-right align-middle">
                        {row.isOverride && row.localRule && !row.isGlobalDenied ? (
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => setResetTarget(row)}
                          >
                            Reset to Inherited
                          </Button>
                        ) : (
                          <span className="text-xs text-slate-400">Inherited</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {dirtyItems.length > 0 && canWriteRouting && (
          <div className="mt-4 p-4 rounded-2xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-blue-950">
              <strong>{dirtyItems.length} rule{dirtyItems.length > 1 ? 's' : ''} modified</strong> for{' '}
              <strong>{targetScope.label}</strong>. Review the summary before applying changes.
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => setPendingChanges({})}>
                Discard Changes
              </Button>
              <Button size="sm" variant="primary" icon="save" onClick={() => setConfirmSaveOpen(true)}>
                Review &amp; Save Changes
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Protected Emergency Compliance Control — Separate from normal channel checkboxes */}
      <Card
        title="Emergency Global Message Block"
        subtitle="Protected compliance control: immediately stops a message type across every Business Unit, City, and channel."
        className="border-rose-200/80"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <Select
            label="Message Type"
            value={denyMessageType}
            onChange={(e) => setDenyMessageType(e.target.value)}
            options={matrixRows.map((r) => ({
              value: r.messageType,
              label: r.displayName,
            }))}
          />
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs text-slate-500">Current Global Block Status</div>
              <div className="mt-1">
                <StatusBadge
                  label={selectedDenyRow?.isGlobalDenied ? 'Blocked Globally' : 'Normal Routing Active'}
                  tone={selectedDenyRow?.isGlobalDenied ? 'danger' : 'success'}
                  dot
                />
              </div>
            </div>
          </div>
          <div className="flex justify-start md:justify-end">
            {canWriteRouting ? (
              <Button
                variant={selectedDenyRow?.isGlobalDenied ? 'secondary' : 'danger'}
                icon="lock"
                disabled={!selectedDenyRow}
                onClick={() => {
                  setDenyReason('');
                  setDenyConfirmOpen(true);
                }}
              >
                {selectedDenyRow?.isGlobalDenied ? 'Lift Global Block' : 'Block Globally'}
              </Button>
            ) : (
              <StatusBadge label="Superadmin authorization required" tone="warning" />
            )}
          </div>
        </div>
      </Card>

      {/* Save Change Summary Modal */}
      <Dialog
        open={confirmSaveOpen}
        onClose={() => setConfirmSaveOpen(false)}
        title="Review Delivery Rule Changes"
        subtitle={`Changes will apply to ${targetScope.label}.`}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmSaveOpen(false)}>
              Back to Edit
            </Button>
            <Button
              variant="primary"
              loading={saveBatchMutation.isPending}
              onClick={() => saveBatchMutation.mutate({ items: dirtyItems, reason: saveReason })}
            >
              Confirm &amp; Save Rules
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600">
            All selected channels will dispatch independently and concurrently for future events in{' '}
            <strong>{targetScope.label}</strong>.
          </p>

          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
            {dirtyItems.map((item) => (
              <div
                key={item.messageType}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900">{item.displayName}</span>
                  {item.isNewOverride && (
                    <StatusBadge label={`Creates ${targetScope.level === 'city' ? 'City' : 'Business Unit'} Override`} tone="info" />
                  )}
                </div>
                <div className="text-slate-600">
                  <strong>Before:</strong> {formatChannelList(item.beforeChannels)}
                </div>
                <div className="text-blue-900 font-medium">
                  <strong>After:</strong> {formatChannelList(item.channels)}
                </div>
              </div>
            ))}
          </div>

          <Textarea
            label="Reason for Change (Recommended)"
            rows={2}
            value={saveReason}
            onChange={(e) => setSaveReason(e.target.value)}
            placeholder="e.g. Enable WhatsApp reminders for Varanasi customer bookings"
          />
        </div>
      </Dialog>

      {/* Reset Local Override Confirmation */}
      <Dialog
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title="Remove Local Override?"
        subtitle={resetTarget ? `${resetTarget.displayName} — ${targetScope.label}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deactivateMutation.isPending}
              onClick={() =>
                deactivateMutation.mutate({
                  id: resetTarget.localRule.id,
                  reason: `Removed ${targetScope.level} override to inherit baseline rule`,
                })
              }
            >
              Remove Override
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          Removing this override means <strong>{resetTarget?.displayName}</strong> in{' '}
          <strong>{targetScope.label}</strong> will revert to{' '}
          <strong>
            {resetTarget?.inheritedRule
              ? formatChannelList({
                  sms: resetTarget.inheritedRule.sms_enabled,
                  whatsapp: resetTarget.inheritedRule.whatsapp_enabled,
                  email: resetTarget.inheritedRule.email_enabled,
                })
              : 'the inherited default'}
          </strong>
          .
        </p>
      </Dialog>

      {/* Global Mandatory Deny Confirmation */}
      <Dialog
        open={denyConfirmOpen}
        onClose={() => setDenyConfirmOpen(false)}
        title={
          selectedDenyRow?.isGlobalDenied
            ? `Lift Global Block for ${selectedDenyRow?.displayName}?`
            : `Block ${selectedDenyRow?.displayName} Globally?`
        }
        subtitle="Emergency Compliance Control"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDenyConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant={selectedDenyRow?.isGlobalDenied ? 'primary' : 'danger'}
              loading={denyMutation.isPending}
              onClick={() =>
                denyMutation.mutate({
                  messageType: selectedDenyRow.messageType,
                  deny: !selectedDenyRow.isGlobalDenied,
                  reason:
                    denyReason.trim() ||
                    (selectedDenyRow.isGlobalDenied
                      ? 'Global emergency block lifted by Superadmin'
                      : 'Global emergency block activated by Superadmin'),
                })
              }
            >
              {selectedDenyRow?.isGlobalDenied ? 'Confirm Lift Block' : 'Confirm Global Block'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            {selectedDenyRow?.isGlobalDenied
              ? 'Lifting this block restores normal Global, Business Unit, and City routing rules for this message type.'
              : 'Activating a global block immediately stops SMS, WhatsApp, and Email dispatches for this message type across all Business Units and Cities.'}
          </p>
          <Textarea
            label="Audit Reason"
            rows={2}
            value={denyReason}
            onChange={(e) => setDenyReason(e.target.value)}
            placeholder="Document why this global hold is being changed..."
          />
        </div>
      </Dialog>
    </div>
  );
}
