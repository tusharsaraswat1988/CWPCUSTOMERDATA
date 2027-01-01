import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useSearch } from 'wouter';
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

const DCC_FREQUENCIES = [
  { value: 'daily', label: 'Daily' },
  { value: 'alternate', label: 'Alternate Days' },
];

const NON_DCC_FREQUENCIES = [
  { value: 'one_time', label: 'Credit Pack / On-Demand' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Bi-Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly (Every 3 Months)' },
  { value: 'semi_annual', label: 'Semi-Annual (Every 6 Months)' },
  { value: 'annual', label: 'Annual (Yearly)' },
];

function frequencyLabel(freq) {
  const all = [...DCC_FREQUENCIES, ...NON_DCC_FREQUENCIES];
  const found = all.find((f) => f.value === freq);
  return found ? found.label : (freq || 'On-Demand');
}

function defaultFreqForCategory(category) {
  return category === 'dcc' ? 'daily' : 'one_time';
}

function frequencyOptionsForCategory(category) {
  return category === 'dcc' ? DCC_FREQUENCIES : NON_DCC_FREQUENCIES;
}

const PERIODIC_CADENCE_DAYS = {
  weekly: 7,
  biweekly: 14,
  monthly: 30,
  quarterly: 90,
  semi_annual: 180,
  annual: 365,
};

function suggestedVisitsForFrequency(freq, validityDays, durationMonths) {
  const f = String(freq || '').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PERIODIC_CADENCE_DAYS, f)) return 1;
  if (f === 'annual') return 1;
  const months = Number(durationMonths);
  if (Number.isFinite(months) && months > 0) {
    if (f === 'monthly') return Math.max(1, Math.round(months));
    if (f === 'quarterly') return Math.max(1, Math.round(months / 3));
    if (f === 'semi_annual') return Math.max(1, Math.round(months / 6));
  }
  const vDays = Math.max(1, Number(validityDays) || 365);
  return Math.max(1, Math.round(vDays / PERIODIC_CADENCE_DAYS[f]));
}

export default function PricingPackagesPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { user, hasPermission } = useAuth();
  const canManageCatalogue = hasPermission('ops.bookings.manage');
  const canPublishCatalogue = hasPermission('*') || ['superadmin', 'business_unit_admin'].includes(String(user?.role || '').toLowerCase());

  const [, setLocation] = useLocation();
  const wouterSearch = useSearch();
  const [activeTab, setActiveTab] = useState(() => {
    const raw = new URLSearchParams(wouterSearch || '').get('tab') || '';
    if (raw === 'versions' || raw === 'packages') return raw;
    return 'packages';
  });
  React.useEffect(() => {
    const raw = new URLSearchParams(wouterSearch || '').get('tab') || '';
    if (raw === 'solar') {
      setLocation('/solar?tab=rate_card', { replace: true });
      return;
    }
    if (raw === 'versions' || raw === 'packages') setActiveTab(raw);
  }, [wouterSearch, setLocation]);
  const [search, setSearch] = useState('');
  const [pkgOpen, setPkgOpen] = useState(false);
  const [pkgFormError, setPkgFormError] = useState('');
  const [pkgForm, setPkgForm] = useState({
    id: '',
    name: '',
    validityDays: '30',
    price5Seater: '',
    price5PlusSeater: '',
    items: [],
    status: 'draft',
    description: '',
    multiAssetEnabled: false,
    maxEligibleAssets: '2',
    dailySlotCount: '1',
    rotationPolicy: 'alternate_days',
    shareWashCredits: true,
  });

  // Solar Pricing Tiers modal state
  const [tierOpen, setTierOpen] = useState(false);
  const [tierForm, setTierForm] = useState({
    id: '',
    tier_name: '',
    min_panels: '1',
    max_panels: '',
    per_panel_rate: '',
    min_billing_onetime: '0',
    min_billing_amc: '0',
    is_active: true,
  });

  // Package Version Draft modal state
  const [verOpen, setVerOpen] = useState(false);
  const [verForm, setVerForm] = useState({
    packageId: '',
    versionNumber: '1',
    validityDays: '30',
    allCities: true,
    cityId: '',
    effectiveFrom: '',
    effectiveTo: '',
    price5Seater: '',
    price5PlusSeater: '',
  });

  // Live Pricing Quote Simulator (evaluated by backend pricing engine)
  const [quotePkgId, setQuotePkgId] = useState('');
  const [quoteCityId, setQuoteCityId] = useState('');
  const [quoteSegment, setQuoteSegment] = useState('5_seater');
  const [quotePanelCount, setQuotePanelCount] = useState('10');
  const [quoteResult, setQuoteResult] = useState(null);
  const [quoteError, setQuoteError] = useState('');

  const packagesQuery = useQuery({
    queryKey: ['packages'],
    queryFn: () => restRequest('/api/v1/catalogue/packages?includeInactive=true'),
    staleTime: 60_000,
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => restRequest('/api/v1/catalogue/services?includeInactive=true'),
    staleTime: 60_000,
  });

  const solarTiersQuery = useQuery({
    queryKey: ['solarPricingTiers'],
    queryFn: () => restRequest('/api/v1/catalogue/solar-pricing-tiers'),
    enabled: activeTab === 'solar',
    staleTime: 60_000,
  });

  const citiesQuery = useCitiesQuery({
    enabled: activeTab === 'versions' || Boolean(quotePkgId) || verOpen,
  });

  const packages = packagesQuery.data?.packages || packagesQuery.data?.data || [];
  const services = servicesQuery.data?.services || servicesQuery.data?.data || [];
  const solarTiers = solarTiersQuery.data?.tiers || solarTiersQuery.data?.data || [];
  const cities = citiesQuery.data?.cities || citiesQuery.data?.data || [];
  const versionedPackages = packages;
  const activeServices = useMemo(() => services.filter((s) => s.is_active !== false && s.status !== 'retired'), [services]);

  const flattenedVersions = useMemo(() => {
    const rows = [];
    for (const pkg of versionedPackages) {
      const vers = Array.isArray(pkg.versions) ? pkg.versions : [];
      for (const v of vers) {
        rows.push({
          ...v,
          package_name: pkg.name,
          package_id: pkg.id,
        });
      }
    }
    return rows;
  }, [versionedPackages]);

  const cityNameById = useMemo(() => {
    const m = new Map();
    for (const c of cities) m.set(String(c.id), c.name || c.city_code || String(c.id));
    return m;
  }, [cities]);

  const serviceById = useMemo(() => {
    const map = new Map();
    for (const s of services) map.set(String(s.id), s);
    return map;
  }, [services]);

  const hasCarServiceInForm = useMemo(() => {
    const selected = (pkgForm.items || []).filter((it) => it.service_id);
    if (selected.length === 0) return true;
    return selected.some((it) => {
      const cat = serviceById.get(String(it.service_id))?.category;
      return ['dcc', 'car_wash', 'detailing'].includes(cat);
    });
  }, [pkgForm.items, serviceById]);

  const hasDccServiceInCatalogue = useMemo(
    () => activeServices.some((s) => s.category === 'dcc'),
    [activeServices]
  );

  const selectedQuotePkg = useMemo(
    () => packages.find((p) => String(p.id) === String(quotePkgId)) || null,
    [packages, quotePkgId]
  );
  const isQuoteSolarOnly = Boolean(
    selectedQuotePkg &&
      !selectedQuotePkg.includes_car &&
      !selectedQuotePkg.includes_dcc &&
      (selectedQuotePkg.includes_solar ||
        selectedQuotePkg.asset_type === 'solar' ||
        /solar/i.test(selectedQuotePkg.name || ''))
  );

  function derivePkgCategory(p) {
    if (p.category || p.service_category_id) return p.category || p.service_category_id;
    const parts = [];
    if (p.includes_dcc) parts.push('DCC');
    if (p.includes_car && !p.includes_dcc) parts.push('Car Care');
    if (p.includes_solar) parts.push('Solar');
    if (parts.length > 0) return parts.join(' + ');
    return 'Combo';
  }

  const filteredPackages = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return packages;
    return packages.filter((p) => `${p.name || p.packageName || ''} ${derivePkgCategory(p)}`.toLowerCase().includes(q));
  }, [packages, search]);

  const savePkgMutation = useMutation({
    mutationFn: (payload) => restRequest('/api/v1/catalogue/packages/upsert', { method: 'POST', body: { packageData: payload } }),
    onSuccess: () => {
      toast.success('Package saved.');
      setPkgFormError('');
      setPkgOpen(false);
      queryClient.invalidateQueries({ queryKey: ['packages'] });
    },
    onError: (err) => {
      const msg = err.message || 'Failed to save package.';
      setPkgFormError(msg);
      toast.error(msg);
    },
  });

  const archivePkgMutation = useMutation({
    mutationFn: (id) => restRequest(`/api/v1/catalogue/packages/${encodeURIComponent(id)}/archive`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Package retired.');
      queryClient.invalidateQueries({ queryKey: ['packages'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to retire package.'),
  });

  const quoteMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/catalogue/pricing/quote', { method: 'POST', body }),
    onSuccess: (data) => {
      setQuoteError('');
      setQuoteResult(data);
    },
    onError: (err) => {
      setQuoteResult(null);
      const msg = err?.code === 'SOLAR_TIERS_MISSING'
        ? 'Solar slab rates are not yet configured for this plan. Configure slabs in the Solar Price Book tab first.'
        : (err?.message || 'Unable to calculate quote for this selection.');
      setQuoteError(msg);
      toast.error(msg);
    },
  });

  const saveSolarTierMutation = useMutation({
    mutationFn: (payload) => restRequest('/api/v1/catalogue/solar-pricing-tiers', { method: 'POST', body: { tier: payload } }),
    onSuccess: () => {
      toast.success('Solar pricing tier saved.');
      setTierOpen(false);
      queryClient.invalidateQueries({ queryKey: ['solarPricingTiers'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save solar pricing tier.'),
  });

  const createVersionMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/catalogue/packages', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Draft package version created.');
      setVerOpen(false);
      queryClient.invalidateQueries({ queryKey: ['packages'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to create package version.'),
  });

  const publishVersionMutation = useMutation({
    mutationFn: (versionId) => restRequest(`/api/v1/catalogue/packages/${encodeURIComponent(versionId)}/publish`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Package version published.');
      queryClient.invalidateQueries({ queryKey: ['packages'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to publish package version.'),
  });

  const columns = [
    {
      key: 'name',
      label: 'Package',
      sortable: true,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name || r.packageName}</div>
          <div className="text-xs text-slate-500">
            {r.validity_days ? `${r.validity_days} days validity` : 'Standard package'}
            {r.description ? ` · ${r.description}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'category',
      label: 'Included Services',
      render: (r) => {
        const items = Array.isArray(r.items) ? r.items : [];
        const hasAmc = items.some((it) => it.frequency && !['one_time', 'daily', 'alternate'].includes(it.frequency));
        return (
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold uppercase text-slate-700">{derivePkgCategory(r)}</span>
              {hasAmc && (
                <span className="inline-flex items-center rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                  AMC
                </span>
              )}
            </div>
            {items.length > 0 && (
              <div className="text-xs text-slate-500">
                {items.map((it) => `${it.service_name || 'Service'} (${frequencyLabel(it.frequency)} × ${it.quantity || 1})`).join(', ')}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'price_5_seater',
      label: 'Rates (5 / 5+ Seater)',
      sortable: true,
      render: (r) => {
        const p5 = r.price_5_seater ?? r.price ?? r.base_price;
        const p5p = r.price_5_plus_seater;
        if (p5 == null && p5p == null) return <span className="text-xs text-slate-400">—</span>;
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
        const st = r.status || (r.is_active === false ? 'retired' : 'active');
        return <StatusBadge label={st} tone={statusToneFor(st)} dot />;
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) => {
        if (!canManageCatalogue) return null;
        const isActive = r.status ? r.status === 'active' : r.is_active !== false;
        return (
          <div className="flex justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              icon="edit"
              aria-label={`Edit ${r.name || r.packageName || 'package'}`}
              onClick={() => {
                const existingItems = Array.isArray(r.items) && r.items.length
                  ? r.items.map((it) => ({
                      service_id: it.service_id || it.serviceId || '',
                      quantity: String(it.quantity || 1),
                      frequency: it.frequency || defaultFreqForCategory(it.service_category || serviceById.get(String(it.service_id))?.category),
                      duration_months: it.duration_months != null ? String(it.duration_months) : '',
                    }))
                  : [];
                const pkgStatus = r.status || (r.is_active === false ? 'retired' : 'active');
                setPkgFormError('');
                setPkgForm({
                  id: r.id,
                  name: r.name || r.packageName || '',
                  validityDays: String(r.validity_days || 30),
                  price5Seater: r.price_5_seater ?? r.price ?? r.base_price ?? '',
                  price5PlusSeater: r.price_5_plus_seater ?? '',
                  items: existingItems,
                  status: pkgStatus,
                  description: r.description || '',
                  multiAssetEnabled: Boolean(r.multi_asset_enabled),
                  maxEligibleAssets: String(Math.max(2, Number(r.max_eligible_assets || 2))),
                  dailySlotCount: String(Math.max(1, Number(r.daily_slot_count || 1))),
                  rotationPolicy: r.rotation_policy && r.rotation_policy !== 'none' ? r.rotation_policy : 'alternate_days',
                  shareWashCredits: r.share_wash_credits !== false,
                });
                setPkgOpen(true);
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              icon={isActive ? 'archive' : 'unarchive'}
              aria-label={`${isActive ? 'Retire' : 'Activate'} ${r.name || r.packageName || 'package'}`}
              onClick={() => {
                if (isActive) {
                  archivePkgMutation.mutate(r.id);
                  return;
                }
                const itemsPayload = (Array.isArray(r.items) ? r.items : []).map((it) => ({
                  service_id: it.service_id || it.serviceId,
                  quantity: Math.max(1, Number(it.quantity || 1)),
                  frequency: it.frequency || defaultFreqForCategory(it.service_category || serviceById.get(String(it.service_id))?.category),
                  duration_months: it.duration_months || null,
                }));
                if (!itemsPayload.length) {
                  toast.error('Cannot activate: add at least one included service in Edit Package first.');
                  return;
                }
                savePkgMutation.mutate({
                  id: r.id,
                  name: r.name || r.packageName,
                  validity_days: Number(r.validity_days || 30),
                  price_5_seater: r.price_5_seater ?? null,
                  price_5_plus_seater: r.price_5_plus_seater ?? null,
                  items: itemsPayload,
                  status: 'active',
                  is_active: true,
                  description: r.description || '',
                });
              }}
            />
          </div>
        );
      },
    },
  ];

  const solarTierColumns = [
    {
      key: 'tier_name',
      label: 'Tier Name',
      sortable: true,
      render: (r) => <span className="font-semibold text-slate-900">{r.tier_name}</span>,
    },
    {
      key: 'min_panels',
      label: 'Panel Range',
      render: (r) => (
        <span className="text-xs font-medium text-slate-700">
          {r.min_panels} – {r.max_panels != null ? r.max_panels : '∞'} panels
        </span>
      ),
    },
    {
      key: 'per_panel_rate',
      label: 'Per Panel',
      render: (r) => <span className="text-xs font-semibold text-slate-900">{formatCurrency(r.per_panel_rate || 0)}</span>,
    },
    {
      key: 'min_billing_onetime',
      label: 'Min Billing (1-Time / AMC)',
      render: (r) => (
        <span className="text-xs text-slate-700">
          {formatCurrency(r.min_billing_onetime || 0)} / {formatCurrency(r.min_billing_amc || 0)}
        </span>
      ),
    },
    {
      key: 'is_active',
      label: 'Status',
      render: (r) => {
        const st = r.is_active === false ? 'retired' : 'active';
        return <StatusBadge label={st} tone={statusToneFor(st)} dot />;
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) =>
        canManageCatalogue ? (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              icon="edit"
              aria-label={`Edit ${r.tier_name}`}
              onClick={() => {
                setTierForm({
                  id: r.id,
                  tier_name: r.tier_name || '',
                  min_panels: String(r.min_panels ?? 1),
                  max_panels: r.max_panels != null ? String(r.max_panels) : '',
                  per_panel_rate: String(r.per_panel_rate ?? ''),
                  min_billing_onetime: String(r.min_billing_onetime ?? 0),
                  min_billing_amc: String(r.min_billing_amc ?? 0),
                  is_active: r.is_active !== false,
                });
                setTierOpen(true);
              }}
            />
          </div>
        ) : null,
    },
  ];

  const versionColumns = [
    {
      key: 'package_name',
      label: 'Package',
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.package_name}</div>
          <div className="text-xs text-slate-500">v{r.version_number || 1} · {r.validity_days || 30} days</div>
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
              loading={publishVersionMutation.isPending}
              onClick={() => publishVersionMutation.mutate(r.id)}
            >
              Publish
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          activeId={activeTab}
          onChange={setActiveTab}
          ariaLabel="Pricing and Packages Sections"
          tabs={[
            { id: 'packages', label: 'Packages', icon: 'inventory_2', badge: packages.length },
            { id: 'versions', label: 'Versions & Scope', icon: 'layers', badge: flattenedVersions.length },
          ]}
        />
      </div>

      {activeTab === 'packages' && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card
          padding="p-0"
          title="Packages & Plans"
          subtitle="Manage service packages and billing cycles"
          className="lg:col-span-2"
          actions={
            canManageCatalogue ? (
              <Button
                variant="primary"
                icon="add"
                onClick={() => {
                  setPkgFormError('');
                  setPkgForm({
                    id: '',
                    name: '',
                    validityDays: '30',
                    price5Seater: '',
                    price5PlusSeater: '',
                    items: [],
                    status: 'draft',
                    description: '',
                    multiAssetEnabled: false,
                    maxEligibleAssets: '2',
                    dailySlotCount: '1',
                    rotationPolicy: 'alternate_days',
                    shareWashCredits: true,
                  });
                  setPkgOpen(true);
                }}
              >
                New Package
              </Button>
            ) : null
          }
        >
          <div className="p-4 border-b border-slate-100">
            <Input
              placeholder="Search packages..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              leadingIcon="search"
            />
          </div>
          <DataTable
            columns={columns}
            rows={filteredPackages}
            loading={packagesQuery.isLoading}
            error={packagesQuery.error}
            onRetry={() => packagesQuery.refetch()}
            emptyTitle="No packages found"
          />
        </Card>

        {/* Pricing Quote Calculator */}
        <Card title="Quote Calculator" subtitle="Preview authoritative pricing from active rules">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setQuoteError('');
              if (!quotePkgId) {
                setQuoteError('Select a package first.');
                return;
              }
              quoteMutation.mutate({
                packageVersionId: quotePkgId,
                cityId: quoteCityId || undefined,
                vehicleSegment: isQuoteSolarOnly ? undefined : quoteSegment,
                panelCount: isQuoteSolarOnly ? Number(quotePanelCount || 1) : undefined,
              });
            }}
            className="space-y-4"
          >
            <Select
              label="Package"
              value={quotePkgId}
              onChange={(e) => {
                setQuotePkgId(e.target.value);
                setQuoteResult(null);
                setQuoteError('');
              }}
              options={[
                { value: '', label: 'Select package...' },
                ...packages.map((p) => ({ value: p.id, label: p.name || p.packageName })),
              ]}
            />
            {cities.length > 0 && (
              <Select
                label="City (Optional)"
                value={quoteCityId}
                onChange={(e) => setQuoteCityId(e.target.value)}
                options={[
                  { value: '', label: 'All / Default City' },
                  ...cities.map((c) => ({ value: c.id, label: c.name || c.city_code })),
                ]}
              />
            )}
            {isQuoteSolarOnly ? (
              <Input
                label="Solar Panel Count"
                type="number"
                min="1"
                required
                value={quotePanelCount}
                onChange={(e) => setQuotePanelCount(e.target.value)}
              />
            ) : (
              <Select
                label="Vehicle Segment"
                value={quoteSegment}
                onChange={(e) => setQuoteSegment(e.target.value)}
                options={[
                  { value: '5_seater', label: '5-Seater (Hatchback / Sedan)' },
                  { value: '5_plus_seater', label: '5+ Seater (SUV / MUV)' },
                ]}
              />
            )}
            <Button type="submit" variant="tonal" className="w-full" loading={quoteMutation.isPending}>
              Calculate Quote
            </Button>
          </form>

          {quoteError && (
            <div role="alert" className="mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {quoteError}
            </div>
          )}

          {quoteResult && (
            <div className="mt-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Base Amount</span>
                <span className="font-semibold">{formatCurrency(quoteResult.quote?.subtotal ?? quoteResult.quote?.baseAmount ?? quoteResult.baseAmount ?? quoteResult.subtotal ?? 0)}</span>
              </div>
              {Number(quoteResult.quote?.taxAmount || 0) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Tax</span>
                  <span className="font-medium">{formatCurrency(quoteResult.quote.taxAmount)}</span>
                </div>
              )}
              {(quoteResult.quote?.solarMeta?.tierName || quoteResult.quote?.solarBreakdown?.tierName) && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Solar Tier</span>
                  <span className="font-medium text-amber-700">
                    {quoteResult.quote?.solarMeta?.tierName || quoteResult.quote?.solarBreakdown?.tierName}
                    {quoteResult.quote?.solarMeta?.visitCount > 1
                      ? ` (${quoteResult.quote.solarMeta.visitCount} visits × ${formatCurrency(quoteResult.quote.solarMeta.perVisitAmount)})`
                      : ''}
                    {(quoteResult.quote?.solarMeta?.minFloorApplied || quoteResult.quote?.solarBreakdown?.minFloorApplied) ? ' (Min floor)' : ''}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-1 border-t border-slate-200">
                <span className="text-slate-700 font-medium">Total Payable</span>
                <span className="font-bold text-slate-900">{formatCurrency(quoteResult.quote?.totalAmount ?? quoteResult.quote?.total ?? quoteResult.totalAmount ?? quoteResult.total ?? 0)}</span>
              </div>
            </div>
          )}
        </Card>
      </div>
      )}

      {activeTab === 'solar' && (
        <Card
          padding="p-0"
          title="Solar Slab Tiers"
          subtitle="Panel-count slabs and minimum visit billing floors"
          actions={
            canManageCatalogue ? (
              <Button
                variant="primary"
                icon="add"
                onClick={() => {
                  setTierForm({
                    id: '',
                    tier_name: '',
                    min_panels: '1',
                    max_panels: '',
                    per_panel_rate: '',
                    min_billing_onetime: '0',
                    min_billing_amc: '0',
                    is_active: true,
                  });
                  setTierOpen(true);
                }}
              >
                New Solar Tier
              </Button>
            ) : null
          }
        >
          <DataTable
            columns={solarTierColumns}
            rows={solarTiers}
            loading={solarTiersQuery.isLoading}
            error={solarTiersQuery.error}
            onRetry={() => solarTiersQuery.refetch()}
            emptyTitle="No solar pricing tiers configured"
          />
        </Card>
      )}

      {activeTab === 'versions' && (
        <Card
          padding="p-0"
          title="Package Versions & City Scope"
          subtitle="Published pricing versions by city and effective dates"
          actions={
            canManageCatalogue ? (
              <Button
                variant="primary"
                icon="add"
                onClick={() => {
                  setVerForm({
                    packageId: '',
                    versionNumber: '1',
                    validityDays: '30',
                    allCities: true,
                    cityId: cities[0]?.id || '',
                    effectiveFrom: '',
                    effectiveTo: '',
                    price5Seater: '',
                    price5PlusSeater: '',
                  });
                  setVerOpen(true);
                }}
              >
                New Draft Version
              </Button>
            ) : null
          }
        >
          <DataTable
            columns={versionColumns}
            rows={flattenedVersions}
            loading={packagesQuery.isLoading}
            error={packagesQuery.error}
            onRetry={() => packagesQuery.refetch()}
            emptyTitle="No package versions created yet"
          />
        </Card>
      )}

      <Dialog
        open={pkgOpen}
        onClose={() => setPkgOpen(false)}
        title={pkgForm.id ? 'Edit service package' : 'Create service package'}
        subtitle="Define the offer, included services, pricing and availability."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPkgOpen(false)}>Cancel</Button>
            <Button type="submit" form="pkg-form" variant="primary" loading={savePkgMutation.isPending}>
              Save Package
            </Button>
          </>
        }
      >
        <form
          id="pkg-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setPkgFormError('');
            const cleanName = pkgForm.name.trim();
            if (!cleanName) {
              setPkgFormError('Package name is required.');
              return;
            }
            const vDays = parseInt(pkgForm.validityDays, 10);
            if (!Number.isInteger(vDays) || vDays <= 0) {
              setPkgFormError('Validity (days) must be a positive whole number.');
              return;
            }
            const rows = pkgForm.items || [];
            if (rows.length === 0) {
              setPkgFormError('Add at least one included service before saving.');
              return;
            }
            const cleanedItems = [];
            const uniqueIds = new Set();
            for (let idx = 0; idx < rows.length; idx++) {
              const it = rows[idx];
              if (!it.service_id) {
                setPkgFormError(`Select a service for row ${idx + 1}, or remove the empty row.`);
                return;
              }
              const key = String(it.service_id);
              if (uniqueIds.has(key)) {
                setPkgFormError('Each service can only be added once per package. Adjust its quantity instead.');
                return;
              }
              uniqueIds.add(key);
              const svc = serviceById.get(key);
              const svcCat = svc?.category;
              const qty = parseInt(it.quantity, 10);
              if (!Number.isInteger(qty) || qty < 1) {
                setPkgFormError(`Quantity for row ${idx + 1} must be at least 1.`);
                return;
              }
              const validFreqs = frequencyOptionsForCategory(svcCat).map((f) => f.value);
              const freq = validFreqs.includes(it.frequency) ? it.frequency : '';
              if (!freq) {
                setPkgFormError(`Select a valid frequency for '${svc?.name || `row ${idx + 1}`}'.`);
                return;
              }
              const durRaw = String(it.duration_months ?? '').trim();
              let dur = null;
              if (durRaw !== '') {
                dur = parseInt(durRaw, 10);
                if (!Number.isInteger(dur) || dur < 1) {
                  setPkgFormError(`Duration (months) for row ${idx + 1} must be a positive whole number.`);
                  return;
                }
              }
              cleanedItems.push({
                service_id: it.service_id,
                quantity: qty,
                frequency: freq,
                duration_months: dur,
              });
            }

            if (hasCarServiceInForm) {
              const p5 = pkgForm.price5Seater === '' ? NaN : Number(pkgForm.price5Seater);
              const p5p = pkgForm.price5PlusSeater === '' ? NaN : Number(pkgForm.price5PlusSeater);
              if (!Number.isFinite(p5) || p5 < 0 || !Number.isFinite(p5p) || p5p < 0) {
                setPkgFormError('Both 5-seater and 5+ seater prices (≥ 0) are required for car packages.');
                return;
              }
            }

            savePkgMutation.mutate({
              id: pkgForm.id || undefined,
              name: cleanName,
              validity_days: vDays,
              price_5_seater: hasCarServiceInForm ? Number(pkgForm.price5Seater) : null,
              price_5_plus_seater: hasCarServiceInForm ? Number(pkgForm.price5PlusSeater) : null,
              items: cleanedItems,
              status: pkgForm.status,
              is_active: pkgForm.status === 'active',
              description: pkgForm.description.trim(),
              multi_asset_enabled: Boolean(hasCarServiceInForm && pkgForm.multiAssetEnabled),
              max_eligible_assets: pkgForm.multiAssetEnabled ? Math.max(2, parseInt(pkgForm.maxEligibleAssets || '2', 10) || 2) : 1,
              daily_slot_count: pkgForm.multiAssetEnabled ? Math.max(1, parseInt(pkgForm.dailySlotCount || '1', 10) || 1) : 1,
              rotation_policy: pkgForm.multiAssetEnabled ? (pkgForm.rotationPolicy || 'alternate_days') : 'none',
              share_wash_credits: pkgForm.multiAssetEnabled ? Boolean(pkgForm.shareWashCredits) : false,
            });
          }}
          className="space-y-4"
        >
          {pkgFormError && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 font-medium">
              {pkgFormError}
            </div>
          )}
          <section aria-label="Package basics" className="space-y-3"><h3 className="text-sm font-semibold text-slate-900">1. Package details</h3><p className="text-xs text-slate-600">Name and validity determine how the offering is presented and how long it lasts.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Package Name"
              required
              value={pkgForm.name}
              onChange={(e) => setPkgForm((s) => ({ ...s, name: e.target.value }))}
            />
            <div>
              <Input
                label="Validity (Days)"
                type="number"
                min="1"
                required
                value={pkgForm.validityDays}
                onChange={(e) => {
                  const nextDays = e.target.value;
                  setPkgForm((s) => ({
                    ...s,
                    validityDays: nextDays,
                    items: (s.items || []).map((row) => {
                      if (!Object.prototype.hasOwnProperty.call(PERIODIC_CADENCE_DAYS, row.frequency)) return row;
                      return {
                        ...row,
                        quantity: String(suggestedVisitsForFrequency(row.frequency, nextDays, row.duration_months)),
                      };
                    }),
                  }));
                }}
              />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {[
                  { days: '30', months: '1', label: '30d (1M)' },
                  { days: '90', months: '3', label: '90d (3M)' },
                  { days: '180', months: '6', label: '180d (6M)' },
                  { days: '365', months: '12', label: '365d (1Y AMC)' },
                ].map((preset) => {
                  const active = String(pkgForm.validityDays) === preset.days;
                  return (
                    <button
                      key={preset.days}
                      type="button"
                      onClick={() => {
                        setPkgForm((s) => ({
                          ...s,
                          validityDays: preset.days,
                          items: (s.items || []).map((row) => {
                            const isPeriodic = Object.prototype.hasOwnProperty.call(PERIODIC_CADENCE_DAYS, row.frequency);
                            return {
                              ...row,
                              duration_months: isPeriodic ? preset.months : row.duration_months,
                              quantity: isPeriodic
                                ? String(suggestedVisitsForFrequency(row.frequency, preset.days, preset.months))
                                : row.quantity,
                            };
                          }),
                        }));
                      }}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium border transition-colors ${
                        active
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-sky-400 hover:text-sky-700'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div></section>
          <section aria-label="Pricing and availability" className="space-y-3"><h3 className="text-sm font-semibold text-slate-900">2. Pricing & availability</h3><div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {hasCarServiceInForm ? (
              <>
                <Input
                  label="5-Seater Price (INR)"
                  type="number"
                  min="0"
                  required
                  value={pkgForm.price5Seater}
                  onChange={(e) => setPkgForm((s) => ({ ...s, price5Seater: e.target.value }))}
                />
                <Input
                  label="5+ Seater Price (INR)"
                  type="number"
                  min="0"
                  required
                  value={pkgForm.price5PlusSeater}
                  onChange={(e) => setPkgForm((s) => ({ ...s, price5PlusSeater: e.target.value }))}
                />
              </>
            ) : (
              <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                Solar-only packages are priced dynamically by <strong>Solar Panel Tiers</strong> (Rs. per panel) and minimum billing rules.
              </div>
            )}
            <Select
              label="Availability"
              value={pkgForm.status}
              onChange={(e) => setPkgForm((s) => ({ ...s, status: e.target.value }))}
              options={[
                { value: 'draft', label: 'Draft (Not Published)' },
                { value: 'active', label: 'Active (Published)' },
                { value: 'retired', label: 'Retired (Archived)' },
              ]}
            />
          </div>

          </section>
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">3. Included services</h4>
                <p className="text-xs text-slate-500">Configure each service&apos;s visits/credits and cadence independently of package validity.</p>
              </div>
              <Button
                type="button"
                variant="tonal"
                size="sm"
                icon="add"
                onClick={() => {
                  setPkgFormError('');
                  setPkgForm((s) => ({
                    ...s,
                    items: [
                      ...(s.items || []),
                      {
                        service_id: '',
                        quantity: '1',
                        frequency: 'one_time',
                        duration_months: '',
                      },
                    ],
                  }));
                }}
              >
                Add Service
              </Button>
            </div>

            {!hasDccServiceInCatalogue && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  No active <strong>Daily Car Cleaning (dcc)</strong> service found in your Service Catalogue. Create one in{' '}
                  <strong>Services &amp; Add-ons</strong> to offer Daily Cleaning-only or DCC + Wash packages.
                </span>
                <Link href="/catalogue">
                  <Button type="button" size="sm" variant="secondary" icon="open_in_new">
                    Go to Services &amp; Add-ons
                  </Button>
                </Link>
              </div>
            )}

            <div className="space-y-2.5">
              {(pkgForm.items || []).length === 0 && (
                <div className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-5 text-center text-xs text-slate-500">
                  No services added yet. Click <strong>Add Service</strong> to select a catalogue service (nothing is preselected automatically).
                </div>
              )}
              {(pkgForm.items || []).map((item, idx) => {
                const svcCat = serviceById.get(String(item.service_id))?.category;
                const freqOptions = frequencyOptionsForCategory(svcCat);
                const serviceOptions = [
                  { value: '', label: 'Select service...' },
                  ...activeServices.map((svc) => ({ value: svc.id, label: `${svc.name} (${svc.category})`, disabled: pkgForm.items.some((other, i) => i !== idx && String(other.service_id) === String(svc.id)) })),
                ];
                if (item.service_id && !activeServices.some((s) => String(s.id) === String(item.service_id))) {
                  const inactiveSvc = serviceById.get(String(item.service_id));
                  if (inactiveSvc) {
                    serviceOptions.push({ value: inactiveSvc.id, label: `${inactiveSvc.name} (${inactiveSvc.category} · retired)` });
                  }
                }
                return (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end rounded-lg bg-white p-3 border border-slate-200">
                    <div className="sm:col-span-4">
                      <Select
                        label={`Service ${idx + 1}`}
                        required
                        value={item.service_id}
                        onChange={(e) => {
                          setPkgFormError('');
                          const newSvcId = e.target.value;
                          const newCat = serviceById.get(String(newSvcId))?.category;
                          const validFreqs = frequencyOptionsForCategory(newCat).map((f) => f.value);
                          setPkgForm((s) => ({
                            ...s,
                            items: s.items.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    service_id: newSvcId,
                                    frequency: validFreqs.includes(row.frequency) ? row.frequency : defaultFreqForCategory(newCat),
                                  }
                                : row
                            ),
                          }));
                        }}
                        options={serviceOptions}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Input
                        label="Qty / Visits"
                        type="number"
                        min="1"
                        required
                        value={item.quantity}
                        onChange={(e) =>
                          setPkgForm((s) => ({
                            ...s,
                            items: s.items.map((row, i) => (i === idx ? { ...row, quantity: e.target.value } : row)),
                          }))
                        }
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <Select
                        label="Frequency"
                        value={item.frequency}
                        onChange={(e) => {
                          const nextFreq = e.target.value;
                          setPkgForm((s) => {
                            const cycleDays = PERIODIC_CADENCE_DAYS[nextFreq] || 0;
                            const curDays = Number(s.validityDays) || 30;
                            const shouldPromoteToAnnual = ['quarterly', 'semi_annual', 'annual'].includes(nextFreq) && curDays < cycleDays;
                            const nextValidity = shouldPromoteToAnnual ? '365' : s.validityDays;
                            return {
                              ...s,
                              validityDays: nextValidity,
                              items: s.items.map((row, i) => {
                                if (i !== idx) return row;
                                const nextMonths = shouldPromoteToAnnual ? '12' : row.duration_months;
                                return {
                                  ...row,
                                  frequency: nextFreq,
                                  duration_months: nextMonths,
                                  quantity: String(suggestedVisitsForFrequency(nextFreq, nextValidity, nextMonths)),
                                };
                              }),
                            };
                          });
                        }}
                        options={freqOptions}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Input
                        label="Months"
                        type="number"
                        min="1"
                        placeholder="Opt."
                        value={item.duration_months}
                        onChange={(e) => {
                          const nextMonths = e.target.value;
                          setPkgForm((s) => ({
                            ...s,
                            items: s.items.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    duration_months: nextMonths,
                                    quantity: Object.prototype.hasOwnProperty.call(PERIODIC_CADENCE_DAYS, row.frequency)
                                      ? String(suggestedVisitsForFrequency(row.frequency, s.validityDays, nextMonths))
                                      : row.quantity,
                                  }
                                : row
                            ),
                          }));
                        }}
                      />
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon="delete"
                        aria-label={`Remove service ${idx + 1}`}
                        title="Remove service row"
                        onClick={() => {
                          setPkgForm((s) => ({
                            ...s,
                            items: (s.items || []).filter((_, i) => i !== idx),
                          }));
                        }}
                      />
                    </div>
                    {svcCat === 'dcc' && (
                      <div className="sm:col-span-12 text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded-md px-2.5 py-1.5">
                        <strong>Daily Car Cleaning (DCC):</strong> Fulfilled on a recurring {item.frequency === 'alternate' ? 'alternate-day' : 'daily'} schedule (respecting weekly offs &amp; operational closures). No car wash credits are added unless you add a Car Wash service separately.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500">
              All rows can be added or removed freely. At least one valid service is required to save the package. Click <strong>Add Service</strong> to combine Daily Car Cleaning with independent Car Wash credits.
            </p>
          </div>

          {(() => {
            const amcItems = (pkgForm.items || []).filter(
              (it) => it.service_id && Object.prototype.hasOwnProperty.call(PERIODIC_CADENCE_DAYS, it.frequency)
            );
            if (amcItems.length === 0) return null;
            const firstAmc = amcItems[0];
            const totalVisits = amcItems.reduce((sum, it) => sum + Math.max(1, parseInt(it.quantity || 1, 10)), 0);
            const intervalDays = PERIODIC_CADENCE_DAYS[firstAmc.frequency] || 90;
            const validityNum = Number(pkgForm.validityDays) || 0;
            const isSolar = !hasCarServiceInForm;
            const isShortValidity = validityNum > 0 && validityNum < intervalDays;
            return (
              <div className={`rounded-xl border px-3.5 py-3 text-xs space-y-1 ${
                isShortValidity
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-emerald-200 bg-emerald-50/80 text-emerald-900'
              }`}>
                <div className="font-semibold flex items-center gap-1.5">
                  <span className={`inline-block h-2 w-2 rounded-full ${isShortValidity ? 'bg-amber-600' : 'bg-emerald-600'}`} />
                  {isShortValidity
                    ? 'Validity Shorter Than Cadence Cycle'
                    : (isSolar ? 'Solar AMC Contract Summary (Upfront Annual / Periodic Plan)' : 'Periodic AMC Plan Summary')}
                </div>
                {isShortValidity ? (
                  <p className="text-amber-800">
                    Validity (<strong>{validityNum} days</strong>) is shorter than one <strong>{frequencyLabel(firstAmc.frequency)}</strong> cycle ({intervalDays} days). Click <strong>365d (1Y AMC)</strong> above for a 1-year AMC plan.
                  </p>
                ) : (
                  <p className="text-emerald-800">
                    Customer pays upfront for <strong>{totalVisits} visit{totalVisits > 1 ? 's' : ''}</strong> valid for{' '}
                    <strong>{pkgForm.validityDays || 365} days</strong> — scheduled at{' '}
                    <strong>1 visit every {intervalDays} days ({frequencyLabel(firstAmc.frequency)})</strong>
                    {isSolar ? ', billed at Solar AMC Tier rates (panel count × per-panel rate with AMC floor).' : '.'}
                  </p>
                )}
              </div>
            );
          })()}

          {hasCarServiceInForm && (
            <section aria-label="Multi-asset sharing policy" className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-indigo-950">Shared Multi-Asset Eligibility (Optional)</h4>
                  <p className="text-xs text-indigo-900/80">
                    Disabled by default (single-vehicle). Enable only for higher-tier plans where multiple registered vehicles share one package and credit pool without multiplying credits.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-950 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={Boolean(pkgForm.multiAssetEnabled)}
                    onChange={(e) => setPkgForm((s) => ({ ...s, multiAssetEnabled: e.target.checked }))}
                    className="h-4 w-4 rounded border-indigo-400 accent-indigo-700"
                  />
                  Enable Sharing
                </label>
              </div>
              {pkgForm.multiAssetEnabled && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <Input
                    label="Max Eligible Vehicles"
                    type="number"
                    min="2"
                    max="20"
                    value={pkgForm.maxEligibleAssets}
                    onChange={(e) => setPkgForm((s) => ({ ...s, maxEligibleAssets: e.target.value }))}
                  />
                  <Input
                    label="Daily Cleaning Slots"
                    type="number"
                    min="1"
                    max="20"
                    value={pkgForm.dailySlotCount}
                    onChange={(e) => setPkgForm((s) => ({ ...s, dailySlotCount: e.target.value }))}
                  />
                  <Select
                    label="Rotation Policy"
                    value={pkgForm.rotationPolicy}
                    onChange={(e) => setPkgForm((s) => ({ ...s, rotationPolicy: e.target.value }))}
                    options={[
                      { value: 'alternate_days', label: 'Alternate Eligible Days' },
                      { value: 'round_robin', label: 'Round Robin' },
                      { value: 'manual', label: 'Manual Selection' },
                    ]}
                  />
                  <label className="sm:col-span-3 inline-flex items-center gap-2 text-xs text-indigo-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(pkgForm.shareWashCredits)}
                      onChange={(e) => setPkgForm((s) => ({ ...s, shareWashCredits: e.target.checked }))}
                      className="h-4 w-4 rounded border-indigo-400 accent-indigo-700"
                    />
                    <span>Share bundled Foam Wash / add-on credits across all eligible vehicles (does not multiply credit quantity)</span>
                  </label>
                </div>
              )}
            </section>
          )}

          <section aria-label="Package review" className="space-y-3 rounded-lg border border-slate-200 p-3"><h3 className="text-sm font-semibold text-slate-900">4. Review customer offering</h3><p className="text-xs text-slate-600">{pkgForm.name || 'Untitled package'} · {pkgForm.validityDays || '—'} days · {pkgForm.status}</p><ul className="divide-y divide-slate-100">{pkgForm.items.filter((item) => item.service_id).map((item, i) => <li key={i} className="flex justify-between gap-2 py-2 text-xs"><strong>{serviceById.get(String(item.service_id))?.name || 'Service'}</strong><span>{frequencyLabel(item.frequency)} · {item.quantity || '—'} quantity</span></li>)}</ul>{hasCarServiceInForm && <p className="text-xs text-slate-700">5-seater: {pkgForm.price5Seater === '' ? 'Not set' : formatCurrency(Number(pkgForm.price5Seater))} · 5+ seater: {pkgForm.price5PlusSeater === '' ? 'Not set' : formatCurrency(Number(pkgForm.price5PlusSeater))}</p>}
          <Textarea
            label="Description"
            value={pkgForm.description}
            onChange={(e) => setPkgForm((s) => ({ ...s, description: e.target.value }))}
          />
          </section>
        </form>
      </Dialog>

      <Dialog
        open={tierOpen}
        onClose={() => setTierOpen(false)}
        title={tierForm.id ? 'Edit Solar Pricing Tier' : 'New Solar Pricing Tier'}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setTierOpen(false)}>Cancel</Button>
            <Button type="submit" form="tier-form" variant="primary" loading={saveSolarTierMutation.isPending}>
              Save Tier
            </Button>
          </>
        }
      >
        <form
          id="tier-form"
          onSubmit={(e) => {
            e.preventDefault();
            saveSolarTierMutation.mutate({
              id: tierForm.id || undefined,
              tier_name: tierForm.tier_name.trim(),
              min_panels: Number(tierForm.min_panels || 1),
              max_panels: tierForm.max_panels !== '' ? Number(tierForm.max_panels) : null,
              per_panel_rate: Number(tierForm.per_panel_rate || 0),
              min_billing_onetime: Number(tierForm.min_billing_onetime || 0),
              min_billing_amc: Number(tierForm.min_billing_amc || 0),
              is_active: tierForm.is_active,
            });
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <Input
            label="Tier Name"
            required
            className="sm:col-span-2"
            value={tierForm.tier_name}
            onChange={(e) => setTierForm((s) => ({ ...s, tier_name: e.target.value }))}
          />
          <Input
            label="Min Panels"
            type="number"
            min="1"
            required
            value={tierForm.min_panels}
            onChange={(e) => setTierForm((s) => ({ ...s, min_panels: e.target.value }))}
          />
          <Input
            label="Max Panels (Blank = ∞)"
            type="number"
            min="1"
            value={tierForm.max_panels}
            onChange={(e) => setTierForm((s) => ({ ...s, max_panels: e.target.value }))}
          />
          <Input
            label="Per Panel Rate (INR)"
            type="number"
            min="0"
            step="0.01"
            required
            value={tierForm.per_panel_rate}
            onChange={(e) => setTierForm((s) => ({ ...s, per_panel_rate: e.target.value }))}
          />
          <Select
            label="Status"
            value={tierForm.is_active ? 'active' : 'retired'}
            onChange={(e) => setTierForm((s) => ({ ...s, is_active: e.target.value === 'active' }))}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'retired', label: 'Retired' },
            ]}
          />
          <Input
            label="Min Billing 1-Time (INR)"
            type="number"
            min="0"
            value={tierForm.min_billing_onetime}
            onChange={(e) => setTierForm((s) => ({ ...s, min_billing_onetime: e.target.value }))}
          />
          <Input
            label="Min Billing AMC (INR)"
            type="number"
            min="0"
            value={tierForm.min_billing_amc}
            onChange={(e) => setTierForm((s) => ({ ...s, min_billing_amc: e.target.value }))}
          />
        </form>
      </Dialog>

      <Dialog
        open={verOpen}
        onClose={() => setVerOpen(false)}
        title="New Draft Package Version"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setVerOpen(false)}>Cancel</Button>
            <Button type="submit" form="ver-form" variant="primary" loading={createVersionMutation.isPending}>
              Create Draft
            </Button>
          </>
        }
      >
        <form
          id="ver-form"
          onSubmit={(e) => {
            e.preventDefault();
            const pkg = packages.find((p) => String(p.id) === String(verForm.packageId));
            const existingMaxVer = flattenedVersions
              .filter((v) => String(v.package_id) === String(verForm.packageId))
              .reduce((max, v) => Math.max(max, Number(v.version_number || 0)), 0);
            const nextVer = Math.max(existingMaxVer + 1, Number(verForm.versionNumber || 1));
            createVersionMutation.mutate({
              packageId: verForm.packageId,
              versionNumber: nextVer,
              status: 'draft',
              allCities: verForm.allCities,
              cityIds: !verForm.allCities && verForm.cityId ? [verForm.cityId] : [],
              effectiveFrom: verForm.effectiveFrom || null,
              effectiveTo: verForm.effectiveTo || null,
              validityDays: Number(verForm.validityDays || 30),
              pricingJson: {
                price5Seater: verForm.price5Seater !== '' ? Number(verForm.price5Seater) : undefined,
                price5PlusSeater: verForm.price5PlusSeater !== '' ? Number(verForm.price5PlusSeater) : undefined,
              },
              includedServicesJson: pkg?.items || [],
            });
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <Select
            label="Package"
            required
            className="sm:col-span-2"
            value={verForm.packageId}
            onChange={(e) => {
              const p = packages.find((x) => String(x.id) === String(e.target.value));
              setVerForm((s) => ({
                ...s,
                packageId: e.target.value,
                validityDays: String(p?.validity_days || 30),
                price5Seater: p?.price_5_seater ?? '',
                price5PlusSeater: p?.price_5_plus_seater ?? '',
              }));
            }}
            options={[
              { value: '', label: 'Select package...' },
              ...packages.map((p) => ({ value: p.id, label: p.name || p.packageName })),
            ]}
          />
          <Input
            label="Version Number"
            type="number"
            min="1"
            required
            value={verForm.versionNumber}
            onChange={(e) => setVerForm((s) => ({ ...s, versionNumber: e.target.value }))}
          />
          <Input
            label="Validity (Days)"
            type="number"
            min="1"
            required
            value={verForm.validityDays}
            onChange={(e) => setVerForm((s) => ({ ...s, validityDays: e.target.value }))}
          />
          <Select
            label="City Scope"
            value={verForm.allCities ? 'all' : 'city'}
            onChange={(e) => setVerForm((s) => ({ ...s, allCities: e.target.value === 'all' }))}
            options={[
              { value: 'all', label: 'All Cities' },
              { value: 'city', label: 'Specific City' },
            ]}
          />
          {!verForm.allCities && (
            <Select
              label="City"
              required
              value={verForm.cityId}
              onChange={(e) => setVerForm((s) => ({ ...s, cityId: e.target.value }))}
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
            value={verForm.price5Seater}
            onChange={(e) => setVerForm((s) => ({ ...s, price5Seater: e.target.value }))}
          />
          <Input
            label="5+ Seater Price (INR)"
            type="number"
            min="0"
            value={verForm.price5PlusSeater}
            onChange={(e) => setVerForm((s) => ({ ...s, price5PlusSeater: e.target.value }))}
          />
          <DatePicker
            label="Effective From (IST)"
            value={verForm.effectiveFrom}
            onChange={(val) => setVerForm((s) => ({ ...s, effectiveFrom: val }))}
          />
          <DatePicker
            label="Effective To (IST)"
            value={verForm.effectiveTo}
            minDate={verForm.effectiveFrom}
            onChange={(val) => setVerForm((s) => ({ ...s, effectiveTo: val }))}
          />
        </form>
      </Dialog>
    </div>
  );
}
