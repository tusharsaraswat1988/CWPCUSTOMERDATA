import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { AppIcon, Button, StatusBadge } from './ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import {
  getEntitlementKindMeta,
  getTodayIstYmd,
  groupEntitlementsByPackage,
  toIstYmd,
} from './EntitlementAssignDialog';

function getCustomerVehiclesText(c) {
  if (Array.isArray(c?.vehicles) && c.vehicles.length > 0) {
    const regs = c.vehicles.map((v) => v?.registration_no || v?.registrationNo).filter(Boolean);
    if (regs.length > 0) return regs.join(', ');
  }
  return c?.vehicle && c.vehicle !== '—' ? String(c.vehicle) : '';
}

function getCustomerRegs(c) {
  if (Array.isArray(c?.vehicles) && c.vehicles.length > 0) {
    return c.vehicles
      .map((v) => String(v?.registration_no || v?.registrationNo || '').trim().toUpperCase())
      .filter(Boolean);
  }
  if (c?.vehicle && c.vehicle !== '—') {
    return [String(c.vehicle).trim().toUpperCase()];
  }
  return [];
}

function isPlanBooking(b) {
  if (b?.package_id) return true;
  return b?.frequency === 'daily' || b?.frequency === 'alternate';
}

export function MatchedCustomerBookingCard({
  customer,
  bookings = [],
  allScopedBookings = [],
  canManageBookings = false,
  canReadCustomers = false,
  canViewContracts = false,
  onAssignEntitlement,
  onOpenBookingPlan,
  onScheduleBooking,
  onSellNewPackage,
  onNewOneTimeBooking,
}) {
  const customerId = customer?.id;
  const name = customer?.customerName || customer?.name || customer?.full_name || 'Customer';
  const phone = customer?.phone || customer?.customerNumber || '—';
  const code = customer?.customerCode || customer?.customer_code || '';
  const vehText = getCustomerVehiclesText(customer);
  const custRegs = getCustomerRegs(customer);
  const todayIst = getTodayIstYmd();

  const entitlementsQuery = useQuery({
    queryKey: ['customer-entitlements-lookup', customerId],
    queryFn: () =>
      restRequest(`/api/v1/catalogue/entitlements/customer/${encodeURIComponent(customerId)}`).catch(() => ({
        entitlements: [],
        consumables: [],
      })),
    enabled: Boolean(customerId && canReadCustomers),
    staleTime: 20_000,
  });

  const profileQuery = useQuery({
    queryKey: ['customer-profile', customerId],
    queryFn: () =>
      restRequest(`/api/v1/crm/customers/${encodeURIComponent(customerId)}/profile`).catch(() => ({
        profile: null,
      })),
    enabled: Boolean(customerId && canReadCustomers),
    staleTime: 20_000,
  });

  const contractsQuery = useQuery({
    queryKey: ['customer-contracts-lookup', customerId],
    queryFn: () =>
      restRequest(`/api/v1/contracts?customerId=${encodeURIComponent(customerId)}`).catch(() => ({
        contracts: [],
      })),
    enabled: Boolean(customerId && canViewContracts),
    staleTime: 20_000,
  });

  const isLoadingMeta =
    (canReadCustomers && (entitlementsQuery.isLoading || profileQuery.isLoading)) ||
    (canViewContracts && contractsQuery.isLoading);

  const entitlements = entitlementsQuery.data?.entitlements || [];
  const consumables = entitlementsQuery.data?.consumables || [];
  const profile = profileQuery.data?.profile || null;
  const contracts = contractsQuery.data?.contracts || [];

  const addresses = profile?.addresses || [];
  const vehicles = profile?.vehicles || [];
  const solars = profile?.solarInstallations || [];
  const profileBookings = profile?.bookings || [];

  // Combine bookings from both /api/v1/bookings and /profile (deduped by id)
  const mergedBookings = (() => {
    const map = new Map();
    for (const b of bookings) if (b?.id) map.set(String(b.id), b);
    for (const b of profileBookings) if (b?.id && !map.has(String(b.id))) map.set(String(b.id), b);
    return Array.from(map.values());
  })();

  const custPlans = mergedBookings.filter(isPlanBooking);
  const activePlans = custPlans.filter((b) => String(b.status || '').toLowerCase() === 'active');
  const activePlan = activePlans[0] || null;
  const lastBooking = mergedBookings[0] || null;

  const activeContracts = contracts.filter((ct) =>
    ['active', 'visits_due'].includes(String(ct.status || '').toLowerCase())
  );

  // Assignable wash/detailing/addon credits from entitlement_accounts
  const assignableEntitlements = entitlements.filter((ea) => {
    const meta = getEntitlementKindMeta(ea);
    const remaining = Number(ea.remaining_qty || 0);
    const validToYmd = toIstYmd(ea.valid_to || ea.valid_until);
    const expired = Boolean(validToYmd && todayIst > validToYmd);
    return meta.isOneTimeConsumable && String(ea.status || '').toLowerCase() === 'active' && remaining > 0 && !expired;
  });

  const groupedPackages = groupEntitlementsByPackage(entitlements);
  const activeEntitlementGroups = groupedPackages.filter((g) => g.overallStatus === 'active');

  // Check for active DCC/Solar recurring entitlements
  const activeDccOrSolarEntitlements = entitlements.filter((ea) => {
    const meta = getEntitlementKindMeta(ea);
    const validToYmd = toIstYmd(ea.valid_to || ea.valid_until);
    const expired = Boolean(validToYmd && todayIst > validToYmd);
    return !meta.isOneTimeConsumable && String(ea.status || '').toLowerCase() === 'active' && !expired;
  });

  // Detect active booking consumables with remaining qty
  const availableConsumables = consumables.filter((bc) => {
    if (String(bc.cadence_mode || '') === 'dcc_recurring') return false;
    if (String(bc.booking_status || '').toLowerCase() !== 'active') return false;
    const avail = Math.max(0, Number(bc.total_qty || 0) - Number(bc.reserved_qty || 0) - Number(bc.consumed_qty || 0));
    return avail > 0;
  });

  // Detect possible duplicate-customer booking matching same vehicle registration
  const otherCustomerVehicleMatch =
    activePlans.length === 0 && activeEntitlementGroups.length === 0 && custRegs.length > 0
      ? allScopedBookings.find(
          (b) =>
            String(b.customer_id) !== String(customerId) &&
            isPlanBooking(b) &&
            String(b.status || '').toLowerCase() === 'active' &&
            b.registration_no &&
            custRegs.includes(String(b.registration_no).trim().toUpperCase())
        ) || null
      : null;

  const hasAnyActiveEntitlementOrPlan =
    assignableEntitlements.length > 0 ||
    activeEntitlementGroups.length > 0 ||
    activeContracts.length > 0 ||
    activePlans.length > 0 ||
    availableConsumables.length > 0;

  const hasAddress = !isLoadingMeta && profile ? addresses.length > 0 : true;
  const hasAsset = !isLoadingMeta && profile ? (vehicles.length + solars.length) > 0 : true;
  const canCreateNewBookingForCustomer = hasAddress && hasAsset;

  return (
    <div className="px-3 py-2.5 space-y-2.5">
      {/* Top Customer Summary Row */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-slate-900 truncate">
              {name} {code ? <span className="text-[11px] font-normal text-slate-500">({code})</span> : null}
            </p>
            {isLoadingMeta ? (
              <StatusBadge label="Checking plans…" tone="neutral" />
            ) : assignableEntitlements.length > 0 || availableConsumables.length > 0 ? (
              <StatusBadge label="Credits Available" tone="success" dot />
            ) : hasAnyActiveEntitlementOrPlan ? (
              <StatusBadge label="Active Plan" tone="info" dot />
            ) : !canCreateNewBookingForCustomer ? (
              <StatusBadge label="Setup Incomplete" tone="warning" dot />
            ) : null}
          </div>
          <p className="text-[11px] text-slate-600">
            {phone}
            {vehText ? ` · ${vehText}` : ''}
            {!isLoadingMeta && !hasAnyActiveEntitlementOrPlan ? (
              !hasAddress
                ? ' · No service location added yet'
                : !hasAsset
                  ? ' · No vehicle or solar asset registered yet'
                  : lastBooking
                    ? ` · No active package (Last: ${lastBooking.package_name || lastBooking.service_name || 'Booking'} — ${String(lastBooking.status || 'completed')})`
                    : entitlements.length > 0
                      ? ` · No active credits (${entitlements.length} past/expired entitlement${entitlements.length === 1 ? '' : 's'})`
                      : ' · No active package or wash credits on this record'
            ) : null}
          </p>
        </div>

        {/* Secondary / Always-Available Actions (hide booking/package buttons when prerequisites are missing) */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {canManageBookings && canCreateNewBookingForCustomer ? (
            <>
              <Button
                size="xs"
                variant={hasAnyActiveEntitlementOrPlan ? 'secondary' : 'primary'}
                icon="inventory_2"
                onClick={() => onSellNewPackage?.(customerId)}
              >
                Sell New Package
              </Button>
              <Button
                size="xs"
                variant="secondary"
                icon="add"
                onClick={() => onNewOneTimeBooking?.(customerId)}
              >
                One-Time Booking
              </Button>
            </>
          ) : null}
          <Link href={`/customers?customerId=${encodeURIComponent(customerId)}&tab=${hasAnyActiveEntitlementOrPlan ? 'plans' : 'overview'}`}>
            <Button size="xs" variant={!canCreateNewBookingForCustomer ? 'primary' : 'ghost'} icon="open_in_new">
              {!canCreateNewBookingForCustomer ? 'Complete Setup' : 'View Plans'}
            </Button>
          </Link>
        </div>
      </div>

      {/* EXISTING PACKAGE WASH / SERVICE CREDITS (Direct Assign — NO duplicate package!) */}
      {!isLoadingMeta && (assignableEntitlements.length > 0 || availableConsumables.length > 0 || activeDccOrSolarEntitlements.length > 0 || activeContracts.length > 0 || activePlans.length > 0) ? (
        <div className="rounded-md border border-blue-200 bg-blue-50/50 px-3 py-2 space-y-2">
          <p className="text-[11px] font-semibold text-blue-950 flex items-center gap-1.5">
            <AppIcon name="loyalty" size={14} className="text-blue-700" />
            Existing Active Package / Wash Credits (use these to assign a wash without selling a new package)
          </p>

          {/* Direct Assignable Entitlement Account Credits (wash_credit, detailing_visit, addon_credit) */}
          {assignableEntitlements.length > 0 ? (
            <div className="space-y-1.5">
              {assignableEntitlements.map((ea) => {
                const meta = getEntitlementKindMeta(ea);
                const rem = Number(ea.remaining_qty || 0);
                const pkgLabel = ea.package_name || ea.snapshot_package_name || 'Package';
                const validToYmd = toIstYmd(ea.valid_to || ea.valid_until);
                return (
                  <div
                    key={ea.id}
                    className="rounded border border-blue-200/80 bg-white px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {meta.headLabel}
                        <span className="ml-1.5 text-[11px] font-normal text-slate-500">({pkgLabel})</span>
                      </p>
                      <p className="text-[11px] text-slate-600 tabular-nums">
                        <strong>{rem} left</strong> · {Number(ea.consumed_qty || 0)} used / {Number(ea.purchased_qty || 0)} total
                        {ea.vehicle_registration_no ? ` · ${ea.vehicle_registration_no}` : ''}
                        {validToYmd ? ` · Valid till ${formatIstDateDisplay(validToYmd, { compact: true })}` : ''}
                      </p>
                    </div>
                    {canManageBookings ? (
                      <Button
                        size="xs"
                        variant="primary"
                        icon="event_available"
                        onClick={() =>
                          onAssignEntitlement?.({
                            customerId,
                            customerName: name,
                            account: ea,
                            addresses,
                            vehicles,
                            solars,
                          })
                        }
                      >
                        Assign {meta.headLabel}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* Active Booking Consumables (from public.bookings) */}
          {activePlans.length > 0 && assignableEntitlements.length === 0 ? (
            <div className="space-y-1.5">
              {activePlans.map((pl) => {
                const planCons = availableConsumables.filter((bc) => String(bc.booking_id) === String(pl.id));
                const availCount = planCons.reduce(
                  (acc, bc) => acc + Math.max(0, Number(bc.total_qty || 0) - Number(bc.reserved_qty || 0) - Number(bc.consumed_qty || 0)),
                  0
                );
                return (
                  <div
                    key={pl.id}
                    className="rounded border border-blue-200/80 bg-white px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {pl.package_name || pl.service_name || 'Active Plan'}
                      </p>
                      <p className="text-[11px] text-slate-600 tabular-nums">
                        {availCount > 0 ? `${availCount} schedulable credit${availCount === 1 ? '' : 's'} left` : `Active`}
                        {pl.registration_no ? ` · ${pl.registration_no}` : ''}
                        {pl.end_date ? ` · Ends ${formatIstDateDisplay(pl.end_date, { compact: true })}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {canManageBookings && availCount > 0 ? (
                        <Button
                          size="xs"
                          variant="primary"
                          icon="event_available"
                          onClick={() => onScheduleBooking?.(pl)}
                        >
                          Schedule Wash / Visit
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => onOpenBookingPlan?.(pl)}
                      >
                        Open Plan
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* Active DCC / Solar Recurring Entitlements or Contracts */}
          {(activeContracts.length > 0 || activeDccOrSolarEntitlements.length > 0) &&
          assignableEntitlements.length === 0 &&
          activePlans.length === 0 ? (
            <div className="space-y-1.5">
              {activeContracts.map((ct) => (
                <div
                  key={ct.id}
                  className="rounded border border-blue-200/80 bg-white px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {ct.contract_number || 'Active Contract'} · {String(ct.contract_type || '').replace(/_/g, ' ').toUpperCase()}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Status: {ct.status}
                      {ct.end_date ? ` · Ends ${formatIstDateDisplay(ct.end_date, { compact: true })}` : ''}
                    </p>
                  </div>
                  <Link href={ct.contract_type === 'solar_amc' ? '/solar' : `/customers?customerId=${encodeURIComponent(customerId)}&tab=plans`}>
                    <Button size="xs" variant="primary" icon="open_in_new">
                      {ct.contract_type === 'solar_amc' ? 'Open Solar' : 'Open Contract'}
                    </Button>
                  </Link>
                </div>
              ))}
              {activeContracts.length === 0 && activeDccOrSolarEntitlements.map((ea) => {
                const meta = getEntitlementKindMeta(ea);
                return (
                  <div
                    key={ea.id}
                    className="rounded border border-blue-200/80 bg-white px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {meta.headLabel} ({ea.package_name || ea.snapshot_package_name || 'Active Plan'})
                      </p>
                      <p className="text-[11px] text-slate-600">{meta.typeLabel}</p>
                    </div>
                    <Link href={meta.serviceCategory === 'solar' ? '/solar' : `/routes`}>
                      <Button size="xs" variant="secondary" icon="open_in_new">
                        {meta.serviceCategory === 'solar' ? 'Open Solar' : 'Route Planning'}
                      </Button>
                    </Link>
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* Also surface any DCC / Active Plan link even when wash credits were shown above */}
          {activePlan && assignableEntitlements.length > 0 ? (
            <div className="flex justify-end">
              <button
                type="button"
                className="text-[11px] font-medium text-blue-800 hover:underline cursor-pointer"
                onClick={() => onOpenBookingPlan?.(activePlan)}
              >
                Open full plan details →
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Duplicate Customer / Shared Vehicle Warning */}
      {!isLoadingMeta && otherCustomerVehicleMatch ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-950">
          <span>
            <AppIcon name="warning_amber" size={14} className="inline mr-1 text-amber-700" />
            Found an active plan for vehicle <strong>{otherCustomerVehicleMatch.registration_no}</strong> under{' '}
            <strong>{otherCustomerVehicleMatch.customer_name || 'another customer record'}</strong> (
            {otherCustomerVehicleMatch.package_name || otherCustomerVehicleMatch.service_name || 'Plan'}).
          </span>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => onOpenBookingPlan?.(otherCustomerVehicleMatch)}
          >
            Open Matching Plan
          </Button>
        </div>
      ) : null}
    </div>
  );
}
