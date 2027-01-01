import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import { AppIcon, Button, Card, Input, StatusBadge, useToast } from '../../components/ui';
import { AiQueryState, asArray, asObject, formatIst, getAiErrorMessage, useAiQuery } from './aiHelpers';
import { enrollOrRepairOwnerDevice, getBrowserPushCapabilities } from './pushRegistration';

const TEST_STATUS_META = {
  queued: { label: 'Test queued', tone: 'info' },
  sending: { label: 'Sending test…', tone: 'info' },
  provider_accepted: { label: 'Push provider accepted — awaiting device confirmation', tone: 'warning' },
  acknowledged: { label: 'Device acknowledgment received', tone: 'success' },
  failed: { label: 'Delivery failed', tone: 'danger' },
  expired: { label: 'Subscription expired', tone: 'danger' },
  cancelled: { label: 'Test cancelled', tone: 'neutral' },
};

function getPermissionBadge(permission) {
  if (permission === 'granted') return { label: 'Allowed', tone: 'success' };
  if (permission === 'denied') return { label: 'Blocked', tone: 'danger' };
  if (permission === 'default') return { label: 'Not Asked', tone: 'warning' };
  return { label: 'Unsupported', tone: 'neutral' };
}

function getEffectiveDeviceStatus(device, browserPerm) {
  const status = device?.derived_status || (device?.revoked_at ? 'revoked' : 'registered_untested');
  if (status === 'ready' && browserPerm === 'denied') {
    return {
      status: 'notifications_blocked',
      label: 'Notifications Blocked',
      tone: 'danger',
      failureSummary: 'Notifications are currently blocked in this browser. Enable them in browser site settings.',
    };
  }
  return {
    status,
    label: device?.status_label || (device?.revoked_at ? 'Revoked' : 'Registered — Delivery Not Tested'),
    tone: device?.status_tone || (device?.revoked_at ? 'neutral' : 'info'),
    failureSummary: device?.failure_summary || null,
  };
}

function readPushTestIdFromUrl() {
  if (typeof window === 'undefined') return '';
  const sp = new URLSearchParams(window.location.search || '');
  const id = sp.get('pushTestId') || '';
  return /^[0-9a-f-]{36}$/i.test(id) ? id : '';
}

export function AiOwnerDevicesCard() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [deviceLabel, setDeviceLabel] = useState('Owner Phone');
  const [stepMessage, setStepMessage] = useState('');
  const [activeActionId, setActiveActionId] = useState(null);
  const [browserCaps, setBrowserCaps] = useState(() => getBrowserPushCapabilities());
  const [urlTestId, setUrlTestId] = useState(() => readPushTestIdFromUrl());
  const [autoAckedId, setAutoAckedId] = useState('');

  const devicesQuery = useAiQuery('owner-devices', '/devices', { refetchInterval: 30_000 });
  const data = asObject(devicesQuery.data);
  const devices = asArray(data.devices);
  const vapid = asObject(data.vapid);
  const activeDevices = devices.filter((d) => !d.revoked_at);
  const hasPendingTest = devices.some((d) => ['queued', 'sending', 'provider_accepted'].includes(d.last_test_status));

  // Poll faster when a notification test is pending
  useEffect(() => {
    if (!hasPendingTest) return undefined;
    const timer = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance', 'owner-devices'] });
    }, 5_000);
    return () => clearInterval(timer);
  }, [hasPendingTest, queryClient]);

  // Refresh browser capability state & listen for SW test notifications
  useEffect(() => {
    setBrowserCaps(getBrowserPushCapabilities());
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined;
    const onMessage = (event) => {
      const msg = event?.data;
      if (msg?.type === 'ADMIN_PUSH_TEST_RECEIVED' || msg?.type === 'ADMIN_PUSH_TEST_CLICKED') {
        if (msg.testId && /^[0-9a-f-]{36}$/i.test(msg.testId)) {
          setUrlTestId(msg.testId);
        }
        queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance', 'owner-devices'] });
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [queryClient]);

  const urlTestQuery = useQuery({
    queryKey: ['cwp-ai-push-test', urlTestId],
    queryFn: () => restRequest(`/api/v1/ai/devices/tests/${encodeURIComponent(urlTestId)}`),
    enabled: Boolean(urlTestId),
    retry: false,
  });

  const ackMutation = useMutation({
    mutationFn: ({ testId, method = 'owner_confirmed' }) =>
      restRequest(`/api/v1/ai/devices/tests/${encodeURIComponent(testId)}/ack`, {
        method: 'POST',
        body: { method },
      }),
    onSuccess: (res) => {
      if (!res?.alreadyAcknowledged) {
        toast.success('Notification delivery confirmed. Device is now Ready.');
      }
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      if (urlTestId) queryClient.invalidateQueries({ queryKey: ['cwp-ai-push-test', urlTestId] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to confirm notification test.')),
  });

  // When owner lands here from clicking the test notification, safely record notification_open ack once
  useEffect(() => {
    const testObj = urlTestQuery.data?.test;
    if (!urlTestId || !testObj || autoAckedId === urlTestId) return;
    if (testObj.status === 'provider_accepted' || testObj.status === 'queued' || testObj.status === 'sending') {
      setAutoAckedId(urlTestId);
      ackMutation.mutate({ testId: urlTestId, method: 'notification_open' });
    }
  }, [urlTestId, urlTestQuery.data, autoAckedId]);

  const enrollMutation = useMutation({
    mutationFn: async ({ label, replaceDeviceId = null, forceFresh = false }) => {
      setActiveActionId(replaceDeviceId || 'register');
      setStepMessage('');
      return enrollOrRepairOwnerDevice({
        deviceLabel: label,
        replaceDeviceId,
        forceFresh,
        sendInitialTest: true,
        onStep: (msg) => setStepMessage(msg),
      });
    },
    onSuccess: (res) => {
      setBrowserCaps(getBrowserPushCapabilities());
      setStepMessage('');
      setActiveActionId(null);
      const testStatus = res?.test?.status;
      if (testStatus === 'provider_accepted') {
        toast.info('Passkey verified & device saved. Test notification sent — open it on your phone to mark Ready.');
      } else if (testStatus === 'expired' || testStatus === 'failed' || res?.testError) {
        toast.warning('Passkey verified, but the test notification did not succeed yet. Check the device status below.');
      } else {
        toast.success('Device registered. Send or confirm a test notification to mark it Ready.');
      }
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      setBrowserCaps(getBrowserPushCapabilities());
      setStepMessage('');
      setActiveActionId(null);
      toast.error(getAiErrorMessage(err, 'Unable to register this device.'));
    },
  });

  const testMutation = useMutation({
    mutationFn: (deviceId) => {
      setActiveActionId(`test-${deviceId}`);
      return restRequest(`/api/v1/ai/devices/${encodeURIComponent(deviceId)}/test`, {
        method: 'POST',
        body: { confirm: true },
      });
    },
    onSuccess: (res) => {
      setActiveActionId(null);
      const st = res?.test?.status;
      if (st === 'provider_accepted') {
        toast.info('Test notification accepted by push provider. Confirm receipt when it appears on your phone.');
      } else if (st === 'expired') {
        toast.error('Subscription expired (HTTP 404/410). Use Repair Device to refresh it.');
      } else if (st === 'failed') {
        toast.error(res?.test?.error_message || 'Test notification delivery failed.');
      } else {
        toast.info('Test notification queued.');
      }
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      setActiveActionId(null);
      toast.error(getAiErrorMessage(err, 'Unable to send test notification.'));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (deviceId) =>
      restRequest(`/api/v1/ai/devices/${encodeURIComponent(deviceId)}/revoke`, {
        method: 'POST',
        body: { confirm: true },
      }),
    onSuccess: () => {
      toast.info('Approval device revoked.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to revoke device.')),
  });

  const revokeAllMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/ai/devices/revoke-all', {
        method: 'POST',
        body: { confirm: true },
      }),
    onSuccess: () => {
      toast.warning('All owner approval push devices revoked.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => toast.error(getAiErrorMessage(err, 'Unable to revoke all devices.')),
  });

  const permBadge = getPermissionBadge(browserCaps.permission);
  const readyCount = activeDevices.filter((d) => d.derived_status === 'ready').length;
  const headerTone = data.enabled && readyCount > 0 ? 'success' : activeDevices.length > 0 ? 'warning' : 'neutral';
  const headerLabel = !data.enabled
    ? 'Push Disabled'
    : readyCount > 0
      ? `${readyCount} Ready`
      : activeDevices.length > 0
        ? `${activeDevices.length} Unverified`
        : 'Not Registered';

  return (
    <Card
      title="Owner Approval Devices (Private Push)"
      subtitle="Sensitive approvals alert only explicitly enrolled owner devices with generic lock-screen text"
      actions={<StatusBadge label={headerLabel} tone={headerTone} dot />}
    >
      <AiQueryState query={devicesQuery} label="Loading owner approval devices..." rows={2}>
        {() => (
          <div className="space-y-3 text-xs">
            {/* Test Notification Opened Confirmation Banner */}
            {urlTestId && urlTestQuery.data?.test && (
              <div
                role="status"
                className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-950 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold inline-flex items-center gap-1.5">
                    <AppIcon name="notifications_active" size={16} />
                    <span>Security Notification Test Received</span>
                  </div>
                  <p className="text-[11px] break-words">
                    Device: <strong>{urlTestQuery.data.test.device_label}</strong> · Status:{' '}
                    <strong>{TEST_STATUS_META[urlTestQuery.data.test.status]?.label || urlTestQuery.data.test.status}</strong>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {urlTestQuery.data.test.status !== 'acknowledged' && (
                    <Button
                      size="xs"
                      variant="primary"
                      loading={ackMutation.isPending}
                      onClick={() => ackMutation.mutate({ testId: urlTestId, method: 'owner_confirmed' })}
                    >
                      Confirm Received
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      setUrlTestId('');
                      if (typeof window !== 'undefined' && window.history) {
                        const sp = new URLSearchParams(window.location.search);
                        sp.delete('pushTestId');
                        const qs = sp.toString();
                        window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
                      }
                    }}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            )}

            {/* Compact Browser & Server Push Diagnostics */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px]">
              <div>
                <div className="text-slate-500">This Browser Permission</div>
                <div className="mt-0.5">
                  <StatusBadge label={permBadge.label} tone={permBadge.tone} dot />
                </div>
              </div>
              <div>
                <div className="text-slate-500">Push Support</div>
                <div className="font-medium text-slate-800 mt-0.5">
                  {browserCaps.supported ? 'Supported (HTTPS)' : !browserCaps.isSecureContext ? 'HTTPS Required' : 'Unavailable'}
                </div>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <div className="text-slate-500">Server Push Key</div>
                <div className="font-mono text-slate-800 mt-0.5 truncate">
                  {vapid.configured ? `${vapid.publicKeyFingerprint} (${vapid.source || 'active'})` : 'Unavailable'}
                </div>
              </div>
            </div>

            {/* Blocked Permission Guidance */}
            {browserCaps.permission === 'denied' && (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-950 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="warning" size={16} />
                  <span>Notifications Blocked in This Browser</span>
                </div>
                <p className="text-[11px] leading-relaxed">
                  Click the tune/lock icon next to the address bar → <strong>Permissions</strong> → set <strong>Notifications</strong> to <strong>Allow</strong>, then return and tap <strong>Register This Device</strong>. You do not need to clear browser data or reinstall the app.
                </p>
              </div>
            )}

            {/* Registration Form */}
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[160px]">
                <Input
                  label="Device Label"
                  value={deviceLabel}
                  onChange={(e) => setDeviceLabel(e.target.value)}
                  placeholder="e.g. Owner Android Phone"
                  maxLength={120}
                />
              </div>
              <Button
                size="sm"
                variant="primary"
                icon="notifications_active"
                loading={enrollMutation.isPending && activeActionId === 'register'}
                disabled={enrollMutation.isPending}
                onClick={() => enrollMutation.mutate({ label: deviceLabel, forceFresh: false })}
              >
                Register This Device
              </Button>
              {activeDevices.length > 0 && (
                <Button
                  size="sm"
                  variant="dangerOutline"
                  loading={revokeAllMutation.isPending}
                  onClick={() => revokeAllMutation.mutate()}
                >
                  Revoke All
                </Button>
              )}
            </div>

            {stepMessage && (
              <p role="status" className="text-[11px] text-sky-700 font-medium inline-flex items-center gap-1.5">
                <AppIcon name="progress_activity" size={14} className="animate-spin" />
                <span>{stepMessage}</span>
              </p>
            )}

            {/* Registered Devices List */}
            {devices.length === 0 ? (
              <p className="text-slate-500">
                No owner approval devices registered yet. General admin broadcast subscriptions never receive sensitive owner approval alerts.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 rounded-md border border-slate-200">
                {devices.map((d) => {
                  const eff = getEffectiveDeviceStatus(d, browserCaps.permission);
                  const testMeta = d.last_test_status ? TEST_STATUS_META[d.last_test_status] : null;
                  const canTest = !d.revoked_at && d.registration_verified && d.verification_method === 'passkey';
                  const needsRepair = ['subscription_expired', 'delivery_failed', 'verification_required'].includes(eff.status);
                  const canConfirmTest = !d.revoked_at && d.last_test_id && ['provider_accepted', 'queued', 'sending'].includes(d.last_test_status);

                  return (
                    <div key={d.id} className="p-3 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-900 break-words">{d.device_label}</span>
                            <StatusBadge label={eff.label} tone={eff.tone} dot />
                            {d.registration_verified && d.verification_method === 'passkey' && (
                              <StatusBadge label="Passkey Verified" tone="neutral" />
                            )}
                          </div>

                          <div className="text-[11px] text-slate-500 break-words">
                            {d.browser_platform || 'Browser'} · {d.endpoint_host} · Registered {formatIst(d.registered_at)}
                          </div>

                          <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>Last push: {d.last_success_at ? formatIst(d.last_success_at) : 'None yet'}</span>
                            <span>
                              Last test: {d.last_test_at ? `${formatIst(d.last_test_at)}${testMeta ? ` (${testMeta.label})` : ''}` : 'Not tested'}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Failure Diagnostic Box */}
                      {(eff.failureSummary || d.last_error) && (
                        <div
                          role="alert"
                          className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-950 space-y-0.5"
                        >
                          <div className="font-semibold">
                            {eff.status === 'subscription_expired'
                              ? 'Notification subscription expired'
                              : d.last_error_code === 'vapid_auth_error'
                                ? 'Server push authentication error'
                                : 'Notification delivery issue'}
                          </div>
                          <p className="break-words">{eff.failureSummary || d.last_error}</p>
                        </div>
                      )}

                      {/* Actions */}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {needsRepair && (
                          <Button
                            size="xs"
                            variant="primary"
                            icon="refresh"
                            loading={enrollMutation.isPending && activeActionId === d.id}
                            disabled={enrollMutation.isPending}
                            onClick={() =>
                              enrollMutation.mutate({
                                label: d.device_label,
                                replaceDeviceId: d.id,
                                forceFresh: true,
                              })
                            }
                          >
                            Repair Device
                          </Button>
                        )}

                        {canTest && (
                          <Button
                            size="xs"
                            variant={needsRepair ? 'secondary' : 'primary'}
                            icon="notifications"
                            loading={testMutation.isPending && activeActionId === `test-${d.id}`}
                            disabled={testMutation.isPending || enrollMutation.isPending}
                            onClick={() => testMutation.mutate(d.id)}
                          >
                            Send Test Notification
                          </Button>
                        )}

                        {canConfirmTest && (
                          <Button
                            size="xs"
                            variant="secondary"
                            icon="check_circle"
                            loading={ackMutation.isPending}
                            onClick={() => ackMutation.mutate({ testId: d.last_test_id, method: 'owner_confirmed' })}
                          >
                            Confirm Received
                          </Button>
                        )}

                        {canTest && !needsRepair && (
                          <Button
                            size="xs"
                            variant="secondary"
                            icon="refresh"
                            loading={enrollMutation.isPending && activeActionId === d.id}
                            disabled={enrollMutation.isPending}
                            onClick={() =>
                              enrollMutation.mutate({
                                label: d.device_label,
                                replaceDeviceId: d.id,
                                forceFresh: true,
                              })
                            }
                          >
                            Re-register
                          </Button>
                        )}

                        {!d.revoked_at && (
                          <Button
                            size="xs"
                            variant="dangerOutline"
                            loading={revokeMutation.isPending}
                            onClick={() => revokeMutation.mutate(d.id)}
                          >
                            Revoke Device
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!data.enabled && (
              <p className="text-[11px] text-slate-500">
                Server flag <code>AI_OWNER_PUSH_APPROVAL_ENABLED</code> is off. Test notifications remain available for setup verification; approval alerts send only when enabled.
              </p>
            )}
          </div>
        )}
      </AiQueryState>
    </Card>
  );
}
