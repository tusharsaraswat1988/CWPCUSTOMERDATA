/**
 * Unified Booking & Work Execution Service (Phase 4 — Objectives A, D, F, G)
 *
 * Implements canonical 10-state booking lifecycle with separate domain statuses:
 *   bookingStatus, workStatus, entitlementStatus, paymentStatus, invoiceStatus
 * Integrates server-authoritative pricingService, slotCapacityService, entitlementService,
 * D-17 orgScopeService, idempotencyService, and outboxService.
 */
const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const pricingService = require('./pricingService');
const idempotencyService = require('./idempotencyService');
const outboxService = require('./outboxService');

const BOOKING_STATUSES = Object.freeze([
  'draft',
  'quote_generated',
  'pending_confirmation',
  'confirmed',
  'scheduled',
  'assigned',
  'in_progress',
  'completed',
  'cancelled',
  'failed'
]);

const ALLOWED_BOOKING_TRANSITIONS = Object.freeze({
  draft: ['quote_generated', 'pending_confirmation', 'confirmed', 'cancelled'],
  quote_generated: ['pending_confirmation', 'confirmed', 'cancelled'],
  pending_confirmation: ['confirmed', 'cancelled', 'failed'],
  confirmed: ['scheduled', 'assigned', 'cancelled', 'failed'],
  scheduled: ['assigned', 'in_progress', 'cancelled', 'failed'],
  assigned: ['in_progress', 'scheduled', 'cancelled', 'failed'],
  in_progress: ['completed', 'failed', 'cancelled'],
  completed: [],
  cancelled: [],
  failed: ['scheduled']
});

function createBookingError(message, statusCode = 400, code = 'BOOKING_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createInMemoryBookingStore() {
  return {
    bookings: new Map(),
    auditLogs: [],
    outboxEvents: []
  };
}

function createUnifiedBookingEngine({
  slotEngine,
  entitlementEngine,
  store = createInMemoryBookingStore(),
  idempotencyStore = idempotencyService.createInMemoryIdempotencyStore()
}) {
  function assertBookingScope(booking, scope) {
    if (!scope) return;
    if (booking.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, booking.businessUnitId);
    if (booking.cityId) orgScopeService.assertCityAccess(scope, booking.cityId, booking.businessUnitId || null);
  }

  function transitionStatus(booking, nextStatus) {
    const allowed = ALLOWED_BOOKING_TRANSITIONS[booking.bookingStatus] || [];
    if (!allowed.includes(nextStatus)) {
      throw createBookingError(
        `Invalid booking transition from '${booking.bookingStatus}' to '${nextStatus}'`,
        409,
        'INVALID_BOOKING_TRANSITION'
      );
    }
    booking.bookingStatus = nextStatus;
  }

  async function createAndConfirmBooking({
    customer,
    asset,
    packageVersion = null,
    serviceVersion = null,
    addons = [],
    solarTiers = [],
    dateStr,
    startTime,
    durationMinutes = 30,
    entitlementAccountId = null,
    coupon = null,
    idempotencyKey = null,
    actor = 'admin',
    scope = null,
    clientSuppliedFields = {}
  }) {
    // Reject client-supplied financial/entitlement overrides (Phase 1B / S-06)
    if (
      clientSuppliedFields.paymentStatus !== undefined ||
      clientSuppliedFields.paidAmount !== undefined ||
      clientSuppliedFields.dueAmount !== undefined ||
      clientSuppliedFields.unitPrice !== undefined ||
      clientSuppliedFields.totalAmount !== undefined
    ) {
      throw createBookingError('Client cannot supply price, paymentStatus, paidAmount, or dueAmount', 400, 'CLIENT_FINANCIAL_OVERRIDE_REJECTED');
    }

    if (!customer || !customer.id) throw createBookingError('Customer is required', 400, 'CUSTOMER_REQUIRED');
    if (!asset || !asset.id || String(asset.customer_id) !== String(customer.id)) {
      throw createBookingError('Asset does not belong to customer', 403, 'ASSET_OWNERSHIP_MISMATCH');
    }

    const businessUnitId = customer.business_unit_id || null;
    const cityId = customer.city_id || null;
    const zoneId = customer.zone_id || null;

    if (scope) {
      if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
      if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);
    }

    const exec = async () => {
      const quote = pricingService.calculateQuote({
        packageVersion,
        serviceVersion,
        addons,
        solarTiers,
        cityId,
        zoneId,
        vehicleSegment: asset.seater_type || '5_seater',
        panelCount: asset.panel_count || null,
        coupon,
        actorScope: scope
      });

      const bookingId = crypto.randomUUID();
      let slotReservation = null;
      if (slotEngine && dateStr && startTime) {
        const resOut = slotEngine.reserveSlot({
          businessUnitId,
          cityId,
          zoneId,
          dateStr,
          startTime,
          durationMinutes,
          bookingId,
          idempotencyKey: idempotencyKey ? `slot:${idempotencyKey}` : null
        });
        slotReservation = resOut.reservation;
        slotEngine.confirmReservation(slotReservation.id, { bookingId });
      }

      let entitlementStatus = 'none';
      if (entitlementAccountId && entitlementEngine) {
        entitlementEngine.reserveCredit({
          accountId: entitlementAccountId,
          qty: 1,
          idempotencyKey: `bk_res:${bookingId}`,
          customerId: customer.id,
          businessUnitId,
          cityId,
          workOccurrenceId: bookingId,
          actor,
          scope
        });
        entitlementStatus = 'reserved';
      }

      const booking = {
        id: bookingId,
        customerId: customer.id,
        assetId: asset.id,
        businessUnitId,
        cityId,
        zoneId,
        dateStr: dateStr || null,
        startTime: startTime || null,
        slotReservationId: slotReservation ? slotReservation.id : null,
        entitlementAccountId: entitlementAccountId || null,
        assignedStaffId: null,
        quote,
        totalAmount: entitlementStatus === 'reserved' ? 0 : quote.totalAmount,
        paidAmount: 0,
        dueAmount: entitlementStatus === 'reserved' ? 0 : quote.totalAmount,
        bookingStatus: slotReservation ? 'scheduled' : 'confirmed',
        workStatus: 'unassigned',
        entitlementStatus,
        paymentStatus: 'unpaid',
        invoiceStatus: 'not_issued',
        createdBy: actor,
        createdAt: new Date().toISOString()
      };

      store.bookings.set(booking.id, booking);
      store.auditLogs.push({ entityType: 'booking', entityId: booking.id, action: 'create', changedBy: actor, afterState: { bookingStatus: booking.bookingStatus } });
      store.outboxEvents.push(outboxService.buildOutboxEnvelope({
        aggregateType: 'booking',
        aggregateId: booking.id,
        eventType: 'booking.confirmed',
        businessUnitId,
        cityId,
        idempotencyKey,
        payload: { bookingId: booking.id, customerId: customer.id, totalAmount: booking.totalAmount }
      }));
      return booking;
    };

    if (idempotencyKey) {
      const res = await idempotencyService.executeIdempotent({
        scope: 'booking:create',
        key: idempotencyKey,
        payload: { customerId: customer.id, assetId: asset.id, dateStr, startTime },
        store: idempotencyStore,
        handler: exec
      });
      return { idempotentReplay: res.replayed, booking: res.data };
    }
    return { idempotentReplay: false, booking: await exec() };
  }

  function assignStaff(bookingId, staffRecord, { actor = 'admin', scope = null } = {}) {
    const booking = store.bookings.get(bookingId);
    if (!booking) throw createBookingError('Booking not found', 404, 'BOOKING_NOT_FOUND');
    assertBookingScope(booking, scope);
    if (!staffRecord || !staffRecord.id) throw createBookingError('Staff record required', 400, 'STAFF_REQUIRED');
    if (booking.cityId && staffRecord.city_id && String(staffRecord.city_id) !== String(booking.cityId)) {
      throw createBookingError('Cannot assign staff from a different city', 403, 'CROSS_CITY_STAFF_DENIED');
    }
    transitionStatus(booking, 'assigned');
    booking.assignedStaffId = staffRecord.id;
    booking.workStatus = 'assigned';
    store.auditLogs.push({ entityType: 'booking', entityId: booking.id, action: 'assign_staff', changedBy: actor, afterState: { assignedStaffId: staffRecord.id } });
    return booking;
  }

  function startWork(bookingId, { actorScope } = {}) {
    const booking = store.bookings.get(bookingId);
    if (!booking) throw createBookingError('Booking not found', 404, 'BOOKING_NOT_FOUND');
    if (actorScope) {
      orgScopeService.assertWorkAccess(actorScope, {
        id: booking.id,
        assigned_staff_id: booking.assignedStaffId,
        business_unit_id: booking.businessUnitId,
        city_id: booking.cityId,
        zone_id: booking.zoneId
      });
    }
    transitionStatus(booking, 'in_progress');
    booking.workStatus = 'in_progress';
    return booking;
  }

  function completeWork(bookingId, { idempotencyKey, actor = 'staff', actorScope = null } = {}) {
    const booking = store.bookings.get(bookingId);
    if (!booking) throw createBookingError('Booking not found', 404, 'BOOKING_NOT_FOUND');
    if (actorScope) {
      orgScopeService.assertWorkAccess(actorScope, {
        id: booking.id,
        assigned_staff_id: booking.assignedStaffId,
        business_unit_id: booking.businessUnitId,
        city_id: booking.cityId,
        zone_id: booking.zoneId
      });
    }
    if (booking.bookingStatus === 'completed') {
      return { idempotentReplay: true, booking };
    }

    const prevBookingStatus = booking.bookingStatus;
    const prevWorkStatus = booking.workStatus;

    try {
      transitionStatus(booking, 'completed');
      booking.workStatus = 'completed';

      if (booking.entitlementAccountId && booking.entitlementStatus === 'reserved' && entitlementEngine) {
        entitlementEngine.consumeCredit({
          accountId: booking.entitlementAccountId,
          qty: 1,
          idempotencyKey: idempotencyKey || `bk_cons:${booking.id}`,
          customerId: booking.customerId,
          businessUnitId: booking.businessUnitId,
          cityId: booking.cityId,
          workOccurrenceId: booking.id,
          actor
        });
        booking.entitlementStatus = 'consumed';
      }

      // Note: paymentStatus remains unchanged (never conflates work completion with payment completion)
      store.outboxEvents.push(outboxService.buildOutboxEnvelope({
        aggregateType: 'booking',
        aggregateId: booking.id,
        eventType: 'booking.completed',
        businessUnitId: booking.businessUnitId,
        cityId: booking.cityId,
        payload: { bookingId: booking.id, entitlementStatus: booking.entitlementStatus }
      }));
      return { idempotentReplay: false, booking };
    } catch (err) {
      // Atomic rollback on entitlement failure (Phase 1B invariant)
      booking.bookingStatus = prevBookingStatus;
      booking.workStatus = prevWorkStatus;
      throw err;
    }
  }

  function cancelBooking(bookingId, { reason = 'Admin cancellation', actor = 'admin', scope = null } = {}) {
    const booking = store.bookings.get(bookingId);
    if (!booking) throw createBookingError('Booking not found', 404, 'BOOKING_NOT_FOUND');
    assertBookingScope(booking, scope);
    transitionStatus(booking, 'cancelled');
    booking.workStatus = 'cancelled';

    if (booking.slotReservationId && slotEngine) {
      slotEngine.releaseReservation(booking.slotReservationId);
    }
    if (booking.entitlementAccountId && booking.entitlementStatus === 'reserved' && entitlementEngine) {
      entitlementEngine.releaseCredit({
        accountId: booking.entitlementAccountId,
        qty: 1,
        idempotencyKey: `bk_rel:${booking.id}`,
        customerId: booking.customerId,
        businessUnitId: booking.businessUnitId,
        cityId: booking.cityId,
        workOccurrenceId: booking.id,
        actor,
        reason
      });
      booking.entitlementStatus = 'released';
    }
    store.auditLogs.push({ entityType: 'booking', entityId: booking.id, action: 'cancel', changedBy: actor, afterState: { reason } });
    return booking;
  }

  return {
    store,
    createAndConfirmBooking,
    assignStaff,
    startWork,
    completeWork,
    cancelBooking
  };
}

module.exports = {
  BOOKING_STATUSES,
  ALLOWED_BOOKING_TRANSITIONS,
  createBookingError,
  createInMemoryBookingStore,
  createUnifiedBookingEngine
};
