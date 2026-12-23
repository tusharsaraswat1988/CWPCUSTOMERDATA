/**
 * Phase 1A — Operational Financial Subledger Service
 * Implements immutable payment recording, staff-to-admin verification,
 * allocation & unallocated customer credit, and payment correction/reversal.
 */

'use strict';

const db = require('../db/index');
const repos = require('../db/repositories/index');
const {
  normalizeAllocationItems,
  lockAndValidateAllocationTargets,
  lockAllocationTargetsForReversal,
} = require('./paymentAllocationIntegrity');

function getFinancePgRepo() {
  if (repos && repos.financeGstPg && typeof repos.financeGstPg.createFinanceGstPgRepo === 'function') {
    return repos.financeGstPg.createFinanceGstPgRepo({ db });
  }
  return null;
}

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

    // Global Finance Hierarchy 2: payments -> payment_allocations -> contracts -> bookings -> invoices
    const pRes = await client.query('SELECT * FROM public.payments WHERE id = $1 FOR UPDATE', [paymentId]);
    const payment = pRes.rows[0];
    if (!payment) throw Object.assign(new Error('Payment not found.'), { statusCode: 404, code: 'NOT_FOUND' });
    if (payment.verification_status !== 'confirmed') {
      throw Object.assign(new Error(`Cannot allocate payment in '${payment.verification_status}' status.`), { statusCode: 409, code: 'PAYMENT_NOT_VERIFIED' });
    }

    const lockedAllocs = await client.query(
      `SELECT id, allocated_amount
       FROM public.payment_allocations
       WHERE payment_id = $1 AND status = 'active'
       ORDER BY id
       FOR UPDATE`,
      [paymentId]
    );
    const alreadyAllocated = lockedAllocs.rows.reduce((sum, r) => sum + Number(r.allocated_amount || 0), 0);
    const normalizedItems = normalizeAllocationItems(allocations, payment);
    const requestedTotal = normalizedItems.reduce((acc, it) => acc + it.amt, 0);
    if (alreadyAllocated + requestedTotal > Number(payment.amount) + 0.001) {
      throw Object.assign(new Error('Total allocations cannot exceed payment unallocated credit.'), {
        statusCode: 409,
        code: 'ALLOCATION_EXCEEDS_PAYMENT_AMOUNT',
      });
    }

    const { contractMap, bookingMap, invoiceMap } = await lockAndValidateAllocationTargets(client, {
      payment,
      items: normalizedItems,
    });
    const financePg = getFinancePgRepo();

    const created = [];
    for (const item of normalizedItems) {
      const contract = item.contractId ? contractMap.get(String(item.contractId)) : null;
      const booking = item.bookingId ? bookingMap.get(String(item.bookingId)) : null;
      const inv = item.invoiceId ? invoiceMap.get(String(item.invoiceId)) : null;

      if (inv) {
        await client.query(
          `UPDATE public.billing_documents
           SET allocated_amount = allocated_amount + $1,
               outstanding_balance = outstanding_balance - $1
           WHERE id = $2`,
          [item.amt, inv.id]
        );
      }

      const allocIdem = allocations.length === 1 && isValidUuid(idempotencyKey) ? idempotencyKey.trim() : null;
      const row = await repos.payments.insertAllocation({
        paymentId,
        bookingId: item.bookingId,
        invoiceId: item.invoiceId,
        contractId: item.contractId,
        allocatedAmount: item.amt,
        allocatedBy: actor,
        idempotencyKey: allocIdem,
      }, client);
      created.push(row);

      if (item.bookingId) {
        await repos.payments.recalculateBookingPaymentSummary(item.bookingId, client);
      }

      if ((item.invoiceId || item.contractId) && financePg) {
        await financePg.appendLedgerEntry({
          transactionRef: `PALL-${String(row.id).slice(0, 8)}-${Date.now()}`,
          businessUnitId: payment.business_unit_id,
          cityId: booking?.city_id || inv?.city_id || contract?.city_id || null,
          customerId: payment.customer_id,
          sourceDocumentType: item.invoiceId ? 'invoice' : 'contract',
          sourceDocumentId: item.invoiceId || item.contractId,
          entryType: 'payment_allocation',
          direction: 'credit',
          amount: item.amt,
          effectiveDate: new Date().toISOString().slice(0, 10),
          actor,
          auditRef: payment.receipt_number || paymentId,
          idempotencyKey: allocIdem ? `${allocIdem}:ledger` : `alloc-ledger-${row.id}`,
          metadata: {
            paymentId,
            allocationId: row.id,
            bookingId: item.bookingId || null,
            invoiceId: item.invoiceId || null,
            contractId: item.contractId || null,
          }
        }, client);
      }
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
          allocations: created.map(c => ({
            bookingId: c.booking_id || null,
            invoiceId: c.invoice_id || null,
            contractId: c.contract_id || null,
            amount: c.allocated_amount,
          }))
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

  // Step 1: Non-locking lookup to resolve parent payment_id
  const lookup = await db.query('SELECT id, payment_id FROM public.payment_allocations WHERE id = $1 LIMIT 1', [allocationId]);
  const lookupRow = lookup.rows[0];
  if (!lookupRow) throw Object.assign(new Error('Allocation not found.'), { statusCode: 404, code: 'NOT_FOUND' });

  const financePg = getFinancePgRepo();

  return db.withTransaction(async (client) => {
    // Step 2: Lock payments FIRST (Global Hierarchy 2)
    const pRes = await client.query('SELECT * FROM public.payments WHERE id = $1 FOR UPDATE', [lookupRow.payment_id]);
    const payment = pRes.rows[0];
    if (!payment) throw Object.assign(new Error('Parent payment not found.'), { statusCode: 404, code: 'NOT_FOUND' });

    // Step 3: Lock & re-read payment_allocations SECOND
    const aRes = await client.query('SELECT * FROM public.payment_allocations WHERE id = $1 FOR UPDATE', [allocationId]);
    const alloc = aRes.rows[0];
    if (!alloc) throw Object.assign(new Error('Allocation not found.'), { statusCode: 404, code: 'NOT_FOUND' });
    if (String(alloc.payment_id) !== String(payment.id)) {
      throw Object.assign(new Error('Allocation payment ownership mismatch.'), { statusCode: 409, code: 'ALLOCATION_PAYMENT_MISMATCH' });
    }
    if (alloc.status !== 'active') throw Object.assign(new Error('Allocation is already reversed.'), { statusCode: 409, code: 'ALREADY_REVERSED' });

    // Step 4: Lock targets in Hierarchy 2 order: contracts -> bookings -> invoices
    await lockAllocationTargetsForReversal(client, [alloc]);

    const cleanReason = String(reason).trim();
    const reversed = await repos.payments.reverseAllocation(allocationId, actor, cleanReason, client);
    if (alloc.invoice_id) {
      await client.query(
        `UPDATE public.billing_documents
         SET allocated_amount = GREATEST(0, allocated_amount - $2),
             outstanding_balance = outstanding_balance + $2
         WHERE id = $1`,
        [alloc.invoice_id, Number(alloc.allocated_amount)]
      );
    }
    if (alloc.booking_id) {
      await repos.payments.recalculateBookingPaymentSummary(alloc.booking_id, client);
    }
    if ((alloc.invoice_id || alloc.contract_id) && financePg) {
      await financePg.appendLedgerEntry({
        transactionRef: `AREV-${String(allocationId).slice(0, 8)}-${Date.now()}`,
        businessUnitId: payment.business_unit_id,
        customerId: payment.customer_id,
        sourceDocumentType: 'payment',
        sourceDocumentId: alloc.payment_id,
        entryType: 'allocation_reversal',
        direction: 'debit',
        amount: Number(alloc.allocated_amount),
        effectiveDate: new Date().toISOString().slice(0, 10),
        actor,
        auditRef: cleanReason,
        idempotencyKey: `alloc-rev-${allocationId}`,
        metadata: {
          allocationId,
          bookingId: alloc.booking_id || null,
          invoiceId: alloc.invoice_id || null,
          contractId: alloc.contract_id || null,
        }
      }, client);
    }

    const buId = payment.business_unit_id || null;

    if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'payment_allocation',
        entityId: allocationId,
        action: 'ALLOCATION_REVERSED',
        changedBy: actor,
        beforeState: {
          status: 'active',
          amount: alloc.allocated_amount,
          bookingId: alloc.booking_id || null,
          invoiceId: alloc.invoice_id || null,
          contractId: alloc.contract_id || null,
          businessUnitId: buId
        },
        afterState: { status: 'reversed', businessUnitId: buId, reason: cleanReason }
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
        `SELECT * FROM public.payment_allocations WHERE payment_id = $1 AND status = 'active' ORDER BY id FOR UPDATE`,
        [paymentId]
      );
      await lockAllocationTargetsForReversal(client, activeAllocs.rows);
      const financePg = getFinancePgRepo();
      for (const al of activeAllocs.rows) {
        const revReason = `Payment reversed (${cleanType}): ${reason}`;
        await repos.payments.reverseAllocation(al.id, actor, revReason, client);
        if (al.invoice_id) {
          await client.query(
            `UPDATE public.billing_documents
             SET allocated_amount = GREATEST(0, allocated_amount - $2),
                 outstanding_balance = outstanding_balance + $2
             WHERE id = $1`,
            [al.invoice_id, Number(al.allocated_amount)]
          );
        }
        if (al.booking_id) {
          reversedBookingIds.push(al.booking_id);
        }
        if ((al.invoice_id || al.contract_id) && financePg) {
          await financePg.appendLedgerEntry({
            transactionRef: `AREV-${String(al.id).slice(0, 8)}-${Date.now()}`,
            businessUnitId: payment.business_unit_id,
            customerId: payment.customer_id,
            sourceDocumentType: 'payment',
            sourceDocumentId: paymentId,
            entryType: 'allocation_reversal',
            direction: 'debit',
            amount: Number(al.allocated_amount),
            effectiveDate: new Date().toISOString().slice(0, 10),
            actor,
            auditRef: revReason,
            idempotencyKey: `alloc-rev-${al.id}`,
            metadata: {
              allocationId: al.id,
              bookingId: al.booking_id || null,
              invoiceId: al.invoice_id || null,
              contractId: al.contract_id || null,
            }
          }, client);
        }
      }
      await repos.payments.updatePaymentVerificationStatus(paymentId, 'reversed', client);
      for (const bId of [...new Set(reversedBookingIds.filter(Boolean))]) {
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
