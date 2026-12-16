import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  postAction,
  restRequest,
  formatIstDateTime,
} from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  Input,
  KpiCard,
  StatusBadge,
  Tabs,
  useToast,
} from '../components/ui';
import {
  DatabaseUnavailableCard,
  NotIntegratedNotice,
  PersistenceStatusPill,
} from '../components/OperationalStatePanel';

/**
 * Approved D-17 seven-role reference summary (matches services/orgScopeService.js).
 * No permissions are invented or broadened here.
 */
const D17_APPROVED_ROLE_SUMMARY = [
  { role: 'superadmin', aliases: 'owner', boundary: 'Global', summary: 'Full organizational, security, finance, workforce & payroll administration.' },
  { role: 'business_unit_admin', aliases: 'bu_admin', boundary: 'Business Unit', summary: 'BU-scoped CRM, ops, contracts, staff, leave, compensation & payroll view/calculate.' },
  { role: 'city_manager', aliases: '—', boundary: 'City', summary: 'City-scoped CRM, ops, contracts, staff, attendance, leave & payroll view.' },
  { role: 'finance_admin', aliases: '—', boundary: 'Business Unit', summary: 'BU-scoped AR, manual payments, allocation reversal, threshold-gated refunds & payroll.' },
  { role: 'supervisor', aliases: 'zone_lead, team_lead, team_leader', boundary: 'Zone / Team / Route', summary: 'Zone/team/route work verification, attendance verify, leave/fuel approve & assignments.' },
  { role: 'cleaner', aliases: 'field_staff, staff', boundary: 'Assigned Work', summary: 'Staff PWA self-scope: assigned work execution, self attendance & leave/fuel request.' },
  { role: 'customer', aliases: '—', boundary: 'Self Customer', summary: 'Self-service customer portal scope only (portal.self.read / portal.self.request).' },
];

export default function SecuritySettingsPage() {
  const { user, permissions, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canManageAdminUsers = hasPermission('admin.users.manage');
  const canManageOrg = hasPermission('org.bu.manage');

  const [activeTab, setActiveTab] = useState('sessions');
  const [autoVerifyHours, setAutoVerifyHours] = useState('24');

  const securityQuery = useQuery({
    queryKey: ['admin-security-overview'],
    queryFn: () => postAction('getAdminSecurityOverview', {}),
  });

  const auditQuery = useQuery({
    queryKey: ['admin-security-audit-logs'],
    queryFn: () => postAction('getAuditLogs', { limit: 100 }),
    enabled: activeTab === 'audit',
  });

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => postAction('getAdminSettings', {}),
    enabled: activeTab === 'settings',
  });

  const buQuery = useQuery({
    queryKey: ['admin-org-bus'],
    queryFn: () => restRequest('/api/v1/org/business-units', { skipUnauthorizedHandler: true }),
    enabled: activeTab === 'org',
    retry: false,
  });

  useEffect(() => {
    const h = settingsQuery.data?.settings?.auto_verify_hours;
    if (h !== undefined && h !== null) setAutoVerifyHours(String(h));
  }, [settingsQuery.data]);

  const revokeDeviceMutation = useMutation({
    mutationFn: (deviceRef) => postAction('revokeAdminDevice', { deviceRef }),
    onSuccess: () => {
      toast.success('Trusted device revoked.');
      queryClient.invalidateQueries({ queryKey: ['admin-security-overview'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to revoke device.'),
  });

  const logoutSessionMutation = useMutation({
    mutationFn: (sessionRef) => postAction('logoutAdminSession', { sessionRef }),
    onSuccess: () => {
      toast.success('Session terminated.');
      queryClient.invalidateQueries({ queryKey: ['admin-security-overview'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to terminate session.'),
  });

  const logoutOtherSessionsMutation = useMutation({
    mutationFn: () => postAction('logoutOtherAdminSessions', {}),
    onSuccess: () => {
      toast.success('All other admin sessions signed out.');
      queryClient.invalidateQueries({ queryKey: ['admin-security-overview'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to sign out other sessions.'),
  });

  const saveSettingsMutation = useMutation({
    mutationFn: (hours) => postAction('saveAdminSettings', { auto_verify_hours: Number(hours) }),
    onSuccess: () => {
      toast.success('Operational setting saved.');
      queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save setting.'),
  });

  const accountSecurity = securityQuery.data?.accountSecurity || {};
  const trustedDevices = useMemo(() => securityQuery.data?.trustedDevices || [], [securityQuery.data]);
  const activeSessions = useMemo(() => securityQuery.data?.activeSessions || [], [securityQuery.data]);
  const securityEvents = useMemo(() => securityQuery.data?.securityEvents || [], [securityQuery.data]);

  if (!canManageAdminUsers && !canManageOrg) {
    return (
      <Card title="Security & Settings Restricted" subtitle="D-17 Administrative Authorization">
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-900">
          Your role does not have <code>admin.users.manage</code> or <code>org.bu.manage</code> permission.
        </div>
      </Card>
    );
  }

  if (securityQuery.isError && securityQuery.error?.status === 503) {
    return <DatabaseUnavailableCard title="Security Center Unavailable" onRetry={() => securityQuery.refetch()} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <PersistenceStatusPill persistenceMode={securityQuery.isError ? 'unavailable' : 'postgresql'} sourceLabel="POST /api" />
          <StatusBadge label="Opaque Refs Only · No Tokens Exposed" tone="info" dot />
          <StatusBadge label="D-17 Matrix: OWNER_APPROVED" tone="success" dot />
        </div>
        <Button size="sm" variant="secondary" onClick={() => queryClient.invalidateQueries({ queryKey: ['admin-security-overview'] })}>
          Refresh Security
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Active Sessions" value={activeSessions.length} hint="Opaque refs only" icon="devices" />
        <KpiCard label="Trusted Devices" value={trustedDevices.length} hint={accountSecurity.currentDeviceRecognized ? 'Current device trusted' : 'Not yet recognized'} icon="verified_user" tone="success" />
        <KpiCard label="Idle Timeout" value={`${accountSecurity.idleTimeoutMinutes ?? '—'} min`} hint={`Max TTL: ${accountSecurity.maxSessionHours ?? '—'} hrs`} icon="timer" />
        <KpiCard label="Security Events" value={securityEvents.length} hint="Recent auth & device events" icon="security" />
      </div>

      <Tabs
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'sessions', label: 'Sessions & Devices', badge: activeSessions.length },
          { id: 'roles', label: 'D-17 Role Matrix' },
          { id: 'org', label: 'Org Access Scope' },
          { id: 'audit', label: 'Security & Audit Logs' },
          { id: 'settings', label: 'Approved Settings' },
        ]}
      />

      {activeTab === 'sessions' ? (
        <div className="space-y-4">
          <Card
            title="Active Admin Sessions"
            subtitle="Only opaque session references are displayed — session tokens, hashes, passwords, and PINs are never returned."
            actions={
              <Button
                size="sm"
                variant="danger"
                disabled={logoutOtherSessionsMutation.isPending || activeSessions.length <= 1}
                onClick={() => logoutOtherSessionsMutation.mutate()}
              >
                Sign Out Other Sessions
              </Button>
            }
          >
            {securityQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load security overview: {securityQuery.error?.message}
              </div>
            ) : (
              <DataTable
                columns={[
                  { key: 'device', label: 'Device / Browser', render: (s) => (
                    <div>
                      <div className="font-semibold text-slate-900">{s.deviceLabel || 'Admin Browser'}</div>
                      <div className="text-[11px] text-slate-500">{s.browser || 'Browser'} · {s.os || 'OS'}</div>
                    </div>
                  )},
                  { key: 'ref', label: 'Opaque Ref', render: (s) => <span className="font-mono text-xs">{s.sessionRef || '—'}</span> },
                  { key: 'last', label: 'Last Activity (IST)', render: (s) => <span className="text-xs font-mono">{formatIstDateTime(s.lastActivityAt)}</span> },
                  { key: 'current', label: 'State', render: (s) => <StatusBadge label={s.isCurrent ? 'Current Session' : 'Active'} tone={s.isCurrent ? 'success' : 'info'} dot /> },
                  {
                    key: 'actions',
                    label: 'Action',
                    render: (s) =>
                      s.isCurrent ? (
                        <span className="text-xs text-slate-400">Current</span>
                      ) : (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={logoutSessionMutation.isPending}
                          onClick={() => logoutSessionMutation.mutate(s.sessionRef)}
                        >
                          Terminate
                        </Button>
                      ),
                  },
                ]}
                rows={activeSessions}
                loading={securityQuery.isLoading}
                emptyMessage="No active sessions reported."
                rowKey={(s, idx) => s.sessionRef || idx}
              />
            )}
          </Card>

          <Card title="Trusted Devices" subtitle="Revoking a device forces re-verification on next sign-in.">
            <DataTable
              columns={[
                { key: 'label', label: 'Device', render: (d) => <span className="font-medium text-slate-900">{d.deviceLabel || d.label || 'Trusted Device'}</span> },
                { key: 'ref', label: 'Opaque Ref', render: (d) => <span className="font-mono text-xs">{d.deviceRef || d.id || '—'}</span> },
                { key: 'seen', label: 'Last Seen (IST)', render: (d) => <span className="text-xs font-mono">{formatIstDateTime(d.lastSeenAt || d.updatedAt)}</span> },
                { key: 'current', label: 'Status', render: (d) => <StatusBadge label={d.isCurrent ? 'This Device' : 'Trusted'} tone={d.isCurrent ? 'success' : 'neutral'} dot /> },
                {
                  key: 'actions',
                  label: 'Action',
                  render: (d) => (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={revokeDeviceMutation.isPending || !d.deviceRef}
                      onClick={() => revokeDeviceMutation.mutate(d.deviceRef)}
                    >
                      Revoke
                    </Button>
                  ),
                },
              ]}
              rows={trustedDevices}
              loading={securityQuery.isLoading}
              emptyMessage="No trusted devices registered."
              rowKey={(d, idx) => d.deviceRef || idx}
            />
          </Card>
        </div>
      ) : null}

      {activeTab === 'roles' ? (
        <div className="space-y-4">
          <Card
            title="Approved D-17 Seven-Role Matrix"
            subtitle={`Current signed-in actor: ${user?.username || 'admin'} (${user?.role || 'unknown'}) · ${permissions.length} effective permissions`}
          >
            <DataTable
              columns={[
                { key: 'role', label: 'Canonical Role', render: (r) => <span className="font-mono text-xs font-semibold">{r.role}</span> },
                { key: 'aliases', label: 'Aliases', render: (r) => <span className="text-xs text-slate-600">{r.aliases}</span> },
                { key: 'boundary', label: 'Containment Boundary', render: (r) => <StatusBadge label={r.boundary} tone="info" /> },
                { key: 'summary', label: 'Approved Responsibility', render: (r) => <span className="text-xs text-slate-700">{r.summary}</span> },
              ]}
              rows={D17_APPROVED_ROLE_SUMMARY}
              emptyMessage="No roles defined."
              rowKey={(r) => r.role}
            />
          </Card>
          <NotIntegratedNotice
            title="Multi-Admin User Provisioning UI (Track B)"
            migrationId="050"
            description="Dynamic admin user creation and role assignment APIs await Track B organizational tables (Migration 050). Current primary admin credentials remain strictly environment-managed (.env)."
            endpoints={['GET /api/v1/auth/session', 'GET /api/v1/org/business-units']}
          />
        </div>
      ) : null}

      {activeTab === 'org' ? (
        <div className="space-y-4">
          <Card title="Business Unit & Geographic Scope" subtitle="Strict 6-tier containment: Business Unit -> City -> Zone -> Team -> Route -> Work Occurrence">
            {buQuery.isError ? (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Organizational hierarchy API (<code>/api/v1/org/business-units</code>) is unavailable or awaiting Migration 050 tables: {buQuery.error?.message}
              </div>
            ) : (
              <DataTable
                columns={[
                  { key: 'code', label: 'Code', render: (b) => <span className="font-mono text-xs font-semibold">{b.code || b.id}</span> },
                  { key: 'name', label: 'Business Unit', render: (b) => <span className="font-medium text-slate-900">{b.name}</span> },
                  { key: 'status', label: 'Status', render: (b) => <StatusBadge label={b.is_active === false ? 'Inactive' : 'Active'} tone={b.is_active === false ? 'neutral' : 'success'} dot /> },
                ]}
                rows={buQuery.data?.businessUnits || []}
                loading={buQuery.isLoading}
                emptyMessage="No business units returned."
                rowKey={(b) => b.id}
              />
            )}
          </Card>
        </div>
      ) : null}

      {activeTab === 'audit' ? (
        <div className="space-y-4">
          <Card title="Recent Security Events" subtitle="Authentication, session & device audit records">
            <DataTable
              columns={[
                { key: 'time', label: 'Time (IST)', render: (e) => <span className="text-xs font-mono">{formatIstDateTime(e.createdAt || e.created_at || e.timestamp)}</span> },
                { key: 'type', label: 'Event', render: (e) => <StatusBadge label={e.eventType || e.event_type || e.action || 'event'} tone="info" /> },
                { key: 'detail', label: 'Summary', render: (e) => <span className="text-xs text-slate-700">{e.summary || e.message || e.detail || '—'}</span> },
              ]}
              rows={securityEvents}
              loading={securityQuery.isLoading}
              emptyMessage="No recent security events recorded."
              rowKey={(e, idx) => e.id || idx}
            />
          </Card>

          <Card title="System Audit Logs" subtitle="PostgreSQL operational audit log">
            {auditQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load audit logs: {auditQuery.error?.message}
              </div>
            ) : (
              <DataTable
                columns={[
                  { key: 'time', label: 'Time (IST)', render: (l) => <span className="text-xs font-mono">{formatIstDateTime(l.created_at || l.createdAt)}</span> },
                  { key: 'entity', label: 'Entity', render: (l) => <span className="text-xs font-mono">{l.entity_type || l.entityType || '—'}</span> },
                  { key: 'action', label: 'Action', render: (l) => <StatusBadge label={l.action || l.event_type || 'action'} tone="neutral" /> },
                  { key: 'actor', label: 'Actor', render: (l) => <span className="text-xs font-medium">{l.actor || l.performed_by || '—'}</span> },
                ]}
                rows={auditQuery.data?.logs || []}
                loading={auditQuery.isLoading}
                emptyMessage="No audit logs found."
                rowKey={(l, idx) => l.id || idx}
              />
            )}
          </Card>
        </div>
      ) : null}

      {activeTab === 'settings' ? (
        <Card title="Approved Operational Settings" subtitle="Bounded safe controls backed by PostgreSQL app settings.">
          <div className="max-w-md space-y-4">
            <Input
              label="Auto-Verify Work Hours (1–720)"
              type="number"
              min="1"
              max="720"
              value={autoVerifyHours}
              onChange={(e) => setAutoVerifyHours(e.target.value)}
            />
            <p className="text-xs text-slate-500">
              Credential management remains restricted to server environment configuration (<code>.env</code>).
              No destructive global reset controls are exposed here.
            </p>
            <Button
              disabled={saveSettingsMutation.isPending}
              onClick={() => saveSettingsMutation.mutate(autoVerifyHours)}
            >
              {saveSettingsMutation.isPending ? 'Saving...' : 'Save Setting'}
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
