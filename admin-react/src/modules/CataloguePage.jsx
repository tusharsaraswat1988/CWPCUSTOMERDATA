import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { postAction, restRequest, formatCurrency } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  statusToneFor,
  useToast,
} from '../components/ui';

export default function CataloguePage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { user, hasPermission } = useAuth();
  const canManageCatalogue = hasPermission('ops.bookings.manage');
  const canPublishCatalogue = hasPermission('*') || ['superadmin', 'business_unit_admin'].includes(String(user?.role || '').toLowerCase());

  const [activeTab, setActiveTab] = useState('services');
  const [search, setSearch] = useState('');

  // Service dialog state
  const [svcOpen, setSvcOpen] = useState(false);
  const [svcForm, setSvcForm] = useState({ id: '', name: '', category: 'car_wash', price5Seater: '', price5PlusSeater: '', sortOrder: '0', status: 'active', description: '' });

  // Addon dialog state
  const [addonOpen, setAddonOpen] = useState(false);
  const [addonForm, setAddonForm] = useState({ id: '', name: '', price: '', defaultQuantity: '1', status: 'active' });

  // Service Version Draft dialog state
  const [svcVerOpen, setSvcVerOpen] = useState(false);
  const [svcVerForm, setSvcVerForm] = useState({
    serviceId: '',
    versionNumber: '1',
    allCities: true,
    cityId: '',
    effectiveFrom: '',
    effectiveTo: '',
    price5Seater: '',
    price5PlusSeater: '',
    serviceModel: 'one_time',
  });

  // Addon Version Draft dialog state
  const [addonVerOpen, setAddonVerOpen] = useState(false);
  const [addonVerForm, setAddonVerForm] = useState({
    addonId: '',
    versionNumber: '1',
    allCities: true,
    cityId: '',
    minQty: '1',
    maxQty: '10',
    price: '',
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => postAction('getServices', { includeInactive: true }),
    staleTime: 60_000,
  });

  const addonsQuery = useQuery({
    queryKey: ['addons'],
    queryFn: () => postAction('getAddons', {}),
    staleTime: 60_000,
  });

  const citiesQuery = useQuery({
    queryKey: ['orgCities'],
    queryFn: () => restRequest('/api/v1/org/cities').catch(() => ({ cities: [] })),
    staleTime: 120_000,
  });

  const serviceVersionsQuery = useQuery({
    queryKey: ['catalogueServiceVersions'],
    queryFn: () => restRequest('/api/v1/catalogue/services').catch(() => ({ services: [] })),
    staleTime: 60_000,
  });

  const addonVersionsQuery = useQuery({
    queryKey: ['catalogueAddonVersions'],
    queryFn: () => restRequest('/api/v1/catalogue/addons').catch(() => ({ addons: [] })),
    staleTime: 60_000,
  });

  const services = servicesQuery.data?.services || servicesQuery.data?.data || [];
  const addons = addonsQuery.data?.addons || addonsQuery.data?.data || [];
  const cities = citiesQuery.data?.cities || citiesQuery.data?.data || [];

  const cityNameById = useMemo(() => {
    const m = new Map();
    for (const c of cities) m.set(String(c.id), c.name || c.city_code || String(c.id));
    return m;
  }, [cities]);

  const flattenedServiceVersions = useMemo(() => {
    const list = serviceVersionsQuery.data?.services || [];
    const rows = [];
    for (const s of list) {
      for (const v of Array.isArray(s.versions) ? s.versions : []) {
        rows.push({ ...v, service_name: s.name, service_category: s.category, service_id: s.id });
      }
    }
    return rows;
  }, [serviceVersionsQuery.data]);

  const flattenedAddonVersions = useMemo(() => {
    const list = addonVersionsQuery.data?.addons || [];
    const rows = [];
    for (const a of list) {
      for (const v of Array.isArray(a.versions) ? a.versions : []) {
        rows.push({ ...v, addon_name: a.name, addon_id: a.id });
      }
    }
    return rows;
  }, [addonVersionsQuery.data]);

  const filteredServices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return services;
    return services.filter((s) => `${s.name || ''} ${s.service_code || s.code || ''}`.toLowerCase().includes(q));
  }, [services, search]);

  const filteredAddons = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return addons;
    return addons.filter((a) => `${a.name || ''} ${a.code || a.addon_code || ''}`.toLowerCase().includes(q));
  }, [addons, search]);

  const saveServiceMutation = useMutation({
    mutationFn: (payload) => postAction('saveService', { service: payload }),
    onSuccess: () => {
      toast.success('Service saved.');
      setSvcOpen(false);
      queryClient.invalidateQueries({ queryKey: ['services'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save service.'),
  });

  const retireServiceMutation = useMutation({
    mutationFn: (id) => postAction('deleteService', { id }),
    onSuccess: () => {
      toast.success('Service retired.');
      queryClient.invalidateQueries({ queryKey: ['services'] });
    },
    onError: (err) => toast.error(err.message || 'Could not retire service.'),
  });

  const saveAddonMutation = useMutation({
    mutationFn: (payload) => postAction('saveAddon', { addon: payload }),
    onSuccess: () => {
      toast.success('Add-on saved.');
      setAddonOpen(false);
      queryClient.invalidateQueries({ queryKey: ['addons'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save add-on.'),
  });

  const retireAddonMutation = useMutation({
    mutationFn: (id) => postAction('deleteAddon', { id }),
    onSuccess: () => {
      toast.success('Add-on retired.');
      queryClient.invalidateQueries({ queryKey: ['addons'] });
    },
    onError: (err) => toast.error(err.message || 'Could not retire add-on.'),
  });

  const createServiceVersionMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/catalogue/services', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Draft service version created.');
      setSvcVerOpen(false);
      queryClient.invalidateQueries({ queryKey: ['catalogueServiceVersions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to create service version.'),
  });

  const publishServiceVersionMutation = useMutation({
    mutationFn: (versionId) => restRequest(`/api/v1/catalogue/services/${encodeURIComponent(versionId)}/publish`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Service version published.');
      queryClient.invalidateQueries({ queryKey: ['catalogueServiceVersions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to publish service version.'),
  });

  const createAddonVersionMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/catalogue/addons', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Draft add-on version created.');
      setAddonVerOpen(false);
      queryClient.invalidateQueries({ queryKey: ['catalogueAddonVersions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to create add-on version.'),
  });

  const publishAddonVersionMutation = useMutation({
    mutationFn: (versionId) => restRequest(`/api/v1/catalogue/addons/${encodeURIComponent(versionId)}/publish`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Add-on version published.');
      queryClient.invalidateQueries({ queryKey: ['catalogueAddonVersions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to publish add-on version.'),
  });

  const serviceColumns = [
    {
      key: 'name',
      label: 'Service',
      sortable: true,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name}</div>
          <div className="text-xs text-slate-500 font-mono">{r.service_code || r.code || '—'}</div>
        </div>
      ),
    },
    {
      key: 'service_category_id',
      label: 'Category',
      render: (r) => <span className="text-xs uppercase font-medium text-slate-700">{r.category || r.service_category_id || '—'}</span>,
    },
    {
      key: 'price_5_seater',
      label: 'Rates (5 / 5+ Seater)',
      sortable: true,
      render: (r) => {
        if ((r.category || r.service_category_id) === 'solar') {
          return <span className="text-xs font-medium text-amber-700">Panel-Tier</span>;
        }
        const p5 = r.price_5_seater ?? r.base_price ?? r.price;
        const p5p = r.price_5_plus_seater;
        if (p5 == null && p5p == null) return <span className="text-xs text-slate-400">Package-priced</span>;
        return (
          <div className="text-xs font-medium text-slate-800">
            <span>{p5 != null ? formatCurrency(p5) : '—'}</span>
            {p5p != null ? <span className="text-slate-500"> · 5+: {formatCurrency(p5p)}</span> : null}
          </div>
        );
      },
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        const st = r.is_active === false ? 'inactive' : (r.status || 'active');
        return <StatusBadge label={st} tone={statusToneFor(st)} dot />;
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) => {
        if (!canManageCatalogue) return null;
        const isActive = r.is_active !== false && r.status !== 'inactive';
        return (
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              icon="edit"
              aria-label={`Edit ${r.name}`}
              onClick={() => {
                setSvcForm({
                  id: r.id,
                  name: r.name || '',
                  category: r.category || r.service_category_id || 'car_wash',
                  price5Seater: r.price_5_seater ?? r.base_price ?? r.price ?? '',
                  price5PlusSeater: r.price_5_plus_seater ?? '',
                  sortOrder: String(r.sort_order ?? 0),
                  status: isActive ? 'active' : 'inactive',
                  description: r.description || '',
                });
                setSvcOpen(true);
              }}
            />
            {isActive ? (
              <Button
                variant="ghost"
                size="sm"
                icon="archive"
                aria-label={`Retire ${r.name}`}
                onClick={() => {
                  if (window.confirm(`Retire service "${r.name}"? Existing bookings remain intact.`)) {
                    retireServiceMutation.mutate(r.id);
                  }
                }}
              />
            ) : (
              <Button
                variant="ghost"
                size="sm"
                icon="unarchive"
                aria-label={`Activate ${r.name}`}
                onClick={() =>
                  saveServiceMutation.mutate({
                    id: r.id,
                    name: r.name,
                    category: r.category || r.service_category_id || 'car_wash',
                    price_5_seater: r.price_5_seater ?? null,
                    price_5_plus_seater: r.price_5_plus_seater ?? null,
                    sort_order: r.sort_order ?? 0,
                    is_active: true,
                    description: r.description || '',
                  })
                }
              />
            )}
          </div>
        );
      },
    },
  ];

  const addonColumns = [
    {
      key: 'name',
      label: 'Add-on',
      sortable: true,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name}</div>
          <div className="text-xs text-slate-500">Default qty: {r.default_quantity ?? r.defaultQuantity ?? 1}</div>
        </div>
      ),
    },
    {
      key: 'price',
      label: 'Price',
      sortable: true,
      render: (r) => formatCurrency(r.price ?? r.base_price ?? 0),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        const st = r.is_active === false ? 'inactive' : (r.status || 'active');
        return <StatusBadge label={st} tone={statusToneFor(st)} dot />;
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) => {
        if (!canManageCatalogue) return null;
        const isActive = r.is_active !== false && r.status !== 'inactive';
        return (
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              icon="edit"
              aria-label={`Edit ${r.name}`}
              onClick={() => {
                setAddonForm({
                  id: r.id,
                  name: r.name || '',
                  price: r.price ?? r.base_price ?? '',
                  defaultQuantity: String(r.default_quantity ?? r.defaultQuantity ?? 1),
                  status: isActive ? 'active' : 'inactive',
                });
                setAddonOpen(true);
              }}
            />
            {isActive ? (
              <Button
                variant="ghost"
                size="sm"
                icon="archive"
                aria-label={`Retire ${r.name}`}
                onClick={() => {
                  if (window.confirm(`Retire add-on "${r.name}"?`)) {
                    retireAddonMutation.mutate(r.id);
                  }
                }}
              />
            ) : (
              <Button
                variant="ghost"
                size="sm"
                icon="unarchive"
                aria-label={`Activate ${r.name}`}
                onClick={() =>
                  saveAddonMutation.mutate({
                    id: r.id,
                    name: r.name,
                    price: Number(r.price ?? 0),
                    default_quantity: Math.max(1, Number(r.default_quantity ?? 1)),
                    is_active: true,
                  })
                }
              />
            )}
          </div>
        );
      },
    },
  ];

  const serviceVersionColumns = [
    {
      key: 'service_name',
      label: 'Service',
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.service_name}</div>
          <div className="text-xs text-slate-500 uppercase">v{r.version_number || 1} · {r.service_category}</div>
        </div>
      ),
    },
    {
      key: 'all_cities',
      label: 'City Scope',
      render: (r) => {
        if (r.all_cities) return <span className="text-xs font-medium text-emerald-700">All Cities</span>;
        const names = (r.city_ids || []).map((cid) => cityNameById.get(String(cid)) || cid);
        return <span className="text-xs text-slate-700">{names.length ? names.join(', ') : 'Restricted'}</span>;
      },
    },
    {
      key: 'effective_from',
      label: 'Effective Window',
      render: (r) => (
        <span className="text-xs text-slate-600">
          {r.effective_from ? String(r.effective_from).slice(0, 10) : 'Immediate'} → {r.effective_to ? String(r.effective_to).slice(0, 10) : 'Open'}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <StatusBadge label={r.status || 'draft'} tone={statusToneFor(r.status || 'draft')} dot />,
    },
    {
      key: 'actions',
      label: '',
      render: (r) =>
        canPublishCatalogue && r.status === 'draft' ? (
          <div className="flex justify-end">
            <Button
              variant="tonal"
              size="sm"
              loading={publishServiceVersionMutation.isPending}
              onClick={() => publishServiceVersionMutation.mutate(r.id)}
            >
              Publish
            </Button>
          </div>
        ) : null,
    },
  ];

  const addonVersionColumns = [
    {
      key: 'addon_name',
      label: 'Add-on',
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.addon_name}</div>
          <div className="text-xs text-slate-500">v{r.version_number || 1} · Qty {r.min_qty ?? 1}–{r.max_qty ?? 10}</div>
        </div>
      ),
    },
    {
      key: 'all_cities',
      label: 'City Scope',
      render: (r) => {
        if (r.all_cities) return <span className="text-xs font-medium text-emerald-700">All Cities</span>;
        const names = (r.city_ids || []).map((cid) => cityNameById.get(String(cid)) || cid);
        return <span className="text-xs text-slate-700">{names.length ? names.join(', ') : 'Restricted'}</span>;
      },
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <StatusBadge label={r.status || 'draft'} tone={statusToneFor(r.status || 'draft')} dot />,
    },
    {
      key: 'actions',
      label: '',
      render: (r) =>
        canPublishCatalogue && r.status === 'draft' ? (
          <div className="flex justify-end">
            <Button
              variant="tonal"
              size="sm"
              loading={publishAddonVersionMutation.isPending}
              onClick={() => publishAddonVersionMutation.mutate(r.id)}
            >
              Publish
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          activeId={activeTab}
          onChange={setActiveTab}
          tabs={[
            { id: 'services', label: 'Services', icon: 'cleaning_services', badge: services.length },
            { id: 'addons', label: 'Add-ons', icon: 'extension', badge: addons.length },
            { id: 'svc_versions', label: 'Service Versions', icon: 'layers', badge: flattenedServiceVersions.length },
            { id: 'addon_versions', label: 'Add-on Versions', icon: 'tune', badge: flattenedAddonVersions.length },
          ]}
        />
        {canManageCatalogue && (
          <Button
            variant="primary"
            icon="add"
            onClick={() => {
              if (activeTab === 'services') {
                setSvcForm({ id: '', name: '', category: 'car_wash', price5Seater: '', price5PlusSeater: '', sortOrder: '0', status: 'active', description: '' });
                setSvcOpen(true);
              } else if (activeTab === 'addons') {
                setAddonForm({ id: '', name: '', price: '', defaultQuantity: '1', status: 'active' });
                setAddonOpen(true);
              } else if (activeTab === 'svc_versions') {
                const firstSvc = services[0];
                setSvcVerForm({
                  serviceId: firstSvc?.id || '',
                  versionNumber: '1',
                  allCities: true,
                  cityId: cities[0]?.id || '',
                  effectiveFrom: '',
                  effectiveTo: '',
                  price5Seater: firstSvc?.price_5_seater ?? '',
                  price5PlusSeater: firstSvc?.price_5_plus_seater ?? '',
                  serviceModel: firstSvc?.category === 'dcc' ? 'recurring' : firstSvc?.category === 'solar' ? 'site_quantity' : 'one_time',
                });
                setSvcVerOpen(true);
              } else {
                const firstAddon = addons[0];
                setAddonVerForm({
                  addonId: firstAddon?.id || '',
                  versionNumber: '1',
                  allCities: true,
                  cityId: cities[0]?.id || '',
                  minQty: '1',
                  maxQty: '10',
                  price: firstAddon?.price ?? '',
                });
                setAddonVerOpen(true);
              }
            }}
          >
            {activeTab === 'services'
              ? 'New Service'
              : activeTab === 'addons'
                ? 'New Add-on'
                : activeTab === 'svc_versions'
                  ? 'New Service Version'
                  : 'New Add-on Version'}
          </Button>
        )}
      </div>

      <Card padding="p-0">
        {(activeTab === 'services' || activeTab === 'addons') && (
          <div className="p-4 border-b border-slate-100">
            <Input
              placeholder={`Search ${activeTab}...`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              leadingIcon="search"
            />
          </div>
        )}

        {activeTab === 'services' && (
          <DataTable
            columns={serviceColumns}
            rows={filteredServices}
            loading={servicesQuery.isLoading}
            error={servicesQuery.error}
            onRetry={() => servicesQuery.refetch()}
            emptyTitle="No services found"
          />
        )}
        {activeTab === 'addons' && (
          <DataTable
            columns={addonColumns}
            rows={filteredAddons}
            loading={addonsQuery.isLoading}
            error={addonsQuery.error}
            onRetry={() => addonsQuery.refetch()}
            emptyTitle="No add-ons found"
          />
        )}
        {activeTab === 'svc_versions' && (
          <DataTable
            columns={serviceVersionColumns}
            rows={flattenedServiceVersions}
            loading={serviceVersionsQuery.isLoading}
            error={serviceVersionsQuery.error}
            onRetry={() => serviceVersionsQuery.refetch()}
            emptyTitle="No service versions created yet"
          />
        )}
        {activeTab === 'addon_versions' && (
          <DataTable
            columns={addonVersionColumns}
            rows={flattenedAddonVersions}
            loading={addonVersionsQuery.isLoading}
            error={addonVersionsQuery.error}
            onRetry={() => addonVersionsQuery.refetch()}
            emptyTitle="No add-on versions created yet"
          />
        )}
      </Card>

      {/* Service Dialog */}
      <Dialog
        open={svcOpen}
        onClose={() => setSvcOpen(false)}
        title={svcForm.id ? 'Edit Service' : 'New Service'}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSvcOpen(false)}>Cancel</Button>
            <Button type="submit" form="svc-form" variant="primary" loading={saveServiceMutation.isPending}>
              Save Service
            </Button>
          </>
        }
      >
        <form
          id="svc-form"
          onSubmit={(e) => {
            e.preventDefault();
            const isSolar = svcForm.category === 'solar';
            saveServiceMutation.mutate({
              id: svcForm.id || undefined,
              name: svcForm.name.trim(),
              category: svcForm.category,
              price_5_seater: !isSolar && svcForm.price5Seater !== '' ? Number(svcForm.price5Seater) : null,
              price_5_plus_seater: !isSolar && svcForm.price5PlusSeater !== '' ? Number(svcForm.price5PlusSeater) : null,
              sort_order: Number(svcForm.sortOrder || 0),
              is_active: svcForm.status === 'active',
              description: svcForm.description.trim(),
            });
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <Input
            label="Service Name"
            required
            value={svcForm.name}
            onChange={(e) => setSvcForm((s) => ({ ...s, name: e.target.value }))}
          />
          <Select
            label="Category"
            value={svcForm.category}
            onChange={(e) => setSvcForm((s) => ({ ...s, category: e.target.value }))}
            options={[
              { value: 'car_wash', label: 'Car Washing (car_wash)' },
              { value: 'dcc', label: 'Daily Car Cleaning (dcc)' },
              { value: 'solar', label: 'Solar Cleaning (solar)' },
              { value: 'detailing', label: 'Detailing (detailing)' },
            ]}
          />
          {svcForm.category === 'solar' ? (
            <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
              Solar services are priced dynamically via <strong>Solar Pricing Tiers</strong> (Pricing & Packages → Solar Pricing Tiers), not vehicle-seater rates.
            </div>
          ) : (
            <>
              <Input
                label="5-Seater / Standard Price (INR)"
                type="number"
                min="0"
                value={svcForm.price5Seater}
                onChange={(e) => setSvcForm((s) => ({ ...s, price5Seater: e.target.value }))}
              />
              <Input
                label="5+ Seater Price (INR)"
                type="number"
                min="0"
                value={svcForm.price5PlusSeater}
                onChange={(e) => setSvcForm((s) => ({ ...s, price5PlusSeater: e.target.value }))}
              />
            </>
          )}
          <Select
            label="Status"
            value={svcForm.status}
            onChange={(e) => setSvcForm((s) => ({ ...s, status: e.target.value }))}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
          />
          <Input
            label="Sort Order"
            type="number"
            min="0"
            value={svcForm.sortOrder}
            onChange={(e) => setSvcForm((s) => ({ ...s, sortOrder: e.target.value }))}
          />
          <Textarea
            label="Description"
            className="sm:col-span-2"
            value={svcForm.description}
            onChange={(e) => setSvcForm((s) => ({ ...s, description: e.target.value }))}
          />
        </form>
      </Dialog>

      {/* Add-on Dialog */}
      <Dialog
        open={addonOpen}
        onClose={() => setAddonOpen(false)}
        title={addonForm.id ? 'Edit Add-on' : 'New Add-on'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddonOpen(false)}>Cancel</Button>
            <Button type="submit" form="addon-form" variant="primary" loading={saveAddonMutation.isPending}>
              Save Add-on
            </Button>
          </>
        }
      >
        <form
          id="addon-form"
          onSubmit={(e) => {
            e.preventDefault();
            saveAddonMutation.mutate({
              id: addonForm.id || undefined,
              name: addonForm.name.trim(),
              price: Number(addonForm.price || 0),
              default_quantity: Math.max(1, parseInt(addonForm.defaultQuantity || 1, 10)),
              is_active: addonForm.status === 'active',
            });
          }}
          className="space-y-4"
        >
          <Input
            label="Add-on Name"
            required
            value={addonForm.name}
            onChange={(e) => setAddonForm((s) => ({ ...s, name: e.target.value }))}
          />
          <Input
            label="Price (INR)"
            type="number"
            min="0"
            required
            value={addonForm.price}
            onChange={(e) => setAddonForm((s) => ({ ...s, price: e.target.value }))}
          />
          <Input
            label="Default Quantity"
            type="number"
            min="1"
            required
            value={addonForm.defaultQuantity}
            onChange={(e) => setAddonForm((s) => ({ ...s, defaultQuantity: e.target.value }))}
          />
          <Select
            label="Status"
            value={addonForm.status}
            onChange={(e) => setAddonForm((s) => ({ ...s, status: e.target.value }))}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
          />
        </form>
      </Dialog>

      {/* New Draft Service Version Dialog */}
      <Dialog
        open={svcVerOpen}
        onClose={() => setSvcVerOpen(false)}
        title="New Draft Service Version"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSvcVerOpen(false)}>Cancel</Button>
            <Button type="submit" form="svc-ver-form" variant="primary" loading={createServiceVersionMutation.isPending}>
              Create Draft
            </Button>
          </>
        }
      >
        <form
          id="svc-ver-form"
          onSubmit={(e) => {
            e.preventDefault();
            const existingMax = flattenedServiceVersions
              .filter((v) => String(v.service_id) === String(svcVerForm.serviceId))
              .reduce((max, v) => Math.max(max, Number(v.version_number || 0)), 0);
            const nextVer = Math.max(existingMax + 1, Number(svcVerForm.versionNumber || 1));
            createServiceVersionMutation.mutate({
              serviceId: svcVerForm.serviceId,
              versionNumber: nextVer,
              status: 'draft',
              allCities: svcVerForm.allCities,
              cityIds: !svcVerForm.allCities && svcVerForm.cityId ? [svcVerForm.cityId] : [],
              effectiveFrom: svcVerForm.effectiveFrom || null,
              effectiveTo: svcVerForm.effectiveTo || null,
              pricingJson: {
                price5Seater: svcVerForm.price5Seater !== '' ? Number(svcVerForm.price5Seater) : undefined,
                price5PlusSeater: svcVerForm.price5PlusSeater !== '' ? Number(svcVerForm.price5PlusSeater) : undefined,
              },
              configJson: { serviceModel: svcVerForm.serviceModel },
            });
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <Select
            label="Service"
            required
            className="sm:col-span-2"
            value={svcVerForm.serviceId}
            onChange={(e) => {
              const s = services.find((x) => String(x.id) === String(e.target.value));
              setSvcVerForm((prev) => ({
                ...prev,
                serviceId: e.target.value,
                price5Seater: s?.price_5_seater ?? '',
                price5PlusSeater: s?.price_5_plus_seater ?? '',
                serviceModel: s?.category === 'dcc' ? 'recurring' : s?.category === 'solar' ? 'site_quantity' : 'one_time',
              }));
            }}
            options={[
              { value: '', label: 'Select service...' },
              ...services.map((s) => ({ value: s.id, label: `${s.name} (${s.category})` })),
            ]}
          />
          <Input
            label="Version Number"
            type="number"
            min="1"
            required
            value={svcVerForm.versionNumber}
            onChange={(e) => setSvcVerForm((s) => ({ ...s, versionNumber: e.target.value }))}
          />
          <Select
            label="Fulfilment Model"
            value={svcVerForm.serviceModel}
            onChange={(e) => setSvcVerForm((s) => ({ ...s, serviceModel: e.target.value }))}
            options={[
              { value: 'one_time', label: 'One-Time / On-Demand' },
              { value: 'visit_credit', label: 'Visit Credit' },
              { value: 'recurring', label: 'Recurring (DCC)' },
              { value: 'site_quantity', label: 'Site Quantity (Solar)' },
            ]}
          />
          <Select
            label="City Scope"
            value={svcVerForm.allCities ? 'all' : 'city'}
            onChange={(e) => setSvcVerForm((s) => ({ ...s, allCities: e.target.value === 'all' }))}
            options={[
              { value: 'all', label: 'All Cities' },
              { value: 'city', label: 'Specific City' },
            ]}
          />
          {!svcVerForm.allCities && (
            <Select
              label="City"
              required
              value={svcVerForm.cityId}
              onChange={(e) => setSvcVerForm((s) => ({ ...s, cityId: e.target.value }))}
              options={[
                { value: '', label: 'Select city...' },
                ...cities.map((c) => ({ value: c.id, label: c.name || c.city_code })),
              ]}
            />
          )}
          <Input
            label="5-Seater Price (INR)"
            type="number"
            min="0"
            value={svcVerForm.price5Seater}
            onChange={(e) => setSvcVerForm((s) => ({ ...s, price5Seater: e.target.value }))}
          />
          <Input
            label="5+ Seater Price (INR)"
            type="number"
            min="0"
            value={svcVerForm.price5PlusSeater}
            onChange={(e) => setSvcVerForm((s) => ({ ...s, price5PlusSeater: e.target.value }))}
          />
          <Input
            label="Effective From"
            type="date"
            value={svcVerForm.effectiveFrom}
            onChange={(e) => setSvcVerForm((s) => ({ ...s, effectiveFrom: e.target.value }))}
          />
          <Input
            label="Effective To"
            type="date"
            value={svcVerForm.effectiveTo}
            onChange={(e) => setSvcVerForm((s) => ({ ...s, effectiveTo: e.target.value }))}
          />
        </form>
      </Dialog>

      {/* New Draft Add-on Version Dialog */}
      <Dialog
        open={addonVerOpen}
        onClose={() => setAddonVerOpen(false)}
        title="New Draft Add-on Version"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddonVerOpen(false)}>Cancel</Button>
            <Button type="submit" form="addon-ver-form" variant="primary" loading={createAddonVersionMutation.isPending}>
              Create Draft
            </Button>
          </>
        }
      >
        <form
          id="addon-ver-form"
          onSubmit={(e) => {
            e.preventDefault();
            const existingMax = flattenedAddonVersions
              .filter((v) => String(v.addon_id) === String(addonVerForm.addonId))
              .reduce((max, v) => Math.max(max, Number(v.version_number || 0)), 0);
            const nextVer = Math.max(existingMax + 1, Number(addonVerForm.versionNumber || 1));
            createAddonVersionMutation.mutate({
              addonId: addonVerForm.addonId,
              versionNumber: nextVer,
              status: 'draft',
              allCities: addonVerForm.allCities,
              cityIds: !addonVerForm.allCities && addonVerForm.cityId ? [addonVerForm.cityId] : [],
              minQty: Math.max(1, Number(addonVerForm.minQty || 1)),
              maxQty: Math.max(1, Number(addonVerForm.maxQty || 10)),
              pricingJson: { price: Number(addonVerForm.price || 0) },
            });
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <Select
            label="Add-on"
            required
            className="sm:col-span-2"
            value={addonVerForm.addonId}
            onChange={(e) => {
              const a = addons.find((x) => String(x.id) === String(e.target.value));
              setAddonVerForm((prev) => ({ ...prev, addonId: e.target.value, price: a?.price ?? '' }));
            }}
            options={[
              { value: '', label: 'Select add-on...' },
              ...addons.map((a) => ({ value: a.id, label: a.name })),
            ]}
          />
          <Input
            label="Version Number"
            type="number"
            min="1"
            required
            value={addonVerForm.versionNumber}
            onChange={(e) => setAddonVerForm((s) => ({ ...s, versionNumber: e.target.value }))}
          />
          <Input
            label="Price (INR)"
            type="number"
            min="0"
            required
            value={addonVerForm.price}
            onChange={(e) => setAddonVerForm((s) => ({ ...s, price: e.target.value }))}
          />
          <Input
            label="Min Qty"
            type="number"
            min="1"
            required
            value={addonVerForm.minQty}
            onChange={(e) => setAddonVerForm((s) => ({ ...s, minQty: e.target.value }))}
          />
          <Input
            label="Max Qty"
            type="number"
            min="1"
            required
            value={addonVerForm.maxQty}
            onChange={(e) => setAddonVerForm((s) => ({ ...s, maxQty: e.target.value }))}
          />
          <Select
            label="City Scope"
            value={addonVerForm.allCities ? 'all' : 'city'}
            onChange={(e) => setAddonVerForm((s) => ({ ...s, allCities: e.target.value === 'all' }))}
            options={[
              { value: 'all', label: 'All Cities' },
              { value: 'city', label: 'Specific City' },
            ]}
          />
          {!addonVerForm.allCities && (
            <Select
              label="City"
              required
              value={addonVerForm.cityId}
              onChange={(e) => setAddonVerForm((s) => ({ ...s, cityId: e.target.value }))}
              options={[
                { value: '', label: 'Select city...' },
                ...cities.map((c) => ({ value: c.id, label: c.name || c.city_code })),
              ]}
            />
          )}
        </form>
      </Dialog>
    </div>
  );
}
