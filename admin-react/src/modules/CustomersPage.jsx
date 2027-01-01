import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearch } from 'wouter';
import { parseDrillDownSearch, updateCurrentQueryParams } from '../lib/drillDown';
import {
  AppIcon,
  Button,
  Card,
  DataTable,
  Drawer,
  Input,
  LoadingState,
  Select,
  StatusBadge,
  useToast,
} from '../components/ui';
import { CollapsibleFilterBar } from '../components/CollapsibleFilterBar';
import { CompactKpiStrip } from '../components/CompactKpiStrip';
import { DependencyErrorBanner } from '../components/OperationalStatePanel';
const JobBookingAssignmentDialog = lazy(() =>
  import('../components/JobBookingAssignmentDialog').then((m) => ({ default: m.JobBookingAssignmentDialog }))
);
import { restRequest as getV1 } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';
import {
  formatAreaSubtitle,
  formatDisplayCustomerCode,
  formatIndianPhone,
  getCustomerStatusMeta,
  getTelHref,
} from '../lib/customerDisplay';
const CustomerArchiveDialog = lazy(() =>
  import('./CustomerArchiveDialog').then((m) => ({ default: m.CustomerArchiveDialog }))
);
const CustomerFormDialog = lazy(() =>
  import('./CustomerFormDialog').then((m) => ({ default: m.CustomerFormDialog }))
);
const CustomerDetailPanel = lazy(() =>
  import('./CustomerDetailPanel').then((m) => ({ default: m.CustomerDetailPanel }))
);

function fmtShortDate(val) {
  return formatIstDateDisplay(val, { compact: true });
}

function getPrimaryVehicleSummary(c) {
  const list = Array.isArray(c.vehicles) ? c.vehicles : [];
  if (list.length === 0) return { primary: '', model: '', extra: 0 };
  const first = list[0];
  const reg = String(first.registration_no || first.registrationNo || '').trim() || 'Plate Pending';
  const model = String(first.car_model || first.carModel || first.car_make || '').trim();
  return { primary: reg, model, extra: Math.max(0, list.length - 1) };
}

export default function CustomersPage() {
  const toast = useToast();
  const { hasPermission } = useAuth();

  const canRead = hasPermission('crm.customers.read');
  const canWrite = hasPermission('crm.customers.write');
  const canDeleteAsset = hasPermission('crm.asset.delete');
  const canViewFinance = hasPermission('finance.ar.view');
  const canViewContracts = hasPermission('ops.contracts.read');
  const canBook = hasPermission('ops.bookings.manage');

  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Reference data for filters and Assign Job modal
  const [routes, setRoutes] = useState([]);
  const [packages, setPackages] = useState([]);
  const [services, setServices] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [refErrors, setRefErrors] = useState({});
  const [refReloadKey, setRefReloadKey] = useState(0);

  // Search & Filter states
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [routeFilter, setRouteFilter] = useState('');
  const [staffAssignmentFilter, setStaffAssignmentFilter] = useState('all');
  const [seaterFilter, setSeaterFilter] = useState('all');
  const [showSecondaryFilters, setShowSecondaryFilters] = useState(false);

  // Sorting & Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState('desc');
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 0, hasNext: false, hasPrev: false });
  const [summary, setSummary] = useState(null);

  // Selection & Modals
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [panelInitialTab, setPanelInitialTab] = useState('overview');
  const [formDialog, setFormDialog] = useState({ open: false, mode: 'create', customer: null });
  const [archiveDialog, setArchiveDialog] = useState({ open: false, customer: null, mode: 'toggle' });
  const [bookingModal, setBookingModal] = useState({
    open: false,
    customerId: '',
    flow: '',
    prefill: null,
    queue: [],
    queueIndex: 0,
  });
  const [bookingRefreshVersion, setBookingRefreshVersion] = useState(0);

  // Deep link support (?customerId=...&tab=...)
  const wouterSearch = useSearch();
  const urlParams = useMemo(() => parseDrillDownSearch(wouterSearch), [wouterSearch]);
  const handledDeepLinkRef = useRef('');

  useEffect(() => {
    const targetId = urlParams.customerId;
    if (!targetId || !canRead) {
      handledDeepLinkRef.current = '';
      return;
    }
    const targetTab = urlParams.tab || 'overview';
    const sig = `${targetId}:${targetTab}`;
    if (handledDeepLinkRef.current === sig) return;
    handledDeepLinkRef.current = sig;

    setPanelInitialTab(targetTab);
    const localMatch = customers.find((c) => String(c.id) === String(targetId));
    if (localMatch) {
      setSelectedCustomer(localMatch);
      return;
    }
    getV1(`/api/v1/crm/customers/${encodeURIComponent(targetId)}/profile`)
      .then((res) => {
        if (res?.profile?.customer) {
          setSelectedCustomer(res.profile.customer);
        }
      })
      .catch(() => {});
  }, [urlParams.customerId, urlParams.tab, canRead, customers]);

  // Load routes once for filter dropdown
  useEffect(() => {
    if (!canRead) return;
    let cancelled = false;
    getV1('/api/v1/ops/routes')
      .then((res) => {
        if (!cancelled) {
          setRoutes(Array.isArray(res?.routes) ? res.routes.filter((r) => r.is_active !== false) : []);
          setRefErrors((prev) => ({ ...prev, routes: '' }));
        }
      })
      .catch((err) => {
        if (!cancelled) setRefErrors((prev) => ({ ...prev, routes: err?.message || 'Unable to load routes filter' }));
      });
    return () => { cancelled = true; };
  }, [canRead, refReloadKey]);

  // Lazy load catalogue + staff when Assign Job modal opens
  useEffect(() => {
    if (!bookingModal.open) return;
    let cancelled = false;
    if (packages.length === 0) {
      getV1('/api/v1/catalogue/packages')
        .then((r) => {
          if (!cancelled) {
            setPackages(Array.isArray(r?.packages) ? r.packages : []);
            setRefErrors((prev) => ({ ...prev, packages: '' }));
          }
        })
        .catch((err) => {
          if (!cancelled) setRefErrors((prev) => ({ ...prev, packages: err?.message || 'Unable to load packages' }));
        });
    }
    if (services.length === 0) {
      getV1('/api/v1/catalogue/services')
        .then((r) => {
          if (!cancelled) {
            setServices(Array.isArray(r?.services) ? r.services : []);
            setRefErrors((prev) => ({ ...prev, services: '' }));
          }
        })
        .catch((err) => {
          if (!cancelled) setRefErrors((prev) => ({ ...prev, services: err?.message || 'Unable to load services' }));
        });
    }
    if (staffList.length === 0) {
      getV1('/api/v1/workforce/staff')
        .then((r) => {
          if (!cancelled) {
            setStaffList(Array.isArray(r?.staff) ? r.staff : []);
            setRefErrors((prev) => ({ ...prev, staff: '' }));
          }
        })
        .catch((err) => {
          if (!cancelled) setRefErrors((prev) => ({ ...prev, staff: err?.message || 'Unable to load staff list' }));
        });
    }
    return () => { cancelled = true; };
  }, [bookingModal.open, packages.length, services.length, staffList.length, refReloadKey]);

  // 250ms debounced search
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, statusFilter, categoryFilter, routeFilter, staffAssignmentFilter, seaterFilter, pageSize, sortBy, sortDir]);

  const loadDirectory = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return [];
    }
    setLoading(true);
    setError('');
    try {
      const sp = new URLSearchParams();
      sp.set('page', String(page));
      sp.set('limit', String(pageSize));
      sp.set('sortBy', sortBy);
      sp.set('sortDir', sortDir);
      if (debouncedSearch) sp.set('search', debouncedSearch);
      if (statusFilter !== 'all') sp.set('status', statusFilter);
      if (categoryFilter !== 'all') sp.set('serviceCategory', categoryFilter);
      if (routeFilter) sp.set('routeId', routeFilter);
      if (staffAssignmentFilter !== 'all') sp.set('staffAssignment', staffAssignmentFilter);
      if (seaterFilter !== 'all') sp.set('seaterType', seaterFilter);

      const data = await getV1(`/api/v1/crm/customers?${sp.toString()}`);
      const list = Array.isArray(data) ? data : (Array.isArray(data?.customers) ? data.customers : null);
      if (!list) throw new Error(data?.error || 'Failed to load customers.');

      setCustomers(list);
      setPagination(
        data?.pagination || {
          page,
          limit: pageSize,
          total: list.length,
          totalPages: 1,
          hasNext: false,
          hasPrev: page > 1,
        }
      );
      setSummary(data?.summary || null);
      return list;
    } catch (err) {
      setError(err.message || 'Unable to load customer directory.');
      return [];
    } finally {
      setLoading(false);
    }
  }, [canRead, page, pageSize, sortBy, sortDir, debouncedSearch, statusFilter, categoryFilter, routeFilter, staffAssignmentFilter, seaterFilter]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  // Keep selected customer summary synced when directory refreshes
  useEffect(() => {
    if (!selectedCustomer?.id) return;
    const latest = customers.find((c) => String(c.id) === String(selectedCustomer.id));
    if (latest && latest !== selectedCustomer) {
      setSelectedCustomer(latest);
    }
  }, [customers, selectedCustomer]);

  const kpiItems = useMemo(() => {
    const total = Number(summary?.total ?? pagination.total ?? 0);
    const activeCount = Number(summary?.activeCount ?? 0);
    const inactiveCount = Number(summary?.inactiveCount ?? 0);
    const upcomingServiceCount = Number(summary?.upcomingServiceCount ?? 0);
    return [
      {
        id: 'total',
        label: 'Total Customers',
        value: total,
        active: statusFilter === 'all',
        onClick: () => setStatusFilter('all'),
      },
      {
        id: 'active',
        label: 'Active Accounts',
        value: activeCount,
        tone: 'success',
        active: statusFilter === 'active',
        onClick: () => setStatusFilter((prev) => (prev === 'active' ? 'all' : 'active')),
      },
      {
        id: 'inactive',
        label: 'Inactive / Suspended',
        value: inactiveCount,
        tone: inactiveCount > 0 ? 'warning' : 'neutral',
        active: statusFilter === 'inactive',
        onClick: () => setStatusFilter((prev) => (prev === 'inactive' ? 'all' : 'inactive')),
      },
      {
        id: 'upcoming',
        label: 'Upcoming Service',
        value: upcomingServiceCount,
        tone: 'info',
        active: statusFilter === 'upcoming_service',
        onClick: () => setStatusFilter((prev) => (prev === 'upcoming_service' ? 'all' : 'upcoming_service')),
      },
    ];
  }, [summary, pagination.total, statusFilter]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      statusFilter !== 'all' ||
      categoryFilter !== 'all' ||
      routeFilter ||
      staffAssignmentFilter !== 'all' ||
      seaterFilter !== 'all'
  );

  const resetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setRouteFilter('');
    setStaffAssignmentFilter('all');
    setSeaterFilter('all');
    setPage(1);
  };

  const handleSortChange = (colKey, nextDir) => {
    const map = { name: 'name', phone: 'phone', status: 'status' };
    const backendKey = map[colKey] || 'created_at';
    setSortBy(backendKey);
    setSortDir(nextDir);
  };

  const handleSavedCustomer = async (savedId, { mode, customerName, openBooking = false, bookingHandoffItems = [], onboarded = false, openCustomer360 = true }) => {
    setFormDialog({ open: false, mode: 'create', customer: null });
    if (onboarded) {
      toast.success(`Onboarded ${customerName}`);
      setBookingRefreshVersion((v) => v + 1);
    } else {
      toast.success(mode === 'edit' ? `Updated ${customerName}` : `Created customer ${customerName}`);
    }
    const freshList = await loadDirectory();
    if (savedId && openCustomer360) {
      const match = Array.isArray(freshList) ? freshList.find((c) => String(c.id) === String(savedId)) : null;
      setSelectedCustomer(match || { id: savedId, customerName });
    }
    if (openBooking && savedId) {
      const items = Array.isArray(bookingHandoffItems) ? bookingHandoffItems : [];
      const first = items[0] || null;
      setBookingModal({
        open: true,
        customerId: savedId,
        flow: first?.flow || '',
        prefill: first,
        queue: items,
        queueIndex: 0,
      });
    }
  };

  const handleLifecycleCompleted = async ({ action }) => {
    setArchiveDialog({ open: false, customer: null, mode: 'toggle' });
    toast.success(
      action === 'archive'
        ? 'Customer archived safely'
        : action === 'reactivate'
          ? 'Customer reactivated'
          : 'Customer deactivated'
    );
    await loadDirectory();
  };

  const openAssignJob = (cust, flow = '') => {
    setBookingModal({ open: true, customerId: cust?.id || '', flow, prefill: null, queue: [], queueIndex: 0 });
  };

  const closeDetailPanel = () => {
    setSelectedCustomer(null);
    setPanelInitialTab('overview');
    if (urlParams.customerId) updateCurrentQueryParams({ customerId: '', tab: '' });
  };

  // Approved 8-column compact Customer Directory table
  const columns = [
    {
      key: 'name',
      label: 'Customer',
      sortable: true,
      render: (c) => {
        const displayCode = formatDisplayCustomerCode(c.customerCode, c.customerNumber || c.phone);
        const area = formatAreaSubtitle(c);
        return (
          <div className="min-w-0 max-w-[190px]">
            <div className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
              <span className="truncate">{c.customerName || c.name}</span>
              {displayCode && (
                <span className="text-[10px] font-mono text-slate-500 shrink-0">{displayCode}</span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 truncate">{area}</div>
          </div>
        );
      },
    },
    {
      key: 'phone',
      label: 'Phone',
      sortable: true,
      render: (c) => {
        const raw = c.customerNumber || c.phone || '';
        const href = getTelHref(raw);
        if (!href) return <span className="text-xs text-slate-500">—</span>;
        return (
          <a
            href={href}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center min-h-[26px] text-xs font-medium text-blue-700 hover:underline whitespace-nowrap tabular-nums"
          >
            {formatIndianPhone(raw)}
          </a>
        );
      },
    },
    {
      key: 'vehicle',
      label: 'Vehicle(s)',
      headerClassName: 'hidden sm:table-cell',
      cellClassName: 'hidden sm:table-cell',
      render: (c) => {
        const v = getPrimaryVehicleSummary(c);
        if (!v.primary) {
          const solarCount = Number(c.solarCount || 0);
          return solarCount > 0 ? (
            <span className="text-xs text-amber-800 whitespace-nowrap">{solarCount} Solar</span>
          ) : (
            <span className="text-xs text-slate-500">None</span>
          );
        }
        return (
          <div className="min-w-0 max-w-[150px]">
            <div className="flex items-center gap-1">
              <span className="text-xs font-mono font-semibold text-slate-800 truncate">{v.primary}</span>
              {v.extra > 0 && (
                <span className="text-[10px] font-semibold bg-slate-100 text-slate-700 rounded px-1 py-0.5 shrink-0">
                  +{v.extra}
                </span>
              )}
            </div>
            {v.model && <div className="text-[11px] text-slate-500 truncate">{v.model}</div>}
          </div>
        );
      },
    },
    {
      key: 'plan',
      label: 'Plan / Package',
      headerClassName: 'hidden md:table-cell',
      cellClassName: 'hidden md:table-cell',
      render: (c) => {
        const hasActivePlan = Boolean(
          (Number(c.activeBookingsCount || 0) > 0 || Number(c.activeContractsCount || 0) > 0) &&
            c.packageName &&
            c.serviceStatus !== 'stopped' &&
            c.serviceStatus !== 'cancelled'
        );
        if (hasActivePlan) {
          return (
            <div className="min-w-0 max-w-[160px]">
              <span className="text-xs font-medium text-slate-800 truncate block">{c.packageName}</span>
              {c.hasActiveRecurringDcc && (
                <span className="text-[10px] text-indigo-700 font-medium">
                  {c.dccFrequency === 'alternate' ? 'Alternate Days' : 'Daily DCC'}
                </span>
              )}
            </div>
          );
        }
        if (Number(c.activeContractsCount || 0) > 0) {
          return <StatusBadge label={`${c.activeContractsCount} Active Contract${c.activeContractsCount > 1 ? 's' : ''}`} tone="info" />;
        }
        return <span className="text-xs text-slate-500">No active plan</span>;
      },
    },
    {
      key: 'route',
      label: 'Route',
      headerClassName: 'hidden xl:table-cell',
      cellClassName: 'hidden xl:table-cell',
      render: (c) => (
        <span className="text-xs text-slate-600 truncate block max-w-[120px]">
          {c.routeName || c.staffName || c.locality || '—'}
        </span>
      ),
    },
    {
      key: 'nextService',
      label: 'Next Service',
      headerClassName: 'hidden xl:table-cell',
      cellClassName: 'hidden xl:table-cell',
      render: (c) => {
        if (c.nextServiceDate) {
          return (
            <div className="whitespace-nowrap">
              <span className="text-xs font-medium text-slate-800">
                {fmtShortDate(c.nextServiceDate)}
                {c.nextServiceTime ? ` · ${c.nextServiceTime}` : ''}
              </span>
              {c.nextServiceSource === 'dcc_recurring' && (
                <span className="block text-[10px] text-slate-500">Recurring DCC</span>
              )}
            </div>
          );
        }
        if (c.hasActiveRecurringDcc) {
          return <span className="text-xs font-medium text-indigo-700 whitespace-nowrap">Daily Active</span>;
        }
        if (Number(c.activeBookingsCount || 0) > 0) {
          return <span className="text-xs text-slate-500 whitespace-nowrap">On-Demand</span>;
        }
        return <span className="text-xs text-slate-500 whitespace-nowrap">Not Scheduled</span>;
      },
    },
    {
      key: 'status',
      label: 'Status',
      sortable: true,
      render: (c) => {
        const st = getCustomerStatusMeta(c);
        return <StatusBadge label={st.label} tone={st.tone} dot />;
      },
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (c) => {
        const custName = c.customerName || c.name || 'customer';
        return (
          <div className="flex items-center gap-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
            <div className="relative group">
              <button
                type="button"
                title="View customer details"
                aria-label={`View details for ${custName}`}
                onClick={() => { setPanelInitialTab('overview'); setSelectedCustomer(c); }}
                className="cwp-icon-action h-8 w-8 rounded inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-blue-700 cursor-pointer"
              >
                <AppIcon name="visibility" size={16} />
              </button>
              <span
                role="tooltip"
                className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-30 rounded bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-sm whitespace-nowrap"
              >
                View Details
              </span>
            </div>
            {canWrite && (
              <div className="relative group">
                <button
                  type="button"
                  title="Edit customer profile"
                  aria-label={`Edit ${custName}`}
                  onClick={() => setFormDialog({ open: true, mode: 'edit', customer: c })}
                  className="cwp-icon-action h-8 w-8 rounded inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                >
                  <AppIcon name="edit" size={16} />
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-30 rounded bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-sm whitespace-nowrap"
                >
                  Edit Customer
                </span>
              </div>
            )}
            {canBook && Number(c.assetCount ?? ((Number(c.vehicleCount) || 0) + (Number(c.solarCount) || 0))) > 0 && (
              <div className="relative group">
                <button
                  type="button"
                  title="Assign booking or schedule service"
                  aria-label={`Assign booking for ${custName}`}
                  onClick={() => openAssignJob(c)}
                  className="cwp-icon-action h-8 w-8 rounded inline-flex items-center justify-center text-slate-600 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
                >
                  <AppIcon name="event_available" size={16} />
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute bottom-full right-0 mb-1.5 z-30 rounded bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-sm whitespace-nowrap"
                >
                  Assign Booking
                </span>
              </div>
            )}
          </div>
        );
      },
    },
  ];

  const startRow = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const endRow = Math.min(pagination.total, pagination.page * pagination.limit);

  if (!canRead) {
    return (
      <Card title="Customers" subtitle="Permission Required">
        <div className="py-10 text-center space-y-2">
          <AppIcon name="lock" size={36} className="text-amber-500 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900">Access Restricted</h3>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Your current role does not include Customer Directory access.
          </p>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {/* Compact Workstation Action Bar (Page title is rendered in AdminShell) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <p className="text-xs text-slate-500">
          Directory showing{' '}
          <span className="font-semibold text-[var(--cwp-ink)] tabular-nums">{pagination.total}</span> customer(s)
          {hasActiveFilters ? ' matching current filters' : ''}
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon="refresh"
            onClick={() => loadDirectory()}
            loading={loading}
          >
            Refresh
          </Button>
          {canWrite && (
            <Button
              variant="primary"
              size="sm"
              icon="person_add"
              onClick={() => setFormDialog({ open: true, mode: 'create', customer: null })}
            >
              Add Customer
            </Button>
          )}
        </div>
      </div>

      {/* Four Compact Clickable KPIs */}
      <CompactKpiStrip items={kpiItems} />

      {Object.values(refErrors).some(Boolean) ? (
        <DependencyErrorBanner
          title="Some reference lists could not be loaded"
          message={Object.entries(refErrors)
            .filter(([, msg]) => Boolean(msg))
            .map(([k, msg]) => `${k}: ${msg}`)
            .join(' · ')}
          onRetry={() => setRefReloadKey((k) => k + 1)}
        />
      ) : null}

      {/* Split-View Workstation (Directory ~60% | Contextual Detail Panel ~40% on desktop) */}
      <div className="grid grid-cols-1 gap-4 items-start">
        {/* Left: Customer Directory */}
        <div className="space-y-3 min-w-0">
          {/* Shared Progressive-Disclosure Filter Bar */}
          <CollapsibleFilterBar
            primary={
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
                <Input
                  label="Search"
                  leadingIcon="search"
                  placeholder="Name, phone, vehicle, route, address..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="sm:col-span-2"
                />
                <Select
                  label="Status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive / Suspended</option>
                  <option value="upcoming_service">Upcoming Service</option>
                </Select>
                <Select
                  label="Service Category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <option value="all">All Categories</option>
                  <option value="dcc">Daily Car Cleaning</option>
                  <option value="car_wash">Car Washing</option>
                  <option value="detailing">Detailing</option>
                  <option value="solar">Solar Panel Cleaning</option>
                </Select>
                <Select
                  label="Route"
                  value={routeFilter}
                  onChange={(e) => setRouteFilter(e.target.value)}
                >
                  <option value="">All Routes</option>
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </Select>
              </div>
            }
            secondary={
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                <Select
                  label="Staff Assignment"
                  value={staffAssignmentFilter}
                  onChange={(e) => setStaffAssignmentFilter(e.target.value)}
                >
                  <option value="all">All Customers</option>
                  <option value="assigned">Assigned Staff</option>
                  <option value="unassigned">Unassigned</option>
                </Select>
                <Select
                  label="Vehicle Seater Type"
                  value={seaterFilter}
                  onChange={(e) => setSeaterFilter(e.target.value)}
                >
                  <option value="all">All Seater Types</option>
                  <option value="5_seater">5 Seater (Hatchback / Sedan)</option>
                  <option value="5_plus_seater">5+ Seater (SUV / MUV)</option>
                </Select>
                <Select
                  label="Sort By"
                  value={`${sortBy}:${sortDir}`}
                  onChange={(e) => {
                    const [sb, sd] = e.target.value.split(':');
                    setSortBy(sb);
                    setSortDir(sd);
                  }}
                >
                  <option value="created_at:desc">Newest First</option>
                  <option value="name:asc">Name (A–Z)</option>
                  <option value="name:desc">Name (Z–A)</option>
                  <option value="phone:asc">Phone (Asc)</option>
                  <option value="status:desc">Active First</option>
                  <option value="status:asc">Inactive First</option>
                </Select>
              </div>
            }
            activeFilters={[
              ...(search.trim() ? [{ key: 'search', label: `Search: ${search.trim()}`, onRemove: () => setSearch('') }] : []),
              ...(statusFilter !== 'all' ? [{ key: 'status', label: `Status: ${statusFilter.replace(/_/g, ' ')}`, onRemove: () => setStatusFilter('all') }] : []),
              ...(categoryFilter !== 'all' ? [{ key: 'category', label: `Category: ${categoryFilter.replace(/_/g, ' ')}`, onRemove: () => setCategoryFilter('all') }] : []),
              ...(routeFilter ? [{ key: 'route', label: `Route: ${routes.find((r) => r.id === routeFilter)?.name || 'Selected'}`, onRemove: () => setRouteFilter('') }] : []),
              ...(staffAssignmentFilter !== 'all' ? [{ key: 'staff', label: `Staff: ${staffAssignmentFilter}`, onRemove: () => setStaffAssignmentFilter('all') }] : []),
              ...(seaterFilter !== 'all' ? [{ key: 'seater', label: `Seater: ${seaterFilter.replace(/_/g, ' ')}`, onRemove: () => setSeaterFilter('all') }] : []),
            ]}
            onClearAll={hasActiveFilters ? resetFilters : null}
          />

          {/* Directory Table */}
          <Card padding="p-0">
            <DataTable
              columns={columns}
              rows={customers}
              keyField="id"
              selectedRowKey={selectedCustomer?.id || null}
              loading={loading}
              error={error}
              onRetry={() => loadDirectory()}
              hidePagination
              externalSortKey={sortBy}
              externalSortDir={sortDir}
              onSortChange={handleSortChange}
              emptyTitle="No matching customers"
              emptyDescription="Try clearing filters or click Add Customer to register a new profile."
              onRowClick={(row) => {
                setPanelInitialTab('overview');
                setSelectedCustomer(row);
              }}
              ariaLabel="Customer Directory"
            />
          </Card>

          {/* Truthful Range Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600">
            <div className="flex items-center gap-3">
              <span className="tabular-nums">
                Showing <strong className="text-slate-900">{startRow}–{endRow}</strong> of{' '}
                <strong className="text-slate-900">{pagination.total}</strong>
              </span>
              <select
                aria-label="Rows per page"
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="h-7 rounded border border-slate-300 bg-white px-2 text-xs text-slate-800"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                disabled={loading || !pagination.hasPrev}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={loading || !pagination.hasNext}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </div>

      </div>

      <Drawer
        open={Boolean(selectedCustomer)}
        suspended={Boolean(bookingModal.open)}
        onClose={closeDetailPanel}
        title="Customer 360"
        widthClass="max-w-[min(1100px,100vw)]"
        fullContent
      >
        {selectedCustomer && (
          <Suspense fallback={<LoadingState message="Loading customer profile..." rows={6} />}>
            <CustomerDetailPanel key={selectedCustomer.id}
              customerSummary={selectedCustomer}
              initialTab={panelInitialTab}
              canWrite={canWrite}
              canDeleteAsset={canDeleteAsset}
              canViewFinance={canViewFinance}
              canViewContracts={canViewContracts}
              canBook={canBook}
              hideCloseButton
              isSuspended={Boolean(bookingModal.open)}
              onClose={closeDetailPanel}
              onEditCustomer={(cust) => setFormDialog({ open: true, mode: 'edit', customer: cust })}
              onArchiveCustomer={(cust) => setArchiveDialog({ open: true, customer: cust, mode: 'toggle' })}
              onAssignJob={openAssignJob}
              onProfileMutated={() => loadDirectory()}
              bookingRefreshVersion={bookingRefreshVersion}
            />
          </Suspense>
        )}
      </Drawer>
      {/* Add Customer 5-Step Wizard / Edit Customer 4-Tab Form */}
      {formDialog.open ? (
        <Suspense fallback={null}>
          <CustomerFormDialog
            open={formDialog.open}
            mode={formDialog.mode}
            initialCustomer={formDialog.customer}
            onClose={() => setFormDialog({ open: false, mode: 'create', customer: null })}
            onSaved={handleSavedCustomer}
          />
        </Suspense>
      ) : null}

      {/* Lifecycle / Deactivate / Archive Dialog */}
      {archiveDialog.open ? (
        <Suspense fallback={null}>
          <CustomerArchiveDialog
            open={archiveDialog.open}
            customer={archiveDialog.customer}
            mode={archiveDialog.mode}
            canArchive={canDeleteAsset}
            onClose={() => setArchiveDialog({ open: false, customer: null, mode: 'toggle' })}
            onCompleted={handleLifecycleCompleted}
          />
        </Suspense>
      ) : null}

      {/* Assign Job / Package / Visit Modal (Unified canonical JobBookingAssignmentDialog) */}
      {bookingModal.open ? (
        <Suspense fallback={null}>
          <JobBookingAssignmentDialog
            open={bookingModal.open}
            mode="new_booking"
            initialCommercialMode={
              bookingModal.flow === 'package'
                ? 'new_package'
                : bookingModal.flow === 'existing'
                  ? 'existing_entitlement'
                  : 'one_time_paid'
            }
            onClose={() => setBookingModal({ open: false, customerId: '', flow: '', prefill: null, queue: [], queueIndex: 0 })}
            onSuccess={(res, message) => {
              toast.success(message || 'Booking saved successfully.');
              if (res?.settlement?.warnings?.length) {
                toast.info(res.settlement.warnings[0]);
              }
              setBookingRefreshVersion((v) => v + 1);
              loadDirectory();
              const nextIdx = (bookingModal.queueIndex || 0) + 1;
              if (Array.isArray(bookingModal.queue) && nextIdx < bookingModal.queue.length) {
                const nextItem = bookingModal.queue[nextIdx];
                setTimeout(() => {
                  setBookingModal({
                    open: true,
                    customerId: bookingModal.customerId,
                    flow: nextItem?.flow || '',
                    prefill: nextItem,
                    queue: bookingModal.queue,
                    queueIndex: nextIdx,
                  });
                }, 150);
              }
            }}
            initialCustomerId={bookingModal.customerId || null}
            initialAssetType={bookingModal.prefill?.assetType || null}
            initialVehicleId={bookingModal.prefill?.vehicleId || null}
            initialSolarId={bookingModal.prefill?.solarId || null}
            initialLocationId={bookingModal.prefill?.locationId || null}
            initialPackageId={bookingModal.prefill?.packageId || null}
            initialServiceId={bookingModal.prefill?.serviceId || null}
            initialSolarPlanTarget={bookingModal.prefill?.solarPlanTarget || null}
            initialDate={bookingModal.prefill?.startDate || null}
            initialStaffId={bookingModal.prefill?.assignedStaffId || null}
            initialDccStaffId={bookingModal.prefill?.assignedDccStaffId || null}
            initialNotes={bookingModal.prefill?.notes || ''}
            handoffQueueMeta={
              Array.isArray(bookingModal.queue) && bookingModal.queue.length > 1
                ? {
                    current: (bookingModal.queueIndex || 0) + 1,
                    total: bookingModal.queue.length,
                    label: bookingModal.prefill?.label || 'Service / Package',
                  }
                : null
            }
            catalogueError={refErrors.packages || refErrors.services || ''}
            onRetryCatalogue={() => setRefReloadKey((k) => k + 1)}
            packages={packages}
            services={services}
            staffList={staffList}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
