/**
 * Canonical Customer Onboarding Orchestration Service
 *
 * Coordinates existing canonical services without creating any parallel
 * booking, package, contract, billing, or scheduling engine:
 *   - Profile, locations, vehicles, solar installations -> adminService.saveCustomer (profileOnly)
 *   - One-time car wash / detailing / one-time solar  -> bookingLifecycleService.createAtomicOneTimeBooking
 *   - Packages, DCC subscriptions, recurring car wash -> bookingLifecycleService.createBooking
 *   - Solar AMC packages (published solar version)    -> pricingService + solar_quotes + solarContractLifecycleService
 *
 * Provides:
 *   - Idempotent submission keyed by onboardingKey + deterministic per-item keys
 *   - Explicit per-item persisted results (never swallows failures, never fabricates references)
 *   - Safe partial-success recovery via onboardItemsForExistingCustomer (retries failed items only)
 */
'use strict';

const crypto = require('crypto');
const defaultDb = require('../db/index');
const defaultRepos = require('../db/repositories/index');
const defaultAdminService = require('./adminService');
const defaultBookingLifecycleService = require('./bookingLifecycleService');
const defaultPricingService = require('./pricingService');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');
const { createSolarContractLifecycleService } = require('./solarContractLifecycleService');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');
const { normalizeIndianMobile, isValidIndianMobile } = require('../utils/phoneUtils');

function createOnboardingError(message, statusCode = 400, code = 'ONBOARDING_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function normalizeDomainFromCategory(rawCat, serviceCategoryId = null) {
  const s = String(rawCat || serviceCategoryId || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'dcc' || s === 'daily_cleaning' || s === 'daily_car_cleaning') return 'dcc';
  if (s === 'car_wash' || s === 'car_washing') return 'car_wash';
  if (s === 'detailing' || s === 'car_detailing' || s === 'interior_detailing' || s === 'exterior_detailing') return 'detailing';
  if (s === 'solar' || s === 'solar_cleaning' || s === 'solar_panel_cleaning') return 'solar';
  return null;
}

function sanitizeOnboardingKey(rawKey) {
  const cleaned = String(rawKey || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 96);
  if (cleaned) return cleaned;
  return `onb-${crypto.randomUUID()}`;
}

function buildItemIdempotencyKey(onboardingKey, item, index) {
  const rawItemKey = String(item.itemKey || `${item.kind || 'item'}:${item.serviceId || item.packageId || index}:${index}`)
    .replace(/[^a-zA-Z0-9._:-]/g, '')
    .slice(0, 64);
  return `onb:${onboardingKey}:${rawItemKey}`;
}

function toIsoYmd(val, fallback = null) {
  if (!val) return fallback;
  if (val instanceof Date) return operationalCalendarService.formatIstDate(val);
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? fallback : operationalCalendarService.formatIstDate(d);
}

function formatBookingRef(booking) {
  if (!booking) return null;
  if (booking.booking_code) return String(booking.booking_code);
  const idStr = String(booking.id || '');
  return idStr ? `BK-${idStr.slice(0, 8).toUpperCase()}` : null;
}

function resolveAssetForItem(item, { vehicles = [], solars = [], locations = [], fallbackLocationId = null }) {
  const isSolar = item.assetType === 'solar' || item.domain === 'solar';
  let locationId = item.locationId || fallbackLocationId || null;

  if (isSolar) {
    let solar = null;
    if (item.solarId) {
      solar = solars.find((s) => String(s.id) === String(item.solarId)) || null;
    }
    if (!solar && item.solarSiteLabel) {
      const targetLabel = String(item.solarSiteLabel).trim().toLowerCase();
      solar = solars.find((s) => String(s.site_label || '').trim().toLowerCase() === targetLabel) || null;
    }
    if (!solar && Number.isInteger(item.solarIdx) && solars[item.solarIdx]) {
      solar = solars[item.solarIdx];
    }
    if (!solar && solars.length === 1) {
      solar = solars[0];
    }
    if (solar) {
      locationId = locationId || solar.location_id || null;
      return {
        assetType: 'solar',
        assetId: solar.id,
        assetLabel: solar.site_label
          ? `${solar.site_label} (${solar.panel_count} panels)`
          : `Solar (${solar.panel_count} panels)`,
        solar,
        vehicle: null,
        locationId: locationId || (locations[0]?.id || null),
      };
    }
    return {
      assetType: 'solar',
      assetId: null,
      assetLabel: null,
      solar: null,
      vehicle: null,
      locationId: locationId || (locations[0]?.id || null),
    };
  }

  let vehicle = null;
  if (item.vehicleId) {
    vehicle = vehicles.find((v) => String(v.id) === String(item.vehicleId)) || null;
  }
  if (!vehicle && item.vehicleRegistrationNo) {
    const cleanReg = String(item.vehicleRegistrationNo).replace(/\s+/g, '').toUpperCase();
    vehicle = vehicles.find(
      (v) => String(v.registration_no || '').replace(/\s+/g, '').toUpperCase() === cleanReg
    ) || null;
  }
  if (!vehicle && Number.isInteger(item.vehicleIdx) && vehicles[item.vehicleIdx]) {
    vehicle = vehicles[item.vehicleIdx];
  }
  if (!vehicle && vehicles.length === 1) {
    vehicle = vehicles[0];
  }
  if (vehicle) {
    locationId = locationId || vehicle.location_id || null;
    return {
      assetType: 'vehicle',
      assetId: vehicle.id,
      assetLabel: vehicle.registration_no || 'Plate Pending',
      vehicle,
      solar: null,
      locationId: locationId || (locations[0]?.id || null),
    };
  }
  return {
    assetType: 'vehicle',
    assetId: null,
    assetLabel: null,
    vehicle: null,
    solar: null,
    locationId: locationId || (locations[0]?.id || null),
  };
}

function buildOperationNotes(item = {}) {
  const parts = [];
  if (item.notes && String(item.notes).trim()) parts.push(String(item.notes).trim());
  if (item.preferredTimeWindow && String(item.preferredTimeWindow).trim()) {
    parts.push(`Preferred Window: ${String(item.preferredTimeWindow).trim()}`);
  }
  if (item.rooftopAccess && String(item.rooftopAccess).trim()) {
    parts.push(`Rooftop Access: ${String(item.rooftopAccess).trim()}`);
  }
  if (item.waterAvailability && String(item.waterAvailability).trim()) {
    parts.push(`Water: ${String(item.waterAvailability).trim()}`);
  }
  if (item.dccSchedule && String(item.dccSchedule).trim() && item.domain === 'dcc') {
    parts.push(`DCC Schedule: ${String(item.dccSchedule).trim()}`);
  }
  if (item.preferredRouteName && String(item.preferredRouteName).trim() && item.domain === 'dcc') {
    parts.push(`Preferred Route: ${String(item.preferredRouteName).trim()}`);
  }
  return parts.length > 0 ? parts.join(' | ') : null;
}

/**
 * Executes a single confirmed onboarding item (service or package) via canonical services.
 */
async function executeOnboardingItem({
  item,
  index,
  onboardingKey,
  customer,
  vehicles,
  solars,
  locations,
  actor,
  scope,
  deps = {},
}) {
  const database = deps.db || defaultDb;
  const r = deps.repos || defaultRepos;
  const bookingLifecycle = deps.bookingLifecycleService || defaultBookingLifecycleService;
  const pricingSvc = deps.pricingService || defaultPricingService;
  const solarLifecycle = deps.solarContractLifecycleService || createSolarContractLifecycleService({ db: database });
  const catPg = deps.catPg || createCatalogueEntitlementsPgRepo({ db: database });

  const kind = item.kind === 'package' || item.packageId ? 'package' : 'service';
  const itemKey = String(item.itemKey || `${kind}:${item.packageId || item.serviceId || index}:${index}`);
  const idempotencyKey = buildItemIdempotencyKey(onboardingKey, item, index);

  const baseResult = {
    itemKey,
    idempotencyKey,
    kind,
    serviceId: item.serviceId || null,
    packageId: item.packageId || null,
    label: item.label || (kind === 'package' ? 'Package' : 'Service'),
    domain: item.domain || null,
    status: 'failed',
    entityType: null,
    entityId: null,
    reference: null,
    serviceJobId: null,
    workOccurrenceIds: [],
    assetType: null,
    assetId: null,
    assetLabel: null,
    locationId: null,
    scheduledDate: item.scheduledDate || item.startDate || null,
    scheduledTime: item.scheduledTime || null,
    schedulingStatus: 'pending_scheduling',
    assignedStaffId: item.assignedStaffId || item.assignedDccStaffId || null,
    assignmentStatus: (item.assignedStaffId || item.assignedDccStaffId) ? 'assigned' : 'pending_assignment',
    totalAmount: null,
    financialStatus: 'unpaid',
    idempotentReplay: false,
    error: null,
    errorCode: null,
    retryable: true,
  };

  try {
    let pkg = null;
    let svc = null;
    if (kind === 'package') {
      if (!item.packageId) throw createOnboardingError('packageId is required for package selection.', 400, 'PACKAGE_ID_REQUIRED');
      pkg = await r.catalog.findPackageById(item.packageId);
      if (!pkg) throw createOnboardingError('Selected package was not found in catalogue.', 404, 'PACKAGE_NOT_FOUND');
      if (pkg.is_active === false || pkg.archived_at) {
        throw createOnboardingError(`Package '${pkg.name}' is inactive or archived.`, 409, 'PACKAGE_INACTIVE');
      }
      baseResult.label = pkg.name || baseResult.label;
    } else {
      if (!item.serviceId) throw createOnboardingError('serviceId is required for service selection.', 400, 'SERVICE_ID_REQUIRED');
      svc = await r.catalog.findServiceById(item.serviceId);
      if (!svc) throw createOnboardingError('Selected service was not found in catalogue.', 404, 'SERVICE_NOT_FOUND');
      if (svc.is_active === false || svc.archived_at) {
        throw createOnboardingError(`Service '${svc.name}' is inactive or archived.`, 409, 'SERVICE_INACTIVE');
      }
      baseResult.label = svc.name || baseResult.label;
    }

    // Resolve canonical domain
    const itemDomains = new Set();
    if (svc) {
      const d = normalizeDomainFromCategory(svc.category, svc.service_category_id);
      if (d) itemDomains.add(d);
    } else if (pkg) {
      for (const pi of (pkg.items || [])) {
        const d = normalizeDomainFromCategory(pi.service_category || pi.category, pi.service_category_id);
        if (d) itemDomains.add(d);
      }
      if (pkg.includes_dcc) itemDomains.add('dcc');
      if (pkg.includes_solar) itemDomains.add('solar');
      const pkgCat = normalizeDomainFromCategory(pkg.category, null);
      if (pkgCat) itemDomains.add(pkgCat);
    }
    const isSolarOnly = itemDomains.has('solar') && !itemDomains.has('dcc') && !itemDomains.has('car_wash') && !itemDomains.has('detailing');
    const hasDcc = itemDomains.has('dcc');
    const resolvedDomain = isSolarOnly
      ? 'solar'
      : hasDcc
        ? 'dcc'
        : itemDomains.has('detailing')
          ? 'detailing'
          : itemDomains.has('car_wash')
            ? 'car_wash'
            : (item.domain || null);
    baseResult.domain = resolvedDomain;

    const primaryLoc = locations.find((l) => l.is_primary) || locations[0] || null;
    const assetResolved = resolveAssetForItem(
      { ...item, assetType: isSolarOnly ? 'solar' : 'vehicle', domain: resolvedDomain },
      { vehicles, solars, locations, fallbackLocationId: primaryLoc?.id || null }
    );
    baseResult.assetType = assetResolved.assetType;
    baseResult.assetId = assetResolved.assetId;
    baseResult.assetLabel = assetResolved.assetLabel;
    baseResult.locationId = assetResolved.locationId;

    if (!assetResolved.locationId) {
      throw createOnboardingError('A valid service location is required before booking this item.', 400, 'LOCATION_REQUIRED');
    }
    if (isSolarOnly && !assetResolved.solar) {
      throw createOnboardingError(
        solars.length > 1
          ? 'Multiple solar installations exist; please select which solar installation this service applies to.'
          : 'A solar installation with valid panel count is required for solar services.',
        400,
        'SOLAR_ASSET_REQUIRED'
      );
    }
    if (!isSolarOnly && !assetResolved.vehicle) {
      throw createOnboardingError(
        vehicles.length > 1
          ? 'Multiple vehicles exist; please select which vehicle this service applies to.'
          : 'A registered vehicle is required for car wash, detailing, or DCC services.',
        400,
        'VEHICLE_ASSET_REQUIRED'
      );
    }

    const opNotes = buildOperationNotes({ ...item, domain: resolvedDomain });
    const startDate = item.scheduledDate || item.startDate || operationalCalendarService.formatIstDate();
    const scheduledTime = item.scheduledTime ? String(item.scheduledTime).trim().slice(0, 5) : null;

    // ---------------------------------------------------------------------
    // CASE 1: One-time individual service (car_wash, detailing, or solar)
    // ---------------------------------------------------------------------
    const isOneTimeService = Boolean(
      svc &&
      resolvedDomain !== 'dcc' &&
      String(svc.service_model || '').toLowerCase() !== 'recurring'
    );

    if (isOneTimeService) {
      const assignedStaffId = item.assignedStaffId || null;
      const safeCheckout = item.checkout && typeof item.checkout === 'object'
        ? { ...item.checkout, billing: { ...(item.checkout.billing || {}), skipAutoStatutory: true } }
        : null;
      const out = await bookingLifecycle.createAtomicOneTimeBooking(
        {
          customerId: customer.id,
          serviceId: svc.id,
          vehicleId: isSolarOnly ? null : assetResolved.vehicle.id,
          solarId: isSolarOnly ? assetResolved.solar.id : null,
          locationId: assetResolved.locationId,
          scheduledDate: startDate,
          scheduledTime: scheduledTime || null,
          staffId: assignedStaffId || null,
          notes: opNotes,
          checkout: safeCheckout,
          idempotencyKey,
        },
        { actor, scope, idempotencyKey }
      );
      const bk = out.booking;
      const job = out.job || null;
      const effStaffId = job?.assigned_staff_id || assignedStaffId || null;
      const isTimed = Boolean(job?.scheduled_time || scheduledTime);
      return {
        ...baseResult,
        status: 'created',
        entityType: 'booking',
        entityId: bk?.id || null,
        reference: formatBookingRef(bk),
        serviceJobId: job?.id || null,
        scheduledDate: toIsoYmd(job?.scheduled_date || bk?.start_date, startDate),
        scheduledTime: job?.scheduled_time ? String(job.scheduled_time).slice(0, 5) : scheduledTime,
        schedulingStatus: isTimed ? 'scheduled' : 'pending_scheduling',
        assignedStaffId: effStaffId,
        assignmentStatus: effStaffId ? 'assigned' : 'pending_assignment',
        totalAmount: out.settlement ? out.settlement.finalAmount : (bk?.total_amount != null ? Number(bk.total_amount) : null),
        financialStatus: out.settlement ? out.settlement.paymentStatus : (bk?.payment_status || 'unpaid'),
        settlement: out.settlement || null,
        idempotentReplay: Boolean(out.idempotentReplay),
        error: null,
        errorCode: null,
        retryable: false,
      };
    }

    // ---------------------------------------------------------------------
    // CASE 2: Solar AMC / Solar Package with published package_version + slabs
    // ---------------------------------------------------------------------
    if (pkg && isSolarOnly) {
      const pvRes = await database.query(
        `SELECT pv.*,
                (SELECT count(*)::int FROM public.solar_plan_slabs s WHERE s.package_version_id = pv.id AND s.is_active = TRUE) AS slab_count
         FROM public.package_versions pv
         WHERE pv.package_id = $1 AND pv.status = 'published'
         ORDER BY pv.version_number DESC
         LIMIT 1`,
        [pkg.id]
      );
      const pubVer = pvRes.rows[0] || null;
      const planCfg = pubVer?.pricing_json?.planConfig || {};
      const isAmcPackage = Number(pkg.validity_days || planCfg.validity_days || 0) >= 90 ||
        (planCfg.plan_type && planCfg.plan_type !== 'one_time');

      // Use canonical Solar AMC quote -> contract -> activate workflow for AMC packages with published slabs
      if (pubVer && Number(pubVer.slab_count || 0) > 0 && isAmcPackage) {
        // Idempotent replay check: reuse existing contract created with this onboarding idempotency key
        const existingContractRes = await database.query(
          `SELECT * FROM public.contracts WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if (existingContractRes.rows[0]) {
          const exContract = existingContractRes.rows[0];
          const exVisits = await database.query(
            `SELECT id FROM public.work_occurrences WHERE contract_id = $1 ORDER BY contract_visit_number ASC`,
            [exContract.id]
          );
          return {
            ...baseResult,
            status: 'created',
            entityType: 'contract',
            entityId: exContract.id,
            reference: exContract.contract_number || `CNT-${String(exContract.id).slice(0, 8).toUpperCase()}`,
            workOccurrenceIds: exVisits.rows.map((v) => v.id),
            scheduledDate: toIsoYmd(exContract.start_date, startDate),
            schedulingStatus: 'visits_scheduled',
            assignedStaffId: exContract.assigned_staff_id || null,
            assignmentStatus: exContract.assigned_staff_id ? 'assigned' : 'pending_assignment',
            totalAmount: exContract.commercial_snapshot?.totalAmount != null ? Number(exContract.commercial_snapshot.totalAmount) : null,
            financialStatus: 'unpaid',
            idempotentReplay: true,
            error: null,
            errorCode: null,
            retryable: false,
          };
        }

        const loaded = await catPg.loadQuoteCatalogueEntities({ packageVersionId: pubVer.id, addons: [] });
        const slabsRes = await database.query(
          `SELECT * FROM public.solar_plan_slabs WHERE package_version_id = $1 AND is_active = TRUE ORDER BY min_panels ASC`,
          [pubVer.id]
        );
        const visitCount = Number(item.visitCount || planCfg.visits_count || (pkg.items?.[0]?.quantity) || 1);
        const serviceFrequency = item.solarFrequency || planCfg.schedule_config?.interval || (visitCount >= 4 ? 'quarterly' : visitCount === 2 ? 'semi_annual' : 'one_time');
        const quote = pricingSvc.calculateQuote({
          packageVersion: loaded.packageVersion,
          solarTiers: loaded.solarTiers || [],
          solarSlabs: slabsRes.rows,
          planConfig: planCfg,
          customerId: customer.id,
          solarInstallationId: assetResolved.solar.id,
          businessUnitId: customer.business_unit_id || null,
          cityId: assetResolved.solar.city_id || customer.city_id || null,
          zoneId: assetResolved.solar.zone_id || customer.zone_id || null,
          panelCount: Number(assetResolved.solar.panel_count),
          visitCount,
          actorScope: scope,
          solarPolicy: { mode: 'single_slab', isAmc: true, visitCount },
        });
        if (quote?.solarMeta?.requiresNegotiatedQuote) {
          throw createOnboardingError(
            `Solar site has ${assetResolved.solar.panel_count} panels which requires a negotiated quote / site survey before activating ${pkg.name}.`,
            409,
            'NEGOTIATED_QUOTE_REQUIRED'
          );
        }
        const quoteNumber = `SQ-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        const savedQuoteRes = await database.query(
          `INSERT INTO public.solar_quotes (
             quote_number, customer_id, solar_installation_id, business_unit_id, city_id, zone_id,
             package_version_id, service_version_id, panel_count_snapshot, pricing_model,
             slab_calculation_method, visit_count, base_amount, addons_subtotal, discount_amount,
             taxable_subtotal, tax_rate_pct, tax_amount, total_amount, pricing_hash,
             quote_snapshot, status, created_by
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, NULL, $8, $9,
             $10, $11, $12, $13, $14,
             $15, $16, $17, $18, $19,
             $20::jsonb, 'quoted', $21
           ) RETURNING *`,
          [
            quoteNumber,
            customer.id,
            assetResolved.solar.id,
            customer.business_unit_id || null,
            assetResolved.solar.city_id || customer.city_id || null,
            assetResolved.solar.zone_id || customer.zone_id || null,
            pubVer.id,
            Number(assetResolved.solar.panel_count),
            quote.pricingModel || 'per_visit_panel',
            quote.slabCalculationMethod || 'single_slab',
            Number(quote.visitCount || visitCount),
            Number(quote.baseAmount || 0),
            Number(quote.addonsSubtotal || 0),
            Number(quote.discountAmount || 0),
            Number(quote.taxableSubtotal || 0),
            Number(quote.taxRatePct || 0),
            Number(quote.taxAmount || 0),
            Number(quote.totalAmount || 0),
            quote.pricingHash,
            JSON.stringify(quote),
            actor,
          ]
        );
        const savedQuote = savedQuoteRes.rows[0];
        const contractOut = await solarLifecycle.createContractFromQuote({
          quoteId: savedQuote.id,
          startDate,
          serviceFrequency,
          billingModel: 'advance',
          idempotencyKey,
          actor,
        });
        const contractId = contractOut.contract.id;
        // Preserve preferred solar staff if provided
        if (item.assignedStaffId) {
          await database.query(
            `UPDATE public.contracts SET assigned_staff_id = $2, updated_by = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [contractId, item.assignedStaffId, actor]
          ).catch(() => {});
        }
        const safeSolarCheckout = item.checkout && typeof item.checkout === 'object'
          ? { ...item.checkout, billing: { ...(item.checkout.billing || {}), skipAutoStatutory: true } }
          : null;
        const activated = await solarLifecycle.activateSolarContract({
          contractId,
          issueAdvanceInvoice: false, // Do not auto-issue GST invoice silently before owner/finance review
          checkout: safeSolarCheckout,
          scope,
          idempotencyKey,
          actor,
        });
        const visits = Array.isArray(activated.visits) ? activated.visits : [];
        return {
          ...baseResult,
          status: 'created',
          entityType: 'contract',
          entityId: contractId,
          reference: activated.contract?.contract_number || contractOut.contract?.contract_number || `CNT-${String(contractId).slice(0, 8).toUpperCase()}`,
          workOccurrenceIds: visits.map((v) => v.id),
          scheduledDate: startDate,
          schedulingStatus: visits.length > 0 ? 'visits_scheduled' : 'pending_scheduling',
          assignedStaffId: item.assignedStaffId || null,
          assignmentStatus: item.assignedStaffId ? 'assigned' : 'pending_assignment',
          totalAmount: activated.settlement ? activated.settlement.finalAmount : Number(quote.totalAmount || 0),
          financialStatus: activated.settlement ? activated.settlement.paymentStatus : 'unpaid',
          settlement: activated.settlement || null,
          idempotentReplay: Boolean(activated.idempotentReplay),
          error: null,
          errorCode: null,
          retryable: false,
        };
      }
    }

    // ---------------------------------------------------------------------
    // CASE 3: Vehicle package, DCC subscription, or one-time solar package
    // ---------------------------------------------------------------------
    const freq = hasDcc
      ? (item.dccSchedule === 'alternate' ? 'alternate' : 'daily')
      : (item.frequency || (pkg?.items?.[0]?.frequency) || (isSolarOnly ? 'one_time' : null));
    const safePkgCheckout = item.checkout && typeof item.checkout === 'object'
      ? { ...item.checkout, billing: { ...(item.checkout.billing || {}), skipAutoStatutory: true } }
      : null;
    const out = await bookingLifecycle.createBooking(
      {
        customerId: customer.id,
        assetType: isSolarOnly ? 'solar' : 'vehicle',
        vehicleId: isSolarOnly ? null : assetResolved.vehicle.id,
        solarId: isSolarOnly ? assetResolved.solar.id : null,
        locationId: assetResolved.locationId,
        packageId: pkg ? pkg.id : null,
        serviceId: !pkg && svc ? svc.id : null,
        frequency: freq,
        validityDays: Number(pkg?.validity_days || 30),
        assignedDccStaffId: hasDcc ? (item.assignedDccStaffId || item.assignedStaffId || null) : null,
        startDate,
        notes: opNotes,
        checkout: safePkgCheckout,
        idempotencyKey,
      },
      { actor, scope, idempotencyKey }
    );
    const bk = out.booking;
    const effDccStaff = bk?.assigned_dcc_staff_id || (hasDcc ? (item.assignedDccStaffId || item.assignedStaffId || null) : null);
    return {
      ...baseResult,
      status: 'created',
      entityType: 'booking',
      entityId: bk?.id || null,
      reference: formatBookingRef(bk),
      scheduledDate: toIsoYmd(bk?.start_date, startDate),
      schedulingStatus: hasDcc ? 'recurring_daily' : 'pending_scheduling',
      assignedStaffId: effDccStaff,
      assignmentStatus: effDccStaff ? 'assigned' : 'pending_assignment',
      totalAmount: out.settlement ? out.settlement.finalAmount : (bk?.total_amount != null ? Number(bk.total_amount) : null),
      financialStatus: out.settlement ? out.settlement.paymentStatus : (bk?.payment_status || 'unpaid'),
      settlement: out.settlement || null,
      idempotentReplay: Boolean(out.idempotentReplay),
      error: null,
      errorCode: null,
      retryable: false,
    };
  } catch (err) {
    return {
      ...baseResult,
      status: 'failed',
      error: err?.message || 'Failed to create service booking.',
      errorCode: err?.code || 'ITEM_CREATION_FAILED',
      retryable: err?.code !== 'NEGOTIATED_QUOTE_REQUIRED',
    };
  }
}

/**
 * Full customer onboarding orchestration:
 * Creates customer + locations + vehicles + solar installations (once per onboardingKey),
 * then creates every confirmed service/package item via canonical services.
 */
async function onboardCustomerWithServices(payload = {}, { actor = 'admin', scope = null, deps = {} } = {}) {
  const database = deps.db || defaultDb;
  const r = deps.repos || defaultRepos;
  const adminSvc = deps.adminService || defaultAdminService;

  const onboardingKey = sanitizeOnboardingKey(payload.onboardingKey);
  const custData = payload.customerData || {};
  const requestedItems = Array.isArray(payload.items) ? payload.items : [];
  const profileOnly = Boolean(payload.profileOnly || requestedItems.length === 0);

  const rawName = String(custData.customerName || custData.name || '').trim();
  if (!rawName) throw createOnboardingError('Customer name is required.', 400, 'VALIDATION_ERROR');
  const rawPhone = String(custData.customerNumber || custData.phone || '').trim();
  if (!rawPhone || !isValidIndianMobile(rawPhone)) {
    throw createOnboardingError('Please enter a valid 10-digit Indian mobile number.', 400, 'VALIDATION_ERROR');
  }
  const normPhone = normalizeIndianMobile(rawPhone);

  // Scoped defaults for non-superadmin actors
  if (scope && !scope.isSuperadmin) {
    if (!custData.businessUnitId && !custData.business_unit_id && scope.businessUnitIds?.size > 0) {
      custData.businessUnitId = Array.from(scope.businessUnitIds)[0];
    }
    if (scope.role === 'city_manager' && !custData.cityId && !custData.city_id && scope.cityIds?.size > 0) {
      custData.cityId = Array.from(scope.cityIds)[0];
    }
  }

  // Idempotent customer lookup when retrying with the same onboardingKey
  let customer = null;
  let customerCreated = false;
  let locations = [];
  let vehicles = [];
  let solars = [];

  if (payload.existingCustomerId) {
    customer = await r.customers.findById(payload.existingCustomerId);
    if (!customer) throw createOnboardingError('Existing customer not found for retry.', 404, 'CUSTOMER_NOT_FOUND');
    if (scope && !scope.isSuperadmin) {
      if (customer.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, customer.business_unit_id);
      if (customer.city_id && scope.role === 'city_manager') {
        orgScopeService.assertCityAccess(scope, customer.city_id, customer.business_unit_id || null);
      }
    }
    [locations, vehicles, solars] = await Promise.all([
      r.serviceLocations.findByCustomerId(customer.id),
      r.vehicles.findByCustomerId(customer.id),
      r.solarInstallations.findByCustomerId(customer.id),
    ]);
  } else {
    // Check if this onboardingKey already created a customer earlier (network timeout / double-click replay)
    const priorAudit = await database.query(
      `SELECT entity_id FROM public.audit_logs
       WHERE entity_type = 'customer'
         AND action = 'CUSTOMER_ONBOARDING_STARTED'
         AND after_state->>'onboardingKey' = $1
       ORDER BY created_at DESC LIMIT 1`,
      [onboardingKey]
    ).catch(() => ({ rows: [] }));
    const priorCustId = priorAudit.rows[0]?.entity_id || null;
    if (priorCustId) {
      customer = await r.customers.findById(priorCustId);
      if (customer) {
        [locations, vehicles, solars] = await Promise.all([
          r.serviceLocations.findByCustomerId(customer.id),
          r.vehicles.findByCustomerId(customer.id),
          r.solarInstallations.findByCustomerId(customer.id),
        ]);
      }
    }
  }

  if (!customer) {
    const saveRes = await adminSvc.saveCustomer(
      {
        ...custData,
        profileOnly: true,
        customerName: rawName,
        customerNumber: normPhone,
        solarInstallations: Array.isArray(payload.solarInstallations) ? payload.solarInstallations : (custData.solarInstallations || []),
      },
      actor,
      { scope }
    );
    if (!saveRes || saveRes.success === false) {
      throw createOnboardingError(
        saveRes?.error || 'Failed to create customer.',
        saveRes?.statusCode || 400,
        saveRes?.code || 'CUSTOMER_SAVE_FAILED'
      );
    }
    customerCreated = true;
    customer = saveRes.customer || (await r.customers.findById(saveRes.customerId));
    locations = saveRes.location ? [saveRes.location] : await r.serviceLocations.findByCustomerId(customer.id);
    vehicles = Array.isArray(saveRes.vehicles) ? saveRes.vehicles : await r.vehicles.findByCustomerId(customer.id);
    solars = Array.isArray(saveRes.solarInstallations) ? saveRes.solarInstallations : await r.solarInstallations.findByCustomerId(customer.id);

    await r.auditLogs.logChange({
      entityType: 'customer',
      entityId: customer.id,
      action: 'CUSTOMER_ONBOARDING_STARTED',
      changedBy: actor,
      afterState: {
        onboardingKey,
        customerCode: customer.customer_code,
        locationsCreated: locations.length,
        vehiclesCreated: vehicles.length,
        solarInstallationsCreated: solars.length,
        requestedItemsCount: profileOnly ? 0 : requestedItems.length,
      },
    }).catch(() => {});
  }

  const results = [];
  if (!profileOnly && requestedItems.length > 0) {
    for (let i = 0; i < requestedItems.length; i++) {
      const res = await executeOnboardingItem({
        item: requestedItems[i],
        index: i,
        onboardingKey,
        customer,
        vehicles,
        solars,
        locations,
        actor,
        scope,
        deps,
      });
      results.push(res);
    }
  }

  const createdCount = results.filter((x) => x.status === 'created').length;
  const failedCount = results.filter((x) => x.status === 'failed').length;
  const allSucceeded = failedCount === 0;
  const partialSuccess = !profileOnly && createdCount >= 0 && failedCount > 0;

  let consolidatedSettlement = null;
  if (payload.consolidatedCheckout && typeof payload.consolidatedCheckout === 'object' && createdCount > 0) {
    const bookingCheckoutService = deps.bookingCheckoutService || require('./bookingCheckoutService');
    try {
      const settleItems = results
        .filter((x) => x.status === 'created' && x.settlement?.billingDocument?.id && x.settlement?.billingDocument?.documentStatus === 'issued')
        .map((x) => ({
          bookingId: x.entityType === 'booking' ? x.entityId : null,
          contractId: x.entityType === 'contract' ? x.entityId : null,
          billingDocumentId: x.settlement.billingDocument.id,
          finalAmount: Number(x.settlement.finalAmount ?? x.totalAmount ?? 0),
        }));
      if (settleItems.length > 0) {
        consolidatedSettlement = await bookingCheckoutService.settleConsolidatedMultiItemCheckout({
          customer,
          businessUnitId: customer.business_unit_id || null,
          items: settleItems,
          checkoutInput: payload.consolidatedCheckout,
          actor,
          scope,
          idempotencyKey: onboardingKey,
          repos: r,
          db: database,
        });
      }
    } catch (settleErr) {
      consolidatedSettlement = {
        status: 'failed',
        error: settleErr?.message || 'Consolidated payment settlement failed; individual bookings/bills remain saved.',
        errorCode: settleErr?.code || 'CONSOLIDATED_SETTLEMENT_FAILED',
        payment: null,
        allocations: [],
      };
    }
  }

  if (results.length > 0) {
    await r.auditLogs.logChange({
      entityType: 'customer',
      entityId: customer.id,
      action: allSucceeded ? 'CUSTOMER_ONBOARDING_COMPLETED' : 'CUSTOMER_ONBOARDING_PARTIAL',
      changedBy: actor,
      afterState: {
        onboardingKey,
        totalItems: results.length,
        createdCount,
        failedCount,
        outcomes: results.map((x) => ({
          itemKey: x.itemKey,
          kind: x.kind,
          label: x.label,
          status: x.status,
          entityType: x.entityType,
          entityId: x.entityId,
          reference: x.reference,
          errorCode: x.errorCode,
        })),
      },
    }).catch(() => {});
  }

  return {
    success: true,
    onboardingKey,
    customerCreated,
    customerId: customer.id,
    customerCode: customer.customer_code,
    customer,
    locations,
    vehicles,
    solarInstallations: solars,
    profileOnly,
    results,
    consolidatedSettlement,
    summary: {
      totalItems: results.length,
      createdCount,
      failedCount,
      allSucceeded,
      partialSuccess,
    },
  };
}

/**
 * Retries ONLY failed/incomplete items for an already-created customer.
 * Never recreates the customer, locations, vehicles, or already-created bookings/contracts.
 */
async function onboardItemsForExistingCustomer(customerId, payload = {}, { actor = 'admin', scope = null, deps = {} } = {}) {
  const r = deps.repos || defaultRepos;
  const customer = await r.customers.findById(customerId);
  if (!customer) throw createOnboardingError('Customer not found.', 404, 'CUSTOMER_NOT_FOUND');
  if (scope && !scope.isSuperadmin) {
    if (customer.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, customer.business_unit_id);
    if (customer.city_id && scope.role === 'city_manager') {
      orgScopeService.assertCityAccess(scope, customer.city_id, customer.business_unit_id || null);
    }
  }
  const onboardingKey = sanitizeOnboardingKey(payload.onboardingKey);
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    throw createOnboardingError('At least one service or package item is required.', 400, 'ITEMS_REQUIRED');
  }
  const [locations, vehicles, solars] = await Promise.all([
    r.serviceLocations.findByCustomerId(customer.id),
    r.vehicles.findByCustomerId(customer.id),
    r.solarInstallations.findByCustomerId(customer.id),
  ]);

  const results = [];
  for (let i = 0; i < items.length; i++) {
    const res = await executeOnboardingItem({
      item: items[i],
      index: i,
      onboardingKey,
      customer,
      vehicles,
      solars,
      locations,
      actor,
      scope,
      deps,
    });
    results.push(res);
  }
  const createdCount = results.filter((x) => x.status === 'created').length;
  const failedCount = results.filter((x) => x.status === 'failed').length;

  await r.auditLogs.logChange({
    entityType: 'customer',
    entityId: customer.id,
    action: failedCount === 0 ? 'CUSTOMER_ONBOARDING_RETRY_COMPLETED' : 'CUSTOMER_ONBOARDING_PARTIAL',
    changedBy: actor,
    afterState: {
      onboardingKey,
      retriedItems: results.length,
      createdCount,
      failedCount,
      outcomes: results.map((x) => ({
        itemKey: x.itemKey,
        status: x.status,
        entityType: x.entityType,
        entityId: x.entityId,
        reference: x.reference,
        errorCode: x.errorCode,
      })),
    },
  }).catch(() => {});

  return {
    success: true,
    onboardingKey,
    customerId: customer.id,
    customerCode: customer.customer_code,
    customer,
    locations,
    vehicles,
    solarInstallations: solars,
    results,
    summary: {
      totalItems: results.length,
      createdCount,
      failedCount,
      allSucceeded: failedCount === 0,
      partialSuccess: failedCount > 0,
    },
  };
}

module.exports = {
  onboardCustomerWithServices,
  onboardItemsForExistingCustomer,
  executeOnboardingItem,
  resolveAssetForItem,
  buildItemIdempotencyKey,
};
