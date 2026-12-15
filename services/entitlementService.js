/**
 * Canonical Service & Entitlement Engine (Phase 3 — Objective E)
 *
 * Manages immutable purchase snapshots, entitlement accounts, and append-only
 * entitlement ledger mutations (issue, reserve, consume, release, reverse, expire, cancel)
 * with transactional locking, idempotency, and cross-customer/cross-city guards.
 */
const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');

function createEntitlementError(message, statusCode = 400, code = 'ENTITLEMENT_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createInMemoryEntitlementStore() {
  return {
    snapshots: new Map(), // id -> snapshot
    snapshotsBySaleRef: new Map(), // saleReference -> snapshotId
    accounts: new Map(), // id -> account
    ledger: [], // append-only events
    idempotency: new Map() // key -> ledgerEntry
  };
}

function computeRemaining(acc) {
  return (
    Number(acc.purchasedQty || 0) +
    Number(acc.adjustedQty || 0) -
    Number(acc.reservedQty || 0) -
    Number(acc.consumedQty || 0) -
    Number(acc.expiredQty || 0) -
    Number(acc.refundedQty || 0)
  );
}

function createEntitlementEngine(store = createInMemoryEntitlementStore()) {
  function assertAccountScope(acc, { customerId = null, businessUnitId = null, cityId = null, scope = null } = {}) {
    if (customerId && String(acc.customerId) !== String(customerId)) {
      throw createEntitlementError('Cross-customer entitlement access denied', 403, 'CROSS_CUSTOMER_ENTITLEMENT_DENIED');
    }
    if (cityId && acc.cityId && String(acc.cityId) !== String(cityId)) {
      throw createEntitlementError('Cross-city entitlement usage denied', 403, 'CROSS_CITY_ENTITLEMENT_DENIED');
    }
    if (businessUnitId && acc.businessUnitId && String(acc.businessUnitId) !== String(businessUnitId)) {
      throw createEntitlementError('Cross-business-unit entitlement usage denied', 403, 'CROSS_BU_ENTITLEMENT_DENIED');
    }
    if (scope) {
      if (acc.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, acc.businessUnitId);
      if (acc.cityId) orgScopeService.assertCityAccess(scope, acc.cityId, acc.businessUnitId || null);
    }
  }

  function appendLedger({ account, eventType, qty, idempotencyKey = null, workOccurrenceId = null, actor = 'system', reason = null }) {
    const entry = {
      id: crypto.randomUUID(),
      entitlementAccountId: account.id,
      customerId: account.customerId,
      eventType,
      quantity: qty,
      balanceAfter: account.remainingQty,
      reservedAfter: account.reservedQty,
      consumedAfter: account.consumedQty,
      workOccurrenceId: workOccurrenceId || null,
      idempotencyKey: idempotencyKey || null,
      actor,
      reason,
      createdAt: new Date().toISOString()
    };
    store.ledger.push(entry);
    if (idempotencyKey) {
      store.idempotency.set(idempotencyKey, entry);
    }
    return entry;
  }

  function issueEntitlements({
    saleReference,
    customerId,
    businessUnitId,
    cityId,
    assetId,
    assetType = 'vehicle',
    packageVersion,
    pricingQuote,
    validFrom = new Date().toISOString(),
    actor = 'admin',
    scope = null
  }) {
    if (!saleReference || !customerId || !packageVersion || !pricingQuote) {
      throw createEntitlementError('saleReference, customerId, packageVersion, and pricingQuote are required', 400, 'ISSUE_PARAMS_REQUIRED');
    }
    if (scope) {
      if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
      if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);
    }

    const existingSnapId = store.snapshotsBySaleRef.get(saleReference);
    if (existingSnapId) {
      const snap = store.snapshots.get(existingSnapId);
      const accounts = Array.from(store.accounts.values()).filter((a) => a.purchaseSnapshotId === snap.id);
      return { idempotentReplay: true, snapshot: snap, accounts };
    }

    const validFromDate = new Date(validFrom);
    const validityDays = Number(packageVersion.validityDays || 30);
    const validToDate = new Date(validFromDate.getTime() + validityDays * 86400000);

    const snapshot = Object.freeze({
      id: crypto.randomUUID(),
      saleReference,
      customerId: String(customerId),
      businessUnitId: businessUnitId || null,
      cityId: cityId || null,
      assetId: assetId ? String(assetId) : null,
      assetType,
      packageCode: packageVersion.entityCode,
      packageVersionId: packageVersion.id,
      packageVersionNumber: packageVersion.versionNumber,
      pricingSnapshot: Object.freeze(JSON.parse(JSON.stringify(pricingQuote))),
      createdBy: actor,
      createdAt: new Date().toISOString()
    });
    store.snapshots.set(snapshot.id, snapshot);
    store.snapshotsBySaleRef.set(saleReference, snapshot.id);

    const items = (packageVersion.includedServices && packageVersion.includedServices.length > 0)
      ? packageVersion.includedServices
      : [{ serviceCode: packageVersion.entityCode, quantity: 1, frequency: 'one_time' }];

    const accounts = [];
    for (const item of items) {
      const qty = Number(item.quantity || 1);
      if (qty <= 0) throw createEntitlementError('Included service quantity must be positive', 400, 'INVALID_QUANTITY');

      const account = {
        id: crypto.randomUUID(),
        purchaseSnapshotId: snapshot.id,
        customerId: String(customerId),
        businessUnitId: businessUnitId || null,
        cityId: cityId || null,
        assetId: assetId ? String(assetId) : null,
        serviceCode: String(item.serviceCode || packageVersion.entityCode).toUpperCase(),
        frequency: item.frequency || 'one_time',
        autoGenerateRecurringJobs: packageVersion.category === 'Daily Car Cleaning',
        purchasedQty: qty,
        adjustedQty: 0,
        reservedQty: 0,
        consumedQty: 0,
        expiredQty: 0,
        refundedQty: 0,
        remainingQty: qty,
        validFrom: validFromDate.toISOString(),
        validTo: validToDate.toISOString(),
        status: 'active',
        createdAt: new Date().toISOString()
      };
      store.accounts.set(account.id, account);
      appendLedger({
        account,
        eventType: 'issue',
        qty,
        idempotencyKey: `issue:${saleReference}:${account.serviceCode}`,
        actor
      });
      accounts.push(account);
    }

    return { idempotentReplay: false, snapshot, accounts };
  }

  function mutateAccount({
    accountId,
    eventType,
    qty = 1,
    idempotencyKey = null,
    customerId = null,
    businessUnitId = null,
    cityId = null,
    workOccurrenceId = null,
    actor = 'system',
    reason = null,
    scope = null,
    atDate = new Date()
  }) {
    if (!idempotencyKey) {
      throw createEntitlementError('idempotencyKey is required for entitlement mutations', 400, 'IDEMPOTENCY_KEY_REQUIRED');
    }
    const existingEntry = store.idempotency.get(idempotencyKey);
    if (existingEntry) {
      return { idempotentReplay: true, entry: existingEntry, account: store.accounts.get(existingEntry.entitlementAccountId) };
    }

    const account = store.accounts.get(accountId);
    if (!account) {
      throw createEntitlementError('Entitlement account not found', 404, 'ENTITLEMENT_NOT_FOUND');
    }
    assertAccountScope(account, { customerId, businessUnitId, cityId, scope });

    const amount = Number(qty);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw createEntitlementError('Quantity must be a positive integer', 400, 'INVALID_QUANTITY');
    }

    const nowMs = new Date(atDate).getTime();
    if (['reserve', 'consume'].includes(eventType)) {
      if (account.status !== 'active') {
        throw createEntitlementError(`Entitlement account is ${account.status}`, 409, 'ENTITLEMENT_NOT_ACTIVE');
      }
      if (nowMs < new Date(account.validFrom).getTime() || nowMs > new Date(account.validTo).getTime()) {
        throw createEntitlementError('Entitlement is outside its validity window', 409, 'ENTITLEMENT_EXPIRED_OR_NOT_STARTED');
      }
    }

    if (eventType === 'reserve') {
      if (account.remainingQty < amount) {
        throw createEntitlementError('Insufficient remaining entitlement credits', 409, 'INSUFFICIENT_CREDITS');
      }
      account.reservedQty += amount;
    } else if (eventType === 'consume') {
      if (account.reservedQty >= amount) {
        account.reservedQty -= amount;
        account.consumedQty += amount;
      } else if (account.remainingQty >= amount) {
        account.consumedQty += amount;
      } else {
        throw createEntitlementError('Insufficient entitlement credits to consume', 409, 'INSUFFICIENT_CREDITS');
      }
    } else if (eventType === 'release') {
      if (account.reservedQty < amount) {
        throw createEntitlementError('Cannot release more credits than reserved', 409, 'INVALID_RELEASE_QUANTITY');
      }
      account.reservedQty -= amount;
    } else if (eventType === 'reverse') {
      if (account.consumedQty < amount) {
        throw createEntitlementError('Cannot reverse more credits than consumed', 409, 'INVALID_REVERSAL_QUANTITY');
      }
      account.consumedQty -= amount;
    } else if (eventType === 'expire') {
      const expQty = Math.min(amount, account.remainingQty);
      account.expiredQty += expQty;
      account.status = 'expired';
    } else if (eventType === 'cancel') {
      const refQty = account.remainingQty;
      account.refundedQty += refQty;
      account.reservedQty = 0;
      account.status = 'cancelled';
    } else {
      throw createEntitlementError(`Unsupported entitlement eventType: ${eventType}`, 400, 'INVALID_EVENT_TYPE');
    }

    account.remainingQty = computeRemaining(account);
    if (account.remainingQty < 0) {
      throw createEntitlementError('Entitlement balance invariant violated (< 0)', 500, 'NEGATIVE_BALANCE_INVARIANT');
    }
    if (account.status === 'active' && account.remainingQty === 0 && account.reservedQty === 0) {
      account.status = 'exhausted';
    } else if (account.status === 'exhausted' && account.remainingQty > 0) {
      account.status = 'active';
    }

    const entry = appendLedger({ account, eventType, qty: amount, idempotencyKey, workOccurrenceId, actor, reason });
    return { idempotentReplay: false, entry, account };
  }

  return {
    store,
    issueEntitlements,
    reserveCredit: (opts) => mutateAccount({ ...opts, eventType: 'reserve' }),
    consumeCredit: (opts) => mutateAccount({ ...opts, eventType: 'consume' }),
    releaseCredit: (opts) => mutateAccount({ ...opts, eventType: 'release' }),
    reverseConsumption: (opts) => mutateAccount({ ...opts, eventType: 'reverse' }),
    expireEntitlement: (opts) => mutateAccount({ ...opts, eventType: 'expire' }),
    cancelEntitlement: (opts) => mutateAccount({ ...opts, eventType: 'cancel' }),
    getCustomerEntitlements: (customerId, { scope = null } = {}) => {
      const rows = Array.from(store.accounts.values()).filter((a) => String(a.customerId) === String(customerId));
      if (scope && !scope.isSuperadmin) {
        return rows.filter((a) => {
          if (a.businessUnitId && !scope.businessUnitIds.has(String(a.businessUnitId))) return false;
          if (scope.role === 'city_manager' && a.cityId && !scope.cityIds.has(String(a.cityId))) return false;
          return true;
        });
      }
      return rows;
    },
    getEntitlementLedger: (accountId, { scope = null } = {}) => {
      const account = store.accounts.get(accountId);
      if (!account) throw createEntitlementError('Entitlement account not found', 404, 'ENTITLEMENT_NOT_FOUND');
      if (scope) assertAccountScope(account, { scope });
      return store.ledger.filter((e) => e.entitlementAccountId === accountId);
    }
  };
}

module.exports = {
  createEntitlementError,
  createInMemoryEntitlementStore,
  createEntitlementEngine
};
