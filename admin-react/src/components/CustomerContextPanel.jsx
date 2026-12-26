import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { AppIcon, Button, StatusBadge, statusToneFor, useToast } from './ui';
import { invalidatePaymentQueries } from '../lib/paymentFormHelpers';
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
 * Reusable Customer Context Panel embedded in Bookings & Operations drawers.
 * Hierarchy:
 *   1. Customer & Contact
 *   2. Vehicle / Assets
 *   3. Active Packages & Services
 *   4. Package Progress (entitlements)
 *   5. Staff Assignment
 *   6. Payment Summary (reconciled across issued invoices + unbilled bookings)
 *   7. Service History (collapsible)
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
  const canAllocate = hasPermission('finance.payment.allocate');
  const queryClient = useQueryClient();
  const toast = useToast();
  const reconcileMutation = useMutation({
    mutationFn: paymentId => restRequest('/api/v1/finance/payments/' + encodeURIComponent(paymentId) + '/reconcile-linked', { method: 'POST', body: { idempotencyKey: crypto.randomUUID() } }),
    onSuccess: result => { invalidatePaymentQueries(queryClient); if (result?.reconciled) toast.success('Existing payment applied to its linked bill.'); else toast.error('No eligible linked outstanding balance. Review this payment in Finance.'); },
    onError: err => toast.error(err.message || 'Payment adjustment failed.'),
  });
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

  const activeContractEntitlements = useMemo(
    () => entitlements.filter((e) => e.status === 'active'),
    [entitlements]
  );

  // Assignment state
  const assignmentAlert = useMemo(() => {
    if (activeJob) {
      if (['completed', 'verified', 'cancelled'].includes(String(activeJob.status || '').toLowerCase())) {
        return null;
      }
      if (activeJob.assigned_staff_id) {
        return {
          tone: 'ok',
          label: activeJob.assigned_staff_name || 'Assigned',
          actionType: null,
        };
      }
      return {
        tone: 'warn',
        label: 'No staff assigned to this service visit',
        actionType: canAssignWork ? 'assign_job' : null,
      };
    }
    if (activeDcc) {
      if (activeDcc.assigned_staff_id || activeDcc.staff_name) {
        return {
          tone: 'ok',
          label: `${activeDcc.staff_name || 'Assigned'}${activeDcc.route_name ? ` (${activeDcc.route_name})` : ''}`,
          actionType: null,
        };
      }
      return {
        tone: 'warn',
        label: 'No permanent route assigned for this DCC vehicle',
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
            tone: 'ok',
            label: `${activeBooking.assigned_dcc_staff_name} (${activeBooking.route_name})`,
            actionType: null,
          };
        }
        return {
          tone: 'warn',
          label: activeBooking.route_id
            ? `Route "${activeBooking.route_name}" has no primary cleaner assigned`
            : 'DCC vehicle is not mapped to a route yet',
          actionType: 'route_planning',
        };
      }
    }
    return null;
  }, [activeBooking, activeJob, activeDcc, canAssignWork]);

  // Reconciled Payment Summary: combines issued billing_documents with unbilled
  // non-cancelled bookings (deduplicated by booking_id / contract_id) so drawer
  // figures match Finance & Bookings KPIs without double-counting unbilled dues.
  const financeSummary = financeQuery.data || null;
  const reconciledPayment = useMemo(() => {
    const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
    const receivableDocTypes = new Set(['standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note']);
    const invoices = Array.isArray(financeSummary?.invoices) ? financeSummary.invoices : [];
    const issuedReceivableInvoices = invoices.filter((i) => {
      const status = String(i.document_status || i.status || '').toLowerCase();
      const docType = String(i.doc_type || '').toLowerCase();
      return status === 'issued' && (!docType || receivableDocTypes.has(docType));
    });
    const invoicedBookingIds = new Set(
      issuedReceivableInvoices
        .filter((i) => i.booking_id)
        .map((i) => String(i.booking_id))
    );
    const invoicedContractIds = new Set(
      issuedReceivableInvoices
        .filter((i) => i.contract_id)
        .map((i) => String(i.contract_id))
    );

    // Build booking list from profile, falling back to activeBooking if profile is still loading
    const candidateBookings = allBookings.length > 0 ? allBookings : (activeBooking ? [activeBooking] : []);
    const unbilledBookings = candidateBookings.filter((b) => {
      if (String(b.status || '').toLowerCase() === 'cancelled') return false;
      if (invoicedBookingIds.has(String(b.id))) return false;
      if (b.contract_id && invoicedContractIds.has(String(b.contract_id))) return false;
      return Number(b.total_amount || 0) > 0 || Number(b.paid_amount || 0) > 0;
    });

    const unbilledTotal = unbilledBookings.reduce((s, b) => s + Number(b.total_amount || 0), 0);
    const unbilledPaid = unbilledBookings.reduce((s, b) => s + Number(b.paid_amount || 0), 0);
    const unbilledDueFromBookings = unbilledBookings.reduce((s, b) => {
      const rawDue = b.due_amount != null
        ? Number(b.due_amount)
        : Number(b.total_amount || 0) - Number(b.paid_amount || 0);
      return s + Math.max(0, rawDue);
    }, 0);

    const invoicedTotal = Number(financeSummary?.totalInvoiced || 0);
    const hasServerSplit =
      financeSummary?.invoiceOutstandingTotal != null &&
      financeSummary?.bookingDueTotal != null;
    const confirmedReceived = Number(financeSummary?.confirmedPaymentsTotal || 0);
    const pendingVerification = Number(financeSummary?.pendingPaymentsTotal || 0);
    const unappliedCredit = Number(financeSummary?.unallocatedConfirmedTotal || 0);

    // GET /api/v1/finance/customer/:id/summary already returns:
    //   totalOutstanding = invoiceOutstandingTotal + bookingDueTotal
    // Do NOT add unbilledDue on top of totalOutstanding (that double-counts it).
    const outstanding = hasServerSplit
      ? Number(
          financeSummary?.totalOutstanding ??
            Number(financeSummary.invoiceOutstandingTotal || 0) + Number(financeSummary.bookingDueTotal || 0)
        )
      : Number(financeSummary?.totalOutstanding || 0) + unbilledDueFromBookings;
    const unbilledDue = hasServerSplit
      ? Number(financeSummary.bookingDueTotal || 0)
      : unbilledDueFromBookings;
    const unbilledCount =
      hasServerSplit && financeSummary?.bookingDueCount != null
        ? Number(financeSummary.bookingDueCount || 0)
        : unbilledBookings.length;

    return {
      totalPayable: round2(invoicedTotal + unbilledTotal),
      received: confirmedReceived,
      pendingVerification,
      unappliedCredit,
      unbilledBookingPaid: confirmedReceived === 0 && unbilledPaid > 0 ? unbilledPaid : 0,
      outstanding: round2(outstanding),
      unbilledCount,
      unbilledDue: round2(unbilledDue),
      invoicedCount: issuedReceivableInvoices.length,
    };
  }, [financeSummary, allBookings, activeBooking]);

  const missedOrUnavailableJobs = useMemo(
    () => allJobs.filter((j) => ['missed', 'car_not_available', 'failed', 'cancelled'].includes(String(j.status || '').toLowerCase())),
    [allJobs]
  );

  if (!customerId) return null;

  return (
    <div className="divide-y divide-slate-200 text-xs">
      {/* 1. Customer & Contact */}
      <section className="py-3 first:pt-0 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-sm font-semibold text-slate-900">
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
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-600 mt-1">
              <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                <AppIcon name="call" size={13} className="text-slate-400" />
                {customer?.phone || customerPhoneFallback || '—'}
              </span>
              {customer?.email ? (
                <span className="inline-flex items-center gap-1">
                  <AppIcon name="mail" size={13} className="text-slate-400" />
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

        {primaryAddress ? (
          <div className="text-slate-600 flex items-start gap-1.5">
            <AppIcon name="location_on" size={14} className="text-slate-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <span className="font-medium text-slate-800">{primaryAddress.label || 'Primary'}: </span>
              <span>{primaryAddress.address_text || primaryAddress.locality || '—'}</span>
              {additionalAddresses.length > 0 ? (
                <details className="mt-1">
                  <summary className="cursor-pointer text-[11px] font-medium text-slate-600 hover:text-slate-900">
                    +{additionalAddresses.length} more location{additionalAddresses.length > 1 ? 's' : ''}
                  </summary>
                  <ul className="mt-1 space-y-0.5 pl-1">
                    {additionalAddresses.map((addr) => (
                      <li key={addr.id} className="text-[11px] text-slate-600">
                        <strong className="text-slate-800">{addr.label || 'Location'}:</strong> {addr.address_text || addr.locality || '—'}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          </div>
        ) : null}

        {(canManageBookings || (canRecordPayment && !canViewFinance)) && !compact ? (
          <div className="flex flex-wrap gap-1.5 pt-1">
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
                Record Payment
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* 2. Vehicle / Assets */}
      {canReadCustomers && (vehicles.length > 0 || solars.length > 0) ? (
        <section className="py-3 space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Assets ({vehicles.length} vehicle{vehicles.length === 1 ? '' : 's'}
            {solars.length > 0 ? ` · ${solars.length} solar` : ''})
          </p>
          <div className="space-y-1">
            {vehicles.map((v) => {
              const loc = addressById.get(String(v.location_id));
              return (
                <div key={v.id} className="flex flex-wrap items-baseline justify-between gap-2 text-slate-700">
                  <div>
                    <span className="font-semibold text-slate-900">{v.registration_no}</span>{' '}
                    <span className="text-slate-500">({v.seater_type === '5_plus_seater' ? '5+ Seater' : '5 Seater'})</span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {[v.car_model, v.car_color, loc?.label].filter(Boolean).join(' · ') || 'Registered vehicle'}
                  </span>
                </div>
              );
            })}
            {solars.map((s) => {
              const loc = addressById.get(String(s.location_id));
              return (
                <div key={s.id} className="flex flex-wrap items-baseline justify-between gap-2 text-slate-700">
                  <span className="font-semibold text-slate-900">
                    Solar: {s.panel_count} panels{s.kw_load ? ` (${s.kw_load} kW)` : ''}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {[s.site_label, loc?.label].filter(Boolean).join(' · ') || 'Rooftop installation'}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 3 & 4. Active Packages & Package Progress */}
      {canReadCustomers ? (
        <section className="py-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Active Packages &amp; Progress ({activeBookings.length})
            </p>
            {profileQuery.isLoading ? <span className="text-[11px] text-slate-400">Loading…</span> : null}
          </div>

          {activeBookings.length === 0 && activeContractEntitlements.length === 0 ? (
            <p className="text-slate-500">No active packages currently running.</p>
          ) : (
            <div className="space-y-2">
              {activeBookings.map((b) => {
                const isDcc =
                  b.resolved_category === 'dcc' ||
                  b.service_category === 'dcc' ||
                  b.frequency === 'daily' ||
                  b.frequency === 'alternate';
                const total = Number(b.total_count ?? 0);
                const rem = Number(b.remaining_count ?? 0);
                const done = Math.max(0, total - rem);
                const canonical = entitlements.filter(e => (b.purchase_snapshot_id && String(e.purchase_snapshot_id) === String(b.purchase_snapshot_id)) || e.sale_reference === 'BOOKING:' + b.id);
                const consList = canonical.length ? canonical.map(e => ({...e,total_qty:e.purchased_qty,canonical:true})) : (entitlementByBookingId.get(String(b.id)) || []);
                const st = normalizeStatusText(b.status);
                return (
                  <div key={b.id} className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {b.package_name || b.service_name || 'Service Plan'}
                      </span>
                      <StatusBadge label={st.label} tone={st.tone} />
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 tabular-nums">
                      <span>{safeDate(b.start_date)} – {b.end_date ? safeDate(b.end_date) : 'Open'}</span>
                      <span>{formatCurrency(b.total_amount || 0)}</span>
                      {!isDcc && total > 0 && !canonical.length && !consList.length ? (
                        <span className="text-slate-800 font-medium">{done} done · {rem} remaining / {total}</span>
                      ) : (
                        <span className="text-slate-600">Recurring daily schedule</span>
                      )}
                    </div>
                    {consList.length > 0 ? (
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-600 tabular-nums pt-0.5">
                        {consList.map((c) => {
                          const cIsDcc = c.service_category === 'dcc' || c.cadence_mode === 'dcc_recurring' || c.entitlement_kind === 'dcc_daily';
                          if (cIsDcc) {
                            return <span key={c.id}>{c.service_name}: recurring daily</span>;
                          }
                          const cTotal = Number(c.total_qty || 0);
                          const cDone = Number(c.consumed_qty || 0);
                          const cRes = Number(c.reserved_qty || 0);
                          const cRem = c.canonical ? Number(c.remaining_qty ?? 0) : Math.max(0, cTotal - cDone - cRes);
                          return (
                            <span key={c.id}>
                              {c.service_name}: <strong className="text-slate-800">{cDone}</strong> done · <strong className="text-slate-800">{cRem}</strong> left
                              {cRes > 0 ? ` (${cRes} booked)` : ''}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {activeContractEntitlements.some(e => !activeBookings.some(b => (b.purchase_snapshot_id && String(e.purchase_snapshot_id) === String(b.purchase_snapshot_id)) || e.sale_reference === "BOOKING:" + b.id)) ? (
                <div className="pt-1.5 border-t border-slate-100 space-y-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Contract Entitlement Balances
                  </p>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-700 tabular-nums">
                    {activeContractEntitlements.filter(e => !activeBookings.some(b => (b.purchase_snapshot_id && String(e.purchase_snapshot_id) === String(b.purchase_snapshot_id)) || e.sale_reference === "BOOKING:" + b.id)).map((e) => (
                      <span key={e.id}>
                        {e.service_name || e.entitlement_kind}: <strong>{e.consumed_qty ?? 0}</strong> done · <strong>{e.remaining_qty ?? 0}</strong> left
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      {/* 5. Staff Assignment */}
      {assignmentAlert ? (
        <section className="py-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Staff Assignment</p>
            <p className={`mt-0.5 font-medium ${assignmentAlert.tone === 'warn' ? 'text-amber-800' : 'text-slate-900'}`}>
              {assignmentAlert.label}
            </p>
          </div>
          {assignmentAlert.actionType === 'assign_job' && onAssignStaff ? (
            <Button size="xs" variant="primary" onClick={() => onAssignStaff(activeJob)}>
              Assign Staff
            </Button>
          ) : null}
          {assignmentAlert.actionType === 'route_planning' ? (
            <Link href="/routes">
              <Button size="xs" variant="secondary">
                Route Planning
              </Button>
            </Link>
          ) : null}
        </section>
      ) : null}

      {/* 6. Payment Summary (Reconciled across invoices + unbilled bookings) */}
      {canViewFinance ? (
        <section className="py-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Payment Summary
            </p>
            {canRecordPayment ? (
              <Button size="xs" variant="secondary" icon="payments" disabled={financeQuery.isLoading || financeQuery.isError || reconciledPayment.unappliedCredit > 0} onClick={() => setPaymentDialogOpen(true)}>
                Record Payment
              </Button>
            ) : null}
          </div>

          {financeQuery.isLoading ? (
            <p className="text-slate-500">Loading payment ledger…</p>
          ) : financeQuery.isError ? (
            <p className="text-rose-700 font-medium">
              Unable to load payment summary from Finance. Refresh to retry.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-3 border border-slate-200 rounded-md divide-x divide-slate-200 bg-white tabular-nums">
                <div className="px-2.5 py-2">
                  <p className="text-[10px] text-slate-500">Total Payable</p>
                  <p className="text-[13px] font-semibold text-slate-900">{formatCurrency(reconciledPayment.totalPayable)}</p>
                </div>
                <div className="px-2.5 py-2">
                  <p className="text-[10px] text-slate-500">Confirmed receipts</p>
                  <p className="text-[13px] font-semibold text-emerald-700">{formatCurrency(reconciledPayment.received)}</p>
                  {reconciledPayment.pendingVerification > 0 ? (
                    <p className="text-[10px] text-amber-700">
                      +{formatCurrency(reconciledPayment.pendingVerification)} pending verify
                    </p>
                  ) : null}
                </div>
                <div className="px-2.5 py-2">
                  <p className="text-[10px] text-slate-500">Outstanding dues</p>
                  <p className={`text-[13px] font-semibold ${reconciledPayment.outstanding > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                    {formatCurrency(reconciledPayment.outstanding)}
                  </p>
                </div>
              </div>

              {reconciledPayment.unappliedCredit > 0 ? (
                <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800 break-words">
                  {formatCurrency(reconciledPayment.unappliedCredit)} confirmed credit is awaiting allocation. Review it in Finance before collecting again. Dues remain open until credit is allocated.
                </p>
              ) : null}
              {canAllocate && reconciledPayment.unappliedCredit > 0 ? (
                <div className="space-y-2">
                  {(financeSummary?.payments || []).filter(p => p.verification_status === 'confirmed' && Number(p.unallocated_balance) > 0 && p.booking_id).map(p => (
                    <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2">
                      <div className="min-w-0"><p className="font-medium">{formatCurrency(p.unallocated_balance)} available</p><p className="text-slate-500">{p.receipt_number || 'Receipt'} · {safeDate(p.payment_date)}</p></div>
                      <Button size="sm" variant="secondary" disabled={reconcileMutation.isPending} onClick={() => { if (window.confirm('Apply this existing receipt to its original linked bill or booking?')) reconcileMutation.mutate(p.id); }}>Apply Existing Payment</Button>
                    </div>
                  ))}
                  <p className="text-slate-500">Receipts without an original booking link require manual matching in Finance.</p>
                </div>
              ) : null}
              {reconciledPayment.unbilledCount > 0 || reconciledPayment.unbilledBookingPaid > 0 ? (
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {reconciledPayment.unbilledCount > 0
                    ? `Includes ${formatCurrency(reconciledPayment.unbilledDue)} across ${reconciledPayment.unbilledCount} unbilled booking${reconciledPayment.unbilledCount === 1 ? '' : 's'} (no invoice issued yet).`
                    : ''}
                  {reconciledPayment.unbilledBookingPaid > 0
                    ? `${reconciledPayment.unbilledCount > 0 ? ' ' : ''}Booking records show ${formatCurrency(reconciledPayment.unbilledBookingPaid)} paid pending ledger reconciliation.`
                    : ''}
                </p>
              ) : null}

              {(financeSummary?.payments || []).length > 0 ? (
                <details>
                  <summary className="cursor-pointer text-[11px] font-medium text-slate-600 hover:text-slate-900">
                    Payment history ({financeSummary.payments.length})
                  </summary>
                  <div className="mt-1.5 divide-y divide-slate-100 max-h-40 overflow-y-auto pr-1">
                    {financeSummary.payments.slice(0, 12).map((p) => {
                      const pst = normalizeStatusText(p.verification_status);
                      return (
                        <div key={p.id} className="flex items-center justify-between gap-2 py-1.5">
                          <div className="min-w-0">
                            <span className="font-medium text-slate-900 tabular-nums">{formatCurrency(p.amount)}</span>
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
        </section>
      ) : null}

      {/* 7. Service History (Expandable) */}
      {canReadCustomers && (historicalBookings.length > 0 || allJobs.length > 0 || contracts.length > 0) ? (
        <section className="py-3">
          <details>
            <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-slate-600 hover:text-slate-900 select-none">
              Service History — Past Packages ({historicalBookings.length}) · Jobs ({allJobs.length})
              {missedOrUnavailableJobs.length > 0 ? ` · Exceptions (${missedOrUnavailableJobs.length})` : ''}
            </summary>
            <div className="mt-2.5 space-y-2.5">
              {historicalBookings.length > 0 ? (
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 mb-1">Previous / Expired Packages</p>
                  <div className="divide-y divide-slate-100 max-h-36 overflow-y-auto pr-1">
                    {historicalBookings.slice(0, 10).map((b) => {
                      const st = normalizeStatusText(b.status);
                      return (
                        <div key={b.id} className="flex items-center justify-between gap-2 py-1.5">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-800 truncate">{b.package_name || b.service_name || 'Booking'}</p>
                            <p className="text-[10px] text-slate-500">
                              {safeDate(b.start_date)} – {b.end_date ? safeDate(b.end_date) : 'Open'} · {formatCurrency(b.total_amount || 0)}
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
                  <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto pr-1">
                    {allJobs.slice(0, 12).map((j) => {
                      const st = normalizeStatusText(j.status);
                      return (
                        <div key={j.id} className="flex items-center justify-between gap-2 py-1.5">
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
        </section>
      ) : null}

      <RecordCashPaymentDialog
        open={paymentDialogOpen}
        onClose={() => setPaymentDialogOpen(false)}
        customerId={customerId}
        customerName={customer?.name || customerNameFallback}
        bookingId={activeBooking?.id || activeJob?.booking_id || activeDcc?.booking_id || null}
        businessUnitId={customer?.business_unit_id || activeBooking?.business_unit_id || null}
        suggestedAmount={reconciledPayment.outstanding}
        onSuccess={onPaymentRecorded}
      />
    </div>
  );
}
