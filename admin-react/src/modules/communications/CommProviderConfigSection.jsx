import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import { Button, Card, StatusBadge, useToast } from '../../components/ui';

function formatProviderName(raw) {
  const s = String(raw || 'mock').trim().toLowerCase();
  if (!s || s === 'mock') return 'Test / Sandbox (No External Vendor)';
  if (s === 'resend') return 'Resend Email';
  if (s === 'meta_cloud') return 'Meta Cloud API (Direct)';
  if (s === 'kv_techmedia') return 'KV TechMedia';
  return s.toUpperCase();
}

function ReadinessItem({ ok, label }) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs py-1">
      <span className="text-slate-700">{label}</span>
      <StatusBadge label={ok ? 'Configured' : 'Missing'} tone={ok ? 'success' : 'warning'} />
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

  const runWorkerMutation = useMutation({
    mutationFn: () => restRequest('/api/v1/communications/worker/run-once', { method: 'POST', body: {} }),
    onSuccess: (data) => {
      const claimed = data?.workerResult?.claimedCount ?? 0;
      const checked = data?.receiptResult?.checkedCount ?? 0;
      toast.success(`Queue check finished (${claimed} processed, ${checked} receipt checks).`);
      queryClient.invalidateQueries({ queryKey: ['comm-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['comm-messages'] });
      queryClient.invalidateQueries({ queryKey: ['comm-overview-recent'] });
    },
    onError: (err) => toast.error(err?.message || 'Queue processing failed.'),
  });

  if (!environment) {
    return (
      <Card
        title="Provider Configuration"
        subtitle="Review channel connections and live sending readiness."
      >
        <p className="text-sm text-slate-500">Provider status is currently loading or unavailable.</p>
      </Card>
    );
  }

  const core = environment.core || {};
  const wa = environment.whatsapp || {};
  const sms = environment.sms || {};
  const email = environment.email || {};

  const isMetaCloud = String(wa.provider || '').trim().toLowerCase() === 'meta_cloud';
  const providerSelected = isMetaCloud || Boolean(wa.providerKeyConfigured);
  const waReady = Boolean(providerSelected && wa.apiBaseUrlConfigured && wa.accessTokenConfigured && wa.phoneNumberIdConfigured && wa.webhookSigningSecretConfigured);
  const smsReady = Boolean(sms.providerKeyConfigured && sms.apiKeyConfigured && sms.senderIdConfigured && sms.dltEntityIdConfigured);
  const emailReady = Boolean(email.apiKeyConfigured && email.fromEmailConfigured);

  return (
    <div className="space-y-5">
      <Card
        title="Provider Readiness & Live Activation"
        subtitle="Review which messaging channels are connected and whether live customer sending is turned on. Credentials and secrets are never displayed."
        actions={
          <StatusBadge
            label={core.mockMode ? 'Sandbox / Test Mode' : 'Live Mode Configured'}
            tone={core.mockMode ? 'info' : 'success'}
            dot
          />
        }
      >
        <div className="mb-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
          <div>
            <strong>Messaging Service:</strong>{' '}
            {core.engineEnabled ? 'Enabled' : 'Disabled'} ·{' '}
            <strong>Privacy Guard:</strong> Email open tracking is permanently off.
          </div>
          {!isSuperadmin && (
            <StatusBadge label="Live activation restricted to Superadmin" tone="neutral" />
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* WhatsApp */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">WhatsApp</h3>
              <StatusBadge
                label={wa.liveEnabled ? 'Live Active' : 'Live Disabled'}
                tone={wa.liveEnabled ? 'success' : 'neutral'}
                dot
              />
            </div>
            <div className="text-xs text-slate-600">
              <strong>Provider:</strong> {formatProviderName(wa.provider)}
            </div>
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
              <ReadinessItem ok={providerSelected} label={isMetaCloud ? 'Meta Cloud API selected' : 'Business Solution Provider selected'} />
              <ReadinessItem ok={wa.apiBaseUrlConfigured} label="Provider API endpoint" />
              <ReadinessItem ok={wa.phoneNumberIdConfigured} label="WhatsApp Business number linked" />
              <ReadinessItem ok={wa.accessTokenConfigured} label="Provider connection credentials" />
              <ReadinessItem ok={wa.webhookSigningSecretConfigured} label="Webhook signature verification" />
            </div>
            <div className="text-[11px] text-slate-500 pt-1">
              {waReady
                ? (isMetaCloud ? 'Direct Meta Cloud API connection details are in place; no BSP provider key is needed.' : 'Provider connection details are in place.')
                : 'Provider, API endpoint, phone number, access token, and webhook signature configuration are required before live WhatsApp activation.'}
            </div>
          </div>

          {/* SMS */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">SMS (Indian DLT)</h3>
              <StatusBadge
                label={sms.liveEnabled ? 'Live Active' : 'Live Disabled'}
                tone={sms.liveEnabled ? 'success' : 'neutral'}
                dot
              />
            </div>
            <div className="text-xs text-slate-600">
              <strong>Provider:</strong> {formatProviderName(sms.provider)}
            </div>
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
              <ReadinessItem ok={sms.providerKeyConfigured} label="SMS gateway selected" />
              <ReadinessItem ok={sms.senderIdConfigured} label="Registered Sender ID" />
              <ReadinessItem ok={sms.dltEntityIdConfigured} label="Indian DLT Entity ID" />
              <ReadinessItem ok={sms.apiKeyConfigured} label="Gateway connection credentials" />
            </div>
            <div className="text-[11px] text-slate-500 pt-1">
              {smsReady
                ? 'DLT & gateway configuration is in place.'
                : 'DLT registration and SMS gateway credentials are required before live SMS activation.'}
            </div>
          </div>

          {/* Email */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Email</h3>
              <StatusBadge
                label={email.liveEnabled ? 'Live Active' : 'Live Disabled'}
                tone={email.liveEnabled ? 'success' : 'neutral'}
                dot
              />
            </div>
            <div className="text-xs text-slate-600">
              <strong>Provider:</strong> {formatProviderName(email.provider)}
            </div>
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
              <ReadinessItem ok={email.fromEmailConfigured} label="Verified sender address" />
              <ReadinessItem ok={email.apiKeyConfigured} label="Email service credentials" />
              <ReadinessItem ok={email.webhookSecretConfigured} label="Bounce & complaint feedback" />
              <ReadinessItem ok label={`Sender name: ${email.fromName || 'CWP'}`} />
            </div>
            <div className="text-[11px] text-slate-500 pt-1">
              {emailReady
                ? 'Email sender configuration is in place.'
                : 'Sender email and service credentials are required before live email activation.'}
            </div>
          </div>
        </div>
      </Card>

      {canManageWorker && (
        <Card
          title="Advanced Queue Maintenance (Superadmin)"
          subtitle="Background dispatch runs automatically. Use this only during testing or manual troubleshooting."
          actions={
            <Button
              size="xs"
              variant="secondary"
              onClick={() => setMaintenanceOpen((v) => !v)}
            >
              {maintenanceOpen ? 'Hide Controls' : 'Show Maintenance Controls'}
            </Button>
          }
        >
          {maintenanceOpen ? (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-600 max-w-xl">
                Triggers one immediate pass over waiting outbound messages and pending delivery receipt checks.
              </div>
              <Button
                size="sm"
                variant="secondary"
                icon="play_arrow"
                loading={runWorkerMutation.isPending}
                onClick={() => runWorkerMutation.mutate()}
              >
                Process Pending Queue Now
              </Button>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Maintenance controls are collapsed so routine configuration stays focused.
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
