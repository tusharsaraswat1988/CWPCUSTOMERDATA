import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { postAction, formatCurrency } from '../lib/apiClient';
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

  const [activeTab, setActiveTab] = useState('services');
  const [search, setSearch] = useState('');

  // Service dialog state
  const [svcOpen, setSvcOpen] = useState(false);
  const [svcForm, setSvcForm] = useState({ id: '', name: '', category: 'car_wash', price5Seater: '', price5PlusSeater: '', status: 'active', description: '' });

  // Addon dialog state
  const [addonOpen, setAddonOpen] = useState(false);
  const [addonForm, setAddonForm] = useState({ id: '', name: '', code: '', price: '', status: 'active', description: '' });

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

  const services = servicesQuery.data?.services || servicesQuery.data?.data || [];
  const addons = addonsQuery.data?.addons || addonsQuery.data?.data || [];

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
      toast.success('Service updated.');
      queryClient.invalidateQueries({ queryKey: ['services'] });
    },
    onError: (err) => toast.error(err.message || 'Could not delete service.'),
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
      toast.success('Add-on removed.');
      queryClient.invalidateQueries({ queryKey: ['addons'] });
    },
    onError: (err) => toast.error(err.message || 'Could not remove add-on.'),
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
        const p5 = r.price_5_seater ?? r.base_price ?? r.price;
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
        const st = r.is_active === false ? 'inactive' : (r.status || 'active');
        return <StatusBadge label={st} tone={statusToneFor(st)} dot />;
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) => (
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
                status: r.is_active === false ? 'inactive' : (r.status || 'active'),
                description: r.description || '',
              });
              setSvcOpen(true);
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            icon="delete"
            aria-label={`Retire ${r.name}`}
            onClick={() => retireServiceMutation.mutate(r.id)}
          />
        </div>
      ),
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
          <div className="text-xs text-slate-500 font-mono">{r.code || r.addon_code || '—'}</div>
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
      render: (r) => <StatusBadge label={r.status || 'active'} tone={statusToneFor(r.status || 'active')} dot />,
    },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            icon="edit"
            onClick={() => {
              setAddonForm({
                id: r.id,
                name: r.name || '',
                code: r.code || r.addon_code || '',
                price: r.price ?? r.base_price ?? '',
                status: r.status || 'active',
                description: r.description || '',
              });
              setAddonOpen(true);
            }}
          />
          <Button variant="ghost" size="sm" icon="delete" onClick={() => retireAddonMutation.mutate(r.id)} />
        </div>
      ),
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
          ]}
        />
        <Button
          variant="primary"
          icon="add"
          onClick={() => {
            if (activeTab === 'services') {
              setSvcForm({ id: '', name: '', category: 'car_wash', price5Seater: '', price5PlusSeater: '', status: 'active', description: '' });
              setSvcOpen(true);
            } else {
              setAddonForm({ id: '', name: '', code: '', price: '', status: 'active', description: '' });
              setAddonOpen(true);
            }
          }}
        >
          {activeTab === 'services' ? 'New Service' : 'New Add-on'}
        </Button>
      </div>

      <Card padding="p-0">
        <div className="p-4 border-b border-slate-100">
          <Input
            placeholder={`Search ${activeTab}...`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            leadingIcon="search"
          />
        </div>

        {activeTab === 'services' ? (
          <DataTable
            columns={serviceColumns}
            rows={filteredServices}
            loading={servicesQuery.isLoading}
            error={servicesQuery.error}
            onRetry={() => servicesQuery.refetch()}
            emptyTitle="No services found"
          />
        ) : (
          <DataTable
            columns={addonColumns}
            rows={filteredAddons}
            loading={addonsQuery.isLoading}
            error={addonsQuery.error}
            onRetry={() => addonsQuery.refetch()}
            emptyTitle="No add-ons found"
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
            saveServiceMutation.mutate({
              id: svcForm.id || undefined,
              name: svcForm.name.trim(),
              category: svcForm.category,
              price_5_seater: svcForm.price5Seater !== '' ? Number(svcForm.price5Seater) : null,
              price_5_plus_seater: svcForm.price5PlusSeater !== '' ? Number(svcForm.price5PlusSeater) : null,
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
          <Select
            label="Status"
            value={svcForm.status}
            onChange={(e) => setSvcForm((s) => ({ ...s, status: e.target.value }))}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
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
              code: addonForm.code.trim(),
              price: Number(addonForm.price || 0),
              status: addonForm.status,
              description: addonForm.description.trim(),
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
            label="Code"
            required
            value={addonForm.code}
            onChange={(e) => setAddonForm((s) => ({ ...s, code: e.target.value }))}
          />
          <Input
            label="Price (INR)"
            type="number"
            min="0"
            required
            value={addonForm.price}
            onChange={(e) => setAddonForm((s) => ({ ...s, price: e.target.value }))}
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
          <Textarea
            label="Description"
            value={addonForm.description}
            onChange={(e) => setAddonForm((s) => ({ ...s, description: e.target.value }))}
          />
        </form>
      </Dialog>
    </div>
  );
}
