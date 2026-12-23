import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  KpiCard,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';
import { formatCommAuditEntry } from './commLabels';

export default function CommOtpSecurityTab({ canManageOtpSecurity }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [confirmDialog, setConfirmDialog] = useState({ open: false, targetShutdown: true });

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
      toast.success(
        vars.shutdown
          ? 'OTP Emergency Protection activated. New OTP requests are paused.'
          : 'OTP Emergency Protection lifted. Normal OTP service resumed.'
      );
      setReason('');
      setConfirmDialog({ open: false, targetShutdown: true });
      queryClient.invalidateQueries({ queryKey: ['comm-otp-security'] });
      queryClient.invalidateQueries({ queryKey: ['comm-dashboard'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update OTP protection status.'),
  });

  const sec = secQuery.data?.securityState || null;
  const isShutdown = Boolean(sec?.otp_emergency_shutdown);
  const expiryMinutes = Math.round(Number(sec?.otp_expiry_seconds ?? 300) / 60);

  const auditEntries = useMemo(() => {
    const raw = secQuery.data?.auditLogs || [];
    return raw.map((a) => ({
      id: a.id,
      ...formatCommAuditEntry({ ...a, sourceCategory: 'otp' }),
    }));
  }, [secQuery.data]);

  const cleanReasonLen = reason.replace(/\s+/g, '').length;

  return (
    <div className="space-y-5">
      {/* Routine OTP Policy Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="OTP Service Status"
          value={isShutdown ? 'Paused' : 'Active'}
          hint={
            isShutdown
              ? 'Emergency protection is blocking OTP requests'
              : 'Customers must tap Resend for a new code'
          }
          icon={isShutdown ? 'lock' : 'verified_user'}
          tone={isShutdown ? 'rose' : 'emerald'}
        />
        <KpiCard
          label="Resend Wait Time"
          value={`${sec?.otp_cooldown_seconds ?? 60} sec`}
          hint="Cooldown before customer can request another code"
          icon="timer"
          tone="blue"
        />
        <KpiCard
          label="OTP Validity"
          value={`${expiryMinutes} min`}
          hint={`Up to ${sec?.max_verify_attempts ?? 5} verification tries per code`}
          icon="lock"
          tone="cyan"
        />
        <KpiCard
          label="Hourly Abuse Limits"
          value={`${sec?.max_otp_per_mobile_hour ?? 5} / ${sec?.max_otp_per_ip_hour ?? 20}`}
          hint="Max per mobile / per network address each hour"
          icon="security"
          tone="amber"
        />
      </div>

      {/* Visually Separated Emergency Shutdown Control */}
      <Card
        title="OTP Emergency Protection"
        subtitle="Use only during suspected abuse, spam attacks, or provider incidents. Immediately blocks all new OTP requests and resends."
        className={isShutdown ? 'border-rose-300 bg-rose-50/20' : 'border-amber-200'}
      >
        {secQuery.isLoading ? (
          <p className="text-sm text-slate-500">Loading OTP security status...</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="space-y-1">
                <StatusBadge
                  label={isShutdown ? 'Emergency Protection Active' : 'Normal Operation'}
                  tone={isShutdown ? 'danger' : 'success'}
                  dot
                />
                {sec?.shutdown_reason && (
                  <div className="text-xs text-slate-700 mt-1">
                    <strong>Last recorded reason:</strong> {sec.shutdown_reason}
                  </div>
                )}
              </div>
              {sec?.shutdown_at && (
                <div className="text-xs text-slate-500">
                  Last changed: {formatIstDateTime(isShutdown ? sec.shutdown_at : sec.resumed_at || sec.shutdown_at)}
                </div>
              )}
            </div>

            {canManageOtpSecurity ? (
              <div className="space-y-3 pt-1">
                <Textarea
                  label={
                    isShutdown
                      ? 'Reason for Resuming OTP Service (Optional)'
                      : 'Incident or Maintenance Reason (Minimum 5 characters)'
                  }
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={
                    isShutdown
                      ? 'e.g. Verified traffic normalized; safe to resume customer OTPs.'
                      : 'e.g. Unusual OTP traffic spike detected; pausing requests while investigating.'
                  }
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-500">
                    A confirmation step will appear before any change takes effect.
                  </span>
                  {!isShutdown ? (
                    <Button
                      variant="danger"
                      icon="lock"
                      disabled={cleanReasonLen < 5}
                      onClick={() => setConfirmDialog({ open: true, targetShutdown: true })}
                    >
                      Activate OTP Emergency Protection
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      icon="verified_user"
                      onClick={() => setConfirmDialog({ open: true, targetShutdown: false })}
                    >
                      Resume Normal OTP Service
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Superadmin authorization is required to turn OTP Emergency Protection on or off.
              </div>
            )}
          </div>
        )}
      </Card>

      <Card
        title="OTP Security Audit History"
        subtitle="Chronological log of emergency protection activations and resumptions."
      >
        <DataTable
          ariaLabel="OTP security audit history"
          loading={secQuery.isLoading}
          rows={auditEntries}
          pageSize={8}
          emptyTitle="No OTP protection changes recorded"
          emptyDescription="Activations and resumptions of OTP Emergency Protection appear here."
          columns={[
            {
              key: 'summary',
              label: 'Security Event',
              render: (a) => <StatusBadge label={a.summary} tone={a.tone} dot />,
            },
            {
              key: 'actor',
              label: 'Authorized By',
              render: (a) => <span className="font-medium text-slate-800">{a.actor}</span>,
            },
            {
              key: 'detail',
              label: 'Reason',
              render: (a) => <span className="text-xs text-slate-700">{a.detail || '—'}</span>,
            },
            {
              key: 'createdAt',
              label: 'Time (IST)',
              render: (a) => <span className="text-xs text-slate-600">{formatIstDateTime(a.createdAt)}</span>,
            },
          ]}
        />
      </Card>

      {/* Deliberate Confirmation Dialog */}
      <Dialog
        open={confirmDialog.open}
        onClose={() => setConfirmDialog({ open: false, targetShutdown: isShutdown })}
        title={
          confirmDialog.targetShutdown
            ? 'Confirm OTP Emergency Protection'
            : 'Resume OTP Service?'
        }
        subtitle={
          confirmDialog.targetShutdown
            ? 'Immediate customer and staff sign-in impact'
            : 'Restore verification code delivery'
        }
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmDialog({ open: false, targetShutdown: isShutdown })}
            >
              Cancel
            </Button>
            <Button
              variant={confirmDialog.targetShutdown ? 'danger' : 'primary'}
              loading={shutdownMutation.isPending}
              onClick={() =>
                shutdownMutation.mutate({
                  shutdown: confirmDialog.targetShutdown,
                  shutdownReason: confirmDialog.targetShutdown
                    ? reason
                    : reason.trim() || 'Superadmin resumed normal OTP service',
                })
              }
            >
              {confirmDialog.targetShutdown ? 'Confirm Emergency Pause' : 'Confirm Resume Service'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          {confirmDialog.targetShutdown ? (
            <>
              <p>
                Activating <strong>OTP Emergency Protection</strong> will immediately block all new OTP requests and resends across all Business Units and Cities.
              </p>
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
                <strong>Recorded Reason:</strong> {reason}
              </div>
            </>
          ) : (
            <p>
              Resuming normal OTP service will immediately allow customers and staff to request and verify one-time passcodes again.
            </p>
          )}
        </div>
      </Dialog>
    </div>
  );
}
