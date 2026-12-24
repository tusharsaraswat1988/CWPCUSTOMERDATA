/**
 * Staff Tracking & Intelligence Module (Admin Portal)
 *
 * Sections:
 *   A. Live Tracking — KPI cards, map, filters, staff list, detail drawer, on-demand ping
 *   B. Movement History — route polyline, breadcrumbs, stoppages, GPS gaps (never fabricated)
 *   C. Activity Timeline — unified operational + location timeline (device GPS != customer coords)
 *   D. Alerts & Exceptions — actionable alerts with supervisor acknowledgement
 *   E. Tracking Configuration — Super Admin editable thresholds stored in app_settings
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDate, formatIstDateTime } from '../lib/apiClient';
import {
  Button,
  Card,
  Drawer,
  ErrorState,
  Input,
  KpiCard,
  Select,
  StatusBadge,
  Tabs,
  useToast,
} from '../components/ui';
import { TrackingMap } from '../components/TrackingMap';

const TRACKING_TABS = [
  { id: 'live', label: 'Live Tracking', icon: 'pin_drop' },
  { id: 'history', label: 'Movement History', icon: 'alt_route' },
  { id: 'timeline', label: 'Activity Timeline', icon: 'history' },
  { id: 'alerts', label: 'Alerts & Exceptions', icon: 'warning' },
  { id: 'config', label: 'Configuration', icon: 'tune' },
];

function formatCoordPair(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return 'Unavailable';
  return `${nLat.toFixed(5)}, ${nLng.toFixed(5)}`;
}

function asArray(val) {
  return Array.isArray(val) ? val : [];
}

const DISPLAY_STATUS_META = {
  live: { label: 'Live', tone: 'success' },
  recent: { label: 'Recently Updated', tone: 'info' },
  stopped: { label: 'Stationary / Stopped', tone: 'warning' },
  stale: { label: 'Stale', tone: 'neutral' },
  poor_accuracy: { label: 'GPS Accuracy Poor', tone: 'warning' },
  permission_denied: { label: 'Permission Denied', tone: 'danger' },
  offline: { label: 'Offline', tone: 'neutral' },
  unavailable: { label: 'Location Unavailable', tone: 'neutral' },
};

function StatusChip({ status }) {
  const meta = DISPLAY_STATUS_META[status] || { label: String(status || 'Unknown'), tone: 'neutral' };
  return <StatusBadge label={meta.label} tone={meta.tone} />;
}

export default function StaffTrackingPage() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [tab, setTab] = useState('live');
  const [date, setDate] = useState(() => formatIstDate());
  const [search, setSearch] = useState('');
  const [filterBu, setFilterBu] = useState('');
  const [filterCity, setFilterCity] = useState('');
  const [filterZone, setFilterZone] = useState('');
  const [filterTeam, setFilterTeam] = useState('');
  const [selectedStaff, setSelectedStaff] = useState(null);
  const [historyStaffId, setHistoryStaffId] = useState('');
  const [timelineStaffId, setTimelineStaffId] = useState('');
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [mapCenter, setMapCenter] = useState(null);
  const [alertsActiveOnly, setAlertsActiveOnly] = useState(true);
  const [configDraft, setConfigDraft] = useState(null);

  const liveQuery = useQuery({
    queryKey: ['tracking-live', date, filterBu, filterCity, filterZone, filterTeam, search],
    queryFn: () => {
      const qs = new URLSearchParams({ date });
      if (filterBu) qs.set('businessUnitId', filterBu);
      if (filterCity) qs.set('cityId', filterCity);
      if (filterZone) qs.set('zoneId', filterZone);
      if (filterTeam) qs.set('team', filterTeam);
      if (search.trim()) qs.set('search', search.trim());
      return restRequest(`/api/v1/tracking/live?${qs.toString()}`);
    },
    refetchInterval: tab === 'live' ? 30_000 : false,
  });

  const staffList = asArray(liveQuery.data?.staff);
  const kpis = {
    totalStaffCount: 0,
    activeStaffCount: 0,
    movingCount: 0,
    stationaryCount: 0,
    noRecentLocationCount: 0,
    activeAlertCount: 0,
    ...(liveQuery.data?.kpis && typeof liveQuery.data.kpis === 'object' ? liveQuery.data.kpis : {}),
  };
  const liveStoppages = asArray(liveQuery.data?.stoppages);

  const filterOptions = useMemo(() => {
    const bus = new Map();
    const cities = new Map();
    const zones = new Map();
    const teams = new Set();
    for (const s of staffList) {
      if (!s) continue;
      if (s.businessUnitId) bus.set(s.businessUnitId, s.businessUnitName || s.businessUnitId);
      if (s.cityId) cities.set(s.cityId, s.cityName || s.cityId);
      if (s.zoneId) zones.set(s.zoneId, s.zoneName || s.zoneId);
      if (s.teamName) teams.add(s.teamName);
    }
    return {
      bus: Array.from(bus.entries()),
      cities: Array.from(cities.entries()),
      zones: Array.from(zones.entries()),
      teams: Array.from(teams),
    };
  }, [staffList]);

  const historyQuery = useQuery({
    queryKey: ['tracking-history', historyStaffId, date],
    queryFn: () => restRequest(`/api/v1/tracking/staff/${encodeURIComponent(historyStaffId)}/history?date=${encodeURIComponent(date)}`),
    enabled: Boolean(historyStaffId && tab === 'history'),
  });

  const timelineQuery = useQuery({
    queryKey: ['tracking-timeline', timelineStaffId, date],
    queryFn: () => restRequest(`/api/v1/tracking/staff/${encodeURIComponent(timelineStaffId)}/timeline?date=${encodeURIComponent(date)}`),
    enabled: Boolean(timelineStaffId && tab === 'timeline'),
  });

  const alertsQuery = useQuery({
    queryKey: ['tracking-alerts', date, alertsActiveOnly],
    queryFn: () => restRequest(`/api/v1/tracking/alerts?date=${encodeURIComponent(date)}&activeOnly=${alertsActiveOnly}`),
    enabled: tab === 'alerts',
  });

  const pingsQuery = useQuery({
    queryKey: ['tracking-pings', selectedStaff?.staffId],
    queryFn: () => restRequest(`/api/v1/tracking/staff/${encodeURIComponent(selectedStaff.staffId)}/pings`),
    enabled: Boolean(selectedStaff?.staffId),
    refetchInterval: selectedStaff?.staffId ? 10_000 : false,
  });

  const configQuery = useQuery({
    queryKey: ['tracking-config'],
    queryFn: () => restRequest('/api/v1/tracking/config'),
    enabled: tab === 'config',
  });

  useEffect(() => {
    if (configQuery.data?.config && typeof configQuery.data.config === 'object') {
      setConfigDraft(configQuery.data.config);
    }
  }, [configQuery.data]);

  const pingMutation = useMutation({
    mutationFn: (staffId) => restRequest(`/api/v1/tracking/staff/${encodeURIComponent(staffId)}/ping`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Fresh location ping requested. Waiting for staff device response.');
      queryClient.invalidateQueries({ queryKey: ['tracking-pings'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to send location ping'),
  });

  const ackMutation = useMutation({
    mutationFn: (eventId) => restRequest(`/api/v1/tracking/alerts/${encodeURIComponent(eventId)}/acknowledge`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Alert acknowledged.');
      queryClient.invalidateQueries({ queryKey: ['tracking-alerts'] });
      queryClient.invalidateQueries({ queryKey: ['tracking-live'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to acknowledge alert'),
  });

  const saveConfigMutation = useMutation({
    mutationFn: (cfg) => restRequest('/api/v1/tracking/config', { method: 'PUT', body: { config: cfg } }),
    onSuccess: () => {
      toast.success('Tracking configuration saved.');
      queryClient.invalidateQueries({ queryKey: ['tracking-config'] });
      queryClient.invalidateQueries({ queryKey: ['tracking-live'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save configuration'),
  });

  const openStaffHistory = (staffId) => {
    setHistoryStaffId(staffId);
    setSelectedPoint(null);
    setTab('history');
  };

  const openStaffTimeline = (staffId) => {
    setTimelineStaffId(staffId);
    setTab('timeline');
  };

  const tabs = useMemo(
    () =>
      TRACKING_TABS.map((item) =>
        item.id === 'alerts'
          ? { ...item, badge: kpis.activeAlertCount > 0 ? kpis.activeAlertCount : undefined }
          : item
      ),
    [kpis.activeAlertCount]
  );

  const historyBreadcrumbs = asArray(historyQuery.data?.breadcrumbs);
  const historyStoppages = asArray(historyQuery.data?.stoppages);
  const historyJobDestinations = asArray(historyQuery.data?.jobDestinations);
  const historyGaps = asArray(historyQuery.data?.gaps);
  const timelineEvents = asArray(timelineQuery.data?.events);
  const alertList = asArray(alertsQuery.data?.alerts);
  const pingList = asArray(pingsQuery.data?.pings);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          tabs={tabs}
          activeId={tab}
          onChange={setTab}
          ariaLabel="Staff Tracking sections"
        />
        <div className="flex items-center gap-2">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
          <Button
            size="sm"
            variant="secondary"
            icon="refresh"
            onClick={() => queryClient.invalidateQueries({ queryKey: ['tracking-live'] })}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard label="Total Staff" value={kpis.totalStaffCount ?? 0} icon="groups" tone="blue" />
        <KpiCard label="Currently Active" value={kpis.activeStaffCount ?? 0} icon="verified_user" tone="emerald" />
        <KpiCard label="Moving" value={kpis.movingCount ?? 0} icon="directions_car" tone="blue" />
        <KpiCard label="Stationary" value={kpis.stationaryCount ?? 0} icon="pause_circle" tone="amber" />
        <KpiCard label="No Recent Location" value={kpis.noRecentLocationCount ?? 0} icon="cloud_off" tone="cyan" />
        <KpiCard label="Active Alerts" value={kpis.activeAlertCount ?? 0} icon="warning" tone={kpis.activeAlertCount > 0 ? 'rose' : 'cyan'} />
      </div>

      {/* A. LIVE TRACKING */}
      {tab === 'live' && (
        <div className="space-y-4">
          {liveQuery.isError && (
            <Card>
              <ErrorState
                title="Failed to load live tracking data"
                error={liveQuery.error}
                onRetry={() => liveQuery.refetch()}
              />
            </Card>
          )}
          <Card>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <Input
                placeholder="Search staff name, code, route..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Select
                value={filterBu}
                onChange={(e) => setFilterBu(e.target.value)}
                options={[{ value: '', label: 'All Business Units' }, ...filterOptions.bus.map(([v, l]) => ({ value: v, label: l }))]}
              />
              <Select
                value={filterCity}
                onChange={(e) => setFilterCity(e.target.value)}
                options={[{ value: '', label: 'All Cities' }, ...filterOptions.cities.map(([v, l]) => ({ value: v, label: l }))]}
              />
              <Select
                value={filterZone}
                onChange={(e) => setFilterZone(e.target.value)}
                options={[{ value: '', label: 'All Zones' }, ...filterOptions.zones.map(([v, l]) => ({ value: v, label: l }))]}
              />
              <Select
                value={filterTeam}
                onChange={(e) => setFilterTeam(e.target.value)}
                options={[{ value: '', label: 'All Teams' }, ...filterOptions.teams.map((t) => ({ value: t, label: t }))]}
              />
            </div>
          </Card>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2">
              <TrackingMap
                staffMarkers={staffList}
                stoppages={liveStoppages}
                selectedStaffId={selectedStaff?.staffId}
                centerTarget={mapCenter}
                onSelectStaff={(st) => setSelectedStaff(st)}
                heightClass="h-[520px]"
              />
            </div>

            <Card title={`Staff (${staffList.length})`} subtitle="Click a staff member for details & actions">
              <div className="space-y-2 max-h-[450px] overflow-y-auto pr-1">
                {liveQuery.isLoading && <p className="text-xs text-slate-500">Loading tracking status...</p>}
                {!liveQuery.isLoading && staffList.length === 0 && (
                  <p className="text-xs text-slate-500">No authorized staff match your filters.</p>
                )}
                {staffList.map((st) => (
                  <button
                    key={st.staffId}
                    type="button"
                    onClick={() => {
                      setSelectedStaff(st);
                      if (Number.isFinite(Number(st.latitude)) && Number.isFinite(Number(st.longitude))) {
                        setMapCenter({ lat: Number(st.latitude), lng: Number(st.longitude), zoom: 15 });
                      }
                    }}
                    className={`w-full text-left p-2.5 rounded-xl border transition-colors ${
                      selectedStaff?.staffId === st.staffId
                        ? 'border-sky-500 bg-sky-50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{st.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {st.staffCode}{st.routeName ? ` · ${st.routeName}` : ''}
                        </div>
                      </div>
                      <StatusChip status={st.displayStatus} />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-600">
                      <span>{st.lastSeenAt ? formatIstDateTime(st.lastSeenAt) : 'No GPS fix yet'}</span>
                      <span>{st.todayDistanceKm || 0} km</span>
                    </div>
                  </button>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* B. MOVEMENT HISTORY */}
      {tab === 'history' && (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Staff Member"
                value={historyStaffId}
                onChange={(e) => { setHistoryStaffId(e.target.value); setSelectedPoint(null); }}
                options={[
                  { value: '', label: 'Select staff member...' },
                  ...staffList.map((s) => ({ value: s.staffId, label: `${s.name} (${s.staffCode})` })),
                ]}
              />
              <div className="flex items-end gap-2 text-xs text-slate-600">
                {historyQuery.data && (
                  <>
                    <span className="px-2.5 py-1.5 rounded-lg bg-slate-100">Points: <strong>{historyQuery.data.breadcrumbCount ?? historyBreadcrumbs.length}</strong></span>
                    <span className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-800">Moving: <strong>{historyQuery.data.movingMinutes ?? 0} min</strong></span>
                    <span className="px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800">Stationary: <strong>{historyQuery.data.stationaryMinutes ?? 0} min</strong></span>
                    <span className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-800">GPS Gaps: <strong>{historyGaps.length}</strong></span>
                  </>
                )}
              </div>
            </div>
          </Card>

          {!historyStaffId ? (
            <Card><p className="text-xs text-slate-500">Select a staff member to inspect movement history, stoppages, and GPS gaps.</p></Card>
          ) : historyQuery.isLoading ? (
            <Card><p className="text-xs text-slate-500">Loading movement history...</p></Card>
          ) : historyQuery.isError ? (
            <Card>
              <ErrorState
                title="Failed to load movement history"
                error={historyQuery.error}
                onRetry={() => historyQuery.refetch()}
              />
            </Card>
          ) : (
            <div className="space-y-4">
              <TrackingMap
                breadcrumbs={historyBreadcrumbs}
                stoppages={historyStoppages}
                jobDestinations={historyJobDestinations}
                gaps={historyGaps}
                onSelectPoint={setSelectedPoint}
                centerTarget={
                  historyBreadcrumbs[0] &&
                  Number.isFinite(Number(historyBreadcrumbs[0].lat)) &&
                  Number.isFinite(Number(historyBreadcrumbs[0].lng))
                    ? { lat: Number(historyBreadcrumbs[0].lat), lng: Number(historyBreadcrumbs[0].lng), zoom: 14 }
                    : null
                }
                heightClass="h-[440px]"
              />
              {selectedPoint && (
                <Card title="Selected Breadcrumb Point">
                  <div className="text-xs text-slate-700 grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>Time: <strong>{selectedPoint.time ? formatIstDateTime(selectedPoint.time) : '—'}</strong></div>
                    <div>Coords: <strong>{formatCoordPair(selectedPoint.lat, selectedPoint.lng)}</strong></div>
                    <div>Accuracy: <strong>{selectedPoint.accuracy != null ? `±${selectedPoint.accuracy}m` : '—'}</strong></div>
                    <div>Trigger: <strong>{selectedPoint.trigger || '—'}</strong></div>
                  </div>
                </Card>
              )}
              {historyGaps.length > 0 && (
                <Card title="Detected GPS Gaps" subtitle="No movement is fabricated across gaps">
                  <div className="space-y-1.5 text-xs">
                    {historyGaps.map((g, i) => (
                      <div key={i} className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-900">
                        Gap of <strong>{g.durationMinutes ?? 0} min</strong> from {g.fromTime ? formatIstDateTime(g.fromTime) : '—'} to {g.toTime ? formatIstDateTime(g.toTime) : '—'}
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          )}
        </div>
      )}

      {/* C. ACTIVITY TIMELINE */}
      {tab === 'timeline' && (
        <div className="space-y-4">
          <Card>
            <Select
              label="Staff Member"
              value={timelineStaffId}
              onChange={(e) => setTimelineStaffId(e.target.value)}
              options={[
                { value: '', label: 'Select staff member...' },
                ...staffList.map((s) => ({ value: s.staffId, label: `${s.name} (${s.staffCode})` })),
              ]}
            />
          </Card>

          <Card title="Chronological Activity Timeline" subtitle="Actual device GPS is shown separately from customer address coordinates">
            {!timelineStaffId ? (
              <p className="text-xs text-slate-500">Select a staff member to view their activity timeline.</p>
            ) : timelineQuery.isLoading ? (
              <p className="text-xs text-slate-500">Loading timeline...</p>
            ) : timelineQuery.isError ? (
              <ErrorState
                title="Failed to load activity timeline"
                error={timelineQuery.error}
                onRetry={() => timelineQuery.refetch()}
              />
            ) : timelineEvents.length === 0 ? (
              <p className="text-xs text-slate-500">No tracking or job activity recorded for this date.</p>
            ) : (
              <div className="space-y-2.5">
                {timelineEvents.map((ev) => (
                  <div key={ev.id} className="p-3 rounded-xl border border-slate-200 bg-white flex flex-col gap-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold text-slate-900">{ev.title}</div>
                      <div className="flex items-center gap-2">
                        <StatusBadge label={ev.status || ev.eventType || 'event'} tone={ev.severity === 'warning' ? 'warning' : 'info'} />
                        <span className="text-[11px] text-slate-500">{ev.time ? formatIstDateTime(ev.time) : '—'}</span>
                      </div>
                    </div>
                    {ev.details && <div className="text-xs text-slate-600">{ev.details}</div>}
                    <div className="flex flex-wrap gap-3 text-[11px] text-slate-500 pt-1">
                      <span>Source: <strong>{ev.source || 'system'}</strong></span>
                      <span>
                        Device GPS: <strong>{ev.actualLocation ? formatCoordPair(ev.actualLocation.lat, ev.actualLocation.lng) : 'Unavailable'}</strong>
                        {ev.accuracyMeters != null && Number.isFinite(Number(ev.accuracyMeters)) ? ` (±${Math.round(Number(ev.accuracyMeters))}m)` : ''}
                      </span>
                      {ev.customerLocation && (
                        <span>Customer Pin: <strong>{formatCoordPair(ev.customerLocation.lat, ev.customerLocation.lng)}</strong></span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* D. ALERTS & EXCEPTIONS */}
      {tab === 'alerts' && (
        <Card
          title="Operational Alerts & Exceptions"
          subtitle="GPS anomalies are informational operational signals, not automatic proof of misconduct"
          actions={
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={alertsActiveOnly}
                onChange={(e) => setAlertsActiveOnly(e.target.checked)}
              />
              Active & unacknowledged only
            </label>
          }
        >
          {alertsQuery.isLoading ? (
            <p className="text-xs text-slate-500">Loading alerts...</p>
          ) : alertsQuery.isError ? (
            <ErrorState
              title="Failed to load tracking alerts"
              error={alertsQuery.error}
              onRetry={() => alertsQuery.refetch()}
            />
          ) : alertList.length === 0 ? (
            <p className="text-xs text-slate-500">No tracking alerts for this filter.</p>
          ) : (
            <div className="space-y-2">
              {alertList.map((al) => (
                <div key={al.id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <StatusBadge label={al.severity || 'info'} tone={al.severity === 'warning' || al.severity === 'high' ? 'warning' : 'info'} />
                      <span className="text-xs font-bold text-slate-900">{al.title}</span>
                    </div>
                    <div className="text-xs text-slate-700">{al.staffName} ({al.staffCode}) — {al.details}</div>
                    <div className="text-[11px] text-slate-500">
                      Triggered: {al.occurredAt ? formatIstDateTime(al.occurredAt) : '—'}
                      {al.acknowledgedAt ? ` · Acknowledged by ${al.acknowledgedBy || 'admin'} at ${formatIstDateTime(al.acknowledgedAt)}` : ''}
                    </div>
                  </div>
                  {!al.acknowledgedAt && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={ackMutation.isPending}
                      onClick={() => ackMutation.mutate(al.id)}
                    >
                      Acknowledge
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* E. TRACKING CONFIGURATION */}
      {tab === 'config' && (
        <Card
          title="Tracking Configuration"
          subtitle={configQuery.data?.canEdit ? 'Super Admin configuration saved in app_settings' : 'Read-only view (Super Admin required to modify)'}
        >
          {configQuery.isLoading ? (
            <p className="text-xs text-slate-500">Loading configuration...</p>
          ) : configQuery.isError ? (
            <ErrorState
              title="Failed to load tracking configuration"
              error={configQuery.error}
              onRetry={() => configQuery.refetch()}
            />
          ) : !configDraft ? (
            <p className="text-xs text-slate-500">No tracking configuration returned.</p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <Input label="Work Hour Start (IST)" type="number" value={configDraft.workHourStartIst ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, workHourStartIst: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="Work Hour End (IST)" type="number" value={configDraft.workHourEndIst ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, workHourEndIst: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="Heartbeat Interval (sec)" type="number" value={configDraft.heartbeatIntervalSec ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, heartbeatIntervalSec: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="Min Acceptable Accuracy (m)" type="number" value={configDraft.minAcceptableAccuracyMeters ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, minAcceptableAccuracyMeters: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="Stoppage Threshold (min)" type="number" value={configDraft.stoppageThresholdMinutes ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, stoppageThresholdMinutes: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="Stoppage Radius (m)" type="number" value={configDraft.stoppageRadiusMeters ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, stoppageRadiusMeters: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="Route Deviation Threshold (m)" type="number" value={configDraft.routeDeviationMeters ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, routeDeviationMeters: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="Job Arrival Radius (m)" type="number" value={configDraft.jobArrivalRadiusMeters ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, jobArrivalRadiusMeters: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="Job Departure Radius (m)" type="number" value={configDraft.jobDepartureRadiusMeters ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, jobDepartureRadiusMeters: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="GPS Gap Threshold (min)" type="number" value={configDraft.gpsGapMinutes ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, gpsGapMinutes: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
                <Input label="Data Retention (days)" type="number" value={configDraft.dataRetentionDays ?? ''} onChange={(e) => setConfigDraft({ ...configDraft, dataRetentionDays: Number(e.target.value) })} disabled={!configQuery.data?.canEdit} />
              </div>
              {configQuery.data?.canEdit && (
                <div className="flex justify-end">
                  <Button
                    variant="primary"
                    loading={saveConfigMutation.isPending}
                    onClick={() => saveConfigMutation.mutate(configDraft)}
                  >
                    Save Configuration
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {/* STAFF TRACKING DETAIL DRAWER */}
      <Drawer
        open={Boolean(selectedStaff)}
        onClose={() => setSelectedStaff(null)}
        title={selectedStaff ? `${selectedStaff.name} (${selectedStaff.staffCode})` : ''}
        subtitle={selectedStaff ? `${selectedStaff.teamName || 'Field Staff'}${selectedStaff.supervisorName ? ` · Supervisor: ${selectedStaff.supervisorName}` : ''}` : ''}
      >
        {selectedStaff && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <StatusChip status={selectedStaff.displayStatus} />
              <span className="text-slate-500">Last update: {selectedStaff.lastSeenAt ? formatIstDateTime(selectedStaff.lastSeenAt) : 'Never'}</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div>Coordinates: <strong>{formatCoordPair(selectedStaff.latitude, selectedStaff.longitude)}</strong></div>
              <div>Accuracy: <strong>{selectedStaff.accuracy != null && Number.isFinite(Number(selectedStaff.accuracy)) ? `±${Math.round(Number(selectedStaff.accuracy))}m (${selectedStaff.accuracyTier || 'unknown'})` : '—'}</strong></div>
              <div>Today's Distance: <strong>{selectedStaff.todayDistanceKm || 0} km</strong></div>
              <div>Stoppages: <strong>{selectedStaff.stoppageCount || 0}</strong></div>
              <div>Jobs Assigned: <strong>{selectedStaff.analytics?.jobsAssignedCount || 0}</strong></div>
              <div>Jobs Completed: <strong>{selectedStaff.analytics?.jobsCompletedCount || 0}</strong></div>
              <div>Pending Jobs: <strong>{selectedStaff.pendingJobsCount || 0}</strong></div>
              <div>Network: <strong>{selectedStaff.networkType || selectedStaff.connectivityStatus || '—'}</strong></div>
              <div>Battery: <strong>{selectedStaff.batteryLevel != null && Number.isFinite(Number(selectedStaff.batteryLevel)) ? `${Math.round(Number(selectedStaff.batteryLevel))}%` : '—'}</strong></div>
              <div>App Version: <strong>{selectedStaff.appVersion || '—'}</strong></div>
              <div>Check-In: <strong>{selectedStaff.checkInAt ? formatIstDateTime(selectedStaff.checkInAt) : 'Not yet'}</strong></div>
              <div>Check-Out: <strong>{selectedStaff.checkOutAt ? formatIstDateTime(selectedStaff.checkOutAt) : 'Not yet'}</strong></div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                icon="pin_drop"
                loading={pingMutation.isPending}
                onClick={() => pingMutation.mutate(selectedStaff.staffId)}
              >
                Request Current Location
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="alt_route"
                onClick={() => { openStaffHistory(selectedStaff.staffId); setSelectedStaff(null); }}
              >
                Movement History
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="history"
                onClick={() => { openStaffTimeline(selectedStaff.staffId); setSelectedStaff(null); }}
              >
                Activity Timeline
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="warning"
                onClick={() => { setTab('alerts'); setSelectedStaff(null); }}
              >
                View Alerts
              </Button>
            </div>

            <div className="space-y-1.5">
              <div className="font-bold text-slate-800">Recent Location Ping Requests</div>
              {pingsQuery.isError ? (
                <p className="text-rose-600">Unable to load ping history. Please retry.</p>
              ) : pingList.length === 0 ? (
                <p className="text-slate-500">No recent location requests.</p>
              ) : (
                pingList.slice(0, 5).map((p) => (
                  <div key={p.id} className="p-2 rounded-lg border border-slate-200 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-800">{p.requestedAt ? formatIstDateTime(p.requestedAt) : '—'}</div>
                      {p.status === 'fulfilled' && p.latitude != null && (
                        <div className="text-[11px] text-slate-500">
                          {formatCoordPair(p.latitude, p.longitude)} (±{p.accuracy ?? '—'}m)
                        </div>
                      )}
                    </div>
                    <StatusBadge
                      label={p.status || 'unknown'}
                      tone={p.status === 'fulfilled' ? 'success' : p.status === 'pending' ? 'warning' : 'neutral'}
                    />
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
