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
  const [pkgForm, setPkgForm] = useState({ id: '', name: '', category: 'dcc', price: '', billingCycle: 'monthly', status: 'active', description: '' });

  // Live Pricing Quote Simulator (delegates all math to backend /api/v1/catalogue/pricing/quote)
  const [quotePkgId, setQuotePkgId] = useState('');
  const [quoteSegment, setQuoteSegment] = useState('Sedan');
  const [quoteResult, setQuoteResult] = useState(null);

  const packagesQuery = useQuery({
    queryKey: ['packages'],
    queryFn: () => postAction('getPackages', {}),
    staleTime: 60_000,
  });

  const packages = packagesQuery.data?.packages || packagesQuery.data?.data || [];

  const filteredPackages = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return packages;
    return packages.filter((p) => `${p.name || p.packageName || ''} ${p.category || ''}`.toLowerCase().includes(q));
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
          <div className="text-xs text-slate-500">{r.description || 'Canonical package'}</div>
        </div>
      ),
    },
    {
      key: 'category',
      label: 'Category',
      render: (r) => <span className="text-xs font-semibold uppercase text-slate-700">{r.category || r.service_category_id || 'dcc'}</span>,
    },
    {
      key: 'price',
      label: 'Base Price',
      sortable: true,
      render: (r) => formatCurrency(r.price ?? r.base_price ?? 0),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <StatusBadge label={r.status || 'active'} tone={statusToneFor(r.status || 'active')} dot />,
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
            onClick={() => {
              setPkgForm({
                id: r.id,
                name: r.name || r.packageName || '',
                category: r.category || r.service_category_id || 'dcc',
                price: r.price ?? r.base_price ?? '',
                billingCycle: r.billing_cycle || r.billingCycle || 'monthly',
                status: r.status || 'active',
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
                setPkgForm({ id: '', name: '', category: 'dcc', price: '', billingCycle: 'monthly', status: 'active', description: '' });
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
              quoteMutation.mutate({ packageId: quotePkgId, vehicleSegment: quoteSegment });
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
                { value: 'Hatchback', label: 'Hatchback' },
                { value: 'Sedan', label: 'Sedan' },
                { value: 'SUV', label: 'SUV' },
                { value: 'Luxury', label: 'Luxury' },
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
                <span className="font-semibold">{formatCurrency(quoteResult.baseAmount ?? quoteResult.subtotal ?? 0)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Payable</span>
                <span className="font-bold text-slate-900">{formatCurrency(quoteResult.totalAmount ?? quoteResult.total ?? 0)}</span>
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
            savePkgMutation.mutate({
              id: pkgForm.id || undefined,
              name: pkgForm.name.trim(),
              category: pkgForm.category,
              price: Number(pkgForm.price || 0),
              billingCycle: pkgForm.billingCycle,
              status: pkgForm.status,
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
          <Select
            label="Category"
            value={pkgForm.category}
            onChange={(e) => setPkgForm((s) => ({ ...s, category: e.target.value }))}
            options={[
              { value: 'dcc', label: 'Daily Car Cleaning' },
              { value: 'car_washing', label: 'Car Washing' },
              { value: 'solar_cleaning', label: 'Solar Cleaning' },
            ]}
          />
          <Input
            label="Price (INR)"
            type="number"
            min="0"
            required
            value={pkgForm.price}
            onChange={(e) => setPkgForm((s) => ({ ...s, price: e.target.value }))}
          />
          <Select
            label="Billing Cycle"
            value={pkgForm.billingCycle}
            onChange={(e) => setPkgForm((s) => ({ ...s, billingCycle: e.target.value }))}
            options={[
              { value: 'monthly', label: 'Monthly' },
              { value: 'quarterly', label: 'Quarterly' },
              { value: 'annual', label: 'Annual' },
              { value: 'one_time', label: 'One-time' },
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
