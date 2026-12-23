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
    graceLateMinutes: '15',
    earlyDepartureMinutes: '15',
    halfDayHours: '4',
    fullDayHours: '8',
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
      const qStr = qs.toString();
      return restRequest(`/api/v1/workforce/shifts${qStr ? `?${qStr}` : ''}`);
    },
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
                <span className="font-mono text-xs text-slate-700">
                  {s.startTime} – {s.endTime}
                </span>
              ),
            },
            {
              key: 'rules',
              label: 'Grace / Day Hours',
              render: (s) => (
                <span className="text-xs text-slate-600">
                  Grace {s.graceLateMinutes}m · Half {s.halfDayHours}h / Full {s.fullDayHours}h
                </span>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              render: (s) => (
                <StatusBadge label={s.isActive ? 'Active' : 'Inactive'} tone={s.isActive ? 'success' : 'neutral'} dot />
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
                  graceLateMinutes: Number(shiftForm.graceLateMinutes || 15),
                  earlyDepartureMinutes: Number(shiftForm.earlyDepartureMinutes || 15),
                  halfDayHours: Number(shiftForm.halfDayHours || 4),
                  fullDayHours: Number(shiftForm.fullDayHours || 8),
                });
              }}
            >
              Create Shift Definition
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
