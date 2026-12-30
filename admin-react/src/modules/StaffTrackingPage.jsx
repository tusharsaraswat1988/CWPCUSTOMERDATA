/**
 * Staff Productivity & Live Operations Dashboard (Admin Portal)
 *
 * Simplified 3-tab business-first UX:
 *   1. Live Staff   — Google Maps live view + compact staff list + real job hover popups
 *   2. Daily Route  — Chronological Google Maps polyline, GPS gap indicators, segment hover intervals,
 *                     clickable GPS points & day stoppage summary
 *   3. Stoppages    — Clean stoppage table (Customer Visit vs General Stop) with Map Focus action
 *
 * All technical tracking configuration, alerts, and diagnostics remain backend-side.
 */
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDate, formatIstDateTime } from '../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  Drawer,
  ErrorState,
  Input,
  Select,
  StatusBadge,
  Tabs,
  useToast,
} from '../components/ui';
import { formatBusinessStatus } from '../lib/businessLanguage';
import { TrackingMap } from '../components/TrackingMap';

const BUSINESS_TABS = [
  { id: 'live', label: 'Live Staff', icon: 'pin_drop' },
  { id: 'route', label: 'Daily Route', icon: 'alt_route' },
  { id: 'stoppages', label: 'Stoppages', icon: 'pause_circle' },
];

const WORK_STATUS_META = {
  working: { label: 'Working', tone: 'success' },
  on_the_way: { label: 'On the Way', tone: 'info' },
  job_completed: { label: 'Job Completed', tone: 'cyan' },
  not_started: { label: 'Not Started', tone: 'warning' },
  location_unavailable: { label: 'Location Unavailable', tone: 'neutral' },
};

function WorkStatusBadge({ status, label }) {
  const meta = WORK_STATUS_META[status] || { label: label || 'Not Started', tone: 'neutral' };
  return <StatusBadge label={label || meta.label} tone={meta.tone} dot />;
}

function getLocationFreshnessMeta(st) {
  const hasCoords =
    st?.latitude != null &&
    st?.longitude != null &&
    Number.isFinite(Number(st.latitude)) &&
    Number.isFinite(Number(st.longitude));
  if (!hasCoords) {
    return { label: 'Location unavailable', tone: 'neutral', ageText: null };
  }
  const src = String(st.locationSource || '').toLowerCase();
  const ts = st.lastSeenAt ? Date.parse(st.lastSeenAt) : NaN;
  const ageMin = Number.isFinite(ts) ? Math.max(0, Math.round((Date.now() - ts) / 60000)) : null;
  const ageText =
    ageMin === null
      ? null
      : ageMin < 1
        ? 'just now'
        : ageMin < 60
          ? `${ageMin}m ago`
          : `${Math.floor(ageMin / 60)}h ${ageMin % 60}m ago`;

  if (src === 'attendance_checkin' || src === 'attendance_checkout') {
    return { label: 'Attendance-linked', tone: 'info', ageText };
  }
  if (src === 'job_start' || src === 'job_complete') {
    return { label: 'Job-linked', tone: 'info', ageText };
  }
  if (ageMin === null) {
    return { label: 'Last-known GPS', tone: 'neutral', ageText: null };
  }
  if (ageMin <= 15) {
    return { label: 'Live GPS', tone: 'success', ageText };
  }
  if (ageMin <= 120) {
    return { label: 'Last-known GPS', tone: 'info', ageText };
  }
  return { label: 'Stale GPS', tone: 'warning', ageText };
}

function asArray(val) {
  return Array.isArray(val) ? val : [];
}

function formatCoordPair(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return 'Unavailable';
  return `${nLat.toFixed(5)}, ${nLng.toFixed(5)}`;
}

function formatTimeOnly(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function formatDwell(minutes) {
  const mins = Math.round(Number(minutes || 0));
  if (!Number.isFinite(mins) || mins < 0) return '—';
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

function StoppagesTable({ stoppages = [], showStaffColumn = false, onFocusMap }) {
  const rows = asArray(stoppages);
  const columns = [
    ...(showStaffColumn
      ? [{
          key: 'staff',
          label: 'Staff',
          render: (st) => (
            <div>
              <div className="font-semibold text-slate-900">{st.staffName || '—'}</div>
              {st.staffCode ? <div className="text-[11px] text-slate-500">{st.staffCode}</div> : null}
            </div>
          ),
        }]
      : []),
    {
      key: 'arrivedAt',
      label: 'Arrival Time',
      render: (st) => <span className="whitespace-nowrap text-slate-800">{formatTimeOnly(st.arrivedAt)}</span>,
    },
    {
      key: 'departedAt',
      label: 'Departure Time',
      render: (st) =>
        Boolean(st.isActive && !st.departedAt)
          ? <StatusBadge label="Still Stopped" tone="warning" dot />
          : <span className="whitespace-nowrap text-slate-700">{formatTimeOnly(st.departedAt)}</span>,
    },
    {
      key: 'location',
      label: 'Location / Customer',
      render: (st) => {
        const hasCustomer = Boolean(st.isCustomerVisit);
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge
              label={hasCustomer ? 'Customer Visit' : 'General Stop'}
              tone={hasCustomer ? 'info' : 'neutral'}
            />
            <span className="text-slate-800 font-medium">
              {hasCustomer ? (st.displayLocation || st.customerName || 'Customer') : 'General Stop'}
            </span>
          </div>
        );
      },
    },
    {
      key: 'dwell',
      label: 'Duration',
      render: (st) => <span className="whitespace-nowrap font-semibold text-slate-900 tabular-nums">{formatDwell(st.dwellMinutes)}</span>,
    },
    {
      key: 'relatedJob',
      label: 'Related Job',
      render: (st) =>
        st.relatedJob ? (
          <span className="text-slate-700">
            {st.relatedJob.serviceName}{' '}
            <span className="text-slate-500">({formatBusinessStatus(st.relatedJob.status)})</span>
          </span>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: 'actions',
      label: 'Action',
      render: (st) => (
        <Button
          size="xs"
          variant="secondary"
          icon="pin_drop"
          onClick={() => onFocusMap && onFocusMap(st)}
        >
          View on Map
        </Button>
      ),
    },
  ];
  return (
    <DataTable
      columns={columns}
      rows={rows}
      keyField={(st, idx) => st.id || `stop-${idx}`}
      hidePagination
      emptyTitle="No stoppages recorded"
      emptyDescription="No staff stoppages were recorded for the selected date."
      ariaLabel="Staff stoppages"
    />
  );
}

export default function StaffTrackingPage() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [tab, setTab] = useState(() => {
    if (typeof window === 'undefined') return 'live';
    const raw = new URLSearchParams(window.location.search).get('tab');
    return ['live', 'route', 'stoppages'].includes(raw) ? raw : 'live';
  });
  const [date, setDate] = useState(() => formatIstDate());
  const [search, setSearch] = useState('');
  const [filterBu, setFilterBu] = useState('');
  const [filterCity, setFilterCity] = useState('');
  const [filterWorkStatus, setFilterWorkStatus] = useState('');
  const [selectedStaff, setSelectedStaff] = useState(null);
  const [focusedStaffId, setFocusedStaffId] = useState(null);
  const [focusStaff, setFocusStaff] = useState(null);
  const [showDrawerCoords, setShowDrawerCoords] = useState(false);

  const [routeStaffId, setRouteStaffId] = useState('');
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [stoppageStaffFilter, setStoppageStaffFilter] = useState('');
  const [mapCenter, setMapCenter] = useState(null);
  const [focusStoppage, setFocusStoppage] = useState(null);

  // Google Maps config (reuses server GOOGLE_MAPS_API_KEY via /api/v1/tracking/map-config)
  const mapConfigQuery = useQuery({
    queryKey: ['tracking-map-config'],
    queryFn: () => restRequest('/api/v1/tracking/map-config'),
    staleTime: 10 * 60_000,
    retry: 1,
  });

  // Live Staff feed
  const liveQuery = useQuery({
    queryKey: ['tracking-live', date, filterBu, filterCity, filterWorkStatus, search],
    queryFn: () => {
      const qs = new URLSearchParams({ date });
      if (filterBu) qs.set('businessUnitId', filterBu);
      if (filterCity) qs.set('cityId', filterCity);
      if (filterWorkStatus) qs.set('workStatus', filterWorkStatus);
      if (search.trim()) qs.set('search', search.trim());
      return restRequest(`/api/v1/tracking/live?${qs.toString()}`);
    },
    refetchInterval: tab === 'live' ? 30_000 : false,
  });

  const staffList = asArray(liveQuery.data?.staff);

  const filterOptions = useMemo(() => {
    const bus = new Map();
    const cities = new Map();
    for (const s of staffList) {
      if (!s) continue;
      if (s.businessUnitId) bus.set(s.businessUnitId, s.businessUnitName || s.businessUnitId);
      if (s.cityId) cities.set(s.cityId, s.cityName || s.cityId);
    }
    return {
      bus: Array.from(bus.entries()),
      cities: Array.from(cities.entries()),
    };
  }, [staffList]);

  // Daily Route feed
  const routeQuery = useQuery({
    queryKey: ['tracking-route', routeStaffId, date],
    queryFn: () => restRequest(`/api/v1/tracking/staff/${encodeURIComponent(routeStaffId)}/history?date=${encodeURIComponent(date)}`),
    enabled: Boolean(routeStaffId && tab === 'route'),
  });

  // Stoppages feed
  const stoppagesQuery = useQuery({
    queryKey: ['tracking-stoppages', date, stoppageStaffFilter],
    queryFn: () => {
      const qs = new URLSearchParams({ date });
      if (stoppageStaffFilter) qs.set('staffId', stoppageStaffFilter);
      return restRequest(`/api/v1/tracking/stoppages?${qs.toString()}`);
    },
    enabled: tab === 'stoppages',
  });

  // Ping history (shown on demand inside detail drawer)
  const pingsQuery = useQuery({
    queryKey: ['tracking-pings', selectedStaff?.staffId],
    queryFn: () => restRequest(`/api/v1/tracking/staff/${encodeURIComponent(selectedStaff.staffId)}/pings`),
    enabled: Boolean(selectedStaff?.staffId),
    refetchInterval: selectedStaff?.staffId ? 10_000 : false,
  });

  const pingMutation = useMutation({
    mutationFn: (staffId) =>
      restRequest(`/api/v1/tracking/staff/${encodeURIComponent(staffId)}/ping`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Fresh location requested from staff device.');
      queryClient.invalidateQueries({ queryKey: ['tracking-pings'] });
    },
    onError: (err) => toast.error(err?.message || 'Unable to request location right now.'),
  });

  const openDailyRoute = (staffId) => {
    setRouteStaffId(staffId);
    setSelectedPoint(null);
    setFocusStoppage(null);
    setTab('route');
  };

  const handleFocusStoppage = (st) => {
    if (!st) return;
    // Clone object with timestamp so clicking the same row twice re-triggers pan & popup
    setFocusStoppage({ ...st, _focusAt: Date.now() });
  };

  const routeBreadcrumbs = asArray(routeQuery.data?.breadcrumbs);
  const routeSegments = asArray(routeQuery.data?.routeSegments);
  const routeStoppages = asArray(routeQuery.data?.stoppages);
  const routeJobs = asArray(routeQuery.data?.jobDestinations);
  const routeGaps = asArray(routeQuery.data?.gaps);
  const allStoppages = asArray(stoppagesQuery.data?.stoppages);
  const pingList = asArray(pingsQuery.data?.pings);

  const mapSharedProps = {
    mapConfig: mapConfigQuery.data || null,
    mapConfigLoading: mapConfigQuery.isLoading,
    mapConfigError: mapConfigQuery.isError ? mapConfigQuery.error : null,
    onRetryMapConfig: () => mapConfigQuery.refetch(),
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          tabs={BUSINESS_TABS}
          activeId={tab}
          onChange={(nextTab) => {
            setTab(nextTab);
            setFocusStoppage(null);
          }}
          ariaLabel="Staff Live Operations sections"
        />
        <div className="flex items-center gap-2">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
          <Button
            size="sm"
            variant="secondary"
            icon="refresh"
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ['tracking-live'] });
              if (tab === 'route' && routeStaffId) queryClient.invalidateQueries({ queryKey: ['tracking-route'] });
              if (tab === 'stoppages') queryClient.invalidateQueries({ queryKey: ['tracking-stoppages'] });
            }}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* 1. LIVE STAFF (DEFAULT LANDING SCREEN) */}
      {tab === 'live' && (
        <div className="space-y-4">
          {liveQuery.isError && (
            <Card>
              <ErrorState
                title="Unable to load live staff status"
                error={liveQuery.error}
                onRetry={() => liveQuery.refetch()}
              />
            </Card>
          )}

          <Card>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <Input
                placeholder="Search staff name, code, customer..."
                leadingIcon="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Select
                value={filterBu}
                onChange={(e) => setFilterBu(e.target.value)}
                options={[
                  { value: '', label: 'All Business Units' },
                  ...filterOptions.bus.map(([v, l]) => ({ value: v, label: l })),
                ]}
              />
              <Select
                value={filterCity}
                onChange={(e) => setFilterCity(e.target.value)}
                options={[
                  { value: '', label: 'All Cities' },
                  ...filterOptions.cities.map(([v, l]) => ({ value: v, label: l })),
                ]}
              />
              <Select
                value={filterWorkStatus}
                onChange={(e) => setFilterWorkStatus(e.target.value)}
                options={[
                  { value: '', label: 'All Work Statuses' },
                  { value: 'working', label: 'Working' },
                  { value: 'on_the_way', label: 'On the Way' },
                  { value: 'job_completed', label: 'Job Completed' },
                  { value: 'not_started', label: 'Not Started' },
                  { value: 'location_unavailable', label: 'Location Unavailable' },
                ]}
              />
            </div>
          </Card>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2">
              <TrackingMap
                {...mapSharedProps}
                staffMarkers={staffList}
                selectedStaffId={focusedStaffId || selectedStaff?.staffId}
                centerTarget={mapCenter}
                focusStaff={focusStaff}
                onSelectStaff={(st) => {
                  setFocusedStaffId(st.staffId);
                  setSelectedStaff(st);
                  setShowDrawerCoords(false);
                }}
                heightClass="h-[540px]"
              />
            </div>

            <Card
              title={`Staff (${staffList.length})`}
              subtitle="Click staff to locate on map · Use Details for full view"
            >
              <div className="space-y-2 max-h-[470px] overflow-y-auto pr-1">
                {liveQuery.isLoading && (
                  <p className="text-xs text-slate-500">Loading staff...</p>
                )}
                {!liveQuery.isLoading && staffList.length === 0 && (
                  <p className="text-xs text-slate-500">No staff match the selected filters.</p>
                )}
                {staffList.map((st) => {
                  const hasCoords = st.latitude != null && st.longitude != null && Number.isFinite(Number(st.latitude)) && Number.isFinite(Number(st.longitude));
                  const jobSummary = st.jobDataUnavailable
                    ? 'Job Details Unavailable'
                    : st.currentJob
                      ? `${st.currentJob.customerName || st.currentJob.serviceName}`
                      : 'No Job Assigned';
                  const isFocused = (focusedStaffId || selectedStaff?.staffId) === st.staffId;
                  return (
                    <div
                      key={st.staffId}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setFocusedStaffId(st.staffId);
                        if (hasCoords) {
                          setFocusStaff({ ...st, _focusAt: Date.now() });
                        } else {
                          setFocusStaff(null);
                          toast.warning(`No GPS location recorded for ${st.name} yet.`);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setFocusedStaffId(st.staffId);
                          if (hasCoords) {
                            setFocusStaff({ ...st, _focusAt: Date.now() });
                          } else {
                            setFocusStaff(null);
                            toast.warning(`No GPS location recorded for ${st.name} yet.`);
                          }
                        }
                      }}
                      className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                        isFocused
                          ? 'border-blue-600 bg-blue-50/70'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">{st.name}</div>
                          <div className="text-[11px] text-slate-500">{st.staffCode}</div>
                        </div>
                        <WorkStatusBadge status={st.workStatus} label={st.workStatusLabel} />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-600">
                        <span className="truncate">{jobSummary}</span>
                        <span className="shrink-0 text-slate-400">
                          {st.lastSeenAt ? formatTimeOnly(st.lastSeenAt) : '—'}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                        {(() => {
                          const lm = getLocationFreshnessMeta(st);
                          return (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <StatusBadge label={lm.label} tone={lm.tone} />
                              {lm.ageText ? <span className="text-[10.5px] text-slate-500 truncate">{lm.ageText}</span> : null}
                            </div>
                          );
                        })()}
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFocusedStaffId(st.staffId);
                            setSelectedStaff(st);
                            setShowDrawerCoords(false);
                          }}
                        >
                          Details
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 2. DAILY ROUTE */}
      {tab === 'route' && (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <Select
                label="Staff Member"
                value={routeStaffId}
                onChange={(e) => {
                  setRouteStaffId(e.target.value);
                  setSelectedPoint(null);
                  setFocusStoppage(null);
                }}
                options={[
                  { value: '', label: 'Select staff member...' },
                  ...staffList.map((s) => ({ value: s.staffId, label: `${s.name} (${s.staffCode})` })),
                ]}
              />
              {routeQuery.data && (
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="px-2.5 py-1.5 rounded-md bg-slate-100 text-slate-700">
                    Recorded Points: <strong>{routeBreadcrumbs.length}</strong>
                  </span>
                  <span className="px-2.5 py-1.5 rounded-md bg-amber-50 text-amber-800">
                    Stops: <strong>{routeStoppages.length}</strong>
                  </span>
                  {routeGaps.length > 0 && (
                    <span className="px-2.5 py-1.5 rounded-md bg-rose-50 text-rose-800">
                      GPS Gaps: <strong>{routeGaps.length}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>
          </Card>

          {!routeStaffId ? (
            <Card>
              <p className="text-xs text-slate-500">Select a staff member to view their daily route, recorded movement segments, and stoppages.</p>
            </Card>
          ) : routeQuery.isLoading ? (
            <Card>
              <p className="text-xs text-slate-500">Loading daily route...</p>
            </Card>
          ) : routeQuery.isError ? (
            <Card>
              <ErrorState
                title="Unable to load daily route"
                error={routeQuery.error}
                onRetry={() => routeQuery.refetch()}
              />
            </Card>
          ) : (
            <div className="space-y-4">
              <TrackingMap
                {...mapSharedProps}
                breadcrumbs={routeBreadcrumbs}
                routeSegments={routeSegments}
                stoppages={routeStoppages}
                jobDestinations={routeJobs}
                focusStoppage={focusStoppage}
                onSelectPoint={setSelectedPoint}
                heightClass="h-[460px]"
              />

              <p className="text-[11px] text-slate-500">
                Hover over any route line segment to view the time interval between recorded GPS points. Dashed red segments indicate GPS gaps where no movement data was recorded.
              </p>

              {selectedPoint && (
                <Card title="Selected GPS Point">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-700">
                    <div>Recorded Time: <strong>{selectedPoint.time ? formatIstDateTime(selectedPoint.time) : '—'}</strong></div>
                    <div>Coordinates: <strong className="font-mono">{formatCoordPair(selectedPoint.lat, selectedPoint.lng)}</strong></div>
                    <div>
                      Related Job:{' '}
                      <strong>
                        {selectedPoint.matchedJob
                          ? `${selectedPoint.matchedJob.customerName} (${selectedPoint.matchedJob.serviceName})`
                          : 'No matched job'}
                      </strong>
                    </div>
                  </div>
                </Card>
              )}

              <Card title="Stoppages During This Route" subtitle="Customer Visit is shown only when reliably matched to a customer or job location">
                <StoppagesTable stoppages={routeStoppages} onFocusMap={handleFocusStoppage} />
              </Card>
            </div>
          )}
        </div>
      )}

      {/* 3. STOPPAGES */}
      {tab === 'stoppages' && (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Filter by Staff"
                value={stoppageStaffFilter}
                onChange={(e) => {
                  setStoppageStaffFilter(e.target.value);
                  setFocusStoppage(null);
                }}
                options={[
                  { value: '', label: 'All Staff' },
                  ...staffList.map((s) => ({ value: s.staffId, label: `${s.name} (${s.staffCode})` })),
                ]}
              />
            </div>
          </Card>

          {focusStoppage && (
            <TrackingMap
              {...mapSharedProps}
              stoppages={allStoppages}
              focusStoppage={focusStoppage}
              heightClass="h-[360px]"
            />
          )}

          <Card
            title={`Stoppages (${allStoppages.length})`}
            subtitle="Only stops reliably matched to a customer or job are marked as Customer Visit; all others are General Stop."
          >
            {stoppagesQuery.isLoading ? (
              <p className="text-xs text-slate-500">Loading stoppages...</p>
            ) : stoppagesQuery.isError ? (
              <ErrorState
                title="Unable to load stoppages"
                error={stoppagesQuery.error}
                onRetry={() => stoppagesQuery.refetch()}
              />
            ) : (
              <StoppagesTable
                stoppages={allStoppages}
                showStaffColumn
                onFocusMap={handleFocusStoppage}
              />
            )}
          </Card>
        </div>
      )}

      {/* STAFF DETAIL DRAWER */}
      <Drawer
        open={Boolean(selectedStaff)}
        onClose={() => {
          setSelectedStaff(null);
          setShowDrawerCoords(false);
        }}
        title={selectedStaff ? selectedStaff.name : ''}
        subtitle={
          selectedStaff
            ? `${selectedStaff.staffCode || ''}${selectedStaff.supervisorName ? ` · Supervisor: ${selectedStaff.supervisorName}` : ''}`
            : ''
        }
      >
        {selectedStaff && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <WorkStatusBadge status={selectedStaff.workStatus} label={selectedStaff.workStatusLabel} />
                {(() => {
                  const lm = getLocationFreshnessMeta(selectedStaff);
                  return <StatusBadge label={lm.label} tone={lm.tone} />;
                })()}
              </div>
              <span className="text-slate-500">
                Updated: {selectedStaff.lastSeenAt ? formatIstDateTime(selectedStaff.lastSeenAt) : 'Not available'}
              </span>
            </div>

            {/* Current Job Section */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="font-semibold text-slate-900">Current Job</div>
              {selectedStaff.jobDataUnavailable ? (
                <p className="text-amber-700">Job Details Unavailable</p>
              ) : !selectedStaff.currentJob ? (
                <p className="text-slate-500">No Job Assigned</p>
              ) : (
                <>
                  <div>Customer: <strong>{selectedStaff.currentJob.customerName || '—'}</strong></div>
                  {selectedStaff.currentJob.societyOrLocation && (
                    <div>Location: <strong>{selectedStaff.currentJob.societyOrLocation}</strong></div>
                  )}
                  <div>Service: <strong>{selectedStaff.currentJob.serviceName || '—'}</strong></div>
                  <div>Job Status: <strong>{selectedStaff.currentJob.statusLabel || selectedStaff.currentJob.status || '—'}</strong></div>
                  {selectedStaff.currentJob.startedAt && (
                    <div>Started: <strong>{formatIstDateTime(selectedStaff.currentJob.startedAt)}</strong></div>
                  )}
                  {selectedStaff.currentJob.completedAt && (
                    <div>Completed: <strong>{formatIstDateTime(selectedStaff.currentJob.completedAt)}</strong></div>
                  )}
                  {selectedStaff.currentJob.progressText && (
                    <div>Progress: <strong>{selectedStaff.currentJob.progressText}</strong></div>
                  )}
                </>
              )}
            </div>

            {/* Day Summary */}
            <div className="grid grid-cols-2 gap-2.5 p-3.5 rounded-xl bg-white border border-slate-200">
              <div>Jobs Assigned: <strong>{selectedStaff.analytics?.jobsAssignedCount ?? 0}</strong></div>
              <div>Jobs Completed: <strong>{selectedStaff.analytics?.jobsCompletedCount ?? 0}</strong></div>
              <div>Pending Jobs: <strong>{selectedStaff.pendingJobsCount ?? 0}</strong></div>
              <div>Stops Today: <strong>{selectedStaff.stoppageCount ?? 0}</strong></div>
              <div>Check-In: <strong>{selectedStaff.checkInAt ? formatTimeOnly(selectedStaff.checkInAt) : 'Not yet'}</strong></div>
              <div>Check-Out: <strong>{selectedStaff.checkOutAt ? formatTimeOnly(selectedStaff.checkOutAt) : 'Not yet'}</strong></div>
            </div>

            {/* On-demand Coordinates */}
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span>
                {showDrawerCoords
                  ? `Coordinates: ${formatCoordPair(selectedStaff.latitude, selectedStaff.longitude)}`
                  : 'Exact coordinates hidden'}
              </span>
              <button
                type="button"
                className="text-blue-700 font-medium hover:underline cursor-pointer"
                onClick={() => setShowDrawerCoords((prev) => !prev)}
              >
                {showDrawerCoords ? 'Hide Coordinates' : 'Show Coordinates'}
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                icon="alt_route"
                onClick={() => {
                  openDailyRoute(selectedStaff.staffId);
                  setSelectedStaff(null);
                }}
              >
                View Daily Route
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="pin_drop"
                loading={pingMutation.isPending}
                onClick={() => pingMutation.mutate(selectedStaff.staffId)}
              >
                Request Fresh Location
              </Button>
            </div>

            {pingList.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="font-semibold text-slate-800">Recent Location Requests</div>
                {pingList.slice(0, 3).map((p) => (
                  <div key={p.id} className="p-2 rounded-lg border border-slate-200 flex items-center justify-between">
                    <span className="text-slate-700">{p.requestedAt ? formatIstDateTime(p.requestedAt) : '—'}</span>
                    <StatusBadge
                      label={p.status || 'pending'}
                      tone={p.status === 'fulfilled' ? 'success' : p.status === 'pending' ? 'warning' : 'neutral'}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
