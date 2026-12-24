import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { AppIcon, Button, StatusBadge, statusToneFor } from './ui';
import { restRequest, formatCurrency, extractIstDate } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';
import { RecordCashPaymentDialog } from './RecordCashPaymentDialog';

function safeDate(val) {
  if (!val) return '—';
  return formatIstDateDisplay(val, { compact: true });
}

function normalizeStatusText(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'car_not_available' || s === 'car_not_present') return { label: 'Customer Unavailable', tone: 'warning' };
  if (s === 'missed') return { label: 'Company Missed', tone: 'danger' };
  if (s === 'auto_generated') return { label: 'Pending Cleaning', tone: 'warning' };
  if (s === 'customer_skipped' || s === 'skipped') return { label: 'Customer Skipped', tone: 'info' };
  if (s === 'completed') return { label: 'Completed', tone: 'success' };
  if (s === 'verified') return { label: 'Verified', tone: 'success' };
  if (s === 'in_progress') return { label: 'In Progress', tone: 'info' };
  if (s === 'scheduled') return { label: 'Scheduled', tone: 'info' };
  if (s === 'assigned') return { label: 'Staff Assigned', tone: 'info' };
  if (s === 'enrolled') return { label: 'Accepted', tone: 'info' };
  if (s === 'cancelled') return { label: 'Cancelled', tone: 'neutral' };
  if (s === 'expired') return { label: 'Expired', tone: 'neutral' };
  if (s === 'active') return { label: 'Active', tone: 'success' };
  if (s === 'pending_verification') return { label: 'Pending Verification', tone: 'warning' };
  if (s === 'confirmed') return { label: 'Confirmed', tone: 'success' };
  if (s === 'rejected') return { label: 'Rejected', tone: 'danger' };
  return { label: s ? s.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()) : '—', tone: statusToneFor(s) };
}

/**
 * Reusable Customer 360° Business Context Panel embedded in Bookings & Operations drawers.
 * Reuses existing CRM, Catalogue Entitlements, and Finance APIs without duplicating data stores.
 */
export function CustomerContextPanel({
  customerId,
  customerNameFallback = '',
  customerPhoneFallback = '',
  activeBooking = null,
  activeJob = null,
  activeDcc = null,
  onAssignStaff = null,
  onNewPackage = null,
  onBookOneTime = null,
  onPaymentRecorded = null,
  compact = false,
}) {
  const { hasPermission } = useAuth();
  const canReadCustomers = hasPermission('crm.customers.read');
  const canViewFinance = hasPermission('finance.ar.view');
  const canRecordPayment = hasPermission('finance.payment.record');
  const canManageBookings = hasPermission('ops.bookings.manage');
  const canAssignWork = hasPermission('workforce.operations.assign') || canManageBookings;

  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);

  const profileQuery = useQuery({
    queryKey: ['customer-profile', customerId],
    queryFn: () => restRequest(`/api/v1/crm/customers/${encodeURIComponent(customerId)}/profile`),
    enabled: Boolean(customerId && canReadCustomers),
    staleTime: 30_000,
  });

  const entitlementsQuery = useQuery({
    queryKey: ['customer-entitlements', customerId],
    queryFn: () => restRequest(`/api/v1/catalogue/entitlements/customer/${encodeURIComponent(customerId)}`),
    enabled: Boolean(customerId && canReadCustomers),
    staleTime: 30_000,
  });

  const financeQuery = useQuery({
    queryKey: ['customer-finance-summary', customerId],
    queryFn: () => restRequest(`/api/v1/finance/customer/${encodeURIComponent(customerId)}/summary`),
    enabled: Boolean(customerId && canViewFinance),
    staleTime: 30_000,
  });

  const profile = profileQuery.data?.profile || null;
  const customer = profile?.customer || null;
  const addresses = Array.isArray(profile?.addresses) ? profile.addresses : [];
  const vehicles = Array.isArray(profile?.vehicles) ? profile.vehicles : [];
  const solars = Array.isArray(profile?.solarInstallations) ? profile.solarInstallations : [];
  const allBookings = Array.isArray(profile?.bookings) ? profile.bookings : [];
  const allJobs = Array.isArray(profile?.serviceJobs) ? profile.serviceJobs : [];
  const contracts = Array.isArray(profile?.contracts) ? profile.contracts : [];
  const consumables = Array.isArray(profile?.consumables) ? profile.consumables : [];
  const entitlements = Array.isArray(entitlementsQuery.data?.entitlements)
    ? entitlementsQuery.data.entitlements
    : [];

  const primaryAddress = addresses.find((a) => a.is_primary) || addresses[0] || null;
  const additionalAddresses = primaryAddress ? addresses.filter((a) => a.id !== primaryAddress.id) : [];

  const addressById = useMemo(() => {
    const m = new Map();
    for (const a of addresses) m.set(String(a.id), a);
    return m;
  }, [addresses]);

  const activeBookings = useMemo(
    () => allBookings.filter((b) => String(b.status || '').toLowerCase() === 'active'),
    [allBookings]
  );
  const historicalBookings = useMemo(
    () => allBookings.filter((b) => String(b.status || '').toLowerCase() !== 'active'),
    [allBookings]
  );

  // Merge active entitlement status by booking/contract
  const entitlementByBookingId = useMemo(() => {
    const m = new Map();
    for (const c of consumables) {
      if (!c.booking_id) continue;
      const k = String(c.booking_id);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(c);
    }
    return m;
  }, [consumables]);

  // Assignment alert evaluation
  const assignmentAlert = useMemo(() => {
    if (activeJob) {
      if (['completed', 'verified', 'cancelled'].includes(String(activeJob.status || '').toLowerCase())) {
        return null;
      }
      if (activeJob.assigned_staff_id) {
        return {
          tone: 'success',
          icon: 'check_circle',
          label: `Staff Assigned: ${activeJob.assigned_staff_name || 'Assigned'}`,
          actionType: null,
        };
      }
      return {
        tone: 'warning',
        icon: 'assignment_late',
        label: 'Assignment Required — no staff assigned to this service visit',
        actionType: canAssignWork ? 'assign_job' : null,
      };
    }
    if (activeDcc) {
      if (activeDcc.assigned_staff_id || activeDcc.staff_name) {
        return {
          tone: 'success',
          icon: 'check_circle',
          label: `Staff Assigned: ${activeDcc.staff_name || 'Assigned'}${activeDcc.route_name ? ` (${activeDcc.route_name})` : ''}`,
          actionType: null,
        };
      }
      return {
        tone: 'warning',
        icon: 'alt_route',
        label: 'Route Not Assigned — assign this vehicle in Route Planning',
        actionType: 'route_planning',
      };
    }
    if (activeBooking && String(activeBooking.status || '').toLowerCase() === 'active') {
      const isDcc =
        activeBooking.resolved_category === 'dcc' ||
        activeBooking.service_category === 'dcc' ||
        activeBooking.frequency === 'daily' ||
        activeBooking.frequency === 'alternate';
      if (isDcc) {
        if (activeBooking.route_id && activeBooking.assigned_dcc_staff_name) {
          return {
            tone: 'success',
            icon: 'check_circle',
            label: `Staff Assigned: ${activeBooking.assigned_dcc_staff_name} (${activeBooking.route_name})`,
            actionType: null,
          };
        }
        return {
          tone: 'warning',
          icon: 'alt_route',
          label: activeBooking.route_id
            ? `Route "${activeBooking.route_name}" has no primary cleaner assigned`
            : 'Route Not Assigned — map this DCC vehicle in Route Planning',
          actionType: 'route_planning',
        };
      }
    }
    return null;
  }, [activeBooking, activeJob, activeDcc, canAssignWork]);

  const financeSummary = financeQuery.data || null;
  const bookingDue = activeBooking
    ? Math.max(0, Number(activeBooking.total_amount || 0) - Number(activeBooking.paid_amount || 0))
    : 0;
  const suggestedDue = Number(financeSummary?.totalOutstanding || 0) > 0
    ? Number(financeSummary.totalOutstanding)
    : bookingDue;

  const missedOrUnavailableJobs = useMemo(
    () => allJobs.filter((j) => ['missed', 'car_not_available', 'failed', 'cancelled'].includes(String(j.status || '').toLowerCase())),
    [allJobs]
  );

  if (!customerId) return null;

  return (
    <div className="space-y-3 text-xs">
      {/* Identity & Contact Strip */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-sm font-bold text-slate-900">
                {customer?.name || customerNameFallback || 'Customer'}
              </p>
              {customer ? (
                <StatusBadge
                  label={customer.is_active === false ? 'Inactive' : 'Active'}
                  tone={customer.is_active === false ? 'neutral' : 'success'}
                  dot
                />
              ) : null}
              {customer?.customer_code ? (
                <span className="text-[11px] font-mono text-slate-500">{customer.customer_code}</span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 mt-1">
              <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                <AppIcon name="call" size={13} />
                {customer?.phone || customerPhoneFallback || '—'}
              </span>
              {customer?.email ? (
                <span className="inline-flex items-center gap-1">
                  <AppIcon name="mail" size={13} />
                  {customer.email}
                </span>
              ) : null}
            </div>
          </div>

          {canReadCustomers ? (
            <Link href={`/customers?customerId=${encodeURIComponent(customerId)}&tab=overview`}>
              <Button size="xs" variant="ghost" icon="open_in_new">
                Full Profile
              </Button>
            </Link>
          ) : null}
        </div>

        {/* Service Address */}
        {primaryAddress ? (
          <div className="text-slate-600 flex items-start gap-1.5 pt-1 border-t border-slate-100">
            <AppIcon name="location_on" size={14} className="text-slate-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <span className="font-semibold text-slate-800">{primaryAddress.label || 'Primary'}: </span>
              <span>{primaryAddress.address_text || primaryAddress.locality || '—'}</span>
              {additionalAddresses.length > 0 ? (
                <details className="mt-1">
                  <summary className="cursor-pointer text-[11px] font-medium text-sky-700 hover:text-sky-800">
                    +{additionalAddresses.length} additional location{additionalAddresses.length > 1 ? 's' : ''}
                  </summary>
                  <ul className="mt-1 space-y-1 pl-1">
                    {additionalAddresses.map((addr) => (
                      <li key={addr.id} className="text-[11px] text-slate-600">
                        <strong>{addr.label || 'Location'}:</strong> {addr.address_text || addr.locality || '—'}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Quick Actions */}
        {(canManageBookings || canRecordPayment) && !compact ? (
          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
            {canManageBookings && onNewPackage ? (
              <Button size="xs" variant="secondary" icon="inventory_2" onClick={() => onNewPackage(customerId)}>
                New Package
              </Button>
            ) : null}
            {canManageBookings && onBookOneTime ? (
              <Button size="xs" variant="secondary" icon="event" onClick={() => onBookOneTime(customerId)}>
                Book One-Time
              </Button>
            ) : null}
            {canRecordPayment && !canViewFinance ? (
              <Button size="xs" variant="primary" icon="payments" onClick={() => setPaymentDialogOpen(true)}>
                Record Cash Payment
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Assignment Alert */}
      {assignmentAlert ? (
        <div
          className={`rounded-xl border px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
            assignmentAlert.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <AppIcon name={assignmentAlert.icon} size={15} />
            {assignmentAlert.label}
          </span>
          {assignmentAlert.actionType === 'assign_job' && onAssignStaff ? (
            <Button size="xs" variant="primary" onClick={() => onAssignStaff(activeJob)}>
              Assign Staff
            </Button>
          ) : null}
          {assignmentAlert.actionType === 'route_planning' ? (
            <Link href="/routes">
              <Button size="xs" variant="secondary" icon="alt_route">
                Route Planning
              </Button>
            </Link>
          ) : null}
        </div>
      ) : null}

      {/* Registered Assets */}
      {canReadCustomers && (vehicles.length > 0 || solars.length > 0) ? (
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Assets ({vehicles.length} vehicle{vehicles.length === 1 ? '' : 's'}
            {solars.length > 0 ? ` · ${solars.length} solar` : ''})
          </p>
          <div className="flex flex-wrap gap-1.5">
            {vehicles.map((v) => {
              const loc = addressById.get(String(v.location_id));
              return (
                <div key={v.id} className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <div className="font-semibold text-slate-900">
                    {v.registration_no}{' '}
                    <span className="font-normal text-slate-500">
                      ({v.seater_type === '5_plus_seater' ? '5+ Seater' : '5 Seater'})
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {[v.car_model, v.car_color, loc?.label].filter(Boolean).join(' · ') || 'Registered vehicle'}
                  </div>
                </div>
              );
            })}
            {solars.map((s) => {
              const loc = addressById.get(String(s.location_id));
              return (
                <div key={s.id} className="rounded-lg border border-amber-200 bg-amber-50/50 px-2.5 py-1.5">
                  <div className="font-semibold text-slate-900">
                    Solar: {s.panel_count} panels{s.kw_load ? ` (${s.kw_load} kW)` : ''}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {[s.site_label, loc?.label].filter(Boolean).join(' · ') || 'Rooftop installation'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Current Packages & Entitlements */}
      {canReadCustomers ? (
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Active Packages &amp; Services ({activeBookings.length})
            </p>
            {profileQuery.isLoading ? <span className="text-[11px] text-slate-400">Loading…</span> : null}
          </div>
          {activeBookings.length === 0 && entitlements.filter((e) => e.status === 'active').length === 0 ? (
            <p className="text-slate-500">No active packages currently running for this customer.</p>
          ) : (
            <div className="space-y-1.5">
              {activeBookings.map((b) => {
                const isDcc =
                  b.resolved_category === 'dcc' ||
                  b.service_category === 'dcc' ||
                  b.frequency === 'daily' ||
                  b.frequency === 'alternate';
                const total = Number(b.total_count ?? 0);
                const rem = Number(b.remaining_count ?? 0);
                const done = Math.max(0, total - rem);
                const consList = entitlementByBookingId.get(String(b.id)) || [];
                const st = normalizeStatusText(b.status);
                return (
                  <div key={b.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {b.package_name || b.service_name || 'Service Plan'}
                      </span>
                      <StatusBadge label={st.label} tone={st.tone} />
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 tabular-nums">
                      <span>Start: {safeDate(b.start_date)}</span>
                      <span>Expires: {b.end_date ? safeDate(b.end_date) : 'Open'}</span>
                      <span>Value: {formatCurrency(b.total_amount || 0)}</span>
                      {!isDcc && total > 0 ? (
                        <span className="font-medium text-slate-800">
                          {done} completed · {rem} remaining / {total}
                        </span>
                      ) : (
                        <span className="font-medium text-sky-700">Recurring daily schedule</span>
                      )}
                    </div>
                    {consList.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {consList.map((c) => {
                          const cTotal = Number(c.total_qty || 0);
                          const cDone = Number(c.consumed_qty || 0);
                          const cRes = Number(c.reserved_qty || 0);
                          const cRem = Math.max(0, cTotal - cDone - cRes);
                          return (
                            <span
                              key={c.id}
                              className="inline-flex items-center gap-1 rounded-md bg-white border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-700 tabular-nums"
                            >
                              {c.service_name}: <strong>{cDone}</strong> done · <strong>{cRem}</strong> left
                              {cRes > 0 ? ` (${cRes} booked)` : ''}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          {/* Entitlement accounts summary (for DCC cycle / Solar AMC accuracy) */}
          {entitlements.filter((e) => e.status === 'active').length > 0 ? (
            <div className="pt-1 border-t border-slate-100 space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Contract Entitlement Balances
              </p>
              <div className="flex flex-wrap gap-1.5">
                {entitlements
                  .filter((e) => e.status === 'active')
                  .slice(0, 6)
                  .map((e) => (
                    <span
                      key={e.id}
                      className="inline-flex items-center gap-1 rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] text-sky-900 tabular-nums"
                    >
                      {e.service_name || e.entitlement_kind}: <strong>{e.consumed_qty ?? 0}</strong> done ·{' '}
                      <strong>{e.remaining_qty ?? 0}</strong> left
                    </span>
                  ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Payment Summary & Cash Collection */}
      {canViewFinance ? (
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Payment Summary
            </p>
            {canRecordPayment ? (
              <Button size="xs" variant="primary" icon="payments" onClick={() => setPaymentDialogOpen(true)}>
                Record Cash Payment
              </Button>
            ) : null}
          </div>

          {financeQuery.isLoading ? (
            <p className="text-slate-500">Loading payment ledger…</p>
          ) : financeQuery.isError ? (
            <p className="text-rose-600">Unable to load payment summary.</p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 tabular-nums">
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5">
                  <p className="text-[10px] text-slate-500">Total Payable</p>
                  <p className="font-bold text-slate-900">{formatCurrency(financeSummary?.totalInvoiced || 0)}</p>
                </div>
                <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 px-2.5 py-1.5">
                  <p className="text-[10px] text-emerald-700">Received</p>
                  <p className="font-bold text-emerald-800">{formatCurrency(financeSummary?.confirmedPaymentsTotal || 0)}</p>
                  {Number(financeSummary?.pendingPaymentsTotal || 0) > 0 ? (
                    <p className="text-[10px] text-amber-700">
                      +{formatCurrency(financeSummary.pendingPaymentsTotal)} pending
                    </p>
                  ) : null}
                </div>
                <div className={`rounded-lg border px-2.5 py-1.5 ${Number(financeSummary?.totalOutstanding || 0) > 0 ? 'bg-rose-50/70 border-rose-200' : 'bg-slate-50 border-slate-200'}`}>
                  <p className="text-[10px] text-slate-600">Outstanding</p>
                  <p className={`font-bold ${Number(financeSummary?.totalOutstanding || 0) > 0 ? 'text-rose-700' : 'text-slate-800'}`}>
                    {formatCurrency(financeSummary?.totalOutstanding || 0)}
                  </p>
                </div>
              </div>

              {(financeSummary?.payments || []).length > 0 ? (
                <details className="pt-1">
                  <summary className="cursor-pointer text-[11px] font-medium text-sky-700 hover:text-sky-800">
                    Payment history ({financeSummary.payments.length})
                  </summary>
                  <div className="mt-1.5 space-y-1 max-h-40 overflow-y-auto pr-1">
                    {financeSummary.payments.slice(0, 12).map((p) => {
                      const pst = normalizeStatusText(p.verification_status);
                      return (
                        <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2 py-1.5">
                          <div className="min-w-0">
                            <span className="font-semibold text-slate-800 tabular-nums">{formatCurrency(p.amount)}</span>
                            <span className="text-slate-500"> · {String(p.payment_mode || '').toUpperCase()} · {safeDate(p.payment_date || p.recorded_at)}</span>
                            {p.reference_no || p.receipt_number ? (
                              <span className="block text-[10px] font-mono text-slate-400">
                                {p.receipt_number || ''}{p.reference_no ? ` · Ref: ${p.reference_no}` : ''}
                              </span>
                            ) : null}
                          </div>
                          <StatusBadge label={pst.label} tone={pst.tone} />
                        </div>
                      );
                    })}
                  </div>
                </details>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {/* Expandable Historical Information */}
      {canReadCustomers && (historicalBookings.length > 0 || allJobs.length > 0 || contracts.length > 0) ? (
        <details className="rounded-xl border border-slate-200 bg-white px-3 py-2">
          <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-slate-600 select-none">
            History — Past Packages ({historicalBookings.length}) · Service Jobs ({allJobs.length})
            {missedOrUnavailableJobs.length > 0 ? ` · Exceptions (${missedOrUnavailableJobs.length})` : ''}
          </summary>
          <div className="mt-2.5 space-y-2.5">
            {historicalBookings.length > 0 ? (
              <div>
                <p className="text-[10px] font-semibold text-slate-500 mb-1">Previous / Expired Packages</p>
                <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                  {historicalBookings.slice(0, 10).map((b) => {
                    const st = normalizeStatusText(b.status);
                    return (
                      <div key={b.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1.5 border border-slate-100">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-800 truncate">{b.package_name || b.service_name || 'Booking'}</p>
                          <p className="text-[10px] text-slate-500">
                            {safeDate(b.start_date)} → {b.end_date ? safeDate(b.end_date) : 'Open'} · {formatCurrency(b.total_amount || 0)}
                          </p>
                        </div>
                        <StatusBadge label={st.label} tone={st.tone} />
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {allJobs.length > 0 ? (
              <div>
                <p className="text-[10px] font-semibold text-slate-500 mb-1">Service Execution History</p>
                <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                  {allJobs.slice(0, 12).map((j) => {
                    const st = normalizeStatusText(j.status);
                    return (
                      <div key={j.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1.5 border border-slate-100">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-800 truncate">{j.service_name || j.service_category}</p>
                          <p className="text-[10px] text-slate-500">
                            {extractIstDate(j.scheduled_date) ? safeDate(j.scheduled_date) : '—'} ·{' '}
                            {j.assigned_staff_name || 'Unassigned'}
                          </p>
                        </div>
                        <StatusBadge label={st.label} tone={st.tone} />
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}

      <RecordCashPaymentDialog
        open={paymentDialogOpen}
        onClose={() => setPaymentDialogOpen(false)}
        customerId={customerId}
        customerName={customer?.name || customerNameFallback}
        bookingId={activeBooking?.id || null}
        businessUnitId={customer?.business_unit_id || activeBooking?.business_unit_id || null}
        suggestedAmount={suggestedDue}
        onSuccess={onPaymentRecorded}
      />
    </div>
  );
}
