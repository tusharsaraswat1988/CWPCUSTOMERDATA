import React, { useMemo, useState } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ConfirmDialog, Dialog, StatusBadge, useToast } from '../components/ui';
import { formatCurrency, restRequest } from '../lib/apiClient';
import { formatSolarPanelsLabel, resolveSolarPanelInfo } from '../lib/serviceClassification';

const PLAN_TYPE_DEFAULTS = {
  one_time: { validity_days: '30', visits_count: '1', schedule_interval: 'once', amc_discount_pct: '0' },
  '6_month': { validity_days: '180', visits_count: '2', schedule_interval: 'quarterly', amc_discount_pct: '7.5' },
  '12_month': { validity_days: '365', visits_count: '4', schedule_interval: 'quarterly', amc_discount_pct: '15' },
  custom: null,
};

function validateSlabsClient(slabs) {
  if (!Array.isArray(slabs) || slabs.length === 0) {
    return 'Kam se kam ek panel slab zaroori hai.';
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
    return 'Pehla slab 1 panel se start hona chahiye (Min Panels = 1).';
  }
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (!Number.isInteger(cur.min_panels) || cur.min_panels < 1) {
      return `Row ${cur.idx + 1}: Min Panels 1 ya usse zyada hona chahiye.`;
    }
    if (cur.max_panels !== null) {
      if (!Number.isInteger(cur.max_panels) || cur.max_panels < cur.min_panels) {
        return `Row ${cur.idx + 1}: Max Panels, Min Panels se chhota nahi ho sakta.`;
      }
    } else if (i !== sorted.length - 1) {
      return 'Sirf aakhri slab mein Max Panels blank (∞) chhod sakte hain.';
    }
    if (!cur.requires_negotiated_quote) {
      if (cur.per_panel_rate === null || !Number.isFinite(cur.per_panel_rate) || cur.per_panel_rate < 0) {
        return `Row ${cur.idx + 1}: Per-panel rate daalein ya "Site Visit / Negotiated" tick karein.`;
      }
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      if (cur.min_panels <= prev.max_panels) {
        return `Overlap: slab ending at ${prev.max_panels} overlaps with slab starting at ${cur.min_panels}.`;
      }
      if (cur.min_panels !== prev.max_panels + 1) {
        return `Gap: ${prev.max_panels} ke baad agla slab ${prev.max_panels + 1} se start hona chahiye.`;
      }
    }
  }
  return null;
}

function getPlanConfig(version) {
  if (!version) return {};
  return version.pricing_json?.planConfig || version.config_json || {};
}

function formatPlanTypeLabel(planType, kind) {
  if (planType === 'one_time') return 'One-Time Cleaning';
  if (planType === '6_month') return '6-Month AMC';
  if (planType === '12_month') return '12-Month Annual AMC';
  if (planType === 'custom') return 'Custom AMC Plan';
  return kind === 'services' ? 'One-Time Cleaning' : 'AMC Plan';
}

function formatPricingModelBadge(cfg) {
  if (cfg?.pricing_model === 'discount_from_onetime') {
    const pct = Number(cfg.amc_discount_pct || 0);
    return pct > 0 ? `One-Time − ${pct}%` : 'One-Time Rate';
  }
  return 'Fixed Rate / Panel';
}

function inferDefaultPlanType(fallbackKind, itemName = '', validityDays = 0) {
  if (fallbackKind === 'services') return 'one_time';
  const name = String(itemName || '');
  const days = Number(validityDays || 0);
  if (/12[\s-]*month|annual|year|12m/i.test(name) || days >= 300) return '12_month';
  if (/6[\s-]*month|half[\s-]*year|6m/i.test(name) || (days >= 150 && days < 300)) return '6_month';
  if (/one[\s-]*time/i.test(name)) return 'one_time';
  return 'custom';
}

function mapVersionToForm(version, fallbackKind, itemName = '') {
  const cfg = getPlanConfig(version);
  const defaultType = inferDefaultPlanType(fallbackKind, itemName, cfg.validity_days ?? version?.validity_days);
  const planType = cfg.plan_type || defaultType;
  const defaults = PLAN_TYPE_DEFAULTS[planType] || PLAN_TYPE_DEFAULTS.custom || {};
  const pricingModel =
    cfg.pricing_model === 'discount_from_onetime' ? 'discount_from_onetime' : 'per_visit_panel';
  return {
    plan_type: planType,
    pricing_model: pricingModel,
    slab_calculation_method: cfg.slab_calculation_method || 'single_slab',
    visits_count:
      cfg.visits_count !== undefined && cfg.visits_count !== null
        ? String(cfg.visits_count)
        : defaults?.visits_count || '1',
    validity_days: String(cfg.validity_days ?? version?.validity_days ?? defaults?.validity_days ?? '30'),
    schedule_interval: cfg.schedule_config?.interval || defaults?.schedule_interval || 'once',
    min_visit_charge:
      cfg.min_visit_charge !== undefined && cfg.min_visit_charge !== null ? String(cfg.min_visit_charge) : '',
    min_billing_scope: cfg.min_billing_scope || 'per_visit',
    amc_discount_pct:
      cfg.amc_discount_pct !== undefined && cfg.amc_discount_pct !== null
        ? String(cfg.amc_discount_pct)
        : defaults?.amc_discount_pct || '0',
    tax_display_mode: version?.tax_display_mode || 'exclusive',
    effectiveFrom: version?.effective_from ? String(version.effective_from).slice(0, 10) : '',
    effectiveTo: version?.effective_to ? String(version.effective_to).slice(0, 10) : '',
  };
}

function mapRowsToSlabs(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return [{ slab_label: '1-30', min_panels: '1', max_panels: '30', per_panel_rate: '', requires_negotiated_quote: false }];
  }
  return rows.map((r) => ({
    slab_label: r.slab_label || (r.max_panels != null ? `${r.min_panels}-${r.max_panels}` : `${r.min_panels}+`),
    min_panels: r.min_panels !== null && r.min_panels !== undefined ? String(r.min_panels) : '',
    max_panels: r.max_panels !== null && r.max_panels !== undefined ? String(r.max_panels) : '',
    per_panel_rate: r.per_panel_rate !== null && r.per_panel_rate !== undefined ? String(r.per_panel_rate) : '',
    requires_negotiated_quote: Boolean(r.requires_negotiated_quote),
  }));
}

function buildAutoLabel(minP, maxP) {
  if (!minP) return '';
  return maxP ? `${minP}-${maxP}` : `${minP}+`;
}

function renderSlabPills(slabs, isLoading) {
  if (isLoading) return <span className="text-xs text-slate-500">Loading slabs…</span>;
  if (!Array.isArray(slabs) || slabs.length === 0) {
    return <span className="text-xs text-amber-700">No slabs configured</span>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {slabs.map((s) => {
        const range = s.slab_label || (s.max_panels != null ? `${s.min_panels}–${s.max_panels}` : `${s.min_panels}+`);
        return (
          <span
            key={s.id || range}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs border ${
              s.requires_negotiated_quote
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-sky-50 border-sky-200 text-sky-900'
            }`}
          >
            <span className="font-medium">{range}:</span>
            <span className="font-semibold">
              {s.requires_negotiated_quote ? 'Site Visit' : `${formatCurrency(s.per_panel_rate)}/p`}
            </span>
          </span>
        );
      })}
    </div>
  );
}

export default function SolarPriceBookPanel({
  packages = [],
  services = [],
  canManageCatalogue = false,
  canPublishCatalogue = false,
}) {
  const queryClient = useQueryClient();
  const toast = useToast();

  // Combine Solar services (One-Time) and Solar packages (AMC / Multi-Visit) into one unified list
  const solarItems = useMemo(() => {
    const svcItems = services
      .filter(
        (s) =>
          s.category === 'solar' ||
          s.service_category_id === 'solar' ||
          s.asset_type === 'solar_installation' ||
          /solar/i.test(s.name || '')
      )
      .map((s) => ({
        kind: 'services',
        entity: s,
        id: s.id,
        name: s.name,
        versions: [...(Array.isArray(s.versions) ? s.versions : [])].sort(
          (a, b) => Number(b.version_number || 0) - Number(a.version_number || 0)
        ),
      }));

    const pkgItems = packages
      .filter(
        (p) =>
          p.includes_solar ||
          p.asset_type === 'solar' ||
          p.category === 'solar' ||
          p.pricing_model === 'per_panel' ||
          /solar/i.test(p.name || '') ||
          (Array.isArray(p.versions) &&
            p.versions.some((v) => v?.pricing_json?.assetType === 'solar' || v?.pricing_json?.planConfig?.plan_type))
      )
      .map((p) => ({
        kind: 'packages',
        entity: p,
        id: p.id,
        name: p.name,
        versions: [...(Array.isArray(p.versions) ? p.versions : [])].sort(
          (a, b) => Number(b.version_number || 0) - Number(a.version_number || 0)
        ),
      }));

    return [...svcItems, ...pkgItems];
  }, [packages, services]);

  // Split into LIVE (published) cards, DRAFT cards, and UNCONFIGURED items
  const { liveEntries, draftEntries, unconfiguredEntries, allVersionTargets } = useMemo(() => {
    const live = [];
    const drafts = [];
    const unconfigured = [];
    const targets = [];

    for (const item of solarItems) {
      const published = item.versions.find((v) => v.status === 'published') || null;
      const itemDrafts = item.versions.filter((v) => v.status === 'draft');

      if (published) {
        live.push({ item, version: published, draftVersion: itemDrafts[0] || null });
        targets.push({ key: `${item.kind}:${published.id}`, kind: item.kind, versionId: published.id });
      }
      for (const d of itemDrafts) {
        drafts.push({ item, version: d, hasLive: Boolean(published), liveVersion: published });
        targets.push({ key: `${item.kind}:${d.id}`, kind: item.kind, versionId: d.id });
      }
      if (!published && itemDrafts.length === 0) {
        unconfigured.push({ item });
      }
    }
    return {
      liveEntries: live,
      draftEntries: drafts,
      unconfiguredEntries: unconfigured,
      allVersionTargets: targets,
    };
  }, [solarItems]);

  // Fetch slabs for every live & draft version so the matrices render real rates immediately
  const slabQueries = useQueries({
    queries: allVersionTargets.map((t) => ({
      queryKey: ['solarPlanSlabs', t.kind, t.versionId],
      queryFn: () => restRequest(`/api/v1/catalogue/${t.kind}/${encodeURIComponent(t.versionId)}/slabs`),
      staleTime: 60_000,
    })),
  });

  const slabsByKey = useMemo(() => {
    const map = {};
    allVersionTargets.forEach((t, idx) => {
      map[t.key] = {
        slabs: slabQueries[idx]?.data?.slabs || [],
        isLoading: Boolean(slabQueries[idx]?.isLoading),
      };
    });
    return map;
  }, [allVersionTargets, slabQueries]);

  // Editor Drawer/Dialog state
  const [editorOpen, setEditorOpen] = useState(false);
  const [deleteDraftTarget, setDeleteDraftTarget] = useState(null);
  const [editorTarget, setEditorTarget] = useState(null); // { item, versionId, versionNumber, copiedFromVersionId }
  const [planForm, setPlanForm] = useState(() => mapVersionToForm(null, 'packages'));
  const [slabs, setSlabs] = useState(() => mapRowsToSlabs([]));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
  const [creatingForId, setCreatingForId] = useState(null);

  // Price Calculator state (compact, collapsible)
  const [calcOpen, setCalcOpen] = useState(false);
  const [calcTargetKey, setCalcTargetKey] = useState('');
  const [quotePanels, setQuotePanels] = useState('10');
  const [quoteCustomerId, setQuoteCustomerId] = useState('');
  const [quoteSiteId, setQuoteSiteId] = useState('');
  const [quoteResult, setQuoteResult] = useState(null);
  const [quoteError, setQuoteError] = useState(null);
  const [negAmount, setNegAmount] = useState('');
  const [negReason, setNegReason] = useState('');
  const [svrDate, setSvrDate] = useState('');
  const [svrNotes, setSvrNotes] = useState('');

  const customersQuery = useQuery({
    queryKey: ['solarQuoteCustomers'],
    enabled: calcOpen,
    queryFn: () => restRequest('/api/v1/crm/customers').catch(() => ({ customers: [] })),
    staleTime: 60_000,
  });
  const customerList = Array.isArray(customersQuery.data)
    ? customersQuery.data
    : (customersQuery.data?.customers || customersQuery.data?.data || []);

  const sitesQuery = useQuery({
    queryKey: ['solarQuoteSites', quoteCustomerId],
    enabled: calcOpen && Boolean(quoteCustomerId),
    queryFn: () =>
      restRequest(`/api/v1/crm/customers/${encodeURIComponent(quoteCustomerId)}/profile`).catch(() => ({
        solarInstallations: [],
      })),
  });
  const customerSites =
    sitesQuery.data?.profile?.solarInstallations ||
    sitesQuery.data?.solarInstallations ||
    sitesQuery.data?.customer?.solarInstallations ||
    sitesQuery.data?.data?.solarInstallations ||
    [];

  const invalidateCatalogue = () => {
    queryClient.invalidateQueries({ queryKey: ['packages'] });
    queryClient.invalidateQueries({ queryKey: ['services'] });
    queryClient.invalidateQueries({ queryKey: ['cataloguePackageVersions'] });
    queryClient.invalidateQueries({ queryKey: ['catalogueServiceVersions'] });
    queryClient.invalidateQueries({ queryKey: ['solarPlanSlabs'] });
    queryClient.invalidateQueries({ queryKey: ['solarMasterRateCardSlabs'] });
  };

  // Opens the edit modal for an existing draft version
  const openEditDraft = async (item, draftVersion, sourceSlabsOverride = null, sourceVersionOverride = null) => {
    const verForForm = sourceVersionOverride || draftVersion;
    setPlanForm(mapVersionToForm(verForForm, item.kind, item.name));
    setShowAdvanced(false);
    setShowValidation(false);
    setEditorTarget({
      item,
      versionId: draftVersion.id,
      versionNumber: draftVersion.version_number || 1,
      copiedFromLive: Boolean(sourceVersionOverride),
    });

    if (sourceSlabsOverride) {
      setSlabs(mapRowsToSlabs(sourceSlabsOverride));
    } else {
      const cached = slabsByKey[`${item.kind}:${draftVersion.id}`]?.slabs;
      if (Array.isArray(cached) && cached.length > 0) {
        setSlabs(mapRowsToSlabs(cached));
      } else {
        setSlabs(mapRowsToSlabs([]));
        try {
          const res = await restRequest(`/api/v1/catalogue/${item.kind}/${encodeURIComponent(draftVersion.id)}/slabs`);
          setSlabs(mapRowsToSlabs(res?.slabs || []));
        } catch {
          setSlabs(mapRowsToSlabs([]));
        }
      }
    }
    setEditorOpen(true);
  };

  // Creates a new draft (pre-copied from live if one exists) and immediately opens the editor modal
  const handleStartEditOrCreate = async (item, liveVersion = null, existingDraft = null) => {
    if (existingDraft) {
      await openEditDraft(item, existingDraft);
      return;
    }
    setCreatingForId(item.id);
    try {
      const endpoint = item.kind === 'packages' ? '/api/v1/catalogue/packages' : '/api/v1/catalogue/services';
      const defaultDays = item.kind === 'services' ? 30 : 180;
      const res = await restRequest(endpoint, {
        method: 'POST',
        body: {
          ...(item.kind === 'packages' ? { packageId: item.id } : { serviceId: item.id }),
          name: item.name,
          allCities: true,
          validityDays: Number(getPlanConfig(liveVersion).validity_days || liveVersion?.validity_days || defaultDays),
          taxDisplayMode: liveVersion?.tax_display_mode || 'exclusive',
          pricingJson: { assetType: 'solar' },
        },
      });
      const newVersion = res?.version;
      if (!newVersion?.id) throw new Error('Draft version create nahi ho paya.');
      invalidateCatalogue();

      let copiedSlabs = null;
      if (liveVersion?.id) {
        const cached = slabsByKey[`${item.kind}:${liveVersion.id}`]?.slabs;
        if (Array.isArray(cached) && cached.length > 0) {
          copiedSlabs = cached;
        } else {
          try {
            const sRes = await restRequest(`/api/v1/catalogue/${item.kind}/${encodeURIComponent(liveVersion.id)}/slabs`);
            copiedSlabs = sRes?.slabs || [];
          } catch {
            copiedSlabs = null;
          }
        }
      }
      await openEditDraft(item, newVersion, copiedSlabs, liveVersion);
      toast.success(
        liveVersion
          ? `Draft v${newVersion.version_number || ''} created from live v${liveVersion.version_number || 1}.`
          : `New draft created for ${item.name}.`
      );
    } catch (err) {
      toast.error(err.message || 'Failed to create draft version.');
    } finally {
      setCreatingForId(null);
    }
  };

  const slabValidationError = useMemo(() => validateSlabsClient(slabs), [slabs]);

  const buildSavePayload = () => ({
    planConfig: {
      plan_type: planForm.plan_type,
      pricing_model: planForm.pricing_model,
      slab_calculation_method: planForm.slab_calculation_method,
      visits_count: Number(planForm.visits_count || 1),
      validity_days: Number(planForm.validity_days || 30),
      schedule_config: { interval: planForm.schedule_interval },
      min_visit_charge: planForm.min_visit_charge === '' ? 0 : Number(planForm.min_visit_charge),
      min_billing_scope: planForm.min_billing_scope || 'per_visit',
      amc_discount_pct:
        planForm.pricing_model === 'discount_from_onetime'
          ? planForm.amc_discount_pct === ''
            ? 0
            : Number(planForm.amc_discount_pct)
          : 0,
    },
    slabs: slabs.map((s) => ({
      slab_label: s.slab_label?.trim() || buildAutoLabel(s.min_panels, s.max_panels),
      min_panels: Number(s.min_panels),
      max_panels: s.max_panels === '' ? null : Number(s.max_panels),
      per_panel_rate: s.requires_negotiated_quote || s.per_panel_rate === '' ? null : Number(s.per_panel_rate),
      requires_negotiated_quote: Boolean(s.requires_negotiated_quote),
    })),
    taxDisplayMode: planForm.tax_display_mode,
    effectiveFrom: planForm.effectiveFrom || null,
    effectiveTo: planForm.effectiveTo || null,
  });

  const saveDraftMutation = useMutation({
    mutationFn: async ({ alsoPublish = false } = {}) => {
      if (!editorTarget) throw new Error('No draft selected.');
      setShowValidation(true);
      const errMsg = validateSlabsClient(slabs);
      if (errMsg) throw new Error(errMsg);
      const { item, versionId } = editorTarget;
      await restRequest(`/api/v1/catalogue/${item.kind}/${encodeURIComponent(versionId)}/slabs`, {
        method: 'PUT',
        body: buildSavePayload(),
      });
      if (alsoPublish) {
        await restRequest(`/api/v1/catalogue/${item.kind}/${encodeURIComponent(versionId)}/publish`, {
          method: 'POST',
          body: {},
        });
      }
      return { alsoPublish };
    },
    onSuccess: ({ alsoPublish }) => {
      toast.success(alsoPublish ? 'Rate card saved & published LIVE!' : 'Draft saved.');
      setEditorOpen(false);
      invalidateCatalogue();
    },
    onError: (err) => toast.error(err.message || 'Failed to save rate card.'),
  });

  const publishQuickMutation = useMutation({
    mutationFn: ({ kind, versionId }) =>
      restRequest(`/api/v1/catalogue/${kind}/${encodeURIComponent(versionId)}/publish`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: () => {
      toast.success('Draft published LIVE.');
      invalidateCatalogue();
    },
    onError: (err) => toast.error(err.message || 'Failed to publish draft.'),
  });

  const deleteDraftMutation = useMutation({
    mutationFn: ({ kind, versionId }) =>
      restRequest(`/api/v1/catalogue/${kind}/${encodeURIComponent(versionId)}/draft`, {
        method: 'DELETE',
      }),
    onSuccess: (_res, vars) => {
      if (editorTarget?.versionId === vars.versionId) {
        setEditorOpen(false);
        setEditorTarget(null);
      }
      toast.success('Draft deleted.');
      invalidateCatalogue();
    },
    onError: (err) => toast.error(err.message || 'Failed to delete draft.'),
  });

  // Update a slab cell with auto-chaining of the next slab's min_panels when max_panels changes
  const updateSlabRow = (idx, field, value) => {
    setSlabs((prev) => {
      const next = prev.map((r, i) => ({ ...r }));
      const row = next[idx];
      if (!row) return prev;
      if (field === 'requires_negotiated_quote') {
        row.requires_negotiated_quote = Boolean(value);
        if (value) row.per_panel_rate = '';
      } else {
        row[field] = value;
      }
      if (field === 'max_panels') {
        const maxNum = Number(value);
        if (value !== '' && Number.isInteger(maxNum) && maxNum >= 1 && next[idx + 1]) {
          next[idx + 1].min_panels = String(maxNum + 1);
          if (!next[idx + 1].slab_label || /^\d+-\d*|\d+\+$/.test(next[idx + 1].slab_label)) {
            next[idx + 1].slab_label = buildAutoLabel(next[idx + 1].min_panels, next[idx + 1].max_panels);
          }
        }
        if (!row.slab_label || /^\d+-\d*|\d+\+$/.test(row.slab_label)) {
          row.slab_label = buildAutoLabel(row.min_panels, row.max_panels);
        }
      }
      if (field === 'min_panels') {
        if (!row.slab_label || /^\d+-\d*|\d+\+$/.test(row.slab_label)) {
          row.slab_label = buildAutoLabel(row.min_panels, row.max_panels);
        }
      }
      return next;
    });
  };

  const addSlabRow = () => {
    setSlabs((prev) => {
      const last = prev[prev.length - 1];
      let nextMin = '';
      if (last && last.max_panels !== '' && Number.isInteger(Number(last.max_panels))) {
        nextMin = String(Number(last.max_panels) + 1);
      } else if (last && last.min_panels === '1' && last.max_panels === '') {
        // Helpful default: split 1-30 / 31+ if user clicks Add Slab on blank first row
        const updated = prev.map((r, i) =>
          i === prev.length - 1 ? { ...r, max_panels: '30', slab_label: r.slab_label || '1-30' } : r
        );
        return [
          ...updated,
          { slab_label: '31+', min_panels: '31', max_panels: '', per_panel_rate: '', requires_negotiated_quote: false },
        ];
      }
      return [
        ...prev,
        {
          slab_label: nextMin ? `${nextMin}+` : '',
          min_panels: nextMin,
          max_panels: '',
          per_panel_rate: '',
          requires_negotiated_quote: false,
        },
      ];
    });
  };

  // Price Calculator options (combined live + draft, no confusing target dropdown)
  const calcOptions = useMemo(() => {
    const opts = [];
    for (const entry of liveEntries) {
      opts.push({
        key: `${entry.item.kind}:${entry.version.id}`,
        kind: entry.item.kind,
        versionId: entry.version.id,
        label: `${entry.item.name} — v${entry.version.version_number || 1} (Live)`,
      });
    }
    for (const entry of draftEntries) {
      opts.push({
        key: `${entry.item.kind}:${entry.version.id}`,
        kind: entry.item.kind,
        versionId: entry.version.id,
        label: `${entry.item.name} — v${entry.version.version_number || 1} (Draft)`,
      });
    }
    return opts;
  }, [liveEntries, draftEntries]);

  const activeCalcOption =
    calcOptions.find((o) => o.key === calcTargetKey) || calcOptions[0] || null;

  const openCalculatorFor = (kind, versionId) => {
    setCalcTargetKey(`${kind}:${versionId}`);
    setQuoteResult(null);
    setQuoteError(null);
    setCalcOpen(true);
  };

  const requestSiteVisitMutation = useMutation({
    mutationFn: () => {
      if (!activeCalcOption) throw new Error('Select a rate card first.');
      if (!quoteCustomerId) throw new Error('Select a customer first.');
      return restRequest('/api/v1/contracts/solar/site-visits', {
        method: 'POST',
        body: {
          customerId: quoteCustomerId,
          solarInstallationId: quoteSiteId || null,
          targetKind: activeCalcOption.kind,
          targetVersionId: activeCalcOption.versionId,
          targetPlanName: activeCalcOption.label.split(' — ')[0] || null,
          requestedPanelCount: Number(quotePanels || 101),
          scheduledDate: svrDate || null,
          requestNotes: svrNotes.trim() || null,
        },
      });
    },
    onSuccess: (res) => {
      toast.success(`Site visit ${res?.siteVisit?.request_number || ''} created! Assign staff in "Quotations, Contracts & Visits" tab.`);
      setSvrDate('');
      setSvrNotes('');
      setQuoteError(null);
      queryClient.invalidateQueries({ queryKey: ['solarSiteVisits'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to create site visit request.'),
  });

  const testQuoteMutation = useMutation({
    mutationFn: ({ withNegotiated = false, saveQuote = false } = {}) => {
      if (!activeCalcOption) throw new Error('Select a rate card first.');
      return restRequest('/api/v1/catalogue/pricing/quote', {
        method: 'POST',
        body: {
          ...(activeCalcOption.kind === 'packages'
            ? { packageVersionId: activeCalcOption.versionId }
            : { serviceVersionId: activeCalcOption.versionId }),
          panelCount: Number(quotePanels),
          ...(quoteCustomerId ? { customerId: quoteCustomerId } : {}),
          ...(quoteSiteId ? { solarInstallationId: quoteSiteId } : {}),
          ...(saveQuote ? { saveQuote: true } : {}),
          ...(withNegotiated
            ? { negotiatedQuote: { amount: Number(negAmount), reason: negReason.trim() } }
            : {}),
        },
      });
    },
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

  return (
    <div className="space-y-6">
      {/* SECTION 1: LIVE / PUBLISHED RATE CARDS */}
      <Card
        title="Live Solar Rate Cards"
        subtitle="Ye rates abhi active hain aur customers ko quotations mein mil rahe hain. Edit karne par ek naya Draft copy banta hai — live rates tab tak nahi badalte jab tak aap Publish na karein."
        actions={
          <Button
            variant="secondary"
            size="sm"
            icon="calculate"
            onClick={() => setCalcOpen((v) => !v)}
          >
            {calcOpen ? 'Hide Calculator' : 'Price Calculator'}
          </Button>
        }
      >
        {liveEntries.length === 0 ? (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            Abhi koi Published (Live) Solar Rate Card nahi hai. Neeche Drafts ya Unconfigured section se rate set karke <strong>Publish Live</strong> karein.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2.5 pr-4">Plan / Service</th>
                  <th className="py-2.5 pr-4">Version</th>
                  <th className="py-2.5 pr-4">Visits &amp; Model</th>
                  <th className="py-2.5 pr-4">Panel Slabs (Live Rates)</th>
                  <th className="py-2.5 pr-4">Min Billing &amp; GST</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {liveEntries.map(({ item, version, draftVersion }) => {
                  const cfg = getPlanConfig(version);
                  const slabState = slabsByKey[`${item.kind}:${version.id}`] || { slabs: [], isLoading: false };
                  const visits = Number(cfg.visits_count || 1);
                  return (
                    <tr key={`${item.kind}-${item.id}`} className="border-b border-slate-100 align-top">
                      <td className="py-3 pr-4">
                        <div className="font-semibold text-slate-900">{item.name}</div>
                        <div className="text-xs text-slate-500">{formatPlanTypeLabel(cfg.plan_type, item.kind)}</div>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge label={`v${version.version_number || 1} Live`} tone="success" />
                          {draftVersion && (
                            <span className="text-[11px] font-medium text-amber-700">
                              v{draftVersion.version_number || ''} Draft pending
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-700">
                        <div>{visits} {visits === 1 ? 'visit' : 'visits'} · {cfg.validity_days || version.validity_days || 30} days</div>
                        <div className="text-slate-500">{formatPricingModelBadge(cfg)}</div>
                      </td>
                      <td className="py-3 pr-4">{renderSlabPills(slabState.slabs, slabState.isLoading)}</td>
                      <td className="py-3 pr-4 text-xs text-slate-700">
                        <div>{Number(cfg.min_visit_charge || 0) > 0 ? `Min ${formatCurrency(cfg.min_visit_charge)}` : 'No min'}</div>
                        <div className="text-slate-500">
                          {version.tax_display_mode === 'inclusive' ? 'GST Included' : 'GST Extra'}
                        </div>
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="tonal"
                            onClick={() => openCalculatorFor(item.kind, version.id)}
                          >
                            Calculate
                          </Button>
                          {canManageCatalogue && (
                            <Button
                              size="xs"
                              variant="primary"
                              loading={creatingForId === item.id}
                              onClick={() => handleStartEditOrCreate(item, version, draftVersion)}
                            >
                              {draftVersion ? 'Edit Draft' : 'Edit Rates'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* SECTION 2: DRAFTS & PENDING CHANGES (SEPARATE FROM LIVE) */}
      <Card
        title="Drafts & Pending Changes"
        subtitle="Ye changes abhi Live nahi hain. Aap inhe edit karke check karein aur jab ready hon to Publish Live dabayein."
      >
        {draftEntries.length === 0 && unconfiguredEntries.length === 0 ? (
          <p className="text-xs text-slate-500">Koi pending draft nahi hai. Saare Solar plans up-to-date aur live hain.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2.5 pr-4">Plan / Service</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 pr-4">Draft Slabs</th>
                  <th className="py-2.5 pr-4">Min Billing &amp; GST</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {draftEntries.map(({ item, version, hasLive }) => {
                  const cfg = getPlanConfig(version);
                  const slabState = slabsByKey[`${item.kind}:${version.id}`] || { slabs: [], isLoading: false };
                  const hasValidSlabs = Array.isArray(slabState.slabs) && slabState.slabs.length > 0;
                  return (
                    <tr key={`draft-${item.kind}-${version.id}`} className="border-b border-slate-100 align-top">
                      <td className="py-3 pr-4">
                        <div className="font-semibold text-slate-900">{item.name}</div>
                        <div className="text-xs text-slate-500">
                          {hasLive ? 'Update to live rate card' : 'First-time setup'} · {formatPlanTypeLabel(cfg.plan_type, item.kind)}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <StatusBadge label={`v${version.version_number || 1} Draft`} tone="warning" />
                      </td>
                      <td className="py-3 pr-4">{renderSlabPills(slabState.slabs, slabState.isLoading)}</td>
                      <td className="py-3 pr-4 text-xs text-slate-700">
                        <div>{Number(cfg.min_visit_charge || 0) > 0 ? `Min ${formatCurrency(cfg.min_visit_charge)}` : 'Not set'}</div>
                        <div className="text-slate-500">
                          {version.tax_display_mode === 'inclusive' ? 'GST Included' : 'GST Extra'}
                        </div>
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canManageCatalogue && (
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={() => openEditDraft(item, version)}
                            >
                              Edit Draft
                            </Button>
                          )}
                          {canPublishCatalogue && (
                            <Button
                              size="xs"
                              variant="primary"
                              disabled={!hasValidSlabs}
                              loading={publishQuickMutation.isPending}
                              onClick={() => publishQuickMutation.mutate({ kind: item.kind, versionId: version.id })}
                            >
                              Publish Live
                            </Button>
                          )}
                          {canManageCatalogue && (
                            <Button
                              size="xs"
                              variant="danger"
                              loading={deleteDraftMutation.isPending && deleteDraftMutation.variables?.versionId === version.id}
                              onClick={() => setDeleteDraftTarget({ kind: item.kind, versionId: version.id, versionNumber: version.version_number || 1, itemName: item.name })}
                            >
                              Delete
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {unconfiguredEntries.map(({ item }) => (
                  <tr key={`unconf-${item.kind}-${item.id}`} className="border-b border-slate-100 align-top">
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-slate-900">{item.name}</div>
                      <div className="text-xs text-slate-500">{item.kind === 'services' ? 'One-Time Cleaning Service' : 'AMC Plan'}</div>
                    </td>
                    <td className="py-3 pr-4">
                      <StatusBadge label="No Rate Card" tone="neutral" />
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-500">Rates abhi configure nahi kiye gaye hain.</td>
                    <td className="py-3 pr-4 text-xs text-slate-500">—</td>
                    <td className="py-3 text-right whitespace-nowrap">
                      {canManageCatalogue && (
                        <Button
                          size="xs"
                          variant="primary"
                          loading={creatingForId === item.id}
                          onClick={() => handleStartEditOrCreate(item, null, null)}
                        >
                          Set Up Rates
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* SECTION 3: OPTIONAL PRICE CALCULATOR & QUOTE BUILDER */}
      {calcOpen && (
        <Card
          title="Price Calculator & Quote Builder"
          subtitle="Kisi bhi live ya draft rate card ka instant calculation test karein ya customer ke liye quote save karein."
        >
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Rate Card</label>
              <select
                aria-label="Calculator Rate Card"
                value={activeCalcOption?.key || ''}
                onChange={(e) => {
                  setCalcTargetKey(e.target.value);
                  setQuoteResult(null);
                  setQuoteError(null);
                }}
                className="w-72 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {calcOptions.length === 0 && <option value="">No rate cards available</option>}
                {calcOptions.map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Customer (Optional)</label>
              <select
                aria-label="Quote Customer"
                value={quoteCustomerId}
                onChange={(e) => {
                  setQuoteCustomerId(e.target.value);
                  setQuoteSiteId('');
                }}
                className="w-52 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="">Preview Only</option>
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
                    const matchPanels = resolveSolarPanelInfo(match).panelCount;
                    if (matchPanels) setQuotePanels(String(matchPanels));
                  }}
                  className="w-52 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="">Select solar site…</option>
                  {customerSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.site_label || s.location_label || 'Site'} ({formatSolarPanelsLabel(s)})
                    </option>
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
                className="w-28 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
            <Button
              variant="primary"
              disabled={!activeCalcOption}
              loading={testQuoteMutation.isPending}
              onClick={() => testQuoteMutation.mutate({ withNegotiated: false, saveQuote: false })}
            >
              Calculate
            </Button>
            {quoteCustomerId && quoteSiteId && (
              <Button
                variant="tonal"
                disabled={!activeCalcOption}
                loading={testQuoteMutation.isPending}
                onClick={() => testQuoteMutation.mutate({ withNegotiated: false, saveQuote: true })}
              >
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
                <div className="space-y-4">
                  <div className="p-3 rounded-lg bg-white border border-amber-200 space-y-2">
                    <div className="text-xs font-semibold text-slate-900">
                      Option 1 (Recommended): Schedule Pre-Sale Site Visit / Survey
                    </div>
                    {!quoteCustomerId ? (
                      <p className="text-xs text-amber-800">
                        Site visit request banane ke liye upar <strong>Customer</strong> select karein.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">Preferred Visit Date</label>
                          <input
                            type="date"
                            aria-label="Preferred Site Visit Date"
                            value={svrDate}
                            onChange={(e) => setSvrDate(e.target.value)}
                            className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">Site Notes (Optional)</label>
                          <input
                            type="text"
                            aria-label="Site Visit Notes"
                            placeholder="Roof type, contact person…"
                            value={svrNotes}
                            onChange={(e) => setSvrNotes(e.target.value)}
                            className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                          />
                        </div>
                        <div>
                          <Button
                            variant="primary"
                            loading={requestSiteVisitMutation.isPending}
                            onClick={() => requestSiteVisitMutation.mutate()}
                          >
                            Request Site Visit
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-amber-900">
                      Option 2: Direct Superadmin Quote Approval (if survey already done)
                    </div>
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
                        <label className="block text-xs font-medium text-amber-900 mb-1">Approval Reason</label>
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
                          variant="secondary"
                          loading={testQuoteMutation.isPending}
                          disabled={!negAmount || !negReason.trim()}
                          onClick={() => testQuoteMutation.mutate({ withNegotiated: true, saveQuote: false })}
                        >
                          Approve Quote
                        </Button>
                        {quoteCustomerId && quoteSiteId && (
                          <Button
                            variant="tonal"
                            loading={testQuoteMutation.isPending}
                            disabled={!negAmount || !negReason.trim()}
                            onClick={() => testQuoteMutation.mutate({ withNegotiated: true, saveQuote: true })}
                          >
                            Approve &amp; Save
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {quoteResult && (
            <div className="mt-4 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-950 space-y-1">
              <p>
                <strong>Final Total:</strong> {formatCurrency(quoteResult.totalAmount)} (Base {formatCurrency(quoteResult.baseAmount)}, Tax {formatCurrency(quoteResult.taxAmount)},{' '}
                {quoteResult.taxDisplayMode === 'inclusive' ? 'GST Included' : 'GST Extra'})
              </p>
              {quoteResult.solarMeta && (
                <p className="text-xs">
                  Slab: <strong>{quoteResult.solarMeta.tierName}</strong>
                  {quoteResult.solarMeta.pricingModel === 'discount_from_onetime' ? (
                    <>
                      {' '}· One-Time: {formatCurrency(quoteResult.solarMeta.oneTimeAmount)} ({formatCurrency(quoteResult.solarMeta.oneTimeRate)}/panel)
                      {' '}× {quoteResult.solarMeta.visitCount} visits = {formatCurrency(quoteResult.solarMeta.amcBaseAmount)}
                      {quoteResult.solarMeta.amcDiscountPct > 0
                        ? ` − ${quoteResult.solarMeta.amcDiscountPct}% (−${formatCurrency(quoteResult.solarMeta.amcDiscountAmount)})`
                        : ''}
                    </>
                  ) : (
                    <> · Per Visit: {formatCurrency(quoteResult.solarMeta.perVisitAmount)} × {quoteResult.solarMeta.visitCount} visits</>
                  )}
                  {quoteResult.solarMeta.minFloorApplied ? ` · Min ${formatCurrency(quoteResult.solarMeta.minBillingAmount)} applied` : ''}
                  {quoteResult.solarMeta.negotiatedQuote ? ` · Negotiated (Approved by ${quoteResult.solarMeta.negotiatedQuote.approver})` : ''}
                </p>
              )}
            </div>
          )}
        </Card>
      )}

      {/* FOCUSED EDIT DRAFT DIALOG */}
      <Dialog
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        size="xl"
        title={
          editorTarget
            ? `Edit Rate Card — ${editorTarget.item.name} (v${editorTarget.versionNumber} Draft)`
            : 'Edit Rate Card'
        }
        subtitle={
          editorTarget?.copiedFromLive
            ? 'Current live rates copy ho chuke hain. Changes save karne ke baad Publish Live dabayein.'
            : 'Saare slab rates enter karein, phir Save Draft ya Publish Live dabayein.'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditorOpen(false)}>Cancel</Button>
            {canManageCatalogue && (
              <Button
                variant="secondary"
                loading={saveDraftMutation.isPending}
                onClick={() => saveDraftMutation.mutate({ alsoPublish: false })}
              >
                Save Draft
              </Button>
            )}
            {canPublishCatalogue && (
              <Button
                variant="primary"
                loading={saveDraftMutation.isPending}
                onClick={() => saveDraftMutation.mutate({ alsoPublish: true })}
              >
                Save &amp; Publish Live
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-5">
          {/* Step 1: Core Plan Details */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Plan Type</label>
              <select
                aria-label="Plan Type"
                value={planForm.plan_type}
                onChange={(e) => {
                  const pt = e.target.value;
                  const defs = PLAN_TYPE_DEFAULTS[pt];
                  setPlanForm((f) => ({
                    ...f,
                    plan_type: pt,
                    ...(defs ? defs : {}),
                  }));
                }}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="one_time">One-Time Cleaning</option>
                <option value="6_month">6-Month AMC</option>
                <option value="12_month">12-Month Annual AMC</option>
                <option value="custom">Custom AMC Plan</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Visits Included</label>
              <input
                aria-label="Visits Count"
                type="number"
                min="1"
                value={planForm.visits_count}
                onChange={(e) => setPlanForm((f) => ({ ...f, visits_count: e.target.value }))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Min Billing / Visit (₹)</label>
              <input
                aria-label="Per-Visit Minimum"
                type="number"
                min="0"
                step="1"
                placeholder="e.g. 800"
                value={planForm.min_visit_charge}
                onChange={(e) => setPlanForm((f) => ({ ...f, min_visit_charge: e.target.value }))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GST Setting</label>
              <select
                aria-label="Tax Display Mode"
                value={planForm.tax_display_mode}
                onChange={(e) => setPlanForm((f) => ({ ...f, tax_display_mode: e.target.value }))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="exclusive">GST Extra (Excluded)</option>
                <option value="inclusive">GST Included</option>
              </select>
            </div>
          </div>

          {/* Step 2: Pricing Method (2 clean options — zero legacy items) */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">Pricing Method</label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPlanForm((f) => ({ ...f, pricing_model: 'per_visit_panel' }))}
                className={`text-left p-3 rounded-xl border transition ${
                  planForm.pricing_model === 'per_visit_panel'
                    ? 'border-sky-500 bg-sky-50 ring-1 ring-sky-500'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="text-sm font-semibold text-slate-900">Fixed Rate per Panel</div>
                <div className="text-xs text-slate-600 mt-0.5">
                  Har slab ka exact ₹/panel rate daalein (e.g., ₹60 / ₹50 / ₹45 / ₹40).
                </div>
              </button>
              <button
                type="button"
                onClick={() => setPlanForm((f) => ({ ...f, pricing_model: 'discount_from_onetime' }))}
                className={`text-left p-3 rounded-xl border transition ${
                  planForm.pricing_model === 'discount_from_onetime'
                    ? 'border-sky-500 bg-sky-50 ring-1 ring-sky-500'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="text-sm font-semibold text-slate-900">Discount % off One-Time Rate</div>
                <div className="text-xs text-slate-600 mt-0.5">
                  One-Time rate × visits minus ek flat AMC discount %.
                </div>
              </button>
            </div>
            {planForm.pricing_model === 'discount_from_onetime' && (
              <div className="pt-1 max-w-[220px]">
                <label className="block text-xs font-medium text-slate-700 mb-1">AMC Discount (%)</label>
                <input
                  aria-label="AMC Discount Percentage"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={planForm.amc_discount_pct}
                  onChange={(e) => setPlanForm((f) => ({ ...f, amc_discount_pct: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                />
              </div>
            )}
          </div>

          {/* Step 3: Panel Slabs */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">Panel Slabs</h4>
                <p className="text-xs text-slate-500">
                  Max panels badalte hi agla Min panels automatically update ho jata hai (no gaps/overlaps).
                </p>
              </div>
              <Button variant="secondary" size="sm" icon="add" onClick={addSlabRow}>
                Add Slab
              </Button>
            </div>

            {showValidation && slabValidationError && (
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
                    <th className="p-2.5">Site Visit / Negotiated</th>
                    <th className="p-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {slabs.map((row, idx) => (
                    <tr key={idx} className="border-b border-slate-100 last:border-b-0">
                      <td className="p-2">
                        <input
                          aria-label={`Slab ${idx + 1} Label`}
                          placeholder="e.g. 1-30"
                          value={row.slab_label}
                          onChange={(e) => updateSlabRow(idx, 'slab_label', e.target.value)}
                          className="w-24 px-2 py-1.5 border border-slate-300 rounded bg-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          aria-label={`Slab ${idx + 1} Min Panels`}
                          type="number"
                          min="1"
                          value={row.min_panels}
                          onChange={(e) => updateSlabRow(idx, 'min_panels', e.target.value)}
                          className="w-20 px-2 py-1.5 border border-slate-300 rounded bg-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          aria-label={`Slab ${idx + 1} Max Panels`}
                          type="number"
                          min="1"
                          placeholder="∞"
                          value={row.max_panels}
                          onChange={(e) => updateSlabRow(idx, 'max_panels', e.target.value)}
                          className="w-20 px-2 py-1.5 border border-slate-300 rounded bg-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          aria-label={`Slab ${idx + 1} Rate`}
                          type="number"
                          min="0"
                          step="1"
                          placeholder={row.requires_negotiated_quote ? 'Site visit' : '₹ rate'}
                          disabled={row.requires_negotiated_quote}
                          value={row.requires_negotiated_quote ? '' : row.per_panel_rate}
                          onChange={(e) => {
                            setShowValidation(true);
                            updateSlabRow(idx, 'per_panel_rate', e.target.value);
                          }}
                          className="w-24 px-2 py-1.5 border border-slate-300 rounded bg-white disabled:bg-slate-100"
                        />
                      </td>
                      <td className="p-2">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            aria-label={`Slab ${idx + 1} Negotiated Quote`}
                            type="checkbox"
                            checked={row.requires_negotiated_quote}
                            onChange={(e) => updateSlabRow(idx, 'requires_negotiated_quote', e.target.checked)}
                          />
                          <span>Negotiated</span>
                        </label>
                      </td>
                      <td className="p-2 text-right">
                        {slabs.length > 1 && (
                          <Button
                            variant="ghost"
                            size="xs"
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
          </div>

          {/* Collapsible Advanced Settings */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full flex items-center justify-between px-4 py-2.5 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <span>Advanced Settings (Validity, Schedule, Effective Dates)</span>
              <span>{showAdvanced ? '▲ Hide' : '▼ Show'}</span>
            </button>
            {showAdvanced && (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3 p-4 bg-white">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Validity (Days)</label>
                  <input
                    aria-label="Validity Days"
                    type="number"
                    min="1"
                    value={planForm.validity_days}
                    onChange={(e) => setPlanForm((f) => ({ ...f, validity_days: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Schedule Interval</label>
                  <select
                    aria-label="Schedule Interval"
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
                  <label className="block text-xs font-medium text-slate-600 mb-1">Slab Calculation</label>
                  <select
                    aria-label="Slab Calculation Method"
                    value={planForm.slab_calculation_method}
                    onChange={(e) => setPlanForm((f) => ({ ...f, slab_calculation_method: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="single_slab">Single Slab</option>
                    <option value="progressive">Progressive Brackets</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Effective From</label>
                  <input
                    aria-label="Effective From"
                    type="date"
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
                    value={planForm.effectiveTo}
                    onChange={(e) => setPlanForm((f) => ({ ...f, effectiveTo: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteDraftTarget)}
        title="Delete draft version?"
        description={
          deleteDraftTarget
            ? `Delete draft v${deleteDraftTarget.versionNumber} for "${deleteDraftTarget.itemName}"? Currently published live rates will remain unchanged.`
            : ''
        }
        confirmLabel="Delete Draft"
        tone="danger"
        loading={deleteDraftMutation.isPending}
        onClose={() => setDeleteDraftTarget(null)}
        onConfirm={() => {
          const target = deleteDraftTarget;
          setDeleteDraftTarget(null);
          if (target) deleteDraftMutation.mutate({ kind: target.kind, versionId: target.versionId });
        }}
      />
    </div>
  );
}
