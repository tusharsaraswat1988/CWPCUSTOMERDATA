/**
 * /api/v1/bookings Domain Router (Phase 4 — Unified Booking, Calendar, Slots & Work Execution)
 */
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const operationalCalendarService = require('../../services/operationalCalendarService');
const slotCapacityService = require('../../services/slotCapacityService');
const unifiedBookingService = require('../../services/unifiedBookingService');
const entitlementService = require('../../services/entitlementService');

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
  const cal = deps.calendarEngine || defaultCal;
  const slots = deps.slotEngine || defaultSlots;
  const bookings = deps.bookingEngine || defaultBookings;

  // GET /api/v1/bookings/slots
  if (method === 'GET' && subPath === '/slots') {
    orgScopeService.assertPermission(scope, 'org.read');
    const dateStr = (query && query.get('date')) || operationalCalendarService.formatIstDate();
    const cityId = query && query.get('cityId');
    const zoneId = query && query.get('zoneId');
    const businessUnitId = query && query.get('businessUnitId');
    const durationMinutes = Number((query && query.get('durationMinutes')) || 30);
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);
    const result = slots.getAvailableSlots({ businessUnitId, cityId, zoneId, dateStr, durationMinutes });
    return sendSuccess(res, result);
  }

  // POST /api/v1/bookings/calendar/config
  if (method === 'POST' && subPath === '/calendar/config') {
    orgScopeService.assertPermission(scope, 'org.zone.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);
    const config = cal.setOperatingConfig(body);
    return sendSuccess(res, { config });
  }

  // POST /api/v1/bookings/calendar/closures
  if (method === 'POST' && subPath === '/calendar/closures') {
    orgScopeService.assertPermission(scope, 'org.zone.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);
    const closure = cal.addClosure(body);
    return sendSuccess(res, { closure }, 201);
  }

  // POST /api/v1/bookings
  if (method === 'POST' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const result = await bookings.createAndConfirmBooking({
      ...body,
      idempotencyKey,
      actor: actorName,
      scope,
      clientSuppliedFields: {
        paymentStatus: body.paymentStatus,
        paidAmount: body.paidAmount,
        dueAmount: body.dueAmount,
        unitPrice: body.unitPrice,
        totalAmount: body.totalAmount
      }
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
    const booking = bookings.cancelBooking(bookingId, { reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, { booking });
  }

  return false;
}

module.exports = {
  handleBookingsRoute
};
