import { buildDrillDownHref } from '../../lib/drillDown';
import { formatCurrency } from '../../lib/apiClient';

export const STATUS_BADGE_MAP = {
  available: { label: 'Live', tone: 'success' },
  partial: { label: 'Partial Data', tone: 'warning' },
  unavailable: { label: 'Pending Setup', tone: 'neutral' },
  restricted: { label: 'Restricted', tone: 'info' },
  error: { label: 'Error', tone: 'danger' },
};

export const SEVERITY_TONE = {
  critical: 'danger',
  high: 'warning',
  medium: 'info',
  watch: 'neutral',
  info: 'neutral',
};

export function sanitizeDashboardCopy(text) {
  if (!text) return '';
  return String(text)
    .replace(/\(Asia\/Kolkata\)/gi, '(IST)')
    .replace(/Asia\/Kolkata/gi, 'IST')
    .replace(/postgresql:/gi, '')
    .replace(/\bpublic\./gi, '')
    .replace(/in PostgreSQL|from PostgreSQL|to PostgreSQL|PostgreSQL/gi, '')
    .replace(/v_payments_effective|billing_documents|dcc_daily_jobs|service_jobs|work_occurrences|work_assignments|carry_forward_obligations|route_stops|staff_attendance_logs|leave_requests|shift_definitions/gi, 'operational records')
    .replace(/\bbookings\b|\bpayments\b/gi, (m) => m.toLowerCase())
    .replace(/customer_unavailable/gi, 'customer unavailable')
    .replace(/customer_skipped/gi, 'customer skipped')
    .replace(/\b05[0-9]\b(?:\/\b05[0-9]\b)?/g, '')
    .replace(/\(\s*\/?\s*\)/g, '')
    .replace(/D-17/gi, 'role')
    .replace(/\bcanonical\b/gi, 'standard')
    .replace(/\s*\+\s*(?=operational records)/gi, ' and ')
    .replace(/(operational records)(\s*\+\s*operational records)+/gi, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;])/g, '$1')
    .trim();
}

const ALERT_BUSINESS_CONTEXT = {
  'alert-unassigned-work': 'Unassigned service visits and vehicles awaiting route allocation',
  'alert-overdue-special-jobs': 'Overdue service visits scheduled before today',
  'alert-awaiting-verify': 'Completed jobs awaiting supervisor verification',
  'alert-repeat-cna': 'Recurring car unavailable exceptions needing customer follow-up',
  'alert-outside-geofence': 'Attendance punches recorded outside branch service area',
  'alert-pending-payments': 'Payments & customer receivables awaiting verification or follow-up',
};

export function buildScopeParams(scopeParams = {}) {
  return {
    ...(scopeParams.businessUnitId ? { businessUnitId: scopeParams.businessUnitId } : {}),
    ...(scopeParams.cityId ? { cityId: scopeParams.cityId } : {}),
    ...(scopeParams.zoneId ? { zoneId: scopeParams.zoneId } : {}),
  };
}

export function resolveWidgetDrillDownHref(widget, { selectedDate, scopeParams, hasPermission }) {
  if (!widget) return null;
  const scope = buildScopeParams(scopeParams);

  switch (widget.key) {
    case 'todays_dcc_expected_work':
      return buildDrillDownHref('/operations', { tab: 'dcc', date: selectedDate, ...scope });
    case 'todays_other_bookings':
      return buildDrillDownHref('/operations', { tab: 'jobs', date: selectedDate, ...scope });
    case 'unassigned_work_queue':
      return buildDrillDownHref('/bookings', { tab: 'unassigned', assigned: 'unassigned', date: selectedDate, ...scope });
    case 'overdue_and_carry_forward':
      return buildDrillDownHref('/operations', { tab: 'jobs', status: 'overdue', ...scope });
    case 'wip_and_completed_work':
      return buildDrillDownHref('/operations', { tab: 'jobs', status: 'completed', date: selectedDate, ...scope });
    case 'customer_unavailable_and_skipped':
      return buildDrillDownHref('/operations', { tab: 'dcc', status: 'car_not_available', date: selectedDate, ...scope });
    case 'staff_attendance_and_availability':
      return buildDrillDownHref('/staff', { tab: 'attendance', date: selectedDate, ...scope });
    case 'closures_and_schedule_conflicts':
      return buildDrillDownHref('/bookings', { tab: 'calendar', date: selectedDate, ...scope });
    case 'upcoming_solar_amc_visits':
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

export function resolveAlertTargetHref(alert, { selectedDate, scopeParams }) {
  const scope = buildScopeParams(scopeParams);

  switch (alert.id) {
    case 'alert-unassigned-work':
      return buildDrillDownHref('/bookings', { tab: 'unassigned', assigned: 'unassigned', date: selectedDate, ...scope });
    case 'alert-overdue-special-jobs':
      return buildDrillDownHref('/operations', { tab: 'jobs', status: 'overdue', ...scope });
    case 'alert-awaiting-verify':
      return buildDrillDownHref('/operations', { tab: 'jobs', status: 'completed', date: selectedDate, ...scope });
    case 'alert-repeat-cna':
      return buildDrillDownHref('/operations', { tab: 'attention', date: selectedDate, ...scope });
    case 'alert-expired-still-active':
      return buildDrillDownHref('/contracts', { tab: 'contracts', filter: 'expired', status: 'active', ...scope });
    case 'alert-outside-geofence':
      return buildDrillDownHref('/staff', { tab: 'attendance', date: selectedDate, geofence: 'outside', ...scope });
    case 'alert-pending-payments':
      return buildDrillDownHref('/finance', { ...scope });
    default:
      return buildDrillDownHref(alert.targetRoute || '/dashboard', scope);
  }
}

export function indexWidgetsByKey(widgets = []) {
  const map = new Map();
  for (const w of widgets) {
    if (w && w.key) map.set(w.key, w);
  }
  return map;
}

export function isWidgetVisibleAndReady(widget) {
  return Boolean(widget && widget.status !== 'restricted' && widget.status !== 'unavailable' && widget.metrics);
}

/**
 * Combines backend Widget 12 manager alerts with operational & financial exception
 * signals already present in Widgets 1-11 (without altering backend alert rules).
 * Ensures 0 manager alerts never hides real exceptions like Overdue GST Invoices,
 * Low-Credit Entitlements, Customer Unavailable (7d), or Unlogged Staff.
 */
export function buildPriorityActionItems({ widgetsByKey, alertsData, selectedDate, scopeParams, hasPermission }) {
  const items = [];
  const seenKeys = new Set();
  const scope = buildScopeParams(scopeParams);

  const canOp = hasPermission('ops.work.verify') || hasPermission('ops.routes.manage');
  const canBookings = hasPermission('ops.bookings.manage');
  const canContracts = hasPermission('ops.contracts.read');
  const canFinance = hasPermission('finance.ar.view');
  const canStaff = hasPermission('ops.attendance.manage') || hasPermission('workforce.attendance.verify') || hasPermission('workforce.staff.read');

  // 1. Primary manager alerts from Widget 12
  for (const alert of alertsData?.alerts || []) {
    seenKeys.add(alert.id);
    const contextDesc =
      ALERT_BUSINESS_CONTEXT[alert.id] ||
      'Operational exception requiring manager review';
    items.push({
      id: alert.id,
      priority: alert.severity || 'medium',
      title: alert.title,
      description: alert.amount != null
        ? `${contextDesc} · Amount: ${formatCurrency(alert.amount)}`
        : contextDesc,
      count: alert.count ?? null,
      actionLabel: alert.actionLabel || 'Open',
      href: resolveAlertTargetHref(alert, { selectedDate, scopeParams }),
      isPrimaryAlert: true,
    });
  }

  // 2. Additional operational & financial exception signals from Widgets 1-11
  const w11 = widgetsByKey.get('unpaid_and_overdue_invoices');
  if (isWidgetVisibleAndReady(w11) && Number(w11.metrics.overdueInvoicesCount || 0) > 0) {
    items.push({
      id: 'signal-overdue-gst-invoices',
      priority: 'high',
      title: `${w11.metrics.overdueInvoicesCount} overdue GST invoice(s) with open balance`,
      description: 'Past-due receivables requiring billing follow-up',
      count: w11.metrics.overdueInvoicesCount,
      actionLabel: 'Open Billing',
      href: canFinance ? buildDrillDownHref('/finance', { tab: 'billing', ...scope }) : null,
      isPrimaryAlert: false,
    });
  }

  const w10 = widgetsByKey.get('expiring_packages_and_entitlements');
  if (isWidgetVisibleAndReady(w10)) {
    if (Number(w10.metrics.expiringRenewals7d || 0) > 0) {
      items.push({
        id: 'signal-expiring-7d',
        priority: 'medium',
        title: `${w10.metrics.expiringRenewals7d} active package(s) expiring within 7 days`,
        description: 'Renewal outreach window',
        count: w10.metrics.expiringRenewals7d,
        actionLabel: 'Review Renewals',
        href: canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', filter: 'expiring', ...scope }) : null,
        isPrimaryAlert: false,
      });
    }
    if (Number(w10.metrics.lowCreditEntitlements || 0) > 0) {
      items.push({
        id: 'signal-low-credit-entitlements',
        priority: 'medium',
        title: `${w10.metrics.lowCreditEntitlements} active entitlement(s) at low credit (<= 1)`,
        description: 'Customers nearing entitlement exhaustion',
        count: w10.metrics.lowCreditEntitlements,
        actionLabel: 'View Entitlements',
        href: canContracts ? buildDrillDownHref('/contracts', { tab: 'contracts', ...scope }) : null,
        isPrimaryAlert: false,
      });
    }
  }

  const w6 = widgetsByKey.get('customer_unavailable_and_skipped');
  if (isWidgetVisibleAndReady(w6)) {
    const cnaToday = Number(w6.metrics.customerUnavailableToday || 0);
    const cna7d = Number(w6.metrics.customerUnavailable7d || 0);
    if (cnaToday > 0 || (cna7d > 0 && !seenKeys.has('alert-repeat-cna'))) {
      items.push({
        id: 'signal-customer-unavailable',
        priority: cnaToday > 0 ? 'medium' : 'watch',
        title: cnaToday > 0
          ? `${cnaToday} customer unavailable exception(s) today (${cna7d} in last 7d)`
          : `${cna7d} customer unavailable exception(s) recorded in last 7 days`,
        description: 'DCC vehicle access exceptions',
        count: cnaToday > 0 ? cnaToday : cna7d,
        actionLabel: 'Inspect Exceptions',
        href: canOp ? buildDrillDownHref('/operations', { tab: 'exceptions', ...scope }) : null,
        isPrimaryAlert: false,
      });
    }
  }

  const w7 = widgetsByKey.get('staff_attendance_and_availability');
  if (isWidgetVisibleAndReady(w7) && Number(w7.metrics.unloggedStaff || 0) > 0) {
    items.push({
      id: 'signal-unlogged-staff',
      priority: 'watch',
      title: `${w7.metrics.unloggedStaff} active field crew member(s) unlogged for ${selectedDate}`,
      description: `Out of ${w7.metrics.activeStaffTotal} active crew`,
      count: w7.metrics.unloggedStaff,
      actionLabel: 'Open Attendance',
      href: canStaff ? buildDrillDownHref('/staff', { date: selectedDate, ...scope }) : null,
      isPrimaryAlert: false,
    });
  }

  const w4 = widgetsByKey.get('overdue_and_carry_forward');
  if (isWidgetVisibleAndReady(w4) && Number(w4.metrics.carryForwardPending || 0) > 0) {
    items.push({
      id: 'signal-carry-forward',
      priority: 'high',
      title: `${w4.metrics.carryForwardPending} pending DCC carry-forward obligation(s)`,
      description: 'Company-missed DCC obligations awaiting fulfillment',
      count: w4.metrics.carryForwardPending,
      actionLabel: 'Review Exceptions',
      href: canOp ? buildDrillDownHref('/operations', { tab: 'exceptions', ...scope }) : null,
      isPrimaryAlert: false,
    });
  }

  const w1 = widgetsByKey.get('todays_dcc_expected_work');
  if (isWidgetVisibleAndReady(w1) && Number(w1.metrics.missed || 0) > 0) {
    items.push({
      id: 'signal-dcc-missed',
      priority: 'high',
      title: `${w1.metrics.missed} missed DCC cleaning job(s) on ${selectedDate}`,
      description: 'Requires exception review or carry-forward',
      count: w1.metrics.missed,
      actionLabel: 'Open DCC Status',
      href: canOp ? buildDrillDownHref('/operations', { tab: 'dcc', status: 'missed', date: selectedDate, ...scope }) : null,
      isPrimaryAlert: false,
    });
  }

  const w11ActiveDues = isWidgetVisibleAndReady(w11) ? Number(w11.metrics.activeDuesCount || 0) : 0;
  if (w11ActiveDues > 0) {
    items.push({
      id: 'signal-active-dues',
      priority: 'watch',
      title: `${w11ActiveDues} active booking(s) with unpaid dues (${formatCurrency(w11.metrics.activeDuesAmount)})`,
      description: 'Receivables open on active bookings',
      count: w11ActiveDues,
      actionLabel: 'View Unpaid',
      href: canBookings ? buildDrillDownHref('/bookings', { paymentStatus: 'unpaid', ...scope }) : null,
      isPrimaryAlert: false,
    });
  }

  const rank = { critical: 0, high: 1, medium: 2, watch: 3, info: 4 };
  items.sort((a, b) => (rank[a.priority] ?? 9) - (rank[b.priority] ?? 9));

  return items;
}
