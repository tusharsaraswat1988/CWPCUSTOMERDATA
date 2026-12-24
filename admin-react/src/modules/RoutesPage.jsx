import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { useAuth } from '../lib/authContext';
import { restRequest, formatIstDate } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useOpsRoutesQueries } from '../lib/useOpsRoutesQueries';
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
  useToast,
} from '../components/ui';
import { PersistenceStatusPill } from '../components/OperationalStatePanel';
import { staffMatchesCategory } from '../lib/staffFilters';

function isDccStaff(staff) {
  return staffMatchesCategory(staff, 'dcc');
}

export default function RoutesPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canManageRoutes = hasPermission('ops.routes.manage');
  const canSubstitute = hasPermission('workforce.operations.substitute') || canManageRoutes;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // all | active | inactive
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [quickAssignRouteByVehicle, setQuickAssignRouteByVehicle] = useState({});

  const [routeModalOpen, setRouteModalOpen] = useState(false);
  const [editingRoute, setEditingRoute] = useState(null);
  const [routeForm, setRouteForm] = useState({
    name: '',
    area: '',
    staffId: '',
    isActive: true,
  });

  const [coverModalOpen, setCoverModalOpen] = useState(false);
  const [coverForm, setCoverForm] = useState({
    routeId: '',
    coverStaffId: '',
    startDate: formatIstDate(),
    endDate: formatIstDate(),
    reason: '',
  });

  const {
    routesQuery,
    unassignedDccQuery,
    routes,
    routesPersistence,
    unassignedVehicles,
  } = useOpsRoutesQueries({
    activeOnly: false,
    queryKeySuffix: 'planning',
    routesStaleTime: 30_000,
    unassignedStaleTime: 25_000,
  });

  const staffQuery = useQuery({
    queryKey: ['staff-list', 'routes'],
    queryFn: () => restRequest('/api/v1/workforce/staff?status=active'),
    staleTime: 120_000,
  });

  const tempCoversQuery = useQuery({
    queryKey: ['route-temp-assignments'],
    queryFn: () => restRequest('/api/v1/ops/routes/temp-assignments?activeOnly=true'),
    staleTime: 30_000,
  });
  const tempCovers = Array.isArray(tempCoversQuery.data?.assignments) ? tempCoversQuery.data.assignments : [];

  const staffList = staffQuery.data?.staff || staffQuery.data?.staffList || [];
  const dccStaffOptions = useMemo(
    () => [
      { value: '', label: 'Unassigned (No Staff)' },
      ...staffList
        .filter(isDccStaff)
        .map((s) => ({
          value: s.id,
          label: `${s.name}${s.staff_code ? ` (${s.staff_code})` : ''}`,
        })),
    ],
    [staffList]
  );

  const activeRoutes = useMemo(() => routes.filter((r) => r.is_active !== false), [routes]);

  const filteredRoutes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return routes.filter((r) => {
      if (statusFilter === 'active' && r.is_active === false) return false;
      if (statusFilter === 'inactive' && r.is_active !== false) return false;
      if (!q) return true;
      const hay = [r.name, r.area, r.staff_name, r.staff_code]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [routes, search, statusFilter]);

  useEffect(() => {
    if (routes.length === 0) {
      setSelectedRouteId(null);
      return;
    }
    if (!selectedRouteId || !routes.some((r) => r.id === selectedRouteId)) {
      setSelectedRouteId(routes[0].id);
    }
  }, [routes, selectedRouteId]);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) || null,
    [routes, selectedRouteId]
  );

  const selectedStops = useMemo(() => {
    const list = Array.isArray(selectedRoute?.stops) ? [...selectedRoute.stops] : [];
    return list.sort((a, b) => Number(a.sequence_order ?? 0) - Number(b.sequence_order ?? 0));
  }, [selectedRoute]);

  const invalidateRouteData = () => {
    queryClient.invalidateQueries({ queryKey: ['routes'] });
    queryClient.invalidateQueries({ queryKey: ['unassigned-dcc-vehicles'] });
    queryClient.invalidateQueries({ queryKey: ['dcc-overview'] });
    queryClient.invalidateQueries({ queryKey: ['bookings'] });
  };

  const createRouteMutation = useMutation({
    mutationFn: (payload) => restRequest('/api/v1/ops/routes', { method: 'POST', body: payload }),
    onSuccess: (res) => {
      toast.success(res?.message || 'Route created.');
      invalidateRouteData();
      if (res?.route?.id) setSelectedRouteId(res.route.id);
      setRouteModalOpen(false);
    },
    onError: (err) => toast.error(err?.message || 'Failed to create route'),
  });

  const updateRouteMutation = useMutation({
    mutationFn: (payload) =>
      restRequest(`/api/v1/ops/routes/${encodeURIComponent(payload.routeId || payload.id)}`, {
        method: 'PATCH',
        body: payload,
      }),
    onSuccess: () => {
      toast.success('Route updated.');
      invalidateRouteData();
      setRouteModalOpen(false);
    },
    onError: (err) => toast.error(err?.message || 'Failed to update route'),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ routeId, isActive }) =>
      restRequest(`/api/v1/ops/routes/${encodeURIComponent(routeId)}`, {
        method: 'PATCH',
        body: { routeId, isActive },
      }),
    onSuccess: (_, vars) => {
      toast.success(vars.isActive ? 'Route activated.' : 'Route deactivated.');
      invalidateRouteData();
    },
    onError: (err) => toast.error(err?.message || 'Failed to update route status'),
  });

  const reorderStopsMutation = useMutation({
    mutationFn: ({ routeId, orderedStopIds }) =>
      restRequest(`/api/v1/ops/routes/${encodeURIComponent(routeId)}/stops/reorder`, {
        method: 'POST',
        body: { orderedStopIds },
      }),
    onSuccess: () => {
      toast.success('Stop sequence updated.');
      invalidateRouteData();
    },
    onError: (err) => toast.error(err?.message || 'Failed to reorder stops'),
  });

  const removeStopMutation = useMutation({
    mutationFn: ({ routeId, stopId }) =>
      restRequest(`/api/v1/ops/routes/${encodeURIComponent(routeId)}/stops/${encodeURIComponent(stopId)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      toast.success('Stop removed from route.');
      invalidateRouteData();
    },
    onError: (err) => toast.error(err?.message || 'Failed to remove stop'),
  });

  const addStopMutation = useMutation({
    mutationFn: ({ routeId, vehicleId, bookingId }) =>
      restRequest(`/api/v1/ops/routes/${encodeURIComponent(routeId)}/stops`, {
        method: 'POST',
        body: { vehicleId, bookingId },
      }),
    onSuccess: () => {
      toast.success('Vehicle added as route stop.');
      invalidateRouteData();
    },
    onError: (err) => toast.error(err?.message || 'Failed to add stop to route'),
  });

  const createTempCoverMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/ops/routes/temp-assignments', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Temporary route cover created.');
      queryClient.invalidateQueries({ queryKey: ['route-temp-assignments'] });
      invalidateRouteData();
      setCoverModalOpen(false);
    },
    onError: (err) => toast.error(err?.message || 'Failed to assign route cover'),
  });

  const endTempCoverMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/ops/routes/temp-assignments/${encodeURIComponent(body.assignmentId || body.id)}/end`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Temporary route cover ended.');
      queryClient.invalidateQueries({ queryKey: ['route-temp-assignments'] });
      invalidateRouteData();
    },
    onError: (err) => toast.error(err?.message || 'Failed to end route cover'),
  });

  const openCreateModal = () => {
    setEditingRoute(null);
    setRouteForm({ name: '', area: '', staffId: '', isActive: true });
    setRouteModalOpen(true);
  };

  const openEditModal = (route) => {
    setEditingRoute(route);
    setRouteForm({
      name: route.name || '',
      area: route.area || '',
      staffId: route.staff_id || '',
      isActive: route.is_active !== false,
    });
    setRouteModalOpen(true);
  };

  const handleSaveRoute = (e) => {
    e.preventDefault();
    const name = routeForm.name.trim();
    if (!name) {
      toast.error('Route name is required.');
      return;
    }
    if (editingRoute) {
      updateRouteMutation.mutate({
        routeId: editingRoute.id,
        name,
        area: routeForm.area.trim() || null,
        staffId: routeForm.staffId || null,
        isActive: routeForm.isActive,
      });
    } else {
      createRouteMutation.mutate({
        name,
        area: routeForm.area.trim() || null,
        staffId: routeForm.staffId || null,
        isActive: routeForm.isActive,
      });
    }
  };

  const handleMoveStop = (index, delta) => {
    if (!selectedRoute || selectedRoute.is_active === false) return;
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= selectedStops.length) return;
    const nextOrder = selectedStops.map((s) => s.id);
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(nextIndex, 0, moved);
    reorderStopsMutation.mutate({
      routeId: selectedRoute.id,
      orderedStopIds: nextOrder,
    });
  };

  const kpis = useMemo(() => {
    const activeCount = activeRoutes.length;
    const totalStops = routes.reduce(
      (sum, r) => sum + Number(r.stops?.length ?? r.stop_count ?? 0),
      0
    );
    const stafflessActive = activeRoutes.filter((r) => !r.staff_id).length;
    return {
      totalRoutes: routes.length,
      activeCount,
      totalStops,
      unassignedCount: unassignedVehicles.length,
      stafflessActive,
    };
  }, [routes, activeRoutes, unassignedVehicles]);

  const activeRouteOptions = useMemo(
    () => [
      { value: '', label: 'Select active route…' },
      ...activeRoutes.map((r) => ({
        value: r.id,
        label: `${r.name}${r.staff_name ? ` — ${r.staff_name}` : ' (No Staff)'}`,
      })),
    ],
    [activeRoutes]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              DCC Route Planning &amp; Sequencing
            </h2>
            <PersistenceStatusPill persistenceMode={routesPersistence} sourceLabel="routes" />
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Configure recurring Daily Car Cleaning (DCC) routes, assign primary DCC staff, sequence vehicle stops, and clear the unassigned DCC vehicle queue.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Link href="/operations">
            <Button variant="secondary" size="sm" icon="engineering">
              Daily Operations →
            </Button>
          </Link>
          {canSubstitute ? (
            <Button
              variant="secondary"
              size="sm"
              icon="swap_horiz"
              onClick={() => {
                setCoverForm({
                  routeId: selectedRoute?.id || activeRoutes[0]?.id || '',
                  coverStaffId: '',
                  startDate: formatIstDate(),
                  endDate: formatIstDate(),
                  reason: '',
                });
                setCoverModalOpen(true);
              }}
            >
              Assign Temp Cover
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            icon="refresh"
            onClick={() => invalidateRouteData()}
          >
            Refresh
          </Button>
          {canManageRoutes ? (
            <Button variant="primary" icon="add_road" onClick={openCreateModal}>
              New Route
            </Button>
          ) : null}
        </div>
      </div>

      {/* Error banner if API fails */}
      {routesQuery.isError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center justify-between gap-3">
          <span>
            Failed to load DCC routes: {routesQuery.error?.message || 'API error'}
          </span>
          <Button variant="secondary" size="sm" onClick={() => routesQuery.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Active Routes"
          value={routesQuery.isError ? '—' : kpis.activeCount}
          hint={routesQuery.isError ? 'Error loading routes' : `${kpis.totalRoutes} total configured`}
          icon="alt_route"
          tone="primary"
        />
        <KpiCard
          label="Assigned DCC Stops"
          value={kpis.totalStops}
          hint="Active vehicles sequenced"
          icon="pin_drop"
          tone="success"
        />
        <KpiCard
          label="Unassigned DCC Vehicles"
          value={kpis.unassignedCount}
          hint={kpis.unassignedCount > 0 ? 'Needs route stop assignment' : 'All DCC vehicles mapped'}
          icon="directions_car"
          tone={kpis.unassignedCount > 0 ? 'warning' : 'success'}
        />
        <KpiCard
          label="Routes Without Staff"
          value={kpis.stafflessActive}
          hint="Active routes needing staff"
          icon="person_off"
          tone={kpis.stafflessActive > 0 ? 'danger' : 'neutral'}
        />
      </div>

      {/* Split Panel: Routes List + Stop Sequencer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Routes List */}
        <Card
          className="xl:col-span-5"
          title="DCC Routes"
          subtitle={`${filteredRoutes.length} route(s) shown`}
          actions={
            <Select
              value={statusFilter}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'active', label: 'Active Only' },
                { value: 'inactive', label: 'Inactive Only' },
              ]}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-36"
            />
          }
        >
          <div className="space-y-3">
            <Input
              leadingIcon="search"
              placeholder="Search route name, area, or staff…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />

            {routesQuery.isLoading ? (
              <div className="py-10 text-center text-sm text-slate-500">Loading routes…</div>
            ) : filteredRoutes.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                No DCC routes match the current filter.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                {filteredRoutes.map((route) => {
                  const isSelected = route.id === selectedRouteId;
                  const isActive = route.is_active !== false;
                  const stopCount = route.stops?.length ?? route.stop_count ?? 0;

                  return (
                    <div
                      key={route.id}
                      onClick={() => setSelectedRouteId(route.id)}
                      className={`rounded-xl border p-3.5 cursor-pointer transition-all ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50/40 ring-2 ring-blue-500/15'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-semibold text-slate-900 truncate">{route.name}</p>
                            <StatusBadge
                              label={isActive ? 'Active' : 'Inactive'}
                              tone={isActive ? 'success' : 'neutral'}
                              dot
                            />
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {route.area || 'No area'} · {stopCount} stop{stopCount === 1 ? '' : 's'}
                          </p>
                        </div>
                        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 shrink-0">
                          {stopCount} stops
                        </span>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2 flex-wrap">
                        <div className="text-xs flex items-center gap-2 flex-wrap">
                          {route.staff_name ? (
                            <span className="text-slate-700 font-medium">
                              Primary: {route.staff_name}
                              {route.staff_code ? ` (${route.staff_code})` : ''}
                            </span>
                          ) : (
                            <span className="text-amber-700 font-medium">No primary staff assigned</span>
                          )}
                          {route.active_cover?.cover_staff_name ? (
                            <StatusBadge
                              label={`Active Cover: ${route.active_cover.cover_staff_name}`}
                              tone="info"
                              dot
                            />
                          ) : null}
                        </div>

                        {canManageRoutes ? (
                          <div
                            className="flex items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Button
                              size="xs"
                              variant="ghost"
                              icon="edit"
                              onClick={() => openEditModal(route)}
                            >
                              Edit
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              icon={isActive ? 'pause_circle' : 'play_circle'}
                              loading={toggleStatusMutation.isPending}
                              onClick={() =>
                                toggleStatusMutation.mutate({
                                  routeId: route.id,
                                  isActive: !isActive,
                                })
                              }
                            >
                              {isActive ? 'Deactivate' : 'Activate'}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>

        {/* Right: Selected Route Stop Sequencer */}
        <Card
          className="xl:col-span-7"
          title={selectedRoute ? `Stops · ${selectedRoute.name}` : 'Route Stop Sequencer'}
          subtitle={
            selectedRoute
              ? `${selectedRoute.area || 'Area unset'} · ${
                  selectedRoute.staff_name
                    ? `Assigned to ${selectedRoute.staff_name}`
                    : 'Unassigned staff'
                }`
              : 'Select a route on the left to inspect and sequence stops'
          }
          actions={
            selectedRoute && canManageRoutes ? (
              <Button size="sm" variant="secondary" icon="edit" onClick={() => openEditModal(selectedRoute)}>
                Edit / Assign Staff
              </Button>
            ) : null
          }
        >
          {!selectedRoute ? (
            <div className="py-14 text-center text-sm text-slate-500">
              Select a route from the list to view and reorder its vehicle stops.
            </div>
          ) : selectedRoute.is_active === false ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 mb-3">
              This route is currently <strong>inactive</strong>. Activate the route to reorder stops or add new vehicles.
            </div>
          ) : null}

          {selectedRoute ? (
            selectedStops.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                No stops assigned to this route yet. Add vehicles from the Unassigned DCC Vehicles queue below.
              </div>
            ) : (
              <div className="space-y-2.5">
                {selectedStops.map((stop, idx) => (
                  <div
                    key={stop.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-7 h-7 rounded-full bg-blue-50 text-blue-700 font-bold text-xs flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-sm text-slate-900">
                            {stop.registration_no || 'Vehicle'}
                          </p>
                          {stop.car_model ? (
                            <span className="text-xs text-slate-500">
                              {stop.car_model}
                              {stop.car_color ? ` · ${stop.car_color}` : ''}
                            </span>
                          ) : null}
                          {stop.package_name ? (
                            <StatusBadge label={stop.package_name} tone="info" />
                          ) : null}
                        </div>
                        <p className="text-xs text-slate-600 truncate mt-0.5">
                          {stop.customer_name || 'Customer'} ({stop.customer_phone || '—'}) ·{' '}
                          {stop.address_text || stop.location_label || 'No address'}
                        </p>
                      </div>
                    </div>

                    {canManageRoutes ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          size="xs"
                          variant="ghost"
                          icon="arrow_upward"
                          title="Move stop up"
                          disabled={
                            idx === 0 ||
                            selectedRoute.is_active === false ||
                            reorderStopsMutation.isPending
                          }
                          onClick={() => handleMoveStop(idx, -1)}
                        />
                        <Button
                          size="xs"
                          variant="ghost"
                          icon="arrow_downward"
                          title="Move stop down"
                          disabled={
                            idx === selectedStops.length - 1 ||
                            selectedRoute.is_active === false ||
                            reorderStopsMutation.isPending
                          }
                          onClick={() => handleMoveStop(idx, 1)}
                        />
                        <Button
                          size="xs"
                          variant="ghost"
                          icon="delete_outline"
                          title="Remove stop from route"
                          disabled={removeStopMutation.isPending}
                          onClick={() =>
                            removeStopMutation.mutate({
                              routeId: selectedRoute.id,
                              stopId: stop.id,
                            })
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )
          ) : null}
        </Card>
      </div>

      {/* Unassigned DCC Vehicles Queue */}
      <Card
        title="Unassigned DCC Vehicles Queue"
        subtitle="Active DCC bookings and contracts not yet mapped to any route stop"
        actions={
          <StatusBadge
            label={`${unassignedVehicles.length} unassigned`}
            tone={unassignedVehicles.length > 0 ? 'warning' : 'success'}
          />
        }
      >
        <DataTable
          keyField="vehicle_id"
          columns={[
            {
              key: 'vehicle',
              label: 'Vehicle & Customer',
              render: (v) => (
                <div>
                  <p className="font-semibold text-slate-900">{v.registration_no || '—'}</p>
                  <p className="text-xs text-slate-500">
                    {v.customer_name || '—'} · {v.customer_phone || '—'}
                  </p>
                </div>
              ),
            },
            {
              key: 'location',
              label: 'Address / Area',
              render: (v) => (
                <span className="text-xs text-slate-700">
                  {v.address_text || v.location_label || '—'}
                </span>
              ),
            },
            {
              key: 'package',
              label: 'Active Plan',
              render: (v) => (
                <span className="text-xs font-medium text-slate-800">
                  {v.package_name || v.service_name || 'DCC Active'}
                </span>
              ),
            },
            ...(canManageRoutes
              ? [
                  {
                    key: 'assign',
                    label: 'Add Stop to Route',
                    render: (v) => {
                      const vid = v.vehicle_id || v.id;
                      const defaultRoute =
                        selectedRoute && selectedRoute.is_active !== false
                          ? selectedRoute.id
                          : activeRoutes[0]?.id || '';
                      const targetRouteId = quickAssignRouteByVehicle[vid] ?? defaultRoute;

                      return (
                        <div className="flex items-center gap-2 min-w-[260px]">
                          <Select
                            value={targetRouteId}
                            options={activeRouteOptions}
                            onChange={(e) =>
                              setQuickAssignRouteByVehicle((prev) => ({
                                ...prev,
                                [vid]: e.target.value,
                              }))
                            }
                            className="flex-1"
                          />
                          <Button
                            size="sm"
                            variant="primary"
                            icon="add_location_alt"
                            disabled={!targetRouteId || addStopMutation.isPending}
                            onClick={() =>
                              addStopMutation.mutate({
                                routeId: targetRouteId,
                                vehicleId: vid,
                                bookingId: v.booking_id || v.subscription_id || null,
                              })
                            }
                          >
                            Add Stop
                          </Button>
                        </div>
                      );
                    },
                  },
                ]
              : []),
          ]}
          rows={unassignedVehicles}
          loading={unassignedDccQuery.isLoading}
          emptyTitle="All active DCC vehicles mapped"
          emptyDescription="Every active DCC vehicle is currently assigned to a route stop."
        />
      </Card>

      {/* Active Temporary Route Cover (Authoritative Owner) */}
      <Card
        title={`Active Temporary Route Cover (${tempCovers.length})`}
        subtitle="Temporarily assigns substitute DCC staff without altering permanent route ownership."
        actions={
          canSubstitute ? (
            <Button
              size="sm"
              variant="primary"
              icon="swap_horiz"
              onClick={() => {
                setCoverForm({
                  routeId: selectedRoute?.id || activeRoutes[0]?.id || '',
                  coverStaffId: '',
                  startDate: formatIstDate(),
                  endDate: formatIstDate(),
                  reason: '',
                });
                setCoverModalOpen(true);
              }}
            >
              Assign Temp Cover
            </Button>
          ) : null
        }
      >
        <DataTable
          columns={[
            {
              key: 'route',
              label: 'Route',
              render: (a) => <span className="font-semibold text-slate-900">{a.route_name || routes.find((r) => r.id === a.route_id)?.name || 'Route'}</span>,
            },
            {
              key: 'cover',
              label: 'Cover Staff',
              render: (a) => (
                <div>
                  <p className="font-semibold text-slate-900">{a.cover_staff_name}</p>
                  <p className="text-xs text-slate-500">Replacing {a.original_staff_name || 'Unassigned'}</p>
                </div>
              ),
            },
            {
              key: 'dates',
              label: 'Dates (IST)',
              render: (a) => (
                <span className="text-xs">
                  {formatIstDateDisplay(a.start_date, { compact: true })} → {formatIstDateDisplay(a.end_date, { compact: true })}
                </span>
              ),
            },
            {
              key: 'reason',
              label: 'Reason',
              render: (a) => <span className="text-xs text-slate-600">{a.reason || '—'}</span>,
            },
            {
              key: 'end',
              label: 'Action',
              render: (a) =>
                canSubstitute ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={endTempCoverMutation.isPending}
                    onClick={() => endTempCoverMutation.mutate({ assignmentId: a.id })}
                  >
                    End Cover
                  </Button>
                ) : null,
            },
          ]}
          rows={tempCovers}
          loading={tempCoversQuery.isLoading}
          emptyTitle="No active temporary route cover"
          emptyDescription="Assign temporary cover here whenever a primary cleaner is on leave."
        />
      </Card>

      {/* Assign Temporary Route Cover Dialog */}
      <Dialog
        open={coverModalOpen}
        onClose={() => setCoverModalOpen(false)}
        title="Assign Temporary Route Cover"
        subtitle="Automatically covers pending DCC daily jobs on matching dates."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCoverModalOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={createTempCoverMutation.isPending}
              onClick={() => {
                if (!coverForm.routeId || !coverForm.coverStaffId) return toast.error('Route and cover staff are required.');
                createTempCoverMutation.mutate(coverForm);
              }}
            >
              Save Route Cover
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Select
            label="DCC Route"
            value={coverForm.routeId}
            options={[{ value: '', label: 'Select route…' }, ...activeRoutes.map((r) => ({ value: r.id, label: r.name }))]}
            onChange={(e) => setCoverForm((f) => ({ ...f, routeId: e.target.value }))}
          />
          <Select
            label="Cover Staff (DCC-Capable)"
            value={coverForm.coverStaffId}
            options={dccStaffOptions.filter((o) => o.value !== '')}
            onChange={(e) => setCoverForm((f) => ({ ...f, coverStaffId: e.target.value }))}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="Start Date (IST)"
              value={coverForm.startDate}
              clearable={false}
              onChange={(val) => setCoverForm((f) => ({ ...f, startDate: val }))}
            />
            <DatePicker
              label="End Date (IST)"
              value={coverForm.endDate}
              minDate={coverForm.startDate}
              clearable={false}
              onChange={(val) => setCoverForm((f) => ({ ...f, endDate: val }))}
            />
          </div>
          <Input
            label="Reason"
            placeholder="e.g., Primary cleaner on leave"
            value={coverForm.reason}
            onChange={(e) => setCoverForm((f) => ({ ...f, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Create / Edit Route Dialog */}
      <Dialog
        open={routeModalOpen}
        onClose={() => setRouteModalOpen(false)}
        title={editingRoute ? `Edit Route · ${editingRoute.name}` : 'Create DCC Route'}
        subtitle="Configure route name, operational area, and assigned DCC staff."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRouteModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="route-upsert-form"
              variant="primary"
              loading={createRouteMutation.isPending || updateRouteMutation.isPending}
            >
              {editingRoute ? 'Save Changes' : 'Create Route'}
            </Button>
          </div>
        }
      >
        <form id="route-upsert-form" onSubmit={handleSaveRoute} className="space-y-4">
          <Input
            label="Route Name"
            required
            placeholder="e.g., Lanka Morning Route A"
            value={routeForm.name}
            onChange={(e) => setRouteForm((f) => ({ ...f, name: e.target.value }))}
          />
          <Input
            label="Operational Area"
            placeholder="e.g., Varanasi / Lanka"
            value={routeForm.area}
            onChange={(e) => setRouteForm((f) => ({ ...f, area: e.target.value }))}
          />
          <Select
            label="Assigned DCC Staff"
            value={routeForm.staffId}
            options={dccStaffOptions}
            hint="Only active staff with DCC capability are listed."
            onChange={(e) => setRouteForm((f) => ({ ...f, staffId: e.target.value }))}
          />
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={routeForm.isActive}
              onChange={(e) => setRouteForm((f) => ({ ...f, isActive: e.target.checked }))}
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            Route is active for daily DCC scheduling
          </label>
        </form>
      </Dialog>
    </div>
  );
}
