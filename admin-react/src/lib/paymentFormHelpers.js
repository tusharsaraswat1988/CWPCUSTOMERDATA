/**
 * Shared Receive Payment helpers (ENG-10 / Architecture V2 F01)
 * Single canonical source for payment payload construction,
 * mode-matching receiving account selection, and React Query invalidation keys
 * across RecordPaymentPage and FinancePage.
 */

export const FINANCE_PAYMENT_INVALIDATION_KEYS = Object.freeze([
  ['admin-finance-payments'],
  ['admin-finance-payments-recent'],
  ['admin-finance-staff-custody'],
  ['admin-finance-bootstrap'],
  ['admin-finance-customer-dues'],
  ['admin-finance-subledger'],
  ['admin-finance-receivables'],
  ['admin-finance-reconcile'],
  ['admin-finance-invoices'],
  ['admin-finance-audit-logs'],
  ['customer-finance-summary'],
  ['customer-profile'],
  ['bookings'],
]);

export function filterActiveReceivingAccounts(receivingAccounts = [], businessUnitId = '') {
  return receivingAccounts.filter((a) => {
    if (a.is_active === false || a.isActive === false) return false;
    if (businessUnitId) {
      return String(a.business_unit_id || a.businessUnitId) === String(businessUnitId);
    }
    return true;
  });
}

export function selectMatchingReceivingAccounts(accounts = [], paymentMode = '') {
  const mode = String(paymentMode || '').toLowerCase();
  if (mode === 'cash') {
    return accounts.filter((a) => String(a.account_type || a.accountType || '').toLowerCase() === 'cash');
  }
  if (mode === 'upi') {
    const upi = accounts.filter((a) => String(a.account_type || a.accountType || '').toLowerCase() === 'upi');
    return upi.length > 0 ? upi : accounts;
  }
  if (mode === 'bank_transfer' || mode === 'netbanking') {
    const bank = accounts.filter((a) => String(a.account_type || a.accountType || '').toLowerCase() === 'bank');
    return bank.length > 0 ? bank : accounts;
  }
  return accounts;
}

export function buildRecordPaymentPayload({
  form,
  receivedBy,
  defaultBusinessUnitId = '',
  paymentDateFallback,
  idempotencyKey,
  confirmImmediately = false,
}) {
  const amt = Number(form.amount);
  const isStaff = receivedBy === 'staff' && Boolean(form.collectedByStaffId);
  // A linked booking is resolved against its current outstanding balance on confirmation.
  // Any excess remains unallocated payment credit.
  const allocations = [];
  const refVal = String(form.referenceNumber || '').trim() || null;
  const effectiveMode = isStaff
    ? (form.staffCollectionChannel === 'staff_account' ? 'upi' : 'cash')
    : form.paymentMode;

  return {
    customerId: String(form.customerId || '').trim(),
    bookingId: form.bookingId || undefined,
    businessUnitId: form.businessUnitId || defaultBusinessUnitId || '',
    amount: amt,
    paymentDate: form.paymentDate || paymentDateFallback,
    paymentMode: effectiveMode,
    receivingAccountId: isStaff ? null : (form.receivingAccountId || null),
    collectedByStaffId: isStaff ? form.collectedByStaffId : null,
    staffCollectionChannel: isStaff ? form.staffCollectionChannel : null,
    confirmImmediately: !isStaff && effectiveMode === 'cash' && Boolean(confirmImmediately),
    referenceNo: refVal,
    referenceNumber: refVal,
    notes: String(form.notes || '').trim() || null,
    idempotencyKey,
    allocations,
  };
}

export function invalidatePaymentQueries(queryClient) {
  for (const key of FINANCE_PAYMENT_INVALIDATION_KEYS) {
    queryClient.invalidateQueries({ queryKey: key });
  }
}
