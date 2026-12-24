import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  Input,
  Select,
  StatusBadge,
  useToast,
} from '../components/ui';

export default function ShiftDefinitionsPanel() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canManageShifts = hasPermission('ops.attendance.manage');

  const [buFilter, setBuFilter] = useState('');
  const [shiftForm, setShiftForm] = useState({
    businessUnitId: '',
    cityId: '',
    code: '',
    name: '',
    startTime: '06:00',
    endTime: '14:00',
    breakDurationMinutes: '0',
    graceLateMinutes: '15',
    earlyDepartureMinutes: '15',
    halfDayHours: '4',
    fullDayHours: '8',
    isOvernight: false,
  });
  const [assignForm, setAssignForm] = useState({
    staffId: '',
    shiftId: '',
    assignmentType: 'permanent',
    effectiveFrom: '',
    effectiveTo: '',
    reason: '',
  });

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

  const shiftsQuery = useQuery({
    queryKey: ['admin-workforce-shifts', buFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (buFilter) qs.set('businessUnitId', buFilter);
      qs.set('includeInactive', 'true');
      const qStr = qs.toString();
      return restRequest(`/api/v1/workforce/shifts${qStr ? `?${qStr}` : ''}`);
    },
    staleTime: 30_000,
  });

  const staffLookupQuery = useQuery({
    queryKey: ['admin-workforce-staff-lookup'],
    queryFn: () => restRequest('/api/v1/workforce/staff'),
    staleTime: 60_000,
  });

  const assignmentsQuery = useQuery({
    queryKey: ['admin-workforce-shift-assignments', buFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (buFilter) qs.set('businessUnitId', buFilter);
      const qStr = qs.toString();
      return restRequest(`/api/v1/workforce/shift-assignments${qStr ? `?${qStr}` : ''}`);
    },
    staleTime: 30_000,
  });

  const auditQuery = useQuery({
    queryKey: ['admin-workforce-shift-audit'],
    queryFn: () => restRequest('/api/v1/workforce/shift-assignments/audit'),
    staleTime: 30_000,
  });

  const createShiftMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/workforce/shifts', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: (res) => {
      setShiftForm((f) => ({ ...f, code: '', name: '' }));
      queryClient.invalidateQueries({ queryKey: ['admin-workforce-shifts'] });
      toast.success(`Shift ${res?.shift?.code || ''} created.`);
    },
    onError: (err) => toast.error(err?.message || 'Failed to create shift definition.'),
  });

  const toggleShiftMutation = useMutation({
    mutationFn: ({ shiftId, isActive }) =>
      restRequest(`/api/v1/workforce/shifts/${encodeURIComponent(shiftId)}`, {
        method: 'PATCH',
        body: { isActive },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-workforce-shifts'] });
      toast.success('Shift status updated.');
    },
    onError: (err) => toast.error(err?.message || 'Failed to update shift status.'),
  });

  const assignShiftMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/workforce/shift-assignments', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: () => {
      setAssignForm({ staffId: '', shiftId: '', assignmentType: 'permanent', effectiveFrom: '', effectiveTo: '', reason: '' });
      queryClient.invalidateQueries({ queryKey: ['admin-workforce-shift-assignments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-workforce-shift-audit'] });
      toast.success('Staff shift assignment saved.');
    },
    onError: (err) => toast.error(err?.message || 'Failed to assign shift.'),
  });

  const deactivateAssignmentMutation = useMutation({
    mutationFn: ({ assignmentId, reason }) =>
      restRequest(`/api/v1/workforce/shift-assignments/${encodeURIComponent(assignmentId)}/deactivate`, {
        method: 'POST',
        body: { reason: reason || 'Deactivated by admin' },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-workforce-shift-assignments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-workforce-shift-audit'] });
      toast.success('Shift assignment deactivated.');
    },
    onError: (err) => toast.error(err?.message || 'Failed to deactivate assignment.'),
  });

  const businessUnits = Array.isArray(busQuery.data?.businessUnits) ? busQuery.data.businessUnits : [];
  const cities = Array.isArray(citiesQuery.data?.cities) ? citiesQuery.data.cities : [];
  const shifts = Array.isArray(shiftsQuery.data?.shifts) ? shiftsQuery.data.shifts : [];

  const filteredFormCities = useMemo(() => {
    const buId = shiftForm.businessUnitId || businessUnits[0]?.id || '';
    if (!buId) return cities;
    return cities.filter((c) => !c.business_unit_id || String(c.business_unit_id) === String(buId));
  }, [cities, shiftForm.businessUnitId, businessUnits]);

  return (
    <div className="space-y-4">
      <Card
        title="Shift Definitions"
        subtitle="Configure reusable attendance shift templates by Business Unit and City. Used during initial setup or policy updates."
        actions={
          <Select
            label="Filter Business Unit"
            value={buFilter}
            onChange={(e) => setBuFilter(e.target.value)}
            options={[
              { value: '', label: 'All Authorized BUs' },
              ...businessUnits.map((b) => ({ value: b.id, label: b.name || b.code || b.id })),
            ]}
          />
        }
      >
        <DataTable
          columns={[
            {
              key: 'code',
              label: 'Shift Code',
              render: (s) => <span className="font-mono text-xs font-semibold text-slate-900">{s.code}</span>,
            },
            {
              key: 'name',
              label: 'Shift Name',
              render: (s) => <span className="font-medium text-slate-800">{s.name}</span>,
            },
            {
              key: 'scope',
              label: 'Applicability',
              render: (s) => (
                <div className="text-xs text-slate-700">
                  <div>{s.businessUnitName || s.businessUnitId || '—'}</div>
                  <div className="text-slate-500">{s.cityName || 'All Cities in BU'}</div>
                </div>
              ),
            },
            {
              key: 'timings',
              label: 'Timings (IST)',
              render: (s) => (
                <div className="font-mono text-xs text-slate-700">
                  {s.startTime} – {s.endTime} {s.isOvernight ? <StatusBadge label="Overnight" tone="info" /> : null}
                </div>
              ),
            },
            {
              key: 'rules',
              label: 'Break / Grace / Hours',
              render: (s) => (
                <span className="text-xs text-slate-600">
                  Break {s.breakDurationMinutes || 0}m · Grace {s.graceLateMinutes}m · Half {s.halfDayHours}h / Full {s.fullDayHours}h
                </span>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              render: (s) => (
                <div className="flex items-center gap-2">
                  <StatusBadge label={s.isActive ? 'Active' : 'Inactive'} tone={s.isActive ? 'success' : 'neutral'} dot />
                  {canManageShifts ? (
                    <Button
                      size="xs"
                      variant="outline"
                      loading={toggleShiftMutation.isPending}
                      onClick={() => toggleShiftMutation.mutate({ shiftId: s.id, isActive: !s.isActive })}
                    >
                      {s.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  ) : null}
                </div>
              ),
            },
          ]}
          rows={shifts}
          loading={shiftsQuery.isLoading}
          error={shiftsQuery.isError ? shiftsQuery.error : null}
          onRetry={() => shiftsQuery.refetch()}
          emptyTitle="No shift definitions configured"
          emptySubtitle="Create a shift template below to standardize attendance start/end times and grace rules."
          keyField="id"
        />
      </Card>

      <Card
        title="Create Shift Definition"
        subtitle="Add a reusable shift template. Individual staff profile timings remain separate unless linked via a schedule."
      >
        {!canManageShifts ? (
          <p className="text-xs text-slate-500">
            Requires <code>ops.attendance.manage</code> permission to create shift definitions.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <Select
                label="Business Unit *"
                value={shiftForm.businessUnitId || businessUnits[0]?.id || ''}
                onChange={(e) => setShiftForm((f) => ({ ...f, businessUnitId: e.target.value, cityId: '' }))}
                options={businessUnits.map((b) => ({ value: b.id, label: b.name || b.code || b.id }))}
              />
              <Select
                label="City (optional)"
                value={shiftForm.cityId}
                onChange={(e) => setShiftForm((f) => ({ ...f, cityId: e.target.value }))}
                options={[
                  { value: '', label: 'All Cities in BU' },
                  ...filteredFormCities.map((c) => ({ value: c.id, label: c.name || c.code || c.id })),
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
              <Input
                label="Break Duration (mins)"
                type="number"
                min="0"
                value={shiftForm.breakDurationMinutes}
                onChange={(e) => setShiftForm((f) => ({ ...f, breakDurationMinutes: e.target.value }))}
              />
              <Input
                label="Late Grace (mins)"
                type="number"
                min="0"
                value={shiftForm.graceLateMinutes}
                onChange={(e) => setShiftForm((f) => ({ ...f, graceLateMinutes: e.target.value }))}
              />
              <Input
                label="Early Departure Grace (mins)"
                type="number"
                min="0"
                value={shiftForm.earlyDepartureMinutes}
                onChange={(e) => setShiftForm((f) => ({ ...f, earlyDepartureMinutes: e.target.value }))}
              />
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-6">
                <input
                  type="checkbox"
                  checked={Boolean(shiftForm.isOvernight)}
                  onChange={(e) => setShiftForm((f) => ({ ...f, isOvernight: e.target.checked }))}
                />
                Overnight Shift (crosses midnight)
              </label>
            </div>
            <Button
              variant="primary"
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
                  breakDurationMinutes: Number(shiftForm.breakDurationMinutes || 0),
                  graceLateMinutes: Number(shiftForm.graceLateMinutes || 15),
                  earlyDepartureMinutes: Number(shiftForm.earlyDepartureMinutes || 15),
                  halfDayHours: Number(shiftForm.halfDayHours || 4),
                  fullDayHours: Number(shiftForm.fullDayHours || 8),
                  isOvernight: Boolean(shiftForm.isOvernight),
                });
              }}
            >
              Create Shift Definition
            </Button>
          </div>
        )}
      </Card>

      <Card
        title="Staff Shift Assignments"
        subtitle="Effective-dated permanent and temporary shift assignments (temporary overrides permanent for its date range)."
      >
        {canManageShifts ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-4">
            <Select
              label="Staff Member *"
              value={assignForm.staffId}
              onChange={(e) => setAssignForm((f) => ({ ...f, staffId: e.target.value }))}
              options={[
                { value: '', label: 'Select staff...' },
                ...(staffLookupQuery.data?.staff || []).map((s) => ({ value: s.dbId || s.id, label: `${s.name} (${s.staffCode || s.id})` })),
              ]}
            />
            <Select
              label="Shift *"
              value={assignForm.shiftId}
              onChange={(e) => setAssignForm((f) => ({ ...f, shiftId: e.target.value }))}
              options={[
                { value: '', label: 'Select shift...' },
                ...shifts.filter((s) => s.isActive).map((s) => ({ value: s.id, label: `${s.name} (${s.startTime}–${s.endTime})` })),
              ]}
            />
            <Select
              label="Assignment Type *"
              value={assignForm.assignmentType}
              onChange={(e) => setAssignForm((f) => ({ ...f, assignmentType: e.target.value }))}
              options={[
                { value: 'permanent', label: 'Permanent' },
                { value: 'temporary', label: 'Temporary Override' },
              ]}
            />
            <Input
              label="Effective From *"
              type="date"
              value={assignForm.effectiveFrom}
              onChange={(e) => setAssignForm((f) => ({ ...f, effectiveFrom: e.target.value }))}
            />
            <Input
              label={assignForm.assignmentType === 'temporary' ? 'Effective To *' : 'Effective To (Optional)'}
              type="date"
              value={assignForm.effectiveTo}
              onChange={(e) => setAssignForm((f) => ({ ...f, effectiveTo: e.target.value }))}
            />
            <Input
              label="Reason (Optional)"
              placeholder="e.g., Onboarding or cover shift"
              value={assignForm.reason}
              onChange={(e) => setAssignForm((f) => ({ ...f, reason: e.target.value }))}
            />
            <div className="sm:col-span-2 lg:col-span-3">
              <Button
                size="sm"
                variant="primary"
                loading={assignShiftMutation.isPending}
                disabled={!assignForm.staffId || !assignForm.shiftId || !assignForm.effectiveFrom || (assignForm.assignmentType === 'temporary' && !assignForm.effectiveTo)}
                onClick={() => assignShiftMutation.mutate({
                  ...assignForm,
                  effectiveTo: assignForm.effectiveTo || null,
                })}
              >
                Assign Shift
              </Button>
            </div>
          </div>
        ) : null}
        <DataTable
          columns={[
            { key: 'staff', label: 'Staff', render: (a) => <span className="text-xs font-medium text-slate-900">{a.staffName} ({a.staffCode})</span> },
            { key: 'shift', label: 'Shift', render: (a) => <span className="text-xs">{a.shiftName} ({a.startTime}–{a.endTime})</span> },
            { key: 'type', label: 'Type', render: (a) => <StatusBadge label={a.assignmentType} tone={a.assignmentType === 'temporary' ? 'warning' : 'info'} /> },
            { key: 'dates', label: 'Effective Window', render: (a) => <span className="font-mono text-xs">{a.effectiveFrom} → {a.effectiveTo || 'Open'}</span> },
            {
              key: 'actions',
              label: 'Action',
              render: (a) => canManageShifts && a.isActive ? (
                <Button size="xs" variant="outline" loading={deactivateAssignmentMutation.isPending} onClick={() => deactivateAssignmentMutation.mutate({ assignmentId: a.id })}>
                  Deactivate
                </Button>
              ) : null,
            },
          ]}
          rows={assignmentsQuery.data?.assignments || []}
          loading={assignmentsQuery.isLoading}
          emptyTitle="No staff shift assignments yet"
          keyField="id"
        />
      </Card>

      <Card title="Shift Assignment Audit History" subtitle="Append-only audit trail of shift assignments and changes">
        <DataTable
          columns={[
            { key: 'staff', label: 'Staff', render: (e) => <span className="text-xs font-medium">{e.staff_name} ({e.staff_code})</span> },
            { key: 'shift', label: 'Shift', render: (e) => <span className="text-xs">{e.shift_name} ({e.assignment_type})</span> },
            { key: 'action', label: 'Action', render: (e) => <StatusBadge label={e.action} tone={e.action === 'created' ? 'success' : 'warning'} /> },
            { key: 'dates', label: 'Dates', render: (e) => <span className="font-mono text-xs">{String(e.effective_from || '').slice(0, 10)} → {e.effective_to ? String(e.effective_to).slice(0, 10) : 'Open'}</span> },
            { key: 'actor', label: 'Actor / Reason', render: (e) => <span className="text-xs">{e.actor}{e.reason ? ` · ${e.reason}` : ''}</span> },
          ]}
          rows={auditQuery.data?.events || []}
          loading={auditQuery.isLoading}
          emptyTitle="No shift audit events recorded yet"
          keyField="id"
        />
      </Card>
    </div>
  );
}
