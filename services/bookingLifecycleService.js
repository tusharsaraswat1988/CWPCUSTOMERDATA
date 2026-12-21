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

function createHttpError(message, statusCode = 400, code = 'VALIDATION_ERROR', extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  Object.assign(err, extra);
  return err;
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
  const frequency = (!hasDcc && (rawFreq === 'daily' || rawFreq === 'alternate')) ? 'one_time' : rawFreq;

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
      baseAmount = quote ? Number(quote.totalAmount || 0) : 0;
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
    baseAmount = quote ? Number(quote.totalAmount || 0) : 0;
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
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endDate = new Date(startMs + validityDays * 86400000).toISOString().slice(0, 10);

  const booking = await r.bookings.createBooking({
    customerId: cust.id,
    packageId: pkg ? pkg.id : null,
    serviceId: svc ? svc.id : null,
    assetType,
    vehicleId: assetType === 'vehicle' ? asset.id : null,
    solarId: assetType === 'solar' ? asset.id : null,
    locationId,
    assignedDccStaffId,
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
    idempotencyKey: payload.idempotencyKey || idempotencyKey || null,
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

  return { success: true, booking, idempotentReplay: Boolean(booking && booking.idempotentReplay) };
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
      const actorRole = (scope && scope.role) || 'superadmin';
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
  if (rawStartDate !== undefined) {
    const cleanStart = rawStartDate ? String(rawStartDate).trim().slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanStart)) {
      throw createHttpError('startDate must be YYYY-MM-DD.', 400, 'VALIDATION_ERROR');
    }
    updates.startDate = cleanStart;
  }

  const rawEndDate = pickField('endDate', 'end_date');
  if (rawEndDate !== undefined) {
    const cleanEnd = rawEndDate !== null && rawEndDate !== '' ? String(rawEndDate).trim().slice(0, 10) : null;
    if (cleanEnd !== null && !/^\d{4}-\d{2}-\d{2}$/.test(cleanEnd)) {
      throw createHttpError('endDate must be YYYY-MM-DD.', 400, 'VALIDATION_ERROR');
    }
    updates.endDate = cleanEnd;
  }

  const effStart = updates.startDate || bookingService.toYmdDate(existingBooking.start_date);
  const effEnd = updates.endDate !== undefined ? updates.endDate : bookingService.toYmdDate(existingBooking.end_date);
  if (effStart && effEnd && effEnd < effStart) {
    throw createHttpError('endDate cannot be earlier than startDate.', 400, 'VALIDATION_ERROR');
  }

  if (payload.notes !== undefined) {
    updates.notes = payload.notes !== null ? String(payload.notes).trim() : null;
  }

  if (Object.keys(updates).length === 0) {
    throw createHttpError('No valid updatable fields provided.', 400, 'VALIDATION_ERROR');
  }

  const prevStatus = String(existingBooking.status || '').toLowerCase();
  const nextStatus = updates.status ? String(updates.status).toLowerCase() : prevStatus;
  const leavingActive = prevStatus === 'active' && ['cancelled', 'expired', 'completed', 'paused'].includes(nextStatus);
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
        effectiveEndDate: updates.endDate !== undefined ? updates.endDate : bookingService.toYmdDate(existingBooking.end_date),
        targetStatus: nextStatus
      }, client);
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

  rtSvc.broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', {
    action: 'updated',
    bookingId: cleanId,
    customerId: existingBooking.customer_id
  });

  return { success: true, booking: updated };
}

module.exports = {
  createBooking,
  updateBooking
};
