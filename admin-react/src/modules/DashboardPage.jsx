import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { restRequest, formatIstDate } from '../lib/apiClient';
import { useBusinessUnitsQuery, useCitiesQuery, useZonesQuery } from '../lib/referenceQueries';
import { useAuth } from '../lib/authContext';
import { Button } from '../components/ui';
import './commandCentre/commandCentre.css';
import { buildPriorityActionItems, indexWidgetsByKey } from './commandCentre/commandCentreHelpers';
import {
  BusinessHealthSection,
  DailyOperationsSection,
  ExecutiveKpiStrip,
  GlobalCommandHeader,
  PerformanceAnalyticsSection,
  PriorityActionInbox,
  ScheduleCapacitySection,
  WorkforceCommandSection,
} from './commandCentre/CommandCentreSections';

export default function DashboardPage() {
  const { user, hasPermission } = useAuth();
  const todayIst = formatIstDate();
  const [selectedDate, setSelectedDate] = useState(todayIst);
  const [businessUnitId, setBusinessUnitId] = useState('');
  const [cityId, setCityId] = useState('');
  const [zoneId, setZoneId] = useState('');

  // Optional Organizational Hierarchy lists for scope filtering
  const canReadOrg = hasPermission('org.read');
  const busQuery = useBusinessUnitsQuery({ enabled: canReadOrg });
  const citiesQuery = useCitiesQuery({ businessUnitId, enabled: canReadOrg });
  const zonesQuery = useZonesQuery({ cityId, enabled: canReadOrg });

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
  const widgets = useMemo(() => overview?.widgets || [], [overview]);
  const readiness = overview?.readiness || null;
  const widgetsByKey = useMemo(() => indexWidgetsByKey(widgets), [widgets]);

  // Derive alerts directly from Widget 12 in overview (avoids redundant 2nd /alerts round-trip)
  const alertsData = useMemo(() => {
    if (!overview) return null;
    const w12 = widgetsByKey.get('alerts_requiring_manager_action');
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
  }, [overview, widgets, widgetsByKey]);

  const businessUnits = busQuery.data?.businessUnits || busQuery.data?.items || [];
  const cities = citiesQuery.data?.cities || citiesQuery.data?.items || [];
  const zones = zonesQuery.data?.zones || zonesQuery.data?.items || [];

  const isLoading = overviewQuery.isLoading;
  const isUpdating = overviewQuery.isFetching && !overviewQuery.isLoading;
  const scopeParams = useMemo(
    () => ({ businessUnitId, cityId, zoneId }),
    [businessUnitId, cityId, zoneId]
  );

  const priorityItems = useMemo(
    () =>
      overview
        ? buildPriorityActionItems({
            widgetsByKey,
            alertsData,
            selectedDate,
            scopeParams,
            hasPermission,
          })
        : [],
    [overview, widgetsByKey, alertsData, selectedDate, scopeParams, hasPermission]
  );

  return (
    <div className="cwp-cc-root space-y-5">
      {/* A. Global Command Header */}
      <GlobalCommandHeader
        selectedDate={selectedDate}
        todayIst={todayIst}
        onDateChange={setSelectedDate}
        user={user}
        businessUnits={businessUnits}
        cities={cities}
        zones={zones}
        businessUnitId={businessUnitId}
        cityId={cityId}
        zoneId={zoneId}
        onBusinessUnitChange={(val) => {
          setBusinessUnitId(val);
          setCityId('');
          setZoneId('');
        }}
        onCityChange={(val) => {
          setCityId(val);
          setZoneId('');
        }}
        onZoneChange={setZoneId}
        readiness={readiness}
        generatedAt={overview?.generatedAt}
        isFetching={overviewQuery.isFetching}
        onRefresh={() => overviewQuery.refetch()}
      />

      {/* Error State */}
      {overviewQuery.error && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <strong>Unable to load Command Centre:</strong>{' '}
            {overviewQuery.error?.message || 'Please try again.'}
          </div>
          <Button variant="secondary" size="sm" onClick={() => overviewQuery.refetch()}>
            Retry
          </Button>
        </div>
      )}

      {/* Loading Skeleton State */}
      {isLoading && !overview && (
        <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading Command Centre">
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-24 rounded-xl bg-slate-200/70 animate-pulse" />
            ))}
          </div>
          <div className="h-28 rounded-xl bg-slate-200/70 animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="h-64 rounded-xl bg-slate-200/70 animate-pulse" />
            <div className="h-64 rounded-xl bg-slate-200/70 animate-pulse" />
          </div>
        </div>
      )}

      {/* Executive Operations Command Centre Body */}
      {!isLoading && overview && (
        <div
          className={`space-y-5 transition-opacity ${isUpdating ? 'cwp-cc-updating' : ''}`}
          aria-busy={isUpdating || undefined}
        >
          {isUpdating && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-2 rounded-xl bg-sky-50/90 border border-sky-200/80 px-3 py-1.5 text-xs text-sky-900"
            >
              <span className="font-medium">Updating Command Centre metrics for selected scope…</span>
              <span className="text-[11px] text-sky-700 tabular-nums">Syncing</span>
            </div>
          )}

          {/* B. Executive KPI Strip */}
          <ExecutiveKpiStrip
            widgetsByKey={widgetsByKey}
            priorityCount={priorityItems.length}
            selectedDate={selectedDate}
            scopeParams={scopeParams}
            hasPermission={hasPermission}
          />

          {/* C. Priority Action Inbox */}
          {alertsData && (
            <PriorityActionInbox
              priorityItems={priorityItems}
              alertsData={alertsData}
              unavailableSourcesCount={
                widgetsByKey.get('alerts_requiring_manager_action')?.metrics?.unavailableSourcesCount ??
                alertsData.unavailableAlertSources?.length ??
                0
              }
            />
          )}

          {/* D. Daily Operations */}
          <DailyOperationsSection
            widgetsByKey={widgetsByKey}
            selectedDate={selectedDate}
            scopeParams={scopeParams}
            hasPermission={hasPermission}
          />

          {/* E. Workforce Command */}
          <WorkforceCommandSection
            widgetsByKey={widgetsByKey}
            selectedDate={selectedDate}
            scopeParams={scopeParams}
            hasPermission={hasPermission}
          />

          {/* F. Performance Analytics */}
          <PerformanceAnalyticsSection widgetsByKey={widgetsByKey} />

          {/* G. Business Health */}
          <BusinessHealthSection
            widgetsByKey={widgetsByKey}
            selectedDate={selectedDate}
            scopeParams={scopeParams}
            hasPermission={hasPermission}
          />

          {/* H. Schedule & Capacity */}
          <ScheduleCapacitySection
            widgetsByKey={widgetsByKey}
            selectedDate={selectedDate}
            scopeParams={scopeParams}
            hasPermission={hasPermission}
          />
        </div>
      )}
    </div>
  );
}
