import React, { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import {
  AppIcon,
  Button,
  Card,
  Dialog,
  Drawer,
  Input,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  statusToneFor,
  useToast,
} from '../components/ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';
import { CustomerGstPanel } from '../components/CustomerGstPanel';
import {
  EntitlementAssignDialog,
  getEntitlementKindMeta,
  getTodayIstYmd,
  groupEntitlementsByPackage,
  toIstYmd,
} from '../components/EntitlementAssignDialog';
import {
  CustomerAddressForm,
  createEmptyAddressDraft,
  draftToLocationPayload,
  formatStructuredAddressLines,
  locationRecordToDraft,
  validateAddressDraft,
} from '../components/CustomerAddressForm';

const SEATER_OPTIONS = [
  { value: '5_seater', label: 'Hatchback / Sedan (Up to 5 Seater)' },
  { value: '5_plus_seater', label: 'SUV / MUV (5+ Seater)' },
];

const LOCATION_LABELS = [
  { value: 'Home', label: 'Home' },
  { value: 'Office', label: 'Office' },
  { value: 'Apartment', label: 'Apartment' },
  { value: 'Other', label: 'Other' },
];

function fmtDate(val) {
  return formatIstDateDisplay(val);
}

function fmtMoney(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function groupedPackagesCountOrNull(entitlementData, contracts) {
  const count = entitlementData.loaded
    ? groupEntitlementsByPackage(entitlementData.entitlements).length
    : (contracts?.length || 0);
  return count > 0 ? count : null;
}

export function CustomerProfileDrawer({
  open,
  customerSummary,
  initialTab = 'overview',
  canWrite = false,
  canDeleteAsset = false,
  canViewFinance = false,
  canViewContracts = false,
  onClose,
  onEditCustomer,
  onArchiveCustomer,
  onProfileMutated,
}) {
  const [, navigate] = useLocation();
  const toast = useToast();
  const { hasPermission } = useAuth();
  const canBook = hasPermission('ops.bookings.manage');

  const customerId = customerSummary?.id || null;
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [profile, setProfile] = useState(null);

  // Lazy secondary data states
  const [entitlementData, setEntitlementData] = useState({ loaded: false, loading: false, entitlements: [], consumables: [], error: '' });
  const [contractData, setContractData] = useState({ loaded: false, loading: false, contracts: [], error: '' });
  const [financeData, setFinanceData] = useState({ loaded: false, loading: false, summary: null, error: '' });
  const [auditData, setAuditData] = useState({ loaded: false, loading: false, logs: [], error: '' });

  // Ledger inspection dialog
  const [ledgerModal, setLedgerModal] = useState({ open: false, account: null, loading: false, entries: [], error: '' });
  // One-time consumable assignment dialog
  const [assignEntModal, setAssignEntModal] = useState({ open: false, account: null });

  // Asset / Location inline modal state
  const [locModal, setLocModal] = useState({
    open: false,
    editing: null,
    draft: createEmptyAddressDraft(),
    showErrors: false,
    saving: false,
    error: '',
  });
  const [vehModal, setVehModal] = useState({ open: false, editing: null, locationId: '', registrationNo: '', carModel: '', seaterType: '5_seater', carColor: '', saving: false, error: '' });
  const [solarModal, setSolarModal] = useState({ open: false, editing: null, locationId: '', panelCount: '', kwLoad: '', notes: '', saving: false, error: '' });
  const [deleteConfirm, setDeleteConfirm] = useState({ open: false, kind: '', item: null, deleting: false, error: '' });

  const loadProfile = useCallback(async () => {
    if (!customerId) return;
    setLoading(true);
    setError('');
    try {
      const res = await restRequest(`/api/v1/crm/customers/${encodeURIComponent(customerId)}/profile`);
      if (!res || res.success === false || !res.profile) {
        throw new Error(res?.error || 'Failed to load customer profile.');
      }
      setProfile(res.profile);
    } catch (err) {
      setError(err.message || 'Failed to load customer profile.');
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    if (!open || !customerId) return;
    setActiveTab(initialTab || 'overview');
    setEntitlementData({ loaded: false, loading: false, entitlements: [], consumables: [], error: '' });
    setContractData({ loaded: false, loading: false, contracts: [], error: '' });
    setFinanceData({ loaded: false, loading: false, summary: null, error: '' });
    setAuditData({ loaded: false, loading: false, logs: [], error: '' });
    loadProfile();
  }, [open, customerId, initialTab, loadProfile]);

  // Lazy load tab data on demand
  useEffect(() => {
    if (!open || !customerId) return;
    if (activeTab === 'plans' && !entitlementData.loaded && !entitlementData.loading) {
      setEntitlementData((prev) => ({ ...prev, loading: true, error: '' }));
      restRequest(`/api/v1/catalogue/entitlements/customer/${encodeURIComponent(customerId)}`)
        .then((res) => {
          setEntitlementData({
            loaded: true,
            loading: false,
            entitlements: res?.entitlements || [],
            consumables: res?.consumables || [],
            error: '',
          });
        })
        .catch((err) => {
          setEntitlementData({ loaded: true, loading: false, entitlements: [], consumables: [], error: err.message || 'Unable to load entitlements.' });
        });
    }
    if (activeTab === 'plans' && canViewContracts && !contractData.loaded && !contractData.loading) {
      setContractData((prev) => ({ ...prev, loading: true, error: '' }));
      restRequest(`/api/v1/contracts?customerId=${encodeURIComponent(customerId)}`)
        .then((res) => {
          setContractData({ loaded: true, loading: false, contracts: res?.contracts || [], error: '' });
        })
        .catch((err) => {
          setContractData({ loaded: true, loading: false, contracts: profile?.contracts || [], error: err.message || 'Unable to load contracts.' });
        });
    }
    if (activeTab === 'financial' && canViewFinance && !financeData.loaded && !financeData.loading) {
      setFinanceData((prev) => ({ ...prev, loading: true, error: '' }));
      restRequest(`/api/v1/finance/customer/${encodeURIComponent(customerId)}/summary`)
        .then((res) => {
          setFinanceData({ loaded: true, loading: false, summary: res || null, error: '' });
        })
        .catch((err) => {
          setFinanceData({ loaded: true, loading: false, summary: null, error: err.message || 'Unable to load financial summary.' });
        });
    }
    if (activeTab === 'audit' && !auditData.loaded && !auditData.loading) {
      setAuditData((prev) => ({ ...prev, loading: true, error: '' }));
      restRequest(`/api/v1/org/audit-logs?entityType=customer&entityId=${encodeURIComponent(customerId)}&limit=100`)
        .then((res) => {
          setAuditData({ loaded: true, loading: false, logs: res?.logs || res || [], error: '' });
        })
        .catch((err) => {
          setAuditData({ loaded: true, loading: false, logs: [], error: err.message || 'Unable to load audit logs.' });
        });
    }
  }, [
    open,
    customerId,
    activeTab,
    canViewContracts,
    canViewFinance,
    entitlementData.loaded,
    entitlementData.loading,
    contractData.loaded,
    contractData.loading,
    financeData.loaded,
    financeData.loading,
    auditData.loaded,
    auditData.loading,
    profile?.contracts,
  ]);

  const customer = profile?.customer || customerSummary || {};
  const addresses = profile?.addresses || [];
  const vehicles = profile?.vehicles || [];
  const solars = profile?.solarInstallations || [];
  const bookings = profile?.bookings || [];
  const serviceJobs = profile?.serviceJobs || [];
  const contracts = contractData.loaded ? contractData.contracts : (profile?.contracts || []);
  const totalAssets = vehicles.length + solars.length;

  const isActive = customer.is_active !== false && customer.isActive !== false;

  const tabs = [
    { id: 'overview', label: 'Overview', icon: 'person' },
    { id: 'assets', label: 'Assets', icon: 'directions_car', badge: totalAssets },
    { id: 'locations', label: 'Locations', icon: 'location_on', badge: addresses.length },
    {
      id: 'plans',
      label: 'Plans & Credits',
      icon: 'loyalty',
      badge: groupedPackagesCountOrNull(entitlementData, contracts),
    },
    { id: 'history', label: 'History', icon: 'history', badge: bookings.length + serviceJobs.length },
    ...(canViewFinance ? [{ id: 'financial', label: 'Financials', icon: 'account_balance_wallet' }] : []),
    { id: 'audit', label: 'Audit', icon: 'fact_check' },
  ];

  // Location Save
  const openAddLocation = () => setLocModal({
    open: true,
    editing: null,
    draft: createEmptyAddressDraft({
      identityPreset: addresses.length === 0 ? 'Home' : 'Office',
      addressType: addresses.length === 0 ? 'house' : 'commercial',
      isPrimary: addresses.length === 0,
    }),
    showErrors: false,
    saving: false,
    error: '',
  });
  const openEditLocation = (loc) => setLocModal({
    open: true,
    editing: loc,
    draft: locationRecordToDraft(loc),
    showErrors: false,
    saving: false,
    error: '',
  });

  const handleSaveLocation = async (e) => {
    e.preventDefault();
    if (locModal.saving) return;
    const errs = validateAddressDraft(locModal.draft);
    if (Object.keys(errs).length > 0) {
      setLocModal((p) => ({ ...p, showErrors: true, error: Object.values(errs)[0] }));
      return;
    }
    setLocModal((p) => ({ ...p, saving: true, error: '' }));
    try {
      const res = await restRequest('/api/v1/crm/locations', {
        method: 'POST',
        body: {
          location: draftToLocationPayload(locModal.draft, {
            id: locModal.editing?.id || undefined,
            customerId,
          }),
        },
      });
      if (!res || res.success === false) throw new Error(res?.error || 'Failed to save location.');
      toast.success(locModal.editing ? 'Location updated' : 'Location added');
      setLocModal((p) => ({ ...p, open: false, saving: false }));
      setAuditData((p) => ({ ...p, loaded: false }));
      await loadProfile();
      onProfileMutated?.();
    } catch (err) {
      setLocModal((p) => ({ ...p, saving: false, error: err.message || 'Failed to save location.' }));
    }
  };

  const handleSetPrimaryLocation = async (loc) => {
    try {
      const res = await restRequest('/api/v1/crm/locations', {
        method: 'POST',
        body: { location: { id: loc.id, customerId, isPrimary: true } },
      });
      if (!res || res.success === false) throw new Error(res?.error || 'Failed to set primary location.');
      toast.success(`${loc.label || 'Location'} set as primary`);
      setAuditData((p) => ({ ...p, loaded: false }));
      await loadProfile();
      onProfileMutated?.();
    } catch (err) {
      toast.error(err.message || 'Could not set primary location.');
    }
  };

  // Vehicle Save
  const openAddVehicle = () => {
    const defaultLoc = addresses.find((a) => a.is_primary)?.id || addresses[0]?.id || '';
    setVehModal({ open: true, editing: null, locationId: defaultLoc, registrationNo: '', carModel: '', seaterType: '5_seater', carColor: '', saving: false, error: '' });
  };
  const openEditVehicle = (v) => setVehModal({
    open: true,
    editing: v,
    locationId: v.location_id || addresses[0]?.id || '',
    registrationNo: v.registration_no || '',
    carModel: v.car_model || '',
    seaterType: v.seater_type || '5_seater',
    carColor: v.car_color || '',
    saving: false,
    error: '',
  });

  const handleSaveVehicle = async (e) => {
    e.preventDefault();
    if (!vehModal.locationId) {
      setVehModal((p) => ({ ...p, error: 'Select a service location for this vehicle.' }));
      return;
    }
    if (!vehModal.registrationNo.trim()) {
      setVehModal((p) => ({ ...p, error: 'Vehicle registration number is required.' }));
      return;
    }
    setVehModal((p) => ({ ...p, saving: true, error: '' }));
    try {
      const res = await restRequest('/api/v1/crm/vehicles', {
        method: 'POST',
        body: {
          vehicle: {
            id: vehModal.editing?.id || undefined,
            customerId,
            locationId: vehModal.locationId,
            registrationNo: vehModal.registrationNo.trim().toUpperCase(),
            carModel: vehModal.carModel.trim() || null,
            seaterType: vehModal.seaterType,
            carColor: vehModal.carColor.trim() || null,
          },
        },
      });
      if (!res || res.success === false) throw new Error(res?.error || 'Failed to save vehicle.');
      toast.success(vehModal.editing ? 'Vehicle updated' : 'Vehicle registered');
      setVehModal((p) => ({ ...p, open: false, saving: false }));
      setAuditData((p) => ({ ...p, loaded: false }));
      await loadProfile();
      onProfileMutated?.();
    } catch (err) {
      setVehModal((p) => ({ ...p, saving: false, error: err.message || 'Failed to save vehicle.' }));
    }
  };

  // Solar Save
  const openAddSolar = () => {
    const defaultLoc = addresses.find((a) => a.is_primary)?.id || addresses[0]?.id || '';
    setSolarModal({ open: true, editing: null, locationId: defaultLoc, panelCount: '', kwLoad: '', notes: '', saving: false, error: '' });
  };
  const openEditSolar = (s) => setSolarModal({
    open: true,
    editing: s,
    locationId: s.location_id || addresses[0]?.id || '',
    panelCount: String(s.panel_count || ''),
    kwLoad: s.kw_load !== null && s.kw_load !== undefined ? String(s.kw_load) : '',
    notes: s.notes || '',
    saving: false,
    error: '',
  });

  const handleSaveSolar = async (e) => {
    e.preventDefault();
    const panels = parseInt(solarModal.panelCount, 10);
    if (!solarModal.locationId) {
      setSolarModal((p) => ({ ...p, error: 'Select a service location.' }));
      return;
    }
    if (!Number.isInteger(panels) || panels <= 0) {
      setSolarModal((p) => ({ ...p, error: 'Panel count must be a positive whole number.' }));
      return;
    }
    setSolarModal((p) => ({ ...p, saving: true, error: '' }));
    try {
      const res = await restRequest('/api/v1/crm/solar-installations', {
        method: 'POST',
        body: {
          solarInstallation: {
            id: solarModal.editing?.id || undefined,
            customerId,
            locationId: solarModal.locationId,
            panelCount: panels,
            kwLoad: solarModal.kwLoad !== '' ? Number(solarModal.kwLoad) : null,
            notes: solarModal.notes.trim() || null,
          },
        },
      });
      if (!res || res.success === false) throw new Error(res?.error || 'Failed to save solar site.');
      toast.success(solarModal.editing ? 'Solar site updated' : 'Solar site added');
      setSolarModal((p) => ({ ...p, open: false, saving: false }));
      setAuditData((p) => ({ ...p, loaded: false }));
      await loadProfile();
      onProfileMutated?.();
    } catch (err) {
      setSolarModal((p) => ({ ...p, saving: false, error: err.message || 'Failed to save solar site.' }));
    }
  };

  // Guarded Asset / Location Delete
  const handleConfirmDelete = async () => {
    setDeleteConfirm((p) => ({ ...p, deleting: true, error: '' }));
    try {
      let res = null;
      if (deleteConfirm.kind === 'vehicle') {
        res = await restRequest(`/api/v1/crm/vehicles/${encodeURIComponent(deleteConfirm.item.id)}`, { method: 'DELETE' });
      } else if (deleteConfirm.kind === 'location') {
        res = await restRequest(`/api/v1/crm/locations/${encodeURIComponent(deleteConfirm.item.id)}`, { method: 'DELETE' });
      } else if (deleteConfirm.kind === 'solar') {
        res = await restRequest(`/api/v1/crm/solar-installations/${encodeURIComponent(deleteConfirm.item.id)}`, { method: 'DELETE' });
      }
      if (!res || res.success === false) {
        throw new Error(res?.error || 'Deletion blocked.');
      }
      toast.success('Record removed safely');
      setDeleteConfirm({ open: false, kind: '', item: null, deleting: false, error: '' });
      setAuditData((p) => ({ ...p, loaded: false }));
      await loadProfile();
      onProfileMutated?.();
    } catch (err) {
      setDeleteConfirm((p) => ({ ...p, deleting: false, error: err.message || 'Deletion failed.' }));
    }
  };

  const openEntitlementLedger = async (account) => {
    setLedgerModal({ open: true, account, loading: true, entries: [], error: '' });
    try {
      const res = await restRequest(`/api/v1/catalogue/entitlements/${encodeURIComponent(account.id)}/ledger`);
      setLedgerModal((p) => ({ ...p, loading: false, entries: res?.ledger || [] }));
    } catch (err) {
      setLedgerModal((p) => ({ ...p, loading: false, error: err.message || 'Failed to load ledger.' }));
    }
  };

  const refreshEntitlements = useCallback(async () => {
    if (!customerId) return;
    setEntitlementData((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const res = await restRequest(`/api/v1/catalogue/entitlements/customer/${encodeURIComponent(customerId)}`);
      setEntitlementData({
        loaded: true,
        loading: false,
        entitlements: res?.entitlements || [],
        consumables: res?.consumables || [],
        error: '',
      });
    } catch (err) {
      setEntitlementData({ loaded: true, loading: false, entitlements: [], consumables: [], error: err.message || 'Unable to load entitlements.' });
    }
  }, [customerId]);

  const groupedPackages = groupEntitlementsByPackage(entitlementData.entitlements);
  const todayIst = getTodayIstYmd();

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        title={customer.name || customerSummary?.customerName || 'Customer Profile'}
        subtitle={`${customer.customer_code || customerSummary?.customerCode || 'Customer'} · ${customer.phone || customerSummary?.customerNumber || ''}`}
        widthClass="max-w-4xl"
        footer={
          <div className="flex flex-wrap items-center justify-between w-full gap-2">
            <div className="flex items-center gap-2">
              {canBook && addresses.length > 0 && totalAssets > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="tonal"
                  icon="event_available"
                  onClick={() => navigate('/bookings')}
                >
                  Open Assign Booking
                </Button>
              )}
              {canViewContracts && contracts.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  icon="assignment"
                  onClick={() => navigate('/contracts')}
                >
                  Contracts
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {canWrite && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    icon="inventory_2"
                    onClick={() => onArchiveCustomer?.(customerSummary || customer)}
                  >
                    {isActive ? 'Deactivate / Archive' : 'Lifecycle'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    icon="edit"
                    onClick={() => onEditCustomer?.(customerSummary || customer)}
                  >
                    Edit Profile
                  </Button>
                </>
              )}
              <Button type="button" size="sm" variant="secondary" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        }
      >
        {loading && !profile ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading customer 360° profile...</div>
        ) : error && !profile ? (
          <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800 space-y-2">
            <p>{error}</p>
            <Button size="sm" variant="secondary" onClick={loadProfile}>Retry</Button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge label={isActive ? 'Active' : 'Inactive'} tone={isActive ? 'success' : 'danger'} dot />
                {customerSummary?.businessUnitName && <StatusBadge label={customerSummary.businessUnitName} tone="info" />}
                {customerSummary?.cityName && <StatusBadge label={customerSummary.cityName} tone="neutral" />}
              </div>
              <Tabs tabs={tabs} activeId={activeTab} onChange={setActiveTab} ariaLabel="Customer profile sections" />
            </div>

            {/* 1. OVERVIEW TAB */}
            {activeTab === 'overview' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 p-3 bg-slate-50/70">
                    <p className="text-[11px] font-medium text-slate-500">Registered Assets</p>
                    <p className="text-xl font-bold text-slate-900 mt-0.5">{totalAssets}</p>
                    <p className="text-[11px] text-slate-500">{vehicles.length} vehicles · {solars.length} solar</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 bg-slate-50/70">
                    <p className="text-[11px] font-medium text-slate-500">Service Locations</p>
                    <p className="text-xl font-bold text-slate-900 mt-0.5">{addresses.length}</p>
                    <p className="text-[11px] text-slate-500 truncate">{addresses.find((a) => a.is_primary)?.label || 'Primary'}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 bg-slate-50/70">
                    <p className="text-[11px] font-medium text-slate-500">Active Contracts</p>
                    <p className="text-xl font-bold text-slate-900 mt-0.5">
                      {customerSummary?.activeContractsCount ?? contracts.filter((c) => c.status === 'active').length}
                    </p>
                    <p className="text-[11px] text-slate-500">DCC &amp; Solar AMC</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 bg-slate-50/70">
                    <p className="text-[11px] font-medium text-slate-500">Historical Bookings</p>
                    <p className="text-xl font-bold text-slate-900 mt-0.5">{bookings.length}</p>
                    <p className="text-[11px] text-slate-500">Joined {fmtDate(customer.created_at)}</p>
                  </div>
                </div>

                <Card title="Customer Identity & Contact" padding="p-4">
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <dt className="text-slate-500 font-medium">Full Name</dt>
                      <dd className="text-slate-900 font-semibold mt-0.5">{customer.name || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-medium">Customer Code</dt>
                      <dd className="text-slate-900 font-mono mt-0.5">{customer.customer_code || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-medium">Primary Mobile</dt>
                      <dd className="text-slate-900 font-semibold mt-0.5">{customer.phone || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-medium">Email</dt>
                      <dd className="text-slate-900 mt-0.5">{customer.email || 'Not provided'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-medium">Business Unit / City / Zone</dt>
                      <dd className="text-slate-900 mt-0.5">
                        {[customerSummary?.businessUnitName, customerSummary?.cityName, customerSummary?.zoneName].filter(Boolean).join(' · ') || 'Unassigned'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-medium">Primary Location</dt>
                      <dd className="text-slate-900 mt-0.5">{addresses.find((a) => a.is_primary)?.address_text || addresses[0]?.address_text || '—'}</dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-slate-500 font-medium">Profile Notes</dt>
                      <dd className="text-slate-700 mt-0.5 whitespace-pre-wrap">{customer.notes || 'No notes recorded.'}</dd>
                    </div>
                  </dl>
                </Card>

                <CustomerGstPanel customerId={customer.id} customerName={customer.name} onChanged={onProfileMutated} />

                <div className="rounded-xl bg-blue-50/70 border border-blue-200 px-3.5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-950">
                  <span>
                    <strong>Ownership Separation:</strong> Customer Profile stores identity, addresses, and assets. Schedule on-demand bookings in <strong>Assign Booking</strong> and recurring cycles in <strong>Contracts</strong>.
                  </span>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => navigate('/pricing')}>
                      View Catalogue
                    </Button>
                    {canBook && addresses.length > 0 && totalAssets > 0 && (
                      <Button size="sm" variant="primary" onClick={() => navigate('/bookings')}>
                        Go to Assign Booking
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 1B. GST panel is integrated in Overview above to avoid duplicate top-level tab clutter */}

            {/* 2. ASSETS TAB (Vehicles + Solar Installations) */}
            {activeTab === 'assets' && (
              <div className="space-y-4">
                <Card
                  title={`Registered Vehicles (${vehicles.length})`}
                  subtitle="Manage vehicles linked to this customer's service locations."
                  actions={
                    canWrite && (
                      <Button size="sm" icon="directions_car" onClick={openAddVehicle} disabled={addresses.length === 0}>
                        Add Vehicle
                      </Button>
                    )
                  }
                  padding="p-4"
                >
                  {addresses.length === 0 && (
                    <p className="text-xs text-amber-700 mb-3">Add a service location first before registering vehicles.</p>
                  )}
                  {vehicles.length === 0 ? (
                    <p className="text-sm text-slate-500">No vehicles registered for this customer.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {vehicles.map((v) => (
                        <div key={v.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold text-slate-900 font-mono">{v.registration_no}</span>
                              <StatusBadge
                                label={v.seater_type === '5_plus_seater' ? '5+ Seater' : '5 Seater'}
                                tone="info"
                              />
                              <StatusBadge
                                label={v.is_active === false ? 'Inactive' : 'Active'}
                                tone={v.is_active === false ? 'danger' : 'success'}
                              />
                            </div>
                            <p className="text-xs text-slate-600">
                              {[v.car_model, v.car_color].filter(Boolean).join(' · ') || 'Model not specified'}
                              {v.location_label || v.address_text ? ` · Location: ${v.location_label || v.address_text}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {canWrite && (
                              <Button size="sm" variant="secondary" icon="edit" onClick={() => openEditVehicle(v)}>
                                Edit
                              </Button>
                            )}
                            {canDeleteAsset && (
                              <Button
                                size="sm"
                                variant="ghost"
                                icon="delete"
                                onClick={() => setDeleteConfirm({ open: true, kind: 'vehicle', item: v, deleting: false, error: '' })}
                              >
                                Remove
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card
                  title={`Solar Installations (${solars.length})`}
                  subtitle="Roof solar sites for Solar Panel Cleaning & AMC contracts."
                  actions={
                    canWrite && (
                      <Button size="sm" variant="secondary" icon="solar_power" onClick={openAddSolar} disabled={addresses.length === 0}>
                        Add Solar Site
                      </Button>
                    )
                  }
                  padding="p-4"
                >
                  {solars.length === 0 ? (
                    <p className="text-sm text-slate-500">No solar installations registered.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {solars.map((s) => (
                        <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900">{s.panel_count} Panels</span>
                              {s.kw_load && <StatusBadge label={`${s.kw_load} kW`} tone="info" />}
                              <StatusBadge label={s.is_active === false ? 'Inactive' : 'Active'} tone={s.is_active === false ? 'danger' : 'success'} />
                            </div>
                            <p className="text-xs text-slate-600">
                              Location: {s.location_label || s.address_text || '—'}
                              {s.notes ? ` · ${s.notes}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {canWrite && (
                              <Button size="sm" variant="secondary" icon="edit" onClick={() => openEditSolar(s)}>
                                Edit
                              </Button>
                            )}
                            {canDeleteAsset && (
                              <Button
                                size="sm"
                                variant="ghost"
                                icon="delete"
                                onClick={() => setDeleteConfirm({ open: true, kind: 'solar', item: s, deleting: false, error: '' })}
                              >
                                Remove
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            )}

            {/* 3. LOCATIONS TAB */}
            {activeTab === 'locations' && (
              <Card
                title={`Service Locations (${addresses.length})`}
                subtitle="Multiple service addresses supported. Deleting a location linked to active assets is blocked."
                actions={
                  canWrite && (
                    <Button size="sm" icon="add_location_alt" onClick={openAddLocation}>
                      Add Location
                    </Button>
                  )
                }
                padding="p-4"
              >
                {addresses.length === 0 ? (
                  <p className="text-sm text-slate-500">No service locations saved.</p>
                ) : (
                  <div className="space-y-2.5">
                    {addresses.map((loc) => {
                      const lines = formatStructuredAddressLines(loc);
                      return (
                        <div key={loc.id} className="rounded-xl border border-slate-200 p-3.5 flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 max-w-xl">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900">{lines.header || loc.label || 'Location'}</span>
                              {loc.is_primary && <StatusBadge label="Primary" tone="success" dot />}
                              {lines.isLegacy && <StatusBadge label="Legacy Review Needed" tone="warning" />}
                            </div>
                            {lines.primaryLine && (
                              <p className="text-xs font-medium text-slate-800">{lines.primaryLine}</p>
                            )}
                            {lines.areaLine && (
                              <p className="text-xs text-slate-600">{lines.areaLine}</p>
                            )}
                            {lines.landmarkLine && (
                              <p className="text-[11px] text-slate-500">{lines.landmarkLine}</p>
                            )}
                            {(loc.gate_entry_instructions || loc.parking_details) && (
                              <p className="text-[11px] text-slate-500">
                                {[
                                  loc.gate_entry_instructions ? `Entry: ${loc.gate_entry_instructions}` : null,
                                  loc.parking_details ? `Parking: ${loc.parking_details}` : null,
                                ].filter(Boolean).join(' · ')}
                              </p>
                            )}
                            {(loc.onsite_contact_name || loc.onsite_contact_mobile) && (
                              <p className="text-[11px] text-slate-500">
                                On-site Contact: {[loc.onsite_contact_name, loc.onsite_contact_mobile].filter(Boolean).join(' · ')}
                              </p>
                            )}
                            {loc.google_maps_url && (
                              <a
                                href={loc.google_maps_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline"
                              >
                                <AppIcon name="map" size={14} />
                                Open Map Link
                              </a>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {canWrite && !loc.is_primary && (
                              <Button size="sm" variant="tonal" onClick={() => handleSetPrimaryLocation(loc)}>
                                Set Primary
                              </Button>
                            )}
                            {canWrite && (
                              <Button size="sm" variant="secondary" icon="edit" onClick={() => openEditLocation(loc)}>
                                Edit
                              </Button>
                            )}
                            {canDeleteAsset && !loc.is_primary && (
                              <Button
                                size="sm"
                                variant="ghost"
                                icon="delete"
                                onClick={() => setDeleteConfirm({ open: true, kind: 'location', item: loc, deleting: false, error: '' })}
                              >
                                Delete
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            )}

            {/* 4. PLANS & CREDITS TAB (Single unified card per package, with linked contract inline) */}
            {activeTab === 'plans' && (() => {
              const linkedContractIdSet = new Set();
              for (const pkg of groupedPackages) {
                for (const item of pkg.items) {
                  if (item.contract_id) linkedContractIdSet.add(String(item.contract_id));
                }
              }
              const unlinkedContracts = contracts.filter((c) => !linkedContractIdSet.has(String(c.id)));

              return (
                <div className="space-y-4">
                  <Card
                    title="Active Plans & Service Credits"
                    subtitle="Each purchased package is shown once with its recurring schedule and one-time service credits."
                    actions={
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="secondary" onClick={() => navigate('/pricing')}>
                          Catalogue &amp; Pricing
                        </Button>
                        {canViewContracts && (
                          <Button size="sm" variant="secondary" onClick={() => navigate('/contracts')}>
                            Contracts Module
                          </Button>
                        )}
                      </div>
                    }
                    padding="p-4"
                  >
                    {entitlementData.loading ? (
                      <p className="text-sm text-slate-500">Loading plans...</p>
                    ) : entitlementData.error ? (
                      <p className="text-sm text-rose-700">{entitlementData.error}</p>
                    ) : groupedPackages.length === 0 ? (
                      <p className="text-sm text-slate-500">No packages or service credits issued for this customer.</p>
                    ) : (
                      <div className="space-y-3">
                        {groupedPackages.map((pkg) => {
                          const linkedContractIds = Array.from(new Set(pkg.items.map((i) => i.contract_id).filter(Boolean)));
                          const linkedContracts = linkedContractIds
                            .map((cid) => contracts.find((c) => String(c.id) === String(cid)))
                            .filter(Boolean);
                          const primaryContract = linkedContracts[0] || null;
                          const pkgStatusLower = String(pkg.overallStatus || 'active').toLowerCase();

                          return (
                            <div key={pkg.key} className="rounded-xl border border-slate-200 overflow-hidden bg-white">
                              <div className="bg-slate-50/90 border-b border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                                <div className="space-y-0.5 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-bold text-slate-900">{pkg.packageName}</span>
                                    <StatusBadge label={pkg.overallStatus} tone={statusToneFor(pkg.overallStatus)} />
                                    {primaryContract?.cycle_number ? (
                                      <span className="text-[11px] font-medium text-slate-500">
                                        Cycle #{primaryContract.cycle_number}
                                      </span>
                                    ) : null}
                                  </div>
                                  <p className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    {primaryContract?.start_date && primaryContract?.end_date ? (
                                      <span>
                                        Period: <strong>{fmtDate(primaryContract.start_date)} → {fmtDate(primaryContract.end_date)}</strong>
                                      </span>
                                    ) : pkg.validTo ? (
                                      <span>Valid until <strong>{fmtDate(pkg.validTo)}</strong></span>
                                    ) : null}
                                    {pkg.vehicleRegistrationNo ? <span>· Vehicle: <strong>{pkg.vehicleRegistrationNo}</strong></span> : null}
                                    {primaryContract ? (
                                      <span className="font-mono text-[11px] text-slate-500">
                                        · Contract: {primaryContract.contract_number || primaryContract.contractNumber}
                                      </span>
                                    ) : null}
                                    {pkg.saleReference ? (
                                      <span className="font-mono text-[11px] text-slate-500">· Ref: {pkg.saleReference}</span>
                                    ) : null}
                                  </p>
                                </div>
                              </div>

                              <div className="divide-y divide-slate-100">
                                {pkg.items.map((ea) => {
                                  const meta = getEntitlementKindMeta(ea);
                                  const purchased = Number(ea.purchased_qty || 0);
                                  const reserved = Number(ea.reserved_qty || 0);
                                  const consumed = Number(ea.consumed_qty || 0);
                                  const remaining = Number(ea.remaining_qty || 0);
                                  const statusLower = String(ea.status || 'active').toLowerCase();
                                  const validToYmd = toIstYmd(ea.valid_to || ea.valid_until);
                                  const isExpired = Boolean(validToYmd && todayIst > validToYmd);
                                  const canAssign = meta.isOneTimeConsumable && canBook && statusLower === 'active' && remaining > 0 && !isExpired;
                                  const isAllReserved = meta.isOneTimeConsumable && statusLower === 'active' && remaining <= 0 && reserved > 0 && !isExpired;
                                  const showRowStatus = statusLower !== pkgStatusLower;

                                  return (
                                    <div key={ea.id} className="px-3.5 py-3 flex flex-wrap items-center justify-between gap-3">
                                      <div className="space-y-1 min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="text-sm font-semibold text-slate-900">
                                            {meta.headLabel}
                                          </span>
                                          <StatusBadge label={meta.typeLabel} tone={meta.typeTone} />
                                          {showRowStatus && (
                                            <StatusBadge label={ea.status} tone={statusToneFor(ea.status)} />
                                          )}
                                        </div>
                                        <p className="text-xs text-slate-600 tabular-nums">
                                          Purchased: <strong>{purchased}</strong>
                                          {' · '}Consumed: <strong>{consumed}</strong>
                                          {reserved > 0 ? <> · Reserved: <strong className="text-amber-700">{reserved}</strong></> : null}
                                          {' · '}Remaining: <strong className={remaining > 0 ? 'text-emerald-700' : 'text-slate-500'}>{remaining}</strong>
                                        </p>
                                      </div>

                                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                                        {canAssign && (
                                          <Button
                                            size="sm"
                                            variant="primary"
                                            icon="assignment_ind"
                                            onClick={() => setAssignEntModal({ open: true, account: ea })}
                                          >
                                            Assign Service
                                          </Button>
                                        )}
                                        {!canAssign && isAllReserved && (
                                          <StatusBadge label="All Reserved" tone="warning" />
                                        )}
                                        {!canAssign && meta.isOneTimeConsumable && isExpired && (
                                          <StatusBadge label="Expired" tone="danger" />
                                        )}
                                        {!canAssign && meta.isOneTimeConsumable && !isExpired && !isAllReserved && remaining <= 0 && statusLower !== 'cancelled' && (
                                          <StatusBadge label="Exhausted" tone="neutral" />
                                        )}
                                        <Button size="sm" variant="secondary" icon="receipt_long" onClick={() => openEntitlementLedger(ea)}>
                                          View Ledger
                                        </Button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </Card>

                  {canViewContracts && unlinkedContracts.length > 0 && (
                    <Card
                      title={`Other Recurring Contracts (${unlinkedContracts.length})`}
                      subtitle="Legacy or standalone recurring contracts without linked package credit rows."
                      padding="p-4"
                    >
                      <div className="space-y-2.5">
                        {unlinkedContracts.map((c) => (
                          <div key={c.id} className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3">
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-slate-900">
                                  {c.contract_number || c.contractNumber || String(c.contract_type || 'Contract').toUpperCase()}
                                </span>
                                <StatusBadge
                                  label={(c.contract_type || c.contractType) === 'dcc' ? 'DCC Recurring' : (c.contract_type || c.contractType || 'contract')}
                                  tone="info"
                                />
                                <StatusBadge label={c.status || 'active'} tone={statusToneFor(c.status)} />
                              </div>
                              <p className="text-xs text-slate-600">
                                {fmtDate(c.start_date || c.startDate)} → {fmtDate(c.end_date || c.endDate)}
                                {c.cycle_number ? ` · Cycle #${c.cycle_number}` : ''}
                                {c.renewal_mode || c.renewalMode ? ` · Renewal: ${c.renewal_mode || c.renewalMode}` : ''}
                              </p>
                            </div>
                            <span className="text-sm font-semibold text-slate-900">
                              {c.agreed_total || c.contract_amount ? fmtMoney(c.agreed_total || c.contract_amount) : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}

                  {entitlementData.consumables.length > 0 && (
                    <Card title="Booking Package Consumables" padding="p-4">
                      <div className="space-y-2">
                        {entitlementData.consumables.map((c) => (
                          <div key={c.id} className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div>
                              <p className="font-semibold text-slate-900">{c.service_name || c.service_category || 'Service Pack'}</p>
                              <p className="text-slate-600">
                                Units: {c.consumed_units ?? 0} / {c.total_units ?? 0} consumed · Remaining: {c.remaining_units ?? 0}
                              </p>
                            </div>
                            <StatusBadge label={c.status || 'active'} tone={statusToneFor(c.status)} />
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}
                </div>
              );
            })()}

            {/* 6. SERVICE HISTORY TAB (READ ONLY) */}
            {activeTab === 'history' && (
              <div className="space-y-4">
                <div className="rounded-xl bg-slate-100 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                  <span>
                    <strong>Read-Only History:</strong> Bookings and service jobs cannot be created, edited, scheduled, or dispatched from Customer Profile.
                  </span>
                  {canBook && (
                    <Button size="sm" variant="primary" icon="event_available" onClick={() => navigate('/bookings')}>
                      Manage in Assign Booking
                    </Button>
                  )}
                </div>

                <Card title={`Bookings (${bookings.length})`} padding="p-4">
                  {bookings.length === 0 ? (
                    <p className="text-sm text-slate-500">No bookings recorded yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {bookings.map((b) => (
                        <div key={b.id} className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900">{b.service_type || b.package_code || b.booking_mode || 'Booking'}</span>
                              <StatusBadge label={b.status || 'active'} tone={statusToneFor(b.status)} />
                            </div>
                            <p className="text-slate-600">
                              Date: {fmtDate(b.start_date || b.booking_date || b.created_at)}
                              {b.registration_no ? ` · Vehicle: ${b.registration_no}` : ''}
                              {b.staff_name || b.assigned_dcc_staff_name ? ` · Staff: ${b.staff_name || b.assigned_dcc_staff_name}` : ''}
                            </p>
                          </div>
                          {b.total_amount !== undefined && b.total_amount !== null && (
                            <span className="font-semibold text-slate-900">{fmtMoney(b.total_amount)}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card title={`Service Jobs (${serviceJobs.length})`} padding="p-4">
                  {serviceJobs.length === 0 ? (
                    <p className="text-sm text-slate-500">No service jobs logged yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {serviceJobs.map((j) => (
                        <div key={j.id} className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div>
                            <p className="font-semibold text-slate-900">{j.service_name_snapshot || j.service_name || j.service_type || j.job_type || j.service_category || 'Service Visit'}</p>
                            <p className="text-slate-600">
                              Scheduled: {fmtDate(j.scheduled_date || j.created_at)}
                              {j.assigned_staff_name || j.staff_name ? ` · Assigned: ${j.assigned_staff_name || j.staff_name}` : ''}
                            </p>
                          </div>
                          <StatusBadge label={j.status || 'scheduled'} tone={statusToneFor(j.status)} />
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            )}

            {/* 7. FINANCIAL OVERVIEW TAB (finance.ar.view only) */}
            {activeTab === 'financial' && canViewFinance && (
              <div className="space-y-4">
                {financeData.loading ? (
                  <p className="text-sm text-slate-500 py-6 text-center">Loading server financial ledger summary...</p>
                ) : financeData.error ? (
                  <p className="text-sm text-rose-700">{financeData.error}</p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                        <p className="text-[11px] font-medium text-emerald-800">Confirmed Payments</p>
                        <p className="text-lg font-bold text-emerald-900 mt-0.5">{fmtMoney(financeData.summary?.confirmedPaymentsTotal)}</p>
                      </div>
                      <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                        <p className="text-[11px] font-medium text-amber-800">Pending Verification</p>
                        <p className="text-lg font-bold text-amber-900 mt-0.5">{fmtMoney(financeData.summary?.pendingPaymentsTotal)}</p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <p className="text-[11px] font-medium text-slate-600">Total Invoiced</p>
                        <p className="text-lg font-bold text-slate-900 mt-0.5">{fmtMoney(financeData.summary?.totalInvoiced)}</p>
                      </div>
                      <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3">
                        <p className="text-[11px] font-medium text-rose-800">Outstanding Receivables</p>
                        <p className="text-lg font-bold text-rose-900 mt-0.5">{fmtMoney(financeData.summary?.totalOutstanding)}</p>
                        {(Number(financeData.summary?.invoiceOutstandingTotal || 0) > 0 || Number(financeData.summary?.bookingDueTotal || 0) > 0) && (
                          <p className="text-[10px] text-rose-700 mt-0.5">
                            Bills: {fmtMoney(financeData.summary?.invoiceOutstandingTotal)} · Bookings: {fmtMoney(financeData.summary?.bookingDueTotal)}
                          </p>
                        )}
                      </div>
                    </div>

                    <Card
                      title={`Payments (${financeData.summary?.payments?.length || 0})`}
                      actions={<Button size="sm" variant="secondary" onClick={() => navigate('/finance')}>Open Finance Console</Button>}
                      padding="p-4"
                    >
                      {(financeData.summary?.payments || []).length === 0 ? (
                        <p className="text-sm text-slate-500">No payment records.</p>
                      ) : (
                        <div className="space-y-2">
                          {financeData.summary.payments.map((p) => (
                            <div key={p.id} className="rounded-xl border border-slate-200 p-2.5 flex items-center justify-between text-xs">
                              <div>
                                <p className="font-semibold text-slate-900">{p.receipt_number || p.id} · {fmtMoney(p.amount)}</p>
                                <p className="text-slate-500">{p.payment_mode} · {fmtDate(p.payment_date || p.recorded_at)}</p>
                              </div>
                              <StatusBadge label={p.verification_status || 'pending'} tone={statusToneFor(p.verification_status)} />
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>

                    <Card title={`Invoices (${financeData.summary?.invoices?.length || 0})`} padding="p-4">
                      {(financeData.summary?.invoices || []).length === 0 ? (
                        <p className="text-sm text-slate-500">No invoices issued.</p>
                      ) : (
                        <div className="space-y-2">
                          {financeData.summary.invoices.map((inv) => (
                            <div key={inv.id} className="rounded-xl border border-slate-200 p-2.5 flex items-center justify-between text-xs">
                              <div>
                                <p className="font-semibold text-slate-900">{inv.invoice_number || inv.id}</p>
                                <p className="text-slate-500">Total: {fmtMoney(inv.total_amount)} · Balance: {fmtMoney(inv.outstanding_balance)}</p>
                              </div>
                              <StatusBadge label={inv.status || 'issued'} tone={statusToneFor(inv.status)} />
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  </>
                )}
              </div>
            )}

            {/* 8. ACTIVITY & AUDIT TAB */}
            {activeTab === 'audit' && (
              <Card title="Profile, Asset & Location Audit History" padding="p-4">
                {auditData.loading ? (
                  <p className="text-sm text-slate-500">Loading audit events...</p>
                ) : auditData.error ? (
                  <p className="text-sm text-rose-700">{auditData.error}</p>
                ) : auditData.logs.length === 0 ? (
                  <p className="text-sm text-slate-500">No audit events recorded for this customer yet.</p>
                ) : (
                  <div className="space-y-2">
                    {auditData.logs.map((log, idx) => (
                      <div key={log.id || idx} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{log.action}</span>
                          <span className="text-slate-500">{log.changed_by || 'admin'} · {fmtDate(log.changed_at || log.created_at)}</span>
                        </div>
                        {log.new_values && (
                          <pre className="text-[11px] text-slate-600 bg-slate-50 rounded-lg p-2 overflow-x-auto">
                            {typeof log.new_values === 'string' ? log.new_values : JSON.stringify(log.new_values, null, 2)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}
          </div>
        )}
      </Drawer>

      {/* Add/Edit Location Modal */}
      <Dialog
        open={locModal.open}
        onClose={() => !locModal.saving && setLocModal((p) => ({ ...p, open: false }))}
        title={locModal.editing ? 'Edit Service Location' : 'Add Service Location'}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLocModal((p) => ({ ...p, open: false }))} disabled={locModal.saving}>Cancel</Button>
            <Button type="submit" form="location-subform" loading={locModal.saving}>Save Location</Button>
          </>
        }
      >
        <form id="location-subform" onSubmit={handleSaveLocation} className="space-y-3" noValidate>
          {locModal.error && <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{locModal.error}</p>}
          <CustomerAddressForm
            value={locModal.draft}
            onChange={(nextDraft) => setLocModal((p) => ({ ...p, draft: nextDraft }))}
            errors={validateAddressDraft(locModal.draft)}
            showErrors={locModal.showErrors}
            disabled={locModal.saving}
          />
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={locModal.draft.isPrimary}
              onChange={(e) => setLocModal((p) => ({ ...p, draft: { ...p.draft, isPrimary: e.target.checked } }))}
            />
            <span>Set as Primary Location</span>
          </label>
        </form>
      </Dialog>

      {/* Add/Edit Vehicle Modal */}
      <Dialog
        open={vehModal.open}
        onClose={() => !vehModal.saving && setVehModal((p) => ({ ...p, open: false }))}
        title={vehModal.editing ? 'Edit Vehicle' : 'Add Vehicle'}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setVehModal((p) => ({ ...p, open: false }))} disabled={vehModal.saving}>Cancel</Button>
            <Button type="submit" form="vehicle-subform" loading={vehModal.saving}>Save Vehicle</Button>
          </>
        }
      >
        <form id="vehicle-subform" onSubmit={handleSaveVehicle} className="space-y-3">
          {vehModal.error && <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{vehModal.error}</p>}
          <Select
            label="Service Location"
            required
            value={vehModal.locationId}
            onChange={(e) => setVehModal((p) => ({ ...p, locationId: e.target.value }))}
          >
            <option value="">Select Location</option>
            {addresses.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.label || 'Location'} — {loc.address_text}
              </option>
            ))}
          </Select>
          <Input
            label="Registration No."
            required
            placeholder="e.g. UP 32 AB 1234"
            value={vehModal.registrationNo}
            onChange={(e) => setVehModal((p) => ({ ...p, registrationNo: e.target.value }))}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Make & Model"
              placeholder="e.g. Maruti Brezza"
              value={vehModal.carModel}
              onChange={(e) => setVehModal((p) => ({ ...p, carModel: e.target.value }))}
            />
            <Select
              label="Vehicle Segment"
              value={vehModal.seaterType}
              onChange={(e) => setVehModal((p) => ({ ...p, seaterType: e.target.value }))}
              options={SEATER_OPTIONS}
            />
          </div>
          <Input
            label="Colour (optional)"
            value={vehModal.carColor}
            onChange={(e) => setVehModal((p) => ({ ...p, carColor: e.target.value }))}
          />
        </form>
      </Dialog>

      {/* Add/Edit Solar Modal */}
      <Dialog
        open={solarModal.open}
        onClose={() => !solarModal.saving && setSolarModal((p) => ({ ...p, open: false }))}
        title={solarModal.editing ? 'Edit Solar Installation' : 'Add Solar Installation'}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSolarModal((p) => ({ ...p, open: false }))} disabled={solarModal.saving}>Cancel</Button>
            <Button type="submit" form="solar-subform" loading={solarModal.saving}>Save Solar Site</Button>
          </>
        }
      >
        <form id="solar-subform" onSubmit={handleSaveSolar} className="space-y-3">
          {solarModal.error && <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{solarModal.error}</p>}
          <Select
            label="Service Location"
            required
            value={solarModal.locationId}
            onChange={(e) => setSolarModal((p) => ({ ...p, locationId: e.target.value }))}
          >
            <option value="">Select Location</option>
            {addresses.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.label || 'Location'} — {loc.address_text}
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Panel Count"
              type="number"
              min="1"
              required
              value={solarModal.panelCount}
              onChange={(e) => setSolarModal((p) => ({ ...p, panelCount: e.target.value }))}
            />
            <Input
              label="System Capacity (kW)"
              type="number"
              step="0.1"
              min="0.1"
              value={solarModal.kwLoad}
              onChange={(e) => setSolarModal((p) => ({ ...p, kwLoad: e.target.value }))}
            />
          </div>
          <Textarea
            label="Site Access / Notes (optional)"
            rows={2}
            value={solarModal.notes}
            onChange={(e) => setSolarModal((p) => ({ ...p, notes: e.target.value }))}
          />
        </form>
      </Dialog>

      {/* Guarded Delete Confirmation Dialog */}
      <Dialog
        open={deleteConfirm.open}
        onClose={() => !deleteConfirm.deleting && setDeleteConfirm((p) => ({ ...p, open: false }))}
        title="Confirm Removal"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteConfirm((p) => ({ ...p, open: false }))} disabled={deleteConfirm.deleting}>Cancel</Button>
            <Button variant="danger" loading={deleteConfirm.deleting} onClick={handleConfirmDelete}>Remove</Button>
          </>
        }
      >
        <div className="space-y-2 text-xs text-slate-700">
          <p>
            Are you sure you want to remove this {deleteConfirm.kind}? Active bookings or linked contracts automatically block unsafe removal.
          </p>
          {deleteConfirm.error && (
            <p role="alert" className="text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5 font-medium">
              {deleteConfirm.error}
            </p>
          )}
        </div>
      </Dialog>

      {/* Assign One-Time Consumable Service Dialog */}
      <EntitlementAssignDialog
        open={assignEntModal.open}
        customerId={customerId}
        customerName={customer.name || customerSummary?.customerName || ''}
        account={assignEntModal.account}
        addresses={addresses}
        vehicles={vehicles}
        solars={solars}
        onClose={() => setAssignEntModal({ open: false, account: null })}
        onAssigned={async () => {
          setAuditData((p) => ({ ...p, loaded: false }));
          await Promise.all([refreshEntitlements(), loadProfile()]);
          onProfileMutated?.();
        }}
      />

      {/* Entitlement Ledger Modal */}
      <Dialog
        open={ledgerModal.open}
        onClose={() => setLedgerModal({ open: false, account: null, loading: false, entries: [], error: '' })}
        title={`Entitlement Ledger — ${
          ledgerModal.account
            ? `${ledgerModal.account.package_name || ledgerModal.account.snapshot_package_name || 'Package'} · ${getEntitlementKindMeta(ledgerModal.account).headLabel}`
            : 'Account'
        }`}
        size="lg"
        footer={<Button variant="secondary" onClick={() => setLedgerModal({ open: false, account: null, loading: false, entries: [], error: '' })}>Close</Button>}
      >
        {ledgerModal.loading ? (
          <p className="text-sm text-slate-500">Loading ledger events...</p>
        ) : ledgerModal.error ? (
          <p className="text-sm text-rose-700">{ledgerModal.error}</p>
        ) : ledgerModal.entries.length === 0 ? (
          <p className="text-sm text-slate-500">No ledger events recorded.</p>
        ) : (
          <div className="space-y-2">
            {ledgerModal.entries.map((entry) => (
              <div key={entry.id} className="rounded-xl border border-slate-200 p-3 flex items-center justify-between text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{String(entry.event_type || '').toUpperCase()} ({entry.quantity} units)</p>
                  <p className="text-slate-500">{entry.reason || entry.actor || 'System'} · {fmtDate(entry.created_at)}</p>
                </div>
                <span className="font-mono text-slate-600">{entry.idempotency_key || entry.id?.slice(0, 8)}</span>
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </>
  );
}
