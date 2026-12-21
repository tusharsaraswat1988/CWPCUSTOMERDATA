import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDate } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  DatePicker,
  Dialog,
  Input,
  KpiCard,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../components/ui';

export function WorkforceOpsPanel({ staffRows = [], routes = [] }) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const todayIst = formatIstDate();

  const canAssign = hasPermission('workforce.operations.assign');
  const canSubstitute = hasPermission('workforce.operations.substitute');
  const canManageShifts = hasPermission('ops.attendance.manage');

  // Filters for Alerts & Workload
  const [opsDate, setOpsDate] = useState(todayIst);
  const [buFilter, setBuFilter] = useState('');

  // Substitution Modal state
  const [subTarget, setSubTarget] = useState(null);
  const [subStaffId, setSubStaffId] = useState('');
  const [subReason, setSubReason] = useState('');

  // Assignment form state
  const [assignForm, setAssignForm] = useState({
    staffId: '',
    businessUnitId: '',
    cityId: '',
    zoneId: '',
    routeId: '',
    teamName: '',
    assignmentDate: todayIst,
    assignmentType: 'daily',
  });
  const [recentAssignments, setRecentAssignments] = useState([]);

  // Shift creation form state
  const [shiftForm, setShiftForm] = useState({
    businessUnitId: '',
    cityId: '',
    code: '',
    name: '',
    startTime: '06:00',
    endTime: '14:00',
    graceLateMinutes: '15',
    earlyDepartureMinutes: '15',
    halfDayHours: '4',
    fullDayHours: '8',
  });
  const [createdShifts, setCreatedShifts] = useState([]);

  const busQuery = useQuery({
    queryKey: ['admin-org-bus'],
    queryFn: () => restRequest('/api/v1/org/business-units'),
    staleTime: 120_000,
  });

  const citiesQuery = useQuery({
    queryKey: ['admin-org-cities'],
    queryFn: () => restRequest('/api/v1/org/cities'),
    staleTime: 120_000,
  });

  const zonesQuery = useQuery({
    queryKey: ['admin-org-zones'],
    queryFn: () => restRequest('/api/v1/org/zones'),
    staleTime: 120_000,
  });

  const alertsQuery = useQuery({
    queryKey: ['admin-workforce-unassigned-alerts', buFilter, opsDate],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (buFilter) qs.set('businessUnitId', buFilter);
      if (opsDate) qs.set('date', opsDate);
      const qStr = qs.toString();
      return restRequest(`/api/v1/workforce/unassigned-alerts${qStr ? `?${qStr}` : ''}`);
    },
    staleTime: 20_000,
  });

  const workloadQuery = useQuery({
    queryKey: ['admin-workforce-workload', buFilter, opsDate],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (buFilter) qs.set('businessUnitId', buFilter);
      if (opsDate) qs.set('date', opsDate);
      const qStr = qs.toString();
      return restRequest(`/api/v1/workforce/workload${qStr ? `?${qStr}` : ''}`);
    },
    staleTime: 20_000,
  });

  const substituteMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/workforce/substitutions', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-workforce-unassigned-alerts'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-workforce-workload'] }),
      ]);
      toast.success('Work occurrence substituted / assigned.');
      setSubTarget(null);
      setSubStaffId('');
      setSubReason('');
    },
    onError: (err) => toast.error(err?.message || 'Failed to substitute work occurrence.'),
  });

  const assignMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/workforce/assignments', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: async (res) => {
      if (res?.assignment) {
        setRecentAssignments((prev) => [res.assignment, ...prev].slice(0, 10));
      }
      await queryClient.invalidateQueries({ queryKey: ['admin-workforce-workload'] });
      toast.success('Staff operational assignment created.');
    },
    onError: (err) => toast.error(err?.message || 'Failed to create staff assignment.'),
  });

  const createShiftMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/workforce/shifts', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: (res) => {
      if (res?.shift) {
        setCreatedShifts((prev) => [res.shift, ...prev]);
      }
      setShiftForm((f) => ({ ...f, code: '', name: '' }));
      toast.success(`Shift ${res?.shift?.code || ''} created.`);
    },
    onError: (err) => toast.error(err?.message || 'Failed to create shift definition.'),
  });

  const businessUnits = Array.isArray(busQuery.data?.businessUnits) ? busQuery.data.businessUnits : [];
  const cities = Array.isArray(citiesQuery.data?.cities) ? citiesQuery.data.cities : [];
  const zones = Array.isArray(zonesQuery.data?.zones) ? zonesQuery.data.zones : [];
  const alerts = Array.isArray(alertsQuery.data?.alerts) ? alertsQuery.data.alerts : [];
  const workloadRows = Array.isArray(workloadQuery.data?.workload) ? workloadQuery.data.workload : [];

  const staffById = useMemo(() => {
    const map = new Map();
    for (const s of staffRows) {
      if (s.dbId) map.set(String(s.dbId), s);
      if (s.id) map.set(String(s.id), s);
    }
    return map;
  }, [staffRows]);

  const activeStaff = useMemo(
    () => staffRows.filter((s) => s.active && s.status !== 'terminated' && s.status !== 'suspended'),
    [staffRows]
  );

  const selectedAssignStaff = staffById.get(String(assignForm.staffId));
  const effectiveAssignBu = assignForm.businessUnitId || selectedAssignStaff?.businessUnitId || businessUnits[0]?.id || '';
  const effectiveAssignCity = assignForm.cityId || selectedAssignStaff?.cityId || cities[0]?.id || '';

  const totalAssigned = workloadRows.reduce((acc, w) => acc + Number(w.total || 0), 0);
  const totalCompleted = workloadRows.reduce((acc, w) => acc + Number(w.completed || 0), 0);

  return (
    <div className="space-y-5">
      {/* Scope & Date Bar */}
      <Card title="Workforce Dispatch, Workload & Shifts" subtitle="Live PostgreSQL unassigned alerts, staff workload, operational assignments & shift setup">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <DatePicker
            label="Operational Date (IST)"
            value={opsDate}
            onChange={(val) => setOpsDate(val || todayIst)}
          />
          <Select
            label="Business Unit"
            value={buFilter}
            onChange={(e) => setBuFilter(e.target.value)}
            options={[
              { value: '', label: 'All Authorized BUs' },
              ...businessUnits.map((b) => ({ value: b.id, label: b.name || b.code || b.id })),
            ]}
          />
          <div className="flex gap-2">
            <Button
              variant="secondary"
              icon="refresh"
              onClick={() => {
                alertsQuery.refetch();
                workloadQuery.refetch();
              }}
            >
              Refresh Queues
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
          <KpiCard
            label="Unassigned Alerts"
            value={alerts.length}
            icon="notification_important"
            tone={alerts.length > 0 ? 'warning' : 'success'}
            hint={formatIstDateDisplay(opsDate, { compact: true })}
          />
          <KpiCard
            label="Assigned Occurrences"
            value={totalAssigned}
            icon="assignment_ind"
            tone="blue"
            hint={`${workloadRows.length} staff with work`}
          />
          <KpiCard
            label="Completed Today"
            value={totalCompleted}
            icon="task_alt"
            tone="emerald"
            hint={`${Math.max(0, totalAssigned - totalCompleted)} pending`}
          />
        </div>
      </Card>

      {/* Unassigned Work Alerts */}
      <Card
        title="Unassigned Work Alerts"
        subtitle="Work occurrences missing an assigned staff member; assign or substitute directly"
      >
        <DataTable
          columns={[
            {
              key: 'date',
              label: 'Scheduled',
              render: (a) => (
                <div className="text-xs">
                  <div className="font-semibold text-slate-900">{formatIstDateDisplay(a.scheduled_date, { compact: true })}</div>
                  <div className="text-slate-500">{a.scheduled_time ? String(a.scheduled_time).slice(0, 5) : 'Anytime'}</div>
                </div>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              render: (a) => <StatusBadge label={a.work_status || 'unassigned'} tone="warning" />,
            },
            {
              key: 'ref',
              label: 'Occurrence / Booking',
              render: (a) => (
                <div className="text-xs font-mono text-slate-700">
                  <div>Occ: {String(a.id).slice(0, 8)}…</div>
                  {a.booking_id ? <div className="text-slate-500">Bk: {String(a.booking_id).slice(0, 8)}…</div> : null}
                </div>
              ),
            },
            {
              key: 'actions',
              label: 'Action',
              align: 'right',
              render: (a) =>
                canSubstitute ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setSubTarget(a);
                      setSubStaffId('');
                      setSubReason('Unassigned alert dispatch');
                    }}
                  >
                    Assign / Substitute
                  </Button>
                ) : (
                  <span className="text-xs text-slate-400">Requires workforce.operations.substitute</span>
                ),
            },
          ]}
          rows={alerts}
          loading={alertsQuery.isLoading}
          error={alertsQuery.isError ? alertsQuery.error : null}
          onRetry={() => alertsQuery.refetch()}
          emptyTitle="No unassigned work alerts for the selected date and scope."
          keyField="id"
        />
      </Card>

      {/* Staff Workload Summary */}
      <Card
        title="Staff Workload Summary"
        subtitle={`Assigned vs completed work occurrences on ${formatIstDateDisplay(opsDate, { compact: true })}`}
      >
        <DataTable
          columns={[
            {
              key: 'staff',
              label: 'Staff Member',
              render: (w) => {
                const s = staffById.get(String(w.staffId));
                return (
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{s ? s.name : 'Assigned Staff'}</div>
                    <div className="text-[11px] font-mono text-slate-500">{s ? s.staffCode : String(w.staffId || 'Unassigned').slice(0, 8)}</div>
                  </div>
                );
              },
            },
            { key: 'total', label: 'Total Assigned', render: (w) => <span className="text-xs font-semibold">{w.total}</span> },
            { key: 'completed', label: 'Completed', render: (w) => <span className="text-xs font-semibold text-emerald-700">{w.completed}</span> },
            { key: 'pending', label: 'Pending', render: (w) => <span className="text-xs font-semibold text-amber-700">{w.pending}</span> },
            {
              key: 'progress',
              label: 'Completion',
              render: (w) => {
                const pct = w.total > 0 ? Math.round((w.completed / w.total) * 100) : 0;
                return (
                  <div className="w-28 flex items-center gap-2 text-xs">
                    <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="font-mono text-[11px]">{pct}%</span>
                  </div>
                );
              },
            },
          ]}
          rows={workloadRows}
          loading={workloadQuery.isLoading}
          error={workloadQuery.isError ? workloadQuery.error : null}
          onRetry={() => workloadQuery.refetch()}
          emptyTitle="No workload records found for this date."
          keyField="staffId"
        />
      </Card>

      {/* Operational Assignment & Shift Definition */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card
          title="Create Operational Assignment"
          subtitle="Assign a staff member to a route, team, or daily shift"
        >
          {!canAssign ? (
            <p className="text-xs text-slate-500">Requires <code>workforce.operations.assign</code> permission.</p>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Staff Member *"
                  value={assignForm.staffId}
                  onChange={(e) => {
                    const st = staffById.get(String(e.target.value));
                    setAssignForm((f) => ({
                      ...f,
                      staffId: e.target.value,
                      businessUnitId: st?.businessUnitId || f.businessUnitId,
                      cityId: st?.cityId || f.cityId,
                      zoneId: st?.zoneId || f.zoneId,
                    }));
                  }}
                  options={[
                    { value: '', label: 'Select staff...' },
                    ...activeStaff.map((s) => ({ value: s.dbId || s.id, label: `${s.name} (${s.staffCode})` })),
                  ]}
                />
                <Select
                  label="Assignment Type"
                  value={assignForm.assignmentType}
                  onChange={(e) => setAssignForm((f) => ({ ...f, assignmentType: e.target.value }))}
                  options={[
                    { value: 'daily', label: 'Daily' },
                    { value: 'primary', label: 'Primary' },
                    { value: 'substitution', label: 'Substitution' },
                  ]}
                />
                <DatePicker
                  label="Assignment Date"
                  value={assignForm.assignmentDate}
                  onChange={(val) => setAssignForm((f) => ({ ...f, assignmentDate: val || todayIst }))}
                />
                <Select
                  label="Route (optional)"
                  value={assignForm.routeId}
                  onChange={(e) => setAssignForm((f) => ({ ...f, routeId: e.target.value }))}
                  options={[
                    { value: '', label: 'No route' },
                    ...routes.map((r) => ({ value: r.id, label: r.name || r.route_name || r.id })),
                  ]}
                />
                <Input
                  label="Team Name (optional)"
                  placeholder="e.g. Morning Alpha"
                  value={assignForm.teamName}
                  onChange={(e) => setAssignForm((f) => ({ ...f, teamName: e.target.value }))}
                />
                <Select
                  label="Zone (optional)"
                  value={assignForm.zoneId}
                  onChange={(e) => setAssignForm((f) => ({ ...f, zoneId: e.target.value }))}
                  options={[
                    { value: '', label: 'Staff default / None' },
                    ...zones.map((z) => ({ value: z.id, label: z.name || z.code || z.id })),
                  ]}
                />
              </div>
              <Button
                variant="primary"
                size="sm"
                loading={assignMutation.isPending}
                onClick={() => {
                  if (!assignForm.staffId) {
                    toast.error('Please select a staff member.');
                    return;
                  }
                  if (!effectiveAssignBu || !effectiveAssignCity) {
                    toast.error('Business unit and city are required for assignment.');
                    return;
                  }
                  assignMutation.mutate({
                    staffId: assignForm.staffId,
                    businessUnitId: effectiveAssignBu,
                    cityId: effectiveAssignCity,
                    zoneId: assignForm.zoneId || null,
                    routeId: assignForm.routeId || null,
                    teamName: assignForm.teamName.trim() || null,
                    assignmentDate: assignForm.assignmentDate,
                    assignmentType: assignForm.assignmentType,
                  });
                }}
              >
                Create Assignment
              </Button>
              {recentAssignments.length > 0 ? (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">Created This Session</div>
                  {recentAssignments.map((a, idx) => (
                    <div key={a.id || idx} className="text-xs flex items-center justify-between bg-slate-50 px-2.5 py-1.5 rounded-lg">
                      <span>{a.assignmentType || a.assignment_type} · {a.teamName || a.team_name || 'Standard'}</span>
                      <StatusBadge label={a.acceptanceStatus || a.acceptance_status || 'assigned'} tone="info" />
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </Card>

        <Card
          title="Shift Definition Setup"
          subtitle="Create attendance shift schedules for a Business Unit / City"
        >
          {!canManageShifts ? (
            <p className="text-xs text-slate-500">Requires <code>ops.attendance.manage</code> permission.</p>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Business Unit *"
                  value={shiftForm.businessUnitId || businessUnits[0]?.id || ''}
                  onChange={(e) => setShiftForm((f) => ({ ...f, businessUnitId: e.target.value }))}
                  options={businessUnits.map((b) => ({ value: b.id, label: b.name || b.code || b.id }))}
                />
                <Select
                  label="City (optional)"
                  value={shiftForm.cityId}
                  onChange={(e) => setShiftForm((f) => ({ ...f, cityId: e.target.value }))}
                  options={[
                    { value: '', label: 'All Cities in BU' },
                    ...cities.map((c) => ({ value: c.id, label: c.name || c.code || c.id })),
                  ]}
                />
                <Input
                  label="Shift Code *"
                  placeholder="e.g. MORNING_A"
                  value={shiftForm.code}
                  onChange={(e) => setShiftForm((f) => ({ ...f, code: e.target.value }))}
                />
                <Input
                  label="Shift Name *"
                  placeholder="e.g. Morning Shift (6 AM - 2 PM)"
                  value={shiftForm.name}
                  onChange={(e) => setShiftForm((f) => ({ ...f, name: e.target.value }))}
                />
                <Input
                  label="Start Time (IST)"
                  type="time"
                  value={shiftForm.startTime}
                  onChange={(e) => setShiftForm((f) => ({ ...f, startTime: e.target.value }))}
                />
                <Input
                  label="End Time (IST)"
                  type="time"
                  value={shiftForm.endTime}
                  onChange={(e) => setShiftForm((f) => ({ ...f, endTime: e.target.value }))}
                />
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={createShiftMutation.isPending}
                disabled={busQuery.isLoading}
                onClick={() => {
                  const buId = shiftForm.businessUnitId || businessUnits[0]?.id || '';
                  if (!buId) {
                    toast.error('Business unit is required.');
                    return;
                  }
                  if (!shiftForm.code.trim()) {
                    toast.error('Shift code is required.');
                    return;
                  }
                  createShiftMutation.mutate({
                    ...shiftForm,
                    businessUnitId: buId,
                    cityId: shiftForm.cityId || null,
                    graceLateMinutes: Number(shiftForm.graceLateMinutes || 15),
                    earlyDepartureMinutes: Number(shiftForm.earlyDepartureMinutes || 15),
                    halfDayHours: Number(shiftForm.halfDayHours || 4),
                    fullDayHours: Number(shiftForm.fullDayHours || 8),
                  });
                }}
              >
                Create Shift Definition
              </Button>
              {createdShifts.length > 0 ? (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">Created Shifts</div>
                  {createdShifts.map((sh) => (
                    <div key={sh.id || sh.code} className="text-xs flex items-center justify-between bg-slate-50 px-2.5 py-1.5 rounded-lg">
                      <span className="font-semibold">{sh.code} · {sh.name}</span>
                      <span className="font-mono text-slate-600">{sh.startTime}–{sh.endTime} IST</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </Card>
      </div>

      {/* Substitution / Dispatch Dialog */}
      <Dialog
        open={Boolean(subTarget)}
        onClose={() => setSubTarget(null)}
        size="sm"
        title="Assign / Substitute Work Occurrence"
        subtitle={subTarget ? `Scheduled: ${formatIstDateDisplay(subTarget.scheduled_date, { compact: true })}` : ''}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setSubTarget(null)} disabled={substituteMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={substituteMutation.isPending}
              onClick={() => {
                if (!subStaffId) {
                  toast.error('Select a substitute staff member.');
                  return;
                }
                if (!subReason.trim()) {
                  toast.error('Reason is required for audit.');
                  return;
                }
                substituteMutation.mutate({
                  workOccurrenceId: subTarget.id,
                  substituteStaffId: subStaffId,
                  reason: subReason.trim(),
                });
              }}
            >
              Confirm Assignment
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Select
            label="Substitute / Assigned Staff *"
            value={subStaffId}
            onChange={(e) => setSubStaffId(e.target.value)}
            options={[
              { value: '', label: 'Select staff...' },
              ...activeStaff.map((s) => ({ value: s.dbId || s.id, label: `${s.name} (${s.staffCode})` })),
            ]}
          />
          <Textarea
            label="Audit Reason *"
            rows={2}
            value={subReason}
            onChange={(e) => setSubReason(e.target.value)}
            placeholder="Reason for assignment / substitution..."
          />
        </div>
      </Dialog>
    </div>
  );
}
