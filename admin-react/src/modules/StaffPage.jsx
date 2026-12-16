import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  postAction,
  formatIstDate,
  formatIstDateTime,
  extractIstDate,
} from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  Drawer,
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

function normalizeCapabilities(staff) {
  const raw = staff?.capabilities || staff?.serviceCapabilities || staff?.skills || [];
  if (Array.isArray(raw)) {
    return raw.map((c) => String(c || '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw.split(',').map((c) => c.trim()).filter(Boolean);
  }
  return [];
}

function isStaffActive(staff) {
  const val = staff?.active ?? staff?.isActive;
  if (typeof val === 'boolean') return val;
  const str = String(val || '').toLowerCase().trim();
  return str === 'yes' || str === 'true' || str === 'active' || str === '1';
}

function attendanceTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'present' || s === 'verified') return 'success';
  if (s === 'late' || s === 'half_day' || s === 'pending' || s === 'exception') return 'warning';
  if (s === 'absent' || s === 'rejected') return 'danger';
  if (s === 'leave' || s === 'on_leave') return 'info';
  return 'neutral';
}

/**
 * Strips any sensitive fields defensively before rendering staff details.
 * PIN hashes, tokens, secrets, and raw KYC numbers are never displayed.
 */
export function maskSensitiveStaffView(staff = {}) {
  return {
    id: staff.id || staff.staffId || staff.staffCode || '',
    dbId: staff.dbId || null,
    staffCode: staff.staffCode || staff.staff_code || '',
    name: staff.name || staff.fullName || 'Unnamed Staff',
    role: staff.role || staff.designation || staff.designationCode || 'cleaner',
    active: isStaffActive(staff),
    hasPin: Boolean(staff.hasPin),
    capabilities: normalizeCapabilities(staff),
    businessUnitId: staff.businessUnitId || staff.business_unit_id || '',
    cityId: staff.cityId || staff.city_id || '',
    zoneId: staff.zoneId || staff.zone_id || '',
    teamId: staff.teamId || staff.team_id || '',
    routeName: staff.routeName || staff.assignedRoute || '',
    kycStatus: staff.kycSummary?.status || staff.kycStatus || (staff.hasKyc ? 'On file (masked)' : 'Not provided'),
    availability: staff.availability || (isStaffActive(staff) ? 'Available' : 'Inactive'),
  };
}

export default function StaffPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canManageStaff = hasPermission('staff.manage');
  const canVerifyAttendance = hasPermission(['workforce.attendance.verify', 'ops.attendance.manage', 'workforce.attendance.override']);
  const canApproveLeave = hasPermission('workforce.leave.approve');

  const todayIst = formatIstDate();
  const [activeTab, setActiveTab] = useState('directory');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [capabilityFilter, setCapabilityFilter] = useState('all');

  const [attStartDate, setAttStartDate] = useState(todayIst);
  const [attEndDate, setAttEndDate] = useState(todayIst);
  const [attStaffId, setAttStaffId] = useState('all');
  const [attGeofence, setAttGeofence] = useState('all');

  const [selectedStaff, setSelectedStaff] = useState(null);
  const [overrideNote, setOverrideNote] = useState('');
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideStatus, setOverrideStatus] = useState('present');

  // --- Staff Directory ---
  const staffQuery = useQuery({
    queryKey: ['admin-staff-list'],
    queryFn: () => postAction('getStaffList', {}),
  });

  const staffPersistenceMode = staffQuery.data?.persistenceMode || (staffQuery.isError ? 'unavailable' : 'postgresql');

  const staffRows = useMemo(() => {
    const raw = staffQuery.data?.staff || staffQuery.data?.staffList || (Array.isArray(staffQuery.data) ? staffQuery.data : []);
    return raw.map(maskSensitiveStaffView);
  }, [staffQuery.data]);

  const allCapabilities = useMemo(() => {
    const set = new Set();
    staffRows.forEach((s) => s.capabilities.forEach((c) => set.add(c)));
    return Array.from(set).sort();
  }, [staffRows]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffRows.filter((s) => {
      if (statusFilter === 'active' && !s.active) return false;
      if (statusFilter === 'inactive' && s.active) return false;
      if (capabilityFilter !== 'all' && !s.capabilities.includes(capabilityFilter)) return false;
      if (q) {
        const hay = `${s.name} ${s.staffCode} ${s.role} ${s.zoneId} ${s.routeName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [staffRows, search, statusFilter, capabilityFilter]);

  // --- Attendance ---
  const attendanceQuery = useQuery({
    queryKey: ['admin-staff-attendance', attStartDate, attEndDate, attStaffId, attGeofence],
    queryFn: () =>
      postAction('adminGetStaffAttendance', {
        startDate: attStartDate || null,
        endDate: attEndDate || null,
        staffId: attStaffId || 'all',
        geofenceFilter: attGeofence || 'all',
      }),
    enabled: activeTab === 'attendance' || activeTab === 'directory',
  });

  const attendanceRows = useMemo(() => {
    const d = attendanceQuery.data;
    if (Array.isArray(d?.records)) return d.records;
    if (Array.isArray(d?.attendance)) return d.attendance;
    if (Array.isArray(d?.rows)) return d.rows;
    return [];
  }, [attendanceQuery.data]);

  const exceptionRows = useMemo(
    () =>
      attendanceRows.filter((r) => {
        const st = String(r.status || '').toLowerCase();
        return st === 'exception' || st === 'late' || st === 'pending' || r.geofenceStatus === 'outside' || r.isException;
      }),
    [attendanceRows]
  );

  // --- Routes / Teams ---
  const routesQuery = useQuery({
    queryKey: ['admin-staff-routes'],
    queryFn: () => postAction('getAllRoutes', {}),
    enabled: activeTab === 'routes',
  });

  const hierarchyQuery = useQuery({
    queryKey: ['admin-staff-hierarchy'],
    queryFn: () => postAction('getStaffHierarchy', {}),
    enabled: activeTab === 'routes',
  });

  // --- Staff Job History (for selected drawer) ---
  const historyQuery = useQuery({
    queryKey: ['admin-staff-history', selectedStaff?.staffCode || selectedStaff?.id],
    queryFn: () =>
      postAction('getStaffServiceHistory', {
        staffId: selectedStaff?.staffCode || selectedStaff?.id,
        limit: 25,
      }),
    enabled: Boolean(selectedStaff),
  });

  // --- Mutations ---
  const toggleActiveMutation = useMutation({
    mutationFn: ({ staff, nextActive }) =>
      postAction('toggleStaffActive', {
        staffId: staff.dbId || staff.id || staff.staffCode,
        staffCode: staff.staffCode,
        active: nextActive,
      }),
    onSuccess: (_res, vars) => {
      toast.success(`${vars.staff.name} marked ${vars.nextActive ? 'active' : 'inactive'}.`);
      queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] });
      if (selectedStaff && selectedStaff.id === vars.staff.id) {
        setSelectedStaff({ ...selectedStaff, active: vars.nextActive });
      }
    },
    onError: (err) => toast.error(err.message || 'Failed to update staff status.'),
  });

  const updateAttendanceMutation = useMutation({
    mutationFn: ({ staffId, attendanceDate, status, adminNote }) =>
      postAction('adminUpdateAttendanceStatus', {
        staffId,
        attendanceDate,
        status,
        adminNote,
      }),
    onSuccess: () => {
      toast.success('Attendance status updated.');
      setOverrideTarget(null);
      setOverrideNote('');
      queryClient.invalidateQueries({ queryKey: ['admin-staff-attendance'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to update attendance.'),
  });

  const activeCount = staffRows.filter((s) => s.active).length;
  const inactiveCount = staffRows.length - activeCount;

  const staffColumns = [
    {
      key: 'staff',
      label: 'Staff Member',
      render: (row) => (
        <div>
          <div className="font-semibold text-slate-900">{row.name}</div>
          <div className="text-xs text-slate-500 font-mono">{row.staffCode || row.id || '—'}</div>
        </div>
      ),
    },
    {
      key: 'role',
      label: 'Role / Designation',
      render: (row) => <StatusBadge label={row.role} tone="info" />,
    },
    {
      key: 'capabilities',
      label: 'Capabilities',
      render: (row) =>
        row.capabilities.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {row.capabilities.slice(0, 3).map((cap) => (
              <span key={cap} className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium">
                {cap}
              </span>
            ))}
            {row.capabilities.length > 3 ? (
              <span className="text-[11px] text-slate-500">+{row.capabilities.length - 3}</span>
            ) : null}
          </div>
        ) : (
          <span className="text-xs text-slate-400">Standard</span>
        ),
    },
    {
      key: 'scope',
      label: 'Zone / Route',
      render: (row) => (
        <div className="text-xs text-slate-700">
          <div>{row.zoneId || 'Unassigned zone'}</div>
          {row.routeName ? <div className="text-slate-500">{row.routeName}</div> : null}
        </div>
      ),
    },
    {
      key: 'auth',
      label: 'PIN / KYC',
      render: (row) => (
        <div className="flex flex-col gap-1">
          <StatusBadge label={row.hasPin ? 'PIN Configured' : 'No PIN'} tone={row.hasPin ? 'success' : 'warning'} dot />
          <span className="text-[11px] text-slate-500">{row.kycStatus}</span>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (row) => <StatusBadge label={row.active ? 'Active' : 'Inactive'} tone={row.active ? 'success' : 'neutral'} dot />,
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (row) => (
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setSelectedStaff(row)}>
            Details
          </Button>
          {canManageStaff ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={toggleActiveMutation.isPending}
              onClick={() => toggleActiveMutation.mutate({ staff: row, nextActive: !row.active })}
            >
              {row.active ? 'Deactivate' : 'Activate'}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const attendanceColumns = [
    {
      key: 'date',
      label: 'Date (IST)',
      render: (row) => <span className="font-mono text-xs">{extractIstDate(row.attendance_date || row.attendanceDate || row.date) || '—'}</span>,
    },
    {
      key: 'staff',
      label: 'Staff',
      render: (row) => (
        <div>
          <div className="font-medium text-slate-900">{row.staff_name || row.staffName || row.name || '—'}</div>
          <div className="text-[11px] text-slate-500 font-mono">{row.staff_code || row.staffCode || row.staff_id || row.staffId || ''}</div>
        </div>
      ),
    },
    {
      key: 'times',
      label: 'Check-In / Out',
      render: (row) => (
        <div className="text-xs text-slate-700">
          <div>In: {row.checkin_at || row.check_in_at || row.checkInAt ? formatIstDateTime(row.checkin_at || row.check_in_at || row.checkInAt) : '—'}</div>
          <div>Out: {row.checkout_at || row.check_out_at || row.checkOutAt ? formatIstDateTime(row.checkout_at || row.check_out_at || row.checkOutAt) : '—'}</div>
        </div>
      ),
    },
    {
      key: 'geofence',
      label: 'Geofence',
      render: (row) => {
        const gf = String(row.checkin_geofence_status || row.geofence_status || row.geofenceStatus || 'unknown').toLowerCase();
        return <StatusBadge label={gf} tone={gf === 'inside' ? 'success' : gf === 'outside' ? 'danger' : 'neutral'} />;
      },
    },
    {
      key: 'status',
      label: 'Status',
      render: (row) => <StatusBadge label={row.status || 'unknown'} tone={attendanceTone(row.status)} dot />,
    },
    {
      key: 'actions',
      label: 'Verify / Override',
      render: (row) =>
        canVerifyAttendance ? (
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setOverrideTarget(row);
                setOverrideStatus(row.status || 'present');
                setOverrideNote(row.admin_note || row.adminNote || '');
              }}
            >
              Review
            </Button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">Read-only</span>
        ),
    },
  ];

  const routeRows = useMemo(() => {
    const d = routesQuery.data;
    if (Array.isArray(d?.routes)) return d.routes;
    if (Array.isArray(d)) return d;
    return [];
  }, [routesQuery.data]);

  if (staffQuery.isError && staffQuery.error?.status === 503) {
    return <DatabaseUnavailableCard title="Staff & Attendance Unavailable" onRetry={() => staffQuery.refetch()} />;
  }

  return (
    <div className="space-y-6">
      {/* Header status strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <PersistenceStatusPill persistenceMode={staffPersistenceMode} sourceLabel="POST /api" />
          <StatusBadge label="Sensitive PIN/KYC Masked" tone="info" dot />
        </div>
        <Button size="sm" variant="secondary" onClick={() => queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] })}>
          Refresh Directory
        </Button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Total Staff" value={staffRows.length} hint="Authorized org scope" icon="badge" />
        <KpiCard label="Active Staff" value={activeCount} hint="Operational roster" icon="check_circle" tone="success" />
        <KpiCard label="Inactive Staff" value={inactiveCount} hint="Deactivated / suspended" icon="pause_circle" tone="neutral" />
        <KpiCard label="Attendance Exceptions" value={exceptionRows.length} hint={`${attStartDate} → ${attEndDate}`} icon="warning" tone={exceptionRows.length > 0 ? 'warning' : 'success'} />
      </div>

      <Tabs
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'directory', label: 'Staff Directory', badge: staffRows.length },
          { id: 'attendance', label: 'Attendance & Exceptions', badge: exceptionRows.length || null },
          { id: 'leave', label: 'Leave Requests' },
          { id: 'routes', label: 'Routes & Teams' },
        ]}
      />

      {activeTab === 'directory' ? (
        <Card
          title="Staff Directory"
          subtitle="Role, capability, zone/route scope and active status. PIN hashes, secrets, and raw KYC numbers are never returned or rendered."
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
            <Input
              label="Search staff"
              placeholder="Name, code, role, zone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              label="Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'active', label: 'Active only' },
                { value: 'inactive', label: 'Inactive only' },
              ]}
            />
            <Select
              label="Capability"
              value={capabilityFilter}
              onChange={(e) => setCapabilityFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All capabilities' },
                ...allCapabilities.map((c) => ({ value: c, label: c })),
              ]}
            />
          </div>

          {staffQuery.isError ? (
            <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
              Failed to load staff directory: {staffQuery.error?.message || 'Unknown error'}
            </div>
          ) : (
            <DataTable
              columns={staffColumns}
              rows={filteredStaff}
              loading={staffQuery.isLoading}
              emptyMessage="No staff members match the current filters."
              rowKey={(r) => r.id || r.staffCode}
            />
          )}
        </Card>
      ) : null}

      {activeTab === 'attendance' ? (
        <div className="space-y-4">
          <Card
            title="Attendance Records & Verification"
            subtitle="Asia/Kolkata date window with geofence & exception verification."
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
              <Input label="Start Date (IST)" type="date" value={attStartDate} onChange={(e) => setAttStartDate(e.target.value)} />
              <Input label="End Date (IST)" type="date" value={attEndDate} onChange={(e) => setAttEndDate(e.target.value)} />
              <Select
                label="Staff"
                value={attStaffId}
                onChange={(e) => setAttStaffId(e.target.value)}
                options={[
                  { value: 'all', label: 'All staff' },
                  ...staffRows.map((s) => ({ value: s.staffCode || s.id, label: `${s.name} (${s.staffCode || s.id})` })),
                ]}
              />
              <Select
                label="Geofence"
                value={attGeofence}
                onChange={(e) => setAttGeofence(e.target.value)}
                options={[
                  { value: 'all', label: 'All records' },
                  { value: 'inside', label: 'Inside geofence' },
                  { value: 'outside', label: 'Outside geofence' },
                ]}
              />
            </div>

            {attendanceQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load attendance records: {attendanceQuery.error?.message || 'Unknown error'}
              </div>
            ) : (
              <DataTable
                columns={attendanceColumns}
                rows={attendanceRows}
                loading={attendanceQuery.isLoading}
                emptyMessage="No attendance records found for this date window."
                rowKey={(r, idx) => r.id || `${r.staff_id || r.staffId}-${r.attendance_date || idx}`}
              />
            )}
          </Card>

          {overrideTarget ? (
            <Card
              title={`Review Attendance: ${overrideTarget.staff_name || overrideTarget.staffName || overrideTarget.staffId || 'Staff'}`}
              subtitle={`Date: ${extractIstDate(overrideTarget.attendance_date || overrideTarget.attendanceDate) || '—'}`}
              actions={
                <Button size="sm" variant="ghost" onClick={() => setOverrideTarget(null)}>
                  Cancel
                </Button>
              }
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                <Select
                  label="Verification Status"
                  value={overrideStatus}
                  onChange={(e) => setOverrideStatus(e.target.value)}
                  options={[
                    { value: 'present', label: 'Present (Verified)' },
                    { value: 'half_day', label: 'Half Day' },
                    { value: 'late', label: 'Late' },
                    { value: 'absent', label: 'Absent' },
                    { value: 'leave', label: 'Approved Leave' },
                  ]}
                />
                <Input
                  label="Admin Audit Note"
                  placeholder="Reason for verification / override..."
                  value={overrideNote}
                  onChange={(e) => setOverrideNote(e.target.value)}
                />
              </div>
              <Button
                disabled={updateAttendanceMutation.isPending}
                onClick={() =>
                  updateAttendanceMutation.mutate({
                    staffId: overrideTarget.staff_id || overrideTarget.staffId || overrideTarget.staff_code,
                    attendanceDate: extractIstDate(overrideTarget.attendance_date || overrideTarget.attendanceDate || attStartDate),
                    status: overrideStatus,
                    adminNote: overrideNote,
                  })
                }
              >
                {updateAttendanceMutation.isPending ? 'Saving...' : 'Save Attendance Verification'}
              </Button>
            </Card>
          ) : null}
        </div>
      ) : null}

      {activeTab === 'leave' ? (
        <div className="space-y-4">
          <Card title="Leave Request & Approval Workflow" subtitle="PostgreSQL /api/v1/workforce/leave-requests · D-17 Approval Gating">
            <div className="text-sm text-slate-700 space-y-2">
              <p>
                Your role permission for leave approval (<code>workforce.leave.approve</code>):{' '}
                <StatusBadge label={canApproveLeave ? 'Authorized' : 'Restricted'} tone={canApproveLeave ? 'success' : 'danger'} dot />
              </p>
              <p className="text-xs text-slate-500">
                Leave submissions and supervisor reviews run through <code>POST /api/v1/workforce/leave-requests</code> and <code>POST /api/v1/workforce/leave-requests/:id/review</code> with zero fabricated placeholder rows.
              </p>
            </div>
          </Card>
        </div>
      ) : null}

      {activeTab === 'routes' ? (
        <div className="space-y-4">
          <Card title="Route & Staff Relationships" subtitle="Active operational routes from PostgreSQL">
            {routesQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load routes: {routesQuery.error?.message || 'Unknown error'}
              </div>
            ) : (
              <DataTable
                columns={[
                  { key: 'name', label: 'Route', render: (r) => <span className="font-semibold text-slate-900">{r.name || r.route_name || r.id}</span> },
                  { key: 'staff', label: 'Assigned Staff', render: (r) => <span>{r.assigned_staff_name || r.staffName || r.staff_code || 'Unassigned'}</span> },
                  { key: 'stops', label: 'Stops', render: (r) => <span className="font-mono text-xs">{r.stop_count ?? r.stops?.length ?? 0}</span> },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.is_active === false ? 'Inactive' : 'Active'} tone={r.is_active === false ? 'neutral' : 'success'} dot /> },
                ]}
                rows={routeRows}
                loading={routesQuery.isLoading}
                emptyMessage="No routes configured."
                rowKey={(r, idx) => r.id || idx}
              />
            )}
          </Card>

          {hierarchyQuery.data ? (
            <Card title="Staff Team Hierarchy" subtitle="Reporting relationships within authorized scope">
              {(() => {
                const items = hierarchyQuery.data.hierarchy || hierarchyQuery.data.teams || [];
                if (!Array.isArray(items) || items.length === 0) {
                  return <p className="text-xs text-slate-500">No team hierarchies configured for your current scope.</p>;
                }
                return (
                  <div className="space-y-2">
                    {items.map((t, i) => (
                      <div key={t.id || i} className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-slate-900">{t.name || t.teamName || `Team ${i + 1}`}</div>
                          <div className="text-slate-500">{t.leadName || t.supervisorName || t.zoneName || 'Assigned operational group'}</div>
                        </div>
                        <StatusBadge label={t.memberCount != null ? `${t.memberCount} members` : 'Active'} tone="info" />
                      </div>
                    ))}
                  </div>
                );
              })()}
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* Staff Detail Drawer */}
      <Drawer
        open={Boolean(selectedStaff)}
        onClose={() => setSelectedStaff(null)}
        title={selectedStaff ? selectedStaff.name : 'Staff Details'}
        subtitle={selectedStaff ? `${selectedStaff.staffCode || selectedStaff.id} · ${selectedStaff.role}` : ''}
      >
        {selectedStaff ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500 uppercase font-semibold">Status</div>
                <div className="mt-1">
                  <StatusBadge label={selectedStaff.active ? 'Active' : 'Inactive'} tone={selectedStaff.active ? 'success' : 'neutral'} dot />
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500 uppercase font-semibold">Operational Availability</div>
                <div className="mt-1 font-medium text-slate-800">{selectedStaff.availability}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500 uppercase font-semibold">Zone / Route</div>
                <div className="mt-1 text-slate-800">{selectedStaff.zoneId || 'Unassigned'} {selectedStaff.routeName ? `· ${selectedStaff.routeName}` : ''}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500 uppercase font-semibold">KYC Summary</div>
                <div className="mt-1 text-slate-800">{selectedStaff.kycStatus}</div>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Capabilities</h4>
              <div className="flex flex-wrap gap-1.5">
                {selectedStaff.capabilities.length > 0 ? (
                  selectedStaff.capabilities.map((cap) => (
                    <StatusBadge key={cap} label={cap} tone="info" />
                  ))
                ) : (
                  <span className="text-xs text-slate-500">Standard cleaning assignment</span>
                )}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-900">
              <strong>Security Notice:</strong> Staff PIN hashes, auth tokens, and raw KYC identifiers are strictly hidden by server sanitization and UI masking.
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Recent Service & Job History</h4>
              {historyQuery.isLoading ? (
                <div className="text-xs text-slate-500">Loading job history...</div>
              ) : historyQuery.isError ? (
                <div className="text-xs text-rose-700">Failed to load history: {historyQuery.error?.message}</div>
              ) : (
                <div className="space-y-2">
                  {(historyQuery.data?.history || historyQuery.data?.records || []).length === 0 ? (
                    <div className="text-xs text-slate-500">No recent service history recorded.</div>
                  ) : (
                    (historyQuery.data?.history || historyQuery.data?.records || []).slice(0, 15).map((item, idx) => (
                      <div key={item.id || idx} className="p-2.5 rounded-xl border border-slate-200 text-xs flex justify-between items-center">
                        <div>
                          <div className="font-medium text-slate-800">{item.serviceName || item.service_name || item.customerName || item.customer_name || item.category || 'Service Job'}</div>
                          <div className="text-slate-500">{extractIstDate(item.serviceDate || item.service_date || item.completed_at || item.date) || '—'}</div>
                        </div>
                        <StatusBadge label={item.status || 'completed'} tone={attendanceTone(item.status)} />
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
