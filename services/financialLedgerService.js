/**
 * Canonical Financial Ledger Service (Phase 6 — Objective A)
 *
 * Append-only financial subledger extending Phase 1A/1B payments, allocations,
 * receiving accounts, and audit logs without creating a competing truth.
 */
const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const outboxService = require('./outboxService');
const operationalCalendarService = require('./operationalCalendarService');

const ENTRY_TYPES = Object.freeze([
  'customer_charge',
  'booking_charge',
  'contract_charge',
  'manual_payment',
  'payment_allocation',
  'allocation_reversal',
  'advance_receipt',
  'advance_adjustment',
  'refund',
  'credit_note',
  'debit_note',
  'adjustment',
  'write_off'
]);

const SOURCE_DOCUMENT_TYPES = Object.freeze([
  'booking',
  'contract',
  'invoice',
  'payment',
  'refund',
  'credit_note',
  'debit_note',
  'write_off',
  'adjustment'
]);

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function createFinanceError(message, statusCode = 400, code = 'FINANCE_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createInMemoryLedgerStore() {
  return {
    entries: [], // append-only
    byIdempotencyKey: new Map(),
    auditLogs: [],
    outboxEvents: []
  };
}

function createFinancialLedgerEngine({ store = createInMemoryLedgerStore(), auditSink = null } = {}) {
  function generateTransactionRef(effectiveDate) {
    const ym = String(effectiveDate || operationalCalendarService.formatIstDate()).replace(/-/g, '').slice(0, 6);
    const seq = String(store.entries.length + 1).padStart(6, '0');
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `TXN-${ym}-${seq}-${rand}`;
  }

  function postEntry({
    businessUnitId,
    cityId = null,
    customerId,
    sourceDocumentType,
    sourceDocumentId,
    parentEntryId = null,
    entryType,
    direction,
    amount,
    currency = 'INR',
    effectiveDate = operationalCalendarService.formatIstDate(),
    actor = 'system',
    auditRef = null,
    idempotencyKey = null,
    metadata = {},
    scope = null
  }) {
    if (!businessUnitId) throw createFinanceError('businessUnitId is required for financial ledger', 400, 'BU_REQUIRED');
    if (!customerId) throw createFinanceError('customerId is required for financial ledger', 400, 'CUSTOMER_REQUIRED');
    if (!SOURCE_DOCUMENT_TYPES.includes(sourceDocumentType)) {
      throw createFinanceError(`Invalid sourceDocumentType: ${sourceDocumentType}`, 400, 'INVALID_SOURCE_DOC_TYPE');
    }
    if (!sourceDocumentId) throw createFinanceError('sourceDocumentId is required', 400, 'SOURCE_DOC_ID_REQUIRED');
    if (!ENTRY_TYPES.includes(entryType)) {
      throw createFinanceError(`Invalid entryType: ${entryType}`, 400, 'INVALID_ENTRY_TYPE');
    }
    if (!['debit', 'credit'].includes(direction)) {
      throw createFinanceError(`Invalid direction: ${direction}`, 400, 'INVALID_DIRECTION');
    }
    const amt = round2(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw createFinanceError('Ledger amount must be positive', 400, 'INVALID_AMOUNT');
    }

    if (scope) {
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
      if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);
    }

    if (idempotencyKey) {
      const existing = store.byIdempotencyKey.get(idempotencyKey);
      if (existing) return { idempotentReplay: true, entry: existing };
    }

    const entry = Object.freeze({
      id: crypto.randomUUID(),
      transactionRef: generateTransactionRef(effectiveDate),
      businessUnitId: String(businessUnitId),
      cityId: cityId ? String(cityId) : null,
      customerId: String(customerId),
      sourceDocumentType,
      sourceDocumentId: String(sourceDocumentId),
      parentEntryId: parentEntryId ? String(parentEntryId) : null,
      entryType,
      direction,
      amount: amt,
      currency: String(currency || 'INR').toUpperCase(),
      effectiveDate,
      recordedAt: new Date().toISOString(),
      actor,
      auditRef: auditRef || crypto.randomUUID(),
      idempotencyKey: idempotencyKey || null,
      metadata: Object.freeze(JSON.parse(JSON.stringify(metadata || {})))
    });

    // Atomic append with audit & outbox: if auditSink throws, do not commit to store.entries
    const auditRecord = {
      id: entry.auditRef,
      entityType: 'financial_ledger_entry',
      entityId: entry.id,
      transactionRef: entry.transactionRef,
      entryType: entry.entryType,
      amount: entry.amount,
      businessUnitId: entry.businessUnitId,
      customerId: entry.customerId,
      actor,
      recordedAt: entry.recordedAt
    };

    if (typeof auditSink === 'function') {
      auditSink(auditRecord);
    }

    store.entries.push(entry);
    store.auditLogs.push(auditRecord);
    if (idempotencyKey) {
      store.byIdempotencyKey.set(idempotencyKey, entry);
    }

    store.outboxEvents.push(
      outboxService.buildOutboxEnvelope({
        aggregateType: 'financial_ledger',
        aggregateId: entry.id,
        eventType: `finance.ledger.${entry.entryType}`,
        businessUnitId: entry.businessUnitId,
        cityId: entry.cityId,
        idempotencyKey: idempotencyKey ? `ledger:${idempotencyKey}` : null,
        payload: {
          transactionRef: entry.transactionRef,
          customerId: entry.customerId,
          sourceDocumentType: entry.sourceDocumentType,
          sourceDocumentId: entry.sourceDocumentId,
          direction: entry.direction,
          amount: entry.amount,
          currency: entry.currency
        }
      })
    );

    return { idempotentReplay: false, entry };
  }

  function listEntries({ scope = null, businessUnitId = null, customerId = null, sourceDocumentId = null, entryType = null, fromDate = null, toDate = null } = {}) {
    let rows = store.entries.slice();
    if (scope) {
      if (scope.role === 'customer') {
        rows = rows.filter((e) => scope.customerId && String(e.customerId) === String(scope.customerId));
      } else if (!scope.isSuperadmin) {
        rows = rows.filter((e) => scope.businessUnitIds.has(String(e.businessUnitId)));
      }
    }
    if (businessUnitId) rows = rows.filter((e) => String(e.businessUnitId) === String(businessUnitId));
    if (customerId) rows = rows.filter((e) => String(e.customerId) === String(customerId));
    if (sourceDocumentId) rows = rows.filter((e) => String(e.sourceDocumentId) === String(sourceDocumentId));
    if (entryType) rows = rows.filter((e) => e.entryType === entryType);
    if (fromDate) rows = rows.filter((e) => e.effectiveDate >= fromDate);
    if (toDate) rows = rows.filter((e) => e.effectiveDate <= toDate);
    return rows;
  }

  return {
    store,
    postEntry,
    listEntries
  };
}

module.exports = {
  ENTRY_TYPES,
  SOURCE_DOCUMENT_TYPES,
  round2,
  createFinanceError,
  createInMemoryLedgerStore,
  createFinancialLedgerEngine
};
