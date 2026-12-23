import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, StatusBadge, useToast } from '../components/ui';
import { restRequest } from '../lib/apiClient';

function validateSlabsClient(slabs) {
  if (!Array.isArray(slabs) || slabs.length === 0) {
    return 'At least one panel slab is required.';
  }
  const parsed = slabs.map((s, idx) => ({
    idx,
    min_panels: s.min_panels === '' ? NaN : Number(s.min_panels),
    max_panels: s.max_panels === '' || s.max_panels === null ? null : Number(s.max_panels),
    per_panel_rate: s.per_panel_rate === '' || s.per_panel_rate === null ? null : Number(s.per_panel_rate),
    requires_negotiated_quote: Boolean(s.requires_negotiated_quote),
  }));
  const sorted = [...parsed].sort((a, b) => a.min_panels - b.min_panels);

  if (!Number.isInteger(sorted[0].min_panels) || sorted[0].min_panels !== 1) {
    return 'Slabs must start at min_panels = 1 with no leading gap.';
  }
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (!Number.isInteger(cur.min_panels) || cur.min_panels < 1) {
      return `Row ${cur.idx + 1}: min_panels must be an integer >= 1.`;
    }
    if (cur.max_panels !== null) {
      if (!Number.isInteger(cur.max_panels) || cur.max_panels < cur.min_panels) {
        return `Row ${cur.idx + 1}: max_panels must be >= min_panels.`;
      }
    } else if (i !== sorted.length - 1) {
      return 'Only the final slab may leave max_panels blank (unbounded).';
    }
    if (!cur.requires_negotiated_quote) {
      if (cur.per_panel_rate === null || !Number.isFinite(cur.per_panel_rate) || cur.per_panel_rate < 0) {
        return `Row ${cur.idx + 1}: per_panel_rate is required (>= 0) unless Negotiated Quote is checked.`;
      }
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      if (cur.min_panels <= prev.max_panels) {
        return `Overlap detected: slab ending at ${prev.max_panels} overlaps with slab starting at ${cur.min_panels}.`;
      }
      if (cur.min_panels !== prev.max_panels + 1) {
        return `Gap detected between ${prev.max_panels} and ${cur.min_panels} panels (expected ${prev.max_panels + 1}).`;
      }
    }
  }
  return null;
}

export default function SolarPriceBookPanel({
  packages = [],
  services = [],
  versionedPackages = [],
  canManageCatalogue = false,
  canPublishCatalogue = false,
}) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const solarPackages = useMemo(
    () =>
      packages.filter(
        (p) =>
          p.includes_solar ||
          p.asset_type === 'solar' ||
          p.category === 'solar' ||
          p.pricing_model === 'per_panel' ||
          /solar/i.test(p.name || '') ||
          (Array.isArray(p.versions) &&
            p.versions.some((v) => v?.pricing_json?.assetType === 'solar' || v?.pricing_json?.planConfig?.plan_type))
      ),
    [packages]
  );
  const solarServices = useMemo(
    () =>
      services.filter(
        (s) =>
          s.category === 'solar' ||
          s.service_category_id === 'solar' ||
          s.asset_type === 'solar_installation' ||
          /solar/i.test(s.name || '')
      ),
    [services]
  );

  const [targetKind, setTargetKind] = useState('packages'); // 'packages' | 'services'
  const [selectedEntityId, setSelectedEntityId] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState('');

  // Zero pre-filled rates
  const [planForm, setPlanForm] = useState({
    plan_type: 'one_time',
    pricing_model: 'discount_from_onetime',
    slab_calculation_method: 'single_slab',
    visits_count: '1',
    validity_days: '30',
    schedule_interval: 'once',
    min_visit_charge: '',
    min_billing_scope: 'per_visit',
    amc_discount_pct: '0',
    tax_display_mode: 'exclusive',
    effectiveFrom: '',
    effectiveTo: '',
  });
  const [slabs, setSlabs] = useState([
    { slab_label: '', min_panels: '1', max_panels: '', per_panel_rate: '', requires_negotiated_quote: false },
  ]);

  // Quote tester / save state
  const [quotePanels, setQuotePanels] = useState('10');
  const [quoteCustomerId, setQuoteCustomerId] = useState('');
  const [quoteSiteId, setQuoteSiteId] = useState('');
  const [quoteResult, setQuoteResult] = useState(null);
  const [quoteError, setQuoteError] = useState(null);
  const [negAmount, setNegAmount] = useState('');
  const [negReason, setNegReason] = useState('');

  const customersQuery = useQuery({
    queryKey: ['solarQuoteCustomers'],
    queryFn: () => restRequest('/api/v1/crm/customers').catch(() => ({ customers: [] })),
    staleTime: 60_000,
  });
  const customerList = Array.isArray(customersQuery.data)
    ? customersQuery.data
    : (customersQuery.data?.customers || customersQuery.data?.data || []);

  const sitesQuery = useQuery({
    queryKey: ['solarQuoteSites', quoteCustomerId],
    enabled: Boolean(quoteCustomerId),
    queryFn: () =>
      restRequest(`/api/v1/crm/customers/${encodeURIComponent(quoteCustomerId)}/profile`).catch(() => ({ solarInstallations: [] })),
  });
  const customerSites =
    sitesQuery.data?.profile?.solarInstallations ||
    sitesQuery.data?.solarInstallations ||
    sitesQuery.data?.customer?.solarInstallations ||
    sitesQuery.data?.data?.solarInstallations ||
    [];

  const versionedServicesQuery = useQuery({
    queryKey: ['catalogueServiceVersions'],
    queryFn: () => restRequest('/api/v1/catalogue/services?includeInactive=true').catch(() => ({ services: [] })),
    staleTime: 60_000,
  });
  const versionedServices = versionedServicesQuery.data?.services || [];

  const availableEntities = targetKind === 'packages' ? solarPackages : solarServices;

  useEffect(() => {
    if (availableEntities.length === 0) {
      if (selectedEntityId) setSelectedEntityId('');
      return;
    }
    const exists = availableEntities.some((e) => String(e.id) === String(selectedEntityId));
    if (!selectedEntityId || !exists) {
      setSelectedEntityId(availableEntities[0].id);
    }
  }, [availableEntities, selectedEntityId]);

  const versionsForSelected = useMemo(() => {
    const list = targetKind === 'packages' ? versionedPackages : versionedServices;
    const match = list.find((e) => String(e.id) === String(selectedEntityId));
    return Array.isArray(match?.versions) ? match.versions : [];
  }, [targetKind, versionedPackages, versionedServices, selectedEntityId]);

  useEffect(() => {
    if (versionsForSelected.length > 0) {
      const stillValid = versionsForSelected.some((v) => String(v.id) === String(selectedVersionId));
      if (!stillValid) {
        const draft = versionsForSelected.find((v) => v.status === 'draft');
        setSelectedVersionId((draft || versionsForSelected[0]).id);
      }
    } else {
      setSelectedVersionId('');
    }
  }, [versionsForSelected, selectedVersionId]);

  const activeVersion = useMemo(
    () => versionsForSelected.find((v) => String(v.id) === String(selectedVersionId)) || null,
    [versionsForSelected, selectedVersionId]
  );

  const slabsQuery = useQuery({
    queryKey: ['solarPlanSlabs', targetKind, selectedVersionId],
    enabled: Boolean(selectedVersionId),
    queryFn: () => restRequest(`/api/v1/catalogue/${targetKind}/${encodeURIComponent(selectedVersionId)}/slabs`),
  });

  useEffect(() => {
    if (activeVersion) {
      const pj = activeVersion.pricing_json || {};
      const cfg = pj.planConfig || activeVersion.config_json || {};
      setPlanForm({
        plan_type: cfg.plan_type || 'one_time',
        pricing_model: cfg.pricing_model || 'discount_from_onetime',
        slab_calculation_method: cfg.slab_calculation_method || 'single_slab',
        visits_count: cfg.visits_count !== undefined ? String(cfg.visits_count) : '1',
        validity_days: String(cfg.validity_days ?? activeVersion.validity_days ?? 30),
        schedule_interval: cfg.schedule_config?.interval || 'once',
        min_visit_charge: cfg.min_visit_charge !== undefined && cfg.min_visit_charge !== null ? String(cfg.min_visit_charge) : '',
        min_billing_scope: cfg.min_billing_scope || 'per_visit',
        amc_discount_pct: cfg.amc_discount_pct !== undefined && cfg.amc_discount_pct !== null ? String(cfg.amc_discount_pct) : '0',
        tax_display_mode: activeVersion.tax_display_mode || 'exclusive',
        effectiveFrom: activeVersion.effective_from ? String(activeVersion.effective_from).slice(0, 10) : '',
        effectiveTo: activeVersion.effective_to ? String(activeVersion.effective_to).slice(0, 10) : '',
      });
    }
  }, [activeVersion]);

  useEffect(() => {
    const rows = slabsQuery.data?.slabs;
    if (Array.isArray(rows) && rows.length > 0) {
      setSlabs(
        rows.map((r) => ({
          slab_label: r.slab_label || '',
          min_panels: r.min_panels !== null && r.min_panels !== undefined ? String(r.min_panels) : '',
          max_panels: r.max_panels !== null && r.max_panels !== undefined ? String(r.max_panels) : '',
          per_panel_rate: r.per_panel_rate !== null && r.per_panel_rate !== undefined ? String(r.per_panel_rate) : '',
          requires_negotiated_quote: Boolean(r.requires_negotiated_quote),
        }))
      );
    } else if (selectedVersionId && slabsQuery.isFetched) {
      setSlabs([{ slab_label: '', min_panels: '1', max_panels: '', per_panel_rate: '', requires_negotiated_quote: false }]);
    }
  }, [slabsQuery.data, slabsQuery.isFetched, selectedVersionId]);

  const slabValidationError = useMemo(() => validateSlabsClient(slabs), [slabs]);

  const createDraftMutation = useMutation({
    mutationFn: async () => {
      const entity = availableEntities.find((e) => String(e.id) === String(selectedEntityId));
      if (!entity) throw new Error('Select a solar plan or service first.');
      const endpoint = targetKind === 'packages' ? '/api/v1/catalogue/packages' : '/api/v1/catalogue/services';
      return restRequest(endpoint, {
        method: 'POST',
        body: {
          ...(targetKind === 'packages' ? { packageId: entity.id } : { serviceId: entity.id }),
          name: entity.name,
          allCities: true,
          validityDays: Number(planForm.validity_days || 30),
          taxDisplayMode: planForm.tax_display_mode,
          effectiveFrom: planForm.effectiveFrom || null,
          effectiveTo: planForm.effectiveTo || null,
          pricingJson: { assetType: 'solar' },
        },
      });
    },
    onSuccess: (res) => {
      toast.success('New draft version created.');
      queryClient.invalidateQueries({ queryKey: ['packages'] });
      queryClient.invalidateQueries({ queryKey: ['services'] });
      queryClient.invalidateQueries({ queryKey: ['cataloguePackageVersions'] });
      queryClient.invalidateQueries({ queryKey: ['catalogueServiceVersions'] });
      queryClient.invalidateQueries({ queryKey: ['solarMasterRateCardSlabs'] });
      if (res?.version?.id) setSelectedVersionId(res.version.id);
    },
    onError: (err) => toast.error(err.message || 'Failed to create draft version.'),
  });

  const saveSlabsMutation = useMutation({
    mutationFn: () => {
      if (!selectedVersionId) throw new Error('Create or select a draft version first.');
      if (slabValidationError) throw new Error(slabValidationError);
      return restRequest(`/api/v1/catalogue/${targetKind}/${encodeURIComponent(selectedVersionId)}/slabs`, {
        method: 'PUT',
        body: {
          planConfig: {
            plan_type: planForm.plan_type,
            pricing_model: planForm.pricing_model,
            slab_calculation_method: planForm.slab_calculation_method,
            visits_count: Number(planForm.visits_count),
            validity_days: Number(planForm.validity_days),
            schedule_config: { interval: planForm.schedule_interval },
            min_visit_charge: planForm.min_visit_charge === '' ? 0 : Number(planForm.min_visit_charge),
            min_billing_scope: planForm.min_billing_scope || 'per_visit',
            amc_discount_pct: planForm.amc_discount_pct === '' ? 0 : Number(planForm.amc_discount_pct),
          },
          slabs: slabs.map((s) => ({
            slab_label: s.slab_label || (s.max_panels ? `${s.min_panels}-${s.max_panels}` : `${s.min_panels}+`),
            min_panels: Number(s.min_panels),
            max_panels: s.max_panels === '' ? null : Number(s.max_panels),
            per_panel_rate: s.requires_negotiated_quote || s.per_panel_rate === '' ? null : Number(s.per_panel_rate),
            requires_negotiated_quote: Boolean(s.requires_negotiated_quote),
          })),
          taxDisplayMode: planForm.tax_display_mode,
          effectiveFrom: planForm.effectiveFrom || null,
          effectiveTo: planForm.effectiveTo || null,
        },
      });
    },
    onSuccess: () => {
      toast.success('Solar plan & slabs saved.');
      queryClient.invalidateQueries({ queryKey: ['solarPlanSlabs', targetKind, selectedVersionId] });
      queryClient.invalidateQueries({ queryKey: ['solarMasterRateCardSlabs'] });
      queryClient.invalidateQueries({ queryKey: ['packages'] });
      queryClient.invalidateQueries({ queryKey: ['services'] });
      queryClient.invalidateQueries({ queryKey: ['cataloguePackageVersions'] });
      queryClient.invalidateQueries({ queryKey: ['catalogueServiceVersions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save solar slabs.'),
  });

  const publishMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/catalogue/${targetKind}/${encodeURIComponent(selectedVersionId)}/publish`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: () => {
      toast.success('Solar price book version published.');
      queryClient.invalidateQueries({ queryKey: ['packages'] });
      queryClient.invalidateQueries({ queryKey: ['services'] });
      queryClient.invalidateQueries({ queryKey: ['cataloguePackageVersions'] });
      queryClient.invalidateQueries({ queryKey: ['catalogueServiceVersions'] });
      queryClient.invalidateQueries({ queryKey: ['solarMasterRateCardSlabs'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to publish version.'),
  });

  const testQuoteMutation = useMutation({
    mutationFn: ({ withNegotiated = false, saveQuote = false } = {}) =>
      restRequest('/api/v1/catalogue/pricing/quote', {
        method: 'POST',
        body: {
          ...(targetKind === 'packages' ? { packageVersionId: selectedVersionId } : { serviceVersionId: selectedVersionId }),
          panelCount: Number(quotePanels),
          ...(quoteCustomerId ? { customerId: quoteCustomerId } : {}),
          ...(quoteSiteId ? { solarInstallationId: quoteSiteId } : {}),
          ...(saveQuote ? { saveQuote: true } : {}),
          ...(withNegotiated
            ? { negotiatedQuote: { amount: Number(negAmount), reason: negReason.trim() } }
            : {}),
        },
      }),
    onSuccess: (res, vars) => {
      setQuoteError(null);
      setQuoteResult(res.quote || res);
      if (vars?.saveQuote && res?.savedQuote) {
        toast.success(`Quote ${res.savedQuote.quote_number} saved.`);
        queryClient.invalidateQueries({ queryKey: ['solarQuotes'] });
      }
    },
    onError: (err) => {
      setQuoteResult(null);
      setQuoteError({ code: err.code || 'QUOTE_ERROR', message: err.message });
    },
  });

  const isPublished = activeVersion?.status === 'published';

  return (
    <div className="space-y-6">
      <Card
        title="Solar Rate Card & Panel Slabs"
        subtitle="Configure the standard per-panel price used to calculate One-Time Cleaning and all standard AMC quotations. Published versions are locked for audit integrity."
        actions={
          canManageCatalogue && selectedEntityId ? (
            <Button variant="tonal" size="sm" icon="add" loading={createDraftMutation.isPending} onClick={() => createDraftMutation.mutate()}>
              New Draft Version
            </Button>
          ) : null
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Catalogue Target</label>
            <select
              aria-label="Solar Catalogue Target"
              value={targetKind}
              onChange={(e) => {
                setTargetKind(e.target.value);
                setSelectedEntityId('');
                setSelectedVersionId('');
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="packages">Solar AMC &amp; Multi-Visit Plans</option>
              <option value="services">Solar One-Time Cleaning Service</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Plan / Service</label>
            <select
              aria-label="Solar Plan or Service"
              value={selectedEntityId}
              onChange={(e) => setSelectedEntityId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              {availableEntities.length === 0 && (
                <option value="">
                  {targetKind === 'packages' ? 'No Solar AMC plans configured' : 'No Solar services configured'}
                </option>
              )}
              {availableEntities.map((e) => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Version</label>
            <div className="flex items-center gap-2">
              <select
                aria-label="Solar Version"
                value={selectedVersionId}
                onChange={(e) => setSelectedVersionId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {versionsForSelected.length === 0 && <option value="">No versions — click New Draft Version</option>}
                {versionsForSelected.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.version_number || 1} ({v.status})
                  </option>
                ))}
              </select>
              {activeVersion && (
                <StatusBadge status={activeVersion.status} />
              )}
            </div>
          </div>
        </div>

        {availableEntities.length === 0 && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 mb-4">
            {targetKind === 'packages'
              ? 'No Solar AMC plans exist yet. Create a plan in the Solar AMC Plans tab first, or switch Catalogue Target to Solar One-Time Cleaning Service.'
              : 'No Solar Cleaning services exist yet. Create a service in the Solar Services tab first.'}
          </div>
        )}

        {availableEntities.length > 0 && versionsForSelected.length === 0 && (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 mb-4">
            No rate card versions exist for this item yet. Click <strong>New Draft Version</strong> above to configure panel slabs, minimum billing, and publish rates.
          </div>
        )}

        {versionsForSelected.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="font-medium text-slate-700">Version History:</span>
            {versionsForSelected.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedVersionId(v.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition ${
                  String(v.id) === String(selectedVersionId)
                    ? 'border-sky-500 bg-sky-50 text-sky-900 font-semibold'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span>v{v.version_number || 1}</span>
                <span className="capitalize">({v.status})</span>
              </button>
            ))}
          </div>
        )}

        {selectedVersionId && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200 mb-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Plan Type</label>
                <select
                  aria-label="Plan Type"
                  disabled={isPublished}
                  value={planForm.plan_type}
                  onChange={(e) => setPlanForm((f) => ({ ...f, plan_type: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="one_time">One-Time Cleaning</option>
                  <option value="6_month">6-Month AMC</option>
                  <option value="12_month">12-Month Annual AMC</option>
                  <option value="custom">Custom AMC Plan</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Pricing Model</label>
                <select
                  aria-label="Pricing Model"
                  disabled={isPublished}
                  value={planForm.pricing_model}
                  onChange={(e) => setPlanForm((f) => ({ ...f, pricing_model: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="discount_from_onetime">One-Time Rate × Visits − AMC Discount %</option>
                  <option value="negotiated_fixed">Negotiated Fixed Contract</option>
                  <option value="annual_panel">Legacy: Annual Panel Rate</option>
                  <option value="per_visit_panel">Legacy: Per-Visit Panel Rate</option>
                </select>
              </div>
              {planForm.pricing_model === 'discount_from_onetime' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">AMC Discount (%)</label>
                  <input
                    aria-label="AMC Discount Percentage"
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    disabled={isPublished}
                    value={planForm.amc_discount_pct}
                    onChange={(e) => setPlanForm((f) => ({ ...f, amc_discount_pct: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Slab Method</label>
                <select
                  aria-label="Slab Calculation Method"
                  disabled={isPublished}
                  value={planForm.slab_calculation_method}
                  onChange={(e) => setPlanForm((f) => ({ ...f, slab_calculation_method: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="single_slab">Single Slab</option>
                  <option value="progressive">Progressive Brackets</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Visits Count</label>
                <input
                  aria-label="Visits Count"
                  type="number"
                  min="1"
                  disabled={isPublished}
                  value={planForm.visits_count}
                  onChange={(e) => setPlanForm((f) => ({ ...f, visits_count: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Validity (Days)</label>
                <input
                  aria-label="Validity Days"
                  type="number"
                  min="1"
                  disabled={isPublished}
                  value={planForm.validity_days}
                  onChange={(e) => setPlanForm((f) => ({ ...f, validity_days: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Schedule</label>
                <select
                  aria-label="Schedule Interval"
                  disabled={isPublished}
                  value={planForm.schedule_interval}
                  onChange={(e) => setPlanForm((f) => ({ ...f, schedule_interval: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="once">One-Time</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="semi_annual">Half-Yearly</option>
                  <option value="fortnightly">Fortnightly</option>
                  <option value="custom">Custom Dates</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {planForm.pricing_model === 'annual_panel' ? 'Contract Minimum Billing (₹)' : 'Per-Visit Minimum Billing (₹)'}
                </label>
                <input
                  aria-label="Per-Visit Minimum"
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Enter ₹ minimum"
                  disabled={isPublished}
                  value={planForm.min_visit_charge}
                  onChange={(e) => setPlanForm((f) => ({ ...f, min_visit_charge: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Tax Display Mode</label>
                <select
                  aria-label="Tax Display Mode"
                  disabled={isPublished}
                  value={planForm.tax_display_mode}
                  onChange={(e) => setPlanForm((f) => ({ ...f, tax_display_mode: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="exclusive">Excluding GST (Base + Tax)</option>
                  <option value="inclusive">Including GST (Tax-Inclusive)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Effective From</label>
                <input
                  aria-label="Effective From"
                  type="date"
                  disabled={isPublished}
                  value={planForm.effectiveFrom}
                  onChange={(e) => setPlanForm((f) => ({ ...f, effectiveFrom: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Effective To</label>
                <input
                  aria-label="Effective To"
                  type="date"
                  disabled={isPublished}
                  value={planForm.effectiveTo}
                  onChange={(e) => setPlanForm((f) => ({ ...f, effectiveTo: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-800">Panel Slabs (Must start at 1, no overlaps or gaps)</h4>
                {!isPublished && canManageCatalogue && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="add"
                    onClick={() =>
                      setSlabs((prev) => [
                        ...prev,
                        { slab_label: '', min_panels: '', max_panels: '', per_panel_rate: '', requires_negotiated_quote: false },
                      ])
                    }
                  >
                    Add Slab
                  </Button>
                )}
              </div>

              {slabValidationError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs font-medium">
                  {slabValidationError}
                </div>
              )}

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="p-2.5">Label</th>
                      <th className="p-2.5">Min Panels</th>
                      <th className="p-2.5">Max Panels (blank = ∞)</th>
                      <th className="p-2.5">Rate / Panel / Visit (₹)</th>
                      <th className="p-2.5">Requires Negotiated Quote</th>
                      <th className="p-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slabs.map((row, idx) => (
                      <tr key={idx} className="border-b border-slate-100">
                        <td className="p-2">
                          <input
                            aria-label={`Slab ${idx + 1} Label`}
                            disabled={isPublished}
                            placeholder="e.g. 1-30"
                            value={row.slab_label}
                            onChange={(e) => setSlabs((prev) => prev.map((r, i) => (i === idx ? { ...r, slab_label: e.target.value } : r)))}
                            className="w-full px-2 py-1 border border-slate-300 rounded bg-white"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            aria-label={`Slab ${idx + 1} Min Panels`}
                            type="number"
                            min="1"
                            disabled={isPublished}
                            value={row.min_panels}
                            onChange={(e) => setSlabs((prev) => prev.map((r, i) => (i === idx ? { ...r, min_panels: e.target.value } : r)))}
                            className="w-24 px-2 py-1 border border-slate-300 rounded bg-white"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            aria-label={`Slab ${idx + 1} Max Panels`}
                            type="number"
                            min="1"
                            placeholder="∞"
                            disabled={isPublished}
                            value={row.max_panels}
                            onChange={(e) => setSlabs((prev) => prev.map((r, i) => (i === idx ? { ...r, max_panels: e.target.value } : r)))}
                            className="w-24 px-2 py-1 border border-slate-300 rounded bg-white"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            aria-label={`Slab ${idx + 1} Rate`}
                            type="number"
                            min="0"
                            step="1"
                            placeholder={row.requires_negotiated_quote ? 'Negotiated' : 'Enter ₹ rate'}
                            disabled={isPublished || row.requires_negotiated_quote}
                            value={row.requires_negotiated_quote ? '' : row.per_panel_rate}
                            onChange={(e) => setSlabs((prev) => prev.map((r, i) => (i === idx ? { ...r, per_panel_rate: e.target.value } : r)))}
                            className="w-28 px-2 py-1 border border-slate-300 rounded bg-white disabled:bg-slate-100"
                          />
                        </td>
                        <td className="p-2">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              aria-label={`Slab ${idx + 1} Negotiated Quote`}
                              type="checkbox"
                              disabled={isPublished}
                              checked={row.requires_negotiated_quote}
                              onChange={(e) =>
                                setSlabs((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? { ...r, requires_negotiated_quote: e.target.checked, per_panel_rate: e.target.checked ? '' : r.per_panel_rate }
                                      : r
                                  )
                                )
                              }
                            />
                            <span>Negotiated (101+)</span>
                          </label>
                        </td>
                        <td className="p-2 text-right">
                          {!isPublished && slabs.length > 1 && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSlabs((prev) => prev.filter((_, i) => i !== idx))}
                            >
                              Remove
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {!isPublished && (
                <div className="flex flex-wrap gap-3 justify-end pt-2">
                  {canManageCatalogue && (
                    <Button
                      variant="secondary"
                      loading={saveSlabsMutation.isPending}
                      disabled={Boolean(slabValidationError)}
                      onClick={() => saveSlabsMutation.mutate()}
                    >
                      Save Draft Slabs
                    </Button>
                  )}
                  {canPublishCatalogue && (
                    <Button
                      variant="primary"
                      loading={publishMutation.isPending}
                      disabled={Boolean(slabValidationError)}
                      onClick={() => publishMutation.mutate()}
                    >
                      Publish Version
                    </Button>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </Card>

      {selectedVersionId && (
        <Card title="Solar Price Book Quote Tester & Builder" subtitle="Preview solar package pricing using the selected version's active rate tiers.">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Customer (Optional for Save)</label>
              <select
                aria-label="Quote Customer"
                value={quoteCustomerId}
                onChange={(e) => {
                  setQuoteCustomerId(e.target.value);
                  setQuoteSiteId('');
                }}
                className="w-52 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="">Preview Only (No Customer)</option>
                {customerList.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            {quoteCustomerId && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Solar Site</label>
                <select
                  aria-label="Quote Solar Site"
                  value={quoteSiteId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setQuoteSiteId(id);
                    const match = customerSites.find((s) => String(s.id) === String(id));
                    if (match?.panel_count) setQuotePanels(String(match.panel_count));
                  }}
                  className="w-52 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="">Select solar site...</option>
                  {customerSites.map((s) => (
                    <option key={s.id} value={s.id}>{s.site_label || s.location_label || 'Site'} ({s.panel_count} panels)</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Panel Count</label>
              <input
                aria-label="Test Panel Count"
                type="number"
                min="1"
                value={quotePanels}
                onChange={(e) => setQuotePanels(e.target.value)}
                className="w-36 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
            <Button variant="primary" loading={testQuoteMutation.isPending} onClick={() => testQuoteMutation.mutate({ withNegotiated: false, saveQuote: false })}>
              Get Quote
            </Button>
            {quoteCustomerId && quoteSiteId && (
              <Button variant="tonal" loading={testQuoteMutation.isPending} onClick={() => testQuoteMutation.mutate({ withNegotiated: false, saveQuote: true })}>
                Save Quote
              </Button>
            )}
          </div>

          {quoteError && (
            <div className="mt-4 p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
              <p className="text-sm font-semibold text-amber-900">
                [{quoteError.code}] {quoteError.message}
              </p>
              {quoteError.code === 'NEGOTIATED_QUOTE_REQUIRED' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-medium text-amber-900 mb-1">Negotiated Total (₹)</label>
                    <input
                      aria-label="Negotiated Quote Amount"
                      type="number"
                      min="0"
                      value={negAmount}
                      onChange={(e) => setNegAmount(e.target.value)}
                      className="w-full px-3 py-1.5 border border-amber-300 rounded-lg text-sm bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-amber-900 mb-1">Approval Reason (Session Approver)</label>
                    <input
                      aria-label="Negotiated Quote Reason"
                      type="text"
                      placeholder="Site visit verified"
                      value={negReason}
                      onChange={(e) => setNegReason(e.target.value)}
                      className="w-full px-3 py-1.5 border border-amber-300 rounded-lg text-sm bg-white"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="primary"
                      loading={testQuoteMutation.isPending}
                      disabled={!negAmount || !negReason.trim()}
                      onClick={() => testQuoteMutation.mutate({ withNegotiated: true, saveQuote: false })}
                    >
                      Approve Negotiated Quote
                    </Button>
                    {quoteCustomerId && quoteSiteId && (
                      <Button
                        variant="tonal"
                        loading={testQuoteMutation.isPending}
                        disabled={!negAmount || !negReason.trim()}
                        onClick={() => testQuoteMutation.mutate({ withNegotiated: true, saveQuote: true })}
                      >
                        Approve & Save
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {quoteResult && (
            <div className="mt-4 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-950 space-y-1">
              <p>
                <strong>Final Total:</strong> ₹{quoteResult.totalAmount} (Pre-Tax ₹{quoteResult.baseAmount}, Tax ₹{quoteResult.taxAmount},{' '}
                {quoteResult.taxDisplayMode === 'inclusive' ? 'Tax-Inclusive' : 'Plus GST'})
              </p>
              {quoteResult.solarMeta && (
                <p className="text-xs">
                  Slab: <strong>{quoteResult.solarMeta.tierName}</strong>
                  {quoteResult.solarMeta.pricingModel === 'discount_from_onetime' ? (
                    <>
                      {' '}· One-Time: ₹{quoteResult.solarMeta.oneTimeAmount} (₹{quoteResult.solarMeta.oneTimeRate}/panel)
                      {' '}× {quoteResult.solarMeta.visitCount} visits = ₹{quoteResult.solarMeta.amcBaseAmount}
                      {quoteResult.solarMeta.amcDiscountPct > 0
                        ? ` − ${quoteResult.solarMeta.amcDiscountPct}% AMC Discount (−₹${quoteResult.solarMeta.amcDiscountAmount})`
                        : ''}
                    </>
                  ) : (
                    <> · Per Visit: ₹{quoteResult.solarMeta.perVisitAmount} × {quoteResult.solarMeta.visitCount} visits</>
                  )}
                  {quoteResult.solarMeta.minFloorApplied ? ` · Min ₹${quoteResult.solarMeta.minBillingAmount} applied (${quoteResult.solarMeta.minBillingScope || 'per_visit'})` : ''}
                  {quoteResult.solarMeta.negotiatedQuote ? ` · Negotiated (Approved by ${quoteResult.solarMeta.negotiatedQuote.approver})` : ''}
                </p>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
