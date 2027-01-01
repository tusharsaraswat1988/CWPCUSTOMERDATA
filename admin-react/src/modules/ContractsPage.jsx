import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from 'wouter';
import {
  restRequest,
  formatCurrency,
  formatIstDate,
  extractIstDate,
  formatIstDateTime,
} from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { formatSolarPanelsLabel } from '../lib/serviceClassification';
import { formatIndianPhone } from '../lib/customerDisplay';
import { useAuth } from '../lib/authContext';
import {
  buildDrillDownHref,
  matchesOrgScopeParams,
  parseDrillDownSearch,
  updateCurrentQueryParams,
} from '../lib/drillDown';
import {
  AppIcon,
  Button,
  Card,
  DataTable,
  DatePicker,
  Dialog,
  Drawer,
  Input,
  IssueCountIndicator,
  KpiCard,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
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

export function matchesDccLifecycleSearch(record, rawQuery, fields = []) {
  const raw = String(rawQuery || '').trim().toLowerCase();
  if (!raw) return true;
  const compactQuery = raw.replace(/[\s-]+/g, '');
  const rawDigits = raw.replace(/\D/g, '');
  const normalizedPhoneQuery =
    rawDigits.length === 12 && rawDigits.startsWith('91')
      ? rawDigits.slice(2)
      : rawDigits.length === 11 && rawDigits.startsWith('0')
        ? rawDigits.slice(1)
        : rawDigits;
  const checkPhoneDigits = normalizedPhoneQuery.length >= 3 && !/[a-z]/i.test(raw);

  for (const field of fields) {
    const val = String(record?.[field] || '').trim().toLowerCase();
    if (!val) continue;
    if (val.includes(raw)) return true;
    if (compactQuery.length >= 2 && val.replace(/[\s-]+/g, '').includes(compactQuery)) return true;
    if (checkPhoneDigits) {
      const valDigits = val.replace(/\D/g, '');
      if (valDigits && valDigits.includes(normalizedPhoneQuery)) return true;
    }
  }
  return false;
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

  const [activeTab, setActiveTab] = useState(
    urlParams.tab === 'not_integrated' ? 'lifecycle' : (urlParams.tab || 'contracts')
  );
  const [search, setSearch] = useState(urlParams.search || '');
  const [debouncedSearch, setDebouncedSearch] = useState((urlParams.search || '').trim());
  const [modelFilter, setModelFilter] = useState(urlParams.category || 'all');
  const [statusFilter, setStatusFilter] = useState(urlParams.status || 'all');
  const [renewalFilter, setRenewalFilter] = useState(urlParams.filter || 'all');
  const [orgScope, setOrgScope] = useState({
    businessUnitId: urlParams.businessUnitId || '',
    cityId: urlParams.cityId || '',
    zoneId: urlParams.zoneId || '',
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (urlParams.tab) setActiveTab(urlParams.tab === 'not_integrated' ? 'lifecycle' : urlParams.tab);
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
  const [selectedV1Contract, setSelectedV1Contract] = useState(null);
  const [renewalHistoryTarget, setRenewalHistoryTarget] = useState(null);
  const [mapPackageTarget, setMapPackageTarget] = useState(null);
  const [replacementPkgId, setReplacementPkgId] = useState('');
  const [mapPackageReason, setMapPackageReason] = useState('');
  const [cutoverPreview, setCutoverPreview] = useState(null);
  const [lifecycleAction, setLifecycleAction] = useState(null); // { contract, action: 'suspend'|'resume'|'cancel'|'renew'|'stop-renewal'|'resume-renewal' }
  const [lifecycleReason, setLifecycleReason] = useState('');
  const isDccCancel = lifecycleAction?.action === 'cancel' && lifecycleAction?.contract?.contract_type === 'dcc';
  const cancelImpactQuery = useQuery({
    queryKey: ['dcc-cancel-impact', lifecycleAction?.contract?.id],
    queryFn: () => restRequest(`/api/v1/contracts/${encodeURIComponent(lifecycleAction.contract.id)}/cancel-preview`),
    enabled: Boolean(isDccCancel), staleTime: 0,
  });
  const cancelImpact = cancelImpactQuery.data?.impact;

  const [stopRenewalBlockedInv, setStopRenewalBlockedInv] = useState(null);
  const [renewDates, setRenewDates] = useState({ startDate: '', endDate: '' });
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [issueIdempotencyKey, setIssueIdempotencyKey] = useState('');
  const [issueForm, setIssueForm] = useState({
    customerId: '',
    serviceId: '',
    packageId: '',
    purchasedQty: '1',
    validityDays: '30',
    saleReference: '',
    reason: 'Manual entitlement issuance',
  });
  const [lastIssuedResult, setLastIssuedResult] = useState(null);
  const [inspectionTarget, setInspectionTarget] = useState(null);
  const [inspectionForm, setInspectionForm] = useState({
    inspectionDate: formatIstDate(),
    conditionStatus: 'good',
    panelCount: '',
    notes: '',
  });

  const bookingsQuery = useQuery({
    queryKey: ['bookings', 'contracts-view'],
    queryFn: () => restRequest('/api/v1/bookings'),
    staleTime: 25_000,
  });

  const watchlistQuery = useQuery({
    queryKey: ['consumables-watchlist'],
    queryFn: () => restRequest('/api/v1/contracts/consumables/watchlist'),
    staleTime: 30_000,
  });

  const dueConsumablesQuery = useQuery({
    queryKey: ['due-consumables'],
    queryFn: () => restRequest('/api/v1/contracts/consumables/due'),
    staleTime: 30_000,
  });

  const readinessQuery = useQuery({
    queryKey: ['command-centre-readiness', 'contracts'],
    queryFn: () => restRequest('/api/v1/command-centre/overview'),
    staleTime: 60_000,
  });

  const v1ContractsQuery = useQuery({
    queryKey: ['v1-contracts'],
    queryFn: () => restRequest('/api/v1/contracts?limit=500'),
    retry: false,
  });

  const v1ContractsHasMore = Boolean(v1ContractsQuery.data?.pagination?.hasMore);

  const v1ContractsSearchQuery = useQuery({
    queryKey: ['v1-contracts-search', debouncedSearch],
    queryFn: () => restRequest(`/api/v1/contracts?limit=500&search=${encodeURIComponent(debouncedSearch)}`),
    enabled: activeTab === 'lifecycle' && v1ContractsHasMore && Boolean(debouncedSearch),
    retry: false,
  });

  const renewalRunsQuery = useQuery({
    queryKey: ['v1-renewal-runs'],
    queryFn: () => restRequest('/api/v1/contracts/admin/renewals/runs'),
    enabled: activeTab === 'lifecycle',
    retry: false,
  });

  const stopNoticeHistoryQuery=useQuery({
    queryKey:['v1-dcc-stop-notices',renewalHistoryTarget?.id],
    queryFn:()=>restRequest('/api/v1/contracts/'+encodeURIComponent(renewalHistoryTarget.id)+'/stop-notices'),
    enabled:Boolean(renewalHistoryTarget?.id),retry:false
  });

  const renewalHistoryQuery = useQuery({
    queryKey: ['v1-renewal-history', renewalHistoryTarget?.id],
    queryFn: () => restRequest(`/api/v1/contracts/${encodeURIComponent(renewalHistoryTarget.id)}/renewal-history`),
    enabled: Boolean(renewalHistoryTarget?.id),
    retry: false,
  });

  const packagesListQuery = useQuery({
    queryKey: ['packages-for-mapping'],
    queryFn: () => restRequest('/api/v1/catalogue/packages'),
    enabled: Boolean(mapPackageTarget),
    staleTime: 60_000,
  });

  const v1ContractEventsQuery = useQuery({
    queryKey: ['v1-contract-events', selectedV1Contract?.id],
    queryFn: () => restRequest(`/api/v1/contracts/${encodeURIComponent(selectedV1Contract.id)}/events`),
    enabled: Boolean(selectedV1Contract?.id),
    retry: false,
  });

  const v1ContractReconcileQuery = useQuery({
    queryKey: ['v1-contract-reconcile', selectedV1Contract?.id],
    queryFn: () => restRequest(`/api/v1/contracts/${encodeURIComponent(selectedV1Contract.id)}/reconcile`),
    enabled: Boolean(selectedV1Contract?.id),
    retry: false,
  });

  const issueCustomersQuery = useQuery({
    queryKey: ['contracts-issue-customers'],
    queryFn: () => restRequest('/api/v1/crm/customers'),
    enabled: issueModalOpen && canReadCustomers,
    staleTime: 60_000,
  });

  const issueServicesQuery = useQuery({
    queryKey: ['contracts-issue-services'],
    queryFn: () => restRequest('/api/v1/catalogue/services'),
    enabled: issueModalOpen,
    staleTime: 60_000,
  });

  const issuePackagesQuery = useQuery({
    queryKey: ['contracts-issue-packages'],
    queryFn: () => restRequest('/api/v1/catalogue/packages'),
    enabled: issueModalOpen,
    staleTime: 60_000,
  });

  const issueEntitlementMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/catalogue/entitlements/issue', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: async (res) => {
      setLastIssuedResult(res);
      await queryClient.invalidateQueries({ queryKey: ['v1-customer-entitlements'] });
      toast.success('Entitlement issued successfully.');
    },
    onError: (err) => toast.error(err?.message || 'Failed to issue entitlement.'),
  });

  const customerEntitlementsQuery = useQuery({
    queryKey: ['v1-customer-entitlements', selectedContract?.customer_id],
    queryFn: () => restRequest(`/api/v1/catalogue/entitlements/customer/${encodeURIComponent(selectedContract.customer_id)}`),
    enabled: Boolean(selectedContract?.customer_id),
    retry: false,
  });

  const customerProfileQuery = useQuery({
    queryKey: ['customer-profile', selectedContract?.customer_id],
    queryFn: () => restRequest(`/api/v1/crm/customers/${encodeURIComponent(selectedContract.customer_id)}/profile`),
    enabled: canReadCustomers && Boolean(selectedContract?.customer_id),
  });

  const customerTimelineQuery = useQuery({
    queryKey: ['customer-timeline', selectedContract?.customer_id],
    queryFn: () => restRequest(`/api/v1/crm/customers/${encodeURIComponent(selectedContract.customer_id)}/timeline?limit=50`),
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

  const allV1Contracts = v1ContractsQuery.data?.contracts || [];
  const filteredV1Contracts = useMemo(() => {
    const q = search.trim();
    const sourceRows = v1ContractsHasMore && debouncedSearch && v1ContractsSearchQuery.data?.contracts
      ? v1ContractsSearchQuery.data.contracts
      : allV1Contracts;
    return sourceRows.filter((c) => {
      if (!matchesOrgScopeParams(c, orgScope)) return false;
      if (!q) return true;
      return matchesDccLifecycleSearch(c, q, [
        'customer_name',
        'customer_phone',
        'customer_alt_phone',
        'customer_code',
        'vehicle_registration_no',
        'contract_number',
        'package_name',
        'latest_invoice_number',
      ]);
    });
  }, [allV1Contracts, v1ContractsHasMore, debouncedSearch, v1ContractsSearchQuery.data, orgScope, search]);

  const allRenewalRuns = renewalRunsQuery.data?.runs || [];
  const filteredRenewalRuns = useMemo(() => {
    const q = search.trim();
    return allRenewalRuns.filter((r) => {
      if (!matchesOrgScopeParams(r, orgScope)) return false;
      if (!q) return true;
      return matchesDccLifecycleSearch(r, q, [
        'customer_name',
        'customer_phone',
        'customer_alt_phone',
        'customer_code',
        'vehicle_registration_no',
        'parent_contract_number',
        'invoice_number',
        'package_name',
      ]);
    });
  }, [allRenewalRuns, orgScope, search]);

  const contractKpis = useMemo(() => {
    const scopedBookings = bookings.filter((b) => matchesOrgScopeParams(b, orgScope));
    const activeBookings = scopedBookings.filter((b) => String(b.status || '').toLowerCase() === 'active');
    const visitPacks = activeBookings.filter((b) => classifyContractModel(b).code === 'visit_credit_pack');
    const solarBookings = activeBookings.filter((b) => classifyContractModel(b).code === 'solar_amc');
    const expiringBookings = activeBookings.filter((b) => computeEntitlementSummary(b, todayIst).isExpiringSoon);

    const v1Contracts = v1ContractsQuery.data?.contracts || [];
    const scopedV1 = v1Contracts.filter((c) => matchesOrgScopeParams(c, orgScope));
    const activeV1 = scopedV1.filter((c) => String(c.status || '').toLowerCase() === 'active');
    const activeSolarV1 = activeV1.filter((c) => String(c.contract_type || '').toLowerCase() === 'solar_amc');
    const expiringV1 = activeV1.filter((c) => {
      const endYmd = extractIstDate(c.end_date || c.current_cycle_end);
      if (!endYmd) return false;
      const days = Math.round((Date.parse(`${endYmd}T00:00:00Z`) - Date.parse(`${todayIst}T00:00:00Z`)) / 86400000);
      return days >= 0 && days <= 7;
    });

    return {
      activeCount: activeV1.length + activeBookings.length,
      visitPackCreditsRemaining: visitPacks.reduce((s, b) => s + Math.max(0, Number(b.remaining_count || 0)), 0),
      solarPlansCount: activeSolarV1.length + solarBookings.length,
      expiringSoonCount: expiringV1.length + expiringBookings.length,
    };
  }, [bookings, v1ContractsQuery.data, orgScope, todayIst]);

  const updateContractStatusMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/${encodeURIComponent(body.bookingId || body.id)}`, {
        method: 'PATCH',
        body,
      }),
    onSuccess: (res) => {
      toast.success('Contract updated.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['consumables-watchlist'] });
      if (res?.booking && selectedContract?.id === res.booking.id) {
        setSelectedContract((prev) => ({ ...prev, ...res.booking }));
      }
    },
    onError: (err) => toast.error(err?.message || 'Failed to update contract state'),
  });

  const v1LifecycleMutation = useMutation({
    mutationFn: ({ contractId, action, body }) =>
      restRequest(`/api/v1/contracts/${encodeURIComponent(contractId)}/${action}`, {
        method: 'POST',
        body: body || {},
      }),
    onSuccess: (_res, vars) => {
      toast.success(`Contract ${vars.action} succeeded.`);
      if (_res?.duplicateCoverageReview) toast.warning('Existing overlapping DCC records require review; the other service source is still active.');
      if (_res?.financeReview?.length) toast.warning(`${_res.financeReview.length} billing document(s) need Finance resolution. No payment was automatically reversed.`);
      queryClient.invalidateQueries({queryKey:['bookings']});
      queryClient.invalidateQueries({queryKey:['routes']});
      setLifecycleAction(null);
      setLifecycleReason('');
      setStopRenewalBlockedInv(null);
      setRenewDates({ startDate: '', endDate: '' });
      queryClient.invalidateQueries({ queryKey: ['v1-contracts'] });
      queryClient.invalidateQueries({ queryKey: ['v1-renewal-runs'] });
      if (selectedV1Contract?.id === vars.contractId) {
        queryClient.invalidateQueries({ queryKey: ['v1-contract-events', vars.contractId] });
      }
    },
    onError: (err) => {
      if (err?.code === 'ALLOCATED_ADVANCE_INVOICE_EXISTS' || String(err?.message || '').includes('allocated payments')) {
        setStopRenewalBlockedInv(err?.details || { message: err.message });
      }
      toast.error(err?.message || 'Contract lifecycle action failed');
    },
  });

  const retryRenewalMutation = useMutation({
    mutationFn: ({ runId }) =>
      restRequest(`/api/v1/contracts/admin/renewals/${encodeURIComponent(runId)}/retry`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: () => {
      toast.success('Renewal retry succeeded.');
      queryClient.invalidateQueries({ queryKey: ['v1-contracts'] });
      queryClient.invalidateQueries({ queryKey: ['v1-renewal-runs'] });
    },
    onError: (err) => toast.error(err?.message || 'Renewal retry failed'),
  });

  const mapPackageMutation = useMutation({
    mutationFn: ({ runId, replacementPackageId, reason }) =>
      restRequest(`/api/v1/contracts/admin/renewals/${encodeURIComponent(runId)}/map-package`, {
        method: 'POST',
        body: { replacementPackageId, reason },
      }),
    onSuccess: () => {
      toast.success('Replacement package mapped. You can now retry the renewal.');
      setMapPackageTarget(null);
      setReplacementPkgId('');
      setMapPackageReason('');
      queryClient.invalidateQueries({ queryKey: ['v1-renewal-runs'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to map replacement package'),
  });

  const runRenewalsNowMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/contracts/admin/renewals/run-now', { method: 'POST', body: {} }),
    onSuccess: (res) => {
      toast.success(
        `Renewal cycle ran: Stage A=${res?.stageA?.generated?.length || 0}, Stage B=${res?.stageB?.activated?.length || 0}, Expired=${res?.expired?.expiredContracts?.length || 0}`
      );
      queryClient.invalidateQueries({ queryKey: ['v1-contracts'] });
      queryClient.invalidateQueries({ queryKey: ['v1-renewal-runs'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to run renewal cycle'),
  });

  const cutoverDryRunMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/contracts/admin/dcc-cutover', { method: 'POST', body: { dryRun: true } }),
    onSuccess: (res) => setCutoverPreview(res),
    onError: (err) => toast.error(err?.message || 'Failed to run legacy cutover dry-run'),
  });

  const solarInspectionMutation = useMutation({
    mutationFn: ({ contractId, form }) =>
      restRequest(`/api/v1/contracts/${encodeURIComponent(contractId)}/inspections`, {
        method: 'POST',
        body: {
          inspectionDate: form.inspectionDate,
          conditionStatus: form.conditionStatus,
          ...(form.panelCount ? { panelCount: Number(form.panelCount) } : {}),
          notes: form.notes.trim() || null,
          idempotencyKey: `insp-${contractId}-${Date.now()}`,
        },
      }),
    onSuccess: () => {
      toast.success('Solar AMC inspection recorded.');
      setInspectionTarget(null);
      setInspectionForm({ inspectionDate: formatIstDate(), conditionStatus: 'good', panelCount: '', notes: '' });
      queryClient.invalidateQueries({ queryKey: ['v1-contracts'] });
      if (selectedV1Contract?.id) {
        queryClient.invalidateQueries({ queryKey: ['v1-contract-events', selectedV1Contract.id] });
      }
    },
    onError: (err) => toast.error(err?.message || 'Failed to record Solar AMC inspection'),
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PersistenceStatusPill persistenceMode={persistenceMode} />
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <Link href={buildDrillDownHref('/bookings', {})}>
            <Button variant="secondary" icon="event_note">
              Bookings &amp; Calendar
            </Button>
          </Link>
          {canManageBookings ? (
            <Button
              variant="tonal"
              icon="confirmation_number"
              onClick={() => {
                setIssueIdempotencyKey(`ent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
                setLastIssuedResult(null);
                setIssueModalOpen(true);
              }}
            >
              Issue Entitlement
            </Button>
          ) : null}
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
        <KpiCard label="Active Contracts" value={contractKpis.activeCount} hint="Active DCC, Solar & package plans" icon="description" tone="success" />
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
          { id: 'watchlist', label: 'Renewals & Credits', icon: 'notifications_active', badge: watchlistItems.length + dueConsumables.length },
          { id: 'lifecycle', label: 'DCC Lifecycle', icon: 'account_balance_wallet' },
          { id: 'solar_ops', label: 'Solar Contracts & Visits', icon: 'solar_power' },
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
                          ? `Solar (${formatSolarPanelsLabel(b)})`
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
                        {formatIstDateDisplay(b.start_date, { compact: true })} → {ent.endYmd ? formatIstDateDisplay(ent.endYmd, { compact: true }) : 'Open'}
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
            subtitle="Active contracts nearing expiry or requiring follow-up."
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
                      <p>End: <strong>{(w.endDate || w.end_date) ? formatIstDateDisplay(w.endDate || w.end_date, { compact: true }) : 'Open'}</strong></p>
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
            title="Due Visit-Credit Packages"
            subtitle="Package visits with remaining credits due within 14 days."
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
                      <p>Next due: <strong>{c.next_due_date ? formatIstDateDisplay(c.next_due_date, { compact: true }) : 'Flexible'}</strong></p>
                      <p className="text-slate-500">Valid until: {formatIstDateDisplay(c.valid_until, { compact: true })}</p>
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

      {activeTab === 'solar_ops' ? (
        <Card
          title="Solar AMC Quotations, Contracts & Visits"
          subtitle="All Solar services, panel-slab rate cards, AMC plans, quotations, contracts, and scheduled visits are managed centrally in the Solar Cleaning workspace."
          actions={
            <Link href="/solar?tab=contracts_visits">
              <Button size="sm" variant="primary" icon="solar_power">
                Open Solar Workspace
              </Button>
            </Link>
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">Single Authoritative Solar Workspace</p>
              <p className="text-slate-600">
                To prevent duplicate configuration, manage Solar AMC quotes, contract renewals, site surveys, and visit assignments directly inside <strong>Solar Cleaning → Quotations, Contracts &amp; Visits</strong>.
              </p>
            </div>
            <Link href="/solar?tab=rate_card">
              <Button size="sm" variant="secondary" icon="table_chart">
                View Solar Rate Card
              </Button>
            </Link>
          </div>
        </Card>
      ) : null}

      {activeTab === 'lifecycle' ? (
        <div className="space-y-4">
          {v1ContractsQuery.isError && v1ContractsQuery.error?.status === 503 ? (
            <NotIntegratedNotice
              title="Contracts Service Temporarily Unavailable"
              description="Live contract records could not be loaded right now. Please try again shortly."
            />
          ) : v1ContractsQuery.isError ? (
            <Card title="Active Contracts & Solar AMC">
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Failed to load contracts: {v1ContractsQuery.error?.message}
              </div>
            </Card>
          ) : (
            <div className="space-y-4">
              <Card
                title="DCC Contracts & Renewal Lifecycle"
                subtitle="Monthly anniversary cycles, 26-credit entitlements, auto-renew controls, and renewal failures"
                actions={
                  canManageContracts ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={cutoverDryRunMutation.isPending}
                        onClick={() => cutoverDryRunMutation.mutate()}
                      >
                        Preview Cutover
                      </Button>
                      <Button
                        size="sm"
                        variant="tonal"
                        loading={runRenewalsNowMutation.isPending}
                        onClick={() => runRenewalsNowMutation.mutate()}
                      >
                        Run Renewal Cycle
                      </Button>
                    </div>
                  ) : null
                }
              >
                <div className="mb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div className="w-full sm:max-w-md">
                    <Input
                      label="Search Customer / Vehicle"
                      placeholder="Name, mobile number, vehicle no., or contract…"
                      aria-label="Search DCC contracts by customer name, mobile number, vehicle number, or contract number"
                      value={search}
                      leadingIcon="search"
                      trailingAction={
                        search ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSearch('');
                              setDebouncedSearch('');
                              updateCurrentQueryParams({ search: '' });
                            }}
                            aria-label="Clear search"
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-700 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
                          >
                            <AppIcon name="close" size={15} />
                          </button>
                        ) : null
                      }
                      onChange={(e) => {
                        setSearch(e.target.value);
                        updateCurrentQueryParams({ search: e.target.value });
                      }}
                    />
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
                    <span>
                      {search.trim()
                        ? `Showing ${filteredV1Contracts.length} of ${v1ContractsQuery.data?.pagination?.total ?? allV1Contracts.length} contracts`
                        : `${v1ContractsQuery.data?.pagination?.total ?? allV1Contracts.length} contracts`}
                    </span>
                    {search.trim() ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setSearch('');
                          setDebouncedSearch('');
                          updateCurrentQueryParams({ search: '' });
                        }}
                      >
                        Clear
                      </Button>
                    ) : null}
                  </div>
                </div>

                <DataTable
                  columns={[
                    {
                      key: 'contract_number',
                      label: 'Contract & Asset',
                      render: (c) => (
                        <div>
                          <div className="font-mono text-xs font-semibold text-slate-900">{c.contract_number || c.id}</div>
                          <div className="text-[11px] text-slate-600">{c.customer_name || c.customer_id || '—'}</div>
                          {c.customer_phone ? (
                            <div className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">{formatIndianPhone(c.customer_phone)}</div>
                          ) : null}
                          {c.vehicle_registration_no ? (
                            <div className="text-[11px] font-mono text-slate-500">{c.vehicle_registration_no}</div>
                          ) : null}
                        </div>
                      ),
                    },
                    {
                      key: 'cycle',
                      label: 'Cycle & Anchor',
                      render: (c) => (
                        <div className="text-xs">
                          <div className="font-semibold text-slate-800">
                            Cycle #{c.cycle_number || 1} · Anchor {c.anniversary_day || '—'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatIstDateDisplay(c.start_date, { compact: true })} → {c.end_date ? formatIstDateDisplay(c.end_date, { compact: true }) : 'Open'}
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: 'entitlement',
                      label: 'Credits (26)',
                      render: (c) => (
                        <div className="text-xs">
                          {c.entitlement_account_id ? (
                            <>
                              <div className="font-semibold text-slate-800">
                                {c.entitlement_consumed_qty ?? 0}/{c.entitlement_purchased_qty ?? 26} used · {c.entitlement_remaining_qty ?? 0} left
                              </div>
                              <StatusBadge label={c.entitlement_status || 'active'} tone={statusToneFor(c.entitlement_status || 'active')} />
                            </>
                          ) : (
                            <span className="text-slate-400">No account</span>
                          )}
                        </div>
                      ),
                    },
                    {
                      key: 'auto_renew',
                      label: 'Auto-Renew & Invoice',
                      render: (c) => (
                        <div className="text-xs space-y-1">
                          <StatusBadge
                            label={c.status === 'cancelled' ? 'Cancelled — renewal off' : c.auto_renew === false ? 'Stopped' : 'Auto-Renew ON'}
                            tone={c.status === 'cancelled' || c.auto_renew === false ? 'warning' : 'success'}
                          />
                          {c.latest_invoice_number ? (
                            <div className="text-[11px] text-slate-600">
                              {c.latest_invoice_number}: {formatCurrency(c.latest_invoice_outstanding ?? c.latest_invoice_total)} due
                            </div>
                          ) : null}
                          {c.latest_renewal_run_status === 'failed' ? (
                            <div className="text-[11px] font-semibold text-rose-700">
                              Renewal Failed: {c.latest_renewal_failure_code}
                            </div>
                          ) : null}
                        </div>
                      ),
                    },
                    {
                      key: 'status',
                      label: 'Status',
                      render: (c) => <StatusBadge label={c.status || 'active'} tone={statusToneFor(c.status || 'active')} dot />,
                    },
                    {
                      key: 'actions',
                      label: '',
                      render: (c) => {
                        const st = String(c.status || '').toLowerCase();
                        const isSolar = String(c.contract_type || '').toLowerCase().includes('solar');
                        return (
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <Button size="sm" variant="ghost" onClick={() => setRenewalHistoryTarget(c)}>
                              History
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setSelectedV1Contract(c)}>
                              Events
                            </Button>
                            {canManageContracts && st === 'active' ? (
                              <>
                                {c.auto_renew !== false ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                      setStopRenewalBlockedInv(null);
                                      setLifecycleAction({ contract: c, action: 'stop-renewal' });
                                      setLifecycleReason('');
                                    }}
                                  >
                                    Stop Auto-Renew
                                  </Button>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="tonal"
                                    onClick={() => {
                                      setStopRenewalBlockedInv(null);
                                      setLifecycleAction({ contract: c, action: 'resume-renewal' });
                                      setLifecycleReason('');
                                    }}
                                  >
                                    Resume Auto-Renew
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onClick={() => {
                                    setStopRenewalBlockedInv(null);
                                    setLifecycleAction({ contract: c, action: 'cancel' });
                                    setLifecycleReason('');
                                  }}
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : null}
                            {canManageContracts && st === 'cancelled' && c.contract_type === 'dcc' ? (
                              <Button size="sm" variant="secondary" onClick={() => {setLifecycleAction({contract:c,action:'cancel'});setLifecycleReason('');}}>Review / Repair Cancellation</Button>
                            ) : null}
                            {canManageContracts && st === 'suspended' ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="primary"
                                onClick={() =>
                                  v1LifecycleMutation.mutate({
                                    contractId: c.id,
                                    action: 'resume',
                                    body: { reason: 'Resumed from Contracts Admin' },
                                  })
                                }
                              >
                                Resume
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => {
                                  setLifecycleAction({ contract: c, action: 'cancel' });
                                  setLifecycleReason('');
                                }}
                              >
                                Cancel
                              </Button>
                            </>
                          ) : null}
                          {canManageContracts && isSolar ? (
                            <Button
                              size="sm"
                              variant="tonal"
                              icon="solar_power"
                              onClick={() => {
                                setInspectionTarget(c);
                                setInspectionForm({
                                  inspectionDate: formatIstDate(),
                                  conditionStatus: 'good',
                                  panelCount: '',
                                  notes: '',
                                });
                              }}
                            >
                              Inspection
                            </Button>
                          ) : null}
                        </div>
                      );
                    },
                  },
                ]}
                rows={filteredV1Contracts}
                loading={v1ContractsQuery.isLoading || (v1ContractsHasMore && Boolean(debouncedSearch) && v1ContractsSearchQuery.isFetching)}
                emptyTitle={search.trim() ? 'No matching DCC contracts' : 'No contracts found'}
                emptyDescription={search.trim() ? 'Try another name, mobile number, vehicle number, or clear the search.' : 'No contracts have been created yet.'}
                keyField="id"
              />
            </Card>

              <Card
                title="DCC Renewal Runs & Failure Recovery"
                subtitle={
                  search.trim()
                    ? `Filtered by "${search.trim()}" — ${filteredRenewalRuns.length} of ${allRenewalRuns.length} renewal runs`
                    : 'Stage A advance invoices, Stage B activations, price-increase notices, and retired-package recovery'
                }
              >
                <DataTable
                  columns={[
                    {
                      key: 'parent_contract_number',
                      label: 'Contract / Customer',
                      render: (r) => (
                        <div className="text-xs">
                          <div className="font-mono font-semibold text-slate-900">{r.parent_contract_number} · Cycle #{r.cycle_number}</div>
                          <div className="text-slate-500">{r.customer_name || '—'} ({r.vehicle_registration_no || '—'})</div>
                        </div>
                      ),
                    },
                    {
                      key: 'billing_cycle',
                      label: 'Cycle Window',
                      render: (r) => (
                        <span className="text-xs text-slate-700">
                          {formatIstDateDisplay(r.billing_cycle_start, { compact: true })} → {formatIstDateDisplay(r.billing_cycle_end, { compact: true })}
                        </span>
                      ),
                    },
                    {
                      key: 'status',
                      label: 'Run Status',
                      render: (r) => (
                        <div className="space-y-1">
                          <StatusBadge label={r.status} tone={r.status === 'failed' ? 'danger' : r.status === 'activated' ? 'success' : 'info'} dot />
                          {r.failure_code ? <div className="text-[11px] text-rose-700">{r.failure_code}: {r.failure_message}</div> : null}
                          {r.notification_status === 'failed_provider_unconfigured' ? (
                            <div className="text-[11px] text-amber-700">Price-increase notice pending (provider unconfigured)</div>
                          ) : null}
                        </div>
                      ),
                    },
                    {
                      key: 'invoice_number',
                      label: 'Invoice',
                      render: (r) => r.invoice_number ? (
                        <div className="text-xs">
                          <div className="font-mono">{r.invoice_number}</div>
                          <div className="text-slate-500">Out: {formatCurrency(r.invoice_outstanding_balance)}</div>
                        </div>
                      ) : '—',
                    },
                    {
                      key: 'actions',
                      label: '',
                      render: (r) => canManageContracts && r.status === 'failed' ? (
                        <div className="flex gap-1.5 justify-end">
                          {r.failure_code === 'PACKAGE_RETIRED_REQUIRES_ADMIN' ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setMapPackageTarget(r);
                                setReplacementPkgId('');
                                setMapPackageReason('');
                              }}
                            >
                              Map Package
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="primary"
                            loading={retryRenewalMutation.isPending}
                            onClick={() => retryRenewalMutation.mutate({ runId: r.id })}
                          >
                            Retry
                          </Button>
                        </div>
                      ) : null,
                    },
                  ]}
                  rows={filteredRenewalRuns}
                  loading={renewalRunsQuery.isLoading}
                  emptyTitle={search.trim() ? 'No matching renewal runs' : 'No renewal runs recorded yet'}
                  keyField="id"
                />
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
                <strong>{formatIstDateDisplay(selectedContract.start_date)}</strong> →{' '}
                <strong>{selectedContract.end_date ? formatIstDateDisplay(selectedContract.end_date) : 'Open-ended'}</strong>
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

            {/* Available Service Balances (/api/v1/catalogue/entitlements/customer/:id) */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Available Service Balances
              </p>
              {customerEntitlementsQuery.isLoading ? (
                <p className="text-xs text-slate-500">Loading available service balances…</p>
              ) : customerEntitlementsQuery.isError ? (
                <p className="text-xs text-slate-500">
                  Service balance history unavailable: {customerEntitlementsQuery.error?.message}
                </p>
              ) : (() => {
                const accounts =
                  customerEntitlementsQuery.data?.accounts ||
                  customerEntitlementsQuery.data?.entitlements ||
                  [];
                if (accounts.length === 0) {
                  return <p className="text-xs text-slate-500">No service balances recorded for this customer.</p>;
                }
                return (
                  <div className="space-y-1.5">
                    {accounts.map((acc, idx) => (
                      <div key={acc.id || idx} className="p-2.5 rounded-xl border border-slate-200 text-xs flex justify-between items-center">
                        <div>
                          <p className="font-semibold text-slate-900">{acc.service_name || acc.service_code || acc.account_type || 'Entitlement'}</p>
                          <p className="text-slate-500">
                            Status: {acc.status || 'active'} · Valid: {formatIstDateDisplay(acc.valid_from, { compact: true })} → {formatIstDateDisplay(acc.valid_until, { compact: true })}
                          </p>
                        </div>
                        <div className="text-right tabular-nums">
                          <p className="font-bold text-emerald-700">{acc.remaining_units ?? acc.balance ?? 0} rem</p>
                          <p className="text-slate-500">{acc.consumed_units ?? 0} / {acc.total_units ?? 0}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* Per-Service Consumables Breakdown */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Itemized Service Consumables</p>
              {!canReadCustomers ? (
                <p className="text-xs text-slate-500">Customer access permission required to view itemized customer profile ledger.</p>
              ) : customerProfileQuery.isLoading ? (
                <p className="text-xs text-slate-500">Loading consumables ledger…</p>
              ) : selectedCustomerConsumables.length === 0 ? (
                <p className="text-xs text-slate-500">No itemized consumable rows recorded.</p>
              ) : (
                <div className="space-y-1.5">
                  {selectedCustomerConsumables.map((c) => {
                    const bal = Math.max(0, Number(c.total_qty || 0) - Number(c.reserved_qty || 0) - Number(c.consumed_qty || 0));
                    return (
                      <div key={c.id} className="p-2.5 rounded-xl border border-slate-200 text-xs flex justify-between items-center">
                        <div>
                          <p className="font-semibold text-slate-900">{c.service_name}</p>
                          <p className="text-slate-500">
                            {c.cadence_mode} · Freq: {c.frequency} · Valid: {formatIstDateDisplay(c.valid_from, { compact: true })} → {formatIstDateDisplay(c.valid_until, { compact: true })}
                          </p>
                          {c.service_category === 'dcc' ? (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 mt-1">
                              <span>DCC cleaned: <strong className="tabular-nums">{c.dcc_cleaned_count ?? 0}</strong></span>
                              <IssueCountIndicator
                                count={c.dcc_exception_count ?? 0}
                                singular="exception"
                                plural="exceptions"
                                tone={Number(c.dcc_exception_count ?? 0) > 0 ? 'warning' : 'neutral'}
                                icon={Number(c.dcc_exception_count ?? 0) > 0 ? 'warning' : 'check_circle'}
                                size="sm"
                              />
                            </div>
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

      {/* Canonical Contract Events & Reconciliation Drawer */}
      <Drawer
        open={Boolean(selectedV1Contract)}
        onClose={() => setSelectedV1Contract(null)}
        title={selectedV1Contract ? `Contract Detail — ${selectedV1Contract.contract_number || selectedV1Contract.id}` : 'Contract Detail'}
        subtitle={selectedV1Contract ? `Status: ${selectedV1Contract.status || 'active'}` : ''}
      >
        <div className="space-y-5">
          {/* Reconciliation Summary (/api/v1/contracts/:id/reconcile) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Entitlement Reconciliation
              </p>
              {v1ContractReconcileQuery.data ? (
                <StatusBadge
                  label={v1ContractReconcileQuery.data.healthy ? 'Healthy' : 'Discrepancy'}
                  tone={v1ContractReconcileQuery.data.healthy ? 'success' : 'danger'}
                  dot
                />
              ) : null}
            </div>
            {v1ContractReconcileQuery.isLoading ? (
              <div className="text-xs text-slate-500">Reconciling contract entitlements…</div>
            ) : v1ContractReconcileQuery.isError ? (
              <div className="text-xs text-rose-700">Reconciliation unavailable: {v1ContractReconcileQuery.error?.message}</div>
            ) : v1ContractReconcileQuery.data ? (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                <div className="grid grid-cols-3 gap-2 tabular-nums">
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <div className="text-slate-500">Purchased</div>
                    <div className="font-bold text-slate-900">{v1ContractReconcileQuery.data.summary?.totalPurchased ?? 0}</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <div className="text-slate-500">Consumed</div>
                    <div className="font-bold text-slate-900">{v1ContractReconcileQuery.data.summary?.totalConsumed ?? 0}</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <div className="text-slate-500">Remaining</div>
                    <div className="font-bold text-emerald-700">{v1ContractReconcileQuery.data.summary?.totalRemaining ?? 0}</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <div className="text-slate-500">Reserved</div>
                    <div className="font-bold text-slate-900">{v1ContractReconcileQuery.data.summary?.totalReserved ?? 0}</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <div className="text-slate-500">Adjusted / Exp</div>
                    <div className="font-bold text-slate-900">
                      {v1ContractReconcileQuery.data.summary?.totalAdjusted ?? 0} / {v1ContractReconcileQuery.data.summary?.totalExpired ?? 0}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <div className="text-slate-500">Usage History</div>
                    <div className="font-bold text-slate-900">{v1ContractReconcileQuery.data.ledgerCount ?? 0}</div>
                  </div>
                </div>
                {Array.isArray(v1ContractReconcileQuery.data.discrepancies) && v1ContractReconcileQuery.data.discrepancies.length > 0 ? (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 space-y-1">
                    <div className="font-semibold">Records needing balance review</div>
                    {v1ContractReconcileQuery.data.discrepancies.map((d, i) => (
                      <div key={i} className="text-xs">
                        {typeof d === 'string' ? d : (d?.message || d?.reason || d?.type || 'Service balance discrepancy detected')}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-emerald-700 font-medium">No discrepancies detected across available services and usage history.</div>
                )}
              </div>
            ) : null}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Lifecycle Events</p>
            {v1ContractEventsQuery.isLoading ? (
              <div className="text-xs text-slate-500">Loading contract events…</div>
            ) : v1ContractEventsQuery.isError ? (
              <div className="text-xs text-rose-700">Failed to load events: {v1ContractEventsQuery.error?.message}</div>
            ) : (v1ContractEventsQuery.data?.events || []).length === 0 ? (
              <div className="text-xs text-slate-500">No lifecycle events recorded for this contract.</div>
            ) : (
              (v1ContractEventsQuery.data?.events || []).map((ev, idx) => (
                <div key={ev.id || idx} className="p-2.5 rounded-xl border border-slate-200 text-xs space-y-1">
                  <div className="flex justify-between">
                    <StatusBadge label={ev.event_type || ev.action || 'event'} tone="info" />
                    <span className="text-slate-500 font-mono">{formatIstDateTime(ev.created_at || ev.timestamp)}</span>
                  </div>
                  {ev.reason || ev.notes ? <p className="text-slate-700">{ev.reason || ev.notes}</p> : null}
                  {ev.actor || ev.performed_by ? <p className="text-[11px] text-slate-500">By: {ev.actor || ev.performed_by}</p> : null}
                </div>
              ))
            )}
          </div>
        </div>
      </Drawer>

      {/* Manual Entitlement Issue Dialog (/api/v1/catalogue/entitlements/issue) */}
      <Dialog
        open={issueModalOpen}
        onClose={() => setIssueModalOpen(false)}
        size="md"
        title="Manual Entitlement Issuance"
        subtitle="Idempotent issuance of service credits into customer entitlement ledger"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setIssueModalOpen(false)} disabled={issueEntitlementMutation.isPending}>
              Close
            </Button>
            <Button
              variant="primary"
              loading={issueEntitlementMutation.isPending}
              disabled={Boolean(lastIssuedResult)}
              onClick={() => {
                if (!issueForm.customerId) {
                  toast.error('Please select a customer.');
                  return;
                }
                if (!issueForm.serviceId && !issueForm.packageId) {
                  toast.error('Please select a service or package.');
                  return;
                }
                const qty = Number(issueForm.purchasedQty || 0);
                const days = Number(issueForm.validityDays || 0);
                if (!Number.isFinite(qty) || qty < 1) {
                  toast.error('Quantity must be at least 1.');
                  return;
                }
                if (!Number.isFinite(days) || days < 1) {
                  toast.error('Validity days must be at least 1.');
                  return;
                }
                issueEntitlementMutation.mutate({
                  customerId: issueForm.customerId,
                  serviceId: issueForm.serviceId || null,
                  packageId: issueForm.packageId || null,
                  purchasedQty: qty,
                  validityDays: days,
                  saleReference: issueForm.saleReference.trim() || `MANUAL-${Date.now()}`,
                  reason: issueForm.reason.trim() || 'Manual entitlement issuance',
                  idempotencyKey: issueIdempotencyKey,
                });
              }}
            >
              Issue Entitlement
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Customer *"
              value={issueForm.customerId}
              onChange={(e) => setIssueForm((f) => ({ ...f, customerId: e.target.value }))}
              options={[
                { value: '', label: 'Select customer...' },
                ...((Array.isArray(issueCustomersQuery.data) ? issueCustomersQuery.data : issueCustomersQuery.data?.customers || [])
                  .slice(0, 150)
                  .map((c) => ({ value: c.id, label: `${c.name || c.customerName} (${c.phone || c.customerCode || ''})` }))),
              ]}
            />
            <Select
              label="Service"
              value={issueForm.serviceId}
              onChange={(e) => setIssueForm((f) => ({ ...f, serviceId: e.target.value }))}
              options={[
                { value: '', label: 'Select service...' },
                ...((issueServicesQuery.data?.services || []).map((s) => ({ value: s.id, label: s.name || s.service_name || s.code }))),
              ]}
            />
            <Select
              label="Package (optional)"
              value={issueForm.packageId}
              onChange={(e) => setIssueForm((f) => ({ ...f, packageId: e.target.value }))}
              options={[
                { value: '', label: 'None / Service-level' },
                ...((issuePackagesQuery.data?.packages || []).map((p) => ({ value: p.id, label: p.name || p.package_name || p.package_code }))),
              ]}
            />
            <Input
              label="Sale Reference"
              placeholder="e.g. INV-2026-001"
              value={issueForm.saleReference}
              onChange={(e) => setIssueForm((f) => ({ ...f, saleReference: e.target.value }))}
            />
            <Input
              label="Purchased Quantity *"
              type="number"
              min="1"
              value={issueForm.purchasedQty}
              onChange={(e) => setIssueForm((f) => ({ ...f, purchasedQty: e.target.value }))}
            />
            <Input
              label="Validity (Days) *"
              type="number"
              min="1"
              value={issueForm.validityDays}
              onChange={(e) => setIssueForm((f) => ({ ...f, validityDays: e.target.value }))}
            />
          </div>
          <Input
            label="Audit Reason *"
            value={issueForm.reason}
            onChange={(e) => setIssueForm((f) => ({ ...f, reason: e.target.value }))}
            placeholder="Reason for manual entitlement issuance..."
          />
          {lastIssuedResult ? (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1">
              <div className="font-semibold">Entitlement Issued</div>
              <div>
                Account ID: <span className="font-mono">{lastIssuedResult.account?.id || lastIssuedResult.id || 'Created'}</span> ·
                Remaining Units: <strong>{lastIssuedResult.account?.remaining_units ?? issueForm.purchasedQty}</strong>
              </div>
            </div>
          ) : null}
        </div>
      </Dialog>

      {/* Contract Lifecycle Action Dialog (Suspend / Cancel / Renew) */}
      <Dialog
        open={Boolean(lifecycleAction)}
        onClose={() => setLifecycleAction(null)}
        title={
          lifecycleAction
            ? `${lifecycleAction.action.toUpperCase()} Contract — ${lifecycleAction.contract.contract_number || lifecycleAction.contract.id}`
            : 'Contract Action'
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLifecycleAction(null)}>Cancel</Button>
            <Button
              variant={lifecycleAction?.action === 'cancel' ? 'danger' : 'primary'}
              loading={v1LifecycleMutation.isPending}
              disabled={Boolean(isDccCancel && (!cancelImpact || cancelImpactQuery.isFetching || cancelImpactQuery.isError || !lifecycleReason.trim()))}
              onClick={() => {
                const { contract, action } = lifecycleAction;
                const body =
                  action === 'renew'
                    ? {
                        ...(renewDates.startDate ? { startDate: renewDates.startDate } : {}),
                        ...(renewDates.endDate ? { endDate: renewDates.endDate } : {}),
                        idempotencyKey: `renew-${contract.id}-${Date.now()}`,
                      }
                    : { reason: lifecycleReason.trim() || `${action} from Contracts Admin` };
                v1LifecycleMutation.mutate({ contractId: contract.id, action, body });
              }}
            >
              Confirm {lifecycleAction?.action}
            </Button>
          </>
        }
      >
        {lifecycleAction?.action === 'renew' ? (
          <div className="space-y-3">
            <DatePicker
              label="New Start Date (optional, IST)"
              value={renewDates.startDate}
              onChange={(val) => setRenewDates((d) => ({ ...d, startDate: val }))}
            />
            <DatePicker
              label="New End Date (optional, IST)"
              value={renewDates.endDate}
              minDate={renewDates.startDate}
              onChange={(val) => setRenewDates((d) => ({ ...d, endDate: val }))}
            />
          </div>
        ) : (
          <div className="space-y-3">
            {isDccCancel ? (
              <div className="rounded-xl border border-slate-200 p-3 text-xs space-y-2">
                <div className="font-semibold">Cancellation impact — {lifecycleAction.contract.customer_name} {lifecycleAction.contract.vehicle_registration_no || ''}</div>
                {cancelImpactQuery.isFetching ? <div>Checking live impact…</div> : cancelImpactQuery.isError ? <div className="text-rose-700">Impact could not be verified. Do not cancel until it loads.</div> : cancelImpact ? <>
                  <div>Linked bookings: {cancelImpact.bookingIds.length}; unused credits: {cancelImpact.remainingCredits}; pending cleanings to {cancelImpact.independentCoverage ? 'relink' : 'cancel'}: {cancelImpact.pendingJobIds.length}; linked planned services: {cancelImpact.pendingServiceJobIds?.length || 0}</div>
                  <div>Route: {cancelImpact.independentCoverage ? 'Independent active coverage is preserved' : `${cancelImpact.routeStops.length} route stop(s) will be deactivated`}</div>
                  {cancelImpact.independentCoverage ? <div className="text-amber-800 font-medium">Existing overlapping DCC records detected for this vehicle. The other source is not cancelled automatically; reconcile it separately before treating the car as fully stopped.</div> : null}
                  <div>Upcoming renewals to stop: {cancelImpact.pendingChildIds.length}</div>
                  {cancelImpact.documents.map(doc => <div key={doc.id}>{doc.document_number}: {formatCurrency(doc.outstanding_balance)} — {doc.disposition === 'cancel_unused_advance' ? 'Cancel unused advance' : 'Finance review (no automatic reversal)'}</div>)}
                  <div>Completed work, other vehicles and previous cycle bills stay unchanged.</div>
                </> : null}
              </div>
            ) : null}
            {stopRenewalBlockedInv ? (
              <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-900 space-y-2">
                <div className="font-semibold">Finance Resolution Required</div>
                <p>
                  Advance invoice {stopRenewalBlockedInv.invoiceNumber || ''} already has allocated payments.
                  Resolve allocations/credit notes in Finance before stopping renewal.
                </p>
                <Link href="/finance?tab=billing" className="inline-block font-semibold text-indigo-700 underline">
                  Open Finance Resolution →
                </Link>
              </div>
            ) : null}
            <Textarea
              label="Reason"
              value={lifecycleReason}
              onChange={(e) => setLifecycleReason(e.target.value)}
              placeholder={`Reason for ${lifecycleAction?.action || 'action'}...`}
            />
          </div>
        )}
      </Dialog>

      {/* Renewal History Drawer */}
      <Drawer
        open={Boolean(renewalHistoryTarget)}
        onClose={() => setRenewalHistoryTarget(null)}
        title={renewalHistoryTarget ? `Renewal History — ${renewalHistoryTarget.contract_number}` : 'Renewal History'}
        subtitle="Renewal cycles, 26-visit service credits, and advance renewal invoices"
      >
        <div className="space-y-4">
          <section className="border border-slate-200 rounded-xl p-3 space-y-2">
            <h3 className="text-sm font-semibold">Do not clean • Staff acknowledgments</h3>
            {stopNoticeHistoryQuery.isLoading ? <p className="text-xs">Loading…</p> : stopNoticeHistoryQuery.isError ? <p className="text-xs text-rose-700">Unable to load staff acknowledgments.</p> : !(stopNoticeHistoryQuery.data?.notices||[]).length ? <p className="text-xs text-slate-500">No route warnings recorded.</p> : (stopNoticeHistoryQuery.data.notices||[]).map(n=><div key={n.id} className="text-xs border-t border-slate-200 pt-2"><div className="font-semibold">{n.staff_name||'Staff'} · {n.registration_no}</div><div>Effective: {formatIstDateDisplay(n.effective_date,{compact:true})}</div><div>Acknowledged: {(n.acknowledgements||[]).length}/3 working days</div>{(n.acknowledgements||[]).map(a=><div key={a.date}>{formatIstDateDisplay(a.date,{compact:true})} ✓</div>)}</div>)}
          </section>
          {renewalHistoryQuery.isLoading ? (
            <div className="text-xs text-slate-500">Loading renewal history…</div>
          ) : (
            <>
              {(renewalHistoryQuery.data?.cycles || []).map((cy) => {
                const ent = (renewalHistoryQuery.data?.entitlementAccounts || []).find((a) => a.contract_id === cy.id);
                const inv = (renewalHistoryQuery.data?.invoices || []).find((i) => i.contract_id === cy.id);
                return (
                  <div key={cy.id} className="p-3 rounded-xl border border-slate-200 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">Cycle #{cy.cycle_number || 1} ({cy.contract_number})</span>
                      <StatusBadge label={cy.status} tone={statusToneFor(cy.status)} />
                    </div>
                    <div className="text-slate-600">
                      {formatIstDateDisplay(cy.start_date, { compact: true })} → {formatIstDateDisplay(cy.end_date, { compact: true })} · Anchor {cy.anniversary_day || '—'}
                    </div>
                    {ent ? (
                      <div className="text-slate-700">
                        Credits: {ent.consumed_qty}/{ent.purchased_qty} used · {ent.remaining_qty} left · {ent.expired_qty} expired ({ent.status})
                      </div>
                    ) : null}
                    {inv ? (
                      <div className="text-slate-700">
                        Invoice {inv.invoice_number}: {formatCurrency(inv.total_amount)} · Due {formatCurrency(inv.outstanding_balance)} ({inv.status})
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </>
          )}
        </div>
      </Drawer>

      {/* Map Replacement Package Dialog */}
      <Dialog
        open={Boolean(mapPackageTarget)}
        onClose={() => setMapPackageTarget(null)}
        title="Map Replacement Package for Failed Renewal"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMapPackageTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={mapPackageMutation.isPending}
              disabled={!replacementPkgId || !mapPackageReason.trim()}
              onClick={() =>
                mapPackageMutation.mutate({
                  runId: mapPackageTarget.id,
                  replacementPackageId: replacementPkgId,
                  reason: mapPackageReason.trim(),
                })
              }
            >
              Save Mapping
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Select
            label="Eligible Replacement Package"
            value={replacementPkgId}
            onChange={(e) => setReplacementPkgId(e.target.value)}
            options={[
              { value: '', label: 'Select active package...' },
              ...(packagesListQuery.data?.packages || packagesListQuery.data || [])
                .filter((p) => p && p.is_active !== false && !p.archived_at)
                .map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
          <Textarea
            label="Audit Reason"
            value={mapPackageReason}
            onChange={(e) => setMapPackageReason(e.target.value)}
            placeholder="Reason for replacing archived/retired package..."
          />
        </div>
      </Dialog>

      {/* Legacy Cutover Dry-Run Dialog */}
      <Dialog
        open={Boolean(cutoverPreview)}
        onClose={() => setCutoverPreview(null)}
        title="Legacy DCC Cutover Dry-Run Manifest (Read-Only)"
        size="lg"
        footer={<Button variant="secondary" onClick={() => setCutoverPreview(null)}>Close</Button>}
      >
        {cutoverPreview ? (
          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-4 gap-2">
              <div><div className="text-slate-500">Scanned</div><div className="font-semibold text-base">{cutoverPreview.summary?.totalActiveDccBookingsScanned ?? 0}</div></div>
              <div><div className="text-slate-500">Eligible</div><div className="font-semibold text-base text-emerald-700">{cutoverPreview.summary?.eligibleCount ?? 0}</div></div>
              <div><div className="text-slate-500">Excluded</div><div className="font-semibold text-base text-amber-700">{cutoverPreview.summary?.excludedCount ?? 0}</div></div>
              <div><div className="text-slate-500">Legacy Subs</div><div className="font-semibold text-base">{cutoverPreview.summary?.legacyActiveSubscriptionsCount ?? 0}</div></div>
            </div>
            <p className="text-slate-600">Dry-run only (`executed: false`). Zero historical December 2026 bookings or jobs were modified.</p>
          </div>
        ) : null}
      </Dialog>

      {/* Solar AMC Inspection Dialog */}
      <Dialog
        open={Boolean(inspectionTarget)}
        onClose={() => setInspectionTarget(null)}
        title={`Log Solar AMC Inspection — ${inspectionTarget?.contract_number || inspectionTarget?.id || ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setInspectionTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={solarInspectionMutation.isPending}
              onClick={() =>
                solarInspectionMutation.mutate({ contractId: inspectionTarget.id, form: inspectionForm })
              }
            >
              Save Inspection
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <DatePicker
            label="Inspection Date (IST)"
            value={inspectionForm.inspectionDate}
            onChange={(val) => setInspectionForm((f) => ({ ...f, inspectionDate: val }))}
          />
          <Select
            label="Panel Condition"
            value={inspectionForm.conditionStatus}
            onChange={(e) => setInspectionForm((f) => ({ ...f, conditionStatus: e.target.value }))}
            options={[
              { value: 'good', label: 'Good / Clean' },
              { value: 'needs_cleaning', label: 'Needs Cleaning' },
              { value: 'maintenance_required', label: 'Maintenance Required' },
            ]}
          />
          <Input
            label="Panel Count (optional)"
            type="number"
            min="1"
            value={inspectionForm.panelCount}
            onChange={(e) => setInspectionForm((f) => ({ ...f, panelCount: e.target.value }))}
          />
          <Textarea
            label="Inspection Notes"
            value={inspectionForm.notes}
            onChange={(e) => setInspectionForm((f) => ({ ...f, notes: e.target.value }))}
          />
        </div>
      </Dialog>
    </div>
  );
}
