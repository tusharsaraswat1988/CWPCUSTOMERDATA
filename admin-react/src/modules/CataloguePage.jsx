import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { restRequest, formatCurrency } from '../lib/apiClient';
import { useCitiesQuery } from '../lib/referenceQueries';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  DatePicker,
  Dialog,
  Input,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  statusToneFor,
  useToast,
} from '../components/ui';

function formatDurationLabel(mins) {
  const n = Number(mins);
  if (!Number.isFinite(n) || n <= 0) return 'Not Configured';
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} hr${h > 1 ? 's' : ''}`;
  return `${h} hr${h > 1 ? 's' : ''} ${m} min`;
}

const SKILL_OPTIONS = [
  { value: 'car_wash', label: 'Car Wash' },
  { value: 'dcc', label: 'Daily Car Cleaning' },
  { value: 'solar', label: 'Solar Cleaning' },
  { value: 'detailing', label: 'Detailing' },
];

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
  const [svcForm, setSvcForm] = useState({
    id: '',
    name: '',
    category: 'car_wash',
    price5Seater: '',
    price5PlusSeater: '',
    sortOrder: '0',
    status: 'active',
    description: '',
    durationMinutes: '',
    bufferBeforeMinutes: '0',
    bufferAfterMinutes: '0',
    requiredTeamSize: '',
    requiredSkills: [],
  });
  const [svcFormError, setSvcFormError] = useState('');

  // Addon dialog state
  const [addonOpen, setAddonOpen] = useState(false);
  const [addonForm, setAddonForm] = useState({ id: '', name: '', price: '', defaultQuantity: '1', status: 'active' });
  const [retireConfirm, setRetireConfirm] = useState(null); // { kind: 'service'|'addon', id, name }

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
    queryFn: () => restRequest('/api/v1/catalogue/services?includeInactive=true'),
    staleTime: 60_000,
  });

  const addonsQuery = useQuery({
    queryKey: ['addons'],
    queryFn: () => restRequest('/api/v1/catalogue/addons'),
    staleTime: 60_000,
  });

  const citiesQuery = useCitiesQuery();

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
        rows.push({
          ...v,
          service_name: s.name,
          service_category: s.category,
          service_id: s.id,
          duration_minutes: v.duration_minutes ?? s.duration_minutes ?? null,
        });
      }
    }
    return rows;
  }, [serviceVersionsQuery.data]);

  const flattenedAddonVersions = useMemo(() => {
    const list = addonVersionsQuery.data?.addons || [];
    const rows = [];
    for (const a of list) {
      for (const v of Array.isArray(a.versions) ? a.versions : []) {
        rows.push({
          ...v,
          addon_name: a.name,
          addon_id: a.id,
          duration_minutes: v.duration_minutes ?? a.duration_minutes ?? null,
        });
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
    mutationFn: (payload) => restRequest('/api/v1/catalogue/services/upsert', { method: 'POST', body: { service: payload } }),
    onSuccess: () => {
      toast.success('Service saved.');
      setSvcOpen(false);
      queryClient.invalidateQueries({ queryKey: ['services'] });
      queryClient.invalidateQueries({ queryKey: ['packages'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save service.'),
  });

  const retireServiceMutation = useMutation({
    mutationFn: (id) => restRequest(`/api/v1/catalogue/services/${encodeURIComponent(id)}/archive`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Service retired.');
      queryClient.invalidateQueries({ queryKey: ['services'] });
      queryClient.invalidateQueries({ queryKey: ['packages'] });
    },
    onError: (err) => toast.error(err.message || 'Could not retire service.'),
  });

  const saveAddonMutation = useMutation({
    mutationFn: (payload) => restRequest('/api/v1/catalogue/addons/upsert', { method: 'POST', body: { addon: payload } }),
    onSuccess: () => {
      toast.success('Add-on saved.');
      setAddonOpen(false);
      queryClient.invalidateQueries({ queryKey: ['addons'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save add-on.'),
  });

  const retireAddonMutation = useMutation({
    mutationFn: (id) => restRequest(`/api/v1/catalogue/addons/${encodeURIComponent(id)}/archive`, { method: 'POST', body: {} }),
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
      key: 'duration',
      label: 'Duration',
      render: (r) => {
        const dur = r.duration_minutes;
        if (dur != null && Number(dur) > 0) {
          return (
            <div className="text-xs">
              <span className="font-medium text-slate-900 tabular-nums">{formatDurationLabel(dur)}</span>
              <span className="ml-1 text-slate-400">({dur}m)</span>
            </div>
          );
        }
        return <StatusBadge label="Not Configured" tone="amber" />;
      },
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        const st = r.is_active === false ? 'inactive' : 'active';
        return <StatusBadge label={st} tone={statusToneFor(st)} dot />;
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) => {
        if (!canManageCatalogue) return null;
        const isActive = r.is_active !== false;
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
                  durationMinutes: r.duration_minutes != null ? String(r.duration_minutes) : '',
                  bufferBeforeMinutes: String(r.buffer_before_minutes ?? 0),
                  bufferAfterMinutes: String(r.buffer_after_minutes ?? 0),
                  requiredTeamSize: r.required_team_size != null ? String(r.required_team_size) : '',
                  requiredSkills: Array.isArray(r.required_skills) ? r.required_skills : [],
                });
                setSvcFormError('');
                setSvcOpen(true);
              }}
            />
            {isActive ? (
              <Button
                variant="ghost"
                size="sm"
                icon="archive"
                aria-label={`Retire ${r.name}`}
                onClick={() => setRetireConfirm({ kind: 'service', id: r.id, name: r.name })}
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
      key: 'duration',
      label: 'Duration',
      render: (r) => {
        const dur = r.duration_minutes;
        if (dur != null && Number(dur) > 0) {
          return (
            <div className="text-xs">
              <span className="font-medium text-slate-900 tabular-nums">{formatDurationLabel(dur)}</span>
              <span className="ml-1 text-slate-400">({dur}m)</span>
            </div>
          );
        }
        return <StatusBadge label="Not Configured" tone="amber" />;
      },
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        const st = r.is_active === false ? 'inactive' : 'active';
        return <StatusBadge label={st} tone={statusToneFor(st)} dot />;
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) => {
        if (!canManageCatalogue) return null;
        const isActive = r.is_active !== false;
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
                onClick={() => setRetireConfirm({ kind: 'addon', id: r.id, name: r.name })}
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
          {r.effective_from ? formatIstDateDisplay(r.effective_from, { compact: true }) : 'Immediate'} → {r.effective_to ? formatIstDateDisplay(r.effective_to, { compact: true }) : 'Open'}
        </span>
      ),
    },
    {
      key: 'duration',
      label: 'Duration',
      render: (r) => {
        const dur = r.duration_minutes;
        if (dur != null && Number(dur) > 0) {
          return (
            <div className="text-xs">
              <span className="font-medium text-slate-900 tabular-nums">{formatDurationLabel(dur)}</span>
              <span className="ml-1 text-slate-400">({dur}m)</span>
            </div>
          );
        }
        return <StatusBadge label="Not Configured" tone="amber" />;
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
      key: 'duration',
      label: 'Duration',
      render: (r) => {
        const dur = r.duration_minutes;
        if (dur != null && Number(dur) > 0) {
          return (
            <div className="text-xs">
              <span className="font-medium text-slate-900 tabular-nums">{formatDurationLabel(dur)}</span>
              <span className="ml-1 text-slate-400">({dur}m)</span>
            </div>
          );
        }
        return <StatusBadge label="Not Configured" tone="amber" />;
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
                setSvcForm({
                  id: '',
                  name: '',
                  category: 'car_wash',
                  price5Seater: '',
                  price5PlusSeater: '',
                  sortOrder: '0',
                  status: 'active',
                  description: '',
                  durationMinutes: '',
                  bufferBeforeMinutes: '0',
                  bufferAfterMinutes: '0',
                  requiredTeamSize: '',
                  requiredSkills: [],
                });
                setSvcFormError('');
                setSvcOpen(true);
              } else if (activeTab === 'addons') {
                setAddonForm({ id: '', name: '', price: '', defaultQuantity: '1', status: 'active' });
                setAddonOpen(true);
              } else if (activeTab === 'svc_versions') {
                setSvcVerForm({
                  serviceId: '',
                  versionNumber: '1',
                  allCities: true,
                  cityId: cities[0]?.id || '',
                  effectiveFrom: '',
                  effectiveTo: '',
                  price5Seater: '',
                  price5PlusSeater: '',
                  serviceModel: 'one_time',
                });
                setSvcVerOpen(true);
              } else {
                setAddonVerForm({
                  addonId: '',
                  versionNumber: '1',
                  allCities: true,
                  cityId: cities[0]?.id || '',
                  minQty: '1',
                  maxQty: '10',
                  price: '',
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
        <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/60 text-xs text-slate-600">
          {activeTab === 'services'
            ? 'Current live setup: Master service definitions, base 5/5+ seater pricing, and duration currently used across bookings, packages, and contracts.'
            : activeTab === 'addons'
              ? 'Current live setup: Master add-on definitions and base prices currently used across bookings and packages.'
              : activeTab === 'svc_versions'
                ? 'For new city launches & scheduled rate changes (Services only): Create city- or effective-date-specific pricing snapshots for main services without affecting existing contracts.'
                : 'For new city launches & scheduled rate changes (Add-ons only): Create city- or effective-date-specific pricing snapshots for add-ons without affecting existing contracts.'}
        </div>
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
            setSvcFormError('');
            const isActive = svcForm.status === 'active';
            const rawDur = String(svcForm.durationMinutes ?? '').trim();
            if (isActive && !rawDur) {
              setSvcFormError('Default Duration is required for active schedulable services.');
              return;
            }
            if (rawDur && (!/^\d+$/.test(rawDur) || Number(rawDur) <= 0 || Number(rawDur) > 1440)) {
              setSvcFormError('Default Duration must be a whole number between 1 and 1440 minutes.');
              return;
            }
            const rawBufBefore = String(svcForm.bufferBeforeMinutes ?? '0').trim() || '0';
            const rawBufAfter = String(svcForm.bufferAfterMinutes ?? '0').trim() || '0';
            if (!/^\d+$/.test(rawBufBefore) || Number(rawBufBefore) < 0 || Number(rawBufBefore) > 240) {
              setSvcFormError('Buffer Before must be a whole number between 0 and 240 minutes.');
              return;
            }
            if (!/^\d+$/.test(rawBufAfter) || Number(rawBufAfter) < 0 || Number(rawBufAfter) > 240) {
              setSvcFormError('Buffer After must be a whole number between 0 and 240 minutes.');
              return;
            }
            const rawTeam = String(svcForm.requiredTeamSize ?? '').trim();
            if (rawTeam && (!/^\d+$/.test(rawTeam) || Number(rawTeam) <= 0 || Number(rawTeam) > 20)) {
              setSvcFormError('Required Team Size must be a whole number between 1 and 20.');
              return;
            }

            const isSolar = svcForm.category === 'solar';
            saveServiceMutation.mutate({
              id: svcForm.id || undefined,
              name: svcForm.name.trim(),
              category: svcForm.category,
              price_5_seater: !isSolar && svcForm.price5Seater !== '' ? Number(svcForm.price5Seater) : null,
              price_5_plus_seater: !isSolar && svcForm.price5PlusSeater !== '' ? Number(svcForm.price5PlusSeater) : null,
              sort_order: Number(svcForm.sortOrder || 0),
              is_active: isActive,
              description: svcForm.description.trim(),
              duration_minutes: rawDur ? Number(rawDur) : null,
              buffer_before_minutes: Number(rawBufBefore),
              buffer_after_minutes: Number(rawBufAfter),
              required_team_size: rawTeam ? Number(rawTeam) : null,
              required_skills: svcForm.requiredSkills || [],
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
            disabled={svcForm.category === 'solar'}
            onChange={(e) => {
              const nextCat = e.target.value;
              setSvcForm((s) => ({
                ...s,
                category: nextCat,
              }));
            }}
            options={[
              { value: 'car_wash', label: 'Car Washing (car_wash)' },
              { value: 'dcc', label: 'Daily Car Cleaning (dcc)' },
              { value: 'detailing', label: 'Detailing (detailing)' },
              ...(svcForm.id && svcForm.category === 'solar' ? [{ value: 'solar', label: 'Solar Cleaning (solar)' }] : []),
            ]}
          />
          {!svcForm.id && (
            <p className="sm:col-span-2 text-xs text-slate-500">
              Looking for Solar Panel Cleaning? Create and manage Solar services in{' '}
              <Link href="/solar" className="text-sky-700 font-medium hover:underline">
                Solar Cleaning
              </Link>
              .
            </p>
          )}
          {svcForm.category === 'solar' ? (
            <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
              Solar services are priced dynamically via <strong>Solar Rate Card</strong> (Solar Cleaning → Solar Rate Card), not vehicle-seater rates.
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

          {/* Operational Settings */}
          <div className="sm:col-span-2 border-t border-slate-200 pt-4 mt-1 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Operational Settings
              </h4>
              {svcForm.durationMinutes && Number(svcForm.durationMinutes) > 0 ? (
                <StatusBadge label={`Estimated Service Duration: ${formatDurationLabel(svcForm.durationMinutes)}`} tone="green" />
              ) : (
                <StatusBadge label="Not Configured" tone="amber" />
              )}
            </div>

            {svcForm.status === 'active' && (!svcForm.durationMinutes || Number(svcForm.durationMinutes) <= 0) && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Active services require a configured Default Duration before they can be scheduled.
              </div>
            )}

            {svcFormError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {svcFormError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Default Duration (minutes)"
                type="number"
                min="1"
                max="1440"
                step="1"
                required={svcForm.status === 'active'}
                placeholder="e.g. 30"
                value={svcForm.durationMinutes}
                onChange={(e) => setSvcForm((s) => ({ ...s, durationMinutes: e.target.value }))}
              />
              <Input
                label="Required Team Size (optional)"
                type="number"
                min="1"
                max="20"
                step="1"
                placeholder="e.g. 1"
                value={svcForm.requiredTeamSize}
                onChange={(e) => setSvcForm((s) => ({ ...s, requiredTeamSize: e.target.value }))}
              />
              <Input
                label="Buffer Before (minutes)"
                type="number"
                min="0"
                max="240"
                step="1"
                value={svcForm.bufferBeforeMinutes}
                onChange={(e) => setSvcForm((s) => ({ ...s, bufferBeforeMinutes: e.target.value }))}
              />
              <Input
                label="Buffer After (minutes)"
                type="number"
                min="0"
                max="240"
                step="1"
                value={svcForm.bufferAfterMinutes}
                onChange={(e) => setSvcForm((s) => ({ ...s, bufferAfterMinutes: e.target.value }))}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Required Skills (optional)
              </label>
              <div className="flex flex-wrap gap-2">
                {SKILL_OPTIONS.map((sk) => {
                  const checked = (svcForm.requiredSkills || []).includes(sk.value);
                  return (
                    <label
                      key={sk.value}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs cursor-pointer transition-colors ${
                        checked ? 'border-blue-500 bg-blue-50 text-blue-700 font-medium' : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="rounded border-slate-300"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...(svcForm.requiredSkills || []), sk.value]
                            : (svcForm.requiredSkills || []).filter((v) => v !== sk.value);
                          setSvcForm((s) => ({ ...s, requiredSkills: next }));
                        }}
                      />
                      {sk.label}
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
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
          <DatePicker
            label="Effective From (IST)"
            value={svcVerForm.effectiveFrom}
            onChange={(val) => setSvcVerForm((s) => ({ ...s, effectiveFrom: val }))}
          />
          <DatePicker
            label="Effective To (IST)"
            value={svcVerForm.effectiveTo}
            minDate={svcVerForm.effectiveFrom}
            onChange={(val) => setSvcVerForm((s) => ({ ...s, effectiveTo: val }))}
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

      <Dialog
        open={Boolean(retireConfirm)}
        onClose={() => setRetireConfirm(null)}
        title={retireConfirm?.kind === 'addon' ? 'Retire Add-on?' : 'Retire Service?'}
        subtitle="Existing bookings and active contracts remain unaffected."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRetireConfirm(null)}>Cancel</Button>
            <Button
              variant="danger"
              loading={retireServiceMutation.isPending || retireAddonMutation.isPending}
              onClick={() => {
                if (!retireConfirm) return;
                if (retireConfirm.kind === 'addon') {
                  retireAddonMutation.mutate(retireConfirm.id, { onSettled: () => setRetireConfirm(null) });
                } else {
                  retireServiceMutation.mutate(retireConfirm.id, { onSettled: () => setRetireConfirm(null) });
                }
              }}
            >
              Retire
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-700">
          Are you sure you want to retire <strong>{retireConfirm?.name}</strong>? New bookings will no longer offer it.
        </p>
      </Dialog>
    </div>
  );
}
