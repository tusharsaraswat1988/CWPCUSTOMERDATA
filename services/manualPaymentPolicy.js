'use strict';

// Manually entered electronic payments require a separate verification step.
function initialManualPaymentStatus({ paymentMode, collectedByStaffId, confirmImmediately }) {
  const mode = String(paymentMode || '').trim().toLowerCase();
  return !collectedByStaffId && mode === 'cash' && confirmImmediately === true
    ? 'confirmed'
    : 'pending_verification';
}

function paymentVerificationDecision(value) {
  const decision = String(value || '').trim().toLowerCase();
  if (['confirm', 'confirmed'].includes(decision)) return 'confirmed';
  if (['reject', 'rejected'].includes(decision)) return 'rejected';
  throw Object.assign(new Error('Choose whether to confirm or reject the payment.'), {
    statusCode: 400, code: 'INVALID_VERIFICATION_DECISION',
  });
}

function normalizeRequestedAllocations(raw, paymentAmount) {
  if (raw == null) return [];
  const invalid = () => Object.assign(new Error('Provide valid booking or invoice allocations within the payment amount.'), {
    statusCode: 400, code: 'INVALID_ALLOCATION_REQUEST',
  });
  if (!Array.isArray(raw)) throw invalid();
  let totalPaise = 0;
  const items = raw.map(item => {
    const invoiceId = item?.invoiceId || item?.invoice_id || item?.documentId || item?.document_id || null;
    const bookingId = item?.bookingId || item?.booking_id || null;
    const amount = Number(item?.amount ?? item?.allocatedAmount);
    if ((!invoiceId && !bookingId) || !Number.isFinite(amount) || amount <= 0 ||
        Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) throw invalid();
    totalPaise += Math.round(amount * 100);
    return { ...(invoiceId ? { invoiceId } : { bookingId }), amount };
  });
  if (totalPaise > Math.round(Number(paymentAmount) * 100)) throw invalid();
  return items;
}

module.exports = { initialManualPaymentStatus, normalizeRequestedAllocations, paymentVerificationDecision };
