import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  DateTimePicker,
  Dialog,
  Drawer,
  Input,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../components/ui';

function isExpiredConfig(row) {
  if (!row?.effective_until) return false;
  const t = new Date(row.effective_until).getTime();
  return Number.isFinite(t) && t < Date.now();
}

function GeofenceSvgPreview({ latitude, longitude, radiusMeters, name }) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  const rad = Number(radiusMeters);
  const valid = Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);
  const circleR = Number.isFinite(rad) && rad > 0 ? Math.min(64, Math.max(20, Math.round(Math.log10(rad + 10) * 18))) : 32;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center justify-between text-xs font-medium text-slate-600 mb-2">
        <span>Local Coordinate &amp; Radius Preview</span>
        <span className="text-[11px] text-slate-500">Preview only · Server authoritative</span>
      </div>
      <div className="flex items-center gap-4">
        <svg width="160" height="120" viewBox="0 0 160 120" className="rounded-lg border border-slate-200 bg-white shrink-0" role="img" aria-label="Geofence radius preview">
          <defs>
            <pattern id="gfGrid" width="16" height="16" patternUnits="userSpaceOnUse">
              <path d="M 16 0 L 0 0 0 16" fill="none" stroke="#f1f5f9" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="160" height="120" fill="url(#gfGrid)" />
          {valid ? (
            <>
              <circle cx="80" cy="60" r={circleR} fill="rgba(16, 185, 129, 0.14)" stroke="#059669" strokeWidth="1.5" strokeDasharray="4 2" />
              <circle cx="80" cy="60" r="4.5" fill="#059669" stroke="#ffffff" strokeWidth="1.5" />
            </>
          ) : (
            <text x="80" y="64" textAnchor="middle" fontSize="10" fill="#94a3b8">
              Enter valid coords
            </text>
          )}
        </svg>
        <div className="text-xs space-y-1 text-slate-700 min-w-0">
          <div className="font-semibold text-slate-900 truncate">{name || 'Unnamed Geofence'}</div>
          <div>Center: {valid ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : '—'}</div>
          <div>Radius: {Number.isFinite(rad) && rad > 0 ? `${rad} m` : '—'}</div>
        </div>
      </div>
    </div>
  );
}

export default function GeofenceConfigTab() {
  const { hasPermission } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const canManage = hasPermission(['ops.attendance.manage']);

  const [search, setSearch] = useState('');
  const [filterBu, setFilterBu] = useState('');
  const [filterCity, setFilterCity] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editingRow, setEditingRow] = useState(null);
  const [detailRowId, setDetailRowId] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusReason, setStatusReason] = useState('');

  const [formState, setFormState] = useState({
    name: '',
    siteLabel: '',
    businessUnitId: '',
    cityId: '',
    zoneId: '',
    latitude: '',
    longitude: '',
    radiusMeters: '100',
    maxAccuracyMeters: '100',
    appliesToCheckin: true,
    appliesToCheckout: true,
    effectiveFrom: '',
    effectiveUntil: '',
    reason: '',
  });
  const [formError, setFormError] = useState('');

  const buQuery = useQuery({
    queryKey: ['org-business-units'],
    queryFn: () => restRequest('/api/v1/org/business-units'),
    staleTime: 120_000,
  });

  const citiesQuery = useQuery({
    queryKey: ['org-cities', formState.businessUnitId || filterBu],
    queryFn: () => restRequest('/api/v1/org/cities'),
    staleTime: 120_000,
  });

  const zonesQuery = useQuery({
    queryKey: ['org-zones'],
    queryFn: () => restRequest('/api/v1/org/zones'),
    staleTime: 120_000,
  });

  const geofencesQuery = useQuery({
    queryKey: ['admin-geofences', filterBu, filterCity, filterStatus, search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (filterBu) qs.set('businessUnitId', filterBu);
      if (filterCity) qs.set('cityId', filterCity);
      if (filterStatus && filterStatus !== 'all') qs.set('status', filterStatus);
      if (search.trim()) qs.set('search', search.trim());
      return restRequest(`/api/v1/attendance/geofences?${qs.toString()}`);
    },
    staleTime: 30_000,
  });

  const detailQuery = useQuery({
    queryKey: ['admin-geofence-detail', detailRowId],
    queryFn: () => restRequest(`/api/v1/attendance/geofences/${encodeURIComponent(detailRowId)}`),
    enabled: Boolean(detailRowId),
  });

  const bus = buQuery.data?.businessUnits || [];
  const cities = citiesQuery.data?.cities || [];
  const zones = zonesQuery.data?.zones || [];
  const geofences = geofencesQuery.data?.geofences || [];

  const filteredFormCities = useMemo(() => {
    if (!formState.businessUnitId) return cities;
    return cities.filter((c) => !c.business_unit_id || String(c.business_unit_id) === String(formState.businessUnitId));
  }, [cities, formState.businessUnitId]);

  const filteredFormZones = useMemo(() => {
    if (!formState.cityId) return [];
    return zones.filter((z) => String(z.city_id) === String(formState.cityId));
  }, [zones, formState.cityId]);

  function openCreate() {
    setEditingRow(null);
    setFormError('');
    setFormState({
      name: '',
      siteLabel: '',
      businessUnitId: bus[0]?.id || '',
      cityId: '',
      zoneId: '',
      latitude: '',
      longitude: '',
      radiusMeters: '100',
      maxAccuracyMeters: '100',
      appliesToCheckin: true,
      appliesToCheckout: true,
      effectiveFrom: new Date().toISOString(),
      effectiveUntil: '',
      reason: '',
    });
    setFormOpen(true);
  }

  function openEdit(row) {
    setEditingRow(row);
    setFormError('');
    setFormState({
      name: row.name || '',
      siteLabel: row.site_label || '',
      businessUnitId: row.business_unit_id || '',
      cityId: row.city_id || '',
      zoneId: row.zone_id || '',
      latitude: row.latitude !== null && row.latitude !== undefined ? String(row.latitude) : '',
      longitude: row.longitude !== null && row.longitude !== undefined ? String(row.longitude) : '',
      radiusMeters: row.radius_meters ? String(row.radius_meters) : '100',
      maxAccuracyMeters: row.max_accuracy_meters ? String(row.max_accuracy_meters) : '100',
      appliesToCheckin: Boolean(row.applies_to_checkin),
      appliesToCheckout: Boolean(row.applies_to_checkout),
      effectiveFrom: row.effective_from || '',
      effectiveUntil: row.effective_until || '',
      reason: '',
    });
    setFormOpen(true);
  }

  const saveMutation = useMutation({
    mutationFn: async (payload) => {
      if (editingRow) {
        return restRequest(`/api/v1/attendance/geofences/${encodeURIComponent(editingRow.id)}`, {
          method: 'PATCH',
          body: payload,
        });
      }
      return restRequest('/api/v1/attendance/geofences', {
        method: 'POST',
        body: payload,
      });
    },
    onSuccess: () => {
      toast.success(editingRow ? 'Geofence configuration updated.' : 'Geofence configuration created.');
      setFormOpen(false);
      queryClient.invalidateQueries({ queryKey: ['admin-geofences'] });
      if (editingRow) {
        queryClient.invalidateQueries({ queryKey: ['admin-geofence-detail', editingRow.id] });
      }
    },
    onError: (err) => {
      setFormError(err?.message || 'Failed to save geofence configuration.');
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, action, reason }) => {
      return restRequest(`/api/v1/attendance/geofences/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        body: { reason: reason || undefined },
      });
    },
    onSuccess: (_, vars) => {
      toast.success(vars.action === 'activate' ? 'Geofence activated.' : 'Geofence deactivated.');
      setStatusTarget(null);
      setStatusReason('');
      queryClient.invalidateQueries({ queryKey: ['admin-geofences'] });
      queryClient.invalidateQueries({ queryKey: ['admin-geofence-detail', vars.id] });
    },
    onError: (err) => {
      toast.error(err?.message || 'Failed to update geofence status.');
    },
  });

  function handleSaveSubmit(e) {
    e.preventDefault();
    setFormError('');

    const lat = Number(formState.latitude);
    const lng = Number(formState.longitude);
    const rad = Number(formState.radiusMeters);
    const acc = Number(formState.maxAccuracyMeters);

    if (!formState.name.trim()) return setFormError('Configuration name is required.');
    if (!formState.businessUnitId) return setFormError('Business Unit is required.');
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) return setFormError('Latitude must be between -90 and +90.');
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) return setFormError('Longitude must be between -180 and +180.');
    if (lat === 0 && lng === 0) return setFormError('Coordinates (0, 0) are not valid.');
    if (!Number.isInteger(rad) || rad <= 0) return setFormError('Radius must be a positive integer in metres.');
    if (!Number.isInteger(acc) || acc <= 0) return setFormError('Max GPS accuracy must be a positive integer in metres.');
    if (!formState.reason.trim()) return setFormError('Reason is required for audit logging.');
    if (formState.effectiveUntil && formState.effectiveFrom && new Date(formState.effectiveUntil) <= new Date(formState.effectiveFrom)) {
      return setFormError('Effective Until must be after Effective From.');
    }

    saveMutation.mutate({
      name: formState.name.trim(),
      siteLabel: formState.siteLabel.trim() || null,
      businessUnitId: formState.businessUnitId,
      cityId: formState.cityId || null,
      zoneId: formState.zoneId || null,
      latitude: lat,
      longitude: lng,
      radiusMeters: rad,
      maxAccuracyMeters: acc,
      appliesToCheckin: Boolean(formState.appliesToCheckin),
      appliesToCheckout: Boolean(formState.appliesToCheckout),
      effectiveFrom: formState.effectiveFrom || undefined,
      effectiveUntil: formState.effectiveUntil || null,
      reason: formState.reason.trim(),
    });
  }

  const columns = [
    {
      key: 'name',
      label: 'Configuration',
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name}</div>
          {r.site_label ? <div className="text-xs text-slate-500">{r.site_label}</div> : null}
        </div>
      ),
    },
    {
      key: 'scope',
      label: 'Scope',
      render: (r) => {
        const parts = [r.business_unit_name, r.city_name, r.zone_name].filter(Boolean);
        return <span className="text-xs text-slate-700">{parts.join(' · ') || '—'}</span>;
      },
    },
    {
      key: 'radius_meters',
      label: 'Radius / Accuracy',
      render: (r) => (
        <div className="text-xs text-slate-700">
          <div>{r.radius_meters} m radius</div>
          <div className="text-slate-500">Max acc: {r.max_accuracy_meters} m</div>
        </div>
      ),
    },
    {
      key: 'effective',
      label: 'Effective Period',
      render: (r) => (
        <div className="text-xs text-slate-600">
          <div>From: {formatIstDateTime(r.effective_from)}</div>
          <div>Until: {r.effective_until ? formatIstDateTime(r.effective_until) : 'No expiry'}</div>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        const expired = isExpiredConfig(r);
        if (r.status === 'inactive') {
          return <StatusBadge label="Inactive" tone="neutral" />;
        }
        if (expired) {
          return <StatusBadge label="Expired" tone="warning" />;
        }
        return <StatusBadge label="Active" tone="success" dot />;
      },
    },
    {
      key: 'updated_at',
      label: 'Last Updated',
      render: (r) => (
        <div className="text-xs text-slate-600">
          <div>{formatIstDateTime(r.updated_at)}</div>
          <div className="text-slate-500">by {r.updated_by || '—'}</div>
        </div>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => setDetailRowId(r.id)}>
            View
          </Button>
          {canManage ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => openEdit(r)}>
                Edit
              </Button>
              <Button
                size="sm"
                variant={r.status === 'active' ? 'danger' : 'primary'}
                onClick={() => {
                  setStatusTarget(r);
                  setStatusReason('');
                }}
              >
                {r.status === 'active' ? 'Deactivate' : 'Activate'}
              </Button>
            </>
          ) : null}
        </div>
      ),
    },
  ];

  const detail = detailQuery.data?.geofence || null;
  const detailHistory = detailQuery.data?.history || [];

  return (
    <div className="space-y-4">
      <Card
        title="Attendance → Geofence Configuration"
        subtitle="Configure deterministic Business Unit, City, and Zone attendance geofences with GPS accuracy thresholds and immutable audit history."
        actions={
          canManage ? (
            <Button variant="primary" size="sm" onClick={openCreate}>
              New Geofence
            </Button>
          ) : null
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <Input
            label="Search"
            placeholder="Name, site, BU, city, zone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            label="Business Unit"
            value={filterBu}
            onChange={(e) => setFilterBu(e.target.value)}
            options={[
              { value: '', label: 'All Business Units' },
              ...bus.map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
          <Select
            label="City"
            value={filterCity}
            onChange={(e) => setFilterCity(e.target.value)}
            options={[
              { value: '', label: 'All Cities' },
              ...cities.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
          <Select
            label="Status"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
          />
        </div>

        <DataTable
          columns={columns}
          rows={geofences}
          loading={geofencesQuery.isLoading}
          error={geofencesQuery.isError ? geofencesQuery.error : null}
          onRetry={() => geofencesQuery.refetch()}
          emptyTitle="No geofence configurations found"
          keyField="id"
        />
      </Card>

      <Dialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingRow ? `Edit Geofence: ${editingRow.name}` : 'Create Geofence Configuration'}
        subtitle="Set center coordinates, permitted radius, GPS accuracy threshold, and organizational scope."
      >
        <form onSubmit={handleSaveSubmit} className="space-y-3">
          {formError ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {formError}
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Configuration Name *"
              placeholder="e.g. Varanasi HQ Depot"
              value={formState.name}
              onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
            />
            <Input
              label="Site / Office Label (Optional)"
              placeholder="e.g. Sigra Hub"
              value={formState.siteLabel}
              onChange={(e) => setFormState((s) => ({ ...s, siteLabel: e.target.value }))}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Business Unit *"
              value={formState.businessUnitId}
              onChange={(e) => setFormState((s) => ({ ...s, businessUnitId: e.target.value, cityId: '', zoneId: '' }))}
              options={[
                { value: '', label: 'Select Business Unit' },
                ...bus.map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
            <Select
              label="City (Optional)"
              value={formState.cityId}
              onChange={(e) => setFormState((s) => ({ ...s, cityId: e.target.value, zoneId: '' }))}
              options={[
                { value: '', label: 'All Cities in BU' },
                ...filteredFormCities.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            <Select
              label="Zone (Optional)"
              value={formState.zoneId}
              onChange={(e) => setFormState((s) => ({ ...s, zoneId: e.target.value }))}
              disabled={!formState.cityId}
              options={[
                { value: '', label: 'All Zones in City' },
                ...filteredFormZones.map((z) => ({ value: z.id, label: z.name })),
              ]}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Input
              label="Latitude *"
              type="number"
              step="any"
              placeholder="25.3176"
              value={formState.latitude}
              onChange={(e) => setFormState((s) => ({ ...s, latitude: e.target.value }))}
            />
            <Input
              label="Longitude *"
              type="number"
              step="any"
              placeholder="82.9739"
              value={formState.longitude}
              onChange={(e) => setFormState((s) => ({ ...s, longitude: e.target.value }))}
            />
            <Input
              label="Radius (m) *"
              type="number"
              min="1"
              step="1"
              value={formState.radiusMeters}
              onChange={(e) => setFormState((s) => ({ ...s, radiusMeters: e.target.value }))}
            />
            <Input
              label="Max Accuracy (m) *"
              type="number"
              min="1"
              step="1"
              value={formState.maxAccuracyMeters}
              onChange={(e) => setFormState((s) => ({ ...s, maxAccuracyMeters: e.target.value }))}
            />
          </div>

          <GeofenceSvgPreview
            latitude={formState.latitude}
            longitude={formState.longitude}
            radiusMeters={formState.radiusMeters}
            name={formState.name}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DateTimePicker
              label="Effective From (IST)"
              required
              clearable={false}
              value={formState.effectiveFrom}
              onChange={(val) => setFormState((s) => ({ ...s, effectiveFrom: val }))}
            />
            <DateTimePicker
              label="Effective Until (Optional, IST)"
              value={formState.effectiveUntil}
              onChange={(val) => setFormState((s) => ({ ...s, effectiveUntil: val }))}
            />
          </div>

          <div className="flex items-center gap-6 text-xs text-slate-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={formState.appliesToCheckin}
                onChange={(e) => setFormState((s) => ({ ...s, appliesToCheckin: e.target.checked }))}
              />
              Applies to Check-In
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={formState.appliesToCheckout}
                onChange={(e) => setFormState((s) => ({ ...s, appliesToCheckout: e.target.checked }))}
              />
              Applies to Check-Out
            </label>
          </div>

          <Textarea
            label="Reason for Configuration / Change *"
            placeholder="Describe why this geofence is being created or updated..."
            value={formState.reason}
            onChange={(e) => setFormState((s) => ({ ...s, reason: e.target.value }))}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saveMutation.isPending}>
              {editingRow ? 'Save Changes' : 'Create Geofence'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Drawer
        open={Boolean(detailRowId)}
        onClose={() => setDetailRowId(null)}
        title={detail?.name || 'Geofence Details'}
        subtitle={detail ? [detail.business_unit_name, detail.city_name, detail.zone_name].filter(Boolean).join(' · ') : ''}
      >
        {detailQuery.isLoading ? (
          <div className="text-xs text-slate-500">Loading configuration details...</div>
        ) : detail ? (
          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-2">
              <StatusBadge
                label={detail.status === 'inactive' ? 'Inactive' : isExpiredConfig(detail) ? 'Expired' : 'Active'}
                tone={detail.status === 'inactive' ? 'neutral' : isExpiredConfig(detail) ? 'warning' : 'success'}
              />
              <span className="text-slate-500">Version {detail.version}</span>
            </div>

            <GeofenceSvgPreview
              latitude={detail.latitude}
              longitude={detail.longitude}
              radiusMeters={detail.radius_meters}
              name={detail.name}
            />

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 p-3 bg-slate-50">
              <div>
                <div className="text-slate-500">Business Unit</div>
                <div className="font-semibold text-slate-900">{detail.business_unit_name || '—'}</div>
              </div>
              <div>
                <div className="text-slate-500">City / Zone</div>
                <div className="font-semibold text-slate-900">{[detail.city_name, detail.zone_name].filter(Boolean).join(' / ') || 'All in BU'}</div>
              </div>
              <div>
                <div className="text-slate-500">Radius / Max Accuracy</div>
                <div className="font-semibold text-slate-900">{detail.radius_meters} m / {detail.max_accuracy_meters} m</div>
              </div>
              <div>
                <div className="text-slate-500">Applies To</div>
                <div className="font-semibold text-slate-900">
                  {[detail.applies_to_checkin ? 'Check-In' : null, detail.applies_to_checkout ? 'Check-Out' : null].filter(Boolean).join(', ') || 'None'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Created By</div>
                <div className="font-semibold text-slate-900">{detail.created_by}</div>
              </div>
              <div>
                <div className="text-slate-500">Last Updated By</div>
                <div className="font-semibold text-slate-900">{detail.updated_by}</div>
              </div>
            </div>

            <div>
              <h4 className="font-semibold text-slate-900 mb-2">Configuration Change History</h4>
              {detailHistory.length === 0 ? (
                <div className="text-slate-500">No history events recorded.</div>
              ) : (
                <div className="space-y-2">
                  {detailHistory.map((ev) => (
                    <div key={ev.id} className="rounded-lg border border-slate-200 p-2.5 bg-white">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold uppercase text-slate-800">{ev.action} · v{ev.version}</span>
                        <span className="text-slate-500">{formatIstDateTime(ev.created_at)}</span>
                      </div>
                      <div className="text-slate-600 mt-1">Actor: {ev.actor}</div>
                      {ev.reason ? <div className="text-slate-700 mt-0.5">Reason: {ev.reason}</div> : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="text-xs text-rose-600">Unable to load geofence details.</div>
        )}
      </Drawer>

      <Dialog
        open={Boolean(statusTarget)}
        onClose={() => setStatusTarget(null)}
        title={statusTarget?.status === 'active' ? 'Deactivate Geofence' : 'Activate Geofence'}
        subtitle={statusTarget?.name || ''}
      >
        <div className="space-y-3">
          <Textarea
            label="Reason"
            placeholder="Enter reason for status change..."
            value={statusReason}
            onChange={(e) => setStatusReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setStatusTarget(null)}>
              Cancel
            </Button>
            <Button
              variant={statusTarget?.status === 'active' ? 'danger' : 'primary'}
              loading={statusMutation.isPending}
              onClick={() =>
                statusMutation.mutate({
                  id: statusTarget.id,
                  action: statusTarget.status === 'active' ? 'deactivate' : 'activate',
                  reason: statusReason.trim(),
                })
              }
            >
              Confirm {statusTarget?.status === 'active' ? 'Deactivate' : 'Activate'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
