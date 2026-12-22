import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { restRequest, formatIstDate, formatCurrency } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { buildDrillDownHref } from '../lib/drillDown';
import { Button, Card, DatePicker, StatusBadge } from '../components/ui';

const STATUS_BADGE_MAP = {
  available: { label: 'Live PG', tone: 'success' },
  partial: { label: 'Partial PG', tone: 'warning' },
  unavailable: { label: 'Not Integrated', tone: 'neutral' },
  restricted: { label: 'Restricted (D-17)', tone: 'info' },
  error: { label: 'Error', tone: 'danger' },
};

const SEVERITY_TONE = {
  critical: 'danger',
  high: 'warning',
  medium: 'info',
  info: 'neutral',
};

function resolveWidgetDrillDownHref(widget, { selectedDate, scopeParams, hasPermission }) {
  const scope = {
    ...(scopeParams.businessUnitId ? { businessUnitId: scopeParams.businessUnitId } : {}),
    ...(scopeParams.cityId ? { cityId: scopeParams.cityId } : {}),
    ...(scopeParams.zoneId ? { zoneId: scopeParams.zoneId } : {}),
  };

  switch (widget.key) {
    case 'todays_dcc_expected_work':
      return buildDrillDownHref('/operations', { tab: 'dcc', date: selectedDate, ...scope });
    case 'todays_other_bookings':
      return buildDrillDownHref('/operations', { tab: 'jobs', date: selectedDate, ...scope });
    case 'unassigned_work_queue':
      return buildDrillDownHref('/bookings', { tab: 'unassigned', assigned: 'unassigned', date: selectedDate, ...scope });
    case 'overdue_and_carry_forward':
      return buildDrillDownHref('/operations', { tab: 'exceptions', status: 'overdue', ...scope });
    case 'wip_and_completed_work':
      return buildDrillDownHref('/operations', { tab: 'jobs', status: 'completed', date: selectedDate, ...scope });
    case 'customer_unavailable_and_skipped':
      return buildDrillDownHref('/operations', { tab: 'dcc', status: 'car_not_available', date: selectedDate, ...scope });
    case 'staff_attendance_and_availability':
      return buildDrillDownHref('/staff', { date: selectedDate, ...scope });
    case 'upcoming_bookings_and_slots':
      return buildDrillDownHref('/bookings', { tab: 'calendar', date: selectedDate, ...scope });
    case 'solar_amc_scheduled_visits':
      return hasPermission('ops.contracts.read')
        ? buildDrillDownHref('/contracts', { tab: 'contracts', category: 'solar_amc', ...scope })
        : null;
    case 'expiring_packages_and_entitlements':
      return hasPermission('ops.contracts.read')
        ? buildDrillDownHref('/contracts', { tab: 'watchlist', ...scope })
        : null;
    case 'unpaid_and_overdue_invoices':
      return hasPermission('finance.ar.view') || hasPermission('finance.payment.record')
        ? buildDrillDownHref('/finance', { ...scope })
        : buildDrillDownHref('/bookings', { paymentStatus: 'unpaid', ...scope });
    case 'alerts_requiring_manager_action':
      return buildDrillDownHref('/operations', { tab: 'exceptions', date: selectedDate, ...scope });
    default:
      return widget.drillDown?.route ? buildDrillDownHref(widget.drillDown.route, scope) : null;
  }
}

function resolveAlertTargetHref(alert, { selectedDate, scopeParams }) {
  const scope = {
    ...(scopeParams.businessUnitId ? { businessUnitId: scopeParams.businessUnitId } : {}),
    ...(scopeParams.cityId ? { cityId: scopeParams.cityId } : {}),
    ...(scopeParams.zoneId ? { zoneId: scopeParams.zoneId } : {}),
  };

  switch (alert.id) {
    case 'alert-unassigned-work':
      return buildDrillDownHref('/bookings', { tab: 'unassigned', assigned: 'unassigned', date: selectedDate, ...scope });
    case 'alert-overdue-special-jobs':
      return buildDrillDownHref('/operations', { tab: 'exceptions', status: 'overdue', ...scope });
    case 'alert-awaiting-verify':
      return buildDrillDownHref('/operations', { tab: 'jobs', status: 'completed', date: selectedDate, ...scope });
    case 'alert-repeat-cna':
      return buildDrillDownHref('/operations', { tab: 'dcc', status: 'car_not_available', ...scope });
    case 'alert-expired-still-active':
      return buildDrillDownHref('/contracts', { tab: 'contracts', filter: 'expired', status: 'active', ...scope });
    case 'alert-outside-geofence':
      return buildDrillDownHref('/staff', { date: selectedDate, ...scope });
    case 'alert-pending-payments':
      return buildDrillDownHref('/finance', { ...scope });
    default:
      return buildDrillDownHref(alert.targetRoute || '/dashboard', scope);
  }
}

function MetricTile({ label, value, sub = null, href = null }) {
  const inner = (
    <div
      className={`rounded-xl bg-slate-50 border border-slate-200/70 px-3 py-2 min-w-0 ${
        href ? 'hover:border-blue-300 hover:bg-blue-50/40 transition-colors' : ''
      }`}
    >
      <div className="text-[11px] font-medium text-slate-500 truncate">{label}</div>
      <div className="text-base font-bold text-slate-900 mt-0.5 truncate">{value}</div>
      {sub && <div className="text-[10px] text-slate-500 mt-0.5 truncate">{sub}</div>}
    </div>
  );
  return href ? <Link href={href}>{inner}</Link> : inner;
}

function renderWidgetMetrics(widget, { selectedDate, scopeParams, hasPermission }) {
  const m = widget.metrics;
  if (!m) return null;

  const canOp = hasPermission('ops.work.verify') || hasPermission('ops.routes.manage');
  const canBookings = hasPermission('ops.bookings.manage');
  const canContracts = hasPermission('ops.contracts.read');
  const canFinance = hasPermission('finance.ar.view');
  const scope = {
    ...(scopeParams.businessUnitId ? { businessUnitId: scopeParams.businessUnitId } : {}),
    ...(scopeParams.cityId ? { cityId: scopeParams.cityId } : {}),
    ...(scopeParams.zoneId ? { zoneId: scopeParams.zoneId } : {}),
  };

  switch (widget.key) {
    case 'todays_dcc_expected_work':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Total Scheduled"
            value={m.totalJobs}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Completed"
            value={m.completed}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'completed', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Pending"
            value={m.pending}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'auto_generated', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Car Not Avail / Missed"
            value={`${m.carNotAvailable} / ${m.missed}`}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: m.missed > 0 ? 'missed' : 'car_not_available', date: selectedDate, ...scope }) : null}
          />
        </div>
      );
    case 'todays_other_bookings':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Total Today"
            value={m.totalJobs}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Done (Comp / Ver)"
            value={m.done}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'completed', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="In Progress"
            value={m.inProgress}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'in_progress', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Wash / Solar / Detail"
            value={`${m.carWash} / ${m.solar} / ${m.detailing}`}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', category: m.solar > 0 ? 'solar' : m.detailing > 0 ? 'detailing' : 'car_wash', date: selectedDate, ...scope }) : null}
          />
        </div>
      );
    case 'unassigned_work_queue':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Total Unassigned"
            value={m.totalUnassigned}
            href={canBookings ? buildDrillDownHref('/bookings', { tab: 'unassigned', assigned: 'unassigned', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Unassigned Special"
            value={m.unassignedSpecialJobs}
            href={canBookings ? buildDrillDownHref('/bookings', { tab: 'unassigned', ...scope }) : null}
          />
          <MetricTile
            label="Un-routed DCC Cars"
            value={m.unroutedDccVehicles}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'routes', ...scope }) : null}
          />
        </div>
      );
    case 'overdue_and_carry_forward':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Overdue Special Jobs"
            value={m.overdueSpecialJobs}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'exceptions', status: 'overdue', ...scope }) : null}
          />
          <MetricTile
            label="DCC Carry-Forward"
            value={m.carryForwardPending !== null ? m.carryForwardPending : 'Unavailable'}
            sub={m.carryForwardStatus === 'unavailable' ? 'Unavailable' : null}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'exceptions', ...scope }) : null}
          />
        </div>
      );
    case 'wip_and_completed_work':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Special In Progress"
            value={m.inProgressSpecialJobs}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'in_progress', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Awaiting Verify"
            value={m.awaitingVerificationSpecialJobs}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'completed', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Verified Special"
            value={m.verifiedSpecialJobs}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'verified', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="DCC Completed"
            value={m.completedDccJobsToday}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'completed', date: selectedDate, ...scope }) : null}
          />
        </div>
      );
    case 'customer_unavailable_and_skipped':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Unavailable Today"
            value={m.customerUnavailableToday}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'car_not_available', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Unavailable (7d)"
            value={m.customerUnavailable7d}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'exceptions', ...scope }) : null}
          />
          <MetricTile label="Repeat Streak (>=2d)" value={m.repeatUnavailableVehicles} />
          <MetricTile
            label="Customer Skipped"
            value={m.customerSkippedToday !== null ? m.customerSkippedToday : 'Unavailable'}
            sub={m.customerSkippedStatus === 'unavailable' ? 'Unavailable' : null}
          />
        </div>
      );
    case 'closures_and_schedule_conflicts':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Active Closures"
            value={m.activeClosuresToday ?? 0}
            href={canBookings ? buildDrillDownHref('/bookings', { tab: 'slots', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Special Working Days"
            value={m.specialWorkingDaysToday ?? 0}
            href={canBookings ? buildDrillDownHref('/bookings', { tab: 'slots', date: selectedDate, ...scope }) : null}
          />
          <MetricTile
            label="Reserved Slots"
            value={m.reservedSlotsToday ?? 0}
            href={canBookings ? buildDrillDownHref('/bookings', { tab: 'calendar', date: selectedDate, ...scope }) : null}
          />
        </div>
      );
    case 'upcoming_solar_amc_visits':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Active Solar Contracts"
            value={m.activeSolarContracts ?? 0}
            href={canContracts ? buildDrillDownHref('/contracts', { category: 'solar', ...scope }) : null}
          />
          <MetricTile
            label="Upcoming Visits (30d)"
            value={m.upcoming30dVisits ?? 0}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', category: 'solar', ...scope }) : null}
          />
          <MetricTile
            label="Recent Inspections (30d)"
            value={m.recentInspections30d ?? 0}
            href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', category: 'solar', ...scope }) : null}
          />
        </div>
      );
    case 'staff_attendance_and_availability':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile label="Active Crew" value={m.activeStaffTotal} />
          <MetricTile label="Checked In / Out" value={`${m.checkedIn} / ${m.checkedOut}`} />
          <MetricTile label="Leave / Off / Absent" value={`${m.onLeave} / ${m.weeklyOff} / ${m.absent}`} />
          <MetricTile label="Unlogged / Outside GPS" value={`${m.unloggedStaff} / ${m.outsideGeofence}`} />
        </div>
      );
    case 'expiring_packages_and_entitlements':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Active Bookings"
            value={m.activeBookings}
            href={canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', status: 'active', ...scope }) : null}
          />
          <MetricTile
            label="Expiring (7d)"
            value={m.expiringRenewals7d}
            href={canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', filter: 'expiring', ...scope }) : null}
          />
          <MetricTile
            label="Expired Still Active"
            value={m.expiredStillActive}
            href={canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', filter: 'expired', status: 'active', ...scope }) : null}
          />
          <MetricTile
            label="Low-Credit Entitlements"
            value={m.lowCreditEntitlements !== null && m.lowCreditEntitlements !== undefined ? m.lowCreditEntitlements : 'Unavailable'}
            sub={m.entitlementsStatus === 'available' ? 'Active (<=1 credit)' : 'Unavailable'}
            href={canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', ...scope }) : null}
          />
        </div>
      );
    case 'unpaid_and_overdue_invoices':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile
            label="Pending Verification"
            value={formatCurrency(m.pendingVerificationAmount)}
            sub={`${m.pendingVerificationCount} payment(s)`}
            href={canFinance ? buildDrillDownHref('/finance', { tab: 'verification', ...scope }) : null}
          />
          <MetricTile
            label="Active Booking Dues"
            value={formatCurrency(m.activeDuesAmount)}
            sub={`${m.activeDuesCount} booking(s)`}
            href={canBookings ? buildDrillDownHref('/bookings', { paymentStatus: 'unpaid', ...scope }) : null}
          />
          <MetricTile
            label="Confirmed Collections"
            value={formatCurrency(m.confirmedCollections)}
            sub={`Credit: ${formatCurrency(m.unallocatedCreditAmount)}`}
            href={canFinance ? buildDrillDownHref('/finance', { ...scope }) : null}
          />
          <MetricTile
            label="Overdue GST Invoices"
            value={m.overdueInvoicesCount !== null && m.overdueInvoicesCount !== undefined ? m.overdueInvoicesCount : 'Unavailable'}
            sub={m.gstInvoicesStatus === 'available' ? 'Past due open balance' : 'Unavailable'}
            href={canFinance ? buildDrillDownHref('/finance', { tab: 'billing', ...scope }) : null}
          />
        </div>
      );
    case 'alerts_requiring_manager_action':
      return (
        <div className="grid grid-cols-2 gap-2">
          <MetricTile label="Active Alerts" value={m.totalAlerts} />
          <MetricTile label="Unintegrated Sources" value={m.unavailableSourcesCount} />
        </div>
      );
    default:
      return null;
  }
}

export default function DashboardPage() {
  const { user, hasPermission } = useAuth();
  const todayIst = formatIstDate();
  const [selectedDate, setSelectedDate] = useState(todayIst);
  const [statusFilter, setStatusFilter] = useState('all');
  const [businessUnitId, setBusinessUnitId] = useState('');
  const [cityId, setCityId] = useState('');
  const [zoneId, setZoneId] = useState('');

  // Optional Organizational Hierarchy lists for scope filtering
  const busQuery = useQuery({
    queryKey: ['org', 'business-units'],
    queryFn: () => restRequest('/api/v1/org/business-units').catch(() => ({ businessUnits: [] })),
    enabled: hasPermission('org.read'),
    staleTime: 120_000,
  });

  const citiesQuery = useQuery({
    queryKey: ['org', 'cities', businessUnitId],
    queryFn: () =>
      restRequest(`/api/v1/org/cities${businessUnitId ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : ''}`).catch(() => ({ cities: [] })),
    enabled: hasPermission('org.read'),
    staleTime: 120_000,
  });

  const zonesQuery = useQuery({
    queryKey: ['org', 'zones', cityId],
    queryFn: () => restRequest(`/api/v1/org/zones${cityId ? `?cityId=${encodeURIComponent(cityId)}` : ''}`).catch(() => ({ zones: [] })),
    enabled: hasPermission('org.read') && Boolean(cityId),
    staleTime: 120_000,
  });

  const scopeQueryString = useMemo(() => {
    const sp = new URLSearchParams();
    sp.set('date', selectedDate);
    if (businessUnitId) sp.set('businessUnitId', businessUnitId);
    if (cityId) sp.set('cityId', cityId);
    if (zoneId) sp.set('zoneId', zoneId);
    return sp.toString();
  }, [selectedDate, businessUnitId, cityId, zoneId]);

  const overviewQuery = useQuery({
    queryKey: ['command-centre', 'overview', selectedDate, businessUnitId, cityId, zoneId],
    queryFn: () => restRequest(`/api/v1/command-centre/overview?${scopeQueryString}`),
    staleTime: 30_000,
  });

  const overview = overviewQuery.data || null;
  const widgets = overview?.widgets || [];
  const readiness = overview?.readiness || null;

  // Derive alerts directly from Widget 12 in overview (avoids redundant 2nd /alerts round-trip)
  const alertsData = useMemo(() => {
    if (!overview) return null;
    const w12 = widgets.find((w) => w.key === 'alerts_requiring_manager_action');
    const unavailableAlertSources = widgets
      .filter((w) => w.status === 'unavailable')
      .map((w) => ({
        widgetKey: w.key,
        title: w.title,
        reason: w.unavailableReason,
        missingDependencies: w.missingDependencies || [],
      }));
    return {
      operationalDate: overview.operationalDate,
      timezone: overview.timezone,
      status: w12 ? w12.status : 'unavailable',
      alerts: w12?.metrics?.alerts || [],
      unavailableAlertSources,
    };
  }, [overview, widgets]);

  const businessUnits = busQuery.data?.businessUnits || busQuery.data?.items || [];
  const cities = citiesQuery.data?.cities || citiesQuery.data?.items || [];
  const zones = zonesQuery.data?.zones || zonesQuery.data?.items || [];

  const filteredWidgets = useMemo(() => {
    if (statusFilter === 'all') return widgets;
    return widgets.filter((w) => w.status === statusFilter);
  }, [widgets, statusFilter]);

  const isLoading = overviewQuery.isLoading;
  const scopeParams = { businessUnitId, cityId, zoneId };

  return (
    <div className="space-y-6">
      {/* Control Bar & Honesty Banner */}
      <Card
        title="Operational Command Centre"
        subtitle={`Asia/Kolkata Date: ${selectedDate} · Role: ${user?.role || 'admin'}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {businessUnits.length > 0 ? (
              <select
                aria-label="Business Unit filter"
                value={businessUnitId}
                onChange={(e) => {
                  setBusinessUnitId(e.target.value);
                  setCityId('');
                  setZoneId('');
                }}
                className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-800 bg-white"
              >
                <option value="">All Business Units</option>
                {businessUnits.map((bu) => (
                  <option key={bu.id} value={bu.id}>
                    {bu.name || bu.code}
                  </option>
                ))}
              </select>
            ) : null}
            {cities.length > 0 ? (
              <select
                aria-label="City filter"
                value={cityId}
                onChange={(e) => {
                  setCityId(e.target.value);
                  setZoneId('');
                }}
                className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-800 bg-white"
              >
                <option value="">All Cities</option>
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : null}
            {zones.length > 0 ? (
              <select
                aria-label="Zone filter"
                value={zoneId}
                onChange={(e) => setZoneId(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-800 bg-white"
              >
                <option value="">All Zones</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
            ) : null}
            <DatePicker
              aria-label="Operational Date (IST)"
              value={selectedDate}
              onChange={(val) => setSelectedDate(val || todayIst)}
              clearable={false}
              showRelative
              className="min-w-[230px]"
            />
            {selectedDate !== todayIst && (
              <Button variant="ghost" size="sm" onClick={() => setSelectedDate(todayIst)}>
                Today
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              icon="refresh"
              loading={overviewQuery.isFetching}
              onClick={() => {
                overviewQuery.refetch();
              }}
            >
              Refresh
            </Button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              label={
                readiness?.productionReady
                  ? 'Production Live · PostgreSQL Active (Migrations 001–058)'
                  : readiness?.pgConfigured
                    ? 'PostgreSQL Connected · Partial Telemetry'
                    : readiness
                      ? 'Database Disconnected / Unavailable'
                      : 'Checking Readiness...'
              }
              tone={readiness?.productionReady ? 'success' : readiness?.pgConfigured ? 'warning' : 'neutral'}
              dot
            />
            {readiness && (
              <span className="text-xs text-slate-600">
                {readiness.availableWidgets} Live · {readiness.partialWidgets} Partial · {readiness.unavailableWidgets} Not Integrated · {readiness.restrictedWidgets} Restricted
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter widgets by status">
            {[
              { id: 'all', label: 'All (12)' },
              { id: 'partial', label: 'Partial PG' },
              { id: 'unavailable', label: 'Not Integrated' },
              { id: 'restricted', label: 'Restricted' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  statusFilter === f.id
                    ? 'bg-[#0E141B] text-[#05EAF5] border-[#0E141B]'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {readiness && !readiness.productionReady && (readiness.pendingMigrations || []).length > 0 && (
          <p className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200/80 rounded-xl px-3 py-2">
            <strong>Foundation Notice:</strong> Widgets backed by unexecuted migrations (
            {readiness.pendingMigrations.join(', ')}
            ) explicitly show <em>Not Integrated</em> instead of synthetic zeroes until PostgreSQL persistence adapters are wired.
          </p>
        )}
      </Card>

      {/* Error State */}
      {(overviewQuery.error || alertsQuery.error) && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <strong>Unable to load Command Centre:</strong>{' '}
            {(overviewQuery.error || alertsQuery.error)?.message || 'Unexpected API error'}
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              overviewQuery.refetch();
              alertsQuery.refetch();
            }}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Loading Skeleton State */}
      {isLoading && !overview && (
        <div className="space-y-4" aria-busy="true" aria-label="Loading Command Centre widgets">
          <div className="h-28 rounded-2xl bg-slate-200/70 animate-pulse" />
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-44 rounded-2xl bg-slate-200/70 animate-pulse" />
            ))}
          </div>
        </div>
      )}

      {/* Priority Manager Action Alerts Inbox */}
      {!isLoading && alertsData && (
        <Card
          title="Priority Manager Action Inbox"
          subtitle="Aggregated strictly from verified PostgreSQL signals permitted for your D-17 role"
          actions={
            <StatusBadge
              label={`${alertsData.alerts?.length || 0} Active Alert(s)`}
              tone={(alertsData.alerts?.length || 0) > 0 ? 'warning' : 'success'}
            />
          }
        >
          {(alertsData.alerts || []).length === 0 ? (
            <div className="py-4 text-center space-y-1">
              <p className="text-sm font-medium text-slate-700">No active alerts in integrated PostgreSQL sources.</p>
              {(alertsData.unavailableAlertSources || []).length > 0 && (
                <p className="text-xs text-slate-500">
                  {alertsData.unavailableAlertSources.length} domain(s) are not yet PostgreSQL-integrated and do not emit alerts.
                </p>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {alertsData.alerts.map((alert) => (
                <div key={alert.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <StatusBadge
                      label={String(alert.severity || 'info').toUpperCase()}
                      tone={SEVERITY_TONE[alert.severity] || 'neutral'}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900">{alert.title}</div>
                      <div className="text-[11px] text-slate-500">
                        Source: {alert.source}
                        {alert.amount != null ? ` · Amount: ${formatCurrency(alert.amount)}` : ''}
                      </div>
                    </div>
                  </div>
                  <Link href={resolveAlertTargetHref(alert, { selectedDate, scopeParams })}>
                    <Button variant="secondary" size="sm" icon="arrow_forward">
                      {alert.actionLabel || 'Open'}
                    </Button>
                  </Link>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* 12 Operational Widgets Grid */}
      {!isLoading && overview && (
        filteredWidgets.length === 0 ? (
          <Card title="No Matching Widgets">
            <p className="text-sm text-slate-600">No widgets match the selected status filter.</p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredWidgets.map((widget) => {
              const badge = STATUS_BADGE_MAP[widget.status] || STATUS_BADGE_MAP.unavailable;
              const drillHref = resolveWidgetDrillDownHref(widget, { selectedDate, scopeParams, hasPermission });
              return (
                <article
                  key={widget.key}
                  className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 flex flex-col justify-between gap-3 min-w-0"
                >
                  <div className="space-y-3">
                    <header className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Widget #{widget.number}
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 leading-snug">{widget.title}</h3>
                      </div>
                      <StatusBadge label={badge.label} tone={badge.tone} className="shrink-0" />
                    </header>

                    <p className="text-xs text-slate-500 leading-relaxed">{widget.description}</p>

                    {widget.status === 'restricted' ? (
                      <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-3 text-xs text-slate-600">
                        {widget.unavailableReason}
                      </div>
                    ) : widget.status === 'unavailable' ? (
                      <div className="rounded-xl bg-slate-50 border border-dashed border-slate-300 p-3 space-y-1.5">
                        <div className="text-xs font-semibold text-slate-700">Data Source Not Yet Integrated</div>
                        <p className="text-[11px] text-slate-500 leading-relaxed">{widget.unavailableReason}</p>
                        {widget.missingDependencies?.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {widget.missingDependencies.map((dep) => (
                              <span key={dep} className="px-1.5 py-0.5 rounded bg-slate-200/70 text-[10px] font-mono text-slate-700">
                                {dep}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {renderWidgetMetrics(widget, { selectedDate, scopeParams, hasPermission })}
                        {widget.unavailableReason && (
                          <p className="text-[11px] text-amber-700 bg-amber-50/70 border border-amber-200/60 rounded-lg px-2.5 py-1.5">
                            {widget.unavailableReason}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <footer className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400 truncate" title={widget.actualSource || widget.canonicalSource}>
                      {widget.actualSource || widget.canonicalSource}
                    </span>
                    {widget.status !== 'restricted' && drillHref && (
                      <Link
                        href={drillHref}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 shrink-0"
                      >
                        <span>{widget.drillDown?.label || 'Open View'}</span>
                        <span className="material-symbols-outlined text-[14px]" aria-hidden="true">arrow_forward</span>
                      </Link>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
