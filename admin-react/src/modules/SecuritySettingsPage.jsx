import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import GeofenceConfigTab from './GeofenceConfigTab';
import ShiftDefinitionsPanel from './ShiftDefinitionsPanel';
import { CalendarSettingsPanel } from './CalendarSettingsPanel';
import {
  restRequest,
  formatIstDateTime,
} from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  KpiCard,
  Select,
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
  const canManageBu = hasPermission('org.bu.manage');
  const canManageCity = hasPermission('org.city.manage');
  const canManageZone = hasPermission('org.zone.manage');
  const canManageOrg = canManageBu || canManageCity || canManageZone;
  const canManageAttendanceConfig = hasPermission('ops.attendance.manage');

  const [activeTab, setActiveTab] = useState(() => {
    const raw = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : '';
    if (raw === 'roles' || raw === 'org' || raw === 'audit' || raw === 'settings') return raw;
    if (raw === 'location_rules' || raw === 'geofences') return 'location_rules';
    if (raw === 'workforce_config' || raw === 'shifts') return 'workforce_config';
    if (raw === 'calendar' || raw === 'calendar_settings') return 'calendar';
    return 'sessions';
  });
  const [autoVerifyHours, setAutoVerifyHours] = useState('24');
  const [orgSection, setOrgSection] = useState(() => {
    const raw = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('section') : '';
    if (raw === 'cities' || raw === 'zones' || raw === 'teams') return raw;
    return 'business-units';
  });
  const [includeInactiveOrg, setIncludeInactiveOrg] = useState(false);
  const [orgModal, setOrgModal] = useState({ open: false, entity: 'business-units', mode: 'create', id: null });
  const [orgForm, setOrgForm] = useState({});

  const securityQuery = useQuery({
    queryKey: ['admin-security-overview'],
    queryFn: () => restRequest('/api/v1/auth/admin/security-overview'),
  });

  const auditQuery = useQuery({
    queryKey: ['admin-security-audit-logs'],
    queryFn: () => restRequest('/api/v1/org/audit-logs?limit=100'),
    enabled: activeTab === 'audit',
  });

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => restRequest('/api/v1/org/settings'),
    enabled: activeTab === 'settings',
  });

  const buQuery = useQuery({
    queryKey: ['admin-org-bus', includeInactiveOrg],
    queryFn: () => restRequest(`/api/v1/org/business-units?includeInactive=${includeInactiveOrg}`, { skipUnauthorizedHandler: true }),
    enabled: activeTab === 'org',
    retry: false,
  });

  const citiesQuery = useQuery({
    queryKey: ['admin-org-cities', includeInactiveOrg],
    queryFn: () => restRequest(`/api/v1/org/cities?includeInactive=${includeInactiveOrg}`, { skipUnauthorizedHandler: true }),
    enabled: activeTab === 'org',
    retry: false,
  });

  const zonesQuery = useQuery({
    queryKey: ['admin-org-zones', includeInactiveOrg],
    queryFn: () => restRequest(`/api/v1/org/zones?includeInactive=${includeInactiveOrg}`, { skipUnauthorizedHandler: true }),
    enabled: activeTab === 'org',
    retry: false,
  });

  const teamsQuery = useQuery({
    queryKey: ['admin-org-teams', includeInactiveOrg],
    queryFn: () => restRequest(`/api/v1/org/teams?includeInactive=${includeInactiveOrg}`, { skipUnauthorizedHandler: true }),
    enabled: activeTab === 'org',
    retry: false,
  });

  const businessUnits = useMemo(() => buQuery.data?.businessUnits || [], [buQuery.data]);
  const cities = useMemo(() => citiesQuery.data?.cities || [], [citiesQuery.data]);
  const zones = useMemo(() => zonesQuery.data?.zones || [], [zonesQuery.data]);
  const teams = useMemo(() => teamsQuery.data?.teams || [], [teamsQuery.data]);

  const invalidateOrgQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-org-bus'] });
    queryClient.invalidateQueries({ queryKey: ['admin-org-cities'] });
    queryClient.invalidateQueries({ queryKey: ['admin-org-zones'] });
    queryClient.invalidateQueries({ queryKey: ['admin-org-teams'] });
  };

  const saveOrgMutation = useMutation({
    mutationFn: async ({ entity, mode, id, payload }) => {
      const path = mode === 'edit' && id ? `/api/v1/org/${entity}/${encodeURIComponent(id)}` : `/api/v1/org/${entity}`;
      let body = payload;
      if (entity === 'business-units' && mode === 'create') {
        const {
          createOperationalCity = true,
          opCityCode,
          opCityName,
          opCityStateName,
          opCityStateCode,
          opCityCodeDirty: _1,
          opCityNameDirty: _2,
          opCityStateNameDirty: _3,
          opCityStateCodeDirty: _4,
          ...buFields
        } = payload || {};
        body = {
          ...buFields,
          createOperationalCity: Boolean(createOperationalCity),
          ...(createOperationalCity
            ? {
                operationalCity: {
                  code: opCityCode || buFields.code || '',
                  name: opCityName || buFields.city || '',
                  stateName: opCityStateName || buFields.stateName || '',
                  stateCode: opCityStateCode || buFields.stateCode || '',
                },
              }
            : {}),
        };
      }
      return restRequest(path, { method: mode === 'edit' ? 'PATCH' : 'POST', body });
    },
    onSuccess: (data, vars) => {
      if (vars.entity === 'business-units' && vars.mode === 'create' && data?.operationalCity) {
        toast.success(`Saved Business Unit and operational City (${data.operationalCity.name}).`);
      } else {
        toast.success(`Saved ${vars.entity.replace('-', ' ')} record.`);
      }
      setOrgModal({ open: false, entity: 'business-units', mode: 'create', id: null });
      setOrgForm({});
      invalidateOrgQueries();
    },
    onError: (err) => toast.error(err?.message || 'Failed to save organization record.'),
  });

  const deactivateOrgMutation = useMutation({
    mutationFn: ({ entity, id }) =>
      restRequest(`/api/v1/org/${entity}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Record soft-deactivated.');
      invalidateOrgQueries();
    },
    onError: (err) => toast.error(err?.message || 'Cannot deactivate while active dependents exist.'),
  });

  const reactivateOrgMutation = useMutation({
    mutationFn: ({ entity, id }) =>
      restRequest(`/api/v1/org/${entity}/${encodeURIComponent(id)}`, { method: 'PATCH', body: { isActive: true } }),
    onSuccess: () => {
      toast.success('Record reactivated.');
      invalidateOrgQueries();
    },
    onError: (err) => toast.error(err?.message || 'Failed to reactivate record.'),
  });

  useEffect(() => {
    const h = settingsQuery.data?.settings?.auto_verify_hours;
    if (h !== undefined && h !== null) setAutoVerifyHours(String(h));
  }, [settingsQuery.data]);

  const revokeDeviceMutation = useMutation({
    mutationFn: (deviceRef) => restRequest('/api/v1/auth/admin/devices/revoke', { method: 'POST', body: { deviceRef } }),
    onSuccess: () => {
      toast.success('Trusted device revoked.');
      queryClient.invalidateQueries({ queryKey: ['admin-security-overview'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to revoke device.'),
  });

  const logoutSessionMutation = useMutation({
    mutationFn: (sessionRef) => restRequest('/api/v1/auth/admin/sessions/logout', { method: 'POST', body: { sessionRef } }),
    onSuccess: () => {
      toast.success('Session terminated.');
      queryClient.invalidateQueries({ queryKey: ['admin-security-overview'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to terminate session.'),
  });

  const logoutOtherSessionsMutation = useMutation({
    mutationFn: () => restRequest('/api/v1/auth/admin/sessions/logout-others', { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('All other admin sessions signed out.');
      queryClient.invalidateQueries({ queryKey: ['admin-security-overview'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to sign out other sessions.'),
  });

  const saveSettingsMutation = useMutation({
    mutationFn: (hours) => restRequest('/api/v1/org/settings', { method: 'PUT', body: { auto_verify_hours: Number(hours) } }),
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
      <Card title="Security & Settings Restricted" subtitle="Permission Required">
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-900">
          Your current role does not have permission to manage security or organization settings.
        </div>
      </Card>
    );
  }

  if (securityQuery.isError && securityQuery.error?.status === 503) {
    return <DatabaseUnavailableCard title="Security Center Unavailable" onRetry={() => securityQuery.refetch()} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PersistenceStatusPill persistenceMode={securityQuery.isError ? 'unavailable' : 'postgresql'} />
        <Button size="sm" variant="secondary" icon="refresh" className="ml-auto" onClick={() => queryClient.invalidateQueries({ queryKey: ['admin-security-overview'] })}>
          Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Active Sessions" value={activeSessions.length} hint="Active admin logins" icon="devices" />
        <KpiCard label="Trusted Devices" value={trustedDevices.length} hint={accountSecurity.currentDeviceRecognized ? 'Current device trusted' : 'Not yet recognized'} icon="verified_user" tone="success" />
        <KpiCard label="Idle Timeout" value={`${accountSecurity.idleTimeoutMinutes ?? '—'} min`} hint={`Max session: ${accountSecurity.maxSessionHours ?? '—'} hrs`} icon="timer" />
        <KpiCard label="Security Events" value={securityEvents.length} hint="Recent login & device activity" icon="security" />
      </div>

      <Tabs
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'sessions', label: 'Sessions & Devices', badge: activeSessions.length },
          { id: 'roles', label: 'Role Matrix' },
          { id: 'org', label: 'Organization' },
          ...(canManageAttendanceConfig
            ? [
                { id: 'location_rules', label: 'Location & Attendance Rules' },
                { id: 'workforce_config', label: 'Workforce Configuration' },
              ]
            : []),
          ...(canManageZone || hasPermission('ops.bookings.manage')
            ? [{ id: 'calendar', label: 'Calendar & Slot Settings' }]
            : []),
          { id: 'audit', label: 'Audit Logs' },
          { id: 'settings', label: 'Settings' },
        ]}
      />

      {activeTab === 'sessions' ? (
        <div className="space-y-4">
          <Card
            title="Active Admin Sessions"
            subtitle="Only masked session identifiers are displayed — passwords and access tokens are never shown."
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
                  { key: 'ref', label: 'Session ID', render: (s) => <span className="font-mono text-xs">{s.sessionRef || '—'}</span> },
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
                emptyTitle="No active sessions reported."
                keyField="sessionRef"
              />
            )}
          </Card>

          <Card title="Trusted Devices" subtitle="Revoking a device forces re-verification on next sign-in.">
            <DataTable
              columns={[
                { key: 'label', label: 'Device', render: (d) => <span className="font-medium text-slate-900">{d.deviceLabel || d.label || 'Trusted Device'}</span> },
                { key: 'ref', label: 'Device ID', render: (d) => <span className="font-mono text-xs">{d.deviceRef || d.id || '—'}</span> },
                { key: 'seen', label: 'Last Seen (IST)', render: (d) => <span className="text-xs font-mono">{formatIstDateTime(d.lastUsedAt || d.lastSeenAt || d.updatedAt)}</span> },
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
              emptyTitle="No trusted devices registered."
              keyField="deviceRef"
            />
          </Card>
        </div>
      ) : null}

      {activeTab === 'roles' ? (
        <div className="space-y-4">
          <Card
            title="Admin Role & Access Matrix"
            subtitle={`Signed in as ${user?.username || 'admin'} (${user?.role || 'unknown'}) · ${permissions.length} active permissions`}
          >
            <DataTable
              columns={[
                { key: 'role', label: 'Role', render: (r) => <span className="font-mono text-xs font-semibold">{r.role}</span> },
                { key: 'aliases', label: 'Aliases', render: (r) => <span className="text-xs text-slate-600">{r.aliases}</span> },
                { key: 'boundary', label: 'Access Scope', render: (r) => <StatusBadge label={r.boundary} tone="info" /> },
                { key: 'summary', label: 'Responsibilities', render: (r) => <span className="text-xs text-slate-700">{r.summary}</span> },
              ]}
              rows={D17_APPROVED_ROLE_SUMMARY}
              emptyTitle="No roles defined."
              keyField="role"
            />
          </Card>
          <Card title="Admin Account Provisioning" subtitle="Centrally managed administrator credentials & branch access">
            <p className="text-xs text-slate-700 leading-relaxed">
              Administrator login credentials are managed centrally by system configuration. Active sessions, trusted devices, and branch assignments can be reviewed and managed from this center.
            </p>
          </Card>
        </div>
      ) : null}

      {activeTab === 'org' ? (
        <div className="space-y-4">
          <Card
            title="Organization Scope Hierarchy"
            subtitle="Business Unit → City → Zone → Team"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeInactiveOrg}
                    onChange={(e) => setIncludeInactiveOrg(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Include Inactive
                </label>
                {orgSection === 'business-units' && canManageBu && (
                  <Button
                    size="sm"
                    icon="add"
                    onClick={() => {
                      setOrgForm({
                        code: '',
                        name: '',
                        city: '',
                        stateName: 'Uttar Pradesh',
                        stateCode: '09',
                        legalEntityName: '',
                        gstin: '',
                        receiptPrefix: 'RCPT',
                        createOperationalCity: true,
                        opCityCode: '',
                        opCityName: '',
                        opCityStateName: 'Uttar Pradesh',
                        opCityStateCode: '09',
                      });
                      setOrgModal({ open: true, entity: 'business-units', mode: 'create', id: null });
                    }}
                  >
                    Add Business Unit
                  </Button>
                )}
                {orgSection === 'cities' && canManageCity && (
                  <Button
                    size="sm"
                    icon="add"
                    onClick={() => {
                      const defaultBu = businessUnits[0] || null;
                      setOrgForm({
                        businessUnitId: defaultBu?.id || '',
                        code: '',
                        name: '',
                        stateName: defaultBu?.state_name || 'Uttar Pradesh',
                        stateCode: defaultBu?.state_code || '09',
                      });
                      setOrgModal({ open: true, entity: 'cities', mode: 'create', id: null });
                    }}
                  >
                    Add City
                  </Button>
                )}
                {orgSection === 'zones' && canManageZone && (
                  <Button
                    size="sm"
                    icon="add"
                    onClick={() => {
                      setOrgForm({ cityId: cities[0]?.id || '', code: '', name: '' });
                      setOrgModal({ open: true, entity: 'zones', mode: 'create', id: null });
                    }}
                  >
                    Add Zone
                  </Button>
                )}
                {orgSection === 'teams' && canManageZone && (
                  <Button
                    size="sm"
                    icon="add"
                    onClick={() => {
                      setOrgForm({ supervisorId: '', teamName: '', businessUnitId: businessUnits[0]?.id || '', cityId: cities[0]?.id || '', zoneId: zones[0]?.id || '' });
                      setOrgModal({ open: true, entity: 'teams', mode: 'create', id: null });
                    }}
                  >
                    Assign Team
                  </Button>
                )}
              </div>
            }
          >
            <div className="flex flex-wrap gap-2 mb-3">
              {[
                { id: 'business-units', label: `Business Units (${businessUnits.length})` },
                { id: 'cities', label: `Cities (${cities.length})` },
                { id: 'zones', label: `Zones (${zones.length})` },
                { id: 'teams', label: `Teams (${teams.length})` },
              ].map((s) => (
                <Button
                  key={s.id}
                  size="sm"
                  variant={orgSection === s.id ? 'primary' : 'secondary'}
                  onClick={() => setOrgSection(s.id)}
                >
                  {s.label}
                </Button>
              ))}
            </div>

            {orgSection === 'business-units' && (
              <p className="text-xs text-slate-600 mb-3">
                Legal, GST and financial accounting units that own invoices, receipts and financial policies.
              </p>
            )}
            {orgSection === 'cities' && (
              <p className="text-xs text-slate-600 mb-3">
                Operational markets where CWP delivers services, manages customers, staff and bookings.
              </p>
            )}
            {orgSection === 'zones' && (
              <p className="text-xs text-slate-600 mb-3">
                Geographic service clusters within an operational city.
              </p>
            )}

            {orgSection === 'business-units' && (
              buQuery.isError ? (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Failed to load business units: {buQuery.error?.message}
                </div>
              ) : (
                <DataTable
                  columns={[
                    { key: 'code', label: 'Code', render: (b) => <span className="font-mono text-xs font-semibold">{b.code || b.id}</span> },
                    { key: 'name', label: 'Business Unit', render: (b) => <span className="font-medium text-slate-900">{b.name}</span> },
                    { key: 'city', label: 'Registered / HQ City', render: (b) => <span className="text-xs text-slate-600">{[b.city, b.state_name].filter(Boolean).join(', ') || '—'}</span> },
                    { key: 'status', label: 'Status', render: (b) => <StatusBadge label={b.is_active === false ? 'Inactive' : 'Active'} tone={b.is_active === false ? 'neutral' : 'success'} dot /> },
                    {
                      key: 'actions',
                      label: 'Actions',
                      render: (b) => canManageBu ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setOrgForm({
                                code: b.code || '',
                                name: b.name || '',
                                city: b.city || '',
                                stateName: b.state_name || '',
                                stateCode: b.state_code || '',
                                legalEntityName: b.legal_entity_name || '',
                                gstin: b.gstin || '',
                                receiptPrefix: b.receipt_prefix || 'RCPT',
                              });
                              setOrgModal({ open: true, entity: 'business-units', mode: 'edit', id: b.id });
                            }}
                          >
                            Edit
                          </Button>
                          {b.is_active === false ? (
                            <Button size="sm" variant="ghost" disabled={reactivateOrgMutation.isPending} onClick={() => reactivateOrgMutation.mutate({ entity: 'business-units', id: b.id })}>
                              Activate
                            </Button>
                          ) : (
                            <Button size="sm" variant="danger" disabled={deactivateOrgMutation.isPending} onClick={() => deactivateOrgMutation.mutate({ entity: 'business-units', id: b.id })}>
                              Deactivate
                            </Button>
                          )}
                        </div>
                      ) : <span className="text-xs text-slate-400">Read-only</span>,
                    },
                  ]}
                  rows={businessUnits}
                  loading={buQuery.isLoading}
                  emptyTitle="No business units returned."
                  keyField="id"
                />
              )
            )}

            {orgSection === 'cities' && (
              citiesQuery.isError ? (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Failed to load cities: {citiesQuery.error?.message}
                </div>
              ) : (
                <DataTable
                  columns={[
                    { key: 'code', label: 'Code', render: (c) => <span className="font-mono text-xs font-semibold">{c.code || c.id}</span> },
                    { key: 'name', label: 'City', render: (c) => <span className="font-medium text-slate-900">{c.name}</span> },
                    { key: 'bu', label: 'Business Unit', render: (c) => <span className="text-xs text-slate-600">{businessUnits.find((b) => String(b.id) === String(c.business_unit_id))?.name || c.business_unit_id || '—'}</span> },
                    { key: 'status', label: 'Status', render: (c) => <StatusBadge label={c.is_active === false ? 'Inactive' : 'Active'} tone={c.is_active === false ? 'neutral' : 'success'} dot /> },
                    {
                      key: 'actions',
                      label: 'Actions',
                      render: (c) => canManageCity ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setOrgForm({
                                businessUnitId: c.business_unit_id || '',
                                code: c.code || '',
                                name: c.name || '',
                                stateName: c.state_name || '',
                                stateCode: c.state_code || '',
                              });
                              setOrgModal({ open: true, entity: 'cities', mode: 'edit', id: c.id });
                            }}
                          >
                            Edit
                          </Button>
                          {c.is_active === false ? (
                            <Button size="sm" variant="ghost" disabled={reactivateOrgMutation.isPending} onClick={() => reactivateOrgMutation.mutate({ entity: 'cities', id: c.id })}>
                              Activate
                            </Button>
                          ) : (
                            <Button size="sm" variant="danger" disabled={deactivateOrgMutation.isPending} onClick={() => deactivateOrgMutation.mutate({ entity: 'cities', id: c.id })}>
                              Deactivate
                            </Button>
                          )}
                        </div>
                      ) : <span className="text-xs text-slate-400">Read-only</span>,
                    },
                  ]}
                  rows={cities}
                  loading={citiesQuery.isLoading}
                  emptyTitle="No cities returned."
                  keyField="id"
                />
              )
            )}

            {orgSection === 'zones' && (
              zonesQuery.isError ? (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Failed to load zones: {zonesQuery.error?.message}
                </div>
              ) : (
                <DataTable
                  columns={[
                    { key: 'code', label: 'Code', render: (z) => <span className="font-mono text-xs font-semibold">{z.code || z.id}</span> },
                    { key: 'name', label: 'Zone', render: (z) => <span className="font-medium text-slate-900">{z.name}</span> },
                    { key: 'city', label: 'City', render: (z) => <span className="text-xs text-slate-600">{cities.find((c) => String(c.id) === String(z.city_id))?.name || z.city_id || '—'}</span> },
                    { key: 'status', label: 'Status', render: (z) => <StatusBadge label={z.is_active === false ? 'Inactive' : 'Active'} tone={z.is_active === false ? 'neutral' : 'success'} dot /> },
                    {
                      key: 'actions',
                      label: 'Actions',
                      render: (z) => canManageZone ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setOrgForm({ cityId: z.city_id || '', code: z.code || '', name: z.name || '' });
                              setOrgModal({ open: true, entity: 'zones', mode: 'edit', id: z.id });
                            }}
                          >
                            Edit
                          </Button>
                          {z.is_active === false ? (
                            <Button size="sm" variant="ghost" disabled={reactivateOrgMutation.isPending} onClick={() => reactivateOrgMutation.mutate({ entity: 'zones', id: z.id })}>
                              Activate
                            </Button>
                          ) : (
                            <Button size="sm" variant="danger" disabled={deactivateOrgMutation.isPending} onClick={() => deactivateOrgMutation.mutate({ entity: 'zones', id: z.id })}>
                              Deactivate
                            </Button>
                          )}
                        </div>
                      ) : <span className="text-xs text-slate-400">Read-only</span>,
                    },
                  ]}
                  rows={zones}
                  loading={zonesQuery.isLoading}
                  emptyTitle="No zones returned."
                  keyField="id"
                />
              )
            )}

            {orgSection === 'teams' && (
              teamsQuery.isError ? (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Failed to load teams: {teamsQuery.error?.message}
                </div>
              ) : (
                <DataTable
                  columns={[
                    { key: 'team', label: 'Team / Supervisor', render: (t) => (
                      <div>
                        <div className="font-medium text-slate-900">{t.team_name || t.supervisor_name || 'Unnamed Team'}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{t.supervisor_name || '—'} ({t.staff_code || t.supervisor_id})</div>
                      </div>
                    )},
                    { key: 'members', label: 'Active Members', render: (t) => <span className="font-mono text-xs">{t.active_member_count ?? 0}</span> },
                    { key: 'status', label: 'Status', render: (t) => <StatusBadge label={t.status || 'Active'} tone={String(t.status || '').toLowerCase() === 'active' ? 'success' : 'neutral'} dot /> },
                    {
                      key: 'actions',
                      label: 'Actions',
                      render: (t) => canManageZone ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setOrgForm({
                                supervisorId: t.supervisor_id || '',
                                teamName: t.team_name || '',
                                businessUnitId: t.business_unit_id || '',
                                cityId: t.city_id || '',
                                zoneId: t.zone_id || '',
                              });
                              setOrgModal({ open: true, entity: 'teams', mode: 'edit', id: t.supervisor_id });
                            }}
                          >
                            Edit
                          </Button>
                          {String(t.status || '').toLowerCase() === 'active' ? (
                            <Button size="sm" variant="danger" disabled={deactivateOrgMutation.isPending} onClick={() => deactivateOrgMutation.mutate({ entity: 'teams', id: t.supervisor_id })}>
                              Deactivate
                            </Button>
                          ) : (
                            <Button size="sm" variant="ghost" disabled={reactivateOrgMutation.isPending} onClick={() => reactivateOrgMutation.mutate({ entity: 'teams', id: t.supervisor_id })}>
                              Activate
                            </Button>
                          )}
                        </div>
                      ) : <span className="text-xs text-slate-400">Read-only</span>,
                    },
                  ]}
                  rows={teams}
                  loading={teamsQuery.isLoading}
                  emptyTitle="No teams returned."
                  keyField="supervisor_id"
                />
              )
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
              emptyTitle="No recent security events recorded."
              keyField="id"
            />
          </Card>

          <Card title="System Audit Logs" subtitle="Activity history across admin modules">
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
                  { key: 'actor', label: 'Actor', render: (l) => <span className="text-xs font-medium">{l.changed_by || l.actor || l.performed_by || '—'}</span> },
                ]}
                rows={auditQuery.data?.logs || []}
                loading={auditQuery.isLoading}
                emptyTitle="No audit logs found."
                keyField="id"
              />
            )}
          </Card>
        </div>
      ) : null}

      {activeTab === 'location_rules' && canManageAttendanceConfig ? (
        <div className="space-y-4">
          <Card
            title="Location & Attendance Rules"
            subtitle="Configure attendance geofence boundaries, GPS accuracy thresholds, and check-in/check-out validation rules."
          >
            <p className="text-xs text-slate-600">
              Daily staff attendance punches and location evidence are reviewed in{' '}
              <Link href="/staff?tab=attendance" className="text-blue-600 hover:underline font-medium">
                Staff &amp; Workforce → Attendance
              </Link>
              .
            </p>
          </Card>
          <GeofenceConfigTab />
        </div>
      ) : null}

      {activeTab === 'workforce_config' && canManageAttendanceConfig ? (
        <div className="space-y-4">
          <Card
            title="Workforce Configuration"
            subtitle="Manage reusable shift templates and workforce rules used during initial setup or policy updates."
            actions={
              <Link href="/payroll">
                <Button size="sm" variant="secondary" icon="payments">
                  Training Pay Policy (Payroll)
                </Button>
              </Link>
            }
          >
            <p className="text-xs text-slate-600">
              Configure shift templates below. Training day pay rates and compensation models are managed in{' '}
              <Link href="/payroll" className="text-blue-600 hover:underline font-medium">
                Payroll → Compensation
              </Link>
              .
            </p>
          </Card>
          <ShiftDefinitionsPanel />
        </div>
      ) : null}

      {activeTab === 'calendar' && (canManageZone || hasPermission('ops.bookings.manage')) ? (
        <CalendarSettingsPanel />
      ) : null}

      {activeTab === 'settings' ? (
        <Card title="Operational Settings" subtitle="Configure system-wide operational defaults.">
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
              Administrator credential settings are managed centrally by system configuration.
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
      {/* Organization Scope Create / Edit Dialog */}
      <Dialog
        open={orgModal.open}
        onClose={() => setOrgModal({ open: false, entity: 'business-units', mode: 'create', id: null })}
        size="sm"
        title={`${orgModal.mode === 'edit' ? 'Edit' : 'Create'} ${orgModal.entity.replace('-', ' ')}`}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setOrgModal({ open: false, entity: 'business-units', mode: 'create', id: null })} disabled={saveOrgMutation.isPending}>
              Cancel
            </Button>
            <Button
              loading={saveOrgMutation.isPending}
              onClick={() => saveOrgMutation.mutate({ entity: orgModal.entity, mode: orgModal.mode, id: orgModal.id, payload: orgForm })}
            >
              Save
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {orgModal.entity === 'business-units' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Business Unit Code"
                  placeholder="e.g., VNS-HQ"
                  required
                  disabled={orgModal.mode === 'edit'}
                  value={orgForm.code || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setOrgForm((p) => ({
                      ...p,
                      code: val,
                      ...(p.opCityCodeDirty ? {} : { opCityCode: val }),
                    }));
                  }}
                />
                <Input
                  label="Receipt Prefix"
                  placeholder="e.g., VNS"
                  value={orgForm.receiptPrefix || 'RCPT'}
                  onChange={(e) => setOrgForm((p) => ({ ...p, receiptPrefix: e.target.value }))}
                />
              </div>
              <div>
                <Input
                  label="Business Unit Name"
                  placeholder="e.g., CWP Varanasi HQ"
                  required
                  value={orgForm.name || ''}
                  onChange={(e) => setOrgForm((p) => ({ ...p, name: e.target.value }))}
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Accounting &amp; branch display name shown across portals (not a person&apos;s name).
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <p className="text-xs font-semibold text-slate-800">
                  Legal &amp; GST Registration (Principal Place of Business)
                </p>
                <Input
                  label="Legal Entity Name"
                  placeholder="e.g., CWP Detailers & Motors"
                  required
                  value={orgForm.legalEntityName || ''}
                  onChange={(e) => setOrgForm((p) => ({ ...p, legalEntityName: e.target.value }))}
                />
                <Input
                  label="GSTIN (optional)"
                  placeholder="15-character GSTIN"
                  value={orgForm.gstin || ''}
                  onChange={(e) => setOrgForm((p) => ({ ...p, gstin: e.target.value }))}
                />
                <Input
                  label="Registered / HQ City (GST)"
                  placeholder="e.g., Varanasi"
                  required
                  value={orgForm.city || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setOrgForm((p) => ({
                      ...p,
                      city: val,
                      ...(p.opCityNameDirty ? {} : { opCityName: val }),
                    }));
                  }}
                />
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="State Name"
                    required
                    value={orgForm.stateName || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOrgForm((p) => ({
                        ...p,
                        stateName: val,
                        ...(p.opCityStateNameDirty ? {} : { opCityStateName: val }),
                      }));
                    }}
                  />
                  <Input
                    label="State Code (2-char)"
                    required
                    maxLength={2}
                    value={orgForm.stateCode || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOrgForm((p) => ({
                        ...p,
                        stateCode: val,
                        ...(p.opCityStateCodeDirty ? {} : { opCityStateCode: val }),
                      }));
                    }}
                  />
                </div>
              </div>

              {orgModal.mode === 'create' && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-2.5">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={orgForm.createOperationalCity !== false}
                      onChange={(e) => setOrgForm((p) => ({ ...p, createOperationalCity: e.target.checked }))}
                      className="rounded border-slate-300"
                    />
                    Also create operational City from HQ City
                  </label>
                  <p className="text-[11px] text-slate-600">
                    Creates the Business Unit and its initial operational City together in one transaction. You can add more cities under the Cities tab later.
                  </p>
                  {orgForm.createOperationalCity !== false && (
                    <div className="space-y-2 pt-1 border-t border-indigo-200/70">
                      <div className="grid grid-cols-2 gap-3">
                        <Input
                          label="Operational City Code"
                          placeholder="e.g., VNS"
                          required
                          value={orgForm.opCityCode ?? orgForm.code ?? ''}
                          onChange={(e) => setOrgForm((p) => ({ ...p, opCityCode: e.target.value, opCityCodeDirty: true }))}
                        />
                        <Input
                          label="Operational City Name"
                          placeholder="e.g., Varanasi"
                          required
                          value={orgForm.opCityName ?? orgForm.city ?? ''}
                          onChange={(e) => setOrgForm((p) => ({ ...p, opCityName: e.target.value, opCityNameDirty: true }))}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <Input
                          label="City State Name"
                          required
                          value={orgForm.opCityStateName ?? orgForm.stateName ?? ''}
                          onChange={(e) => setOrgForm((p) => ({ ...p, opCityStateName: e.target.value, opCityStateNameDirty: true }))}
                        />
                        <Input
                          label="City State Code (2-char)"
                          required
                          maxLength={2}
                          value={orgForm.opCityStateCode ?? orgForm.stateCode ?? ''}
                          onChange={(e) => setOrgForm((p) => ({ ...p, opCityStateCode: e.target.value, opCityStateCodeDirty: true }))}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          {orgModal.entity === 'cities' && (
            <>
              <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                This creates an operational service-delivery city under the selected Business Unit—not a separate GST registration.
              </p>
              <Select
                label="Business Unit"
                value={orgForm.businessUnitId || ''}
                onChange={(e) => {
                  const nextBuId = e.target.value;
                  const parentBu = businessUnits.find((b) => String(b.id) === String(nextBuId));
                  setOrgForm((p) => ({
                    ...p,
                    businessUnitId: nextBuId,
                    ...(orgModal.mode === 'create' && parentBu
                      ? { stateName: parentBu.state_name || p.stateName, stateCode: parentBu.state_code || p.stateCode }
                      : {}),
                  }));
                }}
                options={businessUnits.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` }))}
              />
              <Input label="City Code" placeholder="e.g., LKO" required value={orgForm.code || ''} onChange={(e) => setOrgForm((p) => ({ ...p, code: e.target.value }))} />
              <Input label="Operational City Name" placeholder="e.g., Lucknow" required value={orgForm.name || ''} onChange={(e) => setOrgForm((p) => ({ ...p, name: e.target.value }))} />
              <div className="grid grid-cols-2 gap-3">
                <Input label="State Name" value={orgForm.stateName || ''} onChange={(e) => setOrgForm((p) => ({ ...p, stateName: e.target.value }))} />
                <Input label="State Code (2-char)" maxLength={2} value={orgForm.stateCode || ''} onChange={(e) => setOrgForm((p) => ({ ...p, stateCode: e.target.value }))} />
              </div>
            </>
          )}
          {orgModal.entity === 'zones' && (
            <>
              <Select
                label="City"
                value={orgForm.cityId || ''}
                onChange={(e) => setOrgForm((p) => ({ ...p, cityId: e.target.value }))}
                options={cities.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` }))}
              />
              <Input label="Code" required value={orgForm.code || ''} onChange={(e) => setOrgForm((p) => ({ ...p, code: e.target.value }))} />
              <Input label="Zone Name" required value={orgForm.name || ''} onChange={(e) => setOrgForm((p) => ({ ...p, name: e.target.value }))} />
            </>
          )}
          {orgModal.entity === 'teams' && (
            <>
              <Input
                label="Supervisor Staff ID (UUID)"
                required
                disabled={orgModal.mode === 'edit'}
                value={orgForm.supervisorId || ''}
                onChange={(e) => setOrgForm((p) => ({ ...p, supervisorId: e.target.value }))}
              />
              <Input label="Team Name" value={orgForm.teamName || ''} onChange={(e) => setOrgForm((p) => ({ ...p, teamName: e.target.value }))} />
              <Select
                label="Business Unit"
                value={orgForm.businessUnitId || ''}
                onChange={(e) => setOrgForm((p) => ({ ...p, businessUnitId: e.target.value }))}
                options={[{ value: '', label: 'Unchanged' }, ...businessUnits.map((b) => ({ value: b.id, label: b.name }))]}
              />
              <Select
                label="City"
                value={orgForm.cityId || ''}
                onChange={(e) => setOrgForm((p) => ({ ...p, cityId: e.target.value }))}
                options={[{ value: '', label: 'Unchanged' }, ...cities.map((c) => ({ value: c.id, label: c.name }))]}
              />
              <Select
                label="Zone"
                value={orgForm.zoneId || ''}
                onChange={(e) => setOrgForm((p) => ({ ...p, zoneId: e.target.value }))}
                options={[{ value: '', label: 'Unchanged' }, ...zones.map((z) => ({ value: z.id, label: z.name }))]}
              />
            </>
          )}
        </div>
      </Dialog>
    </div>
  );
}
