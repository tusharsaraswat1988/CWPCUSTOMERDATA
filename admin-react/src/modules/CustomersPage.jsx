import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearch } from 'wouter';
import { parseDrillDownSearch, updateCurrentQueryParams } from '../lib/drillDown';
import {
  AppIcon,
  Button,
  Card,
  DataTable,
  Drawer,
  Input,
  Select,
  StatusBadge,
  useToast,
} from '../components/ui';
import { CompactKpiStrip } from '../components/CompactKpiStrip';
import { NewBookingModal } from '../components/NewBookingModal';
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
import { CustomerArchiveDialog } from './CustomerArchiveDialog';
import { CustomerFormDialog } from './CustomerFormDialog';
import { CustomerDetailPanel } from './CustomerDetailPanel';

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

  // Responsive viewport tracker so mobile Drawer NEVER mounts a portal on desktop
  const [isDesktopSplit, setIsDesktopSplit] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => setIsDesktopSplit(e.matches);
    setIsDesktopSplit(mq.matches);
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange);
      else if (mq.removeListener) mq.removeListener(onChange);
    };
  }, []);

  // Selection & Modals
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [panelInitialTab, setPanelInitialTab] = useState('overview');
  const [formDialog, setFormDialog] = useState({ open: false, mode: 'create', customer: null });
  const [archiveDialog, setArchiveDialog] = useState({ open: false, customer: null, mode: 'toggle' });
  const [bookingModal, setBookingModal] = useState({ open: false, customerId: '', flow: '' });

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
        if (!cancelled) setRoutes(Array.isArray(res?.routes) ? res.routes.filter((r) => r.is_active !== false) : []);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [canRead]);

  // Lazy load catalogue + staff when Assign Job modal opens
  useEffect(() => {
    if (!bookingModal.open) return;
    if (packages.length === 0) {
      getV1('/api/v1/catalogue/packages').then((r) => setPackages(Array.isArray(r?.packages) ? r.packages : [])).catch(() => {});
    }
    if (services.length === 0) {
      getV1('/api/v1/catalogue/services').then((r) => setServices(Array.isArray(r?.services) ? r.services : [])).catch(() => {});
    }
    if (staffList.length === 0) {
      getV1('/api/v1/workforce/staff').then((r) => setStaffList(Array.isArray(r?.staff) ? r.staff : [])).catch(() => {});
    }
  }, [bookingModal.open, packages.length, services.length, staffList.length]);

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

  const handleSavedCustomer = async (savedId, { mode, customerName }) => {
    setFormDialog({ open: false, mode: 'create', customer: null });
    toast.success(mode === 'edit' ? `Updated ${customerName}` : `Created customer ${customerName}`);
    const freshList = await loadDirectory();
    if (savedId) {
      const match = Array.isArray(freshList) ? freshList.find((c) => String(c.id) === String(savedId)) : null;
      setSelectedCustomer(match || { id: savedId, customerName });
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
    setBookingModal({ open: true, customerId: cust?.id || '', flow });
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
                <span className="text-[10px] font-mono text-slate-400 shrink-0">{displayCode}</span>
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
        if (!href) return <span className="text-xs text-slate-400">—</span>;
        return (
          <a
            href={href}
            onClick={(e) => e.stopPropagation()}
            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap tabular-nums"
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
            <span className="text-xs text-slate-400">None</span>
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
          return <span className="text-xs font-medium text-slate-800 truncate block max-w-[140px]">{c.packageName}</span>;
        }
        if (Number(c.activeContractsCount || 0) > 0) {
          return <StatusBadge label={`${c.activeContractsCount} Active Contract${c.activeContractsCount > 1 ? 's' : ''}`} tone="info" />;
        }
        return <span className="text-xs text-slate-400">No active plan</span>;
      },
    },
    {
      key: 'route',
      label: 'Route',
      headerClassName: 'hidden xl:table-cell',
      cellClassName: 'hidden xl:table-cell',
      render: (c) => (
        <span className="text-xs text-slate-600 truncate block max-w-[120px]">
          {c.routeName || c.locality || '—'}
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
            <span className="text-xs font-medium text-slate-800 whitespace-nowrap">
              {fmtShortDate(c.nextServiceDate)}
              {c.nextServiceTime ? ` · ${c.nextServiceTime}` : ''}
            </span>
          );
        }
        if (Number(c.activeBookingsCount || 0) > 0) {
          return <span className="text-xs text-slate-500 whitespace-nowrap">On-Demand</span>;
        }
        return <span className="text-xs text-slate-400 whitespace-nowrap">Not Scheduled</span>;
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
                className="h-7 w-7 rounded inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-blue-700 cursor-pointer"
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
                  className="h-7 w-7 rounded inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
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
                  className="h-7 w-7 rounded inline-flex items-center justify-center text-slate-600 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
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
      {/* Compact Workstation Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">Customers</h1>
          <p className="text-xs text-slate-500">
            Manage customer profiles, vehicles, service locations, and schedules ·{' '}
            <span className="font-semibold text-slate-700 tabular-nums">{pagination.total}</span> customer(s)
          </p>
        </div>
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

      {/* Split-View Workstation (Directory ~60% | Contextual Detail Panel ~40% on desktop) */}
      <div className={`grid grid-cols-1 gap-4 items-start ${selectedCustomer && isDesktopSplit ? 'lg:grid-cols-12' : ''}`}>
        {/* Left: Customer Directory */}
        <div className={`space-y-3 min-w-0 ${selectedCustomer && isDesktopSplit ? 'lg:col-span-7' : ''}`}>
          {/* Filter Bar */}
          <Card padding="p-3">
            <div className="space-y-2.5">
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

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSecondaryFilters((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    <AppIcon name={showSecondaryFilters ? 'expand_less' : 'tune'} size={15} />
                    <span>{showSecondaryFilters ? 'Hide Extra Filters' : 'More Filters'}</span>
                  </button>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                    >
                      Reset Filters
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 text-[11px] text-slate-600">
                  <select
                    aria-label="Sort customers"
                    value={`${sortBy}:${sortDir}`}
                    onChange={(e) => {
                      const [sb, sd] = e.target.value.split(':');
                      setSortBy(sb);
                      setSortDir(sd);
                    }}
                    className="h-7 rounded border border-slate-300 bg-white px-2 text-[11px] text-slate-800"
                  >
                    <option value="created_at:desc">Newest First</option>
                    <option value="name:asc">Name (A–Z)</option>
                    <option value="name:desc">Name (Z–A)</option>
                    <option value="phone:asc">Phone (Asc)</option>
                    <option value="status:desc">Active First</option>
                    <option value="status:asc">Inactive First</option>
                  </select>
                </div>
              </div>

              {showSecondaryFilters && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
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
                </div>
              )}
            </div>
          </Card>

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

        {/* Right: Viewport-pinned Contextual Customer Detail Panel (Desktop only — never slides behind h-14 topbar) */}
        {selectedCustomer && isDesktopSplit && (
          <aside
            aria-label="Customer Detail Panel"
            className="lg:col-span-5 lg:sticky lg:top-[68px] lg:self-start lg:h-[calc(100dvh-84px)] lg:max-h-[calc(100dvh-84px)]"
          >
            <CustomerDetailPanel
              customerSummary={selectedCustomer}
              initialTab={panelInitialTab}
              canWrite={canWrite}
              canDeleteAsset={canDeleteAsset}
              canViewFinance={canViewFinance}
              canViewContracts={canViewContracts}
              canBook={canBook}
              onClose={closeDetailPanel}
              onEditCustomer={(cust) => setFormDialog({ open: true, mode: 'edit', customer: cust })}
              onArchiveCustomer={(cust) => setArchiveDialog({ open: true, customer: cust, mode: 'toggle' })}
              onAssignJob={openAssignJob}
              onProfileMutated={() => loadDirectory()}
            />
          </aside>
        )}
      </div>

      {/* Mobile / Tablet Responsive Drawer Overlay (mounted ONLY below lg breakpoint) */}
      {!isDesktopSplit && (
        <Drawer
          open={Boolean(selectedCustomer)}
          onClose={closeDetailPanel}
          title={selectedCustomer?.customerName || selectedCustomer?.name || 'Customer Details'}
          widthClass="max-w-lg"
        >
          {selectedCustomer && (
            <div className="h-[calc(100vh-8rem)] -m-4">
              <CustomerDetailPanel
                customerSummary={selectedCustomer}
                initialTab={panelInitialTab}
                canWrite={canWrite}
                canDeleteAsset={canDeleteAsset}
                canViewFinance={canViewFinance}
                canViewContracts={canViewContracts}
                canBook={canBook}
                hideCloseButton
                onClose={closeDetailPanel}
                onEditCustomer={(cust) => setFormDialog({ open: true, mode: 'edit', customer: cust })}
                onArchiveCustomer={(cust) => setArchiveDialog({ open: true, customer: cust, mode: 'toggle' })}
                onAssignJob={openAssignJob}
                onProfileMutated={() => loadDirectory()}
              />
            </div>
          )}
        </Drawer>
      )}

      {/* Add Customer 5-Step Wizard / Edit Customer 4-Tab Form */}
      <CustomerFormDialog
        open={formDialog.open}
        mode={formDialog.mode}
        initialCustomer={formDialog.customer}
        onClose={() => setFormDialog({ open: false, mode: 'create', customer: null })}
        onSaved={handleSavedCustomer}
      />

      {/* Lifecycle / Deactivate / Archive Dialog */}
      <CustomerArchiveDialog
        open={archiveDialog.open}
        customer={archiveDialog.customer}
        mode={archiveDialog.mode}
        canArchive={canDeleteAsset}
        onClose={() => setArchiveDialog({ open: false, customer: null, mode: 'toggle' })}
        onCompleted={handleLifecycleCompleted}
      />

      {/* Assign Job / Package Modal (reuses canonical NewBookingModal) */}
      <NewBookingModal
        open={bookingModal.open}
        onClose={() => setBookingModal({ open: false, customerId: '', flow: '' })}
        initialFlow={bookingModal.flow}
        initialCustomerId={bookingModal.customerId}
        packages={packages}
        services={services}
        staffList={staffList}
      />
    </div>
  );
}
