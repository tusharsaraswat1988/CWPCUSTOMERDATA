import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatCurrency } from '../lib/apiClient';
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
import SolarPriceBookPanel from './SolarPriceBookPanel';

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

  const [activeTab, setActiveTab] = useState('packages');
  const [search, setSearch] = useState('');
  const [pkgOpen, setPkgOpen] = useState(false);
  const [pkgForm, setPkgForm] = useState({
    id: '',
    name: '',
    validityDays: '30',
    price5Seater: '',
    price5PlusSeater: '',
    items: [],
    status: 'active',
    description: '',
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

  // Live Pricing Quote Simulator (delegates all math to backend Phase 3 pricing engine)
  const [quotePkgId, setQuotePkgId] = useState('');
  const [quoteCityId, setQuoteCityId] = useState('');
  const [quoteSegment, setQuoteSegment] = useState('5_seater');
  const [quotePanelCount, setQuotePanelCount] = useState('10');
  const [quoteResult, setQuoteResult] = useState(null);

  const packagesQuery = useQuery({
    queryKey: ['packages'],
    queryFn: () => restRequest('/api/v1/catalogue/packages'),
    staleTime: 60_000,
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => restRequest('/api/v1/catalogue/services'),
    staleTime: 60_000,
  });

  const solarTiersQuery = useQuery({
    queryKey: ['solarPricingTiers'],
    queryFn: () => restRequest('/api/v1/catalogue/solar-pricing-tiers'),
    staleTime: 60_000,
  });

  const citiesQuery = useQuery({
    queryKey: ['orgCities'],
    queryFn: () => restRequest('/api/v1/org/cities').catch(() => ({ cities: [] })),
    staleTime: 120_000,
  });

  const catalogueVersionsQuery = useQuery({
    queryKey: ['cataloguePackageVersions'],
    queryFn: () => restRequest('/api/v1/catalogue/packages').catch(() => ({ packages: [] })),
    staleTime: 60_000,
  });

  const flagsQuery = useQuery({
    queryKey: ['catalogueFlags'],
    queryFn: () => restRequest('/api/v1/catalogue/flags').catch(() => ({ priceBookEnforced: false, gstInQuotes: false })),
    staleTime: 60_000,
  });
  const flagsData = flagsQuery.data || { priceBookEnforced: false, gstInQuotes: false };

  const packages = packagesQuery.data?.packages || packagesQuery.data?.data || [];
  const services = servicesQuery.data?.services || servicesQuery.data?.data || [];
  const solarTiers = solarTiersQuery.data?.tiers || solarTiersQuery.data?.data || [];
  const cities = citiesQuery.data?.cities || citiesQuery.data?.data || [];
  const versionedPackages = catalogueVersionsQuery.data?.packages || [];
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
    if (!pkgForm.items?.length) return true;
    return pkgForm.items.some((it) => {
      const cat = serviceById.get(String(it.service_id))?.category;
      return ['dcc', 'car_wash', 'detailing'].includes(cat);
    });
  }, [pkgForm.items, serviceById]);

  const selectedQuotePkg = useMemo(
    () => packages.find((p) => String(p.id) === String(quotePkgId)) || null,
    [packages, quotePkgId]
  );
  const isQuoteSolarOnly = Boolean(selectedQuotePkg?.includes_solar && !selectedQuotePkg?.includes_car);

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
      setPkgOpen(false);
      queryClient.invalidateQueries({ queryKey: ['packages'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save package.'),
  });

  const quoteMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/catalogue/pricing/quote', { method: 'POST', body }),
    onSuccess: (data) => setQuoteResult(data),
    onError: (err) => toast.error(err.message || 'Quote simulation failed.'),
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
      queryClient.invalidateQueries({ queryKey: ['cataloguePackageVersions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to create package version.'),
  });

  const publishVersionMutation = useMutation({
    mutationFn: (versionId) => restRequest(`/api/v1/catalogue/packages/${encodeURIComponent(versionId)}/publish`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Package version published.');
      queryClient.invalidateQueries({ queryKey: ['cataloguePackageVersions'] });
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
            {r.validity_days ? `${r.validity_days} days validity` : 'Canonical package'}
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
                  : [{
                      service_id: activeServices[0]?.id || '',
                      quantity: '1',
                      frequency: defaultFreqForCategory(activeServices[0]?.category),
                      duration_months: '',
                    }];
                setPkgForm({
                  id: r.id,
                  name: r.name || r.packageName || '',
                  validityDays: String(r.validity_days || 30),
                  price5Seater: r.price_5_seater ?? r.price ?? r.base_price ?? '',
                  price5PlusSeater: r.price_5_plus_seater ?? '',
                  items: existingItems,
                  status: isActive ? 'active' : 'retired',
                  description: r.description || '',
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
                const itemsPayload = (Array.isArray(r.items) ? r.items : []).map((it) => ({
                  service_id: it.service_id || it.serviceId,
                  quantity: Math.max(1, Number(it.quantity || 1)),
                  frequency: it.frequency || null,
                  duration_months: it.duration_months || null,
                }));
                if (!itemsPayload.length) {
                  toast.error('Cannot update status: package has no included services.');
                  return;
                }
                savePkgMutation.mutate({
                  id: r.id,
                  name: r.name || r.packageName,
                  validity_days: Number(r.validity_days || 30),
                  price_5_seater: r.price_5_seater ?? null,
                  price_5_plus_seater: r.price_5_plus_seater ?? null,
                  items: itemsPayload,
                  is_active: !isActive,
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-700">
        <span className="font-semibold">B2 Feature Flags (Read-Only):</span>
        <div className="flex flex-wrap gap-3">
          <span>
            <code>CWP_PRICE_BOOK_ENFORCED</code>:{' '}
            <strong className={flagsData.priceBookEnforced ? 'text-emerald-700' : 'text-amber-700'}>
              {flagsData.priceBookEnforced ? 'ON' : 'OFF (Legacy fallback active)'}
            </strong>
          </span>
          <span>
            <code>CWP_GST_IN_QUOTES</code>:{' '}
            <strong className={flagsData.gstInQuotes ? 'text-emerald-700' : 'text-amber-700'}>
              {flagsData.gstInQuotes ? 'ON' : 'OFF (Ex-GST totals)'}
            </strong>
          </span>
        </div>
      </div>

      <Tabs
        activeId={activeTab}
        onChange={setActiveTab}
        ariaLabel="Pricing and Packages Sections"
        tabs={[
          { id: 'packages', label: 'Packages & Plans', icon: 'inventory_2', badge: packages.length },
          { id: 'solar_price_book', label: 'Solar Price Book', icon: 'table_chart' },
          { id: 'solar', label: 'Solar Pricing Tiers (Legacy)', icon: 'solar_power', badge: solarTiers.length },
          { id: 'versions', label: 'Versions & City Scope', icon: 'layers', badge: flattenedVersions.length },
        ]}
      />

      {activeTab === 'solar_price_book' && (
        <SolarPriceBookPanel
          packages={packages}
          services={services}
          versionedPackages={versionedPackages}
          canManageCatalogue={canManageCatalogue}
          canPublishCatalogue={canPublishCatalogue}
        />
      )}

      {activeTab === 'packages' && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card
          padding="p-0"
          title="Packages & Plans"
          subtitle="Manage canonical packages and billing cycles"
          className="lg:col-span-2"
          actions={
            canManageCatalogue ? (
              <Button
                variant="primary"
                icon="add"
                onClick={() => {
                  const firstSvc = activeServices[0];
                  setPkgForm({
                    id: '',
                    name: '',
                    validityDays: '30',
                    price5Seater: '',
                    price5PlusSeater: '',
                    items: [{
                      service_id: firstSvc?.id || '',
                      quantity: '1',
                      frequency: defaultFreqForCategory(firstSvc?.category),
                      duration_months: '',
                    }],
                    status: 'active',
                    description: '',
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

        {/* Backend-Authoritative Pricing Quote Simulator */}
        <Card title="Pricing Quote Simulator" subtitle="Evaluated by backend Phase 3 pricing engine">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!quotePkgId) {
                toast.warning('Select a package first.');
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
              Calculate Server Quote
            </Button>
          </form>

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
          title="Solar Pricing Tiers"
          subtitle="Panel-count slabs and minimum billing floors (D-01 / D-02)"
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
          subtitle="Immutable Phase 3 package versions with city isolation and draft/publish lifecycle"
          actions={
            canManageCatalogue ? (
              <Button
                variant="primary"
                icon="add"
                onClick={() => {
                  const firstPkg = packages[0];
                  setVerForm({
                    packageId: firstPkg?.id || '',
                    versionNumber: '1',
                    validityDays: String(firstPkg?.validity_days || 30),
                    allCities: true,
                    cityId: cities[0]?.id || '',
                    effectiveFrom: '',
                    effectiveTo: '',
                    price5Seater: firstPkg?.price_5_seater ?? '',
                    price5PlusSeater: firstPkg?.price_5_plus_seater ?? '',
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
            loading={catalogueVersionsQuery.isLoading}
            error={catalogueVersionsQuery.error}
            onRetry={() => catalogueVersionsQuery.refetch()}
            emptyTitle="No package versions created yet"
          />
        </Card>
      )}

      <Dialog
        open={pkgOpen}
        onClose={() => setPkgOpen(false)}
        title={pkgForm.id ? 'Edit Package' : 'New Package'}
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
          onSubmit={(e) => {
            e.preventDefault();
            const cleanedItems = (pkgForm.items || [])
              .filter((it) => it.service_id)
              .map((it) => {
                const svcCat = serviceById.get(String(it.service_id))?.category;
                const validFreqs = frequencyOptionsForCategory(svcCat).map((f) => f.value);
                const freq = validFreqs.includes(it.frequency) ? it.frequency : defaultFreqForCategory(svcCat);
                return {
                  service_id: it.service_id,
                  quantity: Math.max(1, parseInt(it.quantity || 1, 10)),
                  frequency: freq,
                  duration_months: it.duration_months !== '' && it.duration_months != null
                    ? Math.max(1, parseInt(it.duration_months, 10))
                    : null,
                };
              });

            if (cleanedItems.length === 0) {
              toast.error('Add at least one included service.');
              return;
            }
            const uniqueIds = new Set(cleanedItems.map((it) => String(it.service_id)));
            if (uniqueIds.size !== cleanedItems.length) {
              toast.error('Each service can only be added once per package. Adjust its quantity instead.');
              return;
            }

            savePkgMutation.mutate({
              id: pkgForm.id || undefined,
              name: pkgForm.name.trim(),
              validity_days: Number(pkgForm.validityDays || 30),
              price_5_seater: hasCarServiceInForm && pkgForm.price5Seater !== '' ? Number(pkgForm.price5Seater) : null,
              price_5_plus_seater: hasCarServiceInForm && pkgForm.price5PlusSeater !== '' ? Number(pkgForm.price5PlusSeater) : null,
              items: cleanedItems,
              is_active: pkgForm.status === 'active',
              description: pkgForm.description.trim(),
            });
          }}
          className="space-y-4"
        >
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
              label="Status"
              value={pkgForm.status}
              onChange={(e) => setPkgForm((s) => ({ ...s, status: e.target.value }))}
              options={[
                { value: 'active', label: 'Active' },
                { value: 'retired', label: 'Retired' },
              ]}
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">Included Services, Quantity & Frequency</h4>
                <p className="text-xs text-slate-500">Configure each service&apos;s visits/credits and cadence independently of package validity.</p>
              </div>
              <Button
                type="button"
                variant="tonal"
                size="sm"
                icon="add"
                onClick={() => {
                  const usedIds = new Set((pkgForm.items || []).map((it) => String(it.service_id)));
                  const nextSvc = activeServices.find((s) => !usedIds.has(String(s.id))) || activeServices[0];
                  setPkgForm((s) => ({
                    ...s,
                    items: [
                      ...(s.items || []),
                      {
                        service_id: nextSvc?.id || '',
                        quantity: '1',
                        frequency: defaultFreqForCategory(nextSvc?.category),
                        duration_months: '',
                      },
                    ],
                  }));
                }}
              >
                Add Service
              </Button>
            </div>

            <div className="space-y-2.5">
              {(pkgForm.items || []).map((item, idx) => {
                const svcCat = serviceById.get(String(item.service_id))?.category;
                const freqOptions = frequencyOptionsForCategory(svcCat);
                const serviceOptions = [
                  { value: '', label: 'Select service...' },
                  ...activeServices.map((svc) => ({ value: svc.id, label: `${svc.name} (${svc.category})` })),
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
                        disabled={(pkgForm.items || []).length <= 1}
                        onClick={() =>
                          setPkgForm((s) => ({
                            ...s,
                            items: s.items.filter((_, i) => i !== idx),
                          }))
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>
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

          <Textarea
            label="Description"
            value={pkgForm.description}
            onChange={(e) => setPkgForm((s) => ({ ...s, description: e.target.value }))}
          />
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
