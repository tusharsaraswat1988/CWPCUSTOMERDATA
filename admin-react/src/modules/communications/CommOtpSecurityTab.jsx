import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  KpiCard,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';

export default function CommOtpSecurityTab({ canManageOtpSecurity }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState('');

  const secQuery = useQuery({
    queryKey: ['comm-otp-security'],
    queryFn: () => restRequest('/api/v1/communications/otp/security'),
  });

  const shutdownMutation = useMutation({
    mutationFn: ({ shutdown, shutdownReason }) =>
      restRequest('/api/v1/communications/otp/security/shutdown', {
        method: 'POST',
        body: { shutdown, reason: shutdownReason },
      }),
    onSuccess: (_, vars) => {
      toast.success(vars.shutdown ? 'OTP Emergency Shutdown activated.' : 'OTP Emergency Shutdown lifted.');
      setReason('');
      queryClient.invalidateQueries({ queryKey: ['comm-otp-security'] });
      queryClient.invalidateQueries({ queryKey: ['comm-dashboard'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update OTP security state.'),
  });

  const sec = secQuery.data?.securityState || null;
  const auditLogs = secQuery.data?.auditLogs || [];
  const isShutdown = Boolean(sec?.otp_emergency_shutdown);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="OTP Service Status"
          value={isShutdown ? 'SHUTDOWN' : 'ACTIVE'}
          hint={isShutdown ? 'All OTP requests blocked' : 'OTP-RETRY-01 (0 auto-retries)'}
          icon={isShutdown ? 'lock' : 'verified_user'}
          tone={isShutdown ? 'rose' : 'emerald'}
        />
        <KpiCard
          label="Resend Cooldown"
          value={`${sec?.otp_cooldown_seconds ?? 60}s`}
          hint="Explicit Resend creates new group"
          icon="timer"
        />
        <KpiCard
          label="Rate Limits (1 hr)"
          value={`${sec?.max_otp_per_mobile_hour ?? 5} / ${sec?.max_otp_per_ip_hour ?? 20}`}
          hint="Per mobile / per IP"
          icon="security"
        />
        <KpiCard
          label="Max Verify Attempts"
          value={sec?.max_verify_attempts ?? 5}
          hint={`Expiry: ${sec?.otp_expiry_seconds ?? 300}s · Single-use`}
          icon="lock"
        />
      </div>

      <Card
        title="OTP Emergency Shutdown Control"
        subtitle="Immediately blocks all new OTP requests and resends. Plaintext OTPs are never logged."
      >
        {secQuery.isLoading ? (
          <p className="text-sm text-slate-500">Loading OTP security state...</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
              <StatusBadge
                label={isShutdown ? 'EMERGENCY SHUTDOWN ACTIVE' : 'NORMAL OPERATION'}
                tone={isShutdown ? 'danger' : 'success'}
                dot
              />
              {sec?.shutdown_reason && (
                <span className="text-xs text-slate-700">
                  <strong>Last Reason:</strong> {sec.shutdown_reason}
                </span>
              )}
              {sec?.shutdown_at && (
                <span className="text-xs font-mono text-slate-500">
                  ({formatIstDateTime(sec.shutdown_at)})
                </span>
              )}
            </div>

            {canManageOtpSecurity ? (
              <div className="space-y-3">
                <Textarea
                  label={isShutdown ? 'Lift Shutdown Reason (optional)' : 'Mandatory Shutdown Reason (min 5 chars)'}
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Document incident or maintenance reason..."
                />
                <div className="flex items-center gap-2">
                  {!isShutdown ? (
                    <Button
                      variant="danger"
                      icon="lock"
                      loading={shutdownMutation.isPending}
                      disabled={reason.replace(/\s+/g, '').length < 5}
                      onClick={() => shutdownMutation.mutate({ shutdown: true, shutdownReason: reason })}
                    >
                      Activate OTP Emergency Shutdown
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      icon="verified_user"
                      loading={shutdownMutation.isPending}
                      onClick={() =>
                        shutdownMutation.mutate({
                          shutdown: false,
                          shutdownReason: reason || 'Superadmin lifted emergency shutdown',
                        })
                      }
                    >
                      Resume OTP Service
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <StatusBadge label="Superadmin authorization required to toggle OTP shutdown" tone="warning" />
            )}
          </div>
        )}
      </Card>

      <Card title="OTP Security Audit History" subtitle="Immutable log of emergency shutdown changes">
        <DataTable
          ariaLabel="OTP security audit logs"
          loading={secQuery.isLoading}
          rows={auditLogs}
          pageSize={8}
          columns={[
            { key: 'action', label: 'Action', render: (a) => <StatusBadge label={a.action} tone={a.action.includes('enabled') ? 'danger' : 'success'} /> },
            { key: 'changed_by', label: 'Actor', render: (a) => <span className="font-medium">{a.changed_by}</span> },
            { key: 'reason', label: 'Reason', render: (a) => <span className="text-xs text-slate-700">{a.after_state?.shutdown_reason || '—'}</span> },
            { key: 'created_at', label: 'Timestamp (IST)', render: (a) => <span className="text-xs font-mono">{formatIstDateTime(a.created_at)}</span> },
          ]}
        />
      </Card>
    </div>
  );
}
