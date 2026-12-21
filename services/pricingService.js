/**
 * Server-Authoritative Pricing Engine (Phase 3 — Objective B, S-06 Closure)
 *
 * Never trusts client-supplied unitPrice, packagePrice, discountAmount, taxAmount, or totalAmount.
 * Computes deterministic paise-safe totals from published catalogue versions, city overrides,
 * vehicle segments, solar slabs (D-01/D-02), add-ons, coupons (D-11), and tax policy (D-12).
 */
const crypto = require('crypto');
const catalogueService = require('./catalogueService');

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function createPricingError(message, statusCode = 400, code = 'PRICING_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Resolves solar price from sorted slab tiers.
 * D-01: supports 'single_slab' (default) or 'progressive' brackets.
 * D-02: enforces minimum billing floor per policy.
 */
function calculateSolarPrice({ panelCount, tiers = [], mode = 'single_slab', isAmc = false }) {
  const panels = Number(panelCount);
  if (!Number.isInteger(panels) || panels <= 0) {
    throw createPricingError('panelCount must be a positive integer', 400, 'INVALID_PANEL_COUNT');
  }
  const activeTiers = (tiers || [])
    .filter((t) => t.is_active !== false)
    .slice()
    .sort((a, b) => Number(a.min_panels) - Number(b.min_panels));

  if (activeTiers.length === 0) {
    throw createPricingError('No active solar pricing tiers configured', 400, 'SOLAR_TIERS_MISSING');
  }

  let rawAmount = 0;
  let matchedTier = null;

  if (mode === 'progressive') {
    let remaining = panels;
    let prevMax = 0;
    for (const t of activeTiers) {
      if (remaining <= 0) break;
      const maxP = t.max_panels != null ? Number(t.max_panels) : Infinity;
      const span = maxP === Infinity ? remaining : Math.max(0, Math.min(remaining, maxP - prevMax));
      if (span > 0) {
        rawAmount += span * Number(t.per_panel_rate);
        remaining -= span;
        matchedTier = t;
      }
      prevMax = maxP;
    }
  } else {
    matchedTier = activeTiers.find((t) => {
      const minP = Number(t.min_panels);
      const maxP = t.max_panels != null ? Number(t.max_panels) : Infinity;
      return panels >= minP && panels <= maxP;
    }) || activeTiers[activeTiers.length - 1];
    rawAmount = panels * Number(matchedTier.per_panel_rate);
  }

  const minFloor = isAmc
    ? Number(matchedTier.min_billing_amc || 0)
    : Number(matchedTier.min_billing_onetime || 0);

  const perVisitAmount = round2(Math.max(rawAmount, minFloor));
  const visits = Math.max(1, parseInt(arguments[0]?.visitCount, 10) || 1);

  return {
    baseAmount: round2(perVisitAmount * visits),
    perVisitAmount,
    visitCount: visits,
    minFloorApplied: rawAmount < minFloor,
    tierName: matchedTier.tier_name || null
  };
}

/**
 * B2a: Catalogue-driven Solar Plan Price Book calculation.
 * Reads ONLY from configured planConfig + solarSlabs; fails closed if missing.
 * Enforces negotiated quote for slabs with requires_negotiated_quote = true (e.g. 101+ panels).
 */
function calculateSolarPlanPrice({
  panelCount,
  planConfig = null,
  slabs = [],
  negotiatedQuote = null,
  actorScope = null,
  allowedApproverRoles = ['superadmin'],
} = {}) {
  const panels = Number(panelCount);
  if (!Number.isInteger(panels) || panels <= 0) {
    throw createPricingError('panelCount must be a positive integer', 400, 'INVALID_PANEL_COUNT');
  }
  if (!Array.isArray(slabs) || slabs.length === 0) {
    throw createPricingError('Solar price book slabs are not configured for this plan', 400, 'SOLAR_PRICE_NOT_CONFIGURED');
  }

  const activeSlabs = slabs
    .filter((s) => s && s.is_active !== false)
    .slice()
    .sort((a, b) => Number(a.min_panels) - Number(b.min_panels));

  const matched = activeSlabs.find((s) => {
    const minP = Number(s.min_panels);
    const maxP = s.max_panels !== null && s.max_panels !== undefined ? Number(s.max_panels) : Infinity;
    return panels >= minP && panels <= maxP;
  });

  if (!matched) {
    throw createPricingError(`No solar price slab configured for ${panels} panels`, 400, 'SOLAR_PRICE_NOT_CONFIGURED');
  }

  const visits = Math.max(1, parseInt(planConfig?.visits_count ?? planConfig?.visitsCount ?? 1, 10) || 1);
  const minVisitCharge = Number(planConfig?.min_visit_charge ?? planConfig?.minVisitCharge ?? 0);

  if (matched.requires_negotiated_quote) {
    if (!negotiatedQuote || negotiatedQuote.amount === undefined || negotiatedQuote.amount === null) {
      throw createPricingError(
        `Panel count (${panels}) requires a site-visit negotiated quote`,
        400,
        'NEGOTIATED_QUOTE_REQUIRED',
        { slabLabel: matched.slab_label || null, panelCount: panels }
      );
    }
    const reason = String(negotiatedQuote.reason || '').trim();
    if (!reason) {
      throw createPricingError('Negotiated quote requires an approval reason', 400, 'NEGOTIATED_QUOTE_REASON_REQUIRED');
    }
    const sessionRole = String((actorScope && actorScope.role) || '').trim();
    const sessionActor = (actorScope && (actorScope.username || actorScope.actorId || actorScope.id)) || null;
    const allowedRoles = Array.isArray(allowedApproverRoles) && allowedApproverRoles.length > 0
      ? allowedApproverRoles
      : ['superadmin'];
    if (!actorScope || (!actorScope.isSuperadmin && !allowedRoles.includes(sessionRole))) {
      throw createPricingError(
        `Role '${sessionRole || 'unknown'}' is not authorized to approve negotiated solar quotes`,
        403,
        'NEGOTIATED_QUOTE_FORBIDDEN'
      );
    }
    const negAmount = round2(negotiatedQuote.amount);
    if (!Number.isFinite(negAmount) || negAmount < 0) {
      throw createPricingError('Negotiated quote amount must be a non-negative number', 400, 'INVALID_NEGOTIATED_AMOUNT');
    }
    return {
      baseAmount: negAmount,
      perVisitAmount: round2(negAmount / visits),
      visitCount: visits,
      minFloorApplied: false,
      tierName: matched.slab_label || 'Negotiated',
      planType: planConfig?.plan_type || planConfig?.planType || null,
      requiresNegotiatedQuote: true,
      negotiatedQuote: {
        amount: negAmount,
        reason,
        approver: sessionActor,
        approverRole: sessionRole || (actorScope.isSuperadmin ? 'superadmin' : null),
        slabLabel: matched.slab_label || null
      }
    };
  }

  const rate = Number(matched.per_panel_rate);
  if (!Number.isFinite(rate) || rate < 0) {
    throw createPricingError('Matched solar slab has no valid per_panel_rate configured', 400, 'SOLAR_PRICE_NOT_CONFIGURED');
  }
  const rawPerVisit = panels * rate;
  const perVisitAmount = round2(Math.max(rawPerVisit, Number.isFinite(minVisitCharge) ? minVisitCharge : 0));

  return {
    baseAmount: round2(perVisitAmount * visits),
    perVisitAmount,
    visitCount: visits,
    minFloorApplied: rawPerVisit < minVisitCharge,
    tierName: matched.slab_label || null,
    planType: planConfig?.plan_type || planConfig?.planType || null,
    requiresNegotiatedQuote: false,
    negotiatedQuote: null
  };
}

function resolveSegmentOrCityBasePrice(version, { cityId = null, vehicleSegment = '5_seater' } = {}) {
  const pricing = version.pricing || {};
  const cityOverride = (cityId && pricing.cityPricing && pricing.cityPricing[String(cityId)]) || null;
  const source = cityOverride || pricing;

  if (version.assetType === 'solar') {
    if (source.basePrice !== undefined && source.basePrice !== null) {
      return round2(source.basePrice);
    }
    return null; // caller resolves via solarTiers
  }

  if (vehicleSegment === '5_plus_seater') {
    const val = source.price5PlusSeater ?? source.price_5_plus_seater ?? source.basePrice;
    if (val === undefined || val === null) {
      throw createPricingError(`5+ seater pricing unavailable for ${version.entityCode}`, 400, 'SEGMENT_PRICING_UNAVAILABLE');
    }
    return round2(val);
  }

  const val = source.price5Seater ?? source.price_5_seater ?? source.basePrice;
  if (val === undefined || val === null) {
    throw createPricingError(`5 seater pricing unavailable for ${version.entityCode}`, 400, 'SEGMENT_PRICING_UNAVAILABLE');
  }
  return round2(val);
}

/**
 * Calculates authoritative quote for a package or standalone service + add-ons + coupon + tax.
 */
function calculateQuote({
  packageVersion = null,
  serviceVersion = null,
  addons = [], // [{ version, quantity }]
  solarTiers = [],
  solarSlabs = null, // B2a versioned slabs (preferred when provided)
  planConfig = null,
  negotiatedQuote = null,
  allowedApproverRoles = ['superadmin'],
  priceBookEnforced = false,
  cityId = null,
  zoneId = null,
  vehicleSegment = '5_seater',
  panelCount = null,
  coupon = null,
  manualOverride = null, // { amount, reason }
  manualDiscount = null, // { amount, reason }
  actorScope = null,
  taxPolicy = { ratePct: 0, mode: 'exclusive' }, // D-12 default 0% until configured
  solarPolicy = { mode: 'single_slab', isAmc: false },
  atDate = new Date(),
  clientSuppliedPrice = undefined // explicitly rejected/ignored
} = {}) {
  if (clientSuppliedPrice !== undefined && clientSuppliedPrice !== null) {
    throw createPricingError('Client-supplied price overrides are not permitted; server pricing is authoritative', 400, 'CLIENT_PRICE_REJECTED');
  }

  const primary = packageVersion || serviceVersion;
  if (!primary) {
    throw createPricingError('packageVersion or serviceVersion is required', 400, 'CATALOGUE_ITEM_REQUIRED');
  }
  if (primary.status !== 'published') {
    throw createPricingError(`Catalogue version ${primary.entityCode} v${primary.versionNumber} is not published`, 409, 'VERSION_NOT_PUBLISHED');
  }
  if (!catalogueService.isWithinEffectiveWindow(primary, atDate)) {
    throw createPricingError(`Catalogue version ${primary.entityCode} v${primary.versionNumber} is outside effective dates`, 409, 'VERSION_OUTSIDE_EFFECTIVE_DATES');
  }
  if (!catalogueService.isAvailableInLocation(primary, { cityId, zoneId })) {
    throw createPricingError(`${primary.entityCode} is not available in the selected city/zone`, 403, 'CITY_UNAVAILABLE');
  }

  let baseAmount = resolveSegmentOrCityBasePrice(primary, { cityId, vehicleSegment });
  let solarMeta = null;
  if (baseAmount === null && primary.assetType === 'solar') {
    if (Array.isArray(solarSlabs) && solarSlabs.length > 0) {
      solarMeta = calculateSolarPlanPrice({
        panelCount,
        planConfig: planConfig || primary.config || primary.config_json || null,
        slabs: solarSlabs,
        negotiatedQuote,
        actorScope,
        allowedApproverRoles
      });
    } else if (priceBookEnforced) {
      throw createPricingError('Solar price book is not configured for this plan', 400, 'SOLAR_PRICE_NOT_CONFIGURED');
    } else {
      solarMeta = calculateSolarPrice({
        panelCount,
        tiers: solarTiers,
        mode: solarPolicy.mode || 'single_slab',
        isAmc: !!solarPolicy.isAmc,
        visitCount: solarPolicy.visitCount || 1
      });
    }
    baseAmount = solarMeta.baseAmount;
  }

  // B2a Add-on Cap: total add-on units <= actual washes (DCC daily cleans excluded)
  const totalAddonUnits = (addons || []).reduce((acc, it) => acc + Number((it && it.quantity) ?? 1), 0);
  const explicitWashCount = primary.washCount ?? primary.config?.washCount ?? null;
  const resolvedWashCount = explicitWashCount !== null && explicitWashCount !== undefined
    ? Number(explicitWashCount)
    : catalogueService.resolveActualWashCount({
        items: primary.items || primary.entitlements || [],
        serviceCategory: primary.category || (primary.assetType === 'vehicle' && !packageVersion ? 'car_wash' : null)
      });
  if (totalAddonUnits > 0 && resolvedWashCount !== null) {
    catalogueService.validateAddonCap({ totalAddonUnits, washCount: resolvedWashCount });
  }

  // Add-on pricing & applicability
  const addonLines = [];
  let addonsSubtotal = 0;
  for (const item of addons || []) {
    const av = item && item.version;
    const qty = Number((item && item.quantity) ?? 1);
    if (!av || av.status !== 'published') {
      throw createPricingError('Add-on is missing or not published', 400, 'ADDON_NOT_PUBLISHED');
    }
    if (!catalogueService.isAvailableInLocation(av, { cityId, zoneId })) {
      throw createPricingError(`Add-on ${av.entityCode} is not available in this city/zone`, 403, 'ADDON_CITY_UNAVAILABLE');
    }
    if (Array.isArray(av.applicablePackageCodes) && av.applicablePackageCodes.length > 0 && packageVersion) {
      if (!av.applicablePackageCodes.includes(packageVersion.entityCode)) {
        throw createPricingError(`Add-on ${av.entityCode} is not applicable to package ${packageVersion.entityCode}`, 400, 'ADDON_NOT_APPLICABLE');
      }
    }
    if (Array.isArray(av.applicableServiceCodes) && av.applicableServiceCodes.length > 0 && serviceVersion) {
      if (!av.applicableServiceCodes.includes(serviceVersion.entityCode)) {
        throw createPricingError(`Add-on ${av.entityCode} is not applicable to service ${serviceVersion.entityCode}`, 400, 'ADDON_NOT_APPLICABLE');
      }
    }
    if (!Number.isInteger(qty) || qty < (av.minQty || 1) || qty > (av.maxQty || 10)) {
      throw createPricingError(`Add-on ${av.entityCode} quantity ${qty} is outside allowed bounds`, 400, 'INVALID_ADDON_QUANTITY');
    }
    const unitPrice = resolveSegmentOrCityBasePrice(av, { cityId, vehicleSegment });
    const lineTotal = round2(unitPrice * qty);
    addonsSubtotal = round2(addonsSubtotal + lineTotal);
    addonLines.push({
      addonCode: av.entityCode,
      versionId: av.id,
      quantity: qty,
      unitPrice,
      lineTotal
    });
  }

  let subtotal = round2(baseAmount + addonsSubtotal);

  // Controlled manual override (superadmin only)
  let overrideApplied = null;
  if (manualOverride && manualOverride.amount !== undefined && manualOverride.amount !== null) {
    if (!actorScope || !actorScope.isSuperadmin) {
      throw createPricingError('Manual price overrides require superadmin authorization', 403, 'PRICE_OVERRIDE_FORBIDDEN');
    }
    const overrideVal = round2(manualOverride.amount);
    if (overrideVal < 0) {
      throw createPricingError('Manual override amount cannot be negative', 400, 'INVALID_OVERRIDE_AMOUNT');
    }
    overrideApplied = { originalSubtotal: subtotal, overriddenSubtotal: overrideVal, reason: manualOverride.reason || null };
    subtotal = overrideVal;
  }

  // Coupon discount (D-11: single coupon, capped)
  let discountAmount = 0;
  if (coupon && coupon.isActive !== false) {
    if (coupon.type === 'percentage') {
      discountAmount = round2(subtotal * (Number(coupon.value || 0) / 100));
    } else {
      discountAmount = round2(Number(coupon.value || 0));
    }
    if (coupon.maxDiscount !== undefined && coupon.maxDiscount !== null) {
      discountAmount = Math.min(discountAmount, round2(coupon.maxDiscount));
    }
    discountAmount = Math.min(Math.max(0, discountAmount), subtotal);
  }

  const taxableSubtotal = round2(subtotal - discountAmount);

  // Separate recorded manual discount line (for renewals / superadmin billing adjustments)
  let manualDiscountLine = null;
  let postDiscountSubtotal = taxableSubtotal;
  if (manualDiscount && manualDiscount.amount !== undefined && manualDiscount.amount !== null) {
    const discAmt = round2(manualDiscount.amount);
    if (!Number.isFinite(discAmt) || discAmt < 0) {
      throw createPricingError('Manual discount amount must be non-negative', 400, 'INVALID_DISCOUNT_AMOUNT');
    }
    const reason = String(manualDiscount.reason || '').trim();
    if (!reason) {
      throw createPricingError('Manual discount requires an audit reason', 400, 'DISCOUNT_REASON_REQUIRED');
    }
    if (!actorScope || !actorScope.isSuperadmin) {
      throw createPricingError('Manual discount requires superadmin authorization', 403, 'DISCOUNT_FORBIDDEN');
    }
    const applied = Math.min(discAmt, taxableSubtotal);
    postDiscountSubtotal = round2(taxableSubtotal - applied);
    manualDiscountLine = {
      amount: applied,
      reason,
      approver: actorScope.username || actorScope.actorId || 'admin',
      approverRole: actorScope.role || 'superadmin'
    };
  }

  const taxRatePct = Math.max(0, Number((taxPolicy && taxPolicy.ratePct) || 0));
  const taxMode = (taxPolicy && taxPolicy.mode) || 'exclusive';

  let taxAmount = 0;
  let totalAmount = postDiscountSubtotal;
  if (taxRatePct > 0) {
    if (taxMode === 'inclusive') {
      taxAmount = round2(postDiscountSubtotal - (postDiscountSubtotal / (1 + taxRatePct / 100)));
      totalAmount = postDiscountSubtotal;
    } else {
      taxAmount = round2(postDiscountSubtotal * (taxRatePct / 100));
      totalAmount = round2(postDiscountSubtotal + taxAmount);
    }
  }

  const taxDisplayMode = primary.taxDisplayMode || primary.tax_display_mode || 'exclusive';
  const breakdown = {
    catalogueEntityCode: primary.entityCode,
    catalogueVersionId: primary.id,
    catalogueVersionNumber: primary.versionNumber,
    ratePolicy: 'renewal_uses_current_published_with_manual_discount',
    cityId: cityId || null,
    vehicleSegment: primary.assetType === 'solar' ? null : vehicleSegment,
    panelCount: primary.assetType === 'solar' ? panelCount : null,
    solarMeta,
    baseAmount,
    addonLines,
    addonsSubtotal,
    overrideApplied,
    discountAmount,
    manualDiscount: manualDiscountLine,
    taxableSubtotal: postDiscountSubtotal,
    taxRatePct,
    taxMode,
    taxDisplayMode,
    taxAmount,
    totalAmount
  };

  const pricingHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(breakdown))
    .digest('hex');

  return { ...breakdown, pricingHash };
}

module.exports = {
  createPricingError,
  calculateSolarPrice,
  calculateSolarPlanPrice,
  calculateQuote
};
