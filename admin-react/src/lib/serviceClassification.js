import { isStaffActive, staffMatchesCategory } from './staffFilters.js';

export const SERVICE_DOMAINS = Object.freeze({
  DCC: 'dcc',
  CAR_WASH: 'car_wash',
  DETAILING: 'detailing',
  SOLAR: 'solar',
});

export const DOMAIN_LABELS = Object.freeze({
  dcc: 'Daily Car Cleaning',
  car_wash: 'Car Wash',
  detailing: 'Detailing & Workshop',
  solar: 'Solar Cleaning',
});

/**
 * Normalizes a raw backend category / service_category_id into one of the
 * canonical service domains without relying on product display names.
 */
export function normalizeServiceDomain(rawCategory, serviceCategoryId = null) {
  const cat = String(rawCategory || serviceCategoryId || '').trim().toLowerCase();
  if (!cat) return null;
  if (cat === 'dcc' || cat === 'daily_cleaning' || cat === 'daily_car_cleaning') return SERVICE_DOMAINS.DCC;
  if (cat === 'car_wash' || cat === 'car_washing') return SERVICE_DOMAINS.CAR_WASH;
  if (cat === 'detailing' || cat === 'car_detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') {
    return SERVICE_DOMAINS.DETAILING;
  }
  if (cat === 'solar' || cat === 'solar_cleaning' || cat === 'solar_panel_cleaning') return SERVICE_DOMAINS.SOLAR;
  return null;
}

function matchesCityEligibility(eligibilityObj, cityId) {
  if (!cityId || !eligibilityObj || typeof eligibilityObj !== 'object') return true;
  if (eligibilityObj.all_cities === true) return true;
  const cities = Array.isArray(eligibilityObj.cities) ? eligibilityObj.cities.map(String) : [];
  if (cities.length === 0) return true;
  return cities.includes(String(cityId));
}

function isWithinEffectiveDates(item, now = new Date()) {
  const ts = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(ts)) return true;
  if (item?.effective_from) {
    const fromTs = Date.parse(item.effective_from);
    if (Number.isFinite(fromTs) && ts < fromTs) return false;
  }
  if (item?.effective_to) {
    const toTs = Date.parse(item.effective_to);
    if (Number.isFinite(toTs) && ts > toTs) return false;
  }
  return true;
}

/**
 * Filters standalone services to only active, published, non-archived entries
 * eligible for the selected city and effective date.
 */
export function isServiceEligible(service, { cityId = '', now = new Date() } = {}) {
  if (!service) return false;
  if (service.is_active === false || service.archived_at) return false;
  const status = String(service.status || 'active').trim().toLowerCase();
  if (!['active', 'published'].includes(status)) return false;
  if (!isWithinEffectiveDates(service, now)) return false;
  if (!matchesCityEligibility(service.city_zone_applicability, cityId)) return false;
  return true;
}

/**
 * Filters packages/subscriptions to only active, published, non-archived entries
 * eligible for the selected city and effective date.
 */
export function isPackageEligible(pkg, { cityId = '', now = new Date() } = {}) {
  if (!pkg) return false;
  if (pkg.is_active === false || pkg.archived_at) return false;
  const status = String(pkg.status || 'active').trim().toLowerCase();
  if (!['active', 'published'].includes(status)) return false;
  if (!isWithinEffectiveDates(pkg, now)) return false;
  if (!matchesCityEligibility(pkg.city_zone_eligibility, cityId)) return false;
  return true;
}

/**
 * Classifies a standalone service from its canonical category, service_model, and asset_type.
 */
export function classifyService(service) {
  if (!service) {
    return { domain: null, isRecurring: false, assetType: 'vehicle', isKnown: false };
  }
  const domain = normalizeServiceDomain(service.category, service.service_category_id);
  const serviceModel = String(service.service_model || '').trim().toLowerCase();
  const isRecurring = serviceModel === 'recurring' || domain === SERVICE_DOMAINS.DCC;
  const rawAsset = String(service.asset_type || '').trim().toLowerCase();
  const assetType =
    domain === SERVICE_DOMAINS.SOLAR || rawAsset === 'solar' || rawAsset === 'solar_installation'
      ? 'solar'
      : 'vehicle';

  return {
    domain,
    isRecurring,
    serviceModel: serviceModel || (isRecurring ? 'recurring' : 'one_time'),
    assetType,
    isKnown: Boolean(domain),
  };
}

/**
 * Classifies a package from its constituent package_items, canonical flags,
 * and published package_versions metadata (never from package name strings).
 */
export function classifyPackage(pkg) {
  if (!pkg) {
    return {
      domains: [],
      hasDcc: false,
      hasCarWash: false,
      hasDetailing: false,
      hasSolar: false,
      isMixed: false,
      requiresVehicle: false,
      requiresSolar: false,
      unresolvedComposition: true,
    };
  }

  const domainSet = new Set();
  const items = Array.isArray(pkg.items) ? pkg.items : [];
  for (const item of items) {
    const dom = normalizeServiceDomain(item.service_category, item.service_category_id);
    if (dom) domainSet.add(dom);
  }

  // Fallback to canonical boolean flags / version pricing_json.assetType when items[] is empty
  // (e.g., Solar AMC packages defined via package_versions + solar_plan_slabs).
  const versions = Array.isArray(pkg.versions) ? pkg.versions : [];
  const pubVer = versions.find((v) => String(v.status || '').toLowerCase() === 'published') || versions[0] || null;
  const verAssetType = String(pubVer?.pricing_json?.assetType || '').trim().toLowerCase();
  const rawCat = normalizeServiceDomain(pkg.category, null);

  if (pkg.includes_dcc) domainSet.add(SERVICE_DOMAINS.DCC);
  if (pkg.includes_solar || verAssetType === 'solar' || verAssetType === 'solar_installation' || rawCat === SERVICE_DOMAINS.SOLAR) {
    domainSet.add(SERVICE_DOMAINS.SOLAR);
  }
  if (rawCat && rawCat !== SERVICE_DOMAINS.SOLAR) {
    domainSet.add(rawCat);
  }

  const domains = Array.from(domainSet);
  const unresolvedComposition = domains.length === 0;

  return {
    domains,
    hasDcc: domainSet.has(SERVICE_DOMAINS.DCC),
    hasCarWash: domainSet.has(SERVICE_DOMAINS.CAR_WASH),
    hasDetailing: domainSet.has(SERVICE_DOMAINS.DETAILING),
    hasSolar: domainSet.has(SERVICE_DOMAINS.SOLAR),
    isMixed: domains.length > 1,
    requiresVehicle:
      domainSet.has(SERVICE_DOMAINS.DCC) ||
      domainSet.has(SERVICE_DOMAINS.CAR_WASH) ||
      domainSet.has(SERVICE_DOMAINS.DETAILING),
    requiresSolar: domainSet.has(SERVICE_DOMAINS.SOLAR),
    unresolvedComposition,
  };
}

/**
 * Computes the union of operational domains and asset requirements across all
 * selected standalone services and packages.
 */
export function resolveOperationalDomains({ selectedServices = [], selectedPackages = [] } = {}) {
  const domainSet = new Set();
  const unresolvedPackages = [];
  let hasRecurringCarWash = false;
  let hasOneTimeCarWash = false;
  let hasSolarAmc = false;
  let hasOneTimeSolar = false;

  for (const svc of selectedServices) {
    const info = classifyService(svc);
    if (info.domain) domainSet.add(info.domain);
    if (info.domain === SERVICE_DOMAINS.CAR_WASH || info.domain === SERVICE_DOMAINS.DETAILING) {
      if (info.isRecurring) hasRecurringCarWash = true;
      else hasOneTimeCarWash = true;
    }
    if (info.domain === SERVICE_DOMAINS.SOLAR) {
      if (info.isRecurring) hasSolarAmc = true;
      else hasOneTimeSolar = true;
    }
  }

  for (const pkg of selectedPackages) {
    const info = classifyPackage(pkg);
    if (info.unresolvedComposition) {
      unresolvedPackages.push(pkg);
    }
    for (const d of info.domains) domainSet.add(d);
    if (info.hasCarWash || info.hasDetailing) {
      hasRecurringCarWash = true;
    }
    if (info.hasSolar) {
      const validityDays = Number(pkg.validity_days || 0);
      if (validityDays >= 90) hasSolarAmc = true;
      else hasOneTimeSolar = true;
    }
  }

  const hasDcc = domainSet.has(SERVICE_DOMAINS.DCC);
  const hasCarWash = domainSet.has(SERVICE_DOMAINS.CAR_WASH);
  const hasDetailing = domainSet.has(SERVICE_DOMAINS.DETAILING);
  const hasSolar = domainSet.has(SERVICE_DOMAINS.SOLAR);

  return {
    domains: Array.from(domainSet),
    hasAny: selectedServices.length > 0 || selectedPackages.length > 0,
    hasDcc,
    hasCarWash,
    hasDetailing,
    hasSolar,
    hasVehicleWashOrDetailing: hasCarWash || hasDetailing,
    hasRecurringCarWash,
    hasOneTimeCarWash,
    hasSolarAmc,
    hasOneTimeSolar,
    requiresVehicle: hasDcc || hasCarWash || hasDetailing,
    requiresSolar: hasSolar,
    unresolvedPackages,
  };
}

function toPositiveNum(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const DEFAULT_SOLAR_PANEL_WATTS = 540;

/**
 * Estimates solar panel count from system capacity (kW) using the most common
 * modern Indian rooftop panel wattage (540W default). Always rounds up.
 */
export function estimatePanelsFromKw(kwLoad, watts = DEFAULT_SOLAR_PANEL_WATTS) {
  const kw = Number(kwLoad);
  const w = Number(watts);
  if (!Number.isFinite(kw) || kw <= 0 || !Number.isFinite(w) || w <= 0) return null;
  return Math.max(1, Math.ceil((kw * 1000) / w));
}

/**
 * Resolves effective solar panel count: prefers explicit positive integer
 * panelCount/panel_count; falls back to auto-estimate from kwLoad/kw_load at 540W.
 */
export function resolveSolarPanelInfo(solar, watts = DEFAULT_SOLAR_PANEL_WATTS) {
  if (!solar) {
    return { panelCount: null, isEstimated: false, kwLoad: null, watts };
  }
  const explicitRaw = solar.panelCount ?? solar.panel_count;
  const explicit = explicitRaw !== '' && explicitRaw !== null && explicitRaw !== undefined
    ? Number(explicitRaw)
    : NaN;
  const kwRaw = solar.kwLoad ?? solar.kw_load;
  const kw = kwRaw !== '' && kwRaw !== null && kwRaw !== undefined ? Number(kwRaw) : NaN;
  const validKw = Number.isFinite(kw) && kw > 0 ? kw : null;

  if (Number.isInteger(explicit) && explicit > 0) {
    return { panelCount: explicit, isEstimated: false, kwLoad: validKw, watts };
  }
  if (validKw !== null) {
    return {
      panelCount: estimatePanelsFromKw(validKw, watts),
      isEstimated: true,
      kwLoad: validKw,
      watts,
    };
  }
  return { panelCount: null, isEstimated: false, kwLoad: null, watts };
}

export function formatSolarPanelsLabel(solar, watts = DEFAULT_SOLAR_PANEL_WATTS) {
  const info = resolveSolarPanelInfo(solar, watts);
  if (info.panelCount) {
    return info.isEstimated ? `~${info.panelCount} panels est.` : `${info.panelCount} panels`;
  }
  return 'panel count pending';
}

export function formatInr(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return null;
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/**
 * Resolves indicative canonical pricing for a service or package based on
 * seater type, solar panel count + solar pricing tiers, or base price.
 * Never returns ₹0 for missing/unconfigured prices.
 */
export function resolveItemPricing(
  item,
  {
    kind = 'package', // 'service' | 'package'
    vehicle = null,
    solar = null,
    solarTiers = [],
  } = {}
) {
  if (!item) {
    return { status: 'quote_required', amount: null, label: 'Pricing requires quotation' };
  }

  const domainInfo = kind === 'service' ? classifyService(item) : classifyPackage(item);
  const isSolar = kind === 'service' ? domainInfo.domain === SERVICE_DOMAINS.SOLAR : domainInfo.hasSolar && !domainInfo.requiresVehicle;

  if (isSolar) {
    const solarInfo = resolveSolarPanelInfo(solar);
    const panels = solarInfo.panelCount;
    const itemSlabs = Array.isArray(item.solar_slabs)
      ? item.solar_slabs.filter((s) => s.is_active !== false).slice().sort((a, b) => Number(a.min_panels) - Number(b.min_panels))
      : [];
    const activeTiers = (solarTiers || [])
      .filter((t) => t.is_active !== false)
      .slice()
      .sort((a, b) => Number(a.min_panels) - Number(b.min_panels));

    const pubVer = (Array.isArray(item.versions) ? item.versions : []).find(
      (v) => String(v?.status || '').toLowerCase() === 'published'
    );
    const verMinCharge = toPositiveNum(
      pubVer?.pricing_json?.planConfig?.min_visit_charge ?? pubVer?.config_json?.min_visit_charge
    ) || 0;

    if (Number.isInteger(panels) && panels > 0 && itemSlabs.length > 0) {
      const matchedSlab =
        itemSlabs.find((s) => {
          const minP = Number(s.min_panels);
          const maxP = s.max_panels != null ? Number(s.max_panels) : Infinity;
          return panels >= minP && panels <= maxP;
        }) || itemSlabs[itemSlabs.length - 1];
      if (matchedSlab?.requires_negotiated_quote) {
        return {
          status: 'quote_required',
          amount: null,
          isEstimated: solarInfo.isEstimated,
          panelCount: panels,
          label: `Site survey / custom quote (${panels} panels)`,
        };
      }
      const rate = toPositiveNum(matchedSlab?.per_panel_rate);
      if (rate !== null) {
        const perVisit = Math.max(panels * rate, verMinCharge);
        const panelText = solarInfo.isEstimated ? `~${panels} panels est.` : `${panels} panels`;
        return {
          status: 'resolved',
          amount: perVisit,
          isEstimated: solarInfo.isEstimated,
          panelCount: panels,
          label: `${formatInr(perVisit)} / visit (${panelText})`,
        };
      }
    }

    if (Number.isInteger(panels) && panels > 0 && activeTiers.length > 0) {
      const matched =
        activeTiers.find((t) => {
          const minP = Number(t.min_panels);
          const maxP = t.max_panels != null ? Number(t.max_panels) : Infinity;
          return panels >= minP && panels <= maxP;
        }) || activeTiers[activeTiers.length - 1];
      const rate = toPositiveNum(matched?.per_panel_rate);
      const isAmc = kind === 'package' && Number(item.validity_days || 0) >= 90;
      const floor = toPositiveNum(isAmc ? matched?.min_billing_amc : matched?.min_billing_onetime) || 0;
      if (rate !== null) {
        const perVisit = Math.max(panels * rate, floor);
        const panelText = solarInfo.isEstimated ? `~${panels} panels est.` : `${panels} panels`;
        return {
          status: 'resolved',
          amount: perVisit,
          isEstimated: solarInfo.isEstimated,
          panelCount: panels,
          label: `${formatInr(perVisit)} / visit (${panelText})`,
        };
      }
    }

    const base = toPositiveNum(item.base_price ?? item.price ?? item.amount);
    if (base !== null) {
      return { status: 'resolved', amount: base, label: formatInr(base) };
    }

    const rateSource = itemSlabs.length > 0 ? itemSlabs : activeTiers;
    if (rateSource.length > 0) {
      const minRate = Math.min(...rateSource.map((t) => Number(t.per_panel_rate)).filter((n) => Number.isFinite(n) && n > 0));
      if (Number.isFinite(minRate) && minRate > 0) {
        return {
          status: 'needs_asset',
          amount: null,
          label: solar ? 'Enter panel count or kW for estimate' : `From ${formatInr(minRate)}/panel · Add solar site`,
        };
      }
    }

    return {
      status: 'needs_asset',
      amount: null,
      label: solar ? 'Pricing requires quotation' : 'Select solar site / quote',
    };
  }

  // Vehicle / general service or package
  const p5 = toPositiveNum(item.price_5_seater);
  const p5p = toPositiveNum(item.price_5_plus_seater);
  const base = toPositiveNum(item.base_price ?? item.price ?? item.amount);

  if (vehicle?.seaterType === '5_plus_seater' || vehicle?.seater_type === '5_plus_seater') {
    if (p5p !== null) return { status: 'resolved', amount: p5p, label: `${formatInr(p5p)} (5+ Seater)` };
    if (p5 !== null) return { status: 'resolved', amount: p5, label: `${formatInr(p5)}` };
  } else if (vehicle?.seaterType === '5_seater' || vehicle?.seater_type === '5_seater') {
    if (p5 !== null) return { status: 'resolved', amount: p5, label: `${formatInr(p5)} (5 Seater)` };
  }

  if (p5 !== null && p5p !== null) {
    if (p5 === p5p) {
      return { status: 'resolved', amount: p5, label: formatInr(p5) };
    }
    return {
      status: 'resolved',
      amount: p5,
      amountMax: p5p,
      label: `${formatInr(p5)} (5-Seater) · ${formatInr(p5p)} (5+ Seater)`,
    };
  }
  if (p5 !== null) return { status: 'resolved', amount: p5, label: `${formatInr(p5)} (5-Seater)` };
  if (p5p !== null) return { status: 'resolved', amount: p5p, label: `${formatInr(p5p)} (5+ Seater)` };
  if (base !== null) return { status: 'resolved', amount: base, label: formatInr(base) };

  return { status: 'quote_required', amount: null, label: 'Pricing requires quotation' };
}

/**
 * Filters staff by active employment status, service domain capability,
 * and selected Business Unit / City organizational scope.
 */
export function filterEligibleStaff(staffList = [], { domain, businessUnitId = '', cityId = '' } = {}) {
  const dom = normalizeServiceDomain(domain) || domain;
  return (staffList || []).filter((s) => {
    if (!isStaffActive(s)) return false;
    if (dom && !staffMatchesCategory(s, dom)) return false;
    if (businessUnitId && s.business_unit_id && String(s.business_unit_id) !== String(businessUnitId)) {
      return false;
    }
    if (cityId && s.city_id && String(s.city_id) !== String(cityId)) {
      return false;
    }
    return true;
  });
}
