import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  Select,
  StatusBadge,
  Tabs,
  useToast,
} from '../components/ui';
import { formatCurrency, restRequest } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import SolarPriceBookPanel from './SolarPriceBookPanel';
import SolarContractsVisitsTab from './SolarContractsVisitsTab';

const MASTER_ONETIME_RATE_CARD = [
  { slab: '1 – 30 panels', rate: '₹60 / panel', notes: 'Standard One-Time rate (₹800 minimum billing)' },
  { slab: '31 – 100 panels', rate: '₹50 / panel', notes: 'Commercial One-Time rate' },
  { slab: '101+ panels', rate: 'Custom quotation', notes: 'Site inspection & authorized quotation required' },
];

const STANDARD_AMC_DISCOUNTS = [
  { plan: 'One-Time Cleaning', discount: '0%', formula: 'MAX(Panels × One-Time Rate, ₹800)' },
  { plan: '6-Month Solar AMC', discount: '7.5% default', formula: '(One-Time × Visits) × (1 − 0.075)' },
  { plan: '12-Month Annual Solar AMC', discount: '15% default', formula: '(One-Time × Visits) × (1 − 0.15)' },
];

export default function SolarWorkspacePage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { hasPermission } = useAuth();

  const canManageCatalogue = hasPermission('ops.bookings.manage');
  const canPublishCatalogue = hasPermission('org.manage') || hasPermission('ops.contracts.manage');
  const canManageContracts = hasPermission('ops.contracts.manage');

  const [activeTab, setActiveTab] = useState('rate_card');

  // Solar Service modal state
  const [svcModalOpen, setSvcModalOpen] = useState(false);
  const [svcForm, setSvcForm] = useState({
    id: null,
    name: '',
    status: 'active',
    durationMinutes: '45',
    requiredTeamSize: '2',
    description: '',
  });

  // Custom AMC Plan Builder modal state
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [planForm, setPlanForm] = useState({
    id: null,
    name: '',
    planType: '12_month',
    validityDays: '365',
    visitsCount: '4',
    frequency: 'quarterly',
    discountPct: '15',
    effectiveFrom: '',
    approvalReason: '',
    serviceId: '',
    description: '',
    isActive: true,
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => restRequest('/api/v1/catalogue/services?includeInactive=true'),
    staleTime: 60_000,
  });

  const packagesQuery = useQuery({
    queryKey: ['packages'],
    queryFn: () => restRequest('/api/v1/catalogue/packages?includeInactive=true'),
    staleTime: 60_000,
  });

  const quotesQuery = useQuery({
    queryKey: ['solarQuotes'],
    queryFn: () => restRequest('/api/v1/catalogue/quotes'),
    staleTime: 30_000,
  });

  const contractsQuery = useQuery({
    queryKey: ['solarContracts'],
    queryFn: () => restRequest('/api/v1/contracts?contractType=solar_amc'),
    staleTime: 30_000,
  });

  const visitsQuery = useQuery({
    queryKey: ['solarVisits'],
    queryFn: () => restRequest('/api/v1/contracts/solar/visits'),
    staleTime: 30_000,
  });

  const allServices = servicesQuery.data?.services || [];
  const allPackages = packagesQuery.data?.packages || [];

  const solarServices = useMemo(
    () => allServices.filter((s) => s.category === 'solar' || s.service_category_id === 'solar' || /solar/i.test(s.name || '')),
    [allServices]
  );

  const solarPackages = useMemo(
    () =>
      allPackages.filter(
        (p) =>
          p.includes_solar ||
          p.asset_type === 'solar' ||
          p.category === 'solar' ||
          /solar/i.test(p.name || '') ||
          (Array.isArray(p.versions) && p.versions.some((v) => v?.pricing_json?.assetType === 'solar'))
      ),
    [allPackages]
  );

  const saveServiceMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/catalogue/services/upsert', {
        method: 'POST',
        body: { service: payload },
      }),
    onSuccess: () => {
      toast.success('Solar service saved.');
      setSvcModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ['services'] });
      queryClient.invalidateQueries({ queryKey: ['services-catalog'] });
      queryClient.invalidateQueries({ queryKey: ['catalogueServiceVersions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save Solar service.'),
  });

  const savePlanMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/catalogue/packages/upsert', {
        method: 'POST',
        body: { packageData: payload },
      }),
    onSuccess: () => {
      toast.success('Solar plan saved.');
      setPlanModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ['packages'] });
      queryClient.invalidateQueries({ queryKey: ['package-catalog'] });
      queryClient.invalidateQueries({ queryKey: ['cataloguePackageVersions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save Solar plan.'),
  });

  const quotes = quotesQuery.data?.quotes || [];
  const contracts = contractsQuery.data?.contracts || [];
  const visits = visitsQuery.data?.visits || [];

  const activeContractsCount = contracts.filter((c) => ['active', 'visits_due'].includes(c.status)).length;
  const openVisitsCount = visits.filter((v) => !['completed', 'cancelled'].includes(v.work_status)).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Solar Panel Cleaning</h1>
          <p className="text-sm text-slate-500">
            Unified workspace for Solar services, rate cards, AMC plans, customer quotations, contracts, and scheduled visits.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/bookings"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Open Bookings &amp; New Purchase
          </Link>
        </div>
      </div>

      <Tabs
        activeId={activeTab}
        onChange={setActiveTab}
        ariaLabel="Solar Workspace Sections"
        tabs={[
          { id: 'services', label: 'Solar Services', icon: 'cleaning_services', badge: solarServices.length },
          { id: 'rate_card', label: 'Solar Rate Card', icon: 'table_chart' },
          { id: 'amc_plans', label: 'Solar AMC Plans', icon: 'inventory_2', badge: solarPackages.length },
          { id: 'contracts_visits', label: 'Quotations, Contracts & Visits', icon: 'assignment', badge: activeContractsCount + openVisitsCount },
        ]}
      />

      {activeTab === 'services' && (
        <Card
          title="Solar Services"
          subtitle="Manage Solar Cleaning service definitions and operational requirements."
          actions={
            canManageCatalogue && (
              <Button
                variant="primary"
                size="sm"
                icon="add"
                onClick={() => {
                  setSvcForm({
                    id: null,
                    name: '',
                    status: 'active',
                    durationMinutes: '45',
                    requiredTeamSize: '2',
                    description: '',
                  });
                  setSvcModalOpen(true);
                }}
              >
                New Solar Service
              </Button>
            )
          }
        >
          <DataTable
            columns={[
              { key: 'name', label: 'Service Name', render: (r) => <span className="font-medium text-slate-900">{r.name}</span> },
              { key: 'duration_minutes', label: 'Default Duration', render: (r) => (r.duration_minutes ? `${r.duration_minutes} mins` : 'Not configured') },
              { key: 'required_team_size', label: 'Team Size', render: (r) => (r.required_team_size ? `${r.required_team_size} staff` : 'Default') },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.is_active === false ? 'inactive' : 'active'} /> },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) =>
                  canManageCatalogue ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setSvcForm({
                          id: r.id,
                          name: r.name || '',
                          status: r.is_active === false ? 'inactive' : 'active',
                          durationMinutes: r.duration_minutes ? String(r.duration_minutes) : '45',
                          requiredTeamSize: r.required_team_size ? String(r.required_team_size) : '2',
                          description: r.description || '',
                        });
                        setSvcModalOpen(true);
                      }}
                    >
                      Edit
                    </Button>
                  ) : null,
              },
            ]}
            rows={solarServices}
            loading={servicesQuery.isLoading}
            emptyTitle="No Solar services configured"
            emptyDescription="Create a Solar Panel Cleaning service definition to power one-time cleanings and AMC plans."
          />
        </Card>
      )}

      {activeTab === 'rate_card' && (
        <div className="space-y-6">
          <Card
            title="Master One-Time Solar Rate Card"
            subtitle="All standard AMC prices are derived from the One-Time Cleaning price multiplied by included visits, less the applicable AMC discount. Minimum billing ₹800; GST extra."
          >
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-2 pr-4">Panel Range</th>
                      <th className="py-2 pr-4">One-Time Rate</th>
                      <th className="py-2 pr-4">Commercial Rule</th>
                    </tr>
                  </thead>
                  <tbody>
                    {MASTER_ONETIME_RATE_CARD.map((row) => (
                      <tr key={row.slab} className="border-b border-slate-100">
                        <td className="py-2 pr-4 font-medium text-slate-900">{row.slab}</td>
                        <td className="py-2 pr-4 font-semibold text-sky-700">{row.rate}</td>
                        <td className="py-2 pr-4 text-slate-600 text-xs">{row.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-2 pr-4">Purchase Plan</th>
                      <th className="py-2 pr-4">Standard Discount</th>
                      <th className="py-2 pr-4">Pricing Formula</th>
                    </tr>
                  </thead>
                  <tbody>
                    {STANDARD_AMC_DISCOUNTS.map((row) => (
                      <tr key={row.plan} className="border-b border-slate-100">
                        <td className="py-2 pr-4 font-medium text-slate-900">{row.plan}</td>
                        <td className="py-2 pr-4 font-semibold text-emerald-700">{row.discount}</td>
                        <td className="py-2 pr-4 text-slate-600 text-xs font-mono">{row.formula}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              Example (100 panels @ ₹50/panel): One-Time = ₹5,000 · 6-Month AMC (2 visits, −7.5%) = ₹9,250 · 12-Month Annual AMC (4 visits, −15%) = ₹17,000 (pre-GST).
            </p>
          </Card>

          <SolarPriceBookPanel
            packages={allPackages}
            services={allServices}
            versionedPackages={allPackages}
            canManageCatalogue={canManageCatalogue}
            canPublishCatalogue={canPublishCatalogue}
          />
        </div>
      )}

      {activeTab === 'amc_plans' && (
        <Card
          title="Solar AMC Plans & Custom Plan Builder"
          subtitle="Define contract duration, included cleaning visits, visit frequency, and AMC discount (defaults: 7.5% for 6-month, 15% for 12-month)."
          actions={
            canManageCatalogue && (
              <Button
                variant="primary"
                size="sm"
                icon="add"
                onClick={() => {
                  setPlanForm({
                    id: null,
                    name: '',
                    planType: '12_month',
                    validityDays: '365',
                    visitsCount: '4',
                    frequency: 'quarterly',
                    discountPct: '15',
                    effectiveFrom: '',
                    approvalReason: '',
                    serviceId: solarServices[0]?.id || '',
                    description: '',
                    isActive: true,
                  });
                  setPlanModalOpen(true);
                }}
              >
                New Custom AMC Plan
              </Button>
            )
          }
        >
          <DataTable
            columns={[
              { key: 'name', label: 'Plan Name', render: (r) => <span className="font-medium text-slate-900">{r.name}</span> },
              { key: 'validity_days', label: 'Contract Validity', render: (r) => `${r.validity_days || 365} days` },
              {
                key: 'versions',
                label: 'Published Version',
                render: (r) => {
                  const pub = (r.versions || []).find((v) => v.status === 'published');
                  return pub ? `v${pub.version_number || 1} (Published)` : 'Draft / Unconfigured';
                },
              },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.is_active === false || r.status === 'retired' ? 'inactive' : 'active'} /> },
              {
                key: 'actions',
                label: 'Rate Card',
                render: () => (
                  <Button size="xs" variant="tonal" onClick={() => setActiveTab('rate_card')}>
                    Configure Rates
                  </Button>
                ),
              },
            ]}
            rows={solarPackages}
            loading={packagesQuery.isLoading}
            emptyTitle="No Solar AMC plans found"
            emptyDescription="Create a Solar One-Time, 6-Month AMC, or 12-Month Annual AMC plan, then configure its panel slabs in Solar Rate Card."
          />
        </Card>
      )}

      {activeTab === 'contracts_visits' && (
        <SolarContractsVisitsTab canManageContracts={canManageContracts} />
      )}

      <Dialog
        open={svcModalOpen}
        onClose={() => setSvcModalOpen(false)}
        title={svcForm.id ? 'Edit Solar Service' : 'New Solar Service'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSvcModalOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={saveServiceMutation.isPending}
              onClick={() => {
                if (!svcForm.name.trim()) return toast.error('Service Name is required.');
                saveServiceMutation.mutate({
                  id: svcForm.id || undefined,
                  name: svcForm.name.trim(),
                  category: 'solar',
                  asset_type: 'solar_installation',
                  service_model: 'site_quantity',
                  is_active: svcForm.status === 'active',
                  duration_minutes: Number(svcForm.durationMinutes || 45),
                  required_team_size: Number(svcForm.requiredTeamSize || 2),
                  description: svcForm.description.trim(),
                });
              }}
            >
              Save Solar Service
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Service Name"
            required
            placeholder="e.g., Solar Panel Cleaning"
            value={svcForm.name}
            onChange={(e) => setSvcForm((f) => ({ ...f, name: e.target.value }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Default Duration (minutes)"
              type="number"
              min="15"
              value={svcForm.durationMinutes}
              onChange={(e) => setSvcForm((f) => ({ ...f, durationMinutes: e.target.value }))}
            />
            <Input
              label="Required Team Size"
              type="number"
              min="1"
              max="20"
              value={svcForm.requiredTeamSize}
              onChange={(e) => setSvcForm((f) => ({ ...f, requiredTeamSize: e.target.value }))}
            />
          </div>
          <Select
            label="Status"
            value={svcForm.status}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
            onChange={(e) => setSvcForm((f) => ({ ...f, status: e.target.value }))}
          />
          <Input
            label="Operational Notes / Description"
            value={svcForm.description}
            onChange={(e) => setSvcForm((f) => ({ ...f, description: e.target.value }))}
          />
        </div>
      </Dialog>

      <Dialog
        open={planModalOpen}
        onClose={() => setPlanModalOpen(false)}
        title="Custom Solar AMC Plan Builder"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPlanModalOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={savePlanMutation.isPending}
              onClick={() => {
                if (!planForm.name.trim()) return toast.error('Plan Name is required.');
                savePlanMutation.mutate({
                  name: planForm.name.trim(),
                  main_service_id: planForm.serviceId || solarServices[0]?.id || null,
                  validity_days: Number(planForm.validityDays || 365),
                  pricing_model: 'per_panel',
                  is_active: planForm.isActive,
                  effective_from: planForm.effectiveFrom || null,
                  description: [
                    planForm.description.trim(),
                    `AMC Discount: ${planForm.discountPct || 0}%`,
                    planForm.approvalReason.trim() ? `Approval: ${planForm.approvalReason.trim()}` : '',
                  ].filter(Boolean).join(' · '),
                  items: planForm.serviceId
                    ? [{ service_id: planForm.serviceId, frequency: planForm.frequency, quantity: Number(planForm.visitsCount || 1) }]
                    : [],
                });
              }}
            >
              Save Custom Plan
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Plan Name"
            required
            placeholder="e.g., 12-Month Solar AMC (6 Visits)"
            value={planForm.name}
            onChange={(e) => setPlanForm((f) => ({ ...f, name: e.target.value }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Purchase Model"
              value={planForm.planType}
              options={[
                { value: 'one_time', label: 'One-Time Cleaning (0% discount)' },
                { value: '6_month', label: '6-Month AMC (7.5% default)' },
                { value: '12_month', label: '12-Month Annual AMC (15% default)' },
                { value: 'custom', label: 'Custom AMC Plan' },
              ]}
              onChange={(e) => {
                const pt = e.target.value;
                const vDays = pt === 'one_time' ? '30' : pt === '6_month' ? '180' : '365';
                const visits = pt === 'one_time' ? '1' : pt === '6_month' ? '2' : '4';
                const freq = pt === 'one_time' ? 'one_time' : 'quarterly';
                const disc = pt === 'one_time' ? '0' : pt === '6_month' ? '7.5' : pt === '12_month' ? '15' : f.discountPct;
                setPlanForm((f) => ({ ...f, planType: pt, validityDays: vDays, visitsCount: visits, frequency: freq, discountPct: disc }));
              }}
            />
            <Input
              label="Contract Validity (Days)"
              type="number"
              min="1"
              value={planForm.validityDays}
              onChange={(e) => setPlanForm((f) => ({ ...f, validityDays: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Input
              label="Included Visits"
              type="number"
              min="1"
              value={planForm.visitsCount}
              onChange={(e) => setPlanForm((f) => ({ ...f, visitsCount: e.target.value }))}
            />
            <Select
              label="Visit Frequency"
              value={planForm.frequency}
              options={[
                { value: 'one_time', label: 'One-Time' },
                { value: 'monthly', label: 'Monthly' },
                { value: 'quarterly', label: 'Quarterly' },
                { value: 'semi_annual', label: 'Half-Yearly' },
                { value: 'custom', label: 'Custom Dates' },
              ]}
              onChange={(e) => setPlanForm((f) => ({ ...f, frequency: e.target.value }))}
            />
            <Input
              label="AMC Discount (%)"
              type="number"
              min="0"
              max="100"
              step="0.5"
              value={planForm.discountPct}
              onChange={(e) => setPlanForm((f) => ({ ...f, discountPct: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Effective From"
              type="date"
              value={planForm.effectiveFrom}
              onChange={(e) => setPlanForm((f) => ({ ...f, effectiveFrom: e.target.value }))}
            />
            <Input
              label="Approval Reason (for custom discount)"
              placeholder="e.g., Commercial multi-site approval"
              value={planForm.approvalReason}
              onChange={(e) => setPlanForm((f) => ({ ...f, approvalReason: e.target.value }))}
            />
          </div>
          {solarServices.length > 0 && (
            <Select
              label="Linked Solar Service"
              value={planForm.serviceId}
              options={[
                { value: '', label: 'Select Solar service…' },
                ...solarServices.map((s) => ({ value: s.id, label: s.name })),
              ]}
              onChange={(e) => setPlanForm((f) => ({ ...f, serviceId: e.target.value }))}
            />
          )}
          <Input
            label="Description"
            value={planForm.description}
            onChange={(e) => setPlanForm((f) => ({ ...f, description: e.target.value }))}
          />
        </div>
      </Dialog>
    </div>
  );
}
