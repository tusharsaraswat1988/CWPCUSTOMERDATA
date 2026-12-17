/**
 * /api/v1/bookings Domain Router (Phase 4 — Unified Booking, Calendar, Slots & Work Execution)
 */
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const operationalCalendarService = require('../../services/operationalCalendarService');
const slotCapacityService = require('../../services/slotCapacityService');
const unifiedBookingService = require('../../services/unifiedBookingService');
const entitlementService = require('../../services/entitlementService');
const defaultDb = require('../../db');
const { createBookingCalendarPgRepo } = require('../../db/repositories/bookingCalendarPgRepo');

const defaultCal = operationalCalendarService.createCalendarEngine();
const defaultSlots = slotCapacityService.createSlotEngine(defaultCal);
const defaultEnt = entitlementService.createEntitlementEngine();
const defaultBookings = unifiedBookingService.createUnifiedBookingEngine({
  slotEngine: defaultSlots,
  entitlementEngine: defaultEnt
});

async function handleBookingsRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || 'admin';
  const db = deps.db || defaultDb;
  const usePg = !deps.calendarEngine && !deps.slotEngine && !deps.bookingEngine && db && typeof db.isConfigured === 'function' && db.isConfigured();
  const bookingPg = usePg ? createBookingCalendarPgRepo({ db }) : null;
  const cal = deps.calendarEngine || defaultCal;
  const slots = deps.slotEngine || defaultSlots;
  const bookings = deps.bookingEngine || defaultBookings;

  // GET /api/v1/bookings
  if (method === 'GET' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'org.read');
    if (usePg) {
      await bookingPg.assertReady();
      const r = await db.query(
        `SELECT b.*, c.name AS customer_name, c.phone AS customer_phone,
                c.business_unit_id, c.city_id, c.zone_id
         FROM public.bookings b
         LEFT JOIN public.customers c ON c.id = b.customer_id
         ORDER BY b.created_at DESC LIMIT 250`
      );
      const scopedRows = scope.isSuperadmin
        ? r.rows
        : r.rows.filter((row) => {
            if (scope.role === 'customer') return scope.customerId && String(row.customer_id) === String(scope.customerId);
            if (scope.businessUnitIds && scope.businessUnitIds.size > 0 && row.business_unit_id && !scope.businessUnitIds.has(String(row.business_unit_id))) {
              return false;
            }
            if (scope.cityIds && scope.cityIds.size > 0 && row.city_id && !scope.cityIds.has(String(row.city_id))) {
              return false;
            }
            return true;
          });
      return sendSuccess(res, { bookings: scopedRows, persistenceMode: 'postgresql' });
    }
    return sendSuccess(res, { bookings: Array.from(bookings.store?.bookings?.values?.() || []) });
  }

  // GET /api/v1/bookings/slots
  if (method === 'GET' && subPath === '/slots') {
    orgScopeService.assertPermission(scope, 'org.read');
    const dateStr = (query && query.get('date')) || operationalCalendarService.formatIstDate();
    const cityId = query && query.get('cityId');
    const zoneId = query && query.get('zoneId');
    let businessUnitId = query && query.get('businessUnitId');
    const durationMinutes = Number((query && query.get('durationMinutes')) || 30);
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);
    if (!businessUnitId && !scope.isSuperadmin && scope.businessUnitIds?.size === 1) {
      businessUnitId = Array.from(scope.businessUnitIds)[0];
    }
    if (usePg) {
      const [oh, closures, reservations] = await Promise.all([
        bookingPg.getOperatingHours({ businessUnitId, cityId, zoneId }),
        bookingPg.listClosures({ businessUnitId, cityId, startDate: dateStr, endDate: dateStr }),
        bookingPg.listSlotReservations({ businessUnitId, cityId, zoneId, slotDate: dateStr })
      ]);
      return sendSuccess(res, { date: dateStr, operatingHours: oh, closures, reservations, durationMinutes, persistenceMode: 'postgresql' });
    }
    const result = slots.getAvailableSlots({ businessUnitId, cityId, zoneId, dateStr, durationMinutes });
    return sendSuccess(res, result);
  }

  // POST /api/v1/bookings/calendar/config
  if (method === 'POST' && subPath === '/calendar/config') {
    orgScopeService.assertPermission(scope, 'org.zone.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);
    if (usePg) {
      await bookingPg.assertReady();
      await db.query(
        `UPDATE public.operating_hours
         SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
         WHERE is_active = TRUE
           AND business_unit_id IS NOT DISTINCT FROM $1::uuid
           AND city_id IS NOT DISTINCT FROM $2::uuid
           AND zone_id IS NOT DISTINCT FROM $3::uuid`,
        [body.businessUnitId || null, body.cityId || null, body.zoneId || null]
      );
      const r = await db.query(
        `INSERT INTO public.operating_hours (
           business_unit_id, city_id, zone_id, open_time, close_time, slot_step_minutes, hourly_capacity, is_active
         ) VALUES ($1, $2, $3, $4::time, $5::time, $6, $7, TRUE)
         RETURNING *`,
        [
          body.businessUnitId || null,
          body.cityId || null,
          body.zoneId || null,
          body.openTime || '08:00',
          body.closeTime || '18:00',
          Number(body.slotStepMinutes || 15),
          Number(body.hourlyCapacity || 8)
        ]
      );
      return sendSuccess(res, { config: r.rows[0] }, 201);
    }
    const config = cal.setOperatingConfig(body);
    return sendSuccess(res, { config });
  }

  // POST /api/v1/bookings/calendar/closures
  if (method === 'POST' && subPath === '/calendar/closures') {
    orgScopeService.assertPermission(scope, 'org.zone.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);
    if (usePg) {
      const r = await db.query(
        `INSERT INTO public.operational_closures (
           business_unit_id, city_id, zone_id, start_date, end_date, closure_policy, is_special_working_day, reason
         ) VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8)
         RETURNING *`,
        [
          body.businessUnitId || null,
          body.cityId || null,
          body.zoneId || null,
          body.startDate,
          body.endDate || body.startDate,
          body.closurePolicy || 'exclude',
          Boolean(body.isSpecialWorkingDay),
          body.reason || null
        ]
      );
      return sendSuccess(res, { closure: r.rows[0] }, 201);
    }
    const closure = cal.addClosure(body);
    return sendSuccess(res, { closure }, 201);
  }

  // POST /api/v1/bookings/slots/reserve
  if (method === 'POST' && subPath === '/slots/reserve') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const r = await bookingPg.reserveSlot({ ...body, idempotencyKey });
      return sendSuccess(res, r, 201);
    }
    return sendError(res, 'Slot reservation requires PostgreSQL', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  // POST /api/v1/bookings/occurrences/:id/outcome
  const occOutcomeMatch = subPath.match(/^\/occurrences\/([^/]+)\/outcome$/);
  if (method === 'POST' && occOutcomeMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.execute');
    const workOccurrenceId = decodeURIComponent(occOutcomeMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const r = await bookingPg.recordWorkOccurrenceOutcome({
        ...body,
        workOccurrenceId,
        assertScope: (occ) => orgScopeService.assertWorkAccess(scope, occ)
      });
      return sendSuccess(res, r);
    }
    return sendError(res, 'Work occurrence outcome requires PostgreSQL', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  // POST /api/v1/bookings
  if (method === 'POST' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const clientSuppliedFields = {
      paymentStatus: body.paymentStatus,
      paidAmount: body.paidAmount,
      dueAmount: body.dueAmount,
      unitPrice: body.unitPrice,
      totalAmount: body.totalAmount,
      discountAmount: body.discountAmount,
      taxAmount: body.taxAmount
    };
    if (usePg) {
      if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
      if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);
      if (!scope.isSuperadmin && !body.businessUnitId && !body.cityId && scope.cityIds && scope.cityIds.size > 0) {
        orgScopeService.assertCityAccess(scope, null, null);
      }
      const result = await bookingPg.createBookingWithSlot({
        ...body,
        idempotencyKey,
        clientSuppliedFields
      });
      return sendSuccess(res, result, 201);
    }
    const result = await bookings.createAndConfirmBooking({
      ...body,
      idempotencyKey,
      actor: actorName,
      scope,
      clientSuppliedFields
    });
    return sendSuccess(res, result, 201);
  }

  // POST /api/v1/bookings/:id/assign
  const assignMatch = subPath.match(/^\/([^/]+)\/assign$/);
  if (method === 'POST' && assignMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const bookingId = decodeURIComponent(assignMatch[1]);
    const body = await readJsonBody(req);
    const booking = bookings.assignStaff(bookingId, body.staff, { actor: actorName, scope });
    return sendSuccess(res, { booking });
  }

  // POST /api/v1/bookings/:id/start
  const startMatch = subPath.match(/^\/([^/]+)\/start$/);
  if (method === 'POST' && startMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.execute');
    const bookingId = decodeURIComponent(startMatch[1]);
    const booking = bookings.startWork(bookingId, { actorScope: scope });
    return sendSuccess(res, { booking });
  }

  // POST /api/v1/bookings/:id/complete
  const completeMatch = subPath.match(/^\/([^/]+)\/complete$/);
  if (method === 'POST' && completeMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.execute');
    const bookingId = decodeURIComponent(completeMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const result = bookings.completeWork(bookingId, { idempotencyKey, actor: actorName, actorScope: scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/bookings/:id/cancel
  const cancelMatch = subPath.match(/^\/([^/]+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const bookingId = decodeURIComponent(cancelMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const result = await bookingPg.cancelBookingWithSlot({
        bookingId,
        reason: body.reason || null,
        assertScope: async (booking, client) => {
          if (scope.isSuperadmin) return true;
          const custRes = await client.query(
            'SELECT business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1',
            [booking.customer_id]
          );
          const cust = custRes.rows[0];
          if (cust && cust.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, cust.business_unit_id);
          if (cust && cust.city_id && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
            orgScopeService.assertCityAccess(scope, cust.city_id, cust.business_unit_id || null);
          }
          return true;
        }
      });
      return sendSuccess(res, result);
    }
    const booking = bookings.cancelBooking(bookingId, { reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, { booking });
  }

  return false;
}

module.exports = {
  handleBookingsRoute
};
