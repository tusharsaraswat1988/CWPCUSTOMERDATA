import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { postAction, formatCurrency, formatIstDate, formatIstDateTime } from '../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Drawer,
  Input,
  Select,
  StatusBadge,
  Textarea,
  Tabs,
  statusToneFor,
  useToast,
} from '../components/ui';

const EMPTY_FORM = {
  id: '',
  name: '',
  phone: '',
  address: '',
  serviceCategory: 'dcc',
  packageType: '',
  agreedPrice: '',
  billingCycle: 'monthly',
  startDate: formatIstDate(),
  status: 'active',
  route: '',
  staffId: '',
  vehicleNo: '',
  carMake: '',
  carColor: 'White',
  seaterType: '5_seater',
  panelCount: '',
  kwLoad: '',
  notes: '',
};

export default function CustomersPage() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});

  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [drawerTab, setDrawerTab] = useState('assets');
  const [confirmDelete, setConfirmDelete] = useState(null);

  // Solar installation inline form state inside Drawer
  const [solarForm, setSolarForm] = useState({ locationId: '', panelCount: '', kwLoad: '', notes: '' });
  // Location inline form state inside Drawer
  const [locForm, setLocForm] = useState({ label: '', address: '', addressType: 'home', googleMapsUrl: '' });

  const customersQuery = useQuery({
    queryKey: ['customers'],
    queryFn: () => postAction('getAllCustomers', {}),
    staleTime: 30_000,
  });

  const staffQuery = useQuery({
    queryKey: ['staff-list'],
    queryFn: () => postAction('getStaffList', {}),
    staleTime: 120_000,
  });

  const routesQuery = useQuery({
    queryKey: ['routes'],
    queryFn: () => postAction('getAllRoutes', {}),
    staleTime: 120_000,
  });

  const packagesQuery = useQuery({
    queryKey: ['packages'],
    queryFn: () => postAction('getPackages', {}),
    staleTime: 120_000,
  });

  const profileQuery = useQuery({
    queryKey: ['customer-profile', selectedCustomer?.id],
    queryFn: () => postAction('getCustomerProfile', { customerId: selectedCustomer.id }),
    enabled: Boolean(selectedCustomer?.id),
  });

  const historyQuery = useQuery({
    queryKey: ['customer-history', selectedCustomer?.id],
    queryFn: () => postAction('getCustomerServiceJobs', { customerId: selectedCustomer.id }),
    enabled: Boolean(selectedCustomer?.id) && drawerTab === 'history',
  });

  const customers = Array.isArray(customersQuery.data)
    ? customersQuery.data
    : (customersQuery.data?.customers || customersQuery.data?.data || []);
  const staffList = Array.isArray(staffQuery.data)
    ? staffQuery.data
    : (staffQuery.data?.staff || staffQuery.data?.data || []);
  const routes = Array.isArray(routesQuery.data)
    ? routesQuery.data
    : (routesQuery.data?.routes || routesQuery.data?.data || []);
  const packages = Array.isArray(packagesQuery.data)
    ? packagesQuery.data
    : (packagesQuery.data?.packages || packagesQuery.data?.data || []);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter !== 'all' && String(c.status || 'active').toLowerCase() !== statusFilter) return false;
      if (categoryFilter !== 'all' && String(c.serviceCategory || c.service_category || '').toLowerCase() !== categoryFilter) return false;
      if (!q) return true;
      const hay = `${c.name || c.customerName || ''} ${c.phone || c.customerNumber || c.mobile || ''} ${c.vehicleNo || c.carNumber || ''} ${c.vehicle || ''} ${c.address || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [customers, search, statusFilter, categoryFilter]);

  const saveMutation = useMutation({
    mutationFn: async (data) => {
      const cleanPhone = String(data.phone || '').replace(/\D/g, '').slice(-10);
      const isEdit = Boolean(data.id);
      const customerData = {
        id: data.id || undefined,
        name: data.name.trim(),
        customerName: data.name.trim(),
        phone: cleanPhone,
        customerNumber: cleanPhone,
        mobile: cleanPhone,
        address: data.address.trim(),
        serviceCategory: data.serviceCategory,
        packageType: data.packageType || null,
        packageName: data.packageType || null,
        agreedPrice: data.agreedPrice !== '' ? Number(data.agreedPrice) : null,
        billingCycle: data.billingCycle || 'monthly',
        startDate: data.startDate || formatIstDate(),
        status: data.status || 'active',
        route: data.route || '',
        staffId: data.staffId || null,
        carMake: data.carMake.trim(),
        carColor: data.carColor || 'White',
        seaterType: data.seaterType || '5_seater',
        carNumber: data.vehicleNo.trim().toUpperCase(),
        vehicle: data.vehicleNo ? `${data.vehicleNo.trim()} ${data.carMake.trim()}`.trim() : '',
        vehicles: data.vehicleNo.trim()
          ? [{
              registration_no: data.vehicleNo.trim().toUpperCase(),
              brand_or_model: data.carMake.trim(),
              car_make: data.carMake.trim(),
              car_color: data.carColor || 'White',
              seater_type: data.seaterType || '5_seater',
            }]
          : [],
        panelCount: data.panelCount ? Number(data.panelCount) : null,
        kwLoad: data.kwLoad ? Number(data.kwLoad) : null,
        notes: data.notes.trim(),
      };
      return isEdit
        ? postAction('updateCustomer', { customerData })
        : postAction('saveCustomer', { customerData });
    },
    onSuccess: (_, vars) => {
      toast.success(vars.id ? 'Customer updated successfully.' : 'Customer created successfully.');
      setFormOpen(false);
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      if (selectedCustomer?.id) {
        queryClient.invalidateQueries({ queryKey: ['customer-profile', selectedCustomer.id] });
      }
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to save customer.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (customerId) => postAction('deleteCustomer', { customerId }),
    onSuccess: () => {
      toast.success('Customer deleted.');
      setConfirmDelete(null);
      setSelectedCustomer(null);
      queryClient.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (err) => toast.error(err.message || 'Could not delete customer.'),
  });

  const addSolarMutation = useMutation({
    mutationFn: (payload) => postAction('saveSolarInstallation', { solarInstallation: payload }),
    onSuccess: () => {
      toast.success('Solar installation saved.');
      setSolarForm({ locationId: '', panelCount: '', kwLoad: '', notes: '' });
      queryClient.invalidateQueries({ queryKey: ['customer-profile', selectedCustomer?.id] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save solar installation.'),
  });

  const deleteSolarMutation = useMutation({
    mutationFn: (solarId) => postAction('deleteSolarInstallation', { solarId }),
    onSuccess: () => {
      toast.success('Solar installation removed.');
      queryClient.invalidateQueries({ queryKey: ['customer-profile', selectedCustomer?.id] });
    },
    onError: (err) => toast.error(err.message || 'Failed to remove solar installation.'),
  });

  const addLocationMutation = useMutation({
    mutationFn: (payload) => postAction('saveCustomerLocation', payload),
    onSuccess: () => {
      toast.success('Service location saved.');
      setLocForm({ label: '', address: '', addressType: 'home', googleMapsUrl: '' });
      queryClient.invalidateQueries({ queryKey: ['customer-profile', selectedCustomer?.id] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save location.'),
  });

  const deleteLocationMutation = useMutation({
    mutationFn: (locationId) => postAction('deleteCustomerLocation', { locationId, customerId: selectedCustomer?.id }),
    onSuccess: () => {
      toast.success('Location removed.');
      queryClient.invalidateQueries({ queryKey: ['customer-profile', selectedCustomer?.id] });
    },
    onError: (err) => toast.error(err.message || 'Failed to remove location.'),
  });

  function openCreate() {
    setFormErrors({});
    setFormState(EMPTY_FORM);
    setFormOpen(true);
  }

  function openEdit(cust) {
    setFormErrors({});
    setFormState({
      id: cust.id,
      name: cust.name || cust.customerName || '',
      phone: cust.phone || cust.customerNumber || cust.mobile || '',
      address: cust.address || '',
      serviceCategory: cust.serviceCategory || cust.service_category || 'dcc',
      packageType: cust.packageType || cust.packageName || '',
      agreedPrice: cust.agreedPrice ?? '',
      billingCycle: cust.billingCycle || 'monthly',
      startDate: (cust.startDate || '').slice(0, 10) || formatIstDate(),
      status: cust.status || 'active',
      route: cust.route || '',
      staffId: cust.staffId || '',
      vehicleNo: cust.vehicleNo || cust.carNumber || cust.vehicles?.[0]?.registration_no || '',
      carMake: cust.carMake || '',
      carColor: cust.carColor || 'White',
      seaterType: cust.seaterType || '5_seater',
      panelCount: cust.panelCount ?? '',
      kwLoad: cust.kwLoad ?? '',
      notes: cust.notes || '',
    });
    setFormOpen(true);
  }

  function handleFormSubmit(e) {
    e.preventDefault();
    const errs = {};
    if (!formState.name.trim()) errs.name = 'Customer name is required.';
    const digits = String(formState.phone || '').replace(/\D/g, '');
    if (digits.length < 10) errs.phone = 'Enter a valid 10-digit phone number.';
    if (!formState.address.trim()) errs.address = 'Address is required.';
    setFormErrors(errs);
    if (Object.keys(errs).length > 0) return;
    saveMutation.mutate(formState);
  }

  const profile = profileQuery.data?.profile || profileQuery.data || {};
  const locations = profile.addresses || profile.locations || [];
  const vehicles = profile.vehicles || [];
  const solarInstallations = profile.solarInstallations || profile.solar_installations || [];
  const serviceJobs = Array.isArray(historyQuery.data)
    ? historyQuery.data
    : (historyQuery.data?.jobs || historyQuery.data?.data || []);

  const columns = [
    {
      key: 'name',
      label: 'Customer',
      sortable: true,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name || r.customerName || 'Unnamed'}</div>
          <div className="text-xs text-slate-500">{r.phone || r.customerNumber || r.mobile || '—'}</div>
        </div>
      ),
    },
    {
      key: 'serviceCategory',
      label: 'Category / Plan',
      sortable: true,
      render: (r) => (
        <div>
          <div className="text-xs font-semibold uppercase text-slate-700">{r.serviceCategory || 'dcc'}</div>
          <div className="text-xs text-slate-500">{r.packageType || r.packageName || 'Standard'}</div>
        </div>
      ),
    },
    {
      key: 'vehicle',
      label: 'Assets',
      render: (r) => (
        <div className="text-xs text-slate-600">
          {r.vehicleNo || r.vehicle || (r.panelCount ? `${r.panelCount} Solar Panels` : '—')}
        </div>
      ),
    },
    {
      key: 'agreedPrice',
      label: 'Price',
      sortable: true,
      render: (r) => {
        const amt = r.agreedPrice ?? r.agreed_price;
        return <span className="font-medium text-slate-800">{amt != null && Number(amt) > 0 ? formatCurrency(amt) : '—'}</span>;
      },
    },
    {
      key: 'status',
      label: 'Status',
      sortable: true,
      render: (r) => {
        const st = r.status || (r.isActive === false ? 'inactive' : 'active');
        return <StatusBadge label={st} tone={statusToneFor(st)} dot />;
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button variant="ghost" size="sm" icon="edit" onClick={() => openEdit(r)} aria-label={`Edit ${r.name || r.customerName || 'customer'}`} />
          <Button variant="ghost" size="sm" icon="delete" onClick={() => setConfirmDelete(r)} aria-label={`Delete ${r.name || r.customerName || 'customer'}`} />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <Card
        padding="p-0"
        title="Customer Directory & Assets"
        subtitle="Click any customer row to manage vehicles, solar installations, locations & history"
        actions={
          <Button variant="primary" icon="person_add" onClick={openCreate}>
            Add Customer
          </Button>
        }
      >
        {/* Filters */}
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[220px]">
            <Input
              placeholder="Search name, phone, vehicle, address..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              leadingIcon="search"
            />
          </div>
          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Statuses' },
              { value: 'active', label: 'Active' },
              { value: 'paused', label: 'Paused' },
              { value: 'stopped', label: 'Stopped' },
            ]}
          />
          <Select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Categories' },
              { value: 'dcc', label: 'Daily Car Cleaning' },
              { value: 'car_washing', label: 'Car Washing' },
              { value: 'solar_cleaning', label: 'Solar Cleaning' },
            ]}
          />
        </div>

        <DataTable
          columns={columns}
          rows={filteredCustomers}
          loading={customersQuery.isLoading}
          error={customersQuery.error}
          onRetry={() => customersQuery.refetch()}
          onRowClick={(row) => {
            setSelectedCustomer(row);
            setDrawerTab('assets');
          }}
          emptyTitle="No customers match your filters"
          ariaLabel="Customers table"
        />
      </Card>

      {/* Create / Edit Customer Dialog */}
      <Dialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={formState.id ? 'Edit Customer' : 'New Customer'}
        subtitle="Customer account, subscription plan & primary asset details"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button type="submit" form="customer-form" variant="primary" loading={saveMutation.isPending}>
              {formState.id ? 'Save Changes' : 'Create Customer'}
            </Button>
          </>
        }
      >
        <form id="customer-form" noValidate onSubmit={handleFormSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Full Name"
            required
            value={formState.name}
            error={formErrors.name}
            onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
          />
          <Input
            label="Phone Number"
            required
            type="tel"
            value={formState.phone}
            error={formErrors.phone}
            onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))}
          />
          <Input
            label="Address"
            required
            className="sm:col-span-2"
            value={formState.address}
            error={formErrors.address}
            onChange={(e) => setFormState((s) => ({ ...s, address: e.target.value }))}
          />
          <Select
            label="Service Category"
            value={formState.serviceCategory}
            onChange={(e) => setFormState((s) => ({ ...s, serviceCategory: e.target.value }))}
            options={[
              { value: 'dcc', label: 'Daily Car Cleaning (DCC)' },
              { value: 'car_washing', label: 'Car Washing' },
              { value: 'solar_cleaning', label: 'Solar Panel Cleaning' },
            ]}
          />
          <Select
            label="Package"
            value={formState.packageType}
            onChange={(e) => setFormState((s) => ({ ...s, packageType: e.target.value }))}
            options={[
              { value: '', label: 'Select package...' },
              ...packages.map((p) => ({ value: p.name || p.packageName, label: p.name || p.packageName })),
            ]}
          />
          <Input
            label="Agreed Price (INR)"
            type="number"
            min="0"
            value={formState.agreedPrice}
            onChange={(e) => setFormState((s) => ({ ...s, agreedPrice: e.target.value }))}
          />
          <Select
            label="Status"
            value={formState.status}
            onChange={(e) => setFormState((s) => ({ ...s, status: e.target.value }))}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'paused', label: 'Paused' },
              { value: 'stopped', label: 'Stopped' },
            ]}
          />
          <Select
            label="Assigned Staff"
            value={formState.staffId}
            onChange={(e) => setFormState((s) => ({ ...s, staffId: e.target.value }))}
            options={[
              { value: '', label: 'Unassigned' },
              ...staffList.map((st) => ({ value: st.id, label: st.name })),
            ]}
          />
          <Select
            label="Route"
            value={formState.route}
            onChange={(e) => setFormState((s) => ({ ...s, route: e.target.value }))}
            options={[
              { value: '', label: 'No route' },
              ...routes.map((rt) => ({ value: rt.name || rt.id, label: rt.name || rt.id })),
            ]}
          />
          <Input
            label="Vehicle Registration No."
            placeholder="e.g. MH12AB1234"
            value={formState.vehicleNo}
            onChange={(e) => setFormState((s) => ({ ...s, vehicleNo: e.target.value }))}
          />
          <Input
            label="Car Make / Model"
            placeholder="e.g. Hyundai Creta"
            value={formState.carMake}
            onChange={(e) => setFormState((s) => ({ ...s, carMake: e.target.value }))}
          />
          <Textarea
            label="Notes"
            className="sm:col-span-2"
            value={formState.notes}
            onChange={(e) => setFormState((s) => ({ ...s, notes: e.target.value }))}
          />
        </form>
      </Dialog>

      {/* Customer Detail & Assets Drawer */}
      <Drawer
        open={Boolean(selectedCustomer)}
        onClose={() => setSelectedCustomer(null)}
        title={selectedCustomer?.name || selectedCustomer?.customerName || 'Customer Profile'}
        subtitle={[selectedCustomer?.phone, selectedCustomer?.address].filter(Boolean).join(' · ')}
        footer={
          selectedCustomer && (
            <>
              <Button variant="secondary" onClick={() => openEdit(selectedCustomer)} icon="edit">
                Edit Account
              </Button>
              <Button variant="primary" onClick={() => setSelectedCustomer(null)}>
                Done
              </Button>
            </>
          )
        }
      >
        {selectedCustomer && (
          <div className="space-y-5">
            <Tabs
              activeId={drawerTab}
              onChange={setDrawerTab}
              tabs={[
                { id: 'assets', label: 'Vehicles & Solar', icon: 'solar_power' },
                { id: 'locations', label: 'Locations', icon: 'location_on', badge: locations.length },
                { id: 'history', label: 'Service History', icon: 'history' },
              ]}
            />

            {drawerTab === 'assets' && (
              <div className="space-y-6">
                {/* Vehicles Section */}
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 mb-2">Registered Vehicles ({vehicles.length})</h3>
                  {profileQuery.isLoading ? (
                    <div className="h-14 rounded-xl bg-slate-100 animate-pulse" />
                  ) : vehicles.length === 0 ? (
                    <p className="text-xs text-slate-500 bg-slate-50 p-3 rounded-xl border border-slate-200">
                      No structured vehicle records yet. Primary vehicle: {selectedCustomer.vehicleNo || selectedCustomer.vehicle || 'None'}.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {vehicles.map((v, idx) => (
                        <div key={v.id || idx} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between">
                          <div>
                            <div className="text-sm font-semibold text-slate-900">
                              {[v.registration_no || v.registrationNo || 'Vehicle', v.brand_or_model || v.car_make].filter(Boolean).join(' · ')}
                            </div>
                            <div className="text-xs text-slate-500">
                              {v.car_color || '—'} · {v.seater_type || '5_seater'}
                            </div>
                          </div>
                          <StatusBadge label="Vehicle" tone="info" />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Solar Installations Section */}
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 mb-2">Solar Installations ({solarInstallations.length})</h3>
                  <div className="space-y-2 mb-4">
                    {solarInstallations.map((sol) => (
                      <div key={sol.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">
                            {sol.panel_count || sol.panelCount} Panels {sol.kw_load || sol.kwLoad ? `· ${sol.kw_load || sol.kwLoad} kW` : ''}
                          </div>
                          <div className="text-xs text-slate-500">{sol.location_label || sol.notes || 'Installed asset'}</div>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="delete"
                          onClick={() => deleteSolarMutation.mutate(sol.id)}
                          aria-label="Remove solar installation"
                        />
                      </div>
                    ))}
                  </div>

                  {/* Add Solar Form */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const panels = Number(solarForm.panelCount);
                      if (!Number.isInteger(panels) || panels <= 0) {
                        toast.warning('Panel count must be a positive whole number.');
                        return;
                      }
                      addSolarMutation.mutate({
                        customerId: selectedCustomer.id,
                        locationId: solarForm.locationId || locations[0]?.id || undefined,
                        panelCount: panels,
                        capacityKw: solarForm.kwLoad ? Number(solarForm.kwLoad) : null,
                        kwLoad: solarForm.kwLoad ? Number(solarForm.kwLoad) : null,
                        notes: solarForm.notes.trim() || null,
                      });
                    }}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                  >
                    <div className="text-xs font-semibold text-slate-700">Add Solar Installation</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <Select
                        label="Location"
                        value={solarForm.locationId}
                        onChange={(e) => setSolarForm((s) => ({ ...s, locationId: e.target.value }))}
                        options={[
                          { value: '', label: locations.length ? 'Default location' : 'Primary address' },
                          ...locations.map((l) => ({ value: l.id, label: l.label || l.address_type || l.address_text || l.address })),
                        ]}
                      />
                      <Input
                        label="Panel Count"
                        type="number"
                        min="1"
                        required
                        value={solarForm.panelCount}
                        onChange={(e) => setSolarForm((s) => ({ ...s, panelCount: e.target.value }))}
                      />
                      <Input
                        label="Capacity (kW)"
                        type="number"
                        step="0.1"
                        min="0.1"
                        value={solarForm.kwLoad}
                        onChange={(e) => setSolarForm((s) => ({ ...s, kwLoad: e.target.value }))}
                      />
                    </div>
                    <Button type="submit" size="sm" variant="secondary" icon="add" loading={addSolarMutation.isPending}>
                      Add Solar Asset
                    </Button>
                  </form>
                </div>
              </div>
            )}

            {drawerTab === 'locations' && (
              <div className="space-y-4">
                {locations.map((loc) => (
                  <div key={loc.id} className="p-3 rounded-xl border border-slate-200 flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{loc.label || loc.address_type || 'Location'}</div>
                      <div className="text-xs text-slate-600 mt-0.5">{loc.address_text || loc.address}</div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="delete"
                      onClick={() => deleteLocationMutation.mutate(loc.id)}
                      aria-label="Remove location"
                    />
                  </div>
                ))}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!locForm.address.trim()) {
                      toast.warning('Address is required.');
                      return;
                    }
                    addLocationMutation.mutate({
                      customerId: selectedCustomer.id,
                      label: locForm.label.trim() || 'Service Site',
                      addressText: locForm.address.trim(),
                      address: locForm.address.trim(),
                      addressType: locForm.addressType,
                      googleMapsUrl: locForm.googleMapsUrl.trim() || null,
                    });
                  }}
                  className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                >
                  <div className="text-xs font-semibold text-slate-700">Add Service Location</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <Input
                      label="Label"
                      placeholder="Home / Office"
                      value={locForm.label}
                      onChange={(e) => setLocForm((s) => ({ ...s, label: e.target.value }))}
                    />
                    <Select
                      label="Type"
                      value={locForm.addressType}
                      onChange={(e) => setLocForm((s) => ({ ...s, addressType: e.target.value }))}
                      options={[
                        { value: 'home', label: 'Home' },
                        { value: 'office', label: 'Office' },
                        { value: 'villa', label: 'Villa / Society' },
                      ]}
                    />
                    <Input
                      label="Full Address"
                      required
                      className="sm:col-span-2"
                      value={locForm.address}
                      onChange={(e) => setLocForm((s) => ({ ...s, address: e.target.value }))}
                    />
                  </div>
                  <Button type="submit" size="sm" variant="secondary" icon="add_location" loading={addLocationMutation.isPending}>
                    Save Location
                  </Button>
                </form>
              </div>
            )}

            {drawerTab === 'history' && (
              <div className="space-y-2">
                {historyQuery.isLoading ? (
                  <div className="h-20 rounded-xl bg-slate-100 animate-pulse" />
                ) : serviceJobs.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No service jobs recorded for this customer.</p>
                ) : (
                  serviceJobs.map((job) => (
                    <div key={job.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-slate-900">{job.service_name || job.serviceType || 'Service Job'}</div>
                        <div className="text-xs text-slate-500">{formatIstDateTime(job.scheduled_date || job.created_at) || '—'}</div>
                      </div>
                      <StatusBadge label={job.status || 'completed'} tone={statusToneFor(job.status)} />
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Delete Customer?"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(null)} autoFocus>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate(confirmDelete.id)}
            >
              Delete Customer
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          Are you sure you want to delete <strong>{confirmDelete?.name || confirmDelete?.customerName || 'this customer'}</strong>? This action cannot be undone.
        </p>
      </Dialog>
    </div>
  );
}
