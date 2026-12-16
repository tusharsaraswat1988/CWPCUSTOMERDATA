import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { postAction, restRequest, formatCurrency } from '../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  Select,
  StatusBadge,
  Textarea,
  statusToneFor,
  useToast,
} from '../components/ui';

export default function PricingPackagesPage() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [search, setSearch] = useState('');
  const [pkgOpen, setPkgOpen] = useState(false);
  const [pkgForm, setPkgForm] = useState({
    id: '',
    name: '',
    validityDays: '30',
    price5Seater: '',
    price5PlusSeater: '',
    serviceId: '',
    items: [],
    status: 'active',
    description: '',
  });

  // Live Pricing Quote Simulator (delegates all math to backend /api/v1/catalogue/pricing/quote)
  const [quotePkgId, setQuotePkgId] = useState('');
  const [quoteSegment, setQuoteSegment] = useState('5_seater');
  const [quoteResult, setQuoteResult] = useState(null);

  const packagesQuery = useQuery({
    queryKey: ['packages'],
    queryFn: () => postAction('getPackages', {}),
    staleTime: 60_000,
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => postAction('getServices', {}),
    staleTime: 60_000,
  });

  const packages = packagesQuery.data?.packages || packagesQuery.data?.data || [];
  const services = servicesQuery.data?.services || servicesQuery.data?.data || [];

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
    mutationFn: (payload) => postAction('savePackage', { packageData: payload }),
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
      label: 'Category',
      render: (r) => <span className="text-xs font-semibold uppercase text-slate-700">{derivePkgCategory(r)}</span>,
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
      render: (r) => (
        <div className="flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            icon="edit"
            aria-label={`Edit ${r.name || r.packageName || 'package'}`}
            onClick={() => {
              setPkgForm({
                id: r.id,
                name: r.name || r.packageName || '',
                validityDays: String(r.validity_days || 30),
                price5Seater: r.price_5_seater ?? r.price ?? r.base_price ?? '',
                price5PlusSeater: r.price_5_plus_seater ?? '',
                serviceId: r.items?.[0]?.service_id || services[0]?.id || '',
                items: Array.isArray(r.items) ? r.items : [],
                status: r.status || (r.is_active === false ? 'retired' : 'active'),
                description: r.description || '',
              });
              setPkgOpen(true);
            }}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card
          padding="p-0"
          title="Packages & Plans"
          subtitle="Manage canonical packages and billing cycles"
          className="lg:col-span-2"
          actions={
            <Button
              variant="primary"
              icon="add"
              onClick={() => {
                setPkgForm({
                  id: '',
                  name: '',
                  validityDays: '30',
                  price5Seater: '',
                  price5PlusSeater: '',
                  serviceId: services[0]?.id || '',
                  items: [],
                  status: 'active',
                  description: '',
                });
                setPkgOpen(true);
              }}
            >
              New Package
            </Button>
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
              const selectedPkg = packages.find((p) => String(p.id) === String(quotePkgId));
              const resolvedRate = selectedPkg
                ? (quoteSegment === '5_plus_seater'
                    ? (selectedPkg.price_5_plus_seater ?? selectedPkg.price_5_seater ?? selectedPkg.price)
                    : (selectedPkg.price_5_seater ?? selectedPkg.price))
                : undefined;
              quoteMutation.mutate({
                packageVersionId: quotePkgId,
                vehicleSegment: quoteSegment,
                unitPrice: resolvedRate != null ? Number(resolvedRate) : undefined,
              });
            }}
            className="space-y-4"
          >
            <Select
              label="Package"
              value={quotePkgId}
              onChange={(e) => setQuotePkgId(e.target.value)}
              options={[
                { value: '', label: 'Select package...' },
                ...packages.map((p) => ({ value: p.id, label: p.name || p.packageName })),
              ]}
            />
            <Select
              label="Vehicle Segment"
              value={quoteSegment}
              onChange={(e) => setQuoteSegment(e.target.value)}
              options={[
                { value: '5_seater', label: '5-Seater (Hatchback / Sedan)' },
                { value: '5_plus_seater', label: '5+ Seater (SUV / MUV)' },
              ]}
            />
            <Button type="submit" variant="tonal" className="w-full" loading={quoteMutation.isPending}>
              Calculate Server Quote
            </Button>
          </form>

          {quoteResult && (
            <div className="mt-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Base Amount</span>
                <span className="font-semibold">{formatCurrency(quoteResult.quote?.subtotal ?? quoteResult.quote?.baseAmount ?? quoteResult.baseAmount ?? quoteResult.subtotal ?? 0)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Payable</span>
                <span className="font-bold text-slate-900">{formatCurrency(quoteResult.quote?.totalAmount ?? quoteResult.quote?.total ?? quoteResult.totalAmount ?? quoteResult.total ?? 0)}</span>
              </div>
            </div>
          )}
        </Card>
      </div>

      <Dialog
        open={pkgOpen}
        onClose={() => setPkgOpen(false)}
        title={pkgForm.id ? 'Edit Package' : 'New Package'}
        size="md"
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
            const itemsPayload = pkgForm.items?.length
              ? pkgForm.items.map((it) => ({
                  service_id: it.service_id,
                  quantity: it.quantity || 1,
                }))
              : pkgForm.serviceId
                ? [{ service_id: pkgForm.serviceId, quantity: 1 }]
                : [];
            savePkgMutation.mutate({
              id: pkgForm.id || undefined,
              name: pkgForm.name.trim(),
              validity_days: Number(pkgForm.validityDays || 30),
              price_5_seater: pkgForm.price5Seater !== '' ? Number(pkgForm.price5Seater) : null,
              price_5_plus_seater: pkgForm.price5PlusSeater !== '' ? Number(pkgForm.price5PlusSeater) : null,
              items: itemsPayload,
              is_active: pkgForm.status === 'active',
              description: pkgForm.description.trim(),
            });
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <Input
            label="Package Name"
            required
            value={pkgForm.name}
            onChange={(e) => setPkgForm((s) => ({ ...s, name: e.target.value }))}
          />
          <Input
            label="Validity (Days)"
            type="number"
            min="1"
            required
            value={pkgForm.validityDays}
            onChange={(e) => setPkgForm((s) => ({ ...s, validityDays: e.target.value }))}
          />
          <Input
            label="5-Seater Price (INR)"
            type="number"
            min="0"
            value={pkgForm.price5Seater}
            onChange={(e) => setPkgForm((s) => ({ ...s, price5Seater: e.target.value }))}
          />
          <Input
            label="5+ Seater Price (INR)"
            type="number"
            min="0"
            value={pkgForm.price5PlusSeater}
            onChange={(e) => setPkgForm((s) => ({ ...s, price5PlusSeater: e.target.value }))}
          />
          {!pkgForm.id && (
            <Select
              label="Primary Included Service"
              value={pkgForm.serviceId}
              onChange={(e) => setPkgForm((s) => ({ ...s, serviceId: e.target.value }))}
              options={[
                { value: '', label: 'Select service...' },
                ...services.map((svc) => ({ value: svc.id, label: `${svc.name} (${svc.category})` })),
              ]}
            />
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
          <Textarea
            label="Description"
            className="sm:col-span-2"
            value={pkgForm.description}
            onChange={(e) => setPkgForm((s) => ({ ...s, description: e.target.value }))}
          />
        </form>
      </Dialog>
    </div>
  );
}
