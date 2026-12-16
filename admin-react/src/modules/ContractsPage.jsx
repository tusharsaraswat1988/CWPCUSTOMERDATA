import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from 'wouter';
import {
  postAction,
  restRequest,
  formatCurrency,
  formatIstDate,
  extractIstDate,
  formatIstDateTime,
} from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  buildDrillDownHref,
  matchesOrgScopeParams,
  parseDrillDownSearch,
  updateCurrentQueryParams,
} from '../lib/drillDown';
import {
  Button,
  Card,
  DataTable,
  Drawer,
  Input,
  KpiCard,
  Select,
  StatusBadge,
  Tabs,
  statusToneFor,
  useToast,
} from '../components/ui';
import {
  DatabaseUnavailableCard,
  DrillDownScopeBanner,
  NotIntegratedNotice,
  PersistenceStatusPill,
} from '../components/OperationalStatePanel';

export function classifyContractModel(booking) {
  const cat = String(booking?.resolved_category || booking?.service_category || '').toLowerCase().trim();
  const freq = String(booking?.frequency || '').toLowerCase().trim();
  if (cat === 'solar' || booking?.asset_type === 'solar') {
    return {
      code: 'solar_amc',
      label: 'Solar Plan / AMC',
      ruleHint: 'Visit-based or scheduled solar panel maintenance',
      tone: 'warning',
    };
  }
  if (cat === 'dcc' || freq === 'daily' || freq === 'alternate') {
    return {
      code: 'dcc_recurring',
      label: 'DCC Recurring',
      ruleHint: 'Anniversary billing cycle · Route-scheduled cleaning',
      tone: 'info',
    };
  }
  return {
    code: 'visit_credit_pack',
    label: 'Visit-Credit Pack (Non-Recurring)',
    ruleHint: 'Visit credits only (frequency independent of validity)',
    tone: 'success',
  };
}

export function computeEntitlementSummary(booking, todayIst = formatIstDate()) {
  const total = Math.max(0, Number(booking?.total_count ?? 0));
  const remaining = Math.max(0, Number(booking?.remaining_count ?? 0));
  const consumed = Math.max(0, total - remaining);
  const endYmd = extractIstDate(booking?.end_date);
  let daysRemaining = null;
  if (endYmd) {
    const endMs = Date.parse(`${endYmd}T00:00:00Z`);
    const todayMs = Date.parse(`${todayIst}T00:00:00Z`);
    daysRemaining = Math.round((endMs - todayMs) / 86400000);
  }
  const isExpiredByDate = daysRemaining !== null && daysRemaining < 0;
  const isExpiringSoon = daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 7;
  return { total, consumed, remaining, endYmd, daysRemaining, isExpiredByDate, isExpiringSoon };
}

export default function ContractsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const wouterSearch = useSearch();

  const canManageContracts = hasPermission('ops.contracts.manage');
  const canReadCustomers = hasPermission('crm.customers.read');
  const canManageBookings = hasPermission('ops.bookings.manage');

  const urlParams = useMemo(() => parseDrillDownSearch(wouterSearch), [wouterSearch]);
  const todayIst = formatIstDate();

  const [activeTab, setActiveTab] = useState(urlParams.tab || 'contracts');
  const [search, setSearch] = useState(urlParams.search || '');
  const [modelFilter, setModelFilter] = useState(urlParams.category || 'all');
  const [statusFilter, setStatusFilter] = useState(urlParams.status || 'all');
  const [renewalFilter, setRenewalFilter] = useState(urlParams.filter || 'all');
  const [orgScope, setOrgScope] = useState({
    businessUnitId: urlParams.businessUnitId || '',
    cityId: urlParams.cityId || '',
    zoneId: urlParams.zoneId || '',
  });

  useEffect(() => {
    if (urlParams.tab) setActiveTab(urlParams.tab);
    if (urlParams.search !== undefined) setSearch(urlParams.search);
    if (urlParams.category) setModelFilter(urlParams.category);
    if (urlParams.status) setStatusFilter(urlParams.status);
    if (urlParams.filter) setRenewalFilter(urlParams.filter);
    setOrgScope({
      businessUnitId: urlParams.businessUnitId || '',
      cityId: urlParams.cityId || '',
      zoneId: urlParams.zoneId || '',
    });
  }, [urlParams]);

  const [selectedContract, setSelectedContract] = useState(null);

  const bookingsQuery = useQuery({
    queryKey: ['bookings', 'contracts-view'],
    queryFn: () => postAction('getBookings', {}),
    staleTime: 25_000,
  });

  const watchlistQuery = useQuery({
    queryKey: ['consumables-watchlist'],
    queryFn: () => postAction('getConsumablesWatchlist', { daysWindow: 14, limit: 100 }),
    staleTime: 30_000,
  });

  const dueConsumablesQuery = useQuery({
    queryKey: ['due-consumables'],
    queryFn: () => postAction('getDueConsumables', { daysAhead: 14, limit: 100 }),
    staleTime: 30_000,
  });

  const readinessQuery = useQuery({
    queryKey: ['command-centre-readiness', 'contracts'],
    queryFn: () => restRequest('/api/v1/command-centre/overview'),
    staleTime: 60_000,
  });

  const customerProfileQuery = useQuery({
    queryKey: ['customer-profile', selectedContract?.customer_id],
    queryFn: () => postAction('getCustomerProfile', { customerId: selectedContract.customer_id }),
    enabled: canReadCustomers && Boolean(selectedContract?.customer_id),
  });

  const customerTimelineQuery = useQuery({
    queryKey: ['customer-timeline', selectedContract?.customer_id],
    queryFn: () => postAction('getCustomerTimeline', { customerId: selectedContract.customer_id, limit: 50 }),
    enabled: canReadCustomers && Boolean(selectedContract?.customer_id),
  });

  const bookings = bookingsQuery.data?.bookings || [];
  const persistenceMode = bookingsQuery.data?.persistenceMode || (bookingsQuery.isSuccess ? 'postgresql' : 'unknown');
  const watchlistItems = watchlistQuery.data?.items || [];
  const watchlistSummary = watchlistQuery.data?.summary || {};
  const dueConsumables = dueConsumablesQuery.data?.items || [];

  const pendingMigrations = readinessQuery.data?.readiness?.pendingMigrations || [];
  const migration052Pending = pendingMigrations.includes('052');
  const migration054Pending = pendingMigrations.includes('054');

  // Count how many active contracts each customer holds (SOT v1.2 multi-package / multi-asset rule)
  const activeCountByCustomer = useMemo(() => {
    const counts = new Map();
    for (const b of bookings) {
      if (String(b.status || '').toLowerCase() !== 'active') continue;
      const cid = String(b.customer_id || '');
      if (!cid) continue;
      counts.set(cid, (counts.get(cid) || 0) + 1);
    }
    return counts;
  }, [bookings]);

  const filteredContracts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bookings.filter((b) => {
      if (!matchesOrgScopeParams(b, orgScope)) return false;
      const model = classifyContractModel(b);
      const ent = computeEntitlementSummary(b, todayIst);
      if (modelFilter !== 'all' && model.code !== modelFilter) return false;
      if (statusFilter !== 'all' && String(b.status || '').toLowerCase() !== statusFilter) return false;
      if (renewalFilter === 'expiring' && !ent.isExpiringSoon) return false;
      if (renewalFilter === 'expired' && !ent.isExpiredByDate) return false;
      if (q) {
        const hay = [
          b.customer_name,
          b.customer_phone,
          b.customer_code,
          b.package_name,
          b.service_name,
          b.registration_no,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [bookings, orgScope, modelFilter, statusFilter, renewalFilter, search, todayIst]);

  const contractKpis = useMemo(() => {
    const scoped = bookings.filter((b) => matchesOrgScopeParams(b, orgScope));
    const active = scoped.filter((b) => String(b.status || '').toLowerCase() === 'active');
    const visitPacks = active.filter((b) => classifyContractModel(b).code === 'visit_credit_pack');
    const solarPlans = active.filter((b) => classifyContractModel(b).code === 'solar_amc');
    const expiring = active.filter((b) => computeEntitlementSummary(b, todayIst).isExpiringSoon);
    return {
      activeCount: active.length,
      visitPackCreditsRemaining: visitPacks.reduce((s, b) => s + Math.max(0, Number(b.remaining_count || 0)), 0),
      solarPlansCount: solarPlans.length,
      expiringSoonCount: expiring.length,
    };
  }, [bookings, orgScope, todayIst]);

  const updateContractStatusMutation = useMutation({
    mutationFn: (body) => postAction('updateBooking', body),
    onSuccess: (res) => {
      toast.success('Contract state updated in PostgreSQL.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['consumables-watchlist'] });
      if (res?.booking && selectedContract?.id === res.booking.id) {
        setSelectedContract((prev) => ({ ...prev, ...res.booking }));
      }
    },
    onError: (err) => toast.error(err?.message || 'Failed to update contract state'),
  });

  const clearFilters = () => {
    setSearch('');
    setModelFilter('all');
    setStatusFilter('all');
    setRenewalFilter('all');
    setOrgScope({ businessUnitId: '', cityId: '', zoneId: '' });
    updateCurrentQueryParams({
      tab: activeTab,
      search: '',
      category: '',
      status: '',
      filter: '',
      businessUnitId: '',
      cityId: '',
      zoneId: '',
    });
  };

  const customerProfile = customerProfileQuery.data?.profile;
  const selectedCustomerConsumables = useMemo(() => {
    if (!selectedContract || !customerProfile?.consumables) return [];
    return customerProfile.consumables.filter((c) => String(c.booking_id) === String(selectedContract.id));
  }, [selectedContract, customerProfile]);

  const timelineEvents = customerTimelineQuery.data?.timeline || customerTimelineQuery.data?.events || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">Contracts Overview</h2>
            <PersistenceStatusPill persistenceMode={persistenceMode} sourceLabel="bookings + booking_consumables" />
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Customer packages, visit-credit balances, independent frequency & validity, add-ons, and Solar AMC visibility.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href={buildDrillDownHref('/bookings', {})}>
            <Button variant="secondary" icon="event_note">
              Bookings & Calendar
            </Button>
          </Link>
        </div>
      </div>

      <DrillDownScopeBanner
        params={{
          status: statusFilter,
          category: modelFilter,
          ...orgScope,
        }}
        onClear={clearFilters}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Active Contracts" value={contractKpis.activeCount} hint="All persisted plans & packs" icon="description" tone="success" />
        <KpiCard
          label="Available Visit Credits"
          value={contractKpis.visitPackCreditsRemaining}
          hint="Non-recurring remaining visits"
          icon="confirmation_number"
          tone="info"
        />
        <KpiCard label="Active Solar Plans" value={contractKpis.solarPlansCount} hint="Solar cleaning / AMC contracts" icon="solar_power" tone="warning" />
        <KpiCard
          label="Expiring Within 7 Days"
          value={contractKpis.expiringSoonCount}
          hint={`Watchlist total: ${(watchlistSummary.expiringWithCredits || 0) + (watchlistSummary.expiringRenewals || 0)}`}
          icon="event_busy"
          tone={contractKpis.expiringSoonCount > 0 ? 'danger' : 'neutral'}
        />
      </div>

      {persistenceMode === 'unavailable' ? (
        <DatabaseUnavailableCard title="Contracts Persistence Unavailable" onRetry={() => bookingsQuery.refetch()} />
      ) : null}

      <Tabs
        activeId={activeTab}
        onChange={(next) => {
          setActiveTab(next);
          updateCurrentQueryParams({ tab: next });
        }}
        ariaLabel="Contracts and entitlements tabs"
        tabs={[
          { id: 'contracts', label: 'Contracts & Balances', icon: 'assignment', badge: filteredContracts.length },
          { id: 'watchlist', label: 'Due Credits & Renewals', icon: 'notifications_active', badge: watchlistItems.length + dueConsumables.length },
          { id: 'not_integrated', label: 'Entitlement Ledger & Solar AMC', icon: 'account_balance_wallet' },
        ]}
      />

      {activeTab === 'contracts' ? (
        <Card
          title="Customer Contracts & Package Entitlements"
          subtitle="Click any contract to inspect purchased/consumed/remaining breakdown, multi-asset bindings, and service consumption history."
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <Input
              label="Search"
              placeholder="Customer, package, vehicle reg…"
              value={search}
              leadingIcon="search"
              onChange={(e) => {
                setSearch(e.target.value);
                updateCurrentQueryParams({ search: e.target.value });
              }}
            />
            <Select
              label="Contract Model"
              value={modelFilter}
              options={[
                { value: 'all', label: 'All Contract Types' },
                { value: 'dcc_recurring', label: 'DCC Recurring' },
                { value: 'visit_credit_pack', label: 'Visit-Credit Pack (Non-Recurring)' },
                { value: 'solar_amc', label: 'Solar Plan / AMC' },
              ]}
              onChange={(e) => setModelFilter(e.target.value)}
            />
            <Select
              label="Contract Status"
              value={statusFilter}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'active', label: 'Active' },
                { value: 'paused', label: 'Paused' },
                { value: 'completed', label: 'Completed' },
                { value: 'expired', label: 'Expired' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
              onChange={(e) => setStatusFilter(e.target.value)}
            />
            <Select
              label="Renewal Horizon"
              value={renewalFilter}
              options={[
                { value: 'all', label: 'All Horizons' },
                { value: 'expiring', label: 'Expiring <= 7 Days' },
                { value: 'expired', label: 'Past End Date' },
              ]}
              onChange={(e) => setRenewalFilter(e.target.value)}
            />
          </div>

          <DataTable
            columns={[
              {
                key: 'customer',
                label: 'Customer & Asset',
                render: (b) => {
                  const multiCount = activeCountByCustomer.get(String(b.customer_id)) || 0;
                  return (
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-semibold text-slate-900">{b.customer_name || '—'}</p>
                        {multiCount > 1 ? <StatusBadge label={`${multiCount} active`} tone="info" /> : null}
                      </div>
                      <p className="text-xs text-slate-500">
                        {b.asset_type === 'solar'
                          ? `Solar (${b.panel_count || '?'} panels)`
                          : b.registration_no || 'Vehicle'}
                      </p>
                    </div>
                  );
                },
              },
              {
                key: 'model',
                label: 'Contract & Classification',
                render: (b) => {
                  const model = classifyContractModel(b);
                  return (
                    <div>
                      <p className="font-medium text-slate-900">{b.package_name || b.service_name || 'Contract'}</p>
                      <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                        <StatusBadge label={model.label} tone={model.tone} />
                        <span className="text-[11px] text-slate-500">Freq: {b.frequency || 'one_time'}</span>
                      </div>
                    </div>
                  );
                },
              },
              {
                key: 'entitlement',
                label: 'Purchased / Consumed / Remaining',
                render: (b) => {
                  const model = classifyContractModel(b);
                  const ent = computeEntitlementSummary(b, todayIst);
                  if (model.code === 'dcc_recurring') {
                    return <span className="text-xs text-slate-600">Cycle-based DCC (Route Scheduled)</span>;
                  }
                  return (
                    <div className="text-xs tabular-nums">
                      <p className="font-semibold text-slate-900">
                        {ent.remaining} rem <span className="font-normal text-slate-500">/ {ent.total} purchased</span>
                      </p>
                      <p className="text-slate-500">{ent.consumed} consumed</p>
                    </div>
                  );
                },
              },
              {
                key: 'validity',
                label: 'Validity & Renewal',
                render: (b) => {
                  const ent = computeEntitlementSummary(b, todayIst);
                  return (
                    <div className="text-xs">
                      <p className="text-slate-800">
                        {extractIstDate(b.start_date) || '—'} → {ent.endYmd || 'Open'}
                      </p>
                      {ent.isExpiredByDate && b.status === 'active' ? (
                        <StatusBadge label="Expired Past Validity" tone="danger" />
                      ) : ent.isExpiringSoon ? (
                        <StatusBadge label={`Expires in ${ent.daysRemaining}d`} tone="warning" />
                      ) : null}
                    </div>
                  );
                },
              },
              {
                key: 'status',
                label: 'Status',
                render: (b) => (
                  <div className="space-y-1">
                    <StatusBadge label={b.status} tone={statusToneFor(b.status)} dot />
                    {Array.isArray(b.addons) && b.addons.length > 0 ? (
                      <p className="text-[11px] text-slate-500">+{b.addons.length} add-on(s)</p>
                    ) : null}
                  </div>
                ),
              },
            ]}
            rows={filteredContracts}
            loading={bookingsQuery.isLoading}
            error={bookingsQuery.error?.message}
            onRetry={() => bookingsQuery.refetch()}
            onRowClick={(row) => setSelectedContract(row)}
            emptyTitle="No matching contracts"
            emptyDescription="Adjust classification, status, or renewal filters."
          />
        </Card>
      ) : null}

      {activeTab === 'watchlist' ? (
        <div className="space-y-6">
          <Card
            title="Contract Renewal & Expiry Watchlist"
            subtitle="Active contracts nearing end_date or needing follow-up from PostgreSQL bookings."
          >
            <DataTable
              columns={[
                {
                  key: 'cust',
                  label: 'Customer & Plan',
                  render: (w) => (
                    <div>
                      <p className="font-semibold text-slate-900">{w.customerName || w.customer_name || '—'}</p>
                      <p className="text-xs text-slate-500">
                        {[w.planName || w.plan_name, w.assetLabel || w.registration_no || (w.panel_count ? `${w.panel_count} panels` : '')].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'expiry',
                  label: 'Validity End & Balance',
                  render: (w) => (
                    <div className="text-xs">
                      <p>End: <strong>{extractIstDate(w.endDate || w.end_date) || 'Open'}</strong></p>
                      <p className="text-slate-500">Remaining: {w.remainingCount ?? w.remaining_count ?? 0} / {w.totalCount ?? w.total_count ?? 0}</p>
                    </div>
                  ),
                },
                {
                  key: 'alert',
                  label: 'Watch Flag',
                  render: (w) => (
                    <StatusBadge
                      label={String(w.alertType || 'EXPIRING').replace(/_/g, ' ')}
                      tone={w.alertType === 'EXPIRED_STILL_ACTIVE' ? 'danger' : 'warning'}
                    />
                  ),
                },
              ]}
              rows={watchlistItems}
              loading={watchlistQuery.isLoading}
              emptyTitle="No expiring or overdue contracts in the next 14 days"
            />
          </Card>

          <Card
            title="Due Non-DCC Visit-Credit Consumables"
            subtitle="Persisted package consumables (`booking_consumables`) with remaining credits due within 14 days."
            actions={
              canManageBookings ? (
                <Link href={buildDrillDownHref('/bookings', { tab: 'calendar' })}>
                  <Button size="sm" variant="secondary" icon="event">
                    Schedule in Bookings
                  </Button>
                </Link>
              ) : null
            }
          >
            <DataTable
              columns={[
                {
                  key: 'cust',
                  label: 'Customer & Service',
                  render: (c) => (
                    <div>
                      <p className="font-semibold text-slate-900">{c.customer_name}</p>
                      <p className="text-xs text-slate-500">{c.service_name} ({c.package_name || 'Standalone'})</p>
                    </div>
                  ),
                },
                {
                  key: 'due',
                  label: 'Next Due & Validity',
                  render: (c) => (
                    <div className="text-xs">
                      <p>Next due: <strong>{extractIstDate(c.next_due_date) || 'Flexible'}</strong></p>
                      <p className="text-slate-500">Valid until: {extractIstDate(c.valid_until) || '—'}</p>
                    </div>
                  ),
                },
                {
                  key: 'qty',
                  label: 'Available Balance',
                  render: (c) => (
                    <span className="text-xs font-semibold tabular-nums text-slate-900">
                      {c.available_qty ?? Math.max(0, Number(c.total_qty || 0) - Number(c.consumed_qty || 0) - Number(c.reserved_qty || 0))} / {c.total_qty}
                    </span>
                  ),
                },
              ]}
              rows={dueConsumables}
              loading={dueConsumablesQuery.isLoading}
              emptyTitle="No due visit consumables"
            />
          </Card>
        </div>
      ) : null}

      {activeTab === 'not_integrated' ? (
        <div className="space-y-4">
          {migration052Pending || migration054Pending ? (
            <>
              {migration052Pending ? (
                <NotIntegratedNotice
                  title="Canonical Entitlement Accounts & Ledger Migration Pending"
                  migrationId="Migration 052 Pending"
                  description="Package entitlement accounts and redemption ledgers await Migration 052 execution. Active credits read from booking_consumables."
                  endpoints={['/api/v1/catalogue/entitlements/balances']}
                />
              ) : null}
              {migration054Pending ? (
                <NotIntegratedNotice
                  title="Solar AMC Planned Visits & DCC Carry-Forward Migration Pending"
                  migrationId="Migration 054 Pending"
                  description="Solar AMC planned visit schedules and DCC carry-forwards await Migration 054 execution."
                  endpoints={['/api/v1/contracts', '/api/v1/contracts/solar-amc', '/api/v1/contracts/carry-forwards']}
                />
              ) : null}
            </>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card title="Entitlement Accounts & Ledger (PostgreSQL Live)" subtitle="Migrations 052 & 054 Active">
                <p className="text-xs text-slate-700 leading-relaxed">
                  Canonical package entitlement balances (<code className="bg-slate-100 px-1 py-0.5 rounded">public.entitlement_accounts</code>) and immutable redemption ledgers are backed by PostgreSQL alongside{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded">public.booking_consumables</code>.
                </p>
              </Card>
              <Card title="Solar AMC & DCC Carry-Forward Engine (PostgreSQL Live)" subtitle="Backed by public.contracts & public.solar_amc_schedules">
                <p className="text-xs text-slate-700 leading-relaxed">
                  Contract lifecycle records, Solar AMC visit schedules, and anniversary carry-forwards persist to PostgreSQL via{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded">/api/v1/contracts/*</code>.
                </p>
              </Card>
            </div>
          )}
        </div>
      ) : null}

      {/* Contract & Entitlement Detail Drawer */}
      <Drawer
        open={Boolean(selectedContract)}
        onClose={() => setSelectedContract(null)}
        title={selectedContract ? `${selectedContract.package_name || selectedContract.service_name || 'Contract'} · ${selectedContract.customer_name}` : 'Contract Details'}
        subtitle={selectedContract ? `${classifyContractModel(selectedContract).label} · ${selectedContract.id}` : ''}
        footer={
          selectedContract && canManageContracts && !['cancelled', 'completed', 'expired'].includes(selectedContract.status) ? (
            <div className="flex flex-wrap gap-2 justify-between">
              <Button
                size="sm"
                variant="secondary"
                loading={updateContractStatusMutation.isPending}
                onClick={() =>
                  updateContractStatusMutation.mutate({
                    bookingId: selectedContract.id,
                    status: selectedContract.status === 'paused' ? 'active' : 'paused',
                    reason: selectedContract.status === 'paused' ? 'Resumed from Contracts Admin' : 'Paused from Contracts Admin',
                  })
                }
              >
                {selectedContract.status === 'paused' ? 'Resume Contract' : 'Pause Contract'}
              </Button>
              <Link href={buildDrillDownHref('/bookings', { search: selectedContract.customer_name })}>
                <Button size="sm" variant="primary" icon="open_in_new">
                  Open in Bookings
                </Button>
              </Link>
            </div>
          ) : null
        }
      >
        {selectedContract ? (
          <div className="space-y-5 text-sm">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <StatusBadge label={classifyContractModel(selectedContract).label} tone={classifyContractModel(selectedContract).tone} />
                <StatusBadge label={selectedContract.status} tone={statusToneFor(selectedContract.status)} dot />
              </div>
              <p className="text-xs text-slate-600">{classifyContractModel(selectedContract).ruleHint}</p>
              <div className="grid grid-cols-3 gap-2 pt-1 text-xs tabular-nums">
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <p className="text-slate-500">Purchased</p>
                  <p className="font-bold text-slate-900">{computeEntitlementSummary(selectedContract, todayIst).total}</p>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <p className="text-slate-500">Consumed</p>
                  <p className="font-bold text-slate-900">{computeEntitlementSummary(selectedContract, todayIst).consumed}</p>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <p className="text-slate-500">Remaining</p>
                  <p className="font-bold text-emerald-700">{computeEntitlementSummary(selectedContract, todayIst).remaining}</p>
                </div>
              </div>
              <p className="text-xs text-slate-700">
                Frequency: <strong>{selectedContract.frequency || 'one_time'}</strong> · Validity:{' '}
                <strong>{extractIstDate(selectedContract.start_date) || '—'}</strong> →{' '}
                <strong>{extractIstDate(selectedContract.end_date) || 'Open-ended'}</strong>
              </p>
            </div>

            {/* Add-ons Rule Visibility */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Add-On Entitlements (Consumed Only When Performed & Confirmed)
              </p>
              {Array.isArray(selectedContract.addons) && selectedContract.addons.length > 0 ? (
                <div className="space-y-1.5">
                  {selectedContract.addons.map((a) => (
                    <div key={a.id} className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 text-xs">
                      <span className="font-medium text-slate-900">{a.addon_name}</span>
                      <span className="text-slate-600 tabular-nums">
                        Qty {a.quantity ?? 1} · {formatCurrency(a.unit_price)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">No add-ons attached to this contract.</p>
              )}
            </div>

            {/* Per-Service Consumables Breakdown */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Itemized Service Consumables (`booking_consumables`)</p>
              {!canReadCustomers ? (
                <p className="text-xs text-slate-500">CRM customer read permission required to view itemized customer profile ledger.</p>
              ) : customerProfileQuery.isLoading ? (
                <p className="text-xs text-slate-500">Loading consumables ledger…</p>
              ) : selectedCustomerConsumables.length === 0 ? (
                <p className="text-xs text-slate-500">No sub-item consumable rows recorded.</p>
              ) : (
                <div className="space-y-1.5">
                  {selectedCustomerConsumables.map((c) => {
                    const bal = Math.max(0, Number(c.total_qty || 0) - Number(c.reserved_qty || 0) - Number(c.consumed_qty || 0));
                    return (
                      <div key={c.id} className="p-2.5 rounded-xl border border-slate-200 text-xs flex justify-between items-center">
                        <div>
                          <p className="font-semibold text-slate-900">{c.service_name}</p>
                          <p className="text-slate-500">
                            {c.cadence_mode} · Freq: {c.frequency} · Valid: {extractIstDate(c.valid_from)} → {extractIstDate(c.valid_until) || '—'}
                          </p>
                          {c.service_category === 'dcc' ? (
                            <p className="text-slate-600 mt-0.5">
                              DCC cleaned: <strong>{c.dcc_cleaned_count ?? 0}</strong> · Exceptions: <strong>{c.dcc_exception_count ?? 0}</strong>
                            </p>
                          ) : null}
                        </div>
                        <div className="text-right tabular-nums">
                          <p className="font-bold text-slate-900">{bal} avail</p>
                          <p className="text-slate-500">
                            {c.consumed_qty} used / {c.total_qty}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Customer Multi-Asset & Multi-Contract Links */}
            {canReadCustomers && customerProfile ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Customer Assets ({(customerProfile.vehicles?.length || 0) + (customerProfile.solarInstallations?.length || 0)}) & Sibling Contracts ({customerProfile.bookings?.length || 0})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(customerProfile.vehicles || []).map((v) => (
                    <StatusBadge key={v.id} label={`Car: ${v.registration_no}`} tone="neutral" />
                  ))}
                  {(customerProfile.solarInstallations || []).map((s) => (
                    <StatusBadge key={s.id} label={`Solar: ${s.panel_count} panels`} tone="warning" />
                  ))}
                </div>
              </div>
            ) : null}

            {/* Service & Consumption History */}
            {canReadCustomers ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Service & Consumption History</p>
                {customerTimelineQuery.isLoading ? (
                  <p className="text-xs text-slate-500">Loading service history…</p>
                ) : timelineEvents.length === 0 ? (
                  <p className="text-xs text-slate-500">No service timeline entries yet.</p>
                ) : (
                  <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                    {timelineEvents.slice(0, 12).map((ev, idx) => (
                      <div key={ev.id || idx} className="p-2.5 rounded-xl border border-slate-200 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-800">{ev.title || ev.type || ev.event_type || 'Activity'}</span>
                          <span className="text-slate-500">{formatIstDateTime(ev.timestamp || ev.created_at || ev.date)}</span>
                        </div>
                        {ev.description || ev.details || ev.notes ? (
                          <p className="text-slate-600 mt-0.5">{ev.description || ev.details || ev.notes}</p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
