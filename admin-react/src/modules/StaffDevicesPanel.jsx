import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../lib/apiClient';
import { formatIstDateTime } from '../lib/dateTime';
import { Button, Card, Input, StatusBadge, useToast } from '../components/ui';

/**
 * Admin Staff 360 — Registered Mobile Devices & Security Controls (Phase 4)
 * Reuses canonical /api/v1/auth/admin/staff/:staffId/devices and /revoke routes.
 */
export function StaffDevicesPanel({ staff }) {
  const staffId = staff?.dbId || staff?.id;
  const toast = useToast();
  const queryClient = useQueryClient();
  const [revokeReasonById, setRevokeReasonById] = useState({});

  const devicesQuery = useQuery({
    queryKey: ['admin-staff-devices', staffId],
    queryFn: () => restRequest(`/api/v1/auth/admin/staff/${encodeURIComponent(staffId)}/devices`),
    enabled: Boolean(staffId),
    staleTime: 15_000,
  });

  const revokeMutation = useMutation({
    mutationFn: ({ deviceId, reason }) =>
      restRequest(`/api/v1/auth/admin/staff-devices/${encodeURIComponent(deviceId)}/revoke`, {
        method: 'POST',
        body: { reason },
      }),
    onSuccess: () => {
      toast.success('Device revoked and active sessions terminated.');
      queryClient.invalidateQueries({ queryKey: ['admin-staff-devices', staffId] });
    },
    onError: (err) => {
      toast.error(err?.message || 'Unable to revoke device.');
    },
  });

  const devices = Array.isArray(devicesQuery.data?.devices) ? devicesQuery.data.devices : [];

  return (
    <Card
      title="Registered Mobile Devices"
      subtitle="Android/iOS Keystore device bindings, app version, integrity status, and session revocation"
      padding="p-3"
    >
      {devicesQuery.isLoading ? (
        <div className="text-xs text-slate-500">Loading registered devices...</div>
      ) : devicesQuery.isError ? (
        <div className="text-xs text-rose-700">{devicesQuery.error?.message || 'Failed to load devices.'}</div>
      ) : devices.length === 0 ? (
        <div className="text-xs text-slate-500">No native devices registered for this staff member yet.</div>
      ) : (
        <div className="divide-y divide-slate-100 text-xs">
          {devices.map((dev) => {
            const isActive = dev.status === 'active';
            const reason = String(revokeReasonById[dev.id] || '').trim();
            return (
              <div key={dev.id} className="py-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {dev.device_model || `${dev.platform?.toUpperCase()} Device`}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {dev.platform?.toUpperCase()} · {dev.os_version || 'OS unknown'} · v{dev.app_version || '—'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge
                      label={dev.status}
                      tone={isActive ? 'success' : dev.status === 'revoked' ? 'danger' : 'warning'}
                    />
                    <StatusBadge
                      label={`Integrity: ${dev.integrity_status || 'unverified'}`}
                      tone={
                        dev.integrity_status === 'verified'
                          ? 'success'
                          : dev.integrity_status === 'mock_detected' || dev.integrity_status === 'compromised'
                          ? 'danger'
                          : 'neutral'
                      }
                    />
                  </div>
                </div>
                <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                  <span>Key: {dev.key_storage_tier || 'unknown'} ({dev.key_algorithm || 'ES256'})</span>
                  <span>Last auth: {dev.last_auth_at ? formatIstDateTime(dev.last_auth_at) : '—'}</span>
                  <span>Last seen: {dev.last_seen_at ? formatIstDateTime(dev.last_seen_at) : '—'}</span>
                </div>
                {isActive && (
                  <div className="flex flex-wrap items-end gap-2 pt-1">
                    <div className="flex-1 min-w-[180px]">
                      <Input
                        label="Revocation reason"
                        placeholder="Lost phone / staff replaced device"
                        value={revokeReasonById[dev.id] || ''}
                        onChange={(e) =>
                          setRevokeReasonById((prev) => ({ ...prev, [dev.id]: e.target.value }))
                        }
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={!reason || revokeMutation.isPending}
                      loading={revokeMutation.isPending}
                      onClick={() => revokeMutation.mutate({ deviceId: dev.id, reason })}
                    >
                      Revoke Device
                    </Button>
                  </div>
                )}
                {!isActive && dev.revoke_reason && (
                  <div className="text-[11px] text-rose-700">
                    Revoked by {dev.revoked_by || 'admin'}: {dev.revoke_reason}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
