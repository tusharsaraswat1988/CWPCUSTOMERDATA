/**
 * Canonical Booking Lifecycle Service (B7-B1)
 *
 * Replaces dispatchPostApiAction('createBooking') and
 * dispatchPostApiAction('updateBooking') in server.js.
 */
'use strict';

const db = require('../db/index');
const repos = require('../db/repositories/index');
const bookingService = require('./bookingService');
const catalogueService = require('./catalogueService');
const routeService = require('./routeService');
const staffCapabilityService = require('./staffCapabilityService');
const realtimeEventService = require('./realtimeEventService');
const bookingCheckoutService = require('./bookingCheckoutService');
const cycleCalendar = require('./cycleCalendarService');

function createHttpError(message, statusCode = 400, code = 'VALIDATION_ERROR', extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function diffDaysYmd(startYmd, endYmd) {
  if (!startYmd || !endYmd) return null;
  const s = Date.parse(`${String(startYmd).slice(0, 10)}T00:00:00Z`);
  const e = Date.parse(`${String(endYmd).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return Math.round((e - s) / 86400000);
}

function addDaysYmd(ymd, days) {
  if (!ymd || !Number.isFinite(days)) return null;
  const ms = Date.parse(`${String(ymd).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + Math.round(days) * 86400000).toISOString().slice(0, 10);
}

function normalizeBookingPaymentStatus(val) {
  if (!val) return 'unpaid';
  const s = String(val).trim().toLowerCase();
  if (['paid', 'cash', 'upi', 'package_covered', 'completed'].includes(s)) return 'paid';
  if (['partial', 'partially_paid'].includes(s)) return 'partial';
  if (['refunded', 'refund_pending', 'overpaid', 'legacy_unverified'].includes(s)) return s;
  return 'unpaid';
}

function assertRecordScope(scope, record) {
  if (!scope || scope.isSuperadmin || !record) return;
  const buId = record.business_unit_id || record.businessUnitId || null;
  const cityId = record.city_id || record.cityId || null;
  if (scope.businessUnitIds?.size > 0 && (!buId || !scope.businessUnitIds.has(String(buId)))) {
    throw createHttpError('Forbidden: Record is outside your assigned organizational scope', 403, 'ORG_SCOPE_DENIED');
  }
  if (scope.role === 'city_manager' && (!cityId || !scope.cityIds.has(String(cityId)))) {
    throw createHttpError('Forbidden: Record is outside your assigned city scope', 403, 'ORG_SCOPE_DENIED');
  }
}

async function createBooking(payload = {}, { actor = 'admin', scope = null, idempotencyKey = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;
  const rtService = deps.routeService || routeService;

  if (!database.isConfigured()) {
    throw createHttpError('Database not configured', 503, 'PG_REQUIRED');
  }

  const customerId = payload.customerId || payload.customer_id;
  const cust = await r.customers.findById(customerId);
  if (!cust) {
    throw createHttpError('Customer not found', 404, 'NOT_FOUND');
  }
  if (cust.is_active === false || cust.deleted_at) {
    throw createHttpError('Cannot book for an inactive/deactivated customer', 409, 'CUSTOMER_INACTIVE');
  }
  if (cust.is_lead === true && !payload.allowLeadConversion) {
    throw createHttpError('Cannot confirm a booking for an unconverted lead. Convert the lead first.', 409, 'LEAD_NOT_CONVERTED');
  }
  assertRecordScope(scope, cust);

  const packageId = payload.packageId || payload.package_id || null;
  const serviceId = payload.serviceId || payload.service_id || null;
  const pkg = packageId ? await r.catalog.findPackageById(packageId) : null;
  const svc = serviceId ? await r.catalog.findServiceById(serviceId) : null;
  if (!pkg && !svc) {
    throw createHttpError('Either packageId or serviceId is required', 400, 'VALIDATION_ERROR');
  }

  const isSolarPkg = Boolean(pkg && pkg.includes_solar && !pkg.includes_car);
  const isSolarSvc = Boolean(svc && svc.category === 'solar');
  const assetType = payload.assetType || ((payload.solarId || payload.solar_id || isSolarPkg || isSolarSvc) ? 'solar' : 'vehicle');

  if (!['vehicle', 'solar'].includes(assetType)) {
    throw createHttpError('Invalid assetType', 400, 'VALIDATION_ERROR');
  }
  if ((isSolarPkg || isSolarSvc) && assetType !== 'solar') {
    throw createHttpError('Solar services require a solar installation', 400, 'VALIDATION_ERROR');
  }
  if (((svc && !isSolarSvc) || (pkg && pkg.includes_car && !pkg.includes_solar)) && assetType !== 'vehicle') {
    throw createHttpError('Car services require a vehicle', 400, 'VALIDATION_ERROR');
  }
  let asset = null;
  let locationId = payload.locationId || payload.location_id || null;
  if (assetType === 'vehicle') {
    const vehicleId = payload.vehicleId || payload.vehicle_id;
    asset = vehicleId ? await r.vehicles.findById(vehicleId) : null;
    if (!asset || String(asset.customer_id) !== String(cust.id)) {
      throw createHttpError('Valid vehicleId belonging to customer is required', 400, 'VALIDATION_ERROR');
    }
    if (!['5_seater', '5_plus_seater'].includes(asset.seater_type)) {
      throw createHttpError('Vehicle must have confirmed 5_seater or 5_plus_seater', 400, 'VALIDATION_ERROR');
    }
    locationId = locationId || asset.location_id;
  } else {
    const solarId = payload.solarId || payload.solar_id || null;
    asset = solarId ? await r.solarInstallations.findById(solarId) : null;
    if (!asset && !solarId && typeof r.solarInstallations.findByCustomerId === 'function') {
      const custSolars = await r.solarInstallations.findByCustomerId(cust.id).catch(() => []);
      asset = (custSolars || []).find((s) => s.is_active !== false && Number(s.panel_count) > 0) || null;
    }
    if (!asset || String(asset.customer_id) !== String(cust.id) || asset.panel_count <= 0) {
      throw createHttpError('Valid solarId with panel_count > 0 belonging to customer is required', 400, 'VALIDATION_ERROR');
    }
    locationId = locationId || asset.location_id;
  }

  if (!locationId) {
    throw createHttpError('Valid locationId belonging to customer is required', 400, 'VALIDATION_ERROR');
  }
  const locObj = await r.serviceLocations.findById(locationId);
  if (!locObj || String(locObj.customer_id) !== String(cust.id)) {
    throw createHttpError('locationId does not belong to customer', 400, 'VALIDATION_ERROR');
  }

  const items = pkg ? (pkg.items || []) : [{ service_id: svc.id, service_category: svc.category, quantity: 1, frequency: payload.frequency || null }];
  const itemCat = (it) => it && (it.service_category || it.category);
  const hasDcc = items.some((it) => itemCat(it) === 'dcc');
  const dccItem = items.find((it) => itemCat(it) === 'dcc');
  const rawFreq = payload.frequency || (dccItem && dccItem.frequency) || (items[0] && items[0].frequency) || null;
  const frequency = hasDcc ? ((dccItem?.frequency === 'alternate' || rawFreq === 'alternate') ? 'alternate' : 'daily') : (rawFreq === 'daily' || rawFreq === 'alternate' ? 'one_time' : rawFreq);

  let assignedDccStaffId = null;
  if (hasDcc) {
    const rawDccStaffId = payload.assignedDccStaffId || payload.assigned_dcc_staff_id || null;
    if (rawDccStaffId) {
      let dccStaff = await r.staff.findById(rawDccStaffId);
      if (!dccStaff) dccStaff = await r.staff.findByStaffCode(rawDccStaffId);
      if (!dccStaff || !dccStaff.is_active || !dccStaff.can_dcc) {
        throw createHttpError('Selected DCC staff must be active with can_dcc=true', 400, 'VALIDATION_ERROR');
      }
      assignedDccStaffId = dccStaff.id;
    }
  }

  const validityDays = pkg ? (pkg.validity_days || 30) : Number(payload.validityDays || 30);
  let baseAmount = 0;
  let resolvedSolarVisitCount = null;
  if (pkg) {
    if (assetType === 'vehicle' && pkg.price_5_seater !== null) {
      baseAmount = asset.seater_type === '5_plus_seater' ? Number(pkg.price_5_plus_seater) : Number(pkg.price_5_seater);
    } else {
      const solarItem = items.find((it) => itemCat(it) === 'solar');
      const solarFreq = (solarItem && solarItem.frequency) || frequency;
      const isAmc = Boolean(solarFreq && solarFreq !== 'one_time');
      const visitCount = r.catalog.resolveSolarVisitCount({
        frequency: solarFreq,
        quantity: solarItem && solarItem.quantity,
        validityDays
      });
      resolvedSolarVisitCount = visitCount;
      const quote = await r.catalog.calculateSolarQuote({ panelCount: asset.panel_count, isAmc, visitCount });
      if (quote) {
        baseAmount = Number(quote.totalAmount || 0);
      } else {
        const slabRes = await database.query(
          `SELECT s.min_panels, s.max_panels, s.per_panel_rate, s.requires_negotiated_quote,
                  COALESCE(pv.pricing_json->'planConfig'->>'min_visit_charge', '0') AS min_visit_charge
           FROM public.solar_plan_slabs s
           JOIN public.package_versions pv ON pv.id = s.package_version_id AND pv.package_id = $1 AND pv.status = 'published'
           WHERE s.is_active = TRUE
             AND $2::int >= s.min_panels
             AND (s.max_panels IS NULL OR $2::int <= s.max_panels)
           ORDER BY s.min_panels DESC
           LIMIT 1`,
          [pkg.id, Number(asset.panel_count)]
        ).catch(() => ({ rows: [] }));
        const ms = slabRes.rows[0] || null;
        if (ms) {
          if (ms.requires_negotiated_quote) {
            throw createHttpError(
              `Solar site has ${asset.panel_count} panels which requires a negotiated quote before booking.`,
              409,
              'NEGOTIATED_QUOTE_REQUIRED'
            );
          }
          const perVisit = Math.max(Number(ms.min_visit_charge || 0), Number(asset.panel_count) * Number(ms.per_panel_rate || 0));
          baseAmount = perVisit * Math.max(1, Number(visitCount || 1));
        }
      }
    }
  } else if (svc.category === 'solar') {
    const isAmc = Boolean(frequency && frequency !== 'one_time');
    const visitCount = r.catalog.resolveSolarVisitCount({
      frequency,
      quantity: payload.visitCount || payload.quantity,
      validityDays
    });
    resolvedSolarVisitCount = visitCount;
    const quote = await r.catalog.calculateSolarQuote({ panelCount: asset.panel_count, isAmc, visitCount });
    if (quote) {
      baseAmount = Number(quote.totalAmount || 0);
    } else {
      const slabRes = await database.query(
        `SELECT s.min_panels, s.max_panels, s.per_panel_rate, s.requires_negotiated_quote,
                COALESCE(sv.config_json->>'min_visit_charge', pv.pricing_json->'planConfig'->>'min_visit_charge', '0') AS min_visit_charge
         FROM public.solar_plan_slabs s
         LEFT JOIN public.service_versions sv ON sv.id = s.service_version_id AND sv.service_id = $1 AND sv.status = 'published'
         LEFT JOIN public.package_versions pv ON pv.id = s.package_version_id AND pv.status = 'published'
           AND COALESCE(pv.pricing_json->'planConfig'->>'plan_type', '') = 'one_time'
         WHERE s.is_active = TRUE
           AND (sv.id IS NOT NULL OR pv.id IS NOT NULL)
           AND $2::int >= s.min_panels
           AND (s.max_panels IS NULL OR $2::int <= s.max_panels)
         ORDER BY (sv.id IS NOT NULL) DESC, s.min_panels DESC
         LIMIT 1`,
        [svc.id, Number(asset.panel_count)]
      ).catch(() => ({ rows: [] }));
      const ms = slabRes.rows[0] || null;
      if (ms) {
        if (ms.requires_negotiated_quote) {
          throw createHttpError(
            `Solar site has ${asset.panel_count} panels which requires a negotiated quote before booking.`,
            409,
            'NEGOTIATED_QUOTE_REQUIRED'
          );
        }
        const perVisit = Math.max(Number(ms.min_visit_charge || 0), Number(asset.panel_count) * Number(ms.per_panel_rate || 0));
        baseAmount = perVisit * Math.max(1, Number(visitCount || 1));
      }
    }
  } else {
    baseAmount = asset.seater_type === '5_plus_seater'
      ? Number(svc.price_5_plus_seater ?? svc.price_5_seater ?? 800)
      : Number(svc.price_5_seater ?? 500);
  }

  const rawAddons = Array.isArray(payload.addons) ? payload.addons : [];
  let addonsTotal = 0;
  const resolvedAddons = [];
  for (const a of rawAddons) {
    const addonId = a.addonId || a.addon_id || a.id;
    const catalogAddon = addonId ? await r.catalog.findAddonById(addonId) : null;
    if (!catalogAddon) {
      throw createHttpError(`Invalid addonId '${addonId}'`, 400, 'VALIDATION_ERROR');
    }
    const qty = Math.max(1, Number(a.quantity || catalogAddon.default_quantity || 1));
    const unitPrice = Math.max(0, Number(catalogAddon.price ?? 0));
    addonsTotal += unitPrice * qty;
    resolvedAddons.push({ addonId: catalogAddon.id, quantity: qty, unitPrice });
  }

  if (resolvedAddons.length > 0) {
    const actualWashCount = catalogueService.resolveActualWashCount({
      items,
      serviceCategory: svc ? svc.category : null
    });
    const totalAddonUnits = resolvedAddons.reduce((acc, a) => acc + Number(a.quantity || 0), 0);
    if (actualWashCount !== null && totalAddonUnits > actualWashCount) {
      throw createHttpError(
        `Total add-on units (${totalAddonUnits}) cannot exceed actual wash count (${actualWashCount}). DCC daily cleans do not count as washes.`,
        400,
        'ADDON_CAP_EXCEEDED'
      );
    }
  }

  const nonDccCount = !pkg && svc && svc.category === 'solar' && resolvedSolarVisitCount
    ? resolvedSolarVisitCount
    : items
      .filter((it) => itemCat(it) !== 'dcc')
      .reduce((acc, it) => {
        if (itemCat(it) === 'solar') {
          return acc + r.catalog.resolveSolarVisitCount({
            frequency: it.frequency || frequency,
            quantity: it.quantity,
            validityDays
          });
        }
        return acc + Number(it.quantity || 1);
      }, 0);

  const startDate = payload.startDate || r.routes.getTodayIstDate();
  const [sy, sm, sd] = String(startDate).slice(0, 10).split('-').map(Number);
  const endDateObj = new Date(Date.UTC(sy, sm - 1, sd + validityDays));
  // Monthly DCC cycles use the exact anniversary boundary, not a fixed 30-day offset.
  const monthlyDcc = hasDcc && Boolean(pkg) && Number(validityDays)>=28 && Number(validityDays)<=31;
  const dccAutoRenew = monthlyDcc && payload.autoRenew !== false;
  const endDate = monthlyDcc ? cycleCalendar.computeCycleBounds(startDate,1).endDate : `${endDateObj.getUTCFullYear()}-${String(endDateObj.getUTCMonth() + 1).padStart(2, '0')}-${String(endDateObj.getUTCDate()).padStart(2, '0')}`;

  const effIdemKey = payload.idempotencyKey || idempotencyKey || null;
  const hasCheckoutPayload = Boolean(payload.checkout && typeof payload.checkout === 'object');
  const checkoutLineItems = (() => {
    const label = pkg ? pkg.name : (svc ? svc.name : 'Service Booking');
    const itemsList = [{
      itemName: label,
      description: label,
      quantity: 1,
      unitPrice: Number(baseAmount || 0),
    }];
    if (addonsTotal > 0) {
      itemsList.push({
        itemName: 'Service Add-ons',
        description: `Add-ons (${resolvedAddons.length} item${resolvedAddons.length === 1 ? '' : 's'})`,
        quantity: 1,
        unitPrice: Number(addonsTotal || 0),
      });
    }
    return itemsList;
  })();

  let booking;
  let settlement = null;
  if (hasCheckoutPayload) {
    const txRes = await database.withTransaction(async (client) => {
      const createdBooking = await r.bookings.createBooking({
        customerId: cust.id,
        packageId: pkg ? pkg.id : null,
        serviceId: svc ? svc.id : null,
        assetType,
        vehicleId: assetType === 'vehicle' ? asset.id : null,
        solarId: assetType === 'solar' ? asset.id : null,
        locationId,
        businessUnitId: cust.business_unit_id || null,
        assignedDccStaffId,
        autoRenew: dccAutoRenew,
      eligibleVehicleIds: Array.isArray(payload.eligibleVehicleIds) ? payload.eligibleVehicleIds : null,
        frequency,
        startDate,
        endDate,
        totalAmount: baseAmount + addonsTotal,
        paymentStatus: 'unpaid',
        totalCount: nonDccCount > 0 ? nonDccCount : 30,
        remainingCount: nonDccCount > 0 ? nonDccCount : 30,
        status: 'active',
        notes: payload.notes || null,
        actor,
        idempotencyKey: effIdemKey,
        pricingSnapshot: {
          source: 'booking_creation',
          baseAmount,
          addonsTotal,
          totalAmount: baseAmount + addonsTotal,
          packageId: pkg ? pkg.id : null,
          serviceId: svc ? svc.id : null,
          addons: resolvedAddons
        }
      }, resolvedAddons, client);

      let settledInfo = null;
      if (!createdBooking.idempotentReplay) {
        settledInfo = await bookingCheckoutService.settleBookingCheckoutInTransaction(client, {
          customer: cust,
          businessUnitId: cust.business_unit_id || null,
          cityId: locObj.city_id || cust.city_id || null,
          bookingId: createdBooking.id,
          contractId: createdBooking.contract_id || null,
          lineItems: checkoutLineItems,
          checkoutInput: payload.checkout,
          actor,
          scope,
          idempotencyKey: effIdemKey || createdBooking.id,
          repos: r,
          db: database,
        });
      }
      const freshBooking = settledInfo ? (await r.bookings.findById(createdBooking.id, client)) || createdBooking : createdBooking;
      return { booking: freshBooking, settlement: settledInfo };
    });
    booking = txRes.booking;
    settlement = txRes.settlement;
  } else {
    booking = await r.bookings.createBooking({
      customerId: cust.id,
      packageId: pkg ? pkg.id : null,
      serviceId: svc ? svc.id : null,
      assetType,
      vehicleId: assetType === 'vehicle' ? asset.id : null,
      solarId: assetType === 'solar' ? asset.id : null,
      locationId,
      businessUnitId: cust.business_unit_id || null,
      assignedDccStaffId,
      autoRenew: dccAutoRenew,
      eligibleVehicleIds: Array.isArray(payload.eligibleVehicleIds) ? payload.eligibleVehicleIds : null,
      frequency,
      startDate,
      endDate,
      totalAmount: baseAmount + addonsTotal,
      paymentStatus: 'unpaid',
      totalCount: nonDccCount > 0 ? nonDccCount : 30,
      remainingCount: nonDccCount > 0 ? nonDccCount : 30,
      status: 'active',
      notes: payload.notes || null,
      actor,
      idempotencyKey: effIdemKey,
      pricingSnapshot: {
        source: 'booking_creation',
        baseAmount,
        addonsTotal,
        totalAmount: baseAmount + addonsTotal,
        packageId: pkg ? pkg.id : null,
        serviceId: svc ? svc.id : null,
        addons: resolvedAddons
      }
    }, resolvedAddons);
  }

  if (!booking.idempotentReplay) {
    rtSvc.emitAdminNotification({
      category: 'new_booking',
      severity: 'info',
      title: 'New booking created',
      message: `New ${hasDcc ? 'DCC' : 'service'} booking created for customer ${cust.name || cust.customer_code || ''}.`,
      businessUnitId: booking.business_unit_id || null,
      targetRoles: ['superadmin', 'business_unit_admin', 'city_manager', 'supervisor'],
      dedupeKey: `new_booking:${booking.id}`,
      entityType: 'booking',
      entityId: booking.id
    });
  }
  if (!booking.idempotentReplay && assetType === 'vehicle' && hasDcc && assignedDccStaffId && asset && asset.id) {
    try {
      const existingStop = await r.routes.findActiveStopByVehicleId(asset.id);
      if (!existingStop) {
        const staffRoutesRes = await database.query(
          'SELECT id FROM public.routes WHERE staff_id = $1 AND is_active = TRUE ORDER BY created_at ASC LIMIT 1',
          [assignedDccStaffId]
        );
        if (staffRoutesRes.rows[0]) {
          await rtService.addStopToRoute({
            routeId: staffRoutesRes.rows[0].id,
            vehicleId: asset.id,
            bookingId: booking.id
          });
        }
      }
    } catch (routeSyncErr) {
      console.warn('createBooking route auto-sync warning:', routeSyncErr.message);
    }
  }

  return { success: true, booking, settlement, idempotentReplay: Boolean(booking && booking.idempotentReplay) };
}

async function updateBooking(bookingId, payload = {}, { actor = 'admin', scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  if (!database.isConfigured()) {
    throw createHttpError('Database not configured', 503, 'PG_REQUIRED');
  }
  const cleanId = String(bookingId || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);
  if (!cleanId || !isUuid) {
    throw createHttpError('Valid booking ID (UUID) is required.', 400, 'VALIDATION_ERROR');
  }

  const existingBooking = await r.bookings.findById(cleanId);
  if (!existingBooking) {
    throw createHttpError('Booking not found.', 404, 'NOT_FOUND');
  }
  assertRecordScope(scope, existingBooking);

  const updates = {};
  const hasField = (k1, k2) => payload[k1] !== undefined || (k2 && payload[k2] !== undefined);
  const pickField = (k1, k2) => (payload[k1] !== undefined ? payload[k1] : payload[k2]);

  const rawStaffId = pickField('assignedDccStaffId', 'assigned_dcc_staff_id');
  if (rawStaffId !== undefined) {
    if (rawStaffId === null || rawStaffId === '') {
      updates.assignedDccStaffId = null;
    } else {
      const stf = (await r.staff.findById(rawStaffId)) || (await r.staff.findByStaffCode(rawStaffId));
      const elig = staffCapabilityService.evaluateStaffEligibility({ staff: stf, serviceCategoryId: 'daily_car_cleaning' });
      if (!elig.eligible) {
        throw createHttpError(elig.message || 'Staff member is not eligible for DCC.', 400, 'STAFF_INELIGIBLE');
      }
      updates.assignedDccStaffId = stf.id;
    }

    if (existingBooking.status === 'active' && existingBooking.route_id) {
      const routeStaffId = existingBooking.assigned_dcc_staff_id || null;
      if ((updates.assignedDccStaffId || null) !== routeStaffId) {
        throw createHttpError(
          `Vehicle is assigned to active DCC Route '${existingBooking.route_name || existingBooking.route_id}'. Change route staff or transfer the stop in DCC Route Plan.`,
          409,
          'ROUTE_MANAGED_BOOKING',
          { routeId: existingBooking.route_id, routeName: existingBooking.route_name || null }
        );
      }
    }
  }

  if (hasField('packageId', 'package_id') || hasField('serviceId', 'service_id')) {
    const rawPkgId = hasField('packageId', 'package_id') ? pickField('packageId', 'package_id') : existingBooking.package_id;
    const rawSvcId = hasField('serviceId', 'service_id') ? pickField('serviceId', 'service_id') : existingBooking.service_id;
    const nextPkgId = rawPkgId ? String(rawPkgId).trim() : null;
    const nextSvcId = rawSvcId ? String(rawSvcId).trim() : null;

    if (!nextPkgId && !nextSvcId) {
      throw createHttpError('Either packageId or serviceId is required.', 400, 'VALIDATION_ERROR');
    }
    if (nextPkgId) {
      const pkg = await r.catalog.findPackageById(nextPkgId);
      if (!pkg) throw createHttpError(`Package '${nextPkgId}' not found.`, 400, 'VALIDATION_ERROR');
      if (existingBooking.asset_type === 'solar' && !pkg.includes_solar) {
        throw createHttpError('Solar bookings can only be switched to a Solar package or Solar service.', 400, 'VALIDATION_ERROR');
      }
      if (existingBooking.asset_type === 'vehicle' && pkg.includes_solar && !pkg.includes_car) {
        throw createHttpError('Vehicle bookings cannot use a Solar-only package.', 400, 'VALIDATION_ERROR');
      }
    }
    if (nextSvcId) {
      const svc = await r.catalog.findServiceById(nextSvcId);
      if (!svc) throw createHttpError(`Service '${nextSvcId}' not found.`, 400, 'VALIDATION_ERROR');
      if (existingBooking.asset_type === 'solar' && svc.category !== 'solar') {
        throw createHttpError('Solar bookings can only be switched to a Solar service.', 400, 'VALIDATION_ERROR');
      }
      if (existingBooking.asset_type === 'vehicle' && svc.category === 'solar') {
        throw createHttpError('Vehicle bookings cannot use a Solar service.', 400, 'VALIDATION_ERROR');
      }
    }
    if (hasField('packageId', 'package_id')) updates.packageId = nextPkgId;
    if (hasField('serviceId', 'service_id')) updates.serviceId = nextSvcId;
  }

  if (payload.frequency !== undefined) {
    const allowedFreqs = ['daily', 'alternate', 'weekly', 'biweekly', 'monthly', 'quarterly', 'semi_annual', 'annual', 'one_time'];
    const rawFreq = payload.frequency === null || payload.frequency === '' ? null : String(payload.frequency).trim().toLowerCase();
    if (rawFreq !== null && !allowedFreqs.includes(rawFreq)) {
      throw createHttpError(`Invalid frequency '${payload.frequency}'.`, 400, 'VALIDATION_ERROR');
    }
    updates.frequency = rawFreq;
  }

  if (hasField('locationId', 'location_id')) {
    const locId = String(pickField('locationId', 'location_id') || '').trim();
    const locObj = locId ? await r.serviceLocations.findById(locId) : null;
    if (!locObj || String(locObj.customer_id) !== String(existingBooking.customer_id)) {
      throw createHttpError('Valid locationId belonging to customer is required.', 400, 'VALIDATION_ERROR');
    }
    updates.locationId = locObj.id;
  }

  if (hasField('solarId', 'solar_id')) {
    if (existingBooking.asset_type !== 'solar') {
      throw createHttpError('Cannot set solarId on a vehicle booking.', 400, 'VALIDATION_ERROR');
    }
    const sId = String(pickField('solarId', 'solar_id') || '').trim();
    const sObj = sId ? await r.solarInstallations.findById(sId) : null;
    if (!sObj || String(sObj.customer_id) !== String(existingBooking.customer_id)) {
      throw createHttpError('Valid solarId belonging to customer is required.', 400, 'VALIDATION_ERROR');
    }
    updates.solarId = sObj.id;
  }

  if (hasField('vehicleId', 'vehicle_id')) {
    if (existingBooking.asset_type !== 'vehicle') {
      throw createHttpError('Cannot set vehicleId on a solar booking.', 400, 'VALIDATION_ERROR');
    }
    const vId = String(pickField('vehicleId', 'vehicle_id') || '').trim();
    const vObj = vId ? await r.vehicles.findById(vId) : null;
    if (!vObj || String(vObj.customer_id) !== String(existingBooking.customer_id)) {
      throw createHttpError('Valid vehicleId belonging to customer is required.', 400, 'VALIDATION_ERROR');
    }
    updates.vehicleId = vObj.id;
  }

  const usedCount = Math.max(0, Number(existingBooking.total_count ?? 0) - Number(existingBooking.remaining_count ?? 0));
  const rawTotalCount = pickField('totalCount', 'total_count');
  const rawRemainingCount = pickField('remainingCount', 'remaining_count');
  let effectiveTotalCount = Number(existingBooking.total_count ?? 1);

  if (rawTotalCount !== undefined) {
    const numCnt = Number(rawTotalCount);
    if (!Number.isInteger(numCnt) || numCnt < 0) {
      throw createHttpError('totalCount must be a non-negative integer.', 400, 'VALIDATION_ERROR');
    }
    if (rawRemainingCount === undefined && numCnt < usedCount) {
      throw createHttpError(`Total visits (${numCnt}) cannot be less than already used/scheduled visits (${usedCount}).`, 400, 'VALIDATION_ERROR');
    }
    effectiveTotalCount = numCnt;
    updates.totalCount = numCnt;
    if (rawRemainingCount === undefined) {
      updates.remainingCount = Math.max(0, numCnt - usedCount);
    }
  }

  if (rawRemainingCount !== undefined) {
    const numRem = Number(rawRemainingCount);
    if (!Number.isInteger(numRem) || numRem < 0 || numRem > effectiveTotalCount) {
      throw createHttpError(`remainingCount must be an integer between 0 and totalCount (${effectiveTotalCount}).`, 400, 'VALIDATION_ERROR');
    }
    updates.remainingCount = numRem;
  }

  const rawPayStatus = pickField('paymentStatus', 'payment_status');
  if (rawPayStatus !== undefined) {
    const requestedPayStatus = normalizeBookingPaymentStatus(rawPayStatus);
    const currentPayStatus = String(existingBooking.payment_status || 'unpaid').toLowerCase();
    const confirmedPaid = Number(existingBooking.paid_amount || 0);
    if (['paid', 'partial', 'overpaid'].includes(requestedPayStatus) && requestedPayStatus !== currentPayStatus) {
      throw createHttpError(`Cannot mark booking as '${requestedPayStatus}' directly; record and allocate a confirmed payment instead.`, 400, 'VALIDATION_ERROR');
    }
    if (requestedPayStatus === 'unpaid' && confirmedPaid > 0) {
      throw createHttpError('Cannot mark booking as unpaid while confirmed payment allocations exist.', 400, 'VALIDATION_ERROR');
    }
  }

  const rawTotal = pickField('totalAmount', 'total_amount');
  if (rawTotal !== undefined) {
    const numTotal = Number(rawTotal);
    if (!Number.isFinite(numTotal) || numTotal < 0) {
      throw createHttpError('totalAmount must be a non-negative number.', 400, 'VALIDATION_ERROR');
    }
    const confirmedPaid = Number(existingBooking.paid_amount || 0);
    if (numTotal < confirmedPaid - 0.001) {
      throw createHttpError(`totalAmount (₹${numTotal}) cannot be less than confirmed paid amount (₹${confirmedPaid}).`, 400, 'VALIDATION_ERROR');
    }
    const prevTotal = Number(existingBooking.total_amount || 0);
    if (Math.abs(numTotal - prevTotal) > 0.001) {
      const overrideReason = String(payload.reason || payload.priceOverrideReason || '').trim();
      if (!overrideReason) {
        throw createHttpError('Changing totalAmount requires a reason (price override audit).', 400, 'PRICE_OVERRIDE_REASON_REQUIRED');
      }
      const roleSetting = await r.settings.get('negotiated_quote_approver_roles').catch(() => null);
      const allowedRoles = Array.isArray(roleSetting?.roles) && roleSetting.roles.length > 0 ? roleSetting.roles : ['superadmin'];
      const actorRole = (scope && scope.role) || 'unknown';
      if (!(scope && scope.isSuperadmin) && !allowedRoles.includes(actorRole)) {
        throw createHttpError(`Role '${actorRole}' is not authorized to override booking price.`, 403, 'PRICE_OVERRIDE_FORBIDDEN');
      }
      updates._priceOverrideAudit = {
        beforeAmount: prevTotal,
        afterAmount: numTotal,
        reason: overrideReason,
        approver: actor,
        approverRole: actorRole
      };
    }
    updates.totalAmount = numTotal;
  }

  if (payload.status !== undefined) {
    const allowedStatuses = ['active', 'paused', 'completed', 'cancelled', 'expired'];
    const nextStatus = String(payload.status).trim().toLowerCase();
    if (!allowedStatuses.includes(nextStatus)) {
      throw createHttpError(`Invalid booking status '${payload.status}'.`, 400, 'VALIDATION_ERROR');
    }
    const terminalBookingStatuses = ['completed', 'cancelled', 'expired'];
    const curStatus = String(existingBooking.status || '').toLowerCase();
    if (terminalBookingStatuses.includes(curStatus) && curStatus !== nextStatus) {
      throw createHttpError(`Cannot transition booking from terminal status '${curStatus}' to '${nextStatus}'.`, 409, 'INVALID_TRANSITION');
    }
    updates.status = nextStatus;
  }

  const rawStartDate = pickField('startDate', 'start_date');
  const existingStartYmd = bookingService.toYmdDate(existingBooking.start_date);
  const existingEndYmd = bookingService.toYmdDate(existingBooking.end_date);
  if (rawStartDate !== undefined) {
    const cleanStart = rawStartDate ? String(rawStartDate).trim().slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanStart)) {
      throw createHttpError('startDate must be YYYY-MM-DD.', 400, 'VALIDATION_ERROR');
    }
    updates.startDate = cleanStart;
  }

  const rawEndDate = pickField('endDate', 'end_date');
  const explicitEndProvided = rawEndDate !== undefined && rawEndDate !== null && String(rawEndDate).trim() !== '';
  if (explicitEndProvided) {
    const cleanEnd = String(rawEndDate).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanEnd)) {
      throw createHttpError('endDate must be YYYY-MM-DD.', 400, 'VALIDATION_ERROR');
    }
    updates.endDate = cleanEnd;
  } else {
    const startChanged = updates.startDate !== undefined && updates.startDate !== existingStartYmd;
    const effPkgId = updates.packageId !== undefined ? updates.packageId : existingBooking.package_id;
    const nextStartForCalc = updates.startDate || existingStartYmd;

    let derivedEnd = null;
    if (startChanged && existingStartYmd && existingEndYmd) {
      const durDays = diffDaysYmd(existingStartYmd, existingEndYmd);
      if (durDays !== null && durDays >= 0 && nextStartForCalc) {
        derivedEnd = addDaysYmd(nextStartForCalc, durDays);
      }
    }
    if (!derivedEnd && effPkgId && nextStartForCalc && (startChanged || !existingEndYmd)) {
      const pkg = await r.catalog.findPackageById(effPkgId).catch(() => null);
      const validityDays = pkg && Number(pkg.validity_days) > 0 ? Number(pkg.validity_days) : null;
      if (validityDays) {
        derivedEnd = addDaysYmd(nextStartForCalc, validityDays);
      }
    }

    if (derivedEnd) {
      updates.endDate = derivedEnd;
    } else if (rawEndDate !== undefined && !effPkgId) {
      // Only allow clearing endDate to NULL when explicitly sent on non-package bookings.
      updates.endDate = null;
    }
  }

  const effStart = updates.startDate || existingStartYmd;
  const effEnd = updates.endDate !== undefined ? updates.endDate : existingEndYmd;
  if (effStart && effEnd && effEnd < effStart) {
    throw createHttpError('endDate cannot be earlier than startDate.', 400, 'VALIDATION_ERROR');
  }
  const dateWindowChanged = (effStart !== existingStartYmd) || (effEnd !== existingEndYmd);

  if (payload.notes !== undefined) {
    updates.notes = payload.notes !== null ? String(payload.notes).trim() : null;
  }

  if (Object.keys(updates).length === 0) {
    throw createHttpError('No valid updatable fields provided.', 400, 'VALIDATION_ERROR');
  }

  const prevStatus = String(existingBooking.status || '').toLowerCase();
  const nextStatus = updates.status ? String(updates.status).toLowerCase() : prevStatus;
  const leavingActive = prevStatus === 'active' && ['cancelled', 'expired', 'completed', 'paused'].includes(nextStatus);
  if (existingBooking.contract_id && (leavingActive || dateWindowChanged || ['packageId','serviceId','vehicleId','frequency'].some(k=>updates[k]!==undefined))) {
    const linked = (await database.query('SELECT contract_type,status FROM public.contracts WHERE id=$1',[existingBooking.contract_id])).rows[0];
    if (linked?.contract_type === 'dcc' && linked.status === 'active') {
      throw createHttpError('This DCC booking is managed by its active contract. Use Contracts & Entitlements → DCC Lifecycle to manage its dates, plan, cancellation or renewal.',409,'DCC_USE_CONTRACT_LIFECYCLE');
    }
  }
  if (leavingActive && ['cancelled', 'expired'].includes(nextStatus) && updates.assignedDccStaffId === undefined) {
    updates.assignedDccStaffId = null;
  }

  const updated = await database.withTransaction(async (client) => {
    const row = await r.bookings.updateBooking(cleanId, updates, client);
    if (!row) return null;
    if (leavingActive) {
      await bookingService.deallocateBookingOperationalState({
        bookingId: cleanId,
        vehicleId: existingBooking.vehicle_id,
        customerId: existingBooking.customer_id,
        reason: payload.reason ? String(payload.reason).trim() : `Booking marked ${nextStatus}`,
        actor,
        effectiveEndDate: nextStatus === 'cancelled' ? r.routes.getTodayIstDate() : (updates.endDate !== undefined ? updates.endDate : bookingService.toYmdDate(existingBooking.end_date)),
        targetStatus: nextStatus
      }, client);
    } else if (dateWindowChanged && nextStatus === 'active' && existingBooking.vehicle_id) {
      // Remove un-executed pending DCC jobs that now fall outside the booking's effective date window.
      // Completed, punched, or photo-verified jobs are never deleted (audit integrity).
      await client.query(
        `DELETE FROM public.dcc_daily_jobs dj
         WHERE dj.status = 'auto_generated'
           AND dj.actual_staff_id IS NULL
           AND dj.photo_url IS NULL
           AND dj.vehicle_id = $1
           AND (
             dj.booking_id = $2
             OR (
               dj.booking_id IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM public.bookings b2
                 WHERE b2.vehicle_id = dj.vehicle_id
                   AND b2.id <> $2
                   AND b2.status = 'active'
                   AND b2.start_date <= dj.job_date
                   AND (b2.end_date IS NULL OR b2.end_date >= dj.job_date)
               )
             )
           )
           AND (
             ($3::date IS NOT NULL AND dj.job_date < $3::date)
             OR ($4::date IS NOT NULL AND dj.job_date > $4::date)
           )
           AND NOT EXISTS (
             SELECT 1 FROM public.contracts cnt
             WHERE cnt.asset_id = dj.vehicle_id
               AND cnt.contract_type = 'dcc'
               AND cnt.status = 'active'
               AND cnt.start_date <= dj.job_date
               AND cnt.end_date >= dj.job_date
           )`,
        [existingBooking.vehicle_id, cleanId, effStart || null, effEnd || null]
      );
    }
    if (r.auditLogs && typeof r.auditLogs.logChange === 'function' && existingBooking.customer_id) {
      await r.auditLogs.logChange({
        entityType: 'booking',
        entityId: cleanId,
        action: 'UPDATE',
        changedBy: actor,
        beforeState: {
          customerId: existingBooking.customer_id,
          packageId: existingBooking.package_id || null,
          serviceId: existingBooking.service_id || null,
          frequency: existingBooking.frequency || null,
          totalCount: existingBooking.total_count,
          remainingCount: existingBooking.remaining_count,
          totalAmount: existingBooking.total_amount,
          paymentStatus: existingBooking.payment_status,
          startDate: bookingService.toYmdDate(existingBooking.start_date),
          endDate: bookingService.toYmdDate(existingBooking.end_date),
          status: existingBooking.status
        },
        afterState: {
          customerId: existingBooking.customer_id,
          packageId: row.package_id ?? updates.packageId ?? existingBooking.package_id ?? null,
          serviceId: row.service_id ?? updates.serviceId ?? existingBooking.service_id ?? null,
          frequency: row.frequency ?? updates.frequency ?? existingBooking.frequency ?? null,
          totalCount: row.total_count ?? updates.totalCount ?? existingBooking.total_count,
          remainingCount: row.remaining_count ?? updates.remainingCount ?? existingBooking.remaining_count,
          totalAmount: row.total_amount ?? updates.totalAmount ?? existingBooking.total_amount,
          paymentStatus: row.payment_status ?? existingBooking.payment_status,
          startDate: bookingService.toYmdDate(row.start_date) || updates.startDate || null,
          endDate: bookingService.toYmdDate(row.end_date) || updates.endDate || null,
          status: row.status ?? updates.status ?? existingBooking.status,
          reason: payload.reason ? String(payload.reason).trim() : undefined,
          priceOverride: updates._priceOverrideAudit || undefined
        }
      }, client);
    }
    return row;
  });

  if (!updated) {
    throw createHttpError('Booking not found or could not be updated.', 404, 'NOT_FOUND');
  }

  // If date window shifted to now include today, generate today's DCC job best-effort.
  if (dateWindowChanged && nextStatus === 'active' && existingBooking.vehicle_id && r.dccDailyJobs && typeof r.dccDailyJobs.generateForDate === 'function') {
    const todayIst = r.routes.getTodayIstDate();
    if ((!effStart || effStart <= todayIst) && (!effEnd || effEnd >= todayIst)) {
      await r.dccDailyJobs.generateForDate(todayIst, { vehicleId: existingBooking.vehicle_id }).catch((genErr) => {
        console.warn('updateBooking DCC job sync warning:', genErr.message);
      });
    }
  }

  rtSvc.broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', {
    action: 'updated',
    bookingId: cleanId,
    customerId: existingBooking.customer_id
  });

  return { success: true, booking: updated };
}

/**
 * Atomic One-Time Service Booking Creation
 *
 * Creates inside ONE database transaction:
 *   1. Server-authoritative public.bookings row (status='active', payment_status='unpaid')
 *   2. public.booking_consumables + public.purchase_snapshots + public.entitlement_accounts
 *   3. Unified scheduling policy validation (calendar, closures, slot capacity, staff cap, leave, overlap)
 *   4. Confirmed public.slot_reservations row (when scheduledTime is provided)
 *   5. Linked public.service_jobs row (linked to booking_id, consumable_id, slot_reservation_id)
 *   6. Audit log & entitlement reservation events
 *
 * Any failure rolls back the entire transaction — zero orphan bookings.
 */
async function createAtomicOneTimeBooking(payload = {}, { actor = 'admin', scope = null, idempotencyKey = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;
  const schedulingPolicyService = deps.schedulingPolicyService || require('./schedulingPolicyService');
  const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');

  if (!database.isConfigured()) {
    throw createHttpError('Database not configured', 503, 'PG_REQUIRED');
  }

  const customerId = payload.customerId || payload.customer_id;
  const serviceId = payload.serviceId || payload.service_id;
  const vehicleId = payload.vehicleId || payload.vehicle_id || null;
  const locationId = payload.locationId || payload.location_id || null;
  const scheduledDate = String(payload.scheduledDate || payload.startDate || '').trim().slice(0, 10)
    || r.routes.getTodayIstDate();
  const scheduledTime = payload.scheduledTime ? String(payload.scheduledTime).trim().slice(0, 5) : null;
  const rawStaffId = payload.staffId || payload.assignedStaffId || null;

  if (!customerId || !serviceId) {
    throw createHttpError('customerId and serviceId are required.', 400, 'VALIDATION_ERROR');
  }

  const cust = await r.customers.findById(customerId);
  if (!cust) throw createHttpError('Customer not found', 404, 'NOT_FOUND');
  if (cust.is_active === false || cust.deleted_at) {
    throw createHttpError('Cannot book for an inactive/deactivated customer.', 409, 'CUSTOMER_INACTIVE');
  }
  if (cust.is_lead === true && !payload.allowLeadConversion) {
    throw createHttpError('Cannot confirm a booking for an unconverted lead. Convert the lead first.', 409, 'LEAD_NOT_CONVERTED');
  }
  assertRecordScope(scope, cust);

  const svc = await r.catalog.findServiceById(serviceId);
  if (!svc) throw createHttpError('Service not found', 404, 'NOT_FOUND');
  if (String(svc.category || '').toLowerCase() === 'dcc') {
    throw createHttpError('DCC is a recurring plan; use Package creation instead.', 400, 'VALIDATION_ERROR');
  }
  const rawCat = String(svc.category || '').toLowerCase();
  const serviceCategory = rawCat === 'solar' || rawCat === 'solar_cleaning'
    ? 'solar'
    : rawCat.includes('detail')
      ? 'detailing'
      : 'car_wash';

  let asset = null;
  let effLocId = locationId;
  if (serviceCategory === 'solar') {
    const solarId = payload.solarId || payload.solar_id || null;
    asset = solarId ? await r.solarInstallations.findById(solarId) : null;
    if (!asset || String(asset.customer_id) !== String(cust.id)) {
      throw createHttpError('Valid solarId belonging to customer is required', 400, 'VALIDATION_ERROR');
    }
    if (asset.is_active === false || asset.deleted_at) {
      throw createHttpError('Selected solar installation is inactive.', 409, 'ASSET_INACTIVE');
    }
    if (!asset.panel_count || Number(asset.panel_count) <= 0) {
      throw createHttpError('Solar installation must have a valid positive panel count.', 409, 'ASSET_PANEL_COUNT_INVALID');
    }
    effLocId = effLocId || asset.location_id;
  } else {
    asset = vehicleId ? await r.vehicles.findById(vehicleId) : null;
    if (!asset || String(asset.customer_id) !== String(cust.id)) {
      throw createHttpError('Valid vehicleId belonging to customer is required', 400, 'VALIDATION_ERROR');
    }
    if (asset.is_active === false || asset.deleted_at) {
      throw createHttpError('Selected vehicle is archived/inactive.', 409, 'ASSET_INACTIVE');
    }
    if (!['5_seater', '5_plus_seater'].includes(asset.seater_type)) {
      throw createHttpError('Vehicle must have confirmed 5_seater or 5_plus_seater', 400, 'VALIDATION_ERROR');
    }
    effLocId = effLocId || asset.location_id;
  }

  if (!effLocId) throw createHttpError('Valid locationId is required', 400, 'VALIDATION_ERROR');
  const locObj = await r.serviceLocations.findById(effLocId);
  if (!locObj || String(locObj.customer_id) !== String(cust.id)) {
    throw createHttpError('locationId does not belong to customer', 400, 'VALIDATION_ERROR');
  }

  // Server-authoritative base price
  let baseAmount = 0;
  if (serviceCategory === 'solar') {
    const quote = await r.catalog.calculateSolarQuote({ panelCount: asset.panel_count, isAmc: false, visitCount: 1 });
    if (quote) {
      baseAmount = Number(quote.totalAmount || 0);
    } else {
      // Canonical fallback: resolve from published solar_plan_slabs on service_versions or one-time solar package_versions
      const slabRes = await database.query(
        `SELECT s.min_panels, s.max_panels, s.per_panel_rate, s.requires_negotiated_quote,
                COALESCE(sv.config_json->>'min_visit_charge', pv.pricing_json->'planConfig'->>'min_visit_charge', '0') AS min_visit_charge
         FROM public.solar_plan_slabs s
         LEFT JOIN public.service_versions sv ON sv.id = s.service_version_id AND sv.service_id = $1 AND sv.status = 'published'
         LEFT JOIN public.package_versions pv ON pv.id = s.package_version_id AND pv.status = 'published'
           AND COALESCE(pv.pricing_json->'planConfig'->>'plan_type', '') = 'one_time'
         WHERE s.is_active = TRUE
           AND (sv.id IS NOT NULL OR pv.id IS NOT NULL)
           AND $2::int >= s.min_panels
           AND (s.max_panels IS NULL OR $2::int <= s.max_panels)
         ORDER BY (sv.id IS NOT NULL) DESC, s.min_panels DESC
         LIMIT 1`,
        [svc.id, Number(asset.panel_count)]
      ).catch(() => ({ rows: [] }));
      const matchedSlab = slabRes.rows[0] || null;
      if (matchedSlab) {
        if (matchedSlab.requires_negotiated_quote) {
          throw createHttpError(
            `Solar site has ${asset.panel_count} panels which requires a negotiated quote before booking.`,
            409,
            'NEGOTIATED_QUOTE_REQUIRED'
          );
        }
        const rate = Number(matchedSlab.per_panel_rate || 0);
        const minCharge = Number(matchedSlab.min_visit_charge || 0);
        baseAmount = Math.max(minCharge, Number(asset.panel_count) * rate);
      }
    }
  } else {
    baseAmount = asset.seater_type === '5_plus_seater'
      ? Number(svc.price_5_plus_seater ?? svc.price_5_seater ?? 800)
      : Number(svc.price_5_seater ?? 500);
  }

  const validityDays = Math.max(1, Number(payload.validityDays || 30));
  const [ey, em, ed] = String(scheduledDate).slice(0, 10).split('-').map(Number);
  const endObj = new Date(Date.UTC(ey, em - 1, ed + validityDays));
  const endDate = `${endObj.getUTCFullYear()}-${String(endObj.getUTCMonth() + 1).padStart(2, '0')}-${String(endObj.getUTCDate()).padStart(2, '0')}`;
  const effBuId = cust.business_unit_id || null;
  const effCityId = locObj.city_id || cust.city_id || null;
  const effZoneId = locObj.zone_id || cust.zone_id || null;
  const addressFoundationService = require('./addressFoundationService');
  const bookingAddressSnapshot = addressFoundationService.buildAddressSnapshot(locObj);

  const result = await database.withTransaction(async (client) => {
    // 0. Check idempotency key FIRST (before slot capacity check!) so network retries always replay cleanly
    const effIdemKey = payload.idempotencyKey || idempotencyKey || null;
    if (effIdemKey) {
      // Same key and lock order as the canonical booking repository.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cwp:booking-request:' + String(effIdemKey)]);
      const dupRes = await client.query(
        `SELECT sale_reference FROM public.purchase_snapshots
         WHERE pricing_snapshot->>'clientIdempotencyKey' = $1
         LIMIT 1`,
        [String(effIdemKey)]
      );
      const dupSaleRef = dupRes.rows[0]?.sale_reference || '';
      if (dupSaleRef.startsWith('BOOKING:')) {
        const existingBookingId = dupSaleRef.slice('BOOKING:'.length);
        const existingBooking = await r.bookings.findById(existingBookingId, client);
        if (existingBooking) {
          const same = (a,b) => String(a || '') === String(b || '');
          const expectedVehicle = serviceCategory === 'solar' ? null : asset.id;
          const expectedSolar = serviceCategory === 'solar' ? asset.id : null;
          if (!same(existingBooking.customer_id, cust.id) || !same(existingBooking.service_id, svc.id) || existingBooking.package_id || !same(existingBooking.vehicle_id, expectedVehicle) || !same(existingBooking.solar_id, expectedSolar) || !same(existingBooking.location_id, effLocId) || (effBuId && !same(existingBooking.business_unit_id, effBuId)) || existingBooking.frequency !== 'one_time') {
            throw createHttpError('Booking request key already belongs to a different booking.', 409, 'IDEMPOTENCY_CONFLICT');
          }
          assertRecordScope(scope, existingBooking);
          const jRes = await client.query(
            `SELECT * FROM public.service_jobs WHERE booking_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1`,
            [existingBookingId]
          );
          const srRes = jRes.rows[0]?.slot_reservation_id
            ? await client.query(`SELECT * FROM public.slot_reservations WHERE id = $1 LIMIT 1`, [jRes.rows[0].slot_reservation_id])
            : { rows: [] };
          return {
            success: true,
            booking: existingBooking,
            job: jRes.rows[0] || null,
            slotReservation: srRes.rows[0] || null,
            idempotentReplay: true,
          };
        }
      }
    }

    // 1. Validate & lock schedule BEFORE inserting any rows
    const policyRes = await schedulingPolicyService.validateAndLockSchedule(client, {
      businessUnitId: effBuId,
      cityId: effCityId,
      zoneId: effZoneId,
      serviceId: svc.id,
      serviceCategory,
      scheduledDate,
      scheduledTime,
      staffId: rawStaffId || null,
      checkCalendar: true,
      checkSlotCapacity: Boolean(scheduledTime),
      checkLeave: Boolean(rawStaffId),
      checkOverlap: Boolean(rawStaffId && scheduledTime),
      allowMissingDuration: !scheduledTime,
    });

    const resolvedStaffId = policyRes.staffRow ? policyRes.staffRow.id : null;

    // 2. Create canonical booking (always unpaid; mark estimated solar bookings as provisional_estimate)
    const booking = await r.bookings.createBooking({
      customerId: cust.id,
      packageId: null,
      serviceId: svc.id,
      assetType: serviceCategory === 'solar' ? 'solar' : 'vehicle',
      vehicleId: serviceCategory === 'solar' ? null : asset.id,
      solarId: serviceCategory === 'solar' ? asset.id : null,
      locationId: effLocId,
      businessUnitId: effBuId,
      frequency: 'one_time',
      startDate: scheduledDate,
      endDate,
      totalAmount: baseAmount,
      paymentStatus: 'unpaid',
      totalCount: 1,
      remainingCount: 1,
      status: 'active',
      notes: payload.notes || null,
      actor,
      idempotencyKey: payload.idempotencyKey || idempotencyKey || null,
      pricingSnapshot: {
        source: 'atomic_one_time_booking',
        baseAmount,
        totalAmount: baseAmount,
        serviceId: svc.id,
        estimatedPanelCount: serviceCategory === 'solar' ? Number(asset.panel_count) : null,
        isEstimatedSolar: Boolean(serviceCategory === 'solar' && (asset.is_estimated || asset.verification_status === 'estimated')),
      },
    }, [], client);

    if (booking.idempotentReplay) {
      return { success: true, booking, idempotentReplay: true };
    }

    if (serviceCategory === 'solar' && (asset.is_estimated || asset.verification_status === 'estimated')) {
      await client.query(
        `UPDATE public.bookings
         SET commercial_status = 'provisional_estimate',
             estimated_panel_count = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [booking.id, Number(asset.panel_count)]
      );
      booking.commercial_status = 'provisional_estimate';
      booking.estimated_panel_count = Number(asset.panel_count);
    }

    // 3. Reserve slot atomically when timed
    let slotReservation = null;
    if (policyRes.timeHhmm) {
      slotReservation = await schedulingPolicyService.createConfirmedSlotReservation(client, {
        businessUnitId: effBuId,
        cityId: effCityId,
        zoneId: effZoneId,
        bookingId: booking.id,
        serviceId: svc.id,
        scheduledDate: policyRes.dateYmd,
        scheduledTime: policyRes.timeHhmm,
        durationMinutes: policyRes.durationMinutes,
        bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
        bufferAfterMinutes: policyRes.bufferAfterMinutes,
        idempotencyKey: idempotencyKey ? `slot:${idempotencyKey}` : null,
      });
    }

    // 4. Fetch the provisioned booking_consumables row
    const bcRes = await client.query(
      `SELECT id FROM public.booking_consumables WHERE booking_id = $1 AND service_id = $2 LIMIT 1`,
      [booking.id, svc.id]
    );
    const consumableId = bcRes.rows[0]?.id || null;

    // 5. Create linked service_jobs appointment with immutable address_snapshot & timing bounds
    const initialJobStatus = resolvedStaffId ? 'assigned' : 'scheduled';
    const occWin = policyRes.timeHhmm
      ? schedulingPolicyService.computeOccupiedWindowUtc({
          scheduledDate: policyRes.dateYmd,
          scheduledTime: policyRes.timeHhmm,
          durationMinutes: policyRes.durationMinutes,
          bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
          bufferAfterMinutes: policyRes.bufferAfterMinutes,
        })
      : null;
    const jobRes = await client.query(
      `INSERT INTO public.service_jobs (
         booking_id, customer_id, service_id, service_name_snapshot, service_category,
         asset_type, vehicle_id, solar_id, location_id, address_snapshot, assigned_staff_id,
         status, scheduled_date, scheduled_time, duration_minutes,
         scheduled_start_at, scheduled_end_at, buffer_before_minutes, buffer_after_minutes,
         consumable_id, slot_reservation_id, notes
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13::date, $14::time, $15, $16::timestamptz, $17::timestamptz, $18, $19, $20, $21, $22)
       RETURNING *`,
      [
        booking.id,
        cust.id,
        svc.id,
        svc.name || null,
        serviceCategory,
        serviceCategory === 'solar' ? 'solar' : 'vehicle',
        serviceCategory === 'solar' ? null : asset.id,
        serviceCategory === 'solar' ? asset.id : null,
        effLocId,
        bookingAddressSnapshot ? JSON.stringify(bookingAddressSnapshot) : null,
        resolvedStaffId,
        initialJobStatus,
        policyRes.dateYmd,
        policyRes.timeHhmm,
        policyRes.durationMinutes,
        occWin ? occWin.scheduledStartAt : null,
        occWin ? occWin.scheduledEndAt : null,
        policyRes.bufferBeforeMinutes || 0,
        policyRes.bufferAfterMinutes || 0,
        consumableId,
        slotReservation ? slotReservation.id : null,
        payload.notes ? String(payload.notes).trim() : null,
      ]
    );
    const job = jobRes.rows[0];

    // 5b. Sync unified cross-domain DB staff reservation guard
    if (resolvedStaffId && policyRes.timeHhmm) {
      await schedulingPolicyService.syncStaffTimeReservation(client, {
        staffId: resolvedStaffId,
        sourceType: 'service_job',
        sourceId: job.id,
        bookingId: booking.id,
        businessUnitId: effBuId,
        cityId: effCityId,
        zoneId: effZoneId,
        scheduledDate: policyRes.dateYmd,
        scheduledTime: policyRes.timeHhmm,
        durationMinutes: policyRes.durationMinutes,
        bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
        bufferAfterMinutes: policyRes.bufferAfterMinutes,
        status: 'confirmed',
      });
    }

    // 6. Reserve entitlement counts atomically in both tables
    await client.query(
      `UPDATE public.bookings SET remaining_count = GREATEST(0, remaining_count - 1), updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [booking.id]
    );
    if (consumableId) {
      await client.query(
        `UPDATE public.booking_consumables SET reserved_qty = reserved_qty + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [consumableId]
      );
      await client.query(
        `INSERT INTO public.entitlement_visit_events (booking_id, consumable_id, service_job_id, slot_reservation_id, event_type, actor, metadata)
         VALUES ($1, $2, $3, $4, 'reserved', $5, $6::jsonb)`,
        [booking.id, consumableId, job.id, slotReservation ? slotReservation.id : null, actor, JSON.stringify({ scheduledDate: policyRes.dateYmd, scheduledTime: policyRes.timeHhmm })]
      );
    }
    await createCatalogueEntitlementsPgRepo({ db }).syncBookingEntitlementEvent({
      bookingId: booking.id,
      serviceId: svc.id,
      eventType: 'reserve',
      quantity: 1,
      workOccurrenceId: job.id,
      idempotencyKey: `reserve:onetime:${job.id}`,
      actor,
      reason: 'Atomic one-time booking reserved entitlement',
      client,
    });

    // 7. Universal Commercial Checkout (inside SAME transaction — atomic!)
    let settlement = null;
    if (payload.checkout && typeof payload.checkout === 'object') {
      settlement = await bookingCheckoutService.settleBookingCheckoutInTransaction(client, {
        customer: cust,
        businessUnitId: effBuId,
        cityId: effCityId,
        bookingId: booking.id,
        lineItems: [{
          itemName: svc.name || serviceCategory || 'One-Time Service',
          description: svc.name || serviceCategory || 'One-Time Service',
          quantity: 1,
          unitPrice: Number(baseAmount || 0),
        }],
        checkoutInput: payload.checkout,
        actor,
        scope,
        idempotencyKey: effIdemKey || booking.id,
        repos: r,
        db: database,
      });
    }

    const finalBooking = settlement ? (await r.bookings.findById(booking.id, client)) || booking : booking;

    if (r.auditLogs && typeof r.auditLogs.logChange === 'function') {
      await r.auditLogs.logChange({
        entityType: 'booking',
        entityId: booking.id,
        action: 'ATOMIC_ONE_TIME_BOOKING_CREATED',
        changedBy: actor,
        afterState: {
          customerId: cust.id,
          serviceId: svc.id,
          serviceJobId: job.id,
          slotReservationId: slotReservation ? slotReservation.id : null,
          scheduledDate: policyRes.dateYmd,
          scheduledTime: policyRes.timeHhmm,
          assignedStaffId: resolvedStaffId,
          totalAmount: settlement ? settlement.finalAmount : baseAmount,
          settlementStatus: settlement ? settlement.status : 'unpaid',
          discountAmount: settlement ? settlement.discountAmount : 0,
          paidAmount: settlement ? settlement.paidAmount : 0,
        },
      }, client);
    }

    return { success: true, booking: finalBooking, job, slotReservation, settlement, idempotentReplay: false };
  });

  if (!result.idempotentReplay) {
    rtSvc.emitAdminNotification({
      category: 'new_booking',
      severity: 'info',
      title: 'New one-time booking created',
      message: `${svc.name || serviceCategory} booked for ${cust.name || cust.customer_code || ''} on ${scheduledDate}.`,
      businessUnitId: effBuId,
      targetRoles: ['superadmin', 'business_unit_admin', 'city_manager', 'supervisor'],
      dedupeKey: `new_booking:${result.booking.id}`,
      entityType: 'booking',
      entityId: result.booking.id,
    });
    rtSvc.broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'created', jobId: result.job?.id });
    if (result.job?.assigned_staff_id && typeof rtSvc.emitStaffNewBookingNotification === 'function') {
      rtSvc.emitStaffNewBookingNotification({
        staffId: result.job.assigned_staff_id,
        jobId: result.job.id,
        serviceCategory,
        customerName: cust.name,
        scheduledDate: result.job.scheduled_date,
      });
    }
  }

  return result;
}

module.exports = {
  createBooking,
  createAtomicOneTimeBooking,
  updateBooking
};
