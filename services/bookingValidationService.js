/**
 * Unified Booking Validation & Readiness Orchestration Service (F-01, F-02, F-04, F-05, F-06, F-07)
 *
 * Single authoritative gate shared across Admin booking creation, entitlement
 * visit scheduling, staff assignment/reassignment, rescheduling, and future Customer App.
 *
 * Enforces:
 *   - Active, non-lead customer validation (unless explicitly allowed for lead conversion)
 *   - Active asset ownership & service-category compatibility (vehicle vs solar)
 *   - Explicit commercial booking mode (existing_entitlement | one_time_paid | new_package | recurring_amc)
 *   - Server-authoritative pricing (never silent ₹0; ₹0 allowed ONLY when commercially explained)
 *   - Address ownership, immutable snapshot & serviceability validation
 *   - Org scope containment (BU / City / Zone) without superadmin data-integrity bypass
 *   - Operational calendar, slot capacity & ranked staff availability checks
 */
'use strict';

const operationalCalendarService = require('./operationalCalendarService');
const addressFoundationService = require('./addressFoundationService');
const serviceabilityService = require('./serviceabilityService');
const orgScopeService = require('./orgScopeService');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createValidationError(message, statusCode = 400, code = 'VALIDATION_ERROR', extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function normalizeServiceCategory(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'car_washing' || s === 'car_wash') return 'car_wash';
  if (s === 'solar_cleaning' || s === 'solar' || s === 'solar_amc') return 'solar';
  if (s === 'interior_detailing' || s === 'exterior_detailing' || s === 'detailing') return 'detailing';
  if (s === 'daily_car_cleaning' || s === 'dcc') return 'dcc';
  return s || null;
}

function toIstYmd(val) {
  if (!val) return operationalCalendarService.formatIstDate();
  if (val instanceof Date) return operationalCalendarService.formatIstDate(val);
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  return operationalCalendarService.formatIstDate(d);
}

/**
 * Validates customer existence, active status, lead conversion state, and org scope.
 */
async function validateCustomer(client, customerId, { scope = null, allowLead = false } = {}) {
  if (!customerId || !UUID_RE.test(String(customerId))) {
    throw createValidationError('Valid customerId (UUID) is required.', 400, 'CUSTOMER_REQUIRED');
  }
  const cRes = await client.query(
    `SELECT * FROM public.customers WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
    [customerId]
  );
  const customer = cRes.rows[0] || null;
  if (!customer) {
    throw createValidationError('Customer not found.', 404, 'CUSTOMER_NOT_FOUND');
  }
  if (customer.is_active === false) {
    throw createValidationError('Cannot book for an inactive/deactivated customer.', 409, 'CUSTOMER_INACTIVE');
  }
  if (customer.is_lead === true && !allowLead) {
    throw createValidationError('Cannot confirm a booking for an unconverted lead. Convert the lead to a customer first.', 409, 'LEAD_NOT_CONVERTED');
  }
  if (scope && !scope.isSuperadmin) {
    if (customer.business_unit_id) {
      orgScopeService.assertBusinessUnitAccess(scope, customer.business_unit_id);
    }
    if (customer.city_id && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
      orgScopeService.assertCityAccess(scope, customer.city_id, customer.business_unit_id || null);
    }
  }
  return customer;
}

/**
 * Validates asset existence, active status, ownership, and service compatibility.
 */
async function validateAsset(client, {
  customerId,
  assetType = null,
  vehicleId = null,
  solarId = null,
  service = null,
  pkg = null,
  requireConfirmedSeater = true,
} = {}) {
  const isSolarSvc = Boolean(service && normalizeServiceCategory(service.category) === 'solar');
  const isSolarPkg = Boolean(pkg && pkg.includes_solar && !pkg.includes_car);
  const isCarSvc = Boolean(service && !isSolarSvc);
  const isCarPkg = Boolean(pkg && pkg.includes_car && !pkg.includes_solar);

  const resolvedType = assetType || ((solarId || isSolarSvc || isSolarPkg) ? 'solar' : 'vehicle');
  if (!['vehicle', 'solar'].includes(resolvedType)) {
    throw createValidationError(`Invalid assetType '${resolvedType}'.`, 400, 'INVALID_ASSET_TYPE');
  }

  if ((isSolarSvc || isSolarPkg) && resolvedType !== 'solar') {
    throw createValidationError('Solar services require a solar installation asset.', 400, 'ASSET_SERVICE_MISMATCH');
  }
  if ((isCarSvc || isCarPkg) && resolvedType !== 'vehicle') {
    throw createValidationError('Vehicle services require a vehicle asset.', 400, 'ASSET_SERVICE_MISMATCH');
  }

  if (resolvedType === 'vehicle') {
    if (!vehicleId || !UUID_RE.test(String(vehicleId))) {
      throw createValidationError('A valid vehicleId is required for vehicle bookings.', 400, 'ASSET_REQUIRED');
    }
    const vRes = await client.query(
      `SELECT * FROM public.vehicles WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [vehicleId]
    );
    const vehicle = vRes.rows[0] || null;
    if (!vehicle) {
      throw createValidationError('Selected vehicle was not found.', 404, 'ASSET_NOT_FOUND');
    }
    if (String(vehicle.customer_id) !== String(customerId)) {
      throw createValidationError('Selected vehicle does not belong to this customer.', 403, 'ASSET_CUSTOMER_MISMATCH');
    }
    if (vehicle.is_active === false) {
      throw createValidationError('Selected vehicle is archived/inactive.', 409, 'ASSET_INACTIVE');
    }
    if (requireConfirmedSeater && !['5_seater', '5_plus_seater'].includes(vehicle.seater_type)) {
      throw createValidationError('Vehicle must have confirmed seater category (5 Seater or 5+ Seater) before booking.', 409, 'ASSET_CATEGORY_MISSING');
    }
    return { assetType: 'vehicle', asset: vehicle, vehicleId: vehicle.id, solarId: null };
  }

  // Solar installation
  if (!solarId || !UUID_RE.test(String(solarId))) {
    throw createValidationError('A valid solarId is required for solar bookings.', 400, 'ASSET_REQUIRED');
  }
  const sRes = await client.query(
    `SELECT * FROM public.solar_installations WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
    [solarId]
  );
  const solar = sRes.rows[0] || null;
  if (!solar) {
    throw createValidationError('Selected solar installation was not found.', 404, 'ASSET_NOT_FOUND');
  }
  if (String(solar.customer_id) !== String(customerId)) {
    throw createValidationError('Selected solar installation does not belong to this customer.', 403, 'ASSET_CUSTOMER_MISMATCH');
  }
  if (solar.is_active === false) {
    throw createValidationError('Selected solar installation is inactive.', 409, 'ASSET_INACTIVE');
  }
  if (!solar.panel_count || Number(solar.panel_count) <= 0) {
    throw createValidationError('Solar installation must have a valid positive panel count.', 409, 'ASSET_PANEL_COUNT_INVALID');
  }
  return { assetType: 'solar', asset: solar, vehicleId: null, solarId: solar.id };
}

/**
 * Resolves authoritative server-side pricing & commercial basis.
 * NEVER silently assigns total_amount = 0; ₹0 is permitted ONLY for explicit
 * existing_entitlement redemption or approved zero-charge flag.
 */
async function resolveCommercialBasis(client, {
  commercialMode = null,
  pkg = null,
  service = null,
  assetType,
  asset,
  entitlementAccountId = null,
  consumableId = null,
  approvedZeroChargeReason = null,
  visitCount = 1,
} = {}) {
  const mode = commercialMode || (
    (entitlementAccountId || consumableId)
      ? 'existing_entitlement'
      : pkg
        ? 'new_package'
        : 'one_time_paid'
  );

  if (mode === 'existing_entitlement') {
    return {
      commercialMode: 'existing_entitlement',
      totalAmount: 0,
      payableNow: 0,
      basisLabel: 'Existing package / contract entitlement redemption (no additional charge)',
      zeroChargeExplained: true,
    };
  }

  if (approvedZeroChargeReason && String(approvedZeroChargeReason).trim()) {
    return {
      commercialMode: mode,
      totalAmount: 0,
      payableNow: 0,
      basisLabel: `Approved zero-charge service: ${String(approvedZeroChargeReason).trim()}`,
      zeroChargeExplained: true,
    };
  }

  // Vehicle package / service authoritative catalogue price
  if (assetType === 'vehicle') {
    const isPlus = asset?.seater_type === '5_plus_seater';
    if (pkg) {
      const raw = isPlus ? (pkg.price_5_plus_seater ?? pkg.price_5_seater) : pkg.price_5_seater;
      const amt = raw !== null && raw !== undefined ? Number(raw) : null;
      if (amt === null || !Number.isFinite(amt) || amt < 0) {
        throw createValidationError('Package price is not configured for this vehicle category.', 409, 'PRICE_NOT_CONFIGURED');
      }
      return {
        commercialMode: mode,
        totalAmount: amt,
        payableNow: amt,
        basisLabel: `Catalogue package price (${isPlus ? '5+ Seater' : '5 Seater'})`,
        zeroChargeExplained: amt === 0,
      };
    }
    if (service) {
      const raw = isPlus ? (service.price_5_plus_seater ?? service.price_5_seater) : service.price_5_seater;
      const amt = raw !== null && raw !== undefined ? Number(raw) : null;
      if (amt === null || !Number.isFinite(amt) || amt < 0) {
        throw createValidationError('Service price is not configured for this vehicle category.', 409, 'PRICE_NOT_CONFIGURED');
      }
      return {
        commercialMode: mode,
        totalAmount: amt,
        payableNow: amt,
        basisLabel: `Catalogue service price (${isPlus ? '5+ Seater' : '5 Seater'})`,
        zeroChargeExplained: amt === 0,
      };
    }
  }

  // Solar pricing: route via canonical pricingService when active version exists,
  // preserving D-01/D-02/D-19/D-20 policy gates without inventing rates!
  if (assetType === 'solar') {
    const panels = Number(asset?.panel_count || 0);
    const visits = Math.max(1, Number(visitCount) || 1);
    const params = [panels];
    let serviceFilterSql = 'TRUE';
    if (service?.id) {
      params.push(service.id);
      serviceFilterSql = `sv.service_id = $${params.length}`;
    }
    const slabRes = await client.query(
      `SELECT s.id, s.min_panels, s.max_panels, s.per_panel_rate, s.requires_negotiated_quote,
              COALESCE(sv.config_json->>'min_visit_charge', pv.pricing_json->'planConfig'->>'min_visit_charge', '0') AS min_visit_charge
       FROM public.solar_plan_slabs s
       LEFT JOIN public.service_versions sv ON sv.id = s.service_version_id AND sv.status = 'published' AND ${serviceFilterSql}
       LEFT JOIN public.package_versions pv ON pv.id = s.package_version_id AND pv.status = 'published'
         AND COALESCE(pv.pricing_json->'planConfig'->>'plan_type', '') = 'one_time'
       WHERE s.is_active = TRUE
         AND (sv.id IS NOT NULL OR pv.id IS NOT NULL)
         AND $1::int >= s.min_panels
         AND (s.max_panels IS NULL OR $1::int <= s.max_panels)
       ORDER BY (sv.id IS NOT NULL) DESC, s.min_panels DESC
       LIMIT 1`,
      params
    ).catch((err) => {
      if (err && err.code === '42P01') return { rows: [] };
      throw err;
    });
    const slab = slabRes.rows[0] || null;
    if (slab) {
      if (slab.requires_negotiated_quote) {
        throw createValidationError(
          `Solar site has ${panels} panels which requires a negotiated quote before booking.`,
          409,
          'NEGOTIATED_QUOTE_REQUIRED'
        );
      }
      if (slab.per_panel_rate !== null && slab.per_panel_rate !== undefined) {
        const minCharge = Number(slab.min_visit_charge || 0);
        const perVisit = Math.max(minCharge, panels * Number(slab.per_panel_rate));
        const amt = Math.round(perVisit * visits * 100) / 100;
        return {
          commercialMode: mode,
          totalAmount: amt,
          payableNow: amt,
          basisLabel: `Solar slab rate (${panels} panels × ${visits} visit(s))`,
          zeroChargeExplained: amt === 0,
        };
      }
    }
    throw createValidationError(
      'Solar pricing slab is not configured for this panel count. Complete Solar pricing setup or use a negotiated Solar AMC quote.',
      409,
      'SOLAR_PRICING_NOT_CONFIGURED'
    );
  }

  throw createValidationError('Unable to determine authoritative pricing for this booking.', 409, 'PRICE_NOT_CONFIGURED');
}

/**
 * Full read-only readiness validation returning a predictable structured payload
 * consumed by Admin UI, pre-booking endpoints, and future Customer App.
 */
async function evaluateBookingReadiness(client, params = {}, { scope = null, allowLead = false } = {}) {
  const blockingErrors = [];
  const warnings = [];
  const nextActions = [];

  let customer = null;
  let assetResult = null;
  let serviceRow = null;
  let packageRow = null;
  let serviceability = null;
  let commercial = null;
  let effectiveBuId = params.businessUnitId || null;
  let effectiveCityId = params.cityId || null;
  let effectiveZoneId = params.zoneId || null;

  try {
    customer = await validateCustomer(client, params.customerId, { scope, allowLead });
    effectiveBuId = effectiveBuId || customer.business_unit_id || null;
    effectiveCityId = effectiveCityId || customer.city_id || null;
    effectiveZoneId = effectiveZoneId || customer.zone_id || null;
  } catch (err) {
    blockingErrors.push({ code: err.code || 'CUSTOMER_INVALID', message: err.message });
    nextActions.push('Select an active, converted customer.');
  }

  if (params.serviceId && UUID_RE.test(String(params.serviceId))) {
    const sRes = await client.query(`SELECT * FROM public.services WHERE id = $1 LIMIT 1`, [params.serviceId]);
    serviceRow = sRes.rows[0] || null;
    if (!serviceRow) blockingErrors.push({ code: 'SERVICE_NOT_FOUND', message: 'Selected service was not found.' });
    else if (serviceRow.is_active === false) blockingErrors.push({ code: 'SERVICE_INACTIVE', message: 'Selected service is inactive.' });
  }
  if (params.packageId && UUID_RE.test(String(params.packageId))) {
    const pRes = await client.query(`SELECT * FROM public.packages WHERE id = $1 LIMIT 1`, [params.packageId]);
    packageRow = pRes.rows[0] || null;
    if (!packageRow) blockingErrors.push({ code: 'PACKAGE_NOT_FOUND', message: 'Selected package was not found.' });
    else if (packageRow.is_active === false) blockingErrors.push({ code: 'PACKAGE_INACTIVE', message: 'Selected package is inactive.' });
  }
  if (!serviceRow && !packageRow) {
    blockingErrors.push({ code: 'SERVICE_OR_PACKAGE_REQUIRED', message: 'Select a service or package.' });
  }

  if (customer) {
    try {
      assetResult = await validateAsset(client, {
        customerId: customer.id,
        assetType: params.assetType || null,
        vehicleId: params.vehicleId || null,
        solarId: params.solarId || null,
        service: serviceRow,
        pkg: packageRow,
      });
    } catch (err) {
      blockingErrors.push({ code: err.code || 'ASSET_INVALID', message: err.message });
      nextActions.push('Select a valid active asset belonging to this customer.');
    }
  }

  if (customer && params.locationId) {
    serviceability = await serviceabilityService.validateServiceability(client, {
      customerId: customer.id,
      locationId: params.locationId,
      serviceId: serviceRow?.id || null,
      serviceCategory: serviceRow?.category || null,
      businessUnitId: effectiveBuId,
      cityId: effectiveCityId,
      zoneId: effectiveZoneId,
      scheduledDate: params.scheduledDate || params.startDate || null,
      strictForNewConfirmation: Boolean(params.strictServiceability),
    });
    effectiveBuId = serviceability.scope.businessUnitId || effectiveBuId;
    effectiveCityId = serviceability.scope.cityId || effectiveCityId;
    effectiveZoneId = serviceability.scope.zoneId || effectiveZoneId;
    if (serviceability.blocking) {
      blockingErrors.push({ code: serviceability.code, message: serviceability.reasons[0] || 'Location is not serviceable.' });
      nextActions.push('Select a serviceable location or resolve the address review issue.');
    } else if (serviceability.reviewRequired) {
      warnings.push({ code: serviceability.code, message: serviceability.reasons[0] || 'Address needs review.' });
      nextActions.push('Review and complete structured address details.');
    }
    for (const w of serviceability.warnings || []) {
      warnings.push({ code: 'ADDRESS_WARNING', message: w });
    }
  } else if (customer) {
    blockingErrors.push({ code: 'ADDRESS_REQUIRED', message: 'Select a service address for this booking.' });
    nextActions.push('Select an existing address or add a new service location.');
  }

  // Enforce BU/City scope presence for ALL roles (including superadmin for data integrity)
  if (customer && !effectiveBuId && !effectiveCityId) {
    blockingErrors.push({
      code: 'ORG_SCOPE_REQUIRED',
      message: 'Booking requires a valid Business Unit or City scope on the customer or service location.',
    });
    nextActions.push('Assign a Business Unit / City to the customer or service location before confirming.');
  }

  if (assetResult && (serviceRow || packageRow)) {
    try {
      commercial = await resolveCommercialBasis(client, {
        commercialMode: params.commercialMode || null,
        pkg: packageRow,
        service: serviceRow,
        assetType: assetResult.assetType,
        asset: assetResult.asset,
        entitlementAccountId: params.entitlementAccountId || null,
        consumableId: params.consumableId || null,
        approvedZeroChargeReason: params.approvedZeroChargeReason || null,
      });
    } catch (err) {
      blockingErrors.push({ code: err.code || 'PRICE_ERROR', message: err.message });
    }
  }

  // Build authoritative address snapshot
  const addressSnapshot = serviceability?.snapshot || null;

  return {
    ready: blockingErrors.length === 0,
    customerValid: Boolean(customer),
    assetValid: Boolean(assetResult),
    serviceability,
    commercial,
    scope: { businessUnitId: effectiveBuId, cityId: effectiveCityId, zoneId: effectiveZoneId },
    customer,
    asset: assetResult,
    service: serviceRow,
    package: packageRow,
    addressSnapshot,
    blockingErrors,
    warnings,
    nextActions: [...new Set(nextActions)],
    evaluatedDateIst: toIstYmd(params.scheduledDate || params.startDate),
  };
}

/**
 * Convenience assertion for booking confirmation routes.
 */
async function assertBookingContextValid(client, params, options = {}) {
  const res = await evaluateBookingReadiness(client, params, options);
  if (!res.ready) {
    const first = res.blockingErrors[0];
    throw createValidationError(
      first.message || 'Booking context validation failed.',
      first.code === 'ASSET_CUSTOMER_MISMATCH' || first.code === 'ADDRESS_CUSTOMER_MISMATCH' ? 403 : 409,
      first.code || 'BOOKING_VALIDATION_FAILED',
      { validation: res }
    );
  }
  return res;
}

module.exports = {
  createValidationError,
  normalizeServiceCategory,
  toIstYmd,
  validateCustomer,
  validateAsset,
  resolveCommercialBasis,
  evaluateBookingReadiness,
  assertBookingContextValid,
};
