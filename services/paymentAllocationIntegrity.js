/**
 * =========================================================================
 * CWP B5-C — Finance Allocation Target Integrity & Global Hierarchy 2 Locking
 *
 * Enforces canonical Global Lock Hierarchy 2 across all allocation/reversal paths:
 *   payments -> payment_allocations -> contracts -> bookings -> invoices
 * =========================================================================
 */
'use strict';

function makeAllocErr(message, statusCode = 400, code = 'VALIDATION_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function normalizeAllocationItems(allocations = [], payment) {
  if (!Array.isArray(allocations) || allocations.length === 0) {
    throw makeAllocErr('allocations array is required', 400, 'VALIDATION_ERROR');
  }
  return allocations.map((raw, idx) => {
    const alloc = raw || {};
    const amt = Number(alloc.amount !== undefined ? alloc.amount : alloc.allocatedAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw makeAllocErr('Allocation amount must be a positive number', 400, 'VALIDATION_ERROR');
    }
    const explicitBookingId = alloc.bookingId || alloc.booking_id || null;
    const invoiceId = alloc.invoiceId || alloc.invoice_id || alloc.billingDocumentId || alloc.billing_document_id || null;
    const contractId = alloc.contractId || alloc.contract_id || null;
    const bookingId = explicitBookingId || (!invoiceId && !contractId ? payment.booking_id : null) || null;
    if (!bookingId && !invoiceId && !contractId) {
      throw makeAllocErr(
        'Each allocation requires at least one target: bookingId, invoiceId, or contractId',
        400,
        'VALIDATION_ERROR'
      );
    }
    return {
      idx,
      amt: Number(amt.toFixed(2)),
      bookingId,
      invoiceId,
      contractId,
    };
  });
}

async function lockEntitiesOrdered(client, tableName, ids) {
  const uniqueSorted = [...new Set((ids || []).filter(Boolean).map(String))].sort();
  const map = new Map();
  if (uniqueSorted.length === 0) return map;
  const res = await client.query(
    `SELECT * FROM public.${tableName} WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
    [uniqueSorted]
  );
  for (const row of res.rows) {
    map.set(String(row.id), row);
  }
  return map;
}

async function lockAndValidateAllocationTargets(client, { payment, items }) {
  // Hierarchy 2 (after caller has locked payments & payment_allocations):
  // contracts -> bookings -> invoices
  // Resolve only authoritative direct booking links, before taking ordered target locks.
  const documentIds = [...new Set(items.map(i => i.invoiceId).filter(Boolean))];
  if (documentIds.length) {
    const links = await client.query('SELECT id, booking_id FROM public.billing_documents WHERE id = ANY($1::uuid[])', [documentIds]);
    const byId = new Map(links.rows.map(d => [String(d.id), d.booking_id]));
    for (const item of items) if (item.invoiceId && !item.bookingId) item.bookingId = byId.get(String(item.invoiceId)) || null;
  }
  const contractMap = await lockEntitiesOrdered(client, 'contracts', items.map((i) => i.contractId));
  const bookingMap = await lockEntitiesOrdered(client, 'bookings', items.map((i) => i.bookingId));
  const invoiceMap = await lockEntitiesOrdered(client, 'billing_documents', items.map((i) => i.invoiceId));

  const bookingRemaining = new Map();
  for (const [id, booking] of bookingMap.entries()) {
    bookingRemaining.set(id, Math.max(0, Number(booking.due_amount ?? (Number(booking.total_amount || 0) - Number(booking.paid_amount || 0)))));
  }
  const invoiceRemaining = new Map();
  for (const [id, inv] of invoiceMap.entries()) {
    invoiceRemaining.set(id, Number(inv.outstanding_balance || 0));
  }

  for (const item of items) {
    const contract = item.contractId ? contractMap.get(String(item.contractId)) : null;
    const booking = item.bookingId ? bookingMap.get(String(item.bookingId)) : null;
    const inv = item.invoiceId ? invoiceMap.get(String(item.invoiceId)) : null;

    if (item.contractId) {
      if (!contract) throw makeAllocErr('Target contract not found', 404, 'NOT_FOUND');
      if (String(contract.customer_id) !== String(payment.customer_id)) {
        throw makeAllocErr('Customer mismatch between payment and contract', 409, 'CUSTOMER_MISMATCH');
      }
      if (contract.business_unit_id && payment.business_unit_id && String(contract.business_unit_id) !== String(payment.business_unit_id)) {
        throw makeAllocErr('Business unit mismatch between payment and contract', 403, 'SCOPE_FORBIDDEN');
      }
    }

    if (item.bookingId) {
      if (!booking) throw makeAllocErr('Target booking not found', 404, 'NOT_FOUND');
      if (String(booking.status || '').toLowerCase() === 'cancelled') throw makeAllocErr('Cancelled booking cannot receive payment', 409, 'INVALID_BOOKING_STATE');
      if (String(booking.customer_id) !== String(payment.customer_id)) {
        throw makeAllocErr('Customer mismatch between payment and booking', 409, 'CUSTOMER_MISMATCH');
      }
      if (booking.business_unit_id && payment.business_unit_id && String(booking.business_unit_id) !== String(payment.business_unit_id)) {
        throw makeAllocErr('Business unit mismatch between payment and booking', 403, 'SCOPE_FORBIDDEN');
      }
    }

    if (item.invoiceId) {
      if (!inv) throw makeAllocErr('Invoice not found', 404, 'NOT_FOUND');
      if (inv.booking_id && String(inv.booking_id) !== String(item.bookingId || '')) throw makeAllocErr('Invoice booking link changed; retry allocation', 409, 'ALLOCATION_TARGET_CONFLICT');
      if (String(inv.customer_id) !== String(payment.customer_id)) {
        throw makeAllocErr('Customer mismatch between payment and invoice', 409, 'CUSTOMER_MISMATCH');
      }
      if (inv.business_unit_id && payment.business_unit_id && String(inv.business_unit_id) !== String(payment.business_unit_id)) {
        throw makeAllocErr('Business unit mismatch between payment and invoice', 403, 'SCOPE_FORBIDDEN');
      }
    }

    // Multi-target link compatibility checks
    if (contract && booking) {
      if (!booking.contract_id || String(booking.contract_id) !== String(contract.id)) {
        throw makeAllocErr('Booking does not belong to specified contract', 409, 'ALLOCATION_TARGET_CONFLICT');
      }
    }
    if (contract && inv) {
      if (!inv.contract_id || String(inv.contract_id) !== String(contract.id)) {
        throw makeAllocErr('Invoice does not belong to specified contract', 409, 'ALLOCATION_TARGET_CONFLICT');
      }
    }
    if (booking && inv) {
      if (inv.booking_id) {
        if (String(inv.booking_id) !== String(booking.id)) {
          throw makeAllocErr('Invoice belongs to a different booking', 409, 'ALLOCATION_TARGET_CONFLICT');
        }
      } else if (!inv.contract_id || !booking.contract_id || String(inv.contract_id) !== String(booking.contract_id)) {
        throw makeAllocErr('Invoice is not linked to specified booking or its contract', 409, 'ALLOCATION_TARGET_CONFLICT');
      }
    }

    if (booking && !inv) {
      const rem = bookingRemaining.get(String(booking.id));
      if (item.amt > rem + 0.001) throw makeAllocErr('Allocation exceeds booking outstanding balance', 409, 'ALLOCATION_EXCEEDS_BOOKING_BALANCE');
      bookingRemaining.set(String(booking.id), Number((rem - item.amt).toFixed(2)));
    }
    if (inv) {
      const rem = invoiceRemaining.get(String(inv.id));
      if (item.amt > rem + 0.001) {
        throw makeAllocErr('Allocation exceeds invoice outstanding balance', 409, 'ALLOCATION_EXCEEDS_INVOICE_BALANCE');
      }
      invoiceRemaining.set(String(inv.id), Number((rem - item.amt).toFixed(2)));
    }
  }

  return { contractMap, bookingMap, invoiceMap };
}

async function lockAllocationTargetsForReversal(client, allocationsList = []) {
  const rows = Array.isArray(allocationsList) ? allocationsList : [allocationsList];
  const contractMap = await lockEntitiesOrdered(client, 'contracts', rows.map((r) => r && r.contract_id));
  const docIds = [...new Set(rows.map(r => r?.invoice_id).filter(Boolean))];
  const links = docIds.length ? await client.query('SELECT id, booking_id FROM public.billing_documents WHERE id = ANY($1::uuid[])', [docIds]) : { rows: [] };
  const bookingMap = await lockEntitiesOrdered(client, 'bookings', [...rows.map(r => r?.booking_id), ...links.rows.map(d => d.booking_id)]);
  const invoiceMap = await lockEntitiesOrdered(client, 'billing_documents', rows.map((r) => r && r.invoice_id));
  return { contractMap, bookingMap, invoiceMap };
}

module.exports = {
  normalizeAllocationItems,
  lockEntitiesOrdered,
  lockAndValidateAllocationTargets,
  lockAllocationTargetsForReversal,
};
