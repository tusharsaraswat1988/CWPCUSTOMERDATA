import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  KpiCard,
  Select,
  StatusBadge,
  statusToneFor,
  useToast,
} from '../components/ui';
import { restRequest as getV1 } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';
import { CustomerArchiveDialog } from './CustomerArchiveDialog';
import { CustomerFormDialog } from './CustomerFormDialog';
import { CustomerProfileDrawer } from './CustomerProfileDrawer';

function fmtShortDate(val) {
  return formatIstDateDisplay(val, { compact: true });
}

export default function CustomersPage() {
  const toast = useToast();
  const { user, hasPermission } = useAuth();

  const canRead = hasPermission('crm.customers.read');
  const canWrite = hasPermission('crm.customers.write');
  const canDeleteAsset = hasPermission('crm.asset.delete');
  const canMerge = hasPermission('crm.customer.merge');
  const canViewFinance = hasPermission('finance.ar.view');
  const canViewContracts = hasPermission('ops.contracts.read');

  const [customers, setCustomers] = useState([]);
  const [businessUnits, setBusinessUnits] = useState([]);
  const [cities, setCities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Search & Filter states
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [buFilter, setBuFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [relationshipFilter, setRelationshipFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState('desc');
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, totalPages: 0, hasNext: false, hasPrev: false });
  const [summary, setSummary] = useState(null);

  // Modals / Drawers
  const [formDialog, setFormDialog] = useState({ open: false, mode: 'create', customer: null });
  const [profileCustomer, setProfileCustomer] = useState(null);
  const [archiveDialog, setArchiveDialog] = useState({ open: false, customer: null, mode: 'toggle' });
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  const [dupPhone, setDupPhone] = useState('');
  const [dupLoading, setDupLoading] = useState(false);
  const [duplicates, setDuplicates] = useState([]);
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeReason, setMergeReason] = useState('Duplicate customer merge');
  const [mergePreview, setMergePreview] = useState(null);
  const [merging, setMerging] = useState(false);

  const loadDuplicates = useCallback(async (phoneOverride) => {
    setDupLoading(true);
    setMergePreview(null);
    try {
      const q = (phoneOverride ?? dupPhone).trim();
      const qs = q ? `?phone=${encodeURIComponent(q)}` : '';
      const res = await getV1(`/api/v1/crm/customers/duplicates${qs}`);
      setDuplicates(Array.isArray(res?.duplicates) ? res.duplicates : []);
    } catch (err) {
      toast.error(err?.message || 'Failed to check duplicate customers.');
    } finally {
      setDupLoading(false);
    }
  }, [dupPhone, toast]);

  const executeMerge = async (dryRun) => {
    if (!mergeSourceId || !mergeTargetId) {
      toast.error('Select both source (to merge away) and target (to keep) customers.');
      return;
    }
    if (mergeSourceId === mergeTargetId) {
      toast.error('Source and target customer must be different.');
      return;
    }
    setMerging(true);
    try {
      const res = await getV1('/api/v1/crm/customers/merge', {
        method: 'POST',
        body: {
          sourceCustomerId: mergeSourceId,
          targetCustomerId: mergeTargetId,
          reason: mergeReason.trim() || 'Duplicate customer merge',
          dryRun,
        },
      });
      if (dryRun) {
        setMergePreview(res);
        toast.info('Dry-run merge preview ready.');
      } else {
        toast.success('Duplicate customer merged cleanly.');
        setDuplicatesOpen(false);
        setMergePreview(null);
        setMergeSourceId('');
        setMergeTargetId('');
        loadDirectory(true);
      }
    } catch (err) {
      toast.error(err?.message || 'Customer merge failed.');
    } finally {
      setMerging(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, statusFilter, buFilter, cityFilter, relationshipFilter, pageSize, sortBy, sortDir]);

  const loadDirectory = useCallback(async (forceRefresh = false) => {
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
      if (buFilter) sp.set('businessUnitId', buFilter);
      if (cityFilter) sp.set('cityId', cityFilter);
      if (relationshipFilter !== 'all') sp.set('relationship', relationshipFilter);

      const data = await getV1(`/api/v1/crm/customers?${sp.toString()}`);
      const list = Array.isArray(data) ? data : (Array.isArray(data?.customers) ? data.customers : null);
      if (!list) {
        throw new Error(data?.error || 'Failed to load customers.');
      }
      setCustomers(list);
      if (data?.pagination) {
        setPagination(data.pagination);
      } else {
        setPagination({ page, limit: pageSize, total: list.length, totalPages: 1, hasNext: false, hasPrev: page > 1 });
      }
      setSummary(data?.summary || null);
      return list;
    } catch (err) {
      setError(err.message || 'Unable to load customer directory.');
      return [];
    } finally {
      setLoading(false);
    }
  }, [canRead, page, pageSize, sortBy, sortDir, debouncedSearch, statusFilter, buFilter, cityFilter, relationshipFilter]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  // Load org filters when authorized
  useEffect(() => {
    if (!canRead) return;
    let cancelled = false;
    Promise.all([
      getV1('/api/v1/org/business-units').catch(() => ({ businessUnits: [] })),
      getV1('/api/v1/org/cities').catch(() => ({ cities: [] })),
    ]).then(([buRes, cityRes]) => {
      if (cancelled) return;
      setBusinessUnits(Array.isArray(buRes?.businessUnits) ? buRes.businessUnits : (Array.isArray(buRes?.items) ? buRes.items : []));
      setCities(Array.isArray(cityRes?.cities) ? cityRes.cities : (Array.isArray(cityRes?.items) ? cityRes.items : []));
    });
    return () => { cancelled = true; };
  }, [canRead]);

  const filteredCustomers = customers;

  // Sync profileCustomer summary object whenever customers list reloads
  useEffect(() => {
    if (!profileCustomer?.id) return;
    const latest = customers.find((c) => String(c.id) === String(profileCustomer.id));
    if (latest && latest !== profileCustomer) {
      setProfileCustomer(latest);
    }
  }, [customers, profileCustomer]);

  const kpis = useMemo(() => {
    if (summary) {
      return {
        total: Number(summary.total || 0),
        activeCount: Number(summary.activeCount || 0),
        totalAssets: Number(summary.totalAssets || 0),
        activeContracts: Number(summary.activeContracts || 0),
      };
    }
    const total = customers.length;
    const activeCount = customers.filter((c) => c.isActive !== false && String(c.status || '').toLowerCase() !== 'inactive').length;
    const totalAssets = customers.reduce((sum, c) => {
      const count = c.assetCount ?? ((c.vehicleCount || 0) + (c.solarCount || 0));
      return sum + Number(count || 0);
    }, 0);
    const activeContracts = customers.filter((c) => Number(c.activeContractsCount || 0) > 0).length;
    return { total, activeCount, totalAssets, activeContracts };
  }, [customers, summary]);

  const handleSavedCustomer = async (savedId, { mode, customerName }) => {
    setFormDialog({ open: false, mode: 'create', customer: null });
    toast.success(mode === 'edit' ? `Updated ${customerName}` : `Created customer ${customerName}`);
    const freshList = await loadDirectory(true);
    if (savedId) {
      const match = Array.isArray(freshList)
        ? freshList.find((c) => String(c.id) === String(savedId))
        : null;
      setProfileCustomer(match || { id: savedId, customerName });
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
    await loadDirectory(true);
  };

  const columns = [
    {
      key: 'name',
      label: 'Customer',
      sortValue: (c) => String(c.customerName || c.name || '').toLowerCase(),
      render: (c) => (
        <div className="min-w-0 max-w-[200px]">
          <div className="font-semibold text-slate-900 truncate">{c.customerName || c.name}</div>
          <div className="text-[11px] text-slate-500 font-mono truncate">
            {c.customerCode || c.id?.slice(0, 8)}
            {c.nameHi ? ` · ${c.nameHi}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'phone',
      label: 'Mobile',
      sortValue: (c) => String(c.customerNumber || c.phone || ''),
      render: (c) => (
        <span className="text-slate-800 font-medium whitespace-nowrap">{c.customerNumber || c.phone || '—'}</span>
      ),
    },
    {
      key: 'location',
      label: 'City / Location',
      headerClassName: 'hidden md:table-cell',
      cellClassName: 'hidden md:table-cell',
      sortValue: (c) => String(c.cityName || c.address || '').toLowerCase(),
      render: (c) => (
        <div className="max-w-[180px]">
          <div className="text-xs font-medium text-slate-800 truncate">
            {c.cityName || c.businessUnitName || 'Default'}
          </div>
          <div className="text-[11px] text-slate-500 truncate">{c.address || 'No primary address'}</div>
        </div>
      ),
    },
    {
      key: 'assets',
      label: 'Assets',
      sortValue: (c) => Number(c.assetCount ?? ((c.vehicleCount || 0) + (c.solarCount || 0))),
      render: (c) => {
        const v = Number(c.vehicleCount ?? (Array.isArray(c.vehicles) ? c.vehicles.length : 0));
        const s = Number(c.solarCount ?? (Array.isArray(c.solarInstallations) ? c.solarInstallations.length : 0));
        if (v === 0 && s === 0) return <span className="text-xs text-slate-400">None</span>;
        return (
          <div className="text-xs text-slate-700 whitespace-nowrap">
            {v > 0 && <div>{v} {v === 1 ? 'Vehicle' : 'Vehicles'}</div>}
            {s > 0 && <div>{s} Solar</div>}
          </div>
        );
      },
    },
    {
      key: 'contracts',
      label: 'Contracts',
      headerClassName: 'hidden lg:table-cell',
      cellClassName: 'hidden lg:table-cell',
      sortValue: (c) => Number(c.activeContractsCount || 0),
      render: (c) => {
        const activeContracts = Number(c.activeContractsCount || 0);
        const activeBookings = Number(c.activeBookingsCount || 0);
        if (activeContracts > 0) {
          return <StatusBadge label={`${activeContracts} Contract${activeContracts > 1 ? 's' : ''}`} tone="info" />;
        }
        if (activeBookings > 0) {
          return <StatusBadge label={`${activeBookings} Booking${activeBookings > 1 ? 's' : ''}`} tone="neutral" />;
        }
        return <span className="text-xs text-slate-400">Profile Only</span>;
      },
    },
    {
      key: 'status',
      label: 'Status',
      sortValue: (c) => (c.isActive !== false && String(c.status || '').toLowerCase() !== 'inactive' ? 'active' : 'inactive'),
      render: (c) => {
        const active = c.isActive !== false && String(c.status || '').toLowerCase() !== 'inactive';
        return <StatusBadge label={active ? 'Active' : 'Inactive'} tone={active ? 'success' : 'danger'} dot />;
      },
    },
    {
      key: 'lastServiceDate',
      label: 'Last Service',
      headerClassName: 'hidden xl:table-cell',
      cellClassName: 'hidden xl:table-cell',
      sortValue: (c) => String(c.lastServiceDate || ''),
      render: (c) => <span className="text-xs text-slate-600 whitespace-nowrap">{fmtShortDate(c.lastServiceDate)}</span>,
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (c) => (
        <div className="flex items-center gap-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
          <Button
            size="sm"
            variant="ghost"
            icon="visibility"
            aria-label={`View profile for ${c.customerName || c.name}`}
            onClick={() => setProfileCustomer(c)}
          >
            View
          </Button>
          {canWrite && (
            <>
              <Button
                size="sm"
                variant="secondary"
                icon="edit"
                aria-label={`Edit ${c.customerName || c.name}`}
                onClick={() => setFormDialog({ open: true, mode: 'edit', customer: c })}
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon="inventory_2"
                aria-label={`Archive or toggle status for ${c.customerName || c.name}`}
                onClick={() => setArchiveDialog({ open: true, customer: c, mode: 'toggle' })}
              />
            </>
          )}
        </div>
      ),
    },
  ];

  if (!canRead) {
    return (
      <Card
        title="Customer Directory"
        subtitle="Permission Required"
      >
        <div className="py-10 text-center space-y-2">
          <span className="material-symbols-outlined text-4xl text-amber-500">lock</span>
          <h3 className="text-base font-semibold text-slate-900">Access Restricted</h3>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Your current role does not include Customer Directory access. Use Bookings or Operations instead.
          </p>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="secondary"
          icon="refresh"
          onClick={() => loadDirectory(true)}
          loading={loading}
        >
          Refresh
        </Button>
        {canMerge && (
          <Button
            variant="secondary"
            icon="merge_type"
            onClick={() => {
              setDuplicatesOpen(true);
              loadDuplicates('');
            }}
          >
            Duplicates &amp; Merge
          </Button>
        )}
        {canWrite && (
          <Button
            variant="primary"
            icon="person_add"
            onClick={() => setFormDialog({ open: true, mode: 'create', customer: null })}
          >
            Add Customer
          </Button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Total Customers" value={kpis.total} icon="groups" tone="blue" />
        <KpiCard label="Active Profiles" value={kpis.activeCount} icon="verified_user" tone="emerald" />
        <KpiCard label="Registered Assets" value={kpis.totalAssets} icon="directions_car" tone="cyan" hint="Vehicles & Solar sites" />
        <KpiCard label="Customers with Contracts" value={kpis.activeContracts} icon="assignment" tone="amber" />
      </div>

      {/* Directory Filters */}
      <Card padding="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <Input
            label="Search Directory"
            leadingIcon="search"
            placeholder="Name, phone, ID, or vehicle reg..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="lg:col-span-2"
          />
          <Select
            label="Customer Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="inactive">Inactive / Archived</option>
          </Select>
          <Select
            label="Business Unit"
            value={buFilter}
            onChange={(e) => {
              setBuFilter(e.target.value);
              setCityFilter('');
            }}
          >
            <option value="">All Authorized BUs</option>
            {businessUnits.map((bu) => (
              <option key={bu.id} value={bu.id}>{bu.name}</option>
            ))}
          </Select>
          <Select
            label="City / Relationship"
            value={cityFilter ? `city:${cityFilter}` : `rel:${relationshipFilter}`}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith('city:')) {
                setCityFilter(v.slice(5));
                setRelationshipFilter('all');
              } else {
                setCityFilter('');
                setRelationshipFilter(v.slice(4));
              }
            }}
          >
            <optgroup label="Service Relationship">
              <option value="rel:all">All Relationships</option>
              <option value="rel:with_contracts">With Active Contracts</option>
              <option value="rel:with_vehicles">With Registered Vehicles</option>
              <option value="rel:with_solar">With Solar Installations</option>
              <option value="rel:no_active_services">Profile Only (No Active Service)</option>
            </optgroup>
            {cities.length > 0 && (
              <optgroup label="Filter by City">
                {cities
                  .filter((c) => !buFilter || String(c.business_unit_id) === String(buFilter))
                  .map((c) => (
                    <option key={c.id} value={`city:${c.id}`}>City: {c.name}</option>
                  ))}
              </optgroup>
            )}
          </Select>
        </div>
      </Card>

      {/* Customer Directory Table */}
      <Card padding="p-0">
        <DataTable
          columns={columns}
          rows={filteredCustomers}
          keyField="id"
          loading={loading}
          error={error}
          onRetry={() => loadDirectory(true)}
          hidePagination
          emptyTitle="No matching customers"
          emptyDescription="Try clearing filters or click Add Customer to register a new profile."
          onRowClick={(row) => setProfileCustomer(row)}
          ariaLabel="Customer Directory"
        />
      </Card>

      {/* Server-side Pagination Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
        <div className="flex items-center gap-3">
          <span>
            Showing page <strong className="text-slate-900">{pagination.page}</strong> of{' '}
            <strong className="text-slate-900">{Math.max(1, pagination.totalPages || 1)}</strong> ·{' '}
            <strong className="text-slate-900">{pagination.total}</strong> total customer(s)
          </span>
          <select
            aria-label="Customers per page"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800"
          >
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
          </select>
          <select
            aria-label="Sort customers"
            value={`${sortBy}:${sortDir}`}
            onChange={(e) => {
              const [sb, sd] = e.target.value.split(':');
              setSortBy(sb);
              setSortDir(sd);
            }}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800"
          >
            <option value="created_at:desc">Newest First</option>
            <option value="created_at:asc">Oldest First</option>
            <option value="name:asc">Name (A–Z)</option>
            <option value="name:desc">Name (Z–A)</option>
            <option value="customer_code:asc">Customer ID (Asc)</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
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

      {/* Add / Edit Customer Form */}
      <CustomerFormDialog
        open={formDialog.open}
        mode={formDialog.mode}
        initialCustomer={formDialog.customer}
        onClose={() => setFormDialog({ open: false, mode: 'create', customer: null })}
        onSaved={handleSavedCustomer}
      />

      {/* Customer 360 Profile Drawer */}
      <CustomerProfileDrawer
        open={Boolean(profileCustomer)}
        customerSummary={profileCustomer}
        canWrite={canWrite}
        canDeleteAsset={canDeleteAsset}
        canViewFinance={canViewFinance}
        canViewContracts={canViewContracts}
        onClose={() => setProfileCustomer(null)}
        onEditCustomer={(cust) => setFormDialog({ open: true, mode: 'edit', customer: cust })}
        onArchiveCustomer={(cust) => setArchiveDialog({ open: true, customer: cust, mode: 'toggle' })}
        onProfileMutated={() => loadDirectory(true)}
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

      {/* Duplicate Customer Detection & Merge Dialog */}
      <Dialog
        open={duplicatesOpen}
        onClose={() => setDuplicatesOpen(false)}
        title="Duplicate Customer Detection & Merge"
        subtitle="Find matching records and combine their history into one primary customer profile"
      >
        <div className="space-y-4">
          <div className="flex items-end gap-2">
            <Input
              label="Filter by Phone (optional)"
              placeholder="e.g. 9876543210"
              value={dupPhone}
              onChange={(e) => setDupPhone(e.target.value)}
              className="flex-1"
            />
            <Button variant="secondary" icon="search" loading={dupLoading} onClick={() => loadDuplicates()}>
              Scan
            </Button>
          </div>

          <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
            {dupLoading ? (
              <div className="p-4 text-xs text-slate-500">Scanning for duplicate customers...</div>
            ) : duplicates.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">No duplicate customer records detected.</div>
            ) : (
              duplicates.map((d) => (
                <div key={d.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{d.name || d.customer_name}</div>
                    <div className="text-slate-500">{d.phone} · {d.customer_code || d.id}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => setMergeSourceId(d.id)}>
                      Set Source
                    </Button>
                    <Button size="sm" variant="tonal" onClick={() => setMergeTargetId(d.id)}>
                      Set Target
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select label="Source Customer (will be merged & archived)" value={mergeSourceId} onChange={(e) => setMergeSourceId(e.target.value)}>
              <option value="">Select source...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name || c.customerName} ({c.phone})
                </option>
              ))}
            </Select>
            <Select label="Target Customer (kept primary)" value={mergeTargetId} onChange={(e) => setMergeTargetId(e.target.value)}>
              <option value="">Select target...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name || c.customerName} ({c.phone})
                </option>
              ))}
            </Select>
          </div>

          <Input
            label="Audit Reason"
            value={mergeReason}
            onChange={(e) => setMergeReason(e.target.value)}
            placeholder="Reason for merging duplicate records..."
          />

          {mergePreview && (
            <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-1.5">
              <div className="font-semibold">Merge Preview Ready</div>
              <div className="text-sky-800">
                Records from the source profile will be transferred to the target profile and the source will be archived.
                {mergePreview.movedCounts && typeof mergePreview.movedCounts === 'object' ? (
                  <div className="mt-1 flex flex-wrap gap-2">
                    {Object.entries(mergePreview.movedCounts).map(([k, v]) => (
                      <span key={k} className="px-2 py-0.5 rounded bg-white border border-sky-200">
                        {k.replace(/_/g, ' ')}: <strong>{String(v)}</strong>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setDuplicatesOpen(false)}>Close</Button>
            <Button variant="tonal" loading={merging} onClick={() => executeMerge(true)}>
              Preview Merge
            </Button>
            <Button variant="primary" loading={merging} onClick={() => executeMerge(false)}>
              Confirm Merge
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
