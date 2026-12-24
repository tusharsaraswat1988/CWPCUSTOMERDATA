import React, { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { formatCurrency } from '../../lib/apiClient';
import { formatIstTime } from '../../lib/dateTime';
import { buildDrillDownHref } from '../../lib/drillDown';
import { AppIcon, Button, DatePicker, StatusBadge } from '../../components/ui';
import {
  buildScopeParams,
  isWidgetVisibleAndReady,
  resolveWidgetDrillDownHref,
  sanitizeDashboardCopy,
  SEVERITY_TONE,
  STATUS_BADGE_MAP,
} from './commandCentreHelpers';
import {
  AttendanceDistributionChart,
  DailyWorkCompletionChart,
  FinancialMixBar,
  SegmentedProgressBar,
  ServiceWorkloadChart,
  UnavailableTrendNotice,
} from './CommandCentreCharts';

/* ==========================================================================
   Shared Primitives
   ========================================================================== */

function useCountUp(targetValue, enabled = true) {
  const numeric = typeof targetValue === 'number' && Number.isFinite(targetValue) ? targetValue : null;
  const [display, setDisplay] = useState(numeric ?? 0);

  useEffect(() => {
    if (numeric === null || !enabled) {
      setDisplay(numeric ?? 0);
      return undefined;
    }
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced || numeric === 0) {
      setDisplay(numeric);
      return undefined;
    }
    let frameId;
    const duration = 360;
    const start = performance.now();
    const tick = (now) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(numeric * eased));
      if (progress < 1) frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [numeric, enabled]);

  return numeric !== null ? display : targetValue;
}

function SectionHeader({ icon, title, subtitle, badge, actionHref, actionLabel }) {
  return (
    <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        {icon && (
          <div className="w-8 h-8 rounded-lg bg-[#0E141B] text-[#05EAF5] flex items-center justify-center shrink-0">
            <AppIcon name={icon} size={17} />
          </div>
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-bold text-[#0E141B] tracking-tight">{title}</h2>
            {badge}
          </div>
          {subtitle && <p className="text-xs text-slate-500 line-clamp-1">{subtitle}</p>}
        </div>
      </div>
      {actionHref && (
        <Link
          href={actionHref}
          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 shrink-0"
        >
          <span>{actionLabel || 'Open'}</span>
          <AppIcon name="arrow_forward" size={14} />
        </Link>
      )}
    </div>
  );
}

function MetricTile({ label, value, sub = null, href = null, highlight = 'default', className = '' }) {
  const highlightStyles = {
    default: 'text-[#0E141B]',
    success: 'text-emerald-700',
    warning: 'text-amber-700',
    danger: 'text-rose-700',
  };
  const inner = (
    <div className={`cwp-cc-tile px-3 py-2.5 min-w-0 ${href ? 'cwp-cc-tile--interactive' : ''} ${className}`}>
      <div className="text-[11px] font-medium text-slate-500 truncate">{label}</div>
      <div className={`text-base font-bold mt-0.5 truncate tabular-nums ${highlightStyles[highlight] || highlightStyles.default}`}>
        {value}
      </div>
      {sub && <div className="text-[10px] text-slate-500 mt-0.5 truncate">{sub}</div>}
    </div>
  );
  return href ? <Link href={href} className={className}>{inner}</Link> : inner;
}

function WidgetUnavailableBox({ widget }) {
  if (!widget) return null;
  if (widget.status === 'restricted') {
    return (
      <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-3 text-xs text-slate-600">
        Restricted for your role ({widget.title}).
      </div>
    );
  }
  if (widget.status === 'unavailable') {
    return (
      <div className="rounded-xl bg-slate-50 border border-dashed border-slate-300 p-3 space-y-1">
        <div className="text-xs font-semibold text-slate-700">{widget.title} — Setup Pending</div>
        <p className="text-[11px] text-slate-500 leading-relaxed">
          {sanitizeDashboardCopy(widget.unavailableReason) || 'This operational view will become active once configured.'}
        </p>
      </div>
    );
  }
  return null;
}

function PartialNotice({ widget }) {
  if (!widget || widget.status !== 'partial' || !widget.unavailableReason) return null;
  return (
    <p className="text-[11px] text-amber-800 bg-amber-50/70 border border-amber-200/60 rounded-lg px-2.5 py-1.5">
      {sanitizeDashboardCopy(widget.unavailableReason)}
    </p>
  );
}

/* ==========================================================================
   A. Global Command Header
   ========================================================================== */

export function GlobalCommandHeader({
  selectedDate,
  todayIst,
  onDateChange,
  user,
  businessUnits,
  cities,
  zones,
  businessUnitId,
  cityId,
  zoneId,
  onBusinessUnitChange,
  onCityChange,
  onZoneChange,
  readiness,
  generatedAt,
  isFetching,
  onRefresh,
}) {
  const freshnessText = generatedAt
    ? `Updated ${formatIstTime(generatedAt, { includeSeconds: false, showTz: true })}`
    : 'Syncing...';

  const healthTone = readiness?.productionReady
    ? 'success'
    : readiness?.pgConfigured
      ? 'warning'
      : 'neutral';
  const healthLabel = readiness?.productionReady
    ? 'All Systems Live'
    : readiness?.pgConfigured
      ? 'Partial Telemetry'
      : readiness
        ? 'Service Unavailable'
        : 'Connecting...';

  return (
    <section className="cwp-cc-card p-4 sm:p-5 space-y-3.5" aria-label="Global Command Header">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg sm:text-xl font-bold text-[#0E141B] tracking-tight">
              Executive Operations Command Centre
            </h1>
            <StatusBadge label={healthLabel} tone={healthTone} dot />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span>Operational Date: <strong className="text-slate-700">{selectedDate} (IST)</strong></span>
            <span aria-hidden="true">·</span>
            <span>Operator: <strong className="text-slate-700">{user?.username || 'admin'}</strong></span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-slate-600">
              <AppIcon name="schedule" size={13} className="text-slate-400" />
              {freshnessText}
            </span>
            {readiness && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {readiness.availableWidgets} Live · {readiness.partialWidgets} Partial · {readiness.unavailableWidgets} Pending · {readiness.restrictedWidgets} Restricted
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {businessUnits.length > 0 && (
            <select
              aria-label="Business Unit filter"
              value={businessUnitId}
              onChange={(e) => onBusinessUnitChange(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-800 bg-white focus:outline-none focus:border-[#05EAF5]"
            >
              <option value="">All Business Units</option>
              {businessUnits.map((bu) => (
                <option key={bu.id} value={bu.id}>
                  {bu.name || bu.code}
                </option>
              ))}
            </select>
          )}
          {cities.length > 0 && (
            <select
              aria-label="City filter"
              value={cityId}
              onChange={(e) => onCityChange(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-800 bg-white focus:outline-none focus:border-[#05EAF5]"
            >
              <option value="">All Cities</option>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {zones.length > 0 && (
            <select
              aria-label="Zone filter"
              value={zoneId}
              onChange={(e) => onZoneChange(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-800 bg-white focus:outline-none focus:border-[#05EAF5]"
            >
              <option value="">All Zones</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          )}
          <DatePicker
            aria-label="Operational Date (IST)"
            value={selectedDate}
            onChange={(val) => onDateChange(val || todayIst)}
            clearable={false}
            showRelative
            className="min-w-[215px]"
          />
          {selectedDate !== todayIst && (
            <Button variant="ghost" size="sm" onClick={() => onDateChange(todayIst)}>
              Today
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            icon="refresh"
            loading={isFetching}
            onClick={onRefresh}
          >
            Refresh
          </Button>
        </div>
      </div>

      {readiness && !readiness.productionReady && (readiness.pendingMigrations || []).length > 0 && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200/80 rounded-xl px-3 py-2">
          <strong>Setup Notice:</strong> Some operational modules show <em>Pending Setup</em> until their corresponding features are enabled.
        </div>
      )}
    </section>
  );
}

/* ==========================================================================
   B. Executive KPI Strip (Max 6 Primary KPIs)
   ========================================================================== */

function KpiItem({ label, rawValue, formattedValue, context, icon, tone = 'navy', href }) {
  const animated = useCountUp(typeof rawValue === 'number' ? rawValue : null, true);
  const displayValue = formattedValue !== undefined ? formattedValue : animated;

  const iconTones = {
    navy: 'bg-[#0E141B] text-[#05EAF5]',
    emerald: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
    rose: 'bg-rose-50 text-rose-700',
    blue: 'bg-sky-50 text-sky-700',
  };

  const content = (
    <div className={`cwp-cc-kpi p-3.5 h-full flex flex-col justify-between gap-2 ${href ? 'cwp-cc-kpi--interactive' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 leading-snug">
          {label}
        </span>
        <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${iconTones[tone] || iconTones.navy}`}>
          <AppIcon name={icon} size={15} />
        </span>
      </div>
      <div>
        <div className="text-2xl font-bold text-[#0E141B] tracking-tight tabular-nums leading-none">
          {displayValue}
        </div>
        <p className="text-[11px] text-slate-500 mt-1.5 leading-snug truncate" title={context}>
          {context}
        </p>
      </div>
    </div>
  );

  return href ? <Link href={href}>{content}</Link> : content;
}

export function ExecutiveKpiStrip({ widgetsByKey, priorityCount, selectedDate, scopeParams, hasPermission }) {
  const scope = buildScopeParams(scopeParams);
  const w1 = widgetsByKey.get('todays_dcc_expected_work');
  const w2 = widgetsByKey.get('todays_other_bookings');
  const w5 = widgetsByKey.get('wip_and_completed_work');
  const w7 = widgetsByKey.get('staff_attendance_and_availability');
  const w11 = widgetsByKey.get('unpaid_and_overdue_invoices');
  const w12 = widgetsByKey.get('alerts_requiring_manager_action');

  const canOp = hasPermission('ops.work.verify') || hasPermission('ops.routes.manage');
  const canFinance = hasPermission('finance.ar.view');
  const canStaff = hasPermission('ops.attendance.manage') || hasPermission('workforce.attendance.verify') || hasPermission('workforce.staff.read');

  const kpis = [];

  if (isWidgetVisibleAndReady(w1)) {
    const m = w1.metrics;
    kpis.push({
      key: 'dcc-scheduled',
      label: 'DCC Scheduled Work',
      rawValue: m.totalJobs,
      context: `${m.completed} completed · ${m.pending} pending`,
      icon: 'directions_car',
      tone: 'navy',
      href: canOp ? buildDrillDownHref('/operations', { tab: 'dcc', date: selectedDate, ...scope }) : null,
    });
  }

  if (isWidgetVisibleAndReady(w2)) {
    const m = w2.metrics;
    kpis.push({
      key: 'special-jobs',
      label: 'Special Jobs Due',
      rawValue: m.totalJobs,
      context: `${m.done} done · ${m.inProgress} in progress`,
      icon: 'build_circle',
      tone: 'blue',
      href: canOp ? buildDrillDownHref('/operations', { tab: 'jobs', date: selectedDate, ...scope }) : null,
    });
  }

  if (isWidgetVisibleAndReady(w1) || isWidgetVisibleAndReady(w2) || isWidgetVisibleAndReady(w5)) {
    const dccDone = isWidgetVisibleAndReady(w5) ? w5.metrics.completedDccJobsToday : (isWidgetVisibleAndReady(w1) ? w1.metrics.completed : 0);
    const specialDone = isWidgetVisibleAndReady(w2) ? w2.metrics.done : 0;
    const totalDone = Number(dccDone || 0) + Number(specialDone || 0);
    const awaitingVerify = isWidgetVisibleAndReady(w5) ? w5.metrics.awaitingVerificationSpecialJobs : 0;
    kpis.push({
      key: 'completed-work',
      label: 'Completed Work',
      rawValue: totalDone,
      context: `DCC ${dccDone} · Special ${specialDone}${awaitingVerify > 0 ? ` (${awaitingVerify} verify)` : ''}`,
      icon: 'check_circle',
      tone: 'emerald',
      href: canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'completed', date: selectedDate, ...scope }) : null,
    });
  }

  if (isWidgetVisibleAndReady(w7)) {
    const m = w7.metrics;
    kpis.push({
      key: 'active-crew',
      label: 'Active Field Crew',
      rawValue: m.activeStaffTotal,
      context: `${m.checkedIn} in · ${m.unloggedStaff} unlogged`,
      icon: 'groups',
      tone: m.unloggedStaff > 0 ? 'amber' : 'emerald',
      href: canStaff ? buildDrillDownHref('/staff', { tab: 'attendance', date: selectedDate, ...scope }) : null,
    });
  }

  if (w12 && w12.status !== 'restricted' && w12.metrics) {
    const alertCount = Number(w12.metrics.totalAlerts || 0);
    kpis.push({
      key: 'manager-actions',
      label: 'Manager Action Items',
      rawValue: alertCount,
      context: priorityCount > alertCount
        ? `${alertCount} alert(s) · ${priorityCount} total signal(s)`
        : alertCount > 0 ? 'Requires immediate review' : 'No critical alerts',
      icon: 'notifications_active',
      tone: alertCount > 0 ? 'rose' : (priorityCount > 0 ? 'amber' : 'emerald'),
      href: buildDrillDownHref('/operations', { tab: 'exceptions', date: selectedDate, ...scope }),
    });
  }

  if (isWidgetVisibleAndReady(w11)) {
    const m = w11.metrics;
    kpis.push({
      key: 'confirmed-collections',
      label: 'Confirmed Collections',
      formattedValue: formatCurrency(m.confirmedCollections),
      context: `${m.confirmedCount} confirmed · ${formatCurrency(m.pendingVerificationAmount)} pending`,
      icon: 'account_balance_wallet',
      tone: m.pendingVerificationCount > 0 ? 'amber' : 'emerald',
      href: canFinance ? buildDrillDownHref('/finance', { ...scope }) : null,
    });
  }

  if (kpis.length === 0) return null;

  return (
    <section aria-label="Executive KPI Strip" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 cwp-cc-enter">
      {kpis.slice(0, 6).map((kpi) => (
        <KpiItem key={kpi.key} {...kpi} />
      ))}
    </section>
  );
}

/* ==========================================================================
   C. Priority Action Inbox
   ========================================================================== */

export function PriorityActionInbox({ priorityItems, alertsData, unavailableSourcesCount = 0 }) {
  const alertCount = alertsData?.alerts?.length || 0;
  const totalSignals = priorityItems.length;
  const unintegratedCount = Number(unavailableSourcesCount ?? alertsData?.unavailableAlertSources?.length ?? 0);

  return (
    <section className="cwp-cc-card p-4 sm:p-5 space-y-3 cwp-cc-enter" aria-label="Priority Action Inbox">
      <SectionHeader
        icon="inbox"
        title="Priority Action Inbox"
        subtitle="Manager alerts and active operational or financial exceptions"
        badge={
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge
              label={`${alertCount} Alert(s)`}
              tone={alertCount > 0 ? 'warning' : 'success'}
            />
            {totalSignals > alertCount && (
              <StatusBadge
                label={`${totalSignals - alertCount} Exception Signal(s)`}
                tone="info"
              />
            )}
            {unintegratedCount > 0 && (
              <StatusBadge
                label={`${unintegratedCount} Unintegrated Source(s)`}
                tone="neutral"
              />
            )}
          </div>
        }
      />

      {totalSignals === 0 ? (
        <div className="rounded-xl bg-emerald-50/50 border border-emerald-200/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-800">
            <AppIcon name="check_circle" size={16} className="text-emerald-600" />
            <span>All clear — no active manager alerts or operational exceptions in your scope.</span>
          </div>
          {(alertsData?.unavailableAlertSources || []).length > 0 && (
            <span className="text-[11px] text-slate-500">
              {alertsData.unavailableAlertSources.length} module(s) pending setup
            </span>
          )}
        </div>
      ) : (
        <div className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto pr-1">
          {priorityItems.map((item) => (
            <div key={item.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <StatusBadge
                  label={String(item.priority || 'info').toUpperCase()}
                  tone={SEVERITY_TONE[item.priority] || 'neutral'}
                  className="shrink-0 mt-0.5"
                />
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-semibold text-[#0E141B] leading-snug">
                    {item.title}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{item.description}</div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {item.count !== null && item.count !== undefined && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-bold tabular-nums">
                    {item.count}
                  </span>
                )}
                {item.href && (
                  <Link href={item.href}>
                    <Button variant="secondary" size="xs" icon="arrow_forward">
                      {item.actionLabel}
                    </Button>
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ==========================================================================
   D. Daily Operations (Widgets 1, 2, 3, 4, 5, 6)
   ========================================================================== */

export function DailyOperationsSection({ widgetsByKey, selectedDate, scopeParams, hasPermission }) {
  const scope = buildScopeParams(scopeParams);
  const canOp = hasPermission('ops.work.verify') || hasPermission('ops.routes.manage');
  const canBookings = hasPermission('ops.bookings.manage');

  const w1 = widgetsByKey.get('todays_dcc_expected_work');
  const w2 = widgetsByKey.get('todays_other_bookings');
  const w3 = widgetsByKey.get('unassigned_work_queue');
  const w4 = widgetsByKey.get('overdue_and_carry_forward');
  const w5 = widgetsByKey.get('wip_and_completed_work');
  const w6 = widgetsByKey.get('customer_unavailable_and_skipped');

  const opsWidgets = [w1, w2, w3, w4, w5, w6].filter(Boolean);
  if (opsWidgets.length === 0) return null;

  return (
    <section className="space-y-3 cwp-cc-enter" aria-label="Daily Operations">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-[#0E141B] tracking-tight">Daily Operations</h2>
          <p className="text-xs text-slate-500">DCC daily cleaning vs special service bookings, execution progress & queues</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left: DCC Expected Work & Other Service Bookings + WIP */}
        <div className="cwp-cc-card p-4 sm:p-5 space-y-4">
          <SectionHeader
            icon="checklist"
            title="Execution & Completion"
            subtitle="DCC daily occurrences vs special service bookings"
            actionHref={canOp ? resolveWidgetDrillDownHref(w1 || w2, { selectedDate, scopeParams, hasPermission }) : null}
            actionLabel="Operations"
          />

          {/* W1: DCC Expected Work */}
          {w1 && (
            isWidgetVisibleAndReady(w1) ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#0E141B]">DCC Expected Work</span>
                  <Link
                    href={resolveWidgetDrillDownHref(w1, { selectedDate, scopeParams, hasPermission }) || '/operations'}
                    className="text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                  >
                    Daily Cleaning Status →
                  </Link>
                </div>
                <SegmentedProgressBar
                  total={w1.metrics.totalJobs}
                  segments={[
                    { key: 'completed', label: 'Completed', value: w1.metrics.completed, color: '#10B981' },
                    { key: 'pending', label: 'Pending', value: w1.metrics.pending, color: '#05EAF5' },
                    { key: 'cna', label: 'Car Not Avail', value: w1.metrics.carNotAvailable, color: '#F59E0B' },
                    { key: 'missed', label: 'Missed', value: w1.metrics.missed, color: '#E11D48' },
                  ]}
                  emptyLabel="No DCC jobs scheduled for this date"
                />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <MetricTile
                    label="Total Scheduled"
                    value={w1.metrics.totalJobs}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Completed"
                    value={w1.metrics.completed}
                    highlight="success"
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'completed', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Pending"
                    value={w1.metrics.pending}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'auto_generated', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Not Avail / Missed"
                    value={`${w1.metrics.carNotAvailable} / ${w1.metrics.missed}`}
                    highlight={w1.metrics.missed > 0 ? 'danger' : (w1.metrics.carNotAvailable > 0 ? 'warning' : 'default')}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: w1.metrics.missed > 0 ? 'missed' : 'car_not_available', date: selectedDate, ...scope }) : null}
                  />
                </div>
                <PartialNotice widget={w1} />
              </div>
            ) : <WidgetUnavailableBox widget={w1} />
          )}

          {/* W2: Other Service Bookings */}
          {w2 && (
            isWidgetVisibleAndReady(w2) ? (
              <div className="space-y-2.5 pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#0E141B]">Other Service Bookings (Non-DCC)</span>
                  <Link
                    href={resolveWidgetDrillDownHref(w2, { selectedDate, scopeParams, hasPermission }) || '/operations'}
                    className="text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                  >
                    Other Cleaning Status →
                  </Link>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <MetricTile
                    label="Total Today"
                    value={w2.metrics.totalJobs}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Done (Comp / Ver)"
                    value={w2.metrics.done}
                    highlight="success"
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'completed', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="In Progress"
                    value={w2.metrics.inProgress}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'in_progress', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Wash / Solar / Detail"
                    value={`${w2.metrics.carWash} / ${w2.metrics.solar} / ${w2.metrics.detailing}`}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', date: selectedDate, ...scope }) : null}
                  />
                </div>
                <PartialNotice widget={w2} />
              </div>
            ) : <WidgetUnavailableBox widget={w2} />
          )}

          {/* W5: WIP & Verification */}
          {w5 && (
            isWidgetVisibleAndReady(w5) ? (
              <div className="space-y-2.5 pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#0E141B]">WIP & Verification Queue</span>
                  <Link
                    href={resolveWidgetDrillDownHref(w5, { selectedDate, scopeParams, hasPermission }) || '/operations'}
                    className="text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                  >
                    Verify Completed Work →
                  </Link>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <MetricTile
                    label="Special In Progress"
                    value={w5.metrics.inProgressSpecialJobs}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'in_progress', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Awaiting Verify"
                    value={w5.metrics.awaitingVerificationSpecialJobs}
                    highlight={w5.metrics.awaitingVerificationSpecialJobs > 0 ? 'warning' : 'default'}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'completed', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Verified Special"
                    value={w5.metrics.verifiedSpecialJobs}
                    highlight="success"
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'verified', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="DCC Completed"
                    value={w5.metrics.completedDccJobsToday}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'completed', date: selectedDate, ...scope }) : null}
                  />
                </div>
                <PartialNotice widget={w5} />
              </div>
            ) : <WidgetUnavailableBox widget={w5} />
          )}
        </div>

        {/* Right: Unassigned Queue, Overdue & Carry-Forward, Customer Unavailable */}
        <div className="cwp-cc-card p-4 sm:p-5 space-y-4">
          <SectionHeader
            icon="assignment_late"
            title="Queues & Operational Exceptions"
            subtitle="Unassigned work, overdue carry-forwards & customer availability"
            actionHref={canBookings ? resolveWidgetDrillDownHref(w3, { selectedDate, scopeParams, hasPermission }) : null}
            actionLabel="Assign Work"
          />

          {/* W3: Unassigned Work Queue */}
          {w3 && (
            isWidgetVisibleAndReady(w3) ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#0E141B]">Unassigned Work Queue</span>
                  <Link
                    href={resolveWidgetDrillDownHref(w3, { selectedDate, scopeParams, hasPermission }) || '/bookings'}
                    className="text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                  >
                    Assign Bookings & Routes →
                  </Link>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <MetricTile
                    label="Total Unassigned"
                    value={w3.metrics.totalUnassigned}
                    highlight={w3.metrics.totalUnassigned > 0 ? 'warning' : 'default'}
                    href={canBookings ? buildDrillDownHref('/bookings', { tab: 'unassigned', assigned: 'unassigned', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Unassigned Special"
                    value={w3.metrics.unassignedSpecialJobs}
                    href={canBookings ? buildDrillDownHref('/bookings', { tab: 'unassigned', ...scope }) : null}
                  />
                  <MetricTile
                    label="Un-routed DCC Cars"
                    value={w3.metrics.unroutedDccVehicles}
                    href={canOp ? buildDrillDownHref('/routes', { ...scope }) : null}
                  />
                </div>
                <PartialNotice widget={w3} />
              </div>
            ) : <WidgetUnavailableBox widget={w3} />
          )}

          {/* W4: Overdue & Carry-Forward */}
          {w4 && (
            isWidgetVisibleAndReady(w4) ? (
              <div className="space-y-2 pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#0E141B]">Overdue & Carry-Forward Work</span>
                  <Link
                    href={resolveWidgetDrillDownHref(w4, { selectedDate, scopeParams, hasPermission }) || '/operations'}
                    className="text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                  >
                    Review Exceptions →
                  </Link>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <MetricTile
                    label="Overdue Special Jobs"
                    value={w4.metrics.overdueSpecialJobs}
                    highlight={w4.metrics.overdueSpecialJobs > 0 ? 'danger' : 'default'}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', status: 'overdue', ...scope }) : null}
                  />
                  <MetricTile
                    label="DCC Carry-Forward"
                    value={w4.metrics.carryForwardPending !== null ? w4.metrics.carryForwardPending : 'Unavailable'}
                    sub={w4.metrics.carryForwardStatus === 'unavailable' ? 'Unavailable' : null}
                    highlight={Number(w4.metrics.carryForwardPending || 0) > 0 ? 'warning' : 'default'}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'attention', date: selectedDate, ...scope }) : null}
                  />
                </div>
                <PartialNotice widget={w4} />
              </div>
            ) : <WidgetUnavailableBox widget={w4} />
          )}

          {/* W6: Customer Unavailable / Skipped */}
          {w6 && (
            isWidgetVisibleAndReady(w6) ? (
              <div className="space-y-2 pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#0E141B]">Customer Unavailable / Skipped</span>
                  <Link
                    href={resolveWidgetDrillDownHref(w6, { selectedDate, scopeParams, hasPermission }) || '/operations'}
                    className="text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                  >
                    Inspect DCC Exceptions →
                  </Link>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <MetricTile
                    label="Unavailable Today"
                    value={w6.metrics.customerUnavailableToday}
                    highlight={w6.metrics.customerUnavailableToday > 0 ? 'warning' : 'default'}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'car_not_available', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Unavailable (7d)"
                    value={w6.metrics.customerUnavailable7d}
                    highlight={w6.metrics.customerUnavailable7d > 0 ? 'warning' : 'default'}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'attention', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Repeat Streak (>=2d)"
                    value={w6.metrics.repeatUnavailableVehicles}
                    highlight={w6.metrics.repeatUnavailableVehicles > 0 ? 'danger' : 'default'}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'attention', date: selectedDate, ...scope }) : null}
                  />
                  <MetricTile
                    label="Customer Skipped"
                    value={w6.metrics.customerSkippedToday !== null ? w6.metrics.customerSkippedToday : 'Unavailable'}
                    sub={w6.metrics.customerSkippedStatus === 'unavailable' ? 'Unavailable' : null}
                    href={canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'customer_skipped', date: selectedDate, ...scope }) : null}
                  />
                </div>
                <PartialNotice widget={w6} />
              </div>
            ) : <WidgetUnavailableBox widget={w6} />
          )}
        </div>
      </div>
    </section>
  );
}

/* ==========================================================================
   E. Workforce Command (Widget 7)
   ========================================================================== */

export function WorkforceCommandSection({ widgetsByKey, selectedDate, scopeParams, hasPermission }) {
  const w7 = widgetsByKey.get('staff_attendance_and_availability');
  if (!w7) return null;

  const badge = STATUS_BADGE_MAP[w7.status];
  const drillHref = resolveWidgetDrillDownHref(w7, { selectedDate, scopeParams, hasPermission });

  return (
    <section className="cwp-cc-card p-4 sm:p-5 space-y-4 cwp-cc-enter" aria-label="Workforce Command">
      <SectionHeader
        icon="groups"
        title="Workforce Command"
        subtitle="Active field crew attendance, shift punches, leave & geofence compliance"
        badge={w7.status !== 'available' && badge ? <StatusBadge label={badge.label} tone={badge.tone} /> : null}
        actionHref={w7.status !== 'restricted' ? drillHref : null}
        actionLabel="Open Staff & Attendance"
      />

      {!isWidgetVisibleAndReady(w7) ? (
        <WidgetUnavailableBox widget={w7} />
      ) : (
        <div className="space-y-4">
          <AttendanceDistributionChart staffMetrics={w7.metrics} />
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <MetricTile
              label="Active Crew"
              value={w7.metrics.activeStaffTotal}
              href={w7.status !== 'restricted' ? buildDrillDownHref('/staff', { tab: 'directory', ...buildScopeParams(scopeParams) }) : null}
            />
            <MetricTile
              label="Checked In / Out"
              value={`${w7.metrics.checkedIn} / ${w7.metrics.checkedOut}`}
              sub={`Open punches: ${w7.metrics.openPunches ?? 0}`}
              href={w7.status !== 'restricted' ? buildDrillDownHref('/staff', { tab: 'attendance', date: selectedDate, ...buildScopeParams(scopeParams) }) : null}
            />
            <MetricTile
              label="Leave / Off / Absent"
              value={`${w7.metrics.onLeave} / ${w7.metrics.weeklyOff} / ${w7.metrics.absent}`}
              href={w7.status !== 'restricted' ? buildDrillDownHref('/staff', { tab: 'attendance', date: selectedDate, ...buildScopeParams(scopeParams) }) : null}
            />
            <MetricTile
              label="Unlogged Staff"
              value={w7.metrics.unloggedStaff}
              highlight={w7.metrics.unloggedStaff > 0 ? 'warning' : 'default'}
              href={w7.status !== 'restricted' ? buildDrillDownHref('/staff', { tab: 'attendance', date: selectedDate, ...buildScopeParams(scopeParams) }) : null}
            />
            <MetricTile
              label="Outside GPS"
              value={w7.metrics.outsideGeofence}
              highlight={w7.metrics.outsideGeofence > 0 ? 'danger' : 'default'}
              href={w7.status !== 'restricted' ? buildDrillDownHref('/staff', { tab: 'attendance', date: selectedDate, geofence: 'outside', ...buildScopeParams(scopeParams) }) : null}
            />
            {w7.metrics.trainingCount !== null && w7.metrics.lateCount !== null ? (
              <MetricTile
                label="Late / Training"
                value={`${w7.metrics.lateCount} / ${w7.metrics.trainingCount}`}
                href={w7.status !== 'restricted' ? buildDrillDownHref('/staff', { tab: 'attendance', date: selectedDate, ...buildScopeParams(scopeParams) }) : null}
              />
            ) : (
              w7.metrics.openPunches !== null && w7.metrics.openPunches !== undefined && (
                <MetricTile
                  label="Open Punches"
                  value={w7.metrics.openPunches}
                  href={w7.status !== 'restricted' ? buildDrillDownHref('/staff', { tab: 'attendance', date: selectedDate, ...buildScopeParams(scopeParams) }) : null}
                />
              )
            )}
          </div>
          <PartialNotice widget={w7} />
        </div>
      )}
    </section>
  );
}

/* ==========================================================================
   F. Performance Analytics
   ========================================================================== */

export function PerformanceAnalyticsSection({ widgetsByKey }) {
  const w1 = widgetsByKey.get('todays_dcc_expected_work');
  const w2 = widgetsByKey.get('todays_other_bookings');
  const dccMetrics = isWidgetVisibleAndReady(w1) ? w1.metrics : null;
  const otherMetrics = isWidgetVisibleAndReady(w2) ? w2.metrics : null;

  if (!dccMetrics && !otherMetrics) return null;

  return (
    <section className="cwp-cc-card p-4 sm:p-5 space-y-4 cwp-cc-enter" aria-label="Performance Analytics">
      <SectionHeader
        icon="analytics"
        title="Performance Analytics"
        subtitle="Visual breakdown of daily execution completion and service-line workload"
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DailyWorkCompletionChart dccMetrics={dccMetrics} otherMetrics={otherMetrics} />
        <ServiceWorkloadChart dccMetrics={dccMetrics} otherMetrics={otherMetrics} />
      </div>
      <UnavailableTrendNotice />
    </section>
  );
}

/* ==========================================================================
   G. Business Health (Widgets 11 & 10)
   ========================================================================== */

export function BusinessHealthSection({ widgetsByKey, selectedDate, scopeParams, hasPermission }) {
  const scope = buildScopeParams(scopeParams);
  const canFinance = hasPermission('finance.ar.view');
  const canBookings = hasPermission('ops.bookings.manage');
  const canContracts = hasPermission('ops.contracts.read');

  const w11 = widgetsByKey.get('unpaid_and_overdue_invoices');
  const w10 = widgetsByKey.get('expiring_packages_and_entitlements');

  if (!w11 && !w10) return null;

  return (
    <section className="space-y-3 cwp-cc-enter" aria-label="Business Health">
      <div>
        <h2 className="text-base font-bold text-[#0E141B] tracking-tight">Business Health</h2>
        <p className="text-xs text-slate-500">Receivables, payment verification, GST invoices, renewals & entitlements</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* W11: Unpaid Dues & Payment Verification */}
        {w11 && (
          <div className="cwp-cc-card p-4 sm:p-5 space-y-3.5">
            <SectionHeader
              icon="payments"
              title="Collections & Receivables"
              subtitle="Confirmed collections, pending verifications, dues & GST invoices"
              actionHref={w11.status !== 'restricted' ? resolveWidgetDrillDownHref(w11, { selectedDate, scopeParams, hasPermission }) : null}
              actionLabel="Finance & Payments"
            />
            {!isWidgetVisibleAndReady(w11) ? (
              <WidgetUnavailableBox widget={w11} />
            ) : (
              <div className="space-y-3">
                <FinancialMixBar financeMetrics={w11.metrics} />
                <div className="grid grid-cols-2 gap-2.5">
                  <MetricTile
                    label="Total Receivables"
                    value={formatCurrency(w11.metrics.totalReceivablesAmount ?? w11.metrics.activeDuesAmount)}
                    sub={`Bills/Inv: ${formatCurrency(w11.metrics.invoiceOpenAmount || 0)} · Bookings: ${formatCurrency(w11.metrics.openBookingDuesAmount ?? w11.metrics.activeDuesAmount ?? 0)}`}
                    highlight={Number(w11.metrics.totalReceivablesCount ?? w11.metrics.activeDuesCount ?? 0) > 0 ? 'danger' : 'default'}
                    href={canFinance ? buildDrillDownHref('/finance', { tab: 'documents', ...scope }) : (canBookings ? buildDrillDownHref('/bookings', { paymentStatus: 'open', ...scope }) : null)}
                    className="col-span-2"
                  />
                  <MetricTile
                    label="Uninvoiced Booking Dues"
                    value={formatCurrency(w11.metrics.openBookingDuesAmount ?? w11.metrics.activeDuesAmount)}
                    sub={`${w11.metrics.openBookingDuesCount ?? w11.metrics.activeDuesCount ?? 0} booking(s)${Number(w11.metrics.openBookingDuesCount ?? 0) > Number(w11.metrics.activeDuesCount ?? 0) ? ` · ${w11.metrics.activeDuesCount} active` : ''}`}
                    highlight={Number(w11.metrics.openBookingDuesCount ?? w11.metrics.activeDuesCount ?? 0) > 0 ? 'danger' : 'default'}
                    href={canBookings ? buildDrillDownHref('/bookings', { paymentStatus: 'open', ...scope }) : null}
                  />
                  <MetricTile
                    label="Pending Verification"
                    value={formatCurrency(w11.metrics.pendingVerificationAmount)}
                    sub={`${w11.metrics.pendingVerificationCount} payment(s)`}
                    highlight={w11.metrics.pendingVerificationCount > 0 ? 'warning' : 'default'}
                    href={canFinance ? buildDrillDownHref('/finance', { tab: 'verification', ...scope }) : null}
                  />
                  <MetricTile
                    label="Overdue Bills / Invoices"
                    value={w11.metrics.overdueInvoicesCount !== null && w11.metrics.overdueInvoicesCount !== undefined ? w11.metrics.overdueInvoicesCount : 'Unavailable'}
                    sub={w11.metrics.gstInvoicesStatus === 'available'
                      ? `${formatCurrency(w11.metrics.overdueInvoicesAmount || 0)} past due · ${w11.metrics.invoiceOpenCount || 0} open`
                      : 'Unavailable'}
                    highlight={Number(w11.metrics.overdueInvoicesCount || 0) > 0 ? 'danger' : 'default'}
                    href={canFinance ? buildDrillDownHref('/finance', { tab: 'documents', ...scope }) : null}
                  />
                  <MetricTile
                    label="Confirmed Collections"
                    value={formatCurrency(w11.metrics.confirmedCollections)}
                    sub={`Credit: ${formatCurrency(w11.metrics.unallocatedCreditAmount)}`}
                    highlight="success"
                    href={canFinance ? buildDrillDownHref('/finance', { ...scope }) : null}
                  />
                </div>
                {Number(w11.metrics.legacyUnverifiedCount || 0) > 0 && (
                  <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200/70 rounded-lg px-2.5 py-1.5">
                    Legacy unverified: {w11.metrics.legacyUnverifiedCount} item(s) ({formatCurrency(w11.metrics.legacyUnverifiedAmount)})
                  </p>
                )}
                <PartialNotice widget={w11} />
              </div>
            )}
          </div>
        )}

        {/* W10: Expiring Packages & Entitlements */}
        {w10 && (
          <div className="cwp-cc-card p-4 sm:p-5 space-y-3.5">
            <SectionHeader
              icon="autorenew"
              title="Contracts, Renewals & Entitlements"
              subtitle="Expiring packages (7d), anomalies & low-credit entitlements"
              actionHref={w10.status !== 'restricted' ? resolveWidgetDrillDownHref(w10, { selectedDate, scopeParams, hasPermission }) : null}
              actionLabel="Renewals & Contracts"
            />
            {!isWidgetVisibleAndReady(w10) ? (
              <WidgetUnavailableBox widget={w10} />
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <MetricTile
                    label="Active Bookings"
                    value={w10.metrics.activeBookings}
                    href={canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', status: 'active', ...scope }) : null}
                  />
                  <MetricTile
                    label="Expiring (7d)"
                    value={w10.metrics.expiringRenewals7d}
                    highlight={w10.metrics.expiringRenewals7d > 0 ? 'warning' : 'default'}
                    href={canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', filter: 'expiring', ...scope }) : null}
                  />
                  <MetricTile
                    label="Expired Still Active"
                    value={w10.metrics.expiredStillActive}
                    highlight={w10.metrics.expiredStillActive > 0 ? 'danger' : 'default'}
                    href={canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', filter: 'expired', status: 'active', ...scope }) : null}
                  />
                  <MetricTile
                    label="Low-Credit Entitlements"
                    value={w10.metrics.lowCreditEntitlements !== null && w10.metrics.lowCreditEntitlements !== undefined ? w10.metrics.lowCreditEntitlements : 'Unavailable'}
                    sub={w10.metrics.entitlementsStatus === 'available' ? 'Active (<=1 credit)' : 'Unavailable'}
                    highlight={Number(w10.metrics.lowCreditEntitlements || 0) > 0 ? 'warning' : 'default'}
                    href={canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', ...scope }) : null}
                  />
                </div>
                <PartialNotice widget={w10} />
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/* ==========================================================================
   H. Schedule & Capacity (Widgets 8 & 9)
   ========================================================================== */

export function ScheduleCapacitySection({ widgetsByKey, selectedDate, scopeParams, hasPermission }) {
  const scope = buildScopeParams(scopeParams);
  const canBookings = hasPermission('ops.bookings.manage');
  const canContracts = hasPermission('ops.contracts.read');
  const canOp = hasPermission('ops.work.verify') || hasPermission('ops.routes.manage');

  const w8 = widgetsByKey.get('closures_and_schedule_conflicts');
  const w9 = widgetsByKey.get('upcoming_solar_amc_visits');

  if (!w8 && !w9) return null;

  return (
    <section className="space-y-3 cwp-cc-enter" aria-label="Schedule and Capacity">
      <div>
        <h2 className="text-base font-bold text-[#0E141B] tracking-tight">Schedule & Capacity</h2>
        <p className="text-xs text-slate-500">Operational closures, reserved slots & upcoming Solar AMC visits</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {w8 && (
          <div className="cwp-cc-card p-4 sm:p-5 space-y-3.5">
            <SectionHeader
              icon="calendar_month"
              title="Closures & Slot Reservations"
              subtitle="Operational closures, special working days & 15-min slot contention"
              actionHref={w8.status !== 'restricted' ? resolveWidgetDrillDownHref(w8, { selectedDate, scopeParams, hasPermission }) : null}
              actionLabel="Bookings & Calendar"
            />
            {!isWidgetVisibleAndReady(w8) ? (
              <WidgetUnavailableBox widget={w8} />
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                <MetricTile
                  label="Active Closures"
                  value={w8.metrics.activeClosuresToday ?? 0}
                  highlight={Number(w8.metrics.activeClosuresToday || 0) > 0 ? 'warning' : 'default'}
                  href={canBookings ? buildDrillDownHref('/bookings', { tab: 'slots', date: selectedDate, ...scope }) : null}
                />
                <MetricTile
                  label="Special Working Days"
                  value={w8.metrics.specialWorkingDaysToday ?? 0}
                  href={canBookings ? buildDrillDownHref('/bookings', { tab: 'slots', date: selectedDate, ...scope }) : null}
                />
                <MetricTile
                  label="Reserved Slots"
                  value={w8.metrics.reservedSlotsToday ?? 0}
                  href={canBookings ? buildDrillDownHref('/bookings', { tab: 'calendar', date: selectedDate, ...scope }) : null}
                />
              </div>
            )}
          </div>
        )}

        {w9 && (
          <div className="cwp-cc-card p-4 sm:p-5 space-y-3.5">
            <SectionHeader
              icon="wb_sunny"
              title="Upcoming Solar AMC Visits"
              subtitle="Planned & due Solar Half-Yearly / Annual AMC contract visits"
              actionHref={w9.status !== 'restricted' ? resolveWidgetDrillDownHref(w9, { selectedDate, scopeParams, hasPermission }) : null}
              actionLabel="Contracts Suite"
            />
            {!isWidgetVisibleAndReady(w9) ? (
              <WidgetUnavailableBox widget={w9} />
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                <MetricTile
                  label="Active Solar Contracts"
                  value={w9.metrics.activeSolarContracts ?? 0}
                  href={canContracts ? buildDrillDownHref('/contracts', { category: 'solar', ...scope }) : null}
                />
                <MetricTile
                  label="Upcoming Visits (30d)"
                  value={w9.metrics.upcoming30dVisits ?? 0}
                  href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', category: 'solar', ...scope }) : null}
                />
                <MetricTile
                  label="Recent Inspections (30d)"
                  value={w9.metrics.recentInspections30d ?? 0}
                  href={canOp ? buildDrillDownHref('/operations', { tab: 'jobs', category: 'solar', ...scope }) : null}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
