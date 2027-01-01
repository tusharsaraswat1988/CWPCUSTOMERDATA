import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import { Button, Card, Input, StatusBadge, useToast } from '../../components/ui';
import { AiQueryState, asArray, asObject, formatIst, getAiErrorMessage, useAiQuery } from './aiHelpers';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function AiOwnerDevicesCard() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [deviceLabel, setDeviceLabel] = useState('Owner Phone');

  const devicesQuery = useAiQuery('owner-devices', '/devices', { refetchInterval: 60_000 });
  const data = asObject(devicesQuery.data);
  const devices = asArray(data.devices);
  const activeDevices = devices.filter((d) => !d.revoked_at);

  const enrollMutation = useMutation({
    mutationFn: async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        throw new Error('This browser does not support Web Push notifications.');
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        throw new Error('Notification permission denied. Approval links remain available in the Approval Centre.');
      }
      const keyRes = await fetch('/api/admin-push/vapid-public-key', { credentials: 'include' });
      const keyJson = await keyRes.json();
      if (!keyJson?.publicKey) throw new Error('VAPID public key unavailable on server.');

      const reg = await navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' });
      await navigator.serviceWorker.ready;
      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey),
      });

      const subPayload = { subscription: subscription.toJSON(), deviceLabel: deviceLabel.trim() || 'Owner Device' };
      const { startAuthentication } = await import('@simplewebauthn/browser');
      const start = await restRequest('/api/v1/ai/devices/enroll/start', {
        method: 'POST',
        body: subPayload,
      });
      const response = await startAuthentication({ optionsJSON: start.options });
      return restRequest('/api/v1/ai/devices/enroll/finish', {
        method: 'POST',
        body: { ...subPayload, challenge: start.challenge, response },
      });
    },
    onSuccess: () => {
      toast.success('This device is registered for owner-only approval alerts.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to register this device.'));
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

  return (
    <Card
      title="Owner Approval Devices (Private Push)"
      subtitle="Sensitive approvals alert only explicitly enrolled owner devices with generic lock-screen text"
      actions={
        <StatusBadge
          label={data.enabled ? `${activeDevices.length} Active` : 'Push Disabled'}
          tone={data.enabled && activeDevices.length > 0 ? 'success' : 'neutral'}
          dot
        />
      }
    >
      <AiQueryState query={devicesQuery} label="Loading owner approval devices..." rows={2}>
        {() => (
          <div className="space-y-3 text-xs">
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
                loading={enrollMutation.isPending}
                onClick={() => enrollMutation.mutate()}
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

            {devices.length === 0 ? (
              <p className="text-slate-500">
                No owner approval devices registered yet. General admin broadcast subscriptions never receive sensitive owner approval alerts.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 rounded-md border border-slate-200 px-3">
                {devices.map((d) => (
                  <div key={d.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900 truncate">{d.device_label}</span>
                        <StatusBadge
                          label={d.revoked_at ? 'Revoked' : 'Active'}
                          tone={d.revoked_at ? 'neutral' : 'success'}
                        />
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {d.endpoint_host} · Registered {formatIst(d.registered_at)}
                        {d.last_success_at ? ` · Last alert ${formatIst(d.last_success_at)}` : ''}
                      </div>
                    </div>
                    {!d.revoked_at && (
                      <Button
                        size="xs"
                        variant="dangerOutline"
                        loading={revokeMutation.isPending}
                        onClick={() => revokeMutation.mutate(d.id)}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {!data.enabled && (
              <p className="text-[11px] text-slate-500">
                Server flag <code>AI_OWNER_PUSH_APPROVAL_ENABLED</code> is off. Enable after verifying VAPID and device enrollment on DB-DEV.
              </p>
            )}
          </div>
        )}
      </AiQueryState>
    </Card>
  );
}
