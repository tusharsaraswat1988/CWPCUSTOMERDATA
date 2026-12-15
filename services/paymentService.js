/**
 * Phase 1A — Operational Financial Subledger Service
 * Implements immutable payment recording, staff-to-admin verification,
 * allocation & unallocated customer credit, and payment correction/reversal.
 */

'use strict';

const db = require('../db/index');
const repos = require('../db/repositories/index');

const VALID_MODES = ['cash', 'upi', 'netbanking', 'bank_transfer', 'online'];
const REVERSAL_TYPES = ['false_confirmation_reversal', 'bank_upi_bounce', 'data_entry_reversal'];
const EFFECTIVE_FACT_TYPES = ['account_reclassification', 'date_correction'];

function isValidUuid(val) {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

async function recordPayment(params = {}, actor = 'admin', { isStaffCollection = false, staffId = null } = {}) {
  const customerId = params.customerId;
  const businessUnitId = params.businessUnitId;
  const receivingAccountId = params.receivingAccountId;
  const paymentMode = String(params.paymentMode || '').trim().toLowerCase();
  const paymentDate = String(params.paymentDate || '').trim().slice(0, 10);
  const amount = Number(params.amount);
  const idempotencyKey = params.idempotencyKey && isValidUuid(params.idempotencyKey) ? params.idempotencyKey.trim() : null;

  if (!isValidUuid(customerId)) throw new Error('Valid customerId is required.');
  if (!isValidUuid(businessUnitId)) throw new Error('Valid businessUnitId is required.');
  if (!isValidUuid(receivingAccountId)) throw new Error('Valid receivingAccountId is required.');
  if (!VALID_MODES.includes(paymentMode)) throw new Error(`Invalid paymentMode '${paymentMode}'.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) throw new Error('paymentDate must be YYYY-MM-DD.');
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('amount must be a positive number.');

  const rawAllocations = Array.isArray(params.allocations) ? params.allocations : [];
  if (rawAllocations.length === 0 && isValidUuid(params.bookingId) && params.allocateFullToBooking !== false && !isStaffCollection) {
    // Allow explicit opt-in or auto-allocate only if bookingId & allocateAmount provided
    if (params.allocateAmount !== undefined && Number(params.allocateAmount) > 0) {
      rawAllocations.push({ bookingId: params.bookingId, amount: Number(params.allocateAmount) });
    }
  }

  return db.withTransaction(async (client) => {
    if (idempotencyKey) {
      const existing = await repos.payments.findPaymentByIdempotencyKey(idempotencyKey, client);
      if (existing) {
        return { success: true, idempotent: true, payment: existing };
      }
    }

    const cust = await repos.customers.findById(customerId, client);
    if (!cust) throw new Error('Customer not found.');

    const account = await repos.payments.findReceivingAccountById(receivingAccountId, client);
    if (!account || !account.is_active) throw new Error('Active receiving account not found.');
    if (account.business_unit_id !== businessUnitId) {
      throw new Error('Receiving account does not belong to the selected business unit.');
    }

    const receiptNumber = await repos.payments.allocateDocumentNumber({
      businessUnitId,
      docType: 'receipt',
      paymentDate
    }, client);

    const verificationStatus = isStaffCollection ? 'pending_verification' : 'confirmed';

    const inserted = await repos.payments.insertPayment({
      businessUnitId,
      receiptNumber,
      customerId,
      bookingId: isValidUuid(params.bookingId) ? params.bookingId : null,
      amount: Number(amount.toFixed(2)),
      paymentMode,
      receivingAccountId,
      paymentDate,
      referenceNo: params.referenceNo ? String(params.referenceNo).trim().slice(0, 100) : null,
      verificationStatus,
      collectedByStaffId: isStaffCollection ? staffId : null,
      recordedBy: actor,
      notes: params.notes ? String(params.notes).trim() : null,
      idempotencyKey
    }, client);

    await repos.payments.insertVerificationEvent({
      paymentId: inserted.id,
      eventType: isStaffCollection ? 'submitted_by_staff' : 'confirmed_by_admin',
      previousStatus: null,
      newStatus: verificationStatus,
      reason: isStaffCollection ? 'Reported by field staff' : 'Confirmed by admin',
      actor
    }, client);

    const createdAllocations = [];
    if (verificationStatus === 'confirmed' && rawAllocations.length > 0) {
      let runningAlloc = 0;
      for (const a of rawAllocations) {
        const bId = a.bookingId || a.booking_id;
        const allocAmt = Number(a.amount || a.allocatedAmount);
        if (!isValidUuid(bId)) throw new Error('Each allocation must have a valid bookingId.');
        if (!Number.isFinite(allocAmt) || allocAmt <= 0) throw new Error('Allocation amount must be positive.');
        runningAlloc += allocAmt;
        if (runningAlloc > Number(inserted.amount) + 0.001) {
          throw new Error('Total allocations cannot exceed payment amount.');
        }
        const allocRow = await repos.payments.insertAllocation({
          paymentId: inserted.id,
          bookingId: bId,
          allocatedAmount: Number(allocAmt.toFixed(2)),
          allocatedBy: actor
        }, client);
        createdAllocations.push(allocRow);
        await repos.payments.recalculateBookingPaymentSummary(bId, client);
      }
    }

    if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'payment',
        entityId: inserted.id,
        action: isStaffCollection ? 'STAFF_PAYMENT_REPORTED' : 'PAYMENT_RECORDED',
        changedBy: actor,
        afterState: {
          receiptNumber: inserted.receipt_number,
          customerId,
          businessUnitId,
          amount: inserted.amount,
          paymentMode,
          receivingAccountId,
          paymentDate,
          verificationStatus,
          allocationsCount: createdAllocations.length
        }
      }, client);
    }

    const effective = await repos.payments.findEffectivePaymentById(inserted.id, client);
    return {
      success: true,
      payment: effective,
      allocations: createdAllocations
    };
  });
}

async function verifyStaffPayment({ paymentId, action, receivingAccountId = null, paymentDate = null, reason = null }, actor = 'admin') {
  if (!isValidUuid(paymentId)) throw new Error('Valid paymentId is required.');
  const act = String(action || '').trim().toLowerCase();
  if (!['confirm', 'reject'].includes(act)) throw new Error("action must be 'confirm' or 'reject'.");

  return db.withTransaction(async (client) => {
    const pRes = await client.query('SELECT * FROM public.payments WHERE id = $1 FOR UPDATE', [paymentId]);
    const p = pRes.rows[0];
    if (!p) throw new Error('Payment not found.');
    if (p.verification_status !== 'pending_verification') {
      throw new Error(`Payment is already '${p.verification_status}'.`);
    }

    const nextStatus = act === 'confirm' ? 'confirmed' : 'rejected';
    if (act === 'reject' && (!reason || !String(reason).trim())) {
      throw new Error('Rejection reason is required.');
    }

    await repos.payments.updatePaymentVerificationStatus(paymentId, nextStatus, client);
    await repos.payments.insertVerificationEvent({
      paymentId,
      eventType: act === 'confirm' ? 'confirmed_by_admin' : 'rejected_by_admin',
      previousStatus: 'pending_verification',
      newStatus: nextStatus,
      reason: reason ? String(reason).trim() : (act === 'confirm' ? 'Verified by admin' : 'Rejected'),
      actor
    }, client);

    if (act === 'confirm') {
      if (isValidUuid(receivingAccountId) && receivingAccountId !== p.receiving_account_id) {
        const acct = await repos.payments.findReceivingAccountById(receivingAccountId, client);
        if (!acct || acct.business_unit_id !== p.business_unit_id) {
          throw new Error('Verified receiving account must belong to the same business unit.');
        }
        await repos.payments.insertCorrectionEvent({
          paymentId,
          eventType: 'account_reclassification',
          effectiveReceivingAccountId: receivingAccountId,
          reason: reason ? String(reason).trim() : 'Account confirmed during verification',
          actor
        }, client);
      }
      if (paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(String(paymentDate)) && paymentDate !== String(p.payment_date).slice(0, 10)) {
        await repos.payments.insertCorrectionEvent({
          paymentId,
          eventType: 'date_correction',
          effectivePaymentDate: paymentDate,
          reason: reason ? String(reason).trim() : 'Date confirmed during verification',
          actor
        }, client);
      }
    }

    if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'payment',
        entityId: paymentId,
        action: act === 'confirm' ? 'PAYMENT_VERIFIED' : 'PAYMENT_REJECTED',
        changedBy: actor,
        beforeState: { verificationStatus: 'pending_verification', businessUnitId: p.business_unit_id },
        afterState: { verificationStatus: nextStatus, businessUnitId: p.business_unit_id, reason }
      }, client);
    }

    const effective = await repos.payments.findEffectivePaymentById(paymentId, client);
    return { success: true, payment: effective };
  });
}

async function allocatePayment({ paymentId, allocations = [], idempotencyKey = null }, actor = 'admin') {
  if (!isValidUuid(paymentId)) throw new Error('Valid paymentId is required.');
  if (!Array.isArray(allocations) || allocations.length === 0) {
    throw new Error('At least one allocation is required.');
  }

  return db.withTransaction(async (client) => {
    if (isValidUuid(idempotencyKey)) {
      const existingAlloc = await repos.payments.findAllocationByIdempotencyKey(idempotencyKey.trim(), client);
      if (existingAlloc) {
        const eff = await repos.payments.findEffectivePaymentById(existingAlloc.payment_id, client);
        return { success: true, idempotent: true, payment: eff, allocations: [existingAlloc] };
      }
    }

    const pRes = await client.query('SELECT * FROM public.payments WHERE id = $1 FOR UPDATE', [paymentId]);
    const payment = pRes.rows[0];
    if (!payment) throw new Error('Payment not found.');
    if (payment.verification_status !== 'confirmed') {
      throw new Error(`Cannot allocate payment in '${payment.verification_status}' status.`);
    }

    const existingAllocRes = await client.query(
      `SELECT COALESCE(SUM(allocated_amount), 0)::NUMERIC(12,2) AS used
       FROM public.payment_allocations
       WHERE payment_id = $1 AND status = 'active'`,
      [paymentId]
    );
    const alreadyAllocated = Number(existingAllocRes.rows[0]?.used || 0);
    const requestedTotal = allocations.reduce((acc, it) => acc + (Number(it.amount || it.allocatedAmount) || 0), 0);
    if (alreadyAllocated + requestedTotal > Number(payment.amount) + 0.001) {
      throw new Error('Total allocations cannot exceed payment unallocated credit.');
    }

    const created = [];
    for (const item of allocations) {
      const bookingId = item.bookingId || item.booking_id;
      const allocAmt = Number(item.amount || item.allocatedAmount);
      if (!isValidUuid(bookingId)) throw new Error('Valid bookingId is required.');
      if (!Number.isFinite(allocAmt) || allocAmt <= 0) throw new Error('Allocation amount must be positive.');

      const bRes = await client.query('SELECT id, customer_id, business_unit_id FROM public.bookings WHERE id = $1 FOR UPDATE', [bookingId]);
      const booking = bRes.rows[0];
      if (!booking) throw new Error('Target booking not found.');
      if (booking.customer_id !== payment.customer_id) {
        throw new Error('Customer mismatch between payment and booking.');
      }
      if (booking.business_unit_id && booking.business_unit_id !== payment.business_unit_id) {
        throw new Error('Business unit mismatch between payment and booking.');
      }

      const row = await repos.payments.insertAllocation({
        paymentId,
        bookingId,
        allocatedAmount: Number(allocAmt.toFixed(2)),
        allocatedBy: actor,
        idempotencyKey: allocations.length === 1 && isValidUuid(idempotencyKey) ? idempotencyKey.trim() : null
      }, client);
      created.push(row);
      await repos.payments.recalculateBookingPaymentSummary(bookingId, client);
    }

    if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'payment',
        entityId: paymentId,
        action: 'PAYMENT_ALLOCATED',
        changedBy: actor,
        afterState: {
          businessUnitId: payment.business_unit_id,
          customerId: payment.customer_id,
          allocations: created.map(c => ({ bookingId: c.booking_id, amount: c.allocated_amount }))
        }
      }, client);
    }

    const effective = await repos.payments.findEffectivePaymentById(paymentId, client);
    return { success: true, payment: effective, allocations: created };
  });
}

async function reverseAllocation({ allocationId, reason }, actor = 'admin') {
  if (!isValidUuid(allocationId)) throw new Error('Valid allocationId is required.');
  if (!reason || !String(reason).trim()) throw new Error('Reversal reason is required.');

  return db.withTransaction(async (client) => {
    const aRes = await client.query('SELECT * FROM public.payment_allocations WHERE id = $1 FOR UPDATE', [allocationId]);
    const alloc = aRes.rows[0];
    if (!alloc) throw new Error('Allocation not found.');
    if (alloc.status !== 'active') throw new Error('Allocation is already reversed.');

    const reversed = await repos.payments.reverseAllocation(allocationId, actor, String(reason).trim(), client);
    await repos.payments.recalculateBookingPaymentSummary(alloc.booking_id, client);
    const pInfo = await client.query('SELECT business_unit_id, customer_id FROM public.payments WHERE id = $1', [alloc.payment_id]);
    const buId = pInfo.rows[0]?.business_unit_id || null;

    if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'payment_allocation',
        entityId: allocationId,
        action: 'ALLOCATION_REVERSED',
        changedBy: actor,
        beforeState: { status: 'active', amount: alloc.allocated_amount, bookingId: alloc.booking_id, businessUnitId: buId },
        afterState: { status: 'reversed', businessUnitId: buId, reason: String(reason).trim() }
      }, client);
    }

    const effective = await repos.payments.findEffectivePaymentById(alloc.payment_id, client);
    return { success: true, allocation: reversed, payment: effective };
  });
}

async function correctOrReversePayment({ paymentId, eventType, effectiveReceivingAccountId = null, effectivePaymentDate = null, reason, idempotencyKey = null }, actor = 'admin') {
  if (!isValidUuid(paymentId)) throw new Error('Valid paymentId is required.');
  if (!reason || !String(reason).trim()) throw new Error('Correction/reversal reason is required.');
  const cleanType = String(eventType || '').trim();
  if (![...REVERSAL_TYPES, ...EFFECTIVE_FACT_TYPES].includes(cleanType)) {
    throw new Error(`Invalid correction eventType '${cleanType}'.`);
  }

  return db.withTransaction(async (client) => {
    if (isValidUuid(idempotencyKey)) {
      const existingCorr = await repos.payments.findCorrectionEventByIdempotencyKey(idempotencyKey.trim(), client);
      if (existingCorr) {
        const eff = await repos.payments.findEffectivePaymentById(existingCorr.payment_id, client);
        return { success: true, idempotent: true, correctionEvent: existingCorr, payment: eff, reversedBookings: [] };
      }
    }

    const pRes = await client.query('SELECT * FROM public.payments WHERE id = $1 FOR UPDATE', [paymentId]);
    const payment = pRes.rows[0];
    if (!payment) throw new Error('Payment not found.');
    if (payment.verification_status !== 'confirmed') {
      throw new Error(`Only confirmed payments can be corrected or reversed (current: '${payment.verification_status}').`);
    }

    if (cleanType === 'account_reclassification') {
      if (!isValidUuid(effectiveReceivingAccountId)) throw new Error('effectiveReceivingAccountId is required.');
      const acct = await repos.payments.findReceivingAccountById(effectiveReceivingAccountId, client);
      if (!acct || acct.business_unit_id !== payment.business_unit_id) {
        throw new Error('Effective receiving account must belong to the same business unit.');
      }
    }
    if (cleanType === 'date_correction') {
      if (!effectivePaymentDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(effectivePaymentDate))) {
        throw new Error('effectivePaymentDate (YYYY-MM-DD) is required.');
      }
    }

    const corrEvent = await repos.payments.insertCorrectionEvent({
      paymentId,
      eventType: cleanType,
      effectiveReceivingAccountId: cleanType === 'account_reclassification' ? effectiveReceivingAccountId : null,
      effectivePaymentDate: cleanType === 'date_correction' ? effectivePaymentDate : null,
      reason: String(reason).trim(),
      actor,
      idempotencyKey: isValidUuid(idempotencyKey) ? idempotencyKey : null
    }, client);

    const reversedBookingIds = [];
    if (REVERSAL_TYPES.includes(cleanType)) {
      const activeAllocs = await client.query(
        `SELECT * FROM public.payment_allocations WHERE payment_id = $1 AND status = 'active' FOR UPDATE`,
        [paymentId]
      );
      for (const al of activeAllocs.rows) {
        await repos.payments.reverseAllocation(al.id, actor, `Payment reversed (${cleanType}): ${reason}`, client);
        reversedBookingIds.push(al.booking_id);
      }
      await repos.payments.updatePaymentVerificationStatus(paymentId, 'reversed', client);
      for (const bId of [...new Set(reversedBookingIds)]) {
        await repos.payments.recalculateBookingPaymentSummary(bId, client);
      }
    }

    if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'payment',
        entityId: paymentId,
        action: REVERSAL_TYPES.includes(cleanType) ? 'PAYMENT_REVERSED' : 'PAYMENT_CORRECTED',
        changedBy: actor,
        beforeState: { verificationStatus: payment.verification_status, businessUnitId: payment.business_unit_id },
        afterState: { eventType: cleanType, businessUnitId: payment.business_unit_id, reason, reversedBookings: reversedBookingIds }
      }, client);
    }

    const effective = await repos.payments.findEffectivePaymentById(paymentId, client);
    return { success: true, correctionEvent: corrEvent, payment: effective, reversedBookings: reversedBookingIds };
  });
}

module.exports = {
  recordPayment,
  verifyStaffPayment,
  allocatePayment,
  reverseAllocation,
  correctOrReversePayment
};
